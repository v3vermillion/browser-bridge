#!/usr/bin/env node
// browser-bridge live session runner.
// Keeps one browser open and executes commands as they arrive, so an AI can
// look -> decide -> act in seconds instead of starting a new run each time.
//
// Channel: git by default (public, works everywhere), or the private relay when the client asks for it:
//   git    commands: the client commits cmd/NNNN.json to branch  bs-<id>-cmd
//          results:  this runner commits out/NNNN/* + status.json to branch bs-<id>-out
//   relay  SESSION_CONFIG holds only { channel: "relay", os, windows, browser, key }; everything else (the address,
//          options, files, commands, results) passes through the relay, sealed (channel.mjs), and this run's
//          log says only that steps happened
//
// Env:
//   SESSION_ID      unique id (letters, numbers, . _ -)
//   SESSION_CONFIG  JSON: { url, device, browser, detail, idleMinutes, maxMinutes, hide, blockWrites }
//                   Windows + Edge (docs/windows.md): { os: "windows", device: <pc>, screen, scale, theme, zoom, file, folder }
//                   "file"/"files": a web address, or files/<name> sent on the command branch; never a path here
//   BRIDGE_SECRETS  optional: lines NAME=value a session may type (see secrets.mjs); never written to results,
//                   and registered with GitHub's log masking as soon as this file is loaded
//   BRIDGE_RELAY    for the private channel: "<relay address>#<key>" (a repository secret; docs/relay.md)
//   REPO_DIR        path to a checkout of the repo with push access (default: cwd/..)
//   OUT_WT          worktree path for the results branch (default: <temp dir>/bridge-session-out)
//   POLL_MS         command poll interval (default 1000)
//   CHROMIUM_PATH   optional custom Chromium (local testing)

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import {
  ENGINES, DEVICE_PRESETS, slug, sleep,
  extractMeta, extractLinks, extractImages, extractStyles, extractForms, preparePage,
} from './capture.mjs';
import { devices } from 'playwright';
import { registerMode, resolveDevice, emulatedDeviceStamp, setChannel, setCondition, setting, EMULATED, REAL } from './conditions.mjs';
import { RelayLink, RelayError, parseRelay, sessionOffer } from './channel.mjs';
import { Hand, appearedProbe } from './human.mjs';
import { mapElements, drawMarks, clearMarks, inspectElement, pageState } from './inpage.mjs';
import { NAMED, judge, sayAt, notShown, refusal, touchedLine } from './target.mjs';
import { compareImages } from './imagediff.mjs';
import { WindowsPC, resolveTheme, BROWSERS, localFolder, onWindows } from './windows.mjs';
import { assertAddress, foreignFile } from './addresses.mjs';
import { printPage } from './print.mjs';
import { Downloads, putFiles, readUploads, fetchFile, awaitDownload, LIMITS as FILE_LIMITS } from './files.mjs';
import { checkLayout, checkLayoutWholePage, sameFindings } from './layout.mjs';
import { Between } from './between.mjs';
import { Android, connectWith } from './android.mjs';
import { Camera } from './camera.mjs';
import { Live, KINDS as LIVE_KINDS, tellHidden, lessMotion } from './live.mjs';
import { Tabs, tabsLine, ownPage, opensInPage, opensAsked, GESTURES, ACTIVATION_MS, SAFARI_MS, MAX_TABS, TAB_WAIT_MS } from './tabs.mjs';
import { Clock, readZone } from './clock.mjs';
import { Keyboard, familyOf, inWords as keyboardInWords } from './keyboard.mjs';
import * as gestures from './gestures.mjs';
import { Prompts, readPlace } from './prompts.mjs';
import { MATRIX_DEFAULT, roleOf, olderIos, differences, sheetHtml } from './matrix.mjs';
import { Installed, installInWords } from './installed.mjs';
import { Health, scanAccessibility, accessibilityInShort, accessibilityLine, errorsLine, loadLine, inShort as healthInShort, LOAD_NOTE, WITHHELD_NOTE } from './health.mjs';
import { Secrets, SECRET_CSS, markSecretField, isPrivateField, visibleText, hideShown, sealState, openState } from './secrets.mjs';

const require = createRequire(import.meta.url);
const execFileP = promisify(execFile);

const ID = process.env.SESSION_ID || '';
const REPO_DIR = path.resolve(process.env.REPO_DIR || '..');
const OUT_WT = path.resolve(process.env.OUT_WT || path.join(os.tmpdir(), 'bridge-session-out'));
const POLL_MS = Number(process.env.POLL_MS || 1000);
const CMD_BRANCH = `bs-${ID}-cmd`;
const OUT_BRANCH = `bs-${ID}-out`;

const cfg = { device: 'desktop', browser: 'chromium', detail: 2, idleMinutes: 10, maxMinutes: 30, hide: [], blockWrites: true, prescroll: true, ...JSON.parse(process.env.SESSION_CONFIG || '{}') };
cfg.maxMinutes = Math.min(Number(cfg.maxMinutes) || 30, 60);
cfg.idleMinutes = Math.min(Number(cfg.idleMinutes) || 10, cfg.maxMinutes);

const git = (args, cwd = REPO_DIR) => execFileP('git', args, { cwd, maxBuffer: 32 * 1024 * 1024 });
const nowIso = () => new Date().toISOString();

// Secrets are read once and removed from the environment before any browser starts; on a GitHub machine each
// value is registered with the run log's masking at the same moment. Everything written to the (public) results
// goes through scrub().
let secrets = Secrets.fromEnv();
// Saved sign-ins (see secrets.mjs): the key that seals them, and the folder outside every git checkout they live in.
let stateKey = process.env.BRIDGE_STATE_KEY || '';
delete process.env.BRIDGE_STATE_KEY;
const SIGNIN_DIR = process.env.BRIDGE_SIGNIN_DIR || path.join(os.tmpdir(), 'bridge-signin');
// Nothing the engine logs may contain a secret either: GitHub was told to mask each value when it was read
// (secrets.mjs), and every line is searched for them before it is printed.
for (const k of ['log', 'error', 'warn', 'info']) {
  const real = console[k].bind(console);
  console[k] = (...a) => real(...a.map((x) => secrets.scrub(typeof x === 'string' ? x : x instanceof Error ? String(x.stack || x.message) : JSON.stringify(x) ?? String(x))));
}
// A session either types secrets or runs script, CSS or HTML supplied in a command; never both, in either order.
// scrub() only recognises a value's exact forms: a script could return it encoded, CSS can undo the dots a typed
// field is drawn with or send its characters elsewhere, and a script planted earlier could wait for the typing.
let secretTyped = false, ownScript = null;
const carriesScript = (c) => {
  if (c.action === 'evaluate') return 'evaluate';
  if (c.action === 'render') return 'render';
  if (c.action === 'inject' && (c.css || (Array.isArray(c.html) ? c.html.length : c.html))) return c.css ? 'inject with css' : 'inject with html';
  return null;
};
const writeJson = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, secrets.scrub(JSON.stringify(data, null, 2)));
};

// ---------------------------------------------------------------------------- browser
let browser, context, page, cdp = null;
let touchEnabled = false;
// The device is one that is used with a finger, whether or not this browser can send touches (Firefox here cannot):
// what counts for the size a tap target needs.
let touchDevice = false;
const blocked = [];
let filePutIn = false;         // a file has been put into a page in this session (see notSent)
const writeHosts = new Set();   // sites a typed secret belongs to: forms may be sent there (see blockWrites)
// Windows + Edge: the PC (screen, scale, theme, the real window), Edge's own zoom, and how far mouse positions
// must be stretched to land where the page thinks they are when Edge is zoomed.
let pc = null, toolBrowser = null, profileDir = null;
let zoom = 100, inputScale = 1, startUrl = null;
let ownFolder = null;   // the folder filled from the files sent with the session: the only files a page may be opened from
// Files in and out (files.mjs): what the browser downloads is caught in every window; a file chooser a page opens
// is held (no dialog appears on the machine) until "upload" answers it.
const downloads = new Downloads();
let askedChooser = null, readSentFile = null;
// Firefox opens no second chooser for a field whose first one the tool has held: it takes that one for still open. A
// person's Firefox does. So there the click on a file field is watched for too (chooserAgain, after each step).
const watchFileFields = () => addEventListener('click', (e) => { const t = e.composedPath()[0]; if (t instanceof HTMLInputElement && t.type === 'file') setTimeout(() => { if (!e.defaultPrevented) window.__bridge_file_field = t; }, 0); }, true);
async function chooserAgain(take = true) {
  if (!pc || pc.standIn || cfg.browser !== 'firefox') return;
  const el = (await page.evaluateHandle(() => { const f = window.__bridge_file_field || null; window.__bridge_file_field = null; return f; }).catch(() => null))?.asElement();
  if (!el || !take || askedChooser) return;
  const many = await el.evaluate((f) => f.multiple);
  askedChooser = { fc: { isMultiple: () => many, element: () => el, setFiles: (files, o) => el.setInputFiles(files, o) }, url: page.url(), told: false };
}
// The layout check (layout.mjs) with every picture a step returns: what a person would notice at a glance, in words.
// A step that finds what the look before it found says so instead of repeating it. Off with --no-layout.
let lastLayout = null, stepUntil = null;
async function lookAtLayout(c, res) {
  if (cfg.layout === false || res.layout || !res.files.some((f) => /\.(jpe?g|png)$/i.test(f))) return;
  const covered = [...(android ? android.covered() : keyboard ? keyboard.covered() : []), ...(installed && page === installed.page ? installed.covered(await page.evaluate(() => scrollY).catch(() => 0)) : [])];
  const found = await checkLayout(page, { touch: touchDevice, covered, ...(touchDevice && !covered.length ? { knows: 'no on-screen keyboard is up, so nothing is checked against one; these browsers draw no notch or home bar'.replace(android ? /these browsers.*/ : /^$/, 'the phone\'s own bars lie outside the page') } : {}) });
  if (lastLayout && sameFindings(lastLayout.found, found) && found.found) res.layout = { line: `${found.line} (the same as in step ${lastLayout.seq})`, found: found.found, counts: found.counts, sameAs: lastLayout.seq, ms: found.ms };
  else { res.layout = found; lastLayout = { seq: c.seq, found }; }
}

// Page health (health.mjs), only in a session that asked for it (--health, or the "health" command): errors in
// every window, the load of each new page, and an accessibility scan of it. Off, nothing is watched or scanned.
let health = null, healthSeen = null;
function startHealth() {
  health = new Health({ isBlocked: (url) => blocked.some((b) => b.url === String(url).slice(0, 300)) });
  healthSeen = { reports: 0, reported: 0, origin: null, address: null, scan: null, scanStep: null, scanError: null };
}
// Nothing missed between steps (between.mjs): what came and went before a step's picture, or between two steps.
// On unless the session was started with "between": false. No picture is taken between steps once a secret or a
// saved sign-in is in use: what happened is then told in words only (and those go through scrub() like all results).
let between = null, cameraNow = false;
function startBetween() {
  between = cfg.between === false ? null : new Between({
    // A picture of something fleeting is worth nothing a second later, and one asked for as the page loads again is
    // never answered: left to wait its half minute it holds up every later picture of that page, the step's too.
    shoot: async (p) => (secrets.used.size || secrets.session.size ? null : android ? android.picture(await phoneTool()) : p.screenshot({ type: 'jpeg', quality: 72, scale: 'css', timeout: 1500 })),
  });
}
async function reportBetween(c, dir, res) {
  const found = await between.report(page, c.seq, {
    // Larger text moves everything below it: that is the step's own doing, not a jump "without being touched".
    ownLayout: c.action === 'textsize',
    write: async (name, buf) => { await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true }); await fs.writeFile(path.join(dir, name), buf); },
  });
  if (between.behind && res.tabs) res.tabs.behind = `${between.behind} thing${between.behind === 1 ? '' : 's'} came and went in a tab that is behind; a person looking at this tab did not see ${between.behind === 1 ? 'it' : 'them'}`;
  if (!found) return;
  const { files, ...rest } = found;
  res.between = rest;
  res.files.push(...files);
}

// A page opened as an installed web app (installed.mjs): Chromium's own installer, its own app window, on the
// emulated phone's whole screen. Only in a session started with "installed": true.
let installed = null, appSaid = false;
async function appFacts(res, extra = {}) {
  const f = await installed.facts();
  const first = !appSaid;
  appSaid = true;
  res.app = { line: `installed web app, display-mode ${f ? f.displayMode : '?'}, window ${f ? f.window.join('x') : '?'}${f && f.safeAreas ? `, ${installed.screen.topName} ${f.safeAreas.top} px and ${installed.screen.bottomName} ${f.safeAreas.bottom} px` : ''}; ${f ? f.workerInWords : ''}`, ...(first ? { install: installInWords(installed.said), manifest: installed.said.manifest } : {}), ...extra, ...(f || {}) };
  if (first) res.app.cannotShow = ['the browser\'s own "Add to Home Screen" or "Install app" menu and sheet, the icon on the home screen and the launch screen: there is no home screen here', 'beforeinstallprompt (the page\'s own "Install" button): Chromium does not fire it in this window', 'what iOS does differently with an installed app (separate storage from Safari, no push without permission, its own back gesture): that needs the iPhone mode'];
}

// What a finger does beyond tap and swipe, and what "back" does (gestures.mjs, docs/gestures.md).
let pinched = false;
const gestureEnv = () => ({
  page, cdp: pc ? null : cdp, mouse, touch: touchEnabled && !pc, installed: !!installed, keyboard,
  family: touchDevice && !isWindows() ? familyOf(cfg.device, cfg.userAgentNow || '') : null,
});
const gesturePoint = async (c, what) => {
  const p = await pointFor(c);
  if (!p) throw new Error(`${what} needs a target: an element number from observe, text, a selector, or x and y`);
  return p;
};

// Both ends of a drag, where they are at the same time: bringing the second into the window can move the first.
// Where the first is then is read without scrolling again.
async function bothEnds(point, a, b) {
  const corner = async (c) => {
    if (c.x !== undefined && c.y !== undefined) return [0, 0];
    let loc = locatorFor(c);
    if (c.selector && c.ref === undefined && !(await loc.isVisible().catch(() => true))) loc = page.locator(c.selector).filter({ visible: true }).first();   // as pointFor chooses
    if (inputScale !== 1) return loc.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top]; }, null, { timeout: 5000 });
    const r = await loc.boundingBox({ timeout: 5000 });
    return r ? [r.x, r.y] : null;
  };
  const moved = async (p, c, was) => { const now = await corner(c); return now && was ? { x: p.x + now[0] - was[0], y: p.y + now[1] - was[1] } : p; };
  const vp = await viewport(), inside = (p) => p.x >= 0 && p.y >= 0 && p.x < vp.width && p.y < vp.height;
  let from = await point(a), was = await corner(a), to = await point(b);
  from = await moved(from, a, was);
  if (!inside(from) || !inside(to)) {
    // One pushes the other out. With the middle between them in the middle of the window both may fit.
    was = await corner(a); const wasB = await corner(b);
    await page.evaluate((d) => window.scrollBy({ top: d, behavior: 'instant' }), (from.y + to.y) / 2 - vp.height / 2);
    await sleep(100);
    from = await moved(from, a, was); to = await moved(to, b, wasB);
  }
  if (!inside(from) || !inside(to)) throw new Error('Nothing was dragged: the two ends are too far apart to be in the window at the same time. Drag to something nearer first, or use a taller window or a smaller zoom.');
  return [from, to];
}

// A drag. The installed Firefox, while it is driven from outside, takes a thing up by its own drag and drop and carries
// it, and at the release the page hears neither a drop nor the end of the drag. That is not passed off as done.
async function carried(act) {
  if (!pc?.installedFirefox) return act();
  const { did, started, ended } = await gestures.ownDrag(page, act);
  if (started && !ended) throw new Error('Picked up and carried, but not dropped: this is moved by the browser\'s own drag and drop (as with draggable="true"), and Firefox does not finish that while it is driven from outside. The page may still look as if it were being dragged. Edge does finish it: --browser edge. Things a page moves with its own mouse handling can be dragged here.');
  return did;
}

// The on-screen keyboard at phone and tablet sizes (keyboard.mjs): the Linux browsers have none, so the space it
// would take is drawn while a text field has the cursor, and what lies under it is found. Off with "keyboard": false.
let keyboard = null;
const keyboardNow = () => (cfg.keyboard === false || isWindows() || isAndroid() || !touchDevice ? null
  : (keyboard ??= new Keyboard(() => ({ page, device: cfg.device, userAgent: cfg.userAgentNow || '', touch: touchDevice }))));
async function settleKeyboard(c, res) {
  if (android) {   // the phone's own keyboard, as it is on the screen
    const k = android.away ? null : await android.keyboard(page);
    if (k || res.keyboardHidden) res.keyboard = { ...(k || { shown: false }), ...(res.keyboardHidden ? { line: res.keyboardHidden } : {}) };
    else if (c.action === 'keyboard') res.keyboard = { shown: false, line: 'no on-screen keyboard: no text field has the cursor' };
    delete res.keyboardHidden;
    setCondition('keyboard', k && k.shown ? setting(`${k.kind}, Android's own`, REAL) : null);
    return;
  }
  const kb = keyboardNow();
  if (!kb) { if (keyboard) { keyboard.forget(); setCondition('keyboard', null); } return; }
  const dark = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches).catch(() => false);
  const k = await kb.settle(c.action, { dark });
  if (k) { res.keyboard = { line: keyboardInWords(k), ...k }; if (k.shown) await sleep(60); }
  else if (c.action === 'keyboard') res.keyboard = { shown: false, line: res.keyboardHidden || 'no on-screen keyboard: no text field has the cursor', why: 'no text field has the cursor' };
  if (res.keyboardHidden && res.keyboard) { res.keyboard = { shown: false, line: res.keyboardHidden }; }
  if (kb.dragged) { res.keyboard = { ...(res.keyboard || { shown: false, line: 'no on-screen keyboard is up now' }), dragged: kb.dragged }; kb.dragged = null; }
  delete res.keyboardHidden;
  setCondition('keyboard', k && k.shown ? setting(`${k.kind}, a stand-in drawing`, EMULATED) : null);
}

// Conditions that change while a session runs (live.mjs): the connection, the way the device is held, the
// system's colours and motion setting, a slow processor. They stay until changed back, and every stamp says them.
let live = null;
// The window of a device on its side, where its maker's figures are known (Playwright's "<name> landscape").
const PRESET_IS = { mobile: 'iPhone 15', iphone: 'iPhone 15', android: 'Pixel 7', tablet: 'iPad Mini' };
const landscapeOf = (name) => {
  const twin = devices[`${PRESET_IS[name] || name} landscape`];
  return twin?.viewport ? { ...twin.viewport } : null;
};
const liveNow = () => (live ??= new Live(() => ({ page, context, cdp, touch: touchDevice, device: cfg.device, windows: isWindows(), landscapeOf, lessMotion: pc?.installedFirefox ? (less) => pc.lessMotion(less) : null })));

// A camera for pages that ask for one (camera.mjs): a stand-in stream that shows a picture, a video or a made
// barcode. Only in sessions that ask for it (started with "camera", or by the first `camera` step).
let camera = null;
async function useCamera(c) {
  if (!camera) camera = new Camera({ readFiles: (files) => readUploads(files, readSentFile), phone: touchDevice });
  if (isAndroid() && c.answer !== undefined && c.answer !== null) throw new Error('On Android the phone itself asks whether a page may film. Answer when the question is on the screen: answer "Allow while visiting the site", or answer "Never allow".');
  const said = await camera.set(c);
  if (android) {   // in front of the phone's own camera, which films it (android.mjs, Stage)
    const bad = await android.film(camera, await toolHost()).then(() => camera.unreadable());
    if (bad) throw new Error(bad);
  }
  setCondition('camera', setting(camera.stamp(), EMULATED));
  return said;
}

// The phone's own prompts (prompts.mjs): a page's requests for the location, for notifications and for the share
// sheet are held open until the session answers them, drawn in the picture, and said in the result; vibration is
// reported. On phone and tablet devices, and on any device once a session uses `location` or `notifications`.
// Off with "prompts": false. Not in the Windows mode.
let prompts = null, promptsNow = false, promptNotes = [];
const promptsEnv = () => ({ family: touchDevice ? familyOf(cfg.device, cfg.userAgentNow || '') : null, phone: touchDevice, installed: !!(installed || cfg.installed) });
const usePrompts = (always = false) => (cfg.prompts === false || isWindows() || isAndroid() || (!touchDevice && !always && !prompts) ? null : (prompts ??= new Prompts(promptsEnv)));
function stampPrompts() {
  const st = prompts ? prompts.stamp() : {};
  setCondition('location', st.location ? setting(st.location, EMULATED) : null);
  setCondition('notifications', st.notifications ? setting(st.notifications, EMULATED) : null);
}
async function installPrompts(ctx) {
  const pr = usePrompts();
  if (!pr) return;
  await pr.install(ctx);
  const onPage = (p) => {
    p.on('framenavigated', (f) => { if (f === p.mainFrame() && prompts) prompts.newPage(); });
    p.on('pageerror', (e) => { const n = Prompts.missing(String(e && e.message), promptsEnv().family); if (n && !promptNotes.includes(n)) promptNotes.push(n); });
  };
  for (const p of ctx.pages()) onPage(p);
  ctx.on('page', onPage);
}
// What a session start asks for: "location": "LAT,LON" | "allow" | "deny", "notifications": "allow" | "deny".
function promptSettings() {
  if (cfg.location === undefined && cfg.notifications === undefined) return;
  const pr = usePrompts(true);
  if (!pr) throw new Error(isWindows() ? 'location and notifications are not available in the Windows mode yet (docs/prompts.md).' : 'location and notifications were asked for, and prompts are switched off for this session.');
  if (cfg.location !== undefined) { const place = readPlace(cfg.location); pr.setLocation(place ? { place } : { answer: String(cfg.location).toLowerCase() }); }
  if (cfg.notifications !== undefined) pr.setNotifications(String(cfg.notifications).toLowerCase());
  stampPrompts();
}
// After a step: draw the open prompt, and say what the page asked for.
async function settlePrompts(c, res) {
  if (!prompts) return;
  const dark = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches).catch(() => false);
  const r = prompts.report({ said: res.promptSaid || [] });
  delete res.promptSaid;
  if (r || promptsNow) {
    const words = { allow: 'allowed', deny: 'refused', ask: 'not asked for yet' };
    const now = r || { line: `no prompt is open; location: ${words[prompts.state.location.answer]}; notifications: ${words[prompts.state.notifications.answer]}`, open: [] };
    if (promptNotes.length) now.notes = [...(now.notes || []), ...promptNotes];
    res.prompts = now;
  } else if (promptNotes.length) res.prompts = { line: promptNotes[0], open: [], notes: promptNotes.slice(1) };
  promptNotes = [];
  await prompts.draw(page, { dark });
  stampPrompts();
}

// Several windows and tabs (tabs.mjs). `page` is the tab in front; the others stay open behind it and share the
// session's cookies and storage. In a real Edge window the browser itself tells a tab that it is hidden; in the
// other modes every tab counts as visible to the browser, so the session tells the page.
const tabs = new Tabs();
let lastGesture = { start: 0, end: 0 }, tabNotes = [];
const realTabs = () => !!((pc && !pc.standIn) || android);
const hasCdp = () => (pc && pc.browser.engine === 'firefox' ? false : android || pc ? cfg.cdp !== false : (cfg.browser === 'chromium' || cfg.browser === 'chrome') && cfg.cdp !== false);
const tabCdp = new WeakMap();
async function cdpFor(p) {
  if (!hasCdp()) return null;
  if (installed && p === installed.page) return installed.cdp;
  if (!tabCdp.has(p)) tabCdp.set(p, await context.newCDPSession(p).catch(() => null));
  return tabCdp.get(p);
}
// Ask every frame of a page something, without waiting on one that never answers: a PDF that the browser shows in
// its own viewer is such a frame (found on Windows, where a step on such a page then never ended).
async function askFrames(p, fn, arg, ms = 1500) {
  const answers = await Promise.all(p.frames().map((f) => Promise.race([f.evaluate(fn, arg).catch(() => undefined), sleep(ms).then(() => undefined)])));
  return answers.filter((v) => v !== undefined);
}
async function tell(p, hidden) { if (!realTabs()) await askFrames(p, tellHidden, hidden); }
// Tab t comes to the front: what was in front is told that it is hidden, as when a person changes tabs.
async function frontTab(t) {
  if (t.page === page) return;
  const old = page ? tabs.of(page) : null;
  if (old && !old.page.isClosed()) { await tell(old.page, true); old.hidden = true; }
  page = t.page;
  await page.bringToFront().catch(() => {});
  if (t.hidden) { await tell(page, false); t.hidden = false; }
  cdp = await cdpFor(page);
  hand.forget(); lastScreen = null; lastLayout = null; pinched = true;
  if (keyboard) keyboard.forget();
  // The stamp says "installed web app" only while the app's own window is in front.
  if (installed) setCondition('app', page === installed.page ? setting('standalone', REAL, { by: "Chromium's own web-app installer; the phone around it is emulated" }) : null);
  if (clock) await clock.zoneFor(cdp);
  if (live) await live.apply();
}
// The tab that comes to the front when the one in front closes: the one that opened it, else the last one.
async function frontAfter(closed) {
  const opener = closed && closed.opener ? tabs.list.find((t) => t.page === closed.opener) : null;
  let next = opener || tabs.list[tabs.list.length - 1];
  let fresh = false;
  if (!next) { const p = await context.newPage(); next = tabs.adopt(p); fresh = true; }
  page = null;
  await frontTab(next);
  return { next, fresh };
}
// Every page of this browser window notes when it asks for a new tab (see opensInPage).
async function watchOpens(ctx) {
  await ctx.addInitScript(opensInPage).catch(() => {});
  for (const p of ctx.pages()) if (!ownPage(p.url())) await askFrames(p, opensInPage);
}
// After a step's action and before its picture: tabs that opened or closed since the last step.
async function settleTabs(c, res, t0) {
  const gesture = GESTURES.has(c.action);
  // A tab that the tap asked for and that has not begun to arrive (a slow site): a person sees it at once, empty
  // and loading, so the step waits for it instead of showing the old page as if nothing had happened.
  let asked = 0;
  if (page && !page.isClosed()) for (const n of await askFrames(page, opensAsked)) asked += Number(n) || 0;
  let waited = null;
  if (gesture && asked && !tabs.events.some((e) => e.kind === 'opened' && e.t.by !== 'session')) {
    const w0 = Date.now();
    const came = await context.waitForEvent('page', { timeout: TAB_WAIT_MS }).then(() => true, () => false);
    await sleep(20);
    if (came) waited = Date.now() - w0;
    else tabNotes.push(`the page asked for a new tab, and nothing of it has arrived after ${Math.round(TAB_WAIT_MS / 1000)} s (a slow or unreachable address): a person sees an empty tab in front meanwhile. The picture shows the tab it was opened from; the new one is reported with the step in which it arrives`);
  }
  const events = tabs.take();
  const did = tabNotes; tabNotes = [];
  let follow = null;
  for (const e of events.filter((x) => x.kind === 'opened')) {
    const t = e.t;
    if (t.by === 'session') continue;
    // A page of the browser itself (Edge's Downloads panel is one: edge://downloads-hub) is no tab of the person's:
    // it is left alone, not followed and not closed (closing that panel's page never returns).
    if (ownPage(t.page.url())) { tabs.drop(t); continue; }
    t.opener = await t.page.opener().catch(() => null);
    const from = t.opener && tabs.of(t.opener) ? ` from tab ${tabs.of(t.opener).n}` : '';
    if (events.some((x) => x.kind === 'closed' && x.t === t) || t.page.isClosed()) { did.push(`a new tab opened${from} and closed again by itself`); continue; }
    await t.page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
    if (ownPage(t.page.url())) { tabs.drop(t); continue; }
    // A browser lets a page open a window for about five seconds after a tap, and only the document that was tapped.
    // (A tab that the step waited for was asked for during the step, however late its page began to arrive.)
    if (waited !== null) t.at = Math.min(t.at, t0 + 1);
    const g = gesture ? { start: t0, end: Date.now() } : lastGesture;
    const from1 = (t.opener && tabs.of(t.opener)) || tabs.of(page);
    const newDocument = from1 && from1.loadedAt > g.start && from1.loadedAt <= t.at;
    const allowed = t.at >= g.start && t.at - g.end < ACTIVATION_MS && !newDocument;
    if (!allowed) {
      const url = t.page.url();
      await tabs.close(t);
      did.push(`the page tried to open a new tab (${url})${from} without a tap or click: browsers block such a pop-up, and a person sees at most a small "pop-up blocked" note. It was closed here`);
      continue;
    }
    if (tabs.list.length > MAX_TABS) { await tabs.close(t); did.push(`the page opened one tab more than the ${MAX_TABS} a session keeps open; it was closed`); continue; }
    const late = t.at - (gesture ? g.start : g.end);
    t.late = late > SAFARI_MS && (cfg.browser === 'webkit' || (touchDevice && familyOf(cfg.device, cfg.userAgentNow || '') === 'iphone')) ? late : 0;
    follow = t;
  }
  let closedFront = null;
  for (const e of events.filter((x) => x.kind === 'closed')) {
    if (events.some((x) => x.kind === 'opened' && x.t === e.t)) continue;
    if (e.t.page === page) closedFront = e.t; else did.push(`tab ${e.t.n} closed by itself`);
  }
  if (page && page.isClosed() && !closedFront) closedFront = { n: '?', page };
  if (follow) {
    const before = tabs.of(page);
    await follow.page.waitForLoadState('load', { timeout: 15000 }).catch(() => {});
    if (follow.page.isClosed()) did.push('a new tab opened and closed again by itself');
    else {
      if (page.isClosed()) page = null;
      await frontTab(follow);
      if (health) await health.noteLoad(page);
      await preparePage(page, { hide: cfg.hide, revealLazyContent: cfg.prescroll !== false, waitMs: 400 }).catch(() => {});
      did.push(`a new tab opened (tab ${follow.n}) and is in front now, as a person sees it${before && !before.page.isClosed() ? `; tab ${before.n} is behind it${realTabs() ? '' : ' and was told that it is hidden'}. "tab ${before.n}" goes back to it, "tab close" closes this one` : ''}`);
      if (waited > 1000) did.push(`the new tab was empty for ${(waited / 1000).toFixed(1)} s before its page began to arrive`);
      if (follow.late) did.push(`the tab opened about ${(follow.late / 1000).toFixed(1)} s after the tap: Safari only lets a page open a window while the tap is being handled (about a second), so on an iPhone this one may be blocked. Open the window in the tap itself and fill it when the answer arrives`);
      closedFront = null;
    }
  }
  if (closedFront && (!page || page.isClosed())) {
    const { next, fresh } = await frontAfter(closedFront);
    did.push(`${closedFront.n === '?' ? 'the tab in front' : `tab ${closedFront.n}`} was closed by the page; ${fresh ? 'no tab was left, so an empty one was opened' : `tab ${next.n} is in front again`}`);
  }
  if (gesture) lastGesture = { start: t0, end: Date.now() };
  if (tabs.list.length < 2 && !did.length && c.action !== 'tab') return;
  const list = await tabs.describe(page);
  res.tabs = { line: tabsLine(list), open: list.length, list, ...(did.length ? { did } : {}) };
  if (!realTabs() && list.length > 1) res.tabs.note = 'a tab behind is told that it is hidden, and no more: its timers run at full speed here, where a browser slows them down';
}

