import test from "node:test";
import assert from "node:assert/strict";
import { advance, anchor, layout, patch, position, prepend, timeline, unchanged, viewport } from "./timeline.js";

const turn=n=>[{kind:"user",id:"u"+n,text:"Shop "+n},{kind:"text",id:"a"+n,text:"Site "+n}];
const items=Array.from({length:1256},(_,n)=>turn(n)).flat();
const rows=a=>new Map(a.map(i=>[i.id,i]));
const view=(m,sizes=new Map())=>layout(timeline(m.values(),[],new Set()),sizes);

test("continuous history crosses the old 2000 item limit with a bounded screen and a stable anchor",()=>{
  let end=items.length-120, live=rows(items.slice(end));
  while (end) {
    const plan=view(live), first=anchor(plan,259), from=Math.max(0,end-120);
    const page={before:items[end].id,items:items.slice(from,end),older:from};
    live=prepend(live,page);
    assert.ok(live);
    const added=view(live,new Map(page.items.map((i,n)=>[ "m-"+i.id,30+n*3 ])));
    const y=position(added,first,0);
    assert.deepEqual(anchor(added,y),first);
    const {a,b,above,below}=viewport(added,y,635);
    assert.ok(b-a<50);
    assert.equal(above+added.offsets[b]-added.offsets[a]+below,added.height);
    assert.equal(prepend(live,page),undefined);
    end=from;
  }
  assert.deepEqual([...live.values()],items);
});

test("a stale, repeated or overlapping page cannot loop or replace new text",()=>{
  const live=rows(turn(4)), page={before:"u4",items:turn(3),older:4};
  for (const change of [{before:"u1"},{older:-1},{items:[]},{items:turn(4)},{items:[...turn(3),...turn(3)]}]) {
    assert.equal(prepend(live,{...page,...change}),undefined);
  }
  live.set("a4",{...live.get("a4"),text:"Still typing"});
  assert.equal(prepend(live,page).get("a4").text,"Still typing");
  assert.equal(prepend(live,{before:"u4",older:0,items:[]}).size,live.size);
});

test("returning after a disconnect reads near the anchor then joins the newer live copy",()=>{
  const live=rows([...turn(5),...turn(6)]);
  const page={around:"u1",items:turn(1),older:2,newer:10};
  assert.equal(advance(live,null,{...page,around:"gone"}),undefined);
  assert.equal(advance(live,null,{...page,newer:0}),undefined);
  const one=advance(live,null,page), second={after:"a1",items:[...turn(2),...turn(3)],older:4,newer:6};
  assert.equal(advance(live,one,{...second,after:"u1"}),undefined);
  assert.equal(advance(live,one,{...second,items:turn(1)}),undefined);
  const two=advance(live,one,second);
  assert.equal(two.after,"a3");
  assert.equal(advance(live,two,second),undefined);
  const mark=anchor(view(two.items),91);
  live.set("a5",{...live.get("a5"),text:"Still typing"});
  const end=advance(live,two,{after:"a3",items:[...turn(4),...turn(5)],older:8,newer:2});
  assert.equal(end.after,undefined);
  assert.equal(end.older,2);
  assert.equal(end.items.size,12);
  assert.deepEqual(anchor(view(end.items),91),mark);
  assert.equal(end.items.get("a5").text,"Still typing");
});

test("large groups remain foldable and scrolling does not recreate unchanged messages",()=>{
  const [user,answer]=turn(1), tools=Array.from({length:545},(_,n)=>({kind:"tool",id:"t"+n,tool:{}}));
  const all=[user,...tools,answer], full=timeline(all,[],new Set()), folded=timeline(all,[],new Set(["work-t0"]));
  assert.equal(full.length,548);
  assert.deepEqual(folded.map(x=>x.key),["m-u1","work-t0","m-a1"]);
  assert.ok(unchanged(full.at(-1),folded.at(-1)));
  assert.equal(unchanged(full[1],folded[1]),false);
  assert.deepEqual(timeline(all,[],new Set(["work-t180"])).map(x=>x.key),["m-u1","work-t180","m-a1"]);
  assert.equal(unchanged(full.at(-1),{...full.at(-1),item:{...answer}}),false);
  const mid=viewport(layout(full,new Map()),10000,740);
  assert.ok(mid.a>0 && mid.b-mid.a<85);
});

test("streaming text updates one row and a changed group boundary triggers a fresh layout",()=>{
  const page=view(rows(items)), old=page.rows.slice();
  assert.ok(patch(page,{...items.at(-1),text:"writing"}));
  assert.equal(page.rows.at(-1).item.text,"writing");
  assert.equal(page.rows.at(-2),old.at(-2));
  assert.notEqual(page.rows.at(-1),old.at(-1));
  assert.equal(patch(page,{...items.at(-1),over:true}),false);
  assert.equal(patch(page,items[0]),false);
  assert.equal(patch(page,{kind:"text",id:"next"}),false);
});
