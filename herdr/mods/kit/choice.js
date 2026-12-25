// Reset unsupported effort and speed when changing models. Never enable a paid speed implicitly.
export const suits = (model, { effort, speed }) => ({
  model: model.id,
  ...(effort && model.efforts && !model.efforts.includes(effort) ? { effort: null } : {}),
  ...(speed && speed !== "default" && !model.speeds?.some(s => s.id === speed) ? { speed: "default" } : {})
});

/** "claude-opus-5-6[1m]" and "opus" are both "Opus 5.6". */
export function modelName(id, models = []) {
  if (!id) return null;
  const known = models.find(m => m.id === id && m.id !== "default");
  if (known) return (known.name || id).replace(/^GPT-/, "");
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?![\d])/.exec(id);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}` : id.replace(/^gpt-/, "");
}

export const EFFORTS = { none: "None", off: "Off", on: "On", auto: "Auto", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "XHigh", max: "Max", ultra: "Ultra", persistent: "Persistent", default: "Default" };

/** The speeds of a model, the usual one first; none when there is nothing to choose. */
export const speedsOf = model => model?.speeds?.length ? [{ id: "default", name: "Standard" }, ...model.speeds] : [];

export function activeModel(target, models, fallback) {
  const id = target.model || target.actual_model || fallback;
  const name = modelName(id, models);
  return models.find(m => m.id === id) ?? models.find(m => m.id !== "default" && name && modelName(m.id, models) === name);
}
