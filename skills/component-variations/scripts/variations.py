#!/usr/bin/env python3
"""Compare a component's confirmed list of variations with its design and its stories. Writes nothing.

  variations.py LIST [--board FILE.excalidraw] [--design FILE.figcraft [--under NAME]] [--stories GLOB] [--code REGEX]
  variations.py --check            self-check on invented data

LIST is the component's file in the notes vault, Projects/<YY-MM Name>/Variations/<Component>.md (format in SKILL.md): a variation is a line
  - **B01** (W12.1) What is on screen. Next: the one next action.
under a "## " section; (W12.1) is its state on the wireframe, (new) when the wireframe has none.
A line without it (the first format) still reads. Prints, per code, whether it is in the list, in the design and in the stories,
then names what is missing on either side.
With --board (the conception board, an Excalidraw file): every state of the widgets the list declares
(the line 'Wireframe: W02, W06.' under the title, or 'Wireframe: none.'; missing, exit 1) or refers to,
that the list doesn't name, unless "## Left out" names it, and every wireframe code of the list not on the board.
Exit 1 when something is missing or the list is malformed.

A code is found as story_compare.py (figcraft-developer-handoff) finds it:
- in the design (the saved file, a zip holding document.json; no window): a layer named exactly the code,
  a frame, component, instance or group; one inside a layer of the same code is its label, not counted;
  with --under NAME, only the layers inside the layer of that name or id (the component's board);
- in the stories (text search in the files of GLOB, *.stories.tsx): a quoted value that is exactly the code
  (data-testid="B01", data-code="B01", code: 'B01'), or a story name starting with the code
  (name: 'B03 after Delete'; 'B07 to B09: the date' counts B07, B08 and B09).
On the board (rule of board-tools' catalog.py): a widget is a text in #1971c2 "W12 · Name", a state a text in
#f08c00 whose first line is "W12.1 · Name"; a state belongs to the widget of its number.
--code defaults to the letters of the list's codes followed by two digits or more (B\\d{2,} for B01, B02...).
"""
import glob, json, os, re, sys, tempfile, zipfile

LINE = re.compile(r"^\s*[-*]\s+\*\*(?P<code>[^*]+)\*\*\s*(?:\((?P<wire>W\d+(?:\.\d+)?|new)\)\s*)?(?P<rest>.*)$")
WIRE = re.compile(r"\bW\d+(?:\.\d+)?\b")
STATE = re.compile(r"^(W\d+\.\d+)\s*·\s*(.+)$")
WIDGET = re.compile(r"^(W\d+)\s*·\s*(.+)$")


def parse(text):
    """[(section, code, on screen, next action, wireframe code or "new" or None)] and [errors], in the order of the file."""
    out, errors, section, seen = [], [], None, set()
    for n, line in enumerate(text.splitlines(), 1):
        if line.startswith("## "):
            section = line[3:].strip()
            continue
        m = LINE.match(line)
        if not m:
            continue
        code, rest = m["code"].strip(), m["rest"]
        if not re.fullmatch(r"[A-Z]+\d+", code):
            errors.append(f"line {n}: {code!r} is not a code (letters then digits, like B09)")
            continue
        screen, sep, action = rest.partition("Next:")
        if not sep or not screen.strip() or not action.strip():
            errors.append(f"line {n}: {code} needs what is on screen, then 'Next:' and one action")
        if section is None:
            errors.append(f"line {n}: {code} is under no '## ' section")
        if code in seen:
            errors.append(f"line {n}: {code} is listed twice")
        seen.add(code)
        out.append((section, code, screen.strip(), action.strip(), m["wire"]))
    if not out and not errors:
        errors.append("no variation found: a line is '- **B01** What is on screen. Next: one action.'")
    return out, errors


