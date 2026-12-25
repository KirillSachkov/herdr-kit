import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir, hostname, platform } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";
import { channel, route } from "./hub.js";
import { createBridge } from "./server.js";

export function attach(input,output,stop,{key,origin,port,name}) {
  const sessions = new Map();
  let alive = true;
  const send = channel(input,output,frame=>{
    if (frame.pong) { alive = true; return; }
    const session = frame.session;
    if (frame.open) {
      const client = new WebSocket("ws://127.0.0.1:"+port+"/socket",{origin,headers:{Host:new URL(origin).host}});
      sessions.set(session,client);
      client.on("error",()=>client.terminate());
      client.on("close",()=>{
        if (sessions.delete(session)) send({session,close:true});
      });
      client.on("open",()=>client.send(key));
      client.on("message",raw=>{
        const batch = JSON.parse(raw);
        for (const m of batch) if (m.id === 0 && m.ok) m.computer = {name,platform:platform()};
        send({session,data:JSON.stringify(batch)});
      });
    } else {
      const client = sessions.get(session);
      if (!client) return;
      if (frame.close) { sessions.delete(session); client.terminate(); }
      else if (client.readyState===1) client.send(frame.data);
    }
  },stop);
  send({route:route(key)});
  const timer = setInterval(()=>{
    if (!alive) return stop();
    alive = false;
    send({ping:true});
  },20000);
  return ()=>{
    clearInterval(timer);
    for (const ws of sessions.values()) ws.terminate();
    sessions.clear();
  };
}

if (import.meta.main) {
  const [host,origin,name=hostname()] = process.argv.slice(2);
  if (!host || host.startsWith("-") || !origin?.startsWith("https://") || new URL(origin).origin !== origin)
    throw Error("Usage: node computer.js ssh-host https://shop.example [name]");
  const dir = join(homedir(),".local/share/herdr-mobile");
  mkdirSync(dir,{recursive:true,mode:0o700});
  const file = process.env.KIT_ACCESS_FILE || join(dir,"access.txt");
  let key;
  try {
    const [url,saved] = readFileSync(file,"utf8").trim().split(/\r?\n/);
    if (url !== origin || !/^[\w-]{32}$/.test(saved)) throw Error("Check KIT_ACCESS_FILE and origin");
    key = saved;
  } catch (e) {
    if (e.code!=="ENOENT") throw e;
    key = randomBytes(24).toString("base64url");
    writeFileSync(file,origin+"\n"+key+"\n",{flag:"wx",mode:0o600});
  }
  console.log(file);
  const state = process.env.HERDR_KIT_STATE || join(homedir(),".local/state/herdr-kit");
  const server = createBridge(origin,Buffer.from(key),()=>JSON.parse(readFileSync(join(state,"daemon.json"))));
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  let ssh;
  for (const signal of ["SIGINT","SIGTERM"]) process.on(signal,()=>{ssh?.kill();process.exit();});
  while (true) {
    ssh = spawn("ssh",["-T","-o","BatchMode=yes","-o","ConnectTimeout=12","-o","ServerAliveInterval=20","-o","ServerAliveCountMax=3","-W","127.0.0.1:18740",host],{stdio:["pipe","pipe","inherit"],windowsHide:true});
    const child = ssh;
    const cleanup = attach(child.stdout,child.stdin,()=>child.kill(),{key,origin,port:server.address().port,name});
    await once(child,"close");
    cleanup();
    await sleep(5000);
  }
}
