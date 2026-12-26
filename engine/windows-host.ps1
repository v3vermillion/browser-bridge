# browser-bridge Windows desktop helper.
# A small long-running PowerShell process the engine (engine/windows.mjs) talks to, one JSON request per line
# on stdin, one "@@BRIDGE@@{json}" answer per line on stdout. It does what a browser can't do for itself:
# change the screen resolution, Windows' display scale and contrast theme, take whole-screen screenshots
# (so Edge's own window, dialogs and menus are in the picture), and press keys the way a keyboard does.
# Windows PowerShell 5.1 compiles the C# below with an old compiler: no string interpolation, no "?.", no "out var".

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

Add-Type -ReferencedAssemblies System.Drawing, System.Windows.Forms -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

public static class BridgeWin
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct DEVMODE
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
        public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra; public int dmFields;
        public int dmPositionX; public int dmPositionY; public int dmDisplayOrientation; public int dmDisplayFixedOutput;
        public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
        public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight; public int dmDisplayFlags; public int dmDisplayFrequency;
        public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType; public int dmReserved1; public int dmReserved2;
        public int dmPanningWidth; public int dmPanningHeight;
    }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct HIGHCONTRAST { public uint cbSize; public uint dwFlags; public IntPtr lpszDefaultScheme; }
    public delegate bool EnumProc(IntPtr hwnd, IntPtr lparam);

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsW(string device, int mode, ref DEVMODE dm);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsW(ref DEVMODE dm, int flags);
    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW", SetLastError = true)] static extern bool SpiInt(uint action, uint param, ref int value, uint winIni);
    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW", SetLastError = true)] static extern bool SpiPtr(uint action, uint param, IntPtr value, uint winIni);
    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW", SetLastError = true)] static extern bool SpiHc(uint action, uint param, ref HIGHCONTRAST value, uint winIni);
    [DllImport("user32.dll")] static extern uint GetDpiForSystem();
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT pt, uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int cmd);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lparam);
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern uint GetSysColor(int index);

    static readonly int[] Scales = new int[] { 100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500 };

    public static string Init()
    {
        bool ok = false;
        try { ok = SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
        if (!ok) { try { ok = SetProcessDPIAware(); } catch (Exception) { } }
        return ok ? "dpi-aware" : "dpi-unaware";
    }

    // ---- display resolution
    static DEVMODE NewMode() { DEVMODE dm = new DEVMODE(); dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE)); return dm; }

    public static string CurrentMode()
    {
        DEVMODE dm = NewMode();
        if (!EnumDisplaySettingsW(null, -1, ref dm)) return "";
        return dm.dmPelsWidth + "x" + dm.dmPelsHeight;
    }

    public static string Modes()
    {
        List<string> seen = new List<string>();
        DEVMODE dm = NewMode();
        for (int i = 0; EnumDisplaySettingsW(null, i, ref dm); i++)
        {
            string m = dm.dmPelsWidth + "x" + dm.dmPelsHeight;
            if (!seen.Contains(m)) seen.Add(m);
        }
        return String.Join(",", seen.ToArray());
    }

    // Returns 0 when the screen now has this size. Other values are Windows' DISP_CHANGE_* codes (-2 = no such mode).
    public static int SetMode(int width, int height)
    {
        DEVMODE best = NewMode(); bool found = false;
        DEVMODE dm = NewMode();
        for (int i = 0; EnumDisplaySettingsW(null, i, ref dm); i++)
        {
            if (dm.dmPelsWidth != width || dm.dmPelsHeight != height) continue;
            if (!found || dm.dmBitsPerPel > best.dmBitsPerPel || (dm.dmBitsPerPel == best.dmBitsPerPel && dm.dmDisplayFrequency > best.dmDisplayFrequency)) { best = dm; found = true; }
        }
        if (!found)
        {
            best = NewMode();
            if (!EnumDisplaySettingsW(null, -1, ref best)) return -100;
            best.dmPelsWidth = width; best.dmPelsHeight = height;
        }
        best.dmFields = 0x80000 | 0x100000;   // width and height only
        return ChangeDisplaySettingsW(ref best, 0);
    }

    // ---- display scale (Settings > Display > Scale)
    public static int MonitorScale()
    {
        POINT p = new POINT();
        uint x = 96, y = 96;
        try { GetDpiForMonitor(MonitorFromPoint(p, 1), 0, out x, out y); } catch (Exception) { x = GetDpiForSystem(); }
        return (int)Math.Round(x * 100.0 / 96.0);
    }
    public static int SystemScale() { return (int)Math.Round(GetDpiForSystem() * 100.0 / 96.0); }

    // Windows stores the scale as steps away from the one it recommends for the screen, and doesn't reliably say
    // which one that is. So: apply a first guess, see what scale came out, and correct from there.
    // Returns "ok", or why the screen is not at this scale.
    public static string SetScale(int percent)
    {
        int target = Array.IndexOf(Scales, percent);
        if (target < 0) return "unsupported scale";
        if (MonitorScale() == percent) return "ok";
        int rel = 0;
        SpiInt(0x009E, 0, ref rel, 1);
        int cur = Array.IndexOf(Scales, MonitorScale());
        if (cur < 0) return "current scale is not a standard step";
        int step = target - (cur - rel);
        for (int attempt = 0; attempt < 4; attempt++)
        {
            if (!SpiPtr(0x009F, unchecked((uint)step), IntPtr.Zero, 1)) return "Windows refused the change (error " + Marshal.GetLastWin32Error() + ")";
            System.Threading.Thread.Sleep(1200);
            int got = Array.IndexOf(Scales, MonitorScale());
            if (got == target) return "ok";
            if (got < 0) break;
            int next = step + (target - got);
            if (next == step) break;
            step = next;
        }
        return "Windows does not offer " + percent + "% at this screen resolution (it stayed at " + MonitorScale() + "%)";
    }
    public static int ScaleOverride() { int rel = -999; SpiInt(0x009E, 0, ref rel, 1); return rel; }

    // ---- contrast themes
    public static string HighContrast()
    {
        HIGHCONTRAST hc = new HIGHCONTRAST(); hc.cbSize = (uint)Marshal.SizeOf(typeof(HIGHCONTRAST));
        if (!SpiHc(0x0042, hc.cbSize, ref hc, 0)) return "unknown";
        string scheme = hc.lpszDefaultScheme == IntPtr.Zero ? "" : Marshal.PtrToStringUni(hc.lpszDefaultScheme);
        return ((hc.dwFlags & 1) != 0 ? "on" : "off") + "|" + scheme + "|" + hc.dwFlags;
    }
    public static bool SetHighContrast(bool on, string scheme)
    {
        HIGHCONTRAST hc = new HIGHCONTRAST(); hc.cbSize = (uint)Marshal.SizeOf(typeof(HIGHCONTRAST));
        SpiHc(0x0042, hc.cbSize, ref hc, 0);
        uint flags = on ? (hc.dwFlags | 1u) : (hc.dwFlags & ~1u);
        HIGHCONTRAST set = new HIGHCONTRAST(); set.cbSize = hc.cbSize; set.dwFlags = flags;
        set.lpszDefaultScheme = String.IsNullOrEmpty(scheme) ? hc.lpszDefaultScheme : Marshal.StringToHGlobalUni(scheme);
        return SpiHc(0x0043, set.cbSize, ref set, 3);
    }
    public static string SysColors()
    {
        // window background, window text, highlight, highlight text, button face, button text, gray text, hotlight (links)
        int[] ids = new int[] { 5, 8, 13, 14, 15, 18, 17, 26 };
        string[] names = new string[] { "window", "windowText", "highlight", "highlightText", "buttonFace", "buttonText", "grayText", "hotlight" };
        List<string> parts = new List<string>();
        for (int i = 0; i < ids.Length; i++)
        {
            uint c = GetSysColor(ids[i]);
            parts.Add(names[i] + "=#" + (c & 0xFF).ToString("x2") + ((c >> 8) & 0xFF).ToString("x2") + ((c >> 16) & 0xFF).ToString("x2"));
        }
        return String.Join(",", parts.ToArray());
    }

    // ---- text smoothing (ClearType)
    public static string FontSmoothing()
    {
        int on = 0, type = 0;
        SpiInt(0x004A, 0, ref on, 0); SpiInt(0x200A, 0, ref type, 0);
        return on == 0 ? "off" : (type == 2 ? "cleartype" : "standard");
    }
    public static bool SetClearType()
    {
        bool a = SpiPtr(0x004B, 1, IntPtr.Zero, 3);
        bool b = SpiPtr(0x200B, 0, new IntPtr(2), 3);
        return a && b;
    }

    // ---- window animations (off = Edge tells pages "prefers reduced motion")
    public static bool Animations() { int on = 0; SpiInt(0x1042, 0, ref on, 0); return on != 0; }
    public static bool SetAnimations(bool on) { return SpiPtr(0x1043, 0, new IntPtr(on ? 1 : 0), 3); }

    // ---- whole-screen screenshot
    public static string Capture(string file, int quality)
    {
        int x = GetSystemMetrics(76), y = GetSystemMetrics(77), w = GetSystemMetrics(78), h = GetSystemMetrics(79);
        if (w <= 0 || h <= 0) { x = 0; y = 0; w = GetSystemMetrics(0); h = GetSystemMetrics(1); }
        using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb))
        {
            using (Graphics g = Graphics.FromImage(bmp)) { g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy); }
            if (file.EndsWith(".png", StringComparison.OrdinalIgnoreCase)) bmp.Save(file, ImageFormat.Png);
            else
            {
                ImageCodecInfo jpeg = null;
                foreach (ImageCodecInfo c in ImageCodecInfo.GetImageEncoders()) if (c.FormatID == ImageFormat.Jpeg.Guid) jpeg = c;
                EncoderParameters ep = new EncoderParameters(1);
                ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
                bmp.Save(file, jpeg, ep);
            }
        }
        return w + "x" + h;
    }

    // ---- windows and keys
    static string WinText(IntPtr hwnd) { StringBuilder sb = new StringBuilder(512); GetWindowTextW(hwnd, sb, 512); return sb.ToString(); }
    static string WinClass(IntPtr hwnd) { StringBuilder sb = new StringBuilder(256); GetClassNameW(hwnd, sb, 256); return sb.ToString(); }
    static string ProcName(IntPtr hwnd)
    {
        uint pid; GetWindowThreadProcessId(hwnd, out pid);
        try { return Process.GetProcessById((int)pid).ProcessName; } catch (Exception) { return ""; }
    }

    // Visible top-level windows, front to back: "handle|process|class|left,top,right,bottom|state|title" per line.
    public static string Windows()
    {
        List<string> rows = new List<string>();
        EnumWindows(delegate (IntPtr hwnd, IntPtr l)
        {
            if (!IsWindowVisible(hwnd)) return true;
            string title = WinText(hwnd);
            if (title.Length == 0) return true;
            RECT r; GetWindowRect(hwnd, out r);
            string state = IsIconic(hwnd) ? "minimized" : (IsZoomed(hwnd) ? "maximized" : "normal");
            rows.Add(hwnd.ToInt64() + "|" + ProcName(hwnd) + "|" + WinClass(hwnd) + "|" + r.Left + "," + r.Top + "," + r.Right + "," + r.Bottom + "|" + state + "|" + title.Replace("\n", " "));
            return true;
        }, IntPtr.Zero);
        return String.Join("\n", rows.ToArray());
    }

    static IntPtr FindWindowOf(string process)
    {
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate (IntPtr hwnd, IntPtr l)
        {
            if (!IsWindowVisible(hwnd) || WinText(hwnd).Length == 0) return true;
            string c = WinClass(hwnd);
            if (!c.StartsWith("Chrome_WidgetWin") && c != "MozillaWindowClass") return true;
            if (!String.Equals(ProcName(hwnd), process, StringComparison.OrdinalIgnoreCase)) return true;
            found = hwnd; return false;
        }, IntPtr.Zero);
        return found;
    }

    public static string Foreground() { IntPtr h = GetForegroundWindow(); return h == IntPtr.Zero ? "" : ProcName(h) + "|" + WinText(h); }

    // Brings the browser's window to the front (maximized if asked) so keys reach it. Returns "ok", or why not.
    // Minimizes every other window on the desktop (on GitHub's machines: the job's console window), so that
    // whole-screen pictures show the browser and the desktop, not the machinery behind the session.
    public static int ClearDesktop(string keep)
    {
        int n = 0;
        EnumWindows(delegate (IntPtr hwnd, IntPtr l)
        {
            if (!IsWindowVisible(hwnd) || IsIconic(hwnd) || WinText(hwnd).Length == 0) return true;
            string p = ProcName(hwnd).ToLowerInvariant();
            if (p == keep || p == "explorer" || p == "" || p.Contains("shellexperiencehost") || p.Contains("searchhost") || p.Contains("startmenu") || p.Contains("textinputhost")) return true;
            ShowWindow(hwnd, 6);
            n++;
            return true;
        }, IntPtr.Zero);
        return n;
    }

    // Gives the browser's window a size of its own at the top left of the screen (in the screen's pixels), or maximizes it.
    public static string Place(string process, int w, int h)
    {
        IntPtr hwnd = FindWindowOf(process);
        if (hwnd == IntPtr.Zero) return "no " + process + " window";
        if (w <= 0) { ShowWindow(hwnd, 3); return "ok"; }
        ShowWindow(hwnd, 9);
        return SetWindowPos(hwnd, IntPtr.Zero, 0, 0, w, h, 4) ? "ok" : "Windows refused";
    }

    public static string Focus(string process, bool maximize)
    {
        IntPtr hwnd = FindWindowOf(process);
        if (hwnd == IntPtr.Zero) return "no " + process + " window";
        if (IsIconic(hwnd)) ShowWindow(hwnd, 9);
        if (maximize && !IsZoomed(hwnd)) ShowWindow(hwnd, 3);
        if (GetForegroundWindow() != hwnd)
        {
            // Windows only lets the process that received the last input change the foreground window; a tap on a
            // key that does nothing (F15) makes this process that one.
            // Asked again while it is not there: a browser that is busy (Firefox after its window changed) comes late.
            for (int i = 0; i < 6 && GetForegroundWindow() != hwnd; i++)
            {
                keybd_event(0x7E, 0, 0, UIntPtr.Zero); keybd_event(0x7E, 0, 2, UIntPtr.Zero);
                // A notice or flyout of Windows' own that has the keys gives them back on Escape, as for a person.
                if (i > 0 && String.Equals(ProcName(GetForegroundWindow()), "ShellExperienceHost", StringComparison.OrdinalIgnoreCase)) { keybd_event(0x1B, 0, 0, UIntPtr.Zero); keybd_event(0x1B, 0, 2, UIntPtr.Zero); System.Threading.Thread.Sleep(100); }
                BringWindowToTop(hwnd); SetForegroundWindow(hwnd);
                System.Threading.Thread.Sleep(150);
                // Something of Windows' own (a notice) can keep the keys all the same. A click on the empty part of the
                // window's title bar, beside its tabs, takes them back, as it does for a person.
                if (i == 3 && GetForegroundWindow() != hwnd)
                {
                    RECT r; POINT was; GetWindowRect(hwnd, out r); GetCursorPos(out was);
                    SetCursorPos(r.Left + (int)((r.Right - r.Left) * 0.72), Math.Max(r.Top, 0) + 12);
                    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(40); mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
                    System.Threading.Thread.Sleep(200); SetCursorPos(was.X, was.Y);
                }
            }
        }
        return GetForegroundWindow() == hwnd ? "ok" : "the window did not come to the front";
    }

    // Presses a key combination on the real keyboard queue: an array of virtual-key codes, held in order, released in reverse.
    public static void Keys(int[] vks)
    {
        foreach (int vk in vks) { keybd_event((byte)vk, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(30); }
        for (int i = vks.Length - 1; i >= 0; i--) { keybd_event((byte)vks[i], 0, 2, UIntPtr.Zero); System.Threading.Thread.Sleep(30); }
    }
}
'@

