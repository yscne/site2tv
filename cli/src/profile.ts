// A profile tunes the app for one site. Everything in it is optional.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";

const PROFILES = resolve(import.meta.dirname, "../../profiles");

const Host = z.string().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)*$/, "must be a bare host name such as example.com");
const Address = z.string().min(1).describe("Full address, or one relative to the site");
const Selector = z.string().min(1);
const Pattern = z.string().min(1).refine((text) => {
  try {
    new RegExp(text);
    return true;
  } catch {
    return false;
  }
}, "is not a valid regular expression");

const JsonRow = z
  .strictObject({
    title: z.string().min(1),
    json: Address.describe("JSON feed to read"),
    items: z.string().describe("Dotted path to the list, empty when the feed itself is the list"),
    link: z.string().min(1).describe("Page of an item, for example /watch/{id}"),
    label: z.string().min(1).describe("Name of an item, for example {title}"),
    image: z.string().min(1).optional().describe("Picture of an item, for example {thumbnails.0.url}"),
  })
  .describe("Row filled from a JSON feed. Braces hold dotted paths into each item.");

const PageRow = z
  .strictObject({
    title: z.string().min(1),
    page: Address.describe("Page of the site to read"),
    items: Selector.describe("Selector for each card"),
    link: Selector.describe("Selector inside the card, optionally with @attribute. Default attribute: href"),
    label: Selector.describe("Selector inside the card, optionally with @attribute. Default: its text"),
    image: Selector.optional().describe("Selector inside the card, optionally with @attribute. Default: its picture"),
  })
  .describe("Row read from a web page with CSS selectors. A bare @attribute means the card itself.");

export const Profile = z.strictObject({
  $schema: z.string().optional(),
  match: z.array(Host).min(1).optional().describe("Sites that use this profile by themselves, subdomains included"),
  name: z.string().min(1).optional().describe("Name of the app"),
  start: Address.optional().describe("Page to open first"),
  allow: z.array(Host).optional().describe("Other sites the app may open without asking"),
  userAgent: z.string().min(1).optional(),
  viewportWidth: z.int().min(320).max(3840).optional().describe("Page width in CSS pixels. TVs use 960 by default"),
  css: z.string().optional().describe("Extra styles for every page"),
  focusable: z.array(Selector).optional().describe("Elements the remote must reach but the app does not find"),
  hidden: z.array(Selector).optional().describe("Elements to remove from every page"),
  player: Selector.optional().describe("The main video, or the box around it"),
  rows: z.array(z.union([JsonRow, PageRow])).min(1).optional().describe("Rows of the native home screen"),
  stream: Pattern.optional().describe(
    "Regular expression for the address of an unprotected HLS, DASH or MP4 stream. Matching videos play in Android's own player",
  ),
});
export type Profile = z.infer<typeof Profile>;

export function parseProfile(text: string, source: string): Profile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`${source} is not valid JSON: ${(error as Error).message}`);
  }
  const result = Profile.safeParse(data);
  if (!result.success) throw new Error(`${source} has mistakes:\n${z.prettifyError(result.error)}`);
  return result.data;
}

const load = (file: string) => parseProfile(readFileSync(file, "utf8"), file);

const matches = (profile: Profile, host: string) =>
  !!profile.match?.some((known) => host === known || host.endsWith(`.${known}`));

/** `wanted` is a file, the name of a bundled profile, or "none". Without it the site decides. */
export function findProfile(host: string, wanted?: string): { name: string; profile: Profile } | null {
  if (wanted === "none") return null;
  const names = readdirSync(PROFILES)
    .filter((file) => file.endsWith(".json") && file !== "schema.json")
    .map((file) => file.slice(0, -5));
  if (wanted) {
    if (names.includes(wanted)) return { name: wanted, profile: load(join(PROFILES, `${wanted}.json`)) };
    if (existsSync(wanted)) return { name: wanted, profile: load(wanted) };
    throw new Error(`No profile "${wanted}". Give a file, "none", or one of: ${names.join(", ")}`);
  }
  for (const name of names) {
    const profile = load(join(PROFILES, `${name}.json`));
    if (matches(profile, host)) return { name, profile };
  }
  return null;
}

/** What the app reads at start. Addresses are made absolute here, so a profile can serve many sites. */
export function appConfig(url: URL, profile: Profile = {}) {
  const { allow, userAgent, stream, rows, css, hidden, focusable, player, viewportWidth } = profile;
  const absolute = (address: string) => new URL(address, url).href;
  return {
    url: url.href,
    allow,
    userAgent,
    stream,
    rows: rows?.map((row) => ("json" in row ? { ...row, json: absolute(row.json) } : { ...row, page: absolute(row.page) })),
    page: { css, hidden, focusable, player, viewportWidth },
  };
}

if (import.meta.main) {
  // `npm run schema`: lets editors check and complete profiles while they are being written.
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(PROFILES, "schema.json"), `${JSON.stringify(z.toJSONSchema(Profile), null, 2)}\n`);
}
