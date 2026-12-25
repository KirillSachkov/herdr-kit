# What a step can use. Coordinates are the picture's own: a shot is half of the screen.
at() { xdotool mousemove $(($1*2)) $(($2*2)); sleep 0.25; xdotool click "${3:-1}"; sleep "${4:-0.6}"; }   # at x y [button] [wait]
over() { xdotool mousemove $(($1*2)) $(($2*2)); sleep "${3:-0.5}"; }                                       # over x y [wait]
key() { xdotool key --delay 40 "$@"; sleep 0.4; }                                                         # key ctrl+shift+t
say() { printf %s "$1" | xclip -selection clipboard >/dev/null 2>&1; key ctrl+v; }                                        # any letters: xdotool types only Latin ones reliably
look() { sleep "${2:-0.6}"; import -window root -resize 50% "/shots/$1.png"; }                             # look name [wait]  ->  bench/shots/name.png
theme() { sed -i "s/\"appearance\": *\"[a-z]*\"/\"appearance\": \"$1\"/" ~/.config/herdr-app/settings.json; sleep 1.5; }   # theme dark|light
again() { pkill -x herdr-app; sleep 1; (cd ~/work/shop; HERDR_APP_BENCH=/tmp/frames.jsonl setsid herdr-app >>/tmp/app.log 2>&1 &); sleep 4; for w in $(xdotool search --name .); do xdotool windowsize $w 2590 1470 windowmove $w 0 0 2>/dev/null; done; sleep 1; }   # the window anew
# film name seconds 'steps'  ->  what an eye would mind in it; `mark` in the steps is the moment of the press. FILM=all shows each change, FILM=2600-2900 those between two moments.
mark() { date +%s%3N > "/tmp/film/$film.mark"; }
press() { mark; xdotool click "${1:-1}"; }
film() {
  film="$1"; mkdir -p /tmp/film; rm -f "/tmp/film/$1.mkv"
  ffmpeg -v error -y -f x11grab -framerate 60 -draw_mouse 0 -video_size 2600x1500 -i :7 -copyts -c:v libx264 -qp 0 -preset ultrafast -threads 4 "/tmp/film/$1.mkv" 2>/dev/null </dev/null & pid=$!
  sleep 0.7; mark; eval "$3"; sleep "$2"; kill -INT $pid; wait $pid 2>/dev/null || true
  echo "$1" >> /tmp/film/$$.list
}
# Read once all is filmed: it would take the processor from the window.
trap '[ ! -f /tmp/film/$$.list ] || { xargs -P 4 -I{} sh -c "bun /repo/bench/film.ts {} ${FILM:-} > /tmp/film/{}.txt" < /tmp/film/$$.list; while read -r n; do cat "/tmp/film/$n.txt"; done < /tmp/film/$$.list; rm /tmp/film/$$.list; }' EXIT
