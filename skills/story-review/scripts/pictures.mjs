#!/usr/bin/env node
// Enlarged pictures of stories, for the look review: one per story and per set of Storybook globals
// (a theme, a language), at scale 2, of the story's own area only, once its play function has ended.
//
//   node pictures.mjs --project DIR (--story ID | --changed)... --out DIR [--globals "theme:dark;locale:fr"]...
//                     [--width 480] [--static DIR]
//   node pictures.mjs --check [--project DIR]     (self-check on an invented page)
//
// --globals  one picture set per value, as in the URL (?globals=theme:dark;locale:fr); without it, one
//            picture with the story's defaults. Read the project's .storybook/preview for its globals.
// --width    the width of the window: the real width of the component's container, so its breakpoints
//            are the real ones (default 1024).
// Build, server and story choice as in story-performance/scripts/perf.mjs. Prints the pictures' paths.
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { opt, project, playwright, serve, withStories } from '../../story-performance/scripts/perf.mjs';
import { WATCH } from '../../story-behavior/scripts/behavior.mjs';

const args = process.argv.slice(2);
const all = (k) => args.flatMap((a, i) => (a === k ? [args[i + 1]] : []));

export async function pictures(pw, base, ids, out, globals = [''], width = 1024, fixed = false) {
  mkdirSync(out, { recursive: true });
  const browser = await pw.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  const files = [], failed = [], notes = [];
  try {
    const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });
    await context.addInitScript(WATCH);
    for (const id of ids) for (const g of globals) {
      const p = await context.newPage();
      try {
        await p.goto(`${base}/iframe.html?id=${encodeURIComponent(id)}&viewMode=story${g ? `&globals=${encodeURIComponent(g)}` : ''}`);
        await p.locator('#storybook-root > *').first().waitFor({ timeout: 30000 });
        await p.waitForFunction(() => window.__sbDone || !window.__sbChannel, null, { timeout: 30000 });
        await p.evaluate(() => document.fonts.ready);
        // Wider than the window: widen it to the content, so nothing is cut. With --width (the real
        // container), keep it and say the story is cut there, as it would be in the app.
        // The content's right edge, plus the same space as on its left (scrollWidth leaves out the end padding).
        const wide = await p.evaluate(() => { const boxes = [...document.querySelectorAll('#storybook-root *')].map((n) => n.getBoundingClientRect()).filter((b) => b.width);
          const inner = boxes.filter((b) => b.width < innerWidth); // full-width wrappers start at 0 and say nothing of the padding
          const left = Math.max(0, Math.min(...(inner.length ? inner : boxes).map((b) => b.left))), right = Math.max(document.documentElement.scrollWidth, ...boxes.map((b) => b.right));
          return Math.ceil(right + left); });
        if (wide > width) {
          if (fixed) notes.push(`${id}${g ? ` (${g})` : ''}: ${wide} px wide, cut at the ${width} px of --width`);
          else { await p.setViewportSize({ width: wide, height: 900 }); await p.waitForTimeout(100); }
        }
        const f = join(out, `${id}${g ? '--' + g.replace(/[^a-z0-9]+/gi, '-') : ''}.png`);
        await p.locator('#storybook-root').screenshot({ path: f, animations: 'disabled' });
        files.push(f);
      } catch (e) { failed.push(`${id}${g ? ` (${g})` : ''}: ${e.message.split('\n')[0].slice(0, 160)}`); }
      await p.close();
    }
  } finally { await browser.close(); }
  return { files, failed, notes };
}

async function main() {
  const pw = playwright();
  if (!pw) { console.error(`No Playwright in ${project}/node_modules: install it in the project, or pass --project.`); process.exitCode = 1; return; }
  if (!opt('--out')) { console.error('--out DIR is needed: where to put the pictures'); process.exitCode = 1; return; }
  const globals = all('--globals'), out = resolve(opt('--out'));
  const r = await withStories((base, ids) => pictures(pw, base, ids, out, globals.length ? globals : [''], +(opt('--width') ?? 1024), !!opt('--width')));
  r.files.forEach((f) => console.log(f));
  r.notes.forEach((f) => console.log(`cut: ${f}`));
  r.failed.forEach((f) => console.log(`could not take ${f}`));
  process.exitCode = r.failed.length ? 1 : 0;
}

// Self-check: an invented story whose look follows a theme global, and whose play function changes it.
async function check() {
  const pw = playwright();
  if (!pw) { console.log(`skipped: no Playwright in ${project} (pass --project DIR)`); return; }
  const dir = mkdtempSync(join(tmpdir(), 'story-pictures-check-')), out = join(dir, 'out');
  writeFileSync(join(dir, 'iframe.html'), `<!doctype html><body style="margin:0"><div id="storybook-root"></div><script>
    const q = new URLSearchParams(location.search), dark = (q.get('globals') ?? '').includes('theme:dark');
    const root = document.getElementById('storybook-root');
    root.innerHTML = q.get('id') === 'garden--wide' ? '<div style="padding:16px"><div style="width:1500px;height:40px;background:linear-gradient(90deg,#eee,#383)">Twelve seed trays in a row</div></div>'
      : '<div style="width:200px;height:50px;background:' + (dark ? '#222' : '#eee') + '">Seed tray</div>';
    const ch = { h: {}, on(e, f) { (this.h[e] ??= []).push(f); }, emit(e) { (this.h[e] ?? []).forEach((f) => f()); } };
    window.__STORYBOOK_ADDONS_CHANNEL__ = ch;
    setTimeout(() => { root.firstChild.style.height = '60px'; ch.emit('storyRendered'); }, 800); // like a play function
  </script></body>`);
  const server = await serve(dir);
  try {
    const r = await pictures(pw, `http://127.0.0.1:${server.address().port}`, ['garden--tray'], out, ['theme:light', 'theme:dark'], 300);
    console.log(r.files.join('\n'));
    const size = (f) => { const b = readFileSync(f); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
    const [light, dark] = r.files;
    const w = await pictures(pw, `http://127.0.0.1:${server.address().port}`, ['garden--wide'], out); // default window, 1024 px
    const cut = await pictures(pw, `http://127.0.0.1:${server.address().port}`, ['garden--wide'], join(dir, 'cut'), [''], 300, true);
    const ok = r.files.length === 2 && !r.failed.length && /tray--theme-dark\.png$/.test(dark)
      && size(light)[1] === 120 && !readFileSync(light).equals(readFileSync(dark)) // 60 px after the play function, at scale 2
      && size(w.files[0])[0] === 3064 && !w.notes.length // a 1500 px story and its 16 px padding on both sides, whole, at scale 2
      && /1532 px wide, cut at the 300 px/.test(cut.notes[0]);
    if (!ok) { console.log('failed:', r.failed.join('; '), r.files.map(size), w.files.map(size), cut.notes); process.exitCode = 1; return; }
    console.log('ok');
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
}

if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) { if (args.includes('--check')) await check(); else await main(); }
