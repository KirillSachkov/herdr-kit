// Check the arguments that reach the operating system without opening windows.
import { beforeEach, expect, mock, test } from "bun:test";
import { execFileSync } from "node:child_process";

let platform = "", reply: (bin: string, args: string[]) => string;
const calls: string[][] = [];
mock.module("herdr", () => ({
  window: () => ({ platform }), settings: () => ({ wsl: platform === "windows" }),
  exec: async (bin: string, args: string[]) => {
    calls.push([bin, ...args]);
    return { code: 0, stdout: reply(bin, args), stderr: "" };
  },
}));
const { appsFor, launch } = await import("../herdr/mods/kit/openers.js");
beforeEach(() => {
  platform = "macos";
  calls.length = 0;
  reply = () => "";
});
const path = "/shop/a #2's.html";
const apps = [{ name: "Shop", path: "/Applications/Shop.app" }, { name: "Site", path: "/Applications/Site.app", first: true }];

test("Finder selects the original and a chosen browser receives the URL as one argument", async () => {
  await launch({ path, reveal: true });
  expect(calls.pop()).toEqual(["/usr/bin/open", "-R", path]);
  reply = () => JSON.stringify([...apps, apps[0]]);
  expect(await appsFor(null)).toEqual([apps[1], apps[0]]);
  await launch({ path, browser: true, suffix: "?q=1#here" });
  expect(calls.pop()).toEqual(["/usr/bin/open", "-a", apps[1].path, "-u", "file:///shop/a%20%232's.html?q=1#here"]);
  const url = "https://example.com/a?shop=1&site='two'#here";
  await launch({ app: apps[0], url });
  expect(calls.pop()).toEqual(["/usr/bin/open", "-a", apps[0].path, "-u", url]);
});
test("a Mac can use a different app or cancel without opening the file", async () => {
  reply = () => "[]";
  const app = (await appsFor(path))?.at(-1);
  expect(app.other).toBe(true);
  reply = () => "";
  await launch({ path, app });
  expect(calls.some(([bin]) => bin === "/usr/bin/open")).toBe(false);
  reply = () => apps[0].path;
  await launch({ path, app });
  expect(calls.pop()).toEqual(["/usr/bin/open", "-a", apps[0].path, path]);
});
test("Linux keeps names out of shell scripts and only offers a desktop entry once", async () => {
  platform = "linux";
  reply = () => "Shop\t/shop.desktop\tyes\nShop\t/shop.desktop\t\nSite\t/site.desktop\t\n";
  const apps = await appsFor(path);
  expect(apps?.map(a => a.name)).toEqual(["Shop", "Site"]);
  expect(calls[0].at(-1)).toBe(path);
  expect(calls[0][2]).not.toContain(path);
  await launch({ path, app: apps![0] });
  expect(calls.pop()).toEqual(["gio", "launch", "/shop.desktop", path]);
  await launch({ path, app: apps![1], suffix: "#part" });
  expect(calls.pop()?.slice(-2)).toEqual(["/site.desktop", "file:///shop/a%20%232's.html#part"]);
});
test("Explorer and Open With receive a Windows path. Browser arguments preserve apostrophes", async () => {
  platform = "windows";
  const win = "C:\\shop\\a #2's.html";
  reply = bin => bin === "wslpath" ? win : "";
  expect(await appsFor(path)).toBeNull();
  await launch({ path, reveal: true });
  expect(calls.pop()).toEqual(["explorer.exe", "/select," + win]);
  await launch({ path: win, choose: true });
  expect(calls.pop()).toEqual(["rundll32.exe", "shell32.dll,OpenAs_RunDLL", win]);
  const url = "https://example.com/a?x='abc'&day=1#end";
  await launch({ url, app: { path: "C:\\Shop\\site.exe" } });
  expect(calls.pop()?.at(-1)).toContain("https://example.com/a?x=''abc''&day=1#end");
});
test("native browser discovery returns a list without launching a browser", async () => {
  if (!["darwin", "win32"].includes(process.platform)) return;
  if (process.platform === "win32") platform = "windows";
  reply = (bin, args) => {
    if (bin === "/usr/bin/osascript" && args[0] === "-l" || bin === "powershell.exe" && !args.at(-1)?.includes("Start-Process")) {
      return execFileSync(bin, args, { encoding: "utf8", timeout: 20000 });
    }
    throw new Error("unexpected command " + bin);
  };
  const apps = await appsFor(null);
  expect(Array.isArray(apps)).toBe(true);
  expect(apps?.every(a => a.name && a.path)).toBe(true);
}, 25_000);
