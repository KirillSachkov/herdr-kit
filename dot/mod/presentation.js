// Persist only the badge state in Herdr. Mail and addresses stay with the adapter.
export function badge(state, seen = 0) {
  const replies = state.items.filter(m => !m.mine).length;
  return {status:state.status, total:state.items.length, replies, unread:Math.max(0,replies-seen)};
}
export function bodyOf(m) {
  if (m.mine) return m.body;
  // Collapse the quoted original, keeping the complete message in local history.
  return m.body.replace(/\r\n/g,"\n").replace(/\n\nOn [^\n]+ wrote:\n>[\s\S]*$/, "").trim();
}
export function active(n) {
  if (n?.id === "center") return n.active;
  for (const child of n?.children ?? []) {
    const found = active(child);
    if (found) return found;
  }
}
