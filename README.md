# Site2TV

Turn any video website into a signed Android TV APK. Browse with a D-pad,
watch in WebView, and use site profiles to add a native home screen or play
compatible unprotected streams with Android Media3.

## Quick start (macOS & Linux)

Run this one command in your terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/yscne/site2tv/main/install.sh | bash
```

It installs Site2TV to `~/.site2tv/app`, adds the `site2tv` command, checks
your build tools, and opens the web UI in your browser. Press `Ctrl+C` to stop.

Next time, just run:

```sh
site2tv
```

Re-run the install command anytime to update. Pass `--no-start` (`... | bash -s -- --no-start`)
to install without launching the UI right away.

## Requirements

- **To run the UI & preview sites:** Git and Node.js 24+ (with `npm`).
- **To build & install APKs:** JDK 17, Android SDK platform `37.2`,
  build tools `36.0.0`, and platform tools (`adb`). Set `ANDROID_HOME` if your
  SDK is in a custom location.

Run `site2tv doctor` to see what is installed and what is missing.

## Build and open an app on your TV

1. Paste a trusted website address. Leave the name blank to use the site’s name.
2. Check your TV in the dropdown (a single connected physical device is picked
   automatically), or choose **Save to this computer only**.
   Expand **Optional settings** to change the profile or upload a banner.
3. Click **Install & open on TV** or **Create & save app**. Installing updates
   any existing app with the same package ID; different paths on the same
   domain share one app.

If your TV isn't listed, turn on debugging on the TV, connect both devices to
the same Wi-Fi, and use **Connect it here**. Accept the prompt on the TV and
refresh. Devices that require wireless pairing must be paired with ADB first.

Generated APKs are saved in the app's `dist/` folder (`~/.site2tv/app/dist/`
when installed with the command above). **Saved apps** lasts until you stop
Site2TV; use it to retry installation or reveal a file in Finder on macOS. The
web UI listens only on `127.0.0.1:43127`. The sample tile is illustrative unless
you upload a banner.

Back up `~/.site2tv/` after your first build — it holds the signing key needed
to update installed apps.

## Terminal commands

| Command | What it does |
| --- | --- |
| `site2tv` | Open the web UI |
| `site2tv doctor` | Check Java, Android SDK, signing key, and connected TVs |
| `site2tv preview <url>` | Print package ID, profile, and feed URLs offline (no SDK needed) |
| `site2tv build <url> --out app.apk` | Build a signed APK |
| `site2tv install app.apk --device <ip>` | Install an APK over ADB |
| `site2tv --help` | Show all flags |

Examples:

```sh
site2tv preview archive.org
site2tv preview tube.example --profile peertube
site2tv preview archive.org --profile none
site2tv build archive.org --out library.apk
site2tv install library.apk --device 192.168.1.50
```

Bundled profiles match hosts and their subdomains. Pass a JSON file to
`--profile` to try your own — see [PeerTube](profiles/peertube.json) and the
[profile schema](profiles/schema.json). An explicit path, query, or fragment
takes precedence over the profile's start page.

## Run from a local clone

```sh
git clone https://github.com/yscne/site2tv.git
cd site2tv
./install.sh
```

Or run `npm ci && npm start` without installing the global launcher. On macOS,
you can also double-click **Site2TV.command** in Finder.

## Native playback

The app tries Media3 for compatible unprotected HTTPS HLS, DASH and MP4
streams observed by WebView. It falls back to the website player when there is
no suitable source or native playback fails. Stream startup still depends on
the site and network. The app does not remove DRM or supply credentials.

## Built-in network filtering

New APKs include an offline domain filter for WebView requests, service worker
requests and Media3 data sources. Matches include subdomains and are checked
before playback detection. The app does not contact a remote filtering service.
This is a host filter, not the uBlock Origin browser extension: it does not
interpret cosmetic filters, scriptlets, path rules or exception rules, and it can
miss first-party telemetry, WebSockets, redirects, ads stitched into video and
requests outside these clients. Blocking a shared domain can affect site features.

Run `npm run filters` to refresh the bundled lists, review the diff, run
`npm run test:android`, then rebuild the APK. The TV does not auto-update lists.
The generated list uses unconditional domain rules from
[uBlock Origin uAssets](https://github.com/uBlockOrigin/uAssets) and
[EasyList and EasyPrivacy](https://easylist.to/). Filter data is distributed
under GPLv3. See the bundled [notice](shell/app/src/main/assets/filters/NOTICE.txt)
and [license](shell/app/src/main/assets/filters/COPYING).

## Development

Follow the [contributing guide](CONTRIBUTING.md) to install Chromium, generate
test media, and run the browser and Android tests. The [GitHub Actions workflow](.github/workflows/checks.yml)
checks pull requests and pushes to `main`, including a debug APK build.
