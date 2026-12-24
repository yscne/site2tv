import sharp from "sharp";
import { get, type SiteInfo } from "./site.ts";

const escape = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function textColor(background: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(background.slice(i, i + 2), 16)) as [number, number, number];
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#111111" : "#ffffff";
}

async function letterIcon(site: SiteInfo, size: number): Promise<Buffer> {
  const letter = escape([...site.name][0]?.toUpperCase() ?? "?");
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
        <rect width="100%" height="100%" rx="${size / 5}" fill="${site.color}"/>
        <text x="50%" y="50%" dy=".36em" text-anchor="middle" font-family="Helvetica,Arial,sans-serif"
          font-weight="700" font-size="${size * 0.6}" fill="${textColor(site.color)}">${letter}</text></svg>`,
    ),
  ).png().toBuffer();
}

/** The site's own icon when it has a usable one, otherwise its first letter. */
export async function renderIcon(site: SiteInfo, size = 320): Promise<Buffer> {
  for (const address of site.icons.slice(0, 6)) {
    try {
      const response = await get(address);
      if (!response.ok) continue;
      const image = sharp(Buffer.from(await response.arrayBuffer()), { density: 300 });
      if (((await image.metadata()).width ?? 0) < 48) continue;
      return await image
        .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer();
    } catch {
      // Unreachable or unsupported (old .ico files): try the next one.
    }
  }
  return letterIcon(site, size);
}

/** The tile on the TV home screen: 320x180 dp, drawn at double size for 1080p TVs. */
export async function renderBanner(site: SiteInfo, icon: Buffer): Promise<Buffer> {
  const name = [...site.name].length > 22 ? `${[...site.name].slice(0, 21).join("")}…` : site.name;
  const fontSize = Math.min(64, Math.floor(620 / Math.max(6, [...name].length)));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">
    <defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${site.color}"/>
      <stop offset="1" stop-color="${site.color}" stop-opacity=".72"/></linearGradient></defs>
    <rect width="640" height="360" fill="#000"/><rect width="640" height="360" fill="url(#g)"/>
    <text x="232" y="180" dy=".35em" font-family="Helvetica,Arial,sans-serif" font-weight="700"
      font-size="${fontSize}" fill="${textColor(site.color)}">${escape(name)}</text></svg>`;
  const mark = await sharp(icon).resize(152, 152, { fit: "contain", background: "#0000" }).png().toBuffer();
  return sharp(Buffer.from(svg)).composite([{ input: mark, left: 48, top: 104 }]).png().toBuffer();
}

export const fitBanner = (file: string | Buffer) => sharp(file).resize(640, 360, { fit: "cover" }).png().toBuffer();
