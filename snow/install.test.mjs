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
  assert.equal(snow.children[1].children[0].content.mod,"ice");
  assert.equal(fs.existsSync(dst("mods/snow-dot")),dot);
  if(dot) assert.equal(snow.children[1].children[1].children[0].content.mod,"snow-dot");
  for(const file of ["layouts/snow.svg","themes/snow.json","mods/ice/snow.js",...[0,1,2].map(i=>"backgrounds/snow-"+i+".svg")]) assert.ok(read(file).length);
  assert.throws(()=>install(app,()=>{}), /already exist/);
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
