// Set by the installing engine. A Windows window can also use a Linux engine.
export const nativeWindows = false;
export const absolute = path => typeof path === "string" && (path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\"));
export const slash = path => path?.replaceAll("\\", "/");
export const shell = "powershell.exe";
