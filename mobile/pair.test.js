import test from "node:test";
import assert from "node:assert/strict";
import { once, on } from "node:events";
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket, WebSocketServer } from "ws";
import { hub } from "./hub.js";
import { link } from "./link.js";
import { deviceKeys, publicText, nonce, sessionKeys, hostRoute, pairingRoute } from "./secure.js";
import { pairingCode } from "./pair.js";

const origin = "https://shop.example";
const code = "ABCDEF234567ABCD";
async function identity() {
  const keys = await deviceKeys();
  assert.equal(keys.privateKey.extractable,false);
  return {privateKey:keys.privateKey, key:await publicText(keys.publicKey)};
}

test("a manual invitation accepts groups and leaves old access keys alone", () => {
  assert.equal(pairingCode("abcd ef23 4567 abcd"),code);
  assert.equal(pairingCode("ABCD-EF23-4567-ABCD"),code);
  assert.equal(pairingCode("a".repeat(32)),null);
  assert.equal(pairingCode("ABC1 EF23 4567 ABCD"),null);
});

test("only matching peers can use a session, in order, and once per frame",async()=>{
  const a=await identity(), b=await identity();
  const computer={key:a.key,nonce:nonce()}, phone={key:b.key,nonce:nonce()};
  const details={computer,phone,origin,code};
  const from = await sessionKeys({...details,privateKey:b.privateKey});
  const to = await sessionKeys({...details,privateKey:a.privateKey,desktop:true});
  assert.equal(from.pin,to.pin);
  const sealed = await from.seal("hello");
  assert.equal(await to.open(sealed),"hello");
  assert.equal(await from.open(await to.seal("hi")),"hi");
  await assert.rejects(to.open(sealed));
  for (const change of [{code:""}, {origin:"https://site.example"}, {phone:{...phone,nonce:nonce()}}]) {
    const other=await sessionKeys({...details,...change,privateKey:a.privateKey,desktop:true});
    await assert.rejects(other.open(sealed));
  }
});

async function until(check) {
  for (let i=0; i<200; i++) {
    if (check()) return;
    await sleep(10);
  }
  assert.fail("state did not arrive");
}

async function setup(t) {
  const {site,uplink}=hub(origin);
  async function listen(server) {
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    t.after(()=>server.close());
    return server.address().port;
  }
  const web=await listen(site), ssh=await listen(uplink);
  const engine=new WebSocketServer({host:"127.0.0.1",port:0});
  await once(engine,"listening");
  t.after(()=>engine.close());
  const calls = [];
  engine.on("connection",ws=>ws.on("message",raw=>{
    const m=JSON.parse(raw);
    calls.push(m);
    if (m.op==="sub" && m.topic==="chats") {
      ws.send(JSON.stringify([{id:0,ok:true,data:[{id:"one",open:1,agent:"example",title:"A private conversation"}]}]));
    }
    if (m.op==="chat.send") ws.send(JSON.stringify([{id:m.id,ok:true}]));
  }));
  const main=await identity();
  const state={origin,name:"Shop",devices:[],offer:{id:"a",code,expires:Date.now()+60000}};
  const socket=connect(ssh,"127.0.0.1");
  await once(socket,"connect");
  const frames = [];
  socket.on("data",chunk=>frames.push(chunk.toString()));
  const live={};
  const worker=await link(socket,socket,()=>socket.destroy(),{
    identity:main,config:()=>state,publish:status=>Object.assign(live,status),
    address:()=>({port:engine.address().port,token:"local-only"}),follow:()=>()=>{}
  });
  t.after(()=>{worker.close();socket.destroy();});
  await until(()=>live.online && live.offerId==="a");
  async function dial(route) {
    const ws=new WebSocket("ws://127.0.0.1:"+web+"/socket",{origin,headers:{Host:"shop.example"}});
    t.after(()=>ws.terminate());
    await once(ws,"open");
    const messages=on(ws,"message");
    const next=async()=> (await messages.next()).value[0].toString();
    const closed=once(ws,"close").then(([reason])=>reason);
    ws.send(route);
    return {ws,next,closed};
  }
  async function phone(client,invite="",proof=invite) {
    const route = invite ? await pairingRoute(invite) : await hostRoute(main.key);
    const raw = await dial("v2:"+route);
    const computer=JSON.parse(await raw.next());
    assert.equal(computer.key,main.key);
    const phone = {key:client.key,nonce:nonce()};
    const keys=await sessionKeys({privateKey:client.privateKey,computer,phone,origin,code:proof});
    raw.ws.send(JSON.stringify({...phone,proof:await keys.seal('{"name":"iPhone"}')}));
    return {
      ...raw, pin:keys.pin,
      send:async input=>raw.ws.send(await keys.seal(JSON.stringify(input))),
      receive:async()=>JSON.parse(await keys.open(await raw.next()))
    };
  }
  return {main,state,live,worker,calls,frames,dial,phone};
}

