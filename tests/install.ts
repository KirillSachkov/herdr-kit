// install.sh the way a person runs it, `curl … | sh`, against a release in a folder: a home of its own, a stand-in for herdr-app.
// Needs target/release/herdr-kitd. bun tests/install.ts
import { mkdtemp, mkdir, rm, exists, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";

const repo = `${import.meta.dir}/..`, dir = await mkdtemp(`${tmpdir()}/kit-install-`), home = `${dir}/home`, app = `${home}/.config/herdr-app`;
let bad = 0;
const ok = (is: unknown, what: string, more = "") => { console.log(is ? "ok  " : "FAIL", what, is ? "" : more); if (!is) bad++; };
const name = `${process.platform === "darwin" ? "macos" : "linux"}-${process.arch}`, file = `herdr-kit-${name}.tar.gz`;
const env = { HOME: home, PATH: `${dir}/bin:/usr/bin:/bin:/usr/sbin`, HERDR_KIT_RELEASES: `file://${dir}/releases`, HERDR_KIT_STATE: `${dir}/state`, TMPDIR: dir };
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
