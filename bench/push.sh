# Inside the container: the mod and the stand-in agent from the repository; the window reloads by itself.
app=~/.config/herdr-app; mkdir -p $app/mods/kit
rsync -a --delete --exclude '*.d.ts' --exclude jsconfig.json /repo/herdr/mods/kit/ $app/mods/kit/
cp /repo/tests/visuals.ts ~/.local/bin/; cp /repo/tests/fake-claude.ts ~/.local/bin/claude; chmod +x ~/.local/bin/claude
