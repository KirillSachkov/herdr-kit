import { expect, test } from "bun:test";
import { modules, nextStep, remaining } from "../herdr/mods/kit/pairing.js";

test("the QR stays square, including white margins, in a single paint path", () => {
  const { size, runs, pixels } = modules(["111", "101", "111"]);
  expect(size).toBe(11);
  expect(pixels % size).toBe(0);
  expect(runs.map(({ x, y, w }) => [x, y, w])).toEqual([[4,4,3],[4,5,1],[6,5,1],[4,6,3]]);
});

test("show an existing invitation once and never renew one silently", () => {
  const s = { enabled: true, devices: [] };
  expect(nextStep(s, "open")).toBe("pair");
  expect(nextStep(s, "on")).toBe("pair");
  expect(nextStep(s, "status")).toBeUndefined();
  expect(nextStep({ ...s, enabled: false }, "open")).toBeUndefined();
  expect(nextStep({ ...s, devices: [{}] }, "open")).toBeUndefined();
  const active = { ...s, offer: { id: "a" } };
  expect(nextStep(active, "open")).toBe("show");
  expect(nextStep(active, "status", "a")).toBeUndefined();
  expect(nextStep({ ...active, pending: {} }, "status")).toBeUndefined();
  expect(nextStep(active, "status", "b")).toBe("show");
  expect(remaining(600001, 1)).toBe("10:00");
  expect(remaining(600001, 599999)).toBe("0:01");
  expect(remaining(600001, 600010)).toBe("0:00");
});
