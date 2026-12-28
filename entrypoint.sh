#!/bin/bash
# Runs Pi Roam and the HTTPS gateway; if either ends, the container ends.
set -euo pipefail

# Docker creates a missing bind-mount folder as root.
[ -w "$HOME" ] || sudo chown "$(id -u):$(id -g)" "$HOME"
for f in .bashrc .profile; do [ -e "$HOME/$f" ] || cp "/etc/skel/$f" "$HOME/$f"; done

# Only seed a new Pi. Never replace settings or reintroduce a removed provider on restart.
if [ "${SEED_CONFIG:-}" = 1 ] && [ ! -e "$HOME/.local/share/pi/pis/default" ]; then
  config=$HOME/.config/pi/server/default
  [ -r /seed/models.json ] && [ -r /seed/pi.json ] || { echo "Missing seed/models.json or seed/pi.json" >&2; exit 1; }
  mkdir -p "$config"
  for file in models.json pi.json; do
    if [ ! -e "$config/$file" ]; then
      install -m 600 "/seed/$file" "$config/$file"
    fi
  done
fi

# Your own certificate in /tls wins; otherwise a self-signed one is kept in the persistent home.
export ALLOWED_HOSTS=${ALLOWED_HOSTS:-localhost,127.0.0.1}
hostsPattern='^([a-z0-9.-]+|\[[0-9a-f:]+\])(,([a-z0-9.-]+|\[[0-9a-f:]+\]))*$'
if [ -z "${CADDY_ORIGIN:-}" ] && ! [[ $ALLOWED_HOSTS =~ $hostsPattern ]]; then
  echo "Invalid ALLOWED_HOSTS: use lower-case host names or IP addresses separated by commas" >&2
  exit 1
fi
[[ ${START_APP:-home} =~ ^(home|coding)$ ]] || { echo "Invalid START_APP" >&2; exit 1; }
if [ -n "${CADDY_ORIGIN:-}" ]; then export CADDY_ORIGIN=${CADDY_ORIGIN%:443}; fi
node=/opt/pi/.local/share/pi/install/current/node/bin/node
# Validate before either listener starts. Derive this even if the caller supplied it.
nativeHosts=$("$node" /gateway-config.mjs)
if [ -n "${CADDY_ORIGIN:-}" ]; then
  [ -w /run/pi-caddy ] || sudo chown pi:pi /run/pi-caddy
  [[ $CADDY_ORIGIN =~ ^https://[a-z0-9.-]+(:[0-9]{1,5})?$ ]] || { echo "Invalid CADDY_ORIGIN" >&2; exit 1; }
elif [ -r /tls/cert.pem ] && [ -r /tls/key.pem ]; then
  export TLS_DIR=/tls
else
  export TLS_DIR=$HOME/.config/pi-roam-sandbox/tls
  if [ "$(cat "$TLS_DIR/hosts" 2>/dev/null)" != "$ALLOWED_HOSTS" ] ||
    ! openssl x509 -in "$TLS_DIR/cert.pem" -noout -checkend 604800 >/dev/null 2>&1; then
    echo "Making a self-signed certificate for $ALLOWED_HOSTS"
    san=
    IFS=, read -ra hosts <<<"$ALLOWED_HOSTS"
    for host in "${hosts[@]}"; do
      if [[ $host == \[*\] ]]; then san+=",IP:${host:1:-1}"
      elif [[ $host =~ ^[0-9.]+$ ]]; then san+=",IP:$host"
      else san+=",DNS:$host"; fi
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

args=()
if [ "${SIGN_IN_MODE-relay}" = native ]; then
  [ -n "$nativeHosts" ] || { echo 'Missing native authorities' >&2; exit 1; }
  # Older images lack --public-host. Their Http registry accepts the same list.
  export SANDBOX_NATIVE_HOSTS=$nativeHosts
  if [[ $(pi-roam --help 2>&1) == *--public-host* ]]; then
    first=${nativeHosts%%,*}
    args+=(--public-host "$first")
    SANDBOX_NATIVE_HOSTS=${nativeHosts#"$first"}
    SANDBOX_NATIVE_HOSTS=${SANDBOX_NATIVE_HOSTS#,}
  fi
else
  (umask 077; openssl rand -hex 32 | tr -d "\n" > /run/pi-sandbox/proof)
fi
pi-roam server --port 8799 "${args[@]}" > >(sed -u -E 's@/_pi-roam/sign-in/owner/#[^[:space:]]+@/_pi-roam/sign-in/owner/#[redacted]@g') 2>&1 &
server=$!
"$node" /gateway.mjs &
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
