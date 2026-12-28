// macOS only. Keep the adapter, private settings and recovery copies outside Git.
import * as fs from "node:fs";
import {dirname, join} from "node:path";
import {homedir} from "node:os";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import * as kit from "./kit.mjs";

process.umask(0o077);
assert.equal(process.platform, "darwin", "This add-on uses macOS Keychain.");
const src = dirname(fileURLToPath(import.meta.url));
const app = join(homedir(), ".config/herdr-app");
const data = join(homedir(), "Library/Application Support/HerdrKitDot");
const active = join(data, "active");
const mod = join(app, "mods/herdr-dot");
const queue = join(app, "herdr-dot-outbox");
const adapter = join(data, "herdr-dot");
const cli = join(homedir(), ".local/bin/herdr-app");
const frame = "mods/kit/frame.js", layout = "layouts/kit.json", keys = "keys.json";
const managed = [frame, layout, keys];
const read = path => fs.readFileSync(path, "utf8");
const json = value => JSON.stringify(value, null, 2) + "\n";
const check = path => execFileSync(cli, ["check", path], {stdio:"inherit"});
const present = path => Boolean(fs.lstatSync(path, {throwIfNoEntry:false}));
function regular(path) {
  assert.ok(fs.lstatSync(path).isFile(), "Expected a regular file: " + path);
  assert.equal(fs.realpathSync(path), path, "Refusing redirected path: " + path);
}
function replace(path, value) {
  regular(path);
  const tmp = path + ".dot-" + process.pid;
  fs.writeFileSync(tmp, value, {flag:"wx", mode:0o600});
  fs.renameSync(tmp, path);
}
function record() {
  const rows = JSON.parse(read(join(active, "changes.json")));
  assert.deepEqual(rows.map(r => r.file), managed);
  return rows;
}
function preflight(rows, restoring) {
  for (const {file, before, after} of rows) {
    const path = join(app,file);
    regular(path);
    const current = read(path);
    assert.ok(current === after || (restoring && current === before),
      "File changed since installation: " + file);
  }
}
function verify() {
  preflight(record(), false);
  for (const path of [mod, queue]) assert.equal(fs.realpathSync(path), path);
  regular(adapter);
  check(join(app,"mods/kit"));
  check(mod);
  console.log("Dot installation verified.");
}
function rollback() {
  const rows = record();
  preflight(rows, true);
  if (present(queue)) {
    assert.equal(fs.realpathSync(queue), queue);
    assert.equal(fs.readdirSync(queue).length, 0, "Pending message in outbox.");
  }
  for (const {file,before,after} of rows.reverse()) {
    const path = join(app,file);
    if (read(path) === after) replace(path,before);
  }
  // Retain the entire installed mod including any local assets or edits.
  for (const [path,name] of [[mod,"mod"],[queue,"queue"],[adapter,"adapter"]]) {
    if (present(path)) fs.renameSync(path,join(active,name));
  }
  fs.renameSync(active,join(data,"removed-"+Date.now()));
  console.log("Kit restored. Mail, history and Google authorization retained.");
}

function prepare(stage) {
  const rows = managed.map(file => {
    const path = join(app,file);
    regular(path);
    const before = read(path);
    const after = file === frame ? kit.frame(before)
      : file === layout ? json(kit.layout(JSON.parse(before)))
      : json(kit.keys(JSON.parse(before),true));
    return {file,before,after};
  });
  const copy = join(stage,"kit");
  fs.cpSync(join(app,"mods/kit"),copy,{recursive:true});
  replace(join(copy,"frame.js"),rows[0].after);
  check(copy);
  const language = /export const locale = "ru"/.test(read(join(copy,"locale.js"))) ? "ru" : "en";
  const target = join(stage,"herdr-dot");
  fs.mkdirSync(target);
  for (const file of ["main.js","poll.js","presentation.js","transport.js","ru.js","mod.json"])
    fs.copyFileSync(join(src,"mod",file),join(target,file));
  const icon = join(data,"avatar.png");
  const avatar = present(icon);
  if (avatar) {
    regular(icon);
    fs.copyFileSync(icon,join(target,"avatar.png"));
  }
  fs.writeFileSync(join(target,"local.js"),
    'export const language = '+JSON.stringify(language)+', avatar = '+avatar+';\n');
  check(target);
  const pin = join(stage,"pin");
  fs.cpSync(target,pin,{recursive:true});
  const script = join(pin,"main.js");
  replace(script,read(script).replace('props()?.view === "pin"','true'));
  check(pin);
  return rows;
}
function install(dryRun) {
  for (const path of [active,mod,queue,adapter])
    assert.ok(!present(path),"Existing installation or collision: " + path);
  const stage = fs.mkdtempSync(join(data,"stage-"));
  try {
    const rows = prepare(stage);
    if (dryRun) return console.log("Compatible layout, keys and mod.");
    const binary = join(src,"target/debug/herdr-dot");
    regular(binary);
    fs.writeFileSync(join(stage,"changes.json"),json(rows));
    fs.mkdirSync(active);
    fs.renameSync(join(stage,"changes.json"),join(active,"changes.json"));
    try {
      fs.copyFileSync(binary,adapter,fs.constants.COPYFILE_EXCL);
      fs.chmodSync(adapter,0o700);
      fs.mkdirSync(queue,{mode:0o700});
      fs.renameSync(join(stage,"herdr-dot"),mod);
      for (const {file,before,after} of rows) {
        const path = join(app,file);
        assert.equal(read(path) === before,true,"Concurrent edit: " + file);
        replace(path,after);
      }
      verify();
    } catch (err) {
      rollback();
      throw err;
    }
  } finally {
    fs.rmSync(stage,{recursive:true,force:true});
  }
}

assert.ok(!process.env.HERDR_APP_HOME || process.env.HERDR_APP_HOME === app,
  "Use the default Herdr home.");
fs.mkdirSync(data,{recursive:true,mode:0o700});
for (const path of [data,app,join(app,"mods")]) assert.equal(fs.realpathSync(path),path);
switch(process.argv[2]) {
  case "check": install(true); break;
  case "install": install(false); break;
  case "verify": verify(); break;
  case "rollback": rollback(); break;
  default: throw new Error("Choose check, install, verify or rollback");
}
