import { conversation } from "./bridge.js";
export { request, saveUpload, uploadBuffer } from "./bridge.js";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import { followDesktop } from "./desktop.js";

const assets = new Map();
for (const name of ["index.html","app.js","gallery.js","zoom.js","scanner.js","pair.js","secure.js","steps.js","timeline.js","feed.js","markdown.js","limits.js","style.css","sw.js","app.webmanifest","192.png","512.png","access.js","choice.js","model.js","lang.js","ru.js","locale.js"]) {
  const dir = ["access.js","choice.js","model.js","lang.js","ru.js","locale.js"].includes(name) ? "../herdr/mods/kit/" : "./";
  assets.set("/" + name, readFileSync(new URL(dir + name, import.meta.url)));
}
assets.set("/markdown-it.js", readFileSync(new URL("./dist/markdown-it.min.js", import.meta.resolve("markdown-it"))));
const qr = import.meta.resolve("jsqr");
assets.set("/jsqr.js", Buffer.concat([
  Buffer.from("/*! jsQR\n"),readFileSync(new URL("../LICENSE",qr)),Buffer.from("\n*/\n"),
  readFileSync(new URL(qr))
]));
const types = {html:"text/html",js:"text/javascript",css:"text/css",webmanifest:"application/manifest+json",png:"image/png"};

function bridge(phone, key, address, follow) {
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
  phone.on("close", () => clearTimeout(timeout));
  phone.once("message", raw => {
    try {
      if (raw.length !== key.length || !timingSafeEqual(raw,key)) return phone.close(4001);
      clearTimeout(timeout);
      conversation(phone,address,follow,null,WebSocket);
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
      "Content-Security-Policy":"default-src 'self'; img-src 'self' blob:; connect-src 'self' "+origin.replace(/^http/,"ws")+"; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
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
