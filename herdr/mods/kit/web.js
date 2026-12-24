// A page of the web in the panel: where it is, the way back and forward, and the page itself, alive.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { checking, nextCommand, window } from "herdr";
import { Engine } from "./engine.js";
import { Live, outside } from "./live.js";
import { dark } from "./plot.js";
import { measured } from "./size.js";
import * as store from "./store.js";
import { plain, typed } from "./talk.js";
import { iconButton } from "./ui.js";

const HEAD = 42;

export class Web {
  constructor(cx) {
    this.engine = new Engine(cx, [], (topic, d) => topic === this.live.topic && this.live.hear(d));
    this.live = new Live(cx, this.engine, "page", { told: s => this.told(s) });
    this.asks = store.pages.reader();
    this.address = InputState.new({ placeholder: "Адрес или запрос" });
    this.address.on("submit", (_e, cx) => { const said = this.address.value(), url = typed(said); if (/^(?:file:|\/)/i.test(said.trim())) store.openLink(said); else if (url) { store.openPage(url); this.live.focus.focus(); } cx.notify(); });
    this.address.on("focus", () => { this.typing = true; });
    this.address.on("blur", (_e, cx) => { this.typing = false; this.said = null; cx.notify(); });
    if (checking()) return;
    cx.timer.every(300, cx => {
      const on = store.panelShown() === "web" && window()?.visible !== false;
      if (!on) this.live.hide(); else if (!this.live.on && store.page()) cx.notify();
    });
    cx.spawn(async cx => { for (;;) if (await nextCommand() === "close" && store.panelShown() === "web" && !store.inChat() && !store.covered()) { this.close(); cx.notify(); } });
  }
  told(s) { if (s?.url && store.page()) store.setPage({ url: s.url, title: s.title }); }
  close() { this.live.close(); store.setPage(null); this.want = null; if (store.panelShown() === "web") store.hidePanel(); store.backToThread(); }
  /** The field follows the page, unless the person writes in it. */
  follow(url) { if (url === this.said || this.typing) return; this.said = url; this.address.set_value(plain(url)); }

  render(t, cx) {
    const page = store.page(), ask = this.asks(), s = this.live.state, w = this.w ?? 0, h = (this.h ?? 0) - HEAD;
    // One that has to be brought back comes back where it was, not where it began.
    if (ask || page && !this.live.asked) this.want = { url: (ask ?? page).url, at: ask ? Date.now() : this.want?.at ?? 0 };
    if (this.want && page && store.panelShown() === "web") this.live.show(this.want.url, this.want.at, w, h, dark(t));
    const url = s?.url ?? page?.url ?? "";
    if (url !== this.said && !this.typing) cx.spawn(async cx => { await cx.sleep(1); this.follow(url); cx.notify(); });
    const go = (id, glyph, label, on, what) => iconButton(t, id, glyph, label, () => { if (on) this.live.act(what); }, 15).when(!on, el => el.opacity(0.35));
    return measured(v_flex().id("kit-web").size_full().min_h(0).text_size(13).text_color(t.foreground), (s, cx) => { const w = Math.floor(s.w), h = Math.floor(s.h); if (w !== this.w || h !== this.h) { this.w = w; this.h = h; cx.notify(); } })
      .child(h_flex().h(HEAD).flex_none().px(8).gap(2).items_center()
        .child(go("kit-web-back", "chevron-left", "Назад", Boolean(s?.back), "back"))
        .child(go("kit-web-forward", "chevron-right", "Вперёд", Boolean(s?.forward), "forward"))
        .child(s?.loading ? iconButton(t, "kit-web-stop", "x", "Остановить", () => this.live.act("stop"), 15) : go("kit-web-again", "reload", "Загрузить заново", Boolean(s), "reload"))
        .child(h_flex().flex_1().min_w(0).h(28).mx(4).px(10).items_center().rounded(8).bg(t.hover).child(Input.new(this.address).flex_1().h(24).text_size(12.5)))
        .child(iconButton(t, "kit-web-out", "open", "Открыть в браузере", () => outside(url)))
        .child(iconButton(t, "kit-web-close", "x", "Закрыть страницу", () => this.close(), 15)))
      .child(w && h > 0 ? this.live.render(t, w, h, { url }) : div().flex_1());
  }
}