// The page's clock (clock.mjs): only in a session that uses it.
let clock = null;
const clockNow = () => (clock ??= new Clock(() => ({
  context, page, pages: tabs.list.map((t) => t.page), cdpFor, realTabs: realTabs(), network: live && live.now().network ? `network ${live.now().network}` : null,
  reload: async (p) => { await p.reload({ waitUntil: 'load', timeout: 45000 }); if (p === page) { if (health) await health.noteLoad(page); await preparePage(page, { hide: cfg.hide, revealLazyContent: cfg.prescroll !== false, waitMs: 400 }); } },
})));
// What a session start asks for: "clock": a time, "timezone": a zone. Before the first page loads.
async function clockAtStart(first) {
  if (cfg.clock === undefined && !clock) {
    setCondition('timezone', cfg.timezone ? setting(String(cfg.timezone), EMULATED) : null);
    return;
  }
  const ck = clockNow();
  ck.startZone = cfg.timezone || null;
  if (!ck.on && cfg.clock !== undefined) ck.offset = await ck.time(cfg.clock, first) - Date.now();
  if (ck.on || cfg.clock !== undefined) await ck.follow(context, { time: Date.now() + ck.offset });
  ck.stamp();
}

// A style sheet's own text, as the server gives it (for the older-iOS list): only what the page itself links to.
async function sheetText(url) {
  assertAddress(url, ownFolder);
  const r = await context.request.get(url, { timeout: 15000, maxRedirects: 5, failOnStatusCode: false });
  if (!r.ok()) return null;
  const body = await r.body();
  return body.length > 3e6 ? null : body.toString('utf8');
}

function watchFiles(ctx) {
  if (health) health.watch(ctx);
  downloads.watch(ctx);
  const onPage = (p) => p.on('filechooser', (fc) => { askedChooser = { fc, url: p.url(), told: false }; });
  for (const p of ctx.pages()) onPage(p);
  ctx.on('page', onPage);
}
// Results of a private session reach only the client; everything else a session writes is public.
const privateResults = () => cfg.channel === 'relay';
const signedIn = () => secretTyped || secrets.used.size > 0 || !!(restoredSignin && restoredSignin.restored);
const isWindows = () => cfg.os === 'windows';
// Real iPhone Safari (docs/iphone.md): a session of its own kind (ios/iphone.mjs) behind the same commands, channels
// and results. Loaded only on the Mac it needs.
const isIphone = () => cfg.os === 'ios' || isMac();
// Real Safari on a Mac (docs/mac.md): the same kind of session with a mouse and keys (mac/mac.mjs).
const isMac = () => cfg.os === 'mac';
let iphone = null, iphoneReady = null;
// Real Android (docs/android.md): Chrome on a real Android system in Google's emulator. The page is read by this
// engine as in any session; what a person's hand does goes through the phone (android.mjs).
const isAndroid = () => cfg.os === 'android';
let android = null, androidReady = null;
const androidHand = { page: () => page, pointFor: (c) => pointFor(c), bothEnds: (point, a, b) => bothEnds(point, a, b), touched: (p, c, res) => touched(p, c, res), typeInto: (c, res, typist) => typeInto(c, res, typist), loaded: async () => { if (health) await health.noteLoad(page); await preparePage(page, { hide: cfg.hide, revealLazyContent: false, waitMs: 400 }).catch(() => {}); }, reopen: () => openAndroid(page.url()) };
const iphoneApp = () => path.resolve(process.env.BRIDGE_TOUCH_APP || path.join(REPO_DIR, 'touch-app', 'WebDriverAgentRunner-Runner.app'));
async function startIphone() {
  if (isMac()) {
    const { MacSafari } = await import('../mac/mac.mjs');
    iphone = await MacSafari.start(cfg, { ready: iphoneReady, readSent: readSentFile, write: async (file, res) => { await writeJson(file, res); return JSON.parse(secrets.scrub(JSON.stringify(res))); } });
    return;
  }
  const { IPhone } = await import('../ios/iphone.mjs');
  iphone = await IPhone.start(cfg, {
    ready: iphoneReady, readSent: readSentFile, app: iphoneApp(),
    write: async (file, res) => { await writeJson(file, res); return JSON.parse(secrets.scrub(JSON.stringify(res))); },
  });
}
const needPc = (what) => { if (!pc) throw new Error(`"${what}" needs a Windows session (start one with --os windows).`); };

// The size of the area the page is drawn in, in CSS pixels. A real window has no fixed size to ask Playwright for.
async function viewport() {
  return page.viewportSize() || page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
}
// Mouse input in the page's own (CSS) pixels.
// WebKit at a phone's size takes no wheel from the tool (Playwright refuses it there) and no touch drag either. The
// page is then moved by script, at the place the pointer is: the nearest thing there that scrolls, else the page.
// What the page hears is the scrolling itself, not a wheel or a finger; the result says so (BY_SCRIPT).
const BY_SCRIPT = "moved by script (WebKit at a phone's size takes neither a touch drag nor a wheel from the tool; the page hears the scrolling, not a finger)";
let pointerAt = { x: 0, y: 0 }, wheelByScript = false, lastWheelAt = 0;
const mouse = {
  move: (x, y, o) => { pointerAt = { x, y }; return page.mouse.move(x * inputScale, y * inputScale, o); },
  click: (x, y) => page.mouse.click(x * inputScale, y * inputScale),
  wheel: async (dx, dy) => {
    if (!wheelByScript) {
      try { lastWheelAt = Date.now(); return await page.mouse.wheel(Math.round(dx * inputScale), Math.round(dy * inputScale)); }   // whole pixels: Firefox takes no others
      catch (e) { if (!/not supported in mobile WebKit/.test(String(e.message || e))) throw e; wheelByScript = true; }
    }
    await page.evaluate(({ x, y, dx, dy }) => {
      const can = (el, down) => { const st = getComputedStyle(el), o = down ? st.overflowY : st.overflowX; return /auto|scroll|overlay/.test(o) && (down ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1); };
      let el = document.elementFromPoint(x, y);
      while (el && el !== document.body && el !== document.documentElement && !((dy && can(el, true)) || (dx && can(el, false)))) el = el.parentElement;
      (el && el !== document.body && el !== document.documentElement ? el : window).scrollBy({ left: dx, top: dy, behavior: 'instant' });
    }, { x: pointerAt.x, y: pointerAt.y, dx, dy });
  },
  down: () => page.mouse.down(),
  up: () => page.mouse.up(),
};

// The Linux browsers are one mode of the shared device-and-conditions base (conditions.mjs); Windows + Edge is
// another (windows.mjs). A later mode registers itself the same way and gets the same stamp on its results.
registerMode('linux', {
  label: 'Linux browsers (devices emulated)',
  devices: DEVICE_PRESETS,
  resolve(name) {
    if (DEVICE_PRESETS[name]) return { name, ...DEVICE_PRESETS[name] };
    if (devices[name]) return { name: slug(name), ...devices[name] };
    throw new Error(`Unknown device "${name}". Use desktop | laptop | tablet | mobile | android or a Playwright device name.`);
  },
});
const modeName = () => (isWindows() ? 'windows' : isAndroid() ? 'android' : 'linux');

// The conditions stamp for the result being finished: what it was taken under, and whether each part was real.
function conditionsNow(m) {
  const measured = { window: [(m.windowSize || m.layoutViewport)[0], (m.windowSize || m.layoutViewport)[1]], scrollbar: m.scrollbarWidth || 0, zoom, pixelRatio: m.pixelRatio, forcedColors: m.forcedColors, dark: m.dark };
  if (pc) {
    const st = pc.conditions(measured);
    if (zoom !== 100 && st.zoom) st.zoom.mouseScale = inputScale;
    return st;
  }
  if (android) return android.conditions(measured);
  return emulatedDeviceStamp('linux', { system: `${os.type()} ${os.release()}`, browser: cfg.browser, version: browser ? browser.version() : '', device: cfg.device, touch: touchEnabled, measured });
}

async function blockWrites() {
  if (!cfg.blockWrites) return;
  await context.route('**/*', (route) => {
    const r = route.request();
    if (['GET', 'HEAD', 'OPTIONS'].includes(r.method())) return route.continue();
    // Signing in means sending the form: once a secret has been typed, its own sites may be written to.
    try { const h = new URL(r.url()).hostname.toLowerCase(); if ([...writeHosts].some((w) => h === w || h.endsWith('.' + w))) return route.continue(); } catch {}
    if (blocked.length < 200) blocked.push({ method: r.method(), url: r.url().slice(0, 300) });
    return route.abort();
  });
}

// Opens the browser (Edge, or Firefox) on the PC as configured (cfg.device / screen / scale / theme): Windows' settings are changed first,
// then a fresh browser starts maximized, as it would for someone who just switched their PC on.
async function openWindows(url, change = {}) {
  tabs.leaving();
  if (context) await context.close().catch(() => {});
  context = null;
  if (!pc) pc = await WindowsPC.start({ standIn: !onWindows, browser: cfg.browser });
  if (change.device !== undefined || pc.applied.width === null) {
    const want = resolveDevice('windows', change.device ?? cfg.device, change.device !== undefined ? {} : { screen: cfg.screen, scale: cfg.scale });
    await pc.apply({ ...want, theme: resolveTheme(change.theme ?? cfg.theme ?? pc.asked.theme) });
    cfg.device = want.name;
  } else await pc.apply({ theme: resolveTheme(change.theme ?? pc.asked.theme) });
  cfg.theme = pc.asked.theme;
  // The profile (saved data, per-site zoom) survives a restart, as on a PC, unless a new one is asked for.
  if (change.newProfile && profileDir) { await fs.rm(profileDir, { recursive: true, force: true }).catch(() => {}); profileDir = null; }
  profileDir ??= await pc.newProfile();
  await pc.cleanProfile(profileDir);
  context = await ENGINES[pc.standIn ? 'chromium' : pc.browser.engine].launchPersistentContext(profileDir, { ...pc.launchOptions(), ...zoneOption() });
  touchEnabled = false; touchDevice = false;
  watchFiles(context);
  if (between) await between.watch(context);
  if (camera) { camera.state.phone = touchDevice; camera.state.v++; await camera.install(context); }
  await blockWrites();
  await restoreSignin();
  // A page that prints itself (a "Print" button calling window.print()) would open Edge's print dialog and stop
  // there. Note the request instead; the pages are then made with the same print engine (see print.mjs).
  await context.addInitScript(() => {
    window.print = () => {
      window.__bridgePrintAsked = (window.__bridgePrintAsked || 0) + 1;
      try { window.dispatchEvent(new Event('beforeprint')); window.dispatchEvent(new Event('afterprint')); } catch {}
    };
  });
  if (pc.browser.engine === 'firefox' && !pc.standIn) await context.addInitScript(watchFileFields);
  await watchOpens(context);
  const lostTabs = tabs.watch(context);
  if (lostTabs) tabNotes.push(`the ${lostTabs === 1 ? 'other tab was' : `${lostTabs} other tabs were`} closed with the old browser window; this is tab 1 again`);
  page = context.pages()[0] || await context.newPage();
  tabs.adopt(page);
  await clockAtStart(page);
  cdp = hasCdp() ? await context.newCDPSession(page) : null;
  pc.window = 'maximized';
  zoom = 100; inputScale = 1;
  if (url) {
    await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    if (health) await health.noteLoad(page);
    await preparePage(page, { hide: cfg.hide, revealLazyContent: cfg.prescroll !== false, waitMs: 600 });
  }
  await pc.focusPage();
  await measure();
}

// Chrome on the phone, opened (again) on this address: on the start, on another screen or text size, and when Chrome
// has gone away. It keeps its cookies and storage, as on a phone.
async function openAndroid(url, deviceName) {
  tabs.leaving();
  if (!android) {
    android = await (androidReady ?? Android.prepare());
    android.connectTo ??= connectWith(ENGINES.chromium);
    if (cfg.location) await android.locate(cfg.location);
  }
  browser = await android.open(deviceName);
  context = android.context; cfg.device = android.device.name;
  touchEnabled = touchDevice = true;
  watchFiles(context);
  await watchPhoneFiles();
  if (between) await between.watch(context);
  await blockWrites();
  await watchOpens(context);
  const lostTabs = tabs.watch(context);
  page = context.pages()[0] || await context.newPage();
  for (const p of context.pages()) if (p !== page) await p.close().catch(() => {});
  if (lostTabs > 1) tabNotes.push(`Chrome was started afresh; of its tabs only this one was opened again`);
  tabs.adopt(page);
  // A message of the page (alert, confirm) is shown by the phone and stops the page's script until it is answered.
  const hear = (p) => p.on('dialog', (d) => { if (android) android.heard({ type: d.type(), text: d.message() }); });
  context.pages().forEach(hear); context.on('page', hear);
  cdp = await cdpFor(page);
  if (url && url !== 'about:blank') {
    await android.unless(page.goto(url, { waitUntil: 'load', timeout: 45000 }));
    if (android.dialog) return;
    if (health) await health.noteLoad(page);
    await preparePage(page, { hide: cfg.hide, revealLazyContent: cfg.prescroll !== false, waitMs: 600 });
  }
  if (live) await live.apply({ keep: true }).catch(() => {});
}
// The first page, once the phone, its Chrome and its camera are ready.
async function androidFirst() {
  await android.unless(page.goto(assertAddress(cfg.url, ownFolder), { waitUntil: 'load', timeout: 60000 }));
  if (android.dialog) return;
  if (health) await health.noteLoad(page);
  await preparePage(page, { hide: cfg.hide, revealLazyContent: cfg.prescroll !== false, waitMs: 600 });
}
// A file that Chrome saves on the phone is fetched from the phone's own Download folder.
async function watchPhoneFiles() {
  const s = await browser.newBrowserCDPSession().catch(() => null), on = new Map();
  if (!s) return;
  s.on('Browser.downloadWillBegin', (e) => {
    let ok, fail; const arrives = new Promise((a, b) => { ok = a; fail = b; });
    on.set(e.guid, { ok, fail });
    downloads.begun({ name: e.suggestedFilename, from: e.url, arrives: arrives.then((there) => android.fetchFile(there, e.suggestedFilename)) });
  });
  s.on('Browser.downloadProgress', (e) => { const d = on.get(e.guid); if (!d || e.state === 'inProgress') return; on.delete(e.guid); if (e.state === 'completed') d.ok(e.filePath); else d.fail(new Error('Chrome broke the download off')); });
  await s.send('Browser.setDownloadBehavior', { behavior: 'default', eventsEnabled: true }).catch(() => {});
}

// The whole page in one picture, without touching the window: Playwright's own full-page screenshot resizes the
// page behind the scenes, which in a real Edge window leaves the page without its scrollbar afterwards.
// Edge hides the window's scrollbar while it draws a whole-page picture and does not always put it back.
// A page that had one must have it again before anything else is looked at, or every later picture is wrong.
const scrollbarNow = () => page.evaluate(() => innerWidth - document.documentElement.clientWidth).catch(() => 0);
let scrollbarRestoredBy = null;
async function restoreScrollbar(before) {
  if (!(before > 0) || await scrollbarNow() > 0) return;
  const tries = [
    ['unhide', () => cdp.send('Emulation.setScrollbarsHidden', { hidden: false })],
    ['metrics', () => cdp.send('Emulation.clearDeviceMetricsOverride')],
    ['resize', async () => {
      const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget');
      if (bounds.windowState && bounds.windowState !== 'normal') {
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
        await sleep(250);
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: bounds.windowState } });
      } else {
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: bounds.width - 40 } });
        await sleep(250);
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: bounds.width } });
      }
    }],
  ];
  for (const [name, fix] of tries) {
    try { await fix(); } catch {}
    for (let i = 0; i < 6; i++) { await sleep(120); if (await scrollbarNow() > 0) { scrollbarRestoredBy = name; return; } }
  }
  scrollbarRestoredBy = 'nothing';
}

async function fullPageShot(file, png = false) {
  if (!(pc || android) || !cdp) return page.screenshot({ path: file, ...(png ? { type: 'png' } : { type: 'jpeg', quality: 80 }), scale: 'css', animations: 'disabled', fullPage: true });
  scrollbarRestoredBy = null;
  const bar = await scrollbarNow();
  const { cssContentSize: size } = await cdp.send('Page.getLayoutMetrics');
  const dpr = cfg.detail || 1, limit = Math.floor(16000 / dpr);   // the browser can't draw a taller picture in one piece
  const height = Math.min(Math.ceil(size.height), limit);
  const { data } = await cdp.send('Page.captureScreenshot', { ...(png ? { format: 'png' } : { format: 'jpeg', quality: 84 }), captureBeyondViewport: true, clip: { x: 0, y: 0, width: Math.ceil(size.width), height, scale: 1 } });
  await fs.writeFile(file, Buffer.from(data, 'base64'));
  if (android) await android.mend(cdp);
  await restoreScrollbar(bar);
  return height < Math.ceil(size.height) ? `the page is ${Math.ceil(size.height)}px tall; the picture stops at ${height}px (scroll and observe for the rest)` : null;
}

// For the before/after comparison (compare-run.mjs): what the page is made of (describe: a function run in the
// page) and its whole-page picture, lossless. Edge hides the window's scrollbar while it draws a whole-page
// picture, which lets the page spread into that space; so the scrollbar is put out of the way for the description
// too, and both show the page at the same width. It is put back afterwards.
async function describedPicture(describe, file) {
  const bar = pc && cdp ? await scrollbarNow() : 0;
  if (bar > 0) { await cdp.send('Emulation.setScrollbarsHidden', { hidden: true }).catch(() => {}); await sleep(250); }
  try {
    const snap = await page.evaluate(describe);
    const note = await fullPageShot(file, true);
    return { snap, note: typeof note === 'string' ? note : null, scrollbarHidden: bar > 0 ? bar : 0 };
  } finally { if (bar > 0) await restoreScrollbar(bar); }
}

// What the page is really being shown at. The browser's zoom is remembered per site, so it is measured, not assumed.
async function measure() {
  if (!pc) return;
  const dpr = await page.evaluate(() => devicePixelRatio).catch(() => null);
  if (!dpr) return;
  cfg.detail = Math.round(dpr * 1000) / 1000;
  const z = (dpr / (pc.applied.scale / 100)) * 100;
  const now = pc.browser.zoomSteps.reduce((a, b) => (Math.abs(b - z) < Math.abs(a - z) ? b : a));
  if (now === zoom) return;
  zoom = now;
  inputScale = 1;
  if (zoom === 100) return;
  // Find out where a mouse position lands in a zoomed page by trying it once.
  try {
    // The browser can report the pointer's old place first (the page has moved under it), so the one near the top counts.
    await page.evaluate(() => { window.__bridgeMouse = null; const on = (e) => { if (e.clientY < 8) { window.__bridgeMouse = e.clientX; removeEventListener('mousemove', on, true); } }; addEventListener('mousemove', on, true); });
    await page.mouse.move(240, 2);
    let x = null;
    for (let i = 0; i < 10 && !(x = await page.evaluate(() => window.__bridgeMouse)); i++) await sleep(30);
    if (x > 0) inputScale = Math.round((240 / x) * 100) / 100;
  } catch {}
}

// Sets the browser's own zoom the way a person does (Ctrl + / Ctrl - / Ctrl 0), one step at a time.
async function setBrowserZoom(percent) {
  const target = Number(String(percent).replace('%', ''));
  if (!pc.browser.zoomSteps.includes(target)) throw new Error(`${pc.browser.name} zooms in steps: ${pc.browser.zoomSteps.join(', ')} (percent). "${percent}" is not one of them.`);
  await measure();
  if (pc.standIn) {
    // No real browser window to zoom: scale the page's CSS instead, and say so.
    await page.evaluate((z) => { document.documentElement.style.zoom = String(z); }, target / 100);
    return { zoom: target, by: 'css (stand-in, approximate)' };
  }
  if (target === 100) await pc.keys('ctrl+0');
  else {
    let guard = 0;
    while (zoom !== target && guard++ < 20) {
      const before = zoom;
      await pc.keys(target > zoom ? 'ctrl+plus' : 'ctrl+minus');
      await sleep(350);
      await measure();
      if (zoom === before) break;
    }
  }
  await sleep(400);
  await measure();
  if (zoom !== target) throw new Error(`${pc.browser.name}'s zoom is at ${zoom}%, not ${target}% (the key presses did not all take effect).`);
  return { zoom, by: `${pc.browser.name} (Ctrl +/-)` };
}

// Resizes the browser's window: maximized (the default), half (as when snapped to one side), or WxH.
async function setWindow(spec) {
  const how = String(spec || 'maximized').toLowerCase();
  const windowId = cdp && (await cdp.send('Browser.getWindowForTarget')).windowId;
  // Without the Chromium protocol Windows itself resizes it, in the screen's own pixels.
  const set = (bounds) => (cdp ? cdp.send('Browser.setWindowBounds', { windowId, bounds }) : pc.place(Math.round((bounds.width || 0) * k), Math.round((bounds.height || 0) * k)));
  const k = pc.applied.scaleBy === 'windows' ? pc.applied.scale / 100 : 1;
  if (how === 'maximized' || how === 'max') { if (cdp) await set({ windowState: 'normal' }).catch(() => {}); await set({ windowState: 'maximized' }); pc.window = 'maximized'; }
  else {
    const scr = await page.evaluate(() => ({ w: screen.availWidth, h: screen.availHeight }));
    let w, h;
    const m = /^(\d{3,4})x(\d{3,4})$/.exec(how);
    if (how === 'half' || how === 'snap') { w = Math.round(scr.w / 2); h = scr.h; }
    else if (m) { w = Math.min(+m[1], scr.w); h = Math.min(+m[2], scr.h); }
    else throw new Error('window must be maximized | half | WIDTHxHEIGHT (the window\'s outer size, e.g. 1280x800)');
    if (cdp) await set({ windowState: 'normal' });
    await set({ left: 0, top: 0, width: w, height: h });
    pc.window = how === 'half' || how === 'snap' ? `half the screen (${w}x${h})` : `${w}x${h}`;
  }
  await sleep(600);
  return pc.window;
}

// The session's time zone, for a new browser window: the one a `clock zone` step chose, else the one it started with.
function zoneOption() {
  const zone = (clock && clock.zone) || cfg.timezone;
  return zone ? { timezoneId: readZone(zone, 'timezone') } : {};
}
async function openContext(deviceName, url) {
  assertAddress(url, ownFolder);
  hand.forget();
  tabs.leaving();
  if (isWindows()) return openWindows(url, deviceName === cfg.device ? {} : { device: deviceName });
  if (isAndroid()) return openAndroid(url, deviceName);
  if (cfg.browser === 'edge') throw new Error('Microsoft Edge runs on Windows: start the session with --os windows.');
  if (installed) { await installed.close(); installed = null; context = null; }
  if (context) await context.close().catch(() => {});
  const { name: _n, defaultBrowserType: _d, ...dev } = resolveDevice('linux', deviceName);
  if (cfg.installed) {
    if (cfg.browser !== 'chromium') throw new Error(`An installed web app is opened with Chromium's own installer; ${cfg.browser === 'firefox' ? 'Firefox has no installed web apps' : 'this browser has none here (Safari\'s "Add to Home Screen" belongs to the iPhone mode)'}. Start the session with the default browser.`);
    if (!url) throw new Error('An installed web app needs the address of the page to install.');
    const o = { ...dev, deviceScaleFactor: cfg.detail === 'device' ? dev.deviceScaleFactor || 1 : cfg.detail || 1, ignoreHTTPSErrors: true, ...zoneOption() };
    touchDevice = !!dev.hasTouch; touchEnabled = !!o.hasTouch;
    cfg.device = deviceName;   // before anything is put into the app's pages (see below)
    const app = new Installed({ engine: ENGINES.chromium, contextOptions: o, device: dev, deviceName, prepare: async (ctx) => {
      context = ctx;
      watchFiles(ctx);
      if (between) await between.watch(ctx);
      if (camera) { camera.state.phone = touchDevice; camera.state.v++; await camera.install(ctx); }
      await installPrompts(ctx);
      await blockWrites();
      await restoreSignin();
      if (clock || cfg.clock !== undefined) throw new Error('The clock cannot be set in a session that runs an installed web app yet; start the session without --installed to use it.');
    } });
    // What shows while the app's window opens and loads again is not something between steps.
    if (between) between.pause(true);
    try { await app.open(url); } finally { if (between) between.pause(false); }
    installed = app; appSaid = false;
    context = app.context; page = app.page; cdp = app.cdp; browser = app.context.browser();
    await watchOpens(context);
    tabs.watch(context); tabs.adopt(page);
    for (const t of [...tabs.list]) if (t.page !== page) { if (t.page.url() === 'about:blank') await tabs.close(t); else tabs.adopt(t.page); }
    cfg.device = deviceName;
    setCondition('app', setting('standalone', REAL, { by: "Chromium's own web-app installer; the phone around it is emulated" }));
    if (health) await health.noteLoad(page);
    await preparePage(page, { hide: cfg.hide, revealLazyContent: cfg.prescroll !== false, waitMs: 600 });
    return;
  }
  setCondition('app', null);
  // "detail": "device" keeps the pixel ratio of the device itself (3 on most phones), so a page picks the pictures
  // it would pick there and a zoom crop has every pixel the device has.
  const opts = { ...dev, deviceScaleFactor: cfg.detail === 'device' ? dev.deviceScaleFactor || 1 : cfg.detail || 1, ignoreHTTPSErrors: true, ...zoneOption() };
  if (cfg.browser === 'firefox') { delete opts.isMobile; delete opts.hasTouch; }
  touchDevice = !!dev.hasTouch;
  touchEnabled = !!opts.hasTouch;
  context = await browser.newContext(opts);
  cfg.device = deviceName;   // before anything is put into the pages: what a page finds depends on which phone it is on
  watchFiles(context);
  if (between) await between.watch(context);
  if (camera) { camera.state.phone = touchDevice; camera.state.v++; await camera.install(context); }
  await installPrompts(context);
  if (live) await live.before(context, { touch: touchDevice, chromium: (cfg.browser === 'chromium' || cfg.browser === 'chrome') && cfg.cdp !== false, windows: false });
  await blockWrites();
  await restoreSignin();
  await watchOpens(context);
  const lostTabs = tabs.watch(context);
  if (lostTabs) tabNotes.push(`the ${lostTabs === 1 ? 'other tab was' : `${lostTabs} other tabs were`} closed with the old browser window; this is tab 1 again`);
  page = await context.newPage();
  tabs.adopt(page);
  await clockAtStart(page);
  // cfg.cdp === false makes Chromium behave like WebKit/Firefox (no protocol access); used to test those paths.
  cdp = await cdpFor(page);
  if (url) {
    await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    if (health) await health.noteLoad(page);
    await preparePage(page, { hide: cfg.hide, revealLazyContent: cfg.prescroll !== false, waitMs: 600 });
  }
}

// ---------------------------------------------------------------------------- the window's own numbers
// The window's own size and its scrollbar, for a window whose size the tool set (every emulated device). The part
// of the page that is seen, times how large it is shown, is the window without its scrollbar.
function windowOf(st) {
  const vp = pc || android ? null : page.viewportSize();
  const v = st.seen; delete st.seen;
  if (!vp || !v || !(v[2] > 0)) return st;
  st.windowSize = [vp.width, vp.height];
  st.scrollbarWidth = Math.max(0, Math.round(vp.width - v[0] * v[2]));
  return st;
}

