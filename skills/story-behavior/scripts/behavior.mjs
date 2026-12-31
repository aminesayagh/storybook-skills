#!/usr/bin/env node
// Does a component behave right with a real mouse and keyboard? For each story, on a production build,
// one copy of each element a person points at is hovered, and its animations are watched. Pass or fail.
//
//   node behavior.mjs --project DIR [--story ID]... [--changed] [--actions FILE.json] [--static DIR]
//                     [--exceptions "<vault>/Projects/<project>/Design rules.md"]
//   node behavior.mjs --check [--project DIR]     (self-check on an invented page)
//
// --project, --story, --changed, --static, --actions: as in story-performance/scripts/perf.mjs.
//             Here the actions (clicks) are only watched for their animation.
// --exceptions  the project's Design rules.md: its "## Behavior exceptions" table
//             | Story | Element | Check | Reason |   (story id or *, element as printed, e.g. button "Water")
//
// Checks (their names, for exceptions): change, shift, leave, tooltip, name, focus, end, smooth, motion.
// Failures are printed as each story ends. Exit 0 all right, 1 a failure, or a story that could not be checked.
import { readFileSync, writeFileSync, mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { opt, project, playwright, serve, run, withStories } from '../../story-performance/scripts/perf.mjs';

const TIP = 1000, END = 1000, FRAME = 34, WAIT = 5000; // ms (validated by the user, 2026-12-26)
const PAGES = 4; // pages side by side, for every check but smooth, which needs the machine to itself
const VIEW = { width: 1024, height: 900 }, AWAY = [VIEW.width - 1, VIEW.height - 1]; // the mouse rests there

const SAY = {
  change: (x) => (x.disabled ? 'it changes when the mouse is over it, though it is disabled' : 'nothing changes when the mouse is over it, apart from the cursor'),
  shift: (x) => `hovering it moves other parts of the component (${x.detail})`,
  leave: () => "it doesn't go back to how it was when the mouse leaves",
  tooltip: () => `an icon-only button shows no tooltip within ${TIP / 1000} s`,
  name: () => 'an icon-only button has no name for screen readers',
  focus: (x) => (x.detail === 'unreachable' ? "what shows on hover can't be reached with the keyboard" : "what shows on hover doesn't show on keyboard focus"),
  end: () => `its animation is still running after ${END / 1000} s`,
  smooth: (x) => `the screen jumps while it changes (${x.detail})`,
  motion: (x) => `something still moves with reduced motion on (${x.detail})`,
};

// Before the page's scripts: the story's area is #storybook-root, and the floating parts a library puts
// directly in the page (toasts, menus, dialogs, popovers), not inside it. Storybook's own elements are left out.
export const ROOTS = () => {
  window.__sbRoots = () => {
    const main = document.querySelector('#storybook-root');
    const floating = [...document.body.children].filter((n) => n !== main && !/^(SCRIPT|STYLE|LINK|NOSCRIPT|TEMPLATE)$/.test(n.tagName)
      && !/^storybook-/.test(n.id) && ![...n.classList].some((c) => c.startsWith('sb-')));
    return [main, ...floating].filter(Boolean);
  };
};

// In the page: tags every element a person points at; one key per kind of element (tag, role, classes).
const COLLECT = () => {
  const roots = window.__sbRoots(), main = roots[0];
  const sel = 'button, a[href], summary, [role=button], [role=link], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=tab], [role=checkbox], [role=radio], [role=switch]';
  const pointer = (n) => n && getComputedStyle(n).cursor === 'pointer';
  // What a person can point at: a size, visible, not inert, and not see-through (opacity 0 on it or around it).
  // pointer-events: none (a disabled button, often): nobody can hover it, so it is not checked.
  const shown = (n) => { const r = n.getBoundingClientRect(), s = getComputedStyle(n); if (!(r.width > 0 && r.height > 0 && s.visibility === 'visible' && s.pointerEvents !== 'none') || n.closest('[inert]')) return false;
    for (let a = n; a && a !== document.body; a = a.parentElement) if (+getComputedStyle(a).opacity === 0) return false; return true; };
  const list = roots.flatMap((r) => [...r.querySelectorAll('*')]).filter((n) => (n.matches(sel) || (pointer(n) && !pointer(n.parentElement))) && shown(n));
  const keyOf = (n) => `${n.tagName.toLowerCase()}|${n.getAttribute('role') ?? ''}|${[...n.classList].sort().join('.')}`;
  return list.map((n, i) => {
    n.dataset.sbBehavior = i;
    const tag = n.tagName.toLowerCase();
    const role = n.getAttribute('role') || ({ button: 'button', a: 'link', summary: 'button' }[tag] ?? 'element');
    const labelled = n.getAttribute('aria-labelledby')?.split(' ').map((x) => document.getElementById(x)?.textContent).join(' ');
    const name = (n.getAttribute('aria-label') || labelled || n.textContent || n.getAttribute('title') || n.querySelector('img[alt]')?.alt || n.querySelector('svg title')?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    // An icon is an svg, or a small picture; a photo in a button is not an icon.
    const iconOnly = !n.textContent.trim() && (!!n.querySelector('svg') || [...n.querySelectorAll('img')].some((m) => m.getBoundingClientRect().width <= 24));
    let up = n.parentElement; while (up && !list.includes(up)) up = up.parentElement;
    return { i, key: keyOf(n), parentKey: up ? keyOf(up) : null, label: name ? `${role} "${name}"` : `${role} (no name)`, named: !!name, iconOnly,
      disabled: n.disabled === true || n.getAttribute('aria-disabled') === 'true', floating: !main?.contains(n) };
  });
};

// In the page: what the element, its inside and its ancestors look like, and where everything else is.
const SNAP = (i) => {
  const PROPS = ['color', 'background-color', 'background-image', 'border-top-color', 'border-bottom-color', 'border-left-color', 'border-right-color', 'opacity', 'visibility', 'display', 'box-shadow', 'text-decoration-line', 'transform', 'outline-style', 'outline-color', 'filter', 'fill', 'stroke', 'width', 'height'];
  const roots = window.__sbRoots(), all = roots.flatMap((r) => [...r.querySelectorAll('*')]), el = document.querySelector(`[data-sb-behavior="${i}"]`);
  const inside = [...el.querySelectorAll('*')], up = [];
  for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) up.push(n);
  const style = (n) => { const s = getComputedStyle(n); return PROPS.map((p) => s.getPropertyValue(p)).join('|'); };
  const seen = (n) => { const s = getComputedStyle(n), r = n.getBoundingClientRect(); return s.display !== 'none' && s.visibility === 'visible' && +s.opacity > 0 && r.width > 0 && r.height > 0; };
  const group = new Set([el, ...inside, ...up]);
  // Layout boxes (offset*), which ignore transforms: a spinner turning is not a part moving.
  const others = all.filter((n) => n instanceof HTMLElement && !group.has(n) && !n.closest('[role=tooltip]'));
  // Boxes holding a text cut with an ellipsis (the text itself or any box around it, up to the root).
  const cut = new Set();
  for (const t of all) if (getComputedStyle(t).textOverflow === 'ellipsis') for (let n = t; n && !roots.includes(n); n = n.parentElement) cut.add(n);
  // Visible to a person: its own and every ancestor's opacity above 0, visibility visible, a size.
  const visible = (n) => { if (!n.offsetWidth || !n.offsetHeight || getComputedStyle(n).visibility !== 'visible') return false; for (let a = n; a && a !== document.body; a = a.parentElement) if (+getComputedStyle(a).opacity === 0) return false; return true; };
  return {
    styles: [el, ...inside, ...up].map(style),
    seen: inside.map(seen),
    boxes: others.map((n) => [n.tagName.toLowerCase() + (n.textContent.trim() ? ` "${n.textContent.trim().slice(0, 20)}"` : ''), n.offsetLeft, n.offsetTop, n.offsetWidth, n.offsetHeight,
      cut.has(n), visible(n)]),
  };
};
// A part moved when its place or height changed. A text cut with an ellipsis, or a box holding one,
// may get narrower to make room for an icon: same place, same height, nothing jumps.
const moved = (a, b) => a[1] !== b[1] || a[2] !== b[2] || a[4] !== b[4] || (a[3] !== b[3] && !a[5]);

const FRAMES = () => { const w = window; w.__fr = []; let t = performance.now(); const f = (n) => { if (!w.__fr) return; w.__fr.push(n - t); t = n; requestAnimationFrame(f); }; requestAnimationFrame(f); };
const ANIMS = (i) => {
  const el = i == null ? null : document.querySelector(`[data-sb-behavior="${i}"]`);
  const MOVE = /^(transform|translate|scale|rotate|width|height|top|left|right|bottom|inset|margin)/;
  const name = (a) => { const n = a.effect?.target; if (!n) return 'animation'; const c = typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/)[0] : ''; return (n.getAttribute('role') === 'tooltip' ? 'tooltip ' : '') + n.tagName.toLowerCase() + c; };
  // Time-based animations only: a scroll-driven one (animation-timeline) always "runs" and never ends.
  const running = document.getAnimations().filter((a) => a.playState === 'running' && a.timeline instanceof DocumentTimeline);
  const finite = running.filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
  const props = (a) => (a.transitionProperty ? [a.transitionProperty] : (a.effect?.getKeyframes() ?? []).flatMap((k) => Object.keys(k)));
  return {
    finite: finite.length,
    endless: running.filter((a) => a.effect?.getComputedTiming().endTime === Infinity).map(name),
    moving: finite.flatMap((a) => props(a).filter((p) => MOVE.test(p)).map((p) => ({ what: `${p} on ${name(a)}`, outside: !!el && !el.contains(a.effect?.target) }))),
  };
};
// Run in the page, so each is whole: no outside names.
const TIPS = () => [...document.querySelectorAll('[role=tooltip]')].some((n) => { const s = getComputedStyle(n), r = n.getBoundingClientRect(); return r.width > 0 && s.display !== 'none' && s.visibility === 'visible' && +s.opacity > 0; });
const NOTIPS = () => ![...document.querySelectorAll('[role=tooltip]')].some((n) => { const s = getComputedStyle(n), r = n.getBoundingClientRect(); return r.width > 0 && s.display !== 'none' && s.visibility === 'visible' && +s.opacity > 0; });

