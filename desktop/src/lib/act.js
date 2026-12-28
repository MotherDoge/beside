// The few things Tapalong does itself, each only after the person presses its
// button: one click, one piece of typing, or opening one thing.
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { promisify } from "node:util";
const run = promisify(execFile);
const require = createRequire(import.meta.url);
let nut;
const input = () => (nut ??= require(`@nut-tree-fork/libnut-${process.platform}`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** `at` is in the units the system's own mouse functions use. */
export async function press(at) {
  const n = input();
  n.moveMouse(Math.round(at.x), Math.round(at.y));
  await sleep(120);
  n.mouseClick("left");
}
/** Pasted, not typed key by key, so that every script arrives whole. The clipboard is put back after. */
export async function write(at, text, clipboard) {
  await press(at);
  await sleep(250);
  const before = clipboard.readText();
  clipboard.writeText(text);
  input().keyTap("v", process.platform === "darwin" ? "command" : "control");
  await sleep(600);
  if (clipboard.readText() === text) clipboard.writeText(before);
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
    const script = `$a = Get-StartApps | Where-Object { $_.Name.IndexOf($env:TAPALONG_APP, 'CurrentCultureIgnoreCase') -ge 0 } | Sort-Object { $_.Name.Length } | Select-Object -First 1
if (-not $a) { exit 3 }
Start-Process "shell:AppsFolder\\$($a.AppID)"`;
    return run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, TAPALONG_APP: value }, windowsHide: true });
  }
  throw new Error("cannot open apps here");
}
