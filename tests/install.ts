// install.sh the way a person runs it, `curl … | sh`, against a release in a folder: a home of its own, a stand-in for herdr-app.
// Needs target/release/herdr-kitd. bun tests/install.ts
import { mkdtemp, mkdir, rm, exists, chmod, rename } from "node:fs/promises";
import { tmpdir } from "node:os";

const repo = `${import.meta.dir}/..`, dir = await mkdtemp(`${tmpdir()}/kit-install-`), home = `${dir}/home`, app = `${home}/.config/herdr-app`;
let bad = 0;
const ok = (is: unknown, what: string, more = "") => { console.log(is ? "ok  " : "FAIL", what, is ? "" : more); if (!is) bad++; };
const name = `${process.platform === "darwin" ? "macos" : "linux"}-${process.arch}`, file = `herdr-kit-${name}.tar.gz`;
const env = { HOME: home, HERDR_APP_HOME: app, PATH: `${dir}/bin:/usr/bin:/bin:/usr/sbin`, HERDR_KIT_RELEASES: `file://${dir}/releases`, HERDR_KIT_STATE: `${dir}/state`, TMPDIR: dir };
async function sh(args = "", script = `${repo}/install.sh`) {
  const p = Bun.spawn(["sh", "-c", `cat '${script}' | sh -s -- ${args}`], { env, cwd: dir, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, all: out + err };
}
const kitd = (...a: string[]) => Bun.spawnSync([`${home}/.local/bin/herdr-kitd`, ...a], { env });
const json = (p: string) => Bun.file(p).json();
try {
  for (const at of ["latest/download", "download/v9.9.9"]) await Bun.$`sh ${repo}/.github/pack.sh ${name} ${repo}/target/release/herdr-kitd ${dir}/releases/${at}`.quiet();
  await mkdir(`${dir}/bin`);
  await Bun.write(`${dir}/bin/codex`, `#!/bin/sh\nexec "${process.execPath}" "${repo}/tests/fake-codex.ts" "$@"\n`);
  await chmod(`${dir}/bin/codex`, 0o755);

  let r = await sh();
  ok(r.code && r.all.includes("herdr.dev") || process.platform === "darwin", "without Herdr it says where to get it", r.all);
  await Bun.write(`${dir}/bin/herdr-app`, `#!/bin/sh\necho "$@" >> '${dir}/called'\n[ "$1" = status ] && echo '{"layout":"kit"}'\nexit 0\n`); await chmod(`${dir}/bin/herdr-app`, 0o755);
  r = await sh();
  ok(r.code && r.all.includes("Open it once"), "a Herdr nobody opened yet is told apart", r.all);
  ok(!await exists(`${home}/.local/bin/herdr-kitd`), "and nothing is left of that");

  const b = (id: string) => ({ id, type: "block" });
  await Bun.write(`${app}/layouts/main.json`, JSON.stringify({ id: "root", type: "row", options: { sidebar_button: {}, pane_gaps: {} }, children: [{ id: "sidebar", type: "column", children: ["sidebar-top", "sidebar-lists", "sidebar-footer"].map(b) }, b("tabs"), { id: "sheet", type: "row", children: [b("main"), { id: "panel", type: "column", children: [{ id: "panel-body", type: "stack", children: [b("files"), b("changes")] }] }] }] }));
  const mine = { global: { "cmd-k": "palette.open" }, "layout:kit": { "cmd-j": "mine" } };
  await Bun.write(`${app}/keys.json`, JSON.stringify(mine));
  r = await sh();
  ok(!r.code && r.all.includes("is installed"), "it installs", r.all);
  ok(kitd("--version").stdout.toString().startsWith("herdr-kitd "), "the engine runs");
  ok(await exists(`${app}/mods/kit/main.js`) && await exists(`${app}/layouts/kit.json`), "the mod and the layout are in place");
  const keys = await json(`${app}/keys.json`);
  ok(keys["layout:kit"]["cmd-j"] === "mine" && keys["layout:kit"][process.platform === "darwin" ? "cmd-n" : "ctrl-shift-n"] === "kit.new" && keys.global["cmd-k"], "keys of the person stay");
  ok((await Bun.file(`${dir}/called`).text()).startsWith("check "), "Herdr has looked at the mod first");

  const pid = JSON.parse(kitd("ensure").stdout.toString()).pid;
  await Bun.write(`${app}/mods/kit/old.js`, "");
  r = await sh("--version 9.9.9");
  ok(!r.code && !await exists(`${app}/mods/kit/old.js`), "once more, a version by its number: what is gone from the mod goes", r.all);
  ok(JSON.parse(kitd("ensure").stdout.toString()).pid === pid, "the same engine isn't restarted");

  await Bun.write(`${dir}/releases/latest/download/SHA256SUMS`, `${"0".repeat(64)}  ${file}\n`);
  r = await sh();
  ok(r.code && r.all.includes("checksum"), "a wrong checksum stops it", r.all);
  r = await sh("--version 1.2.3");
  ok(r.code && r.all.includes("download failed"), "so does a version that doesn't exist", r.all);
  await Bun.write(`${dir}/half.sh`, (await Bun.file(`${repo}/install.sh`).text()).slice(0, -12));
  r = await sh("", `${dir}/half.sh`);
  ok(!r.all.includes("Downloading"), "half a script does nothing", r.all);

  // Only provenance is stubbed. Real package, installer, daemon, backups and recovery.
  const pkg = `${dir}/releases/latest/download/${file}`;
  const gh = `${dir}/bin/gh`;
  await Bun.write(gh, "#!/bin/sh\nexit 1\n");
  await chmod(gh, 0o755);
  const update = (...args: string[]) => kitd("update", ...args);
  ok(update("local", pkg).exitCode, "unverified package refused");
  await Bun.write(gh, '#!/bin/sh\n[ "$1 $2" = "attestation verify" ]\n');
  await chmod(gh, 0o755);
  await Bun.write(`${app}/mods/kit/before.js`, "before");
  await Bun.write(`${app}/layouts/shop.json`, "{}");
  // No network access: GitHub's response and the download travel through a fake curl.
  const hash = new Bun.CryptoHasher("sha256").update(await Bun.file(pkg).arrayBuffer()).digest("hex");
  const tag = "build-main-" + "a".repeat(40);
  await Bun.write(`${dir}/response`, JSON.stringify([{ draft: false, prerelease: true, tag_name: tag,
    assets: [{ name: file, digest: "sha256:" + hash }] }]));
  const curl = `${dir}/bin/curl`;
  await Bun.write(curl, `#!/bin/sh
while [ "$#" -gt 0 ]; do
  if [ "$1" = -o ]; then cp '${pkg}' "$2"; exit $?; fi
  shift
done
cat '${dir}/response'
`);
  await chmod(curl, 0o755);
  update("set", "channel", "main");
  const poll = () => JSON.parse(update("poll").stdout.toString());
  const first = poll();
  ok(first.alert && first.available.tag === tag && !poll().alert, "one notification per build");
  ok(update("install", "stale").exitCode, "stale confirmation refused");
  ok(!update("queue", first.available.id).exitCode && JSON.parse(update("status").stdout.toString()).pending.id === first.available.id, "pending build pinned by id");
  ok(!update("cancel").exitCode && !JSON.parse(update("status").stdout.toString()).pending, "queued update cancelled");
  // Keep the installed executable live under another name so its replacement
  // has different bytes even when we have only one build on this machine.
  const engine = `${home}/.local/bin/herdr-kitd`;
  await rename(engine, engine + ".previous");
  await Bun.write(engine, '#!/bin/sh\nexec "$0.previous" "$@"\n');
  await chmod(engine, 0o755);
  const connect = async () => {
    const address = JSON.parse(kitd("ensure").stdout.toString());
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}`);
    await new Promise<void>((resolve, reject) => { ws.onopen = () => resolve(); ws.onerror = reject; });
    ws.send(JSON.stringify({token:address.token}));
    const items = new Map(), pending = new Map();
    let n = 0;
    ws.onmessage = m => {
      ws.send('{"ack":1}');
      for (const v of JSON.parse(m.data as string)) {
        if (v.id) pending.get(v.id)?.(v);
        const d = v.data;
        if (d?.snapshot) { items.clear(); for (const i of d.snapshot.items) items.set(i.id, i); }
        if (d?.item) items.set(d.item.id, d.item);
      }
    };
    const call = async (op: string, args = {}) => {
      const id = ++n;
      const r = await new Promise<any>((resolve,reject) => {
        const timer = setTimeout(() => reject(Error(op)), 10000);
        pending.set(id, (v: any) => { clearTimeout(timer); pending.delete(id); resolve(v); });
        ws.send(JSON.stringify({id,op,...args}));
      });
      if (!r.ok) throw Error(r.error);
      return r.data;
    };
    return { address, ws, call, items };
  };
  const old = await connect();
  const {chat} = await old.call("chat.new", {agent:"codex",cwd:home});
  await old.call("chat.open", {chat});
  await old.call("chat.send", {chat,text:"slow shop"});
  for (let n=0; n<100 && ![...old.items.values()].some(i=>i.tool); n++) await Bun.sleep(30);
  const tool = [...old.items.values()].find(i=>i.tool);
  ok(tool, "Codex is running a command during the update");
  const applied = update("install", first.available.id);
  if (applied.exitCode) throw Error(applied.stderr.toString());
  const fresh = await connect();
  await fresh.call("chat.open", {chat});
  for (let n=0; n<100 && !fresh.items.has(tool.id); n++) await Bun.sleep(20);
  ok(fresh.address.pid !== old.address.pid && fresh.address.host === old.address.host && fresh.items.has(tool.id),
    "a new listener attaches to the same turn and command");
  for (let n=0; n<250 && ![...fresh.items.values()].some(i=>i.kind==="text" && i.text?.includes("slow shop")); n++) await Bun.sleep(50);
  ok([...fresh.items.values()].filter(i=>i.kind==="user").length===1 && [...fresh.items.values()].some(i=>i.text?.includes("slow shop") && i.kind==="text"),
    "Codex finishes the original request once", JSON.stringify([...fresh.items.values()].map(i=>[i.kind,i.text])));
  for (let n=0; n<120 && await exists(`${dir}/state/daemon.json`); n++) await Bun.sleep(50);
  ok(JSON.parse(kitd("ensure").stdout.toString()).host !== old.address.host, "the session host switches when idle");
  fresh.ws.close(); old.ws.close();
  await rm(curl);
  ok(!applied.exitCode && !await exists(`${app}/mods/kit/before.js`), "update installed", applied.stderr.toString());
  const restored = update("rollback");
  ok(!restored.exitCode && await exists(`${app}/mods/kit/before.js`), "rollback restores the old mod", restored.stderr.toString());
  ok(await exists(`${app}/layouts/shop.json`), "other layouts stay");
  ok(JSON.parse(update("status").stdout.toString()).history.length === 2, "both operations recorded");
  ok(kitd("remove", "--al").exitCode, "a mistyped word removes nothing");
  const gone = kitd("remove");
  ok(!gone.exitCode && !await exists(`${home}/.local/bin/herdr-kitd`) && !await exists(`${app}/mods/kit`) && !await exists(`${app}/layouts/kit.json`), "it goes", gone.stderr.toString());
  ok(Bun.deepEquals(await json(`${app}/keys.json`), { global: mine.global }) && await exists(`${app}/layouts/main.json`), "and leaves Herdr as it was");
  ok(await exists(`${dir}/state/daemon.log`) && !await exists(`${dir}/state/agent`), "the threads stay for the next time, links to the program don't");
  await sh("--version 9.9.9");
  kitd("remove", "--all");
  ok(!await exists(`${dir}/state`), "--all forgets them too");
  ok(!(await Array.fromAsync(new Bun.Glob("tmp.*").scan({ cwd: dir, onlyFiles: false }))).length, "nothing is left in the temporary folder");
} finally { if (await exists(`${home}/.local/bin/herdr-kitd`)) kitd("stop"); await rm(dir, { recursive: true, force: true }); }
console.log(bad ? `${bad} failed` : "all good");
process.exit(bad ? 1 : 0);
