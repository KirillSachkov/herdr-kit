import { accessModes } from "../herdr/mods/kit/access.js";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import { followDesktop } from "./desktop.js";
import { maxBytes, partBytes } from "./limits.js";
import { suits, activeModel, speedsOf } from "../herdr/mods/kit/choice.js";

const assets = new Map();
for (const name of ["index.html","app.js","steps.js","markdown.js","limits.js","style.css","sw.js","app.webmanifest","192.png","512.png","access.js","choice.js","model.js","lang.js","ru.js","locale.js"]) {
  const dir = ["access.js","choice.js","model.js","lang.js","ru.js","locale.js"].includes(name) ? "../herdr/mods/kit/" : "./";
  assets.set("/" + name, readFileSync(new URL(dir + name, import.meta.url)));
}
assets.set("/markdown-it.js", readFileSync(new URL("./dist/markdown-it.min.js", import.meta.resolve("markdown-it"))));
const types = {html:"text/html",js:"text/javascript",css:"text/css",webmanifest:"application/manifest+json",png:"image/png"};

// Accept bytes only, never a path supplied by the phone. Keep the saved copy for chat history.
function decode(data,limit) {
  if (typeof data !== "string" || data.length > Math.ceil(limit/3)*4) throw Error();
  const bytes = Buffer.from(data,"base64");
  if (!bytes.length || bytes.length > limit || bytes.toString("base64") !== data) throw Error();
  return bytes;
}

export function saveUpload(file, state = process.env.HERDR_KIT_STATE || join(homedir(),".local/state/herdr-kit")) {
  if (typeof file?.name !== "string") throw Error();
  const bytes = Buffer.isBuffer(file.data) ? file.data : decode(file.data,5*1024*1024);
  if (!bytes.length || bytes.length>maxBytes) throw Error();
  const name = file.name.replace(/[^\p{L}\p{N}._ -]/gu,"_").slice(-60).replace(/[. ]+$/,"");
  if (!name) throw Error();
  const folder = join(state,"pasted");
  mkdirSync(folder,{recursive:true,mode:0o700});
  const path = join(folder,randomBytes(12).toString("hex")+"-"+name);
  writeFileSync(path,bytes,{flag:"wx",mode:0o600});
  return path;
}

// One incomplete upload per phone connection. Only a complete message creates a file.
export function uploadBuffer() {
  let pending, timer;
  function clear() { clearTimeout(timer); pending=undefined; }
  function part({chat,token,offset,size,name,data}) {
    if (!Number.isSafeInteger(size) || size<1 || size>maxBytes || typeof token!=="string" || token.length>64) throw Error();
    if (offset===0) {
      if (typeof name!=="string" || name.length>512) throw Error();
      clear();
      pending={chat,token,name,size,offset:0,parts:[]};
    }
    const p=pending;
    if (!p || p.token!==token || p.chat!==chat || p.size!==size || offset!==p.offset) throw Error();
    const bytes=decode(data,partBytes);
    if (bytes.length!==Math.min(partBytes,size-offset)) throw Error();
    p.parts.push(bytes);
    p.offset+=bytes.length;
    clearTimeout(timer);
    timer=setTimeout(clear,90000).unref();
    return p.offset;
  }
  function finish(chat,token) {
    const p=pending;
    if (!p || p.token!==token || p.chat!==chat || p.offset!==p.size) throw Error();
    clear();
    return {name:p.name,data:Buffer.concat(p.parts,p.size)};
  }
  return {part,finish,clear};
}

