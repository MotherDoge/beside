// What Beside does on the computer: the mouse, the keyboard, and opening things.
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { promisify } from "node:util";
const run = promisify(execFile);
const require = createRequire(import.meta.url);
let nut;
const input = () => (nut ??= require(`@nut-tree-fork/libnut-${process.platform}`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAIN_KEY = process.platform === "darwin" ? "command" : "control";

/** `at` is in the units the system's own mouse functions use. */
export async function press(at, { button = "left", double = false } = {}, n = input()) {
  n.moveMouse(Math.round(at.x), Math.round(at.y));
  await sleep(100);
  n.mouseClick(button, double);
}

/** Pasted, not typed key by key, so that every script arrives whole. The clipboard is put back after. */
export async function write(at, text, { clipboard, submit = false }, n = input()) {
  await press(at, {}, n);
  await sleep(250);
  n.keyTap("a", MAIN_KEY);
  await sleep(60);
  const before = clipboard.readText();
  clipboard.writeText(text);
  n.keyTap("v", MAIN_KEY);
  await sleep(500);
  if (clipboard.readText() === text) clipboard.writeText(before);
  if (submit) n.keyTap("enter");
}

const MODIFIERS = { cmd: "command", ctrl: "control", alt: "alt", shift: "shift" };
/** "cmd+shift+t". The server has already checked that it is a shortcut. */
export function keys(combo, n = input()) {
  const parts = combo.split("+"), key = parts.pop();
  n.keyTap(key, parts.map((m) => MODIFIERS[m]).filter(Boolean));
}

// About two thirds of a page. Each system counts in its own unit: points, wheel steps of 120, clicks.
const PAGE = { darwin: 500, win32: 600 }[process.platform] ?? 6;
export async function scroll(at, direction, n = input()) {
  n.moveMouse(Math.round(at.x), Math.round(at.y));
  await sleep(60);
  const [x, y] = { up: [0, PAGE], down: [0, -PAGE], left: [PAGE, 0], right: [-PAGE, 0] }[direction] ?? [0, -PAGE];
  n.scrollMouse(x, y);
}

/** A dark screen or a screen saver counts as locked. Touching the mouse lights it up, and so does this. False if it wants a password. */
export async function wake(locked, n = input(), platform = process.platform) {
  if (platform === "darwin") run("caffeinate", ["-u", "-t", "2"]).catch(() => {});
  const { x, y } = n.getMousePos();
  n.moveMouse(x + (x > 0 ? -1 : 1), y);
  await sleep(50);
  n.moveMouse(x, y);
  for (let i = 0; i < 12 && locked(); i++) await sleep(250);
  return !locked();
}

const WINDOWS_SETTINGS = { wifi: "network-wifi", bluetooth: "bluetooth", display: "easeofaccess-display", sound: "sound", apps: "appsfeatures", accessibility: "easeofaccess" };
const MAC_SETTINGS = { wifi: "com.apple.wifi-settings-extension", bluetooth: "com.apple.BluetoothSettings", display: "com.apple.Displays-Settings.extension", sound: "com.apple.Sound-Settings.extension", accessibility: "com.apple.Accessibility-Settings.extension" };

export async function openThing({ what, value }, { platform = process.platform, openExternal }) {
  if (what === "web") {
    if (new URL(value).protocol !== "https:") throw new Error("not a web page");
    return openExternal(value);
  }
  if (what === "dial") return openExternal(`tel:${value.replace(/[^+0-9]/g, "")}`);
  if (what === "settings") {
    if (platform === "win32") return openExternal(`ms-settings:${WINDOWS_SETTINGS[value] ?? ""}`);
    if (platform === "darwin") return openExternal(`x-apple.systempreferences:${MAC_SETTINGS[value] ?? ""}`);
    throw new Error("no settings here");
  }
  // Names go in as data, never as part of a command.
  if (platform === "darwin") return run("open", ["-a", value]);
  if (platform === "win32") {
    const script = `$a = Get-StartApps | Where-Object { $_.Name.IndexOf($env:BESIDE_APP, 'CurrentCultureIgnoreCase') -ge 0 } | Sort-Object { $_.Name.Length } | Select-Object -First 1
if (-not $a) { exit 3 }
Start-Process "shell:AppsFolder\\$($a.AppID)"`;
    return run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, BESIDE_APP: value }, windowsHide: true });
  }
  throw new Error("cannot open apps here");
}
