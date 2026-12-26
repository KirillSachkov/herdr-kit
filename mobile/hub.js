// A loopback SSH forward carries independent phone sessions for one computer.
// A managed computer has a permanent route and, during pairing, one temporary route.
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { createSite } from "./server.js";
import { channel, route } from "./channel.js";
export { channel, route };

const valid = id => typeof id === "string" && /^[0-9a-f]{64}$/.test(id);

export function hub(origin) {
  const computers = new Map();
  const uplink = createServer(socket => {
    socket.setTimeout(65000, () => socket.destroy());
    const phones = new Map();
    let id, offer, managed;
    const send = channel(socket, socket, frame => {
      if (!id || (managed && "offer" in frame)) {
        if (!id) {
          if (!valid(frame.route)) return socket.destroy();
          managed = frame.v === 2;
          id = managed ? "v2:" + frame.route : routeId(frame.route);
          if (computers.has(id)) return socket.destroy();
          computers.set(id, {send, phones, socket});
        }
        if (!managed) return;
        const next = frame.offer === null ? null : "v2:" + frame.offer;
        if (next && (!valid(frame.offer) || next === id || (next !== offer && computers.has(next)))) return socket.destroy();
        if (offer) computers.delete(offer);
        offer = next;
        if (offer) computers.set(offer, computers.get(id));
        send({registered:true, offer:frame.offer});
        return;
      }
      if (frame.ping) return send({pong:true});
      const phone = phones.get(frame.session);
      if (!phone || phone.readyState !== 1) return;
      if (frame.close) return phone.close([4001,4003,4009].includes(frame.close) ? frame.close : 4010);
      if (phone.bufferedAmount > 4000000) return phone.terminate();
      if (typeof frame.data === "string") phone.send(frame.data);
    }, () => socket.destroy());
    socket.on("close", () => {
      for (const key of [id,offer]) if (computers.get(key)?.socket === socket) computers.delete(key);
      for (const phone of phones.values()) phone.close(4010);
    });
  });
  const site = createSite(origin, phone => {
    const session = randomUUID();
    let computer, alive = true;
    const timeout = setTimeout(() => phone.terminate(), 10000);
    const ping = setInterval(() => {
      if (!alive) return phone.terminate();
      alive = false;
      phone.ping();
    },25000);
    phone.on("pong", () => { alive = true; });
    phone.on("error", () => phone.terminate());
    phone.on("message", raw => {
      if (phone.readyState !== 1) return;
      if (!computer) {
        clearTimeout(timeout);
        if (raw.length > 128) return phone.close(4001);
        const first = raw.toString();
        const managed = first.startsWith("v2:");
        const key = managed ? first : routeId(route(raw));
        const found = computers.get(key);
        if (!found) return phone.close(managed ? 4010 : 4001);
        if (found.phones.size >= 24) return phone.close(4009);
        computer = found;
        computer.phones.set(session,phone);
        computer.send({session,open:true,...(managed ? {route:key.slice(3)} : {})});
      } else computer.send({session,data:raw.toString()});
    });
    phone.on("close", () => {
      clearTimeout(timeout);
      clearInterval(ping);
      computer?.phones.delete(session);
      if (computer && !computer.socket.destroyed) computer.send({session,close:true});
    });
  });
  return {site,uplink};
}

const routeId = hash => "v1:" + hash;

if (import.meta.main) {
  const origin = process.argv[2];
  if (new URL(origin).origin !== origin || !origin.startsWith("https://")) throw Error("Expected an HTTPS origin");
  const {site,uplink} = hub(origin);
  uplink.listen(18740,"127.0.0.1");
  site.listen(8741,"127.0.0.1");
}
