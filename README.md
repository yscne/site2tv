# Site2TV

Site2TV turns a video website into a signed Android TV APK. Browse with a
D-pad, open videos in a WebView, and use site profiles to add a native home
screen or play matching unprotected streams with Android Media3.

## Build and open an app on your TV

On macOS, double-click **Site2TV.command** in Finder. The first launch installs
dependencies if needed. From a terminal, you can also run `npm start` to launch
the web UI on `http://127.0.0.1:43127` (it opens automatically on macOS; on
other platforms, open that address in your browser). Building an APK requires
Node.js 24+, JDK 17, and the Android SDK — see [Command line](#command-line).
Keep the Terminal window open until the build finishes. Press Control+C to stop.

1. Paste a trusted website address. Leave the name blank to use the site’s name.
2. Check the TV name. A single connected physical device is selected
   automatically. Choose **Save to this computer only** to skip installation.
   Expand **Optional settings** if you want to change the profile or picture.
3. Click **Install & open on TV** or **Create & save app**. Installing updates any existing app with
   the same package ID. Different paths on the same domain share an app.

If the TV is missing, enable debugging, connect both devices to the same Wi-Fi,
and use **Connect it here**. Accept the prompt on the TV and refresh. Devices that
require wireless pairing must first be paired with ADB.

APKs stay in `dist/`. The **Saved apps** list lasts until the server stops.
Use it to retry installation or reveal a file in Finder. The web UI listens
only on this computer. The sample tile is illustrative unless you upload a banner.

## Command line

Use Node.js 24 or newer. From the project root, run

```sh
npm ci
node cli/src/main.ts --help
```

You can preview a site immediately. Building an APK also requires JDK 17,
Android SDK platform 37.2, build tools 36.0.0 and platform tools. Set
`ANDROID_HOME` to the SDK directory.

## Preview a site offline

```sh
node cli/src/main.ts preview archive.org
node cli/src/main.ts preview tube.example --profile peertube
node cli/src/main.ts preview archive.org --profile none
```

Preview prints JSON with the Android application ID, selected profile, and
resolved page and feed addresses. A null name means the build will read the
site's name. Preview skips site requests, artwork, theme color, and signing.
It needs no Android SDK and cannot verify that feeds are reachable.

Bundled profiles match hosts and their subdomains. Pass a JSON file to
`--profile` to try your own. See [PeerTube](profiles/peertube.json) and the
[profile schema](profiles/schema.json). An explicit path, query, or fragment
takes precedence over the profile's start page.

## Build and install

```sh
node cli/src/main.ts doctor
node cli/src/main.ts build archive.org --out library.apk
node cli/src/main.ts install library.apk --device 192.168.1.50
```

Run doctor to check Java, Android SDK packages, and connected devices.
Replace the example IP with your TV's debugging address or omit the device
option for a single connected ADB device. Back up the signing key created
on the first build so you can update installed apps.

## Development

Follow the [contributing guide](CONTRIBUTING.md) to install Chromium, generate
test media, and run the browser and Android tests. The [GitHub Actions workflow](.github/workflows/checks.yml)
checks pull requests and pushes to main, including a debug APK build.

## Native playback

The app tries Media3 for compatible unprotected HTTPS HLS, DASH and MP4
streams observed by WebView. It uses the website player when there is no
suitable source or native playback fails. Stream startup still depends on
the site and network. The app does not remove DRM or supply credentials.

## Built-in network filtering

New APKs include an offline domain filter for WebView requests, service worker
requests and Media3 data sources. A match includes subdomains. Rules are checked
before playback detection. The app does not contact a remote filtering service.
This is a host filter, not the uBlock Origin browser extension. It does not
interpret cosmetic filters, scriptlets, path rules or exception rules. It can
miss first-party telemetry, WebSockets, redirects, ads stitched into video and
requests outside these clients. Blocking a shared domain can affect site features.

Run `npm run filters` to refresh the bundled lists, review the diff, run
`npm run test:android`, then rebuild the APK. The TV does not auto-update lists.
The generated list uses unconditional domain rules from
[uBlock Origin uAssets](https://github.com/uBlockOrigin/uAssets) and
[EasyList and EasyPrivacy](https://easylist.to/). Filter data is distributed
under GPLv3. See the bundled [notice](shell/app/src/main/assets/filters/NOTICE.txt)
and [license](shell/app/src/main/assets/filters/COPYING).
