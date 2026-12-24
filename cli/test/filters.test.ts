import { expect, it } from "vitest";
import { domains } from "../../scripts/update-filters.ts";

it("never turns conditional, path-specific or exception rules into global blocks", () => {
  expect(domains([
    "||ads.test^", "||site.test/ads", "||cdn.test^$script", "@@||good.test^",
    "!#if env_firefox", "||conditional.test^", "!#endif", "||tracker.test^",
  ].join("\n"))).toEqual(["ads.test", "tracker.test"]);
});
