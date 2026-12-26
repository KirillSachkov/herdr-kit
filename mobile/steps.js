const time = ts => typeof ts==="string" ? Date.parse(ts) : ts;

// Keep the final reply outside the collapsible work history.
export function workGroups(items) {
  const groups=[];
  let turn=[];
  function flush() {
    if (!turn.length) return;
    const last=turn.findLastIndex(i=>i.kind==="tool" || i.kind==="think");
    const first=turn[0]?.kind==="user" ? 1 : 0;
    const steps=turn.slice(first,last+1), answer=turn.slice(Math.max(first,last+1));
    const end=turn.at(-1), start=turn[0];
    const elapsed=time(end?.end ?? end?.ts)-time(start?.ts);
    groups.push({steps,answer,elapsed,errors:steps.filter(i=>i.tool?.st==="error").length});
    turn=[];
  }
  for (const i of items) {
    if (i.tool?.quiet) continue;
    if (i.kind==="user" || turn.at(-1)?.over) flush();
    if (i.kind==="user") groups.push({user:i});
    turn.push(i);
  }
  flush();
  return groups;
}
