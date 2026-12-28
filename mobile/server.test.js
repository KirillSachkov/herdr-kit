import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";
import { request, createBridge, saveUpload, uploadBuffer } from "./server.js";
import { maxBytes, partBytes } from "./limits.js";
import { mkdir, mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { desktopTheme, followDesktop } from "./desktop.js";

test("model changes only use the selected agent's catalog and reset incompatible settings",()=>{
  const source={open:1,agent:"example",effort:"high",speed:"fast"};
  const chats=new Map([["a",source]]);
  const catalog={example:{models:[{id:"small",efforts:["low"]}]},other:{models:[{id:"large"}]}};
  const input={id:1,op:"chat.model",chat:"a",agent:"example",model:"small",mode:"invalid",title:"ignored"};
  assert.deepEqual(request(input,chats,catalog),{id:1,op:"chat.set",chat:"a",model:"small",effort:null,speed:"default"});
  assert.equal(request({...input,model:"large"},chats,catalog),undefined);
  source.to={agent:"other"};
  assert.equal(request(input,chats,catalog),undefined);
  assert.deepEqual(request({...input,agent:"other",model:"large"},chats,catalog),{id:1,op:"chat.set",chat:"a",agent:"other",model:"large"});
});

test("history needs an open thread, a bounded cursor and a small page",()=>{
  const chats=new Map([["a",{open:1}],["b",{open:0}]]);
  const input={id:1,op:"chat.history",chat:"a",before:"u1",limit:120};
  assert.deepEqual(request({...input,limit:99999,after:"x",first:true,around:"y",path:"other"},chats),input);
  assert.deepEqual(request({...input,limit:80},chats),{...input,limit:80});
  for (const direction of ["after","around"]) {
    const page={id:1,op:"chat.history",chat:"a",[direction]:"u2",limit:120};
    assert.deepEqual(request({...page,limit:500,path:"other"},chats),page);
    assert.equal(request({...page,[direction]:42},chats),undefined);
    assert.equal(request({...page,chat:"b"},chats),undefined);
  }
  for (const change of [{chat:"b"},{chat:"x"},{before:""},{before:42},{before:"a".repeat(4097)}])
    assert.equal(request({...input,...change},chats),undefined);
});

test("large uploads require consecutive parts on one connection and one thread",()=>{
  const u=uploadBuffer();
  const data=Buffer.alloc(partBytes,65).toString("base64");
  const start={chat:"a",token:"one",size:maxBytes,name:"shop.txt",offset:0,data};
  assert.throws(()=>u.part({...start,size:maxBytes+1}));
  assert.equal(u.part(start),partBytes);
  assert.throws(()=>u.finish("a","one"));
  assert.throws(()=>u.part({...start,offset:partBytes,chat:"b"}));
  assert.throws(()=>u.part({...start,offset:partBytes*2}));
  u.clear();
  assert.throws(()=>u.part({...start,offset:partBytes}));
  for (let offset=0;offset<maxBytes;offset+=partBytes) u.part({...start,offset});
  assert.throws(()=>u.finish("b","one"));
  assert.throws(()=>u.finish("a","two"));
  assert.equal(u.finish("a","one").data.length,maxBytes);
  assert.throws(()=>u.finish("a","one"));
});

test("phone uploads stay in pasted and cannot select or overwrite a local path",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"kit-mobile-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file={name:"../../shop.png",data:Buffer.from("hello").toString("base64")};
  const path=saveUpload(file,dir);
  assert.equal(dirname(path),join(dir,"pasted"));
  assert.equal(await readFile(path,"utf8"),"hello");
  assert.notEqual(saveUpload(file,dir),path);
  assert.throws(()=>saveUpload({name:"shop",data:"!"},dir));
  assert.throws(()=>saveUpload({name:"shop",data:"A".repeat(6990512)},dir));
});

test("the active layout follows the picker, appearance and palette edits",async t=>{
  const home = await mkdtemp(join(tmpdir(),"kit-colors-"));
  t.after(()=>rm(home,{recursive:true,force:true}));
  const put = (path,value)=>writeFile(join(home,path+".json"),JSON.stringify(value));
  await mkdir(join(home,"layouts",".state"),{recursive:true});
  await mkdir(join(home,"themes"));
  await put("shared",{layout:"shop"});
  await put("settings",{appearance:"dark",theme:"graphite"});
  await put("layouts/shop",{colors:{accent:"#abcdef"}});
  await put("layouts/.state/shop",{theme:{dark:"night",light:"paper"},file:{}});
  await put("themes/night",{background:"#000000",foreground:"#eeeeee",colors:{chrome:"#010203",accent:"#ffffff",solid:"url(site)",extra:"secret"}});
  assert.deepEqual(await desktopTheme(home),{base:"graphite",colors:{chrome:"#010203",surface:"#000000",fg:"#eeeeee",accent:"#abcdef"}});
  await put("themes/night",{colors:{chrome:"#234567"}});
  assert.equal((await desktopTheme(home)).colors.chrome,"#234567");
  await put("settings",{appearance:"light"});
  assert.equal((await desktopTheme(home)).base,"paper");
  await put("shared",{layout:"../site"});
  assert.equal(await desktopTheme(home),null);
});

