// A name used without its import is seen only when its line runs, and that may be a rare one: the engine gone, a broken file. Here it's seen at once.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";

const dir = `${import.meta.dir}/../herdr/mods/kit`, files = readdirSync(dir).filter(f => f.endsWith(".js"));
/** What the modules give each other. */
const given = new Set(files.flatMap(f => [...readFileSync(`${dir}/${f}`, "utf8").matchAll(/^export (?:async )?(?:const|let|function|class) (.+)$/gm)].flatMap(m => [...m[1].matchAll(/(?:^|, )([A-Za-z_$][\w$]*)(?= =|\(| extends| \{|;|,)/g)].map(x => x[1]))));

/** A build puts something else only in place of a name that belongs to nothing. */
async function strangers(plugins: any[] = []) {
  const r = await Bun.build({ entrypoints: [`${dir}/main.js`], external: ["gpui-kit", "gpui-base", "herdr", "websocket"], define: Object.fromEntries([...given].map(n => [n, JSON.stringify(`stranger ${n}`)])), plugins });
  return [...new Set([...(await r.outputs[0].text()).matchAll(/"stranger ([\w$]+)"/g)].map(m => m[1]))].sort();
}

test("the check sees a lost import", async () => {
  const lost = { name: "lost", setup(b: any) { b.onLoad({ filter: /engine\.js$/ }, async (a: any) => ({ contents: (await Bun.file(a.path).text()).replace(/^import .*"\.\/talk\.js";$/m, ""), loader: "js" })); } };
  expect(await strangers([lost])).toEqual(["EARLY", "GONE", "unlinked"]);
});
test("every name of another module is imported", async () => { expect(await strangers()).toEqual([]); });

test("a view that reaches the whole chat has no `update`: Herdr would walk all of it before every new word", () => {
  const of = (file: string, name: string) => new RegExp(`class ${name} extends View \\{\\n[\\s\\S]*?\\n\\}`).exec(readFileSync(`${dir}/${file}`, "utf8"))![0];
  for (const [file, name] of [["turn.js", "Turn"], ["live.js", "Picture"]]) expect(of(file, name)).not.toMatch(/^  update\(/m);
  expect(of("visual.js", "Visual")).toMatch(/^  update\(/m);
});
