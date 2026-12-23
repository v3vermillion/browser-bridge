#!/bin/bash
# TEMPORARY: what a quieter Mac and a quieter phone save when the phone switches on.
T0=$(date +%s); say() { echo "[$(( $(date +%s) - T0 ))s] $*"; }
WANT="$1"; HOW="$2"; APP="$PWD/touch-app/WebDriverAgentRunner-Runner.app"
SPOT=$(date +%s)
if [ "$HOW" != plain ]; then
  sudo mdutil -a -i off 2>&1 | tail -2; sudo launchctl bootout system/com.apple.metadata.mds 2>&1 | head -2; say "Spotlight off"
fi
vm_stat | head -3
U=$(xcrun simctl list -j devices available | python3 -c "
import json,sys,re
d=json.load(sys.stdin)['devices']; want='$WANT'; best=None
for k,v in d.items():
    m=re.search(r'iOS-(\d+)-(\d+)',k)
    if not m or not (m.group(1)+'.'+m.group(2)).startswith(want): continue
    for x in v:
        if x['name'] in ('iPhone 17','iPhone 16'):
            c=((int(m.group(1)),int(m.group(2))),x['name'],x['udid']); best=max(best,c) if best else c
print(best[2]); print(best,file=sys.stderr)"); say listed
D=~/Library/Developer/CoreSimulator/Devices/$U
OFF="com.apple.mobileassetd com.apple.newsd com.apple.healthd com.apple.HealthKit.healthappd com.apple.photoanalysisd com.apple.mediaanalysisd com.apple.assistantd com.apple.siriknowledged com.apple.suggestd com.apple.triald com.apple.proactived com.apple.biomed com.apple.duetexpertd com.apple.knowledge-agent com.apple.weatherd com.apple.homed com.apple.passd com.apple.searchd com.apple.spotlightknowledged com.apple.STExtractionService com.apple.appstored com.apple.itunesstored com.apple.gamed com.apple.siriactionsd com.apple.voicememod com.apple.intelligenceplatformd com.apple.generativeexperiencesd com.apple.modelmanagerd"
xcrun simctl boot $U; say "boot returned"
if [ "$HOW" = quiet ]; then
  for i in $(seq 60); do xcrun simctl spawn $U launchctl list >/dev/null 2>&1 && break; sleep 0.5; done; say "launchctl answers"
  for s in $OFF; do for dom in system user/501 gui/501 user/foreground; do xcrun simctl spawn $U launchctl disable $dom/$s >/dev/null 2>&1; done; xcrun simctl spawn $U launchctl bootout system/$s 2>&1 | grep -v "No such process" | sed "s/^/   $s: /"; done; say "services off"
fi
xcrun simctl bootstatus $U >/dev/null; say "BOOT DONE"
xcrun simctl install $U "$APP"; say "app installed"
SIMCTL_CHILD_USE_PORT=8100 xcrun simctl launch $U com.facebook.WebDriverAgentRunner.xctrunner; say "launched"
for i in $(seq 200); do curl -s -m 3 http://127.0.0.1:8100/status | grep -q ready && break; sleep 1; done; say "TOUCH READY"
xcrun simctl openurl $U https://en.m.wikipedia.org/wiki/Barcode; say "page asked for"
for i in 1 2 3; do s=$(date +%s); xcrun simctl io $U screenshot --type=png /tmp/x.png >/dev/null 2>&1; say "picture in $(( $(date +%s) - s ))s"; done
xcrun simctl spawn $U launchctl list | awk '$1!="-"{print $3}' | sort | paste -sd' ' | cut -c1-6000
find $D/data -name "disabled*.plist" 2>/dev/null; xcrun simctl spawn $U launchctl print-disabled system 2>&1 | head -40
top -l 2 -o mem -n 30 -stats command,cpu,mem | tail -42; netstat -ib | awk '$1~/en0/{print "network in:",$7}' | head -1
sleep 45; say later; top -l 2 -o cpu -n 16 -stats command,cpu,mem | tail -28
