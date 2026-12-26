// Optional desktop worker. Its stdin is the lifetime of the gateway, including
// an interrupted update. The worker never listens on a network interface.
import { spawn } from "node:child_process";
import { createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { readFileSync, renameSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { followDesktop } from "./desktop.js";
import { link } from "./link.js";
import { ec, publicText } from "./secure.js";

const state = process.env.HERDR_KIT_STATE;
const [generation, parent] = process.argv.slice(2);
const read = file => JSON.parse(readFileSync(join(state,file),"utf8"));

async function identity() {
  const path = join(state,"mobile-key.pem");
  let key;
  try { key = createPrivateKey(readFileSync(path)); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    key = generateKeyPairSync("ec",{namedCurve:"prime256v1"}).privateKey;
    writeFileSync(path,key.export({type:"pkcs8",format:"pem"}),{mode:0o600,flag:"wx"});
  }
  const privateKey = await crypto.subtle.importKey("pkcs8",key.export({type:"pkcs8",format:"der"}),ec,false,["deriveBits"]);
  const pub = await crypto.subtle.importKey("spki",createPublicKey(key).export({type:"spki",format:"der"}),ec,true,[]);
  return {privateKey,key:await publicText(pub)};
}

function config() {
  try {
    const settings = read("mobile.json");
    if (settings.enabled && settings.generation === generation) return settings;
  } catch { /* Missing or unreadable settings always turn access off. */ }
}

function publish(status) {
  const temp = join(state,"mobile-live." + process.pid + ".tmp");
  writeFileSync(temp, JSON.stringify({...status,generation,parent,at:Date.now()}), {mode:0o600});
  renameSync(temp,join(state,"mobile-live.json"));
}

function tunnel({ssh,keyPath,stdio}) {
  const options = ["-T","-o","StrictHostKeyChecking=yes","-o","BatchMode=yes","-o","ConnectTimeout=12",
    "-o","ForwardAgent=no","-o","ServerAliveInterval=20","-o","ServerAliveCountMax=3","-o","ControlMaster=no","-o","ControlPath=none"];
  if (keyPath) options.push("-o","IdentitiesOnly=yes","-o","IdentityAgent=none","-i",keyPath);
  const target = stdio ? ["-o","ClearAllForwardings=yes",ssh,"herdr-kit-phone"] : ["-W","127.0.0.1:18740",ssh];
  return spawn("ssh",[...options,...target],{stdio:["pipe","pipe","ignore"],windowsHide:true});
}

async function run() {
  let child, connection, retry = 1000;
  function quit() {
    child?.kill();
    process.exit();
  }
  process.stdin.resume();
  process.stdin.on("end",quit);
  process.on("SIGTERM",quit);
  process.on("SIGINT",quit);
  const refresh = () => {
    if (!config()) return quit();
    connection?.refresh();
  };
  // Watch atomic replacements and also recover from dropped filesystem events.
  try {
    watch(state,(_,file) => { if (!file || file === "mobile.json") refresh(); }).on("error",()=>{});
  } catch { /* The timer also handles expiry while the app sleeps. */ }
  setInterval(refresh,2000);
  const dependencies = {config,publish,identity:await identity(),address:() => read("daemon.json"),follow:followDesktop()};
  while (config()) {
    publish({online:false});
    const started = Date.now();
    const ssh = child = tunnel(config());
    const closed = new Promise(resolve => {
      ssh.on("error",resolve);
      ssh.on("close",resolve);
    });
    connection = await link(ssh.stdout,ssh.stdin,() => ssh.kill(),dependencies);
    await closed;
    connection.close();
    connection = child = undefined;
    publish({online:false,error:"tunnel"});
    retry = Date.now()-started > 30000 ? 1000 : Math.min(retry*2,30000);
    await sleep(retry);
  }
  quit();
}

if (import.meta.main) await run();
