// The words of the window. The code holds the English ones, ru.js the Russian ones by them; tests/lang.test.ts keeps the two together. No drawing here.
import { locale } from "./locale.js";
import ru from "./ru.js";

const BOOKS = { ru };
/** Which of the forms goes with a number, in the order the book has them. */
const FORM = { en: n => n === 1 ? 0 : 1, ru: n => { const a = n % 100, b = n % 10; return a > 10 && a < 20 ? 2 : b === 1 ? 0 : b > 1 && b < 5 ? 1 : 2; } };
let now, book;
/** For the tests: the window has one language until the mod is loaded anew. */
export const speak = to => { now = to in FORM ? to : "en"; book = BOOKS[now]; };
speak(locale);
export const lang = () => now;

const keys = new WeakMap();
const keyOf = parts => { let k = keys.get(parts); if (k === undefined) keys.set(parts, k = parts.reduce((s, x, i) => `${s}{${i - 1}}${x}`)); return k; };
/** What follows "##" tells apart two meanings of one English text: "Open##state". */
const bare = s => { const i = s.indexOf("##"); return i < 0 ? s : s.slice(0, i); };
const fill = (s, args) => s.replace(/\{(\d)\}/g, (_, i) => String(args[i]));
/** T("Close"), T`Reply to ${name}`: in the language of the window. */
export function T(text, ...args) {
  const key = typeof text === "string" ? text : keyOf(text), s = bare(book?.[key] ?? key);
  return args.length ? fill(s, args) : s;
}
/** With a number: Tn(3, "{} file", "{} files"). `as`: how the number is written. */
export function Tn(n, one, many, as = n) {
  const said = book?.[`${one}|${many}`]?.split("|") ?? [one, many];
  return (said[(book ? FORM[now] : FORM.en)(n)] ?? said.at(-1)).replace("{}", String(as));
}

/** "25 Dec" */
export const day = d => `${d.getDate()} ${[T("Jan"), T("Feb"), T("Mar"), T("Apr"), T("May"), T("Jun"), T("Jul"), T("Aug"), T("Sep"), T("Oct"), T("Nov"), T("Dec")][d.getMonth()]}`;
/** 1234567 as "1,234,567" */
export const grouped = n => String(n).replace(/\B(?=(\d{3})+$)/g, now === "ru" ? " " : ",");
/** What stands before the tenths. */
export const point = () => now === "ru" ? "," : ".";
