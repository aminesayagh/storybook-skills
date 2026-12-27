#!/usr/bin/env node
// How a component's stories feel to use: builds Storybook for production, runs each story's
// interactions one at a time at normal speed and with the CPU slowed 4x, and gives a verdict.
//
//   node perf.mjs --project DIR [--story ID]... [--changed] [--actions FILE.json] [--static DIR]
//   node perf.mjs --check [--project DIR]     (self-check on an invented page)
//
// --project   the app's folder: Playwright and Storybook come from its node_modules.
// --story     a story id (as in the URL ?path=/story/<id>); repeat for several.
// --changed   the stories of story files changed since main, and of folders with a changed file.
// --actions   JSON {"<story id>": [{"type": "click", "name": "Open"}, {"type": "type", "text": "…"},
//             {"type": "scroll"}]}; an action's "before": [actions] is played first
//             on the same page and not measured; without it, a text field is typed in and a scrolling area scrolled.
// --static    an existing production build, to skip building (never the dev server).
// Exit 0 all good or to look at, 2 something to fix, 1 an action that could not run, or an error.
// A click searches the whole page for anything a person clicks (button, link, menu item, option, tab…);
// "role": "menuitem" in an action narrows it.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, extname, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';

const GOOD = 100, FIX = 200, LATE = 50, SLOW = 4; // ms, judged on the slowed run

const args = process.argv.slice(2);
export const opt = (k) => { const i = args.indexOf(k); return i < 0 ? undefined : args[i + 1]; };
const all = (k) => args.flatMap((a, i) => (a === k ? [args[i + 1]] : []));
export const project = resolve(opt('--project') ?? '.');

export function playwright() {
  try { return createRequire(join(project, 'package.json'))('playwright'); } catch { return null; }
}

export function serve(dir) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  const server = createServer((q, r) => {
    let f = join(dir, decodeURIComponent(new URL(q.url, 'http://x').pathname));
    if (!f.startsWith(dir)) return r.writeHead(403).end();
    if (f.endsWith('/')) f += 'index.html';
    if (!existsSync(f)) return r.writeHead(404).end();
    r.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

function changedStories(entries) {
  const git = (...a) => execFileSync('git', a, { cwd: project, encoding: 'utf8' }).split('\n').filter(Boolean);
  const root = git('rev-parse', '--show-toplevel')[0];
  const files = [...git('diff', '--name-only', 'main...HEAD'), ...git('diff', '--name-only', 'HEAD'), ...git('ls-files', '--others', '--exclude-standard')]
    .map((f) => join(root, f));
  const dirs = new Set(files.map(dirname));
  return entries.filter((e) => { const p = resolve(project, e.importPath); return files.includes(p) || dirs.has(dirname(p)); }).map((e) => e.id);
}

// Runs in the page: records interactions (input to screen) and the gaps between frames.
const RECORD = () => {
  const w = window; w.__ev = {}; w.__fr = [];
  new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (e.interactionId) w.__ev[e.interactionId] = Math.max(w.__ev[e.interactionId] ?? 0, e.duration); }))
    .observe({ type: 'event', durationThreshold: 16, buffered: false });
  let t = performance.now(); const f = (n) => { w.__fr.push(n - t); t = n; requestAnimationFrame(f); }; requestAnimationFrame(f);
};
const RESULT = () => {
  const e = Object.values(window.__ev).sort((a, b) => a - b), f = window.__fr.slice(1).sort((a, b) => a - b);
  return { events: e.length, median: e[e.length >> 1] ?? 0, worst: e.at(-1) ?? 0, late: f.filter((x) => x > 50).length, frames: f.length, longest: Math.round(f.at(-1) ?? 0) };
};

async function autoActions(p) {
  const acts = [];
  if (await p.locator('#storybook-root').locator('textarea, input:not([type]), input[type=text], input[type=search], [contenteditable=true]').count()) acts.push({ type: 'type' });
  if (await p.evaluate(() => [...document.querySelectorAll('#storybook-root *')].some((n) => /(auto|scroll)/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight + 20))) acts.push({ type: 'scroll' });
  return acts;
}

// What a person clicks. Inert parts (behind an open menu or dialog) and hidden ones are left out.
const CLICKABLE = ['button', 'link', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'option', 'tab', 'checkbox', 'radio', 'switch'];
const WAIT = 5000; // an action that can't start within 5 s is reported, and the others still run

