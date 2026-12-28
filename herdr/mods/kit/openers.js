// Choice of an application belongs to this click. Do not change any file associations.
import { exec, settings, window } from "herdr";
import { T } from "./lang.js";
import { nativeWindows } from "./platform.js";
import { fileURL } from "./actions.js";

export const on = () => ({ mac: window()?.platform === "macos", wsl: Boolean(settings()?.wsl) });
export const revealed = () => on().mac ? T("Show in Finder") : nativeWindows || on().wsl ? T("Show in Explorer") : T("Show in the file manager");

async function checked(command, args) {
  const r = await exec(command, args);
  if (r.code !== 0) throw new Error(r.stderr.trim() || r.stdout.trim() || T("It didn't work"));
  return r.stdout.trim();
}
const sh = (script, ...args) => checked("sh", ["-c", script, "sh", ...args]);
const there = async path => on().wsl && !/^[a-z]:[\\/]|^\\\\/i.test(path) ? await checked("wslpath", ["-w", path]) : path.replaceAll("/", "\\");

// Launch Services returns both ordinary applications and helpers bundled with other programs.
const MAC_APPS = `ObjC.import('AppKit');
function run([file]) {
  const w = $.NSWorkspace.sharedWorkspace, url = file ? $.NSURL.fileURLWithPath(file) : $.NSURL.URLWithString("https://example.com");
  const apps = w.URLsForApplicationsToOpenURL(url), current = w.URLForApplicationToOpenURL(url), out = [];
  for (let i = 0; i < apps.count; ++i) {
    const app = apps.objectAtIndex(i), path = ObjC.unwrap(app.path), name = ObjC.unwrap(app.lastPathComponent).replace(/\\.app$/i, "");
    if (!/\\/Contents\\/|\\/Library\\/Caches\\//.test(path) && !/for Testing$|^Agent Browser Engine$/.test(name))
      out.push({ name, path, first: !current.isNil() && app.isEqual(current) });
  }
  return JSON.stringify(out);
}`;

// The standard picker also offers applications that do not advertise this extension.
const MAC_PICKER = `try
  return POSIX path of (choose application as alias)
on error number -128
  return ""
end try`;

// Browser registrations contain a command line. Only the executable path is used.
const WIN_BROWSERS = String.raw`
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function BrowserPath($key) {
  $cmd = Get-Item "$key\shell\open\command" -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.GetValue('') -match '^"?([^"]+?\.exe)(?:"|\s|$)') { return $Matches[1] }
}
$id = Get-ItemPropertyValue 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice' ProgId -ErrorAction SilentlyContinue
$current = if ($id) { BrowserPath "Registry::HKEY_CLASSES_ROOT\$id" }
$apps = foreach ($base in 'HKCU:', 'HKLM:') {
  Get-ChildItem "$base\Software\Clients\StartMenuInternet" -ErrorAction SilentlyContinue | ForEach-Object {
    $bin = BrowserPath $_.PSPath
    if ($bin -and (Test-Path -LiteralPath $bin -PathType Leaf)) {
      @{ name=$_.GetValue(''); path=$bin; first=($bin -eq $current) }
    }
  }
}
ConvertTo-Json -Compress -InputObject @($apps)
`;

// Use the registered desktop file itself. Never parse an Exec= line as shell code.
const LINUX_APPS = `
if [ -n "$1" ]; then type=$(xdg-mime query filetype "$1") || exit 1; else type=x-scheme-handler/https; fi
default=$(xdg-mime query default "$type")
{ printf '%s\\n' "$default"; LC_ALL=C gio mime "$type" 2>/dev/null | sed -n 's/^[[:space:]]\\+\\([^/]*\\.desktop\\)$/\\1/p'; } |
while IFS= read -r entry; do
  [ -n "$entry" ] || continue
  for base in "$HOME/.local/share" /usr/local/share /usr/share /var/lib/flatpak/exports/share "$HOME/.local/share/flatpak/exports/share" /var/lib/snapd/desktop; do
    f="$base/applications/$entry"
    [ -f "$f" ] || continue
    printf '%s\\t%s\\t%s\\n' "$(sed -n 's/^Name=//p' "$f" | head -1)" "$f" "$([ "$entry" = "$default" ] && echo yes)"
    break
  done
done
`;

/** Registered browsers for a web address, registered handlers for a local file.
 * Windows has a built-in Open With dialog for the latter. */
export async function appsFor(file) {
  const { mac, wsl } = on();
  let apps;
  if (mac) apps = JSON.parse(await checked("/usr/bin/osascript", ["-l", "JavaScript", "-e", MAC_APPS, file ?? ""]));
  else if (wsl || nativeWindows) {
    if (file) return null;
    apps = JSON.parse(await checked("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WIN_BROWSERS]));
  } else {
    const output = await sh(LINUX_APPS, file ?? "");
    apps = output.split("\n").map(row => { const [name, path, first] = row.split("\t"); return { name, path, first: Boolean(first) }; });
  }
  const picked = new Set();
  const offered = apps.filter(a => a?.name && a?.path).sort((a, b) => Number(Boolean(b.first)) - Number(Boolean(a.first))).filter(a => {
    if (picked.has(a.name)) return false;
    picked.add(a.name);
    return true;
  });
  if (mac && file) offered.push({ name: T("Other app…"), other: true });
  return offered;
}

/** All paths and URLs are separate arguments, including through WSL. */
export async function launch({ path, url, suffix, browser, app, reveal, choose }) {
  const { mac, wsl } = on(), win = wsl || nativeWindows;
  if (reveal) {
    if (mac) return checked("/usr/bin/open", ["-R", path]);
    if (win) return exec("explorer.exe", ["/select," + await there(path)]);
    return sh('xdg-open "$(dirname -- "$1")"', path);
  }
  if (choose && win && path) return checked("rundll32.exe", ["shell32.dll,OpenAs_RunDLL", await there(path)]);
  const local = path && win ? await there(path) : path;
  const what = url ?? (browser || suffix ? fileURL(local, suffix) : local);
  if (!what) return;
  if (browser && !app) {
    // The .html association may be an editor. Ask for the handler of HTTPS.
    app = (await appsFor(null).catch(() => [])).find(a => a.first);
  }
  if (mac && app?.other) {
    const picked = await checked("/usr/bin/osascript", ["-e", MAC_PICKER]);
    if (!picked) return;
    app = { path: picked };
  }
  if (mac) return checked("/usr/bin/open", [...(app ? ["-a", app.path] : []), ...(url || browser || suffix ? ["-u"] : []), what]);
  if (win) {
    if (app) {
      // Starting a browser directly would hold exec open for its whole lifetime.
      const quote = s => "'" + s.replaceAll("'", "''") + "'";
      return checked("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; Start-Process -FilePath " + quote(app.path) + " -ArgumentList " + quote('"' + what.replaceAll('"', "%22") + '"')]);
    }
    if (url || browser || suffix) return checked("rundll32.exe", ["url.dll,FileProtocolHandler", what]);
    return exec("explorer.exe", [what]);
  }
  // gio launch turns a file URL into a path, losing both the query and the fragment.
  if (app && suffix) return sh(`
if python3 -c 'from gi.repository import Gio' 2>/dev/null; then
  exec python3 -c 'import sys; from gi.repository import Gio; Gio.DesktopAppInfo.new_from_filename(sys.argv[1]).launch_uris([sys.argv[2]])' "$1" "$2"
fi
exec gio launch "$1" "$2"`, app.path, what);
  return app ? checked("gio", ["launch", app.path, what]) : checked("xdg-open", [what]);
}
