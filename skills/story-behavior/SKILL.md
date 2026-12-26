---
name: story-behavior
description: Check automatically, with a script that gives pass or fail, that a component's Storybook stories behave right with a real mouse and keyboard — every hover changes something, moves nothing around it and goes back when the mouse leaves, icon-only buttons have a name and a tooltip, what shows on hover also shows on keyboard focus, animations end and run smoothly, and nothing moves with reduced motion on. Runs as part of the Storybook look review, with story-performance, before the user gets the story links. Also use when the user asks whether hovers, tooltips, focus or animations of a component work. No review of pictures by Claude in this step.
---

# Story behavior

Story tests can all pass while a hover is broken: Testing Library's `userEvent` sends events but doesn't move a real mouse, so CSS `:hover` never applies. This script uses Playwright's real mouse and keyboard, on a production build, and answers pass or fail. It doesn't need Claude to look at pictures.

Whether a click gives the right result stays in each story's own test (its play function), since only the story knows it.

## When

- After a component's stories are written and their tests pass, before the user is asked to look at Storybook, together with `story-performance`. The Storybook look review calls both.
- When the user asks whether hovers, tooltips, focus or animations work.

## Run

`node scripts/behavior.mjs --project <app folder> --changed --exceptions "<vault>/Projects/<YY-MM Name>/Design rules.md"`, or `--story <id>` for each story. It builds Storybook for production in a temporary folder, as `story-performance` does, and deletes it at the end. Clicks to watch go in the same `--actions` file as for `perf.mjs`; here only their animation is checked.

For each element a person points at (button, link, menu item, option, tab, checkbox, radio, switch, and any row or card with a pointer cursor), one at a time:

| Check | Fails when |
| -- | -- |
| change | nothing visible changes on hover (a disabled element must not change) |
| shift | hovering it moves other parts of the component |
| leave | it doesn't go back to how it was when the mouse leaves |
| name, tooltip | an icon-only button has no name, or shows no tooltip (`role="tooltip"`) within 1 s |
| focus | what shows on hover doesn't show on keyboard focus, or can't be reached with the keyboard |
| end | an animation still runs 1 s after a hover or a click (endless ones, such as spinners, are listed, not failed) |
| smooth | a frame takes over 34 ms while it changes |
| motion | with reduced motion on, something moves or changes size (a fade is fine) |

Limits validated by the user on 2026-12-26.

## Exceptions

Some cases are meant to behave differently (a plain label that looks like a button, a tooltip shown elsewhere). They live in the project's notes vault, not in the code: a table in the project's `Design rules.md`.

```markdown
## Behavior exceptions

| Story | Element | Check | Reason |
| -- | -- | -- | -- |
| garden--list | button "Compost" | change | A plain label on purpose. |
```

- The element is written as the script prints it; the story is its id, or `*` for all.
- A row without a reason doesn't count.
- Add a row only after the user's yes, with their reason. Never add one to silence a failure on your own.

## Report

Give the script's result as it is: failures first, in plain words, then one line for what passed. With no failure, the user reads one sentence. For each failure, propose a fix in one sentence. Change the component's code only after the user's yes.

## Check

`node scripts/behavior.mjs --check --project <a folder with Playwright>` runs on an invented garden component: one story where everything is right, and one with exactly one fault for each check, plus one excused by an exceptions table.
