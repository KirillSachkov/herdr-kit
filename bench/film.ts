// Inside the container: reads a film of the window frame by frame and tells what an eye would call a lag, a jump or a blink.
//   bun film.ts name        after `film` of steps.sh; the frames in question land in bench/shots/name.png
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
const name = process.argv[2], file = `/tmp/film/${name}.mkv`, W = 1300, H = 750, B = 10, CW = W / B, CH = H / B;
const at = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "packet=pts_time", "-of", "csv=p=0", file], { maxBuffer: 1 << 26 }).toString().trim().split("\n").map(s => Math.round(parseFloat(s) * 1000)).sort((a, b) => a - b);
const raw = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-fps_mode", "passthrough", "-vf", `scale=${W}:${H}:flags=area`, "-pix_fmt", "gray", "-f", "rawvideo", "-"], { maxBuffer: 4e9 }).stdout;
const press = parseInt(readFileSync(`/tmp/film/${name}.mark`, "utf8")), n = Math.min(at.length, Math.floor(raw.length / (W * H))), f = (i: number) => raw.subarray(i * W * H, (i + 1) * W * H);
type Step = { i: number; t: number; cells: number; box: number[] };
const steps: Step[] = [], cell: Float32Array[] = [];
for (let i = 0; i < n; i++) {
  // How far each cell is from its neighbours in sum: an empty cell has nothing, a line of text a lot.
  const a = f(i), c = new Float32Array(CW * CH); 
  for (let y = 0; y < H; y++) { const r = Math.floor(y / B) * CW; for (let x = 1; x < W; x++) c[r + Math.floor(x / B)] += Math.abs(a[y * W + x] - a[y * W + x - 1]); }
  cell.push(c);
  if (!i) continue;
  const b = f(i - 1); let cells = 0, x0 = W, y0 = H, x1 = 0, y1 = 0; const hit = new Uint8Array(CW * CH);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.abs(a[y * W + x] - b[y * W + x]) > 2) { const k = Math.floor(y / B) * CW + Math.floor(x / B); if (!hit[k]) { hit[k] = 1; cells++; } if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (cells) steps.push({ i, t: at[i] - press, cells, box: [x0, y0, x1 - x0, y1 - y0] });
}
const after = steps.filter(s => s.t >= -5), first = after[0];
// Runs of change: a quiet stretch of 250 ms ends one.
const gaps = after.slice(1).map((s, k) => ({ ms: s.t - after[k].t, t: after[k].t })).filter(g => g.ms < 250);
// A blink: what a place held goes and comes back, or something is there for a moment only. Counted over the window in stripes, so that what moves inside one isn't it.
const parts: Record<string, number[]> = { list: [0, 0, 27, CH], middle: [27, 0, 100, CH], right: [100, 0, CW, CH] }, blinks: string[] = [], keep = new Set<number>();
const base = Math.max(0, at.findIndex(t => t >= press) - 1);
for (const [part, [x0, y0, x1, y1]] of Object.entries(parts)) {
  const ink = cell.map(c => { let s = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += c[y * CW + x]; return s; });
  for (let i = base + 1; i < n - 1; i++) {
    // The lowest of a dip that is over within 200 ms.
    let l = i, r = i; while (l > base && at[i] - at[l - 1] <= 200) l--; while (r < n - 1 && at[r + 1] - at[i] <= 200) r++;
    const before = Math.max(...ink.slice(l, i)), then = Math.max(...ink.slice(i + 1, r + 1)), low = Math.min(before, then);
    if (ink[i] < low * 0.94 && ink[i] <= Math.min(...ink.slice(l, r + 1))) { blinks.push(`${part} −${Math.round(100 - 100 * ink[i] / low)} % at ${at[i] - press} ms`); keep.add(i); }
  }
}
const hits = new Map<number, number>();
for (let k = 0; k < CW * CH; k++) for (let i = base + 1; i < n - 1; i++) {
  if (cell[i][k] === cell[i - 1][k]) continue;
  // Back to the very same within 120 ms.
  for (let j = i + 1; j < n && at[j] - at[i] <= 120; j++) if (Math.abs(cell[j][k] - cell[i - 1][k]) < 2) { if (Math.abs(cell[i][k] - cell[i - 1][k]) > 150) hits.set(i, (hits.get(i) ?? 0) + 1); break; }
}
const flash = [...hits].filter(h => h[1] > 25).sort((a, b) => b[1] - a[1]).slice(0, 3); for (const [i] of flash) keep.add(i);
// Which way the conversation moves, by its rows: what follows the end goes up only, and one that goes back jerks.
// In the window's own pixels: a line of text is an odd number of them, and half a pixel is another picture.
const RW = 700, RH = 1160, tall = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-fps_mode", "passthrough", "-vf", `crop=${RW}:${RH}:600:100`, "-pix_fmt", "gray", "-f", "rawvideo", "-"], { maxBuffer: 4e9 }).stdout;
const rows = (i: number) => { const out: number[] = []; for (let y = 0; y < RH; y++) { let h = 0, ink = 0; const o = i * RW * RH + y * RW; for (let x = 1; x < RW; x++) { const v = tall[o + x]; h = (h * 31 + v) | 0; ink += Math.abs(v - tall[o + x - 1]); } out.push(ink > 200 ? h : 0); } return out; };
const moves: { t: number; i: number; dy: number }[] = [];
for (const s of after) if (s.cells > 150) {
  const a = rows(s.i - 1), b = rows(s.i); let best = 0, dy = 0;
  for (let d = -500; d <= 500; d++) { let n = 0; for (let y = Math.max(0, -d); y < Math.min(a.length, a.length - d); y++) if (a[y] && a[y] === b[y + d]) n++; if (n > best || n === best && Math.abs(d) < Math.abs(dy)) { best = n; dy = d; } }
  if (dy && best > 40) moves.push({ t: s.t, i: s.i, dy: dy / 2 });
}
const back = moves.filter((m, k) => moves.some((o, j) => j !== k && Math.abs(o.t - m.t) <= 250 && Math.sign(o.dy) !== Math.sign(m.dy)));
const worst = gaps.sort((a, b) => b.ms - a.ms)[0], last = after.at(-1);
console.log(`${name.padEnd(16)} ${first ? `answers in ${first.t} ms, moves till ${last!.t} ms in ${after.length} frames, longest still ${worst ? `${worst.ms} ms at ${worst.t}` : "–"}` : "nothing changed"}${blinks.length ? `\n    BLINK ${blinks.slice(0, 4).join("; ")}` : ""}${flash.length ? `\n    flash ${flash.map(([i, c]) => `${c} cells at ${at[i] - press} ms`).join("; ")}` : ""}`);
if (back.length) { console.log(`    JERK ${back.slice(0, 8).map(m => `${m.dy > 0 ? "down" : "up"} ${Math.abs(m.dy)} at ${m.t} ms`).join("; ")}`); if (!process.argv[3]) for (const m of back.slice(0, 4)) keep.add(m.i); }
if (process.argv[3] === "moves") console.log(moves.map(m => `${m.t}:${m.dy}`).join(" "));
if (process.argv[3] === "all") { console.log(after.map(s => `${s.t}:${s.cells}[${s.box.join(",")}]`).join(" ")); }
const span = /^(\d+)-(\d+)$/.exec(process.argv[3] ?? "");
if (span) console.log(after.filter(s => s.t >= +span[1] && s.t <= +span[2]).map(s => `${s.t}:${s.cells}[${s.box.join(",")}]`).join(" "));
const show = span ? after.filter(s => s.t >= +span[1] && s.t <= +span[2]).slice(0, 12).map(s => s.i) : process.argv[3] === "all" ? after.slice(0, 12).map(s => s.i) : [...keep].flatMap(i => [i - 1, i, i + 1]);
const pick = [...new Set(show)].filter(i => i >= 0 && i < n).sort((a, b) => a - b).slice(0, 12);
if (pick.length) spawnSync("ffmpeg", ["-v", "error", "-y", "-i", file, "-vf", `select='${pick.map(i => `eq(n,${i})`).join("+")}',scale=${W * 0.6}:-1,tile=3x${Math.ceil(pick.length / 3)}:padding=6:color=red`, "-fps_mode", "passthrough", "-frames:v", "1", `/shots/${name}.png`]);
