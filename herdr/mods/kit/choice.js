// Reset unsupported effort and speed when changing models. Never enable a paid speed implicitly.
export const suits = (model, { effort, speed }) => ({
  model: model.id,
  ...(effort && model.efforts && !model.efforts.includes(effort) ? { effort: null } : {}),
  ...(speed && speed !== "default" && !model.speeds?.some(s => s.id === speed) ? { speed: "default" } : {})
});
