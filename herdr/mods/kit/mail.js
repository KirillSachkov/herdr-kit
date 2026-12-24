// Requests from one part of the window to another: each part is a copy of the mod, and all they share are Herdr's shared values. No drawing here, tests/place.test.ts runs it.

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

/** `write` one after another: the next starts once the last is through, whether it went well or not. Each caller hears of its own. */
export function inTurn(write) {
  let last = Promise.resolve();
  return x => last = last.then(() => write(x), () => write(x));
}
