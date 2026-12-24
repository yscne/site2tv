import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const sources = {
  easylist: "https://easylist.to/easylist/easylist.txt",
  easyprivacy: "https://easylist.to/easylist/easyprivacy.txt",
  ads: "https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt",
  privacy: "https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/privacy.txt",
};

// Only unconditional host rules. Never widen a site-, resource- or path-specific rule.
export function domains(text: string): string[] {
  const found: string[] = [];
  let depth = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("!#if ")) depth++;
    if (line.startsWith("!#endif")) depth = Math.max(0, depth - 1);
    if (depth) continue;
    const host = /^\|\|([a-z0-9-]+(?:\.[a-z0-9-]+)+)\^$/.exec(line)?.[1];
    if (host) found.push(host);
  }
  return found;
}

if (import.meta.main) {
  const out = resolve(import.meta.dirname, "../shell/app/src/main/assets/filters");
  const lists = await Promise.all(Object.entries(sources).map(async ([name, url]) => {
    const load = async () => {
      const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw Error(url + " " + response.status);
      return response.text();
    };
    const text = process.argv[2] ? readFileSync(join(process.argv[2], name), "utf8") : await load();
    const hosts = domains(text);
    if (!text.includes("! Title:") || hosts.length < (name.startsWith("easy") ? 10000 : 1))
      throw Error("Incomplete list " + name);
    return { url, hosts };
  }));
  const hosts = [...new Set(lists.flatMap(l => l.hosts))].sort();
  writeFileSync(join(out, "domains.txt"), hosts.join("\n") + "\n");
  writeFileSync(join(out, "NOTICE.txt"), [
    "Domain list adapted by Site2TV on " + new Date().toISOString().slice(0, 10),
    "Derived from The EasyList authors (https://easylist.to/) and uBlock Origin uAssets contributors.",
    "GPL version 3, see COPYING. The editable list is included in this APK as domains.txt.",
    "Extracted unconditional domain rules only, sorted and deduplicated. No affiliation or endorsement.",
    ...lists.map(l => l.url + " (" + l.hosts.length + " rules)"),
  ].join("\n") + "\n");
  console.log(hosts.length + " unique domains");
}
