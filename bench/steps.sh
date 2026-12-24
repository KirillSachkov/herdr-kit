# What a step can use. Coordinates are the picture's own: a shot is half of the screen.
at() { xdotool mousemove $(($1*2)) $(($2*2)); sleep 0.25; xdotool click "${3:-1}"; sleep "${4:-0.6}"; }   # at x y [button] [wait]
over() { xdotool mousemove $(($1*2)) $(($2*2)); sleep "${3:-0.5}"; }                                       # over x y [wait]
key() { xdotool key --delay 40 "$@"; sleep 0.4; }                                                         # key super+shift+t  (⌘ is super)
say() { printf %s "$1" | xclip -selection clipboard; key super+v; }                                       # any letters: xdotool types only Latin ones reliably
look() { sleep "${2:-0.6}"; import -window root -resize 50% "/shots/$1.png"; }                             # look name [wait]  ->  bench/shots/name.png
theme() { sed -i "s/\"appearance\": *\"[a-z]*\"/\"appearance\": \"$1\"/" ~/.config/herdr-app/settings.json; sleep 1.5; }   # theme dark|light
again() { pkill -x herdr-app; sleep 1; (cd ~/work/shop; setsid herdr-app >>/tmp/app.log 2>&1 &); sleep 4; for w in $(xdotool search --name .); do xdotool windowsize $w 2590 1470 windowmove $w 0 0 2>/dev/null; done; sleep 1; }   # the window anew
