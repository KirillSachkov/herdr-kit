// What an agent has going besides its words: sub-agents, commands in the background, a task list, waiting messages.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { codeFont, face } from "./font.js";
import { tip } from "./keys.js";
import { day, T, Tn } from "./lang.js";
import { only } from "./model.js";
import { prose } from "./prose.js";
import { nameOf } from "./agents.js";
import { ago, behind, letter, opening, stuck } from "./talk.js";
import { icon, iconButton, line, mark, programIcon, spinner, tone } from "./ui.js";

const KIDS = 40, TAIL = 14;
const spin = (t, size = 13, status = "working") => spinner(size).text_color(tone(t, status));
const dim = (t, s) => div().flex_none().text_size(12).text_color(t.dim).child(s);

/** A sub-agent: what it does now, and unfolded its task, steps and report. `job`: it can be stopped. */
export function agentRow(t, p, i, { open, width, flip, stop, go, glyphs, motion }) {
  const x = i.tool, run = x.st === "run", job = p.state?.jobs?.find(j => j.item === i.id), kids = x.kids ?? [];
  const now = run ? job?.now ?? x.now ?? "" : x.st === "error" ? T("Error") : x.st === "stopped" ? T("Stopped") : (x.out ?? "").split("\n").find(l => l.trim())?.replace(/[#*`]/g, "").trim() ?? "";
  const steps = x.steps ?? 0, time = run ? ago(Date.now() - i.ts) : i.end > i.ts ? ago(i.end - i.ts) : null;
  const small = `kit-task-${i.id}`, whole = p.open.has(small), l = kids.slice(-KIDS);
  return v_flex().w_full().rounded(11).border_1().border_color(t.border).children([
    h_flex().id(`kit-agent-${i.id}`).w_full().h(36).pl(11).pr(7).gap(9).items_center().rounded(10).cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => { flip(i.id); cx.notify(); })
      .child(run ? spin(t) : icon("agent", 14).text_color(x.st === "error" ? t.blocked : t.muted))
      .child(dim(t, T("Subagent"))).child(div().flex_none().max_w(Math.round(width * 0.5)).truncate().child(only(x.title)))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(x.st === "error" ? t.blocked : t.dim).child(only(now)))
      .children([steps > 0 && dim(t, Tn(steps, "{}\u00a0step", "{}\u00a0steps")), time && dim(t, time)].filter(Boolean))
      .children(run && job ? [iconButton(t, `kit-agent-stop-${i.id}`, "stop", T("Stop the subagent"), (_e, cx) => stop(cx, job), 12)] : [])
      .child(icon(open ? "chevron-down" : "chevron-right", 12).text_color(t.dim)),
    motion.fold(i.id, open, () => v_flex().w_full().px(12).pt(9).pb(12).gap(9).border_t(1).border_color(t.border).children([
      x.detail && v_flex().w_full().gap(4)
        .child(h_flex().id(small).gap(5).self_start().items_center().cursor_pointer().text_size(12.5).text_color(t.dim).hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { flip(small); cx.notify(); }).child(T("Task")).child(icon(whole ? "chevron-down" : "chevron-right", 11)))
        .children([motion.fold(small, whole, () => prose(t, `${small}-text`, x.detail, go, width - 26).text_size(13).line_height("20px").text_color(t.muted))].filter(Boolean)),
      steps > 0 && l.length > 0 && v_flex().w_full().gap(1).children([
        steps > l.length && dim(t, T`The last ${l.length} are shown`),
        ...l.map(k => k.icon === "say" ? div().w_full().py(3).text_size(12.5).line_height("18px").text_color(t.muted).child(k.title)
          : h_flex().id(`kit-kid-${i.id}-${k.id}`).w_full().h(24).gap(8).items_center().text_size(12.5).text_color(t.muted).when(Boolean(k.path), el => el.cursor_pointer().hover(s => s.text_color(t.foreground)).on_click(() => go(k.path)))
            .child(k.st === "run" && run ? spin(t, 12) : icon(glyphs[k.icon] ?? "tool", 12).text_color(t.dim)).child(div().min_w(0).truncate().child(only(k.title))).children(k.st === "error" ? [div().flex_none().text_size(12).text_color(t.blocked).child(T("failed"))] : [])),
      ].filter(Boolean)),
      !run && x.out && prose(t, `kit-report-${i.id}`, x.out, go, width - 26),
      !x.detail && !l.length && !x.out && dim(t, run ? T("Nothing done yet") : T("No report")),
    ].filter(Boolean))),
  ].filter(Boolean));
}

