import test from "node:test";
import assert from "node:assert/strict";
import { camera, invitation } from "./scanner.js";

test("the camera accepts only pairing invitations on the current origin",()=>{
  const origin="https://shop.example:8743";
  const code="ABCDEF234567ABCD";
  assert.equal(invitation(origin+"/#pair="+code,origin),code);
  for (const text of [
    code, "https://shop.example/#pair="+code, "https://site.example:8743/#pair="+code,
    origin+"@site.example/#pair="+code, origin+"/#pair="+code+"&next=site",
    origin+"/#pair="+"x".repeat(32), origin+"/#pair=123456", origin+"/?pair="+code
  ]) assert.equal(invitation(text,origin),null);
});

test("cancel while awaiting permission stops the late stream and leaves a new preview alone",async t=>{
  const controller=new AbortController();
  const newer={}, video={srcObject:newer};
  let stopped=false;
  navigator.mediaDevices={getUserMedia:async options=>{
    assert.equal(options.audio,false);
    assert.equal(options.video.facingMode.ideal,"environment");
    return {getTracks:()=>[{stop(){stopped=true;}}]};
  }};
  t.after(()=>delete navigator.mediaDevices);
  const started=camera(video,controller.signal,assert.fail);
  controller.abort();
  await started;
  assert.equal(stopped,true);
  assert.equal(video.srcObject,newer);
});

test("an interrupted preview releases its camera",async t=>{
  let stopped=false;
  navigator.mediaDevices={getUserMedia:async()=>({getTracks:()=>[{stop(){stopped=true;}}]})};
  t.after(()=>delete navigator.mediaDevices);
  const video={play(){throw Error("interrupted");}};
  await assert.rejects(camera(video,new AbortController().signal,assert.fail),/interrupted/);
  assert.equal(stopped,true);
  assert.equal(video.srcObject,null);
});
