// Actions carried out at a person's pace, on the machine that runs the browser.
//
// A person does not teleport the pointer, type forty characters in the same millisecond, or scroll in one jump,
// and pages react to exactly those differences: menus that open on hover and close when the pointer leaves the
// path to them, fields that validate while typing, drag and drop, things that load as they scroll into view.
// Timing like that cannot be steered step by step across a network, so one command states the intent ("hover
// this until its menu opens", "drag this there") and this file carries it out with the timing of a hand:
//
//   move     the pointer travels a slightly curved path, speeding up and slowing down, longer for longer distances
//   click    travel there, settle, press, hold a moment, release
//   hover    travel there and stay until something appears (or a given element does), and say how long that took
//   type     click into the field, then keys with a rhythm: slower after spaces and punctuation, the odd pause
//   drag     press on one thing, carry it along a path, hold over the target, release
//   scroll   in strokes, each a burst of wheel movement that tails off, with a pause between strokes
//
// The first half plans (pure functions with a seeded random source, so a plan can be tested and repeated); the
// second half performs a plan with the browser's real mouse, keyboard and wheel input.
//
// What it is not: a way to pass as a person to a site that tries to tell. The input is real browser input with
// human timing, for seeing how a page behaves when used like that.

export function seeded(seed = Date.now()) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const between = (rand, lo, hi) => lo + (hi - lo) * rand();
// Roughly bell-shaped around 1, never below 0.45: how much longer or shorter than usual one gap is.
const spread = (rand, s = 0.3) => Math.max(0.45, 1 + s * (rand() + rand() + rand() - 1.5) * 1.4);

// A pointer path from one point to another: [{ x, y, t }] with t in ms from the start.
// Longer distances take longer (as in Fitts's law), the path bows a little to one side, speed rises then falls,
// and a long move overshoots slightly and comes back.
export function movePlan(from, to, { rand = seeded(), targetSize = 40, step = 12 } = {}) {
  const dx = to.x - from.x, dy = to.y - from.y, dist = Math.hypot(dx, dy);
  if (dist < 2) return { ms: 0, points: [{ x: to.x, y: to.y, t: 0 }] };
  const ms = Math.round(Math.min(1500, Math.max(140, 130 + 150 * Math.log2(dist / Math.max(8, targetSize) + 1))) * spread(rand, 0.25));
  const nx = -dy / dist, ny = dx / dist, side = rand() < 0.5 ? -1 : 1;
  const bow1 = dist * between(rand, 0.04, 0.16) * side, bow2 = dist * between(rand, 0.02, 0.1) * side;
  const over = dist > 300 ? between(rand, 3, 10) : 0;
  const aim = { x: to.x + (dx / dist) * over, y: to.y + (dy / dist) * over };
  const c1 = { x: from.x + dx * 0.3 + nx * bow1, y: from.y + dy * 0.3 + ny * bow1 }, c2 = { x: from.x + dx * 0.72 + nx * bow2, y: from.y + dy * 0.72 + ny * bow2 };
  const points = [];
  for (let t = step; t < ms; t += step) {
    const u = t / ms, s = u * u * u * (10 - 15 * u + 6 * u * u), r = 1 - s;   // slow, fast, slow
    points.push({
      x: r * r * r * from.x + 3 * r * r * s * c1.x + 3 * r * s * s * c2.x + s * s * s * aim.x + between(rand, -0.4, 0.4),
      y: r * r * r * from.y + 3 * r * r * s * c1.y + 3 * r * s * s * c2.y + s * s * s * aim.y + between(rand, -0.4, 0.4), t,
    });
  }
  points.push({ x: aim.x, y: aim.y, t: ms });
  let total = ms;
  if (over) { total += Math.round(between(rand, 70, 130)); points.push({ x: to.x, y: to.y, t: total }); }
  return { ms: total, points };
}