test("only chat operations and known projects",()=>{
  const chats = new Map([["a",{open:1,cwd:"shop",agent:"example"}]]);
  const input = {id:1,chat:"a",cwd:"site",files:["secret"],text:"hi"};
  for (const op of ["files.read","sub","chat.set","update"]) assert.equal(request({...input,op},chats),undefined);
  assert.equal(request({...input,op:"chat.new"},chats).cwd,"shop");
  assert.deepEqual(request({...input,op:"chat.send"},chats),{id:1,op:"chat.send",chat:"a",text:"hi",later:true});
  assert.equal(request({...input,op:"chat.stop",chat:"b"},chats),undefined);
});

test("origin and key precede engine access", {timeout:5000}, async t=>{
  const engine = new WebSocketServer({host:"127.0.0.1",port:0});
  await once(engine,"listening");
  let connections = 0;
  engine.on("connection",ws=>{
    connections++;
    ws.on("message",raw=>{
      const m = JSON.parse(raw);
      if (m.op === "sub") ws.send('[{"id":0,"ok":true,"data":[]}]');
      else assert.equal(m.token,"private");
    });
  });
  const origin = "https://shop.example";
  let base = "graphite", reads = 0;
  const follow = followDesktop(async()=>{ reads++; return {base}; },20);
  const server = createBridge(origin,Buffer.from("key"),()=>({port:engine.address().port,token:"private"}),follow);
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>{server.close();engine.close();});
  const dial = from => new WebSocket("ws://127.0.0.1:"+server.address().port+"/socket",{origin:from,headers:{Host:"shop.example"}});
  await once(dial("https://site.example"),"error");
  const bad = dial(origin);
  await once(bad,"open");
  bad.send("bad");
  assert.equal((await once(bad,"close"))[0],4001);
  assert.equal(connections,0);
  assert.equal(reads,0);
  const good = dial(origin);
  await once(good,"open");
  good.send("key");
  const frames = [];
  good.on("message",raw=>frames.push(JSON.parse(raw)[0]));
  assert.deepEqual(JSON.parse((await once(good,"message"))[0]),[{id:0,ok:true,data:[]}]);
  while (frames.length<2) await once(good,"message");
  assert.deepEqual(frames[1],{ev:"desktop.theme",data:{base:"graphite"}});
  base = "paper";
  await once(good,"message");
  assert.deepEqual(frames[2],{ev:"desktop.theme",data:{base:"paper"}});
  // The host can still be serving an earlier version during an update.
  const [host]=engine.clients;
  const event=flag=>({ev:"chat:a",data:{snapshot:{state:{id:"a",open:1},items:[],...flag}}});
  host.send(JSON.stringify([event({}),event({paged:true})]));
  const [legacy,current]=JSON.parse((await once(good,"message"))[0]);
  assert.equal(legacy.data.snapshot.pages,undefined);
  assert.equal(current.data.snapshot.pages,true);
  good.close();
});

test("thread options belong to the current model of the next agent",()=>{
  const source={agent:"example",open:1};
  const chats=new Map([["a",source]]);
  const catalog={example:{now:{model:"one"},models:[
    {id:"one",efforts:["high"],speeds:[{id:"priority",name:"Fast"}]},
    {id:"two",efforts:["low"]}
  ]}};
  const input={id:1,op:"chat.option",chat:"a",agent:"example",model:"one",field:"effort",value:"high",speed:"priority"};
  const change=extra=>request({...input,...extra},chats,catalog);
  const base={id:1,op:"chat.set",chat:"a"};
  assert.deepEqual(change({}),{...base,effort:"high"});
  for (const speed of ["default","priority"]) assert.deepEqual(change({field:"speed",value:speed}),{...base,speed});
  for (const bad of [{field:"mode"},{value:"low"},{agent:"other"},{model:"two"},{field:"speed",value:"fast"}])
    assert.equal(change(bad),undefined);
  source.model="two";
  assert.equal(change({}),undefined);
  assert.equal(change({model:"two",field:"speed",value:"default"}),undefined);
  source.agent="other";
  source.to={agent:"example",actual_model:"one"};
  assert.deepEqual(change({}),{...base,agent:"example",effort:"high"});
  catalog.example.acp=catalog.example.installed=true;
  delete catalog.example.models[0].efforts;
  assert.deepEqual(change({op:"chat.models"}),{id:1,op:"catalog.look",agent:"example",model:"one"});
  assert.equal(change({op:"chat.models",model:"two"}),undefined);
});

test("permission changes respect the next agent's supported modes",()=>{
  const chats=new Map([["a",{open:1,agent:"shop",to:{agent:"site"}}]]);
  const catalog={shop:{},site:{modes:[{id:"ask"}]}};
  const change=(agent,value)=>request({id:2,op:"chat.access",chat:"a",agent,value,model:"other"},chats,catalog);
  assert.equal(change("shop","full"),undefined);
  assert.equal(change("site","full"),undefined);
  assert.equal(change("site",null),undefined);
  assert.deepEqual(change("site","ask"),{id:2,op:"chat.set",chat:"a",mode:"ask"});
});

test("a question accepts only lists of textual answers",()=>{
  const chats=new Map([["a",{open:1}]]);
  const input={id:1,op:"chat.answer",chat:"a",ask:"one",choice:"allow",answers:{color:["red","green"]}};
  assert.deepEqual(request(input,chats),input);
  assert.equal(request({...input,answers:{color:[{id:1}]}},chats),undefined);
  assert.equal(request({...input,choice:[]},chats),undefined);
});
