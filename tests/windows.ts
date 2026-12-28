// In the Linux of Windows, see windows.ps1: what the window asks of the engine with the paths of Windows. bun windows.ts <a picture, as Windows names it>
import { existsSync, readFileSync } from "node:fs";
const a = JSON.parse(readFileSync(`${process.env.HOME}/.local/state/herdr-kit/daemon.json`, "utf8")), picture = process.argv[2];
const ws = new WebSocket(`ws://127.0.0.1:${a.port}`), wait = new Map<number, (v: any) => void>(), now = new Map<string, string>(); let n = 0, bad = 0;
await new Promise(r => { ws.onopen = r; }); ws.send(JSON.stringify({ token: a.token }));
ws.onmessage = m => { ws.send('{"ack":1}'); for (const v of JSON.parse(m.data as string)) { if (v.ev === "chats" && v.data.one) now.set(v.data.one.id, v.data.one.status); else wait.get(v.id)?.(v); } };
const call = async (op: string, o = {}) => { const id = ++n, v = await new Promise<any>(r => { wait.set(id, r); ws.send(JSON.stringify({ id, op, ...o })); }); if (!v.ok) throw new Error(`${op}: ${v.error}`); return v.data; };
const check = (ok: boolean, what: string, more: unknown = "") => { if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", what, ok ? "" : JSON.stringify(more)); };
await call("sub", { topic: "chats" });

const dir = picture.replace(/[^\\]+$/, "cache"), drawn = await call("picture", { path: picture, dir });
check(drawn.w > 0 && /^[0-9a-f]{16}\.png$/.test(drawn.name), "a picture of Windows is put into the folder of the window", drawn);
check((await call("exists", { paths: [picture, "C:\\nowhere"] })).join() === "file,", "paths of Windows are found", await call("exists", { paths: [picture] }));
const copied = await call("clipboard");
check(copied.length === 1 && copied[0].startsWith("/") && existsSync(copied[0]), "a copied picture comes as a file", copied);
await call("copy", { path: picture });
const files = await call("clipboard");
check(files.length === 1 && files[0].startsWith("/") && files[0].endsWith("/" + picture.split("\\").at(-1)) && existsSync(files[0]), "a file copied from WSL comes back as a local path", files);
await call("copy", { path: picture, image: true });
const pixels = await call("clipboard");
check(pixels.length === 1 && pixels[0] !== files[0] && existsSync(pixels[0]), "the image itself can be pasted", pixels);
const saved = await call("save.copy", { path: picture, dir });
check(saved.path !== files[0] && readFileSync(saved.path).equals(readFileSync(files[0])), "a copy keeps the original bytes", saved);
// The stand-in links to shot.png in its reply. Open that very file from search, too.
await call("save.copy", { path: picture, dir: `${process.env.HOME}/work/shop`, name: "shot.png" });
const { chat } = await call("chat.new", { agent: "claude", cwd: `${process.env.HOME}/work/shop`, title: "Pricing", mode: "full" });
await call("chat.send", { chat, text: "Compare two pricing tiers", files: [picture] });
for (let i = 0; i < 80 && !(i > 5 && now.get(chat) === "idle"); i++) await Bun.sleep(150);
check(now.get(chat) === "idle", "an agent answers", now.get(chat));
const second = await call("chat.new", { agent: "claude", cwd: `${process.env.HOME}/work/shop`, title: "Email sign-in", mode: "full" });
await call("chat.send", { chat: second.chat, text: "Fix the login", files: [] });
await Bun.sleep(4000);
process.exit(bad ? 1 : 0);
