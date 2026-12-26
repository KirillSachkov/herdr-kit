import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { hub } from "./hub.js";
import { attach } from "./computer.js";
import { createBridge } from "./server.js";

test("two desktops with identical thread ids stay isolated across disconnects", {timeout:8000}, async t=>{
  const origin="https://shop.example";
  const {site,uplink}=hub(origin);
  async function listen(server) {
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    t.after(()=>server.close());
    return server.address().port;
  }
  const web=await listen(site), ssh=await listen(uplink);
  const sent=[];
  async function desktop(name) {
    const engine=new WebSocketServer({host:"127.0.0.1",port:0});
    await once(engine,"listening");
    t.after(()=>engine.close());
    engine.on("connection",ws=>ws.on("message",raw=>{
      const m=JSON.parse(raw);
      if (m.op==="sub" && m.topic==="chats") ws.send(JSON.stringify([{id:0,ok:true,data:[{id:"a",title:name,agent:"example",open:1}]}]));
      if (m.op==="sub" && m.topic==="catalog") ws.send(JSON.stringify([{id:m.id,ok:true,data:{example:{login:"private",now:{model:name,effort:"low"},models:[{id:name,name,efforts:["low","high"],speeds:[{id:"fast",name:"Fast",private:true}]}]}}}]));
      if (m.topic==="usage") ws.send(JSON.stringify([{id:m.id,ok:true,data:{example:{windows:[{name,plan:true,percent:42}]}}}]));
      if (m.op==="chat.set") ws.send(JSON.stringify([{id:m.id,ok:true,data:m.model ?? m.effort ?? m.mode}]));
      if (m.op==="chat.send") {
        sent.push([name,m.chat,m.text]);
        ws.send(JSON.stringify([{id:m.id,ok:true}]));
      }
    }));
    const port=await listen(createBridge(origin,Buffer.from(name),()=>({port:engine.address().port,token:"test"}),()=>()=>{}));
    const socket=connect(ssh,"127.0.0.1");
    await once(socket,"connect");
    const cleanup=attach(socket,socket,()=>socket.destroy(),{key:name,origin,port,name});
    socket.on("close",cleanup);
    t.after(()=>socket.destroy());
    return socket;
  }
  async function dial(name) {
    const ws=new WebSocket("ws://127.0.0.1:"+web+"/socket",{origin,headers:{Host:"shop.example"}});
    t.after(()=>ws.terminate());
    await once(ws,"open");
    ws.send(name);
    return ws;
  }
  const a=await desktop("shop");
  await desktop("site");
  const bad=await dial("wrong");
  assert.equal((await once(bad,"close"))[0],4001);
  const first=await dial("shop");
  assert.equal(JSON.parse((await once(first,"message"))[0])[0].data[0].title,"shop");
  const second=await dial("site");
  assert.equal(JSON.parse((await once(second,"message"))[0])[0].computer.name,"site");
  a.destroy();
  await once(first,"close");
  const received=[];
  second.on("message",raw=>received.push(...JSON.parse(raw)));
  second.send(JSON.stringify({id:2,op:"chat.open",chat:"a"}));
  const catalog=JSON.parse((await once(second,"message"))[0])[0];
  assert.equal(catalog.ev,"mobile.models");
  assert.deepEqual(catalog.data.example,{model:"site",effort:"low",models:[{id:"site",name:"site",efforts:["low","high"],speeds:[{id:"fast",name:"Fast"}]}],discover:false});
  if (received.length<2) await once(second,"message");
  assert.equal(received[1].id,"usage");
  assert.equal(received[1].data.example.windows[0].name,"site");
  second.send(JSON.stringify({id:5,op:"chat.access",agent:"example",chat:"a",value:"plan"}));
  assert.equal(JSON.parse((await once(second,"message"))[0])[0].data,"plan");
  second.send(JSON.stringify({id:3,op:"chat.model",agent:"example",chat:"a",model:"site"}));
  assert.equal(JSON.parse((await once(second,"message"))[0])[0].data,"site");
  second.send(JSON.stringify({id:4,op:"chat.option",agent:"example",chat:"a",model:"site",field:"effort",value:"high"}));
  assert.equal(JSON.parse((await once(second,"message"))[0])[0].data,"high");
  second.send(JSON.stringify({id:1,op:"chat.send",chat:"a",text:"hello"}));
  await once(second,"message");
  assert.deepEqual(sent,[["site","a","hello"]]);
});
