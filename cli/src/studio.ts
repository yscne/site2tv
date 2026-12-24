import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isIPv4 } from "node:net";
import { z } from "zod";
import { adb } from "./android.ts";
import { buildApp, previewApp } from "./build.ts";

const root = resolve(import.meta.dirname, "../..");
const assets = new Map([["/", "index.html"], ["/style.css", "style.css"], ["/studio.js", "studio.js"]]);
const types = ["text/html", "text/css", "text/javascript"];
const settings = z.object({
  url: z.string().trim().min(1).max(4096),
  name: z.string().trim().max(80).optional(),
  profile: z.enum(["none", "peertube", "internet-archive"]).optional(),
});
const target = z.string().max(256).default("");
const message = (e: unknown) => e instanceof Error ? e.message : String(e);

export function devices(output: string) {
  return output.split("\n").flatMap(line => {
    const [serial, state] = line.trim().split(/\s+/);
    if (!serial || !["device", "offline", "unauthorized"].includes(state!)) return [];
    const model = line.match(/\bmodel:(\S+)/)?.[1]?.replaceAll("_", " ") || serial;
    return [{ serial, model, state, emulator: serial.startsWith("emulator-") }];
  });
}

export function endpoint(input: string) {
  const [ip, port = "5555", extra] = input.trim().split(":");
  if (!ip || !isIPv4(ip) || extra !== undefined || !/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535)
    throw new Error("Enter the TV’s IPv4 address and optional debugging port, like 192.168.1.9:5555.");
  return ip + ":" + port;
}

function plan(input: unknown) {
  const options = settings.parse(input);
  const result = previewApp(options.url, options);
  const url = new URL(result.config.url);
  if (url.username || url.password || (!url.hostname.includes(".") && url.hostname !== "localhost" && !url.hostname.includes(":")))
    throw new Error("Enter a website address like archive.org without sign-in details.");
  return { ...result, options };
}

type Job = { busy: boolean; lines: string[]; error?: string; file?: string; opened?: boolean };
export function studio(run = adb, build = buildApp, out = join(root, "dist")) {
  let job: Job = { busy: false, lines: [] };
  const library = new Map<string, { id: string; file: string; title: string }>();
  const list = async () => devices(await run("devices", "-l"));
  async function deploy(serial: string, app: { id: string; file: string }) {
    if (!serial) return;
    job.lines.push("Installing on " + serial);
    if (!(await list()).some(d => d.serial === serial && d.state === "device"))
      throw new Error("TV disconnected. Reconnect it, then install from Recent builds.");
    const result = await run("-s", serial, "install", "-r", app.file);
    if (!/\bSuccess\b/.test(result)) throw new Error(result || "Installation failed");
    job.lines.push("Opening on TV");
    const answer = await run("-s", serial, "shell", "am", "start", "-W", "-n", app.id + "/tv.site2.shell.MainActivity");
    if (/error|exception|timeout/i.test(answer) || !/Status: ok/i.test(answer))
      throw new Error("Installed. Open the app from the TV’s Apps menu. " + answer);
    job.opened = true;
  }
  function start(work: () => Promise<void>) {
    if (job.busy) throw new Error("Another build is running.");
    job = { busy: true, lines: [] };
    void work().catch(e => { job.error = message(e); }).finally(() => { job.busy = false; });
    return job;
  }

  async function api(path: string, input: unknown) {
    switch (path) {
      case "/devices": return list();
      case "/connect": {
        const serial = endpoint(z.string().parse(input));
        const reply = await run("connect", serial);
        if (!/^(already )?connected to /i.test(reply))
          throw new Error(reply + ". Check Wi-Fi and use the debugging port, not the pairing port.");
        return serial;
      }
      case "/preview": {
        const { name, profile, id, config } = plan(input);
        return { name, profile, id, url: config.url };
      }
      case "/reveal": {
        const app = library.get(z.string().parse(input));
        if (!app || process.platform !== "darwin") throw new Error("File unavailable.");
        await promisify(execFile)("open", ["-R", app.file]);
        return true;
      }
      case "/status": return { job, finder: process.platform === "darwin", apps: [...library.values()].reverse() };
      case "/install": {
        const { id, serial } = z.object({ id: z.string(), serial: target }).parse(input);
        const app = library.get(id);
        if (!app || !serial) throw new Error("Choose a TV and a recent build.");
        return start(async () => { job.file = app.file; await deploy(serial, app); });
      }
      case "/build": {
        const { id, options, name, config } = plan(input);
        const { serial, banner } = z.object({ serial: target, banner: z.string().optional() }).parse(input);
        if (banner && !/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(banner))
          throw new Error("Choose a PNG, JPEG or WebP banner.");
        return start(async () => {
          const file = await build(options.url, {
            ...options, out: join(out, id + ".apk"),
            banner: banner ? Buffer.from(banner.split(",")[1]!, "base64") : undefined,
            log: line => job.lines.push(line),
          });
          job.file = file;
          library.delete(id);
          library.set(id, { id, file, title: name || new URL(config.url).hostname });
          await deploy(serial, { id, file });
        });
      }
      default: throw new Error("Unknown command");
    }
  }

  const token = randomUUID();
  return createServer(async (req, res) => {
    const host = "127.0.0.1:" + req.socket.localPort;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.headers.host !== host) return void res.writeHead(403).end();
    const path = req.url!;
    try {
      const asset = assets.get(path);
      if (req.method === "GET" && asset) {
        const body = readFileSync(join(root, "cli/studio", asset), "utf8").replace("__TOKEN__", token);
        res.setHeader("Content-Type", types[Array.from(assets.keys()).indexOf(path)] + "; charset=utf-8");
        return void res.end(body);
      }
      if (req.method === "GET" && path === "/health") return void res.end("Site2TV");
      if (req.method !== "POST" || req.headers.origin !== "http://" + host || req.headers["x-studio"] !== token)
        return void res.writeHead(403).end();
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 8_000_000) throw new Error("Select a banner smaller than 5 MB.");
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(await api(path, JSON.parse(body))));
    } catch (e) {
      res.writeHead(400).end(JSON.stringify({ error: message(e) }));
    }
  });
}

export function startStudio() {
  const url = "http://127.0.0.1:43127";
  function open() {
    console.log("Site2TV • " + url + "\nKeep this window open while building. Press Ctrl+C to stop.");
    if (process.platform === "darwin") execFile("open", [url], () => {});
    else if (process.platform === "linux" && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY))
      execFile("xdg-open", [url], () => {});
  }
  return studio().on("error", async (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE" && await fetch(url + "/health").then(r => r.text()).catch(() => "") === "Site2TV") open();
    else { console.error(error.message); process.exitCode = 1; }
  }).listen(43127, "127.0.0.1", open);
}

if (import.meta.main) startStudio();
