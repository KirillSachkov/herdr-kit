// The list of chats as the engine tells it: the whole of it, or one that changed. No drawing here, tests/chat.test.ts runs it.

import { known } from "./known.js";
import { going } from "./talk.js";

/** What the sidebar, the bar and the search show of a chat, all through `buildThreads`. The rest of it is told many times a second while an agent works. */
const SHOWN = ["status", "title", "updated", "live", "session", "named", "fork", "project", "cwd", "agent", "end", "open", "closed", "parent", "from", "handoff", "root", "going"];
/** An answer may arrive after a newer change. Without numbers the last word counts. */
const late = (was, now) => was?.rev > now.rev;

export class Chats {
  /** The newest first. */
  list = [];
  /** Whether the engine has told all of them. */
  heard = false;
  /** `more`: fields this view shows besides. The step that goes on comes every second: only who shows it draws for it. */
  constructor(more = []) { this.shows = [...SHOWN, ...more]; }
  /** What the children of a thread ask the person, those of the first one first: [{ chat, ask }]. */
  asksUnder(id) { return this.list.filter(c => c.parent === id && c.open && c.asks?.length).sort((a, b) => a.open - b.open).flatMap(chat => chat.asks.map(ask => ({ chat, ask }))); }
  #same(a, b) { return a.id === b.id && this.shows.every(k => a[k] === b[k]); }
  /** `d`: all chats, or { one }. Tells whether anything a list shows is new, and whose status changed: [{ was, now }]. */
  hear(d) {
    known().chats = this;
    for (const c of Array.isArray(d) ? d : [d.one]) c.going = going(c.jobs);
    const moved = [], told = (was, now) => { if (was && was.status !== now.status) moved.push({ was: was.status, now }); return now; };
    if (Array.isArray(d)) {
      this.heard = true;
      const old = this.list, had = new Map(old.map(c => [c.id, c]));
      let kept = false;
      this.list = d.map(c => { const was = had.get(c.id); if (late(was, c)) { kept = true; return was; } return told(was, c); });
      if (kept) this.list.sort((a, b) => b.updated - a.updated);
      return { shown: old.length !== this.list.length || this.list.some((c, i) => !this.#same(c, old[i])), moved };
    }
    const now = d.one, i = this.list.findIndex(c => c.id === now.id), was = this.list[i];
    if (late(was, now)) return { shown: false, moved };
    told(was, now);
    if (was?.updated === now.updated) this.list[i] = now;
    else {
      if (was) this.list.splice(i, 1);
      const at = this.list.findIndex(c => c.updated < now.updated);
      this.list.splice(at < 0 ? this.list.length : at, 0, now);
    }
    return { shown: !was || !this.#same(was, now), moved };
  }
}
