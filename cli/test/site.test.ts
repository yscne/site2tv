import { describe, expect, it } from "vitest";
import { textColor } from "../src/artwork.ts";
import { androidString, networkRules } from "../src/build.ts";
import { packageId, parseSiteUrl, readPage } from "../src/site.ts";

describe("parseSiteUrl", () => {
  it("adds https and rejects other schemes", () => {
    expect(parseSiteUrl("archive.org/details/movies").href).toBe("https://archive.org/details/movies");
    expect(() => parseSiteUrl("file:///etc/passwd")).toThrow("Not a website");
  });
});

describe("packageId", () => {
  it.each([
    ["www.archive.org", "tv.site2.org.archive"],
    ["my-tube.co.uk", "tv.site2.uk.co.my_tube"],
    ["9tv.example", "tv.site2.example.s9tv"],
    ["127.0.0.1", "tv.site2.s1.s0.s0.s127"],
  ])("%s", (host, id) => {
    expect(packageId(host)).toBe(id);
    expect(id).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
  });
});

describe("readPage", () => {
  const read = (html: string) => readPage(html, "https://www.tube.test/home/");

  it("prefers the site name over the page title", () => {
    expect(read(`<title>Films &amp; more | Tube</title>`).name).toBe("Films & more");
    expect(read(`<title>x</title><meta property="og:site_name" content="Tube &#8211; TV">`).name).toBe("Tube – TV");
    expect(read("<title>Internet Archive: Digital Library of Free Movies</title>").name).toBe("Internet Archive");
    expect(read("").name).toBe("tube.test");
  });

  it("orders icons by size and resolves them", () => {
    const { icons, manifest, color } = read(`
      <link rel="shortcut icon" href="/favicon.ico">
      <link rel=icon sizes="192x192" href=big.png>
      <link rel="apple-touch-icon" href="//cdn.test/apple.png">
      <link rel="manifest" href="/m.json"><meta name="theme-color" content="#FF0000">`);
    expect(icons).toEqual([
      "https://www.tube.test/home/big.png",
      "https://cdn.test/apple.png",
      "https://www.tube.test/favicon.ico",
    ]);
    expect(manifest).toBe("https://www.tube.test/m.json");
    expect(color).toBe("#FF0000");
  });
});

it("allows plain HTTP only for HTTP sites", () => {
  expect(networkRules(new URL("https://a.test"))).not.toContain("cleartext");
  expect(networkRules(new URL("http://a.test"))).toContain(">a.test<");
});

it("escapes names for Android resources", () => {
  expect(androidString(`@Bob's "TV"`)).toBe(`\\@Bob\\'s \\"TV\\"`);
});

it("keeps banner text readable", () => {
  expect(textColor("#ffee00")).toBe("#111111");
  expect(textColor("#1f2a44")).toBe("#ffffff");
});
