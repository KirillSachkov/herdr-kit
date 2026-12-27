// The foreground stays in normal flow. Only the three tiled strips move.
import { div, svg } from "gpui-kit";
import { checking, layoutOptions, window, settings } from "herdr";

const W = 1024, H = 600, CYCLE = 36000;
const layers = [
  { alpha: "36", drift: 6, period: 12600 },
  { alpha: "53", drift: 12, period: 9300 },
  { alpha: "76", drift: 17, period: 14400 }
];

export class Snow {
  cycle = 0;
  moving = false;
  started = false;

  start(cx) {
    if (this.started || checking()) return;
    this.started = true;
    const cycle = this.cycle;
    cx.spawn(async task => {
      // Mount at the origin first. GPUI animates without per-frame JS.
      await task.sleep(120);
      if (this.cycle !== cycle) return;
      this.moving = true;
      task.notify();
      // After an integral number of tiles the view matches its first frame.
      await task.sleep(CYCLE + 40);
      if (this.cycle !== cycle) return;
      this.reset();
      task.notify();
    });
  }

  reset() {
    this.cycle++;
    this.moving = this.started = false;
  }

  draw(cx, width, height, reduced = false) {
    const field = div().absolute().inset_0().size_full().overflow_hidden();
    if (layoutOptions().snowfall === false) {
      if (this.started) this.reset();
      return field;
    }
    const scale = settings().zoom || 1;
    const w = width || (window()?.width || 1120)/scale;
    const h = height || (window()?.height || 840)/scale;
    const tint = settings().dark ? "#c4e5ff" : "#53708c";
    if (!reduced) this.start(cx);
    for (const [i, layer] of layers.entries()) {
      const travel = (i+1)*H;
      const stage = div().absolute().left(-24).top(-travel-1).w(w+48).h(h+travel+2);
      const strip = div().id("snow-"+i+"-"+this.cycle).absolute()
        .top(this.moving && !reduced ? travel+1 : 1).left(0).w(w+48).h(h+travel);
      if (!reduced) strip.transition("top", {duration:CYCLE,easing:"linear"})
        .loop("left", {from:-layer.drift,to:layer.drift,period:layer.period});
      for (let x=0; x<w+48; x+=W) {
        for (let y=0; y<h+travel; y+=H) {
          strip.child(svg("backgrounds/snow-"+i+".svg").absolute()
            .left(x).top(y).w(W).h(H).text_color(tint+layer.alpha));
        }
      }
      field.child(stage.child(strip));
    }
    return field;
  }
}