def declared(text):
    """The widgets of the line 'Wireframe: W02, W06.' under the title (an empty set for 'Wireframe: none.'), or None."""
    m = re.search(r"^Wireframe:\s*(.*)$", text, re.M)
    return None if m is None else set(re.findall(r"\bW\d+\b", m[1]))


def left_out(text):
    """The wireframe codes named in the '## Left out' section."""
    out, here = set(), False
    for line in text.splitlines():
        if line.startswith("## "):
            here = line[3:].strip().lower() == "left out"
        elif here:
            out |= set(WIRE.findall(line))
    return out


def board_states(path):
    """{widget code: (title, {state code: title})}: the widget and state titles of a conception board."""
    els = [e for e in json.load(open(path, encoding="utf-8")).get("elements", []) if not e.get("isDeleted")]
    out = {}
    for e in els:
        if e.get("type") != "text":
            continue
        first = e.get("text", "").split("\n")[0]
        w, st = WIDGET.match(e.get("text", "")), STATE.match(first)
        if e.get("strokeColor") == "#1971c2" and w:
            out.setdefault(w[1], [None, {}])[0] = w[2]
        elif e.get("strokeColor") == "#f08c00" and st:
            out.setdefault(st[1].split(".")[0], [None, {}])[1][st[1]] = st[2]
    return {k: (t, v) for k, (t, v) in out.items()}


def wire_order(c):
    return tuple(int(x) for x in c[1:].split("."))


def design_codes(path, code, under=None):
    """{code: [layer ids]}: layers named exactly a code, the outermost of each (same rule as story_compare.py).
    With under, only the layers inside the layer of that name or id (a board or frame)."""
    nodes = json.loads(zipfile.ZipFile(path).read("document.json"))["nodes"]

    def full(n):  # an instance or a copy in one is saved with what it changes only: the rest is its source's
        return {**full(nodes[str(n["source"])]), **n} if "source" in n and str(n["source"]) in nodes else n
    root = None
    if under:
        hits = [i for i, n in nodes.items() if full(n).get("name") == under or i == under]
        if len(hits) != 1:
            sys.exit(f"{len(hits)} layers are named {under!r}: give an id")
        root = hits[0]
    out = {}
    for i, n in nodes.items():
        n = full(n)
        name = n.get("name", "")
        if not re.fullmatch(code, name) or n.get("type") not in ("frame", "component", "instance", "group", "componentSet"):
            continue
        p, inside, keep = n.get("parent"), False, root is None
        while p is not None and str(p) in nodes:
            inside |= full(nodes[str(p)]).get("name") == name
            keep |= str(p) == root
            p = nodes[str(p)].get("parent")
        if keep and not inside:
            out.setdefault(name, []).append(i)
    return out


def story_codes(pattern, code):
    """{code: [files]}: quoted values that are exactly a code, and story names that start with one."""
    out = {}
    quoted = re.compile(r"""(['"`])(?P<c>(?:%s))\1""" % code)
    named = re.compile(r"""\bname:\s*['"`](?P<a>(?:%s))(?:\s+to\s+(?P<b>(?:%s)))?\b""" % (code, code))
    for f in sorted(glob.glob(pattern, recursive=True)):
        text = open(f, encoding="utf-8", errors="replace").read()
        found = {m["c"] for m in quoted.finditer(text)}
        for m in named.finditer(text):
            found.add(m["a"])
            if m["b"]:
                (a, x), (b, y) = re.fullmatch(r"(\D+)(\d+)", m["a"]).groups(), re.fullmatch(r"(\D+)(\d+)", m["b"]).groups()
                if a == b and int(x) < int(y) <= int(x) + 50:
                    found |= {f"{a}{k:0{len(x)}d}" for k in range(int(x), int(y) + 1)}
        for c in found:
            out.setdefault(c, []).append(f)
    return out


def default_code(codes):
    letters = sorted({re.match(r"[A-Z]+", c)[0] for c in codes})
    return "(?:%s)\\d{2,}" % "|".join(letters) if letters else r"[A-Z]\d{2,}"


