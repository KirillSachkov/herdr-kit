import assert from "node:assert/strict";

export function frame(source) {
  const patch = (label, replacement) => {
    assert.equal(source.split(label).length,2,"Unsupported Kit version: "+label);
    source = source.replace(label,()=>replacement);
  };
  patch('import { checking, exec,', 'import { shared, setShared, checking, exec,');
  patch('export class Bar {',`const dotOpen = () => store.node("center")?.active === "dot-chat";
function showDot() {
  if (!store.node("dot-chat")) return;
  if (!dotOpen()) {
    setShared("herdr-dot.back", store.chatShown() ? "chat" : "main");
    run("layout.select", {stack:"center", child:"dot-chat"});
  }
  setShared("herdr-dot.focus", Date.now());
}

export class Bar {`);
  patch('const c = await nextCommand();',`const c = await nextCommand();
        if (c === "personal-dot") { showDot(); continue; }
        if (dotOpen() && !store.covered()) {
          if (["end-pane","end-tab","close"].includes(c) && !typing()) {
            this.closedAt = Date.now();
            const child = shared("herdr-dot.back") === "main" && panes().length ? "main" : "chat";
            run("layout.select", {stack:"center", child});
            if (child === "chat") store.backToThread();
            continue;
          }
          if (c === "write") { showDot(); continue; }
          if (["archive","rename","split-right","split-down"].includes(c)) continue;
        }`);
  patch('current() { const l', 'current() { if (dotOpen()) return null; const l');
  patch('if (r && !r.focused && !(r.active && r.kind === "past"))', 'if (r && (dotOpen() || (!r.focused && !(r.active && r.kind === "past"))))');
  patch('cut() { const l = store.chatShown()', 'cut() { const l = dotOpen() || store.chatShown()');
  patch('  follow() {','  follow() {\n    if (dotOpen()) return;');
  patch('    this.visit(all);','    if (!dotOpen()) this.visit(all);');
  patch('    const r = o?.new ?', '    const r = dotOpen() ? {title:"Dot"} : o?.new ?');
  return source;
}
export function layout(data) {
  function node(id,n=data) {
    if(n.id===id) return n;
    for (const child of n.children??[]) { const found=node(id,child); if(found) return found; }
  }
  const side=node("sidebar"),center=node("center"),chat=node("chat");
  assert.equal(center?.type,"stack");
  assert.equal(side?.type,"column");
  assert.ok(chat && center.children.includes(chat) && !node("dot-chat") && !node("dot-pin"));
  const index=side.children.findIndex(c=>c.id==="list");
  assert.ok(index>=0);
  const block=(id,view)=>({id,type:"block",content:{mod:"herdr-dot",props:{view}}});
  side.children.splice(index,0,{...block("dot-pin","pin"),size:{px:42}});
  center.children.push({id:"dot-chat",type:"column",corners:chat.corners,children:[block("dot-view","chat")]});
  return data;
}
export function keys(data,primary=false) {
  const k=data["layout:kit"];
  assert.ok(k && data.global["cmd-0"]==="app.zoom_reset");
  for (const [section,map] of Object.entries(data)) {
    for(const key of ["cmd-shift-0","cmd-)","cmd-0"])
      if (key!=="cmd-0" || section!=="global") assert.ok(!(key in map),"Existing shortcut: "+section+" "+key);
  }
  if(primary) k["cmd-0"]="kit.personal-dot";
  k["cmd-shift-0"]=primary?"app.zoom_reset":"kit.personal-dot";
  return data;
}