test("pair, reconnect, send and revoke two open sessions without exposing the engine", {timeout:10000}, async t=>{
  const {state,live,worker,calls,frames,dial,phone}=await setup(t);
  const client=await identity();
  const first=await phone(client,code);
  assert.deepEqual(await first.receive(),{waiting:true});
  assert.equal(live.pending.pin,first.pin);
  assert.equal(live.pending.name,"iPhone");
  assert.equal((await (await phone(await identity(),code)).closed),4009);
  assert.equal(calls.length,0);
  assert.deepEqual(live.connected,[]);
  const device={id:live.pending.id,public:live.pending.public};
  state.devices.push(device);
  state.offer=null;
  worker.refresh();
  assert.deepEqual(await first.receive(),{ready:true});
  assert.equal((await first.receive())[0].data[0].title,"A private conversation");
  assert.deepEqual(calls[0],{token:"local-only"});
  assert.equal(await (await dial("v2:"+await pairingRoute(code))).closed,4010);
  const second=await phone(client);
  assert.deepEqual(await second.receive(),{ready:true});
  assert.equal((await second.receive())[0].computer.name,"Shop");
  assert.deepEqual(live.connected,[device.id]);
  await second.send({id:1,op:"chat.send",chat:"one",text:"A personal message"});
  assert.equal((await second.receive())[0].ok,true);
  assert.equal(calls.at(-1).text,"A personal message");
  await second.send({id:2,op:"files.read",chat:"one"});
  assert.equal((await second.receive())[0].ok,false);
  assert.equal(calls.at(-1).op,"chat.send");
  for (const text of [code,"A personal message","A private conversation","local-only"]) {
    assert.equal(frames.join("").includes(text),false);
  }
  state.devices=[];
  worker.refresh();
  assert.deepEqual(await Promise.all([first.closed,second.closed]),[4003,4003]);
  assert.deepEqual(live.connected,[]);
  assert.equal(await (await phone(client)).closed,4003);
});

test("a changed, expired or declined invitation never reaches the engine", {timeout:10000}, async t=>{
  const {worker,state,live,phone,calls,dial}=await setup(t);
  const client=await identity();
  assert.equal(await (await phone(client,code,"different")).closed,4001);
  assert.equal(live.pending,undefined);
  assert.equal(await (await phone(client)).closed,4003);
  const first=await phone(client,code);
  await first.receive();
  state.offer={id:"b",code:"B"+code.slice(1),expires:Date.now()+5000};
  worker.refresh();
  assert.equal(await first.closed,4001);
  await until(()=>live.offerId==="b");
  assert.equal(live.pending,undefined);
  const other=await phone(client,state.offer.code);
  await other.receive();
  state.offer.expires=Date.now()-1;
  worker.refresh();
  assert.equal(await other.closed,4001);
  await until(()=>!live.offerId);
  assert.equal(await (await dial("v2:"+await pairingRoute(state.offer.code))).closed,4010);
  assert.deepEqual(calls,[]);
});
