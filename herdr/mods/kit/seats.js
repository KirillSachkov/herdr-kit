// The views of the turns, as Herdr has them. `cx.new` only asks for a view: it is made once the call is over, and a call that failed or ran past half a second takes with it everything it asked for.
// The handle is there all the same, and a drawing with it in it throws, each time. So a seat counts only once its view has come. No drawing here, tests/seats.test.ts runs it.

/** Whether Herdr has made the view: its `init` gives the seat `visuals`. */
export const born = seat => Boolean(seat?.visuals);

/** Hands the seat to its view once more. False when there is no such view: the seat is free then, and the next `settle` makes another. One still in the queue takes it. */
export function tell(seats, seat) {
  try { seat.view.set_props({ seat }); return true; } catch { seat.over = true; seats.delete(seat.key); return false; }
}

/** Frees the seats whose views never came; how many. */
export function sweep(seats) {
  let lost = 0;
  for (const s of [...seats.values()]) if (!born(s) && !tell(seats, s)) lost++;
  return lost;
}

/** Lets go of a view. One that was never made has nothing to let go of. */
export function letGo(view) { try { view.release(); } catch { /* not there */ } }

/** After so many in a row that never came a view is given up: one that can't be made would stop the window each time. */
const TRIES = 4;
/** The same for the view of a visual, whose `init` says `made` in its `hold`. `was`: what is known of it; `have`: the same, once the view is there; `lost`: how many in a row never came. */
export function sought(was) {
  const have = was?.hold.made ? was : null, lost = was && !have ? was.lost + 1 : 0;
  return { have, lost, over: lost >= TRIES };
}

/** Milliseconds until the chat looks at its views again, after so many passes in a row that lost some. */
export const again = lost => lost ? Math.min(1000, 20 * 2 ** Math.min(lost, 10)) : 1;
