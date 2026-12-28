import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeHosts, permitted, upstreamHeaders } from './gateway-config.mjs';

const env = { SIGN_IN_MODE: 'native', ALLOWED_HOSTS: 'pi.test,pi.lan', PORT: '8799' };
const hosts = nativeHosts(env);
const request = (host, ...others) => ({ headers: { host }, headersDistinct: { host: [host, ...others] } });
const headers = {
  host: 'pi.test:8799', origin: 'https://pi.test:8799', referer: 'https://pi.test:8799/path',
};
const forged = {
  forwarded: 'for=example', 'x-forwarded-host': 'localhost', 'x-forwarded-proto': 'http',
  'x-pi-radius-id': 'fake', 'x-sandbox-proof': 'fake',
};

test('native admits only one exact configured browser authority', () => {
  assert.deepEqual(hosts, ['pi.test:8799', 'pi.lan:8799']);
  for (const host of hosts) assert.ok(permitted(request(host), hosts));
  for (const host of ['pi.test', 'pi.test:8800', 'pi.test:08799', 'localhost:8799', '127.0.0.1:8799',
    'other.test:8799', 'pi.test:8799@other.test', 'pi.test:8799/path', '']) {
    assert.equal(permitted(request(host), hosts), false);
  }
  assert.equal(permitted(request(hosts[0], hosts[1]), hosts), false);
  assert.deepEqual(nativeHosts({ ...env, PORT: '443' }), ['pi.test', 'pi.lan']);
  assert.deepEqual(nativeHosts({ ...env, CADDY_ORIGIN: 'https://caddy.test:8799' }), ['caddy.test:8799']);
});

test('invalid configuration never falls back to open relay', () => {
  for (const ALLOWED_HOSTS of ['', 'pi.test,', 'localhost', 'a.localhost', '127.0.0.2', '127.1', '0.0.0.0',
    'pi.test:8799', 'user@pi.test', 'pi.test.', 'pi.test/']) assert.throws(() => nativeHosts({ ...env, ALLOWED_HOSTS }));
  for (const PORT of ['0', '65536', '1e3', '0443']) assert.throws(() => nativeHosts({ ...env, PORT }));
  for (const SIGN_IN_MODE of ['', 'typo']) assert.throws(() => nativeHosts({ ...env, SIGN_IN_MODE }));
  assert.throws(() => nativeHosts({ ...env, CADDY_ORIGIN: 'https://pi.test:8800' }));
});

test('native HTTP and upgrades preserve browser metadata, never relay metadata', () => {
  for (const extra of [{}, { connection: 'Upgrade', upgrade: 'websocket' }]) {
    assert.deepEqual(upstreamHeaders({ ...headers, ...forged, ...extra }), { ...headers, ...extra });
  }
});

test('default relay keeps proof-bound forwarding and Caddy origin checks', () => {
  const relay = nativeHosts({});
  assert.deepEqual(relay, []);
  assert.ok(permitted(request('localhost:8799'), relay, undefined, new Set(['localhost'])));
  assert.equal(permitted(request('pi.test:8800'), relay, headers.origin), false);
  assert.ok(permitted(request(headers.host), relay, headers.origin));
  assert.deepEqual(upstreamHeaders({ ...headers, ...forged }, 'generated'), {
    ...headers, host: 'localhost:8799', 'x-forwarded-host': headers.host, 'x-sandbox-proof': 'generated',
  });
});
