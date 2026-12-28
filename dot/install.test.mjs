import {install as snow} from "../snow/install.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import {tmpdir,homedir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";

test("install and restore Kit in a disposable home with the real Herdr renderer",()=>{
  const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),"kit-dot-")));
  const app=join(home,".config/herdr-app");
  const cli=join(homedir(),".local/bin/herdr-app");
  const kit=fileURLToPath(new URL("../herdr/mods/kit",import.meta.url));
  const deploy=fileURLToPath(new URL("./deploy.mjs",import.meta.url));
  const run=operation=>execFileSync(process.execPath,[deploy,operation],{
    env:{PATH:process.env.PATH,HOME:home,HERDR_APP_HOME:app},stdio:"pipe",encoding:"utf8"
  });
  const text=file=>fs.readFileSync(join(app,file),"utf8");
  const write=(file,s)=>fs.writeFileSync(join(app,file),s);
  try {
    fs.mkdirSync(join(home,".local/bin"),{recursive:true});
    fs.symlinkSync(cli,join(home,".local/bin/herdr-app"));
    fs.mkdirSync(join(app,"layouts"),{recursive:true});
    fs.cpSync(kit,join(app,"mods/kit"),{recursive:true});
    write("layouts/kit.json",JSON.stringify({children:[
      {id:"sidebar",type:"column",children:[{id:"list"}]},
      {id:"center",type:"stack",active:"chat",children:[{id:"main"},{id:"chat",content:{mod:"kit",props:{view:"chat"}}}]}
    ]}));
    write("keys.json",JSON.stringify({global:{"cmd-0":"app.zoom_reset"},"layout:kit":{"cmd-1":"kit.go-1"}}));
    const snapshot=()=>["mods/kit/frame.js","layouts/kit.json","keys.json"].map(text);
    const original=snapshot();
    assert.match(run("install"),/verified/);
    assert.equal(JSON.parse(text("keys.json"))["layout:kit"]["cmd-0"],"kit.personal-dot");
    assert.equal(JSON.parse(text("layouts/kit.json")).children[0].children[0].id,"dot-pin");
    assert.match(text("mods/herdr-dot/local.js"),/avatar = false/);
    assert.throws(()=>run("install"),/collision/);
    const installed=snapshot();
    write("keys.json","{}");
    assert.throws(()=>run("rollback"),/File changed/);
    assert.equal(text("mods/kit/frame.js"),installed[0]);
    write("keys.json",installed[2]);
    write("herdr-dot-outbox/pending","synthetic");
    assert.throws(()=>run("rollback"),/Pending message/);
    fs.unlinkSync(join(app,"herdr-dot-outbox/pending"));
    // Snow owns two extra shortcut sections. Preserve both installations
    // and refuse Dot rollback until the Snow layer has been set aside.
    snow(app,dir=>execFileSync(cli,["check",dir],{env:{HOME:home,HERDR_APP_HOME:app,PATH:process.env.PATH}}));
    assert.throws(()=>run("verify"),/File changed/);
    assert.throws(()=>run("rollback"),/File changed/);
    const keys=JSON.parse(text("keys.json"));
    assert.equal(keys["layout:snow"]["cmd-0"],"ice.personal-dot");
    assert.ok(fs.existsSync(join(app,"mods/snow-dot")));
    delete keys["layout:snow"]; delete keys["mod:ice"];
    assert.deepEqual(keys,JSON.parse(installed[2]));
    assert.equal(text(".snow-keys-before"),installed[2]);
    for(const file of ["mods/ice","mods/snow-dot","themes/snow.json","layouts/snow.json","layouts/snow.svg",...[0,1,2].map(i=>"backgrounds/snow-"+i+".svg")])
      fs.renameSync(join(app,file),join(home,"saved-"+file.replaceAll("/","-")));
    fs.renameSync(join(app,"keys.json"),join(home,"saved-keys.json"));
    fs.renameSync(join(app,".snow-keys-before"),join(app,"keys.json"));
    assert.match(run("verify"),/verified/);
    run("rollback");
    assert.deepEqual(snapshot(),original);
    assert.ok(!fs.existsSync(join(app,"mods/herdr-dot")));
  } finally {
    fs.rmSync(home,{recursive:true,force:true});
  }
});
