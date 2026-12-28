import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineFacet, SIGN_IN_STORAGE } from '@earendil-works/pi-roam/v1';
import { Http, PageHeadScripts } from '@earendil-works/pi-roam/v1/server';
import { RelayedIdentities } from '@earendil-works/pi-roam/v1/server/sign-in';
import { sandboxPlugin } from './plugin.ts';

// Chord asks the relay only about forwarded loopback requests. The gateway replaces
// both headers and supplies a fresh, container-local proof on HTTP and upgrades.
export default defineFacet((_host, self) => {
  if (process.env.SIGN_IN_MODE === 'native') {
    // Register the exact authorities not handled by Pi's --public-host.
    // No relay, owner identity or page script in this mode.
    const hosts = process.env.SANDBOX_NATIVE_HOSTS;
    if (hosts) self.contribute(Http, { hosts: hosts.split(',') });
    return;
  }
  if ((process.env.SIGN_IN_MODE ?? 'relay') !== 'relay') throw Error('Invalid SIGN_IN_MODE');
  const secret = readFileSync('/run/pi-sandbox/proof');
  if (secret.length !== 64) throw new Error('Invalid gateway proof');
  const relay = sandboxPlugin.name;
  self.contribute(Http, {
    relays: [{
      name: relay,
      verify({ headers }) {
        const proof = Buffer.from(headers.get('x-sandbox-proof') ?? '');
        if (proof.length !== secret.length || !timingSafeEqual(proof, secret)) return;
        return { origin: `https://${headers.get('x-forwarded-host')}` };
      },
    }],
  });
  self.contribute(RelayedIdentities, {
    relay,
    route: 'sandbox',
    leave: '/signed-out',
    identityOf: () => ({ kind: 'owner', provider: relay, subject: 'operator' }),
    joined: async () => {},
  });

  // No secrets in page scripts. Limit navigation to the configured browser origins;
  // the relay page checks the proof again before issuing a native browser sign-in.
  const hosts = (process.env.ALLOWED_HOSTS ?? '').split(',').map(h => h.trim());
  const here = process.env.CADDY_ORIGIN
    ? `location.origin === ${JSON.stringify(process.env.CADDY_ORIGIN)}`
    : `location.protocol === 'https:' && ${JSON.stringify(hosts)}.includes(location.hostname)`;
  const coding = process.env.START_APP === 'coding';
  self.contribute(PageHeadScripts, { when: 'always', source: `(() => {
    if (!(${here}) || location.hash) return;
    const path = location.pathname;
    if (!(path === '/' || path.startsWith('/w/') || path.startsWith('/at/w/') || path.startsWith('/-/'))) return;
    if (${coding} && path === '/' && !location.search)
      history.replaceState(history.state, '', '/?app=pi.coding.app');
    try {
      const key = 'rcarmo.sandbox.entered';
      if (localStorage.getItem(${JSON.stringify(SIGN_IN_STORAGE)})) {
        localStorage.setItem(key, '1');
      } else if (localStorage.getItem(key)) {
        // Never undo sign-out or revocation automatically. Re-entry is explicit.
        location.replace('/signed-out');
      } else {
        localStorage.setItem(key, '1');
        location.replace('/_pi-roam/sign-in/sandbox/#route=' + encodeURIComponent(path + location.search));
      }
    } catch { /* Storage is required by Pi itself. Do not retry in a loop. */ }
  })();` });
});
