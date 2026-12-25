import { fileURLToPath, pathToFileURL } from "node:url";
// The two languages say the same: every text of the window and of the engine has a Russian one, and the book has nothing left over.
import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "fs";
import ru from "../herdr/mods/kit/ru.js";
import { day, grouped, speak, T, Tn } from "../herdr/mods/kit/lang.js";

const mod = `${import.meta.dir}/../herdr/mods/kit/`, src = `${import.meta.dir}/../src/`;
const files = (dir: string, end: string): string[] => readdirSync(dir, { recursive: true }).map(String).filter(f => f.endsWith(end)).map(f => dir + f);
const text = (s: string) => JSON.parse(`"${s}"`);

/** What stands in `T("…")`, T`…` and `Tn(n, "…", "…")`. A template may hold others: they are cut out by counting braces. */
function used(code: string) {
  const out: string[] = [];
  for (const m of code.matchAll(/\bT\("((?:[^"\\]|\\.)*)"\)/g)) out.push(text(m[1]));
  for (const m of code.matchAll(/\bTn\([^"]*?"((?:[^"\\]|\\.)*)", "((?:[^"\\]|\\.)*)"|\bcount\([^"]*?"((?:[^"\\]|\\.)*)", "((?:[^"\\]|\\.)*)"/g)) out.push(`${text(m[1] ?? m[3])}|${text(m[2] ?? m[4])}`);
  for (const m of code.matchAll(/\bT`/g)) {
    let i = m.index + 2, key = "", n = 0;
    while (code[i] !== "`") {
      if (code[i] === "\\") { key += code[i + 1] === "n" ? "\n" : code[i + 1]; i += 2; } else if (code.startsWith("${", i)) {
        // Past the value: braces are counted, a template in it is skipped by its own rules.
        const skip = (i: number, end: string): number => { for (;; i++) { if (code[i] === "\\") i++; else if (code[i] === end) return i; else if (end === "}" && code[i] === "{") i = skip(i + 1, "}"); else if (end === "}" && code[i] === "`") i = skip(i + 1, "`"); else if (end === "}" && code[i] === '"') i = skip(i + 1, '"'); else if (end === "`" && code.startsWith("${", i)) i = skip(i + 2, "}"); } };
        key += `{${n++}}`; i = skip(i + 2, "}") + 1;
      } else key += code[i++];
    }
    out.push(key);
  }
  return out;
}
const holes = (s: string) => [...s.matchAll(/\{\d?\}/g)].map(m => m[0]);

function same(keys: Set<string>, book: Record<string, string>) {
  expect([...keys].filter(k => !(k in book))).toEqual([]);
  expect(Object.keys(book).filter(k => !keys.has(k))).toEqual([]);
  for (const [k, v] of Object.entries(book)) {
    if (k.includes("|")) { expect(v.split("|").length).toBe(3); for (const x of v.split("|")) expect(holes(x)).toEqual(["{}"]); }
    // A value may be said earlier or later, but none is lost.
    else expect([k, holes(v).sort()]).toEqual([k, holes(k).sort()]);
  }
}

test("every text of the window is in the Russian book, and nothing else is", () => {
  const sources = [...files(mod, ".js"), mod + "../../../mobile/app.js"];
  same(new Set(sources.filter(f => !/\/(ru|lang)\.js$/.test(f)).flatMap(f => used(readFileSync(f, "utf8"))).concat(used(readFileSync(`${mod}lang.js`, "utf8").split("\n").filter(l => !l.trim().startsWith("/**")).join("\n")))), ru);
});
test("Russian stands in the books only", () => {
  const odd = files(mod, ".js").filter(f => !f.endsWith("/ru.js") && !f.endsWith("/sheet.js") && !f.endsWith("/look.js")).filter(f => /[А-Яа-яЁё]/.test(readFileSync(f, "utf8")));
  expect(odd).toEqual([]);
});
test("both languages, forms and numbers", () => {
  const all = () => [T("Close"), T`${"a"} isn't a git repository, there is nothing to compare the changes with`, ...[1, 2, 5, 11, 21].map(n => Tn(n, "{} edit", "{} edits")), day(new Date(2026, 11, 25)), grouped(1234567), T("Low##height")];
  expect(all()).toEqual(["Close", "a isn't a git repository, there is nothing to compare the changes with", "1 edit", "2 edits", "5 edits", "11 edits", "21 edits", "25 Dec", "1,234,567", "Low"]);
  speak("ru");
  try { expect(all()).toEqual(["Закрыть", "a – не git-репозиторий, изменения сравнить не с чем", "1 правка", "2 правки", "5 правок", "11 правок", "21 правка", "25 дек", "1 234 567", "Низкая"]); } finally { speak("en"); }
  // One we have no book for is English.
  speak("fr"); expect(T("Close")).toBe("Close"); speak("en");
});
test("every document has its pair, laid out the same", () => {
  const root = fileURLToPath(new URL("..", import.meta.url)), inside = (d: string) => readdirSync(root + d).filter(f => f.endsWith(".md")).map(f => d + f);
  const all = [...inside(""), ...inside("docs/")].filter(f => !["AGENTS.md", "CLAUDE.md", "THIRD_PARTY.md"].includes(f)), main = all.filter(f => !f.endsWith(".ru.md"));
  expect(all.filter(f => f.endsWith(".ru.md")).map(f => f.replace(".ru.md", ".md")).sort()).toEqual(main.toSorted());
  const shape = (f: string) => { const s = readFileSync(root + f, "utf8"), n = (r: RegExp) => s.match(r)?.length ?? 0; return { headings: n(/^#+ /gm), rows: n(/^ *\|/gm), points: n(/^ *(?:- |\d+\. )/gm), code: n(/^ *```/gm), links: n(/\]\(/g) }; };
  for (const f of main) expect({ f, ...shape(f.replace(".md", ".ru.md")) }).toEqual({ f, ...shape(f) });
});
test("links between the documents lead somewhere", () => {
  const root = fileURLToPath(new URL("..", import.meta.url)), docs = ["", "docs/"].flatMap(d => readdirSync(root + d).filter(f => f.endsWith(".md")).map(f => d + f));
  const anchors = (f: string) => [...readFileSync(f, "utf8").matchAll(/^#+ (.+)$/gm)].map(m => m[1].toLowerCase().replace(/[`*]/g, "").replace(/[^\p{L}\p{N} _-]/gu, "").replaceAll(" ", "-"));
  const lost = docs.flatMap(f => [...readFileSync(root + f, "utf8").matchAll(/\]\((?!https?:)([^)#\s]*)(?:#([^)\s]+))?\)/g)].filter(([, to, at]) => {
    const file = to ? fileURLToPath(new URL(to, pathToFileURL(root + f))) : root + f;
    return !existsSync(file) || at && !anchors(file).includes(decodeURIComponent(at));
  }).map(m => `${f}: ${m[0]}`));
  expect(lost).toEqual([]);
});
