#!/bin/bash
set -eu
ALLOWED_HOSTS=${ALLOWED_HOSTS:-localhost,127.0.0.1}
if [ -n "${CADDY_ORIGIN:-}" ]; then
  CADDY_ORIGIN=${CADDY_ORIGIN%:443}
  exec curl -fsS --unix-socket /run/pi-caddy/http.sock -o /dev/null -H "Host: ${CADDY_ORIGIN#https://}" http://localhost/
fi
exec curl -fksS -o /dev/null -H "Host: ${ALLOWED_HOSTS%%,*}:8800" https://localhost:8800/
