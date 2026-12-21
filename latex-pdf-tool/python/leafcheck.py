"""8.11 verification: does each leaf hold the glyphs its own text says? Reads only the OUTPUT pdf (verification, may use any
library; split.py itself stays standard library plus pypdf).
Per equation that has been split (some leaf, or an accent parent, holds a content reference), it checks:
  R1  a leaf holding content: the glyphs in its sequences, joined and NFKC-normalised, equal its MathML text, OR equal its
      text plus the texts of the empty non-invisible leaves directly after it under the same parent (an accent whose one
      glyph carries base letter and mark).
  R2  a leaf holding NO content: its text is only U+2061 to U+2064, or it is covered by R1's accent case, or its parent
      holds the glyph.
  R3  content references sit only on token leaves, on mover/munder parents (R1's text rule on the children's joined text),
      and on Formula elements (stray spaces only, see R5). Anything else (for example the math element) is a fault.
  R4  reading order equals drawing order: the content-stream positions of the sequences, taken in tree order, increase.
  R5  a content reference on a Formula element holds only the space glyph (U+0020).
  R6  no Span element under an outer Formula is left with no content and no children.
Equations with no leaf content are reported as "8.7 shape" and are not checked further.
Usage: A89_PAGE=0 py -3.12 -E -P leafcheck.py out.pdf
Prints counts and the first faults, by equation number and leaf number, as code points only."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *

INVISIBLE = {"\u2061", "\u2062", "\u2063", "\u2064"}
path = sys.argv[1]
r, ops = get_ops(path)
page = r.pages[PAGE_INDEX]
fonts = load_fonts(page)
font_at, cur = [], None
for o, op in ops:
    if op == b"Tf":
        cur = str(o[0])
    font_at.append(cur)
seqs = {m: (a, b) for m, a, b in sequences(ops)}


def glyph_texts(mcid):
    a, b = seqs[mcid]
    out = []
    for k in range(a + 1, b):
        o, op = ops[k]
        if op in (b"TJ", b"Tj"):
            arr = o[0] if op == b"TJ" else [o[0]]
            for el in arr:
                if isinstance(el, (str, bytes)) or hasattr(el, "original_bytes"):
                    s = el.original_bytes if hasattr(el, "original_bytes") else el
                    out.extend(u for _, u in decode(fonts[font_at[k]], s))
    return out


def cps(t):
    return "+".join("U+%04X" % ord(c) for c in t) if t else "empty"


def content_mcids(el):
    kk = el.get("/K")
    kk = kk.get_object() if kk is not None else []
    out = []
    for c in (list(kk) if isinstance(kk, ArrayObject) else [kk]):
        if isinstance(c, int):
            out.append(c)
        elif isinstance(c, (DictionaryObject, IndirectObject)) and "/MCID" in c.get_object():
            out.append(int(c.get_object()["/MCID"]))
    return out


def kids_of(el):
    kk = el.get("/K")
    kk = kk.get_object() if kk is not None else []
    return [c for c in (list(kk) if isinstance(kk, ArrayObject) else [kk]) if isinstance(c, IndirectObject)]


st = r.trailer["/Root"]["/StructTreeRoot"].get_object()
seen, formulas = set(), []


def find(node):
    el = node.get_object()
    if not isinstance(el, DictionaryObject):
        return
    if isinstance(node, IndirectObject):
        if node.idnum in seen:
            return
        seen.add(node.idnum)
    if str(el.get("/S")) == "/Formula":
        formulas.append(node)
        return
    for c in kids_of(el):
        find(c)


k = st["/K"].get_object()
for c in (list(k) if isinstance(k, ArrayObject) else [st["/K"]]):
    find(c)

# 8.11b rule f; 8.13 adds U+00AF, which retag.py writes. The lookup is on NORMALISED text (NFKC turns U+00AF into a space
# and U+0304), so the key is norm(U+00AF).
ACCENT_MARK_TEXT = {"\u002d": {"\u0305"}, norm("\u00af"): {"\u0305"}}
NARY_OPERATORS = set("\u2211\u220f\u2210\u222b\u222c\u222d\u222e\u222f\u2230\u22c0\u22c1\u22c2\u22c3")


def draw_order(nodes, ltext):
    """Node indices in the order Word draws them: tree (pre-)order, except under an mrow whose two element children are a
    munderover or msubsup (operator, lower, upper) of one n-ary operator and the operand: the operand and the upper limit
    are drawn before the lower limit (operator, operand, upper, lower). Measured on 8.11b's equations 1, 2, 10 and 17.
    ltext maps a leaf's node index to its MathML text."""
    kids = {i: [] for i in range(len(nodes))}
    roots = []
    for i, (t, e, p) in enumerate(nodes):
        (kids[p] if p is not None else roots).append(i)

    def sub(i):  # pre-order of the subtree at i
        return [i] + [x for c in kids[i] for x in sub(c)]

    def draw(i):
        k = kids[i]
        if nodes[i][0] == "mrow" and len(k) == 2 and nodes[k[0]][0] in ("munderover", "msubsup") and len(kids[k[0]]) == 3:
            op, lower, upper = kids[k[0]]
            if nodes[op][0] == "mo" and ltext.get(op) in NARY_OPERATORS:
                return [i, k[0]] + sub(op) + draw(k[1]) + draw(upper) + draw(lower)
        return [i] + [x for c in k for x in draw(c)]

    return [x for r in roots for x in draw(r)]


