for u in sys-img/google_apis/sys-img2-3.xml repository2-3.xml; do curl -s https://dl.google.com/android/repository/$u; done | python3 -c "
import re,sys
t=sys.stdin.read()
for m in re.finditer(r'<remotePackage path=.(system-images;android-3[67][.0-9]*;google_apis;x86_64|emulator|platform-tools)\b.*?</remotePackage>',t,re.S):
    v='.'.join(re.findall(r'<(?:major|minor|micro)>(\d+)<',(re.search(r'<revision>(.*?)</revision>',m[0],re.S) or [0,''])[1]))
    for a in re.findall(r'<archive>.*?</archive>',m[0],re.S):
        if '<host-os>' in a and 'linux' not in a: continue
        print('PKG',m[1],v,re.findall(r'<url>(.*?)</url>',a),re.findall(r'<size>(\d+)',a),re.findall(r'<checksum[^>]*>(\w+)',a),re.findall(r'channelRef ref=.(\S+?).[ /]',m[0]))
"
