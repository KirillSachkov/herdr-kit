import * as fs from "fs/promises";
import {View, div, svg, image} from "gpui-kit";
import {h_flex, v_flex, TextareaState, Textarea, ScrollHandle} from "gpui-base";
import {appHome, home, checking, exec, theme, pickFiles, layout, props, run, shared, setShared, window} from "herdr";
import {canSend, request} from "./transport.js";
import {active, badge, bodyOf} from "./presentation.js";
import {pollIn, withStart} from "./poll.js";
import {language, avatar} from "./local.js";
import ru from "./ru.js";

const STATUS = "herdr-dot.badge", READ = "herdr-dot.seen", FOCUS = "herdr-dot.focus";
const shown = () => active(layout()) === "dot-chat";
const T = s => language === "ru" ? ru[s] ?? s : s;
const labels = {
  disconnected: T("Email not connected"), received: T("Reply received"),
  ready: T("Ready to send"), waiting: T("Waiting for a reply"),
  uncertain: T("Check Sent before retrying")
};
const errors = {
  thread: T("Check the Gmail thread"), attachment: T("Only UTF-8 .txt files up to 1 MB"),
  uncertain: labels.uncertain, keychain: T("Refresh the connection in Connect.command"),
  oauth: T("Refresh the connection in Connect.command"), gmail: T("Check the Gmail thread")
};
const actions = (t, id, title, click, active = true) => h_flex().id(id).h(29).px(10)
  .items_center().rounded(8).text_size(13).bg(t.hover).text_color(active ? t.foreground : t.dim)
  .when(active, e => e.cursor_pointer().hover(s => s.bg(t.selected)).on_click((_,cx) => click(cx)))
  .child(title);

