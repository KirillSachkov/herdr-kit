// What is known of one conversation: what was said in it, what the agent asks, and what goes with the next message. No drawing here, tests/chat.test.ts runs it.
import { format, locate } from "./code.js";
import { T } from "./lang.js";
import { fullOf, streamingText, turns } from "./talk.js";

/** What the agent gets: the words, and the comments after them. `title`: how a new chat is called. */
export function outgoing(text, notes) {
  return {
    text: [text, notes.length ? T`Comments on the code:\n\n${format(notes, notes[0].root)}` : ""].filter(Boolean).join("\n\n"),
    title: (text || (notes.length ? T("Comments on the code") : T("Files"))).split("\n")[0].slice(0, 60),
  };
}

/** Comments with the lines they are about as the files are now: code moves while they wait. */
export async function asOfNow(engine, notes) {
  const files = new Map();
  await Promise.all([...new Set(notes.filter(n => !n.old).map(n => fullOf(n.root, n.path)))].map(async path => {
    const r = await engine.call("read", { path }).catch(() => null);
    if (r?.kind === "text") files.set(path, r.text.split("\n"));
  }));
  return notes.map(n => { const lines = !n.old && files.get(fullOf(n.root, n.path)); return lines ? { ...n, ...locate(lines, n) } : n; });
}

const keyOf = ({ ask, of }) => `${of?.id ?? ""} ${ask.id}`;
/** How long a press after a change of the card still belongs to the card before, in milliseconds. */
const EARLY = 350;

/** Whether two things the engine told say the same. */
export function alike(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const k = Object.keys(a);
  return k.length === Object.keys(b).length && k.every(x => alike(a[x], b[x]));
}

export class Conversation {
  items = [];
  index = new Map();
  /** The chat as the engine tells it: { status, asks, jobs, queue, … }. */
  state = null;
  /** What its children ask the person: [{ chat, ask }]. */
  others = [];
  /** How many items the engine has before these. */
  older = 0;
  ready = false;
  /** When what came before the person's eyes came. */
  fresh = new Map();
  #turns = null;
  #changed = Infinity;
  #draft = null;
  /** How far each question is answered, by its chat and id. */
  #begun = new Map();
  #front = null;
  #quiet = new Set();