// Things on screen that reach under a scrollbar that takes up space: the classic cause is width:100vw, which is
// the window's width including the scrollbar, so the right end of the element is hidden behind it.
const underScrollbar = () => {
  const cw = document.documentElement.clientWidth, sb = innerWidth - cw;
  if (sb < 1) return [];
  const out = [];
  const desc = (n) => n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  const all = document.body ? document.body.querySelectorAll('*') : [];
  for (let i = 0; i < all.length && i < 6000 && out.length < 6; i++) {
    const el = all[i];
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 4 || r.right <= cw + 1 || r.left >= cw || r.bottom <= 0 || r.top >= innerHeight) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || el.id === '__bridge_marks') continue;
    if (el.parentElement && out.some((o) => o.el.contains(el))) continue;
    out.push({ el, element: desc(el), position: cs.position, hiddenPx: Math.round(Math.min(r.right, innerWidth) - cw), width: Math.round(r.width), cssWidth: el.style.width || null });
  }
  return out.map(({ el: _e, ...o }) => o);
};

// ---------------------------------------------------------------------------- targeting + gestures
async function assertRef(c) {
  if (c.ref === undefined) return;
  const n = await page.locator(`[data-bridge-ref="${Number(c.ref)}"]`).count();
  if (!n) throw new Error(`Element ${c.ref} is not in the current map (page changed or never mapped). Run observe and use the new numbers.`);
}
function locatorFor(c) {
  if (c.ref !== undefined) return page.locator(`[data-bridge-ref="${Number(c.ref)}"]`).first();
  if (c.selector) return page.locator(c.selector).first();
  // By its words: the first thing a person could see. A page often keeps a hidden copy of the same words (a
  // closed menu, another state of the same screen) earlier in its source.
  if (c.text) {
    // ...or, when no words on the screen fit, what carries them as its name (an icon button): see whichOf.
    if (c.named !== undefined) return page.locator(NAMED).filter({ visible: true }).nth(c.named);
    const all = page.getByText(c.text, { exact: false }).filter({ visible: true });
    return c.nth ? all.nth(c.nth) : all.first();
  }
  return null;
}
// Words that fit several things: a person names what is in front of them. So, in this order (target.mjs):
//   words on the screen that a finger can reach; an icon button or picture on the screen that carries the words as
//   its name; the same two further up or down the page; words that show through something lying over them.
// Words that are only behind something painted, or fully transparent, stay the target, and pointFor says why
// nothing is done with them. Settled once, when the step starts.
async function whichOf(c) {
  for (const t of [c, c.after, c.from, c.to]) {
    if (!t || typeof t !== 'object' || !t.text || t.ref !== undefined || t.selector || !page) continue;
    delete t.nth; delete t.named; delete t.over;
    // of several in the same state, one that reads just the words before one that only holds them ("Share" before "Shared with you")
    const first = (list, state) => { const i = list.findIndex((j) => j && j.state === state && j.exact); return i >= 0 ? i : list.findIndex((j) => j && j.state === state); };
    const texts = await page.getByText(t.text, { exact: false }).filter({ visible: true }).evaluateAll(judge, { limit: 1000, text: String(t.text) }).catch(() => []);
    let i = first(texts, 'seen');
    if (i >= 0) { if (i) t.nth = i; continue; }
    const named = await page.locator(NAMED).filter({ visible: true }).evaluateAll(judge, { limit: 1000, words: String(t.text) }).catch(() => []);
    const pick = [[named, 'seen'], [texts, 'off'], [named, 'off'], [texts, 'through'], [named, 'through']].find(([list, state]) => first(list, state) >= 0);
    if (pick) { i = first(pick[0], pick[1]); if (pick[0] === named) t.named = i; else if (i) t.nth = i; continue; }
    if (!texts.length && named.some(Boolean)) t.named = named.findIndex(Boolean);
  }
}
// One target, judged where it is now: can a finger reach it, and where (target.mjs)?
const judged = async (loc) => (await loc.evaluateAll(judge, { limit: 1 }).catch(() => []))[0] || null;
const byWords = (c) => !!c.text && c.ref === undefined && !c.selector;
const ofTarget = (c) => (byWords(c) ? `the words "${String(c.text).slice(0, 40)}"` : c.ref !== undefined ? `element ${c.ref}` : 'the target');
// What a finger put at p touches, as the result's "tapped" line.
async function touched(p, c, res) {
  const what = await page.evaluate(sayAt, { x: p.x, y: p.y }).catch(() => null);
  const line = touchedLine(what, c);
  if (line) { res.tapped = line; return; }
  const vp = await viewport().catch(() => null);
  if (vp && (p.x < 0 || p.y < 0 || p.x >= vp.width || p.y >= vp.height)) res.tapped = 'nothing: that place is outside the window';
}
// Why a target was not found, in words.
const notFound = (c) => (c.text && c.ref === undefined && !c.selector
  ? `Nothing to be seen on the page reads "${c.text}". Run observe to see what is there (use an element's number, or its exact words).`
  : 'Target not visible (map may be stale: run observe again).');
async function pointFor(c) {
  if (c.x !== undefined && c.y !== undefined) return { x: Number(c.x), y: Number(c.y) };
  let loc = locatorFor(c);
  if (!loc) return null;
  // A selector that fits several things: a finger goes to the first one that can be seen, as with words. (A page
  // often keeps a hidden copy earlier in its source: a closed menu, a folded section.)
  if (c.selector && c.ref === undefined) {
    const seen = page.locator(c.selector).filter({ visible: true }).first();
    if (!(await loc.isVisible().catch(() => true)) && await seen.count().catch(() => 0)) loc = seen;
  }
  const there = await loc.scrollIntoViewIfNeeded({ timeout: 5000 }).then(() => true, () => false);
  if (!there && !(await loc.count().catch(() => 1))) throw new Error(notFound(c));
  // A finger touches what is on top. Where the target is free, that is where it goes (the middle, if that is free);
  // words that nothing shows are not acted on; and if something lies over all of it, the result says what.
  const j = there ? await judged(loc) : null;
  delete c.over;
  if (j && byWords(c) && notShown(j)) throw new Error(refusal(c.text, j));
  if (j && (j.state === 'behind' || j.state === 'through')) c.over = { state: j.state, of: ofTarget(c) };
  const fx = j && j.state === 'seen' ? j.fx : 0.5, fy = j && j.state === 'seen' ? j.fy : 0.5;
  if (inputScale !== 1) {
    // Zoomed Edge: measure in the page's own pixels (mouse.* converts them).
    const r = await loc.evaluate((el, f) => { const q = el.getBoundingClientRect(); return q.width && q.height ? [q.left + q.width * f[0], q.top + q.height * f[1]] : null; }, [fx, fy], { timeout: 5000 });
    if (!r) throw new Error(notFound(c));
    return { x: r[0], y: r[1] };
  }
  const b = await loc.boundingBox({ timeout: 5000 }).catch((e) => { if (/Timeout/.test(String(e.message))) return null; throw e; });
  if (!b) throw new Error(notFound(c));
  const p = { x: b.x + b.width * fx, y: b.y + b.height * fy };
  // Still outside the window after scrolling to it: a finger put there touches nothing, so that is not called done.
  if (j && j.state === 'off') {
    const vp = await viewport();
    if (p.x < 0 || p.y < 0 || p.x >= vp.width || p.y >= vp.height) {
      const of = ofTarget(c);
      throw new Error(`${of[0].toUpperCase()}${of.slice(1)} could not be brought into the window (it stays outside it after scrolling), so nothing was done. observe shows what is on the screen.`);
    }
  }
  return p;
}

async function swipe(c) {
  const vp = await viewport();
  const dir = String(c.direction || 'up').toLowerCase();
  const start = (await pointFor(c)) || { x: vp.width / 2, y: vp.height / 2 };
  const dist = Number(c.distance) || Math.round((dir === 'up' || dir === 'down' ? vp.height : vp.width) * 0.6);
  // Finger direction: "up" moves the finger up, which scrolls content down (as on a phone).
  const d = { up: [0, -dist], down: [0, dist], left: [-dist, 0], right: [dist, 0] }[dir];
  if (!d) throw new Error('direction must be up | down | left | right');
  const end = { x: Math.min(Math.max(start.x + d[0], 1), vp.width - 1), y: Math.min(Math.max(start.y + d[1], 1), vp.height - 1) };
  if (cdp && !pc) {
    const steps = 12;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: start.x + (end.x - start.x) * i / steps, y: start.y + (end.y - start.y) * i / steps }] });
      await sleep(Math.round((Number(c.durationMs) || 300) / steps));
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    return 'touch';
  }
  // WebKit / Firefox: no raw touch injection in Playwright; approximate with wheel scrolling at the start point.
  // A Windows PC without a touch screen: the mouse wheel is what a person there has.
  // Firefox goes on scrolling what the wheel scrolled last for a second and a half, wherever the pointer now is
  // (its "wheel transaction"). A finger put down somewhere else moves what is under it, so that time is waited out.
  if (!pc && cfg.browser === 'firefox' && Date.now() - lastWheelAt < 1700) await sleep(1700 - (Date.now() - lastWheelAt));
  await mouse.move(start.x, start.y);
  if (!pc && cfg.browser === 'firefox') await sleep(120);
  await mouse.wheel(-(end.x - start.x), -(end.y - start.y));
  return pc ? 'wheel (a PC without a touch screen)' : wheelByScript ? BY_SCRIPT : 'wheel-fallback';
}


// ---------------------------------------------------------------------------- live scroll (motion)
// Scrolls continuously with real input while recording frames and motion metrics, so problems that only
// exist in motion (flicker, jank, elements jumping, scroll snapping back, reveal animations misfiring)
// become visible. Chromium records a true frame stream (screencast); WebKit/Firefox fall back to
// screenshots between scroll steps (fewer frames, no layout-shift API).
async function liveScroll(c, dir, res) {
  if (c.fresh) {
    // Reload without the tool's lazy-load pre-scroll, so one-time scroll effects (reveals, banners,
    // sticky activations) happen during the recording, as they would for a first-time visitor.
    await page.reload({ waitUntil: 'load', timeout: 45000 });
    await preparePage(page, { hide: cfg.hide, revealLazyContent: false, waitMs: 800 });
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    res.fresh = true;
  }
  const vp = await viewport();
  const { y0, maxY } = await page.evaluate(() => ({ y0: Math.round(scrollY), maxY: document.documentElement.scrollHeight - innerHeight }));
  let target;
  if (c.to === 'bottom') target = maxY;
  else if (c.to === 'top') target = 0;
  else if (c.to !== undefined) target = Number(c.to);
  else target = y0 + (Number(c.distance) || vp.height * 3);
  target = Math.max(0, Math.min(maxY, target));
  const speed = Math.max(100, Math.min(Number(c.speed) || 900, 6000));           // px per second
  const durationMs = Math.min(Math.abs(target - y0) / speed * 1000, 20000);
  const mode = c.mode || (touchEnabled && cdp ? 'touch' : 'wheel');
  const maxFrames = Math.min(Number(c.maxFrames) || 80, 200);

  // One clock for everything: milliseconds since this moment, measured on the page's own clock. Frames carry the
  // compositor's swap time (epoch-based, like performance.timeOrigin), so they line up with the in-page events.
  const zeroAt = await page.evaluate(() => {
    const m = (window.__bridgeMotion = { trace: [], shifts: [], longTasks: [], t0: performance.now(), stop: false });
    let last = performance.now();
    const loop = (t) => { m.trace.push([Math.round(t - m.t0), Math.round(t - last), Math.round(scrollY)]); last = t; if (!m.stop) requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    const desc = (n) => (n && n.nodeName ? n.nodeName.toLowerCase() + (n.id ? '#' + n.id : '') + (n.className && typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '') : null);
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (m.stop) return;
          m.shifts.push({ t: Math.round(e.startTime - m.t0), value: +e.value.toFixed(4), sources: (e.sources || []).slice(0, 4).map((x) => ({ element: desc(x.node), fromY: x.previousRect ? Math.round(x.previousRect.y) : null, toY: x.currentRect ? Math.round(x.currentRect.y) : null, fromH: x.previousRect ? Math.round(x.previousRect.height) : null, toH: x.currentRect ? Math.round(x.currentRect.height) : null })) });
        }
      }).observe({ type: 'layout-shift', buffered: false });
    } catch {}
    try { new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!m.stop) m.longTasks.push({ t: Math.round(e.startTime - m.t0), ms: Math.round(e.duration) }); }).observe({ type: 'longtask', buffered: false }); } catch {}
    return performance.timeOrigin + m.t0;
  });

  const frames = [];
  const tStart = Date.now();
  let onFrame = null;
  if (cdp) {
    onFrame = async ({ data, metadata, sessionId }) => {
      frames.push({ data, t: Math.round((metadata.timestamp ? metadata.timestamp * 1000 : Date.now()) - zeroAt), y: Math.round(metadata.scrollOffsetY || 0) });
      try { await cdp.send('Page.screencastFrameAck', { sessionId }); } catch {}
    };
    cdp.on('Page.screencastFrame', onFrame);
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 65, maxWidth: Math.round(vp.width * (cfg.detail || 1)), maxHeight: Math.round(vp.height * (cfg.detail || 1)), everyNthFrame: 1 });
  }
  const grab = async () => {
    if (cdp) return;
    const buf = await page.screenshot({ type: 'jpeg', quality: 65, scale: pc ? 'device' : 'css', animations: 'allow' });
    frames.push({ data: buf.toString('base64'), t: Date.now() - zeroAt, y: await page.evaluate(() => Math.round(scrollY)) });
  };

  const dir1 = target >= y0 ? 1 : -1;
  if (mode === 'touch' && cdp) {
    // Repeated finger drags; each releases with momentum, like a person flicking through a page.
    const strokes = Math.max(1, Math.ceil(Math.abs(target - y0) / (vp.height * 0.55)));
    const strokeMs = Math.max(120, Math.min(600, (vp.height * 0.55) / speed * 1000));
    for (let k = 0; k < strokes; k++) {
      const x = vp.width / 2, ya = dir1 > 0 ? vp.height * 0.78 : vp.height * 0.22, yb = dir1 > 0 ? vp.height * 0.23 : vp.height * 0.77;
      const steps = 10;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: ya }] });
      for (let i = 1; i <= steps; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: ya + (yb - ya) * i / steps }] });
        await sleep(strokeMs / steps);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(Number(c.pauseMs) || 150);
      if (Date.now() - tStart > 25000) break;
    }
  } else {
    // Mouse-wheel ticks at a steady speed (also the WebKit/Firefox path). Time-based: each tick scrolls to where
    // the page should be by now, so the speed holds however long each wheel event takes to round-trip.
    const tick = cdp ? 16 : 120;
    const total = target - y0;
    let done = 0;
    await mouse.move(vp.width / 2, vp.height / 2);
    for (;;) {
      const elapsed = Date.now() - tStart;
      const dy = Math.round(Math.min(1, elapsed / Math.max(durationMs, 1)) * total) - done;
      if (dy) { await mouse.wheel(0, dy); done += dy; }
      if (!cdp) await grab(); else await sleep(tick);
      if (elapsed >= durationMs) break;
    }
  }
  const settle = Number(c.settleMs) || 1200;
  const settleEnd = Date.now() + settle;
  while (Date.now() < settleEnd) { if (!cdp) await grab(); await sleep(cdp ? 50 : 250); }
  if (cdp) {
    await cdp.send('Page.stopScreencast').catch(() => {});
    cdp.off('Page.screencastFrame', onFrame);
  }
  const m = await page.evaluate(() => { const x = window.__bridgeMotion; x.stop = true; return { trace: x.trace, shifts: x.shifts, longTasks: x.longTasks }; });

  // Keep an even sample if the stream is long (first and last always kept).
  let kept = frames;
  if (frames.length > maxFrames) kept = Array.from({ length: maxFrames }, (_, i) => frames[Math.round(i * (frames.length - 1) / (maxFrames - 1))]);
  await fs.mkdir(path.join(dir, 'frames'), { recursive: true });
  res.frameFiles = [];
  for (const [i, f] of kept.entries()) {
    const name = `frames/${String(i + 1).padStart(3, '0')}_${String(f.t).padStart(5, '0')}ms_y${f.y}.jpg`;
    await fs.writeFile(path.join(dir, name), Buffer.from(f.data, 'base64'));
    res.frameFiles.push(name);
  }

  // Motion metrics from the in-page trace.
  const gaps = m.trace.slice(1).map((r) => r[1]).sort((a, b) => a - b);
  const pct = (p) => (gaps.length ? gaps[Math.min(gaps.length - 1, Math.floor(p * gaps.length))] : null);
  const reversals = [];
  for (let i = 1; i < m.trace.length; i++) {
    const d = m.trace[i][2] - m.trace[i - 1][2];
    if (d * dir1 < -30) reversals.push({ t: m.trace[i][0], fromY: m.trace[i - 1][2], toY: m.trace[i][2] });
  }
  const motion = {
    mode, from: y0, to: target, reachedY: m.trace.length ? m.trace[m.trace.length - 1][2] : null,
    durationMs: Date.now() - tStart,
    frames: { streamed: frames.length, saved: kept.length, pageFrames: m.trace.length, source: cdp ? 'screencast (frames as Chromium paints them; it can skip some under load, compare with pageFrames)' : 'screenshots between steps' },
    clock: 'all times in ms since recording start, on the page clock (frames use the compositor swap time)',
    frameTiming: gaps.length ? { count: gaps.length, medianMs: pct(0.5), p95Ms: pct(0.95), worstMs: gaps[gaps.length - 1], over50ms: gaps.filter((g) => g > 50).length, note: 'requestAnimationFrame intervals; ~16.7ms = 60fps. Headless timing is indicative, not a device benchmark.' } : null,
    layoutShifts: { count: m.shifts.length, total: +m.shifts.reduce((a, b) => a + b.value, 0).toFixed(4), entries: m.shifts.slice(0, 30), note: cdp ? 'elements that moved on their own during the scroll (not the scroll itself)' : 'not available in this browser' },
    scrollReversals: reversals.slice(0, 20),
    longTasks: m.longTasks.slice(0, 20),
  };
  motion.scale = cfg.detail || 1;
  motion.viewport = vp;
  motion.frameMeta = kept.map((f, i) => ({ file: res.frameFiles[i], t: f.t, y: f.y }));
  await writeJson(path.join(dir, 'motion.json'), motion);
  res.files.push('motion.json');
  res.motion = { frames: motion.frames, frameTiming: motion.frameTiming, layoutShifts: { count: motion.layoutShifts.count, total: motion.layoutShifts.total }, scrollReversals: reversals.length, longTasks: m.longTasks.length, from: y0, to: target, reachedY: motion.reachedY, mode };

  // Contact sheet: up to 24 evenly spaced frames on one image, rendered by the browser itself.
  const n = Math.min(24, kept.length);
  if (n) {
    const pick = Array.from({ length: n }, (_, i) => kept[Math.round(i * (kept.length - 1) / Math.max(1, n - 1))]);
    const cols = vp.width < 600 ? 6 : 4;
    const w = Math.floor(1400 / cols) - 8;
    const html = `<html><body style="margin:0;background:#111;font:12px sans-serif;color:#eee"><div style="display:grid;grid-template-columns:repeat(${cols},${w}px);gap:8px;padding:8px">` +
      pick.map((f) => `<figure style="margin:0"><img style="width:${w}px;display:block" src="data:image/jpeg;base64,${f.data}"><figcaption>${f.t} ms · y ${f.y}</figcaption></figure>`).join('') + '</div></body></html>';
    const sheetPage = await toolPage();
    try {
      await sheetPage.setContent(html, { waitUntil: 'load' });
      await sheetPage.screenshot({ path: path.join(dir, 'sheet.jpg'), type: 'jpeg', quality: 82, fullPage: true });
    } finally { await sheetPage.close().catch(() => {}); }
    res.files.push('sheet.jpg');
  }
}

// ---------------------------------------------------------------------------- watch (motion without scrolling)
// Records what the page does on its own or in response to one action: entrance animations on load, carousels,
// loops, hover transitions, menus opening. Two kinds of evidence, on one clock:
//   - the animations the browser itself reports (document.getAnimations(): element, properties, duration,
//     delay, easing, repeats), so motion is read, not guessed from pictures;
//   - the frames, reduced to the few where the picture changed, cropped to what moved, on one filmstrip.
// Motion made by scripts (GSAP, Lottie, canvas, video) isn't in the animation list; frames are the evidence there,
// and the result says how much of the visible change the animation list explains.

