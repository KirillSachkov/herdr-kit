// Only the start of the wait is shared, never mail or credentials.
export function withStart(summary, before, now) {
  if (summary.status !== "waiting") return summary;
  const same = before?.status === "waiting" && before.total === summary.total;
  return {...summary,since:same && before.since <= now ? before.since : now};
}

// Exactly one view checks the mailbox. Measure from request start so that
// the network round trip is part of the interval, not added to it.
export function pollIn(stamp, pin, visible, last, now) {
  if (stamp?.status !== "waiting" || pin === visible) return Infinity;
  const age = now - (stamp.since ?? now);
  const interval = age >= 600000 ? 20000 : pin || age >= 120000 ? 6000 : 3000;
  const previous = last ?? stamp.since;
  if (previous == null || previous > now) return 0;
  return Math.max(0, interval - (now - previous));
}
