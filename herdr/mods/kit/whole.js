// Work that must not stop halfway. Herdr cuts a call that runs past half a second by the clock, and nothing of it goes on: not the `await` that stood after it, not a `finally`. What it had marked as going on would stay marked for good. No drawing here, tests/seats.test.ts runs it.

export class Whole {
  #open = [];
  /** Does `work`, which doesn't wait for anything. If it is cut, `mend` calls `undo` from the next call. */
  run(work, undo) {
    const n = this.#open.push(undo);
    try { return work(); } finally { this.#open.length = n - 1; }
  }
  /** Undoes what was cut, the inner first; whether anything was. */
  mend() {
    const cut = this.#open.splice(0).reverse();
    for (const undo of cut) undo();
    return cut.length > 0;
  }
}
