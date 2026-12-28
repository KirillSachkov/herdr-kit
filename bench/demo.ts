// Inside the container: a few threads that look like work, for pictures and a first try. bench/bench demo
import { readFileSync } from "node:fs";
const home = process.env.HOME, a = JSON.parse(readFileSync(`${home}/.local/state/herdr-kit/daemon.json`, "utf8"));
const ws = new WebSocket(`ws://127.0.0.1:${a.port}`), wait = new Map<number, (v: any) => void>(), busy = new Map<string, string>(); let n = 0;
await new Promise(r => { ws.onopen = r; }); ws.send(JSON.stringify({ token: a.token }));
ws.onmessage = m => { ws.send('{"ack":1}'); for (const v of JSON.parse(m.data as string)) { if (v.ev === "chats" && v.data.one) busy.set(v.data.one.id, v.data.one.status); else wait.get(v.id)?.(v); } };
const call = async (op: string, o = {}) => { const id = ++n, v = await new Promise<any>(r => { wait.set(id, r); ws.send(JSON.stringify({ id, op, ...o })); }); if (!v.ok) throw new Error(`${op}: ${v.error}`); return v.data; };
const chats = await call("sub", { topic: "chats" });
if (process.argv[2] === "--scroll") {
  const { scroll } = await import("./scroll.ts");
  await scroll(call, chats);
  process.exit(0);
}
const thread = async (project: string, title: string, text: string, wanted = "idle") => {
  const { chat } = await call("chat.new", { agent: "claude", cwd: `${home}/work/${project}`, title, mode: "full" });
  await call("chat.set", { chat, title });
  await call("chat.send", { chat, text, files: [] });
  for (let i = 0; i < 100 && !(i > 5 && busy.get(chat) === wanted); i++) await Bun.sleep(150);
  return chat;
};
await thread("site", "Home page pricing", "Compare two pricing tiers for the home page");
await thread("shop", "Subscription revenue", "Work out how much the subscription brings in a year");
await thread("site", "Fresh build", "Rebuild the site from scratch", "blocked");
const boss = await thread("shop", "Email sign-in", "Fix the login: the email with the link never arrives");
await call("chat.send", { chat: boss, text: "Have Codex check it", files: [] });
await Bun.sleep(5000); process.exit(0);
