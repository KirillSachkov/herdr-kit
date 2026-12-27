// The same table drives completion and dispatch. A skill with a dollar sign never runs a chat action.
import { T } from "./lang.js";
import { suits } from "./choice.js";
import { pick } from "./talk.js";

function actions({ dollar, compact, modes }) {
  const rows = [];
  const add = (name, about, action = name) => rows.push({ name, about, action, first: true, sign: "/" });
  if (compact) add("compact", T("Compact the context"));
  add("clear", T("Start over in this thread"));
  if (dollar) add("new", T("Start over in this thread"), "clear");
  add("model", T("Choose a model"));
  add("effort", T("Choose reasoning effort"));
  if (modes.includes("plan")) add("plan", T("Plan only"));
  if (modes.includes("ask")) add("default", T("Ask first"));
  add("permissions", T("Choose the access"));
  add("usage", T("Show usage limits"));
  add("resume", T("Find a previous conversation"));
  add("fork", T("Continue in a copy"));
  add("side", T("Ask a question in a copy of this thread"));
  add("btw", T("Ask a question in a copy of this thread"), "side");
  add("context", T("Show context usage"));
  add("diff", T("Show changes"));
  add("rename", T("Rename this thread"));
  if (dollar) add("goal", T("Give the agent a goal"), "prompt");
  return rows;
}

export function suggestions(options, list, q, first) {
  const rows = first ? actions(options) : [], seen = new Set(rows.map(x => x.sign + x.name));
  for (const x of list) {
    if (!x.name || x.first && !first || x.name === "compact" && !options.compact) continue;
    const sign = options.dollar && !x.first ? "$" : "/";
    if (seen.has(sign + x.name)) continue;
    seen.add(sign + x.name);
    rows.push({ ...x, sign });
  }
  return pick(rows, q, rows.length);
}

/** Tab always completes. Clearing a conversation requires the full command or a second Enter. */
export function runOnPick(row, query, tab, atEnd) {
  if (tab || !atEnd || !row.action || row.action === "prompt" || row.action === "side") return false;
  return row.action !== "clear" || row.name === query;
}

/** No argument means open the picker. An explicit choice goes through the same constraints as a click. */
export function command(text, options, current) {
  const m = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/.exec(text);
  if (!m) return null;
  const name = m[1].toLowerCase(), arg = m[2]?.trim();
  const row = actions(options).find(x => x.name === name);
  if (name === "compact" && !options.compact) return { error: T("This agent cannot compact the conversation") };
  if (!row || row.action === "prompt") return null;
  const { action } = row;
  if (action === "side") return arg ? { action, question: arg } : { action: "fork" };
  if (!arg) return { action };
  if (action === "compact" && options.instructions) return { action, instructions: arg };
  if (action === "rename") return { action, title: arg };
  if (action === "model") {
    const model = current.models.find(m => m.id === arg || m.name === arg);
    return model ? { action, set: suits(model, current) } : { error: T("Choose an available model from the list") };
  }
  if (action === "effort") return current.known?.efforts?.includes(arg)
    ? { action, set: { effort: arg } } : { error: T("Choose an available effort from the list") };
  return { error: T`/${row.name} takes no arguments` };
}
