import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { join } from "node:path";

const run = promisify(execFile);
const safeName = s => typeof s === "string" && /^[\p{L}\p{N}_ -][\p{L}\p{N}_. -]{0,127}$/u.test(s);
const hex = s => typeof s === "string" && /^#[\da-f]{6}([\da-f]{2})?$/i.test(s);
async function json(path) {
  try { return JSON.parse(await readFile(path,"utf8")) ?? {}; }
  catch (e) { if (e.code === "ENOENT") return {}; throw e; }
}

let checked = 0, mode = "dark";
async function systemMode() {
  if (Date.now()-checked < 15000) return mode;
  checked = Date.now();
  const options = {windowsHide:true,timeout:2000};
  try {
    if (process.platform === "win32") {
      const {stdout} = await run("reg.exe",["query","HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize","/v","AppsUseLightTheme"],options);
      mode = /0x0\s*$/.test(stdout) ? "dark" : "light";
    } else if (process.platform === "darwin") {
      mode = "light";
      if ((await run("defaults",["read","-g","AppleInterfaceStyle"],options)).stdout.trim()==="Dark") mode="dark";
    } else {
      const {stdout} = await run("gsettings",["get","org.gnome.desktop.interface","color-scheme"],options);
      mode = stdout.includes("dark") ? "dark" : "light";
    }
  } catch { /* No desktop preference available. */ }
  return mode;
}

// Only palette entries leave the computer. Layout and theme files can contain private paths.
export async function desktopTheme(home = process.env.HERDR_APP_HOME || join(homedir(),".config/herdr-app")) {
  const [settings,shared] = await Promise.all(["settings","shared"].map(n=>json(join(home,n+".json"))));
  if (!safeName(shared.layout)) return null;
  const file = shared.layout+".json";
  const [layout,state] = await Promise.all([json(join(home,"layouts",file)),json(join(home,"layouts",".state",file))]);
  const appearance = ["light","dark"].includes(settings.appearance) ? settings.appearance : await systemMode();
  const pick = v => typeof v === "string" ? v : v?.[appearance];
  const changed = state.file && pick(state.file.theme) !== pick(layout.theme);
  const name = (!changed && pick(state.theme)) || pick(layout.theme) || pick(settings.theme) || (appearance==="light" ? "paper" : "graphite");
  if (!safeName(name)) return null;
  const theme = await json(join(home,"themes",name+".json"));
  const c = {...theme.colors,...settings.colors,...layout.colors};
  const bg = c.chrome || theme.background;
  let light = name === "paper" || (!["graphite","ink","moss"].includes(name) && appearance==="light");
  if (hex(bg)) {
    const [r,g,b] = bg.slice(1).match(/../g).map(x=>parseInt(x,16));
    light = r*.299+g*.587+b*.114 > 145;
  }
  const palette = {
    chrome:bg,surface:c.surface || theme.background,raised:c.raised || theme.selection,
    hover:c.hover,border:c.border,fg:c.foreground || theme.foreground,muted:c.muted,
    accent:c.accent || theme.ansi?.[4],solid:c.solid,inverse:c.solid_foreground,
    working:c.working,blocked:c.blocked,done:c.done,selected:c.selected,
    red:theme.ansi?.[1],green:theme.ansi?.[2],orange:theme.ansi?.[3],blue:theme.ansi?.[4]
  };
  return {base:light ? "paper" : "graphite",colors:Object.fromEntries(Object.entries(palette).filter(([,v])=>hex(v)))};
}

// Read once for all authenticated phones, and stop polling when the last one leaves.
export function followDesktop(read = desktopTheme, delay = 2000) {
  const listeners = new Set();
  let timer, last, reading = false;
  async function refresh() {
    if (reading) return;
    reading = true;
    try {
      const value = JSON.stringify(await read());
      if (value !== last) {
        last = value;
        for (const send of listeners) send(value);
      }
    } catch { /* A file may be halfway through a save. Retry on the next tick. */ }
    finally { reading = false; }
  }
  return send => {
    listeners.add(send);
    if (last) send(last);
    if (!timer) {
      timer = setInterval(refresh,delay);
      refresh();
    }
    return () => {
      listeners.delete(send);
      if (!listeners.size) { clearInterval(timer); timer = null; last = undefined; }
    };
  };
}