$dpiAwareness = [BridgeWin]::Init()

function Bridge-info {
    $os = Get-CimInstance Win32_OperatingSystem
    $video = @(Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name })
    $edge = $null
    foreach ($p in @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe")) {
        if (Test-Path $p) { $edge = @{ path = $p; version = (Get-Item $p).VersionInfo.ProductVersion }; break }
    }
    $firefox = $null
    $p = "$env:ProgramFiles\Mozilla Firefox\firefox.exe"
    if (Test-Path $p) { $firefox = @{ path = $p; version = (Get-Item $p).VersionInfo.ProductVersion } }
    $dyn = $null
    try { $dyn = (Get-ItemProperty 'HKCU:\Control Panel\Accessibility' -Name DynamicScrollbars -ErrorAction Stop).DynamicScrollbars } catch {}
    @{
        os = $os.Caption; version = $os.Version; build = $os.BuildNumber
        edge = $edge; firefox = $firefox; video = $video; session = $env:SESSIONNAME; interactive = [Environment]::UserInteractive
        user = $env:USERNAME; dpiAwareness = $dpiAwareness
        resolution = [BridgeWin]::CurrentMode(); modes = [BridgeWin]::Modes()
        scale = [BridgeWin]::MonitorScale(); systemScale = [BridgeWin]::SystemScale(); scaleOverride = [BridgeWin]::ScaleOverride()
        highContrast = [BridgeWin]::HighContrast(); sysColors = [BridgeWin]::SysColors()
        fontSmoothing = [BridgeWin]::FontSmoothing()
        alwaysShowScrollbars = if ($null -eq $dyn) { $null } else { $dyn -eq 0 }
        culture = (Get-Culture).Name; timezone = (Get-TimeZone).Id
    }
}

