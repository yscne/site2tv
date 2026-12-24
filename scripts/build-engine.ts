import { join, resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(import.meta.dirname, "..");

export async function buildEngine(minify = true): Promise<void> {
  await build({
    entryPoints: [join(root, "engine/src/index.ts")],
    outfile: join(root, "shell/app/src/main/assets/engine.js"),
    bundle: true,
    format: "iife",
    target: "chrome90",
    minify,
  });
}

if (import.meta.main) await buildEngine(!process.argv.includes("--dev"));
