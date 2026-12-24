import { expect, it } from "vitest";
import { previewApp } from "../src/build.ts";

it("resolves the default page and feeds offline", () => {
  const plan = previewApp("archive.org");
  expect(plan).toMatchObject({
    id: "tv.site2.org.archive",
    name: "Internet Archive",
    profile: "internet-archive",
    config: { url: "https://archive.org/details/movies" },
  });
  expect(plan.config.rows![0]).toMatchObject({ json: expect.stringMatching(/^https:\/\/archive\.org\//) });
});

it.each(["/details/music", "/?q=test", "/#/watch"])("keeps explicit navigation to %s", (path) => {
  expect(previewApp("archive.org" + path).config.url).toBe("https://archive.org" + path);
});

it("applies CLI overrides", () => {
  const plan = previewApp("archive.org", { name: "Library", profile: "none" });
  expect(plan).toMatchObject({ name: "Library", profile: null, config: { url: "https://archive.org/" } });
  expect(plan.config.rows).toBeUndefined();
});
