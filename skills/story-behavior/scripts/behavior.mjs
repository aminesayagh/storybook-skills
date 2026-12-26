#!/usr/bin/env node
// Does a component behave right with a real mouse and keyboard? For each story, on a production build,
// every element a person points at is hovered one at a time, and its animations are watched. Pass or fail.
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
// Exit 0 all right, 1 a failure, or a story that could not be checked.
import { readFileSync, writeFileSync, mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { opt, project, playwright, serve, run, withStories } from '../../story-performance/scripts/perf.mjs';

const TIP = 1000, END = 1000, FRAME = 34, WAIT = 5000; // ms (validated by the user, 2026-12-26)
const VIEW = { width: 1024, height: 900 }, AWAY = [VIEW.width - 1, VIEW.height - 1]; // the mouse rests there

const SAY = {
  change: (x) => (x.disabled ? 'it changes when the mouse is over it, though it is disabled' : 'nothing changes when the mouse is over it'),
  shift: (x) => `hovering it moves other parts of the component (${x.detail})`,
  leave: () => "it doesn't go back to how it was when the mouse leaves",
  tooltip: () => `an icon-only button shows no tooltip within ${TIP / 1000} s`,
  name: () => 'an icon-only button has no name for screen readers',
  focus: (x) => (x.detail === 'unreachable' ? "what shows on hover can't be reached with the keyboard" : "what shows on hover doesn't show on keyboard focus"),
  end: () => `its animation is still running after ${END / 1000} s`,
  smooth: (x) => `the screen jumps while it changes (${x.detail})`,
  motion: (x) => `it still moves with reduced motion on (${x.detail})`,
};

// In the page: tags every element a person points at, and describes it.
const COLLECT = () => {
  const root = document.querySelector('#storybook-root');
  const sel = 'button, a[href], summary, [role=button], [role=link], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=tab], [role=checkbox], [role=radio], [role=switch]';
  const pointer = (n) => n && getComputedStyle(n).cursor === 'pointer';
  const shown = (n) => { const r = n.getBoundingClientRect(), s = getComputedStyle(n); return r.width > 0 && r.height > 0 && s.visibility === 'visible' && !n.closest('[inert]'); };
  const list = [...root.querySelectorAll('*')].filter((n) => (n.matches(sel) || (pointer(n) && !pointer(n.parentElement))) && shown(n));
  return list.map((n, i) => {
    n.dataset.sbBehavior = i;
    const tag = n.tagName.toLowerCase();
    const role = n.getAttribute('role') || ({ button: 'button', a: 'link', summary: 'button' }[tag] ?? 'element');
    const labelled = n.getAttribute('aria-labelledby')?.split(' ').map((x) => document.getElementById(x)?.textContent).join(' ');
    const name = (n.getAttribute('aria-label') || labelled || n.textContent || n.getAttribute('title') || n.querySelector('img[alt]')?.alt || n.querySelector('svg title')?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const iconOnly = !n.textContent.trim() && !!n.querySelector('svg, img');
    return { i, label: name ? `${role} "${name}"` : `${role} (no name)`, named: !!name, iconOnly,
      disabled: n.disabled === true || n.getAttribute('aria-disabled') === 'true', focusable: n.tabIndex >= 0 };
  });
};

// In the page: what the element, its inside and its ancestors look like, and where everything else is.
const SNAP = (i) => {
  const PROPS = ['color', 'background-color', 'background-image', 'border-top-color', 'border-bottom-color', 'border-left-color', 'border-right-color', 'opacity', 'visibility', 'display', 'box-shadow', 'text-decoration-line', 'transform', 'outline-style', 'outline-color', 'filter', 'fill', 'stroke', 'width', 'height'];
  const root = document.querySelector('#storybook-root'), el = document.querySelector(`[data-sb-behavior="${i}"]`);
  const inside = [...el.querySelectorAll('*')], up = [];
  for (let n = el.parentElement; n && n !== root.parentElement; n = n.parentElement) up.push(n);
  const style = (n) => { const s = getComputedStyle(n); return PROPS.map((p) => s.getPropertyValue(p)).join('|'); };
  const seen = (n) => { const s = getComputedStyle(n), r = n.getBoundingClientRect(); return s.display !== 'none' && s.visibility === 'visible' && +s.opacity > 0 && r.width > 0 && r.height > 0; };
  const group = new Set([el, ...inside, ...up]);
  // Layout boxes (offset*), which ignore transforms: a spinner turning is not a part moving.
  const others = [...root.querySelectorAll('*')].filter((n) => n instanceof HTMLElement && !group.has(n) && !n.closest('[role=tooltip]'));
  return {
    styles: [el, ...inside, ...up].map(style),
    seen: inside.map(seen),
    boxes: others.map((n) => [n.tagName.toLowerCase() + (n.textContent.trim() ? ` "${n.textContent.trim().slice(0, 20)}"` : ''), n.offsetLeft, n.offsetTop, n.offsetWidth, n.offsetHeight]),
  };
};

const FRAMES = () => { const w = window; w.__fr = []; let t = performance.now(); const f = (n) => { if (!w.__fr) return; w.__fr.push(n - t); t = n; requestAnimationFrame(f); }; requestAnimationFrame(f); };
const ANIMS = () => {
  const MOVE = /^(transform|translate|scale|rotate|width|height|top|left|right|bottom|inset|margin)/;
  const name = (a) => { const n = a.effect?.target; return n ? `${n.tagName.toLowerCase()}${n.className && typeof n.className === 'string' ? '.' + n.className.split(' ')[0] : ''}` : 'animation'; };
  const running = document.getAnimations().filter((a) => a.playState === 'running');
  const props = (a) => (a.transitionProperty ? [a.transitionProperty] : (a.effect?.getKeyframes() ?? []).flatMap((k) => Object.keys(k)));
  return {
    finite: running.filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).length,
    endless: running.filter((a) => a.effect?.getComputedTiming().endTime === Infinity).map(name),
    moving: running.filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).flatMap(props).filter((p) => MOVE.test(p)),
  };
};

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
const jumps = async (p) => { const f = (await p.evaluate(() => { const r = window.__fr.slice(1); window.__fr = null; return r; })).filter((x) => x > FRAME); return f.length ? `${f.length} frames over ${FRAME} ms, longest ${Math.round(Math.max(...f))} ms` : ''; };

