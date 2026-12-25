# storybook-skills

Claude Code skills to go from a component's list of variations to its Storybook page: the list is confirmed before anything is drawn, and the page is written only after the drawing is confirmed. Scripts do the comparing and checking; the user validates each step.

Examples in this repository are invented.

## Skills

None yet: see the issues.

## Install

```sh
./install.sh   # links each skill of skills/ into ~/.claude/skills; reports a name already taken there
./check.sh     # runs the self-checks, on invented data
```

The drawing-versus-story comparison (`story_compare.py`) lives in [figcraft-skills](https://github.com/aminesayagh/figcraft-skills), in its developer handoff skill.