  get working() { return Boolean(this.state) && this.state.status !== "idle"; }
  /** A distant search result has a small window of its own. The live end
   *  keeps receiving patches, even when it is a thousand turns away. */
  get reading() { return this.past ?? this; }
  /** An empty chat or a page of hidden work has no keyboard target. */
  get firstVisible() {
    const first = this.turns[0];
    return first?.user?.id ?? first?.rest[0]?.id;
  }
  browse({ items, older, newer, after }) {
    const page = after ? this.past : new Conversation();
    if (!page || !items?.length || after && page.items.at(-1)?.id !== after) return false;
    if (after && items.some(i => page.index.has(i.id))) return false;
    const join = items.findIndex(i => this.index.has(i.id));
    if (join >= 0) {
      // Always use the current copy of anything that may still be streaming.
      if (items[join].id === this.items[0].id &&
          !this.prepend({ before: items[join].id, items: page.items.concat(items.slice(0, join)), older: after ? page.older : older })) return false;
      this.past = null;
      return true;
    }
    if (!newer) return false;
    if (!after) page.older = older;
    for (const i of items) { page.index.set(i.id, page.items.length); page.items.push(i); }
    page.#turns = null;
    this.past = page;
    return true;
  }
  /** Streaming text normally changes just the last turn. Keep finished turns,
   *  including the leg and duration a later turn inherits from them. */
  get turns() {
    if (this.#turns && this.#changed === Infinity) return this.#turns;
    const changed = this.#changed;
    this.#changed = Infinity;
    if (this.#draft !== null && !this.items.length) return this.#turns = turns([{ id: "draft", kind: "user", text: this.#draft }], true);
    if (this.working && changed === this.items.length - 1) {
      const updated = streamingText(this.#turns?.at(-1), this.items[changed]);
      if (updated) {
        this.#turns[this.#turns.length - 1] = updated;
        return this.#turns;
      }
    }
    for (let i = (this.#turns?.length ?? 0) - 1; i > 0; i--) {
      const user = this.#turns[i].user, at = user && this.index.get(user.id);
      if (!user || !(at < changed) || this.items[at] !== user) continue;
      // Only the last slot of a projection may change in place. Its identity
      // is also the feed's revision. Older edits and new turns get a new list.
      if (i === this.#turns.length - 1) {
        const tail = turns(this.items, this.working, at, [this.#turns[i - 1]]);
        if (tail.length === 2) {
          this.#turns[i] = tail[1];
          return this.#turns;
        }
      }
      return this.#turns = turns(this.items, this.working, at, this.#turns.slice(0, i));
    }
    return this.#turns = turns(this.items, this.working);
  }
  /** The first message of a new chat, until the engine has it; null: it's there, or didn't get there. */
  say(text) { this.#draft = text; this.#turns = null; if (text !== null) this.fresh.set("draft", Date.now()); }

  /** A page belongs immediately before its cursor. A replay, a stale reply
   *  or a page which makes no progress cannot start another load. */
  prepend({ before, items, older }) {
    if (!before || before !== this.items[0]?.id || !Array.isArray(items) || !(older >= 0) || !items.length && older) return false;
    const ids = new Set();
    for (const i of items) {
      if (!i.id || ids.has(i.id) || this.index.has(i.id)) return false;
      ids.add(i.id);
    }
    this.items = items.concat(this.items);
    this.index = new Map(this.items.map((x, i) => [x.id, i]));
    this.older = older;
    this.#turns = null;
    return true;
  }

  /** The messages of the person the engine has, those in the queue too, by id. */
  get theirs() { return new Map([...this.items.filter(i => i.kind === "user"), ...(this.state?.queue ?? [])].map(i => [i.id, i.text])); }
  /** Whether a message got there though its answer didn't: `had` is `theirs` from before it was sent. */
  arrived(text, had) { return [...this.theirs].some(([id, said]) => !had.has(id) && (said ?? "").trim() === text.trim()); }

  /** What the engine tells of this chat. `first`: its first words; `done`: the turn that has just ended. */
  hear(d) {
    const said = { first: false, done: null };
    if (d.snapshot) {
      this.paged = d.snapshot.paged === true;
      if (!this.paged) this.past = null;
      const had = this.index, was = this.items, prior = this.older;
      ({ items: this.items, older: this.older, state: this.state } = d.snapshot);
      // Reopening, reconnecting and undo all replace the live tail. Keep the
      // prefix only if this snapshot still meets it at the same item.
      const join = this.older && had.get(this.items[0]?.id);
      // What hasn't changed stays the same thing: what is drawn of it stays, too.
      this.items = this.items.map(x => { const i = had.get(x.id); return i !== undefined && alike(was[i], x) ? was[i] : x; });
      if (join) {
        this.items = was.slice(0, join).concat(this.items);
        this.older = prior;
      }
      this.index = new Map(this.items.map((x, i) => [x.id, i]));
      this.#turns = null;
      this.ready = true;
    } else if (d.item) {
      const i = this.index.get(d.item.id);
      this.#changed = Math.min(this.#changed, i ?? this.items.length);
      said.first = !this.items.length;
      if (i !== undefined) this.items[i] = d.item;
      else {
        // The message that already stands there as a draft doesn't come in a second time.
        if (this.#draft === null || this.items.length) this.fresh.set(d.item.id, Date.now());
        this.index.set(d.item.id, this.items.length); this.items.push(d.item);
      }
    } else if (d.state) {
      if (this.state?.status === "working" && d.state.status === "idle") said.done = this.turns.at(-1)?.id ?? null;
      if (this.working !== (d.state.status !== "idle")) this.#changed = Math.min(this.#changed, this.items.length);
      this.state = d.state;
    }
    return said;
  }

  /** All that wait for the person here, its own agent first: [{ ask, of }]. `of`: the child that asks.
   *  The one that stands there stays first until it's answered: nothing takes its place under the person's hand. */
  get waits() {
    const l = [...(this.state?.asks ?? []).map(ask => ({ ask, of: null })), ...this.others.map(({ chat, ask }) => ({ ask, of: chat }))], n = l.findIndex(x => keyOf(x) === this.#front?.key);
    if (n > 0) l.unshift(...l.splice(n, 1));
    if (n < 0) this.#front = l.length ? { key: keyOf(l[0]), at: Date.now() } : null;
    return l;
  }
  /** The first of them has just come to its place: a press is still meant for what was there before. */
  get early() { return this.waits.length > 0 && Date.now() - this.#front.at < EARLY; }
  /** The questions of the first who asks, one after another: { question, n, on, answers, notes }, or null when it asks none. `on`: what is chosen, not answered yet. */
  get asked() {
    const all = this.waits;
    for (const k of this.#begun.keys()) if (!all.some(x => keyOf(x) === k)) this.#begun.delete(k);
    if (all[0]?.ask.kind !== "question") return null;
    const { ask } = all[0], k = keyOf(all[0]);
    if (!this.#begun.has(k)) this.#begun.set(k, { n: 0, on: new Set(), answers: {}, notes: [] });
    const a = this.#begun.get(k);
    return Object.assign(a, { question: ask.questions[a.n] });
  }
  /** Answers one question. null: there is a next one; else all the answers, by question. `notes`: comments said with it. */
  reply(words, notes = []) {
    const a = this.asked, { ask } = this.waits[0];
    a.answers = { ...a.answers, [a.question.id]: words };
    a.notes = [...a.notes, ...notes]; a.on = new Set(); a.n++;
    if (a.n < ask.questions.length) return null;
    this.#begun.delete(keyOf(this.waits[0]));
    return a.answers;
  }

  /** Comments that go with the next message: not sent, in the files of this chat, not taken off by the person. */
  notes(all, roots) {
    const said = this.asked?.notes ?? [];
    return all.filter(n => !n.sent && roots.includes(n.root) && !this.#quiet.has(n.id) && !said.some(s => s.id === n.id));
  }
  /** Takes these comments off, too; null puts all of them back. */
  quiet(notes) { if (notes) for (const n of notes) this.#quiet.add(n.id); else this.#quiet.clear(); }
}
