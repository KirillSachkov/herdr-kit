// Build a personal layout from the installed Kit, including its optional Dot add-on.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import * as fs from "node:fs";
import {homedir} from "node:os";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const source = dirname(fileURLToPath(import.meta.url));
const read = file => fs.readFileSync(file, "utf8");
const json = data => JSON.stringify(data, null, 2) + "\n";
const exists = file => Boolean(fs.lstatSync(file, {throwIfNoEntry:false}));
const command = s => typeof s === "string" ? s.replace(/^kit\./, "ice.") : s;
const remap = map => Object.fromEntries(Object.entries(map).map(([key,value]) => [key,
  value?.command ? {...value, command:command(value.command)} : command(value)]));

export function validateSnow(tree,keys) {
  const map = new Map();
  function visit(node) {
    if (node.id) {
      assert.ok(!map.has(node.id),"Duplicate block: "+node.id);
      map.set(node.id,node);
    }
    node.children?.forEach(visit);
  }
  visit(tree);
  const dot = [...map.values()].some(n=>n.content?.mod==="snow-dot" || ["dot-pin","dot-view","dot-chat"].includes(n.id));
  if (dot) {
    const child = (parent,id) => map.get(parent)?.children?.some(n=>n.id===id);
    const view = (id,kind) => map.get(id)?.content?.mod==="snow-dot" && map.get(id).content.props?.view===kind;
    assert.ok(child("sidebar","dot-pin") && child("center","dot-chat") && child("dot-chat","dot-view")
      && map.get("center").type==="stack" && view("dot-pin","pin") && view("dot-view","chat"),"Incomplete Dot layout");
  }
  assert.ok(keys["layout:snow"] && keys["mod:ice"],"Missing Snow shortcuts");
  for (const section of ["layout:snow","mod:ice"]) {
    for (const [key,value] of Object.entries(keys[section])) {
      const command = value?.command ?? value;
      assert.ok(dot || command!=="ice.personal-dot","Dot shortcut without a Dot pane: "+key);
      assert.ok(typeof command!=="string" || !command.startsWith("kit."),"Kit shortcut in "+section+": "+key);
    }
  }
  return {nodes:map,dot};
}

export function prepare(layout, keys, ru) {
  assert.ok(keys["layout:kit"], "Install Herdr Kit first");
  assert.ok(!("layout:snow" in keys || "mod:ice" in keys), "Snow shortcuts already exist");
  let chat = false, dot = false;
  function visit(node) {
    if (node.content?.mod === "kit") {
      node.content.mod = "ice";
      if (node.content.props?.view === "chat") chat = true;
    }
    if (node.content?.mod === "herdr-dot") {
      node.content.mod = "snow-dot";
      dot = true;
    }
    node.children?.forEach(visit);
  }
  visit(layout);
  assert.ok(chat, "This layout has no Kit chat");
  layout.link_handlers = layout.link_handlers?.map(x => x === "kit" ? "ice" : x);
  Object.assign(layout, {title:"Herdr Snow", preview:"layouts/snow.svg", theme:"snow"});
  (layout.options ??= {}).snowfall = {
    kind:"switch", default:true,
    label:ru ? "Пиксельный снег" : "Pixel snow",
    description:ru ? "Снег на фоне чатов" : "Snow behind chat messages"
  };
  keys["layout:snow"] = remap(keys["layout:kit"]);
  keys["mod:ice"] = remap(keys["mod:kit"] ?? {});
  assert.equal(validateSnow(layout,keys).dot,dot,"Inconsistent Dot layout");
  return dot;
}

function patch(dir, file, ...edits) {
  const path = join(dir,file);
  let text = read(path);
  for (const [before,after] of edits) {
    assert.ok(text.includes(before), "Incompatible Kit file: " + file + " (" + before + ")");
    text = text.replaceAll(before, () => after);
  }
  fs.writeFileSync(path,text);
}

function customize(ice) {
  patch(ice,"chat.js",
    ['import { div }', 'import { Snow } from "./snow.js";\nimport { reducedMotion } from "./motion.js";\nimport { div }'],
    ['this.motion = new Motion();', 'this.motion = new Motion();\n    this.snow = new Snow();'],
    ['    // The page that comes next', '    root.child(this.snow.draw(cx, this.width, this.height, reducedMotion()));\n    // The page that comes next']);
  patch(ice,"motion.js",['let still = false;', 'let still = false;\nexport const reducedMotion = () => still;']);
  // Keep shared state under kit.*. Only commands and bindings address the copy.
  patch(ice,"frame.js",['run("kit.paste")','run("ice.paste")']);
  patch(ice,"store.js",['action: { name: `kit.', 'action: { name: `ice.'],
    ['run("kit.', 'run("ice.'],['openOverlay({ mod: "kit"', 'openOverlay({ mod: "ice"']);
  patch(ice,"main.js",['run(`kit.', 'run(`ice.']);
  patch(ice,"model.js",['x.mod !== "kit"', 'x.mod !== "ice"']);
  patch(ice,"ui.js",['OURS.has(name) ? "kit"', 'OURS.has(name) ? "ice"']);
  for (const file of ["keys.js","bindings.js"])
    patch(ice,file,["layout:kit","layout:snow"],["mod:kit","mod:ice"],["kit.","ice."]);
}

