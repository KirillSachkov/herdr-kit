export const canSend = (s, text, busy) => !busy && Boolean(s.recipient && text.trim()) &&
  ["ready", "received"].includes(s.status);

export async function request(io, op, input) {
  const args = [op];
  let file;
  try {
    if (op === "send") {
      const id = io.id();
      file = io.folder + "/" + id;
      await io.write(file, JSON.stringify(input));
      args.push(id);
    }
    const result = await io.exec(args);
    const reply = JSON.parse(result.stdout);
    if (result.code !== 0 || reply.error) throw new Error(reply.error || "local_error");
    if (!Array.isArray(reply.items) || !["ready","disconnected","waiting","received","uncertain"].includes(reply.status))
      throw new Error("local_error");
    return reply;
  } finally {
    if (file) await io.remove(file).catch(() => {});
  }
}