# Firefox asks Windows to ask whether it may be pinned to the taskbar. That notice stands over the page in pictures of
# the screen and keeps the keyboard. With notices switched off (Settings, System, Notifications) it does not come.
function Bridge-noNotices {
    $k = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications'
    if (-not (Test-Path $k)) { New-Item -Path $k -Force | Out-Null }
    Set-ItemProperty -Path $k -Name ToastEnabled -Value 0 -Type DWord
    @{ done = $true }
}

function Bridge-fonts {
    $c = New-Object System.Drawing.Text.InstalledFontCollection
    @($c.Families | ForEach-Object { $_.Name })
}

function Bridge-setResolution($a) {
    $code = [BridgeWin]::SetMode([int]$a.width, [int]$a.height)
    Start-Sleep -Milliseconds 800
    @{ code = $code; resolution = [BridgeWin]::CurrentMode() }
}

function Bridge-setScale($a) {
    $before = [BridgeWin]::MonitorScale()
    $r = [BridgeWin]::SetScale([int]$a.percent)
    Start-Sleep -Milliseconds 500
    @{ result = $r; before = $before; scale = [BridgeWin]::MonitorScale(); systemScale = [BridgeWin]::SystemScale(); override = [BridgeWin]::ScaleOverride() }
}

# Contrast themes ship as .theme files; opening one applies it, exactly like picking it in Settings.
function Bridge-themes {
    $dirs = @("$env:WINDIR\Resources\Ease of Access Themes", "$env:WINDIR\Resources\Themes")
    @(foreach ($d in $dirs) { if (Test-Path $d) { Get-ChildItem $d -Filter *.theme | ForEach-Object {
        $name = $null
        try { $m = Select-String -Path $_.FullName -Pattern '^DisplayName=(.*)$' | Select-Object -First 1; if ($m) { $name = $m.Matches[0].Groups[1].Value } } catch {}
        @{ file = $_.FullName; displayName = $name }
    } } })
}

