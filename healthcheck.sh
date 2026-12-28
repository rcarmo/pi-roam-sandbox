#!/bin/bash
set -eu
ALLOWED_HOSTS=${ALLOWED_HOSTS:-localhost,127.0.0.1}
if [ -n "${CADDY_ORIGIN:-}" ]; then
  CADDY_ORIGIN=${CADDY_ORIGIN%:443}
  exec curl -fsS --unix-socket /run/pi-caddy/http.sock -o /dev/null -H "Host: ${CADDY_ORIGIN#https://}" http://localhost/
fi
if [ "${SIGN_IN_MODE:-relay}" = native ]; then
  host=${ALLOWED_HOSTS%%,*}
  port=${PORT:-8799}
  cert=/tls/cert.pem
  [ -r "$cert" ] || cert=$HOME/.config/pi-roam-sandbox/tls/cert.pem
  exec curl -fsS --noproxy '*' --cacert "$cert" --connect-to "$host:$port:127.0.0.1:8800" -o /dev/null "https://$host:$port/"
fi
exec curl -fksS -o /dev/null -H "Host: ${ALLOWED_HOSTS%%,*}:8800" https://localhost:8800/
