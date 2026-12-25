// The link of the window's parts to the engine across a hot reload: Herdr leaves copies of the older build behind, some of them on screen.
import { expect, mock, test } from "bun:test";
import { unlinked } from "../herdr/mods/kit/talk.js";

const open: any[] = [];
class Socket {
  gone = false; stop: (e: Error) => void = () => {};
  static async connect() { const s = new Socket(); open.push(s); return s; }
  async write(text: string) { if (this.gone) throw new Error("closed"); void text; }
  read() { return new Promise((_, no) => { this.stop = no; }); }
  async close() { this.gone = true; this.stop(new Error("closed")); }
}
mock.module("websocket", () => ({ WebSocket: Socket }));
mock.module("herdr", () => ({ keys: () => [], exec: async () => ({ code: 0, stdout: '{"port":1,"token":"t"}', stderr: "" }), home: () => "/h", checking: () => false }));

/** A part of the window: it draws itself when told to, if it's on screen. */
class Part {
  engine: any; on = true; time = { after: (ms: number, f: () => void) => setTimeout(f, ms / 20) };
  cx: any = { notify: () => { if (this.on) queueMicrotask(() => this.engine?.drawn(this.cx)); }, spawn: (f: any) => { f(this.cx); }, timer: this.time };
  constructor(Engine: any) { this.engine = new Engine(this.cx, [], () => {}); }
}
const build = async (n: number) => (await import(`../herdr/mods/kit/engine.js?build=${n}`)).Engine, rest = (ms = 60) => Bun.sleep(ms);

test("a newer build takes the links nobody sees and leaves those on screen", async () => {
  const One = await build(1), seen = new Part(One), hidden = new Part(One); hidden.on = false;
  await rest();
  expect([seen, hidden].map(p => Boolean(p.engine.ws))).toEqual([true, true]);
  const Two = await build(2), fresh = new Part(Two);
  await rest(120);
  expect([seen, hidden, fresh].map(p => Boolean(p.engine.ws))).toEqual([true, false, true]);
  // Shown again: it takes the link back.
  hidden.on = true; hidden.cx.notify();
  await rest();
  expect(Boolean(hidden.engine.ws)).toBe(true);
  // The engine restarts: all that are seen come back, each with one link.
  for (const s of open) s.close();
  await rest(150);
  expect([seen, hidden, fresh].map(p => Boolean(p.engine.ws))).toEqual([true, true, true]);
  expect(open.filter(s => !s.gone).length).toBe(3);
});
test("a question on its way when the engine goes gets an answer, and the link comes back", async () => {
  const One = await build(3), part = new Part(One);
  await rest(120);
  const asked = part.engine.call("find").catch((e: Error) => e);
  await rest(1);
  for (const s of open) s.close();
  expect(unlinked((await asked).message)).toBe(true);
  expect(unlinked((await part.engine.call("find").catch((e: Error) => e)).message)).toBe(true);
  await rest(150);
  expect(Boolean(part.engine.ws)).toBe(true);
});
