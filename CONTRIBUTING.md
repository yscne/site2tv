# Contributing to Site2TV

Start from main and create a branch for one change. Use Node.js 24 or newer,
npm and FFmpeg with H.264 support. From the project root, run

```sh
npm ci
npx playwright-core install chromium
npm run media
npm run check
```

The media script creates local MP4, HLS and DASH samples. The browser tests
rebuild the engine and run two fixture servers on ports 18001 and 18002.
Stop any standalone fixture server before running the tests.

## Where changes belong

| Area | Source | Verification |
| --- | --- | --- |
| Commands, APK packaging and profile validation | `cli/src` | `cli/test` |
| Focus, frame routing and video controls | `engine/src` | `engine/test` and `e2e/engine.test.ts` |
| Android UI, WebView and playback | `shell/app/src` | `npm run test:android` and TV scenarios |
| Site-specific settings | `profiles` | Preview the profile and test a representative page |

Add a regression test for a fix. Prefer a local example in `fixtures` over
a live website for automated tests. Run `npm run schema` after changing the
profile definition and include the updated schema in the same change.

## Test on Android TV

Set ANDROID_HOME to your SDK directory. Install JDK 17, Android platform 37.2,
build tools 36.0.0 and platform tools. Connect a dedicated test TV or emulator
with debugging enabled. With one device connected, run

```sh
npm run engine
npm run test:android
(cd shell && ./gradlew :app:installDebug)
npm run test:tv
```

The TV suite sends remote keys and clears the development app's data.
Keep the default development package for these tests. Include the device and
WebView versions in your pull request when reporting TV behavior.

Keep generated APKs, credentials and signing material out of commits and logs.
