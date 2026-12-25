---
name: rexweb-embed
description: Show a pi-roam-sandbox container in a rexweb viewer pane. Use to open or reopen Pi Roam in rexweb, or when its pane is blank, refuses to load, or hangs on "Signing in…".
---

# Show Pi Roam in rexweb

[rexweb](https://github.com/rcarmo/rexweb) serves web terminals and viewer panes. Start the
[pi-roam-sandbox](https://github.com/rcarmo/pi-roam-sandbox) container, then run this in a rexweb terminal:

```sh
scripts/open.sh https://myhost:8799/             # new pane
scripts/open.sh https://myhost:8799/ -b BLOCK    # existing pane
```

`scripts/` is in this skill's directory. Use the host name rexweb is open on, and the port from the sandbox's `.env`
(default 8799). Pane IDs change between sessions: list them with `rexweb blocks --json` before using `-b`.

In open mode, both can use the same host name. With Caddy, explicitly allow the rexweb origin in `FRAME_ANCESTORS` and install the client certificate first.

- Open the URL directly. A local HTML file with an iframe does not work: rexweb gives such files no origin, so Pi Roam
  refuses the frame.
- An iframe can't show a certificate warning. Accept the self-signed certificate once in a normal tab, at the same host
  and port.

## If it doesn't load

| Symptom | Fix |
| --- | --- |
| Works in a tab, blank in the pane | Accept the certificate in a tab on the same host name and port, then reload the pane |
| "will not allow … if another site has embedded it" | Use one host name for both, or add rexweb's origin to `FRAME_ANCESTORS` |
| "Host not allowed" | Add the host name to `ALLOWED_HOSTS` |
| Stuck on "Signing in…" | The browser blocks storage in the frame: use one host name for both, or relax tracking protection |
| Signed out | Select **Open Pi Roam** in a tab, then reload the pane |
| rexweb refuses the URL | Check rexweb's `-viewer-policy`: `workspace` allows no URLs, and the default `trusted-url` needs `-isolation host` |

`FRAME_ANCESTORS` and `ALLOWED_HOSTS` are in the sandbox's `.env`. Applying them with `docker compose up -d` recreates the
container and interrupts running agents, so ask first. To see who may frame it:

```sh
curl -ksSI https://myhost:8799/ | grep -ioE 'x-frame.*|frame-ancestors [^;]+'
```
