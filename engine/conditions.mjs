// The shared base for "which device, under which conditions".
//
// Every mode (Linux browsers, Windows + Edge, and later iPhone, Android, screen readers...) plugs in here:
//   - registerMode(name, { label, devices, resolve })   says which devices the mode has and how a name is resolved
//   - stamp({...})                                      builds the conditions stamp that every result carries
//
// The stamp says exactly what a result was taken under, and for each condition whether it was
//   real        - the machine's own setting (Windows display scale set in Windows, a real window, the real browser)
//   emulated    - the browser was told to behave that way (a viewport, a device pixel ratio, forced colours)
//   approximate - neither fully: named in the result's "approximations" with what differs
// A mode uses the real setting wherever the machine allows it and falls back to emulation only when it must.

export const REAL = 'real', EMULATED = 'emulated', APPROXIMATE = 'approximate';
export const setting = (value, how, extra = {}) => ({ value, how, ...extra });

const modes = new Map();
export function registerMode(name, def) {
  if (!def || typeof def.resolve !== 'function') throw new Error(`Mode "${name}" needs resolve(deviceName, options).`);
  modes.set(name, { name, label: def.label || name, devices: def.devices || {}, resolve: def.resolve });
}
export const modeNames = () => [...modes.keys()];
export function getMode(name) {
  const m = modes.get(name);
  if (!m) throw new Error(`Unknown mode "${name}" (known: ${modeNames().join(', ') || 'none'}).`);
  return m;
}
export const resolveDevice = (mode, device, options) => getMode(mode).resolve(device, options);
export const deviceNames = (mode) => Object.keys(getMode(mode).devices);

// The order conditions are listed in; a mode may add its own after these.
const ORDER = ['os', 'browser', 'device', 'screen', 'window', 'scale', 'zoom', 'pixelRatio', 'scrollbar', 'contrast', 'colours', 'input', 'assistiveTech'];

// Which way a result travels to the person who asked for it. Every stamp says so, in every mode:
//   public git                      through the repository's branches and run results, which anyone can read
//   private relay                   through the relay, encrypted end to end (engine/channel.mjs); "session key"
//                                   when the client held a key for this one session and not the relay key
// A session that wanted the relay and could not reach it says "public git (the private relay could not be reached)".
export const CHANNELS = { git: 'public git', relay: 'private relay (encrypted end to end)', 'relay-session': 'private relay (encrypted end to end, session key)', fallback: 'public git (the private relay could not be reached)' };
let channel = CHANNELS.git;
export const setChannel = (name) => { channel = CHANNELS[name] || name; };
// Conditions that a session changes while it runs, in any mode (a camera stand-in; later the network, the way the
// device is held): set here once, and every stamp from then on says so. `null` takes one away again.
const extras = new Map();
export const setCondition = (key, s) => { if (s) extras.set(key, s); else extras.delete(key); };
const mark = (s) => (s.how === REAL ? '' : ` (${s.how})`);
const TEXT = {
  os: (s) => `${s.value}${mark(s)}`,
  browser: (s) => `${s.value}${mark(s)}`,
  device: (s) => `${s.value}${mark(s)}`,
  screen: (s) => `screen ${s.value}${mark(s)}`,
  window: (s) => `window ${s.value}${s.state ? ' ' + s.state : ''}${mark(s)}`,
  scale: (s) => `scale ${s.value}%${mark(s)}`,
  zoom: (s) => `zoom ${s.value}%${mark(s)}`,
  pixelRatio: (s) => `pixel ratio ${s.value}`,
  scrollbar: (s) => `scrollbar ${s.value ? s.value + 'px' : 'takes no space'}${mark(s)}`,
  contrast: (s) => `contrast ${s.value}${mark(s)}`,
  colours: (s) => `${s.value} colours${mark(s)}`,
  textSmoothing: (s) => `text smoothing ${s.value}`,
  camera: (s) => `camera ${s.value}${mark(s)}`,
  location: (s) => `location ${s.value}${mark(s)}`,
  notifications: (s) => `notifications ${s.value}${mark(s)}`,
  clock: (s) => `the page's clock ${s.value}${mark(s)}`,
  timezone: (s) => `time zone ${s.value}${mark(s)}`,
  textsize: (s) => `text size ${s.value}%${mark(s)}`,
  background: (s) => `${s.value}${mark(s)}`,
  reader: (s) => `barcode reader ${s.value}${mark(s)}`,
  pinch: (s) => `page enlarged to ${s.value}% by a pinch${mark(s)}`,
  keyboard: (s) => `on-screen keyboard: ${s.value}`,
  app: (s) => `installed web app, display-mode ${s.value}`,
  channel: (s) => `sent through ${s.value}`,
};

