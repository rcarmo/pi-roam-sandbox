#!/bin/bash
# Checks a running sandbox: ./test.sh [https://localhost:8799]
set -euo pipefail
url=${1:-https://localhost:8799}
check() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: expected $3, got $2"; exit 1; fi; }
code() { curl -ksS -o /dev/null -w '%{http_code}' "$@" || true; }

for _ in $(seq 120); do [ "$(code "$url/" 2>/dev/null)" = 200 ] && break; sleep 2; done
check 'page' "$(code "$url/")" 200
check 'unknown host refused' "$(code -H 'Host: untrusted.example' "$url/")" 403
check 'no browser token' "$(code "$url/_pi-roam/signed-in")" 401
check 'wrong origin refused' "$(code -H 'Origin: https://untrusted.example' -X POST "$url/_pi-roam/sign-in/sandbox/")" 403
check 'unmarked loopback refused' "$(docker compose exec -T pi-roam curl -sS -o /dev/null -w '%{http_code}' \
  -H 'X-Forwarded-Host: localhost' http://127.0.0.1:8799/_pi-roam/sign-in/sandbox/)" 403
login=$(curl -ksS -o /dev/null -w '%{http_code} %{redirect_url}' "$url/local-login")
check 'sandbox sign-in' "${login%%#*}" "302 $url/_pi-roam/sign-in/sandbox/"
docker compose exec -T pi-roam bash -lc '
  set -e
  [ "$(sudo -n whoami)" = root ]
  for tool in pi-roam brew gh bun node npm git gcc make rg ssh; do command -v $tool >/dev/null || { echo "missing: $tool"; exit 1; }; done
  touch ~/.write-test && rm ~/.write-test'
echo 'ok    tools, sudo and home'
page=$(docker compose exec -T pi-roam timeout 60 chromium --headless --disable-gpu --dump-dom 'data:text/html,<p>rendered</p>' 2>/dev/null || true)
check 'chromium with its sandbox' "$(grep -o '<p>rendered</p>' <<<"$page" || true)" '<p>rendered</p>'

if docker compose config --services | grep -qx docker; then
  docker compose exec -T pi-roam bash -lc '
    set -e
    for _ in $(seq 30); do docker info >/dev/null 2>&1 && break; sleep 2; done
    docker info --format "{{.SecurityOptions}}" | grep -q rootless
    dir=$(mktemp -d ~/.docker-test.XXXX); trap "rm -rf $dir" EXIT; cd "$dir"
    printf "FROM alpine\nRUN echo built > /msg\n" > Dockerfile
    docker build -q -t sandbox-test . >/dev/null
    docker run --rm -v "$dir:/w" sandbox-test cp /msg /w/out
    [ "$(cat out)" = built ]
    docker rmi sandbox-test >/dev/null'
  echo 'ok    docker: rootless, build, run and bind mount'
fi
