import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const [host,origin] = process.argv.slice(2);
if (!host || host.startsWith("-") || !origin) throw Error("Usage: node tunnel.js ssh-host https://shop.example");
const server = spawn(process.execPath,[fileURLToPath(new URL("./server.js",import.meta.url)),origin],{stdio:"inherit",windowsHide:true});
let tunnel;
function stop() {
  tunnel?.kill();
  server.kill();
  process.exit();
}
server.on("exit",stop);
process.on("SIGINT",stop);
process.on("SIGTERM",stop);
while (true) {
  tunnel = spawn("ssh",["-NT","-o","BatchMode=yes","-o","ExitOnForwardFailure=yes",
    "-o","ServerAliveInterval=20","-o","ServerAliveCountMax=3","-R","127.0.0.1:8741:127.0.0.1:8741",host],
    {stdio:"inherit",windowsHide:true});
  await new Promise(resolve=>tunnel.once("exit",resolve));
  await sleep(5000);
}