function customizeDot(dir) {
  patch(dir,"main.js",
    ['import * as fs', 'import { Snow } from "./snow.js";\nimport * as fs'],
    ['this.pin = props()', 'this.snow = new Snow();\n    this.pin = props()'],
    ['run("kit.personal-dot")', 'run("ice.personal-dot")'],
    ['mods/kit/', 'mods/ice/'],
    ['mods/herdr-dot/avatar.png','mods/snow-dot/avatar.png'],
    ['return v_flex().size_full().items_center().px(24).py(16).text_color(t.foreground)',
     'return v_flex().size_full().items_center().px(24).py(16).text_color(t.foreground).relative()\n      .child(this.snow.draw(cx))']);
}

function buildMod(app,dir,from,to,modify) {
  fs.cpSync(join(app,"mods",from),dir,{recursive:true,filter:path=>{
    assert.ok(!fs.lstatSync(path).isSymbolicLink(), "Linked mod files are unsupported");
    return !path.endsWith("/jsconfig.json") && !path.endsWith("/gpui-kit.d.ts");
  }});
  fs.copyFileSync(join(source,"snow.js"),join(dir,"snow.js"));
  modify(dir);
  const meta = JSON.parse(read(join(dir,"mod.json")));
  delete meta.palette;
  if (to === "snow-dot") meta.palette = [{title:"Dot · Herdr Snow",command:"ice.personal-dot",group:"Herdr Snow"}];
  fs.writeFileSync(join(dir,"mod.json"), json(meta));
}

export function buildIce(app,dir) {
  buildMod(app,dir,"kit","ice",customize);
}

export function install(app, check) {
  const keyFile = join(app,"keys.json"), old = read(keyFile), keys = JSON.parse(old);
  const layout = JSON.parse(read(join(app,"layouts/kit.json")));
  const ru = /locale\s*=\s*"ru"/.test(read(join(app,"mods/kit/locale.js")));
  const dot = prepare(layout, keys, ru);
  assert.equal(read(join(app,"mods/kit/frame.js")).includes('c === "personal-dot"'),dot,"Dot and Kit layouts disagree");
  const mods = [["kit","ice",customize]];
  if (dot) mods.push(["herdr-dot","snow-dot",customizeDot]);
  const assets = ["themes/snow.json","layouts/snow.svg", ...[0,1,2].map(i=>"backgrounds/snow-"+i+".svg")];
  const files = [...assets,...mods.map(([,name])=>"mods/"+name),"layouts/snow.json"];
  for (const name of files) assert.ok(!exists(join(app,name)), "Already exists: "+name);
  const backup = join(app,".snow-keys-before");
  assert.ok(!exists(backup), "Previous Snow shortcut backup exists");
  const stage = fs.mkdtempSync(join(app,".snow-"));
  const moved = [];
  try {
    for (const name of assets) {
      fs.mkdirSync(dirname(join(stage,name)),{recursive:true});
      fs.copyFileSync(join(source,name),join(stage,name));
    }
    for (const [from,to,modify] of mods) {
      const dir = join(stage,"mods",to);
      buildMod(app,dir,from,to,modify);
      check(dir);
    }
    fs.writeFileSync(join(stage,"layouts/snow.json"),json(layout));
    fs.writeFileSync(join(stage,"keys.json"),json(keys),{mode:0o600});
    fs.writeFileSync(join(stage,"before"),old,{mode:0o600});
    for (const name of files) {
      const path = join(app,name);
      fs.mkdirSync(dirname(path),{recursive:true});
      assert.ok(!exists(path), "Already exists: "+name);
      fs.renameSync(join(stage,name),path);
      moved.push(name);
    }
    assert.equal(read(keyFile) === old,true,"Shortcuts changed during installation");
    fs.copyFileSync(join(stage,"before"),backup,fs.constants.COPYFILE_EXCL);
    fs.renameSync(join(stage,"keys.json"),keyFile);
  } catch (err) {
    for (const name of moved.reverse()) fs.renameSync(join(app,name),join(stage,name));
    throw err;
  } finally {
    fs.rmSync(stage,{recursive:true,force:true});
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = process.env.HERDR_APP_HOME || join(homedir(),".config/herdr-app");
  install(app, dir=>execFileSync("herdr-app",["check",dir],{stdio:"inherit"}));
  console.log('Herdr Snow installed. Select it in Settings > Look.');
}
