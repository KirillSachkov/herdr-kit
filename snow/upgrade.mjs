// Build a replacement for mods/ice outside Herdr. The old layout, keys,
// user state and Dot adapter stay in place, including earlier local Dot mods.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import {join,resolve,dirname,basename} from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {buildIce} from "./install.mjs";
import {frame} from "../dot/kit.mjs";

const read = p => fs.readFileSync(p,"utf8");
const exists = p => !!fs.lstatSync(p,{throwIfNoEntry:false});
function blocks(tree) {
  const map = new Map();
  function visit(node) {
    if (node.id) {
      assert.ok(!map.has(node.id),"Duplicate block: "+node.id);
      map.set(node.id,node);
    }
    node.children?.forEach(visit);
  }
  visit(tree);
  return map;
}

export function stageUpgrade(app,output,check) {
  app = fs.realpathSync(app);
  const parent = fs.realpathSync(dirname(resolve(output)));
  output = join(parent,basename(resolve(output)));
  assert.ok(!exists(output) && parent!==app && !parent.startsWith(app+"/"),"Choose an unused destination outside the app");
  const safe = rel => {
    const p=join(app,rel);
    assert.equal(fs.realpathSync(p),p,"Linked files are unsupported: "+rel);
    return p;
  };
  const layout = JSON.parse(read(safe("layouts/snow.json")));
  const keys = JSON.parse(read(safe("keys.json")));
  const nodes = blocks(layout);
  const views = [...nodes.values()].filter(n=>n.content?.mod==="ice").map(n=>n.content.props?.view);
  assert.ok(["chat","files","changes"].every(v=>views.includes(v)),"Expected the Snow chat, Files and Changes");
  assert.ok(layout.link_handlers?.includes("ice") && layout.options?.snowfall,"Missing Snow links or settings");
  assert.ok(keys["layout:snow"] && keys["mod:ice"],"Missing Snow shortcuts");
  const dot = nodes.has("dot-pin");
  const source = read(safe("mods/kit/frame.js"));
  const patched = source.includes('c === "personal-dot"');
  if (dot) {
    assert.ok(nodes.get("dot-pin").content?.mod==="snow-dot" && nodes.get("dot-view")?.content?.mod==="snow-dot","Incomplete Dot layout");
    assert.ok(read(safe("mods/snow-dot/main.js")).includes('run("ice.personal-dot")'),"Unsupported Dot command");
  } else {
    assert.ok(!patched && !nodes.has("dot-view"),"Dot and Snow layouts disagree");
  }
  const next = dot && !patched ? frame(source) : source;
  // Work in a private sibling directory. Publish only a complete, checked copy.
  const tmp = fs.mkdtempSync(join(parent,".snow-build-"));
  const ice = join(tmp,"ice");
  try {
    buildIce(app,ice);
    if (next!==source) fs.writeFileSync(join(ice,"frame.js"),next);
    const locale = read(safe("mods/ice/locale.js"));
    assert.match(locale,/export const locale = "(ru|en)";/);
    fs.writeFileSync(join(ice,"locale.js"),locale);
    const bindings = JSON.parse(read(join(ice,"bindings.js")).split("export default ")[1].trim().replace(/;$/,""));
    const table = bindings[process.platform==="darwin"?"mac":"other"];
    for (const section of ["layout:snow","mod:ice"]) {
      for (const key of Object.keys(table[section])) assert.ok(Object.hasOwn(keys[section],key),"Missing shortcut, review before upgrading: "+key);
    }
    check(ice);
    fs.mkdirSync(output,{mode:0o700});
    try { fs.renameSync(ice,join(output,"ice")); }
    catch(e) { fs.rmdirSync(output); throw e; }
    return {dot,output};
  } finally {
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  assert.equal(process.argv.length,4,"Usage: node snow/upgrade.mjs APP_DIR NEW_OUTPUT_DIR");
  process.umask(0o077);
  const built=stageUpgrade(process.argv[2],process.argv[3],dir=>execFileSync("herdr-app",["check",dir],{stdio:"inherit"}));
  console.log("Checked "+join(built.output,"ice")+". No installed files were replaced.");
}
