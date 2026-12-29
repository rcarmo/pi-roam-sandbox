# pi-roam-sandbox

[Pi Roam](https://pi.dev/roam) in a container, with its web UI ready to use: no account, no password, and a toolbox its
agents can extend.

> [!WARNING]
> **In the default open mode, anyone who can reach the port becomes the owner.** They can run commands as root in the container and use every
> credential in it, including model providers and GitHub. It listens on localhost by default. Only open it to a network
> you trust, and never to the Internet. For device authentication, use [Caddy](#authenticate-devices-with-caddy).

## Quick start

You need Docker with Compose, on Linux arm64 or x86-64.

```sh
git clone https://github.com/rcarmo/pi-roam-sandbox
cd pi-roam-sandbox
docker compose up -d --build
```

Open **<https://localhost:8799/>** and accept the self-signed certificate. The gateway signs you in as the
sandbox owner. On an empty Pi, Home offers a model provider. No Radius account is required.

Returning browsers reuse their sign-in. After signing out, choose **Open Pi Roam** to sign in again.
The old `/local-login` bookmark still works. Use it once if upgrading from an owner-link sign-in.

## Use Pi Roam’s own sign-in

To require a Pi sign-in instead of granting the sandbox owner to every admitted browser, use a fresh home and set
these values in `.env` before starting the container:

```sh
SIGN_IN_MODE=native
ALLOWED_HOSTS=pi.example.test,pi.lan
PORT=8799
HOME_DIR=./native-home
```

Use non-loopback DNS names or IPv4 addresses for this host. Point the names at the listening address and use a
certificate your browser trusts for them. The default bind address stays `127.0.0.1`. To reach it from another
machine, set `BIND_ADDRESS` to the appropriate LAN address. Keep the backend private.

1. Run `docker compose up -d --build`. Open `https://pi.example.test:8799/` using your actual name.
2. In a private terminal, run `docker compose exec pi-roam pi-roam login --link` to request a one-time owner link
   (older builds: `docker compose exec pi-roam pi-roam start`). Use the registered HTTPS origin, not a localhost
   URL. If only a loopback link is printed, replace just its origin with your trusted HTTPS origin. Never share or log
   the link. Retain console access for recovery.
3. Optionally install a trusted Local sign-in provider separately with `pi-roam plugin install <git-url>` inside
   the container. Follow its enrollment instructions from the direct HTTPS address. It is not bundled here.

Native mode accepts only the configured names **with the published port** (omit `:443` for standard HTTPS).
Pi’s `--public-host` registers the first authority on supported builds, and the sandbox plugin registers the rest
with Pi’s HTTP registry. The gateway preserves Host, Origin and Referer on HTTP and WebSocket requests. It strips
forwarding and relay headers and never sends an owner proof. `/local-login` and `/signed-out` return to `/`;
`START_APP` and `FRAME_ANCESTORS` overrides are relay-only. With the Caddy overlay use a non-loopback `CADDY_HOST`
instead of `ALLOWED_HOSTS`: Caddy still requires a client certificate, then Pi requires a separate sign-in.

Changing modes does not revoke previous sessions. Use separate homes or explicitly end unwanted sessions before
reusing one. Switching back to `relay` restores automatic owner access.

## Start with a model

To go straight to Coding on a **new** Pi, prepare the files before the first `docker compose up`:

```sh
cp -r examples seed
cp .env.example .env  # skip if you already have one
```

Edit `seed/models.json` to name a reachable endpoint and a model it serves. The example expects an
OpenAI-compatible service at `http://ollama:11434/v1` that ignores the placeholder key. The image does not run
Ollama. `localhost` inside the container refers to the container itself. Set the same model ID in `seed/pi.json`.
The `lab-model` provider key matches `pi.providers.compatible:lab-model` in Session defaults.

Set this in `.env`, then run `docker compose up -d --build`:

```sh
COMPOSE_FILE=compose.yaml:compose.seed.yaml
```

The seed copies missing files to `~/.config/pi/server/default/` with mode 0600 before a new Pi starts. It skips
existing Pis, including on restart. The overlay selects Coding for `/`; set `START_APP=home` to keep Pi's start app.
Explicit app and workspace links take precedence. Check the applied settings with `docker compose exec pi-roam pi-roam config check`.
A listed model still needs a working endpoint and, where required, a credential. Keep secrets out of the examples and Git.
For an existing home, configure the provider and Session defaults in Pi or edit the persistent files directly.

## Authenticate devices with Caddy

Caddy is optional. In default relay mode with Caddy, **`/` opens Coding directly**, even without a seed. Explicit app and workspace links
still work. Set `START_APP=home` if you prefer the launcher. Without a model, the first Send preserves the draft and
asks you to configure a provider.

This profile requires Docker Compose 2.24.4 or newer. It authenticates **every** request,
including `/local-login` and WebSocket upgrades, with a client certificate (mutual TLS). You can use your existing
device PKI. In relay mode, every accepted client certificate gets the same owner access. Use a dedicated CA.

1. Put the **public** client CA certificate in `tls/client-ca.pem`. Keep its signing key outside the sandbox.
   Install a client certificate and its private key in each authorised browser or device.
2. Set the following in `.env`. Use a lower-case DNS name pointing at the Docker host. Change the bind address
   only when ready to admit other devices.

```sh
COMPOSE_FILE=compose.yaml:compose.caddy.yaml
CADDY_HOST=pi.example.test
BIND_ADDRESS=127.0.0.1
PORT=8799
```

3. Run `docker compose up -d --build`. The example uses Caddy's internal CA for the **server** certificate.
   Export its public root and trust it on your client devices:

```sh
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./tls/caddy-root.crt
```

4. Open `https://pi.example.test:8799/`. Your browser may ask which client certificate to present.
   Pi does not ask for a second login. Verify that a browser without a certificate cannot open the site.

For both features, set `COMPOSE_FILE=compose.yaml:compose.seed.yaml:compose.caddy.yaml`. Append `:compose.docker.yaml`
if the agents also need Docker. Use one `COMPOSE_FILE` setting. With the default relay, removing the Caddy overlay restores **open mode**;
reset `BIND_ADDRESS` to `127.0.0.1` before doing that.

Only Caddy publishes a port. The gateway listens on a Unix socket shared with Caddy, with no TCP listener on 8800.
Keep the socket volume private. For an existing Caddy container, start only `pi-roam` with this overlay, mount the
project's `caddy-socket` volume at `/run/pi-caddy` and use the `reverse_proxy` line from `Caddyfile` **after** your
own authentication and operator allowlist. Preserve the external Host, Origin and Pi's bearer `Authorization` header.
Prefer cookie-based `forward_auth` here. HTTP Basic authentication competes for the same header as Pi.
Do not expose an unauthenticated route to the socket.

Signing out ends a Pi sign-in. To exclude a device, remove its access at Caddy, close existing connections and end
its Pi sign-ins. The example trusts every valid certificate from its issuer; use a different trust root if a device
key is compromised and you have no per-device revocation policy. Use separate homes for disposable and private Pis.

## What's inside

- Pi Roam, from its official installer
- build-essential, git, ripgrep and the OpenSSH client
- Homebrew, GitHub CLI (`gh`), Node.js, npm and Bun
- Chromium, with its sandbox working, so agents can use a browser without `--no-sandbox`
- passwordless `sudo` for the `pi` user, so agents can install packages

## Open it on your LAN without authentication

Copy `.env.example` to `.env`, and use your machine's own address and name:

```sh
BIND_ADDRESS=192.168.1.10
ALLOWED_HOSTS=localhost,127.0.0.1,192.168.1.10,myhost.local
```

Then run `docker compose up -d` and open `https://192.168.1.10:8799/`. The certificate is made again when
`ALLOWED_HOSTS` changes. With a LAN address in `BIND_ADDRESS`, `localhost` no longer works.

| Setting | Default | |
| --- | --- | --- |
| `BIND_ADDRESS` | `127.0.0.1` | Address to listen on |
| `PORT` | `8799` | Port on the host |
| `SIGN_IN_MODE` | `relay` | Automatic sandbox owner (`relay`) or Pi’s own sign-in (`native`) |
| `ALLOWED_HOSTS` | `localhost,127.0.0.1` | Host names and IPv4 addresses you open it with |
| `FRAME_ANCESTORS` | empty | More origins that may show it in an iframe; `none` allows nobody |
| `SHM_SIZE` | `1gb` | Limit of shared memory (`/dev/shm`), for browsers and databases |
| `HOME_DIR` | `./home` | Persistent home folder |

To use your own certificate, put `cert.pem` and `key.pem` in `tls/`, readable by UID 1000, and uncomment the mount in
`compose.yaml`.

## What is kept

`./home` is mounted as `/home/pi`. It holds Pi Roam's data, provider logins, SSH keys, your files, and packages from
`npm install -g` and `bun add -g`. **It contains credentials: keep it private.**

Packages from `apt-get` or `brew` are lost when the container is recreated. Add the ones you always want to the
`Dockerfile`.

## Docker for the agents

Off by default. To let agents build and run containers, add this to `.env`, then run `docker compose up -d`:

```sh
COMPOSE_FILE=compose.yaml:compose.docker.yaml
```

Ubuntu 23.10 and later refuses rootless containers without an AppArmor profile. Install the one here first, and add
`DOCKER_APPARMOR=pi-roam-docker` to `.env` too:

```sh
sudo cp pi-roam-docker.apparmor /etc/apparmor.d/pi-roam-docker
sudo apparmor_parser -r /etc/apparmor.d/pi-roam-docker
```

The agents get a rootless daemon of their own in a second container, never the host's Docker.

- Ports they publish are at `http://docker:PORT` from Pi Roam, not `localhost`.
- They can bind-mount only files under `/home/pi`.
- `docker run --privileged` and CPU or memory limits do not work.
- Images and volumes are kept in the `docker-data` volume. `docker compose down -v` deletes them.

The daemon's container runs without Docker's usual seccomp and AppArmor filters, so more of the host's kernel is exposed.
Turn it on only if you need it.

## Use GitHub from the container

```sh
docker compose exec pi-roam gh auth login
docker compose exec pi-roam gh auth setup-git
```

Prefer a fine-grained token with only the access your agents need.

## Update

Every tool is the latest at build time, so rebuilding without the cache updates them all, Pi Roam included. This
interrupts running agents.

```sh
docker compose build --pull --no-cache
docker compose stop
sudo tar -czf "home-$(date +%F).tar.gz" home
docker compose up -d
```

## Show it in rexweb

[rexweb](https://github.com/rcarmo/rexweb) serves web terminals with viewer panes, so you can keep Pi Roam beside your
shell. Accept Pi Roam's certificate once in a normal tab, then run this in a rexweb terminal, with the host name rexweb is
open on:

```sh
rexweb view https://myhost:8799/ --label "Pi Roam"
```

In open mode, pages on the same host name may embed Pi Roam on any port. Caddy mode disables embedding by default. If rexweb is on another host name, add its origin
to `FRAME_ANCESTORS`, such as `https://otherhost:8080`.

[`skills/rexweb-embed`](skills/rexweb-embed/SKILL.md) teaches a coding agent to do this. To install it:

```sh
mkdir -p ~/.agents/skills
cp -r skills/rexweb-embed ~/.agents/skills/
```

## How it works

```mermaid
flowchart LR
  B[Browser] -->|HTTPS, WebSocket| G
  subgraph Container
    G[gateway.mjs<br>:8800] -->|loopback HTTP| P[Pi Roam<br>:8799]
    P --> W[Session workers]
  end
  P --- H[(./home)]
```

The diagram shows open mode. With Caddy, the browser connects to Caddy over HTTPS and Caddy reaches the gateway
through its private socket. Pi Roam listens on loopback in both modes. In relay mode the gateway checks the host and marks each
forwarded request with a fresh per-start proof. The required `rcarmo.sandbox` server plugin verifies the mark and
supplies the external origin and owner identity through Pi's relay APIs. Pi checks the browser's real Origin and
issues its own revocable sign-in. The gateway no longer asks the CLI for an owner link. Pi Roam itself is unmodified.

Pi Roam builds its page at each start. On one arm64 board (CIX P1), esbuild sometimes crashes during that build and the
page answers 503. The container then ends after a minute, and Docker starts it again. If the page loads but says it
"couldn't load its frame", run `docker compose restart`.

Chromium's sandbox needs user namespaces, which Docker's default seccomp filter blocks. [`seccomp.json`](seccomp.json) is
that filter ([Moby](https://github.com/moby/moby) 26.1.5, Apache-2.0) with `clone` and `unshare` allowed. This exposes a
little more of the kernel to the container, but needs no extra capabilities. With plain `docker run`, pass
`--security-opt seccomp=seccomp.json`.

The container is not privileged and does not get the Docker socket. It does have ordinary network access, including to
your LAN. A container is a useful boundary, not a perfect one.

## Test

Run `node --test gateway.test.mjs` for gateway policy tests. After building the image, `./test-native.sh` starts
an isolated Pi without networking or a persistent home and checks HTTPS and WebSocket admission with certificate
verification. It removes its container on exit.

With the container running, `./test.sh` checks the page, sign-in, host check and tools. Pass the address if you changed it.
Use it in open mode. `./test-caddy.sh` starts a disposable seeded instance on port 19827 and checks certificate
enforcement, the socket and a restart. CI also runs `test-browser.cjs` on a disposable open Pi with sandboxed
Chromium and Playwright. The tests run on arm64 and x86-64.

## License

[MIT](LICENSE), for the files in this repository. Pi Roam is made by Earendil Inc., and this project is not affiliated
with them. The image downloads Pi Roam and the other tools when you build it; each has its own license.
