// A camera for pages that ask for one (docs/camera.md).
//
// The machines that run the browsers have no camera. A page that asks for one (a barcode scanner, a video call, a
// photo for a profile) gets a stand-in instead: a real video stream whose frames show a picture or a short video
// given with the session (`session start --camera FILE`, the step `camera FILE`), or a barcode made on the spot
// (`camera barcode 4006381333931`). What it shows can be changed at any moment, also while the page is filming.
//
// The stream is made inside the page (a canvas that is filmed), the same way in every browser and in real Edge. It
// is not the browser's own camera path: see docs/camera.md for what that means and why Chromium's own
// file-as-camera was not used (no back camera, fixed when the browser starts, not in the headless build).
//
// What a person meets on a phone is reproduced as the page sees it:
//   camera allow | deny     the answer to the browser's question; `camera ask` leaves the question open, so the page
//                           waits as it would while the person reads the prompt
//   camera none | busy      a device with no camera; a camera that another app is using
//   blurred dim glare tilted curved damaged moving far      how the thing is held in front of the lens
//   two files               two things in view at once
import { barcodeSvg, readCode } from './barcode.mjs';

export const LOOKS = ['blurred', 'dim', 'glare', 'tilted', 'curved', 'damaged', 'moving', 'far'];
export const ANSWERS = ['allow', 'deny', 'ask', 'none', 'busy'];
export const LIMITS = { file: 6 * 1024 * 1024, sources: 2, asks: 20 };

