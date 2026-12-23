// What an agent has going besides its words: sub-agents, commands in the background, a task list, waiting messages.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { codeFont } from "./panel.js";
import { FACE, prose } from "./prose.js";
import { ago, left, stage } from "./talk.js";
import { icon, iconButton } from "./ui.js";

const KIDS = 40, TAIL = 14;
const spin = (t, size = 13) => icon("spinner", size).text_color(t.working).spin(900);
const dim = (t, s) => div().flex_none().text_size(12).text_color(t.dim).child(s);

/** A sub-agent: what it does now, and unfolded its task, steps and report. `job`: it can be stopped. */
export function agentRow(t, p, i, { open, width, flip, stop, go, glyphs }) {
  const x = i.tool, run = x.st === "run", job = p.state?.jobs?.find(j => j.item === i.id), kids = x.kids ?? [];
  const now = run ? job?.now ?? x.now ?? "Начинает" : x.st === "error" ? "Ошибка" : x.st === "stopped" ? "Остановлен" : (x.out ?? "").split("\n").find(l => l.trim())?.replace(/[#*`]/g, "").trim() ?? "";
  const steps = x.steps ?? 0, time = run ? ago(Date.now() - i.ts) : i.end > i.ts ? ago(i.end - i.ts) : null;
  const small = `kit-task-${i.id}`, whole = p.open.has(small), l = kids.slice(-KIDS);
  return v_flex().w_full().rounded(11).border_1().border_color(t.border).children([
    h_flex().id(`kit-agent-${i.id}`).w_full().h(36).pl(11).pr(7).gap(9).items_center().rounded(10).cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => { flip(i.id); cx.notify(); })
      .child(run ? spin(t) : icon("agent", 14).text_color(x.st === "error" ? t.blocked : t.muted))
      .child(div().flex_none().max_w(Math.round(width * 0.5)).truncate().child(x.title.replace(/^Субагент: /, "")))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(x.st === "error" ? t.blocked : t.dim).child(now))
      .children([steps > 0 && dim(t, `${steps}\u00a0шаг${stage(steps)}`), time && dim(t, time)].filter(Boolean))
      .children(run && job ? [iconButton(t, `kit-agent-stop-${i.id}`, "stop", "Остановить субагента", (_e, cx) => stop(cx, job), 12)] : [])
      .child(icon(open ? "chevron-down" : "chevron-right", 12).text_color(t.dim)),
    open && v_flex().w_full().px(12).pt(9).pb(12).gap(9).border_t(1).border_color(t.border).children([
      x.detail && v_flex().w_full().gap(4)
        .child(h_flex().id(small).gap(5).self_start().items_center().cursor_pointer().text_size(12.5).text_color(t.dim).hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { flip(small); cx.notify(); }).child("Задание").child(icon(whole ? "chevron-down" : "chevron-right", 11)))
        .children(whole ? [prose(t, `${small}-text`, x.detail, go, width - 26).text_size(13).line_height("20px").text_color(t.muted)] : []),
      steps > 0 && l.length > 0 && v_flex().w_full().gap(1).children([
        steps > l.length && dim(t, `Показаны последние ${l.length}`),
        ...l.map(k => k.icon === "say" ? div().w_full().py(3).text_size(12.5).line_height("18px").text_color(t.muted).child(k.title)
          : h_flex().id(`kit-kid-${i.id}-${k.id}`).w_full().h(24).gap(8).items_center().text_size(12.5).text_color(t.muted).when(Boolean(k.path), el => el.cursor_pointer().hover(s => s.text_color(t.foreground)).on_click(() => go(k.path)))
            .child(k.st === "run" && run ? spin(t, 12) : icon(glyphs[k.icon] ?? "tool", 12).text_color(t.dim)).child(div().min_w(0).truncate().child(k.title)).children(k.st === "error" ? [div().flex_none().text_size(12).text_color(t.blocked).child("ошибка")] : [])),
      ].filter(Boolean)),
      !run && x.out && prose(t, `kit-report-${i.id}`, x.out, go, width - 26),
      !x.detail && !l.length && !x.out && dim(t, run ? "Ещё ничего не сделал" : "Без отчёта"),
    ].filter(Boolean)),
  ].filter(Boolean));
}

