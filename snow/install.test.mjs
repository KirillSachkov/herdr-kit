import assert from "node:assert/strict";
import {test} from "node:test";
import * as fs from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {frame,layout as withDot} from "../dot/kit.mjs";
import {install} from "./install.mjs";

function fixture(t,dot) {
  const app = fs.mkdtempSync(join(tmpdir(),"snow-test-"));
  t.after(()=>fs.rmSync(app,{recursive:true,force:true}));
  const dst = f=>join(app,f);
  const write = (f,s)=>fs.writeFileSync(dst(f),s);
  const read = f=>fs.readFileSync(dst(f),"utf8");
  const copy = (src,to)=>fs.cpSync(fileURLToPath(new URL(src,import.meta.url)),dst(to),{recursive:true});
  copy("../herdr/mods/kit","mods/kit");
  const layout = {id:"root",link_handlers:["kit"],children:[
    {id:"sidebar",type:"column",children:[{id:"list",content:{mod:"kit"}}]},
    {id:"center",type:"stack",children:[{id:"chat",content:{mod:"kit",props:{view:"chat"}}}]}
  ]};
  if(dot) {
    copy("../dot/mod","mods/herdr-dot");
    write("mods/herdr-dot/local.js",'export const language="ru", avatar=false;');
    write("mods/kit/locale.js",'export const locale = "ru";');
    write("mods/kit/frame.js",frame(read("mods/kit/frame.js")));
    withDot(layout);
  }
  fs.mkdirSync(dst("layouts"));
  write("layouts/kit.json",JSON.stringify(layout));
  write("keys.json",JSON.stringify({global:{"ctrl-2":"terminal"},"layout:kit":{"cmd-k":"kit.search","ctrl-1":"terminal"},"mod:kit":{"cmd-w":"kit.close"}}));
  return {app,read,dst,write};
}