// Waits until no finite animation runs, up to `limit` ms; tells whether they ended.
async function settle(p, limit) {
  const t = Date.now(); await p.waitForTimeout(50);
  for (;;) {
    const a = await p.evaluate(ANIMS);
    if (!a.finite) return { ended: true, endless: a.endless };
    if (Date.now() - t > limit) return { ended: false, endless: a.endless };
    await p.waitForTimeout(50);
  }
}
const until = async (p, fn, limit) => { const t = Date.now(); for (;;) { if (await p.evaluate(fn)) return true; if (Date.now() - t > limit) return false; await p.waitForTimeout(50); } };
// Waits until no box of the story moves for 100 ms, up to `limit` ms: a size animated by JavaScript
// (a layout animation of an animation library) is no animation for settle().
const STEADY = (limit) => new Promise((done) => {
  const t0 = performance.now();
  const sig = () => window.__sbRoots().flatMap((r) => [...r.querySelectorAll('*')]).map((n) => `${n.offsetLeft},${n.offsetTop},${n.offsetWidth},${n.offsetHeight}`).join(';');
  let last = sig(), since = t0;
  const tick = (t) => { const s = sig(); if (s !== last) { last = s; since = t; } if (t - since >= 100 || t - t0 > limit) done(); else requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
});
// The mouse away, and the page calm again: animations over, boxes still and no tooltip left (some close late),
// so that nothing of this element is seen while the next one is hovered.
async function calm(p) { await p.mouse.move(...AWAY); await settle(p, 5000); await until(p, NOTIPS, 2000); await settle(p, 5000); await p.evaluate(STEADY, 1000); }
const jumps = async (p) => { const f = (await p.evaluate(() => { const r = window.__fr.slice(1); window.__fr = null; return r; })).filter((x) => x > FRAME); return f.length ? `${f.length} frame${f.length > 1 ? 's' : ''} over ${FRAME} ms, longest ${Math.round(Math.max(...f))} ms` : ''; };

// Before the page's scripts: catch Storybook's channel as it is set, to know when the story,
// its play function included, has finished rendering ('storyRendered', or an error).
export const WATCH = () => {
  let ch; Object.defineProperty(window, '__STORYBOOK_ADDONS_CHANNEL__', { configurable: true, get: () => ch, set: (v) => {
    ch = v; window.__sbChannel = true; const done = () => { window.__sbDone = true; };
    ['storyRendered', 'storyErrored', 'storyThrewException', 'playFunctionThrewException', 'storyMissing'].forEach((e) => v?.on?.(e, done)); } });
};

async function open(browser, base, id, reduce) {
  const p = await browser.newPage({ viewport: VIEW });
  await p.addInitScript(WATCH);
  await p.addInitScript(ROOTS);
  if (reduce) await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.goto(`${base}/iframe.html?id=${encodeURIComponent(id)}&viewMode=story`);
  await p.locator('#storybook-root > *').first().waitFor({ timeout: 30000 });
  await p.waitForFunction(() => window.__sbDone || !window.__sbChannel, null, { timeout: 30000 });
  await p.evaluate(COLLECT);
  await calm(p);
  return p;
}
// Runs `each` for every element, spread over a few pages side by side.
async function spread(browser, base, id, els, reduce, each) {
  const parts = Array.from({ length: PAGES }, (_, k) => els.filter((_, n) => n % PAGES === k)).filter((x) => x.length);
  await Promise.all(parts.map(async (part) => { const p = await open(browser, base, id, reduce); try { for (const x of part) await guard(p, x, each); } finally { await p.close(); } }));
}

// An element the story itself replaced or removed is noted as gone; the others are still checked.
let gone = null, stuck = null; // per story: elements replaced by the story; elements that couldn't be checked
async function guard(p, x, each) {
  try { await each(p, x); } catch (e) {
    const missing = await p.evaluate((i) => !document.querySelector(`[data-sb-behavior="${i}"]`), x.i).catch(() => false);
    if (missing) gone.add(x.label); else stuck.add(`${x.label}, ${e.message.split('\n')[0].slice(0, 120)}`);
    await calm(p).catch(() => {});
  }
}

async function hover(p, x, fail, endless) {
  const at = p.locator(`[data-sb-behavior="${x.i}"]`);
  const s0 = await p.evaluate(SNAP, x.i);
  await at.hover({ timeout: WAIT });
  const s = await settle(p, END); s.endless.forEach((e) => endless.add(e));
  if (!s.ended) fail(x, 'end');
  if (x.iconOnly) {
    if (!x.named) fail(x, 'name');
    if (!(await until(p, TIPS, TIP))) fail(x, 'tooltip');
  }
  const s1 = await p.evaluate(SNAP, x.i);
  if (s1.styles.some((v, k) => v !== s0.styles[k]) === x.disabled) fail(x, 'change');
  // Only parts seen in both states: one that appears (opacity 0 at rest, then in the flow) doesn't jump.
  const m = s1.boxes.filter((b, k) => s0.boxes[k] && b[6] && s0.boxes[k][6] && moved(s0.boxes[k], b));
  const names = [...new Set(m.map((b) => b[0]))];
  if (m.length) fail(x, 'shift', names.slice(0, 2).join(', ') + (names.length > 2 ? ` and ${names.length - 2} more` : ''));
  await calm(p);
  if ((await p.evaluate(SNAP, x.i)).styles.some((v, k) => v !== s0.styles[k])) fail(x, 'leave');
  // What showed on hover must show on focus: of the element, or of something focusable inside it.
  const shown = s1.seen.map((v, k) => v && !s0.seen[k]);
  if (!shown.some(Boolean)) return;
  const n = await p.evaluate((i) => { const el = document.querySelector(`[data-sb-behavior="${i}"]`); document.querySelectorAll('[data-sb-focus]').forEach((f) => f.removeAttribute('data-sb-focus'));
    const can = [el, ...el.querySelectorAll('*')].filter((f) => f.tabIndex >= 0 && !f.disabled); can.forEach((f, k) => { f.dataset.sbFocus = k; }); return can.length; }, x.i);
  if (!n) return fail(x, 'focus', 'unreachable');
  for (let k = 0; k < n; k++) {
    await p.keyboard.press('Shift'); await p.locator(`[data-sb-focus="${k}"]`).focus(); await settle(p, END);
    const s3 = await p.evaluate(SNAP, x.i);
    await p.evaluate(() => document.activeElement?.blur()); await calm(p);
    if (!shown.some((v, j) => v && !s3.seen[j])) return;
  }
  fail(x, 'focus');
}

// Reduced motion: nothing moves or changes size on hover, tooltips included; a fade is fine.
async function still(p, x, fail) {
  await p.locator(`[data-sb-behavior="${x.i}"]`).hover({ timeout: WAIT });
  const own = new Set(), out = new Set(), t = Date.now();
  while (Date.now() - t < TIP + 300) { (await p.evaluate(ANIMS, x.i)).moving.forEach((m) => (m.outside ? out : own).add(m.what)); await p.waitForTimeout(50); }
  if (own.size) fail(x, 'motion', [...own].join(', '));
  // A part outside the element (a shared tooltip) is one fault, however many kinds of element show it.
  for (const m of out) fail(x, 'motion', m, m);
  await calm(p);
}

async function smooth(p, x, fail) {
  await p.evaluate(FRAMES); await p.locator(`[data-sb-behavior="${x.i}"]`).hover({ timeout: WAIT }); await settle(p, END);
  const j = await jumps(p); if (j) fail(x, 'smooth', j);
  await calm(p);
}

async function story(browser, base, id, acts) {
  const fails = [], endless = new Set(); gone = new Set(); stuck = new Set();
  const p0 = await open(browser, base, id, false);
  const els = await p0.evaluate(COLLECT); await p0.close();
  // One copy of each kind of element: an "all variations" story repeats them many times.
  const copies = {}; els.forEach((x) => { copies[x.key] = (copies[x.key] ?? 0) + 1; });
  const one = els.filter((x, n) => els.findIndex((y) => y.key === x.key) === n);
  const fail = (x, check, detail, part) => fails.push({ id, i: x.i, label: x.label, floating: x.floating, key: x.key, parentKey: x.parentKey, copies: copies[x.key] ?? 1, check, disabled: x.disabled, detail, part });
  await spread(browser, base, id, one, false, (p, x) => hover(p, x, fail, endless));
  await spread(browser, base, id, one, true, (p, x) => still(p, x, fail));
  const p = await open(browser, base, id, false);
  try { for (const x of one) await guard(p, x, (q, y) => smooth(q, y, fail)); } finally { await p.close(); }
  // Clicks from --actions: watched for their animation only (their result is the story's own test).
  for (const a of acts) {
    const q = await open(browser, base, id, false), x = { label: `click "${a.name ?? a.type}"`, key: `click ${a.name}` };
    try {
      for (const b of a.before ?? []) await run(q, b);
      await q.evaluate(FRAMES); await run(q, { ...a, wait: 0 });
      const s = await settle(q, END - 300); s.endless.forEach((e) => endless.add(e));
      if (!s.ended) fail(x, 'end');
      const j = await jumps(q); if (j) fail(x, 'smooth', j);
    } finally { await q.close(); }
  }
  // A box around a button, the button and its icon often fail for the same reason: keep the outer one.
  const kept = fails.filter((f) => !(f.parentKey && fails.some((g) => g.key === f.parentKey && g.check === f.check)))
    .filter((f, n, all) => { if (!f.part) return true; const same = all.filter((g) => g.part === f.part).sort((a, b) => a.i - b.i); f.kinds = same.length; return same[0] === f; }); // the first in the page, whatever page saw it first
  return { id, fails: kept, endless: [...endless].map((e) => `${id}: ${e}`), gone: [...gone].map((g) => `${id}: ${g}`), stuck: [...stuck].map((g) => `${id}: could not check ${g}`), count: els.length, kinds: one.length };
}

export async function inspect(pw, base, ids, actions = {}, onStory = () => {}) {
  const browser = await pw.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  const res = { fails: [], endless: [], gone: [], broken: [], count: 0, stories: ids.length };
  try {
    for (const id of ids) {
      try {
        const r = await story(browser, base, id, actions[id] ?? []);
        res.fails.push(...r.fails); res.endless.push(...r.endless); res.gone.push(...r.gone); res.broken.push(...r.stuck); res.count += r.count; onStory(r);
      } catch (e) {
        const b = `${id}: could not check, ${e.message.split('\n')[0].slice(0, 160)}`; res.broken.push(b); onStory({ id, broken: b });
        for (const c of browser.contexts()) await c.close();
      }
    }
  } finally { await browser.close(); }
  return res;
}

// The "## Behavior exceptions" table of the project's Design rules.md, in the notes vault.
export function exceptions(md) {
  const part = md.split(/^## /m).find((s) => /^Behavior exceptions\b/i.test(s)) ?? '';
  return part.split('\n').filter((l) => l.trim().startsWith('|')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim().replace(/^`|`$/g, '')))
    .filter((c) => c.length >= 4 && !/^-+$/.test(c[0]) && c[0].toLowerCase() !== 'story')
    .map(([story, element, check, reason]) => ({ story, element, check, reason }));
}
const excused = (f, list) => list.some((e) => (e.story === '*' || e.story === f.id) && (e.element === '*' || e.element === f.label) && e.check === f.check && e.reason);
const line = (f) => `- ${f.id}, ${f.label}${f.floating ? ' (in a floating part, outside the story)' : ''}${f.kinds > 1 ? ` (seen on ${f.kinds} kinds of elements)` : f.copies > 1 ? ` (and its ${f.copies - 1} other copies)` : ''}: ${SAY[f.check](f)}  [${f.check}]`;

// Printed as each story ends, so that a stopped run keeps what was done.
export const storyLines = (r, list = []) => (r.broken ? [`- ${r.broken}`] : [...r.fails.filter((f) => !excused(f, list)).map(line), ...r.stuck.map((b) => `- ${b}`)]);

export function report(res, list = []) {
  const fails = res.fails.filter((f) => !excused(f, list)), skipped = res.fails.length - fails.length, out = [];
  const bad = fails.length + res.broken.length;
  if (bad) out.push(`${bad} problem${bad > 1 ? 's' : ''} (listed above). Everything else passed: ${res.count} elements in ${res.stories} stories, on hover, leaving, focus, tooltips, animations and reduced motion.`);
  else out.push(`${res.count === 1 ? 'The 1 element' : `All ${res.count} elements`} of ${res.stories === 1 ? 'the story' : `${res.stories} stories`} ${res.count === 1 ? 'behaves' : 'behave'} right on hover, on focus and in their animations.`);
  if (res.gone.length) out.push(`Gone before they could be checked (the story replaced them): ${res.gone.join('; ')}.`);
  if (res.endless.length) out.push(`Endless animations, not failed: ${[...new Set(res.endless)].join('; ')}.`);
  if (skipped) out.push(`${skipped} known exception${skipped > 1 ? 's' : ''} from the project's Design rules.md left out.`);
  return { text: out.join('\n'), failed: bad > 0, fails };
}

async function main() {
  const pw = playwright();
  if (!pw) { console.error(`No Playwright in ${project}/node_modules: install it in the project, or pass --project.`); process.exitCode = 1; return; }
  const actions = opt('--actions') ? JSON.parse(readFileSync(opt('--actions'), 'utf8')) : {};
  const list = opt('--exceptions') ? exceptions(readFileSync(opt('--exceptions'), 'utf8')) : [];
  const res = await withStories((base, ids) => inspect(pw, base, ids, actions, (r) => storyLines(r, list).forEach((l) => console.log(l))));
  const r = report(res, list); console.log(r.text); process.exitCode = r.failed ? 1 : 0;
}

// Self-check: an invented garden component, one story where all is right, one with one fault per check.
async function check() {
  const pw = playwright();
  if (!pw) { console.log(`skipped: no Playwright in ${project} (pass --project DIR)`); return; }
  const dir = mkdtempSync(join(tmpdir(), 'story-behavior-check-'));
  const icon = '<svg width="16" height="16"><rect width="16" height="16"/></svg>';
  const photo = `<img alt="Greenhouse" width="80" height="60" src="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="green"/></svg>')}">`;
  const css = `button{background:#eee;border:0;padding:6px;margin:4px;font:14px sans-serif}
    .ok{transition:background .15s}.ok:hover,.ok:focus-visible{background:#ccc}
    .icon:hover{background:#ccc}.tip{position:absolute;opacity:0;pointer-events:none;transition:opacity .2s .5s}
    .icon:hover+.tip,.icon:focus-visible+.tip{opacity:1;transition-delay:0s}
    .row{cursor:pointer;padding:6px}.act{opacity:0}.row:hover .act,.row:focus-visible .act{opacity:1}
    .card{cursor:pointer;padding:6px}.card:hover .act,.card:focus-within .act{opacity:1}
    .txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}.star{display:none}.pin:hover .star,.pin:focus-visible .star{display:inline}
    .lift{transition:transform .2s}.lift:hover{transform:translateY(-2px)}@media (prefers-reduced-motion:reduce){.lift{transition:none}}
    .spin{width:10px;height:10px;background:#888;animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(1turn)}}
    .grow:hover{padding:14px}.slow{transition:background 3s}.slow:hover{background:#999}.jank:hover{background:#ccc}.on{background:#bbb}
    .harvest{transition:transform .2s,background .15s}.harvest:hover{transform:translateY(-2px);background:#ccc}
    .zt{position:absolute;opacity:0;transform:scale(.9);transition:opacity .15s,transform .15s;pointer-events:none}.zt.open{opacity:1;transform:none}
    .wrap{display:flex;flex:1;min-width:0}
    .list{height:60px;overflow-y:auto;scroll-timeline:--list}.shade{height:4px;background:#000;animation:shade linear both;animation-timeline:--list}@keyframes shade{from{opacity:0}to{opacity:.3}}
    .line{width:400px}.reveal{position:absolute;top:0;right:0;opacity:0}.line:hover .reveal,.line:focus-within .reveal{position:static;opacity:1}`;
  const good = `<div class="jsgrow"></div><button class="ok">Water</button><span><button class="icon" aria-label="Delete">${icon}</button><span role="tooltip" class="tip">Delete</span></span>
    <button disabled>Sold out</button><div class="row" tabindex="0">Fern <span class="act">edit</span></div><button class="ok lift">Plant</button><div class="spin"></div>
    <div class="card">Tulip <button class="ok more">More</button> <span class="act">edit</span></div><button class="ok photo">${photo}</button>
    <div style="display:flex;width:260px"><span class="txt">A very long plant name that does not fit in the row</span><button class="ok pin">Pin<span class="star"> *</span></button></div>
    <div style="display:flex;width:260px"><button class="ok wrap"><span class="txt">Another plant name far too long for its row</span></button><button class="ok pin2 pin">Pin<span class="star"> *</span></button></div>
    <button class="shut" disabled style="pointer-events:none">Closed</button><div class="list"><div class="shade"></div>${'<p>Rose bed</p>'.repeat(6)}</div><div class="line"><button class="ok title">Rose</button><button class="ok reveal">Share</button></div>`;
  const bad = `${'<button class="plain">Rake</button>'.repeat(3)}<button class="compost">Compost</button><button class="ok grow">Seeds</button><p>Next row</p><button class="icon">${icon}</button>
    <div class="row">Moss <span class="act">edit</span></div><button class="slow">Prune</button><button class="jank">Sow</button>
    <button class="harvest">Harvest</button><button class="ok stuck">Weed</button><button class="ok za">Mulch</button><button class="ok zb">Hoe</button><div role="tooltip" class="zt">Garden tool</div>`;
  const played = '<button class="ok">Water</button>', replaced = '<button class="ok">Water</button><button class="two">Feed</button>'; // Feed, added by the play function, has no hover look
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ v: 5, entries: {
    'garden--good': { type: 'story', id: 'garden--good', importPath: './Garden.stories.tsx' },
    'garden--bad': { type: 'story', id: 'garden--bad', importPath: './Garden.stories.tsx' },
    'garden--played': { type: 'story', id: 'garden--played', importPath: './Garden.stories.tsx' } } }));
  writeFileSync(join(dir, 'iframe.html'), `<!doctype html><style>${css}</style><body><div id="storybook-root"></div><script>
    const id = new URLSearchParams(location.search).get('id'), root = document.getElementById('storybook-root');
    root.innerHTML = id === 'garden--good' ? ${JSON.stringify(good)} : id === 'garden--bad' ? ${JSON.stringify(bad)} : ${JSON.stringify(played)};
    // One shared tooltip that zooms in, for two kinds of buttons (and ignores reduced motion).
    document.querySelectorAll('.za, .zb').forEach((b) => { b.onmouseenter = () => document.querySelector('.zt').classList.add('open'); b.onmouseleave = () => document.querySelector('.zt').classList.remove('open'); });
    // Like Storybook with a play function: its channel, and the content replaced 1 s after load, then 'storyRendered'.
    if (id === 'garden--played') { const ch = { h: {}, on(e, f) { (this.h[e] ??= []).push(f); }, emit(e) { (this.h[e] ?? []).forEach((f) => f()); } };
      window.__STORYBOOK_ADDONS_CHANNEL__ = ch; setTimeout(() => { root.innerHTML = ${JSON.stringify(replaced)}; ch.emit('storyRendered'); }, 1500); }
    // A box grown by JavaScript for 0.6 s after load, as a layout animation does: everything below it moves.
    const g = document.querySelector('.jsgrow'), g0 = performance.now(); if (g) requestAnimationFrame(function f(t) { g.style.height = Math.min(20, (t - g0) / 30) + 'px'; if (t - g0 < 600) requestAnimationFrame(f); });
    // A toast a library draws outside the story, and a Storybook screen that is not part of the story.
    if (id === 'garden--bad') document.body.insertAdjacentHTML('beforeend', '<div class="toast" role="status"><button class="ok">Undo</button><button class="flat">Dismiss</button></div><div class="sb-errordisplay"><button class="debug">Debug</button></div>');
    document.querySelector('.jank')?.addEventListener('mouseenter', () => { const t = performance.now(); while (performance.now() - t < 90); });
    document.querySelector('.stuck')?.addEventListener('mouseenter', (e) => e.target.classList.add('on'));
  </script></body>`);
  const rules = `# Design rules\n\n## Storybook\n\n- (invented)\n\n## Behavior exceptions\n\n| Story | Element | Check | Reason |\n| -- | -- | -- | -- |\n| garden--bad | button "Compost" | change | A plain label on purpose (invented). |\n`;
  const server = await serve(dir);
  try {
    const list = exceptions(rules), t = Date.now();
    const res = await inspect(pw, `http://127.0.0.1:${server.address().port}`, ['garden--good', 'garden--bad', 'garden--played'], {}, (r) => storyLines(r, list).forEach((l) => console.log(l)));
    const r = report(res, list); console.log(r.text, `\n(${Math.round((Date.now() - t) / 1000)} s)`);
    const got = r.fails.map((f) => `${f.id} ${f.label} ${f.check}`).sort();
    const want = ['garden--bad button "Rake" change', 'garden--bad button "Seeds" shift', 'garden--bad button (no name) name', 'garden--bad button (no name) tooltip',
      'garden--bad element "Moss edit" focus', 'garden--bad button "Dismiss" change', 'garden--bad button "Prune" end', 'garden--bad button "Sow" smooth', 'garden--bad button "Harvest" motion',
      'garden--bad button "Weed" leave', 'garden--bad button "Mulch" motion', 'garden--played button "Feed" change'].sort();
    const missing = want.filter((w) => !got.includes(w)), extra = got.filter((g) => !want.includes(g));
    if (missing.length) console.log('missed:', missing.join('; '));
    if (extra.length) console.log('wrongly failed:', extra.join('; '));
    const rake = r.fails.find((f) => f.label === 'button "Rake"');
    const tool = r.fails.find((f) => f.label === 'button "Mulch"');
    const dismiss = r.fails.find((f) => f.label === 'button "Dismiss"'), floating = dismiss?.floating && /in a floating part/.test(line(dismiss));
    if (!floating) console.log('the toast outside the story is not named as a floating part');
    const ok = floating && !missing.length && !extra.length && !res.broken.length && !res.gone.length && rake?.copies === 3 && tool?.kinds === 2 && /tooltip div\.zt/.test(tool?.detail)
      && res.endless.some((e) => e.startsWith('garden--good: div.spin')) && /transform on button\.harvest/.test(r.fails.find((f) => f.label === 'button "Harvest"')?.detail);
    if (!ok) { process.exitCode = 1; return; }
    console.log('ok');
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
}

if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) { if (process.argv.includes('--check')) await check(); else await main(); }
