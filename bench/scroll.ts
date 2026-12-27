// Inside the bench only. Numbered messages make a missed or repeated page
// visible, including a page boundary inside one answer or tool group.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";

export async function scroll(call: (op: string, args: object) => Promise<any>, chats: { id: string, session?: string }[]) {
  if (!existsSync("/.dockerenv") || process.env.DISPLAY !== ":7") throw Error("Run bench/bench scroll");
  const cwd = process.env.HOME + "/work/shop", dir = process.env.HOME + "/.claude/projects/" + cwd.replace(/[/.]/g, "-");
  mkdirSync(dir, { recursive: true });
  for (const [k, title, count] of [[1, "Many steps", 545], [2, "One long turn", 565], [3, "Long history", 1256]] as const) {
    const session = `e110000${k}-0000-4000-8000-000000000000`, path = `${dir}/${session}.jsonl`;
    if (!existsSync(path)) {
      const head = { sessionId: session, cwd, gitBranch: "main", entrypoint: "cli", timestamp: new Date().toISOString() };
      const lines: string[] = [];
      const add = (type: string, uuid: string, content: unknown) => lines.push(JSON.stringify({ ...head, type, uuid, message: { role: type, content } }));
      for (let i = 1; i <= count; i++) {
        const n = String(i).padStart(4, "0");
        if (i === 1 || k === 3) add("user", "u" + i, "Prompt " + n);
        if (k === 1) {
          add("assistant", "t" + i, [{ type: "tool_use", id: "s" + i, name: "Bash", input: { command: "npm run step-" + i, description: "Step " + n } }]);
          add("user", "r" + i, [{ type: "tool_result", tool_use_id: "s" + i, content: "Fine " + n }]);
          if (i !== count) continue;
        }
        const body = i % 8 ? "Shop and site." : "Long answer with a table\n\n| A | B |\n|---|---|\n| Shop | Site |\n| A | B |";
        add("assistant", "a" + i, [{ type: "text", text: `Answer ${n} – ${body}` }]);
      }
      // Leave the first question of the initial page just outside its
      // 200 items. Restoring it should not move the answer below.
      if (k === 3) add("assistant", "end", [{ type: "text", text: "End of the report." }]);
      writeFileSync(path, lines.join("\n") + "\n", { flag: "wx" });
    }
    const chat = chats.find(c => c.session === session)?.id ?? (await call("chat.new", { agent: "claude", cwd, session, title })).chat;
    await call("chat.set", { chat, title });
    await call("chat.open", { chat, limit: 200 });
    // Walk forward, also checking that the previous page ends at the
    // preceding item even when the response is longer than a page.
    const seen = new Set<string>();
    let req: object = { first: true }, last = "";
    for (;;) {
      const { items, newer } = await call("chat.history", { chat, limit: 120, ...req });
      if (!items.length || items.length > 120) throw Error("Invalid page size");
      if (last) {
        const page = await call("chat.history", { chat, before: items[0].id, limit: 1 });
        if (page.items[0]?.id !== last) throw Error("Gap in " + title);
      }
      for (const { id } of items) {
        if (seen.has(id)) throw Error("Repeated item " + id);
        seen.add(id);
      }
      if (!newer) break;
      last = items.at(-1).id;
      req = { after: last };
    }
    if (seen.size < (k === 3 ? 2 * count : count + 1)) throw Error("Missing history in " + title);
    console.log(`${title}: ${seen.size} items`);
    await Bun.sleep(200);
  }
}