for (const dot of [false,true]) test(dot ? "Kit with Dot" : "Kit alone",t=>{
  const {app,read,dst} = fixture(t,dot);
  const keys = read("keys.json"), layout = read("layouts/kit.json"), chat = read("mods/kit/chat.js");
  install(app,dir=>{
    if(process.env.SNOW_CHECK) execFileSync("herdr-app",["check",dir],{env:{...process.env,HERDR_APP_HOME:app}});
  });
  assert.equal(read("layouts/kit.json"),layout);
  assert.equal(read("mods/kit/chat.js"),chat);
  assert.equal(read(".snow-keys-before"),keys);
  const current=JSON.parse(read("keys.json"));
  for(const [k,v] of Object.entries(JSON.parse(keys))) assert.deepEqual(current[k],v);
  assert.deepEqual(current["layout:snow"],{"cmd-k":"ice.search","ctrl-1":"terminal"});
  assert.equal(current["mod:ice"]["cmd-w"],"ice.close");
  const snow=JSON.parse(read("layouts/snow.json"));
  assert.equal(snow.options.snowfall.default,true);
  assert.deepEqual(snow.link_handlers,["ice"]);
  const store=read("mods/ice/store.js");
  assert.match(store,/action: \{ name: `ice\.\$\{id\}`/);
  assert.match(store,/openOverlay\(\{ mod: "ice"/);
  assert.match(store,/PINNED_THREADS = "kit\.pins\.threads"/);
  assert.doesNotMatch(store,/run\("kit\.|action: \{ name: `kit\./);
  assert.equal(read("mods/ice/feed.js"),read("mods/kit/feed.js"));
  assert.ok(read("mods/ice/chat.js").includes("this.snow.draw("));
  assert.doesNotMatch(read("mods/ice/keys.js"),/layout:kit|mod:kit|kit\./);
  if(dot) {
    assert.ok(!read("mods/snow-dot/main.js").includes("mods/kit/"));
    assert.equal(JSON.parse(read("mods/snow-dot/mod.json")).palette[0].command,"ice.personal-dot");
  }
  assert.equal(snow.children[1].children[0].content.mod,"ice");
  assert.equal(fs.existsSync(dst("mods/snow-dot")),dot);
  if(dot) assert.equal(snow.children[1].children[1].children[0].content.mod,"snow-dot");
  for(const file of ["layouts/snow.svg","themes/snow.json","mods/ice/snow.js",...[0,1,2].map(i=>"backgrounds/snow-"+i+".svg")]) assert.ok(read(file).length);
  assert.throws(()=>install(app,()=>{}), /already exist/);
});

test("Stale Dot keys cannot create a shortcut to an absent pane",t=>{
  const {app,read,dst,write}=fixture(t,false);
  const keys=JSON.parse(read("keys.json"));
  keys["layout:kit"]["cmd-0"]="kit.personal-dot";
  write("keys.json",JSON.stringify(keys));
  assert.throws(()=>install(app,()=>{}),/Dot shortcut/);
  assert.equal(read("keys.json"),JSON.stringify(keys));
  assert.ok(!fs.existsSync(dst("mods/ice")));
});

test("Incompatible mods never replace shortcuts or install a partial layout",t=>{
  const {app,read,dst,write}=fixture(t,false);
  const before=read("keys.json");
  assert.throws(()=>install(app,()=>{throw Error("check failed");}),/check failed/);
  assert.equal(read("keys.json"),before);
  assert.equal(fs.existsSync(dst("mods/ice")),false);
  assert.equal(fs.existsSync(dst("layouts/snow.json")),false);
  write(".snow-keys-before","previous");
  assert.throws(()=>install(app,()=>{}),/backup exists/);
  assert.equal(read(".snow-keys-before"),"previous");
});

import {stageUpgrade} from "./upgrade.mjs";

for(const kind of ["plain","dot","legacy"]) test("stage an existing Snow without replacing "+kind,t=>{
  const {app,dst,write,read}=fixture(t,kind!=="plain");
  const root=fs.mkdtempSync(join(tmpdir(),"snow-preview-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const out=join(root,"output");
  const layout=JSON.parse(read("layouts/kit.json"));
  layout.children.push(...["files","changes"].map(view=>({id:view,content:{mod:"kit",props:{view}}})));
  write("layouts/kit.json",JSON.stringify(layout));
  const table=JSON.parse(read("mods/kit/bindings.js").split("export default ")[1].trim().slice(0,-1));
  const bindings=table[process.platform==="darwin"?"mac":"other"];
  write("keys.json",JSON.stringify({...bindings,"layout:kit":{...bindings["layout:kit"],"cmd-n":null}}));
  install(app,()=>{});
  write("settings.json",JSON.stringify({layouts:{snow:{snowfall:false}},appearance:"dark"}));
  write("shared.json",JSON.stringify({"kit.pins.threads":["shop"],"kit.pins.projects":["site"]}));
  write("mods/ice/feed.js","// older feed");
  if(kind==="legacy") {
    write("mods/kit/frame.js",fs.readFileSync(fileURLToPath(new URL("../herdr/mods/kit/frame.js",import.meta.url)),"utf8"));
    write("mods/snow-dot/main.js",'const pin = () => run("ice.personal-dot");');
    fs.unlinkSync(dst("mods/snow-dot/local.js"));
  }
  const tracked=["layouts/snow.json","keys.json","settings.json","shared.json","mods/ice/chat.js","mods/ice/feed.js","mods/kit/frame.js"];
  if(kind!=="plain") tracked.push("mods/snow-dot/main.js");
  const before=tracked.map(read);
  assert.throws(()=>stageUpgrade(app,out,()=>{throw Error("incompatible renderer")}),/incompatible renderer/);
  assert.ok(!fs.existsSync(out));
  assert.deepEqual(tracked.map(read),before);
  if(kind!=="plain") {
    const broken=JSON.parse(before[0]);
    broken.children[1].children[1].id="other";
    write("layouts/snow.json",JSON.stringify(broken));
    assert.throws(()=>stageUpgrade(app,out,()=>{}),/Incomplete Dot/);
    assert.ok(!fs.existsSync(out));
    write("layouts/snow.json",before[0]);
  }
  const built=stageUpgrade(app,out,dir=>{
    if(process.env.SNOW_CHECK)execFileSync("herdr-app",["check",dir],{env:{...process.env,HERDR_APP_HOME:app}});
  });
  const staged=f=>fs.readFileSync(join(out,"ice",f),"utf8");
  assert.equal(built.dot,kind!=="plain");
  assert.equal(staged("feed.js"),read("mods/kit/feed.js"));
  assert.ok(staged("chat.js").includes("this.ring("));
  assert.ok(staged("frame.js").includes('run("ice.paste")'));
  assert.ok(!staged("frame.js").includes('run("kit.'));
  assert.equal(staged("frame.js").includes('c === "personal-dot"'),kind!=="plain");
  assert.deepEqual(tracked.map(read),before);
  assert.throws(()=>stageUpgrade(app,out,()=>{}),/unused destination/);
  assert.throws(()=>stageUpgrade(app,dst("new"),()=>{}),/outside the app/);
  const keys=JSON.parse(read("keys.json"));
  keys["layout:snow"]["cmd-n"]={command:"kit.new"};
  write("keys.json",JSON.stringify(keys));
  assert.throws(()=>stageUpgrade(app,join(root,"bad"),()=>{}),/Kit shortcut/);
  assert.ok(!fs.existsSync(join(root,"bad")));
  write("keys.json",before[1]);
  write("mods/kit/frame.js","// unknown source");
  write("mods/kit/chat.js","// unknown source");
  assert.throws(()=>stageUpgrade(app,join(root,"bad"),()=>{}),/Unsupported Kit|Incompatible Kit/);
  assert.ok(!fs.existsSync(join(root,"bad")));
});