async function open(browser, base, id, reduce) {
  const p = await browser.newPage({ viewport: VIEW });
  if (reduce) await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.goto(`${base}/iframe.html?id=${encodeURIComponent(id)}&viewMode=story`);
  await p.locator('#storybook-root > *').first().waitFor({ timeout: 30000 });
  await p.mouse.move(...AWAY); await p.waitForTimeout(300); await settle(p, 3000);
  return p;
}

export async function inspect(pw, base, ids, actions = {}) {
  const browser = await pw.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  const fails = [], endless = new Set(), broken = []; let count = 0;
  try {
    for (const id of ids) {
      try {
        const p = await open(browser, base, id, false);
        const els = await p.evaluate(COLLECT); count += els.length;
        const fail = (x, check, detail) => fails.push({ id, label: x.label, check, disabled: x.disabled, detail });
        for (const x of els) {
          const at = p.locator(`[data-sb-behavior="${x.i}"]`);
          const s0 = await p.evaluate(SNAP, x.i);
          await p.evaluate(FRAMES);
          await at.hover({ timeout: WAIT });
          const s = await settle(p, END); s.endless.forEach((e) => endless.add(`${id}: ${e}`));
          if (!s.ended) fail(x, 'end');
          if (x.iconOnly) {
            if (!x.named) fail(x, 'name');
            const tip = p.locator('[role=tooltip]').filter({ visible: true });
            if (!(await tip.first().waitFor({ timeout: TIP }).then(() => true, () => false))) fail(x, 'tooltip');
          }
          const s1 = await p.evaluate(SNAP, x.i);
          const j = await jumps(p); if (j) fail(x, 'smooth', j);
          const changed = s1.styles.some((v, k) => v !== s0.styles[k]);
          if (changed === x.disabled) fail(x, 'change');
          const moved = s1.boxes.filter((b, k) => s0.boxes[k] && b[3] * b[4] > 0 && s0.boxes[k][3] * s0.boxes[k][4] > 0 && b.slice(1).join() !== s0.boxes[k].slice(1).join());
          if (moved.length) fail(x, 'shift', moved.slice(0, 2).map((b) => b[0]).join(', ') + (moved.length > 2 ? ` and ${moved.length - 2} more` : ''));
          await p.mouse.move(...AWAY); await settle(p, 5000);
          const s2 = await p.evaluate(SNAP, x.i);
          if (s2.styles.some((v, k) => v !== s0.styles[k])) fail(x, 'leave');
          const shown = s1.seen.map((v, k) => v && !s0.seen[k]);
          if (shown.some(Boolean)) {
            if (!x.focusable) fail(x, 'focus', 'unreachable');
            else {
              await p.keyboard.press('Shift'); await at.focus(); await settle(p, END);
              const s3 = await p.evaluate(SNAP, x.i);
              if (shown.some((v, k) => v && !s3.seen[k])) fail(x, 'focus');
              await at.blur(); await settle(p, 5000);
            }
          }
        }
        await p.close();
        // Reduced motion: nothing moves or changes size on hover; a fade is fine.
        const r = await open(browser, base, id, true); await r.evaluate(COLLECT);
        for (const x of els) {
          await r.locator(`[data-sb-behavior="${x.i}"]`).hover({ timeout: WAIT }); await r.waitForTimeout(50);
          const moving = [...new Set((await r.evaluate(ANIMS)).moving)];
          if (moving.length) fail(x, 'motion', moving.join(', '));
          await r.mouse.move(...AWAY); await settle(r, 5000);
        }
        await r.close();
        // Clicks from --actions: watched for their animation only (their result is the story's own test).
        for (const a of actions[id] ?? []) {
          const q = await open(browser, base, id, false); const x = { label: `click "${a.name ?? a.type}"` };
          for (const b of a.before ?? []) await run(q, b);
          await q.evaluate(FRAMES); await run(q, { ...a, wait: 0 });
          const s = await settle(q, END - 300); s.endless.forEach((e) => endless.add(`${id}: ${e}`));
          if (!s.ended) fail(x, 'end');
          const j = await jumps(q); if (j) fail(x, 'smooth', j);
          await q.close();
        }
      } catch (e) {
        broken.push(`${id}: could not check, ${e.message.split('\n')[0].slice(0, 160)}`);
        for (const c of browser.contexts()) await c.close();
      }
    }
  } finally { await browser.close(); }
  return { fails, endless: [...endless], broken, count, stories: ids.length };
}