all_leaves = mathml_leaves(path)
faults, split_eqs, shape87 = [], 0, 0
for fi, fref in enumerate(formulas):
    eq = fi + 1
    mls = all_leaves[fi]
    fel = fref.get_object()
    math = next(c for c in kids_of(fel) if str(c.get_object().get("/S")) == "/math")
    nodes = []  # (tag, element, parent index) in tree order, token leaves and every other element under math

    def rec(n, parent):
        e = n.get_object()
        tag = str(e["/S"])[1:]
        idx = len(nodes)
        nodes.append((tag, e, parent))
        for c in kids_of(e):
            if isinstance(c.get_object(), DictionaryObject) and "/S" in c.get_object():
                rec(c, idx)

    rec(math, None)
    leaf_idx = [i for i, (t, e, p) in enumerate(nodes) if t in TOKEN_ELEMENTS]
    if len(leaf_idx) != len(mls):
        faults.append((eq, 0, f"tree leaves {len(leaf_idx)} differ from MathML leaves {len(mls)}"))
        continue
    holders = {i: content_mcids(nodes[i][1]) for i in range(len(nodes)) if content_mcids(nodes[i][1])}
    if not holders:
        shape87 += 1
        continue
    split_eqs += 1
    ltext = {leaf_idx[n]: norm(mls[n][1]) for n in range(len(leaf_idx))}
    pos = []  # drawing positions, listed in the order Word draws the nodes (tree order, except inside an n-ary, 8.11b rule e)
    absorbed = set()
    for i in draw_order(nodes, ltext):
        tag, e, parent = nodes[i]
        if i in holders:
            gt = "".join(norm(t) for m in holders[i] for t in glyph_texts(m))
            for m in holders[i]:
                pos.append(seqs[m][0])
            if tag in TOKEN_ELEMENTS:
                want = ltext[i]
                j = leaf_idx.index(i) + 1
                extra, extra_leaves = "", []
                while j < len(leaf_idx):
                    li = leaf_idx[j]
                    if nodes[li][2] == nodes[i][2] and li not in holders and not all(c in INVISIBLE for c in ltext[li]):
                        extra += ltext[li]
                        extra_leaves.append(li)
                        j += 1
                    else:
                        break
                if gt == want:
                    pass
                elif (tag == "mo" and nodes[i][2] is not None and nodes[nodes[i][2]][0] in ("mover", "munder")
                      and gt in ACCENT_MARK_TEXT.get(want, ())):
                    pass  # 8.11b rule f: the bar's mo "-" drawn as the combining overline U+0305, only under a mover/munder
                elif extra and gt == want + extra:
                    absorbed.update(extra_leaves)  # the glyph carries these empty leaves' text too
                else:
                    faults.append((eq, leaf_idx.index(i) + 1, f"R1 leaf {tag} text {cps(want)} holds glyphs {cps(gt)}"))
            elif tag in ("mover", "munder"):
                want = "".join(ltext[li] for li in leaf_idx if nodes[li][2] == i)
                if gt != want:
                    faults.append((eq, 0, f"R1 {tag} parent text {cps(want)} holds glyphs {cps(gt)}"))
            else:
                faults.append((eq, 0, f"R3 content reference on a {tag} element"))
    for n, li in enumerate(leaf_idx):
        if li in holders:
            continue
        txt = ltext[li]
        if txt and all(c in INVISIBLE for c in txt):
            continue
        p = nodes[li][2]
        if p is not None and p in holders and nodes[p][0] in ("mover", "munder"):
            continue
        if li not in absorbed:  # not carried by an earlier sibling leaf's joined accent glyph either
            faults.append((eq, n + 1, f"R2 leaf {nodes[li][0]} text {cps(txt)} holds no glyph and nothing covers it"))
    if pos != sorted(pos):
        faults.append((eq, 0, "R4 reading order differs from drawing order"))
    # R5 and R6: the carrier Formula elements and Spans under the outer Formula
    stack = [fref]
    while stack:
        n = stack.pop()
        e = n.get_object()
        for c in kids_of(e):
            ce = c.get_object()
            if not isinstance(ce, DictionaryObject) or "/S" not in ce or str(ce["/S"]) == "/math":
                continue
            s = str(ce["/S"])
            if s == "/Formula":
                for m in content_mcids(ce):
                    g = [t for t in glyph_texts(m)]
                    if any(t != " " for t in g):
                        faults.append((eq, 0, f"R5 a stray reference on a Formula element holds {cps(''.join(g))}"))
                stack.append(c)
            elif s == "/Span":
                if not content_mcids(ce) and not kids_of(ce):
                    faults.append((eq, 0, "R6 a Span with no content and no children"))
print(f"equations split {split_eqs} | equations in the 8.7 shape {shape87} | faults {len(faults)}")
for eq, n, msg in faults[:20]:
    print(f"  eq {eq}" + (f" leaf {n}" if n else "") + f": {msg}")
