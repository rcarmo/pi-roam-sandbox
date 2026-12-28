#!/bin/bash
# Disposable Pi: no published ports, external network, real home or credentials.
set -euo pipefail
image=${1:-pi-roam-sandbox}
id=$(docker run -d --network none -e SIGN_IN_MODE=native -e PORT=8799 \
  -e ALLOWED_HOSTS=pi.test,second.test "$image")
cleanup() { docker stop -t 10 "$id" >/dev/null; docker rm -v "$id" >/dev/null; }
trap cleanup EXIT
docker exec -i "$id" bash -s <<'CHECK'
set -euo pipefail
for _ in $(seq 120); do
  if /healthcheck.sh 2>/dev/null; then break; fi
  sleep 1
done
/healthcheck.sh
test ! -e /run/pi-sandbox/proof
cert=$HOME/.config/pi-roam-sandbox/tls/cert.pem
check() {
  local expected=$1 path=$2; shift 2
  local actual
  actual=$(curl -sS --max-time 10 --noproxy '*' --cacert "$cert" --http1.1 \
    --connect-to "$host:8799:127.0.0.1:8800" -o /dev/null -w '%{http_code}' "https://$host:8799$path" "$@")
  if [[ $actual != "$expected" ]]; then echo "$path: expected $expected, got $actual" >&2; exit 1; fi
}
for host in pi.test second.test; do
  check 200 / -H "Origin: https://$host:8799"
  check 200 /_pi-roam/sign-in/owner/
  check 404 /_pi-roam/sign-in/sandbox/ -H 'X-Sandbox-Proof: forged' -H 'X-Forwarded-Host: localhost'
  check 403 / -H 'Origin: https://other.test:8799'
  check 403 / -H 'Host: localhost:8799'
  check 403 / -H 'Host: pi.test'
  check 403 / -H 'Host: pi.test:8800'
  check 403 / -H 'Host: other.test:8799'
  ws=(-H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H "Sec-WebSocket-Key: $(openssl rand -base64 16)")
  # A same-origin upgrade reaches Pi's authentication gate; no sign-in is supplied.
  check 401 /chord "${ws[@]}" -H "Origin: https://$host:8799"
  check 403 /chord "${ws[@]}" -H 'Origin: https://other.test:8799'
  check 403 /chord "${ws[@]}" -H 'Host: localhost:8799'
done
echo 'ok    native Pi HTTPS and WebSocket admission'
CHECK
