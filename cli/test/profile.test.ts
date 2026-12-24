import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { appConfig, findProfile, parseProfile, Profile } from "../src/profile.ts";

describe("findProfile", () => {
  it("picks a bundled profile by site, subdomains included", () => {
    expect(findProfile("archive.org")?.name).toBe("internet-archive");
    expect(findProfile("www.archive.org")?.name).toBe("internet-archive");
    expect(findProfile("notarchive.org")).toBeNull();
  });
  it("can be told which one, or none", () => {
    expect(findProfile("tube.test", "peertube")?.name).toBe("peertube");
    expect(findProfile("archive.org", "none")).toBeNull();
    expect(() => findProfile("tube.test", "nope")).toThrow(/internet-archive, peertube/);
  });
});

describe("parseProfile", () => {
  const parse = (data: unknown) => parseProfile(JSON.stringify(data), "x.json");
  it("explains mistakes", () => {
    expect(() => parse({ hiden: [".ad"] })).toThrow(/hiden/);
    expect(() => parse({ stream: "(" })).toThrow(/regular expression/);
    expect(() => parse({ match: ["https://a.test/"] })).toThrow(/bare host name/);
    expect(() => parse({ rows: [{ title: "A", json: "/a", page: "/b", items: "x", link: "x", label: "x" }] })).toThrow();
    expect(() => parseProfile("{", "x.json")).toThrow(/x\.json is not valid JSON/);
  });
  it("accepts every bundled profile", () => {
    const files = readdirSync("profiles").filter((f) => f !== "schema.json");
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const file of files) parseProfile(readFileSync(`profiles/${file}`, "utf8"), file);
  });
});

it("makes row addresses absolute, so one profile serves many sites", () => {
  const { profile } = findProfile("x.test", "peertube")!;
  const config = appConfig(new URL("https://tube.test/home"), profile);
  expect(config.rows![0]).toMatchObject({ json: expect.stringMatching(/^https:\/\/tube\.test\/api\/v1\/videos\?/) });
});

it("keeps the published schema up to date (npm run schema)", () => {
  expect(JSON.parse(readFileSync("profiles/schema.json", "utf8"))).toEqual(JSON.parse(JSON.stringify(z.toJSONSchema(Profile))));
});