// In-page collector. Self-contained (it is also serialized into an init script for page-load recordings).
const watchCollector = (opts) => {
  if (window.top !== window) return false;   // page loads install this in every frame; only the top one records
  if (window.__bridgeWatch && !window.__bridgeWatch.stopped) return false;
  const W = (window.__bridgeWatch = { origin: performance.timeOrigin, t0: performance.now(), anims: [], shifts: [], longTasks: [], paints: {}, lcp: null, ticks: 0, stopped: false });
  // Animation start times are on the document timeline. Chromium's slow motion slows that timeline itself, so
  // convert from timeline time to real time using where the timeline stood when recording began.
  const tl0 = typeof document.timeline?.currentTime === 'number' ? document.timeline.currentTime : W.t0;
  const tlRate = opts.rateByProtocol ? Number(opts.rate) || 1 : 1;
  const started = (a) => (typeof a.startTime === 'number' ? Math.round((a.startTime - tl0) / tlRate + (tl0 - W.t0)) : null);
  const seen = new Map();
  W.seen = seen;
  const rate = Number(opts.rate) || 1;
  const desc = (n) => {
    if (!n || !n.nodeName) return null;
    let s = n.nodeName.toLowerCase();
    if (n.id) s += '#' + n.id;
    const cls = typeof n.className === 'string' ? n.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
    return cls.length ? `${s}.${cls.join('.')}` : s;
  };
  const num = (v) => (typeof v === 'number' ? (Number.isFinite(v) ? Math.round(v * 10) / 10 : String(v)) : v == null ? null : String(v));
  const box = (el) => { try { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; } catch { return null; } };
  const rel = () => Math.round(performance.now() - W.t0);
  // The element's first words, from its text nodes (not innerText, which forces a layout on every big animated
  // wrapper; not textContent, which includes script/noscript source).
  const textOf = (el) => {
    let out = '';
    try {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(n.parentNode?.nodeName || '') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
      for (let n = walk.nextNode(); n && out.length < 60; n = walk.nextNode()) out += ' ' + n.nodeValue;
    } catch {}
    return out.trim().replace(/\s+/g, ' ').slice(0, 40) || null;
  };
  // Whether an element was on screen; off-screen animations run but nobody sees them.
  const onScreen = (b) => !!b && b[2] > 0 && b[3] > 0 && b[0] < innerWidth && b[1] < innerHeight && b[0] + b[2] > 0 && b[1] + b[3] > 0;
  // ...and not hidden (visibility:hidden or display:none on it or an ancestor, e.g. a closed menu). Opacity isn't
  // checked: fading in from opacity 0 is what many animations do.
  const shown = (el) => { try { return el.checkVisibility ? el.checkVisibility({ visibilityProperty: true }) : true; } catch { return true; } };
  W.desc = desc; W.box = box; W.rate = rate; W.onScreen = (b, el) => onScreen(b) && (!el || shown(el));
  const record = (a) => {
    let rec = seen.get(a);
    if (!rec) {
      if (W.anims.length >= 300) return;
      const e = a.effect || null;
      const tgt = e && e.target;
      let kf = [], timing = {};
      try { kf = e ? e.getKeyframes() : []; } catch {}
      try { timing = e ? e.getTiming() : {}; } catch {}
      const props = {};
      for (const k of kf) for (const p of Object.keys(k)) if (!['offset', 'computedOffset', 'easing', 'composite'].includes(p)) (props[p] ||= []).push(k[p]);
      // CSS animations keep their timing function on the keyframes; transitions and Web Animations on the effect.
      const kfEasing = [...new Set(kf.slice(0, -1).map((k) => k.easing).filter((x) => x && x !== 'linear'))];
      const effEasing = timing.easing || 'linear';
      rec = {
        id: W.anims.length + 1,
        type: (a.constructor && a.constructor.name) || 'Animation',
        name: a.animationName || a.transitionProperty || a.id || null,
        target: (desc(tgt) || '?') + (e && e.pseudoElement ? e.pseudoElement : ''),
        text: tgt ? textOf(tgt) : null,
        startedAt: started(a),
        firstSeen: rel(), activeUntil: rel(),
        duration: num(timing.duration), delay: num(timing.delay), endDelay: num(timing.endDelay) || 0,
        iterations: timing.iterations === Infinity ? 'infinite' : num(timing.iterations),
        direction: timing.direction || null, fill: timing.fill || null,
        easing: effEasing !== 'linear' || !kfEasing.length ? effEasing : kfEasing.join(' | '),
        timeline: a.timeline && a.timeline.constructor ? a.timeline.constructor.name : null,
        // CSS property names (background-color, not backgroundColor); every keyframe value when there are a few
        // (a pulse is scale(1) -> scale(1.4) -> scale(1), not "scale(1) -> scale(1)").
        changes: Object.entries(props).slice(0, 8).map(([p, vs]) => ({
          property: p === 'cssFloat' ? 'float' : p.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()),
          from: String(vs[0]).slice(0, 80), to: String(vs[vs.length - 1]).slice(0, 80), keyframes: vs.length,
          ...(vs.length > 2 ? { values: vs.slice(0, 6).map((v) => String(v).slice(0, 60)) } : {}),
        })),
        boxStart: tgt ? box(tgt) : null, boxEnd: null, playState: a.playState,
      };
      rec.visible = onScreen(rec.boxStart) && !!tgt && shown(tgt);
      seen.set(a, rec);
      W.anims.push(rec);
      if (rate !== 1 && !opts.rateByProtocol) {
        try { a.updatePlaybackRate(a.playbackRate * rate); rec.slowed = true; } catch { try { a.playbackRate *= rate; rec.slowed = true; } catch {} }
      }
    }
    // An animation may still be pending when first seen; its start time arrives on a later frame.
    if (rec.startedAt === null) rec.startedAt = started(a);
    if (a.playState === 'running') { rec.ran = true; rec.activeUntil = rel(); }
    rec.playState = a.playState;
  };
  const tick = () => {
    if (W.stopped) return;
    if (performance.now() - W.t0 > (Number(opts.maxMs) || 30000)) { W.stopped = true; return; }   // safety: never outlive the recording
    W.ticks++;
    try { for (const a of document.getAnimations()) record(a); } catch {}
    if (W.ticks % 6 === 0) for (const [a, r] of seen) if (a.playState === 'running' && a.effect && a.effect.target) { r.boxEnd = box(a.effect.target); if (onScreen(r.boxEnd) && shown(a.effect.target)) r.visible = true; }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const observe = (type, fn) => {
    try { new PerformanceObserver((list) => { if (!W.stopped) for (const e of list.getEntries()) fn(e); }).observe({ type, buffered: true }); } catch {}
  };
  observe('layout-shift', (e) => {
    if (e.startTime < W.t0 || W.shifts.length >= 40) return;
    W.shifts.push({ t: Math.round(e.startTime - W.t0), value: +e.value.toFixed(4), afterInput: e.hadRecentInput, sources: (e.sources || []).slice(0, 4).map((x) => ({ element: desc(x.node), fromY: x.previousRect ? Math.round(x.previousRect.y) : null, toY: x.currentRect ? Math.round(x.currentRect.y) : null, fromH: x.previousRect ? Math.round(x.previousRect.height) : null, toH: x.currentRect ? Math.round(x.currentRect.height) : null })) });
  });
  observe('longtask', (e) => { if (e.startTime >= W.t0 && W.longTasks.length < 40) W.longTasks.push({ t: Math.round(e.startTime - W.t0), ms: Math.round(e.duration) }); });
  W.fonts = [];
  try {
    document.fonts.addEventListener('loadingdone', (e) => {
      if (!W.stopped && W.fonts.length < 20) W.fonts.push({ t: rel(), families: [...new Set((e.fontfaces || []).map((f) => f.family.replace(/["']/g, '')))].slice(0, 6) });
    });
  } catch {}
  if (opts.load) {
    observe('paint', (e) => { W.paints[e.name] = Math.round(e.startTime); });
    observe('largest-contentful-paint', (e) => { W.lcp = { t: Math.round(e.startTime), element: desc(e.element), size: e.size }; });
  }
  return true;
};

// Stops the collector, puts slowed animations back to normal speed, and adds what the animation list can't see.
const watchCollect = () => {
  const W = window.__bridgeWatch;
  if (!W) return null;
  W.stopped = true;
  for (const [a, r] of W.seen) {
    if (a.effect && a.effect.target && a.playState === 'running') { r.boxEnd = W.box(a.effect.target); if (W.onScreen(r.boxEnd, a.effect.target)) r.visible = true; }
    if (r.slowed) { try { a.updatePlaybackRate(a.playbackRate / W.rate); } catch { try { a.playbackRate /= W.rate; } catch {} } }
  }
  const vw = innerWidth, vh = innerHeight;
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 40 && r.height > 40 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null; };
  const libraries = [];
  const has = (name, test) => { try { if (test()) libraries.push(name); } catch {} };
  has('GSAP', () => window.gsap || window.TweenMax || window.TweenLite);
  has('GSAP ScrollTrigger', () => window.ScrollTrigger);
  has('Lottie', () => window.lottie || window.bodymovin || document.querySelector('lottie-player,dotlottie-player,dotlottie-wc'));
  has('Framer / Framer Motion', () => document.querySelector('[data-framer-appear-id],[data-framer-component-type],[data-projection-id]'));
  has('Webflow Interactions', () => document.querySelector('[data-w-id]'));
  has('Three.js', () => window.THREE || window.__THREE__);
  has('anime.js', () => window.anime);
  has('Rive', () => window.rive || document.querySelector('rive-canvas,canvas[data-rive]'));
  has('Lenis smooth scroll', () => window.Lenis || document.documentElement.classList.contains('lenis'));
  has('Locomotive Scroll', () => window.LocomotiveScroll || document.querySelector('[data-scroll-container]'));
  has('AOS', () => window.AOS || document.querySelector('[data-aos]'));
  has('Swiper', () => window.Swiper || document.querySelector('.swiper'));
  has('Splide', () => window.Splide || document.querySelector('.splide'));
  has('Slick', () => document.querySelector('.slick-slider'));
  const videos = [...document.querySelectorAll('video')].map((v) => ({
    element: W.desc(v), box: vis(v), paused: v.paused, muted: v.muted, loop: v.loop, autoplay: v.autoplay, controls: v.controls,
    currentTime: +v.currentTime.toFixed(2), duration: Number.isFinite(v.duration) ? +v.duration.toFixed(2) : null,
    readyState: v.readyState, poster: !!v.poster, resolution: [v.videoWidth, v.videoHeight], textTracks: v.textTracks ? v.textTracks.length : 0,
    src: (v.currentSrc || v.querySelector('source')?.src || '').replace(/^https?:\/\//, '').slice(0, 120) || null,
    type: v.querySelector('source')?.type || null,
  })).filter((v) => v.box).slice(0, 10);
  const canvases = [...document.querySelectorAll('canvas')].map((cv) => ({ element: W.desc(cv), box: vis(cv) })).filter((x) => x.box).slice(0, 10);
  const iframes = [...document.querySelectorAll('iframe')].map((f) => { let host = null; try { host = new URL(f.src, location.href).host; } catch {} return { host, box: vis(f) }; }).filter((x) => x.box).slice(0, 10);
  const gifs = [...document.querySelectorAll('img')].filter((i) => /\.gif(\?|#|$)/i.test(i.currentSrc || i.src || '') && vis(i)).map((i) => ({ element: W.desc(i), box: vis(i) })).slice(0, 10);
  // Animations that had already finished (and only hold their end state) or never ran aren't motion in this recording.
  const ran = W.anims.filter((r) => r.ran).sort((a, b) => (b.visible ? 1 : 0) - (a.visible ? 1 : 0));
  return {
    origin: W.origin, t0: W.t0, ticks: W.ticks,
    fonts: W.fonts,
    canPlayH264: (() => { try { return document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"') !== ''; } catch { return null; } })(),
    animations: ran.map(({ ran: _r, slowed: _s, ...r }) => r), notRunning: W.anims.length - ran.length, shifts: W.shifts, longTasks: W.longTasks, paints: W.paints, lcp: W.lcp,
    load: performance.getEntriesByType('navigation').map((n) => ({ domContentLoaded: Math.round(n.domContentLoadedEventEnd), loadEvent: Math.round(n.loadEventEnd) }))[0] || null,
    media: { libraries, videos, canvases, iframes, gifs },
    scrollY: Math.round(scrollY), viewport: [vw, vh],
  };
};

// Runs in the tool page: decodes frames at thumbnail size and finds where the picture changed. Each cell of a
// coarse grid keeps its own reference image and reports a change only once it differs noticeably from it (then
// the reference moves on), like an event camera. Slow changes add up until they count, so the result doesn't
// depend on frame rate or speed; JPEG noise doesn't count (unchanged areas decode identically).
// State is kept on window so frames can arrive in chunks.
const diffChunk = async ({ frames, tw, cell, thr, reset }) => {
  if (reset || !window.__diff) window.__diff = { ref: null, dims: null, energy: null };
  const S = window.__diff;
  const out = [];
  for (const b64 of frames) {
    const img = new Image();
    await new Promise((ok, fail) => { img.onload = ok; img.onerror = () => fail(new Error('frame could not be decoded')); img.src = 'data:image/jpeg;base64,' + b64; });
    if (!S.dims) {
      const th = Math.max(cell, Math.round(tw * img.naturalHeight / img.naturalWidth));
      S.dims = { w: tw, h: th, cols: Math.floor(tw / cell), rows: Math.floor(th / cell), cell, image: [img.naturalWidth, img.naturalHeight] };
      S.canvas = Object.assign(document.createElement('canvas'), { width: tw, height: th });
      S.ctx = S.canvas.getContext('2d', { willReadFrequently: true });
      S.energy = new Float64Array(S.dims.cols * S.dims.rows);
    }
    const { w, h, cols, rows } = S.dims;
    S.ctx.drawImage(img, 0, 0, w, h);
    const px = S.ctx.getImageData(0, 0, w, h).data;
    const g = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) g[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    if (!S.ref) { S.ref = g; out.push({ e: 0, cells: 0, box: null, hits: [] }); continue; }
    let e = 0, n = 0, c0 = cols, r0 = rows, c1 = -1, r1 = -1;
    const hits = [];   // [cell index, change] for each cell that changed, so callers can count one area only
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let sum = 0;
        for (let y = r * cell; y < (r + 1) * cell; y++) for (let x = c * cell; x < (c + 1) * cell; x++) sum += Math.abs(g[y * w + x] - S.ref[y * w + x]);
        const d = sum / (cell * cell);
        if (d <= thr) continue;
        e += d; n++; S.energy[r * cols + c] += d; hits.push(r * cols + c, Math.round(d));
        for (let y = r * cell; y < (r + 1) * cell; y++) for (let x = c * cell; x < (c + 1) * cell; x++) S.ref[y * w + x] = g[y * w + x];
        if (c < c0) c0 = c; if (c > c1) c1 = c; if (r < r0) r0 = r; if (r > r1) r1 = r;
      }
    }
    out.push({ e: +(e / (cols * rows)).toFixed(4), cells: n, box: n ? [c0, r0, c1 + 1, r1 + 1] : null, hits });
  }
  return out;
};

// A clean page for rendering and analysis: no device emulation, no request blocking, CSS-pixel output.
// On Windows the visible Edge window is the user's browser, so tool pages get a second, windowless Edge.
let toolCtx = null;
const toolHost = async () => (toolBrowser ??= await ENGINES.chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] } : { channel: 'chrome' }));
async function toolPage() {
  if (!toolCtx) {
    let b = android ? await toolHost() : browser;   // the phone's Chrome is the user's; the machine has one of its own
    if (pc) b = toolBrowser = await ENGINES.chromium.launch(pc.standIn ? (process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] } : {}) : { channel: 'msedge', headless: true });
    toolCtx = await b.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
  }
  return toolCtx.newPage();
}

// A picture of one element when Edge is zoomed: cut out of a picture of the whole window, which needs no
// agreement between the page's pixels and the browser's.
async function cropShot(file, loc, clip) {
  const r = clip || await loc.evaluate((el) => { el.scrollIntoView({ block: 'center', inline: 'nearest' }); const q = el.getBoundingClientRect(); return { x: q.left, y: q.top, width: q.width, height: q.height }; });
  const glass = android ? await android.cut(page, r) : null;   // the phone's own picture, and the place on its glass
  const full = glass ? glass.png : await page.screenshot({ type: 'png', scale: 'device', animations: 'disabled' });
  const iw = await page.evaluate(() => innerWidth);
  const tp = await toolPage();
  try {
    const b64 = await tp.evaluate(async ({ png, r, iw }) => {
      const img = new Image();
      await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + png; });
      const k = iw ? img.naturalWidth / iw : 1;
      const x = Math.max(0, Math.round(r.x * k)), y = Math.max(0, Math.round(r.y * k));
      const w = Math.max(1, Math.min(img.naturalWidth - x, Math.round(r.width * k))), h = Math.max(1, Math.min(img.naturalHeight - y, Math.round(r.height * k)));
      const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
      c.getContext('2d').drawImage(img, x, y, w, h, 0, 0, w, h);
      return c.toDataURL('image/jpeg', 0.9).split(',')[1];
    }, { png: full.toString('base64'), r: glass ? { x: glass.x, y: glass.y, width: glass.width, height: glass.height } : r, iw: glass ? 0 : iw });
    await fs.writeFile(file, Buffer.from(b64, 'base64'));
  } finally { await tp.close().catch(() => {}); }
}
const elementShot = (file, loc) => (inputScale !== 1 || android ? cropShot(file, loc) : loc.screenshot({ path: file, type: 'jpeg', quality: 90, scale: 'device', animations: 'disabled' }));

// Frame recorder. Chromium streams frames as it paints them (screencast), each stamped with the compositor's swap
// time; WebKit and Firefox take screenshots in a loop (fewer frames). Long recordings are thinned evenly in memory.
async function startFrames({ quality = 70, maxKeep = 400 } = {}) {
  const vp = await viewport();
  let frames = [], stride = 1, received = 0;
  const keep = (f) => {
    if (received++ % stride) return;
    frames.push(f);
    if (frames.length >= maxKeep) { frames = frames.filter((_, i) => i % 2 === 0); stride *= 2; }
  };
  if (cdp) {
    const onFrame = ({ data, metadata, sessionId }) => {
      keep({ data, at: metadata.timestamp ? metadata.timestamp * 1000 : Date.now(), y: Math.round(metadata.scrollOffsetY || 0) });
      cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    };
    cdp.on('Page.screencastFrame', onFrame);
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality, maxWidth: Math.round(vp.width * (cfg.detail || 1)), maxHeight: Math.round(vp.height * (cfg.detail || 1)), everyNthFrame: 1 });
    return {
      source: 'screencast (frames as Chromium paints them)',
      stop: async () => { await cdp.send('Page.stopScreencast').catch(() => {}); cdp.off('Page.screencastFrame', onFrame); return { frames, stride, received }; },
    };
  }
  let running = true;
  const loop = (async () => {
    while (running) {
      try {
        // A screenshot can wait (for fonts, during navigation); stamp it when it's taken, not when it was asked for.
        const buf = await page.screenshot({ type: 'jpeg', quality, scale: pc ? 'device' : 'css', animations: 'allow', timeout: 5000 });
        const at = Date.now();
        keep({ data: buf.toString('base64'), at, y: await page.evaluate(() => Math.round(scrollY)).catch(() => 0) });
      } catch { await sleep(50); }
    }
  })();
  return { source: 'screenshots in a loop; this browser has no frame stream', stop: async () => { running = false; await loop; return { frames, stride, received }; } };
}

async function analyzeFrames(frames) {
  if (!frames.length) return { series: [], dims: null, energy: [] };
  const tp = await toolPage();
  try {
    const series = [];
    for (let i = 0; i < frames.length; i += 12) {
      series.push(...await tp.evaluate(diffChunk, { frames: frames.slice(i, i + 12).map((f) => f.data), tw: 192, cell: 8, thr: 4, reset: i === 0 }));
    }
    const { dims, energy } = await tp.evaluate(() => ({ dims: window.__diff.dims, energy: Array.from(window.__diff.energy || []) }));
    return { series, dims, energy };
  } finally { await tp.close().catch(() => {}); }
}

// Keeps the frames worth looking at: the first and last, where motion starts and ends, the biggest single change
// (and the frame before it), then the rest spread over the moments when something changed: still stretches get
// no frames, busier moments get more, and one big change (an image arriving) can't starve a small one (a title
// fading in). Returns index -> label ('' for fill frames).
function pickFrames(series, budget, { stillMoving = false } = {}) {
  const n = series.length;
  const picks = new Map();
  const add = (i, why) => {
    if (i < 0 || i >= n) return false;
    if (picks.has(i)) { if (why && !picks.get(i).split(' · ').includes(why)) picks.set(i, picks.get(i) ? `${picks.get(i)} · ${why}` : why); return false; }
    picks.set(i, why);
    return true;
  };
  if (!n) return picks;
  add(0, 'first');
  const active = series.map((s, i) => (s.cells ? i : -1)).filter((i) => i >= 0);
  if (active.length) {
    const first = active[0], last = active[active.length - 1];
    add(first - 1, 'before motion');
    add(first, 'motion starts');
    let peak = first;
    for (const i of active) if (series[i].e > series[peak].e) peak = i;
    const sorted = active.map((i) => series[i].e).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] || 1e-9;
    if (series[peak].e > 4 * median) add(peak - 1, 'just before biggest change');
    add(peak, 'biggest change');
    add(last, stillMoving ? 'still moving' : 'motion ends');
    // Fill: every changing frame weighs at least 1, busier ones up to 4.
    const weight = series.map((s) => (s.cells ? 1 + Math.min(3, s.e / median) : 0));
    const cum = [];
    let total = 0;
    for (const w of weight) { total += w; cum.push(total); }
    const free = budget - picks.size - 1;   // keep room for 'last'
    for (let k = 1; k <= free; k++) {
      const target = (total * k) / (free + 1);
      const i = cum.findIndex((c) => c >= target);
      if (i < 0 || add(i, '')) continue;
      // Taken: use the nearest changing frame that isn't.
      const alt = active.filter((j) => !picks.has(j)).sort((a, b) => Math.abs(a - i) - Math.abs(b - i))[0];
      if (alt !== undefined) add(alt, '');
    }
  }
  add(n - 1, 'last');
  return picks;
}

// The part of the screen that moved, in CSS pixels, or null when motion covers most of the screen.
function motionRegion(dims, energy, vp) {
  if (!dims || !energy.length) return null;
  const max = Math.max(...energy);
  if (!(max > 0)) return null;
  let c0 = dims.cols, r0 = dims.rows, c1 = -1, r1 = -1;
  energy.forEach((v, k) => {
    if (v < max * 0.05) return;
    const r = Math.floor(k / dims.cols), c = k % dims.cols;
    if (c < c0) c0 = c; if (c > c1) c1 = c; if (r < r0) r0 = r; if (r > r1) r1 = r;
  });
  const sx = (dims.cell * vp.width) / dims.w, sy = (dims.cell * vp.height) / dims.h;   // CSS px per cell
  const mx = Math.max(24, vp.width * 0.06), my = Math.max(24, vp.height * 0.06);
  let x = Math.max(0, c0 * sx - mx), y = Math.max(0, r0 * sy - my);
  let x1 = Math.min(vp.width, (c1 + 1) * sx + mx), y1 = Math.min(vp.height, (r1 + 1) * sy + my);
  if ((x1 - x) * (y1 - y) > vp.width * vp.height * 0.5) return null;
  return { x: Math.round(x), y: Math.round(y), w: Math.round(x1 - x), h: Math.round(y1 - y) };
}

// The change series counted inside one area only (CSS px), e.g. the crop, so background motion elsewhere (a video,
// a carousel) doesn't decide which frames are picked or when motion "ends".
function seriesWithin(series, dims, region, vp) {
  if (!region || !dims) return series;
  const sx = (dims.cell * vp.width) / dims.w, sy = (dims.cell * vp.height) / dims.h;
  const inside = (k) => {
    const x = (k % dims.cols) * sx, y = Math.floor(k / dims.cols) * sy;
    return x + sx > region.x && x < region.x + region.w && y + sy > region.y && y < region.y + region.h;
  };
  return series.map((s) => {
    let e = 0, cells = 0;
    for (let i = 0; i < (s.hits || []).length; i += 2) if (inside(s.hits[i])) { e += s.hits[i + 1]; cells++; }
    return { e: +(e / (dims.cols * dims.rows)).toFixed(4), cells };
  });
}

// The area around a set of element boxes (CSS px), clipped to the screen, or null when that's most of the screen.
function boxesRegion(boxes, vp) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes) {
    if (!b) continue;
    const [x, y, w, h] = b;
    if (w <= 0 || h <= 0 || x >= vp.width || y >= vp.height || x + w <= 0 || y + h <= 0) continue;
    x0 = Math.min(x0, Math.max(0, x)); y0 = Math.min(y0, Math.max(0, y));
    x1 = Math.max(x1, Math.min(vp.width, x + w)); y1 = Math.max(y1, Math.min(vp.height, y + h));
  }
  if (!(x1 > x0 && y1 > y0)) return null;
  const mx = Math.max(24, vp.width * 0.06), my = Math.max(24, vp.height * 0.06);
  const x = Math.max(0, x0 - mx), y = Math.max(0, y0 - my), xe = Math.min(vp.width, x1 + mx), ye = Math.min(vp.height, y1 + my);
  if ((xe - x) * (ye - y) > vp.width * vp.height * 0.5) return null;
  return { x: Math.round(x), y: Math.round(y), w: Math.round(xe - x), h: Math.round(ye - y) };
}
const regionBox = (r) => (r ? [r.x, r.y, r.w, r.h] : null);

// How much of the visible change happened on elements the animation list knows about, inside media
// (video/canvas/iframes/GIFs), or elsewhere (script-driven styles, loading content, layout).
function explainChange(dims, energy, vp, collected) {
  if (!dims || !collected) return null;
  const total = energy.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return null;
  const cellsOf = (boxes) => {
    const set = new Set();
    for (const b of boxes) {
      if (!b) continue;
      const [x, y, w, h] = b;
      const sx = (dims.cell * vp.width) / dims.w, sy = (dims.cell * vp.height) / dims.h;
      const c0 = Math.max(0, Math.floor(x / sx)), c1 = Math.min(dims.cols - 1, Math.floor((x + w) / sx));
      const r0 = Math.max(0, Math.floor(y / sy)), r1 = Math.min(dims.rows - 1, Math.floor((y + h) / sy));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) set.add(r * dims.cols + c);
    }
    return set;
  };
  const anim = cellsOf(collected.animations.flatMap((a) => [a.boxStart, a.boxEnd]));
  const m = collected.media;
  const media = cellsOf([...m.videos, ...m.canvases, ...m.iframes, ...m.gifs].map((x) => x.box));
  let a = 0, md = 0;
  energy.forEach((v, k) => { if (anim.has(k)) a += v; else if (media.has(k)) md += v; });
  const pct = (v) => Math.round((v / total) * 100);
  return { animatedElements: pct(a), media: pct(md), elsewhere: 100 - pct(a) - pct(md) };
}

