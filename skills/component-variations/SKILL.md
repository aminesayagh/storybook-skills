---
name: component-variations
description: List a component's variations (its states) in text, ask four questions of each, and write the confirmed list to the project's notes vault (Variations/<Component>.md) — before anything is drawn. Starts from the validated wireframe on the project's conception board. Also compares that list with the wireframe, the design and the Storybook stories, and names what is missing on either side. Use when the user asks to list, review or confirm the variations, states or cases of a component before drawing it, or to check that the design and the stories hold every variation of the list. Not for drawing (figcraft) or for writing the Storybook page.
---

# Component variations

Nothing is drawn before the user confirms the list. Most corrections came after the drawing; a good list catches them before (2026-12-25).

## 1. Read

A design starts from the validated wireframe on the project's conception board (user, 2026-12-25). The wireframe comes first.

1. **The wireframe.** Find the component's box on the project's board (an Excalidraw file): a widget titled `W12 · Name`, its states titled `W12.1 · …`. A component can span several widgets: write down which ones make it up (W02, W06, W11), so that none is forgotten. Read each in full, and look at its drawings as pictures: export them, don't stop at the box titles.
2. Then the rest:
   - The component's code, if it exists: its props, its states, what it loads, what can fail.
   - The use cases of the feature, in the project's notes.
   - The existing design and stories, if any.
   - Don't add a state that nothing above asks for. Say where each variation comes from when it is not obvious.

## 2. Write the list, in the chat

- Under the title, the line `Wireframe: W12.` with every widget of step 1 (`Wireframe: none.` when there is no wireframe). It is part of the list the user confirms.
- Sections in the order the person meets them (a new task before a late one).
- Each variation: a short code, the code of its wireframe state (W12.1), what is on screen, the one next action. A variation the wireframe doesn't have says `(new)`.
- One prefix per component, two digits: B01, B02… A code is never reused for another variation.

## 3. Ask four questions of each variation

From the user's corrections (2026-12-25):

1. **Is there one thing to do or to fix?** ("one information to fix at a time")
2. **Does every button and field work in this state?** If not, should it be there?
3. **Do we show something we can't know?** For example the state of an outside system the app has no access to.
4. **Would the reader understand each word?** No technical codes, no vague labels such as "Settings".

Show only the variations where a question raises something: the code, the question's number, one line.

## 4. End the answer

1. **Differences with the wireframe:** every state left out, added or changed compared with the wireframe, each with its reason (not built yet, can't be known, same as another). The user sees them before confirming the list. A wireframe state that was replaced is shown as replaced, never as "later".
2. **One question**, the most important. The next one comes after the answer. One question at a time.

## 5. On confirmation, write the file

Only after the user confirms the list. Before that, the list stays in the chat.

In the project's notes vault, `Projects/<YY-MM Name>/Variations/<Component>.md`, beside `Grammar.md` and `Avatars/`, linked from `Index.md` under Spec. The list is conception work, a spec of the project, so it lives with the other specs, not in the code (the user, 2026-12-25). The Storybook skill reads the same file. Format:

```markdown
# Task card

Wireframe: W12.

Confirmed 2026-12-25.

## A new task
- **B01** (W12.1) A task with a title and no date. Next: set a date.
- **B02** (W12.2) A task due tomorrow. Next: tick it when done.

## Late
- **B03** (W12.3) The date has passed; the date is red. Next: move the date.
- **B04** (new) Done late, ticked. Next: none, it is kept for a week.

## Left out
- W12.4 A shared task: sharing is not built yet.
```

- `Wireframe: W12, W13.` under the title: the widgets that make up the component, or `Wireframe: none.`
- A variation is one line: `- **CODE** (W12.1) what is on screen. Next: the one action.` `(new)` when the wireframe has no such state. A line without the wireframe code (the first format) still reads, but the board check can't count it.
- `## ` sections in the order the person meets them. `## Left out` holds lines without a variation code; a wireframe state left out is named there by its code (W12.4).
- A change to a confirmed list is confirmed again, then written.

## 6. Compare with the wireframe, the design and the stories

```sh
python3 scripts/variations.py "$VAULT/Projects/26-12 Todo/Variations/Task card.md" --board board.excalidraw --design design/app.figcraft --under "Task card" --stories 'src/**/*.stories.tsx'
```

- `--board`: every state of the widgets the `Wireframe:` line declares (or a line refers to) that the list doesn't name and `## Left out` doesn't name either; and every wireframe code of the list that isn't on the board. It reads the board's titles only (widgets in blue `#1971c2`, states in orange `#f08c00`, as the board tools draw them); a copy of the board is enough. A list without the `Wireframe:` line fails.
- Reads the saved design file (a zip), never the open window: ask the user to save first.
- The design side: a layer named exactly the code. The stories side: `data-testid="B01"`, `data-code`, `code: 'B01'`, or a story named `B03 …` (`B07 to B09: …` counts the three). The same rule as `story_compare.py`, so its comparison finds them too.
- Reports, per code, list / design / stories, then what is missing on each side, and codes found that are not in the list. Exit 1 when something is missing.
- `--under NAME` counts only the design codes inside that layer (the component's board), as in `story_compare.py`. When several layers have that name, give the board's id.
- A code built at run time in a story (`` `B${n}` ``) can't be found by text: write the codes as text, or the script reports them missing.
- `--code` when the default (the list's letters, two digits or more) catches other components.
- `variations.py --check` runs its self-check on invented data.

Report the missing codes in words: which variation, missing where.