export function request({id,op,chat,text,ask,choice,answers,limit,model,agent,field,value}, chats, catalog={}) {
  if (!Number.isSafeInteger(id) || id<=0) return;
  const source = chats.get(chat);
  if (!source?.open) return;
  switch (op) {
    case "chat.access": {
      const entry=catalog?.[agent];
      if (!agent || agent!==(source.to || source).agent || !entry || typeof value!=="string") return;
      if (!accessModes(entry.modes,x=>x).some(m=>m.id===value)) return;
      return {id,op:"chat.set",chat,mode:value};
    }
    case "chat.models": {
      const current=source.to || source;
      const entry=catalog[current.agent];
      if (current.agent!==agent || !entry?.acp || !entry.installed) return;
      if (model===undefined) return {id,op:"catalog.look",agent};
      const known=activeModel(current,entry.models || [],entry.now?.model);
      if (known && known.id===model && !known.efforts) return {id,op:"catalog.look",agent,model};
      return;
    }
    case "chat.option": {
      const current=source.to || source;
      if (!current.agent || current.agent!==agent || typeof value!=="string") return;
      const entry=catalog[agent];
      const known=activeModel(current,entry?.models || [],entry?.now?.model);
      if (!known || known.id!==model || model==="default") return;
      const allowed=field==="effort" && known.efforts?.includes(value)
        || field==="speed" && speedsOf(known).some(s=>s.id===value);
      if (!allowed) return;
      return {id,op:"chat.set",chat,...(source.to ? {agent} : {}),[field]:value};
    }
    case "chat.model": {
      const current=source.to || source;
      if (!current.agent || current.agent!==agent) return;
      const entry=catalog[agent];
      const selected=entry?.models?.find(m=>m.id===model && model!=="default");
      if (!selected) return;
      return {id,op:"chat.set",chat,...(source.to ? {agent} : {}),...suits(selected,{effort:current.effort,speed:current.speed ?? entry.now?.speed})};
    }
    case "upload.send":
    case "chat.send": if (typeof text === "string" && text.length <= 120000 && text.trim()) return {id,op:"chat.send",chat,text,later:true}; break;
    case "chat.new": return {id,op,agent:source.agent,cwd:source.cwd,model:source.model};
    case "chat.open": return {id,op,chat,limit:Math.min(2000,Math.max(120,limit|0))};
    case "unsub": return {id,op,topic:"chat:"+chat};
    case "chat.stop": return {id,op,chat};
    case "chat.answer": return {id,op,chat,ask,choice,answers};
  }
}