async function renderFilmstrip(file, { picks, region, vp, title, overview }) {
  const pad = 8;
  const r = region || { x: 0, y: 0, w: vp.width, h: vp.height };
  const aspect = r.w / r.h;
  let cols = aspect >= 2.5 ? 2 : aspect >= 1.2 ? 3 : aspect >= 0.7 ? 4 : 6;
  let cw = Math.floor((1400 - pad * (cols + 1)) / cols);
  const native = r.w * (cfg.detail || 1);   // don't enlarge a small region past the frame's own pixels
  if (cw > native) { cw = Math.max(160, Math.round(native)); cols = Math.min(8, Math.max(cols, Math.floor((1400 - pad) / (cw + pad)))); }
  const cellsTotal = picks.length + (region && overview ? 1 : 0);
  const fits = () => Math.ceil(cellsTotal / cols) * (Math.round(r.h * (cw / r.w)) + 30) + 40 <= 1500;
  while (!fits() && cols < 8) { cols++; cw = Math.min(cw, Math.floor((1400 - pad * (cols + 1)) / cols)); }
  while (!fits() && cw > 120) cw = Math.round(cw * 0.9);
  const s = cw / r.w, ch = Math.round(r.h * s);
  const esc = (t) => String(t).replace(/[&<>"]/g, (ch_) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch_]));
  const cell = (data) => `<div class="c" style="width:${cw}px;height:${ch}px"><img src="data:image/jpeg;base64,${data}" style="width:${Math.round(vp.width * s)}px;left:${-Math.round(r.x * s)}px;top:${-Math.round(r.y * s)}px"></div>`;
  let ov = '';
  if (region && overview) {
    const os = cw / vp.width;
    ov = `<figure><div class="c" style="width:${cw}px;height:${Math.round(vp.height * os)}px"><img src="data:image/jpeg;base64,${overview}" style="width:${cw}px;left:0;top:0">` +
      `<div style="position:absolute;left:${Math.round(r.x * os)}px;top:${Math.round(r.y * os)}px;width:${Math.round(r.w * os)}px;height:${Math.round(r.h * os)}px;outline:2px solid #ff2d55"></div></div>` +
      `<figcaption>whole screen; the box is the area shown in each frame</figcaption></figure>`;
  }
  const width = cols * cw + (cols + 1) * pad;
  const html = '<!doctype html><html><head><style>body{margin:0;background:#111;color:#eee;font:13px/1.35 system-ui,sans-serif}' +
    `header{padding:8px ${pad}px;color:#ccc}.g{display:grid;grid-template-columns:repeat(${cols},${cw}px);gap:${pad}px;padding:0 ${pad}px ${pad}px;align-items:start}` +
    'figure{margin:0}.c{position:relative;overflow:hidden;background:#000}.c img{position:absolute;max-width:none}' +
    'figcaption{padding:3px 2px 0;font-variant-numeric:tabular-nums}figcaption b{color:#ffcc00;font-weight:600}</style></head>' +
    `<body><header>${esc(title)}</header><div class="g">${ov}` +
    picks.map((p) => `<figure>${cell(p.data)}<figcaption>${esc(p.caption)}${p.why ? ` <b>${esc(p.why)}</b>` : ''}</figcaption></figure>`).join('') +
    '</div></body></html>';
  const tp = await toolPage();
  try {
    await tp.setViewportSize({ width: Math.max(480, width), height: 900 });
    await tp.setContent(html, { waitUntil: 'load' });
    await tp.screenshot({ path: file, type: 'jpeg', quality: 85, fullPage: true });
  } finally { await tp.close().catch(() => {}); }
}

// ---------------------------------------------------------------------------- at a person's pace
// One intent carried out with the timing of a hand (human.mjs): {"action": "human", "do": move | click | hover |
// type | drag | scroll, ...target}. The pointer continues from where the last such action left it.
const hand = new Hand();
const handIo = () => ({ mouse, keyboard: page.keyboard, sleep, viewport });
async function human(c, res) {
  const io = handIo();
  const what = String(c.do || '').toLowerCase();
  const point = async (t, name) => {
    if (!t || typeof t !== 'object') throw new Error(`human ${what} needs ${name}`);
    await assertRef(t);
    const p = await pointFor(t);
    if (!p) throw new Error(`human ${what} needs ${name}: an element number from observe, text, a selector, or x and y`);
    return p;
  };
  let did;
  switch (what) {
    case 'move': did = await hand.move(io, await point(c, 'a target')); break;
    case 'click': case 'tap': { const p = await point(c, 'a target'); await touched(p, c, res); did = await hand.click(io, p); break; }
    case 'hover': {
      const p = await point(c, 'a target');
      const before = c.until ? null : await page.evaluate(appearedProbe);
      const appeared = c.until
        ? () => page.locator(String(c.until)).first().isVisible().catch(() => false)
        : async () => { const now = await page.evaluate(appearedProbe).catch(() => before); return now.popups > before.popups || now.visible > before.visible; };
      did = await hand.hoverUntil(io, p, appeared, { timeout: Math.min(Number(c.timeoutMs) || 3000, 15000) });
      did.appeared = did.appeared ? (c.until ? `"${c.until}" appeared` : 'something appeared') : false;
      if (!did.appeared) res.note = `${c.until ? `"${c.until}" did not appear` : 'nothing appeared'} within ${did.waitedMs} ms of hovering`;
      break;
    }
    case 'type': {
      await typeInto(c, res, async (loc, value) => {
        await loc.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
        const p = await pointFor(c);
        const clicked = await hand.click(io, p);
        if (!c.append) await page.keyboard.press('ControlOrMeta+A');     // typing replaces what was there, as "type" does
        did = { ...(await hand.type(io, value, c.wpm ? { wpm: Math.min(Math.max(Number(c.wpm), 10), 200) } : {})), reachedFieldInMs: clicked.ms };
      });
      if (c.submit) { await sleep(250); await page.keyboard.press('Enter'); }
      break;
    }
    case 'drag': { const [from, to] = await bothEnds((t) => point(t, t === c.from ? 'what to drag ("from")' : 'where to drop it ("to")'), c.from, c.to); did = await carried(() => hand.drag(io, from, to)); break; }
    case 'scroll': {
      const vp = await viewport();
      const at = await page.evaluate(() => ({ y: scrollY, max: document.documentElement.scrollHeight - innerHeight }));
      let dy;
      if (c.to === 'top') dy = -at.y;
      else if (c.to === 'bottom') dy = at.max - at.y;
      else if (c.to !== undefined && c.to !== null && Number.isFinite(Number(c.to))) dy = Number(c.to) - at.y;
      else if (c.ref !== undefined || c.selector || c.text) {
        await assertRef(c);
        const top = await locatorFor(c).evaluate((el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; }, null, { timeout: 5000 });
        dy = top - vp.height / 2;
      } else dy = Number(c.dy) || Math.round(vp.height * 0.8);
      dy = Math.max(-at.y, Math.min(dy, at.max - at.y + 400));             // a hand stops at the ends (a little past, for pages that grow)
      did = await hand.scroll(io, Math.max(-60000, Math.min(60000, dy)));
      await sleep(350);
      did.reached = await page.evaluate(() => Math.round(scrollY));
      break;
    }
    default: throw new Error(`human needs "do": move | click | hover | type | drag | scroll (got "${c.do || ''}")`);
  }
  res.human = { did: what, ...did };
}

// The one action a watch can record, performed at a point resolved beforehand (so the recording doesn't include
// scrolling the target into view, and doesn't wait for animations to finish the way locator.click does).
async function performTrigger(t, point, res = {}) {
  switch (t.action) {
    case 'human': await human(t, res); break;
    case 'hover': await mouse.move(point.x, point.y, { steps: 2 }); break;
    case 'tap': if (android) await android.tap(page, point, res); else if (touchEnabled) await page.touchscreen.tap(point.x, point.y); else await mouse.click(point.x, point.y); break;
    case 'click': await mouse.click(point.x, point.y); break;
    case 'press': await page.keyboard.press(String(t.key || 'Enter')); break;
    case 'focus': await locatorFor(t).focus({ timeout: 5000 }); break;
    case 'swipe': await swipe(t); break;
    case 'scroll': {
      if (t.to !== undefined && t.to !== null) await page.evaluate((to) => scrollTo({ top: to === 'top' ? 0 : to === 'bottom' ? document.documentElement.scrollHeight : Number(to), behavior: 'instant' }), t.to);
      else { const vp = await viewport(); await mouse.move(vp.width / 2, vp.height / 2); await mouse.wheel(0, Number(t.dy) || Math.round(vp.height * 0.8)); }
      break;
    }
    default: throw new Error(`watch can record hover, tap, click, press, focus, swipe, scroll, or a human action; not "${t.action}"`);
  }
}

const NETWORK_PROFILES = {
  '4g': { latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 0.75e6 / 8 },   // Lighthouse's mobile throttling
  '3g': { latency: 300, downloadThroughput: 0.7e6 / 8, uploadThroughput: 0.35e6 / 8 },
};

async function watch(c, dir, res) {
  const vp = await viewport();
  const on = (v) => v !== undefined && v !== null && v !== false && v !== 0 && v !== '0' && v !== 'false';
  const rate = on(c.slowmo) ? Math.min(1, Math.max(0.02, Number(c.slowmo) || 1)) : 1;
  const pageMs = Math.min(Math.max(Number(c.ms) || Number(c.seconds) * 1000 || 3000, 200), 20000);
  let realMs = Math.min(pageMs / rate, 20000);
  const fresh = on(c.fresh) || on(c.load);
  const trigger = c.after && typeof c.after === 'object' ? c.after : null;
  if (fresh && trigger) throw new Error('watch records either a page load (fresh=1 / load) or one action, not both');
  const budget = Math.min(Math.max(Number(c.max) || 12, 4), 24);
  const notes = [];
  const url = page.url();
  if (fresh && !/^(https?|file):/i.test(url)) throw new Error('watch load needs a page opened from a URL (this one was rendered or is blank)');

  // Get ready before recording, so the recording holds only what the action causes.
  let point = null;
  if (trigger) {
    await assertRef(trigger);
    if (['hover', 'tap', 'click'].includes(trigger.action)) {
      if (trigger.action === 'hover') await mouse.move(1, 1);   // start from "not hovering"
      point = await pointFor(trigger);
      if (!point) throw new Error(`watch ${trigger.action} needs a target: an element number from observe, text, or a selector`);
    }
    await sleep(350);
  }

  const restore = [];
  let rec = null, zero = null, collected = null, recording = null, init = null, source = null;
  try {
    // Conditions for this recording only.
    if (on(c.reduced) && pc?.installedFirefox) {
      const e = { page, lessMotion: (less) => pc.lessMotion(less) }, before = live?.now().motion === 'reduced';
      restore.push(() => lessMotion(e, before)); await lessMotion(e, true);
    } else if (on(c.reduced)) { await page.emulateMedia({ reducedMotion: 'reduce' }); restore.push(() => page.emulateMedia({ reducedMotion: 'no-preference' })); /* not null: WebKit on Linux would fall back to the machine's "reduce" */ }
    if (c.network || c.cpu) {
      if (!cdp) notes.push('network/cpu throttling needs Chromium; recorded without it');
      else {
        if (c.network) {
          const prof = NETWORK_PROFILES[String(c.network)];
          if (!prof) throw new Error(`network must be ${Object.keys(NETWORK_PROFILES).join(' or ')}`);
          await cdp.send('Network.enable');
          await cdp.send('Network.emulateNetworkConditions', { offline: false, ...prof });
          restore.push(async () => {
            await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
            await cdp.send('Network.disable').catch(() => {});
          });
        }
        if (c.cpu) {
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: Math.min(Math.max(Number(c.cpu) || 1, 1), 20) });
          restore.push(() => cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }));
        }
      }
    }
    // Slow motion: Chromium slows every CSS/Web Animation on the page at once; other browsers (and page loads,
    // where the page's timeline is brand new) slow each animation as the collector first sees it.
    const byProtocol = rate !== 1 && !!cdp && !fresh;
    if (byProtocol) {
      await cdp.send('Animation.enable');
      await cdp.send('Animation.setPlaybackRate', { playbackRate: rate });
      restore.push(async () => { await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 }); await cdp.send('Animation.disable').catch(() => {}); });
    }
    const opts = { rate, rateByProtocol: byProtocol, maxMs: (trigger && trigger.action === 'human' ? 20000 : realMs) + 5000, load: fresh };

    if (fresh) {
      // A first visit, as from a new tab: blank screen, then the page loading (HTTP cache cleared in Chromium;
      // cookies kept). The collector is installed before any of the page's own scripts run.
      if (cdp) { try { await cdp.send('Network.clearBrowserCache'); res.cacheCleared = true; } catch {} }
      await page.goto('about:blank');
      init = await page.addInitScript(watchCollector, opts);
      recording = await startFrames();
      source = recording.source;
      await sleep(150);
      await page.goto(url, { waitUntil: 'commit', timeout: 45000 });
      await init.dispose().catch(() => {});
      init = null;
      zero = await page.evaluate(() => performance.timeOrigin);   // t = 0 at navigation start
    } else {
      recording = await startFrames();
      source = recording.source;
      await page.evaluate(watchCollector, opts);
      zero = Date.now();
      if (trigger) {
        await sleep(300);   // a little "before"
        zero = Date.now();   // t = 0 at the action
        await performTrigger(trigger, point, res);
        // An action at a person's pace takes as long as it takes: keep recording until it is over and has settled.
        if (trigger.action === 'human') realMs = Math.min(20000, Math.max(c.ms ? realMs : 0, Date.now() - zero + 900));
      }
    }
    const end = zero + realMs;
    while (Date.now() < end) await sleep(Math.min(100, end - Date.now()));
    rec = await recording.stop();
    recording = null;
    try { collected = await page.evaluate(watchCollect); } catch {}
    if (!collected) notes.push('the page navigated during the recording, so the animation list was lost; frames still show what happened');
  } finally {
    if (recording) await recording.stop().catch(() => {});
    if (init) await init.dispose().catch(() => {});
    for (const f of restore.reverse()) await Promise.resolve().then(f).catch(() => {});
  }

  // Frames inside the window: from just before t = 0 (none before navigation start: that's the old page) to the end.
  const lead = fresh ? 0 : 400;
  let frames = rec.frames.map((f) => ({ ...f, t: Math.round(f.at - zero) })).filter((f) => f.t >= -lead && f.t <= realMs + 50);
  const noneInWindow = !frames.length;
  if (!frames.length && rec.frames.length) frames = [{ ...rec.frames[rec.frames.length - 1], t: 0 }];   // static page: the screen as it was
  const { series, dims, energy } = await analyzeFrames(frames);
  const scrolled = frames.some((f) => f.y !== frames[0].y);

  // Times from the collector (its own start) and the page (navigation start) onto the recording clock.
  const fromCollector = (t) => (t === null || t === undefined || !collected ? null : Math.round(collected.origin + collected.t0 + t - zero));
  const fromOrigin = (t) => (t === null || t === undefined || !collected ? null : Math.round(collected.origin + t - zero));
  const animations = (collected?.animations || []).map((a) => ({ ...a, startedAt: fromCollector(a.startedAt), firstSeen: fromCollector(a.firstSeen), activeUntil: fromCollector(a.activeUntil) }));
  const shifts = (collected?.shifts || []).map((s) => ({ ...s, t: fromCollector(s.t) }));
  const longTasks = (collected?.longTasks || []).map((l) => ({ ...l, t: fromCollector(l.t) }));

  const sec = (t) => `${t < 0 ? '-' : '+'}${(Math.abs(t) / 1000).toFixed(2)}s`;
  // What the filmstrip shows. After an action: the elements the action set moving (background motion such as a
  // video or carousel is left out of the crop). Otherwise: everything that moved, on screen.
  let region = null;
  if (on(c.crop ?? 1) && !scrolled) {
    const pixel = motionRegion(dims, energy, vp);
    const caused = animations.filter((a) => a.visible && (a.startedAt ?? a.firstSeen) >= -50);
    if (trigger && caused.length) region = boxesRegion(caused.flatMap((a) => [a.boxStart, a.boxEnd]), vp);
    else if (pixel) region = boxesRegion([regionBox(pixel), ...animations.filter((a) => a.visible).flatMap((a) => [a.boxStart, a.boxEnd])], vp);
    if (trigger && caused.length && region) notes.push('the filmstrip is cropped to what the action set moving; other motion on the page is outside it (see "visible change")');
  }
  const seen = seriesWithin(series, dims, region, vp);   // what the filmstrip shows
  const active = seen.map((s, i) => (s.cells ? i : -1)).filter((i) => i >= 0);
  let peak = active[0];
  for (const i of active) if (seen[i].e > seen[peak].e) peak = i;
  const motion = active.length ? {
    startsAt: frames[active[0]].t, endsAt: frames[active[active.length - 1]].t,
    stillMovingAtEnd: frames[active[active.length - 1]].t > realMs - 300,
    biggestChangeAt: frames[peak].t,
  } : null;
  const picked = pickFrames(seen, budget, { stillMoving: !!motion?.stillMovingAtEnd });
  if (motion?.stillMovingAtEnd) notes.push(animations.some((a) => a.iterations === 'infinite') ? 'still moving at the end: looping animation(s)' : 'still moving at the end: record longer to see where it settles');
  if (!cdp && frames.length) {   // screenshot loops can stall (while a page loads, for fonts); say where the pictures are missing
    let gap = { from: fresh ? 0 : frames[0].t, to: frames[0].t };
    for (let i = 1; i < frames.length; i++) if (frames[i].t - frames[i - 1].t > gap.to - gap.from) gap = { from: frames[i - 1].t, to: frames[i].t };
    // ...including a stall that lasted to the end of the recording, or through all of it.
    const last = frames[frames.length - 1].t;
    if (noneInWindow) gap = { from: 0, to: Math.round(realMs) };
    else if (realMs - last > gap.to - gap.from) gap = { from: last, to: Math.round(realMs) };
    if (gap.to - gap.from > 400) notes.push(`no frames between ${sec(gap.from)} and ${sec(gap.to)}: this browser's screenshots had to wait (e.g. while the page loaded), so that stretch isn't pictured; the animation list still covers it`);
  }
  if (rec.stride > 1) notes.push(`long recording: kept every ${rec.stride}th frame in memory`);
  if (scrolled) notes.push('the page scrolled during the recording, so frames are not cropped');
  if (rate !== 1) notes.push(`slow motion ${rate}x applies to CSS and Web Animations; script-driven motion (GSAP, canvas, video) ran at normal speed`);
  const explained = scrolled ? null : explainChange(dims, energy, vp, collected ? { ...collected, animations } : null);
  const offScreen = animations.filter((a) => !a.visible);
  if (offScreen.length) notes.push(`${offScreen.length} of ${animations.length} animation(s) ran off screen, where nobody sees them (${[...new Set(offScreen.map((a) => a.name).filter(Boolean))].slice(0, 5).join(', ')})`);
  const m = collected?.media;
  for (const v of m?.videos || []) {
    if (!v.paused || v.readyState > 1) continue;
    const codec = collected.canPlayH264 === false ? ` This browser can't play H.264 (MP4) video, which most sites use; a video that plays in Chrome or Safari may not play here. Start the session with --browser chrome (or webkit) to watch it.` : '';
    const why = !v.src ? 'it has no source yet; the page may set one later' : v.readyState === 0 ? 'no data loaded' : 'only metadata loaded';
    notes.push(`video ${v.element} isn't playing (paused; ${why}${v.poster ? '; its poster image is what shows' : ''}).${v.src ? codec : ''}`);
  }
  if (m && (m.libraries.length || m.canvases.length || m.videos.length || m.gifs.length)) {
    const parts = [...m.libraries, m.videos.length && `${m.videos.length} video(s)`, m.canvases.length && `${m.canvases.length} canvas(es)`, m.gifs.length && `${m.gifs.length} GIF(s)`].filter(Boolean);
    notes.push(`motion the animation list can't describe may come from: ${parts.join(', ')}; frames are the evidence for those`);
  }

  // Captions: time relative to t = 0 (the action, navigation start, or recording start).
  const caption = (t) => (rate !== 1 ? `${sec(t)} (~${sec(t * rate).slice(1)} at normal speed)` : sec(t));
  const order = [...picked.keys()].sort((a, b) => a - b);
  await fs.mkdir(path.join(dir, 'frames'), { recursive: true });
  res.frameFiles = [];
  const frameMeta = [];
  for (const i of order) {
    const f = frames[i];
    const name = `frames/${String(i + 1).padStart(3, '0')}_${f.t < 0 ? 'm' : ''}${String(Math.abs(f.t)).padStart(5, '0')}ms.jpg`;
    await fs.writeFile(path.join(dir, name), Buffer.from(f.data, 'base64'));
    res.frameFiles.push(name);
    frameMeta.push({ file: name, t: f.t, y: f.y, why: picked.get(i) || null });
  }
  const zeroIs = fresh ? 'navigation start' : trigger ? `the ${trigger.action}` : 'recording start';
  const what = fresh ? 'page load' : trigger ? `${trigger.action === 'human' ? `${trigger.do} at a person's pace` : trigger.action}${trigger.ref !== undefined ? ' ' + trigger.ref : trigger.text ? ` "${trigger.text}"` : trigger.key ? ' ' + trigger.key : ''}` : 'holding still';
  const conditions = [on(c.reduced) && 'reduced motion', c.network && `network ${c.network}`, c.cpu && `cpu ${c.cpu}x slower`, rate !== 1 && `slow motion ${rate}x`].filter(Boolean);
  if (order.length) {
    await renderFilmstrip(path.join(dir, 'filmstrip.jpg'), {
      picks: order.map((i) => ({ data: frames[i].data, caption: caption(frames[i].t), why: picked.get(i) })),
      region, vp, overview: frames[0].data,
      title: `watch: ${what} · ${(realMs / 1000).toFixed(1)}s real time · t=0 at ${zeroIs}${conditions.length ? ' · ' + conditions.join(', ') : ''} · ${order.length} of ${frames.length} frames${region ? ` · showing x${region.x} y${region.y} ${region.w}x${region.h}` : ''}`,
    });
    res.files.push('filmstrip.jpg');
  }

  const fonts = (collected?.fonts || []).map((f) => ({ ...f, t: fromCollector(f.t) }));
  const load = fresh && collected ? {
    firstPaint: collected.paints['first-paint'] ?? null, firstContentfulPaint: collected.paints['first-contentful-paint'] ?? null,
    largestContentfulPaint: collected.lcp ? { t: collected.lcp.t, element: collected.lcp.element } : null,
    domContentLoaded: collected.load?.domContentLoaded || null, loadEvent: collected.load?.loadEvent || null,
    webFontsLoaded: fonts,
    note: 'ms since navigation start; 0 / null = not reached within the recording',
  } : null;
  if (load) for (const k of ['firstPaint', 'firstContentfulPaint']) if (load[k] !== null) load[k] = fromOrigin(load[k]);
  if (load?.largestContentfulPaint) load.largestContentfulPaint.t = fromOrigin(load.largestContentfulPaint.t);

  const full = {
    what, zero: zeroIs, realMs, pageMs: Math.round(realMs * rate), slowmo: rate, conditions, url: page.url(), viewport: vp, scale: cfg.detail || 1,
    clock: 'ms relative to t = 0 on the page clock; frames use the compositor swap time',
    frames: { source, received: rec.received, inWindow: frames.length, picked: order.length, pageFrames: collected?.ticks ?? null, note: 'a screencast sends a frame only when something repaints, so a still page sends few' },
    motion, region, explained, animations, webFontsLoaded: fonts, animationsNotRunning: collected?.notRunning ?? null, layoutShifts: shifts, longTasks, load, media: m || null, notes,
    motionMeasuredIn: region ? 'the cropped area' : 'the whole screen',
    frameMeta, changeSeries: frames.map((f, i) => [f.t, seen[i] ? seen[i].e : 0]),
  };
  await writeJson(path.join(dir, 'watch.json'), full);
  res.files.push('watch.json');
  res.watch = {
    what, zero: zeroIs, realMs, slowmo: rate, conditions, frames: full.frames, motion, region, explained,
    animations: animations.slice(0, 15).map(({ boxStart, boxEnd, ...a }) => a), animationCount: animations.length, onScreen: animations.filter((a) => a.visible).length,
    webFontsLoaded: fonts,
    layoutShifts: shifts.length, layoutShiftTotal: +shifts.reduce((a, s) => a + s.value, 0).toFixed(4), longTasks: longTasks.length,
    load, media: m ? { libraries: m.libraries, videos: m.videos.length, canvases: m.canvases.length, iframes: m.iframes.map((f) => f.host), gifs: m.gifs.length } : null, notes,
  };
}

// ---------------------------------------------------------------------------- results
let outDirFor;
let phonePage = null;
const phoneTool = async () => { if (!phonePage || phonePage.isClosed()) phonePage = await toolPage(); return phonePage; };
const shot = async (dir, name, opts = {}) => {
  const p = path.join(dir, name);
  if (android) {   // the phone's whole screen, one picture pixel for each CSS pixel
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, await android.picture(await phoneTool()));
    return name;
  }
  // On Windows pictures keep the screen's real pixels (125% scale = 1.25 pixels per page pixel), as a person sees them.
  const o = { path: p, type: 'jpeg', quality: pc ? 86 : 80, scale: pc ? 'device' : 'css', animations: 'disabled', ...opts };
  // A picture asked for at the moment the page loads again (a reload, a redirect) is never answered by the browser.
  // Left alone it waits out half a minute and then fails; asked again, it comes at once.
  if (o.fullPage || o.timeout) await page.screenshot(o);
  else await page.screenshot({ ...o, timeout: 8000 }).catch(() => page.screenshot(o));
  return name;
};

// The picture a step is answered with when it asked for nothing in particular. With "changes": true in the
// session's settings, that is only the part of the window that changed since the last picture (changed.jpg, with
// where it sits), nothing at all when the window looks the same, and the whole window when most of it changed.
// {"full": true} on a command, or "observe", always gives the whole window.
let lastScreen = null, screenPage = null;
async function compareScreens(a, b) {
  for (let attempt = 0; ; attempt++) {
    try {
      if (!screenPage || screenPage.isClosed()) screenPage = await toolPage();
      return await compareImages(screenPage, a, b);
    } catch (e) { screenPage = null; if (attempt) throw e; }
  }
}
async function autoPicture(dir, res, c) {
  if (!cfg.changes) { res.files.push(await shot(dir, 'shot.jpg')); return; }
  const tmp = path.join(os.tmpdir(), `bridge-screen-${process.pid}`);
  await fs.mkdir(tmp, { recursive: true });
  await shot(tmp, 'now.jpg');
  const data = await fs.readFile(path.join(tmp, 'now.jpg'));
  const d = lastScreen && !c.full ? await compareScreens(lastScreen.data, data).catch(() => null) : null;
  if (d && d.same) res.screen = { changed: 'nothing', since: lastScreen.seq, note: `the window looks the same as after step ${lastScreen.seq}, so no picture is attached` };
  else if (d && d.box && d.box[2] * d.box[3] <= 0.5 * d.size[0] * d.size[1]) {
    await fs.writeFile(path.join(dir, 'changed.jpg'), d.crop);
    res.files.push('changed.jpg');
    res.screen = { changed: 'part', box: d.box, of: d.size, since: lastScreen.seq, note: `changed.jpg is the part of the window that changed since step ${lastScreen.seq} (x, y, width, height in picture pixels: ${d.box.join(', ')}); "observe" gives the whole window` };
  } else {
    await fs.writeFile(path.join(dir, 'shot.jpg'), data);
    res.files.push('shot.jpg');
    res.screen = { changed: !lastScreen ? 'first picture' : c.full ? 'whole window asked for' : d ? 'most of the window' : 'whole window' };
  }
  lastScreen = { seq: c.seq, data };
}

// ---------------------------------------------------------------------------- secrets and private fields
// Everything a session writes is public. A password typed as plain text would already be public in the command
// itself, so private fields only accept a secret's name.
async function typeInto(c, res, typist = null) {
  const put = async (loc, value) => {
    if (typist) return typist(loc, value);
    try { await loc.fill(value, { timeout: 8000 }); } catch (e) {
      // The driver's own words name HTML tags; say what the thing is and what to do instead.
      if (!/Element is not an <input>/.test(String(e.message))) throw e;
      const what = await loc.evaluate((el) => {
        const words = (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
        return `${({ A: 'a link', BUTTON: 'a button', IMG: 'a picture' })[el.tagName] || `<${el.tagName.toLowerCase()}>`}${words ? ` "${words}"` : ''}`;
      }, null, { timeout: 3000 }).catch(() => 'something else');
      throw new Error(`${c.ref !== undefined ? `Element ${c.ref}` : 'That'} is not a text field (it is ${what}), so nothing can be typed into it. Run observe and use the number of a field; if the field only appears after a tap (a search button), tap that first.`);
    }
    return undefined;
  };
  const loc = locatorFor(c);
  if (!loc) throw new Error('type needs ref, selector, or text');
  const name = c.secret ? String(c.secret).replace(/^secret:/i, '').toUpperCase() : null;
  if (!name) {
    const priv = await loc.evaluate(isPrivateField, null, { timeout: 8000 }).catch(() => false);
    if (priv) throw new Error('This is a password (or one-time-code / card) field. Session commands and results are public, so plain text is not typed into it. Add a line NAME=value to the repository secret BRIDGE_SECRETS and use: type <field> secret:<NAME> (see docs/signin.md).');
    await put(loc, String(c.value ?? c.textValue ?? ''));
    return loc;
  }
  if (ownScript) throw new Error(`Secret ${name} was not typed: this session has already run "${ownScript}", which puts script, CSS or HTML from a command into the page, and that could read what is typed. Sign in from a new session (and run such commands in a session that types no secrets).`);
  const value = secrets.valueFor(name, page.url());
  secretTyped = true;
  // Dots first, text second: the field never shows the value, in any picture.
  const masked = await loc.evaluate(markSecretField, SECRET_CSS, { timeout: 8000 });
  const hidden = await loc.evaluate((el) => el.type === 'password' || getComputedStyle(el).webkitTextSecurity === 'disc');
  if (!hidden) { secrets.used.delete(name); throw new Error(`This browser can't draw this field as dots, so secret ${name} was not typed (it would show in screenshots). Use a Chromium-family browser or a password field.`); }
  void masked;
  await put(loc, value);
  for (const h of secrets.hostsFor(name)) if (h !== 'file') writeHosts.add(h);
  res.typed = `[secret ${name}]`;
  return loc;
}

// Where the page shows a typed secret as text, that text is drawn as dots before any picture is taken.
async function hideShownSecrets() {
  if (!secrets.used.size) return;
  const forms = secrets.usedForms();
  for (const f of page.frames()) await f.evaluate(hideShown, { forms, css: SECRET_CSS }).catch(() => {});
}

// Sign in by name: "signin SHOP" types the secrets SHOP_USER and SHOP_PASS into the page's sign-in form and sends
// it. Works for forms that ask for both at once and for those that ask for the name first.
async function signIn(c, res) {
  const name = String(c.name || c.secret || '').replace(/^secret:/i, '').toUpperCase();
  if (!/^[A-Z0-9_]{1,50}$/.test(name)) throw new Error('signin needs a name: "signin SHOP" uses the secrets SHOP_USER and SHOP_PASS.');
  const userKey = ['USER', 'USERNAME', 'EMAIL', 'LOGIN'].map((k) => `${name}_${k}`).find((k) => secrets.has(k));
  const passKey = ['PASS', 'PASSWORD'].map((k) => `${name}_${k}`).find((k) => secrets.has(k));
  if (!passKey) throw new Error(`No secret named ${name}_PASS. Add the lines ${name}_USER=... and ${name}_PASS=... to the repository secret BRIDGE_SECRETS, and {"${name}": ["the.site.org"]} to the variable BRIDGE_SECRET_SITES, then start a new session.`);
  const pw = page.locator('input[type=password]:visible').first();
  const userField = () => page.locator('input:visible:is([autocomplete~=username],[autocomplete~=email],[type=email],[name*=user i],[name*=email i],[name*=login i],[id*=user i],[id*=email i],[id*=login i],[type=text],:not([type]))').first();
  const steps = [];
  const typeSecret = async (loc, key) => {
    if (ownScript) throw new Error(`Not signed in: this session has already run "${ownScript}", which puts script, CSS or HTML from a command into the page, and that could read what is typed. Sign in from a new session.`);
    const value = secrets.valueFor(key, page.url());
    secretTyped = true;
    await loc.evaluate(markSecretField, SECRET_CSS, { timeout: 8000 });
    if (!(await loc.evaluate((el) => el.type === 'password' || getComputedStyle(el).webkitTextSecurity === 'disc'))) { secrets.used.delete(key); throw new Error(`This browser can't draw this field as dots, so secret ${key} was not typed.`); }
    await loc.fill(value, { timeout: 8000 });
    for (const h of secrets.hostsFor(key)) if (h !== 'file') writeHosts.add(h);
    steps.push(`typed [secret ${key}]`);
  };
  const hasPw = async () => (await pw.count()) > 0;
  if (userKey && (await userField().count()) > 0) {
    const u = userField();
    await typeSecret(u, userKey);
    if (!(await hasPw())) {   // name first, password on the next screen
      await u.press('Enter'); steps.push('sent the name');
      await pw.waitFor({ state: 'visible', timeout: Number(c.waitMs) || 10000 }).catch(() => {});
    }
  }
  if (!(await hasPw())) throw new Error(`No password field is on screen${steps.length ? ` (after: ${steps.join(', ')})` : ''}. Go to the sign-in page first.`);
  await typeSecret(pw, passKey);
  if (c.submit !== false && c.submit !== 0 && c.submit !== '0') {
    await Promise.all([page.waitForLoadState('load', { timeout: 15000 }).catch(() => {}), pw.press('Enter')]);
    await sleep(Number(c.settleMs) || 1500);
    steps.push('sent the form');
    const still = await page.locator('input[type=password]:visible').count().catch(() => 0);
    res.signin = { name, steps, passwordFieldStillShown: still > 0, note: still > 0 ? 'A password field is still on screen: the sign-in probably did not succeed (look at the picture for the site\'s message).' : 'The sign-in form is gone; check the picture to confirm you are signed in.' };
  } else res.signin = { name, steps, note: 'Typed, not sent (submit=0).' };
}

// A saved sign-in: the browser's cookies and site storage, sealed with BRIDGE_STATE_KEY. Never written to results.
const signinName = (n) => { const s = String(n || cfg.signin || '').toUpperCase(); if (!/^[A-Z0-9_]{1,50}$/.test(s)) throw new Error('A saved sign-in needs a name (letters, numbers, underscores): start the session with --signin NAME or give one here.'); return s; };
async function saveSignin(c, res) {
  const name = signinName(c.name);
  // One saved sign-in per session: it is stored under this session's name for it.
  const fixed = savedSigninName || (cfg.signin ? signinName(cfg.signin) : null);
  if (fixed && fixed !== name) throw new Error(`This session's saved sign-in is called ${fixed}; a session keeps one. Use "save-signin" without a name, or start another session for ${name}.`);
  if (!stateKey) throw new Error('Saving a sign-in needs the repository secret BRIDGE_STATE_KEY (any long random text, 16 characters or more). It is used to encrypt the saved sign-in.');
  const state = await context.storageState();
  await fs.mkdir(SIGNIN_DIR, { recursive: true });
  await fs.writeFile(path.join(SIGNIN_DIR, `${name}.sealed`), sealState({ savedAt: nowIso(), state }, stateKey));
  savedSigninName = name;
  if (process.env.GITHUB_ENV) await fs.appendFile(process.env.GITHUB_ENV, `BRIDGE_SIGNIN_SAVED=1\nBRIDGE_SIGNIN_NAME=${name}\n`);
  res.signin = { name, saved: true, cookies: state.cookies.length, sites: [...new Set(state.cookies.map((k) => k.domain.replace(/^\./, '')))].slice(0, 20), note: 'Encrypted and kept in the repository\'s private Actions cache when this session ends; never in a branch. "session forget-signin" deletes it. GitHub also deletes it after 7 days without use.' };
}
// Called once per browser context: brings a saved sign-in back, if this session asked for one and it exists.
let restoredSignin = null, savedSigninName = null;
async function restoreSignin() {
  if (!cfg.signin) return;
  const name = signinName(cfg.signin);
  let sealed;
  try { sealed = await fs.readFile(path.join(SIGNIN_DIR, `${name}.sealed`)); } catch { restoredSignin = { name, restored: false, why: 'nothing is saved under this name (yet)' }; return; }
  if (!stateKey) { restoredSignin = { name, restored: false, why: 'the repository secret BRIDGE_STATE_KEY is missing' }; return; }
  let saved;
  try { saved = openState(sealed, stateKey); } catch { restoredSignin = { name, restored: false, why: 'it could not be decrypted (was BRIDGE_STATE_KEY changed?)' }; return; }
  const { cookies = [], origins = [] } = saved.state || {};
  if (cookies.length) await context.addCookies(cookies);
  if (origins.length) await context.addInitScript((list) => {
    const mine = list.find((o) => o.origin === location.origin);
    if (!mine || sessionStorage.getItem('__bridge_signin')) return;
    try { for (const { name: k, value } of mine.localStorage || []) if (localStorage.getItem(k) === null) localStorage.setItem(k, value); sessionStorage.setItem('__bridge_signin', '1'); } catch {}
  }, origins);
  for (const k of cookies) writeHosts.add(k.domain.replace(/^\./, '').toLowerCase());
  secretTyped = true;   // a restored sign-in is as private as a typed one: no script from a command in this session
  restoredSignin = { name, restored: true, savedAt: saved.savedAt, cookies: cookies.length };
}

// Does the page show a typed secret as readable text (outside the field it was typed into)? Then pictures of it
// can't be published.
async function secretsOnShow() {
  if (!secrets.used.size) return [];
  const parts = { address: page.url() };
  for (const [i, f] of page.frames().entries()) {
    try {
      const v = await f.evaluate(visibleText);
      parts[i ? `text in frame ${i}` : 'page text'] = v.text;
      parts[i ? `a field in frame ${i}` : 'another field'] = v.fields;
      if (!i) parts['page title'] = v.title;
    } catch {}
  }
  const seen = new Set();
  return secrets.shownIn(parts).filter((h) => !seen.has(h.name + h.where) && seen.add(h.name + h.where));
}
async function withhold(dir, res, hits) {
  const pics = /\.(jpe?g|png|pdf|webp)$/i;
  const drop = async (d) => {
    for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (e.isDirectory()) await drop(path.join(d, e.name));
      else if (pics.test(e.name)) await fs.rm(path.join(d, e.name), { force: true });
    }
  };
  await drop(dir);
  res.files = res.files.filter((f) => !pics.test(f));
  if (res.frameFiles) res.frameFiles = [];
  for (const e of res.between?.events || []) if (e.picture) { delete e.picture; e.words = e.words.replace(/; picture: \S+$/, '; its picture was not published'); }
  lastScreen = null; delete res.screen;   // the next picture is a whole one: nobody received this one to compare with
  res.withheld = `Pictures of this step were not published: the page shows ${[...new Set(hits.map((h) => `secret ${h.name} in ${h.where}`))].join(', ')} as readable text. Text results have it replaced by [secret NAME].`;
}

const KEYS_NOT_SENT = ['alt+f4', 'ctrl+w', 'ctrl+shift+w', 'ctrl+f4', 'ctrl+t', 'ctrl+n', 'ctrl+shift+n', 'ctrl+shift+t', 'ctrl+shift+delete', 'ctrl+tab', 'ctrl+shift+tab', 'alt+tab', 'alt+space', 'ctrl+escape', 'ctrl+alt+delete'];

