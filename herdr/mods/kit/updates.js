import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { checking, exec, notify, shared, setShared } from "herdr";
import { BIN } from "./engine.js";
import { T } from "./lang.js";
import { openUpdates, dismiss } from "./store.js";

const short = id => (id || "").replace(/-([0-9a-f]{40})$/i, (_, sha) => " · " + sha.slice(0, 8));
function message(raw) {
  if (raw.includes("no published build")) return T("No build has been published for this channel yet.");
  if (raw.includes("agents busy")) return T("Agents are working. Choose When idle or try again later.");
  if (raw.includes('start "gh"')) return T("Install GitHub CLI and run gh auth login in the engine environment.");
  if (raw.includes("another update in progress")) return T("An update is already running. Try again shortly.");
  return raw;
}
const badge = "kit.update.available";
async function request(args) {
  const r = await exec(BIN, ["update", ...args], { timeout: 360000 });
  if (r.code !== 0) throw new Error(message(r.stderr.trim()) || T("Update failed"));
  const s = JSON.parse(r.stdout);
  const visible = Boolean(s.available && s.skip !== s.available.id && (s.later || 0) * 1000 <= Date.now());
  if (shared(badge) !== visible) setShared(badge, visible);
  return s;
}

// One short-lived CLI process per tick. The engine serializes checks across windows.
export function watchUpdates(cx, delay = 12000) {
  cx.timer.after(delay, cx => cx.spawn(async cx => {
    try {
      const s = await request(["poll"]);
      if (s.scheduled) notify(s.scheduled.ok ? { title: T("Kit updated"), level: "success" }
        : { title: T("Update failed"), body: s.scheduled.error, level: "error" });
      if (s.alert) notify({ title: T("Herdr Kit update available"), body: short(s.available.tag) + " · " + T("Open the arrow beside Settings"), level: "info", timeout: 12000 });
    } catch { /* Offline: a manual check shows the diagnostic. */ }
    watchUpdates(cx, 900000);
  }));
}

export function updateButton(t) {
  return h_flex().id("kit-updates").h(24).px(6).rounded(6).items_center().cursor_pointer()
    .text_color(shared(badge) ? t.accent : t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
    .tooltip(T("Kit updates")).on_click(openUpdates).child(shared(badge) ? "↑ ●" : "↑");
}

export class Updates {
  constructor(cx) {
    this.repo = InputState.new({ placeholder: "owner/repo" });
    this.branch = InputState.new({ placeholder: "main" });
    if (!checking()) this.send(cx, "status");
  }
  send(cx, ...args) {
    if (this.busy) return;
    this.busy = args[0];
    this.error = this.confirm = null;
    cx.spawn(async cx => {
      try {
        if (args[0] === "install") {
          await request(["download"]);
          this.busy = "installing";
          cx.notify();
        }
        this.s = await request(args);
        if (args[0] === "status") {
          this.repo.set_value(this.s.repo || "");
          this.branch.set_value(this.s.branch || "main");
          this.custom = this.s.channel === "custom";
        }
        if (["install", "rollback"].includes(args[0])) notify({ title: T("Kit updated"), level: "success" });
      } catch (e) { this.error = e.message; }
      this.busy = null;
      cx.notify();
    });
  }
  render(t) {
    const s = this.s ?? {}, a = s.available;
    const button = (id, label, fn, on = false) => h_flex().id("upd-" + id).h(28).px(9).flex_none().items_center().rounded(7)
      .bg(on ? t.selected : t.surface).text_color(on ? t.accent : t.foreground)
      .when(id === "install", el => el.bg(t.accent).text_color(t.accent_foreground))
      .when(!this.busy, el => el.cursor_pointer().hover(x => id === "install" ? x.bg(t.accent).text_color(t.accent_foreground) : x.bg(t.hover).text_color(t.foreground)).on_click((_, cx) => { fn(cx); cx.notify(); })).child(label);
    const row = (...kids) => h_flex().w_full().flex_none().gap(5).items_center().children(kids.filter(Boolean));
    const set = (cx, k, v) => this.send(cx, "set", k, String(v));
    const channels = [["release", T("Releases")], ["preview", T("Pre-releases")], ["main", "main"], ["custom", T("Custom")], ["off", T("Manual")]];
    const stamp = time => {
      const d = new Date(time * 1000), pad = n => String(n).padStart(2, "0");
      return pad(d.getDate()) + "." + pad(d.getMonth() + 1) + "." + d.getFullYear() + "  " + pad(d.getHours()) + ":" + pad(d.getMinutes());
    };
    const action = (id, label) => button(id, this.confirm === id ? T("Confirm") : label, cx => {
      if (this.confirm !== id) { this.confirm = id; return; }
      this.send(cx, id, ...(id === "install" || id === "queue" ? [a.id] : []));
    }, true);
    return v_flex().size_full().p(18).gap(12).bg(t.popover).text_color(t.foreground).text_size(13).children([
      row(div().font_semibold().text_size(16).child(T("Kit updates")), div().flex_1().truncate().text_color(t.muted).child(short(s.installed)), div().id("upd-close").cursor_pointer().on_click(dismiss).child("×")),
      row(...channels.map(([k, label]) => button(k, label, cx => { this.custom = k === "custom"; if (!this.custom) set(cx,"channel",k); }, this.custom ? k === "custom" : s.channel === k))),
      this.custom && row(Input.new(this.repo).h(28).flex_1(), Input.new(this.branch).h(28).w(130), button("save", T("Trust source"), cx => this.send(cx,"set","channel","custom",this.repo.value().trim(),this.branch.value().trim()))),
      row(div().child(T("Check every")), ...[1,6,12,24].map(h => button("h"+h, String(h)+T(" h"), cx => set(cx,"hours",h), s.hours === h))),
      row(button("notify", (s.notify ? "✓ " : "○ ") + T("Show notifications"), cx => set(cx,"notify",!s.notify),s.notify),
          button("prefetch", (s.prefetch ? "✓ " : "○ ") + T("Download in background"), cx => set(cx,"prefetch",!s.prefetch),s.prefetch)),
      row(button("check",T("Check now"),cx => this.send(cx,"check"),true), div().text_color(t.muted).child(this.busy ? (this.busy === "install" ? T("Downloading package…") : this.busy === "installing" ? T("Verifying and installing…") : T("Working…")) : s.checked ? T("Last checked") + "  " + stamp(s.checked) : "")),
      v_flex().id("upd-notes").flex_1().min_h(0).gap(7).overflow_y_scroll().children([
        this.error && div().text_color(this.error === T("No build has been published for this channel yet.") ? t.muted : t.blocked).child(this.error),
        a ? div().font_semibold().text_color(t.accent).tooltip(a.id).child(short(a.id)) : s.checked && div().child(T("Kit is up to date")),
        a && div().w_full().child(a.notes),
        ...(s.history || []).map(h => div().text_color(t.muted).child(stamp(h.at) + " · " + short(h.id))),
      ].filter(Boolean)),
      s.pending ? row(button("cancel",T("Cancel scheduled update"),cx => this.send(cx,"cancel")),div().truncate().child(short(s.pending.tag))) :
      row(a && action("install",T("Install update")), a && action("queue",T("When idle")), a && button("later",T("In 24 hours"),cx => this.send(cx,"later")), a && button("skip",T("Skip build"),cx => this.send(cx,"skip"))),
      s.backup && row(action("rollback",T("Roll back"))),
    ].filter(Boolean));
  }
}
