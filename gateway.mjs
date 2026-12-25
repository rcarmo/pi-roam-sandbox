// Open test mode: HTTPS for anyone who can reach the port. Caddy mode: Unix socket only.
import { readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';

const LOCAL = 'localhost:8799';
const allowed = new Set((process.env.ALLOWED_HOSTS || 'localhost,127.0.0.1').split(',').map((host) => host.trim()));
const caddy = process.env.CADDY_ORIGIN;
const proof = readFileSync('/run/pi-sandbox/proof', 'utf8');
if (!/^[a-f0-9]{64}$/.test(proof)) throw Error('Missing relay proof');
const extraFramers = (process.env.FRAME_ANCESTORS || (caddy ? 'none' : '')).trim();

/**
 * Who may show Pi Roam in an iframe: pages on the host name it is opened with, on any port (rexweb beside it), and
 * FRAME_ANCESTORS. `none` allows nobody. Plain HTTP pages count only on this machine.
 */
function framers(host) {
  if (extraFramers === 'none') return '';
  if (caddy) return extraFramers;
  const { hostname } = new URL(`https://${host}`);
  const own = [`https://${hostname}:*`];
  if (hostname === 'localhost' || hostname === '127.0.0.1') own.push(`http://${hostname}:*`);
  return [...own, extraFramers].join(' ').trim();
}

/** Guards against DNS rebinding: only the configured host names are served. */
function permitted(req) {
  const host = req.headers.host;
  if (!host || !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::[0-9]{1,5})?$/.test(host)) return false;
  try {
    const url = new URL(`https://${host}`);
    if (url.host !== host) return false;
    return caddy ? url.origin === caddy : allowed.has(url.hostname);
  } catch { return false; }
}

/** Never take a relay identity from the client. Keep Origin and Referer intact. */
function upstreamOptions(req) {
  const headers = { ...req.headers, host: LOCAL };
  for (const name of Object.keys(headers)) {
    if (name === 'forwarded' || name.startsWith('x-forwarded-') || name.startsWith('x-pi-radius-')) delete headers[name];
  }
  headers['x-forwarded-host'] = req.headers.host;
  headers['x-sandbox-proof'] = proof;
  return { hostname: '127.0.0.1', port: 8799, path: req.url, method: req.method, headers };
}

function downstreamHeaders(req, response) {
  const headers = { ...response.headers };
  const { host } = req.headers;
  let csp = headers['content-security-policy'];
  if (typeof csp === 'string') {
    // X-Frame-Options cannot name an origin, so frame-ancestors alone speaks when there are framers.
    const allowedFramers = framers(host);
    if (allowedFramers && /frame-ancestors [^;]+/.test(csp)) {
      delete headers['x-frame-options'];
      csp = csp.replace(/frame-ancestors ([^;]+)/, (_, own) =>
        `frame-ancestors ${own.trim() === "'none'" ? '' : `${own.trim()} `}${allowedFramers}`);
    }
    headers['content-security-policy'] = csp;
  }
  return headers;
}

function handle(req, res) {
  if (!permitted(req)) { res.writeHead(403).end('Host not allowed.'); return; }
  if (req.method === 'GET' && req.url === '/local-login') {
    res.writeHead(302, { Location: '/_pi-roam/sign-in/sandbox/', 'Cache-Control': 'no-store' }).end();
    return;
  }
  if (req.method === 'GET' && req.url === '/signed-out') {
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" });
    res.end('<title>Signed out</title><p>Signed out of Pi Roam.</p><a href="/local-login">Open Pi Roam</a>');
    return;
  }
  const upstream = http.request(upstreamOptions(req), (response) => {
    res.writeHead(response.statusCode, downstreamHeaders(req, response));
    response.pipe(res);
  });
  upstream.on('error', () => {
    if (res.headersSent) res.destroy();
    else res.writeHead(503).end('Pi Roam is starting. Refresh in a few seconds.');
  });
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

const tls = process.env.TLS_DIR || '/tls';
const server = caddy ? http.createServer(handle) : https.createServer({
  key: readFileSync(`${tls}/key.pem`), cert: readFileSync(`${tls}/cert.pem`),
}, handle);

server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  if (!permitted(req)) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
  const upstream = http.request(upstreamOptions(req));
  upstream.on('upgrade', (response, peer, peerHead) => {
    const lines = [`HTTP/1.1 ${response.statusCode} ${response.statusMessage}`];
    for (let i = 0; i < response.rawHeaders.length; i += 2) lines.push(`${response.rawHeaders[i]}: ${response.rawHeaders[i + 1]}`);
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (peerHead.length) socket.write(peerHead);
    if (head.length) peer.write(head);
    socket.pipe(peer).pipe(socket);
    peer.on('error', () => socket.destroy());
    peer.on('close', () => socket.destroy());
    socket.on('close', () => peer.destroy());
  });
  // Refused: no upgrade, an ordinary answer.
  upstream.on('response', (response) => {
    response.resume();
    socket.end(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\nConnection: close\r\n\r\n`);
  });
  upstream.on('error', () => socket.destroy());
  upstream.end();
});

if (caddy) {
  const path = '/run/pi-caddy/http.sock';
  rmSync(path, { force: true });
  server.listen(path);
} else {
  server.listen(8800, '0.0.0.0');
}
