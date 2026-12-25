// Formulas of an agent's visuals: numbers, words, names it gave itself and a few functions. Nothing else can be reached from here.
import { T } from "./lang.js";

const round = (v, n = 0) => { const k = 10 ** n; return Math.round(v * k) / k; };
const CALLS = { min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt, exp: Math.exp, ln: Math.log, log: Math.log10, log2: Math.log2, sin: Math.sin, cos: Math.cos, tan: Math.tan, floor: Math.floor, ceil: Math.ceil, pow: Math.pow, sign: Math.sign, round,
  clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) };
const NAMED = { pi: Math.PI, e: Math.E, true: true, false: false };
const TOKEN = /\s*(?:(\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|\.\d+)|([\p{L}_][\p{L}\p{N}_]*)|'([^']*)'|"([^"]*)"|(&&|\|\||[<>=!]=|[-+*/%^()?:,<>!]))/uy;
const BINARY = {
  "||": [1, (a, b) => s => a(s) || b(s)], "&&": [2, (a, b) => s => a(s) && b(s)],
  "==": [3, (a, b) => s => a(s) === b(s)], "!=": [3, (a, b) => s => a(s) !== b(s)],
  "<": [4, (a, b) => s => a(s) < b(s)], ">": [4, (a, b) => s => a(s) > b(s)], "<=": [4, (a, b) => s => a(s) <= b(s)], ">=": [4, (a, b) => s => a(s) >= b(s)],
  "+": [5, (a, b) => s => a(s) + b(s)], "-": [5, (a, b) => s => a(s) - b(s)],
  "*": [6, (a, b) => s => a(s) * b(s)], "/": [6, (a, b) => s => a(s) / b(s)], "%": [6, (a, b) => s => a(s) % b(s)],
};
const LONG = 500, DEEP = 40;

function parse(text) {
  if (text.length > LONG) throw new Error(T("The formula is too long"));
  const list = [];
  TOKEN.lastIndex = 0;
  const end = text.trimEnd().length;
  while (TOKEN.lastIndex < end) {
    const at = TOKEN.lastIndex, m = TOKEN.exec(text);
    if (!m) throw new Error(T`Can't read the formula at: ${text.slice(at).trim().slice(0, 20)}`);
    list.push(m[1] !== undefined ? { n: Number(m[1]) } : m[2] !== undefined ? { name: m[2] } : m[5] !== undefined ? { op: m[5] } : { text: m[3] ?? m[4] });
  }
  let i = 0, deep = 0;
  const is = op => list[i]?.op === op, eat = op => { if (!is(op)) throw new Error(T`The formula lacks "${op}": ${text}`); i++; };
  const one = () => {
    const x = list[i++];
    if (!x) throw new Error(T`The formula breaks off: ${text}`);
    if (x.n !== undefined) return () => x.n;
    if (x.text !== undefined) return () => x.text;
    if (x.op === "(") { const v = whole(); eat(")"); return v; }
    if (!x.name) throw new Error(T`Something extra in the formula: ${x.op}`);
    if (is("(")) {
      const f = Object.hasOwn(CALLS, x.name) ? CALLS[x.name] : null, args = [];
      if (!f) throw new Error(T`There is no such function: ${x.name}`);
      i++;
      if (!is(")")) do args.push(whole()); while (is(",") && ++i);
      eat(")");
      return s => f(...args.map(a => a(s)));
    }
    return s => { if (x.name in s) return s[x.name]; if (Object.hasOwn(NAMED, x.name)) return NAMED[x.name]; throw new Error(T`There is no such name: ${x.name}`); };
  };
  const power = () => { const a = one(); if (!is("^")) return a; i++; const b = unary(); return s => a(s) ** b(s); };
  const unary = () => {
    if (++deep > DEEP) throw new Error(T("The formula is nested too deep"));
    try {
      if (is("-")) { i++; const a = unary(); return s => -a(s); }
      if (is("+")) { i++; return unary(); }
      if (is("!")) { i++; const a = unary(); return s => !a(s); }
      return power();
    } finally { deep--; }
  };
  const pair = low => {
    let a = unary();
    for (;;) { const b = BINARY[list[i]?.op]; if (!b || b[0] < low) return a; i++; a = b[1](a, pair(b[0] + 1)); }
  };
  const whole = () => {
    const a = pair(1);
    if (!is("?")) return a;
    i++; const b = whole(); eat(":"); const c = whole();
    return s => a(s) ? b(s) : c(s);
  };
  const made = whole();
  if (i < list.length) throw new Error(T`Something extra at the end of the formula: ${text}`);
  return made;
}

const known = new Map();
/** What counts it, given the names: `formula("a * 2")({ a: 3 })`. The object with the names must have no prototype. */
export function formula(text) {
  let f = known.get(text);
  if (!f) { if (known.size > 500) known.clear(); known.set(text, f = parse(text)); }
  return f;
}
