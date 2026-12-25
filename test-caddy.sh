#!/bin/bash
# Start a disposable seeded Pi and Caddy with a one-use client CA. Run after building the image.
set -euo pipefail
work=$(mktemp -d)
export PORT=19827 BIND_ADDRESS=127.0.0.1 CADDY_HOST=localhost CLIENT_CA=$work/ca.pem
unset START_APP
export SEED_DIR=$PWD/examples ALLOWED_HOSTS=localhost FRAME_ANCESTORS=none
cat > "$work/test.yaml" <<'YAML'
services:
  pi-roam:
    volumes:
      - test-home:/home/pi
volumes:
  test-home:
YAML
compose() {
  docker compose -p "sandbox-test-$$" --env-file /dev/null -f compose.yaml -f compose.caddy.yaml \
    -f compose.seed.yaml -f "$work/test.yaml" "$@"
}
cleanup() {
  compose down -v
  rm -r "$work"
}
trap cleanup EXIT
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 -subj /CN=Issuer \
  -keyout "$work/ca.key" -out "$CLIENT_CA"
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj /CN=Operator \
  -keyout "$work/client.key" -out "$work/client.csr"
openssl x509 -req -in "$work/client.csr" -CA "$CLIENT_CA" -CAkey "$work/ca.key" -days 1 \
  -extfile <(echo extendedKeyUsage=clientAuth) -out "$work/client.pem"
# Caddy alone must start in Coding; the seed overlay is independent.
docker compose --env-file /dev/null -f compose.yaml -f compose.caddy.yaml config |
  grep -E '^ +START_APP: coding$'
compose up -d --no-build
pi() { compose exec -T pi-roam "$@"; }
[ -z "$(docker port "$(compose ps -q pi-roam)")" ]
pi bash -c '! curl -sk https://localhost:8800/ >/dev/null'
pi pi-roam config check >/dev/null
pi bash -c 'cd ~/.config/pi/server/default && grep -q lab-model models.json && echo "// kept" >> pi.json'
compose restart pi-roam
pi bash -c 'grep -q "// kept" ~/.config/pi/server/default/pi.json'
url=https://localhost:$PORT
client() { curl -ksS --max-time 10 --cert "$work/client.pem" --key "$work/client.key" "$@"; }
for _ in $(seq 60); do client -fo /dev/null "$url/" 2>/dev/null && break; sleep 2; done
client -fo /dev/null "$url/"
for path in / /local-login /_pi-roam/sign-in/sandbox/ /chord; do
  if curl -ks --max-time 10 -o /dev/null "$url$path"; then echo "Expected TLS rejection at $path"; exit 1; fi
done
[ "$(client -o /dev/null -w '%{http_code}' "$url/_pi-roam/sign-in/sandbox/")" = 200 ]
[ "$(client -o /dev/null -w '%{http_code}' -X POST -H 'Origin: https://untrusted.example' "$url/_pi-roam/sign-in/sandbox/")" = 403 ]
echo 'ok    private socket, seed on first boot only, client certificates and origin checks'