function Bridge-applyTheme($a) {
    if (-not (Test-Path $a.file)) { throw "No theme file at $($a.file)" }
    Start-Process -FilePath $a.file
    $deadline = (Get-Date).AddSeconds(15)
    $want = [bool]$a.highContrast
    do { Start-Sleep -Milliseconds 500; $on = [BridgeWin]::HighContrast().StartsWith('on') } while (($on -ne $want) -and ((Get-Date) -lt $deadline))
    Start-Sleep -Milliseconds 1500
    # Applying a theme file opens the Settings app; close it so it isn't in front of the browser.
    Get-Process SystemSettings -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    try { (New-Object -ComObject Shell.Application).Windows() | Where-Object { $_.LocationName -match 'Personali' } | ForEach-Object { $_.Quit() } } catch {}
    @{ highContrast = [BridgeWin]::HighContrast(); sysColors = [BridgeWin]::SysColors() }
}

function Bridge-setHighContrast($a) {
    $ok = [BridgeWin]::SetHighContrast([bool]$a.on, [string]$a.scheme)
    Start-Sleep -Milliseconds 3000
    @{ accepted = $ok; highContrast = [BridgeWin]::HighContrast(); sysColors = [BridgeWin]::SysColors() }
}

# A PC out of the box: window animations on, ClearType on. (GitHub's machines switch animations off.)
function Bridge-prepare {
    $before = [BridgeWin]::Animations()
    if (-not $before) { [void][BridgeWin]::SetAnimations($true) }
    if ([BridgeWin]::FontSmoothing() -ne 'cleartype') { [void][BridgeWin]::SetClearType() }
    $minimized = 0
    try { $minimized = [BridgeWin]::ClearDesktop('msedge') } catch { }
    @{ animationsBefore = $before; animations = [BridgeWin]::Animations(); fontSmoothing = [BridgeWin]::FontSmoothing(); minimized = $minimized }
}

