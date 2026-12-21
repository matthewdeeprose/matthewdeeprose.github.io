"""Steps 1 and 2: list what is inside the Formula marked-content sequences (MCIDs 4, 7, 9) and match to MathML leaves.
Usage: py -3.12 -E -P step1.py file.pdf [mcids comma list]"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -P removes the script dir; our own module lives here
from common import *


def flatten(ops, fonts, a, b):
    """Return list of items in order: dict(kind, unit, font, code, text, pos, ops) for glyphs; kind 'path' for paths."""
    items = []
    for n, (kind, s, e) in enumerate(units(ops, a, b), 1):
        if kind == "q":
            font, tm, glyphs, painted = q_info(ops, s, e, fonts)
            for gi, (c, u) in enumerate(glyphs):
                items.append(dict(kind="glyph", unit=n, font=font, code=c, text=u, pos=tm, span=(s, e), tj=len(glyphs)))
            if not glyphs and painted:
                items.append(dict(kind="path", unit=n, font="", code="", text="path", pos=tm, span=(s, e)))
        elif kind == "path":
            items.append(dict(kind="path", unit=n, font="", code="", text="path " + ops[e][1].decode(), pos=None, span=(s, e)))
        else:
            items.append(dict(kind="other", unit=n, font="", code="", text=ops[s][1].decode(), pos=None, span=(s, s)))
    return items


if __name__ == "__main__":
    path = sys.argv[1]
    want = [int(x) for x in sys.argv[2].split(",")] if len(sys.argv) > 2 else [4, 7, 9]
    r, ops = get_ops(path)
    fonts = load_fonts(r.pages[PAGE_INDEX])
    for k, v in fonts.items():
        print("font", k, v["base"], v["subtype"], "ToUnicode entries", len(v["tu"]))
    leaves_all = mathml_leaves(path)
    seqs = {m: (a, b) for m, a, b in sequences(ops)}
    for eq, mcid in enumerate(want):
        a, b = seqs[mcid]
        print(f"\n=== Equation {eq + 1}: MCID {mcid}, ops {a}-{b}, {b - a - 1} operators inside ===")
        items = flatten(ops, fonts, a, b)
        print("STEP 1: run | kind | font | code | unicode | op span")
        for n, it in enumerate(items, 1):
            u = "U+%04X" % ord(it["text"][0]) if it["kind"] == "glyph" else it["text"]
            print(f"  {n:2d} | {it['kind']} | {it['font']} | {it['code']} | {u} | ops {it['span'][0]}-{it['span'][1]}"
                  + (" | shares a TJ with %d glyphs" % it["tj"] if it.get("tj", 1) > 1 else ""))
        glyphs = [it for it in items if it["kind"] == "glyph"]
        leaves = leaves_all[eq]
        mm, loose = match_leaves([g["text"] for g in glyphs], leaves)
        print("STEP 2: leaf | element | leaf U+ | matched glyph run (item no.)")
        for li, ((t, lt), m) in enumerate(zip(leaves, mm), 1):
            print(f"  {li:2d} | {t} | U+{ord(lt[0]):04X} | {('item %d' % (items.index(glyphs[m]) + 1)) if m is not None else 'NO GLYPH'}")
        print("  glyph runs with no leaf:", [(items.index(glyphs[i]) + 1, "U+%04X" % ord(glyphs[i]['text'][0])) for i in loose])
        print("  paths (no leaf possible):", [items.index(it) + 1 for it in items if it["kind"] == "path"])
        print(f"  COUNTS: leaves {len(leaves)}, matched {sum(1 for m in mm if m is not None)}, leaves without glyph "
              f"{sum(1 for m in mm if m is None)}, glyph runs without leaf {len(loose)}, paths {sum(1 for it in items if it['kind'] == 'path')}")