export async function run(p, a) {
  const root = p.locator('#storybook-root');
  if (a.type === 'type') {
    const field = (a.into ? p.getByLabel(a.into) : root.locator('textarea, input:not([type]), input[type=text], input[type=search], [contenteditable=true]')).last();
    await field.click({ timeout: WAIT }); await p.keyboard.type(a.text ?? 'A short line typed at a normal pace', { delay: 60 });
  } else if (a.type === 'scroll') {
    const box = await p.evaluate(() => { const n = [...document.querySelectorAll('#storybook-root *')].find((x) => /(auto|scroll)/.test(getComputedStyle(x).overflowY) && x.scrollHeight > x.clientHeight + 20); const r = n?.getBoundingClientRect(); return r && { x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 200) }; });
    if (box) await p.mouse.move(box.x, box.y);
    for (let i = 0; i < 40; i++) { await p.mouse.wheel(0, i < 20 ? 400 : -400); await p.waitForTimeout(30); }
  } else if (a.type === 'click') {
    // The whole page: menus, popovers and dialogs are often placed outside the story's root.
    // "role" in the action settles a doubt between two roles with the same name.
    const target = (a.role ? [a.role] : CLICKABLE).map((r) => p.getByRole(r, { name: a.name })).reduce((x, y) => x.or(y));
    await target.and(p.locator(':not([inert], [inert] *)')).filter({ visible: true }).first().click({ timeout: WAIT });
    await p.waitForTimeout(a.wait ?? 500);
  } else throw new Error(`unknown action type ${a.type}`);
  await p.waitForTimeout(300);
}

const label = (a) => (a.type === 'click' ? `click "${a.name}"` : a.type === 'type' ? (a.into ? `type in "${a.into}"` : 'typing') : 'scrolling');
// Scrolling has no 'event' interaction: it is judged by its longest frame.
const score = (r, a) => (a.type === 'scroll' || !r.events ? r.longest : r.worst);
const verdict = (ms) => (ms < GOOD ? 'good' : ms <= FIX ? 'look at' : 'fix');
function words(a, v) {
  const what = a.type === 'type' ? 'typing' : a.type === 'scroll' ? 'scrolling' : `"${a.name}"`;
  if (v === 'good') return `${what} feels immediate, even on a slow device`;
  if (v === 'look at') return `${what} lags a little on a slow device`;
  return `${what} lags clearly on a slow device`;
}

async function profile(p, cdp, a) {
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.start');
  await run(p, a);
  const { profile: q } = await cdp.send('Profiler.stop');
  const byId = Object.fromEntries(q.nodes.map((n) => [n.id, n.callFrame])), self = {};
  q.samples.forEach((id, i) => { const f = byId[id]; if (!f.url) return; const k = `${f.functionName || '(anonymous)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`; self[k] = (self[k] ?? 0) + q.timeDeltas[i] / 1000; });
  return Object.entries(self).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, v]) => `      ${v.toFixed(0).padStart(5)} ms  ${k}`);
}

export async function measure(pw, base, ids, actions) {
  const browser = await pw.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] }); // a component's own scrollbars drawn and measured
  const rows = []; let worst = 'good', failed = false;
  const why = (e) => e.message.split('\n')[0].slice(0, 160);
  const closeAll = async () => { for (const c of browser.contexts()) await c.close(); };
  try {
    for (const id of ids) {
      // One page and one interaction at a time: run together they would slow each other down.
      const open = async (rate) => {
        const p = await browser.newPage({ viewport: { width: 480, height: 840 } });
        const cdp = await p.context().newCDPSession(p);
        await p.goto(`${base}/iframe.html?id=${encodeURIComponent(id)}&viewMode=story`);
        await p.locator('#storybook-root > *').first().waitFor({ timeout: 30000 });
        await p.waitForTimeout(1000);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate });
        return { p, cdp };
      };
      let acts, parts;
      try {
        const first = await open(1);
        acts = actions[id] ?? (await autoActions(first.p));
        parts = await first.p.evaluate(() => document.querySelectorAll('#storybook-root *').length);
        await first.p.close();
      } catch (e) { await closeAll(); failed = true; rows.push({ id, error: why(e) }); continue; }
      if (!acts.length) { rows.push({ id, parts, none: true }); continue; }
      for (const a of acts) {
        const r = {};
        try { for (const rate of [1, SLOW]) {
          const { p, cdp } = await open(rate);
          for (const b of a.before ?? []) await run(p, b); // a sequence: played first, not measured
          await p.evaluate(RECORD); await run(p, a); r[rate] = await p.evaluate(RESULT);
          if (rate === SLOW && verdict(score(r[rate], a)) === 'fix') {
            await p.close(); const again = await open(rate); for (const b of a.before ?? []) await run(again.p, b); r.top = await profile(again.p, again.cdp, a); await again.p.close();
          } else await p.close();
        } } catch (e) { await closeAll(); failed = true; rows.push({ id, parts, a, error: why(e) }); continue; }
        const v = verdict(score(r[SLOW], a));
        if (v === 'fix' || (v === 'look at' && worst === 'good')) worst = v;
        rows.push({ id, parts, a, r, v });
      }
    }
  } finally { await browser.close(); }
  return { rows, worst, failed };
}

