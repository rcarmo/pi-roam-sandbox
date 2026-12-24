# pi-roam-sandbox

[Pi Roam](https://pi.dev/roam) in a container, with its web UI ready to use: no account, no password, and a toolbox its
agents can extend.

> [!WARNING]
> **Anyone who can reach the port becomes the owner.** They can run commands as root in the container and use every
> credential in it, including model providers and GitHub. It listens on localhost by default. Only open it to a network
> you trust, and never to the Internet.

## Quick start

You need Docker with Compose, on Linux arm64 or x86-64.

```sh
git clone https://github.com/rcarmo/pi-roam-sandbox
cd pi-roam-sandbox
docker compose up -d --build
```

Open **<https://localhost:8799/local-login>**, accept the self-signed certificate, and add a model provider.

Use `/local-login` the first time in each browser. After that, <https://localhost:8799/> stays signed in.

## What's inside

- Pi Roam, from its official installer
- build-essential, git and the OpenSSH client
- Homebrew, GitHub CLI (`gh`), Node.js, npm and Bun
- Chromium, with its sandbox working, so agents can use a browser without `--no-sandbox`
- passwordless `sudo` for the `pi` user, so agents can install packages

## Open it on your LAN

Copy `.env.example` to `.env`, and use your machine's own address and name:

```sh
BIND_ADDRESS=192.168.1.10
ALLOWED_HOSTS=localhost,127.0.0.1,192.168.1.10,myhost.local
```

Then run `docker compose up -d` and open `https://192.168.1.10:8799/local-login`. The certificate is made again when
`ALLOWED_HOSTS` changes. With a LAN address in `BIND_ADDRESS`, `localhost` no longer works.

| Setting | Default | |
| --- | --- | --- |
| `BIND_ADDRESS` | `127.0.0.1` | Address to listen on |
| `PORT` | `8799` | Port on the host |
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
rexweb view https://myhost:8799/local-login --label "Pi Roam"
```

By default, pages on the same host name may embed Pi Roam, on any port. If rexweb is on another host name, add its origin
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

Pi Roam listens only on loopback, and its page needs a secure context. The gateway adds HTTPS, refuses unknown host names,
and adapts Pi Roam's security headers to the address you use. At `/local-login` it asks the `pi-roam` command for a
one-time owner link and follows it. Pi Roam itself is not modified.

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

With the container running, `./test.sh` checks the page, sign-in, host check and tools. Pass the address if you changed it.
CI runs it on arm64 and x86-64.

## License

[MIT](LICENSE), for the files in this repository. Pi Roam is made by Earendil Inc., and this project is not affiliated
with them. The image downloads Pi Roam and the other tools when you build it; each has its own license.
