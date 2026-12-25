// Isolated Windows install. Use the actual Herdr checker, a stand-in for gh and a local ZIP.
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), { spawnSync } = require("node:child_process");
const assert = require("node:assert/strict");
const [exe, zip] = process.argv.slice(2).map(p => path.resolve(p));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kit-win-"));
const home=path.join(tmp,"kit win тест");
const app = path.join(home, "app"), state = path.join(home, "state");
const env = { ...process.env, HOME: home, USERPROFILE: home, HERDR_APP_HOME: app, HERDR_KIT_STATE: state };
// The temporary daemon has no relationship with the invoking chat.
delete env.HERDR_KIT_CHAT;
delete env.CODEX_THREAD_ID;
const engine = path.join(home, ".local/bin/herdr-kitd.exe");
const mod = path.join(app, "mods/kit");
const call = (program, ...args) => {
  console.log(path.basename(program), args[0]);
  const r = spawnSync(program, args, { env, windowsHide: true, encoding: "utf8", timeout: 90000 });
  if (r.error) throw r.error;
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return r.stdout;
};
const kit = (...args) => call(engine, ...args);
const b = id => ({ id, type: "block" });
const layout = { id: "root", type: "row", options: { sidebar_button: {}, pane_gaps: {} }, children: [
  { id: "sidebar", type: "column", children: ["sidebar-top", "sidebar-lists", "sidebar-footer"].map(b) }, b("tabs"),
  { id: "sheet", type: "row", children: [b("main"), { id: "panel", type: "column", children: [{ id: "panel-body", type: "stack", children: [b("files"), b("changes")] }] }] }
]};
async function main() {
  fs.mkdirSync(path.join(app,"layouts"), { recursive: true });
  fs.writeFileSync(path.join(app,"layouts/main.json"), JSON.stringify(layout));
  fs.writeFileSync(path.join(app,"layouts/shop.json"), "{}");
  fs.writeFileSync(path.join(tmp,"verify.rs"), 'fn main(){assert_eq!(std::env::args().nth(1).unwrap(),"attestation");}');
  // Compile with the developer toolchain before changing the home directory.
  const mock = spawnSync("rustc", [path.join(tmp,"verify.rs"),"-o",path.join(tmp,"gh.exe")], { windowsHide:true });
  assert.equal(mock.status,0,String(mock.stderr));
  const key = Object.keys(env).find(k => k.toLowerCase() === "path");
  env[key] = tmp + ";" + env[key];
  const old = path.join(home, "before.exe");
  fs.copyFileSync(exe,old);
  fs.appendFileSync(old,"previous build");
  call(old, "setup", path.resolve("herdr/mods/kit"));
  assert.match(fs.readFileSync(path.join(mod,"platform.js"),"utf8"), /nativeWindows = true/);
  call("herdr-app.exe","check",mod);
  fs.writeFileSync(path.join(mod,"previous.js"),"");
  const daemon = JSON.parse(kit("ensure"));
  assert.equal(JSON.parse(kit("ensure")).pid, daemon.pid);
  await new Promise((resolve,reject) => {
    const ws = new WebSocket("ws://127.0.0.1:" + daemon.port);
    const timer=setTimeout(()=>{ws.close(); reject(Error("timeout"));},15000);
    const seen=new Set();
    ws.onopen=()=>{
      ws.send(JSON.stringify({token:daemon.token}));
      for (const q of [{id:1,op:"root",dir:process.cwd()}, {id:2,op:"tree",root:process.cwd(),dirs:[""]}, {id:3,op:"read",path:path.resolve("Cargo.toml")}]) ws.send(JSON.stringify(q));
    };
    ws.onmessage=e=>{
      ws.send(JSON.stringify({ack:1}));
      for (const v of JSON.parse(e.data)) if (v.id) {
        if (!v.ok) {clearTimeout(timer);ws.close();reject(Error(v.error));return;}
        seen.add(v.id);
      }
      if(seen.size===3){clearTimeout(timer);ws.close();resolve();}
    };
  });
  console.log("Native startup, Git root, tree and read passed");
  const after = JSON.parse(kit("update","local",zip));
  assert.equal(after.backup,true);
  assert(!fs.existsSync(path.join(mod,"previous.js")));
  assert.notEqual(JSON.parse(kit("ensure")).pid,daemon.pid);
  assert.equal(fs.statSync(engine).size,fs.statSync(exe).size);
  kit("update","rollback");
  assert(fs.existsSync(path.join(mod,"previous.js")));
  assert.equal(fs.statSync(engine).size,fs.statSync(old).size);
  assert(fs.existsSync(path.join(app,"layouts/shop.json")));
  console.log("Native replacement and rollback passed");
}
main().finally(async ()=>{
  if(fs.existsSync(engine)) kit("stop");
  for(let n=0;n<60 && fs.existsSync(path.join(state,"daemon.json"));n++) await new Promise(r=>setTimeout(r,100));
  if(path.dirname(tmp)===path.resolve(os.tmpdir()) && path.basename(tmp).startsWith("kit-win-")) fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5});
});
