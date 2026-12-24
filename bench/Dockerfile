# A Linux desktop without a screen, with Herdr and a stand-in for Claude Code: the window is tried here with a mouse while the person works on the Mac.
FROM ubuntu:24.04
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
  ca-certificates curl tar git rsync unzip zsh xvfb xdotool openbox imagemagick ffmpeg x11-utils xclip dbus fontconfig procps \
  fonts-inter fonts-jetbrains-mono fonts-dejavu-core libvulkan1 mesa-vulkan-drivers libxkbcommon0 libxkbcommon-x11-0 \
  libwayland-client0 libx11-xcb1 libxcb1 libasound2t64 libssl3t64 && rm -rf /var/lib/apt/lists/*
ENV HOME=/root PATH=/root/.local/bin:/root/.bun/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
  DISPLAY=:7 SHELL=/bin/zsh LANG=C.UTF-8 XDG_RUNTIME_DIR=/tmp/xdg DO_NOT_TRACK=1 HERDR_TELEMETRY=0
RUN curl -fsSL https://releases.herdr.dev/app/install.sh | sh && curl -fsSL https://bun.sh/install | bash >/dev/null
# The browser that draws web pages in the panel. Ubuntu's own package is a wrapper around snap, which has no place in a container.
RUN apt-get update -qq && cd /tmp && bunx playwright install --with-deps --no-shell chromium >/dev/null && ln -s "$(find /root/.cache/ms-playwright -type f -name chrome | head -1)" /usr/local/bin/chromium && rm -rf /var/lib/apt/lists/*
CMD ["sleep", "infinity"]
