// Line-delimited frames over an SSH stdio forward. Bound both directions, including unterminated input.
import { createHash } from "node:crypto";

export const route = key => createHash("sha256").update(key).digest("hex");
const limit = 16 * 1024 * 1024;
export function channel(input, output, receive, stop) {
  let partial = "", stopped = false;
  function end() {
    if (stopped) return;
    stopped = true;
    stop();
  }
  input.setEncoding("utf8");
  input.on("data", chunk => {
    if (stopped) return;
    const lines = chunk.split("\n");
    lines[0] = partial + lines[0];
    partial = lines.pop();
    if (partial.length > limit) return end();
    for (const line of lines) {
      if (stopped || line.length > limit) return end();
      try { receive(JSON.parse(line)); } catch { return end(); }
    }
  });
  input.on("error",end);
  output.on("error",end);
  input.on("end",end);
  input.on("close",end);
  return frame => {
    if (stopped || output.destroyed || output.writableLength > limit) return end();
    const data = JSON.stringify(frame);
    if (data.length > limit) return end();
    output.write(data + "\n");
  };
}
