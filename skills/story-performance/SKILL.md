---
name: story-performance
description: Check how a component's Storybook stories feel to use (typing, scrolling, clicking) on a production build, at normal speed and on a CPU slowed 4 times, with a script that measures and gives a verdict in plain words. Runs as part of the Storybook look review, after a component's stories are written and their tests pass, before the user gets the story links. Also use when the user asks whether a component is slow, laggy or janky, or to check or measure its performance. Reports first; changes the component's code only with the user's yes.
---

# Story performance

The user gets the story links and the speed result together, in plain words ("typing feels immediate, even on a slow device"), never as metric names.

## When

- After a component's stories are written and their tests pass, before the user is asked to look at Storybook. The Storybook look review calls this step, so it happens without being asked.
- When the user asks whether a component is slow.

## 1. A heavy story for what lists or grows

A component that lists or grows (a list, a feed, a chat, a table, comments) is judged on one story with about 100 items. Small stories prove nothing.

- When there is none, write it next to the component's other stories, with invented but realistic items, and tell the user it was added and why.
- A component of fixed size needs no heavy story.

## 2. Measure

Run the script in the background (the Bash tool's `run_in_background`), never in the foreground: a build and a run take from several seconds to a few minutes, and the session must stay free for the user and for other work meanwhile (validated by the user, 2026-12-26). Don't poll it: its result arrives on its own when it ends. Then read it and report.

`node scripts/perf.mjs --project <app folder> --changed`, or `--story <id>` for each story. Playwright and Storybook come from the app's own `node_modules`: nothing to install.

- The script builds Storybook for production into a temporary folder and serves it. It stops the server and deletes the folder at the end.
- The story tests give an early signal too (see "In the story tests" below), but the verdict always comes from this script.
- Never judge on `storybook dev`. It runs React in development mode, where times can be ten times worse than real. The dev server is for looking only.
- It runs one interaction at a time, never in parallel, or they slow each other down.
- By itself it types in a text field and scrolls a scrolling area. Clicks, and fields it can't find, go in a small JSON file passed with `--actions`:

  ```json
  { "plants--a-hundred": [{ "type": "click", "name": "Water all" }, { "type": "type", "into": "Search", "text": "fern" }, { "type": "scroll" }] }
  ```

- For a sequence (open a menu, then click an item; answer one question, then the next), give the earlier steps in `"before"`: they are played on the same page and not measured. `{ "type": "click", "name": "Water", "before": [{ "type": "click", "name": "Open menu" }] }`. A click is searched on the whole page, so items of menus, popovers and dialogs placed outside the story are found, among everything a person clicks (button, link, menu item, option, tab, checkbox, radio, switch); what is inert or hidden behind an open menu is left out. Add `"role": "menuitem"` to an action when two roles share a name.
- An action that can't start within 5 seconds is reported as "could not run" with its reason; the others still run, and the script ends with exit 1.
- Each interaction is measured at normal speed and with the CPU slowed 4 times, which stands for a slow device. The script records the time from input to screen (median and worst) and the frames over 50 ms.

## In the story tests: every click and key timed

The speed add-on (`@github-ui/storybook-addon-performance-panel`) can time every click and key of every play function, at each test run, with no `--actions` file. It needs one change first: storybook/test's `userEvent` simulates its events in JavaScript, and the browser's event timing only counts real input. So under Vitest, the clicks and keys are sent as real browser input (Playwright), through `vitest/browser`. Storybook itself is unchanged.

`.storybook/real-input.ts`:

```ts
// In the story tests (Vitest) only: the play functions' clicks and keys become real browser input
// (Playwright) instead of simulated JavaScript events. The browser's event timing then counts
// them, and the speed add-on can time each one (INP). Storybook itself is unchanged.
// Only the methods that mean the same in both; the others (paste, pointer…) stay simulated.
const SAME = ['click', 'dblClick', 'tripleClick', 'hover', 'unhover', 'keyboard', 'tab', 'clear', 'selectOptions', 'upload'];

export async function realInput(...events: object[]) {
  if (!(globalThis as { __vitest_browser__?: boolean }).__vitest_browser__) return;
  const { userEvent: real } = await import('vitest/browser');
  for (const userEvent of events) {
    for (const name of SAME) Object.assign(userEvent, { [name]: Reflect.get(real, name) });
    // Like storybook/test's type: click the field, put the caret at the end, then press the keys.
    Object.assign(userEvent, {
      type: async (target: Element | { element(): Element }, text: string) => {
        const el = 'element' in target ? target.element() : target;
        await real.click(el);
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* email, number: no caret */ }
        } else if ((el as HTMLElement).isContentEditable) {
          getSelection()?.selectAllChildren(el);
          getSelection()?.collapseToEnd();
        }
        await real.keyboard(text);
      },
    });
  }
}
```

In `.storybook/preview.tsx`, with `parameters: { performancePanel: { report: true } }`:

```ts
import { userEvent } from 'storybook/test';
import { realInput } from './real-input';

  beforeEach: async (context) => {
    // The imported userEvent, and the one a play function gets as its argument.
    await realInput(userEvent, context.userEvent);
  },
```

- **What changes in the play functions.** Real input waits until an element can be reached, like a person's click. A play function that clicks what no person can click now times out. Example: the hidden `<input>` of a checkbox drawn by a styled box ("subtree intercepts pointer events"). Fix the play function so it clicks what a person clicks (the label or the box). Don't force the click.
- **Paste stays simulated.** Vitest's `paste` reads the clipboard; storybook/test's takes a text.
- **Reading it.** Each story gets the add-on's report: `interactionCount`, `inpMs` (the slowest click or key, from input to screen) and `slowestInteraction` (its event type). Storybook's test panel shows it. In a run, a small Vitest reporter prints it:

  ```js
  // perf-reporter.mjs: vitest run --reporter=default --reporter=./perf-reporter.mjs
  export default class {
    onTestCaseResult(t) {
      const r = (t.meta().reports ?? []).find((x) => x.type === 'performance');
      const m = r?.result?.metrics ?? {};
      if (m.interactionCount) console.log('PERF', t.fullName, m.interactionCount, 'inputs, slowest', m.inpMs, 'ms');
    }
  }
  ```

- **What it is for.** It is an early alarm, not a verdict. The story tests run React in development mode, on a CPU that isn't slowed. A story whose `inpMs` reaches 100 ms there goes to the script (step 2) on that interaction, and the script's result is the one the user gets.
- **What to ignore.** Read only the interaction timing. The add-on's other default limits (React render count, fps, frame time) fail big "all variations" stories in development mode, so its status says "failed" for stories that are fine. Never turn on `failOnError`.
- Tried on 2026-12-27 on a real project of 178 stories. 177 passed with real input, and the remaining one was a hidden-checkbox click. 95 stories reported timings, against 0 before, and the run took the same time (about 63 s).

## 3. Verdict

Judged on the slowed run (validated by the user, 2026-12-26):

| Worst time | Verdict | In plain words |
| -- | -- | -- |
| under 100 ms | good | "feels immediate, even on a slow device" |
| 100 to 200 ms | look at | "lags a little on a slow device" |
| over 200 ms | fix | "lags clearly on a slow device" |

Scrolling has no input event, so it is judged by its longest frame. When the verdict is fix, the script runs the interaction again with a CPU profile and prints the functions that took the most time.

The script measures neither the network nor the page around the component. Say so when it matters.

## 4. Report, then ask

- Give the result per story and per interaction in plain words, with the story links.
- For a "fix", name the cause from the profile in one sentence, and propose a change. Change the component's code only after the user's yes, because a speed fix often adds code and the user decides whether the gain is worth it.
- Fix only what a person can feel, confirmed on the production build. Never add complexity to win milliseconds nobody feels.
- After a fix, run the script again and give both results.

## Check

`node scripts/perf.mjs --check --project <a folder with Playwright>` runs it on an invented page: a plain list of 100 items must scroll well, and a field with slow key handling must be "fix", with its top functions.
