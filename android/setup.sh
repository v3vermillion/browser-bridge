#!/usr/bin/env bash
# Puts Google's Android emulator with real Chrome on this machine and switches the phone on (docs/android.md).
#
#   bash android/setup.sh FOLDER [17|16]      FOLDER gets the emulator, the system image and the phone's own files
#
# Android 17 is the default. ANDROID_KEEP names a folder kept from one run to the next (.github/actions/phone): the
# machine's packages and the camera driver built for its kernel, so that a later start does not fetch and build them.
#
# Every file is a fixed build, checked against the checksum Google publishes for it, so the phone does not change
# under a session. Downloads, the machine's packages and the stand-in camera devices are made ready side by side.
# What happened is written to FOLDER/state (one line per part: seconds, what) and, if something failed, FOLDER/failed.
set -uo pipefail
HOME_DIR=$1; WHICH=${2:-17}; [ -n "$WHICH" ] || WHICH=17
mkdir -p "$HOME_DIR"; cd "$HOME_DIR" || exit 1
T0=$(date +%s); : > state
at() { echo "$(( $(date +%s) - T0 )) $*" >> state; }
stop() { echo "$*" > failed; at "failed: $*"; exit 1; }

GOOGLE=https://dl.google.com/android/repository
TOOLS=platform-tools_r37.0.3-linux.zip; TOOLS_SHA=e1579b288a7ae4e9bc28dedec6a154d78b3c04ed
# Each Android has the emulator build that draws it: on 37.3.10 the screen process of Android 17 stops again and
# again, and on 37.4.5 Chrome on Android 16 shows empty pages.
case "$WHICH" in
  16) API=android-36; IMAGE=x86_64-36_r07.zip; IMAGE_SHA=c6bf44bdcd885bb902b4ba752d111a073ad7a817
      EMULATOR=emulator-linux_x64-16970787.zip; EMULATOR_SHA=5f7314368fc6c05c937f6991bb4106214dc389e7 ;;
  17) API=android-37.2; IMAGE=x86_64-37.2_r08.zip; IMAGE_SHA=3bb0633af633263a067acfcb31ddc957bdea7656
      EMULATOR=emulator-linux_x64-17302827.zip; EMULATOR_SHA=353722f5ea175d007df3dab42df06b362f51bead ;;
  *) stop "there is no Android $WHICH here" ;;
esac

# get URL SHA1 INTO: fetched, checked and unpacked.
get() {
  local zip; zip=$(basename "$1"); mkdir -p "$3" zips
  if command -v aria2c >/dev/null; then aria2c -q -x 8 -s 8 --max-tries=4 -d zips -o "$zip" "$1" || return 1
  else curl -fsS --retry 4 -o "zips/$zip" "$1" || return 1; fi
  at "$zip fetched"
  sha1sum "zips/$zip" > "zips/$zip.sum" & local sum=$!
  unzip -q -o "zips/$zip" -d "$3" || return 1
  wait $sum; [ "$(cut -d' ' -f1 "zips/$zip.sum")" = "$2" ] || { echo "$zip is not the file Google published (checksum)" >&2; return 1; }
  rm -f "zips/$zip"; at "$zip unpacked"
}
packages() {
  sudo chmod 666 /dev/kvm || return 1
  local keep=${ANDROID_KEEP:-$PWD/keep} driver="devices=1 video_nr=0 card_label=back exclusive_caps=1"
  if [ -e "$keep/complete" ] && sudo dpkg -i "$keep"/*.deb >/dev/null 2>&1; then
    sudo modprobe videodev; sudo insmod "$keep"/v4l2loopback.ko* $driver
  else
    rm -rf "$keep"; mkdir -p "$keep"
    echo 'APT::Keep-Downloaded-Packages "true";' | sudo tee /etc/apt/apt.conf.d/99-bridge-keep >/dev/null
    sudo rm -f /var/cache/apt/archives/*.deb
    # With no list of packages from today the machine may ask for files that the mirror no longer has.
    sudo apt-get install -y -q libpulse0 >/dev/null 2>&1 || { sudo apt-get update -q >/dev/null 2>&1; sudo apt-get install -y -q libpulse0 >/dev/null 2>&1; }
    dpkg -s libpulse0 >/dev/null 2>&1 || return 1
    cp /var/cache/apt/archives/*.deb "$keep"/ 2>/dev/null
    sudo apt-get install -y -q v4l2loopback-dkms >/dev/null 2>&1
    sudo modprobe v4l2loopback $driver && cp "$(modinfo -n v4l2loopback)" "$keep"/ && touch "$keep/complete"
  fi
  # A camera that a program can write to: the phone's camera looks at it.
  [ -e /dev/video0 ] || { sudo udevadm settle; sleep 1; }
  sudo chmod 666 /dev/video0 && touch cameras
  at "machine ready$([ -e cameras ] && echo ', with cameras' || echo ', no camera devices')"
}
[ -e /dev/kvm ] || stop "this machine cannot run the Android emulator (no /dev/kvm)"
mkdir -p sdk/platforms "sdk/system-images/$API/google_apis"
( get "$GOOGLE/$EMULATOR" "$EMULATOR_SHA" sdk || echo "the emulator could not be fetched" > failed ) &
( get "$GOOGLE/$TOOLS" "$TOOLS_SHA" sdk || echo "adb could not be fetched" > failed ) &
( get "$GOOGLE/sys-img/google_apis/$IMAGE" "$IMAGE_SHA" "sdk/system-images/$API/google_apis" || echo "Android $WHICH could not be fetched" > failed ) &
( packages || echo "the machine's packages could not be installed" > failed ) &
wait
[ -e failed ] && stop "$(cat failed)"

export ANDROID_SDK_ROOT="$PWD/sdk" ANDROID_HOME="$PWD/sdk" ANDROID_AVD_HOME="$PWD/avd"
mkdir -p avd/phone.avd
printf 'avd.ini.encoding=UTF-8\npath=%s\ntarget=%s\n' "$PWD/avd/phone.avd" "$API" > avd/phone.ini
cat > avd/phone.avd/config.ini <<INI
AvdId=phone
abi.type=x86_64
avd.ini.displayname=phone
avd.ini.encoding=UTF-8
disk.dataPartition.size=6G
hw.accelerometer=yes
hw.battery=yes
hw.camera.back=$([ -e cameras ] && echo webcam0 || echo virtualscene)
hw.camera.front=$([ -e cameras ] && echo none || echo emulated)
hw.cpu.arch=x86_64
hw.cpu.ncore=4
hw.device.manufacturer=Google
hw.device.name=pixel_7
hw.gps=yes
hw.gpu.enabled=yes
hw.gpu.mode=swiftshader_indirect
hw.keyboard=no
hw.lcd.density=420
hw.lcd.height=2400
hw.lcd.width=1080
hw.mainKeys=no
hw.ramSize=4096
hw.sensors.orientation=yes
image.sysdir.1=system-images/$API/google_apis/x86_64/
showDeviceFrame=no
tag.id=google_apis
INI
nohup sdk/emulator/emulator -avd phone -no-window -no-audio -no-boot-anim -no-snapshot -no-metrics > emulator.log 2>&1 &
at "emulator started"
