// File names come from the engine's messages only. The phone gets opaque, per-connection handles.
import { randomBytes } from "node:crypto";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { open, realpath, mkdtemp, readFile, rm } from "node:fs/promises";
import { constants, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { maxBytes, partBytes } from "./limits.js";

const raster = /\.(?:png|jpe?g|gif|webp|avif)$/i;
const run = promisify(execFile);
const inside = (root,path) => {
  const part=relative(root,path);
  return part && part!==".." && !part.startsWith(".."+sep) && !isAbsolute(part);
};

function files(item,cwd) {
  const found = new Map();
  function add(value,link) {
    if (typeof value!=="string" || !value || value.length>4096) return;
    let path=value;
    if (link) {
      try { path=decodeURIComponent(path); } catch { return; }
      path=path.replace(/^file:\/\/(?=\/)/i,"");
      if (process.platform==="win32") path=path.replace(/^\/([A-Za-z]:\/)/,"$1");
    }
    if (!raster.test(path) || /^(?:[/\\]{2}|[a-z][a-z0-9+.-]+:)|[\x00-\x1f]|(?:^|[/\\])\.\.(?:[/\\]|$)/i.test(path)) return;
    if (!isAbsolute(path) && !cwd) return;
    const full=resolve(cwd||"",path);
    if (!found.has(full)) found.set(full,{path:full,name:basename(full),link});
  }
  for (const f of item.files || []) if (f.image) add(f.path);
  for (const p of item.tool?.pics || []) add(p);
  if (item.kind==="text" && typeof item.text==="string") {
    const prose=item.text.replace(/^ {0,3}(?:\x60{3}|~~~)[\s\S]*?(?:^ {0,3}(?:\x60{3}|~~~).*|$(?![\s\S]))|\x60[^\x60\n]*\x60/gm,"");
    for (const m of prose.matchAll(/\]\(\s*(?:<([^>\r\n]+)>|([^\s)]+))(?:\s+"[^"\n]*")?\s*\)/g)) {
      const link=m[1]||m[2];
      add(link,link);
    }
  }
  return found.values();
}

function media(b) {
  if (b[0]===255 && b[1]===216 && b[2]===255) return "image/jpeg";
  if (b.subarray(0,8).toString("hex")==="89504e470d0a1a0a") return "image/png";
  if (/^GIF8[79]a/.test(b.toString("latin1",0,6))) return "image/gif";
  if (b.toString("latin1",0,4)==="RIFF" && b.toString("latin1",8,12)==="WEBP") return "image/webp";
  if (/^ftypavi[fs]/.test(b.toString("latin1",4,12))) return "image/avif";
}

// A smaller first look on macOS. Other computers send the original in bounded parts.
async function thumbnail(file) {
  const dir=await mkdtemp(join(tmpdir(),"kit-preview-"));
  try {
    const dest=join(dir,"preview.jpg");
    await run("/usr/bin/sips",["-Z","720","-s","format","jpeg","-s","formatOptions","75",file,"--out",dest],{timeout:10000});
    const bytes=await readFile(dest);
    if (bytes.length<=partBytes && media(bytes)==="image/jpeg") return bytes;
  } finally { await rm(dir,{recursive:true,force:true}); }
}

async function readPart({path,cwd},offset,preview) {
  const resolved=await realpath(path);
  // A relative project link cannot follow a symlink out of the project.
  if (cwd && inside(cwd,path)) {
    if (!inside(await realpath(cwd),resolved)) throw Error();
  } else if (resolved!==path) throw Error();
  const file=await open(resolved,constants.O_RDONLY|constants.O_NONBLOCK|(constants.O_NOFOLLOW||0));
  try {
    const stat=await file.stat();
    if (!stat.isFile() || stat.size>maxBytes || offset>=stat.size) throw Error();
    const head=Buffer.alloc(16);
    await file.read(head,0,16,0);
    const type=media(head);
    if (!type) throw Error();
    if (preview && !offset && process.platform==="darwin" && stat.size>256*1024) {
      const bytes=await thumbnail(resolved).catch(()=>null);
      if (bytes) return {type:"image/jpeg",size:bytes.length,data:bytes.toString("base64")};
    }
    const bytes=Buffer.alloc(Math.min(partBytes,stat.size-offset));
    const {bytesRead}=await file.read(bytes,0,bytes.length,offset);
    if (bytesRead!==bytes.length) throw Error();
    return {type,size:stat.size,data:bytes.toString("base64")};
  } finally { await file.close(); }
}

export function pictures() {
  const chats=new Map();
  let active=0;
  function collect(chat,cwd,data) {
    const items=data?.snapshot?.items || data?.items || (data?.item ? [data.item] : null);
    if (!items) return false;
    const state=chats.get(chat) || {rows:new Map(),live:new Set()};
    const old=state.rows;
    if (data.snapshot) {
      // The phone keeps a read prefix when the renewed live tail reaches
      // a known item. Revoke handles in the replaced suffix, including
      // messages removed by an edit. A disjoint snapshot starts over.
      const first=items[0]?.id;
      state.rows=new Map();
      if (data.snapshot.older && state.live.has(first)) {
        state.rows=new Map(old);
        let replace=false;
        for (const id of state.live) {
          replace ||= id===first;
          if (replace) state.rows.delete(id);
        }
      }
      state.live.clear();
    }
    const rows=state.rows;
    let known;
    chats.set(chat,state);
    let changed=false;
    for (const item of items) {
      if (data.snapshot || data.item) state.live.add(item.id);
      const list=[];
      for (const f of files(item,cwd)) {
        if (!known) {
          known=new Map();
          for (const row of old.values()) for (const p of row) known.set(p.path,p.key);
        }
        if (!known.has(f.path) && !existsSync(f.path)) continue;
        const key=known.get(f.path) || randomBytes(16).toString("hex");
        known.set(f.path,key);
        list.push({...f,cwd,key});
      }
      if (list.length) {
        rows.set(item.id,list);
        item.mobilePictures=list.map(({key,name,link})=>({key,name,link}));
        changed=true;
      } else rows.delete(item.id);
    }
    return changed;
  }
  async function part({chat,item,key,offset,preview}) {
    const row=chats.get(chat)?.rows.get(item);
    const f=row?.find(p=>p.key===key);
    if (!f || active>=3 || !Number.isSafeInteger(offset) || offset<0 || offset%partBytes || offset>=maxBytes) throw Error();
    active++;
    try {
      const result=await readPart(f,offset,preview===true);
      if (!chats.get(chat)?.rows.get(item)?.some(p=>p.key===key)) throw Error();
      return result;
    } finally { active--; }
  }
  return {collect,part,drop:chat=>chats.delete(chat),clear:()=>chats.clear()};
}
