# storybook-skills

Claude Code skills to go from a component's list of variations to its Storybook page: the list is confirmed before anything is drawn, and the page is written only after the drawing is confirmed. Scripts do the comparing and checking; the user validates each step.

Examples in this repository are invented.

## Skills

| Skill | What it does |
| -- | -- |
| [component-variations](skills/component-variations/SKILL.md) | Lists a component's variations in text and asks four questions of each, before anything is drawn; writes the confirmed list to `Variations/<Component>.md` in the project's notes vault; `variations.py` compares it with the design and the stories. |
| [story-performance](skills/story-performance/SKILL.md) | Checks how a component's stories feel to use (typing, scrolling, clicking): first with the project's performance add-on in its story tests, then on a production build, at normal speed and on a CPU slowed 4 times; `perf.mjs` measures and gives a verdict in plain words. Part of the Storybook look review. |
| [story-behavior](skills/story-behavior/SKILL.md) | Checks automatically, pass or fail, that hovers, focus, tooltips and animations of a component's stories behave right with a real mouse and keyboard; `behavior.mjs` does it on a production build. Exceptions live in the project's `Design rules.md`. |
| [story-review](skills/story-review/SKILL.md) | Reviews a component's stories before their link is given: the project's story tests first (accessibility and speed add-ons), then `review.sh` builds Storybook once and runs the speed check, the behavior check and enlarged pictures in each theme and language; Claude then looks at the pictures through the global list and the project's `Design rules.md`. |

## Install

```sh
./install.sh   # links each skill of skills/ into ~/.claude/skills; reports a name already taken there
./check.sh     # runs the self-checks, on invented data; PLAYWRIGHT_PROJECT=<app folder> for the Playwright ones
```

The drawing-versus-story comparison (`story_compare.py`) lives in [figcraft-skills](https://github.com/aminesayagh/figcraft-skills), in its developer handoff skill.
