import {test} from "node:test";
import assert from "node:assert/strict";
import {canSend,request} from "./mod/transport.js";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

test("allow sending only with a connected recipient and no in-flight mail",()=>{
  const state = {recipient:"helper@dotmail.com",status:"ready"};
  assert.ok(canSend(state,"hi",false));
  assert.ok(canSend({...state,status:"received"},"hi",false));
  for(const status of ["disconnected","waiting","uncertain","unknown"]) assert.equal(canSend({...state,status},"hi",false),false);
  assert.equal(canSend(state,"hi",true),false);
  assert.equal(canSend(state," ",false),false);
  assert.equal(canSend({status:"ready"},"hi",false),false);
});
test("send passes only a request id to the executable and removes the private request",async()=>{
  for(const kind of ["ok","crash","error","invalid"]){
    const files=new Map(), input={text:"private content",recipient:"helper@dotmail.com",attachment:null};
    let calls=0;
    const io={folder:"box",id:()=>"test123",write:async(k,v)=>files.set(k,v),remove:async k=>files.delete(k),
      exec:async args=>{
        calls++;
        assert.deepEqual(args,["send","test123"]);
        assert.deepEqual(JSON.parse(files.get("box/test123")),input);
        if(kind==="crash") throw new Error("timeout");
        if(kind==="invalid") return {code:0,stdout:"{}"};
        if(kind==="error")return {code:1,stdout:'{"error":"uncertain"}'};
        return {code:0,stdout:'{"status":"waiting","items":[]}'};
      }};
    const result=request(io,"send",input);
    if(kind==="ok") assert.equal((await result).status,"waiting");
    else await assert.rejects(result,kind==="error"?/uncertain/:kind==="crash"?/timeout/:/local_error/);
    assert.equal(files.size,0);assert.equal(calls,1);
  }
});
test("real disconnected adapter with temporary home never starts OAuth or sends mail",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"dot-test-"));
  try {
    const io={exec:async args=>({code:0,stdout:execFileSync(fileURLToPath(new URL("./target/debug/herdr-dot",import.meta.url)),args,{env:{HOME:dir},encoding:"utf8"})})};
    for (const op of ["status","receive"]) assert.deepEqual(await request(io,op),{status:"disconnected",items:[]});
  } finally {rmSync(dir,{recursive:true,force:true})}
});
test("add-on cannot start or stop other agents",()=>{
  const src=readFileSync(new URL("./mod/main.js",import.meta.url),"utf8");
  assert.match(src,/exec\(home\(\).*herdr-dot/);
  assert.doesNotMatch(src,/herdr-kitd|chat\.send|layout\.switch|\bhc\(|kit\.do/);
});

import {badge,bodyOf,active} from "./mod/presentation.js";
test("read state counts received messages only and shares no content",()=>{
  const state={status:"received",recipient:"secret",items:[{mine:true},{mine:false,body:"secret"}]};
  assert.deepEqual(badge(state),{status:"received",total:2,replies:1,unread:1});
  assert.equal(badge(state,1).unread,0);
  assert.equal(badge({...state,items:[]},1).unread,0);
  assert.equal(active({children:[{id:"center",active:"dot-chat"}]}),"dot-chat");
  const body="OK\r\n\r\nOn Sunday, owner wrote:\r\n> original";
  assert.equal(bodyOf({body}),"OK");
  assert.equal(bodyOf({body,mine:true}),body);
});
import * as kit from "./kit.mjs";
test("pinned row and separate center do not replace Kit's chat or change thread numbers",()=>{
  const sidebar={id:"sidebar",type:"column",children:[{id:"list"}]}, chat={id:"chat"};
  const center={id:"center",type:"stack",active:"chat",children:[chat]};
  const tree={children:[sidebar,center]};
  kit.layout(tree);
  assert.equal(center.active,"chat");
  assert.equal(center.children[0],chat);
  assert.equal(sidebar.children[0].id,"dot-pin");
  assert.equal(center.children[1].id,"dot-chat");
  assert.throws(()=>kit.layout(tree));
  assert.throws(()=>kit.frame("unrecognized"));
  for(const primary of [true,false]){
    const keys=kit.keys({global:{"cmd-0":"app.zoom_reset"},"layout:kit":{"cmd-1":"kit.go-1"}},primary);
    assert.equal(keys.global["cmd-0"],"app.zoom_reset");
    assert.equal(keys["layout:kit"][primary?"cmd-0":"cmd-shift-0"],"kit.personal-dot");
    assert.equal(keys["layout:kit"]["cmd-1"],"kit.go-1");
    assert.throws(()=>kit.keys(keys));
  }
});

import {pollIn,withStart} from "./mod/poll.js";
test("poll cadence follows the same pending send across chat, sidebar and reload",()=>{
  const start=1_000_000;
  const waiting={status:"waiting",total:5};
  const stamp=withStart(waiting,null,start);
  assert.equal(stamp.since,start);
  assert.deepEqual(withStart(waiting,stamp,start+10000),stamp);
  assert.equal(withStart({...waiting,total:7},stamp,start+10000).since,start+10000);
  const due=(age,pin=false,visible=!pin,last=start)=>pollIn(stamp,pin,visible,last,start+age);
  assert.equal(due(0),3000);
  assert.equal(due(2999),1);
  assert.equal(due(3000),0);
  assert.equal(due(3000,true),3000);
  assert.equal(due(6000,true),0);
  assert.equal(due(9000,true,true),Infinity);
  assert.equal(due(9000,false,false),Infinity);
  assert.equal(due(120000,false,true,start+120000),6000);
  assert.equal(due(600000,false,true,start+600000),20000);
  assert.equal(pollIn(waiting,false,true,undefined,start),0);
});
test("polling stops on a reply or uncertain delivery and never requests another send",()=>{
  for(const status of ["received","uncertain","ready","disconnected"]) {
    const stamp=withStart({status,total:6},{status:"waiting",since:1},2);
    assert.ok(!("since" in stamp));
    for(const pin of [true,false]) assert.equal(pollIn(stamp,pin,!pin,0,999999),Infinity);
  }
  assert.equal(pollIn(null,false,true,0,1000),Infinity);
});
