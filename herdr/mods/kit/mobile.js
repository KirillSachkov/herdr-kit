import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { checking, exec, window } from "herdr";
import { BIN } from "./engine.js";
import { T } from "./lang.js";
import { dismiss } from "./store.js";
import { icon, iconButton, copyButton } from "./ui.js";
import { columns } from "./plot.js";
import { modules, remaining, nextStep, created } from "./pairing.js";

async function request(op, ...args) {
  const r = await exec(BIN, ["mobile", op, ...args], { timeout: 10000 });
  if (r.code !== 0) throw new Error(r.stderr.trim().replace(/^Error: /, "") || T("Could not check mobile access"));
  return JSON.parse(r.stdout);
}

export class Mobile {
  constructor(cx) {
    this.host = InputState.new({ placeholder: "ssh-host" });
    this.origin = InputState.new({ placeholder: "https://shop.example" });
    this.name = InputState.new({ placeholder: T("Computer name") });
    if (!checking()) this.run(cx, "open");
  }
  flush() { this.closed = true; this.qr = null; }
  later(cx) {
    const s = this.state;
    const generation = this.epoch;
    if (this.closed || !s?.enabled) return;
    cx.timer.after(s.offer || !s.online || this.fast ? 1000 : 4000, cx => {
      if (this.closed || this.epoch !== generation) return;
      if (window()?.visible === false) this.later(cx);
      else this.run(cx, "status");
    });
  }
  run(cx, op, ...args) {
    if (this.busy || this.closed) return;
    const poll = op === "status";
    const generation = this.epoch = (this.epoch || 0) + 1;
    this.busy = !poll;
    if (!poll) { this.error = this.confirm = null; cx.notify(); }
    cx.spawn(async cx => {
      try {
        let s = await request(op === "open" ? "status" : op, ...args);
        if (this.closed || generation !== this.epoch) return;
        if (op === "configure") { s = await request("on"); op = "on"; }
        const next = nextStep(s, op, s.rows ? s.offer.id : this.qr?.id);
        if (next) s = await request(next);
        if (this.closed || generation !== this.epoch) return;
        const { rows, code, ...state } = s;
        const changed = !poll || this.error || state.offer || JSON.stringify(this.state) !== JSON.stringify(state);
        this.fast = op === "approve" || !this.state?.online && state.online;
        this.state = state;
        if (rows && state.offer && !state.pending) {
          const { size, runs, pixels } = modules(rows);
          this.qr = { id: state.offer.id, draw: columns(runs, size, size), pixels, code: code.match(/.{4}/g).join(" ") };
        } else if (this.qr?.id !== state.offer?.id || state.pending) this.qr = null;
        this.error = null;
        if (changed) cx.notify();
      } catch (e) {
        if (this.closed || generation !== this.epoch) return;
        this.error = e.message;
        this.qr = null;
        cx.notify();
      }
      this.busy = false;
      this.later(cx);
    });
  }
  render(t) {
    const s = this.state ?? {}, invite = s.offer, pending = s.pending;
    const row = (...kids) => h_flex().w_full().flex_none().items_center().gap(8).children(kids.filter(Boolean));
    const gap = () => div().flex_1();
    const muted = text => div().text_color(t.muted).flex_none().child(text);
    const button = (id, label, action, primary = false, danger = false) => h_flex().id("phone-" + id).h(32).px(12).rounded(8).flex_none().items_center().justify_center()
      .bg(primary ? t.accent : t.surface).text_color(primary ? t.accent_foreground : danger ? t.blocked : t.foreground)
      .when(!this.busy, el => el.cursor_pointer().hover(x => primary ? x.opacity(0.86) : x.bg(t.hover)).on_click((_, cx) => { action(cx); cx.notify(); }))
      .child(label);
    const action = (op, label, primary = false, ...args) => button(op, label, cx => this.run(cx, op, ...args), primary);
    const center = (...kids) => v_flex().w_full().flex_none().items_center().gap(10).children(kids.filter(Boolean));
    const cancel = () => action("cancel", T("Cancel"), false, invite.id);
    const status = !s.enabled ? T("Mobile access is off") : s.online ? T("Online") : s.error ? T("Reconnecting…") : T("Connecting…");
    const toggle = h_flex().id("phone-access").w(36).h(21).p(3).flex_none().rounded(11).items_center().bg(s.enabled ? t.accent : t.muted)
      .when(s.enabled, e => e.justify_end()).when(!this.busy, e => e.cursor_pointer().hover(x => x.opacity(0.86))
        .on_click((_, cx) => this.run(cx, s.enabled ? "off" : "on")))
      .accessibility_label(s.enabled ? T("Turn off mobile access") : T("Turn on mobile access"))
      .tooltip(s.enabled ? T("Turn off mobile access") : T("Turn on mobile access"))
      .child(div().size(15).rounded(8).bg(s.enabled ? t.accent_foreground : t.popover));
    const label = name => name === "Browser" ? T("Web browser") : name;
    const devices = (s.devices || []).map(d => row(
      icon("phone", 17).text_color(d.connected ? t.accent : t.muted),
      v_flex().flex_1().gap(2).child(div().font_semibold().child(label(d.name)))
        .child(muted((d.connected ? T("Online") : T("Offline")) + " · " + created(d.created)).text_size(12)),
      this.confirm === d.id && button("keep", T("Cancel"), () => { this.confirm = null; }),
      button(d.id, this.confirm === d.id ? T("Confirm") : T("Revoke"), cx => {
        if (this.confirm === d.id) this.run(cx, "revoke", d.id);
        else this.confirm = d.id;
      }, false, this.confirm === d.id)
    ));
    const field = input => div().w_full().rounded(7).border_1().border_color(t.border).px(8).child(Input.new(input).h(32).w_full());
    const address = () => row(gap(), muted(s.origin).text_size(12).truncate().max_w(322), copyButton(t, "phone-url", T("Copy address"), s.origin), gap());
    const main = () => {
      if (!this.state) return this.error ? action("open", T("Try again")) : muted(T("Connecting…"));
      if (!s.configured) return v_flex().gap(10).children([
        div().font_semibold().child(T("Connect your server")),
        muted(T("Use your own Herdr Kit relay. Set up SSH and Node.js 22.18 or newer on this computer first.")),
        div().child(T("SSH host")), field(this.host),
        div().child(T("HTTPS address")), field(this.origin),
        div().child(T("Computer name")), field(this.name),
        row(button("configure", T("Save and connect"), cx => this.run(cx, "configure", this.host.value(), this.origin.value(), this.name.value()), true))
      ]);
      if (!s.enabled) return muted(T("Turn access on to reconnect paired phones. Your computer needs to be awake."));
      if (s.error === "runtime") return muted(T("The connector could not start. Check Node.js and turn mobile access off and on."));
      if (!s.online) return muted(s.error ? T("Check the SSH connection and the relay. Herdr Kit will keep trying.") : T("Waiting for the server…"));
      if (pending) return center(
        div().mt(18).font_semibold().text_size(16).child(label(pending.name)),
        div().text_size(34).font_semibold().text_color(t.accent).child(pending.pin.slice(0,3) + " " + pending.pin.slice(3)),
        muted(T("Approve only if this number matches the one on your phone. The phone can read chats, send messages and change agent permissions.")).text_center(),
        row(gap(), action("cancel", T("Decline"), false, invite.id), action("approve", T("Approve"), true, pending.id), gap())
      );
      if (invite) {
        const qr = this.qr;
        if (!invite.ready || !qr) return muted(T("Preparing a QR code…"));
        return center(
          div().font_semibold().child(T("Scan with your phone camera")),
          div().relative().size(qr.pixels).flex_none().bg("#ffffff").child(qr.draw("#000000")),
          address(),
          div().font_semibold().text_size(16).child(qr.code),
          row(gap(), muted(remaining(invite.expires, Date.now())), action("pair", T("New code")), cancel(), gap())
        );
      }
      return center(
        !devices.length && muted(T("Scan a QR code and confirm the number here. Your computer needs to be awake.")).text_center(),
        action("pair", T("Pair a phone"), true),
        address(),
        devices.length && muted(T("Open this address on a paired phone or add it to your home screen. Turn access off to disconnect all phones.")).text_center()
      );
    };
    return v_flex().size_full().p(18).gap(14).bg(t.popover).text_color(t.foreground).text_size(13).children([
      row(icon("phone", 18), div().font_semibold().text_size(16).child(T("Mobile access")), gap(), iconButton(t, "phone-close", "x", T("Close"), dismiss)),
      s.configured && row(div().size(7).rounded(4).bg(s.online ? t.accent : t.dim), div().child(status), gap(), muted(s.name).truncate().max_w(155), toggle),
      v_flex().id("phone-body").flex_1().min_h(0).overflow_y_scroll().gap(15).children([
        this.error && div().text_color(t.blocked).child(this.error), main(),
        devices.length && !invite && div().pt(10).border_t(1).border_color(t.border).font_semibold().child(T("Paired phones")),
        ...(!invite ? devices : [])
      ].filter(Boolean))
    ].filter(Boolean));
  }
}