/** What holds or goes on after the last words, with the time it takes. */
export function status(t, p, x) {
  const d = p.state?.doing, wait = d?.until ? left(d.until - Date.now()) : null, tail = x.rest.at(-1), busy = tail?.tool?.st === "run";
  const text = d?.k === "retry" ? `${d.n ? d.why : "Нет связи"}. ${d.n ? `Попытка ${d.n} из ${d.max}` : "Пробую снова"}${wait ? ` через ${wait}` : ""}`
    : d?.k === "compact" ? "Сжимает контекст" : tail?.kind === "think" ? "Думает" : "Работает";
  const since = x.user?.ts ? Date.now() - x.user.ts : 0;
  return h_flex().id("kit-status").h(22).gap(8).items_center().text_color(d?.k === "retry" ? t.blocked : t.dim).when(Boolean(d?.why), el => el.tooltip(d.why))
    .children(busy ? [] : [icon("spinner", 13).spin(900)]).child(div().min_w(0).truncate().child(text)).children(since > 2000 && d?.k !== "retry" ? [dim(t, ago(since))] : []);
}

const row = (t, id) => h_flex().id(id).w_full().h(34).pl(13).pr(7).gap(9).items_center().text_size(13);
/** One quiet card over the field. Nothing to show: no card. `do`: { flip, peek, stop, now, edit, drop, hide } */
export function tray(t, p, act) {
  const s = p.state ?? {}, working = s.status && s.status !== "idle", key = JSON.stringify((s.plan ?? []).map(x => x.text));
  const plan = (s.plan ?? []).length && p.unplan !== key && (working || s.plan.some(x => x.st !== "done")) ? s.plan : null, jobs = (s.jobs ?? []).filter(j => j.back), queue = s.queue ?? [];
  const rows = [plan && tasks(t, p, plan, key, working, act), ...jobs.map(j => job(t, p, j, act)), ...queue.map((q, n) => waiting(t, q, n, act))].filter(Boolean);
  if (!rows.length) return null;
  return v_flex().id("kit-tray").w_full().max_h(330).overflow_y_scroll().rounded(14).border_1().border_color(t.border).children(rows.map((r, n) => div().w_full().flex_none().when(n > 0, el => el.border_t(1).border_color(t.border)).child(r)));
}
function tasks(t, p, plan, key, working, act) {
  const done = plan.filter(x => x.st === "done").length, now = plan.find(x => x.st === "now") ?? plan.find(x => x.st === "todo"), open = p.open.has("plan");
  return v_flex().w_full().child(row(t, "kit-plan").cursor_pointer().hover(s => s.bg(t.hover)).rounded(13).on_click((_e, cx) => { act.flip("plan"); cx.notify(); })
    .child(icon("list", 14).text_color(t.muted)).child(div().flex_none().child(`Задачи ${done} из ${plan.length}`))
    .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(open ? "" : now?.text ?? ""))
    .children(working ? [] : [iconButton(t, "kit-plan-hide", "x", "Скрыть", (_e, cx) => { p.unplan = key; cx.notify(); }, 12)])
    .child(icon(open ? "chevron-down" : "chevron-right", 12).text_color(t.dim).mr(4)))
    .children(open ? [v_flex().w_full().px(13).pb(10).gap(1).children(plan.map((x, n) => h_flex().w_full().py(3).gap(9).items_start().text_color(x.st === "now" ? t.foreground : x.st === "done" ? t.dim : t.muted)
      .child(h_flex().size(14).mt(3).flex_none().items_center().justify_center().children([x.st === "done" ? icon("check", 12).text_color(t.done) : x.st === "now" && working ? spin(t, 12) : div().size(8).rounded(4).border_1().border_color(x.st === "now" ? t.working : t.dim)]))
      .child(div().flex_1().min_w(0).line_height("20px").child(x.text))))] : []);
}
function job(t, p, j, act) {
  const peek = p.peek?.id === j.id ? p.peek : null, shell = j.kind === "shell";
  return v_flex().w_full().child(row(t, `kit-job-${j.id}`).cursor_pointer().hover(s => s.bg(t.hover)).rounded(13).on_click((_e, cx) => { if (shell) act.peek(cx, j); else act.show(cx, j); cx.notify(); })
    .child(spin(t, 13)).child(div().min_w(0).truncate().child(j.title || (shell ? "Команда" : "Субагент"))).child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.dim).child(shell ? "" : j.now ?? ""))
    .child(dim(t, ago(Date.now() - j.since))).child(iconButton(t, `kit-job-stop-${j.id}`, "stop", shell ? "Остановить команду" : "Остановить субагента", (_e, cx) => act.stop(cx, j), 12))
    .children(shell ? [icon(peek ? "chevron-down" : "chevron-right", 12).text_color(t.dim).mr(4)] : []))
    .children(peek ? [div().mx(13).mb(11).font_family(codeFont().family).text_size(12).line_height("18px").text_color(t.muted).child(peek.text ? peek.text.trimEnd().split("\n").slice(-TAIL).join("\n") : p.agent === "codex" ? "Codex отдаст вывод, когда команда закончится" : peek.text === "" ? "Пока ничего не вывела" : "Читаю…")] : []);
}
const waiting = (t, q, n, act) => row(t, `kit-queue-${q.id}`)
  .child(icon("clock", 13).text_color(t.dim)).child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(`${n ? "Затем" : "Дальше"}: ${q.text.split("\n")[0] || `файлы, ${q.files.length}`}`))
  .child(iconButton(t, `kit-queue-now-${q.id}`, "arrow-up", "Отправить сейчас", (_e, cx) => act.now(cx, q), 14))
  .child(iconButton(t, `kit-queue-edit-${q.id}`, "square-pen", "Изменить", (_e, cx) => act.edit(cx, q), 13))
  .child(iconButton(t, `kit-queue-drop-${q.id}`, "x", "Убрать", (_e, cx) => act.drop(cx, q), 12));