export function report({ rows }) {
  const out = [];
  for (const x of rows) {
    if (x.error) { out.push(`${x.id}${x.a ? `, ${label(x.a)}` : ''}: COULD NOT RUN, ${x.error}`); continue; }
    if (x.none) { out.push(`${x.id} (${x.parts} parts): nothing to try; pass its interactions with --actions`); continue; }
    const n = x.r[1], s = x.r[SLOW];
    const cell = (r) => (r.events ? `median ${Math.round(r.median)}, worst ${Math.round(r.worst)} ms` : `no input event`) + `, ${r.late} frames over ${LATE} ms (longest ${r.longest})`;
    out.push(`${x.id} (${x.parts} parts), ${label(x.a)}: ${x.v.toUpperCase()}, ${words(x.a, x.v)}`,
      `    normal speed: ${cell(n)}`, `    ${SLOW}x slower:   ${cell(s)}`, ...(x.r.top ? ['    where the time goes, slowed (own time):', ...x.r.top] : []));
  }
  const none = rows.filter((x) => x.none).length;
  if (none) out.push(none === rows.length ? 'Speed was not measured: no story had a field to type in or an area to scroll, and no --actions were given.'
    : `Speed was not measured for ${none} of the ${rows.length} stories (nothing to try).`);
  return out.join('\n');
}

async function main() {
  const pw = playwright();
  if (!pw) { console.error(`No Playwright in ${project}/node_modules: install it in the project, or pass --project.`); process.exit(1); }
  const actions = opt('--actions') ? JSON.parse(readFileSync(opt('--actions'), 'utf8')) : {};
  const res = await withStories((base, ids) => measure(pw, base, ids, actions));
  console.log(report(res));
  process.exitCode = res.failed ? 1 : res.worst === 'fix' ? 2 : 0;
}

