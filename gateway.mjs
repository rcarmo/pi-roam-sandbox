// HTTPS and WebSocket gateway to Pi Roam's loopback listener, with a passwordless owner sign-in at /local-login.
// Anyone who can reach this port becomes the owner. Never expose it to the Internet.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';

const LOCAL = 'localhost:8799';
const allowed = new Set((process.env.ALLOWED_HOSTS || 'localhost,127.0.0.1').split(',').map((host) => host.trim()));
const extraFramers = (process.env.FRAME_ANCESTORS || '').trim();

/**
 * Who may show Pi Roam in an iframe: pages on the host name it is opened with, on any port (rexweb beside it), and
 * FRAME_ANCESTORS. `none` allows nobody. Plain HTTP pages count only on this machine.
 */
function framers(host) {
  if (extraFramers === 'none') return '';
  const { hostname } = new URL(`https://${host}`);
  const own = [`https://${hostname}:*`];
  if (hostname === 'localhost' || hostname === '127.0.0.1') own.push(`http://${hostname}:*`);
  return [...own, extraFramers].join(' ').trim();
}

/** Guards against DNS rebinding: only the configured host names are served. */
function permitted(req) {
  try { return allowed.has(new URL(`https://${req.headers.host}`).hostname); } catch { return false; }
}

/** The request as Pi Roam expects it. Only our own origin is translated, so Pi Roam still sees and refuses others. */
function upstreamOptions(req) {
  const headers = { ...req.headers, host: LOCAL };
  const own = `https://${req.headers.host}`;
  if (headers.origin === own) headers.origin = `http://${LOCAL}`;
  if (headers.referer?.startsWith(`${own}/`)) headers.referer = `http://${LOCAL}${headers.referer.slice(own.length)}`;
  for (const name of Object.keys(headers)) if (name === 'forwarded' || name.startsWith('x-forwarded-')) delete headers[name];
  return { hostname: '127.0.0.1', port: 8799, path: req.url, method: req.method, headers };
}

function downstreamHeaders(req, response) {
  const headers = { ...response.headers };
  const { host } = req.headers;
  let csp = headers['content-security-policy'];
  if (typeof csp === 'string') {
    csp = csp.replaceAll(`http://${LOCAL}`, `https://${host}`).replaceAll(`ws://${LOCAL}`, `wss://${host}`);
    // X-Frame-Options cannot name an origin, so frame-ancestors alone speaks when there are framers.
    const allowedFramers = framers(host);
    if (allowedFramers && /frame-ancestors [^;]+/.test(csp)) {
      delete headers['x-frame-options'];
      csp = csp.replace(/frame-ancestors ([^;]+)/, (_, own) =>
        `frame-ancestors ${own.trim() === "'none'" ? '' : `${own.trim()} `}${allowedFramers}`);
    }
    headers['content-security-policy'] = csp;
  }
  if (headers.location?.startsWith(`http://${LOCAL}/`)) headers.location = headers.location.slice(`http://${LOCAL}`.length);
  return headers;
}

/** Asks Pi Roam's own command for a one-time owner link and follows it. */
function localLogin(res) {
  execFile('pi-roam', [], { timeout: 30_000 }, (error, stdout) => {
    const link = /https?:\/\/\S+/.exec(stdout ?? '');
    if (error || !link) {
      res.writeHead(503, { 'Retry-After': '5' }).end('Pi Roam is starting. Refresh in a few seconds.');
      return;
    }
    const { pathname, search, hash } = new URL(link[0]);
    res.writeHead(302, { Location: pathname + search + hash, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
  });
}

const tls = process.env.TLS_DIR || '/tls';
const server = https.createServer({ key: readFileSync(`${tls}/key.pem`), cert: readFileSync(`${tls}/cert.pem`) }, (req, res) => {
  if (!permitted(req)) { res.writeHead(403).end('Host not allowed. Add it to ALLOWED_HOSTS.'); return; }
  if (req.method === 'GET' && req.url === '/local-login') { localLogin(res); return; }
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
});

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

server.listen(8800, '0.0.0.0');
