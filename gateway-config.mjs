// Pi accepts one --public-host. The sandbox facet contributes any additional
// authorities from this same list. Never derive an admission from a request.
export function nativeHosts(env) {
  const mode = env.SIGN_IN_MODE ?? 'relay';
  if (mode === 'relay') return [];
  if (mode !== 'native') throw Error('SIGN_IN_MODE must be relay or native');
  const port = env.PORT ?? '8799';
  if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) throw Error('Invalid PORT');
  const suffix = port === '443' ? '' : `:${port}`;
  const names = env.CADDY_ORIGIN ? [new URL(env.CADDY_ORIGIN).hostname] : (env.ALLOWED_HOSTS ?? '').split(',');
  const hosts = names.map(name => {
    // Match Pi's hostNameOf grammar. Reject URL aliases (including noncanonical
    // IPv4), loopback and unspecified addresses even on a different port.
    if (name.length > 253 || !name.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
        /(^|\.)localhost$|^127\.|^0\.0\.0\.0$/.test(name) || new URL(`https://${name}`).hostname !== name) {
      throw Error('Native sign-in requires non-loopback DNS names or IPv4 addresses without ports');
    }
    return name + suffix;
  });
  if (env.CADDY_ORIGIN && env.CADDY_ORIGIN !== `https://${hosts[0]}`) throw Error('CADDY_ORIGIN must match PORT');
  return [...new Set(hosts)];
}

export function permitted(req, native, caddy, allowed) {
  const host = req.headers.host;
  if (native.length) return req.headersDistinct.host?.length === 1 && native.includes(host);
  if (!host || !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::[0-9]{1,5})?$/.test(host)) return false;
  try {
    const url = new URL(`https://${host}`);
    if (url.host !== host) return false;
    return caddy ? url.origin === caddy : allowed.has(url.hostname);
  } catch { return false; }
}

// HTTP and WebSocket upgrades use the same path. Only relay mode has a proof.
export function upstreamHeaders(input, proof) {
  const headers = { ...input };
  for (const name of Object.keys(headers)) {
    if (name === 'forwarded' || name.startsWith('x-forwarded-') || name.startsWith('x-pi-radius-') ||
        name === 'x-sandbox-proof') delete headers[name];
  }
  if (proof !== undefined) {
    headers.host = 'localhost:8799';
    headers['x-forwarded-host'] = input.host;
    headers['x-sandbox-proof'] = proof;
  }
  return headers;
}

if (import.meta.main) console.log(nativeHosts(process.env).join(','));
