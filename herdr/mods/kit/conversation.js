// What is known of one conversation: what was said in it, what the agent asks, and what goes with the next message. No drawing here, tests/chat.test.ts runs it.
import { format } from "./code.js";
import { turns } from "./talk.js";

/** What the agent gets: the words, and the comments after them. `title`: how a new chat is called. */
export function outgoing(text, notes) {
  return {
    text: [text, notes.length ? `Комментарии к коду:\n\n${format(notes, notes[0].root)}` : ""].filter(Boolean).join("\n\n"),
    title: (text || (notes.length ? "Комментарии к коду" : "Файлы")).split("\n")[0].slice(0, 60),
  };
}

export class Conversation {
  items = [];
  index = new Map();
  /** The chat as the engine tells it: { status, asks, jobs, queue, … }. */
  state = null;
  /** How many items the engine has before these. */
  older = 0;
  ready = false;
  /** When what came before the person's eyes came. */
  fresh = new Map();
  #turns = null;
  #draft = null;
  #asked = null;
  #quiet = new Set();

  get working() { return Boolean(this.state) && this.state.status !== "idle"; }
  /** As turns; made anew only when something was heard. */
  get turns() { return this.#turns ??= this.#draft !== null && !this.items.length ? turns([{ id: "draft", kind: "user", text: this.#draft }], true) : turns(this.items, this.working); }
  /** The first message of a new chat, until the engine has it; null: it's there, or didn't get there. */
  say(text) { this.#draft = text; this.#turns = null; if (text !== null) this.fresh.set("draft", Date.now()); }

  /** What the engine tells of this chat. `first`: its first words; `done`: the turn that has just ended. */
  hear(d) {
    const said = { first: false, done: null };
    if (d.snapshot) {
      ({ items: this.items, older: this.older, state: this.state } = d.snapshot);
      this.index = new Map(this.items.map((x, i) => [x.id, i]));
      this.ready = true;
    } else if (d.item) {
      const i = this.index.get(d.item.id);
      said.first = !this.items.length;
      if (i !== undefined) this.items[i] = d.item;
      else {
        // The message that already stands there as a draft doesn't come in a second time.
        if (this.#draft === null || this.items.length) this.fresh.set(d.item.id, Date.now());
        this.index.set(d.item.id, this.items.length); this.items.push(d.item);
      }
    } else if (d.state) {
      if (this.state?.status === "working" && d.state.status === "idle") said.done = this.turns.at(-1)?.id ?? null;
      this.state = d.state;
    }
    this.#turns = null;
    return said;
  }

  /** The questions of the agent, one after another: { question, n, on, answers, notes }, or null when it asks none. `on`: what is chosen, not answered yet. */
  get asked() {
    const ask = this.state?.asks?.[0];
    if (ask?.kind !== "question") return null;
    if (this.#asked?.id !== ask.id) this.#asked = { id: ask.id, n: 0, on: new Set(), answers: {}, notes: [] };
    return Object.assign(this.#asked, { question: ask.questions[this.#asked.n] });
  }
  /** Answers one question. null: there is a next one; else all the answers, by question. `notes`: comments said with it. */
  reply(words, notes = []) {
    const a = this.asked, ask = this.state.asks[0];
    a.answers = { ...a.answers, [a.question.id]: words };
    a.notes = [...a.notes, ...notes]; a.on = new Set(); a.n++;
    if (a.n < ask.questions.length) return null;
    this.#asked = null;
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