const KINDS = [
  { type: 'image/png', is: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { type: 'image/jpeg', is: (b) => b[0] === 0xff && b[1] === 0xd8 },
  { type: 'image/gif', is: (b) => b.subarray(0, 3).toString('latin1') === 'GIF' },
  { type: 'image/webp', is: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  { type: 'video/webm', is: (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 },
  { type: 'video/mp4', is: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' },
  { type: 'image/svg+xml', is: (b) => /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(b.subarray(0, 1024).toString('utf8')) },
];
// What a file is, by its first bytes (its name is not believed).
export function kindOf(buffer) {
  const k = KINDS.find((x) => x.is(buffer));
  if (!k) throw new Error('The camera takes a picture (PNG, JPEG, WebP, GIF, SVG) or a short video (WebM; MP4 where the browser can play it). This file is none of those.');
  return k.type;
}

// Runs in every page and frame of a session that has a camera, before the page's own scripts.
export const cameraInPage = () => {
  if (window.__bridgeCamera) return;
  const C = (window.__bridgeCamera = { state: null, feeds: new Set(), waiting: [], sources: [], version: -1 });
  const tell = (data) => { try { return window.__bridgeCameraTell ? window.__bridgeCameraTell(data) : Promise.resolve(null); } catch { return Promise.resolve(null); } };
  const md = navigator.mediaDevices;
  // A page that is not served securely gets no camera from any browser (there is no navigator.mediaDevices).
  if (!md || !window.isSecureContext) { C.unavailable = 'not served securely'; C.report = () => ({ feeds: [], waiting: 0, sources: [], unavailable: C.unavailable }); return; }
  const native = { gum: md.getUserMedia ? md.getUserMedia.bind(md) : null, enumerate: md.enumerateDevices ? md.enumerateDevices.bind(md) : null, query: navigator.permissions && navigator.permissions.query ? navigator.permissions.query.bind(navigator.permissions) : null };
  const fail = (name, message, constraint) => { const e = new DOMException(message, name); if (constraint) { try { Object.defineProperty(e, 'constraint', { value: constraint }); } catch {} } return e; };
  const current = async () => C.state || (C.state = (await tell({ event: 'state' })) || { answer: 'none', sources: [], look: {}, phone: false, v: 0 });
  const phone = () => !!(C.state && C.state.phone);
  // A phone has two cameras; a computer has one, which faces nowhere in particular.
  const cameras = () => (phone()
    ? [{ deviceId: 'bridge-camera-back', groupId: 'bridge-camera-back', label: 'Back Camera', facingMode: 'environment' }, { deviceId: 'bridge-camera-front', groupId: 'bridge-camera-front', label: 'Front Camera', facingMode: 'user' }]
    : [{ deviceId: 'bridge-camera', groupId: 'bridge-camera', label: 'Camera (a stand-in)', facingMode: null }]);

  // ---- what the camera sees
  const load = (st) => {
    if (C.version === st.v) return;
    C.version = st.v;
    for (const s of C.sources) if (s.video) { try { s.video.pause(); s.video.removeAttribute('src'); s.video.load(); } catch {} }
    C.sources = (st.sources || []).map((src) => {
      const s = { ready: false, w: 0, h: 0, el: null, video: null, name: src.name, module: src.module || 0 };
      if (/^video\//.test(src.type)) {
        const v = document.createElement('video');
        v.muted = true; v.loop = true; v.playsInline = true; v.autoplay = true;
        v.onloadeddata = () => { s.ready = true; s.w = v.videoWidth; s.h = v.videoHeight; v.play().catch(() => {}); };
        v.onerror = () => { tell({ event: 'unreadable', name: src.name, video: true }); };
        v.src = src.url; s.el = s.video = v;
      } else {
        const im = new Image();
        im.onload = () => { s.ready = true; s.w = im.naturalWidth || 640; s.h = im.naturalHeight || 480; };
        im.onerror = () => { tell({ event: 'unreadable', name: src.name, video: false }); };
        im.src = src.url; s.el = im;
      }
      return s;
    });
  };
  // Sensor noise: no two frames of a real camera are the same, and a canvas that does not change sends no frames.
  let noise = null;
  const noiseTile = () => {
    if (noise) return noise;
    noise = document.createElement('canvas'); noise.width = noise.height = 96;
    const x = noise.getContext('2d'), d = x.createImageData(96, 96);
    for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
    x.putImageData(d, 0, 0);
    return noise;
  };
  // Scratches and a blot over part of a thing, the same every time (a worn label).
  const damage = (x, w, h) => {
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    x.save();
    x.lineCap = 'round';
    for (let i = 0; i < 5; i++) {
      x.strokeStyle = i % 2 ? 'rgba(245,243,238,0.96)' : 'rgba(60,54,48,0.9)';
      x.lineWidth = Math.max(2, w * (0.008 + rnd() * 0.014));
      x.beginPath(); x.moveTo(rnd() * w, rnd() * h * 0.4); x.lineTo(rnd() * w, h * (0.5 + rnd() * 0.5)); x.stroke();
    }
    x.fillStyle = 'rgba(244,242,236,0.97)';
    x.beginPath(); x.ellipse(w * 0.72, h * 0.42, w * 0.07, h * 0.2, 0.5, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#857f72';   // a torn corner: the table shows through
    x.beginPath(); x.moveTo(w, h); x.lineTo(w * 0.8, h); x.lineTo(w, h * 0.55); x.fill();
    x.restore();
  };
  const amount = (v, usual) => (v === true || v === undefined || v === null || Number.isNaN(Number(v)) ? usual : Number(v));

  const draw = (feed, now) => {
    const st = C.state || {}, look = st.look || {}, x = feed.ctx, W = feed.canvas.width, H = feed.canvas.height;
    const ready = C.sources.filter((s) => s.ready);
    // The scene behind the thing: a table top, a little darker towards the corners.
    const things = look.far || look.tilted || look.curved || look.damaged || look.moving || ready.length > 1 || st.object;
    if (!ready.length) { x.fillStyle = '#1b1b1b'; x.fillRect(0, 0, W, H); }
    else if (!things) {
      // One picture and nothing said about how it is held: the camera sees just this picture, filling the frame.
      const s = ready[0], k = Math.max(W / s.w, H / s.h);
      x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
      x.drawImage(s.el, (W - s.w * k) / 2, (H - s.h * k) / 2, s.w * k, s.h * k);
    } else {
      const g = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.2, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, '#948d7f'); g.addColorStop(1, '#5f594e');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      const n = ready.length, slotW = W / n;
      ready.forEach((s, i) => {
        const size = (look.far ? amount(look.far, 0.34) : 0.8) * (look.curved ? 0.9 : 1);
        let k = Math.min((slotW * size) / s.w, (H * size) / s.h);
        // A made barcode held still and flat: every bar a whole number of picture points wide, as a lens in focus
        // draws it. Scaled to just any size its narrow bars would come out grey at the edges, which at a phone
        // camera's usual 360 or 480 points across is the difference between a code that reads and one that does not.
        const sharp = !!s.module && !look.tilted && !look.curved && !look.moving && Math.floor(s.module * k) >= 1;
        if (sharp) k = Math.floor(s.module * k) / s.module;
        const w = s.w * k, h = s.h * k;
        let cx = slotW * (i + 0.5), cy = H / 2 + (n > 1 ? (i ? 1 : -1) * H * 0.06 : 0);
        if (sharp) { cx = Math.round(cx - w / 2) + w / 2; cy = Math.round(cy - h / 2) + h / 2; }
        const speed = amount(look.moving, 1);
        if (look.moving) { cx += Math.sin(now / 520 * speed) * W * 0.16; cy += Math.cos(now / 830 * speed) * H * 0.04; }
        const ghosts = look.moving ? 4 : 1;
        for (let gi = 0; gi < ghosts; gi++) {
          x.save();
          x.globalAlpha = ghosts > 1 ? (gi === ghosts - 1 ? 1 : 0.28) : 1;
          const lag = look.moving ? Math.cos(now / 520 * speed) * W * 0.012 * (ghosts - 1 - gi) * speed : 0;
          x.translate(cx - lag, cy);
          if (look.tilted) x.rotate(((amount(look.tilted, 16) * (i ? -1 : 1)) * Math.PI) / 180);
          if (look.curved) {
            // Wrapped round a can: the middle faces the lens, the sides turn away, get narrower and darker.
            const reach = 1.12, R = w / (2 * Math.sin(reach)), strips = Math.max(24, Math.round(w / 3));
            for (let k2 = 0; k2 < strips; k2++) {
              const a0 = (k2 / strips - 0.5) * 2 * reach, a1 = ((k2 + 1) / strips - 0.5) * 2 * reach, mid = (a0 + a1) / 2;
              const x0 = R * Math.sin(a0), x1 = R * Math.sin(a1), bow = (1 - Math.cos(mid)) * h * 0.09;
              x.drawImage(s.el, (k2 / strips) * s.w, 0, s.w / strips, s.h, x0, -h / 2 + bow, x1 - x0 + 0.6, h);
              x.fillStyle = `rgba(0,0,0,${0.5 * (1 - Math.cos(mid))})`;
              x.fillRect(x0, -h / 2 + bow, x1 - x0 + 0.6, h);
            }
          } else x.drawImage(s.el, -w / 2, -h / 2, w, h);
          if (look.damaged) { x.translate(-w / 2, -h / 2); damage(x, w, h); }
          x.restore();
        }
      });
    }
    if (look.blurred) {
      // Out of focus: the frame is made small and stretched again, twice. How much is a share of the frame, as with
      // a lens, not a number of pixels: the usual amount is enough to merge the narrow bars of a product barcode.
      const k = Math.max(1.5, amount(look.blurred, 1) * 4.2 * (W / 480) * (things ? 1 : 0.6)), sw = Math.max(8, Math.round(W / k)), sh = Math.max(8, Math.round(H / k));
      const t = feed.small || (feed.small = document.createElement('canvas'));
      if (t.width !== sw || t.height !== sh) { t.width = sw; t.height = sh; }
      const tx = t.getContext('2d');
      x.imageSmoothingEnabled = tx.imageSmoothingEnabled = true;
      for (let pass = 0; pass < 2; pass++) { tx.drawImage(feed.canvas, 0, 0, sw, sh); x.drawImage(t, 0, 0, W, H); }
    }
    if (look.glare) {
      // A lamp mirrored in the thing: a white spot that swallows what is under it.
      const r = Math.min(W, H) * amount(look.glare, 0.3), gx = W * 0.56, gy = H * 0.45;
      const g = x.createRadialGradient(gx, gy, 0, gx, gy, r);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.45, 'rgba(255,255,255,0.93)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
    }
    if (look.dim) { x.fillStyle = `rgba(0,0,0,${Math.min(0.95, amount(look.dim, 0.72))})`; x.fillRect(0, 0, W, H); }
    x.save();
    x.globalAlpha = look.dim ? 0.1 : 0.035;
    const tile = noiseTile(), ox = Math.floor(Math.random() * 96), oy = Math.floor(Math.random() * 96);
    for (let yy = -oy; yy < H; yy += 96) for (let xx = -ox; xx < W; xx += 96) x.drawImage(tile, xx, yy);
    x.restore();
  };
  let running = false;
  const loop = () => {
    if (!C.feeds.size) { running = false; return; }
    const now = performance.now();
    for (const f of C.feeds) { if (now - f.last >= 1000 / f.rate - 2) { f.last = now; try { draw(f, now); } catch {} } }
    requestAnimationFrame(loop);
  };

  // ---- what the page asked for
  const pick = (c, name) => { const v = c && c[name]; return v && typeof v === 'object' && !Array.isArray(v) ? v : v === undefined ? {} : { ideal: v }; };
  const one = (v) => (Array.isArray(v) ? v[0] : v);
  const open = async (constraints) => {
    const video = constraints.video === true ? {} : constraints.video;
    const st = await current();
    load(st);
    const facing = pick(video, 'facingMode'), device = pick(video, 'deviceId');
    const asked = { facing: one(facing.exact) || one(facing.ideal) || null, exact: !!facing.exact, width: pick(video, 'width'), height: pick(video, 'height') };
    await tell({ event: 'asked', facing: asked.facing, exact: asked.exact, width: asked.width.exact || asked.width.ideal || asked.width.min || null, height: asked.height.exact || asked.height.ideal || asked.height.min || null, frame: window.top !== window });
    if (document.featurePolicy && document.featurePolicy.allowsFeature && !document.featurePolicy.allowsFeature('camera')) { tell({ event: 'refused', why: 'the frame is not allowed the camera by the page around it' }); throw fail('NotAllowedError', 'Permission denied'); }
    if (C.state.answer === 'ask') {
      // The browser's question is open: the page waits, as it does while a person reads the prompt.
      await new Promise((ok) => C.waiting.push(ok));
    }
    const answer = C.state.answer;
    if (answer === 'deny') { tell({ event: 'refused', why: 'denied' }); throw fail('NotAllowedError', 'Permission denied'); }
    if (answer === 'none') { tell({ event: 'refused', why: 'no camera' }); throw fail('NotFoundError', 'Requested device not found'); }
    if (answer === 'busy') { tell({ event: 'refused', why: 'in use' }); throw fail('NotReadableError', 'Could not start video source'); }
    const all = cameras();
    let cam = all.find((c) => one(device.exact) === c.deviceId) || all.find((c) => one(device.ideal) === c.deviceId);
    if (device.exact && !cam) { tell({ event: 'refused', why: 'no camera with that id' }); throw fail('OverconstrainedError', 'Constraints could not be satisfied.', 'deviceId'); }
    if (!cam && asked.facing) cam = all.find((c) => c.facingMode === asked.facing);
    if (!cam && facing.exact) { tell({ event: 'refused', why: `no camera facing "${asked.facing}" (a computer's camera faces nowhere in particular)` }); throw fail('OverconstrainedError', 'Constraints could not be satisfied.', 'facingMode'); }
    cam = cam || all[all.length - 1];   // a phone gives the front camera when the page does not say which
    const num = (r, usual, lo, hi, name) => {
      if (r.exact !== undefined && (r.exact < lo || r.exact > hi)) { tell({ event: 'refused', why: `no camera gives exactly that ${name}` }); throw fail('OverconstrainedError', 'Constraints could not be satisfied.', name); }
      const v = r.exact ?? r.ideal ?? (r.min !== undefined ? Math.max(r.min, usual) : usual);
      return Math.round(Math.max(lo, Math.min(hi, Math.min(r.max ?? hi, v))));
    };
    let w = num(asked.width, 640, 160, 1920, 'width'), h = num(asked.height, Math.round(w * 0.75), 120, 1920, 'height');
    // A phone held upright gives an upright frame, whatever way round the size was asked for.
    if (phone() && window.innerHeight > window.innerWidth && w > h && asked.width.exact === undefined && asked.height.exact === undefined) [w, h] = [h, w];
    const rate = Math.max(1, Math.min(30, Number(pick(video, 'frameRate').exact ?? pick(video, 'frameRate').ideal ?? 30) || 30));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    if (!canvas.captureStream) { tell({ event: 'unsupported' }); throw fail('NotSupportedError', 'Not supported'); }
    const feed = { canvas, ctx: canvas.getContext('2d'), rate, last: 0 };
    draw(feed, performance.now());
    const stream = canvas.captureStream(rate), track = stream.getVideoTracks()[0];
    if (!track) { tell({ event: 'unsupported' }); throw fail('NotSupportedError', 'Not supported'); }
    C.feeds.add(feed);
    if (!running) { running = true; requestAnimationFrame(loop); }
    let wishes = typeof video === 'object' && video ? { ...video } : {};
    const settings = () => ({ width: w, height: h, aspectRatio: w / h, frameRate: rate, deviceId: cam.deviceId, groupId: cam.groupId, resizeMode: 'none', ...(cam.facingMode ? { facingMode: cam.facingMode } : {}) });
    const dress = (t) => {
      const stop = t.stop.bind(t), clone = t.clone.bind(t);
      try {
        Object.defineProperty(t, 'label', { get: () => cam.label, configurable: true });
        t.getSettings = settings;
        t.getCapabilities = () => ({ width: { min: 160, max: 1920 }, height: { min: 120, max: 1920 }, aspectRatio: { min: 0.08, max: 16 }, frameRate: { min: 1, max: 30 }, deviceId: cam.deviceId, groupId: cam.groupId, resizeMode: ['none'], facingMode: cam.facingMode ? [cam.facingMode] : [] });
        t.getConstraints = () => ({ ...wishes });
        // The page changes its wishes while filming (a scanner asking for a sharper or wider picture): the camera
        // gives the nearest it has, upright on a phone held upright, as when it was first asked. Left to the
        // browser, a filmed canvas would be cropped to the new shape instead, which no camera does.
        t.applyConstraints = async (cons) => {
          const c = cons && typeof cons === 'object' ? cons : {};
          const cw = pick(c, 'width'), ch = pick(c, 'height'), ar = pick(c, 'aspectRatio');
          const has = (r) => r.exact !== undefined || r.ideal !== undefined || r.min !== undefined || r.max !== undefined;
          const shape = Number(ar.exact ?? ar.ideal) || 0;
          let nw = w, nh = h;
          if (has(cw) || has(ch)) {
            nw = has(cw) ? num(cw, 640, 160, 1920, 'width') : Math.round(num(ch, 480, 120, 1920, 'height') * (shape || 4 / 3));
            nh = has(ch) ? num(ch, Math.round(nw * 0.75), 120, 1920, 'height') : Math.round(nw / (shape || 4 / 3));
          } else if (shape) { const long = 640; [nw, nh] = shape >= 1 ? [long, Math.round(long / shape)] : [Math.round(long * shape), long]; }   // the usual 640, in the shape asked for
          nw = Math.max(160, Math.min(1920, nw)); nh = Math.max(120, Math.min(1920, nh));
          if (phone() && window.innerHeight > window.innerWidth && nw > nh && cw.exact === undefined && ch.exact === undefined) [nw, nh] = [nh, nw];
          wishes = { ...c };
          if (nw !== w || nh !== h) {
            w = nw; h = nh;
            canvas.width = w; canvas.height = h;
            try { draw(feed, performance.now()); } catch {}
            tell({ event: 'resized', width: w, height: h });
          }
        };
        t.stop = () => { stop(); feed.tracks.delete(t); feed.ends.delete(t); if (!feed.tracks.size && C.feeds.delete(feed)) tell({ event: 'stopped' }); };
        // The camera is taken away while in use (the person withdraws the permission, the camera is unplugged):
        // the browser ends the track and tells the page with an "ended" event.
        // The page is told first, with the track already reading "ended", and the track is stopped after: once a
        // track has really stopped, Firefox no longer delivers events to the page's listeners on it.
        let over = false;
        const state = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(t), 'readyState') || Object.getOwnPropertyDescriptor(MediaStreamTrack.prototype, 'readyState');
        if (state && state.get) Object.defineProperty(t, 'readyState', { get: () => (over ? 'ended' : state.get.call(t)), configurable: true });
        // Firefox was seen to hand such an event to the page's `onended` but not to its listeners, so the stand-in
        // keeps the listeners for "ended" itself and calls them where its own listener did not hear the event.
        const heard = new Map(), add = t.addEventListener.bind(t), remove = t.removeEventListener.bind(t);
        let reached = false;
        add('ended', () => { reached = true; });
        t.addEventListener = (type, fn, opts) => { if (type === 'ended' && fn) heard.set(fn, opts); return add(type, fn, opts); };
        t.removeEventListener = (type, fn, opts) => { if (type === 'ended') heard.delete(fn); return remove(type, fn, opts); };
        feed.ends.set(t, () => {
          over = true;
          const ev = new Event('ended');
          let told = 'by the event';
          try { t.dispatchEvent(ev); } catch (e) { told = `error: ${e && e.message}`; }
          if (!reached) {
            told = `by calling its ${heard.size} listener(s)`;
            for (const [fn, opts] of [...heard]) {
              if (opts && typeof opts === 'object' && opts.once) heard.delete(fn);
              try { if (typeof fn === 'function') fn.call(t, ev); else if (fn && typeof fn.handleEvent === 'function') fn.handleEvent(ev); } catch {}
            }
          }
          stop();
          return told;
        });
        t.clone = () => { const c = clone(); feed.tracks.add(c); return dress(c); };
      } catch {}
      return t;
    };
    feed.tracks = new Set([track]);
    feed.ends = new Map();
    dress(track);
    C.granted = true;
    tell({ event: 'started', camera: cam.label, facing: cam.facingMode, width: w, height: h, rate, frame: window.top !== window });
    return stream;
  };
  md.getUserMedia = function getUserMedia(constraints) {
    if (!constraints || typeof constraints !== 'object' || (!constraints.video && !constraints.audio)) return Promise.reject(new TypeError("Failed to execute 'getUserMedia' on 'MediaDevices': At least one of audio and video must be requested"));
    // The microphone is not stood in for: a page that asks for sound alone gets this machine's answer (it has none).
    if (!constraints.video) return native.gum ? native.gum(constraints) : Promise.reject(fail('NotFoundError', 'Requested device not found'));
    return open(constraints).then((stream) => {
      if (constraints.audio) tell({ event: 'sound' });   // picture only: there is no microphone here
      return stream;
    });
  };
  md.enumerateDevices = async function enumerateDevices() {
    const st = await current();
    let others = [];
    try { others = native.enumerate ? (await native.enumerate()).filter((d) => d.kind !== 'videoinput') : []; } catch {}
    if (st.answer === 'none') return others;
    // Before the page has been allowed the camera a browser says that there is one, and nothing more.
    const known = !!C.granted;
    return [...others, ...cameras().slice(0, known ? 9 : 1).map((c) => ({ deviceId: known ? c.deviceId : '', groupId: known ? c.groupId : '', kind: 'videoinput', label: known ? c.label : '', toJSON() { return { deviceId: this.deviceId, groupId: this.groupId, kind: this.kind, label: this.label }; } }))];
  };
  if (native.query) {
    navigator.permissions.query = async function query(desc) {
      if (!desc || desc.name !== 'camera') return native.query(desc);
      const st = await current();
      const state = st.answer === 'deny' ? 'denied' : st.answer === 'ask' ? 'prompt' : 'granted';
      return { name: 'camera', state, onchange: null, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } };
    };
  }
  // What the camera shows, or the answer to the browser's question, has changed.
  C.set = (st) => {
    C.state = st;
    load(st);
    if ((st.answer === 'deny' || st.answer === 'none') && C.feeds.size) {
      for (const feed of [...C.feeds]) { C.feeds.delete(feed); C.lastEnd = [...feed.ends.values()].map((end) => end()); feed.tracks.clear(); feed.ends.clear(); }
      tell({ event: 'taken', why: st.answer === 'deny' ? 'the permission was withdrawn' : 'the camera is gone' });
    }
    if (st.answer !== 'ask') { const w = C.waiting; C.waiting = []; for (const ok of w) ok(); }
    return { feeds: C.feeds.size, waiting: C.waiting.length };
  };
  C.report = () => ({ feeds: [...C.feeds].map((f) => ({ width: f.canvas.width, height: f.canvas.height })), waiting: C.waiting.length, sources: C.sources.map((s) => ({ name: s.name, ready: s.ready, width: s.w, height: s.h })), unavailable: C.unavailable || null });
};

// What is in front of the lens, in words.
export function showsInWords(state) {
  if (!state.sources.length) return 'nothing (a black frame)';
  const looks = LOOKS.filter((l) => state.look[l]).map((l) => (state.look[l] === true ? l : `${l} ${state.look[l]}`));
  return `${state.sources.map((s) => s.label).join(' and ')}${looks.length ? `, ${looks.join(', ')}` : ''}`;
}
const ANSWER_WORDS = {
  allow: 'the page is allowed the camera', deny: 'the page is denied the camera', ask: 'the question whether to allow the camera is left open',
  none: 'the device has no camera', busy: 'the camera is in use by something else',
};

export class Camera {
  // readFiles(specs): [{ name, buffer }] for files sent with the session or web addresses (files.mjs readUploads).
  constructor({ readFiles, phone = false } = {}) {
    this.readFiles = readFiles;
    this.state = { v: 1, answer: 'allow', sources: [], look: {}, phone, object: false };
    this.contexts = new WeakSet();
    this.events = [];
  }

  async install(context) {
    if (this.contexts.has(context)) return;
    this.contexts.add(context);
    await context.exposeBinding('__bridgeCameraTell', (source, data) => this.told(source, data)).catch(() => {});
    await context.addInitScript(cameraInPage);
    for (const p of context.pages()) for (const f of p.frames()) await f.evaluate(cameraInPage).catch(() => {});
  }

  told(source, data) {
    if (!data || typeof data !== 'object') return null;
    if (data.event === 'state') return this.state;
    if (this.events.length < 200) this.events.push({ ...data, at: Date.now() });
    return null;
  }

  // One `camera ...` step: { files, barcode, look, answer }. Returns what changed, in words.
  async set(c) {
    const next = { ...this.state, look: { ...this.state.look } };
    const said = [];
    if (c.answer !== undefined) {
      if (!ANSWERS.includes(c.answer)) throw new Error(`camera: "${String(c.answer).slice(0, 30)}" is not one of ${ANSWERS.join(', ')}.`);
      next.answer = c.answer; said.push(ANSWER_WORDS[c.answer]);
    }
    const files = (Array.isArray(c.files) ? c.files : c.files ? [c.files] : []).filter(Boolean);
    if (c.barcode !== undefined && files.length) throw new Error('camera: either a barcode to make or files to show, not both in one step.');
    if (c.barcode !== undefined) {
      const codes = (Array.isArray(c.barcode) ? c.barcode : [c.barcode]).map(readCode);
      if (codes.length > LIMITS.sources) throw new Error(`camera: at most ${LIMITS.sources} things in view at once.`);
      next.sources = codes.map((code) => ({ name: `${code.kind} ${code.digits}`, label: `a made ${code.kind} barcode ${code.digits}`, type: 'image/svg+xml', module: 4, url: `data:image/svg+xml;base64,${Buffer.from(barcodeSvg(code)).toString('base64')}` }));
      next.object = true;   // a label lying on a table, not a picture that fills the lens
    } else if (files.length) {
      if (files.length > LIMITS.sources) throw new Error(`camera: at most ${LIMITS.sources} things in view at once.`);
      const read = await this.readFiles(files);
      next.sources = read.map((f) => {
        if (f.buffer.length > LIMITS.file) throw new Error(`camera: ${f.name} is larger than ${LIMITS.file / 1024 / 1024} MB. Use a smaller picture or a shorter video.`);
        const type = kindOf(f.buffer);
        return { name: f.name, label: `${type.startsWith('video/') ? 'the video' : 'the picture'} ${f.name}`, type, url: `data:${type};base64,${f.buffer.toString('base64')}` };
      });
      next.object = false;
    }
    // Something new in front of the lens is held plainly unless this step says otherwise.
    if ((c.barcode !== undefined || files.length) && c.look === undefined) next.look = {};
    if (c.look !== undefined) {
      next.look = {};
      for (const [k, v] of Object.entries(c.look || {})) {
        if (!LOOKS.includes(k)) throw new Error(`camera: "${String(k).slice(0, 30)}" is not a way to hold something in front of a camera. Known: ${LOOKS.join(', ')} (and "plain" for none).`);
        if (v !== false && v !== 0 && v !== '0') next.look[k] = v === true || v === 1 || v === '1' || v === '' ? true : Number.isNaN(Number(v)) ? true : Number(v);
      }
    }
    if (c.barcode !== undefined || files.length || c.look !== undefined) said.unshift(`the camera shows ${showsInWords(next)}`);
    next.v = this.state.v + 1;
    this.state = next;
    return said;
  }

  // A file that this browser could not show (a video in a format it has no decoder for), in words; else null.
  unreadable() {
    const bad = this.events.filter((e) => e.event === 'unreadable');
    if (!bad.length) return null;
    this.events = this.events.filter((e) => e.event !== 'unreadable');
    return bad[0].video ? `This browser cannot play ${bad[0].name}. WebM plays in Chromium, Edge and Firefox; MP4 only where the browser has that decoder (real Edge has). The camera shows what it showed before.`
      : `${bad[0].name} could not be read as a picture. The camera shows what it showed before.`;
  }

  // Tell every page and frame; wait until what is shown has been read (a picture decoded, a video started).
  async push(pages, { settleMs = 2500 } = {}) {
    const frames = pages.flatMap((p) => p.frames());
    await Promise.all(frames.map((f) => f.evaluate((st) => (window.__bridgeCamera && window.__bridgeCamera.set ? window.__bridgeCamera.set(st) : null), this.state).catch(() => null)));
    const until = Date.now() + settleMs;
    while (Date.now() < until) {
      const seen = await Promise.all(frames.map((f) => f.evaluate(() => (window.__bridgeCamera && window.__bridgeCamera.report ? window.__bridgeCamera.report() : null)).catch(() => null)));
      const loading = seen.filter(Boolean).some((r) => r.sources.some((s) => !s.ready));
      if (!loading || this.events.some((e) => e.event === 'unreadable')) break;
      await new Promise((ok) => setTimeout(ok, 80));
    }
  }

  // For a step's result: what the camera shows, what the page did with it since the last report.
  async report(pages) {
    const events = this.events; this.events = [];
    const seen = (await Promise.all(pages.flatMap((p) => p.frames()).map((f) => f.evaluate(() => (window.__bridgeCamera && window.__bridgeCamera.report ? window.__bridgeCamera.report() : null)).catch(() => null)))).filter(Boolean);
    const feeds = seen.flatMap((r) => r.feeds), waiting = seen.reduce((a, r) => a + r.waiting, 0);
    const did = [];
    const facingWords = (f) => (f === 'environment' ? 'the back camera' : f === 'user' ? 'the front camera' : 'a camera');
    for (const e of events.slice(0, LIMITS.asks)) {
      if (e.event === 'asked') did.push(`the page asked for ${e.exact ? `exactly ${facingWords(e.facing)}` : facingWords(e.facing)}${e.width || e.height ? ` at ${e.width || '?'}x${e.height || '?'}` : ''}${e.frame ? ' (from an embedded frame)' : ''}`);
      else if (e.event === 'started') did.push(`it got ${e.camera}, ${e.width}x${e.height} at ${e.rate} frames a second`);
      else if (e.event === 'refused') did.push(`it was refused: ${e.why}`);
      else if (e.event === 'stopped') did.push('the page stopped the camera');
      else if (e.event === 'resized') did.push(`the page changed what it wants of the camera while filming; it now gets ${e.width}x${e.height}`);
      else if (e.event === 'taken') did.push(`the camera was taken from the page while it was filming (${e.why}): its video ended, as it does in a browser`);
      else if (e.event === 'sound') did.push('it asked for the microphone too, and got the picture only: there is no microphone here');
      else if (e.event === 'unsupported') did.push('this browser build cannot film a canvas, so no camera stream could be made');
    }
    const notes = [];
    if (seen.some((r) => r.unavailable)) notes.push('this page is not served securely (http), so no browser offers it a camera at all');
    if (waiting) notes.push(`the page is waiting for an answer to the camera question: answer with "camera allow" or "camera deny"`);
    const line = `${ANSWER_WORDS[this.state.answer]}; it shows ${showsInWords(this.state)}; ${feeds.length ? `${feeds.length === 1 ? 'the page is filming' : `${feeds.length} streams are running`} (${feeds.map((f) => `${f.width}x${f.height}`).join(', ')})` : waiting ? 'the page is waiting for the answer' : 'the page is not filming'}`;
    const res = { line, answer: this.state.answer, shows: this.state.sources.map((s) => s.name), look: this.state.look, filming: feeds, waiting };
    if (did.length) res.did = did;
    if (notes.length) res.notes = notes;
    return res;
  }

  // For the conditions stamp: the camera is a stand-in, and says so.
  stamp() { return this.state.answer === 'allow' ? `shows ${showsInWords(this.state)}` : { deny: 'denied', ask: 'question left open', none: 'none', busy: 'in use' }[this.state.answer]; }
}
