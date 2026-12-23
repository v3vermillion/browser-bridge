#!/bin/bash
# TEMPORARY: where the time goes when the phone switches on, and what a kept phone would save.
T0=$(date +%s); say() { echo "[$(( $(date +%s) - T0 ))s] $*"; }
WANT="$1"; APP="$PWD/touch-app/WebDriverAgentRunner-Runner.app"
sysctl -n hw.ncpu hw.memsize machdep.cpu.brand_string | tr '\n' ' '; echo; sw_vers | tr '\n' ' '; xcodebuild -version | tr '\n' ' '; echo
xcrun simctl list runtimes | grep iOS; say "listed"
ls -la ~/Library/Developer/CoreSimulator/Caches ~/Library/Developer/CoreSimulator/Caches/dyld 2>/dev/null; ls /Library/Developer/CoreSimulator/Caches/dyld 2>/dev/null
xcrun simctl runtime dyld_shared_cache 2>&1 | head -5
U=$(xcrun simctl list -j devices available | python3 -c "
import json,sys,re
d=json.load(sys.stdin)['devices']; want='$WANT'; best=None
for k,v in d.items():
    m=re.search(r'iOS-(\d+)-(\d+)',k)
    if not m or not (m.group(1)+'.'+m.group(2)).startswith(want): continue
    for x in v:
        if x['name'] in ('iPhone 17','iPhone 16'):
            c=((int(m.group(1)),int(m.group(2))),x['name'],x['udid']); best=max(best,c) if best else c
print(best[2]); print(best,file=sys.stderr)")
D=~/Library/Developer/CoreSimulator/Devices/$U
( while true; do echo "--- $(( $(date +%s) - T0 ))s"; top -l 2 -o cpu -n 9 -stats command,cpu,mem 2>/dev/null | tail -18 | grep -v "^$" | cut -c1-90; sleep 25; done ) > out/top.txt 2>&1 & TOP=$!
xcrun simctl boot $U; say "boot returned"
xcrun simctl bootstatus $U | sed "s/^/   /" | tail -25; say "FIRST BOOT DONE"
xcrun simctl install $U "$APP"; say "app installed"
SIMCTL_CHILD_USE_PORT=8100 xcrun simctl launch $U com.facebook.WebDriverAgentRunner.xctrunner; say "launched"
for i in $(seq 200); do curl -s -m 3 http://127.0.0.1:8100/status | grep -q ready && break; sleep 1; done; say "TOUCH READY"
xcrun simctl launch $U com.apple.mobilesafari; say "safari launched"
sleep 5; xcrun simctl shutdown $U; say "shut down"
du -sh $D; time tar -C $D -cf - . 2>/dev/null | zstd -T0 -3 -q -o /tmp/dev.tzst; ls -la /tmp/dev.tzst; say "packed"
ls -la ~/Library/Developer/CoreSimulator/Caches/dyld 2>/dev/null; du -sh ~/Library/Developer/CoreSimulator/Caches 2>/dev/null
say "SECOND BOOT"
xcrun simctl boot $U; xcrun simctl bootstatus $U | tail -2; say "second boot done"
SIMCTL_CHILD_USE_PORT=8100 xcrun simctl launch $U com.facebook.WebDriverAgentRunner.xctrunner
for i in $(seq 200); do curl -s -m 3 http://127.0.0.1:8100/status | grep -q ready && break; sleep 1; done; say "TOUCH READY AGAIN"
kill $TOP; cat out/top.txt