// Key by key: [{ key, wait }] where wait is the pause in ms before that key.
// About `wpm` words a minute on average; slower after a space or punctuation, quicker for a doubled letter,
// and now and then a longer pause at the start of a word. Never longer than `maxMs` in all.
export function typePlan(text, { rand = seeded(), wpm = 52, maxMs = 20000 } = {}) {
  const base = 60000 / (wpm * 5);
  const keys = [...String(text)];
  let prev = '';
  const plan = keys.map((key, i) => {
    let wait = base * spread(rand, 0.42);
    if (i === 0) wait = between(rand, 120, 260);
    else if (/[.,!?;:]/.test(prev)) wait *= 2.1;
    else if (prev === ' ') wait *= rand() < 0.07 ? between(rand, 3, 6) : 1.35;
    else if (key === prev) wait *= 0.72;
    else if (/[A-Z0-9@#$%^&*()_+{}|:"<>?~]/.test(key)) wait *= 1.3;     // a reach, or Shift
    prev = key;
    return { key, wait: Math.round(wait) };
  });
  const total = plan.reduce((s, k) => s + k.wait, 0);
  const scale = total > maxMs ? maxMs / total : 1;
  if (scale < 1) for (const k of plan) k.wait = Math.max(8, Math.round(k.wait * scale));
  return { ms: plan.reduce((s, k) => s + k.wait, 0), keys: plan, hurried: scale < 1 };
}

// Scrolling by `distance` px (negative = up) as a hand does it: strokes of wheel movement that start fast and
// tail off, with a pause between strokes. [{ dy, wait }], wait = ms before that wheel event.
export function scrollPlan(distance, { rand = seeded(), viewportHeight = 800 } = {}) {
  const sign = distance < 0 ? -1 : 1;
  // Up, not to the nearest: a page can stand at half a pixel, and a scroll to its end must not stop short of it.
  let left = Math.ceil(Math.abs(distance) - 0.01);
  const ticks = [];
  let first = true;
  while (left > 0) {
    const stroke = Math.min(left, Math.round(viewportHeight * between(rand, 0.4, 0.75)));
    const n = Math.min(stroke, Math.max(3, Math.round(between(rand, 8, 14) * Math.min(1, stroke / 200))));
    // Weights that fall away like a flick losing speed.
    const w = Array.from({ length: n }, (_, i) => Math.exp(-3.2 * i / n) * between(rand, 0.85, 1.15));
    const sum = w.reduce((a, b) => a + b, 0);
    // Every movement goes the stroke's way and is at least a pixel. What rounding leaves over or takes too much is
    // settled on the largest movement, never by a last movement the other way: at the end of a page the browser
    // cuts the excess off, and one pixel back would then leave the page a pixel away from its end.
    const dys = w.map((x) => Math.max(1, Math.round(stroke * x / sum)));
    for (let over = dys.reduce((a, b) => a + b, 0) - stroke; over !== 0;) {
      const k = dys.indexOf(Math.max(...dys)), take = over > 0 ? Math.min(over, dys[k] - 1) : over;
      dys[k] -= take; over -= take;
    }
    dys.forEach((dy, i) => {
      ticks.push({ dy: sign * dy, wait: Math.round(i === 0 ? (first ? 0 : between(rand, 260, 620)) : between(rand, 11, 22) + i * 1.5) });
    });
    left -= stroke;
    first = false;
  }
  return { ms: ticks.reduce((s, t) => s + t.wait, 0), ticks, strokes: ticks.filter((t, i) => i === 0 || t.wait > 200).length };
}

// ---------------------------------------------------------------------------- performing
// io: { mouse: { move(x, y), down(), up(), wheel(dx, dy) }, keyboard, sleep, viewport(), evaluate(fn, arg) }
// The pointer's last position is remembered between actions, so one action continues where the last one ended
// (hover a menu, then move on to an item in it, as a hand would).
export class Hand {
  constructor({ seed } = {}) { this.rand = seeded(seed); this.at = null; }
  forget() { this.at = null; }

  async start(io) {
    if (this.at) return this.at;
    const vp = await io.viewport();
    // Somewhere a resting hand leaves the pointer: lower middle of the window.
    this.at = { x: vp.width * between(this.rand, 0.35, 0.65), y: vp.height * between(this.rand, 0.55, 0.8) };
    await io.mouse.move(this.at.x, this.at.y);
    return this.at;
  }

  async follow(io, plan) {
    const t0 = Date.now();
    for (const p of plan.points) {
      const due = t0 + p.t - Date.now();
      if (due > 1) await io.sleep(due);
      await io.mouse.move(p.x, p.y);
    }
    const last = plan.points[plan.points.length - 1];
    this.at = { x: last.x, y: last.y };
  }

  async move(io, to, opts = {}) {
    const from = await this.start(io);
    const plan = movePlan(from, to, { rand: this.rand, ...opts });
    await this.follow(io, plan);
    return { ms: plan.ms, from: round(from), to: round(to), distance: Math.round(Math.hypot(to.x - from.x, to.y - from.y)) };
  }

  async click(io, to, opts = {}) {
    const moved = await this.move(io, to, opts);
    await io.sleep(between(this.rand, 60, 150));       // the eye confirms the pointer is on it
    await io.mouse.down();
    const held = Math.round(between(this.rand, 55, 120));
    await io.sleep(held);
    await io.mouse.up();
    return { ...moved, heldMs: held };
  }

  // Stay over `to` until `appeared()` says so (checked about twelve times a second), at most `timeout` ms.
  async hoverUntil(io, to, appeared, { timeout = 3000, ...opts } = {}) {
    const moved = await this.move(io, to, opts);
    const t0 = Date.now();
    let found = false;
    while (!(found = await appeared()) && Date.now() - t0 < timeout) await io.sleep(80);
    return { ...moved, appeared: found, waitedMs: Date.now() - t0 };
  }

  async type(io, text, opts = {}) {
    const plan = typePlan(text, { rand: this.rand, ...opts });
    for (const k of plan.keys) {
      await io.sleep(k.wait);
      if (k.key === '\n') await io.keyboard.press('Enter'); else await io.keyboard.type(k.key);
    }
    return { ms: plan.ms, keys: plan.keys.length, ...(plan.hurried ? { hurried: 'the text is long, so the pace was raised to finish within 20 s' } : {}) };
  }

  async drag(io, from, to, opts = {}) {
    await this.move(io, from, opts);
    await io.sleep(between(this.rand, 80, 160));
    await io.mouse.down();
    await io.sleep(between(this.rand, 90, 180));          // a press that turns into a drag, not a click
    // Carrying something is slower and steadier than a free move.
    const carry = movePlan(from, to, { rand: this.rand, ...opts });
    for (const p of carry.points) p.t = Math.round(p.t * 1.6);
    carry.ms = Math.round(carry.ms * 1.6);
    await this.follow(io, carry);
    await io.sleep(between(this.rand, 120, 260));         // over the target, before letting go
    await io.mouse.up();
    return { ms: carry.ms, from: round(from), to: round(to), distance: Math.round(Math.hypot(to.x - from.x, to.y - from.y)) };
  }

  async scroll(io, distance, opts = {}) {
    const vp = await io.viewport();
    const plan = scrollPlan(distance, { rand: this.rand, viewportHeight: vp.height, ...opts });
    await this.start(io);
    for (const t of plan.ticks) { if (t.wait) await io.sleep(t.wait); await io.mouse.wheel(0, t.dy); }
    return { ms: plan.ms, distance: Math.round(distance), strokes: plan.strokes };
  }
}
const round = (p) => ({ x: Math.round(p.x), y: Math.round(p.y) });

// Runs in the page: how many things are on show that usually appear on hover or press (menus, tooltips, popovers,
// expanded controls), plus how many elements are visible at all. A rise in either means "something appeared".
export const appearedProbe = () => {
  const seen = (el) => { if (el.checkVisibility) return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }); const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  let popups = 0, visible = 0;
  for (const el of document.querySelectorAll('[role=menu],[role=listbox],[role=tooltip],[role=dialog],[aria-expanded=true],[popover],details[open],.dropdown-menu,.submenu,.tooltip,ul ul')) {
    if (seen(el) && !(el.matches('[popover]') && !el.matches(':popover-open'))) popups++;
  }
  const all = document.body ? document.body.getElementsByTagName('*') : [];
  if (all.length <= 4000) for (const el of all) { if (seen(el)) visible++; }
  return { popups, visible };
};