// Builds Storybook for production (or takes --static), serves it, and calls fn(base URL, story ids)
// with the stories of --story and --changed. The server is stopped and the build deleted at the end.
export async function withStories(fn) {
  const tmp = opt('--static') ? null : mkdtempSync(join(tmpdir(), 'story-perf-'));
  let server;
  // Stopped (Ctrl+C, a timeout): still stop the server and delete the build, without a stack trace.
  const stop = () => { server?.close(); if (tmp) rmSync(tmp, { recursive: true, force: true }); console.log('Stopped: only the results above were done.'); process.exit(130); };
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  try {
    const dir = opt('--static') ? resolve(opt('--static')) : tmp;
    if (tmp) execFileSync('npx', ['storybook', 'build', '-o', tmp, '--quiet', '--disable-telemetry'], { cwd: project, stdio: ['ignore', 'ignore', 'inherit'] });
    const entries = Object.values(JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')).entries).filter((e) => e.type === 'story');
    const ids = [...new Set([...all('--story'), ...(args.includes('--changed') ? changedStories(entries) : [])])];
    const unknown = ids.filter((i) => !entries.some((e) => e.id === i));
    if (unknown.length) throw new Error(`no such story: ${unknown.join(', ')}`);
    if (!ids.length) throw new Error('no story given: pass --story ID or --changed');
    server = await serve(dir);
    return await fn(`http://127.0.0.1:${server.address().port}`, ids);
  } finally { process.off('SIGTERM', stop); process.off('SIGINT', stop); server?.close(); if (tmp) rmSync(tmp, { recursive: true, force: true }); }
}

// Self-check: an invented page shaped like a Storybook build, with a fast list and a slow field.
async function check() {
  const pw = playwright();
  if (!pw) { console.log(`skipped: no Playwright in ${project} (pass --project DIR)`); return; }
  const dir = mkdtempSync(join(tmpdir(), 'story-perf-check-'));
  const items = Array.from({ length: 100 }, (_, i) => `<li style="height:40px">Plant ${i + 1}: water on Monday</li>`).join('');
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ v: 5, entries: {
    'plants--a-hundred': { type: 'story', id: 'plants--a-hundred', importPath: './Plants.stories.tsx' },
    'notes--slow-field': { type: 'story', id: 'notes--slow-field', importPath: './Notes.stories.tsx' },
    'menu--outside': { type: 'story', id: 'menu--outside', importPath: './Menu.stories.tsx' } } }));
  writeFileSync(join(dir, 'iframe.html'), `<!doctype html><body><div id="storybook-root"></div><script>
    const id = new URLSearchParams(location.search).get('id'), root = document.getElementById('storybook-root');
    if (id === 'plants--a-hundred') root.innerHTML = '<ul style="height:400px;overflow-y:auto;margin:0">${items}</ul>';
    else if (id === 'menu--outside') { root.innerHTML = '<button>Open</button><div class="behind"><button>Water</button></div>';
      // Like a real menu: added to the body, outside the story's root, with role="menuitem" items,
      // while what is behind it is made inert (and holds a button of the same name).
      root.querySelector('button').onclick = () => { root.querySelector('.behind').inert = true;
        const m = document.createElement('div'); m.setAttribute('role', 'menu'); m.innerHTML = '<div role="menuitem" tabindex="-1">Water</div>';
        m.firstChild.onclick = () => { document.title = 'watered'; }; document.body.append(m); }; }
    else { root.innerHTML = '<label>Note <textarea></textarea></label>';
      // A fixed amount of work, about 70 ms at normal speed (measured at load), so the slowdown applies to it.
      const work = (n) => { let x = 0; for (let i = 0; i < n; i++) x += Math.sqrt(i); return x; };
      let n = 1e5, t = performance.now(); while (performance.now() - t < 70) { work(n); n *= 2; } n = Math.round(n / 2 * 70 / (performance.now() - t) * 2);
      root.querySelector('textarea').addEventListener('keydown', () => work(n)); }
  </script></body>`);
  const server = await serve(dir);
  try {
    const res = await measure(pw, `http://127.0.0.1:${server.address().port}`, ['plants--a-hundred', 'notes--slow-field', 'menu--outside'],
      { 'menu--outside': [{ type: 'click', name: 'Water', before: [{ type: 'click', name: 'Open' }] }, { type: 'click', name: 'Nothing by this name' }] });
    console.log(report(res));
    const get = (id, t) => res.rows.find((x) => x.id === id && x.a?.type === t);
    console.assert(get('plants--a-hundred', 'scroll')?.v === 'good', 'the plain list should scroll well');
    console.assert(!get('plants--a-hundred', 'type'), 'a list has no field to type in');
    console.assert(get('notes--slow-field', 'type')?.v === 'fix', 'a 70 ms key handler, 4x slowed, is to fix');
    console.assert(get('notes--slow-field', 'type')?.r.top?.length, 'a slow interaction gets its top functions');
    console.assert(res.worst === 'fix', 'the worst verdict is fix');
    console.assert(get('menu--outside', 'click')?.v === 'good', 'a menu item outside the root, after a step, is clicked, not the inert button behind it');
    const missing = res.rows.find((x) => x.a?.name === 'Nothing by this name');
    console.assert(missing?.error && res.failed, 'an action that cannot run is reported, and the run goes on');
    if (!(get('plants--a-hundred', 'scroll')?.v === 'good' && get('notes--slow-field', 'type')?.v === 'fix' && get('notes--slow-field', 'type')?.r.top?.length && get('menu--outside', 'click')?.v === 'good' && !get('menu--outside', 'click')?.error && missing?.error && res.failed)) { process.exitCode = 1; return; }
    console.log('ok');
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
}

// Run only when called itself, not when another script imports it.
if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) { if (args.includes('--check')) await check(); else await main(); }
