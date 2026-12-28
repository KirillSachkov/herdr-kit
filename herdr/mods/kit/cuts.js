// What must not stop halfway. Herdr cuts a call that runs past half a second by the clock, and nothing of it goes on: not the `await` that stood in it, not a `finally`. What it had marked as going on would stay marked for good. No drawing here, tests/seats.test.ts runs it.

export class Cuts {
  /** What a call is in the middle of. Between two calls it is empty, unless one of them was cut. */
  #open = new Set();
  /** Does `work`, which doesn't wait for anything. If it is cut, `mend` calls `undo` from the next call. */
  run(work, undo) {
    const me = { undo };
    this.#open.add(me);
    try { return work(); } finally { this.#open.delete(me); }
  }
  /** The same for work that waits: it says `await wait(promise)` everywhere, and while it waits nothing can cut it. */
  async steps(work, undo) {
    const me = { undo }, on = () => this.#open.add(me);
    const wait = async promise => { this.#open.delete(me); try { return await promise; } finally { on(); } };
    on();
    try { return await work(wait); } finally { this.#open.delete(me); }
  }
  /** Undoes what was cut, the inner first; whether anything was. An `undo` that is cut itself leaves the others for the next call. */
  mend() {
    let cut = false;
    for (let last; (last = [...this.#open].at(-1)); cut = true) { this.#open.delete(last); last.undo(); }
    return cut;
  }
}
