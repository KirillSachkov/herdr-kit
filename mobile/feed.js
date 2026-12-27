// One scroll container. Keep a little more than a screen of real nodes on
// either side, with measured space above and below that moves with the list.
import { anchor, layout, patch, position, unchanged, viewport } from "./timeline.js";

export function feed({pane,render,detach,edge,status,header,gap}) {
  const article=pane.querySelector("article"), above=article.previousElementSibling, below=article.nextElementSibling;
  const heights=new Map(), mounted=new Map();
  let plan=layout([],heights), top=0, origin=0, frame, build, width, follow=true, news=false, resume;

  function mount(a,b) {
    const wanted=plan.rows.slice(a,b);
    const keep=new Set(wanted.map(r=>r.key));
    for (const [key,x] of mounted) if (!keep.has(key)) {
      detach(x.node);
      x.node.remove();
      mounted.delete(key);
    }
    let at=article.firstChild;
    for (const row of wanted) {
      let x=mounted.get(row.key);
      if (!x || !unchanged(x.row,row)) {
        const node=document.createElement("div");
        node.className=row.step?"entry step":"entry";
        node.dataset.id=row.key;
        render(row,node);
        if (x) {
          if (at===x.node) at=node;
          detach(x.node);
          x.node.replaceWith(node);
        }
        mounted.set(row.key,x={row,node});
      }
      if (x.node!==at) article.insertBefore(x.node,at);
      at=x.node.nextSibling;
    }
  }

  function draw() {
    frame=null;
    const h=pane.clientHeight;
    if (!h) return;
    const old=pane.scrollTop-origin, mark=resume || anchor(plan,old);
    if (pane.clientWidth!==width) { width=pane.clientWidth; heights.clear(); }
    if (build) { plan=layout(build(),heights); build=null; }
    if (resume && !plan.byId.has(resume.key)) follow=!gap();
    resume=null;
    header();
    origin=above.offsetTop;
    const target=()=>follow ? Math.max(0,plan.height-h) : position(plan,mark,old);
    // New measurements may put another row in view. Only repeat layout
    // when it changes the window, never for a normal scroll within a row.
    for (let pass=0;pass<3;pass++) {
      const {a,b}=viewport(plan,target(),h);
      mount(a,b);
      let changed=false;
      for (const [key,{node}] of mounted) {
        const size=node.getBoundingClientRect().height;
        if (heights.get(key)!==size) { heights.set(key,size); changed=true; }
      }
      if (changed) plan=layout(plan.rows,heights);
      above.style.height=plan.offsets[a]+"px";
      below.style.height=plan.height-plan.offsets[b]+"px";
      if (!changed) break;
      const next=viewport(plan,target(),h);
      if (next.a===a && next.b===b) break;
    }
    // Avoid cancelling native momentum by writing an unchanged scrollTop.
    const dest=follow ? pane.scrollHeight-h : Math.max(0,origin+target());
    if (Math.abs(dest-pane.scrollTop)>0.5) pane.scrollTop=dest;
    top=pane.scrollTop;
    const left=pane.scrollHeight-top-h;
    const near=Math.max(600,h*1.5);
    status(!follow && (news || gap() || left>40),news);
    if (gap() && left<=near) edge("after");
    else if (top<=near && (!follow || pane.scrollHeight<=h+1)) edge("before");
  }
  function schedule() { frame??=requestAnimationFrame(draw); }
  pane.addEventListener("scroll",()=>{
    if (pane.scrollTop<top-1) follow=false;
    else if (!gap() && pane.scrollTop>top && pane.scrollHeight-pane.scrollTop-pane.clientHeight<=4) {
      follow=true;
      news=false;
    }
    top=pane.scrollTop;
    schedule();
  },{passive:true});
  const size=new ResizeObserver(schedule);
  size.observe(pane);
  size.observe(article);
  return {
    refresh(rows,live=false) { build=rows; if (live && !follow) news=true; schedule(); },
    update(item) {
      if (build || !patch(plan,item)) return false;
      if (!follow) news=true;
      schedule();
      return true;
    },
    place() {
      if (follow) return;
      const mark=anchor(plan,pane.scrollTop-origin);
      const row=plan.rows[plan.byId.get(mark?.key)], cursor=row?.item?.id ?? row?.cursor;
      if (cursor) return {...mark,cursor};
    },
    resume(mark) { resume=mark; follow=false; },
    notify() { if (!follow && !news) { news=true; schedule(); } },
    pause() { follow=false; },
    end() { resume=null; follow=true; news=false; schedule(); },
    clear() {
      if (frame) cancelAnimationFrame(frame);
      frame=build=resume=null;
      follow=true; news=false; top=origin=0;
      heights.clear();
      plan=layout([],heights);
      mount(0,0);
      above.style.height=below.style.height="0";
      status(false,false);
    }
  };
}