async function doPrint(c, dir, res) {
  const out = await printPage({ cdp, pdfOf: pc && !cdp ? (o) => page.pdf(o) : null, dir, toolPage, opts: c, scrub: (t) => secrets.scrub(t), browserName: pc && !pc.standIn ? pc.browser.full : 'Chromium' });
  res.print = out.summary;
  res.files.push(...out.files);
  // A PDF keeps the address behind every link. Where one of them holds a secret or sign-in data, the PDF is not
  // published (the pictures of its pages, which show no addresses, are).
  const links = await page.evaluate(() => [...document.querySelectorAll('a[href],area[href]')].map((a) => a.href).join('\n')).catch(() => '');
  if (secrets.scrub(links) !== links) await dropPdfs(dir, res, 'a link on the page holds a secret or sign-in data, and a PDF keeps the address behind every link');
}
async function dropPdfs(dir, res, why, only = null) {
  const pdfs = (res.files || []).filter((f) => /\.pdf$/i.test(f) && (!only || only.includes(f)));
  if (!pdfs.length) return;
  for (const f of pdfs) await fs.rm(path.join(dir, f), { force: true });
  res.files = res.files.filter((f) => !pdfs.includes(f));
  res.pdfWithheld = `The PDF was not published: ${why}. The pictures of its pages are.`;
}

// A page may only show a file of this machine when the session put it there (ownFolder). Wherever a window or a
// frame has ended up on another one, it is taken off it and the step fails, before any picture or text is made.
async function leaveMachineFiles() {
  let found = null;
  for (const p of context ? context.pages() : []) {
    const frame = p.frames().find((f) => foreignFile(f.url(), ownFolder));
    if (!frame) continue;
    found ??= frame === p.mainFrame() ? 'the page' : 'a frame in the page';
    await p.goto('about:blank').catch(() => {});
  }
  if (found) throw new Error(`Stopped: ${found} was showing a file of the machine that runs the browser, outside what was sent with the session. Nothing from it is returned; the window is now on an empty page.`);
}

// ---------------------------------------------------------------------------- files in and out
// "download <target>": click it and wait for the browser to start downloading. "download <address>" and "save"
// (the address of what the window shows): fetch the file with the browser's own cookies, without opening it; that
// is what the Save button of the browser's PDF viewer does.
async function doDownload(c, res) {
  const seconds = Math.min(Math.max(Number(c.wait) || FILE_LIMITS.startSeconds, 1), 300);
  if (c.url) {
    const url = String(c.url);
    if (!/^https?:\/\//i.test(url)) throw new Error(c.shown ? '"save" returns the file the window shows when it came from a web address.' : 'download takes a web address (http:// or https://) or something on the page to click.');
    if (c.shown) {
      const type = await page.evaluate(() => document.contentType).catch(() => '');
      if (/^(text\/html|application\/xhtml\+xml)$/i.test(type)) throw new Error('"save" is for a file the browser shows by itself (a PDF, a picture, a text or data file). This is a web page: use fullpage, print or text for it.');
    }
    await fetchFile({ context, downloads, url, seconds });
    return;
  }
  const had = downloads.count, from = page.url();
  const loc = locatorFor(c);
  if (android) { const p = await pointFor(c); if (!p) throw new Error('download needs something to tap (ref, selector or text) or a web address.'); await android.tap(page, await android.reach(page, p, () => pointFor(c), res), res); }
  else if (loc && inputScale === 1) await loc.click({ timeout: Number(c.timeoutMs) || 8000 });
  else { const p = await pointFor(c); if (!p) throw new Error('download needs something to click (ref, selector or text) or a web address.'); await mouse.click(p.x, p.y); }
  await awaitDownload({ page, context, downloads, had, seconds, from });
}

// Whatever was downloaded since the last step is returned with this one, under downloads/. A signed-in session
// on the public channel gets the description only: a backup or an export is the account's own data.
async function returnDownloads(c, dir, res) {
  if (!downloads.waiting) return;
  try {
    const wait = c.action === 'download' || c.action === 'save' ? Math.max(Number(c.wait) || 0, FILE_LIMITS.finishSeconds) : FILE_LIMITS.finishSeconds;
    const refuse = () => (signedIn() && !privateResults() ? 'this session is signed in and its results are public, so what the site gave it is not published. A private session returns the file: session start --private (docs/relay.md)' : null);
    const holds = secrets.values.size || secrets.session.size ? (buf) => { const t = buf.toString('latin1'); return secrets.scrub(t) !== t; } : null;
    const got = await downloads.collect(dir, { waitMs: wait * 1000, refuse, holds, tell: (t) => secrets.scrub(t) });
    if (!got) return;
    res.downloads = got.list;
    res.files.push(...got.files);
    // Seen in real Edge: its Downloads panel opens over the top right of the window and stays; the page's own
    // pictures do not show it, a picture of the whole screen does.
    // Seen in real Edge: its own Downloads panel opens over the top right of the window and stays (to the tool it
    // is a page of its own, edge://downloads-hub, and closing that page never returns). The page's own pictures do
    // not show it, a picture of the whole screen does.
    if (pc && !pc.standIn && context.pages().some((p) => /^edge:\/\/downloads-hub/i.test(p.url()))) res.downloadsPanel = 'Edge opened its own Downloads panel over the top right of the window, as it does for a person, and it stays open, where for a person it closes at the next click in the page; there the file has a temporary name, because the tool saves it and not Edge. It is in pictures of the whole screen ("screen") until it is closed: "keys Escape" closes it.';
  } catch (e) { res.downloadError = String(e.message || e).split('\n')[0]; }
}

// "until": a step that waits for what it should lead to, instead of a fixed wait: `tap 5 until "Added"` goes on the
// moment the words are on the screen, and says so plainly when they do not come. {"until": {"gone": "Loading"}}
// (or until_gone) waits for words to leave. "within" is the longest wait in seconds (10; at most 60).
// ("human" steps have an until of their own, the element a hover waits for; there the words go in until_text.)
const untilOf = (c) => {
  const own = c.action === 'human';
  const gone = c.until_gone ?? (!own && c.until && typeof c.until === 'object' ? c.until.gone : undefined);
  const text = gone ?? c.until_text ?? (own ? undefined : typeof c.until === 'object' && c.until ? c.until.text : c.until);
  if (text === undefined || text === null || String(text).trim() === '') return null;
  return { text: String(text).trim(), gone: gone !== undefined && gone !== null, limit: Math.min(Math.max(Number(c.within) || 10, 0.2), 60) * 1000 };
};
const seen = (text) => page.getByText(text).filter({ visible: true }).count().catch(() => 0);
async function waitUntil(u, before, res) {
  const t0 = Date.now(), secs = (ms) => +(ms / 1000).toFixed(1);
  const out = { text: u.text, waitedFor: u.gone ? 'the words to go' : 'the words to appear' };
  // They were there before the step. If they are still there after it, their being there proves nothing, and the
  // step is not held up for it. If the step took them away (a result replaced by "loading"), their coming back is
  // the change to wait for.
  await sleep(u.gone || before === 0 ? 0 : 300);
  if (!u.gone && before > 0 && await seen(u.text) > 0) {
    Object.assign(out, { met: true, alreadyThere: true, afterMs: Date.now() - t0, note: `"${u.text}" was already on the screen before this step, so it does not show that the step worked; wait for something the step adds, or for these words to go first` });
  } else {
    let met = false;
    while (Date.now() - t0 < u.limit) {
      const n = await seen(u.text);
      if (u.gone ? n === 0 : n > 0) { met = true; break; }
      await sleep(60);
    }
    Object.assign(out, { met, afterMs: Date.now() - t0 });
    if (!u.gone && before > 0 && met) out.note = `"${u.text}" was on the screen before this step, went away with it and came back`;
    if (u.gone && before === 0 && met) out.note = `"${u.text}" was not on the screen before this step either`;
    if (!met) {
      res.ok = false;
      res.error = u.gone ? `The step was done, but "${u.text}" was still on the screen after ${secs(u.limit)} s. The result shows the page as it was then.`
        : `The step was done, but "${u.text}" did not appear within ${secs(u.limit)} s. The result shows the page as it was then.`;
    }
  }
  res.until = out;
}

// Steps on Android that need both the phone and this engine's own state.
async function androidStep(c, res) {
  if (c.action === 'goto' || c.action === 'reset') {
    await android.unless(c.action === 'goto' ? page.goto(assertAddress(c.url, ownFolder), { waitUntil: 'load', timeout: 45000 }) : page.reload({ waitUntil: 'load', timeout: 45000 }));
    if (!android.dialog) { if (health) await health.noteLoad(page); await preparePage(page, { hide: cfg.hide, revealLazyContent: c.prescroll !== false && c.prescroll !== 0, waitMs: 600 }); }
    return true;
  }
  if (c.action === 'camera' && (c.files !== undefined || c.file !== undefined || c.barcode !== undefined || c.look !== undefined || c.answer !== undefined || !camera)) {
    res.cameraSaid = await useCamera({ files: c.files ?? c.file, barcode: c.barcode, look: c.look, answer: c.answer });
    await sleep(Number(c.waitMs) || 700);
    return true;
  }
  return c.action === 'camera' || (['observe', 'wait', 'end'].includes(c.action) && !!android.dialog);
}
// Does the phone, or Chrome, stand in front of the page after this step? Said with its answers. While a message of
// the page (alert, confirm) stands, the page's script does not go on: such a step ends here, with the picture.
const ASKS = new Set(['tap', 'click', 'goto', 'reset', 'answer', 'type', 'fill', 'press', 'wait', 'observe', 'evaluate', 'longpress', 'back', 'edgeswipe', 'device', 'foreground', 'tab']);
async function behindTheQuestion(c, dir, res, autoShot) {
  if (!android.fresh && (ASKS.has(c.action) || android.dialog || android.asked)) await android.look();
  if (android.asked) res.question = android.question();
  if (!android.dialog) return false;
  if (!android.asked) { android.dialog = null; return false; }
  if (autoShot || c.action === 'observe') res.files.push(await shot(dir, 'shot.jpg'));
  res.conditions = android.conditions(null);
  return true;
}

async function execute(c, dir = outDirFor(c.seq)) {
  if (iphone) return iphone.execute(c, dir);
  if (android && android.gone) { const at = page ? page.url() : cfg.url; await openAndroid(at).catch(() => {}); if (!android.gone) tabNotes.push('Chrome on the phone had closed; it was opened again on the same address'); }
  await fs.mkdir(dir, { recursive: true });
  const res = { seq: c.seq, action: c.action, ok: true, files: [] };
  const t0 = Date.now(), blockedBefore = blocked.length;
  const marks = []; let markAt = t0;
  const mark = (name) => { const now = Date.now(); marks.push([name, now - markAt]); markAt = now; };
  let scanNow = false;
  let autoShot = c.shot !== false;
  let exposed = [];
  try {
    if (android) await android.standing(c);
    await assertRef(c);
    const own = carriesScript(c);
    if (own && secretTyped) throw new Error(`"${own}" is refused for the rest of this session, because a secret has been typed in it: script, CSS or HTML from a command could return the value in a form that can't be recognised and removed from the (public) results. Use a session that types no secrets for this.`);
    if (own) ownScript = own;
    await leaveMachineFiles().catch((e) => { autoShot = false; throw e; });
    // Recordings hold pictures from the whole step, so for those the page is also checked before it starts.
    await hideShownSecrets();
    if (['watch', 'livescroll', 'frames'].includes(c.action) || (c.action === 'human' && c.clip)) exposed = await secretsOnShow().catch(() => []);
    if (c.action === 'human' && c.clip && c.secret) throw new Error('A secret is not recorded while it is typed: leave out clip=1 for this step.');
    cameraNow = false; promptsNow = false;
    if (between) { between.stepStarts(); between.pause(['watch', 'livescroll', 'frames', 'tour', 'fullpage', 'print'].includes(c.action) || (c.action === 'human' && c.clip)); }
    const until = untilOf(c), untilBefore = until ? await seen(until.text) : 0;
    stepUntil = until ? { until, before: untilBefore } : null;
    if (!(android && c.action === 'answer')) await whichOf(c);   // the words of an answer are the phone's, not the page's
    if (!(android && (await android.step(c, res, androidHand) || await androidStep(c, res)))) switch (c.action) {
      case 'observe': {
        const els = await page.evaluate(mapElements, Number(c.maxElements) || 60);
        res.elements = els;
        res.files.push(await shot(dir, 'shot.jpg'));
        if (cfg.changes) lastScreen = { seq: c.seq, data: await fs.readFile(path.join(dir, 'shot.jpg')) };
        if (pc) {
          const under = await page.evaluate(underScrollbar).catch(() => []);
          if (under.length) res.underScrollbar = { note: 'these reach under the vertical scrollbar, which takes up space on Windows; their right end is hidden behind it (typical cause: width:100vw)', elements: under };
          if (c.screen && pc.real) { await pc.screenshot(path.join(dir, 'screen.jpg')); res.files.push('screen.jpg'); }
        }
        if (c.marks !== false && els.length) {
          await page.evaluate(drawMarks, els);
          res.files.push(await shot(dir, 'marks.jpg'));
          await page.evaluate(clearMarks);
        }
        autoShot = false;
        break;
      }
      case 'goto': {
        const had = downloads.count;
        try { await page.goto(assertAddress(c.url, ownFolder), { waitUntil: 'load', timeout: 45000 }); }
        catch (e) {
          // An address that is a file to download: the browser keeps the page it had and downloads the file.
          if (!/download is starting/i.test(String(e.message || e))) throw e;
          for (const until = Date.now() + 3000; downloads.count === had && Date.now() < until;) await sleep(100);
          res.note = 'this address is a file, not a page: the browser downloaded it and the window stays where it was';
          break;
        }
        if (health) await health.noteLoad(page);
        await preparePage(page, { hide: cfg.hide, revealLazyContent: true, waitMs: 600 }); break;
      }
      // back: what the back button (Android), the back swipe (iPhone) or the browser's arrow does here, in words.
      case 'back': case 'edgeswipe': {
        if (c.action === 'edgeswipe' && !touchEnabled) throw new Error('edgeswipe is the swipe from the left edge of a phone; this session\'s device has no touch screen. "back" is the browser\'s back button.');
        res.gesture = await gestures.back(gestureEnv(), { how: c.action === 'edgeswipe' ? 'edge' : 'back' });
        if (res.gesture.did === 'went to the page before' && health) await health.noteLoad(page);
        if (res.gesture.did === 'closed the keyboard') res.keyboardHidden = res.gesture.line;
        await sleep(Number(c.waitMs) || 500); break;
      }
      case 'longpress': {
        if (c.ref !== undefined) await assertRef(c);
        const p = await gesturePoint(c, 'longpress');
        await touched(p, c, res);
        res.gesture = await gestures.longPress(gestureEnv(), p, { holdMs: c.hold ?? c.holdMs ?? c.ms });
        await sleep(Number(c.waitMs) || 500); break;
      }
      case 'pinch': {
        const vp = await viewport();
        const dir = String(c.direction || c.value || 'out').toLowerCase();
        const p = dir === 'reset' ? null : (await pointFor(c)) || { x: vp.width / 2, y: vp.height / 2 };
        res.gesture = await gestures.pinch(gestureEnv(), p, dir, c.factor ?? c.by);
        pinched = true;
        await sleep(Number(c.waitMs) || 400); break;
      }
      case 'pull': {
        res.gesture = await gestures.pull(gestureEnv());
        if (res.gesture.reloaded) { if (health) await health.noteLoad(page); await preparePage(page, { hide: cfg.hide, revealLazyContent: false, waitMs: 400 }).catch(() => {}); }
        await sleep(Number(c.waitMs) || 400); break;
      }
      case 'drag': {
        if (!c.from || !c.to) throw new Error('drag needs where to put the finger down and where to lift it: drag 5 to 9, drag "Item A" to "Item C", drag 100,200 to 100,500');
        const [from, to] = await bothEnds((t) => gesturePoint(t, t === c.from ? 'drag (from)' : 'drag (to)'), c.from, c.to);
        res.gesture = await carried(() => gestures.fingerDrag(gestureEnv(), from, to, { holdMs: c.hold ?? c.holdMs, durationMs: c.ms ?? c.durationMs }));
        await sleep(Number(c.waitMs) || 500); break;
      }
      case 'reset': {
        // prescroll=false reloads exactly as a first-time visitor sees it (one-time scroll effects not yet fired).
        await page.reload({ waitUntil: 'load', timeout: 45000 });
        if (health) await health.noteLoad(page);
        await preparePage(page, { hide: cfg.hide, revealLazyContent: c.prescroll !== false && c.prescroll !== 0, waitMs: 600 });
        break;
      }
      case 'click': {
        const loc = locatorFor(c);
        // Words that nothing shows are not clicked; words under a see-through layer are clicked where they are
        // (the driver's own click would wait for the layer to go away).
        if (loc && inputScale === 1 && await loc.isVisible().catch(() => false)) await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
        const j = loc && inputScale === 1 ? await judged(loc) : null;
        if (j && byWords(c) && notShown(j)) throw new Error(refusal(c.text, j));
        if (loc && inputScale === 1 && !(j && byWords(c) && j.state === 'through')) {
          if (j && j.self && j.state === 'seen') res.tapped = touchedLine(j.self, c);
          // its middle covered and another part free: clicked there
          const aside = j && j.state === 'seen' && (Math.abs(j.fx - 0.5) > 0.02 || Math.abs(j.fy - 0.5) > 0.02) ? { position: { x: j.w * j.fx, y: j.h * j.fy } } : {};
          await loc.click({ timeout: Number(c.timeoutMs) || 8000, ...aside });
        } else { const p = await pointFor(c); if (!p) throw new Error('click needs ref, selector, text, or x/y'); await touched(p, c, res); await mouse.click(p.x, p.y); }
        await sleep(Number(c.waitMs) || 700); break;
      }
      case 'tap': {
        let p = await pointFor(c);
        if (!p) throw new Error('tap needs ref, selector, text, or x/y');
        if (keyboard && keyboard.up) p = await keyboard.reach(p, c.text ? `"${String(c.text).replace(/^selector=/, '').slice(0, 40)}"` : c.ref !== undefined ? `Element ${c.ref}` : c.selector ? `"${String(c.selector).slice(0, 40)}"` : 'That point', c.x === undefined ? () => pointFor(c) : null);
        await touched(p, c, res);
        if (touchEnabled) await page.touchscreen.tap(p.x, p.y);
        else await mouse.click(p.x, p.y);
        await sleep(Number(c.waitMs) || 700); break;
      }
      case 'hover': { const p = await pointFor(c); await mouse.move(p.x, p.y); await sleep(Number(c.waitMs) || 500); break; }
      case 'type': case 'fill': {
        const loc = await typeInto(c, res);
        if (c.submit) await loc.press('Enter');
        await sleep(400); break;
      }
      case 'press': await page.keyboard.press(String(c.key || 'Enter')); await sleep(Number(c.waitMs) || 300); break;
      case 'human': {
        // clip=1: record what moves while it happens (the same recording "watch" makes), then show the end state.
        const { clip, ...intent } = c;
        if (clip && clip !== '0' && clip !== 'false') await watch({ after: intent, max: c.max }, dir, res);
        else await human(c, res);
        await sleep(Number(c.waitMs) || 400); break;
      }
      case 'scroll': {
        // Absolute positions ("top", "bottom", or a pixel offset) jump instantly, ignoring CSS smooth scrolling.
        if (c.to !== undefined && c.to !== null) await page.evaluate((to) => scrollTo({ top: to === 'top' ? 0 : to === 'bottom' ? document.documentElement.scrollHeight : Number(to), behavior: 'instant' }), c.to);
        else if (c.ref !== undefined || c.selector || c.text) await locatorFor(c).scrollIntoViewIfNeeded({ timeout: 5000 });
        else { const vp = await viewport(); await mouse.move(vp.width / 2, vp.height / 2); await mouse.wheel(0, Number(c.dy) || Math.round(vp.height * 0.8)); if (wheelByScript) res.method = BY_SCRIPT; }
        await sleep(Number(c.waitMs) || 600); break;
      }
      case 'swipe': res.method = await swipe(c); await sleep(Number(c.waitMs) || 700); break;
      case 'zoom': {
        const name = 'zoom.jpg';
        const loc = locatorFor(c);
        const opts = { path: path.join(dir, name), type: 'jpeg', quality: 90, scale: 'device', animations: 'disabled' };
        if (loc) await elementShot(opts.path, loc);
        else if (c.clip && inputScale !== 1) await cropShot(opts.path, null, c.clip);
        else if (c.clip) {
          // The place is given in the page's own pixels, as the layout check and "observe" give them. A page with
          // no phone layout is shown shrunk (or a pinch has enlarged it): the picture is cut where that place is shown.
          const win = await page.evaluate(() => ({ w: innerWidth, h: innerHeight, k: window.visualViewport && visualViewport.scale > 0 ? visualViewport.scale : 1 }));
          const x = Math.max(0, Number(c.clip.x) || 0), y = Math.max(0, Number(c.clip.y) || 0);
          const w = Math.min(Number(c.clip.width) || 0, win.w - x), h = Math.min(Number(c.clip.height) || 0, win.h - y);
          if (!(w >= 1 && h >= 1)) throw new Error(`zoom X Y W H: that place is outside the window, which is ${win.w}x${win.h} px in the page's own pixels (scroll first if it is further down the page)`);
          // (Cut from a picture of the whole window there: the browser's own clipping mixes the two kinds of pixels.)
          if (android || Math.abs(win.k - 1) > 0.03) await cropShot(opts.path, null, { x, y, width: w, height: h });
          else await page.screenshot({ ...opts, clip: { x, y, width: w, height: h } });
          if (w < Number(c.clip.width) || h < Number(c.clip.height)) res.zoomNote = `the part of that place inside the window: ${Math.round(w)}x${Math.round(h)} px`;
          if (Math.abs(win.k - 1) > 0.03) res.zoomNote = `${res.zoomNote ? `${res.zoomNote}; ` : ''}the page is shown at ${Math.round(win.k * 100)}% of its size, so this spot is ${Math.round(w * win.k)}x${Math.round(h * win.k)} px on the screen`;
        }
        else throw new Error('zoom needs ref, selector, text, or clip {x,y,width,height}');
        res.files.push(name); autoShot = false; break;
      }
      case 'inspect': {
        const loc = locatorFor(c);
        if (!loc) throw new Error('inspect needs ref, selector, or text');
        res.inspect = await loc.evaluate(inspectElement);
        // Picture from the same instant: styles can change with scroll position, hover, or "current" states.
        try { await elementShot(path.join(dir, 'element.jpg'), loc); res.files.push('element.jpg'); } catch {}
        autoShot = false; break;
      }
      case 'livescroll': await liveScroll(c, dir, res); autoShot = true; break;
      case 'watch': await watch(c, dir, res); autoShot = false; if (live) await live.apply(); break;   // a recording may set its own conditions and put them back: restore the session's
      case 'background': res.live = { said: [await liveNow().background(c.value ?? c.seconds)], now: live.now() }; await sleep(300); break;
      case 'foreground': res.live = { said: [await liveNow().foreground()], now: live.now() }; await sleep(Number(c.waitMs) || 600); break;
      case 'storage': {
        const r = await liveNow().storage(c.value ?? c.name);
        res.live = { said: [r.said], now: live.now(), ...(r.cleared ? { cleared: r.cleared } : {}) };
        await sleep(Number(c.waitMs) || 500);
        break;
      }
      case 'app': {
        // app: the installed app as it runs now. app update: look for a new version now. app relaunch: the person
        // closes the app and opens it again from the home screen.
        if (!installed) throw new Error('This session does not run an installed web app. Start one with: session start URL --installed');
        const what = String(c.value ?? c.name ?? '').toLowerCase();
        if (what === 'update') { const u = await installed.update(); await appFacts(res, { update: u }); res.app.line = `${u.words}. ${res.app.line}`; }
        else if (what === 'relaunch') {
          if (between) between.pause(true);   // until the step's own picture: the window loads twice while it opens
          const r = await installed.relaunch();
          page = installed.page; cdp = installed.cdp;
          tabs.watch(context); tabs.adopt(page); tabNotes = [];
          for (const t of [...tabs.list]) if (t.page !== page) await tabs.close(t);
          if (keyboard) keyboard.forget();
          if (live) await live.apply();
          await appFacts(res, { relaunched: r });
          res.app.line = `the app was closed and opened again at ${r.startedAt}${r.waitingBefore ? '; a version that was waiting could take over' : ''}. ${res.app.line}`;
        } else if (!what) await appFacts(res);
        else throw new Error('app takes "update" (look for a new version now), "relaunch" (close the app and open it again) or nothing (say how it runs).');
        await sleep(Number(c.waitMs) || 400);
        break;
      }
      case 'keyboard': {
        // keyboard: what is up now. keyboard hide: the person closes it (the cursor leaves the field).
        const what = String(c.value ?? c.name ?? '').toLowerCase();
        if (what && what !== 'hide') throw new Error('keyboard takes "hide" (the person closes the keyboard), or nothing (say which keyboard is up). A keyboard opens when a text field is tapped.');
        if (!keyboardNow()) throw new Error(isWindows() ? 'A PC has no on-screen keyboard here.' : cfg.keyboard === false ? 'This session was started without the on-screen keyboard.' : `"${cfg.device}" is not a phone or a tablet: no on-screen keyboard opens. (device mobile, device android, device tablet)`);
        if (what === 'hide') { const was = await keyboard.hide(); res.keyboardHidden = was ? `the keyboard for "${was.field}" was closed, and the cursor left the field` : 'no keyboard was up'; await sleep(200); }
        break;
      }
      case 'network': case 'orientation': case 'colors': case 'colours': case 'motion': case 'cpu': case 'textsize': {
        const kind = c.action === 'colours' ? 'colors' : c.action;
        // On a real Windows machine the colours are Windows' own setting (the theme step), not an emulation.
        if (kind === 'colors' && isWindows()) throw new Error('On Windows the colours are the real system setting: use "theme dark" or "theme light" (the browser starts again on the new setting).');
        res.live = { said: [await liveNow().set(kind, c.value ?? c.name ?? c.to)], now: live.now() };
        await sleep(Number(c.waitMs) || 500);   // the page hears of the change (its events, its styles) before the picture
        break;
      }
      case 'tour': {
        // The whole page as a person scrolling through it sees it: every screenful as its own picture, top to
        // bottom, each looked at by the layout check; with tall=1 also the page as one tall picture.
        const max = Math.min(Math.max(Number(c.max) || 15, 1), 30), shots = [];
        const lay = await checkLayoutWholePage(page, { touch: touchDevice }, { screens: max, settleMs: Number(c.waitMs) || 250, each: async (i) => { shots.push(await shot(dir, `tour/${String(i + 1).padStart(2, '0')}.jpg`)); } });
        res.files.push(...shots);
        res.tour = { screens: shots.length, pageHeight: lay.pageHeight, screenHeight: lay.screenHeight, wholePage: lay.allOfIt, note: `${shots.length} screen${shots.length === 1 ? '' : 's'}, top to bottom${lay.allOfIt ? '' : ` (the page goes on: max=${max}; "tour max=30" takes more)`}; bars that stay in place while scrolling are in every picture, as on the device; the page is back where it was` };
        if (cfg.layout !== false) { const { pageHeight: _p, screenHeight: _s, allOfIt: _a, ...found } = lay; res.layout = found; }
        if (c.tall) { const cut = await fullPageShot(path.join(dir, 'full.jpg')); if (typeof cut === 'string') res.note = cut; res.files.push('full.jpg'); }
        autoShot = false; break;
      }
      case 'fullpage': {
        const cut = await fullPageShot(path.join(dir, 'full.jpg'));
        if (typeof cut === 'string') res.note = cut;
        if (pc && scrollbarRestoredBy === 'nothing') { res.approximations = [...(res.approximations || []), 'After the full-page picture Edge did not put the window\'s scrollbar back; pictures taken from here on show the page without it. "restart here=1" brings it back.']; }
        if (pc && scrollbarRestoredBy) res.scrollbarRestoredBy = scrollbarRestoredBy;
        if (pc) res.fullPageNote = 'drawn at the window\'s current width without its scrollbar; fixed and sticky bars appear once, where they are now';
        res.files.push('full.jpg'); autoShot = false; break;
      }
      case 'frames': {
        const count = Math.min(Number(c.count) || 6, 20);
        const vp = await viewport();
        await fs.mkdir(path.join(dir, 'frames'), { recursive: true });
        for (let i = 0; i < count; i++) {
          res.files.push('frames/' + await shot(path.join(dir, 'frames'), `${String(i + 1).padStart(2, '0')}.jpg`, { animations: 'allow' }));
          if (c.dy !== 0) { await mouse.move(vp.width / 2, vp.height / 2); await mouse.wheel(0, Number(c.dy) || Math.round(vp.height * 0.5)); }
          await sleep(Number(c.intervalMs) || 350);
        }
        autoShot = false; break;
      }
      case 'inject': {
        const applied = await page.evaluate((spec) => {
          let n = 0;
          if (spec.css) { const s = document.createElement('style'); s.setAttribute('data-bridge-inject', ''); s.textContent = spec.css; document.head.appendChild(s); n++; }
          for (const h of spec.hide || []) document.querySelectorAll(h).forEach((el) => { el.style.setProperty('display', 'none', 'important'); n++; });
          for (const r of spec.remove || []) document.querySelectorAll(r).forEach((el) => { el.remove(); n++; });
          for (const t of spec.text || []) document.querySelectorAll(t.selector).forEach((el) => { el.textContent = t.text; n++; });
          for (const h of spec.html || []) document.querySelectorAll(h.selector).forEach((el) => {
            const pos = h.position || 'inner';
            if (pos === 'inner') el.innerHTML = h.html;
            else if (pos === 'replace') el.outerHTML = h.html;
            else el.insertAdjacentHTML(pos === 'before' ? 'beforebegin' : 'afterend', h.html);
            n++;
          });
          return n;
        }, { css: c.css, hide: c.hide, remove: c.remove, text: c.text, html: c.html });
        res.applied = applied;
        await sleep(Number(c.waitMs) || 500); break;
      }
      case 'render': {
        if (!c.html) throw new Error('render needs html');
        await page.setContent(String(c.html), { waitUntil: 'load', timeout: 30000 });
        await preparePage(page, { revealLazyContent: true, waitMs: 500 }); break;
      }
      case 'analyze': {
        const what = c.what || ['meta', 'styles', 'images'];
        const data = {};
        if (what.includes('meta')) data.meta = await page.evaluate(extractMeta);
        if (what.includes('styles')) data.styles = await page.evaluate(extractStyles);
        if (what.includes('images')) data.images = await page.evaluate(extractImages);
        if (what.includes('links')) data.links = await page.evaluate(extractLinks);
        if (what.includes('forms')) data.forms = await page.evaluate(extractForms);
        if (what.includes('a11y')) {
          const r = await scanAccessibility(page);
          data.a11y = r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, count: v.count, examples: v.examples.slice(0, 5).map((e) => e.target) }));
        }
        await writeJson(path.join(dir, 'data.json'), data);
        res.files.push('data.json'); autoShot = false; break;
      }
      // tabs | tab N | tab new [ADDRESS] | tab close [N] (tabs.mjs)
      case 'tab': case 'tabs': {
        const what = String(c.value ?? '').toLowerCase();
        c.action = 'tab';
        if (!what) { autoShot = false; break; }
        if (what === 'new') {
          if (tabs.list.length >= MAX_TABS) throw new Error(`A session keeps at most ${MAX_TABS} tabs open. Close one first: tab close N`);
          const url = c.url ? String(c.url) : page.url();
          assertAddress(url, ownFolder);
          const t = tabs.adopt(await context.newPage());
          t.opener = page;
          await frontTab(t);
          if (/^(https?|file):/i.test(url)) { await page.goto(url, { waitUntil: 'load', timeout: 45000 }); if (health) await health.noteLoad(page); await preparePage(page, { hide: cfg.hide, revealLazyContent: cfg.prescroll !== false, waitMs: 600 }); }
          tabNotes.push(`the person opened another tab (tab ${t.n}) and went to ${c.url ? 'that address' : 'the same address'}; it has the session's cookies and storage, as a second tab in one browser has`);
          break;
        }
        if (what === 'close') {
          const t = c.tab !== undefined ? tabs.number(c.tab) : tabs.of(page);
          if (!t) throw new Error(`There is no tab ${c.tab}. Open: ${tabs.list.map((x) => x.n).join(', ')}.`);
          if (tabs.list.length === 1) throw new Error('The last tab stays open: a session always looks at one. "goto ADDRESS" takes it somewhere else.');
          const wasFront = t.page === page;
          await tabs.close(t);
          if (wasFront) { const { next } = await frontAfter(t); tabNotes.push(`tab ${t.n} was closed; tab ${next.n} is in front`); }
          else tabNotes.push(`tab ${t.n} was closed`);
          break;
        }
        const t = tabs.number(what);
        if (!t) throw new Error(/^\d+$/.test(what) ? `There is no tab ${what}. Open: ${tabs.list.map((x) => x.n).join(', ')}.` : 'tab takes a number (tab 2), "new" with or without an address, or "close" with or without a number; "tabs" lists them.');
        if (t.page === page) tabNotes.push(`tab ${t.n} is already in front`);
        else { const from = tabs.of(page); await frontTab(t); tabNotes.push(`tab ${t.n} is in front now${from ? `; tab ${from.n} is behind it${realTabs() ? '' : ' and was told that it is hidden'}` : ''}`); }
        await sleep(Number(c.waitMs) || 300); break;
      }
      // clock | clock set TIME | clock forward SPAN | clock sleep SPAN | clock midnight | clock zone ZONE | clock real (clock.mjs)
      case 'clock': {
        if (installed) throw new Error('The clock cannot be set in a session that runs an installed web app yet; start the session without --installed to use it.');
        const what = String(c.value ?? '').toLowerCase(), arg = c.to ?? c.time ?? c.span ?? c.zone;
        const ck = clockNow();
        if (!what) { res.clock = await ck.report(); autoShot = false; break; }
        if (what === 'set') res.clock = await ck.set(arg);
        else if (what === 'forward') res.clock = await ck.forward(arg);
        else if (what === 'sleep') res.clock = await ck.sleep(arg);
        else if (what === 'midnight') res.clock = await ck.midnight();
        else if (what === 'real') res.clock = await ck.real();
        else if (what === 'zone') res.clock = await ck.setZone(arg);
        else throw new Error('clock takes: set TIME, forward SPAN, sleep SPAN, midnight, zone ZONE, real; or nothing (what time the page thinks it is).');
        await sleep(Number(c.waitMs) || 400); break;
      }
      // matrix [DEVICE…]: this page on several devices side by side, and what an older iPhone lacks (matrix.mjs).
      case 'matrix': {
        if (isWindows()) throw new Error('matrix compares emulated devices; the Windows mode has one real screen. Use "device" there to change it.');
        if (cfg.installed) throw new Error('matrix opens the page in a browser tab on each device; in a session started as an installed app, use "device" to see another phone.');
        const url = page.url(), home = cfg.device;
        if (!/^https?:/.test(url)) throw new Error('matrix needs a page that is open (an http or https address).');
        const names = (Array.isArray(c.devices) && c.devices.length ? c.devices.map(String) : MATRIX_DEFAULT).slice(0, 8);
        for (const n of names) resolveDevice('linux', n);   // an unknown name stops the step before anything changes
        const cells = [];
        let old = null;
        try {
          for (const n of names) {
            await openContext(n, url);
            const notThere = live ? await live.apply({ keep: true }) : [];
            await hideShownSecrets();
            const file = `matrix/${String(cells.length + 1).padStart(2, '0')}-${n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.jpg`;
            await fs.mkdir(path.join(dir, 'matrix'), { recursive: true });
            await shot(dir, file);
            const st = await page.evaluate(pageState);
            const lay = cfg.layout === false ? null : await checkLayout(page, { touch: touchDevice, byKind: true }).catch(() => null);
            const words = lay ? lay.byKind : {};
            const size = page.viewportSize();   // the device's own window (a page wider than it makes the browser report more)
            cells.push({ device: n, role: roleOf(n), window: size ? [size.width, size.height] : st.layoutViewport, picture: file, pageHeight: st.pageHeight, overflow: st.pageWidth > st.clientWidth + 2 ? st.pageWidth - st.clientWidth : 0,
              ...(lay ? { layout: lay.line, found: lay.found, counts: lay.counts, words, first: lay.issues.slice(0, 3).map((e) => e.words) } : {}), ...(notThere && notThere.length ? { notThere } : {}) });
            res.files.push(file);
            if (!old && /iphone|ipad/i.test(n) && c.ios !== 0 && c.ios !== '0') old = await olderIos(page, sheetText, { ios: c.ios ?? 15 }).catch((e) => ({ line: `the older-iOS list could not be made: ${String(e.message || e).split('\n')[0]}`, uses: [] }));
          }
        } finally {
          await openContext(home, url);
          if (live) await live.apply();
        }
        // One picture with all of them, at their true relative sizes.
        const tp = await toolPage();
        try {
          const withData = await Promise.all(cells.map(async (cell) => ({ ...cell, data: (await fs.readFile(path.join(dir, cell.picture))).toString('base64') })));
          await tp.setContent(sheetHtml(withData), { waitUntil: 'load' });
          const box = await tp.locator('#sheet').boundingBox();
          await tp.setViewportSize({ width: Math.ceil(box.width), height: Math.ceil(box.height) });
          await tp.locator('#sheet').screenshot({ path: path.join(dir, 'matrix.jpg'), type: 'jpeg', quality: 78 });
          res.files.unshift('matrix.jpg');
        } finally { await tp.close().catch(() => {}); }
        const diff = differences(cells);
        res.matrix = { line: `${cells.length} devices side by side in matrix.jpg: ${cells.map((x) => `${x.device} ${x.window[0]}x${x.window[1]}`).join(', ')}`, devices: cells, differences: diff.length ? diff : ['the layout check found the same on every device'],
          ...(old ? { olderIos: old } : {}), back: `the session is back on ${home}, at the same address (the page was loaded again: what was typed into it or scrolled is gone)`,
          note: 'Each picture is the first screenful on that device, emulated in this browser: the sizes, pixel ratio, touch and the name the browser gives are the device\'s; the engine is not (docs/matrix.md).' };
        autoShot = false; res.device = cfg.device; break;
      }
      // compat [ios=16]: what this page uses that Safari on an older iPhone lacks.
      case 'compat': {
        res.compat = await olderIos(page, sheetText, { ios: c.ios ?? c.value ?? 15 });
        autoShot = false; break;
      }
      case 'device': {
        const url = page.url();
        if (isWindows()) {
          // A different PC: Windows' screen and scale are changed and Edge starts again (what a page had typed
          // into it is gone, as after closing the browser).
          await openWindows(url, { device: String(c.name || 'desktop') });
          if (live) await live.apply();
          res.restarted = `${pc.browser.name} was closed and started again on the new screen settings (same profile)`;
        } else await openContext(String(c.name || (android ? 'phone' : 'desktop')), url);
        if (android) res.restarted = 'the phone got another screen, so Chrome was started afresh and the page loaded again (cookies and storage kept)';
        // The connection, the colours and the rest hold across a change of device; what cannot hold there is said.
        const dropped = live ? await live.apply() : [];
        if (dropped && dropped.length) res.live = { said: dropped.map((d) => `${d}; it is no longer in force`), now: live.now() };
        res.device = cfg.device; break;
      }
      case 'theme': case 'contrast': {
        needPc(c.action);
        const name = resolveTheme(c.name ?? (c.action === 'contrast' ? 'on' : 'light'));
        await openWindows(page.url(), { theme: name });
        if (live) await live.apply();
        res.theme = pc.environment().theme;
        res.restarted = `${pc.browser.name} was closed and started again with the new Windows theme (same profile)`;
        break;
      }
      case 'restart': {
        needPc('restart');
        // Edge closed and opened again on the page the session started on (here=1: this page). Saved data is
        // kept, as when a person closes and reopens their browser; new=1 starts from an empty profile instead,
        // like a different computer.
        await openWindows(assertAddress(c.here ? page.url() : (c.url || startUrl || page.url()), ownFolder), { newProfile: !!c.new });
        if (live) await live.apply();
        res.restarted = `${pc.browser.name} was closed and started again with ${c.new ? 'a new, empty profile (like a different computer)' : 'the same profile (saved data kept)'}`;
        break;
      }
      case 'browserzoom': {
        needPc('browserzoom');
        res.browserZoom = await setBrowserZoom(c.percent ?? c.value ?? 100);
        break;
      }
      case 'window': {
        needPc('window');
        if (!cdp && pc.standIn) throw new Error('window needs a real Windows machine for this browser (this run is a stand-in).');
        res.window = await setWindow(c.size ?? c.name);
        break;
      }
      case 'keys': {
        needPc('keys');
        const chord = String(c.keys || c.key || '').toLowerCase().replace(/\s+/g, '');
        if (KEYS_NOT_SENT.includes(chord)) throw new Error(`"${chord}" is not sent: it would close or leave the window this session is looking at.`);
        await pc.keys(chord);
        await sleep(Number(c.waitMs) || 900);
        // The effect is often in Edge itself (print preview, find bar, zoom bubble), which only the screen shows.
        await pc.screenshot(path.join(dir, 'screen.jpg'));
        res.files.push('screen.jpg');
        res.sentTo = `Windows, as real key presses to the ${pc.browser.name} window`;
        break;
      }
      case 'screen': {
        needPc('screen');
        await pc.screenshot(path.join(dir, 'screen.jpg'), Number(c.quality) || 88);
        res.files.push('screen.jpg'); autoShot = false; break;
      }
      case 'print': await doPrint(c, dir, res); autoShot = false; break;
      case 'wait': if (c.selector) await page.waitForSelector(c.selector, { timeout: Number(c.ms) || 10000 }); else await sleep(Number(c.ms) || 1000); break;
      case 'download': await doDownload(c, res); break;
      case 'save': await doDownload({ ...c, url: page.url(), shown: true }, res); break;
      case 'health': {
        // The page as it is now (an open menu or dialog included) is scanned again. In a session that was not
        // started with --health this also switches it on, from here.
        if (!health) {
          startHealth();
          health.watch(context);
          healthSeen.reported = health.mark();
          res.healthOn = 'page health is on from this step: errors are counted from now on (what went wrong before was not watched); the load is the browser\'s own record for the page that is open';
        }
        scanNow = true; break;
      }
      case 'upload': {
        const files = await readUploads(c.files ?? c.file, readSentFile);
        const held = askedChooser && askedChooser.url === page.url() ? askedChooser.fc : null;
        res.upload = await putFiles({ page, loc: locatorFor(c), chooser: held, files, drop: !!c.drop && c.drop !== '0' && c.drop !== 'false', asked: async () => { if (!askedChooser) await chooserAgain(); return askedChooser ? askedChooser.fc : null; }, forget: () => { askedChooser = null; } });
        askedChooser = null; filePutIn = true;
        await sleep(Number(c.waitMs) || 700); break;
      }
      // location allow|deny|ask | location LAT,LON | notifications allow|deny|ask | share done|cancel (prompts.mjs)
      case 'location': case 'notifications': case 'share': {
        const pr = usePrompts(true);
        if (!pr) throw new Error(isWindows() ? `${c.action} is not available in the Windows mode yet (docs/prompts.md).` : `${c.action}: prompts are switched off for this session ("prompts": false).`);
        await pr.install(context);
        promptsNow = true;
        const value = c.value === undefined ? undefined : String(c.value);
        if (c.action === 'share') {
          if (value !== undefined) res.promptSaid = [await pr.answerShare(context.pages(), value.toLowerCase())];
        } else if (value !== undefined || c.accuracy !== undefined) {
          const place = c.action === 'location' && value !== undefined ? readPlace(value) : null;
          res.promptSaid = c.action === 'location' ? pr.setLocation(place ? { place, accuracy: c.accuracy } : { answer: value === undefined ? undefined : value.toLowerCase(), accuracy: c.accuracy }) : pr.setNotifications(value.toLowerCase());
          await pr.push(context.pages());
        }
        await sleep(Number(c.waitMs) || 400); break;
      }
      case 'camera': {
        // camera FILE [FILE] | camera barcode DIGITS | camera allow|deny|ask|none|busy, each with ways to hold it
        // (blurred, dim, glare, tilted, curved, damaged, moving, far). With nothing: what the camera is doing now.
        if (c.files !== undefined || c.file !== undefined || c.barcode !== undefined || c.look !== undefined || c.answer !== undefined || !camera) {
          const before = camera ? camera.state : null;
          const said = await useCamera({ files: c.files ?? c.file, barcode: c.barcode, look: c.look, answer: c.answer });
          await camera.install(context);
          await camera.push(context.pages());
          const bad = camera.unreadable();
          if (bad) {
            // What was given cannot be shown in this browser: back to what the camera showed, and say so.
            camera.state = { ...(before || { ...camera.state, sources: [] }), v: camera.state.v + 1 };
            setCondition('camera', setting(camera.stamp(), EMULATED));
            await camera.push(context.pages());
            camera.unreadable();
            await sleep(300);
            throw new Error(bad);
          }
          if (said.length) res.cameraSaid = said;
          await sleep(Number(c.waitMs) || 400);   // a few frames, so that the page has seen the change before the picture
        }
        cameraNow = true; break;
      }
      case 'evaluate': res.value = await (android ? android.whileFree(page.evaluate(c.script), 'The script') : page.evaluate(c.script)); break;
      case 'signin': await signIn(c, res); break;
      case 'save-signin': await saveSignin(c, res); autoShot = false; break;
      case 'invalid': throw new Error(`The command could not be read: ${c.parseError || 'not valid JSON'}`);
      case 'end': autoShot = false; break;
      default: throw new Error(`Unknown action "${c.action}"`);
    }
  } catch (e) {
    res.ok = false;
    res.error = String(e.message || e).split('\n')[0];
    // The tab closed under the step (its own "Close" button, a window that closes itself when it is done): for a
    // person the tap worked and the tab is gone. Some browsers end the click with "the page has been closed" then.
    // Which tab is in front now is said with the tabs.
    if (page && page.isClosed() && GESTURES.has(c.action) && /has been closed|Target closed/i.test(res.error)) { res.ok = true; delete res.error; }
    // A step that waited for words nobody can see on the page: say that, not which timer ran out.
    const named = c.after && c.action === 'watch' ? c.after : c;
    if (/Timeout \d+ms exceeded/.test(res.error) && named.text && named.ref === undefined && !named.selector && page && !(await locatorFor(named).count().catch(() => 1))) res.error = notFound(named);
    // With the connection cut, a page that cannot be opened is the expected thing: say so in words.
    if (live?.now().network === 'offline' && ['goto', 'open', 'back', 'forward'].includes(c.action)) res.error = `The connection is cut (network offline), so the page could not be loaded; the browser shows its own "no connection" page. (${res.error.slice(0, 160)})`;
  }
  mark('the step itself');
  if (android && await behindTheQuestion(c, dir, res, autoShot).catch(() => false)) {
    res.device = cfg.device; res.ms = Date.now() - t0; stepUntil = null;
    if (between) between.pause(false);
    await writeJson(path.join(dir, 'result.json'), res);
    return res;
  }
  if (!res.ok) delete res.tapped;   // it was found, and then not touched
  if (res.ok && stepUntil) await waitUntil(stepUntil.until, stepUntil.before, res).catch((e) => { res.untilError = String(e.message || e).split('\n')[0]; });
  stepUntil = null;
  try {
    // The step itself may have led there (a link, a redirect, a frame): nothing from such a page is returned.
    await leaveMachineFiles();
  } catch (e) {
    res.ok = false; res.error = String(e.message || e).split('\n')[0]; res.files = []; autoShot = false;
    for (const k of ['elements', 'text', 'value', 'html', 'watch', 'motion', 'frameFiles', 'upload']) delete res[k];
    downloads.discard();
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    await fs.mkdir(dir, { recursive: true }).catch(() => {});
  }
  await settleTabs(c, res, t0).catch((e) => { res.tabsError = String(e.message || e).split('\n')[0]; });
  try {
    if (pc && c.action !== 'print' && res.ok) {
      // The page asked to print (a "Print" button): make the pages it would have sent to the printer.
      const asked = await page.evaluate(() => { const n = window.__bridgePrintAsked || 0; window.__bridgePrintAsked = 0; return n; }).catch(() => 0);
      if (asked) {
        res.printRequested = 'the page called window.print(); instead of opening the print dialog (which would stop the page), the printed pages were made and are attached';
        await doPrint({}, dir, res).catch((e) => { res.printError = String(e.message || e).split('\n')[0]; });
      }
    }
    if (installed && !appSaid && res.ok) await appFacts(res).catch(() => {});
    mark('waiting and facts');
    await settleKeyboard(c, res).catch((e) => { res.keyboardError = String(e.message || e).split('\n')[0]; });
    await settlePrompts(c, res).catch((e) => { res.promptsError = String(e.message || e).split('\n')[0]; });
    if (pinched) {   // a page that a pinch enlarged stays so until it is pinched back or a new page loads: in the stamp
      const z = await page.evaluate(() => (window.visualViewport ? visualViewport.scale : 1)).catch(() => 1);
      pinched = Math.abs(z - 1) > 0.01;
      setCondition('pinch', pinched ? setting(Math.round(z * 100), EMULATED) : null);
    }
    mark('the keyboard');
    if (autoShot) { await hideShownSecrets(); await autoPicture(dir, res, c); }
    mark('the picture');
    if (between) { between.pause(false); await reportBetween(c, dir, res).catch((e) => { res.betweenError = String(e.message || e).split('\n')[0]; }); }
    mark('what happened between steps');
    await measure();
    mark('the layout check and the page description');
    Object.assign(res, windowOf(await page.evaluate(pageState)));
    const vp = await viewport();
    res.viewport = [vp.width, vp.height];
    // Overflow is measured against the width the page can use (the window minus a scrollbar that takes up space).
    if (res.pageWidth > res.clientWidth + 2) res.horizontalOverflow = res.pageWidth - res.clientWidth;
    res.conditions = conditionsNow(res);
    if (android) {
      res.pageAt = await android.corner(page);
      const read = android.reader?.line(); if (read) res.reader = { line: read };
      if (android.laps.length) { res.startedIn = android.laps.join(', '); android.laps = []; }
    }
    if (res.contentType && !/^(text\/html|application\/xhtml\+xml)$/i.test(res.contentType) && /^https?:/i.test(res.url || '')) res.shows = { type: res.contentType, note: 'the browser shows this file in the window instead of downloading it; "save" returns the file itself' };
    for (const k of ['pixelRatio', 'forcedColors', 'dark', 'contentType']) delete res[k];
    if (!res.scrollbarWidth) delete res.scrollbarWidth;
  } catch (e) { res.stateError = String(e.message || e).split('\n')[0]; }
  try {
    const hits = [...exposed, ...await secretsOnShow()];
    if (hits.length) await withhold(dir, res, hits);
  } catch (e) {
    // If it can't be checked, nothing with pixels is published.
    if (secrets.used.size) await withhold(dir, res, [{ name: [...secrets.used].join('/'), where: 'a page that could not be checked' }]).catch(() => {});
  }
  if (pc) {
    const env = pc.environment();
    if (env.approximations.length) res.approximations = [...env.approximations, ...(res.approximations || [])];
  }
  if (blocked.length) res.blockedWrites = blocked.length;
  // A file was put into the page and the page then tried to send something: say plainly that it went nowhere.
  if (filePutIn && blocked.length > blockedBefore) {
    const tried = blocked.slice(blockedBefore);
    const to = [...new Set(tried.map((b) => { try { return new URL(b.url).host; } catch { return '?'; } }))].slice(0, 5);
    res.notSent = { requests: tried.length, to, note: `the page tried to send ${tried.length === 1 ? 'a request' : `${tried.length} requests`} (${[...new Set(tried.map((b) => b.method))].join(', ')} to ${to.join(', ')}) and ${tried.length === 1 ? 'it was' : 'they were'} blocked, as in every session unless it is started otherwise: a file put into the page has not left the browser. A session started with --allow-writes really sends, to the site and its owner.` };
  }
  await lookAtLayout(c, res).catch((e) => { res.layoutError = String(e.message || e).split('\n')[0]; });
  // The camera: said with every `camera` step, and with any step in which the page did something with it.
  if (camera && !android) {
    const cam = await camera.report(context.pages()).catch(() => null);
    if (cam && (cameraNow || cam.did || cam.waiting)) res.camera = cam;
  }
  if (health) await pageHealth(c, dir, res, scanNow).catch((e) => { res.healthError = String(e.message || e).split('\n')[0]; });
  // Once signed in, the browser holds cookie values and stored tokens that would let someone else in: none of
  // them may appear in a text result (a script reading document.cookie, a listed request header...).
  if (secrets.used.size || restoredSignin?.restored) {
    try {
      const st = await context.storageState();
      for (const k of st.cookies) if (k.value && k.value.length >= 8) secrets.session.add(k.value);
      for (const o of st.origins) for (const kv of o.localStorage || []) if (typeof kv.value === 'string' && kv.value.length >= 20 && kv.value.length < 5000) secrets.session.add(kv.value);
    } catch {}
  }
  if (restoredSignin && !restoredSignin.told) { res.savedSignin = { ...restoredSignin }; restoredSignin.told = true; }
  // Last net: every text file of this step is searched for secret values before it can be published, and a PDF
  // that holds one in readable form is not published at all.
  if (secrets.values.size || secrets.session.size) {
    await scrubTextFiles(dir).catch(() => {});
    const tainted = [];
    for (const f of (res.files || []).filter((x) => /\.pdf$/i.test(x))) {
      const raw = await fs.readFile(path.join(dir, f), 'latin1').catch(() => '');
      if (secrets.scrub(raw) !== raw) tainted.push(f);
    }
    if (tainted.length) await dropPdfs(dir, res, 'it holds a secret or sign-in data in readable form', tainted);
  }
  await returnDownloads(c, dir, res);
  await chooserAgain(c.action !== 'upload');
  if (askedChooser && !askedChooser.told && c.action !== 'upload') {
    askedChooser.told = true;
    res.fileChooser = { multiple: askedChooser.fc.isMultiple(), note: 'the page opened a file chooser and is waiting for a file (no dialog is shown on the machine); answer it with: upload <file>' };
  }
  res.device = cfg.device;
  res.ms = Date.now() - t0;
  mark('the rest (page health, checks for secrets)');
  // A step that took long says where the time went, so that a slow page can be told from a slow tool.
  if (res.ms >= 8000) res.timeWent = marks.filter(([, ms]) => ms >= 1000).map(([name, ms]) => `${name}: ${(ms / 1000).toFixed(1)} s`).join('; ');
  const load = os.loadavg()[0], cores = os.cpus().length, spare = os.freemem() / 2 ** 30;
  if (res.ms >= 8000 && (load > cores * 1.5 || spare < 0.7)) res.timeWent += `; the machine was busy: ${load.toFixed(1)} programs wanting its ${cores} processors, ${spare.toFixed(1)} GB of memory free`;
  if (res.timeWent && res.app?.relaunched?.laps) res.timeWent += ` (${res.app.relaunched.laps.join(', ')})`;
  await writeJson(path.join(dir, 'result.json'), res);
  return secrets.used.size || secrets.session.size ? JSON.parse(secrets.scrub(JSON.stringify(res))) : res;
}

