import { once } from "node:events";
import { chromium } from "playwright-core";
import { expect, it, vi } from "vitest";
import { endpoint, studio } from "../src/studio.ts";

it("accepts TV addresses with a default or explicit port", () => {
  expect(endpoint("192.168.1.10")).toBe("192.168.1.10:5555");
  expect(endpoint("192.168.1.10:39361")).toBe("192.168.1.10:39361");
  for (const value of ["-a", "10.1.1.1:65536", "10.1.1.1:0", "10.1.1.1:5555:2"])
    expect(() => endpoint(value)).toThrow();
});

it("prefers the TV, saves a disconnected build and retries without rebuilding", async () => {
  const tv = "192.168.1.10:5555";
  let online = true;
  const adb = vi.fn(async (...args: string[]) => {
    if (args[0] === "devices") return "List of devices attached\nemulator-5554 device model:Android_TV\n" +
      (online ? tv + " device model:Living_Room\n" : "");
    if (args[0] === "connect") {
      online = true;
      return "connected to " + tv;
    }
    return args[2] === "install" ? "Success" : "Status: ok";
  });
  const build = vi.fn(async () => {
    online = false;
    return "/tmp/test.apk";
  });
  const server = studio(adb, build).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing port");
  const url = "http://127.0.0.1:" + address.port;
  const browser = await chromium.launch();
  try {
    expect((await fetch(url + "/build", { method: "POST" })).status).toBe(403);
    const page = await browser.newPage();
    await page.goto(url);
    await page.waitForSelector("#tv option:nth-child(3)", { state: "attached" });
    expect(await page.inputValue("#tv")).toBe(tv);
    await page.click("#help");
    await page.getByText("Use your remote", { exact: true }).click();
    expect(await page.getAttribute("#url", "placeholder")).toBe("Example: example.com");
    await page.click("#closeGuide");
    await page.selectOption("#tv", "");
    await page.click("#refresh");
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>("#refresh")!.disabled);
    expect(await page.inputValue("#tv")).toBe("");
    expect(await page.textContent("#before")).toContain("app file");
    await page.selectOption("#tv", tv);
    expect(await page.textContent("#before")).toContain("Living Room");
    await page.click("#example");
    await expect.poll(() => page.textContent("#title")).toBe("Internet Archive");
    await page.click("#submit");
    await expect.poll(() => page.textContent("#next")).toContain("TV disconnected");
    expect(adb.mock.calls.every(args => args[0] === "devices")).toBe(true);
    await page.click("#connect");
    await page.getByText("My TV shows a pairing code").click();
    expect(await page.locator("#pair").innerText()).toContain("six-digit code");
    await page.fill("#address", "192.168.1.10");
    await page.click("#network .primary");
    await page.getByRole("button", { name: "Install & open", exact: true }).click();
    await page.getByText("App opened on TV").waitFor();
    expect(build).toHaveBeenCalledTimes(1);
    expect(adb).toHaveBeenCalledWith("-s", tv, "install", "-r", "/tmp/test.apk");
    expect(adb).toHaveBeenCalledWith("-s", tv, "shell", "am", "start", "-W", "-n", "tv.site2.org.archive/tv.site2.shell.MainActivity");
    await page.selectOption("#tv", "");
    const install = page.getByRole("button", { name: "Install & open", exact: true });
    expect(await install.isVisible()).toBe(true);
    expect(await install.isDisabled()).toBe(true);
    await page.getByText("Choose or connect a TV in step 2").click();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("tv");
    const callsBeforeSave = adb.mock.calls.length;
    await page.getByRole("button", { name: "Create & save app" }).click();
    await expect.poll(() => page.textContent("#result")).toBe("App saved on this computer");
    expect(await page.textContent("#next")).toContain("Saved apps");
    expect(adb.mock.calls.length).toBe(callsBeforeSave);
    await page.setViewportSize({ width: 375, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  } finally {
    await browser.close();
    server.close();
  }
});
