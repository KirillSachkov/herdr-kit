// One link belongs to one desktop gateway. No engine connection is made until
// the peer has proved possession of an approved device key.
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { platform } from "node:os";
import { channel, route } from "./channel.js";
import { hostRoute, nonce, ordered, sessionKeys } from "./secure.js";
import { conversation } from "./bridge.js";

export async function link(input, output, stop, {identity, config, publish, address, follow}) {
  const host = await hostRoute(identity.key);
  const sessions = new Map();
  let active = true, online = false, alive = true, sent, registered, waiting;
  const offer = () => {
    const current = config()?.offer;
    if (current?.expires > Date.now()) return { ...current, route:route("herdr-kit/pair/" + current.code) };
  };
  const authorized = key => config()?.devices.find(d => d.public === key);

  function status() {
    const connected = new Set();
    for (const phone of sessions.values()) if (phone.device) connected.add(phone.device);
    const current = offer();
    publish({online, offerId:current && current.route === registered ? current.id : undefined, connected:[...connected], pending:waiting?.request});
  }

  class Phone extends EventEmitter {
    readyState = 1;
    bufferedAmount = 0;
    incoming = ordered(() => this.close(4001));
    outgoing = ordered(() => this.close());
    constructor(session, selected) {
      super();
      this.id = session;
      sessions.set(session,this);
      this.invite = selected !== host;
      if (this.invite) {
        this.offer = offer();
        if (!this.offer || this.offer.route !== selected) return this.close(4001);
      }
      this.hello = {key:identity.key,nonce:nonce()};
      this.timer = setTimeout(() => this.close(),12000);
      send({session,data:JSON.stringify(this.hello)});
    }
    close(reason = 4010) {
      if (this.readyState !== 1) return;
      this.readyState = 3;
      clearTimeout(this.timer);
      sessions.delete(this.id);
      if (waiting === this) waiting = undefined;
      this.emit("close");
      if (reason && active) send({session:this.id,close:reason});
      if (active && (this.device || this.request)) status();
    }
    terminate() { this.close(); }
    send(data) {
      this.outgoing(data, async text => {
        if (this.readyState !== 1) return;
        const sealed = await this.keys.seal(text);
        if (this.readyState === 1 && (!this.device || authorized(this.public)?.id === this.device)) {
          send({session:this.id,data:sealed});
        }
      });
    }
    start(device) {
      if (waiting === this) waiting = undefined;
      clearTimeout(this.timer);
      this.device = device.id;
      this.send('{"ready":true}');
      try {
        conversation(this,address,follow,{name:config().name,platform:platform()});
        status();
      } catch { this.close(); }
    }
    refresh() {
      if (!config()) return this.close();
      const approved = this.public && authorized(this.public);
      if (this.device) {
        if (approved?.id !== this.device) this.close(4003);
      } else if (this.request && approved?.id === this.request.id) {
        this.start(approved);
      } else if (this.invite && this.offer.id !== offer()?.id) this.close(4001);
    }
    receive(data) {
      this.incoming(data, async text => {
        if (this.readyState !== 1) return;
        if (this.device) {
          const message = await this.keys.open(text);
          this.refresh();
          if (this.readyState === 1) this.emit("message",message);
          return;
        }
        if (this.request || text.length > 2048) return this.close(4001);
        const hello = JSON.parse(text);
        const current = config();
        if (!current) return this.close();
        const keys = await sessionKeys({
          privateKey:identity.privateKey,computer:this.hello,phone:hello,
          origin:current.origin,code:this.offer?.code,desktop:true
        });
        const proof = JSON.parse(await keys.open(hello.proof));
        if (this.readyState !== 1) return;
        this.keys = keys;
        this.public = hello.key;
        const device = authorized(hello.key);
        if (!this.invite) {
          if (!device) return this.close(4003);
          return this.start(device);
        }
        if (this.offer.id !== offer()?.id || device) return this.close(4001);
        if (waiting) return this.close(4009);
        const name = ["iPhone","iPad","Android","Browser"].includes(proof.name) ? proof.name : "Browser";
        this.request = {id:randomUUID(),offerId:this.offer.id,public:hello.key,name,pin:keys.pin};
        waiting = this;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.close(4001),Math.max(1,this.offer.expires-Date.now()));
        this.send('{"waiting":true}');
        status();
      });
    }
  }

  const send = channel(input,output,frame => {
    if (!active) return;
    if (frame.pong) { alive = true; return; }
    if (frame.registered) {
      if (frame.offer === sent) {
        online = true;
        registered = sent;
        status();
      }
      return;
    }
    const session = frame.session;
    if (typeof session !== "string" || session.length > 64) return stop();
    const phone = sessions.get(session);
    if (frame.open) {
      if (phone || sessions.size >= 24) return send({session,close:4009});
      new Phone(session,frame.route);
    } else if (frame.close) phone?.close(0);
    else phone?.receive(frame.data);
  }, stop);

  function refresh() {
    if (!active) return;
    if (!config()) return stop();
    const next = offer()?.route || null;
    if (sent !== next) {
      sent = next;
      send({v:2,route:host,offer:sent});
    }
    for (const phone of sessions.values()) phone.refresh();
  }
  refresh();
  const timer = setInterval(() => {
    if (!alive || !online) return stop();
    alive = false;
    send({ping:true});
    status();
  },20000);
  return {
    refresh,
    close() {
      active = online = false;
      registered = undefined;
      clearInterval(timer);
      for (const phone of sessions.values()) phone.close(0);
      status();
    }
  };
}
