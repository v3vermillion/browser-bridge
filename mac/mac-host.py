"""What a person sets in System Settings, for the Mac session (mac/mac.mjs): the screen's size, light or dark, and
whether scroll bars are always shown. Python with macOS's own frameworks through ctypes; nothing is installed.

    python3 mac-host.py screens                 the sizes this screen offers
    python3 mac-host.py screen 1920 1080        sets one (it stays after this program ends)
    python3 mac-host.py dark on|off             the appearance of the whole system
    python3 mac-host.py bars always|automatic   scroll bars (System Settings, Appearance)
"""
import ctypes, ctypes.util, json, subprocess, sys

CG = ctypes.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
CF = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
P = ctypes.c_void_p


def fn(lib, name, result, *args):
    f = getattr(lib, name)
    f.restype, f.argtypes = result, list(args)
    return f


def modes():
    screen = fn(CG, "CGMainDisplayID", ctypes.c_uint32)()
    every = fn(CG, "CGDisplayCopyAllDisplayModes", P, ctypes.c_uint32, P)(screen, None)
    width, height = fn(CG, "CGDisplayModeGetWidth", ctypes.c_size_t, P), fn(CG, "CGDisplayModeGetHeight", ctypes.c_size_t, P)
    at = fn(CF, "CFArrayGetValueAtIndex", P, P, ctypes.c_long)
    return screen, [(width(m), height(m), m) for m in (at(every, i) for i in range(fn(CF, "CFArrayGetCount", ctypes.c_long, P)(every)))]


def screen_to(w, h):
    screen, all_ = modes()
    mode = next((m for a, b, m in all_ if (a, b) == (w, h)), None)
    if mode is None:
        return {"result": "not offered", "offered": sorted({(a, b) for a, b, _ in all_})}
    config = P()
    fn(CG, "CGBeginDisplayConfiguration", ctypes.c_int, P)(ctypes.byref(config))
    code = fn(CG, "CGConfigureDisplayWithDisplayMode", ctypes.c_int, P, ctypes.c_uint32, P, P)(config, screen, mode, None)
    # 1: for this login, not only while this program runs
    code = code or fn(CG, "CGCompleteDisplayConfiguration", ctypes.c_int, P, ctypes.c_uint32)(config, 1)
    return {"result": "ok" if code == 0 else f"macOS answered {code}"}


def tell(name):
    """Running programs read some settings anew only when they are told."""
    script = ('ObjC.import("Foundation"); $.NSDistributedNotificationCenter.defaultCenter.'
              f'postNotificationNameObjectUserInfoDeliverImmediately("{name}", $(), $(), true)')
    subprocess.run(["/usr/bin/osascript", "-l", "JavaScript", "-e", script], timeout=10, check=False, capture_output=True)


def dark(on):
    sky = ctypes.CDLL("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight")
    fn(sky, "SLSSetAppearanceThemeLegacy", None, ctypes.c_bool)(on)
    return {"result": "ok" if bool(fn(sky, "SLSGetAppearanceThemeLegacy", ctypes.c_bool)()) == on else "macOS did not take it"}


def bars(always):
    subprocess.run(["defaults", "write", "-g", "AppleShowScrollBars", "-string", "Always" if always else "WhenScrolling"], check=True)
    tell("AppleShowScrollBarsSettingChanged")
    return {"result": "ok"}


def main(a):
    if a[:1] == ["screens"]:
        return {"offered": sorted({(w, h) for w, h, _ in modes()[1]})}
    if a[:1] == ["screen"]:
        return screen_to(int(a[1]), int(a[2]))
    if a[:1] == ["dark"]:
        return dark(a[1] == "on")
    if a[:1] == ["bars"]:
        return bars(a[1] == "always")
    return {"result": f"unknown: {' '.join(a)}"}


if __name__ == "__main__":
    print(json.dumps(main(sys.argv[1:])))
