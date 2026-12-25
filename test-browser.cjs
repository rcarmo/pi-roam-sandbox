// Run only on a disposable Pi: this signs in and revokes its own sign-in.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

async function test(browser) {
  const origin = process.argv[2] || 'https://localhost:8800';
  const seeded = process.argv[3] === 'seeded';
  const coding = seeded || process.argv[3] === 'coding';
  const target = coding ? '[data-coding-start-composer]' : '[data-home-providers]';
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    reducedMotion: 'reduce',
    clientCertificates: process.env.CLIENT_CERT ? [{
      origin, certPath: process.env.CLIENT_CERT, keyPath: process.env.CLIENT_KEY,
    }] : [],
  });
  const page = await context.newPage();
  let issued = 0;
  context.on('request', req => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/_pi-roam/sign-in/sandbox/') issued++;
  });
  const ready = page.locator(target);
  await page.goto(origin, { waitUntil: 'commit' });
  await ready.waitFor(); // Rendering either view requires a working authenticated /chord connection.
  if (seeded) await page.getByText('qwen2.5-coder:7b', { exact: false }).first().waitFor();
  await page.reload();
  await ready.waitFor();
  assert.equal(issued, 1);
  console.log('ok    first visit, WebSocket and reload');

  const result = await page.evaluate(async () => {
    const headers = { Authorization: `Bearer ${localStorage.getItem('pi.sign-in')}` };
    const status = async () => (await fetch('/_pi-roam/signed-in', { headers })).status;
    const before = await status();
    const response = await fetch('/_pi-roam/sign-out', { method: 'POST', headers });
    localStorage.removeItem('pi.sign-in');
    return [before, (await response.json()).leave, await status()];
  });
  assert.deepEqual(result, [200, '/signed-out', 401]);
  await page.close();
  const next = await context.newPage();
  await next.goto(origin, { waitUntil: 'commit' });
  await next.waitForURL(`${origin}/signed-out`);
  assert.equal(issued, 1);
  await next.getByRole('link', { name: 'Open Pi Roam' }).click();
  await next.locator(target).waitFor();
  if (coding) {
    await next.goto(origin + '/?app=pi.home.app');
    await next.locator('[data-home-app]').waitFor();
  }
  assert.equal(issued, 2);
  console.log('ok    sign-out, revoked token and explicit re-entry');
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', chromiumSandbox: true,
    args: ['--ignore-certificate-errors', '--disable-background-networking'] });
  try { await test(browser); } finally { await browser.close(); }
})();
