// Requests from one part of the window to another: each part is a copy of the mod, and all they share are Herdr's shared values. No drawing here, tests/place.test.ts runs it.
import { T } from "./lang.js";
import { GONE, unlinked } from "./talk.js";

/** One box: the newest letter is the only one. `get` and `set` reach the shared value; a letter older than `fresh` ms is nobody's. */
export const mail = (get, set, fresh = 5000, clock = Date.now) => ({
  /** Never the same time twice: two letters of one moment are two. */
  post(letter) { set({ ...letter, at: Math.max(clock(), (get()?.at ?? 0) + 1) }); },
  /** What one reader takes letters with, each once. `mine`: whether it's for this reader now; one that isn't waits. `early`: takes what was posted before the reader was there, too. */
  reader(early = true) {
    let seen = early ? 0 : get()?.at ?? 0;
    return (mine = () => true) => {
      const l = get();
      if (!l || l.at <= seen) return null;
      const old = clock() - l.at > fresh;
      if (!old && !mine(l)) return null;
      seen = l.at;
      return old ? null : l;
    };
  },
});

/** `write` in order, no more than `room` on their way: the next starts once one of them is through, whether it went well or not. Each caller hears of its own.
 *  Herdr takes eight at a time and says that one is through only with the next frame: one by one, three questions in a row took as many frames. */
export function inTurn(write, room = 4, clock = Date.now) {
  const line = [], busy = new Map();
  const next = () => {
    while (busy.size < room && line.length) {
      const { x, done, fail } = line.shift(), mine = {}, over = () => { if (busy.delete(mine)) next(); };
      busy.set(mine, clock());
      Promise.resolve().then(() => write(x)).then(done, fail).then(over);
    }
  };
  const send = x => new Promise((done, fail) => { line.push({ x, done, fail }); next(); });
  // A write belongs to the view it was asked from. When that view goes, Herdr never says that the write is through: its place would stay taken, and after `room` of them nothing more would be sent.
  send.free = ms => { for (const [k, at] of [...busy]) if (clock() - at > ms) busy.delete(k); next(); };
  return send;
}

/** After so many milliseconds without an answer the engine is asked whether it has the thing at all: a call that Herdr cut takes what it was sending with it. */
const SILENT = 10_000;
/** What to say when the engine is sure that it hasn't got it. */
export const missed = () => Object.assign(new Error(T("The link to the engine broke, and this didn't get through. Send it again")), { said: true });
/** For what must not happen twice, such as a message: it goes with a mark of its own. When the link goes before the answer, the engine is asked by the mark whether that was done, as soon as the link is back. No link for `long`: it counts as not done, and an engine too old to know marks leaves it to the person to look.
 *  `call(op, args)` asks the engine, `linked()`: whether the link is there, `rest(ms)` waits. */
export async function once({ call, linked, rest, clock = Date.now }, op, args, long = 60_000) {
  const mark = `${clock()}-${Math.random().toString(36).slice(2, 10)}`, first = call(op, { ...args, mark }).then(data => ({ data }), error => ({ error }));
  // Herdr's timer comes with something in its hands: that isn't an answer.
  const pause = ms => rest(ms).then(() => null);
  // true, false, or null: nobody could tell. `odd`: how often the engine answered something else. The question may get lost, too.
  let odd = 0;
  const ask = async () => {
    const done = linked() ? await Promise.race([call("chat.sent", { chat: args.chat, mark }).catch(e => { if (!unlinked(e.message)) odd++; return null; }), pause(SILENT)]) : null;
    if (odd > 5) throw Object.assign(new Error(T("The link to the engine broke. Look in the thread whether this got through before you send it again")), { said: true, unsure: true });
    return done;
  };
  // The engine takes up what it is sent all at once: a no may come before it got to the thing itself, so it counts when it is said twice.
  const has = async () => { const done = await ask(); if (done !== false) return done; await pause(500); return ask(); };
  let said;
  while (!(said = await Promise.race([first, pause(SILENT)]))) {
    const done = await has();
    if (done) return;
    // Refused just now is another thing than never got there: its own words come first.
    if (done === false) { said = await Promise.race([first, pause(500)]) ?? { error: missed() }; break; }
  }
  if (!said.error) return said.data;
  if (said.error.message !== GONE) throw said.error;
  for (const from = clock(); clock() - from < long; await pause(200)) {
    const done = await has();
    if (done) return;
    if (done === false) throw missed();
  }
  throw said.error;
}

/** The list of projects between the window and the engine. The window shows a press at once and tells the engine after; what the engine says counts once it knows of every press.
 *  `untold()`: what it hasn't heard; `told()`: it has heard the first of these; `had()`: the list of a window older than the engine's; `set(list)`: shows it. */
export function talk({ untold, told, had, set }) {
  let heard = null, busy = null;
  const run = async call => {
    if (heard?.fresh) await call("projects.adopt", { paths: had() });
    for (let x; (x = untold()[0]);) { await call("projects.set", x); told(); }
    if (heard && !heard.fresh) set(heard);
  };
  // One at a time: two would tell the same thing twice. Whoever comes meanwhile goes after.
  const tell = call => { const mine = (busy ?? Promise.resolve()).catch(() => {}).then(() => run(call)); busy = mine; return mine; };
  return { hear: (d, call) => { heard = d; return tell(call); }, tell };
}
