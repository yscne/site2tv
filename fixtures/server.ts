// Test site on one origin (18001) with its video player on another (18002).
// The player reports what really happened to /beacon, independently of the engine.
import { createReadStream, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";

const root = import.meta.dirname;
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".json": "application/json",
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
  ".mpd": "application/dash+xml",
  ".m4s": "video/iso.segment",
};

export interface Beacon {
  event: string;
  origin: string;
  depth: number;
  paused?: boolean;
  time?: number;
  detail?: string;
}
export const beacons: Beacon[] = [];
/** Every path asked for, to see what really gets loaded. */
export const requests: string[] = [];

function sendFile(req: IncomingMessage, res: ServerResponse, file: string): void {
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    res.writeHead(404).end();
    return;
  }
  const headers = { "content-type": types[extname(file)] ?? "application/octet-stream", "accept-ranges": "bytes" };
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
  if (!range) {
    res.writeHead(200, { ...headers, "content-length": size });
    createReadStream(file).pipe(res);
    return;
  }
  const start = Number(range[1]);
  const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end) {
    res.writeHead(416, { "content-range": `bytes */${size}` }).end();
    return;
  }
  res.writeHead(206, { ...headers, "content-length": end - start + 1, "content-range": `bytes ${start}-${end}/${size}` });
  createReadStream(file, { start, end }).pipe(res);
}

function serve(folder: string, port: number) {
  return new Promise<ReturnType<typeof createServer>>((resolve) => {
    const server = createServer((req, res) => {
      const path = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname));
      requests.push(path);
      if (path === "/beacon") {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          const beacon = JSON.parse(body) as Beacon;
          beacons.push(beacon);
          if (process.argv.includes("--log")) console.log(JSON.stringify(beacon));
          res.writeHead(204).end();
        });
        return;
      }
      if (path.startsWith("/media/")) return sendFile(req, res, join(root, path));
      sendFile(req, res, join(root, folder, path.endsWith("/") ? `${path}index.html` : path));
    }).listen(port, "127.0.0.1", () => resolve(server));
  });
}

export async function startFixtures() {
  const servers = await Promise.all([serve("site", 18001), serve("player", 18002)]);
  return () => servers.forEach((s) => (s.closeAllConnections(), s.close()));
}

if (import.meta.main) {
  await startFixtures();
  console.log("site http://localhost:18001  player http://127.0.0.1:18002");
}
