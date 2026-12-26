// Resolve the agent's overrides in the language selected by the client.
export function accessModes(own, T) {
  const MODES = [
    { id: "ask", name: T("Ask first"), about: T("Asks before every edit and command") },
    { id: "edits", name: T("Edit freely"), about: T("Edits files by itself, asks about the rest") },
    { id: "plan", name: T("Plan only"), about: T("Reads and proposes, changes nothing") },
    { id: "full", name: T("Full access"), about: T("Works without asking") },
  ];
  return own ? own.map(m => ({ ...MODES.find(x => x.id === m.id), ...m })) : MODES;
}
