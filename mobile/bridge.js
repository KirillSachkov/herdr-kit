// Only an authenticated phone can open a conversation. Both connectors share this allowlist.
import { accessModes } from "../herdr/mods/kit/access.js";
import { suits, activeModel, speedsOf } from "../herdr/mods/kit/choice.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { maxBytes, partBytes } from "./limits.js";
import { pictures } from "./pictures.js";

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

export function request({id,op,chat,text,ask,choice,answers,limit,before,after,around,model,agent,field,value}, chats, catalog={}) {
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
    case "chat.history": {
      const field=before!==undefined?"before":after!==undefined?"after":"around", cursor={before,after,around}[field];
      if (typeof cursor!=="string" || !cursor || cursor.length>4096) return;
      return {id,op,chat,[field]:cursor,limit:Math.min(120,Math.max(1,limit|0 || 120))};
    }
    case "chat.open": return {id,op,chat,limit:Math.min(2000,Math.max(120,limit|0))};
    case "unsub": return {id,op,topic:"chat:"+chat};
    case "chat.stop": return {id,op,chat};
    case "chat.answer": {
      if (typeof ask !== "string" || typeof choice !== "string") return;
      if (answers !== undefined && (!answers || typeof answers !== "object" || Array.isArray(answers) ||
          !Object.values(answers).every(v=>Array.isArray(v) && v.every(item=>typeof item === "string")))) return;
      return {id,op,chat,ask,choice,answers};
    }
  }
}

// A phone is either an authenticated WebSocket or a private, ordered channel over SSH.
export function conversation(phone, address, follow, computer, Client = WebSocket) {
  let ready = false, catalog, subscribed = false;
  const chats = new Map(), upload = uploadBuffer(), images = pictures();
  const {port,token} = address();
  const engine = new Client("ws://127.0.0.1:"+Number(port));
  engine.addEventListener("error", () => phone.close(4010));
  engine.addEventListener("close", () => phone.close(4010));
  engine.addEventListener("open", () => {
    engine.send(JSON.stringify({token}));
    engine.send(JSON.stringify({id:0,op:"sub",topic:"chats"}));
  });
  engine.addEventListener("message", ({data}) => {
    if (phone.readyState !== 1) return;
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
      if (typeof m.ev==="string" && m.ev.startsWith("chat:")) {
        const chat=m.ev.slice(5), source=chats.get(chat);
        // Both the session host and this connector must understand cursors.
        if (m.data?.snapshot?.paged) { m.data.snapshot.pages=true; changed=true; }
        if (source?.open && images.collect(chat,source.cwd,m.data)) changed=true;
        if (!source?.open) images.drop(chat);
      }
      if ((m.data?.before || m.data?.after || m.data?.around) && Array.isArray(m.data.items)) {
        const chat=m.data.chat, source=chats.get(chat);
        if (source?.open && images.collect(chat,source.cwd,m.data)) changed=true;
      }
      if (m.data?.chat && m.data.agent) chats.set(m.data.chat,{...m.data,open:1});
      if (m.id === 0 && m.ok && !ready) {
        clearTimeout(timeout);
        if (computer) { m.computer = computer; changed = true; }
        ready = true;
        phone.once("close",follow(value => {
          if (phone.readyState === 1) phone.send('[{"ev":"desktop.theme","data":'+value+'}]');
        }));
        for (const c of m.data) chats.set(c.id,c);
      }
      if (m.ev === "chats" && m.data.one) {
        chats.set(m.data.one.id,m.data.one);
        if (!m.data.one.open) images.drop(m.data.one.id);
      }
    }
    if (phone.bufferedAmount > 4000000) return phone.terminate();
    if (phone.readyState === 1) phone.send(changed?JSON.stringify(batch):data.toString());
  });
  const timeout = setTimeout(() => phone.terminate(), 10000);
  phone.once("close", () => {
    clearTimeout(timeout);
    upload.clear();
    images.clear();
    engine.close();
  });
  phone.on("message", raw => {
    try {
      if (!ready) return phone.close(1008);
      const input = JSON.parse(raw);
      if (input.ack === 1) return engine.send('{"ack":1}');
      if (input.op==="picture.part" && Number.isSafeInteger(input.id) && input.id>0) {
        const reply=data=>{
          if (phone.readyState===1) phone.send(JSON.stringify([{id:input.id,ok:!!data,part:true,data}]));
        };
        if (!chats.get(input.chat)?.open) return reply();
        return images.part(input).then(reply,()=>reply());
      }
      if (input.op==="upload.part" && Number.isSafeInteger(input.id) && chats.get(input.chat)?.open) {
        const reply={id:input.id,ok:true,part:true};
        try { reply.data=upload.part(input); } catch { reply.ok=false; }
        return phone.send(JSON.stringify([reply]));
      }
      const call = request(input,chats,catalog);
      if (!call) return phone.send(JSON.stringify([{id:input.id,ok:false}]));
      if (call.op==="unsub") images.drop(input.chat);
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
