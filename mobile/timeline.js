// The scroll window is independent of the DOM. A row is always addressed by
// its message id so a page arriving above it can never move the reader.
import { workGroups } from "./steps.js";

export function prepend(items,page) {
  if (!page?.before || items.keys().next().value!==page.before || !Array.isArray(page.items) ||
      !Number.isSafeInteger(page.older) || page.older<0 || (!page.items.length && page.older)) return;
  const rows=new Map();
  for (const i of page.items) {
    if (!i.id || items.has(i.id) || rows.has(i.id)) return;
    rows.set(i.id,i);
  }
  for (const [id,i] of items) rows.set(id,i);
  return rows;
}

// Resume close to a remembered row. Walk forward in small pages until
// they meet the live tail. Anything already there has the fresher value.
export function advance(live,past,page) {
  if (!Array.isArray(page?.items) || !page.items.length || !Number.isSafeInteger(page.older) || page.older<0 ||
      !Number.isSafeInteger(page.newer) || page.newer<0) return;
  if (past ? past.after!==page.after : !page.around || !page.items.some(i=>i.id===page.around)) return;
  const items=new Map(past?.items), older=past?.older??page.older;
  for (const i of page.items) {
    if (!i.id || items.has(i.id)) return;
    if (live.has(i.id)) {
      if (live.keys().next().value!==i.id) return;
      for (const [id,item] of live) items.set(id,item);
      return {items,older};
    }
    items.set(i.id,i);
  }
  if (page.newer) return {items,older,after:page.items.at(-1).id};
}

// The active work group can itself be much longer than a screen. Give each
// step its own place in the scroll window, including when a group unfolds.
export function timeline(items,queue,folded) {
  const rows=[];
  const message=(item,step=false)=>rows.push({key:"m-"+item.id,item,step});
  for (const g of workGroups(items)) {
    if (g.user) { message(g.user); continue; }
    if (g.steps.length) {
      // Earlier pages can change the first step of a folded group.
      const closed=folded.size && g.steps.find(i=>folded.has("work-"+i.id));
      const cursor=(closed||g.steps[0]).id, key="work-"+cursor, open=!closed;
      const seconds=g.answer.length?Math.round(g.elapsed/1000)||0:0;
      rows.push({key,open,seconds,errors:g.errors,cursor});
      if (open) for (const item of g.steps) message(item,true);
    }
    for (const item of g.answer) message(item);
  }
  for (const [n,q] of (queue||[]).entries()) rows.push({key:"queue-"+n,queued:q.text});
  return rows;
}

export function unchanged(a,b) {
  return a.key===b.key && a.item===b.item && a.step===b.step && a.open===b.open &&
    a.seconds===b.seconds && a.errors===b.errors && a.queued===b.queued;
}

// Streaming another piece of an existing answer leaves the order, group
// boundaries and queue intact. Only that row needs rendering.
export function patch(plan,item) {
  const i=plan.byId.get("m-"+item.id), row=plan.rows[i];
  if (item.kind!=="text" || row?.item?.kind!=="text" || row.step ||
      row.item.over!==item.over || row.item.end!==item.end) return false;
  plan.rows[i]={...row,item};
  return true;
}

// The estimates are only for rows never seen. As soon as one is rendered,
// keep its measured height, even after its DOM nodes have been recycled.
export function layout(rows,heights) {
  const offsets=[0], byId=new Map();
  for (const [i,row] of rows.entries()) {
    const estimate=row.item?.kind==="text"?100:row.item?.kind==="user"?75:38;
    offsets.push(offsets[i]+(heights.get(row.key)??estimate));
    byId.set(row.key,i);
  }
  return {rows,offsets,byId,height:offsets.at(-1)};
}

function at({offsets},y) {
  let a=0, b=offsets.length-1;
  while (a<b) {
    const m=(a+b)>>1;
    if (offsets[m+1]<=y) a=m+1;
    else b=m;
  }
  return a;
}

export function anchor(plan,y) {
  const i=Math.min(plan.rows.length-1,at(plan,y));
  if (i>=0) return {key:plan.rows[i].key,inside:y-plan.offsets[i]};
}

export function position(plan,mark,fallback) {
  const i=plan.byId.get(mark?.key);
  return i===undefined?fallback:plan.offsets[i]+mark.inside;
}

export function viewport(plan,top,height) {
  const pad=Math.max(500,height*1.5);
  const a=at(plan,Math.max(0,top-pad));
  const b=Math.min(plan.rows.length,at(plan,top+height+pad)+1);
  return {a,b,above:plan.offsets[a],below:plan.height-plan.offsets[b]};
}
