# Site2TV

Site2TV turns a video website into a signed Android TV APK. Browse with a
D-pad, open videos in a WebView, and use site profiles to add a native home
screen or play matching unprotected streams with Android Media3.

## Quick start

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
