import { PhoneSocket, forget, pairingCode } from "./pair.js";
import { camera, invitation } from "./scanner.js";
import { advance, timeline, prepend } from "./timeline.js";
import { feed } from "./feed.js";
import { accessModes } from "./access.js";
import "./markdown-it.js";
import { createRenderer } from "./markdown.js";
import { gallery } from "./gallery.js";
import { activeModel, speedsOf, EFFORTS } from "./choice.js";
import { ago, badges, base, limitsOf } from "./model.js";
import { maxMB, maxBytes, partBytes } from "./limits.js";
import { T, speak } from "./lang.js";
function readInvite() {
  const invite = new URLSearchParams(location.hash.slice(1)).get("pair");
  if (invite !== null) history.replaceState(history.state,"",location.pathname);
  return invite;
}
const initialInvite = readInvite();
const markdown = createRenderer(globalThis.markdownit);
speak(navigator.language.split("-")[0]);
document.documentElement.lang = navigator.language;
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");

const $ = s => document.querySelector(s);
const el = (name,text,cls="") => {
  const x = document.createElement(name);
  x.textContent = text;
  x.className = cls;
  return x;
};
$("label").textContent = T("Scan the QR code in Herdr Kit on your computer or enter the code below.");
$("#key").placeholder = T("Pairing code or access key");
const paths = {
  share:"M12 15V2m-4 4 4-4 4 4M7 9H4v12h16V9h-3",
  download:"M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  minus:"M5 12h14",
  photos:"M3 3h18v18H3zM3 17l5-5 4 4 4-5 5 6M8 7a1 1 0 1 0 .01 0",
  qr:"M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5M7 7h3v3H7zM14 7h3v3h-3zM7 14h3v3H7zM14 14h3v3m-3 0h.1",
  bolt:"M14 2 4 14h7l-1 8 10-12h-7z",
  feed:"M3 13l4-9h10l4 9v6H3zM3 13h5l2 3h4l2-3h5",
  projects:"M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10H3z",
  threads:"M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-6l-4 3v-3H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
  activity:"M3 13h4l3-9 4 16 3-7h4",
  down:"M12 4v16m-7-7 7 7 7-7",plus:"M12 5v14M5 12h14",next:"M9 6l6 6-6 6",
  copy:"M8 8h12v13H8zM4 16V4h11",
  computer:"M3 4h18v13H3zM12 17v3m-4 0h8",
  dots:"M5 12h.2M12 12h.2M19 12h.2",
  shield:"M12 2l9 4v5q0 7-9 11Q3 18 3 11V6Z",
  plug:"M8 3v6m8-6v6M5 9h14v3a7 7 0 0 1-14 0ZM12 19v3",
  terminal:"M3 4h18v16H3ZM7 9l3 3-3 3m6 0h4",
  alert:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 7v6m0 4v.1",
  file:"M5 3h10l4 4v14H5zM9 12h6m-6 4h5",
  logo:"M4 5v14M20 5v14M4 14l16-4M9 4v5m6 6v5",
  settings:"M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m8 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  back:"M15 5l-7 7 7 7", close:"M6 6l12 12M6 18 18 6", send:"M12 19V5m-6 6 6-6 6 6",
  stop:"M6 6h12v12H6z", new:"M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M10 14l1-4 7-7 3 3-7 7z",
  search:"M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0",
  key:"M14 13a5.5 5.5 0 1 0-3-3L3 18v3h4v-3h3z",
  eye:"M2 12Q12-4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  done:"M5 12l5 5L20 6", working:"M12 3a9 9 0 1 1-8 5",
  blocked:"M8 7a4 4 0 1 1 6 3.5Q12 12 12 15M12 19v.5",failed:"M12 4v11m0 4v.5",
  tool:"M4 6l6 6-6 6m9 0h7",logout:"M10 4H4v16h6M10 12h11m-5-5 5 5-5 5"
};
function icon(name,size=20) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns,"svg"), line = document.createElementNS(ns,"path");
  for (const [k,v] of Object.entries({viewBox:"0 0 24 24",width:size,height:size,fill:"none",stroke:"currentColor","stroke-linecap":"round","stroke-linejoin":"round","stroke-width":name==="logo"?2.5:1.75,"aria-hidden":true})) svg.setAttribute(k,v);
  line.setAttribute("d",paths[name]);
  svg.append(line);
  return svg;
}
for (const node of document.querySelectorAll("[data-icon]")) node.append(icon(node.dataset.icon));
const dialog = $("dialog"), system = matchMedia("(prefers-color-scheme: dark)");
const themes = {desktop:T("Match desktop"),auto:T("System theme"),graphite:"Graphite",paper:"Paper",mocha:"Catppuccin Mocha"};
let desktop = null;
try { desktop = JSON.parse(localStorage.getItem("desktopPalette")); } catch {}
const tokens = "chrome surface raised hover border fg muted accent solid inverse working blocked done selected red green orange blue".split(" ");
function paint(node,id) {
  const synced = id === "desktop" && desktop;
  const base = synced ? desktop.base : id;
  node.dataset.theme = ["graphite","paper","mocha"].includes(base) ? base : system.matches ? "graphite" : "paper";
  for (const token of tokens) {
    const color = synced && desktop.colors?.[token];
    if (typeof color === "string" && /^#[\da-f]{6}([\da-f]{2})?$/i.test(color)) node.style.setProperty("--"+token,color);
    else node.style.removeProperty("--"+token);
  }
}
function applyTheme() {
  const selected = localStorage.getItem("theme") || "desktop";
  paint(document.documentElement,selected);
  $("meta[name=theme-color]").content = getComputedStyle(document.documentElement).getPropertyValue("--chrome").trim();
  $("#themes").replaceChildren(...Object.entries(themes).map(([id,name])=>{
    const button = el("button",name), sample = el("span","","sample "+id);
    paint(sample,id);
    button.prepend(sample);
    button.setAttribute("aria-pressed",id===selected);
    if (id===selected) button.append(icon("done"));
    button.onclick = () => { localStorage.setItem("theme",id); applyTheme(); dialog.close(); };
    return button;
  }));
}
system.onchange = applyTheme;
applyTheme();
$("h2").textContent = T("Theme");
$("#settings").ariaLabel = T("Settings");
$("#settings").onclick = () => dialog.showModal();
$("#close").ariaLabel = T("Close");
$("#close").onclick = () => dialog.close();
dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
$("#reveal").ariaLabel = T("Show key");
$("#reveal").onclick = () => {
  const hidden = $("#key").type === "password";
  $("#key").type = hidden ? "text" : "password";
  $("#reveal").ariaLabel = hidden ? T("Hide key") : T("Show key");
};
$("#login .primary").textContent = T("Connect");
$("#logout").textContent = T("Sign out");
$("#logout").prepend(icon("logout"));

$("#search").placeholder = T("Search or start");
$("#retryLater").textContent = $("#retry").textContent = T("Try again");
$("#create").ariaLabel = $("#start").ariaLabel = T("New thread");
$("#stop").ariaLabel = T("Stop");
$("textarea").placeholder = T("Message");
$("#compose .primary").ariaLabel = T("Send");
$("#back").ariaLabel = T("Back");
const chats = new Map(), pending = new Map(), drafts = new Map(), computers = new Map();
const attachments = new Map();
$("#attach").ariaLabel=T("Attach");
$("#attach").onclick=()=>$("#upload").click();
$("#upload").onchange=()=>{
  const file=$("#upload").files[0], id=current;
  $("#upload").value="";
  if (!file || !id) return;
  if (!file.size || file.size>maxBytes) {
    $("#error").textContent=T`Choose a non-empty file up to ${maxMB} MB`;
    return;
  }
  attachments.set(id,file);
  $("#error").textContent="";
  composer();
};
const PAGE=120, foldedWork=new Set(), expanded=new Set();
const places=new Map();
let items=new Map(), older=0, past, loading, retry, lastQueue=[];
let seq = 0, current, ready, loaded, question, tab = "feed", machine, filter = 0;
const labels = {feed:T("Feed"),projects:T("Projects"),threads:T("Threads"),activity:T("Activity")};
const owner = id => computers.get(id?.split(":")[0]);
const local = id => id.slice(id.indexOf(":")+1);
const full = (pc,id) => pc.id+":"+id;
const status = c => c.status === "working" ? T("Working") : c.status === "blocked" ? T("Needs a reply") : T("Idle");
const project = c => (c.project || c.cwd || "").replaceAll("\\","/");
const title = c => c.title || T("New thread");
const active = c => c.status==="working" || c.jobs?.length;
const waiting = c => c.status==="blocked" || c.asks?.length;
const openChats = () => [...chats.values()].filter(c=>c.open && owner(c.id)?.online);
function call(op,fields={},done=()=>{},id=current,fail) {
  const pc = owner(id);
  if (!pc?.online || pc.ws.readyState !== 1) return;
  pending.set(++seq,{op,done,pc,id,fail});
  pc.ws.send(JSON.stringify({id:seq,op,chat:local(id),...fields}));
}
function button(text,action,symbol,cls="") {
  const b = el("button",text,cls);
  if (symbol) b.prepend(icon(symbol));
  b.onclick = action;
  return b;
}
const sheet = $("#sheet");
const photos=gallery({
  labels:{title:T("Images"),empty:T("No images in this thread"),loading:T("Loading…"),
    missing:T("Image unavailable"),retry:T("Try again"),previous:T("Previous"),
    next:T("Next"),close:T("Close"),save:T("Save original"),copy:T("Copy picture"),
    share:T("Share image"),shareFailed:T("Could not share image"),copied:T("Copied"),
    copyFailed:T("Copy failed"),fit:T("Fit"),larger:T("Zoom in on image"),smaller:T("Zoom out of image")},
  read:fields=>new Promise((resolve,reject)=>{
    if (!ready || !owner(current)?.online || owner(current).ws.readyState!==1) return reject();
    call("picture.part",fields,resolve,current,reject);
  }),
  more:()=>page(past?"after":"before")
});
const stream=feed({
  pane:$("main"),render:renderRow,detach:photos.detach,edge:page,gap:()=>!!past,
  header:()=>{
    $("#earlier").hidden=!(past?.older??older);
    $("#later").hidden=!past;
  },
  status:(visible,news)=>{
    $("#jump").hidden=!visible;
    const b=$("#latest"), label=news?T("New messages"):T("To the last message");
    if (b.ariaLabel===label) return;
    b.ariaLabel=label;
    b.replaceChildren(...(news?[label]:[]),icon("down",16));
  }
});
$("#latest").onclick=latest;
$("#retry").onclick=$("#retryLater").onclick=()=>{ const direction=retry; retry=null; page(direction); };

function latest() {
  if (past || loading?.direction==="around") {
    past=loading=retry=null;
    indicator();
    photos.update(items.values());
    refresh();
  }
  stream.end();
}

function indicator() {
  $("#earlier span").textContent=loading?.direction==="before"?T("Loading…"):"";
  $("#later span").textContent=loading?.direction==="after"?T("Loading…"):"";
  $("#retry").hidden=retry!=="before";
  $("#retryLater").hidden=retry!=="after";
}

function* pictures() {
  if (past) yield* past.items.values();
  yield* items.values();
}

function page(direction,mark) {
  if (!ready || !loaded || retry || direction==="before" && !(past?.older??older)) return false;
  if (loading) return true;
  const before=direction==="before", id=current;
  const cursor=before?(past?.items??items).keys().next().value:mark?.cursor??past?.after;
  if (!cursor || owner(id)?.ws?.readyState!==1) return false;
  const token=loading={direction,cursor};
  const valid=()=>loading===token && current===id;
  function failed() {
    if (!valid()) return;
    loading=null;
    // The remembered message may have been edited away.
    if (mark) { places.delete(id); stream.end(); refresh(); }
    else retry=direction;
    indicator();
    photos.update(pictures());
  }
  indicator();
  // Older connectors only understand a growing snapshot. A repeated cursor
  // stops the fallback, including at the old connector's own size limit.
  if (!owner(id).pages) call("chat.open",{limit:items.size+PAGE},()=>{},id,failed);
  else call("chat.history",{limit:PAGE,[direction]:cursor},data=>{
    if (!valid()) return;
    if (data?.[direction]!==cursor) return failed();
    if (before) {
      const all=prepend(past?.items??items,data);
      if (!all) return failed();
      if (past) { past.items=all; past.older=data.older; }
      else { items=all; older=data.older; }
    } else {
      const result=advance(items,past,data);
      if (!result) return failed();
      if (result.after) past=result;
      else { items=result.items; older=result.older; past=null; }
      if (mark) stream.resume(mark);
    }
    loading=null;
    indicator();
    photos.update(pictures());
    refresh();
  },id,failed);
  return true;
}

// Keep only row ids and the position in them, in memory on this phone.
// Coming back to a distant message costs one small page, however far back.
function remember() {
  if (!current || !loaded || loading?.direction==="around") return;
  const mark=stream.place();
  places.delete(current);
  if (!mark) return;
  places.set(current,{mark,folded:[...foldedWork],expanded:[...expanded]});
  if (places.size>8) places.delete(places.keys().next().value);
}

function resetFeed() {
  stream.clear();
  foldedWork.clear(); expanded.clear(); items.clear();
  older=0; past=loading=retry=null; lastQueue=[];
  $("#earlier").hidden=$("#later").hidden=true;
  indicator();
}
function refresh(live=false) {
  stream.refresh(()=>timeline((past?.items??items).values(),past?[]:lastQueue,foldedWork),live);
}
function metrics(c) {
  const pc=owner(current), agent=c?.to?.agent || c?.agent;
  const entry=pc?.catalog?.[agent], access=$("#access"), usage=$("#usage");
  const modes=entry ? accessModes(entry.modes,T) : [];
  const selected=modes.find(m=>m.id===(c?.mode ?? entry?.mode));
  access.hidden=!modes.length;
  access.replaceChildren(icon("shield",15),el("span",selected?.name || T("As configured")));
  access.onclick=()=>{
    const chat=current;
    showSheet(T("Permissions"),...modes.map(m=>{
      const b=button("",()=>{
        if (chat!==current || access.disabled) return;
        sheet.close();
        if (m!==selected) {
          call("chat.access",{agent,value:m.id},()=>{},chat);
          composer();
        }
      });
      const label=el("div",m.name || m.id);
      if (m.about) label.append(el("small",m.about));
      b.append(label);
      if (m===selected) b.append(icon("done"));
      return b;
    }));
  };
  const [used,room]=c?.ctx || [];
  const pct=room>0 ? Math.min(100,Math.round(used*100/room)) : null;
  const data=pc?.usage?.[agent], {left,error}=limitsOf(data);
  usage.replaceChildren();
  if (pct!==null) usage.append(el("span",T`Context ${pct}%`,pct>=85?"blocked":""));
  usage.append(el("span",T("Left")+" "+(left===null?"—":left+"%")+(error?" !":""),left!==null && left<=10?"error":""));
  usage.onclick=()=>{
    const rows=[];
    if (pct!==null) rows.push(el("p",T`Context: ${used.toLocaleString()} of ${room.toLocaleString()}, ${pct}%`));
    for (const [id,record] of Object.entries(pc.usage || {})) {
      const {all,error}=limitsOf(record);
      if (!all.length && !error) continue;
      rows.push(el("b",id));
      for (const w of all) {
        const reset=w.resets && new Date(w.resets);
        const line=el("p",w.name+" · "+T("Left")+" "+Math.max(0,Math.round(100-w.percent))+"%");
        if (reset>Date.now()) line.append(el("small",T`Resets ${reset.toLocaleString()}`));
        rows.push(line);
      }
      if (error) rows.push(el("p",T`Not updated: ${error}`,"error"));
    }
    if (!rows.some(r=>r.tagName==="B")) rows.push(el("p",T("No usage data yet")));
    const details=el("div","");
    details.id="usageDetails";
    details.append(...rows);
    showSheet(T("Context and limits"),details);
  };
}
function modelInfo(c) {
  const target=c.to || c;
  const entry=owner(c.id)?.catalog?.[target.agent];
  const models=entry?.models || [];
  const id=target.model || target.actual_model || entry?.model;
  const known=activeModel(target,models,entry?.model);
  const speeds=speedsOf(known);
  const speed=speeds.find(s=>s.id===(target.speed ?? entry?.speed)) || speeds[0];
  const effort=target.effort ?? entry?.effort;
  return {agent:target.agent,models,id:known?.id || id,label:known?.name || id || T("Model"),
    known,effort,speed,speeds};
}
function modelButton(c) {
  const b=$("#model");
  if (!c) return;
  const {label,effort,speed}=modelInfo(c);
  const level=EFFORTS[effort] ?? effort;
  const fast=speed && speed.id!=="default";
  b.replaceChildren(el("span",label));
  if (level) b.append(el("small",level));
  if (fast) b.append(icon("bolt",15));
  b.append(icon("next",14));
  b.ariaLabel=[T("Model"),label,level,fast && speed.name].filter(Boolean).join(" · ");
}
$("#model").onclick=()=>{
  const chat=current;
  const {agent}=modelInfo(chats.get(chat));
  const pc=owner(chat);
  let loading=pc.catalog?.[agent]?.discover;
  const search=el("input","");
  search.type="search";
  search.placeholder=T("Find a model");
  const results=el("div","");
  results.id="models";
  const settings=el("div","");
  settings.id="options";
  let requested;

  function draw() {
    const c=chats.get(chat);
    if (!c || chat!==current) return sheet.close();
    const {agent,models,id,known,effort,speeds,speed}=modelInfo(c);
    if (known && !known.efforts && pc.catalog?.[agent]?.discover && requested!==id) {
      requested=id;
      call("chat.models",{agent,model:id},()=>{},chat);
    }
    settings.replaceChildren();
    function group(title,field,options,selected) {
      if (!options.length) return;
      const row=el("div","","options");
      row.setAttribute("role","group");
      row.ariaLabel=title;
      for (const {id:value,name} of options) {
        const chip=button(name,()=>{
          if (value===selected || chat!==current || !pc.online) return;
          call("chat.option",{agent,model:id,field,value},()=>{},chat);
          composer();
        });
        chip.setAttribute("aria-pressed",value===selected);
        row.append(chip);
      }
      settings.append(el("small",title),row);
    }
    group(T("Effort"),"effort",(known?.efforts || []).map(e=>({id:e,name:EFFORTS[e] ?? e})),effort);
    group(T("Speed"),"speed",speeds,speed?.id);
    if (speeds.length) settings.append(el("small",speeds.some(s=>s.id==="fast")
      ? T("Fast is paid from usage credits, beyond the plan") : T("A faster answer uses up the limits sooner")));
    settings.inert=results.inert=$("#model").disabled;
    const query=search.value.trim().toLowerCase();
    results.replaceChildren();
    for (const m of models.filter(m=>(m.name+" "+m.id).toLowerCase().includes(query))) {
      const option=button(m.name,()=>{
        if (!owner(chat)?.online || chat!==current) return;
        sheet.close();
        call("chat.model",{agent,model:m.id},()=>{},chat);
        composer();
      });
      option.setAttribute("aria-pressed",m.id===id);
      if (m.id===id) option.append(icon("done",18));
      results.append(option);
    }
    if (!results.children.length) results.append(el("small",models.length?T("No matching models"):loading?T("Loading…"):T("The agent has not provided a list of models")));
  }
  search.oninput=draw;
  showSheet(T("Model"),settings,search,results);
  draw();
  if (loading) {
    const finish=()=>{loading=false;if (results.isConnected && sheet.open) draw();};
    call("chat.models",{agent},finish,chat,finish);
  }
};
$("#sheet button").ariaLabel = T("Close");
$("#sheet button").onclick = ()=>sheet.close();
function showSheet(name,...nodes) {
  $("#sheet h2").textContent = name;
  $("#choices").replaceChildren(...nodes);
  if (!sheet.open) sheet.showModal();
}
const scanner=$("#scanner"), preview=$("#scanner video"), hint=$("#scanner p");
let capture;
function closeScanner() {
  capture?.abort();
  capture=null;
  scanner.close();
}
$("#scanner button").onclick=closeScanner;
scanner.oncancel=closeScanner;
window.addEventListener("pagehide",closeScanner);
document.addEventListener("visibilitychange",()=>{ if (document.hidden) closeScanner(); });
function openScanner() {
  const controller=capture=new AbortController();
  const {signal}=controller;
  $("#scan-title").textContent=T("Scan QR code");
  $("#scanner button").textContent=T("Cancel");
  preview.hidden=false;
  hint.textContent=T("Point the camera at the QR code in Herdr Kit on your computer.");
  scanner.showModal();
  camera(preview,signal,text=>{
    const code=invitation(text,location.origin);
    if (!code) {
      hint.textContent=T("Use a Herdr Kit QR code for this server.");
      return;
    }
    closeScanner();
    if (sheet.open) sheet.close();
    scan(code);
  }).catch(error=>{
    if (signal.aborted) return;
    preview.hidden=true;
    hint.textContent=error.name==="NotAllowedError"
      ? T("Allow camera access in your browser settings or enter the code manually.")
      : T("Camera unavailable. Enter the code manually.");
    $("#scanner button").textContent=T("Close");
  });
}
function scanButton() {
  const b=button(T("Scan QR code"),openScanner,"qr","scan");
  b.type="button";
  return b;
}
$("#login .field").before(scanButton());
function pair() {
  const form = el("form",""), input = el("input","");
  input.type="password";
  input.required=true;
  input.placeholder=T("Pairing code or access key");
  input.autocomplete="off";
  form.append(input,el("button",T("Connect"),"primary"));
  form.onsubmit=e=>{e.preventDefault();sheet.close();add(input.value.trim());};
  showSheet(T("Pair computer"),scanButton(),form);
}
function manage(pc) {
  const field = el("input","");
  field.value = pc.name || "";
  field.maxLength=48;
  field.placeholder=T("Name");
  showSheet(pc.name||T("Computer"),field,button(T("Rename"),()=>{
    if (!field.value.trim()) return;
    pc.name=field.value.trim();save();sheet.close();list();
  }),button(T("Forget computer"),async ()=>{
    if (!confirm(T("Remove this computer from this phone?"))) return;
    computers.delete(pc.id);
    clearTimeout(pc.retry);
    pc.ws?.close();
    clearPrivateData(pc);
    if (pc.host) await forget(pc.id).catch(()=>{});
    save();
    sheet.close();
    if (![...computers.values()].some(p=>p.saved)) return location.reload();
    navigate("feed");
  },"logout","failed"));
}
function newThread(id) {
  const source = chats.get(id);
  if (!source || !owner(id)?.online) return;
  call("chat.new",{},({chat})=>{
    const pc=owner(id);
    if (!pc) return;
    const next=full(pc,chat);
    if (!chats.has(next)) chats.set(next,{...source,id:next,title:"",line:"",status:"idle",asks:[],jobs:[],open:Date.now()});
    openThread(next);
  },id);
}
function start() {
  const choices = new Map();
  for (const c of openChats()) {
    const pc = owner(c.id);
    if (machine && pc.id!==machine) continue;
    const name = [pc.name,base(project(c)),c.cwd && base(c.cwd.replaceAll("\\","/"))!==base(project(c))?base(c.cwd.replaceAll("\\","/")):"",c.agent,c.model].filter(Boolean).join(" · ");
    const key = JSON.stringify([pc.id,c.cwd,c.agent,c.model]);
    if (!choices.has(key)) choices.set(key,button(name,()=>{sheet.close();newThread(c.id);},"plus"));
  }
  showSheet(T("New thread"),el("small",choices.size?T("Choose an open project and agent"):T("No open projects")),...choices.values());
}
$("#start").onclick = start;
function state() { return {tab,machine,chat:current,search:$("#search").value,filter}; }
function openThread(id) {
  if (!owner(id)?.online) return;
  history.replaceState(state(),"");
  history.pushState({...state(),chat:id},"");
  select(id);
}
function navigate(next,pc) {
  history.replaceState(state(),"");
  tab=next;machine=pc;filter=0;
  $("#search").value="";
  history.pushState({...state(),chat:null},"");
  select(null);
  $("#home").scrollTop=0;
}
for (const [id,label] of Object.entries(labels)) {
  const b=button(label,()=>navigate(id),id);
  b.dataset.tab=id;
  $("#tabs").append(b);
}
const filters = [T("All"),T("Active"),T("Awaiting reply")].map((name,i)=>{
  const b = button(name,()=>{filter=i;list();});
  $("#filters").append(b);
  return b;
});
const folded = new Set();
function list() {
  if (current) return;
  const pc=computers.get(machine);
  const query=$("#search").value.trim().toLowerCase();
  const search = query.length>0;
  const rows=openChats().filter(c=>(!pc || owner(c.id)===pc) &&
    [title(c),owner(c.id).name,c.agent,base(project(c)),c.line].join(" ").toLowerCase().includes(query));
  const projects=badges([],rows.map(project));
  const nav=$("nav");
  nav.replaceChildren();
  $("#title").textContent=pc?.name || labels[tab];
  $("#status").textContent=pc?[pc.online?T("Online"):T("Offline"),pc.platform].filter(Boolean).join(" · "):"";
  $("#back").hidden=!pc;
  $("#brand").hidden=true;
  $("#filters").hidden=tab!=="threads";
  $("#tabs").hidden=!!pc;
  $("#settings").replaceChildren(icon(pc?"dots":"settings"));
  $("#settings").onclick=()=>pc?manage(pc):dialog.showModal();
  $("#start").disabled=!rows.length && !search;
  for (const b of $("#tabs").children) b.setAttribute("aria-pressed",b.dataset.tab===tab);
  filters.forEach((b,i)=>b.setAttribute("aria-pressed",filter===i));
  function row(c,compact=false) {
    const node=button("",()=>openThread(c.id),null,"thread"+(compact?" compact":""));
    const meta=el("div","","meta"), badge=projects.get(project(c));
    if (!compact) meta.append(el("b",badge.text,"h"+badge.hue));
    meta.append(el("span",[!pc&&!compact&&owner(c.id).name,!compact&&base(project(c)),c.agent].filter(Boolean).join(" · ")),el("time",ago(c.updated||c.open,Date.now())));
    const mark=waiting(c)?"blocked":active(c)?"working":c.end==="error"?"failed":c.end==="ok"?"done":"";
    if (mark) {
      const symbol=icon(mark,17);
      symbol.classList.add(mark);
      meta.append(symbol);
    }
    node.ariaLabel=[owner(c.id).name,title(c),status(c),c.line].filter(Boolean).join(", ");
    node.append(meta,el("strong",title(c)));
    if (c.line) node.append(el("span",c.line,"preview"));
    return node;
  }
  const recent = rows.sort((a,b)=>b.updated-a.updated);
  const empty = text=>nav.append(el("div",text,"empty"));
  if (tab==="feed" && !search) {
    const questions=recent.filter(waiting);
    if (questions.length) nav.append(el("h3",T("Awaiting reply")),...questions.map(c=>row(c)));
    else empty(T("No pending questions"));
    nav.append(el("h3",T("Computers")));
    for (const p of computers.values()) {
      if (!p.saved) continue;
      const b=button("",()=>navigate("projects",p.id),null,"machine");
      const info=el("div","");
      info.append(el("strong",p.name||T("Computer")),el("small",p.online?p.platform:p.connecting?T("Connecting…"):T("Open Herdr Kit on the computer and check the connection.")));
      b.append(el("i","",p.online?"online":"offline"),info,el("span",p.online?T("Online"):T("Offline")),icon("next",16));
      nav.append(b);
    }
    nav.append(button(T("Pair computer"),pair,"plus","pair"));
    const busy=recent.filter(c=>active(c)&&!waiting(c));
    if (busy.length) nav.append(el("h3",T("Active")),...busy.map(c=>row(c)));
  } else if (tab==="projects") {
    if (pc && !pc.online) return empty(T("Open Herdr Kit on the computer and check the connection."));
    const groups=new Map();
    for (const c of recent) {
      const key=owner(c.id).id+":"+project(c);
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(c);
    }
    for (const [key,group] of groups) {
      const first=group[0], expanded=search||!folded.has(key);
      const heading=button("",()=>{if (!search) {folded.has(key)?folded.delete(key):folded.add(key);list();}},null,"project");
      heading.setAttribute("aria-expanded",expanded);
      heading.append(el("strong",base(project(first))),el("small",pc?group.length:owner(first.id).name),icon("next",17));
      nav.append(heading);
      if (expanded) nav.append(...group.map(c=>row(c,true)));
    }
  } else {
    const matches=recent.filter(c=>tab==="activity"?active(c)||waiting(c)||c.end==="error":tab!=="threads"||!filter||(filter===1?active(c):waiting(c)));
    nav.append(...matches.map(c=>row(c)));
  }
  if (!nav.children.length) empty(tab==="activity"?T("No active tasks"):T("No threads found"));
}
function select(id) {
  remember();
  photos.clear();
  if (current) {
    drafts.set(current,$("textarea").value);
    if (current !== id) call("unsub");
  }
  current = id;
  ready = !!owner(id)?.online;
  $("#dock").hidden=!!id;
  $("body").classList.toggle("overview",!id);
  $("#settings").replaceChildren(icon("settings"));
  $("#settings").onclick=()=>dialog.showModal();
  syncTheme();
  resetFeed();
  loaded = false;
  question = null;
  $("#ask").replaceChildren();
  $("#error").textContent = "";
  $("textarea").value = drafts.get(id) || "";
  $("article").replaceChildren();
  $("#home").hidden = !!id;
  for (const s of ["main","footer","#back"]) $(s).hidden = !id;
  if (id) call("chat.open",{limit:PAGE});
  controls();
  if (!id) list();
}
function composer() {
  const field = $("textarea");
  const file=attachments.get(current);
  const transfer=owner(current)?.transfer;
  field.readOnly=!!current && (transfer?.id===current || [...pending.values()].some(p=>p.id===current && ["chat.send","upload.send"].includes(p.op)));
  $("#file").replaceChildren();
  if (file) {
    const progress=transfer?.id===current ? " · "+Math.floor(100*transfer.offset/file.size)+"%" : "";
    const remove=button(file.name+progress,()=>{attachments.delete(current);composer();},"close");
    remove.type="button";
    remove.disabled=field.readOnly;
    $("#file").append(remove);
  }
  $("#attach").disabled=!ready || !loaded || field.readOnly;
  const changing=[...pending.values()].some(p=>p.id===current && (p.op==="chat.access" || p.op==="chat.model" || p.op==="chat.option"));
  $("#access").disabled=$("#model").disabled=!ready || !loaded || changing || field.readOnly;
  if (sheet.open && $("#models")) $("#options").inert=$("#models").inert=$("#model").disabled;
  $("#compose .primary").disabled = !ready || !loaded || changing || !field.value.trim() || field.readOnly || !!(file&&transfer);
  if (!CSS.supports("field-sizing","content")) {
    field.rows = 1;
    field.rows = Math.min(7,Math.max(1,Math.round(field.scrollHeight/parseFloat(getComputedStyle(field).lineHeight))));
  }
}
$("textarea").oninput = composer;
function controls() {
  $("#photos").hidden=!current;
  $("#photos").disabled=!ready || !loaded;
  if (!current) { $("#create").hidden=true;return; }
  $("#brand").hidden = true;
  $("#create").hidden = !current;
  $("#create").disabled = !ready || !loaded;
  const c = chats.get(current);
  $("#title").textContent = c ? title(c) : "Herdr Kit";
  $("#status").textContent = !ready ? T("No connection") : c ? [owner(current)?.name,c.agent,status(c)].join(" · ") : "";
  $("#stop").hidden = !c || c.status === "idle";
  $("textarea").disabled = !ready || !loaded;
  for (const button of document.querySelectorAll("footer button")) button.disabled = !ready || !loaded;
  modelButton(c);
  metrics(c);
  $("textarea").hidden = !!c?.asks?.length;
  $("#attach").hidden = $("#file").hidden = !!c?.asks?.length;
  $("#compose .primary").hidden = !!c?.asks?.length;
  composer();
}
function ask(a) {
  if (question === a?.id) return;
  question = a?.id;
  const box = $("#ask");
  box.replaceChildren();
  if (!a) return;
  const answer = fields => call("chat.answer",{ask:a.id,...fields});
  if (a.kind === "question") {
    const form = el("form","");
    const fields = a.questions.map(q => {
      const field = el("fieldset","");
      field.append(el("legend",q.text));
      const options = (q.options||[]).map(o => {
        const label = el("label",o.label+" "+(o.description||""));
        const input = el("input","");
        input.type = q.multi ? "checkbox" : "radio";
        input.name = q.id;
        input.value = o.label;
        label.prepend(input);
        field.append(label);
        return input;
      });
      const other = el("input","");
      other.placeholder = T("Reply");
      field.append(other);
      form.append(field);
      return () => [q.id,other.value.trim() ? [other.value.trim()] : options.filter(i=>i.checked).map(i=>i.value)];
    });
    form.onsubmit = e => {
      e.preventDefault();
      const answers = Object.fromEntries(fields.map(f=>f()));
      if (Object.values(answers).every(v=>v.length)) answer({choice:"allow",answers});
      else $("#error").textContent = T("Answer each question");
    };
    form.append(el("button",T("Reply"),"primary"));
    box.append(form);
  } else {
    box.append(el("p",[a.title,a.detail,a.about,a.diff?.length && JSON.stringify(a.diff,null,2)].filter(Boolean).join("\n")));
    for (const c of a.choices || []) {
      const b = el("button",c.label);
      b.onclick = () => answer({choice:c.id});
      box.append(b);
    }
  }
}
function update(d) {
  const place=d.snapshot && !loaded && places.get(current);
  if (d.snapshot) {
    const next=new Map(d.snapshot.items.map(i=>[i.id,i]));
    const first=next.keys().next().value;
    // Keep an already read prefix across a renewal of the live tail.
    if (loaded && d.snapshot.older && items.has(first) && first!==items.keys().next().value) {
      for (const id of [...items.keys()].reverse()) {
        items.delete(id);
        if (id===first) break;
      }
      for (const [id,i] of next) items.set(id,i);
    } else { items=next; older=d.snapshot.older; }
    owner(current).pages=!!d.snapshot.pages;
    retry=loading && !owner(current).pages && older && first===loading.cursor?"before":null;
    loading=null; loaded=true;
    indicator();
    photos.update(pictures());
    if (place) {
      for (const id of place.folded) foldedWork.add(id);
      for (const id of place.expanded) expanded.add(id);
      if (items.has(place.mark.cursor)) stream.resume(place.mark);
      else if (owner(current).pages) page("around",place.mark);
    }
  }
  if (d.item) {
    const old=items.get(d.item.id);
    items.set(d.item.id,d.item);
    if (old?.mobilePictures || d.item.mobilePictures) photos.update(pictures());
  }
  const c = d.state || d.snapshot?.state || chats.get(current);
  c.id=current;
  chats.set(current,c);
  ask(c.asks?.[0]);
  controls();
  if ((d.state || d.snapshot) && sheet.open && $("#models")) $("#choices input").oninput();
  lastQueue=c.queue;
  if (loading?.direction==="around") return;
  if (past && d.item) stream.notify();
  else if (!d.item || !stream.update(d.item)) refresh(!!d.item);
}
function renderRow(row,node) {
  const nodes=[];
  function render(i,parent,step=false) {
    const x=i.tool;
    const body=[x?.title || i.text,i.files?.map(f=>f.name).join(", ")].filter(Boolean).join("\n");
    if (!body && !i.mobilePictures?.length) return;
    if (x || i.kind==="think") {
      const row=el("details","","activity"), head=el("summary","");
      const bad=x?.st==="error", running=x?.st==="run";
      const symbol=({terminal:"terminal",file:"file",edit:"file",search:"search"})[x?.icon] || (x?"plug":"eye");
      row.dataset.step="item-"+i.id;
      row.open=expanded.has(row.dataset.step);
      head.append(icon(bad?"alert":running?"working":symbol,15),el("span",body));
      if (bad) {
        head.className="bad";
        head.append(el("span",T("Error"),"error"));
      }
      if (running) head.className="running";
      row.append(head);
      const expand=()=>{
        if (!row.open || row.childElementCount>1) return;
        for (const line of new Set([body,x?.detail,x?.out])) if (line) row.append(el("p",line));
      };
      head.onclick=()=>stream.pause();
      row.ontoggle=()=>{
        if (!row.isConnected) return;
        if (row.open) expanded.add(row.dataset.step);
        else expanded.delete(row.dataset.step);
        expand();
      };
      expand();
      parent.push(row);
      if (i.mobilePictures?.length) {
        const pics=el("div","","step-images");
        photos.mount(i,pics);
        parent.push(pics);
      }
      return;
    }
    const node=i.kind==="text"?el("div","","text"):el("p",body,i.kind);
    if (i.kind==="text") node.innerHTML=markdown.render(body,{pictures:i.mobilePictures});
    photos.mount(i,node);
    parent.push(node);
    if (i.kind==="text" && !step) {
      const copy=button("",async()=>{
        try {
          await navigator.clipboard.writeText(body);
          copy.replaceChildren(icon("done",16));
          copy.ariaLabel=T("Copied");
        } catch { $("#error").textContent=T("Copy failed"); }
      }, "copy","copy");
      copy.ariaLabel=T("Copy");
      parent.push(copy);
    }
  }
  if (row.item) render(row.item,nodes,row.step);
  else if (row.queued!==undefined) nodes.push(el("p",T("Queued")+" · "+row.queued,"queue"));
  else {
    const {seconds,key}=row;
    const duration=[seconds>=60 && T`${Math.floor(seconds/60)}m`,T`${seconds%60}s`].filter(Boolean).join(" ");
    const head=el("button",seconds>0?T`Worked for ${duration}`:T("Work steps"),"work");
    head.setAttribute("aria-expanded",String(row.open));
    if (row.errors) head.append(el("span"," · "+T`Errors: ${row.errors}`,"error"));
    head.onclick=()=>{
      stream.pause();
      if (row.open) foldedWork.add(key); else foldedWork.delete(key);
      refresh();
    };
    nodes.push(head);
  }
  node.append(...nodes);
}
function save() {
  const saved=[...computers.values()].filter(p=>p.saved).map(({id,name,key,host,platform})=>({id,name,key,host,platform}));
  localStorage.setItem("computers",JSON.stringify(saved));
  localStorage.removeItem("key");
}
function syncTheme() {
  const pc=owner(current)||computers.get(machine)||[...computers.values()].find(p=>p.online&&p.palette);
  if (!pc || pc.palette===undefined) return;
  desktop=pc.palette;
  localStorage.setItem("desktopPalette",JSON.stringify(desktop));
  applyTheme();
}
function dropChats(pc) {
  for (const id of chats.keys()) if (id.startsWith(pc.id+":")) chats.delete(id);
}
function clearPrivateData(pc) {
  dropChats(pc);
  for (const map of [drafts,attachments,places]) {
    for (const id of map.keys()) if (id.startsWith(pc.id+":")) map.delete(id);
  }
  for (const [id,entry] of pending) if (entry.pc===pc) pending.delete(id);
}
function connect(pc) {
  clearTimeout(pc.retry);
  pc.ws?.close();
  const url=location.origin.replace(/^http/,"ws")+"/socket";
  const managed=!!(pc.offer || pc.host);
  const verify=$("#verify");
  const wait=(pin,host)=>{
    if (ws!==pc.ws) return;
    if ([...computers.values()].some(p=>p.host===host && p.online)) return ws.close(4007);
    clearTimeout(timeout);
    verify.dataset.device=pc.id;
    $("#verify h2").textContent=T("Compare the numbers");
    $("#verify output").textContent=pin.slice(0,3)+" "+pin.slice(3);
    $("#verify p").textContent=T("Only approve on your computer if both numbers match. This phone can read chats, send messages and change agent permissions.");
    $("#verify button").textContent=T("Cancel");
    $("#verify button").onclick=()=>ws.close(4000);
    verify.oncancel=()=>ws.close(4000);
    verify.showModal();
  };
  function hide() {
    if (verify.dataset.device===pc.id) verify.close();
  }
  const ws = pc.ws = managed ? new PhoneSocket(url,pc,wait) : new WebSocket(url);
  pc.connecting=true;
  let timeout=setTimeout(()=>ws.close(),15000);
  ws.onopen = () => {
    if (!managed) return ws.send(pc.key);
    hide();
    clearTimeout(timeout);
    timeout=setTimeout(()=>ws.close(),12000);
    pc.saved=true;
    save();
  };
  ws.onmessage = event => {
    if (ws!==pc.ws || !computers.has(pc.id)) return;
    const batch=JSON.parse(event.data);
    if (batch[0]?.ev==="desktop.theme") {
      pc.palette=batch[0].data;
      syncTheme();
      return;
    }
    if (!batch[0]?.part) ws.send('{"ack":1}');
    for (const m of batch) {
      if (m.id===0 && m.ok) {
        clearTimeout(timeout);
        pc.online=true;
        pc.failures=0;
        pc.connecting=false;
        pc.saved=true;
        pc.name ||= m.computer?.name || T("Computer");
        pc.platform=({win32:"Windows",linux:"Linux",darwin:"macOS"})[m.computer?.platform] || m.computer?.platform || "";
        save();
        $("#error").textContent="";
        $("#key").value="";
        dropChats(pc);
        for (const c of m.data) {
          c.id=full(pc,c.id);
          chats.set(c.id,c);
        }
        if (!$("#login").hidden) enter();
        else if (owner(current)===pc) select(chats.get(current)?.open?current:null);
        else list();
      } else if (m.id==="usage" || m.ev==="usage") {
        pc.usage=m.data;
        if (owner(current)===pc) {
          metrics(chats.get(current));
          if (sheet.open && $("#usageDetails")) $("#usage").onclick();
        }
      } else if (m.ev==="mobile.models") {
        pc.catalog=m.data;
        if (owner(current)===pc) {
          controls();
          if (sheet.open && $("#models")) $("#choices input").oninput();
        }
      } else if (m.ev==="chats" && m.data.one) {
        const c=m.data.one;
        c.id=full(pc,c.id);
        if (current===c.id && loaded) c.ctx ??= chats.get(current)?.ctx;
        chats.set(c.id,c);
        if (!current) list();
        else if (current===c.id && !c.open) select(null);
      } else if (owner(current)===pc && m.ev==="chat:"+local(current)) update(m.data);
      else if (pending.get(m.id)?.pc===pc) {
        const {done,fail,op}=pending.get(m.id);
        pending.delete(m.id);
        if (op==="picture.part" || op==="chat.history") {
          if (m.ok) done(m.data);
          else fail();
          continue;
        }
        $("#error").textContent=m.ok?"":m.error||T("Request failed");
        if (m.ok) done(m.data);
        else fail?.();
        composer();
      }
    }
  };
  ws.onclose=e=>{
    clearTimeout(timeout);
    if (ws!==pc.ws || !computers.has(pc.id)) return;
    pc.online=false;
    if (pc.transfer) $("#error").textContent=T("Upload interrupted. Send the message again.");
    pc.transfer=null;
    pc.catalog=null;
    pc.usage=null;
    pc.connecting=false;
    for (const [n,entry] of pending) if (entry.pc===pc) {
      if (entry.op==="picture.part" || entry.op==="chat.history") entry.fail();
      pending.delete(n);
    }
    if (owner(current)===pc) photos.clear();
    hide();
    if (!pc.saved || (managed && e.code===4003)) {
      const wasCurrent=owner(current)===pc;
      computers.delete(pc.id);
      if (wasCurrent) {
        items.clear();
        select(null);
      }
      clearPrivateData(pc);
      if (managed) forget(pc.id).catch(()=>{});
      if (pc.saved) {
        save();
        if (machine===pc.id) machine=null;
        if (!computers.size) {
          if (sheet.open) sheet.close();
          if (dialog.open) dialog.close();
          select(null);
          for (const n of ["#dock","#home","#logout","#back"]) $(n).hidden=true;
          $("#brand").hidden=$("#login").hidden=false;
          $("#title").textContent="Herdr Kit";
          $("body").classList.remove("overview");
        } else list();
      }
      $("#error").textContent=e.code===4000?"":e.code===4003?T("Access revoked. Pair this phone again to reconnect."):
        e.code===4007?T("This browser is already paired with that computer."):
        e.code===4008?T("Allow storage in your browser and try again."):
        e.code===4009?T("Another phone is pairing. Try again in a moment."):
        managed?T("Check mobile access on your computer and scan a fresh QR code."):
        e.code===4001?T("Check the access key"):T("No connection");
      $("#status").textContent="";
      return;
    }
    if (owner(current)===pc) {
      remember();
      ready=loaded=false;
      if (sheet.open) sheet.close();
      resetFeed();
      ask(null);
      $("article").replaceChildren(el("p",T("Open Herdr Kit on the computer and check the connection."),"empty"));
      $("textarea").readOnly=false;
      controls();
    } else { syncTheme();list(); }
    pc.failures=(pc.failures || 0)+1;
    pc.retry=setTimeout(()=>connect(pc),Math.min(document.hidden ? 30000 : 10000,1000*2**Math.min(pc.failures,5)));
  };
}
function enter() {
  $("#login").hidden=true;
  $("#logout").hidden=false;
  select(null);
}
function add(key) {
  const offer=pairingCode(key);
  if (!key) return;
  const old=[...computers.values()].find(p=>offer?p.offer===offer:p.key===key);
  if (old) {
    if (old.online) navigate("projects",old.id);
    else if (!old.connecting) connect(old);
    return;
  }
  for (const p of computers.values()) if (!p.saved) {
    computers.delete(p.id);
    p.ws?.close();
    if (p.offer) forget(p.id).catch(()=>{});
  }
  if ($("#verify").open) $("#verify").close();
  $("#error").textContent="";
  const pc={id:crypto.randomUUID(),...(offer?{offer}:{key})};
  computers.set(pc.id,pc);
  if (!$("#login").hidden) $("#status").textContent=T("Connecting…");
  connect(pc);
}
$("#login").onsubmit=e=>{e.preventDefault();add($("#key").value.trim());};
$("#logout").onclick=async ()=>{
  const records = [...computers.values()];
  computers.clear();
  for (const pc of records) { clearTimeout(pc.retry); pc.ws?.close(); }
  await Promise.allSettled(records.filter(pc=>pc.host || pc.offer).map(pc=>forget(pc.id)));
  for (const k of ["key","computers","desktopPalette"]) localStorage.removeItem(k);
  location.reload();
};
$("#search").oninput=list;
$("#back").onclick=()=>history.back();
window.onpopstate=e=>{
  if (!$("#login").hidden) return;
  const next=e.state||{};
  tab=next.tab||"feed";
  machine=computers.has(next.machine)?next.machine:null;
  filter=next.filter||0;
  $("#search").value=next.search||"";
  select(chats.has(next.chat)?next.chat:null);
};
$("#stop").onclick=()=>call("chat.stop");
$("#create").onclick=()=>newThread(current);
function upload(pc,id,file,text,done) {
  const token=crypto.randomUUID();
  const transfer=pc.transfer={id,offset:0};
  function fail() {
    if (pc.transfer!==transfer) return;
    pc.transfer=null;
    $("#error").textContent=T("Upload interrupted. Send the message again.");
    composer();
  }
  function next() {
    if (pc.transfer!==transfer) return;
    composer();
    const offset=transfer.offset;
    if (offset===file.size) {
      pc.transfer=null;
      call("upload.send",{text,token},done,id);
      return;
    }
    const reader=new FileReader();
    reader.onerror=fail;
    reader.onload=()=>{
      if (pc.transfer!==transfer) return;
      const data=reader.result.split(",")[1];
      call("upload.part",{name:file.name,token,size:file.size,offset,data},received=>{
        if (received!==Math.min(offset+partBytes,file.size)) return fail();
        transfer.offset=received;
        next();
      },id,fail);
    };
    reader.readAsDataURL(file.slice(offset,offset+partBytes));
  }
  next();
}
$("#compose").onsubmit = e => {
  e.preventDefault();
  const input = $("textarea"), text = input.value, id = current;
  if (!ready || !text.trim() || input.readOnly) return;
  const file=attachments.get(id),pc=owner(id);
  if (!pc?.online || (file && pc.transfer)) return;
  function done() {
    attachments.delete(id);
    if (current === id && input.value === text) { input.value = ""; latest(); }
    drafts.delete(id);
  }
  if (file) upload(pc,id,file,text,done);
  else call("chat.send",{text},done,id);
  composer();
};

const saved=JSON.parse(localStorage.getItem("computers")||"[]");
if (!saved.length && localStorage.getItem("key")) saved.push({id:crypto.randomUUID(),key:localStorage.getItem("key")});
for (const record of saved) computers.set(record.id,{...record,saved:true});
if (computers.size) {
  for (const pc of computers.values()) connect(pc);
  enter();
}
function scan(invite) {
  if (invite === null) return;
  if (scanner.open) closeScanner();
  if (pairingCode(invite)) add(invite);
  else $("#error").textContent=T("Check mobile access on your computer and scan a fresh QR code.");
}
scan(initialInvite);
window.addEventListener("hashchange",()=>scan(readInvite()));
function reconnect() {
  for (const pc of computers.values()) if (pc.saved && !pc.online && !pc.connecting) connect(pc);
}
window.addEventListener("online",reconnect);
document.addEventListener("visibilitychange",()=>{ if (!document.hidden) reconnect(); });