export default class DotChat extends View {
  init(_,cx) {
    this.state = {status:"disconnected", items:[]};
    this.pin = props()?.view === "pin";
    this.scroll = ScrollHandle.new();
    this.input = TextareaState.new({placeholder:T("Message your dot")});
    this.input.set_auto_grow(1,5);
    this.input.on("change",(_,cx) => cx.notify());
    this.input.on("submit",(e,cx) => { if (!e.shift) this.run(cx,"send"); });
    if (checking()) return;
    if (!this.pin || !shared(STATUS)) this.run(cx,"status");
    cx.spawn(async cx => {
      while (!this.closed) {
        const delay = pollIn(shared(STATUS),this.pin,shown(),this.checked,Date.now());
        await cx.sleep(delay > 0 ? Math.min(delay,1200) : 500);
        if (this.closed || this.busy) continue;
        const stamp = shared(STATUS), visible = shown();
        if (!stamp || (!this.pin && visible && this.state.items.length !== stamp.total)) {
          if (!this.error) this.run(cx,"status");
        } else if (!this.error && pollIn(stamp,this.pin,visible,this.checked,Date.now()) === 0) {
          this.run(cx,"receive",true);
        } else if (this.pin && stamp.status !== "waiting" && this.error) {
          this.error=null; cx.notify();
        } else if (!this.pin && visible) this.mark();
      }
    });
  }
  mark() {
    const count = badge(this.state).replies;
    if (!this.pin && shown() && window()?.active && count > (shared(READ) ?? 0)) setShared(READ,count);
  }
  close() { this.closed = true; this.scroll.release(); this.input.release(); }
  run(cx, op, automatic=false) {
    const text = this.input.value(), attachment = this.file ?? null;
    if (this.busy || (op === "send" && (this.pin || !shown())) || (op === "send" && !canSend(this.state,text,this.busy))) return;
    if (op !== "status") this.checked = Date.now();
    this.busy = op; this.automatic = automatic; this.error = null; cx.notify();
    cx.spawn(async cx => {
      try {
        const io = {
          folder: appHome()+"/herdr-dot-outbox",
          id: () => Date.now()+"-"+Math.floor(Math.random()*1e9),
          write: (p,s) => fs.writeFile(p,s), remove: p => fs.unlink(p),
          exec: args => exec(home()+"/Library/Application Support/HerdrKitDot/herdr-dot",args,{timeout:75000})
        };
        const next = await request(io,op,{text,attachment,recipient:this.state.recipient});
        const summary = withStart(badge(next),shared(STATUS),Date.now());
        if (JSON.stringify(shared(STATUS)) !== JSON.stringify(summary)) setShared(STATUS,summary);
        if (this.closed) return;
        if (!this.pin && next.items.length !== this.state.items.length && next.items.length)
          this.scroll.scroll_to_item(next.items.length-1);
        this.state = next;
        this.mark();
        if (next.filtered && next.status === "waiting") this.error = errors.thread;
        if (op === "send" && next.status === "waiting") {
          if (this.input.value() === text) this.input.set_value("");
          this.file = null;
        }
      } catch(e) {
        if (e.message === "busy" && op !== "send") {
          if (op === "status") {
            await cx.sleep(1200);
            if (!this.closed) cx.timer.after(150, () => { if (!this.closed) this.run(cx,"status"); });
          }
          return;
        }
        this.error = errors[e.message] ?? T("No connection to the adapter");
        if (op === "send" && !["attachment","message","busy","oauth","keychain"].includes(e.message)) this.state = {...this.state,status:"uncertain"};
      } finally { this.busy = null; if (!this.closed) cx.notify(); }
    });
  }
  attach(cx) {
    if (this.file) {this.file=null; cx.notify(); return;}
    cx.spawn(async cx => {
      try {
        const [p] = await pickFiles({multiple:false}) ?? [];
        if (p?.endsWith(".txt")) {this.file=p; this.error=null;}
        else if (p) this.error=T("Only UTF-8 .txt files up to 1 MB");
      } catch {this.error=T("Only UTF-8 .txt files up to 1 MB");}
      cx.notify();
    });
  }
  pinned(t) {
    const b = shared(STATUS) ?? badge(this.state), waiting = b.status === "waiting";
    const n = Math.max(0,b.replies-(shared(READ) ?? 0)), selected = shown();
    const warning = this.error || ["uncertain","disconnected"].includes(b.status);
    return v_flex().size_full().px(9).py(3).child(
      h_flex().id("dot-pinned").size_full().pl(5).pr(10).gap(7).rounded(8).items_center()
        .when(selected,e=>e.bg(t.selected)).hover(e=>e.bg(t.hover)).cursor_pointer()
        .accessibility_label("Dot").tooltip(this.error ?? labels[b.status] ?? "Dot")
        .on_click(()=>run("kit.personal-dot"))
        .child(avatar ? image("mods/herdr-dot/avatar.png").size(30).rounded(15).flex_none()
          : svg("mods/kit/comment.svg").size(18).flex_none().text_color(t.foreground))
        .child(div().text_size(14).text_color(t.foreground).flex_1().min_w(0).truncate().child("Dot"))
        .when(waiting,e=>e.child(svg("mods/kit/comet.svg").size(13).flex_none().spin(1300).text_color(t.working)))
        .when(waiting || Boolean(warning),e=>e.child(div().text_color(warning ? t.blocked : t.muted).text_size(11)
          .child(waiting ? labels.waiting : T("Check mail"))))
        .when(n>0,e=>e.child(div().rounded(9).px(6).py(1).text_size(11).bg(t.accent).text_color(t.accent_foreground).child(String(n))))
        .child(svg("mods/workspace-chrome/pin.svg").size(13).text_color(t.dim)));
  }
  render(cx) {
    const t=theme(), s=this.state;
    if (this.pin) return this.pinned(t);
    const focus=shared(FOCUS);
    if (!checking() && shown() && (!this.front || focus !== this.focus)) {
      this.focus=focus;
      cx.spawn(async cx=>{ await cx.sleep(60); if (!this.closed && shown()) this.input.focus(); });
    }
    this.front=shown();
    const title=this.error ?? (this.busy==="send" ? T("Sending…") : this.busy && !this.automatic ? T("Checking connection…") : labels[s.status]);
    const row = m => v_flex().w_full().flex_none().p(14).gap(7).rounded(12).when(m.mine,e=>e.bg(t.hover))
      .child(div().text_size(12).text_color(t.muted).child(m.mine ? T("You") : (s.name || "Dot")))
      .child(div().text_size(14).child(bodyOf(m)));
    const feed = v_flex().id("herdr-dot-feed").min_h(0).flex_1().w_full().gap(6)
      .overflow_y_scrollbar().track_scroll(this.scroll).children(s.items.map(row))
      .when(!s.items.length,e=>e.child(div().text_color(t.muted).text_size(13).p(12)
        .child(s.recipient ? T("Send your first message to Dot.") : T("Run Connect.command in the dot folder, then check mail."))));
    return v_flex().size_full().items_center().px(24).py(16).text_color(t.foreground)
      .child(v_flex().size_full().max_w(760).gap(14)
      .child(h_flex().items_center().gap(8).child(div().text_size(13).text_color(t.muted).flex_1().min_w(0).truncate().child([s.recipient,title].filter(Boolean).join(" · ")))
        .child(actions(t,"recheck",T("Check mail"),cx=>this.run(cx,"receive"),!this.busy))
        .child(actions(t,"open",T("Open Dot"),cx=>cx.open_url("https://chatgpt.com/dots"))))
      .child(feed)
      .child(v_flex().w_full().rounded(14).border_1().border_color(t.border).bg(t.raised).p(10).gap(9)
        .child(Textarea.new(this.input).w_full().text_size(14))
        .child(h_flex().gap(6).items_center()
          .child(actions(t,"file",this.file ? "× "+this.file.split("/").pop().slice(-26) : T("Attach .txt"),cx=>this.attach(cx),!this.busy))
          .child(div().flex_1())
          .child(actions(t,"send",svg("mods/kit/arrow-up.svg").size(16),cx=>this.run(cx,"send"),canSend(s,this.input.value(),this.busy))
            .tooltip(T("Send")).accessibility_label(T("Send"))
            .when(canSend(s,this.input.value(),this.busy),e=>e.bg(t.solid).text_color(t.solid_foreground).hover(a=>a.opacity(0.82)))))));
  }
}
