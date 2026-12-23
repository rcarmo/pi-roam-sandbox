#!/bin/bash
# Runs Pi Roam and the HTTPS gateway; if either ends, the container ends.
set -euo pipefail

# Docker creates a missing bind-mount folder as root.
[ -w "$HOME" ] || sudo chown "$(id -u):$(id -g)" "$HOME"
for f in .bashrc .profile; do [ -e "$HOME/$f" ] || cp "/etc/skel/$f" "$HOME/$f"; done

# Your own certificate in /tls wins; otherwise a self-signed one is kept in the persistent home.
export ALLOWED_HOSTS=${ALLOWED_HOSTS:-localhost,127.0.0.1}
if [ -r /tls/cert.pem ] && [ -r /tls/key.pem ]; then
  export TLS_DIR=/tls
else
  export TLS_DIR=$HOME/.config/pi-roam-sandbox/tls
  if [ "$(cat "$TLS_DIR/hosts" 2>/dev/null)" != "$ALLOWED_HOSTS" ] ||
    ! openssl x509 -in "$TLS_DIR/cert.pem" -noout -checkend 604800 >/dev/null 2>&1; then
    echo "Making a self-signed certificate for $ALLOWED_HOSTS"
    san=
    IFS=, read -ra hosts <<<"$ALLOWED_HOSTS"
    for host in "${hosts[@]}"; do
      if [[ $host =~ ^[0-9.]+$ ]]; then san+=",IP:$host"; else san+=",DNS:$host"; fi
    done
    (
      umask 077
      mkdir -p "$TLS_DIR"
      openssl req -x509 -newkey rsa:3072 -nodes -days 825 -subj "/CN=pi-roam-sandbox" \
        -addext "subjectAltName=${san#,}" -keyout "$TLS_DIR/key.pem" -out "$TLS_DIR/cert.pem" 2>/dev/null
      printf '%s' "$ALLOWED_HOSTS" >"$TLS_DIR/hosts"
    )
  fi
fi

pi-roam server --port 8799 &
server=$!
/opt/pi/.local/share/pi/install/current/node/bin/node /gateway.mjs &
gateway=$!
stop() { kill "$server" "$gateway" 2>/dev/null || true; }
trap stop INT TERM

# The page is built at start. If that build crashes, Pi Roam answers 503 until a restart, so end the container and let
# the restart policy start it again. The time counts from Pi Roam's first answer.
(
  answered=
  while kill -0 "$server" 2>/dev/null; do
    code=$(curl -s -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:8799/ || true)
    [ "$code" = 200 ] && exit 0
    [ "$code" = 000 ] || answered=${answered:-$SECONDS}
    if [ -n "$answered" ] && [ $((SECONDS - answered)) -ge 60 ]; then
      echo "Pi Roam's page did not build (HTTP $code): restarting" >&2
      kill "$server" "$gateway" 2>/dev/null
      exit 1
    fi
    sleep 2
  done
) &

status=0
wait -n "$server" "$gateway" || status=$?
stop
wait || true
exit "$status"