// The "## Behavior exceptions" table of the project's Design rules.md, in the notes vault.
export function exceptions(md) {
  const part = md.split(/^## /m).find((s) => /^Behavior exceptions\b/i.test(s)) ?? '';
  return part.split('\n').filter((l) => l.trim().startsWith('|')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim().replace(/^`|`$/g, '')))
    .filter((c) => c.length >= 4 && !/^-+$/.test(c[0]) && c[0].toLowerCase() !== 'story')
    .map(([story, element, check, reason]) => ({ story, element, check, reason }));
}

export function report(res, excused = []) {
  const ok = (f) => !excused.some((e) => (e.story === '*' || e.story === f.id) && e.element === f.label && e.check === f.check && e.reason);
  const fails = res.fails.filter(ok), skipped = res.fails.length - fails.length, out = [];
  const bad = fails.length + res.broken.length;
  if (bad) {
    out.push(`${bad} problem${bad > 1 ? 's' : ''}:`);
    for (const f of fails) out.push(`- ${f.id}, ${f.label}: ${SAY[f.check](f)}  [${f.check}]`);
    for (const b of res.broken) out.push(`- ${b}`);
    out.push(`Everything else passed: ${res.count} elements in ${res.stories} stories, on hover, leaving, focus, tooltips, animations and reduced motion.`);
  } else out.push(`All ${res.count} elements of ${res.stories} stories behave right on hover, on focus and in their animations.`);
  if (res.endless.length) out.push(`Endless animations, not failed: ${res.endless.join('; ')}.`);
  if (skipped) out.push(`${skipped} known exception${skipped > 1 ? 's' : ''} from the project's Design rules.md left out.`);
  return { text: out.join('\n'), failed: bad > 0, fails };
}

async function main() {
  const pw = playwright();
  if (!pw) { console.error(`No Playwright in ${project}/node_modules: install it in the project, or pass --project.`); process.exitCode = 1; return; }
  const actions = opt('--actions') ? JSON.parse(readFileSync(opt('--actions'), 'utf8')) : {};
  const excused = opt('--exceptions') ? exceptions(readFileSync(opt('--exceptions'), 'utf8')) : [];
  const res = await withStories((base, ids) => inspect(pw, base, ids, actions));
  const r = report(res, excused); console.log(r.text); process.exitCode = r.failed ? 1 : 0;
}

