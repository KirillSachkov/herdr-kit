// The two typefaces: of the interface, and of code. The files are in fonts/, with their licences; Herdr loads them at the start.
import { fonts, setShared, settings, shared } from "herdr";
import { T } from "./lang.js";

const FONT = "kit.font", SYSTEM = ".SystemUIFont";
/** [family, name, where it's known from]. All of them have Cyrillic. */
export const FACES = [["Geist", "Geist", "Orca"], [SYSTEM, T("System"), "T3 Code"], ["Inter", "Inter", "Linear"], ["IBM Plex Sans", "IBM Plex Sans", "IBM"]];
const CODES = [["JetBrains Mono", "JetBrains Mono", "JetBrains"], ["Geist Mono", "Geist Mono", "Vercel"], ["IBM Plex Mono", "IBM Plex Mono", "IBM"], ["Menlo", "Menlo", "VS Code"], ["SF Mono", "SF Mono", "Xcode"], ["Fira Code", "Fira Code", ""], ["FiraCode Nerd Font", "Fira Code", ""]];

/** `code`: null for the terminals' own. */
export const font = () => ({ ui: "Geist", code: null, ...shared(FONT) });
export const setFont = f => setShared(FONT, { ...shared(FONT), ...f });
/** The family of the interface. Herdr's own Geist has no bold: ours comes with every weight. */
export const face = () => font().ui;
export const terminalFont = () => settings().font_family ?? "JetBrains Mono";
export const codeFont = () => ({ family: font().code ?? terminalFont(), size: Math.max(11, (settings().font_size ?? 14) - 2) });
/** What a view of its own compares to know that its text has to be set anew. */
export const fontKey = () => `${face()} ${codeFont().family} ${codeFont().size}`;
/** Those there are on this machine. */
export function codes() { const have = new Set(fonts()); return CODES.filter(([family]) => have.has(family)); }
