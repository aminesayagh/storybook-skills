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
- Not with a performance add-on in the story tests (tried on 2026-12-27): the play function types and clicks with `userEvent` from `storybook/test`, whose events Chrome's event timing doesn't count. Every story then reports no interaction at all. The add-on's default limits (render count, frame time) also fail big "all variations" stories in development mode.
- Never judge on `storybook dev`. It runs React in development mode, where times can be ten times worse than real. The dev server is for looking only.
- It runs one interaction at a time, never in parallel, or they slow each other down.
- By itself it types in a text field and scrolls a scrolling area. Clicks, and fields it can't find, go in a small JSON file passed with `--actions`:

  ```json
  { "plants--a-hundred": [{ "type": "click", "name": "Water all" }, { "type": "type", "into": "Search", "text": "fern" }, { "type": "scroll" }] }
  ```

- For a sequence (open a menu, then click an item; answer one question, then the next), give the earlier steps in `"before"`: they are played on the same page and not measured. `{ "type": "click", "name": "Water", "before": [{ "type": "click", "name": "Open menu" }] }`. A click is searched on the whole page, so items of menus, popovers and dialogs placed outside the story are found, among everything a person clicks (button, link, menu item, option, tab, checkbox, radio, switch); what is inert or hidden behind an open menu is left out. Add `"role": "menuitem"` to an action when two roles share a name.
- An action that can't start within 5 seconds is reported as "could not run" with its reason; the others still run, and the script ends with exit 1.
- Each interaction is measured at normal speed and with the CPU slowed 4 times, which stands for a slow device. The script records the time from input to screen (median and worst) and the frames over 50 ms.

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
