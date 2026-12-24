import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { adb, findSdk, hasKey, HOME } from "./android.ts";

const run = promisify(execFile);

export interface Check {
  ok: boolean;
  what: string;
  fix?: string;
}

export async function doctor(): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (ok: boolean, what: string, fix?: string) => checks.push({ ok, what, ...(ok ? {} : { fix }) });

  const java = await run("java", ["-version"]).then((r) => r.stderr, () => "");
  const version = Number(/version "(\d+)/.exec(java)?.[1] ?? 0);
  add(version >= 17, version ? `Java ${version}` : "Java", "Install JDK 17 or newer");

  const sdk = findSdk();
  add(!!sdk, sdk ? `Android SDK in ${sdk}` : "Android SDK", "Install Android Studio, or run: brew install --cask android-commandlinetools");
  if (sdk) {
    const has = (path: string) => existsSync(join(sdk, path));
    const platforms = has("platforms") ? readdirSync(join(sdk, "platforms")) : [];
    add(platforms.includes("android-37.2"), "Android platform 37.2", 'sdkmanager "platforms;android-37.2"');
    add(has("build-tools/36.0.0"), "Build tools 36.0.0", 'sdkmanager "build-tools;36.0.0"');
    add(has("platform-tools/adb"), "adb", 'sdkmanager "platform-tools"');
  }
  checks.push({ ok: true, what: hasKey() ? `Signing key in ${HOME}` : "Signing key: will be created on first build" });

  if (sdk && existsSync(join(sdk, "platform-tools/adb"))) {
    for (const line of (await adb("devices")).split("\n").slice(1)) {
      const [serial, state] = line.trim().split(/\s+/);
      if (!serial) continue;
      if (state !== "device") {
        add(false, `TV ${serial} is ${state}`, "Accept the debugging prompt on the TV screen");
        continue;
      }
      const status = await adb("-s", serial, "shell", "dumpsys", "webviewupdate").catch(() => "");
      const webview = Number(/Current WebView package[^(]*\([^)]*\): \([^,]+, (\d+)/.exec(status)?.[1] ?? 0);
      add(webview >= 90, `TV ${serial}: WebView ${webview || "unknown"}`, "Update Android System WebView on the TV");
    }
  }
  return checks;
}
