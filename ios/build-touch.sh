#!/bin/bash
# Builds the app that puts real touches on the simulated iPhone (WebDriverAgent, Appium's open-source use of Apple's
# UI-test framework) from its published source, checked against a pinned fingerprint. Six to eight minutes on
# GitHub's Macs, so the workflow keeps the result and builds it again only for a new Xcode or a new version here.
set -euo pipefail
OUT="${1:?folder for the built app}"
VERSION=17.6.1
SHA512="y5iEpaL0bQ/XIDWeGjt8qqlUDDoDgTIz2H3hbKhzx97jBd8SCDTYK9aXhUGv91L1M9YwtGt286gF36X9YtqPuA=="
WORK="$(mktemp -d)"
curl -fsSL --retry 3 -o "$WORK/source.tgz" "https://registry.npmjs.org/appium-webdriveragent/-/appium-webdriveragent-$VERSION.tgz"
if [ "$(openssl dgst -sha512 -binary "$WORK/source.tgz" | base64 | tr -d '\n')" != "$SHA512" ]; then
  echo "The source of WebDriverAgent $VERSION is not the one this was written for (fingerprint differs)."; exit 1
fi
tar xzf "$WORK/source.tgz" -C "$WORK"
xcodebuild -project "$WORK/package/WebDriverAgent.xcodeproj" -scheme WebDriverAgentRunner -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$WORK/build" ARCHS="$(uname -m)" CODE_SIGNING_ALLOWED=NO COMPILER_INDEX_STORE_ENABLE=NO GCC_TREAT_WARNINGS_AS_ERRORS=0 \
  build-for-testing > "$WORK/build.log" 2>&1 || { tail -40 "$WORK/build.log"; exit 1; }
rm -rf "$OUT"; mkdir -p "$OUT"
cp -R "$WORK/build/Build/Products/Debug-iphonesimulator/WebDriverAgentRunner-Runner.app" "$OUT/"
