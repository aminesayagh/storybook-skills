---
name: story-behavior
description: Check automatically, with a script that gives pass or fail, that a component's Storybook stories behave right with a real mouse and keyboard — every hover changes something, moves nothing around it and goes back when the mouse leaves, icon-only buttons have a name and a tooltip, what shows on hover also shows on keyboard focus, animations end and run smoothly, and nothing moves with reduced motion on. Runs as part of the Storybook look review, with story-performance, before the user gets the story links. Also use when the user asks whether hovers, tooltips, focus or animations of a component work. No review of pictures by Claude in this step.
---

# Story behavior

Story tests can all pass while a hover is broken: Testing Library's `userEvent` sends events but doesn't move a real mouse, so CSS `:hover` never applies. This script uses Playwright's real mouse and keyboard, on a production build, and answers pass or fail. It doesn't need Claude to look at pictures.

Whether a click gives the right result stays in each story's own test (its play function), since only the story knows it.

The story's area is `#storybook-root` plus the parts a library draws directly in the page (toasts, menus, dialogs, popovers); Storybook's own screens are left out. A problem in such a part is printed "in a floating part, outside the story". Never edit the script to change its root: `~/.claude/skills/story-behavior` is a link to the repository, so a `cp -r` copy is the repository itself.

## When

- After a component's stories are written and their tests pass, before the user is asked to look at Storybook, together with `story-performance`. The Storybook look review calls both.
- When the user asks whether hovers, tooltips, focus or animations work.

## Run

Run the script in the background (the Bash tool's `run_in_background`), never in the foreground: a build and a run take from several seconds to a few minutes, and the session must stay free for the user and for other work meanwhile (validated by the user, 2026-12-26). Don't poll it: its result arrives on its own when it ends. Then read it and report.

`node scripts/behavior.mjs --project <app folder> --changed --exceptions "<vault>/Projects/<YY-MM Name>/Design rules.md"`, or `--story <id>` for each story. It builds Storybook for production in a temporary folder, as `story-performance` does, and deletes it at the end. Clicks to watch go in the same `--actions` file as for `perf.mjs`; here only their animation is checked.

For one copy of each kind of element a person points at (button, link, menu item, option, tab, checkbox, radio, switch, and any row or card with a pointer cursor; same tag, role and classes is one kind; see-through ones, at opacity 0, are left out since nobody can point at them), one at a time on each of 4 pages side by side (smoothness alone runs on one page):

| Check | Fails when |
| -- | -- |
| change | nothing visible changes on hover (a disabled element must not change) |
| shift | hovering it moves other parts of the component that are seen before and after: a place or a height changes (a text cut with an ellipsis, or a box holding one, may get narrower) |
| leave | it doesn't go back to how it was when the mouse leaves |
| name, tooltip | an icon-only button (an svg, or a picture of 24 px or less) has no name, or shows no tooltip (`role="tooltip"`) within 1 s |
| focus | what shows on hover doesn't show when the element, or something focusable inside it, has the keyboard focus |
| end | an animation still runs 1 s after a hover or a click (endless ones, such as spinners, are listed, not failed; scroll-driven ones are left out, as they never end) |
| smooth | a frame takes over 34 ms while it changes |
| motion | with reduced motion on, something moves or changes size, tooltips included; the moving part is named, and a part outside the element (a shared tooltip) is reported once with the number of kinds that show it (a fade is fine) |

Limits validated by the user on 2026-12-26. The script starts once the story has finished rendering, its play function included (Storybook's `storyRendered` event); an element the story still replaces is noted as gone, one that can't be hovered is reported, and the others are checked. Between two elements the script waits until animations are over and no tooltip is left, so that a late tooltip is not blamed on the next element. When a box, the button inside it and its icon fail for the same reason, only the box is reported. Failures are printed as each story ends; a run that is stopped keeps them and still deletes its build.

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

`node scripts/behavior.mjs --check --project <a folder with Playwright>` runs on an invented garden component: one story where everything is right, and one with exactly one fault for each check (one of them repeated 3 times, reported once), plus one excused by an exceptions table. The right story holds the cases that must not fail: a tooltip closing late, a clickable box whose inner button shows the same on focus, a text with an ellipsis (or a button holding one) getting narrower, a photo in a button. The right story also has a scroll-driven shadow and a button that appears on hover from out of the flow. A third story replaces its content 1.5 s after load, like a play function; the element it adds must be checked.
