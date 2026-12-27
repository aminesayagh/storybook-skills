---
name: story-performance
description: Check how a component's Storybook stories feel to use (typing, scrolling, clicking) — first with the project's performance add-on in its story tests when it has one, then with a script on a production build, at normal speed and on a CPU slowed 4 times, with a script that measures and gives a verdict in plain words. Runs as part of the Storybook look review, after a component's stories are written and their tests pass, before the user gets the story links. Also use when the user asks whether a component is slow, laggy or janky, or to check or measure its performance. Reports first; changes the component's code only with the user's yes.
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

## 2. First, the project's own story tests

Many projects already measure speed inside their story tests, with a performance add-on: for example GitHub's `@github-ui/storybook-addon-performance-panel`, under `@storybook/addon-vitest`. When the project has one, use it before the script (validated by the user, 2026-12-27):

- Its limits go in `.storybook/preview`, in the project:

  ```ts
  parameters: { performancePanel: { report: true, failOnError: true, budgets: { inpMs: { warning: 100, error: 200 } } } }
  ```

  `inpMs` is the time from an input to the screen. 100 and 200 ms are the limits of step 4. The add-on marks this test mode as experimental.
- Run the project's story tests in the background. A story fails when one of its interactions passes 200 ms.
- The add-on measures only what the story's play function does. A story without interaction gets `insufficient-data`, which is no failure. A story whose speed matters (typing, a long list) needs its play function to do that interaction.
- These tests run React in development mode, which is slower than real. A pass there holds. A failure is confirmed with the script (step 3) on the production build before it is called a fix.

The script still does what the add-on can't: the run on a slow device, and the interactions it drives by itself.

## 3. Measure on a slow device

Run the script in the background (the Bash tool's `run_in_background`), never in the foreground: a build and a run take from several seconds to a few minutes, and the session must stay free for the user and for other work meanwhile (validated by the user, 2026-12-26). Don't poll it: its result arrives on its own when it ends. Then read it and report.

`node scripts/perf.mjs --project <app folder> --changed`, or `--story <id>` for each story. Playwright and Storybook come from the app's own `node_modules`: nothing to install.

- The script builds Storybook for production into a temporary folder and serves it. It stops the server and deletes the folder at the end.
- Never judge on `storybook dev`. It runs React in development mode, where times can be ten times worse than real. The dev server is for looking only.
- It runs one interaction at a time, never in parallel, or they slow each other down.
- By itself it types in a text field and scrolls a scrolling area. Clicks, and fields it can't find, go in a small JSON file passed with `--actions`:

  ```json
  { "plants--a-hundred": [{ "type": "click", "name": "Water all" }, { "type": "type", "into": "Search", "text": "fern" }, { "type": "scroll" }] }
  ```

- For a sequence (open a menu, then click an item; answer one question, then the next), give the earlier steps in `"before"`: they are played on the same page and not measured. `{ "type": "click", "name": "Water", "before": [{ "type": "click", "name": "Open menu" }] }`. A click is searched on the whole page, so items of menus, popovers and dialogs placed outside the story are found, among everything a person clicks (button, link, menu item, option, tab, checkbox, radio, switch); what is inert or hidden behind an open menu is left out. Add `"role": "menuitem"` to an action when two roles share a name.
- An action that can't start within 5 seconds is reported as "could not run" with its reason; the others still run, and the script ends with exit 1.
- Each interaction is measured at normal speed and with the CPU slowed 4 times, which stands for a slow device. The script records the time from input to screen (median and worst) and the frames over 50 ms.

## 4. Verdict

Judged on the slowed run (validated by the user, 2026-12-26):

| Worst time | Verdict | In plain words |
| -- | -- | -- |
| under 100 ms | good | "feels immediate, even on a slow device" |
| 100 to 200 ms | look at | "lags a little on a slow device" |
| over 200 ms | fix | "lags clearly on a slow device" |

Scrolling has no input event, so it is judged by its longest frame. When the verdict is fix, the script runs the interaction again with a CPU profile and prints the functions that took the most time.

The script measures neither the network nor the page around the component. Say so when it matters.

## 5. Report, then ask

- Give the result per story and per interaction in plain words, with the story links.
- For a "fix", name the cause from the profile in one sentence, and propose a change. Change the component's code only after the user's yes, because a speed fix often adds code and the user decides whether the gain is worth it.
- Fix only what a person can feel, confirmed on the production build. Never add complexity to win milliseconds nobody feels.
- After a fix, run the script again and give both results.

## Check

`node scripts/perf.mjs --check --project <a folder with Playwright>` runs it on an invented page: a plain list of 100 items must scroll well, and a field with slow key handling must be "fix", with its top functions.
