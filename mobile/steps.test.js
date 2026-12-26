import test from "node:test";
import assert from "node:assert/strict";
import { workGroups } from "./steps.js";

test("work keeps commentary, counts visible errors and leaves replies outside",()=>{
  const user={kind:"user",ts:1000}, note={kind:"text"}, tool={kind:"tool",tool:{st:"error"}};
  const answer={kind:"text",end:196000,over:true};
  const groups=workGroups([user,note,tool,{tool:{quiet:true,st:"error"}},answer,tool]);
  assert.deepEqual(groups[0],{user});
  assert.deepEqual(groups[1],{steps:[note,tool],answer:[answer],errors:1,elapsed:195000});
  assert.deepEqual(groups[2].steps,[tool]);
  assert.deepEqual(groups[2].answer,[]);
});
