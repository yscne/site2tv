/** What the tool learns about a website from its front page. */
export interface SiteInfo {
  url: string;
  name: string;
  color: string;
  /** Icon addresses, best first. */
  icons: string[];
}

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

export function get(url: string): Promise<Response> {
  return fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(20_000) });
}

/** Accepts `example.com` as well as full addresses. */
export function parseSiteUrl(input: string): URL {
  const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`Not a website address: ${input}`);
  return url;
}

/** `www.my-tube.org` becomes `tv.site2.org.my_tube`; the same site always gets the same ID. */
export function packageId(host: string): string {
  const labels = host.toLowerCase().replace(/^www\./, "").split(".").reverse();
  return ["tv.site2", ...labels.map((l) => l.replace(/[^a-z0-9]/g, "_").replace(/^(?![a-z])/, "s"))].join(".");
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(text: string): string {
  return text
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (all, hex, dec, name) => {
      const code = hex ? parseInt(hex, 16) : dec ? Number(dec) : 0;
      if (code) return code <= 0x10ffff ? String.fromCodePoint(code) : all;
      return ENTITIES[name?.toLowerCase()] ?? all;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function tags(html: string, tag: string): Record<string, string>[] {
  return [...html.matchAll(new RegExp(`<${tag}\\b((?:"[^"]*"|'[^']*'|[^'">])*)>`, "gi"))].map((m) => {
    const attributes: Record<string, string> = {};
    for (const a of m[1]!.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      attributes[a[1]!.toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? "");
    }
    return attributes;
  });
}

const largest = (sizes = "") =>
  /\bany\b/i.test(sizes) ? 512 : Math.max(0, ...[...sizes.matchAll(/(\d+)x\d+/gi)].map((m) => Number(m[1])));

export function readPage(html: string, base: string): SiteInfo & { manifest?: string } {
  const metas = tags(html, "meta");
  const links = tags(html, "link").filter((l) => l.href);
  const meta = (name: string) => metas.find((m) => (m.name ?? m.property)?.toLowerCase() === name)?.content;
  const resolve = (href: string) => (URL.canParse(href, base) ? new URL(href, base).href : null);

  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  const host = new URL(base).hostname.replace(/^www\./, "");
  const icons = links
    .filter((l) => /(^|\s)(icon|apple-touch-icon(-precomposed)?)(\s|$)/i.test(l.rel ?? ""))
    .map((l) => ({ href: resolve(l.href!), size: largest(l.sizes) || (/apple/i.test(l.rel!) ? 180 : 16) }))
    .filter((i): i is { href: string; size: number } => !!i.href)
    .sort((a, b) => b.size - a.size)
    .map((i) => i.href);
  const manifest = links.find((l) => l.rel?.toLowerCase() === "manifest")?.href;

  return {
    url: base,
    // "Watch free films | My Tube" is a poor launcher label; site name tags are made for this.
    name: meta("og:site_name") || meta("application-name") || title.split(/\s+[|–—·-]\s+|\s*:\s+/)[0] || host,
    color: /^#[0-9a-f]{6}$/i.exec(meta("theme-color") ?? "")?.[0] ?? "#1f2a44",
    icons,
    manifest: (manifest && resolve(manifest)) || undefined,
  };
}

export async function inspect(url: URL): Promise<SiteInfo> {
  const response = await get(url.href);
  if (!response.ok) throw new Error(`${url.href} answered ${response.status} ${response.statusText}`);
  const { manifest, ...info } = readPage(await response.text(), response.url || url.href);
  info.url = url.href;
  if (!manifest) return info;
  try {
    const data = (await (await get(manifest)).json()) as { icons?: { src: string; sizes?: string; purpose?: string }[] };
    const fromManifest = (data.icons ?? [])
      .filter((i) => URL.canParse(i.src, manifest) && i.purpose !== "monochrome")
      .sort((a, b) => largest(b.sizes) - largest(a.sizes))
      .map((i) => new URL(i.src, manifest).href);
    info.icons = [...fromManifest, ...info.icons];
  } catch {
    // A broken manifest only costs us an icon.
  }
  return info;
}
