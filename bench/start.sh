# Inside the container: a small life to look at, then the window. bench/bench up runs it.
set -e
mkdir -p "$XDG_RUNTIME_DIR" ~/.claude ~/.local/bin; chmod 700 "$XDG_RUNTIME_DIR"; touch ~/.zshrc
echo '{"model":"opus","effortLevel":"medium","permissions":{"defaultMode":"bypassPermissions"}}' > ~/.claude/settings.json
git config --global user.name bench; git config --global user.email bench@example.com; git config --global init.defaultBranch main; git config --global --add safe.directory '*'
for p in shop site; do
  mkdir -p ~/work/$p/src; cd ~/work/$p; git init -q
  printf '# %s\n\nPage copy goes here.\n' $p > README.md; echo 'export const price = 1;' > src/app.js
  # shellcheck disable=SC2016
  printf '%s\n' 'import { mail, site } from "./app.js";' '' 'export async function sendLink(user, token) {' '  const link = `${site}/login?token=${token}`;' '  mail.send(user.email, link);' '  return { sent: true };' '}' > src/login.js
  git add .; git commit -qm 'Initial commit'
done
rm -f /tmp/.X7-lock /tmp/.X11-unix/X7
# The keys belong to the window under test, not to the manager of windows.
mkdir -p ~/.config/openbox; python3 -c 'import re, sys; sys.stdout.write(re.sub("(?s)<keyboard>.*?</keyboard>", "<keyboard/>", open("/etc/xdg/openbox/rc.xml").read()))' > ~/.config/openbox/rc.xml
(setsid Xvfb :7 -screen 0 2600x1500x24 >/dev/null 2>&1 &); sleep 1; (setsid openbox >/dev/null 2>&1 &); sleep 0.5
sh /repo/bench/push.sh
cd ~/work/shop; (HERDR_APP_BENCH=/tmp/frames.jsonl setsid herdr-app >>/tmp/app.log 2>&1 &)
app=~/.config/herdr-app
for _ in $(seq 60); do [ -f $app/layouts/main.json ] && break; sleep 0.5; done
sleep 2; echo '{"zoom":1.5,"appearance":"light"}' > $app/settings.json
sh /repo/bench/push.sh
herdr-kitd setup /repo/herdr/mods/kit >/dev/null
sleep 1; herdr-app do layout.switch --name kit >/dev/null
for w in $(xdotool search --name .); do xdotool windowsize $w 2590 1470 windowmove $w 0 0 2>/dev/null || true; done
sleep 1; herdr-app do kit.new >/dev/null
# Herdr greets a new person: the kit's own window is what we came for.
sleep 1; xdotool mousemove 1754 344 click 1
