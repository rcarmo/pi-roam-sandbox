FROM debian:bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      build-essential ca-certificates curl file git openssh-client openssl procps ripgrep sudo unzip xz-utils \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -m -u 1000 -s /bin/bash pi \
 && echo 'pi ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/pi \
 && chmod 0440 /etc/sudoers.d/pi && visudo -c \
 && install -d -o pi -g pi /opt/pi /opt/bun /home/linuxbrew

# Tools live outside /home/pi: the persistent home is mounted over it at run time.
USER pi
SHELL ["/bin/bash", "-o", "pipefail", "-c"]

# Pi Roam (official installer, latest stable at build time)
RUN curl -fsSL https://pi.dev/roam/install.sh -o /tmp/install.sh \
 && HOME=/opt/pi sh /tmp/install.sh --yes --no-enroll \
 && rm /tmp/install.sh

# Homebrew, GitHub CLI, Node.js and npm. Pi Roam keeps using its own bundled Node.
RUN export HOME=/tmp/build NONINTERACTIVE=1 HOMEBREW_NO_ANALYTICS=1 && mkdir -p $HOME \
 && curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh | bash \
 && /home/linuxbrew/.linuxbrew/bin/brew install gh node \
 && /home/linuxbrew/.linuxbrew/bin/brew cleanup --prune=all \
 && rm -rf /tmp/build

# Bun (latest at build time)
RUN export HOME=/tmp/build && mkdir -p $HOME \
 && curl -fsSL https://bun.sh/install | BUN_INSTALL=/opt/bun bash \
 && rm -rf /tmp/build

USER root
# Chromium, with fonts. Its sandbox needs seccomp.json, which compose.yaml applies.
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-dejavu-core fonts-liberation fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/*

# Docker command, Compose and Buildx. They need the optional daemon in compose.docker.yaml.
COPY --from=docker:29-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker:29-cli /usr/local/libexec/docker/cli-plugins /usr/local/libexec/docker/cli-plugins

# Login shells reset PATH, so it is set for them too.
COPY tools-path.sh /etc/profile.d/tools-path.sh
COPY entrypoint.sh /entrypoint.sh
COPY healthcheck.sh /healthcheck.sh
COPY gateway.mjs gateway-config.mjs /
COPY sandbox-policy.json /etc/pi/pi.d/sandbox.json
COPY sandbox/ /opt/sandbox-plugins/sandbox/
RUN install -d -o pi -g pi -m 700 /run/pi-sandbox /run/pi-caddy
RUN chmod 755 /entrypoint.sh && chmod 644 /etc/profile.d/tools-path.sh /gateway.mjs

USER pi
# Packages added with `bun add -g` or `npm install -g` go to the persistent home.
ENV HOME=/home/pi \
    BUN_INSTALL=/home/pi/.bun \
    NPM_CONFIG_PREFIX=/home/pi/.npm-global \
    HOMEBREW_NO_ANALYTICS=1 \
    PATH=/opt/pi/.local/bin:/opt/bun/bin:/home/pi/.bun/bin:/home/pi/.npm-global/bin:/home/linuxbrew/.linuxbrew/bin:/home/linuxbrew/.linuxbrew/sbin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
WORKDIR /home/pi
EXPOSE 8800
HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=5 \
  CMD /healthcheck.sh
ENTRYPOINT ["/entrypoint.sh"]
