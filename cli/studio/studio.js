"use strict";
const $ = id => document.getElementById(id);
const token = document.querySelector('meta[name="studio"]').content;
let busy = false;
let finder = false;
let apps = [];
let previewId = 0;
let timer;
let banner;
let readingBanner = false;
let savedOnly = false;
let looking = true;

async function api(path, input = {}) {
  const response = await fetch("/" + path, {
    method: "POST", headers: { "X-Studio": token, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (response.status === 403) throw Error("Site2TV restarted. Reload this tab.");
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  return data;
}

function error(text = "") {
  $("error").hidden = !text;
  $("error").textContent = text;
}
function settings() {
  return { url: $("url").value.trim(), name: $("name").value.trim() || undefined,
    profile: $("profile").value || undefined };
}

function preview() {
  if (!busy) $("progress").hidden = true;
  const id = ++previewId;
  const input = settings();
  const tile = name => {
    $("title").textContent = name || "Your app";
    $("mark").textContent = name ? [...name][0].toUpperCase() : "▶";
  };
  tile(input.name);
  clearTimeout(timer);
  error();
  $("url").setCustomValidity("");
  $("hint").textContent = input.url ? "Checking address…" : "Paste the link you normally open in your browser.";
  if (!input.url) return;
  timer = setTimeout(async () => {
    try {
      const data = await api("preview", input);
      if (id !== previewId) return;
      const host = new URL(data.url).hostname;
      tile(data.name || host);
      $("hint").textContent = "If you already have a Site2TV app for " + host + ", installing will update it.";
    } catch {
      if (id === previewId) $("hint").textContent = "Check the address. Try a link like https://archive.org.";
    }
  }, 200);
}

function destination() {
  const tv = $("tv");
  const device = tv.selectedOptions[0]?.textContent.split(" · ")[0];
  $("actionTitle").textContent = tv.value ? "Create and install" : "Create your app";
  $("submit").textContent = busy ? "Working…" : tv.value ? "Install & open on TV" : "Create & save app";
  $("before").textContent = tv.value
    ? "The app will open on " + device + ". Keep the TV on and this window open. This can take a few minutes."
    : "This saves an app file (APK) on this computer. To install it now, choose a TV in step 2.";
  $("submit").disabled = looking || readingBanner;
  $("apps").replaceChildren();
  if (!apps.length) $("apps").textContent = "Your saved apps will appear here. You can install them again without starting over.";
  for (const app of apps) {
    const row = document.createElement("div");
    row.className = "row";
    const label = document.createElement("b");
    label.textContent = app.title;
    const path = document.createElement("small");
    path.textContent = app.file;
    label.append(path);
    if (finder) {
      const reveal = document.createElement("button");
      reveal.className = "link";
      reveal.textContent = "Show in Finder";
      reveal.onclick = () => api("reveal", app.id).catch(e => error(e.message));
      label.append(reveal);
    }
    const install = document.createElement("button");
    install.className = "link";
    install.textContent = "Install & open";
    install.disabled = busy || !tv.value || looking;
    if (!tv.value && !looking) {
      const choose = document.createElement("button");
      choose.className = "link";
      choose.textContent = "Choose or connect a TV in step 2";
      choose.onclick = () => {
        $("tv").scrollIntoView({ block: "center" });
        $("tv").focus({ preventScroll: true });
      };
      choose.disabled = busy;
      install.setAttribute("aria-describedby", "installHint-" + app.id);
      choose.id = "installHint-" + app.id;
      row.append(label, install);
      $("apps").append(row, choose);
      continue;
    }
    install.onclick = () => start("install", { id: app.id, serial: tv.value });
    row.append(label, install);
    $("apps").append(row);
  }
}

async function refresh(preferred) {
  const tv = $("tv");
  const selected = preferred ?? tv.value;
  looking = true;
  destination();
  $("refresh").disabled = true;
  try {
    const devices = await api("devices");
    const ready = devices.filter(d => d.state === "device");
    const real = ready.filter(d => !d.emulator);
    tv.replaceChildren(new Option("Save to this computer only", ""));
    for (const device of ready)
      tv.add(new Option((device.emulator ? "Test device (emulator) · " : "") + device.model + " · " + device.serial, device.serial));
    tv.value = selected || (!savedOnly && preferred === undefined && real.length === 1 ? real[0].serial : "");
    if (tv.selectedIndex < 0) tv.selectedIndex = 0;
    const pending = devices.filter(d => d.state !== "device").map(d =>
      d.serial + (d.state === "unauthorized" ? " · Accept the prompt on your TV." : " · Offline. Reconnect your TV."));
    if (preferred && tv.value !== preferred) {
      $("connection").textContent = "On your TV, allow this computer if asked. Then click Refresh and choose your TV.";
    } else {
      $("connection").textContent = pending.join(" ") || (real.length
        ? "Check the TV name before installing. Click Refresh if it’s missing."
        : "No TV connected. Connect one below or save the app for later.");
    }
  } catch (e) {
    $("connection").textContent = e.message.includes("SDK") ? "The Android tools are missing on this computer. Check the setup guide in the project’s README." : "Couldn’t check your TVs. Make sure Site2TV is running, then click Refresh.";
  } finally {
    looking = false;
    $("refresh").disabled = false;
    destination();
  }
}

function setBusy(value) {
  busy = value;
  $("fields").disabled = value;
  destination();
}
async function status(initial = false) {
  try {
    const data = await api("status");
    const { job } = data;
    finder = data.finder;
    apps = data.apps;
    setBusy(job.busy);
    $("progress").hidden = !job.busy && !job.error && (initial || !job.file);
    $("result").className = job.error ? "failed" : "";
    const last = job.lines.at(-1) || "";
    let title, tip;
    if (job.busy) {
      title = last.startsWith("Installing") ? "Installing on your TV…" :
        last.startsWith("Opening") ? "Opening your app…" :
        last.startsWith("Reading") ? "Opening the website…" : "Creating your app…";
      tip = "Keep this window open. You only need to press the button once.";
    } else if (job.error) {
      title = job.file ? "App saved on this computer" : "Couldn’t create the app";
      if (last.startsWith("Opening")) {
        tip = "Installation finished. Open Home → Apps on your TV and select your app.";
      } else if (/INSTALL_FAILED_INSUFFICIENT_STORAGE/i.test(job.error)) {
        tip = "Free up space on your TV, then click Install & open under Saved apps.";
      } else if (/INSTALL_FAILED_UPDATE_INCOMPATIBLE/i.test(job.error)) {
        tip = "This TV has a copy made with a different signing key. Use the computer that created the original app to update it.";
      } else if (job.file) {
        tip = "TV disconnected or installation failed. Check Wi-Fi, approve any TV prompt, then reconnect in step 2. Click Install & open under Saved apps.";
      } else if (/Android SDK|JAVA_HOME|java runtime|keytool/i.test(job.error)) {
        tip = "This computer needs Android or Java tools. See the setup instructions in the project’s README.";
      } else if (/fetch|answered|timeout|enotfound/i.test(job.error)) {
        tip = "Open the link in your browser. Check the spelling and your internet connection, then try again.";
      } else {
        tip = "Check the website address and any custom picture, then try again. Open Technical details for the error message.";
      }
    } else if (job.opened) {
      title = "App opened on TV";
      tip = "Use the arrows and OK on your remote. Next time, find your app under Home → Apps.";
    } else {
      title = "App saved on this computer";
      tip = "To install it, choose a TV in step 2 and click Install & open under Saved apps.";
    }
    $("result").textContent = title;
    $("next").textContent = tip;
    document.querySelector("progress").hidden = !job.busy;
    $("log").textContent = [...job.lines, job.error].filter(Boolean).join("\n");
    $("log").scrollTop = $("log").scrollHeight;
    if (job.busy) setTimeout(status, 700);
  } catch (e) {
    setBusy(false);
    error("Lost connection. Reopen Site2TV.command and reload this page. " + e.message);
  }
}
async function start(path, input) {
  if (busy) return;
  error();
  setBusy(true);
  try {
    await api(path, input);
    await status();
    $("progress").scrollIntoView({ block: "nearest", behavior: "smooth" });
  } catch (e) {
    error(e.message === "Invalid URL" || /website address|sign-in details/.test(e.message)
      ? "Check the link in step 1. Paste a website address like https://archive.org without any login details." : e.message);
    setBusy(false);
  }
}

$("builder").onsubmit = e => {
  e.preventDefault();
  if (!$("url").value.trim()) return error("Paste a website address in step 1.");
  start("build", { ...settings(), serial: $("tv").value, banner });
};
$("url").oninput = $("name").oninput = $("profile").onchange = preview;
$("example").onclick = () => { $("url").value = "archive.org"; preview(); };
$("banner").onchange = () => {
  readingBanner = false;
  $("submit").disabled = looking;
  const file = $("banner").files[0];
  banner = undefined;
  $("image").hidden = true;
  error();
  if (!file) return;
  if (file.size > 5000000 || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    $("banner").value = "";
    return error("Select a PNG, JPEG or WebP under 5 MB.");
  }
  const reader = new FileReader();
  readingBanner = true;
  $("submit").disabled = true;
  reader.onloadend = () => {
    if ($("banner").files[0] !== file) return;
    readingBanner = false;
    $("submit").disabled = looking;
    if (!reader.result) return error("Could not read banner.");
    banner = reader.result;
    $("image").src = banner;
    $("image").hidden = false;
  };
  reader.readAsDataURL(file);
};
$("closeConnect").onclick = () => $("pair").close();
$("closeGuide").onclick = () => $("guide").close();
$("help").onclick = () => $("guide").showModal();
$("tv").onchange = () => { savedOnly = !$("tv").value; destination(); };
$("refresh").onclick = () => refresh();
$("connect").onclick = () => {
  $("address").value = localStorage.getItem("tvAddress") || "";
  $("problem").textContent = "";
  $("pair").showModal();
  $("pair").scrollTop = 0;
};
$("cancel").onclick = () => $("pair").close();
$("network").onsubmit = async e => {
  e.preventDefault();
  const button = e.submitter;
  button.disabled = true;
  $("problem").textContent = "Connecting…";
  try {
    const address = await api("connect", $("address").value);
    localStorage.setItem("tvAddress", address);
    savedOnly = false;
    await refresh(address);
    $("pair").close();
  } catch (err) {
    $("problem").textContent = err.message.includes("IPv4")
      ? "Copy the address shown on your TV. It should look like 192.168.1.9:34481."
      : "Couldn’t connect. Check both devices are on the same Wi-Fi. Copy the current address from Wireless debugging. If you see a pairing code, follow the pairing steps above.";
  } finally {
    button.disabled = false;
  }
};
refresh();
status(true);
