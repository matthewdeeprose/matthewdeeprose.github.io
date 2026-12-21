"""8.11: 8.9's split with the matching widened to four more kinds. Each Formula is processed on its own:
  matched  : every MathML leaf is accounted for, in order, and the only glyphs without an owner are a space or the radical
             sign. The sequence is split into one per leaf (8.8's method).
  fallback : leaves and glyphs do not match fully; the equation keeps the 8.7 shape (content and tree untouched).
  refused  : the equation could not be analysed safely; it keeps the 8.7 shape too.
Widening rules (switch with --rules, default abcd; standard library and pypdf only, so Pyodide can run it unchanged):
  a  a leaf whose text is only U+2061 to U+2064 needs no glyph: it stays with no content reference.
  b  the Span sequence next to the Formula's own (a sibling under the same outer Formula) may supply a leaf's glyph.
     When every glyph of that Span is taken, the Span is removed from the tree and the ParentTree.
  c  one leaf may take a run of consecutive glyphs (inside one q block) whose joined text equals its text, in one sequence.
  d  when two leaves under one mover/munder share ONE glyph whose text is both leaves' text joined, the glyph goes on the
     parent, and both children keep no content reference.
Only marker operators change in the page content, except a TJ holding several glyphs is split into one TJ per glyph.

Usage: A89_PAGE=0 py -3.12 -E -P split.py in.pdf out.pdf [--rules abcd] [--drop-actualtext] [--force-fail N]
         [--plant-a N] [--plant-b N] [--plant-c N] [--plant-d N]
  Plants (each makes equation N wrong in the way its rule could go wrong; the verification must then turn red):
    a  a normal leaf is left empty and its glyph parked in a stray Span.     b  the first leaf takes a glyph from the
    previous equation's Span.     c  the first two run-leaves swap their glyph runs.     d  the accent glyph is put on
    the math element instead of the mover.
Prints counts, ids, operator names and code points only."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
from step1 import flatten
from pypdf import PdfWriter
from pypdf.generic import (ArrayObject, ByteStringObject, DictionaryObject, IndirectObject, NameObject,
                           NullObject, NumberObject, StreamObject, TextStringObject)

LANG = "en-US"
INVISIBLE = {"\u2061", "\u2062", "\u2063", "\u2064"}
RADICAL = "\u221a"
ACCENT_PARENTS = {"mover", "munder"}


def bdc(tag, mcid):
    return ([NameObject("/" + tag), DictionaryObject({NameObject("/MCID"): NumberObject(mcid),
                                                     NameObject("/Lang"): TextStringObject(LANG)})], b"BDC")


def bmc_artifact():
    return ([NameObject("/Artifact")], b"BMC")


EMC = ([], b"EMC")


class Refused(Exception):
    pass


def split_tj(operands, width):
    """One TJ array into one array per glyph (width = bytes per code). Numbers go with the glyph after them."""
    arr = operands[0]
    groups, pending = [], []
    for el in arr:
        if isinstance(el, (int, float)) or hasattr(el, "as_numeric"):
            pending.append(el)
        else:
            raw = el.original_bytes if hasattr(el, "original_bytes") else bytes(el)
            if len(raw) % width:
                raise Refused("string length not a multiple of the code width")
            for i in range(0, len(raw), width):
                groups.append(pending + [ByteStringObject(raw[i:i + width])])
                pending = []
    if pending and groups:
        groups[-1].extend(pending)
    return [[ArrayObject(g)] for g in groups]


def glyph_kind(text):
    if text == " ":
        return "space"
    if text in INVISIBLE:
        return "invisible operator"
    if text == RADICAL:
        return "radical sign"
    return "other"


def cps(t):
    return "+".join("U+%04X" % ord(c) for c in t) if t else "empty"


def find_run(gtexts, j, lt):
    """Glyph indices j..e (two or more) whose normalised texts joined equal lt, or None."""
    acc = ""
    for e in range(j, len(gtexts)):
        acc += norm(gtexts[e])
        if acc == lt:
            return list(range(j, e + 1)) if e > j else None
        if not lt.startswith(acc):
            return None
    return None


NARY_OPERATORS = set("\u2211\u220f\u2210\u222b\u222c\u222d\u222e\u222f\u2230\u22c0\u22c1\u22c2\u22c3")
NARY_LIMIT_PARENTS = {"munderover", "msubsup"}  # children: operator, lower limit, upper limit


def draw_perm(math_ref, leaves):
    """Rule e. Leaf indices (tree order) listed in the order Word DRAWS them. Everywhere that is tree order, except inside an
    n-ary: an mrow of exactly two child elements, the first a munderover or msubsup of three children whose first is
    one n-ary operator leaf, the second the operand. MathML lists operator, lower, upper, operand; Word draws operator,
    operand, upper, lower (measured on equations 1, 2, 10 and 17 of the built-up corpus)."""
    counter = [0]

    def rec(n):
        e = n.get_object()
        tag = str(e["/S"])[1:]
        if tag in TOKEN_ELEMENTS:
            i = counter[0]
            counter[0] += 1
            return {"tag": tag, "idx": [i], "kids": []}
        kids = []
        kk = e.get("/K")
        kk = kk.get_object() if kk is not None else []
        for c in (list(kk) if isinstance(kk, ArrayObject) else [kk]):
            if isinstance(c, IndirectObject):
                ce = c.get_object()
                if isinstance(ce, DictionaryObject) and "/S" in ce:
                    kids.append(rec(c))
        out = {"tag": tag, "kids": kids}
        out["idx"] = [i for k in kids for i in k["idx"]]
        if tag == "mrow" and len(kids) == 2 and kids[0]["tag"] in NARY_LIMIT_PARENTS and len(kids[0]["kids"]) == 3:
            op, lower, upper = kids[0]["kids"]
            if (op["tag"] == "mo" and len(op["idx"]) == 1 and leaves[op["idx"][0]][1] in NARY_OPERATORS):
                out["idx"] = op["idx"] + kids[1]["idx"] + upper["idx"] + lower["idx"]
        return out

    return rec(math_ref)["idx"]


# Rule f. Word's MathML writes a bar over a letter as an mo "-" (U+002D) inside a mover, and draws it as the combining
# overline U+0305. Only that pair, and only for an mo whose parent is a mover or munder, counts as the same text.
# 8.13: retag.py writes U+00AF where Word wrote "-". The lookup is on NORMALISED text and NFKC turns U+00AF into a space
# and U+0304, so the key is norm(U+00AF), not the character itself.
ACCENT_MARK_TEXT = {"\u002d": {"\u0305"}, norm("\u00af"): {"\u0305"}}


def accent_mark_matches(tag, parent_tag, leaf_text, glyph_text):
    return tag == "mo" and parent_tag in ACCENT_PARENTS and glyph_text in ACCENT_MARK_TEXT.get(leaf_text, ())


def assign(gtexts, leaves, parent_ids, parent_tags, rules):
    """Greedy in-order accounting of every leaf. groups[li] is one of
       None                       no glyph found (the equation cannot be matched),
       ("none",)                  rule a: an invisible operator, nothing drawn, no content reference,
       ("run", [glyph indices])   one glyph (8.8), or rule c: a run of consecutive glyphs, in one sequence,
       ("accent", glyph, parent)  rule d: the one glyph goes on the parent element (parent_ids index),
       ("partner",)               rule d: the accent's second leaf, no content reference.
    Also returns the glyph indices no leaf took."""
    groups, used, gi, li = [], set(), 0, 0
    while li < len(leaves):
        lt = norm(leaves[li][1])
        if "a" in rules and lt and all(c in INVISIBLE for c in lt):
            groups.append(("none",))
            li += 1
            continue
        if ("d" in rules and li + 1 < len(leaves) and parent_ids[li] is not None
                and parent_ids[li] == parent_ids[li + 1]):
            both = lt + norm(leaves[li + 1][1])
            j = next((k for k in range(gi, len(gtexts)) if norm(gtexts[k]) == both), None)
            if j is not None:
                groups.append(("accent", j, li))
                groups.append(("partner",))
                used.add(j)
                gi = j + 1
                li += 2
                continue
        found, j = None, gi
        while j < len(gtexts):
            if norm(gtexts[j]) == lt or ("f" in rules and accent_mark_matches(leaves[li][0], parent_tags[li], lt,
                                                                               norm(gtexts[j]))):
                found = [j]
                break
            if "c" in rules and len(lt) > 1:
                run = find_run(gtexts, j, lt)
                if run:
                    found = run
                    break
            j += 1
        if found:
            groups.append(("run", found))
            used.update(found)
            gi = found[-1] + 1
        else:
            groups.append(None)
        li += 1
    return groups, [i for i in range(len(gtexts)) if i not in used]


def diagnose(groups, gtexts, leaves, carrier_loose, ignore_loose):
    """Reason string (or None when matched) and notes, as 8.9 reported them."""
    from collections import Counter
    gcount = Counter(norm(t) for t in gtexts)
    lcount = Counter(norm(t) for _, t in leaves)
    reasons, notes = set(), []
    for li, g in enumerate(groups):
        if g is not None:
            continue
        tag, raw = leaves[li]
        lt = norm(raw)
        label = f"leaf {li + 1} {tag} {cps(raw)}"
        shared = [x for x in gtexts if len(norm(x)) > 1 and lt and lt in norm(x)]
        if lt and all(c in INVISIBLE for c in lt):
            notes.append(f"{label}: invisible operator, nothing drawn")
            reasons.add("leaf with no glyph")
        elif shared:
            notes.append(f"{label}: shares one glyph ({cps(shared[0])}) with a neighbouring leaf")
            reasons.add("leaf with no glyph")
        elif gcount[lt] >= lcount[lt] and gcount[lt] > 0:
            notes.append(f"{label}: its glyph exists but the in-order match went past it")
            reasons.add("order")
        else:
            notes.append(f"{label}: no glyph in the sequence ({gcount[lt]} glyphs for {lcount[lt]} leaves of this text)")
            reasons.add("leaf with no glyph")
    bad = [gi for gi in carrier_loose if glyph_kind(gtexts[gi]) in ("other", "invisible operator")]
    if bad and not ignore_loose and None not in groups:
        reasons.add("glyph with no leaf")
        notes.append("glyphs with no leaf: " + ", ".join(f"{glyph_kind(gtexts[g])} {cps(gtexts[g])}" for g in bad))
    order = ["leaf with no glyph", "glyph with no leaf", "order"]
    return " + ".join(r for r in order if r in reasons) or None, notes


def content_kids(el):
    kk = el.get("/K")
    kk = kk.get_object() if kk is not None else []
    return list(kk) if isinstance(kk, ArrayObject) else [kk]


def span_mcid(ref, seqs):
    """The one MCID of a Span element that holds exactly one content sequence of this page and nothing else."""
    el = ref.get_object()
    if not isinstance(el, DictionaryObject) or str(el.get("/S")) != "/Span":
        return None
    ids = []
    for c in content_kids(el):
        if isinstance(c, int):
            ids.append(c)
        elif isinstance(c, (DictionaryObject, IndirectObject)) and "/MCID" in c.get_object():
            ids.append(int(c.get_object()["/MCID"]))
        else:
            return None
    return ids[0] if len(ids) == 1 and ids[0] in seqs else None


def parse_args():
    argv = sys.argv[1:]
    opts = {"rules": "abcdef", "force": None, "plant": {}}
    pos, i = [], 0
    while i < len(argv):
        a = argv[i]
        if a == "--rules":
            opts["rules"] = argv[i + 1]
            i += 2
        elif a == "--force-fail":
            opts["force"] = int(argv[i + 1])
            i += 2
        elif a.startswith("--plant-") and len(a) == 9:
            opts["plant"][a[-1]] = int(argv[i + 1])
            i += 2
        elif a.startswith("--"):
            opts[a[2:]] = True
            i += 1
        else:
            pos.append(a)
            i += 1
    opts["pos"] = pos
    return opts


def main():
    opts = parse_args()
    rules = set(opts["rules"])
    plant = opts["plant"]
    drop_actual = "drop-actualtext" in opts
    force = opts["force"]
    src, dst = opts["pos"]
    w = PdfWriter(clone_from=src)
    page = w.pages[PAGE_INDEX]
    pref = page.indirect_reference
    fonts = load_fonts(page)
    cs = ContentStream(page.get_contents(), w)
    ops = list(cs.operations)
    markers_before = sum(1 for o, op in ops if op in (b"BDC", b"BMC", b"EMC"))

    st = w._root_object["/StructTreeRoot"].get_object()
    formulas, seen = [], set()

    def walk(node):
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
        k = el.get("/K")
        if k is None:
            return
        k = k.get_object()
        for c in (list(k) if isinstance(k, ArrayObject) else [k]):
            if not isinstance(c, int):
                walk(c)

    k = st["/K"].get_object()
    for c in (list(k) if isinstance(k, ArrayObject) else [st["/K"]]):
        walk(c)

    def leaf_elements(math_ref):
        """Token leaves in order: (ref, parent ref or None, parent tag)."""
        out = []

        def rec(n, parent):
            e = n.get_object()
            if not isinstance(e, DictionaryObject) or "/S" not in e:
                return
            tag = str(e["/S"])[1:]
            if tag in TOKEN_ELEMENTS:
                out.append((n, parent, str(parent.get_object()["/S"])[1:] if parent is not None else ""))
            kk = e.get("/K")
            if kk is None:
                return
            kk = kk.get_object()
            for c in (list(kk) if isinstance(kk, ArrayObject) else [kk]):
                if isinstance(c, IndirectObject):
                    rec(c, n)

        rec(math_ref, None)
        return out

    seqs = {m: (a, b) for m, a, b in sequences(ops)}
    next_mcid = max(seqs) + 1
    removed_mcids, new_mcids = [], []
    replacements = []
    span_removals = []  # (parent element ref, removed Span ref)
    claimed_spans = set()
    results = []
    all_leaves = mathml_leaves(src)
    tj_splits = 0
    prev_post = None  # the previous equation's trailing Span (ref, mcid, parent ref), used only by plant b

    def span_glyphs(mcid):
        a, b = seqs[mcid]
        return [it["text"] for it in flatten(ops, fonts, a, b) if it["kind"] == "glyph"], \
               any(it["kind"] == "path" for it in flatten(ops, fonts, a, b))

    for fi, fref in enumerate(formulas):
        eq = fi + 1
        row = dict(eq=eq, outcome="", reason="", leaves=0, leaves_with_glyph=0, empty=0, glyphs=0, loose=[], paths=0,
                   notes=[])
        results.append(row)
        this_post = None
        try:
            fel = fref.get_object()
            kids = fel["/K"].get_object()
            kids = list(kids) if isinstance(kids, ArrayObject) else [fel["/K"]]
            math_refs = [c for c in kids if isinstance(c, IndirectObject) and str(c.get_object().get("/S")) == "/math"]
            if len(math_refs) != 1:
                raise Refused(f"outer Formula has {len(math_refs)} math children")
            math_ref = math_refs[0]
            # Word nests the equation's content sequence on an inner Formula in 19 of the 20 equations (8.9 finding):
            # find the one Formula (the outer one, or a Formula descended from it) that holds exactly one content MCID.
            carriers = []

            def find_carrier(nref, parent):
                el = nref.get_object()
                kk = content_kids(el)
                own = [c for c in kk if isinstance(c, int) and c in seqs]
                if own:
                    carriers.append((nref, own, parent))
                for c in kk:
                    if isinstance(c, IndirectObject) and str(c.get_object().get("/S")) == "/Formula":
                        find_carrier(c, nref)

            find_carrier(fref, None)
            if len(carriers) != 1 or len(carriers[0][1]) != 1:
                raise Refused(f"{len(carriers)} Formula elements hold content sequences")
            carrier_ref, (mcid,), carrier_parent = carriers[0]
            carrier_el = carrier_ref.get_object()
            ck = carrier_el["/K"].get_object()
            ck = list(ck) if isinstance(ck, ArrayObject) else [carrier_el["/K"]]
            a, b = seqs[mcid]
            items = flatten(ops, fonts, a, b)
            cglyphs = [it for it in items if it["kind"] == "glyph"]
            leaves = all_leaves[fi]
            leaf_info = leaf_elements(math_ref)
            elems = [x[0] for x in leaf_info]
            parent_refs = [x[1] for x in leaf_info]
            parent_ids = [p.idnum if p is not None else None for p in parent_refs]
            parent_tags = [x[2] for x in leaf_info]
            row["leaves"], row["glyphs"] = len(leaves), len(cglyphs)
            row["paths"] = sum(1 for it in items if it["kind"] == "path")
            if [str(e.get_object()["/S"])[1:] for e in elems] != [t for t, _ in leaves]:
                raise Refused("tree leaves differ from MathML leaves")
            ctexts = [g["text"] for g in cglyphs]

            # Neighbouring Spans (rule b): siblings of the carrier under the same outer Formula, next to it in the tree
            # and before / after it in the content stream. Their glyphs are offered to the match; spaces are never offered.
            neigh = {"pre": None, "post": None}
            if carrier_parent is not None and carrier_ref.idnum != fref.idnum:
                pk = content_kids(carrier_parent.get_object())
                idx = next((i for i, c in enumerate(pk) if isinstance(c, IndirectObject) and c.idnum == carrier_ref.idnum), None)
                if idx is not None:
                    for side, j in (("pre", idx - 1), ("post", idx + 1)):
                        if 0 <= j < len(pk) and isinstance(pk[j], IndirectObject):
                            m = span_mcid(pk[j], seqs)
                            if m is not None and (seqs[m][1] < a if side == "pre" else seqs[m][0] > b):
                                neigh[side] = (pk[j], m)
            if neigh["post"] is not None:
                this_post = (neigh["post"][0], neigh["post"][1], carrier_parent)
            if "b" in plant and plant["b"] == eq and prev_post is not None:
                neigh["pre"] = (prev_post[0], prev_post[1])  # PLANT: a Span from a different paragraph
                neigh["pre_parent"] = prev_post[2]
            span_parts = {}  # side -> (ref, mcid, glyph texts)
            if "b" in rules:
                for side in ("pre", "post"):
                    if neigh[side] is None:
                        continue
                    sref, smcid = neigh[side]
                    stexts, has_path = span_glyphs(smcid)
                    planted = side == "pre" and "b" in plant and plant["b"] == eq
                    if has_path or smcid in claimed_spans or (not planted and (not stexts or all(t == " " for t in stexts))):
                        continue
                    span_parts[side] = (sref, smcid, stexts)
            pre_texts = span_parts["pre"][2] if "pre" in span_parts else []
            post_texts = span_parts["post"][2] if "post" in span_parts else []
            gtexts = pre_texts + ctexts + post_texts
            c_lo, c_hi = len(pre_texts), len(pre_texts) + len(ctexts)

            if "e" in rules:  # rule e: match in the order Word draws, then put each result back at its tree position
                perm = draw_perm(math_ref, leaves)
                assert sorted(perm) == list(range(len(leaves))), "draw order is not a permutation of the leaves"
            else:
                perm = list(range(len(leaves)))
            pgroups, loose = assign(gtexts, [leaves[i] for i in perm], [parent_ids[i] for i in perm],
                                    [parent_tags[i] for i in perm], rules)
            groups = [None] * len(leaves)
            for k, i in enumerate(perm):
                groups[i] = pgroups[k]
            ignore_loose = False
            if "e" in plant and plant["e"] == eq:
                # PLANT e: two leaves with the same text swap their glyphs, so every text still matches and only the
                # drawing order is wrong (the operand's glyph goes to the limit's leaf and the other way round)
                pair = next(((x, y) for x in range(len(leaves)) for y in range(x + 1, len(leaves))
                             if groups[x] and groups[y] and groups[x][0] == groups[y][0] == "run"
                             and leaves[x] == leaves[y] and groups[x][1] != groups[y][1]), None)
                if pair:
                    groups[pair[0]], groups[pair[1]] = groups[pair[1]], groups[pair[0]]
                    row["notes"].append(f"PLANT e: leaves {pair[0] + 1} and {pair[1] + 1} swap their glyphs")
            # ---- plants: each makes this equation wrong in the way its rule could go wrong
            if "a" in plant and plant["a"] == eq:
                for li, g in enumerate(groups):
                    if g and g[0] == "run" and leaves[li][0] == "mo":
                        groups[li] = ("none",)
                        loose = sorted(set(loose) | set(g[1]))
                        ignore_loose = True
                        row["notes"].append(f"PLANT a: leaf {li + 1} {leaves[li][0]} left empty, glyph parked in a stray Span")
                        break
            if "b" in plant and plant["b"] == eq and "pre" in span_parts:
                groups[0] = ("run", [0])
                loose = [x for x in loose if x != 0]
                row["notes"].append("PLANT b: first leaf takes the glyph of the previous equation's Span")
            if "c" in plant and plant["c"] == eq:
                runs = [li for li, g in enumerate(groups) if g and g[0] == "run" and len(g[1]) > 1]
                if len(runs) >= 2:
                    x, y = runs[0], runs[1]
                    groups[x], groups[y] = groups[y], groups[x]
                    row["notes"].append(f"PLANT c: leaves {x + 1} and {y + 1} swap their glyph runs")
            if "f" in plant and plant["f"] == eq:
                # PLANT f: the bar's glyph goes on the "=" leaf and "=" is given the bar's leaf (a non-accent mo takes U+0305)
                bar = next((li for li, g in enumerate(groups) if g and g[0] == "run" and leaves[li][1] == "-"), None)
                eqs = next((li for li, g in enumerate(groups) if g and g[0] == "run" and leaves[li][1] == "="), None)
                if bar is not None and eqs is not None:
                    groups[bar], groups[eqs] = groups[eqs], groups[bar]
                    row["notes"].append(f"PLANT f: leaves {bar + 1} and {eqs + 1} swap their glyphs")
            accent_owner_override = None
            if "d" in plant and plant["d"] == eq:
                accent_owner_override = math_ref
                row["notes"].append("PLANT d: the accent glyph goes on the math element")

            row["leaves_with_glyph"] = sum(1 for g in groups if g and g[0] == "run")
            row["empty"] = sum(1 for g in groups if g and g[0] in ("none", "partner", "accent"))
            carrier_loose = [x for x in loose if c_lo <= x < c_hi]
            row["loose"] = [glyph_kind(gtexts[g]) for g in carrier_loose]
            if force == eq:
                groups[0] = None
                row["notes"].append("PLANT: first leaf forced to have no glyph")
            reason, notes = diagnose(groups, gtexts, leaves, carrier_loose, ignore_loose)
            row["notes"] += notes
            if os.environ.get("A8B_DUMP"):  # 8.11b diagnostic: the draw order of the glyphs against the leaf order
                print(f"DUMP eq {eq} glyphs (draw order): " + " ".join(cps(t) for t in gtexts), file=sys.stderr)
                print(f"DUMP eq {eq} leaves (tree order): " + " ".join(f"{t}:{cps(x)}" for t, x in leaves), file=sys.stderr)
            # A neighbouring Span must be taken whole or not at all.
            taken_spans = {}
            for side, (sref, smcid, stexts) in span_parts.items():
                lo = 0 if side == "pre" else c_hi
                idxs = range(lo, lo + len(stexts))
                n_used = sum(1 for g in groups if g and g[0] == "run" for i in g[1] if i in idxs)
                if n_used == len(stexts):
                    taken_spans[side] = (sref, smcid, lo)
                elif n_used:
                    row["notes"].append(f"{side} Span partly used ({n_used} of {len(stexts)} glyphs)")
                    reason = reason or "glyph with no leaf"
            if reason:
                row["outcome"], row["reason"] = "fallback", reason
                continue

            # --- matched: build replacement ops and tree changes on local copies; commit only if all succeeds
            targets = []  # (tag, owner ref, [glyph indices])
            for li, g in enumerate(groups):
                if g[0] == "run":
                    targets.append((leaves[li][0], elems[li], g[1]))
                elif g[0] == "accent":
                    # With a mover/munder parent the glyph goes on the parent (the brief's first choice). Word's own
                    # MathML for the corpus accent has no such parent (base letter and mark are siblings under math),
                    # so there the base letter's leaf takes the glyph and the mark's leaf is left empty.
                    if parent_tags[li] in ACCENT_PARENTS:
                        targets.append((parent_tags[li], accent_owner_override or parent_refs[li], [g[1]]))
                    else:
                        targets.append((leaves[li][0], accent_owner_override or elems[li], [g[1]]))
            glyph_to_target = {gx: t for t, (_, _, idxs) in enumerate(targets) for gx in idxs}
            state = dict(next=next_mcid, new=[], stray=[], splits=0, arts=0)

            def rewrite(sa, sb, start, allow_stray):
                new_ops, gi = [], start
                for kind, s, e in units(ops, sa, sb):
                    if kind == "q":
                        font, tm, glyph_codes, painted = q_info(ops, s, e, fonts)
                        if not glyph_codes:
                            if painted:
                                new_ops.append(bmc_artifact())
                                new_ops.extend(ops[s:e + 1])
                                new_ops.append(EMC)
                                state["arts"] += 1
                            else:
                                new_ops.extend(ops[s:e + 1])
                            continue
                        n_in_q = len(glyph_codes)
                        out = []
                        for o, op in ops[s:e + 1]:
                            if op != b"TJ":
                                out.append((o, op))
                                continue
                            pieces = split_tj(o, 2 if fonts[font]["subtype"] == "/Type0" else 1)
                            if len(pieces) != n_in_q:
                                raise Refused(f"TJ yields {len(pieces)} pieces for {n_in_q} glyphs in its q block")
                            if len(pieces) > 1:
                                state["splits"] += 1
                            for pi, piece in enumerate(pieces):
                                g = gi + pi
                                t = glyph_to_target.get(g)
                                if t is not None:
                                    tag, owner, idxs = targets[t]
                                    if g == idxs[0]:
                                        if idxs[-1] >= gi + n_in_q:
                                            raise Refused("a run of glyphs crosses q blocks")
                                        out.append(bdc(tag, state["next"]))
                                        state["new"].append((state["next"], owner))
                                        state["next"] += 1
                                    out.append((piece, b"TJ"))
                                    if g == idxs[-1]:
                                        out.append(EMC)
                                elif gtexts[g] == RADICAL:
                                    out.append(bmc_artifact())
                                    out.append((piece, b"TJ"))
                                    out.append(EMC)
                                    state["arts"] += 1
                                else:  # a space: marked content kept on the Formula
                                    if not allow_stray:
                                        raise Refused("a Span glyph has no leaf")
                                    out.append(bdc("Span", state["next"]))
                                    out.append((piece, b"TJ"))
                                    out.append(EMC)
                                    state["stray"].append(state["next"])
                                    state["new"].append((state["next"], carrier_ref))
                                    state["next"] += 1
                        new_ops.extend(out)
                        gi += n_in_q
                    elif kind == "path":
                        new_ops.append(bmc_artifact())
                        new_ops.extend(ops[s:e + 1])
                        new_ops.append(EMC)
                        state["arts"] += 1
                    else:
                        new_ops.append(ops[s])
                return new_ops

            local_repl = [(a, b, rewrite(a, b, c_lo, True))]
            local_removed = [mcid]
            local_span_removals = []
            for side, (sref, smcid, lo) in taken_spans.items():
                sa, sb = seqs[smcid]
                local_repl.append((sa, sb, rewrite(sa, sb, lo, False)))
                local_removed.append(smcid)
                local_span_removals.append((carrier_parent if "b" not in plant or side != "pre" or plant["b"] != eq
                                            else neigh["pre_parent"], sref))
            # commit
            replacements.extend(local_repl)
            removed_mcids.extend(local_removed)
            span_removals.extend(local_span_removals)
            for side, (sref, smcid, lo) in taken_spans.items():
                claimed_spans.add(smcid)
            new_mcids.extend(state["new"])
            next_mcid = state["next"]
            tj_splits += state["splits"]
            # the carrier keeps everything but the old content MCID, plus any stray span MCRs
            carrier_el[NameObject("/K")] = ArrayObject(
                [c for c in ck if not (isinstance(c, int) and c == mcid)] + [
                    DictionaryObject({NameObject("/Type"): NameObject("/MCR"), NameObject("/Pg"): pref,
                                      NameObject("/MCID"): NumberObject(sm)}) for sm in state["stray"]])
            row["outcome"] = "matched"
            row["notes"].append(f"artifacts {state['arts']}, stray spans {len(state['stray'])}, TJ splits {state['splits']}"
                                + (f", Spans removed {len(taken_spans)}" if taken_spans else "")
                                + (f", accent glyphs {sum(1 for g in groups if g[0] == 'accent')}" if any(g[0] == 'accent' for g in groups) else "")
                                + (f", runs {sum(1 for g in groups if g[0] == 'run' and len(g[1]) > 1)}" if any(g[0] == 'run' and len(g[1]) > 1 for g in groups) else ""))
        except Refused as ex:
            row["outcome"], row["reason"] = "refused", str(ex)
        except (AssertionError, KeyError, IndexError, ValueError) as ex:
            row["outcome"], row["reason"] = "refused", f"{type(ex).__name__}: {ex}"
        prev_post = this_post

    for mc, ref in new_mcids:
        el = ref.get_object()
        if el.get("/S") == "/Formula":
            continue
        mcr = DictionaryObject({NameObject("/Type"): NameObject("/MCR"), NameObject("/Pg"): pref,
                                NameObject("/MCID"): NumberObject(mc)})
        existing = el.get("/K")
        if str(el.get("/S"))[1:] in TOKEN_ELEMENTS or existing is None:
            el[NameObject("/K")] = mcr
        else:  # the accent's parent keeps its child elements and gains the one marked-content reference
            kids = existing.get_object()
            el[NameObject("/K")] = ArrayObject((list(kids) if isinstance(kids, ArrayObject) else [existing]) + [mcr])
        el[NameObject("/Pg")] = pref
        if drop_actual and "/ActualText" in el:
            del el["/ActualText"]

    for parent_ref, sref in span_removals:  # a Span with no content left is taken out of the tree
        pel = parent_ref.get_object()
        kids = pel["/K"].get_object()
        pel[NameObject("/K")] = ArrayObject([c for c in kids if not (isinstance(c, IndirectObject) and c.idnum == sref.idnum)])

    for a, b, new in sorted(replacements, key=lambda t: -t[0]):
        ops[a:b + 1] = new
    cs.operations = ops
    markers_after = sum(1 for o, op in ops if op in (b"BDC", b"BMC", b"EMC"))
    new_stream = StreamObject()
    new_stream.set_data(cs.get_data())
    page[NameObject("/Contents")] = w._add_object(new_stream)

    sp = int(page["/StructParents"])
    ptree = st["/ParentTree"].get_object()

    def find_nums(node):
        node = node.get_object()
        if "/Nums" in node:
            yield node["/Nums"].get_object()
        for kid in node.get("/Kids", []):
            yield from find_nums(kid)

    arr = None
    for nums in find_nums(ptree):
        for i in range(0, len(nums), 2):
            if int(nums[i]) == sp:
                arr = nums[i + 1].get_object()
    assert arr is not None
    for m in removed_mcids:
        arr[m] = NullObject()
    if new_mcids:
        while len(arr) <= max(m for m, _ in new_mcids):
            arr.append(NullObject())
    for m, ref in new_mcids:
        arr[m] = ref
    w.pdf_header = b"%PDF-2.0"
    w.write(dst)

    print("rules", opts["rules"], "plants", plant or "-")
    print("eq | outcome | reason | leaves | leaves with glyph | leaves empty by rule | glyphs | glyphs with no leaf | paths | notes")
    for r in results:
        print(f"{r['eq']} | {r['outcome']} | {r['reason']} | {r['leaves']} | {r['leaves_with_glyph']} | {r['empty']} | "
              f"{r['glyphs']} | {', '.join(r['loose']) or '-'} | {r['paths']} | {'; '.join(r['notes'])}")
    cnt = {o: sum(1 for r in results if r["outcome"] == o) for o in ("matched", "fallback", "refused")}
    print("TOTAL", cnt, "| removed MCIDs", len(removed_mcids), "new MCIDs", len(new_mcids),
          "| marker operators", markers_before, "->", markers_after, "| TJ splits", tj_splits,
          "| Spans removed", len(span_removals))


main()
