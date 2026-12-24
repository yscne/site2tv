import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
export const HOME = process.env.SITE2TV_HOME ?? join(homedir(), ".site2tv");

export function findSdk(): string | null {
  const places = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    join(homedir(), "Library/Android/sdk"),
    join(homedir(), "Android/Sdk"),
    "/opt/homebrew/share/android-commandlinetools",
  ];
  return places.find((p): p is string => !!p && existsSync(join(p, "platforms"))) ?? null;
}

export function requireSdk(): string {
  const sdk = findSdk();
  if (!sdk) throw new Error("Android SDK not found. Run `site2tv doctor` for what to install.");
  return sdk;
}

export async function adb(...args: string[]): Promise<string> {
  const { stdout } = await run(join(requireSdk(), "platform-tools/adb"), args);
  return stdout.trim();
}

const keyFiles = () => ({ store: join(HOME, "signing.p12"), secret: join(HOME, "signing.json") });
export const hasKey = () => existsSync(keyFiles().store) && existsSync(keyFiles().secret);

/** One key signs every app this tool builds. A TV only accepts updates signed with the same key. */
export async function signingKey(): Promise<{ store: string; password: string; created: boolean }> {
  const { store, secret } = keyFiles();
  if (hasKey()) return { store, password: JSON.parse(readFileSync(secret, "utf8")).password, created: false };
  // Half a key means something went wrong earlier. Replacing it silently would break installed apps.
  if (existsSync(store) || existsSync(secret)) {
    throw new Error(`Signing key in ${HOME} is incomplete. Restore both signing.p12 and signing.json from a backup.`);
  }
  mkdirSync(HOME, { recursive: true, mode: 0o700 });
  const password = randomBytes(24).toString("base64url");
  await run(
    "keytool",
    [
      ..."-genkeypair -alias site2tv -keyalg RSA -keysize 3072 -validity 36500 -storetype PKCS12".split(" "),
      ..."-storepass:env SITE2TV_KEY_PASSWORD -dname CN=site2tv".split(" "),
      "-keystore",
      store,
    ],
    { env: { ...process.env, SITE2TV_KEY_PASSWORD: password } },
  );
  chmodSync(store, 0o600);
  writeFileSync(secret, JSON.stringify({ password }), { mode: 0o600, flag: "wx" });
  return { store, password, created: true };
}

export function gradle(shell: string, args: string[], env: Record<string, string>): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(join(shell, "gradlew"), ["--console=plain", "-q", ...args], {
      cwd: shell,
      env: { ...process.env, ANDROID_HOME: requireSdk(), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (log += chunk));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`Android build failed:\n${log.slice(-4000)}`))));
  });
}
