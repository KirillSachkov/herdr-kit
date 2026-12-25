import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import { followDesktop } from "./desktop.js";

const assets = new Map();
for (const name of ["index.html","app.js","style.css","sw.js","app.webmanifest","192.png","512.png","model.js","lang.js","ru.js","locale.js"]) {
  const dir = ["model.js","lang.js","ru.js","locale.js"].includes(name) ? "../herdr/mods/kit/" : "./";
  assets.set("/" + name, readFileSync(new URL(dir + name, import.meta.url)));
}
const types = {html:"text/html",js:"text/javascript",css:"text/css",webmanifest:"application/manifest+json",png:"image/png"};

// Accept bytes only, never a path supplied by the phone. Keep the saved copy for chat history.
export function saveUpload(file, state = process.env.HERDR_KIT_STATE || join(homedir(),".local/state/herdr-kit")) {
  if (typeof file?.name !== "string" || typeof file.data !== "string" || file.data.length > 6990508) throw Error();
  const bytes = Buffer.from(file.data,"base64");
  if (!bytes.length || bytes.length > 5*1024*1024 || bytes.toString("base64") !== file.data) throw Error();
  const name = file.name.replace(/[^\p{L}\p{N}._ -]/gu,"_").slice(-60).replace(/[. ]+$/,"");
  if (!name) throw Error();
  const folder = join(state,"pasted");
  mkdirSync(folder,{recursive:true,mode:0o700});
  const path = join(folder,randomBytes(12).toString("hex")+"-"+name);
  writeFileSync(path,bytes,{flag:"wx",mode:0o600});
  return path;
}

export function request({id,op,chat,text,ask,choice,answers,limit}, chats) {
  if (!Number.isSafeInteger(id)) return;
  const source = chats.get(chat);
  if (!source?.open) return;
  switch (op) {
    case "chat.new": return {id,op,agent:source.agent,cwd:source.cwd,model:source.model};
    case "chat.open": return {id,op,chat,limit:Math.min(2000,Math.max(120,limit|0))};
    case "unsub": return {id,op,topic:"chat:"+chat};
    case "chat.send": if (typeof text === "string" && text.length <= 120000 && text.trim()) return {id,op,chat,text,later:true}; break;
    case "chat.stop": return {id,op,chat};
    case "chat.answer": return {id,op,chat,ask,choice,answers};
  }
}

function bridge(phone, key, address, follow) {
  let engine, ready = false;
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
          for (const m of batch) {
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
          if (phone.readyState === 1) phone.send(data.toString());
        });
        return;
      }
      if (!ready) return phone.close(1008);
      const input = JSON.parse(raw);
      if (input.ack === 1) return engine.send('{"ack":1}');
      const call = request(input,chats);
      if (!call) return phone.send(JSON.stringify([{id:input.id,ok:false}]));
      if (call.op === "chat.send" && input.upload) {
        try { call.files = [saveUpload(input.upload)]; }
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