def order(c):
    m = re.fullmatch(r"(\D*)(\d+)", c)
    return (m[1], int(m[2])) if m else (c, 0)


def compare(list_path, design=None, stories=None, code=None, say=print, under=None, board=None):
    """Prints the comparison; returns 0 when nothing is missing, 1 otherwise."""
    text = open(list_path, encoding="utf-8").read()
    rows, errors = parse(text)
    for e in errors:
        say(f"! list: {e}")
    listed = [r[1] for r in rows]
    code = code or default_code(listed)
    sides = {}
    if design:
        sides["design"] = design_codes(design, code, under)
    if stories:
        sides["stories"] = story_codes(stories, code)
        if not glob.glob(stories, recursive=True):
            say(f"! no file matches {stories}")
            errors.append("no story file")
    say(f"{len(listed)} variations in the list, code {code}")
    width = max([len(c) for c in listed] + [4])
    say("code".ljust(width) + "  list" + "".join(f"  {s}" for s in sides))
    every = list(dict.fromkeys(listed + sorted({c for s in sides.values() for c in s} - set(listed), key=order)))
    for c in every:
        say(c.ljust(width) + ("  yes " if c in listed else "  -   ") + "".join(f"  {'yes' if c in s else '-':<{len(n)}}" for n, s in sides.items()))
    missing = False
    for n, s in sides.items():
        gone = [c for c in listed if c not in s]
        extra = sorted(set(s) - set(listed), key=order)
        if gone:
            say(f"Missing in the {n}: {', '.join(gone)}")
        if extra:
            say(f"In the {n}, not in the list: {', '.join(extra)}")
        missing |= bool(gone or extra)
    if board:
        on = board_states(board)
        named = {r[4] for r in rows if r[4] and r[4] != "new"}
        out = left_out(text)
        known = set(on) | {c for _, st in on.values() for c in st}
        decl = declared(text)
        if decl is None:
            say("! list: no Wireframe: line (under the title: 'Wireframe: W02, W06.' or 'Wireframe: none.')")
            errors.append("no Wireframe: line")
        decl = decl or set()
        widgets = sorted(({c.split(".")[0] for c in named | out} | decl) & set(on), key=wire_order)
        say(f"Board: {len(widgets)} widget(s) declared or referred to, {sum(len(on[w][1]) for w in widgets)} state(s)")
        for w in widgets:
            title, st = on[w]
            for c in sorted(st, key=wire_order):
                where = "listed" if c in named else "left out" if c in out else "MISSING"
                say(f"  {c} · {st[c]}: {where}")
        gone = [c for w in widgets for c in sorted(on[w][1], key=wire_order) if c not in named and c not in out]
        unknown = sorted((named | out | decl) - known, key=wire_order)
        if gone:
            say(f"On the wireframe, not in the list nor left out: {', '.join(gone)}")
        if unknown:
            say(f"In the list, not on the board: {', '.join(unknown)}")
        new = [r[1] for r in rows if r[4] == "new"]
        if new:
            say(f"Added, with no wireframe state: {', '.join(new)}")
        missing |= bool(gone or unknown)
    if not missing and not errors:
        say("Nothing missing.")
    return 1 if missing or errors else 0