// Page health for one step (health.mjs): what went wrong since the previous step, the load when the step brought a
// new page, and the accessibility scan of the page (made again when its address changes, or when "health" asks).
// The result carries the numbers and the first few of each; health.json beside it carries all of them.
async function pageHealth(c, dir, res, scanNow) {
  // Signed in with public results: numbers, kinds and places, but no text taken from the page or its messages.
  const describeOnly = signedIn() && !privateResults();
  // Everything since the last report: what happened between two steps belongs to the later one.
  const full = health.since(healthSeen.reported, { describeOnly });
  healthSeen.reported = health.mark();
  full.since = healthSeen.reports++ ? 'the previous step' : res.healthOn ? 'this step' : 'the session started';
  const all = health.since(0, { describeOnly }).counts;
  if (Object.keys(all).some((k) => all[k] !== full.counts[k])) full.session = all;
  const t = await health.load(page, healthSeen.origin);
  const changed = !t.error && (t.fresh || t.address !== healthSeen.address);
  if (!t.error) {
    if (t.fresh) {
      const { origin: _o, fresh: _f, html: _h, address, ...load } = t;
      full.load = { address: describeOnly ? address.split('?')[0] : address, ...load, note: LOAD_NOTE };
    }
    if (t.html && /^(https?|file):/i.test(t.address) && (scanNow || changed || (!healthSeen.scan && !healthSeen.scanError))) {
      healthSeen.scanStep = c.seq; healthSeen.scan = null; healthSeen.scanError = null;
      try { healthSeen.scan = await scanAccessibility(page); } catch (e) { healthSeen.scanError = String(e.message || e).split('\n')[0]; }
    } else if (!t.html || changed) { healthSeen.scan = null; healthSeen.scanError = t.html ? 'this kind of page is not scanned' : 'the window shows a file, not a page'; healthSeen.scanStep = c.seq; }
    healthSeen.origin = t.origin; healthSeen.address = t.address;
  }
  const when = healthSeen.scanStep === c.seq ? 'this step' : `step ${healthSeen.scanStep}: the page's address has not changed since ("health" scans the page again as it is now)`;
  if (healthSeen.scan) {
    // The rules are spelled out with the step that scanned; later steps on the same page repeat only the numbers.
    const { rules, moreRules, note, ...numbers } = accessibilityInShort(healthSeen.scan, { texts: !describeOnly });
    full.accessibility = healthSeen.scanStep === c.seq ? { ...numbers, rules, ...(moreRules ? { moreRules } : {}), note, scanned: when } : { ...numbers, scanned: when };
  }
  else if (healthSeen.scanError) full.accessibility = { error: healthSeen.scanError, scanned: when };
  if (describeOnly) full.withheld = WITHHELD_NOTE; else delete full.withheld;
  if (!full.dropped) delete full.dropped;
  full.line = [`${errorsLine(full.counts, full.notCounted)} since ${full.since}`, loadLine(full.load), accessibilityLine(full.accessibility)].filter(Boolean).join('; ');
  res.health = { ...healthInShort(full), file: 'health.json' };
  const scan = healthSeen.scan && (describeOnly ? { ...healthSeen.scan, violations: healthSeen.scan.violations.map(({ examples: _e, ...v }) => v) } : healthSeen.scan);
  await writeJson(path.join(dir, 'health.json'), { step: c.seq, url: res.url, conditions: res.conditions?.line, ...full, ...(scan && healthSeen.scanStep === c.seq ? { accessibilityScan: scan } : {}) });
  res.files.push('health.json');
}