function bridge(phone, key, address, follow) {
  let engine, ready = false;
  let catalog, subscribed=false;
  const upload=uploadBuffer();
  phone.once("close",upload.clear);
  const chats = new Map();
  const timeout = setTimeout(() => phone.terminate(), 10000);
  let alive = true;
  const heartbeat = setInterval(() => {
    if (!alive) return phone.terminate();
    alive = false;
    phone.ping();
  },25000);
  phone.on("pong", () => { alive = true; });
  phone.on("close", () => clearInterval(heartbeat));
  phone.on("error", () => phone.terminate());
  phone.on("close", () => { clearTimeout(timeout); engine?.terminate(); });
  phone.on("message", raw => {
    try {
      if (!engine) {
        if (raw.length !== key.length || !timingSafeEqual(raw,key)) return phone.close(4001);
        const {port,token} = address();
        engine = new WebSocket("ws://127.0.0.1:"+Number(port));
        engine.on("error", () => phone.close(4010));
        engine.on("close", () => phone.close(4010));
        engine.on("open", () => {
          engine.send(JSON.stringify({token}));
          engine.send(JSON.stringify({id:0,op:"sub",topic:"chats"}));
        });
        engine.on("message", data => {
          const batch = JSON.parse(data);
          let changed=false;
          for (const m of batch) {
            if (m.id==="models" || m.ev==="catalog") {
              changed=true;
              catalog=m.data || {};
              m.ev="mobile.models";
              m.data=Object.fromEntries(Object.entries(catalog).map(([agent,a])=>[agent,{
                mode:a.now?.mode,modes:a.modes?.map(({id,name,about})=>({id,name,about})),
                model:a.now?.model,effort:a.now?.effort,speed:a.now?.speed,discover:!!(a.acp && a.installed),
                models:(a.models || []).filter(x=>x.id && x.id!=="default").map(({id,name,efforts,speeds})=>({
                  id,name:name||id,efforts:efforts?.filter(e=>typeof e==="string"),
                  speeds:speeds?.map(s=>({id:s.id,name:s.name||s.id}))
                }))
              }]));
            }
            const state=m.data?.snapshot?.state || m.data?.state;
            if (state?.id && m.ev==="chat:"+state.id) chats.set(state.id,state);
            if (m.data?.chat && m.data.agent) chats.set(m.data.chat,{...m.data,open:1});
            if (m.id === 0 && m.ok && !ready) {
              clearTimeout(timeout);
              ready = true;
              phone.once("close",follow(value => {
                if (phone.readyState === 1) phone.send('[{"ev":"desktop.theme","data":'+value+'}]');
              }));
              for (const c of m.data) chats.set(c.id,c);
            }
            if (m.ev === "chats" && m.data.one) chats.set(m.data.one.id,m.data.one);
          }
          if (phone.bufferedAmount > 4000000) return phone.terminate();
          if (phone.readyState === 1) phone.send(changed?JSON.stringify(batch):data.toString());
        });
        return;
      }
      if (!ready) return phone.close(1008);
      const input = JSON.parse(raw);
      if (input.ack === 1) return engine.send('{"ack":1}');
      if (input.op==="upload.part" && Number.isSafeInteger(input.id) && chats.get(input.chat)?.open) {
        const reply={id:input.id,ok:true,part:true};
        try { reply.data=upload.part(input); } catch { reply.ok=false; }
        return phone.send(JSON.stringify([reply]));
      }
      const call = request(input,chats,catalog);
      if (!call) return phone.send(JSON.stringify([{id:input.id,ok:false}]));
      if (call.op==="chat.open" && !subscribed) {
        subscribed=true;
        engine.send(JSON.stringify({id:"models",op:"sub",topic:"catalog"}));
        engine.send(JSON.stringify({id:"usage",op:"sub",topic:"usage"}));
      }
      if (call.op === "chat.send" && (input.upload || input.op==="upload.send")) {
        try { call.files = [saveUpload(input.op==="upload.send"?upload.finish(input.chat,input.token):input.upload)]; }
        catch { return phone.send(JSON.stringify([{id:input.id,ok:false}])); }
      }
      engine.send(JSON.stringify(call));
    } catch { phone.close(4010); }
  });
}

export function createBridge(origin,key,address,follow = followDesktop()) {
  return createSite(origin,phone => bridge(phone,key,address,follow));
}

export function createSite(origin,accept) {
  const host = new URL(origin).host;
  const server = createServer((req,res) => {
    const path = req.url === "/" ? "/index.html" : req.url;
    if (req.headers.host !== host || !assets.has(path)) return res.writeHead(404).end();
    res.writeHead(200,{
      "Content-Type":types[path.split(".").pop()],
      "Cache-Control":"no-cache",
      "X-Content-Type-Options":"nosniff",
      "Referrer-Policy":"no-referrer",
      "Content-Security-Policy":"default-src 'self'; connect-src 'self' "+origin.replace(/^http/,"ws")+"; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    }).end(assets.get(path));
  });
  const ws = new WebSocketServer({noServer:true,maxPayload:8*1024*1024});
  server.on("upgrade",(req,socket,head) => {
    if (req.headers.origin !== origin || req.headers.host !== host || req.url !== "/socket") return socket.destroy();
    ws.handleUpgrade(req,socket,head,accept);
  });
  return server;
}

if (import.meta.main) {
  const origin = process.argv[2] || "http://localhost:8741";
  if (new URL(origin).origin !== origin || !/^https:\/\//.test(origin) && origin !== "http://localhost:8741") throw Error("Expected an HTTPS origin");
  const key = randomBytes(24).toString("base64url");
  const state = process.env.HERDR_KIT_STATE || join(homedir(),".local/state/herdr-kit");
  createBridge(origin,Buffer.from(key),() => JSON.parse(readFileSync(join(state,"daemon.json"))))
    .listen(8741,"127.0.0.1",() => {
      const access = origin+"\n"+key+"\n";
      if (process.env.KIT_ACCESS_FILE) writeFileSync(process.env.KIT_ACCESS_FILE,access,{mode:0o600});
      else process.stdout.write(access);
    });
}
