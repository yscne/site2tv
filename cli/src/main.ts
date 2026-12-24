#!/usr/bin/env node
import { parseArgs } from "node:util";
import { adb } from "./android.ts";
import { buildApp, previewApp } from "./build.ts";
import { doctor } from "./doctor.ts";
import { startStudio } from "./studio.ts";

const HELP = `site2tv: turn a video website into an Android TV app

  site2tv                                   Open the web UI
  site2tv preview <url> [--name <name>] [--profile <name|file.json|none>]
  site2tv build <url> [--name <name>] [--profile <name|file.json|none>]
                [--banner <image>] [--out <file.apk>]
  site2tv install <file.apk> [--device <ip[:port]>]
  site2tv doctor
`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      name: { type: "string" },
      profile: { type: "string" },
      banner: { type: "string" },
      out: { type: "string" },
      device: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, target] = positionals;

  if (values.help) {
    console.log(HELP);
  } else if (positionals.length === 0 || (command === "ui" && positionals.length === 1)) {
    startStudio();
  } else if (command === "preview" && target) {
    console.log(JSON.stringify(previewApp(target, values), null, 2));
  } else if (command === "build" && target) {
    console.log(`Done: ${await buildApp(target, { ...values, log: console.log })}`);
  } else if (command === "install" && target) {
    const serial = values.device && (values.device.includes(":") ? values.device : `${values.device}:5555`);
    if (serial) {
      const answer = await adb("connect", serial);
      if (!/connected to/.test(answer)) throw new Error(`${answer}\nTurn on network debugging in the TV's developer options.`);
    }
    await adb(...(serial ? ["-s", serial] : []), "install", "-r", target);
    console.log("Installed. Look for it on the TV's home screen or in its app list.");
  } else if (command === "doctor") {
    const checks = await doctor();
    for (const { ok, what, fix } of checks) console.log(`${ok ? "ok   " : "MISSING"} ${what}${fix ? `\n        ${fix}` : ""}`);
    if (checks.some((c) => !c.ok)) process.exitCode = 1;
  } else {
    console.log(HELP);
    process.exitCode = 1;
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