function Bridge-setClearType { @{ accepted = [BridgeWin]::SetClearType(); fontSmoothing = [BridgeWin]::FontSmoothing() } }

function Bridge-capture($a) {
    $q = if ($a.quality) { [int]$a.quality } else { 88 }
    @{ size = [BridgeWin]::Capture([string]$a.file, $q) }
}

function Bridge-windows {
    @([BridgeWin]::Windows() -split "`n" | Where-Object { $_ } | ForEach-Object {
        $p = $_ -split '\|', 6
        @{ process = $p[1]; class = $p[2]; rect = $p[3]; state = $p[4]; title = $p[5] }
    })
}

function Bridge-place($a) { @{ result = [BridgeWin]::Place([string]$a.process, [int]$a.width, [int]$a.height) } }

function Bridge-focus($a) {
    $proc = if ($a.process) { [string]$a.process } else { 'msedge' }
    @{ result = [BridgeWin]::Focus($proc, [bool]$a.maximize); foreground = [BridgeWin]::Foreground() }
}

function Bridge-keys($a) {
    [BridgeWin]::Keys([int[]]@($a.vks))
    Start-Sleep -Milliseconds 150
    @{ foreground = [BridgeWin]::Foreground() }
}

function Bridge-closeProcess($a) {
    Get-Process ([string]$a.name) -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    @{ done = $true }
}

[Console]::Out.WriteLine('@@BRIDGE@@' + (@{ id = 0; ok = $true; value = 'ready' } | ConvertTo-Json -Compress))
while ($null -ne ($line = [Console]::In.ReadLine())) {
    if (-not $line.Trim()) { continue }
    $id = -1
    try {
        $req = $line | ConvertFrom-Json
        $id = $req.id
        $value = & "Bridge-$($req.fn)" $req.args
        $res = @{ id = $id; ok = $true; value = $value }
    } catch {
        $res = @{ id = $id; ok = $false; error = "$($_.Exception.Message)" }
    }
    [Console]::Out.WriteLine('@@BRIDGE@@' + ($res | ConvertTo-Json -Depth 6 -Compress))
}
