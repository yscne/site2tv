#!/bin/sh
# Creates (once) and boots the Android TV emulator used by the e2e tests.
set -e
export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
IMAGE="system-images;android-34;android-tv;arm64-v8a"
AVD=site2tv_tv
PORT=5580
ADB="$ANDROID_HOME/platform-tools/adb"
LOG="${TMPDIR:-/tmp}/site2tv-emulator.log"

if ! "$ANDROID_HOME/emulator/emulator" -list-avds | grep -qx "$AVD"; then
  echo no | "$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager" create avd -n "$AVD" -k "$IMAGE" -d tv_1080p
fi

if ! "$ADB" devices | grep -q "emulator-$PORT"; then
  nohup "$ANDROID_HOME/emulator/emulator" -avd "$AVD" -port "$PORT" -memory 2048 -no-window -no-snapshot-save \
    -no-boot-anim -gpu swiftshader_indirect >"$LOG" 2>&1 &
  echo "emulator pid $!"
fi

tries=0
until [ "$("$ADB" -s "emulator-$PORT" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]; do
  tries=$((tries + 1))
  [ "$tries" -lt 90 ] || { echo "Emulator did not boot in 3 minutes. Log: $LOG"; tail -5 "$LOG"; exit 1; }
  sleep 2
done
echo "ready: emulator-$PORT"
"$ADB" -s "emulator-$PORT" shell dumpsys webviewupdate | grep -m1 "Current WebView package"