/** An error, in words a person can act on. `act`: { again, terminal } */
export function trouble(t, p, i, last, act) {
  const idle = p.state?.status === "idle", back = i.until ? new Date(i.until) : null, two = n => String(n).padStart(2, "0");
  const when = back && i.until > Date.now() ? ` Вернётся ${back.toDateString() === new Date().toDateString() ? "" : `${two(back.getDate())}.${two(back.getMonth() + 1)} `}в ${two(back.getHours())}:${two(back.getMinutes())}.` : "";
  const button = (id, label, run) => h_flex().id(id).h(27).px(11).flex_none().items_center().rounded(8).bg(t.hover).cursor_pointer().text_size(12.5).hover(s => s.bg(t.selected)).on_click((_e, cx) => { run(cx); cx.notify(); }).child(label);
  return h_flex().w_full().pl(13).pr(8).py(7).gap(10).items_center().rounded(11).border_1().border_color(t.border).font_family(FACE)
    .child(div().size(7).flex_none().rounded(4).bg(t.blocked)).child(div().flex_1().min_w(0).py(4).line_height("19px").child(`${i.text}${when && !/[.!?]$/.test(i.text) ? "." : ""}${when}`))
    .children(!last || !idle ? [] : i.why === "login" ? [button("kit-login", "Открыть терминал", act.terminal)] : [button("kit-again", act.fresh ? "Повторить" : "Продолжить", act.again)]);
}