/** What another thread said: who it was, and unfolded its words. `visit`: goes to that thread, null when it's gone. */
export function letterRow(t, p, u, l, { open, menu, width, flip, visit, go, motion }) {
  return v_flex().w_full().rounded(11).border_1().border_color(t.border).children([
    h_flex().id(`kit-letter-${u.id}`).w_full().h(36).pl(11).pr(7).gap(9).items_center().rounded(10).cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => { flip(); cx.notify(); })
      .child(programIcon(t, l, 14)).child(div().flex_none().text_color(l.says === T("Broke off") ? t.blocked : t.dim).child(l.says))
      .child(div().id(`kit-letter-to-${u.id}`).flex_none().max_w(Math.round(width * 0.45)).truncate().child(only(l.title) || T("New thread"))
        .when(Boolean(visit), el => el.hover(s => s.text_color(t.accent)).tooltip(T("Open this thread")).on_click((_e, cx) => { cx.stop_propagation(); visit(); })))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.dim).child(open ? "" : l.next === undefined ? opening(l.text) : l.next || T("Context")))
      .child(icon(open ? "chevron-down" : "chevron-right", 12).text_color(t.dim)),
    motion.fold(`l-${u.id}`, open, () => div().w_full().px(12).pt(9).pb(12).border_t(1).border_color(t.border).child(prose(t, `kit-letter-text-${u.id}`, l.text, go, width - 26, null, { menu }))),
  ].filter(Boolean));
}

/** Under the last words of a turn that goes on: a mark, and how long it has been. Words only when something is wrong. */
export function status(t, p, x) {
  const since = x.since ? Date.now() - x.since : 0, bad = stuck(p.state);
  // As high as the row of buttons that takes its place: the end of an answer moves nothing.
  return h_flex().id("kit-status").h(24).mt(-4).gap(9).items_center().child(mark(t, bad ? "failed" : p.state.status, 15))
    .children(bad ? [div().min_w(0).truncate().text_color(tone(t, "failed")).child(only(bad.text))] : since > 2000 ? [dim(t, ago(since))] : [])
    .when(Boolean(bad?.why), el => el.tooltip(bad.why));
}

const row = (t, id) => h_flex().id(id).w_full().h(34).pl(13).pr(7).gap(9).items_center().text_size(13);
/** One quiet card over the field. Nothing to show: no card. `do`: { flip, now, edit, drop } */
export function tray(t, p, act, motion) {
  const s = p.state ?? {}, working = s.status && s.status !== "idle", key = JSON.stringify((s.plan ?? []).map(x => x.text));
  const plan = (s.plan ?? []).length && p.unplan !== key && (working || s.plan.some(x => x.st !== "done")) ? s.plan : null, queue = s.queue ?? [];
  const rows = [plan && ["plan", () => tasks(t, p, plan, key, working, act, motion)], ...queue.map((q, n) => [q.id, () => waiting(t, q, n, act, s.to && nameOf(s.to.agent))])].filter(Boolean);
  return motion.slot(`tray-${p.id}`, rows.length && rows, rows => v_flex().id("kit-tray").w_full().max_h(330).overflow_y_scroll().rounded(14).border_1().border_color(t.border)
    .children(motion.rows(`tray-${p.id}`, rows.map(([id, make]) => [id, n => div().w_full().when(n > 0, el => el.border_t(1).border_color(t.border)).child(make())]))), 8);
}
function tasks(t, p, plan, key, working, act, motion) {
  const done = plan.filter(x => x.st === "done").length, now = plan.find(x => x.st === "now") ?? plan.find(x => x.st === "todo"), open = p.open.has("plan");
  return v_flex().w_full().child(row(t, "kit-plan").cursor_pointer().hover(s => s.bg(t.hover)).rounded(13).on_click((_e, cx) => { act.flip("plan"); cx.notify(); })
    .child(icon("list", 14).text_color(t.muted)).child(div().flex_none().child(T`Tasks ${done} of ${plan.length}`))
    .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(open ? "" : only(now?.text)))
    .children(working ? [] : [iconButton(t, "kit-plan-hide", "x", T("Hide"), (_e, cx) => { p.unplan = key; cx.notify(); }, 12)])
    .child(icon(open ? "chevron-down" : "chevron-right", 12).text_color(t.dim).mr(4)))
    .children([motion.turned(`plan-rows-${p.id}`, open, () => v_flex().w_full().px(13).pb(10).gap(1).children(plan.map((x, n) => h_flex().w_full().py(3).gap(9).items_start().text_color(x.st === "now" ? t.foreground : x.st === "done" ? t.dim : t.muted)
      .child(h_flex().size(14).mt(3).flex_none().items_center().justify_center().children([x.st === "done" ? icon("check", 12).text_color(tone(t, "done")) : x.st === "now" && working ? spin(t, 12) : div().size(8).rounded(4).border_1().border_color(x.st === "now" ? tone(t, "working") : t.dim)]))
      .child(div().flex_1().min_w(0).line_height("20px").child(x.text)))))].filter(Boolean));
}
/** What goes on in the background: a pill with the numbers over the field, and from it a list, sub-agents apart from commands. */
export function going(t, p, act, motion, menus, width) {
  const all = (p.state?.jobs ?? []).filter(j => j.back);
  return motion.slot(`jobs-${p.id}`, all.length && all, all => {
    const agents = all.filter(j => j.kind === "agent"), rest = all.filter(j => j.kind !== "agent"), both = agents.length > 0 && rest.length > 0, on = menus.now === "jobs";
    const part = (name, l) => l.length ? [...(both ? [div().flex_none().px(10).pt(6).pb(3).text_size(12).text_color(t.dim).child(name)] : []), ...l.map(j => job(t, p, j, act, motion))] : [];
    return h_flex().w_full().justify_center().child(menus.menu(t, "jobs", [spin(t, 12, "waiting"), behind(all), icon(on ? "chevron-down" : "chevron-up", 11).text_color(t.dim)], {
      look: el => el.h(26).px(11).gap(8).rounded(13).border_1().border_color(t.border).when(!on, el => el.bg(t.raised)), about: T("What goes on in the background"), width: Math.min(width, 560), anchor: "bottom_center", opened: () => { p.peek = null; },
      items: () => [...part(T("Subagents"), agents), ...(both ? [line(t)] : []), ...part(T("Commands"), rest)],
    }));
  }, 8);
}
function job(t, p, j, act, motion) {
  const peek = p.peek?.id === j.id ? p.peek : null, shell = j.kind === "shell";
  return v_flex().w_full().flex_none().child(row(t, `kit-job-${j.id}`).pl(10).pr(5).rounded(8).cursor_pointer().hover(s => s.bg(t.hover)).when(!shell, el => el.tooltip(T("Show its steps in the chat"))).on_click((_e, cx) => { if (shell) act.peek(cx, j); else act.show(cx, j); cx.notify(); })
    .child(spin(t, 13, "waiting")).child(div().min_w(0).truncate().child(only(j.title) || (shell ? T("Command") : T("Subagent")))).child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.dim).child(shell ? "" : only(j.now)))
    .child(dim(t, ago(Date.now() - j.since))).child(iconButton(t, `kit-job-stop-${j.id}`, "stop", shell ? T("Stop the command") : T("Stop the subagent"), (_e, cx) => act.stop(cx, j), 12))
    .child(icon(!shell ? "arrow-up" : peek ? "chevron-down" : "chevron-right", 12).text_color(t.dim).mr(4)))
    .children([motion.slot(`peek-${j.id}`, peek, peek => div().mx(10).mb(9).font_family(codeFont().family).text_size(12).line_height("18px").text_color(t.muted).child(peek.text ? peek.text.trimEnd().split("\n").slice(-TAIL).join("\n") : p.agent === "codex" ? T("Codex gives the output when the command ends") : peek.text === "" ? T("No output yet") : T("Reading…")))].filter(Boolean));
}
/** `to`: the agent it waits for, when that isn't the one at work. */
const waiting = (t, q, n, act, to, l = letter(q.text)) => row(t, `kit-queue-${q.id}`)
  .child(icon("clock", 13).text_color(t.dim)).child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(`${n ? T("Then") : T("Up next")}${to ? T` for ${to}` : ""}: ${l ? `${l.says.toLowerCase()} ${T`“${only(l.title)}”`} – ${opening(l.text)}` : only(q.text) || T`files, ${q.files.length}`}`))
  .child(iconButton(t, `kit-queue-now-${q.id}`, "arrow-up", to ? T("Send now: the current work stops") : n ? T("Send now") : tip(T("Send now"), "now"), (_e, cx) => act.now(cx, q), 14))
  .children(l ? [] : [iconButton(t, `kit-queue-edit-${q.id}`, "square-pen", T("Edit"), (_e, cx) => act.edit(cx, q), 13)])
  .child(iconButton(t, `kit-queue-drop-${q.id}`, "x", T("Remove"), (_e, cx) => act.drop(cx, q), 12));

