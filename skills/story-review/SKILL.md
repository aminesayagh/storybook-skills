---
name: story-review
description: Review a component's Storybook stories before giving the user a link to them — the accessibility and look-change checks of the project's story tests first; then one script builds Storybook once and runs the speed check (story-performance), the behavior check (story-behavior) and enlarged pictures of each story in each theme and language; then Claude looks at the pictures through the global list of look points and the project's own list in its Design rules.md. Use every time a story is written or changed and its tests pass, before saying it is done or giving its link, and when the user asks to review a component's stories or its Storybook page. When the user corrects a story's look, propose a new review point.
---

# Story review, before giving a link

Story tests prove what a story does, not how it looks, how fast it feels or how it reacts to a real mouse. This review runs before the user gets a link to a story, so they get the links and the three results together, in plain words. The user doesn't have to ask for it.

## 1. Accessibility and look changes, in the project's story tests

When the project runs its stories as tests (`@storybook/addon-vitest`) and has `@storybook/addon-a11y`, run them in the background before the script (validated by the user, 2026-12-27). The add-on runs axe, the standard accessibility checker, after each play function.

- In the project's `.storybook/preview`: `a11y: { test: 'error' }`, so a violation fails the story.
- Animations off in the test browser (Playwright's `reducedMotion: 'reduce'`, in the browser settings of `vitest.config`). Otherwise axe measures colors in the middle of a fade, and reports low contrast that isn't there.
- In each theme the project has, dark included: a text color inherited from the page can make a button unreadable in dark only.
- Read axe's *incomplete* results too, not only its violations. When another element covers a text, axe can't measure its contrast and reports it as incomplete, so a really weak contrast can pass.
- Fix the causes: a few causes usually explain most of the failing stories. Mark a story `test: 'todo'` only for a cause the project can't fix yet, with the reason in a comment.
- Known false alarms, exempted on the story or the element with a comment (`a11y: { config: { rules: [{ id, enabled: false }] } }`): `scrollable-region-focusable` on a list driven from a text field (`aria-activedescendant`), `landmark-no-duplicate-main` on a page that shows several copies of one screen, and `aria-valid-attr-value` inside a third-party component whose row and column numbers start at 0.
- **Look changes.** The same story tests can also catch a story whose look changed when nobody asked for it, for example a shared component that moved another one by a few pixels. Vitest's `toMatchScreenshot` keeps a reference picture of each story, fails a story whose picture changed, and saves the new picture beside the difference. Propose this to the project, in `.storybook/preview` (validated by the user, 2026-12-27):

  ```ts
  afterEach: async ({ id, globals, parameters }) => {
    // Only under Vitest: the normal Storybook page has no vitest/browser.
    if (!(globalThis as { __vitest_browser__?: boolean }).__vitest_browser__ || parameters.lookCheck === 'off') return;
    const [{ page }, { expect }] = await Promise.all([import('vitest/browser'), import('vitest')]);
    // The whole page, not the story's area: menus and tooltips float outside it. (documentElement hangs.)
    const { body } = document;
    body.style.minHeight = '100vh';
    try { await expect.element(page.elementLocator(body)).toMatchScreenshot(`${id}-${globals.theme ?? 'default'}`); }
    finally { body.style.minHeight = ''; }
  },
  ```

  - Writing the pictures needs `test.api.allowWrite: true` in the project's Vitest config: the Vitest add-on turns it off by default, and every story then fails with "Couldn't write file to fs" (the command-line flag is ignored). It loosens a safety default, so ask the user before adding it.
  - The picture's name holds the story's id: with only the theme, all the stories of a file would share one picture. Each theme gets its own picture.
  - The reference pictures go in `__screenshots__` folders, committed with the code. They depend on the machine and its fonts (each file name holds the browser and the system), so they are made where they are checked. The first run makes them, and every story fails in it: that is normal.
  - After making them, look at them once: a blank picture passes forever.
  - Animations off, as above, or a picture is taken in the middle of a fade. A story with a clock, a date or a random value is unstable: fix the value in the story, or give it `parameters: { lookCheck: 'off' }` with the reason in a comment. Two clean runs don't prove a story is stable.
  - Its cost, on a project of about 180 stories: about 60 % more test time, and about 30 KB per picture. It caught a changed text color and a 2 px gap.
  - A failure is read on its picture and its difference. A change nobody asked for is fixed. An intended change is accepted with the user's yes, with `vitest --update` on that story file. Never accept every failure at once.
- Changing a project's `.storybook` or Vitest setup is the project's work: propose it, don't do it unasked.

## 2. The automatic part, in the background

```sh
sh scripts/review.sh --project <app folder> --story <id> [--story <id>]... --out <scratch folder>/pictures \
  --exceptions "<vault>/Projects/<YY-MM Name>/Design rules.md" --globals "theme:light" --globals "theme:dark"
```

- Run it in the background (the Bash tool's `run_in_background`), never in the foreground, so the session stays free; its result arrives on its own (validated by the user, 2026-12-26). `--changed` takes the stories changed since main instead of `--story`.
- It builds Storybook for production once, then runs, one after the other: the speed check (`story-performance`), the behavior check (`story-behavior`), and the pictures. It deletes the build at the end.
- `--globals`: one set of pictures per theme and per language, with the names the project gives them in `.storybook/preview` (its `globalTypes` or `initialGlobals`). For two themes and two languages, give four: `"theme:light;locale:en"`, `"theme:dark;locale:en"`, and so on.
- `--width`: the real width of the component's container, when it lives in a narrow panel. A wide window hides the breakpoints of a narrow one. Without `--width`, a story wider than the window (a grid of variations) gets a window as wide as it, so nothing is cut; with it, a wider story is pictured cut, as in the app, and the script says so (`cut: …`): name it in the answer.
- When no story has a field to type in, an area to scroll or `--actions`, the speed section says speed was not measured: say so too.
- A component that lists or grows needs its heavy story first (`story-performance`, step 1). Clicks to time and watch go in `--actions`.

## 3. The look, on the pictures

The pictures are at scale 2, of the story's own area, taken once its play function has ended. A story with a part drawn outside its area (a toast, a menu, a dialog) gets a picture of the whole page instead, and a note says so. Look at each one, then:

1. Go through each point of the **global list** below.
2. Then each point of the **project's list**: the project's `Design rules.md`, in its folder of the notes vault (beside `Index.md`). Its points apply to the design and to the stories; the `## Storybook` section holds those for stories only. Its `## Behavior exceptions` table is for the behavior check, not for this list. There may be no file yet.
3. Fix what fails, or name it in the answer.

Global list (the points validated for FigCraft designs on 2026-12-25, which hold for stories too):

- Two texts side by side sit on the same line: a time or a count beside a name is not a pixel higher or lower.
- A text does not run past the edge of the icon or the element above it that it lines up with.

**Beside the design.** When the component has a FigCraft drawing, also compare each story with it, using `story_compare.py` from figcraft-developer-handoff (validated by the user, 2026-12-27):

```sh
python3 ~/.claude/skills/figcraft-developer-handoff/scripts/story_compare.py <design.figcraft> http://127.0.0.1:<port> <scratch folder>/design \
  --title "<story title>" --themes light,dark --global theme
```

- It needs a served production build: `storybook build -o <scratch folder>/sb`, then `python3 -m http.server <free port>` in it. Run both in the background, and stop the server by its pid at the end. It reads the design file and never changes it: never open or drive the user's own FigCraft window.
- A story finds its drawing by the same short code on both sides: a layer named `C01` in the design, and `data-testid="C01"` in the story, or a story name starting with `C01`. When the component has no codes yet, say so and propose them, rather than skipping the comparison silently.
- Look at the first pictures of `<scratch folder>/design/index.html` (drawing | story | differences, most different first) before reporting: a difference can come from a fake text or a fake picture in the story, not from the code.
- Report what differs from the design (a block moved or resized, another color) with a fix proposed. The design leads: the story is fixed, not the drawing, unless the user says otherwise.

## 4. Report

One short answer, in this order, in plain words, never metric names:

- the links to the stories;
- speed: "typing feels immediate, even on a slow device", or what lags and why, with a fix proposed;
- accessibility: "no problem found by the accessibility check", or its failures with a fix proposed for each;
- look changes: the stories whose picture changed, each with "intended?" asked, or "no story changed its look";
- behavior: the script's one sentence, or its failures with a fix proposed for each;
- look: what the lists found and what differs from the design, or "nothing found on the review points".

Change the component's code only after the user's yes, for every fix the review proposes.

## 5. When the user corrects a story's look

After the answer, propose a review point, as the FigCraft look review does: one sentence, with the user's words and the date. If the user approves, ask whether it is **global** (every project) or **for this project**.

- A global point goes in the list above, in general terms: this repository is public, so never a project's names.
- A project point goes under `## Storybook` in the project's `Design rules.md` in the vault (the file and the section are created with the user's yes the first time, and the file is linked from `Index.md`).
- A point a script can measure goes in a script instead (`story-behavior`, or `story_compare.py` in figcraft-skills), and leaves the list.

## Check

`node scripts/pictures.mjs --check --project <a folder with Playwright>` takes the pictures of an invented story in two themes, and checks they are taken after its play function, at scale 2. `review.sh` only chains the three scripts; each has its own check.
