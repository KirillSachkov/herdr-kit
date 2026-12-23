// A heavy life for load tests: bun tests/seed.ts <home> [sessions] [items]
// Many sessions in many projects, and one conversation of thousands of items with code, tables and long outputs.
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
const [home, sessions = "1000", items = "4000"] = process.argv.slice(2), N = Number(sessions), M = Number(items);
const now = Date.now(), line = (o: any) => JSON.stringify(o) + "\n", uid = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
const words = "проверка входа сервер кнопка форма список ответ ошибка запрос таблица экран поле данные скорость окно поток".split(" "), w = (n: number, k: number) => Array.from({ length: k }, (_, i) => words[(n * 7 + i * 13) % words.length]).join(" ");
const answer = (n: number) => [`Шаг ${n}. ${w(n, 40)}.`, `- ${w(n + 1, 8)}\n- **${w(n + 2, 5)}**\n- \`src/file${n}.ts\``, "```ts\n" + Array.from({ length: 24 }, (_, i) => `export const value${i} = compute(${n}, "${w(i, 3)}"); // ${w(i + n, 4)}`).join("\n") + "\n```", `| Имя | Время | Итог |\n|---|---|---|\n${Array.from({ length: 6 }, (_, i) => `| ${w(i, 2)} | ${i * n} мс | ${w(i + 3, 3)} |`).join("\n")}`, w(n + 9, 60)].join("\n\n");
for (let p = 0; p < 20; p++) mkdirSync(`${home}/work/project-${p}/.git`, { recursive: true });
for (let s = 0; s < N; s++) {
  const cwd = `${home}/work/project-${s % 20}`, dir = `${home}/.claude/projects/${cwd.replace(/[/.]/g, "-")}`, id = uid(s + 1), big = s === 0, at = now - s * 40 * 60_000;
  mkdirSync(dir, { recursive: true });
  const head = { sessionId: id, cwd, gitBranch: s % 3 ? "main" : `feat/part-${s}`, entrypoint: "cli", timestamp: new Date(at).toISOString() };
  let out = line({ ...head, type: "user", uuid: `u${s}`, message: { role: "user", content: `${big ? "Huge talk" : `Задача ${s}`}: ${w(s, 6)}` } });
  for (let i = 0; i < (big ? M / 4 : 12); i++) {
    const t = `t${s}-${i}`;
    out += line({ ...head, type: "assistant", uuid: `a${s}-${i}`, message: { role: "assistant", content: [{ type: "text", text: i % 3 ? w(i, 30) : answer(i) }, { type: "tool_use", id: t, name: i % 2 ? "Bash" : "Read", input: i % 2 ? { command: `npm run step-${i}`, description: `Шаг ${i}` } : { file_path: `${cwd}/src/file${i}.ts` } }] } });
    out += line({ ...head, type: "user", uuid: `r${s}-${i}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: t, content: w(i, 400) }] } });
    if (big && i % 40 === 39) out += line({ ...head, type: "user", uuid: `m${i}`, message: { role: "user", content: `Дальше: ${w(i, 12)}` } });
  }
  out += line({ ...head, type: "assistant", uuid: `z${s}`, message: { role: "assistant", content: [{ type: "text", text: answer(s) }] } });
  const file = `${dir}/${id}.jsonl`;
  writeFileSync(file, out); utimesSync(file, at / 1000, at / 1000);
}