/** An error, in words a person can act on. `act`: { again, terminal, swap }: again with the same agent, or with the other one, { name, run } */
export function trouble(t, p, i, last, act) {
  const idle = p.state?.status === "idle", back = i.until ? new Date(i.until) : null, two = n => String(n).padStart(2, "0"), clock = back && `${two(back.getHours())}:${two(back.getMinutes())}`;
  const when = back && i.until > Date.now() ? ` ${back.toDateString() === new Date().toDateString() ? T`It resets at ${clock}.` : T`It resets on ${day(back)} at ${clock}.`}` : "";
  const button = (id, label, run) => h_flex().id(id).h(27).px(11).flex_none().items_center().rounded(8).bg(t.hover).cursor_pointer().text_size(12.5).hover(s => s.bg(t.selected)).on_click((_e, cx) => { run(cx); cx.notify(); }).child(label);
  return h_flex().w_full().pl(13).pr(8).py(7).gap(10).items_center().rounded(11).border_1().border_color(t.border).font_family(face())
    .child(mark(t, "failed")).child(div().flex_1().min_w(0).py(4).line_height("19px").child(`${i.text}${when && !/[.!?]$/.test(i.text) ? "." : ""}${when}`))
    .children(!last || !idle ? [] : [...(i.why === "limit" ? [iconButton(t, "kit-limit-handoff", "handoff", T("Continue in a new session"), () => act.handoff())] : []), ...(act.swap ? [button("kit-swap", T`Continue with ${act.swap.name}`, act.swap.run)] : []), i.why === "login" ? button("kit-login", T("Log in"), act.terminal) : button("kit-again", act.fresh ? T("Try again") : T("Continue"), act.again)]);
}