// parts: { os: setting(...), browser: setting(...), window: ..., scale: ..., scrollbar: ..., contrast: ... , ... }
// Returns the stamp: the parts, "allReal", and "line" (one line a person or a chat can read at a glance).
export function stamp(mode, parts) {
  const out = { mode };
  parts = { ...parts, ...Object.fromEntries(extras), channel: parts.channel || setting(channel, REAL) };
  const keys = [...ORDER.filter((k) => parts[k]), ...Object.keys(parts).filter((k) => !ORDER.includes(k) && parts[k])];
  for (const k of keys) {
    const s = parts[k];
    if (!s || s.value === undefined || s.value === null) continue;
    if (![REAL, EMULATED, APPROXIMATE].includes(s.how)) throw new Error(`Condition "${k}" must say whether it is real, emulated or approximate.`);
    out[k] = s;
  }
  const listed = Object.keys(out).filter((k) => k !== 'mode');
  out.allReal = listed.every((k) => out[k].how === REAL);
  out.line = listed.map((k) => (TEXT[k] || ((s) => `${k} ${s.value}${mark(s)}`))(out[k])).join(' | ');
  return out;
}

// A stamp is complete when it answers the questions every result must answer.
export const REQUIRED = ['os', 'browser', 'window', 'scale', 'scrollbar', 'contrast'];
export const missing = (st) => REQUIRED.filter((k) => !st || !st[k]);

// The stamp of the simplest kind of mode: a real browser engine on this machine with the device emulated
// (a viewport, a pixel ratio, touch). The Linux sessions and batch runs use it.
export const BROWSER_LABEL = { chromium: 'Chromium', chrome: 'Google Chrome', webkit: "WebKit (Safari's engine, not Safari itself)", firefox: 'Firefox' };
export const MEASURE = () => ({ window: [innerWidth, innerHeight], scrollbar: innerWidth - document.documentElement.clientWidth, pixelRatio: devicePixelRatio, forcedColors: matchMedia('(forced-colors: active)').matches, dark: matchMedia('(prefers-color-scheme: dark)').matches });
export function emulatedDeviceStamp(mode, { system, browser, version, device, touch, measured: m }) {
  return stamp(mode, {
    os: setting(system, REAL),
    browser: setting(`${BROWSER_LABEL[browser] || browser} ${version || ''}`.trim(), REAL),
    device: setting(device, EMULATED),
    window: setting(m.window.join('x'), EMULATED, { unit: 'CSS px the page is drawn in' }),
    scale: setting(Math.round((m.pixelRatio || 1) * 100), EMULATED, { by: "the browser's device pixel ratio" }),
    pixelRatio: setting(m.pixelRatio, EMULATED),
    scrollbar: setting(m.scrollbar || 0, touch ? EMULATED : REAL, { unit: 'CSS px taken from the window', by: 'this browser on this system; a Windows or Mac scrollbar differs' }),
    contrast: setting(m.forcedColors ? 'forced colours' : 'off', EMULATED),
    colours: setting(m.dark ? 'dark' : 'light', EMULATED),
  });
}
