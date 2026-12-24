import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { buildEngine } from "../../scripts/build-engine.ts";
import { gradle, HOME, requireSdk, signingKey } from "./android.ts";
import { fitBanner, renderBanner, renderIcon } from "./artwork.ts";
import { appConfig, findProfile } from "./profile.ts";
import { inspect, packageId, parseSiteUrl } from "./site.ts";

const SHELL = resolve(import.meta.dirname, "../../shell");

export interface BuildOptions {
  name?: string;
  profile?: string;
  banner?: string | Buffer;
  out?: string;
  log: (line: string) => void;
}

/** Plain HTTP stays off unless the site itself has nothing better. */
export function networkRules(url: URL): string {
  const rule =
    url.protocol === "http:"
      ? `<domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="true">${url.hostname}</domain></domain-config>`
      : "";
  return `<?xml version="1.0" encoding="utf-8"?>\n<network-security-config>${rule}</network-security-config>\n`;
}

export function previewApp(address: string, options: Pick<BuildOptions, "profile" | "name"> = {}) {
  let url = parseSiteUrl(address);
  const found = findProfile(url.hostname, options.profile);
  const start = found?.profile.start;
  // An address with a path of its own is a wish to start there.
  if (start && url.pathname === "/" && !url.search && !url.hash) url = new URL(start, url);
  const config = appConfig(url, found?.profile);
  return {
    id: packageId(url.hostname),
    profile: found?.name ?? null,
    name: options.name ?? found?.profile.name ?? null,
    config,
  };
}

export async function buildApp(address: string, options: BuildOptions): Promise<string> {
  requireSdk();
  const { id, profile, name, config } = previewApp(address, options);
  if (profile) options.log(`Using profile "${profile}"`);
  const url = new URL(config.url);
  options.log(`Reading ${url.href}`);
  const site = await inspect(url);
  site.name = name ?? site.name;

  options.log(`Preparing "${site.name}" (${id})`);
  const generated = join(HOME, "sites", id);
  rmSync(generated, { recursive: true, force: true });
  const write = (path: string, data: string | Buffer) => {
    mkdirSync(join(generated, path, ".."), { recursive: true });
    writeFileSync(join(generated, path), data);
  };
  const icon = await renderIcon(site);
  write("res/drawable-xhdpi/icon.png", icon);
  write("res/drawable-xhdpi/banner.png", options.banner ? await fitBanner(options.banner) : await renderBanner(site, icon));
  write("res/xml/network.xml", networkRules(url));
  write("assets/site2tv.json", JSON.stringify({ ...config, color: site.color }, null, 2));

  const key = await signingKey();
  if (key.created) options.log(`Created a signing key in ${HOME}. Back it up: without it, installed apps cannot be updated.`);

  options.log("Building the APK");
  await buildEngine();
  await gradle(
    SHELL,
    [
      ":app:assembleRelease",
      `-Psite2tv.generated=${generated}`,
      `-Psite2tv.applicationId=${id}`,
      `-Psite2tv.name=${androidString(site.name)}`,
      // Minutes since 1970, so every rebuild counts as an update.
      `-Psite2tv.versionCode=${Math.floor(Date.now() / 60_000)}`,
    ],
    { SITE2TV_KEYSTORE: key.store, SITE2TV_KEY_PASSWORD: key.password },
  );

  const output = join(SHELL, "app/build/outputs/apk/release");
  const { elements } = JSON.parse(readFileSync(join(output, "output-metadata.json"), "utf8"));
  const target = resolve(options.out ?? `${id.replace(/^tv\.site2\./, "")}.apk`);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(join(output, elements[0].outputFile), target);
  return target;
}

/** Android string resources treat quotes, apostrophes, @ and ? specially. */
export function androidString(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/(['"])/g, "\\$1").replace(/^([@?])/, "\\$1");
}
