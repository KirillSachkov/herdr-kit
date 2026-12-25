// An SSH stdio forward carries multiple independent phone sessions for one computer.
import { createServer } from "node:net";
import { createHash, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { createSite } from "./server.js";

export const route = key => createHash("sha256").update(key).digest("hex");
export function channel(input, output, receive, stop) {
  const lines = createInterface({input,crlfDelay:Infinity});
  lines.on("line",line=>{
    try { receive(JSON.parse(line)); } catch { stop(); }
  });
  input.on("error",stop);
  output.on("error",stop);
  lines.on("close",stop);
  return frame=>{
    if (output.destroyed || output.writableLength > 16*1024*1024) return stop();
    output.write(JSON.stringify(frame)+"\n");
  };
}

export function hub(origin) {
  const computers = new Map();
  const uplink = createServer(socket=>{
    socket.setTimeout(65000,()=>socket.destroy());
    const phones = new Map();
    let id;
    const send = channel(socket,socket,frame=>{
      if (!id) {
        if (typeof frame.route !== "string" || !/^[0-9a-f]{64}$/.test(frame.route)) return socket.destroy();
        if (computers.has(frame.route)) return socket.destroy();
        id = frame.route;
        computers.set(id,{send,phones,socket});
        return;
      }
      if (frame.ping) return send({pong:true});
      const phone = phones.get(frame.session);
      if (!phone || phone.readyState !== 1) return;
      if (frame.close) return phone.close(4010);
      if (phone.bufferedAmount > 4000000) return phone.terminate();
      if (typeof frame.data === "string") phone.send(frame.data);
    },()=>socket.destroy());
    socket.on("close",()=>{
      if (computers.get(id)?.socket === socket) computers.delete(id);
      for (const phone of phones.values()) phone.close(4010);
    });
  });
  const site = createSite(origin,phone=>{
    const session = randomUUID();
    let computer,alive = true;
    const timeout = setTimeout(()=>phone.terminate(),10000);
    const ping = setInterval(()=>{
      if (!alive) return phone.terminate();
      alive = false;
      phone.ping();
    },25000);
    phone.on("pong",()=>{alive=true;});
    phone.on("error",()=>phone.terminate());
    phone.on("message",raw=>{
      if (phone.readyState !== 1) return;
      if (!computer) {
        clearTimeout(timeout);
        if (raw.length>128) return phone.close(4001);
        computer = computers.get(route(raw));
        if (!computer) return phone.close(4001);
        computer.phones.set(session,phone);
        computer.send({session,open:true});
      } else computer.send({session,data:raw.toString()});
    });
    phone.on("close",()=>{
      clearTimeout(timeout);
      clearInterval(ping);
      computer?.phones.delete(session);
      if (computer && !computer.socket.destroyed) computer.send({session,close:true});
    });
  });
  return {site,uplink};
}

if (import.meta.main) {
  const origin = process.argv[2];
  if (new URL(origin).origin !== origin || !origin.startsWith("https://")) throw Error("Expected an HTTPS origin");
  const {site,uplink} = hub(origin);
  uplink.listen(18740,"127.0.0.1");
  site.listen(8741,"127.0.0.1");
}
