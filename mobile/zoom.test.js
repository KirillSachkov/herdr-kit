import test from "node:test";
import assert from "node:assert/strict";
import { transform, zoom } from "./zoom.js";

const box={width:400,height:600,imageWidth:1600,imageHeight:900};
const origin={x:0,y:0};
const fit={...origin,scale:1};

test("a pinch holds its focal point and keeps a short axis centered",()=>{
  const focal={x:50,y:30};
  assert.deepEqual(transform(fit,2,focal,focal,box),{x:-50,y:0,scale:2});
  const zoomed=transform(fit,4,focal,{x:65,y:85},box);
  assert.deepEqual(zoomed,{x:-135,y:-35,scale:4});
  assert.deepEqual(transform(zoomed,0.5,origin,focal,box),fit);
});

test("dragging stops at actual image edges, including after rotation",()=>{
  const view=transform(fit,9,origin,{x:4000,y:-8000},box);
  assert.deepEqual(view,{scale:6,x:1000,y:-375});
  const wide={...box,width:800,height:360};
  assert.deepEqual(transform(view,2,origin,origin,wide),{scale:2,x:240,y:-125});
  const vertical={...box,imageWidth:100,imageHeight:900};
  assert.deepEqual(transform(view,2,origin,origin,vertical),{scale:2,x:0,y:-125});
});

test("swipes step only at fit, never on a pinch, cancellation or drag after zoom",t=>{
  const steps=[];
  const stage={
    clientWidth:400,clientHeight:600,
    classList:{toggle(){}},setPointerCapture(){},
    getBoundingClientRect:()=>({...box,left:0,top:0})
  };
  const old=globalThis.ResizeObserver;
  globalThis.ResizeObserver=class { observe(){} };
  t.after(()=>{ if (old) globalThis.ResizeObserver=old; else delete globalThis.ResizeObserver; });
  let scale;
  const lens=zoom(stage,{change:s=>scale=s,step:d=>steps.push(d)});
  const load=()=>lens.setImage({naturalWidth:1600,naturalHeight:900,style:{}});
  load();
  let time=0;
  function send(action,x,y=300,id=1) {
    const type="pointer"+action;
    stage["on"+type]({type,pointerId:id,clientX:x,clientY:y,timeStamp:time+=30,button:0,target:{closest:()=>null}});
  }
  send("down",150);
  send("down",250,300,2);
  send("move",350,300,2);
  send("up",350,300,2);
  send("move",40);
  send("up",40);
  assert.equal(scale,2);
  assert.deepEqual(steps,[]);
  load();
  assert.equal(scale,1);
  for (let i=0;i<2;i++) {send("down",150);send("up",150);}
  assert.equal(scale,2.5);
  send("down",240);send("move",10);send("up",10);
  lens.reset();
  send("down",10);send("cancel",240);
  send("down",10);send("up",240,550);
  assert.deepEqual(steps,[]);
  send("down",240);send("up",10);
  send("down",10);send("up",240);
  assert.deepEqual(steps,[1,-1]);
});