async function scrubTextFiles(d) {
  for (const e of await fs.readdir(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { await scrubTextFiles(p); continue; }
    if (!/\.(json|md|txt|html?|csv|svg|xml|log)$/i.test(e.name)) continue;
    const text = await fs.readFile(p, 'utf8');
    const clean = secrets.scrub(text);
    if (clean !== text) await fs.writeFile(p, clean);
  }
}

// A batch is several actions sent in one command: one round trip instead of several.
// Stops at the first failure unless {"continueOnError": true}, since later steps usually depend on earlier ones.
async function executeBatch(c) {
  const dir = outDirFor(c.seq);
  await fs.mkdir(dir, { recursive: true });
  const results = [];
  for (const [k, sub] of c.actions.entries()) {
    const r = await execute({ ...sub, seq: `${c.seq}.${k + 1}` }, path.join(dir, String(k + 1)));
    results.push(r);
    if (!r.ok && !c.continueOnError) break;
  }
  const res = { seq: c.seq, action: 'batch', ok: results.every((r) => r.ok), steps: results.length, of: c.actions.length, results };
  await writeJson(path.join(dir, 'result.json'), res);
  return res;
}

// ---------------------------------------------------------------------------- channels
// How commands reach this machine and results leave it. Two channels do the same job:
//   git    the repository's own branches (bs-<id>-cmd, bs-<id>-out). Works everywhere, but public and slow.
//   relay  the private relay (relay/, engine/channel.mjs): nothing about the session is written to the repository,
//          its branches or this run's log, and a command arrives the moment it is sent.
// The client chooses; this machine never switches on its own (a private session must not turn public by itself).
const PRIVATE = cfg.channel === 'relay';
setChannel(PRIVATE ? 'relay' : cfg.channel === 'git-fallback' ? 'fallback' : 'git');
// What this run's public log may hold. On the private channel: only that a step happened, never what it was.
const say = (line) => process.stdout.write(line + '\n');

async function remoteSha(branch) {
  try {
    const { stdout } = await git(['ls-remote', 'origin', `refs/heads/${branch}`]);
    return stdout.split('\t')[0].trim() || null;
  } catch { return null; }
}
async function publish(message, status) {
  await writeJson(path.join(OUT_WT, 'status.json'), status);
  await git(['add', '-A', '.'], OUT_WT);
  await git(['commit', '-q', '-m', message], OUT_WT).catch(() => {});
  for (let i = 0; i < 3; i++) {
    try { await git(['push', '-q', 'origin', `HEAD:refs/heads/${OUT_BRANCH}`], OUT_WT); return; }
    catch (e) { if (i === 2) throw e; await sleep(1000); }
  }
}

function gitChannel() {
  let lastSha = null;
  return {
    name: 'git',
    async open() {
      await fs.rm(OUT_WT, { recursive: true, force: true });
      await git(['worktree', 'add', '--detach', OUT_WT]);
      await git(['checkout', '-q', '--orphan', OUT_BRANCH], OUT_WT);
      await git(['rm', '-rfq', '.'], OUT_WT).catch(() => {});
      await git(['clean', '-fdxq'], OUT_WT);
      outDirFor = (seq) => path.join(OUT_WT, 'out', String(seq).padStart(4, '0'));
      try {
        await git(['fetch', '-q', 'origin', `+refs/heads/${CMD_BRANCH}:refs/bridge/${CMD_BRANCH}`]);
        const { stdout } = await git(['show', `refs/bridge/${CMD_BRANCH}:brief.md`]);
        await fs.writeFile(path.join(OUT_WT, 'brief.md'), stdout);
      } catch { /* no brief supplied (client used --no-brief) */ }
    },
    readSent: (file) => execFileP('git', ['show', `refs/bridge/${CMD_BRANCH}:${file}`], { cwd: REPO_DIR, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }).then((r) => r.stdout),
    status: (message, status) => publish(message, status),
    // Commands not yet carried out, oldest first (none if nothing new arrived within one poll).
    async commands(done, idleMs) {
      const sha = await remoteSha(CMD_BRANCH);
      if (!sha || sha === lastSha) { await sleep(idleMs > 120000 ? POLL_MS * 2 : POLL_MS); return []; }
      lastSha = sha;
      await git(['fetch', '-q', 'origin', `+refs/heads/${CMD_BRANCH}:refs/bridge/${CMD_BRANCH}`]);
      const { stdout } = await git(['ls-tree', '--name-only', `refs/bridge/${CMD_BRANCH}`, 'cmd/']).catch(() => ({ stdout: '' }));
      const seqs = stdout.split('\n').map((f) => f.match(/cmd\/(\d+)\.json$/)).filter(Boolean).map((m) => Number(m[1])).filter((n) => !done.has(n)).sort((a, b) => a - b);
      const out = [];
      for (const seq of seqs) {
        let cmd;
        try { cmd = JSON.parse((await git(['show', `refs/bridge/${CMD_BRANCH}:cmd/${String(seq).padStart(4, '0')}.json`])).stdout); }
        catch (e) { cmd = { action: 'invalid', parseError: String(e.message) }; }
        out.push({ ...cmd, seq });
      }
      return out;
    },
    result: (res, status) => publish(`seq ${res.seq}: ${res.action}`, status),
    log: (seq, res) => say(`seq ${seq} ${res.action} ${res.ok ? 'ok' : 'error: ' + (res.error || 'a step failed')}`),
    close: async () => {},
  };
}

// The files a result names, as [{ name, data }] read from its folder (a batch's steps sit in numbered folders).
async function resultFiles(res, dir, withFrames) {
  const names = [...(res.files || []), ...(withFrames ? res.frameFiles || [] : [])];
  for (const sub of res.results || []) {
    const k = String(sub.seq).split('.').pop();
    names.push(...[...(sub.files || []), ...(withFrames ? sub.frameFiles || [] : [])].map((f) => `${k}/${f}`));
  }
  const out = [];
  for (const name of [...new Set(names)]) {
    const data = await fs.readFile(path.join(dir, name)).catch(() => null);
    if (data) out.push({ name, data });
  }
  return out;
}

// Where machines of one kind wait to be claimed: the same name on both ends, never anything about a session.
export const poolName = (c) => `pool|${c.os === 'windows' ? `windows-${c.windows === '10' ? '10' : '11'}` : c.os === 'ios' ? `ios-${c.ios || 'newest'}` : c.os === 'mac' ? `mac-${c.mac || 'newest'}` : c.os === 'android' ? 'android' : 'linux'}|${c.os === 'windows' ? (c.browser === 'firefox' ? 'firefox' : 'edge') : c.os === 'ios' || c.os === 'mac' ? 'safari' : c.browser || 'chromium'}`;
let sessionId = ID;

// A key for this session only (docs/relay.md, "A key per session"): the machine's public half and a sealed note
// for the client go on the branch bs-<id>-key, the one thing a session-key session writes to the repository.
// Nothing in it is secret, and nothing in it says what the session is for.
const KEY_BRANCH = `bs-${ID}-key`;
async function publishOffer(offer) {
  const file = path.join(os.tmpdir(), `bridge-offer-${process.pid}.json`), index = `${file}.index`;
  await fs.writeFile(file, JSON.stringify(offer));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: index };
    const out = async (args) => (await execFileP('git', args, { cwd: REPO_DIR, env })).stdout.trim();
    const blob = await out(['hash-object', '-w', file]);
    await out(['update-index', '--add', '--cacheinfo', `100644,${blob},offer.json`]);
    const commit = await out(['commit-tree', await out(['write-tree']), '-m', 'a key for this session (public halves only)']);
    for (let i = 0; ; i++) {
      try { await git(['push', '-q', '--force', 'origin', `${commit}:refs/heads/${KEY_BRANCH}`]); break; }
      catch (e) { if (i === 2) throw e; await sleep(1000); }
    }
  } finally { await fs.rm(file, { force: true }); await fs.rm(index, { force: true }); }
}
const withdrawOffer = () => git(['push', '-q', 'origin', `:refs/heads/${KEY_BRANCH}`]).catch(() => {});

function relayChannel() {
  let link, serving = null, keyed = false, sayServed = false;
  // A session with a key of its own is over: the relay refuses its pass and forgets what it held, and the note
  // on the branch goes. The key dies with this process.
  const endKeyed = async () => { clearInterval(serving); await link.shut(); await withdrawOffer(); };
  const dir = path.join(os.tmpdir(), `bridge-private-${process.pid}`);
  const sent = new Map();          // seq -> the command it answered (to send a lost result again)
  let lastStatus = null, sentFiles = new Map();
  const sendResult = async (seq) => {
    const { res, frames } = sent.get(seq);
    await link.send({ t: 'result', seq, result: res, status: lastStatus }, await resultFiles(res, outDirFor(seq), frames));
  };
  return {
    name: 'relay',
    async open() {
      if (!process.env.BRIDGE_RELAY) throw Object.assign(new Error('no relay'), { public: 'This repository has no BRIDGE_RELAY secret, so this machine cannot join a private session (docs/relay.md).' });
      try {
        link = new RelayLink({ ...parseRelay(process.env.BRIDGE_RELAY), id: ID, me: 'machine' });
        await link.retrying(() => link.health());
      } catch (e) { throw Object.assign(e, { public: `The private relay could not be used from this machine: ${e instanceof RelayError ? e.message : 'the BRIDGE_RELAY secret is not a relay address and key'}` }); }
      await fs.rm(dir, { recursive: true, force: true });
      await fs.mkdir(dir, { recursive: true });
      outDirFor = (seq) => path.join(dir, String(seq).padStart(4, '0'));
      if (cfg.key) {
        // The client holds no relay key (an AI chat, say): agree on a key for this one session, and hand the
        // client a pass the relay takes for this session only, while this machine serves it.
        try {
          const made = sessionOffer(parseRelay(process.env.BRIDGE_RELAY), ID, cfg.key);
          link = made.link; keyed = true;
          await link.retrying(() => link.serve());
          serving = setInterval(() => link.serve().catch(() => {}), 20000);
          serving.unref?.();
          await publishOffer(made.offer);
        } catch (e) { throw Object.assign(e, { public: `A key for this session could not be agreed: ${e instanceof RelayError ? e.message : 'the note for the client could not be published (the run needs to be able to push a branch)'}` }); }
        delete cfg.key;
        setChannel('relay-session');
        say('agreed a key for this session; waiting for the client at the private relay');
      }
      if (cfg.warm && !keyed) {
        // A machine started ahead of need: it waits at a meeting point for its kind until a client claims it,
        // and from then on is that client's session like any other. Unclaimed, it stops by itself.
        const pool = new RelayLink({ ...parseRelay(process.env.BRIDGE_RELAY), id: poolName(cfg), me: 'machine' });
        const minutes = Math.min(Math.max(Number(cfg.warmMinutes) || 10, 1), 20);
        say(`warm and waiting to be claimed (for up to ${minutes} minutes)`);
        let claim = null;
        for (const until = Date.now() + minutes * 60000; !claim && Date.now() < until;) {
          try { claim = (await pool.receive(25, { take: true })).find((m) => m.header.t === 'claim' && /^[A-Za-z0-9._-]{1,60}$/.test(m.header.id || '')); }
          catch { await sleep(3000); }
        }
        if (!claim) { say('nobody needed this machine; stopping'); process.exit(0); }
        sessionId = claim.header.id;
        link = new RelayLink({ ...parseRelay(process.env.BRIDGE_RELAY), id: sessionId, me: 'machine' });
        say('claimed by a client');
      }
      if (!keyed) say('connected to the private relay; waiting for the client');
      await link.send({ t: 'hello', run: ID });
      // The client sends what to open (address, options, files) here, not through anything public.
      for (const until = Date.now() + 240000; Date.now() < until;) {
        const start = (await link.receive(25)).find((m) => m.header.t === 'start');
        if (start) {
          const { os: _os, windows: _w, channel: _c, ...wanted } = start.header.config || {};
          Object.assign(cfg, wanted);
          sentFiles = new Map(start.files.map((f) => [f.name, f.data]));
          if (keyed) withdrawOffer();     // the client has it; nobody else has a use for it
          return;
        }
        if (link.restarted) { link.restarted = false; if (keyed) await link.serve().catch(() => {}); await link.send({ t: 'hello', run: ID }); }
      }
      if (keyed) await endKeyed();
      throw Object.assign(new Error('no client'), { public: 'No client told this machine what to open within four minutes.' });
    },
    readSent: async (file) => { if (!sentFiles.has(file)) throw new Error(`${file} was not sent with the session.`); return sentFiles.get(file); },
    async status(message, status) { lastStatus = status; if (link) await link.send({ t: 'status', status }); },
    async commands(done) {
      const out = [];
      // A relay that lost its memory no longer knows that this session is served, and the client's pass is
      // refused until it is told again. Signs of that: a poll that failed, or one that came back empty early.
      if (keyed && sayServed) { try { await link.serve(); sayServed = false; } catch {} }
      const asked = Date.now();
      let arrived;
      try { arrived = await link.receive(25); } catch (e) { sayServed = true; throw e; }
      if (keyed && !arrived.length && Date.now() - asked < 20000) { sayServed = false; await link.serve().catch(() => { sayServed = true; }); }
      for (const m of arrived) {
        const h = m.header;
        if (h.t === 'cmd' && Number.isInteger(h.seq)) {
          if (sent.has(h.seq)) await sendResult(h.seq);                 // asked again: the answer was lost on the way
          else if (!done.has(h.seq)) {
            for (const f of m.files || []) sentFiles.set(f.name, f.data);   // files to put into the page (up/<step>/<name>)
            out.push({ ...(h.cmd || { action: 'invalid' }), seq: h.seq, wantFrames: !!h.frames });
          }
        } else if (h.t === 'status?') await link.send({ t: 'status', status: lastStatus });
        else if (h.t === 'start' && sent.has(0)) await sendResult(0);     // the client started twice: answer again
      }
      if (link.restarted) {
        // The relay lost its memory: say again where things stand, and send the newest result again.
        link.restarted = false;
        if (keyed) await link.serve().catch(() => {});      // and that this session's pass is welcome again
        await link.send({ t: 'status', status: lastStatus });
        if (sent.size) await sendResult(Math.max(...sent.keys()));
      }
      return out.sort((a, b) => a.seq - b.seq);
    },
    async result(res, status, cmd) {
      lastStatus = status;
      sent.set(res.seq, { res, frames: !!(cmd && cmd.wantFrames) });
      await sendResult(res.seq);
    },
    log: (seq, res) => say(`step ${seq} ${res.ok ? 'done' : 'did not succeed'}`),
    async close() {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      if (!keyed) return;
      // The client reads the last result and says so ("bye"); then, or after fifteen seconds without a word, the
      // session is closed at the relay.
      for (const until = Date.now() + 15000; Date.now() < until;) {
        try { if ((await link.receive(Math.max(1, Math.ceil((until - Date.now()) / 1000)))).some((m) => m.header.t === 'bye')) break; }
        catch { break; }
      }
      await endKeyed();
    },
  };
}

let channel = null;
const oneLine = (e) => String((e && e.message) || e).split('\n')[0];

async function main() {
  // Said on the same stream as the masking lines, so it can never overtake them.
  if (!/^[A-Za-z0-9._-]{1,60}$/.test(ID)) { say('SESSION_ID invalid'); process.exitCode = 1; return; }
  if (PRIVATE) {
    // Nothing but the lines above reaches the public log: not what a library prints, not an error's text.
    for (const k of ['log', 'info', 'warn', 'error', 'debug', 'trace']) console[k] = () => {};
    const stop = () => { say('the session stopped on an error (its text is not shown in a public log)'); process.exit(1); };
    process.on('uncaughtException', stop);
    process.on('unhandledRejection', stop);
  }
  const started = Date.now();
  if (isIphone()) {
    // A phone takes a minute or two to switch on: it starts now, while the client is still sending what to open.
    iphoneReady = isMac() ? import('../mac/mac.mjs').then(({ MacSafari }) => MacSafari.prepare()) : import('../ios/iphone.mjs').then(({ IPhone }) => IPhone.prepare({ device: PRIVATE ? null : cfg.device, ios: cfg.ios, app: iphoneApp() }));
    iphoneReady.catch(() => {});   // said when the session starts on it
  }
  if (isAndroid()) { androidReady = Android.prepare(); androidReady.catch(() => {}); }
  channel = PRIVATE ? relayChannel() : gitChannel();
  try { await channel.open(); }
  catch (e) {
    if (!PRIVATE) throw e;
    say(e.public || 'The private channel could not be opened.');
    process.exit(1);
  }
  const status = { id: sessionId, state: 'starting', channel: channel.name, config: cfg, startedAt: new Date(started).toISOString(), endsAt: new Date(started + cfg.maxMinutes * 60000).toISOString(), lastSeq: -1, updatedAt: nowIso() };
  await channel.status('session starting', status);

  try {
    readSentFile = channel.readSent;
    await prepareConfig(channel.readSent);
    if (isIphone()) await startIphone();
    else {
      if (cfg.health) startHealth();
      startBetween();
      if (cfg.camera && !isAndroid()) await useCamera(cfg.camera);
      promptSettings();
      browser = await launchBrowser();
      if (isAndroid()) { await openAndroid(null, cfg.device); if (cfg.camera) await useCamera(cfg.camera); await androidFirst(); }
      else await openContext(cfg.device, cfg.url);
    }
    if (isWindows() && Number(cfg.zoom) && Number(cfg.zoom) !== 100) await setBrowserZoom(cfg.zoom);
    if (pc) status.caveats = pc.baseline();
  } catch (e) {
    await channel.status('session failed', { ...status, state: 'failed', error: oneLine(e), updatedAt: nowIso() });
    if (PRIVATE) say('the session could not start (the reason was sent to the client privately)');
    process.exit(1);
  }

  // Initial observation (seq 0) so the first look arrives with "ready".
  const done = new Set([0]);
  const first = await execute({ seq: 0, action: 'observe', screen: true });
  Object.assign(status, { state: 'ready', lastSeq: 0, url: first.url, conditions: first.conditions, readyAfterMs: Date.now() - started, updatedAt: nowIso() });
  if (PRIVATE) await channel.result(first, status);
  await channel.status('ready', status);
  say(PRIVATE ? 'session ready' : `session ${ID} ready (${cfg.browser}/${cfg.device}) - ${first.url}`);

  let lastActivity = Date.now(), reason = null;
  while (!reason) {
    if (Date.now() - lastActivity > cfg.idleMinutes * 60000) reason = 'idle timeout';
    else if (Date.now() - started > cfg.maxMinutes * 60000) reason = 'max duration reached';
    if (reason) break;
    let cmds;
    try { cmds = await channel.commands(done, Date.now() - lastActivity); }
    catch (e) { if (!PRIVATE) throw e; await sleep(2000); continue; }   // the relay is away for a moment: keep the browser, try again
    for (const cmd of cmds) {
      const seq = cmd.seq;
      done.add(seq);
      lastActivity = Date.now();
      const res = Array.isArray(cmd.actions) ? await executeBatch(cmd) : await execute(cmd);
      const last = res.results ? res.results[res.results.length - 1] || {} : res;
      Object.assign(status, { lastSeq: seq, url: last.url, updatedAt: nowIso() });
      if (last.conditions) status.conditions = last.conditions;
      if (cmd.action === 'end' || (cmd.actions || []).some((a) => a.action === 'end')) reason = 'ended by client';
      if (reason && PRIVATE) Object.assign(status, { state: 'ended', reason, updatedAt: nowIso() });
      await channel.result(res, status, cmd);
      channel.log(seq, res);
      if (reason) break;
    }
  }
  Object.assign(status, { state: 'ended', reason, updatedAt: nowIso() });
  await channel.status(`ended: ${reason}`, status).catch(() => {});
  await shutdown();
  await channel.close();
  say(PRIVATE ? `session ended: ${reason}` : `session ${ID} ended: ${reason}`);
}

async function shutdown() {
  if (iphone) { await iphone.close().catch(() => {}); iphone = null; }
  if (installed) { await installed.close(); installed = null; browser = null; setCondition('app', null); }
  if (android) { await android.stop().catch(() => {}); android = null; androidReady = null; browser = null; phonePage = null; }
  if (pc) await context?.close().catch(() => {});
  await toolBrowser?.close().catch(() => {}); toolBrowser = null; toolCtx = null;
  await browser?.close().catch(() => {});
  if (pc) await pc.stop().catch(() => {});
  if (profileDir) await fs.rm(profileDir, { recursive: true, force: true }).catch(() => {});
  // A later session in the same process starts from nothing: a new Windows helper, a new profile.
  pc = null; profileDir = null; context = null;
}

// Settles what the session opens. For Windows: defaults (Edge, a desktop PC), and a page that lives in a file:
// it is put in the user's Documents folder and opened from there with a file:/// address, as a desktop shortcut
// to it would. `file` is a web address to download, or the name of a file the client put on the command branch.
const SENT_FILE = /^files\/(?![. ]+$)[A-Za-z0-9 ._()-]{1,120}$/;
async function prepareConfig(readSent) {
  ownFolder = null;
  if (isIphone()) {
    if (!cfg.url) throw new Error('Nothing to open: give a web address.');
    const not = ['camera', 'signin', 'health', 'clock', 'timezone', 'installed', 'location', 'notifications', 'file'].filter((k) => cfg[k]);
    if (not.length) throw new Error(`Not offered in ${isMac() ? 'Mac' : 'iPhone'} sessions yet: ${not.join(', ')} (docs/${isMac() ? 'mac' : 'iphone'}.md says what is).`);
    cfg.browser = 'safari';
    return;
  }
  if (isAndroid()) {
    if (!cfg.url) throw new Error('Nothing to open: give a web address.');
    const not = ['signin', 'clock', 'timezone', 'installed', 'notifications', 'file'].filter((k) => cfg[k]);
    if (not.length) throw new Error(`Not offered in Android sessions yet: ${not.join(', ')} (docs/android.md says what is).`);
    cfg.browser = 'chrome'; resolveDevice('android', cfg.device);
    if (cfg.location && !/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(String(cfg.location))) throw new Error('On Android, "location" is a place (LAT,LON); whether the page may know it, the phone asks itself.');
    startUrl = cfg.url;
    return;
  }
  if (!isWindows()) {
    if (cfg.file) throw new Error('Opening a file needs a Windows session (--os windows).');
    return;
  }
  if (cfg.browser === 'chromium' || !cfg.browser) cfg.browser = 'edge';
  if (!BROWSERS[cfg.browser]) throw new Error(`A Windows session runs Microsoft Edge or Firefox (not "${cfg.browser}").`);
  if (cfg.contrast && !cfg.theme) cfg.theme = cfg.contrast === true ? 'aquatic' : cfg.contrast;
  cfg.theme = resolveTheme(cfg.theme);
  const files = [cfg.file, ...(cfg.files || [])].filter(Boolean);
  if (files.length) {
    const folder = ownFolder = localFolder(cfg.folder);
    await fs.rm(folder, { recursive: true, force: true });
    await fs.mkdir(folder, { recursive: true });
    let first = null;
    for (const f of files) {
      let name, data;
      if (/^https?:\/\//i.test(f)) {
        const r = await fetch(f, { redirect: 'follow' });
        if (!r.ok) throw new Error(`Could not download ${f}: HTTP ${r.status}`);
        data = Buffer.from(await r.arrayBuffer());
        const last = new URL(r.url).pathname.split('/').pop() || '';
        try { name = decodeURIComponent(last); } catch { name = last; }
        name ||= 'index.html';
      } else if (SENT_FILE.test(String(f)) && readSent) { data = await readSent(f); name = f.slice(6); }
      // Never a path on this machine: its files are not the session's to publish (the checkout's .git/config
      // holds the job's token, for one).
      else throw new Error(`"file" must be a web address (http:// or https://) or a file sent with the session (files/<name>), not a path on the machine that runs the browser: ${String(f).slice(0, 80)}`);
      name = name.replace(/[<>:"|?*\\/]/g, '_');
      if (!/\.[A-Za-z0-9]{1,6}$/.test(name)) name += '.html';
      const target = path.join(folder, name);
      if (path.dirname(target) !== folder) throw new Error(`"${name}" is not a file name.`);
      await fs.writeFile(target, data);
      first ??= target;
    }
    cfg.openedFile = first;
    cfg.url = pathToFileURL(first).href;
  }
  if (!cfg.url) throw new Error('Nothing to open: give a web address or a file.');
  startUrl = cfg.url;
}

// 'chrome' is Google Chrome (preinstalled on GitHub's Ubuntu runners): the same engine as Chromium, plus the
// proprietary codecs (H.264/AAC) most site videos use, which Playwright's own Chromium build doesn't have.
async function launchBrowser() {
  if (isWindows()) return null;   // Edge is started by openWindows, as a real window with its own profile
  if (isAndroid()) return null;   // Chrome runs on the phone (openAndroid)
  if (cfg.installed) return null;  // an installed web app runs in a browser of its own, started by openContext
  if (cfg.browser === 'chrome') return ENGINES.chromium.launch({ channel: 'chrome' });
  if (cfg.browser === 'edge') throw new Error('Microsoft Edge runs on Windows: start the session with --os windows.');
  if (!ENGINES[cfg.browser]) throw new Error(`Unknown browser "${cfg.browser}" (chromium | chrome | webkit | firefox, edge with --os windows, or safari with --os ios)`);
  return ENGINES[cfg.browser].launch(cfg.browser === 'chromium' && process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] } : {});
}

// Local driver for tests and development: the same engine without the git channel.
// Results go to <outDir>/<seq>/ exactly as they would on the session's results branch.
// `filesDir` stands in for the command branch's files/ folder: "file": "files/<name>" is read from it. It is
// named by the code that calls this, never by a job or a command.
export async function startLocal({ url, outDir, secrets: testSecrets, filesDir, ...overrides }) {
  Object.assign(cfg, overrides, { url });
  cfg.health = !!overrides.health;   // off unless this session asks for it, whatever an earlier one in this process had
  if (testSecrets) {
    secrets = new Secrets(testSecrets.values, testSecrets.sites);
    if (process.env.GITHUB_ACTIONS === 'true') secrets.maskInLogs();
  }
  secretTyped = false; ownScript = null; filePutIn = false;
  if (overrides.stateKey) { stateKey = overrides.stateKey; delete cfg.stateKey; }
  outDirFor = (seq) => path.join(outDir, String(seq).padStart(4, '0'));
  readSentFile = filesDir ? (f) => fs.readFile(path.join(filesDir, f.split('/').pop())) : null;
  await prepareConfig(readSentFile);
  if (isIphone()) {
    if (isMac()) iphoneReady = overrides.phone ? Promise.resolve(overrides.phone) : null;
    await startIphone();
    return { execute: (c) => (Array.isArray(c.actions) ? executeBatch(c) : execute(c)), page: () => iphone.page, close: shutdown, config: () => ({ ...cfg }), phone: iphone };
  }
  health = null; healthSeen = null; lastLayout = null;
  if (overrides.layout === undefined) delete cfg.layout;
  if (cfg.health) startHealth();
  if (overrides.between === undefined) delete cfg.between;
  startBetween();
  camera = null; setCondition('camera', null);
  prompts = null; promptNotes = []; stampPrompts();
  tabs.leaving(); tabs.lost = 0; tabNotes = []; lastGesture = { start: 0, end: 0 };
  clock = null; setCondition('clock', null); setCondition('timezone', null);
  if (overrides.clock === undefined) delete cfg.clock;
  if (overrides.timezone === undefined) delete cfg.timezone;
  if (overrides.location === undefined) delete cfg.location;
  if (overrides.notifications === undefined) delete cfg.notifications;
  if (live) live.forget();
  live = null;
  if (keyboard) keyboard.forget();
  keyboard = null; setCondition('keyboard', null);
  if (overrides.keyboard === undefined) delete cfg.keyboard;
  if (overrides.installed === undefined) delete cfg.installed;
  if (overrides.camera === undefined) delete cfg.camera;
  if (cfg.camera && !isAndroid()) await useCamera(cfg.camera);
  promptSettings();
  if (overrides.phone) androidReady = Promise.resolve(overrides.phone);
  browser = await launchBrowser();
  if (isAndroid()) { await openAndroid(null, cfg.device); if (cfg.camera) await useCamera(cfg.camera); await androidFirst(); }
  else await openContext(cfg.device, cfg.url);
  if (isWindows() && Number(cfg.zoom) && Number(cfg.zoom) !== 100) await setBrowserZoom(cfg.zoom);
  return {
    execute: (c) => (Array.isArray(c.actions) ? executeBatch(c) : execute(c)), page: () => page, close: shutdown,
    // The page's visible text, for the engine's own use (a batch run's text.md); not a command, so it does not
    // count as script supplied by one.
    pageText: async () => secrets.scrub(await page.evaluate(() => (document.body ? document.body.innerText : ''))),
    describedPicture,
    environment: () => (pc ? { ...pc.environment(), browserZoom: zoom, caveats: pc.baseline() } : null), config: () => ({ ...cfg }),
  };
}

// Run the session only when executed directly (not when imported by tests).
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().then(() => {
    // Everything is said and sent. Something left open (a request to the phone, a helper) must not keep the machine.
    setTimeout(() => process.exit(process.exitCode || 0), 5000).unref();
  }).catch(async (e) => {
    if (PRIVATE) say('the session stopped on an error (its text is not shown in a public log)');
    else console.error(e);
    try { await channel.status('session crashed', { id: ID, state: 'failed', error: oneLine(e), updatedAt: nowIso() }); } catch {}
    process.exit(1);
  });
}