def check():
    """Self-check on an invented to-do app's Task card."""
    d = tempfile.mkdtemp(prefix="variations-check-")
    lst = os.path.join(d, "task-card.variations.md")
    open(lst, "w").write(
        "# Task card\n\nConfirmed 2026-12-25.\n\n"
        "## A new task\n"
        "- **B01** A task with a title and no date. Next: set a date.\n"
        "- **B02** A task with a date, due tomorrow. Next: tick it when done.\n\n"
        "## Late\n"
        "- **B03** The date has passed; the date is red. Next: move the date.\n"
        "- **B04** Done late, ticked. Next: none, it is kept for a week.\n\n"
        "## Left out\n- The shared task: no sharing yet.\n")
    rows, errors = parse(open(lst).read())
    assert errors == [], errors
    assert [(r[0], r[1]) for r in rows] == [("A new task", "B01"), ("A new task", "B02"), ("Late", "B03"), ("Late", "B04")], rows
    assert rows[2][2] == "The date has passed; the date is red." and rows[2][3] == "move the date.", rows[2]
    bad = parse("## A\n- **B01** No action here.\n- **B01** Twice. Next: go.\n- **task** x. Next: y.\n")[1]
    assert len(bad) == 3 and "Next:" in bad[0] and "twice" in bad[1] and "not a code" in bad[2], bad

    nodes = {
        "1": {"type": "page", "name": "Page 1", "children": [11, 12]},
        "11": {"type": "frame", "name": "Task card", "parent": 1, "children": [2, 5, 7, 9]},
        "12": {"type": "frame", "name": "Other board", "parent": 1, "children": [13]},
        "13": {"type": "frame", "name": "B06", "parent": 12},          # another component's, outside the board
        "2": {"type": "frame", "name": "B01", "parent": 11, "children": [3, 4]},
        "3": {"type": "text", "name": "B01", "parent": 2},           # its label, inside it: not counted again
        "4": {"type": "text", "name": "Title", "parent": 2},
        "5": {"type": "component", "name": "B02", "parent": 11, "children": [6]},
        "6": {"type": "text", "name": "Title", "parent": 5},
        "7": {"type": "instance", "source": 5, "parent": 11},          # an instance keeps only its source: named B02
        "9": {"type": "frame", "name": "B05", "parent": 11},           # drawn, not in the list
        "10": {"type": "frame", "name": "Notes", "parent": 1},
    }
    fig = os.path.join(d, "todo.figcraft")
    with zipfile.ZipFile(fig, "w") as z:
        z.writestr("document.json", json.dumps({"nodes": nodes}))
    found = design_codes(fig, default_code(["B01"]))
    assert found == {"B01": ["2"], "B02": ["5", "7"], "B05": ["9"], "B06": ["13"]}, found
    found = design_codes(fig, default_code(["B01"]), "Task card")
    assert found == {"B01": ["2"], "B02": ["5", "7"], "B05": ["9"]}, found

    os.makedirs(os.path.join(d, "src"))
    open(os.path.join(d, "src", "TaskCard.stories.tsx"), "w").write(
        "// B04 is not drawn yet (a comment does not count)\n"
        "const cards = [{ code: 'B01', label: 'no date' }];\n"
        "export const All = { render: () => <figure data-testid=\"B02\" /> };\n"
        "export const Late = { name: 'B03 to B03: late' };\n"
        "export const Later = { name: 'B07 to B09: the date' };\n"
        "export const Other = { name: 'Bxx not a code' };\n")
    st = story_codes(os.path.join(d, "src", "**", "*.stories.tsx"), default_code(["B01"]))
    assert sorted(st, key=order) == ["B01", "B02", "B03", "B07", "B08", "B09"], st

    lines = []
    assert compare(lst, fig, say=lines.append) == 1 and "In the design, not in the list: B05, B06" in lines, lines
    lines = []
    status = compare(lst, fig, os.path.join(d, "src", "**", "*.stories.tsx"), say=lines.append, under="Task card")
    out = "\n".join(lines)
    assert status == 1, out
    assert "Missing in the design: B03, B04" in out, out
    assert "In the design, not in the list: B05" in lines, out
    assert "Missing in the stories: B04" in out, out
    assert "In the stories, not in the list: B07, B08, B09" in out, out

    full = os.path.join(d, "full.variations.md")
    open(full, "w").write("## A new task\n- **B01** A title. Next: set a date.\n- **B02** A date. Next: tick it.\n")
    lines = []
    assert compare(full, fig, say=lines.append, under="11", code="B0[12]") == 0, lines
    assert lines[-1] == "Nothing missing.", lines
    t = lambda text, color: {"type": "text", "text": text, "strokeColor": color}
    brd = os.path.join(d, "todo.excalidraw")
    json.dump({"elements": [t("W12 · Task card", "#1971c2"), t("W12.1 · No date", "#f08c00"),
                            t("W12.2 · Due tomorrow\nthe date in bold", "#f08c00"), t("W12.3 · Late", "#f08c00"),
                            t("W12.4 · Deleted", "#f08c00") | {"isDeleted": True}, t("W13 · Task list", "#1971c2"),
                            t("W13.1 · Empty", "#f08c00"), t("W12.9 · in a note", "#1e1e1e")]}, open(brd, "w"))
    assert board_states(brd) == {"W12": ("Task card", {"W12.1": "No date", "W12.2": "Due tomorrow", "W12.3": "Late"}),
                                 "W13": ("Task list", {"W13.1": "Empty"})}, board_states(brd)
    wl = ("# Task card\n\nWireframe: W12.\n\n## A new task\n- **B01** (W12.1) A title, no date. Next: set a date.\n"
          "- **B02** (W12.2) Due tomorrow. Next: tick it.\n- **B03** (new) Shared. Next: open it.\n- **B04** Old line. Next: go.\n")
    rows, errors = parse(wl)
    assert errors == [] and [r[4] for r in rows] == ["W12.1", "W12.2", "new", None] and rows[0][2] == "A title, no date.", (rows, errors)
    wf = os.path.join(d, "wire.variations.md")
    open(wf, "w").write(wl + "\n## Left out\n- W12.3 Late: the date can't be late yet, there is no due date.\n")
    lines = []
    assert compare(wf, board=brd, say=lines.append) == 0, lines
    assert "  W12.3 · Late: left out" in lines and "Added, with no wireframe state: B03" in lines and lines[-1] == "Nothing missing.", lines
    open(wf, "w").write(wl)
    lines = []
    assert compare(wf, board=brd, say=lines.append) == 1, lines  # W12.3 neither listed nor left out
    open(wf, "w").write(wl.replace("Wireframe: W12.", "Wireframe: W12, W13.") + "\n## Left out\n- W12.3 Late.\n")
    lines = []
    assert compare(wf, board=brd, say=lines.append) == 1, lines  # W13 declared, none of its states named
    assert "On the wireframe, not in the list nor left out: W13.1" in lines, lines
    open(wf, "w").write(wl.replace("Wireframe: W12.\n", "") + "\n## Left out\n- W12.3 Late.\n")
    lines = []
    assert compare(wf, board=brd, say=lines.append) == 1 and any("no Wireframe: line" in x for x in lines), lines
    assert compare(wf, say=lines.append) == 0, lines  # without --board the line isn't needed
    open(wf, "w").write(wl + "- **B05** (W12.7) A state that isn't drawn. Next: go.\n")
    lines = []
    assert compare(wf, board=brd, say=lines.append) == 1, lines
    assert "On the wireframe, not in the list nor left out: W12.3" in lines and "In the list, not on the board: W12.7" in lines, lines
    assert not any("W13" in x for x in lines), lines  # a widget the list doesn't refer to
    print("ok")


if __name__ == "__main__":
    a = sys.argv[1:]
    if a == ["--check"]:
        check()
        sys.exit(0)
    if not a or a[0].startswith("-"):
        sys.exit(__doc__)
    opt = {}
    rest = a[1:]
    while rest:
        k = rest.pop(0)
        if k not in ("--design", "--stories", "--code", "--under", "--board") or not rest:
            sys.exit(f"unknown or empty option {k}\n{__doc__}")
        opt[k[2:]] = rest.pop(0)
    sys.exit(compare(a[0], opt.get("design"), opt.get("stories"), opt.get("code"), under=opt.get("under"), board=opt.get("board")))