// Self-check: an invented garden component, one story where all is right, one with one fault per check.
async function check() {
  const pw = playwright();
  if (!pw) { console.log(`skipped: no Playwright in ${project} (pass --project DIR)`); return; }
  const dir = mkdtempSync(join(tmpdir(), 'story-behavior-check-'));
  const icon = '<svg width="16" height="16"><rect width="16" height="16"/></svg>';
  const css = `button{background:#eee;border:0;padding:6px;margin:4px;font:14px sans-serif}
    .ok{transition:background .15s}.ok:hover,.ok:focus-visible{background:#ccc}
    .icon:hover{background:#ccc}.tip{display:none;position:absolute}.icon:hover+.tip,.icon:focus-visible+.tip{display:block}
    .row{cursor:pointer;padding:6px}.act{opacity:0}.row:hover .act,.row:focus-visible .act{opacity:1}
    .lift{transition:transform .2s}.lift:hover{transform:translateY(-2px)}@media (prefers-reduced-motion:reduce){.lift{transition:none}}
    .spin{width:10px;height:10px;background:#888;animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(1turn)}}
    .grow:hover{padding:14px}.slow{transition:background 3s}.slow:hover{background:#999}.jank:hover{background:#ccc}.on{background:#bbb}`;
  const good = `<button class="ok">Water</button><span><button class="icon" aria-label="Delete">${icon}</button><span role="tooltip" class="tip">Delete</span></span>
    <button disabled>Sold out</button><div class="row" tabindex="0">Fern <span class="act">edit</span></div><button class="ok lift">Plant</button><div class="spin"></div>`;
  const bad = `<button>Rake</button><button>Compost</button><button class="ok grow">Seeds</button><p>Next row</p><button class="icon">${icon}</button>
    <div class="row" style="cursor:pointer">Moss <span class="act">edit</span></div><button class="slow">Prune</button><button class="jank">Sow</button>
    <button class="ok lift" style="transition:transform .2s,background .15s">Harvest</button><button class="ok stuck">Weed</button>`;
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ v: 5, entries: {
    'garden--good': { type: 'story', id: 'garden--good', importPath: './Garden.stories.tsx' },
    'garden--bad': { type: 'story', id: 'garden--bad', importPath: './Garden.stories.tsx' } } }));
  writeFileSync(join(dir, 'iframe.html'), `<!doctype html><style>${css}</style><body><div id="storybook-root"></div><script>
    const id = new URLSearchParams(location.search).get('id'), root = document.getElementById('storybook-root');
    root.innerHTML = id === 'garden--good' ? ${JSON.stringify(good)} : ${JSON.stringify(bad)};
    document.querySelector('.jank')?.addEventListener('mouseenter', () => { const t = performance.now(); while (performance.now() - t < 90); });
    document.querySelector('.stuck')?.addEventListener('mouseenter', (e) => e.target.classList.add('on'));
    // The Harvest button moves even with reduced motion: its transition isn't turned off.
    document.querySelector('[style*=transform]')?.classList.remove('lift');
    document.querySelector('[style*=transform]')?.addEventListener('mouseenter', (e) => { e.target.style.transform = 'translateY(-2px)'; });
    document.querySelector('[style*=transform]')?.addEventListener('mouseleave', (e) => { e.target.style.transform = ''; });
  </script></body>`);
  const rules = `# Design rules\n\n## Storybook\n\n- (invented)\n\n## Behavior exceptions\n\n| Story | Element | Check | Reason |\n| -- | -- | -- | -- |\n| garden--bad | button "Compost" | change | A plain label on purpose (invented). |\n`;
  const server = await serve(dir);
  try {
    const res = await inspect(pw, `http://127.0.0.1:${server.address().port}`, ['garden--good', 'garden--bad']);
    const r = report(res, exceptions(rules)); console.log(r.text);
    const got = r.fails.map((f) => `${f.id} ${f.label} ${f.check}`).sort();
    const want = ['garden--bad button "Rake" change', 'garden--bad button "Seeds" shift', 'garden--bad button (no name) name', 'garden--bad button (no name) tooltip',
      'garden--bad element "Moss edit" focus', 'garden--bad button "Prune" end', 'garden--bad button "Sow" smooth', 'garden--bad button "Harvest" motion',
      'garden--bad button "Weed" leave'].sort();
    const missing = want.filter((w) => !got.includes(w)), extra = got.filter((g) => !want.includes(g));
    if (missing.length) console.log('missed:', missing.join('; '));
    if (extra.length) console.log('wrongly failed:', extra.join('; '));
    const ok = !missing.length && !extra.length && !res.broken.length && res.endless.some((e) => e.startsWith('garden--good: div.spin'));
    if (!ok) { process.exitCode = 1; return; }
    console.log('ok');
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
}

if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) { if (process.argv.includes('--check')) await check(); else await main(); }
