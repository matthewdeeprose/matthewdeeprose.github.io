"""Shared helpers for parcel 8.8: content-stream segmentation, ToUnicode decoding, MathML leaf extraction.
Prints ids, operators and code points only; never document text beyond the maths symbols the brief asks for."""
import os
import re
import xml.etree.ElementTree as ET
import pypdf
from pypdf.generic import ContentStream, ArrayObject, DictionaryObject, IndirectObject

# 8.9: page index is 0 for the 20-equation file (one page); the 3-equation seat-v3.pdf used 3. Set A89_PAGE to change.
PAGE_INDEX = int(os.environ.get("A89_PAGE", "0"))
PAINT = {b"f", b"F", b"f*", b"S", b"s", b"B", b"B*", b"b", b"b*", b"n"}
TOKEN_ELEMENTS = {"mi", "mn", "mo", "mtext", "ms"}


def parse_tounicode(data):
    """Very small ToUnicode CMap parser: returns {code(int): unicode string}."""
    text = data.decode("latin1")
    out = {}
    for blk in re.findall(r"beginbfchar(.*?)endbfchar", text, re.S):
        for a, b in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", blk):
            out[int(a, 16)] = bytes.fromhex(b).decode("utf-16-be", "replace")
    for blk in re.findall(r"beginbfrange(.*?)endbfrange", text, re.S):
        for m in re.finditer(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]+>|\[[^\]]*\])", blk):
            lo, hi, dst = int(m.group(1), 16), int(m.group(2), 16), m.group(3)
            if dst.startswith("["):
                items = re.findall(r"<([0-9A-Fa-f]+)>", dst)
                for i, h in enumerate(items):
                    out[lo + i] = bytes.fromhex(h).decode("utf-16-be", "replace")
            else:
                base = bytes.fromhex(dst.strip("<>"))
                s = base.decode("utf-16-be", "replace")
                for c in range(lo, hi + 1):
                    out[c] = s[:-1] + chr(ord(s[-1]) + (c - lo))
    return out


def load_fonts(page):
    fonts = {}
    for name, ref in page["/Resources"]["/Font"].items():
        o = ref.get_object()
        tu = parse_tounicode(o["/ToUnicode"].get_object().get_data()) if "/ToUnicode" in o else {}
        fonts[str(name)] = {"base": str(o.get("/BaseFont")), "subtype": str(o.get("/Subtype")), "tu": tu}
    return fonts


def get_ops(path, page_index=PAGE_INDEX):
    r = pypdf.PdfReader(path)
    cs = ContentStream(r.pages[page_index].get_contents(), r)
    return r, cs.operations


def sequences(ops):
    """Yield (mcid, bdc_index, emc_index) for each top-level MCID-bearing BDC (nesting-aware)."""
    out = []
    stack = []
    for i, (o, op) in enumerate(ops):
        if op == b"BDC":
            mc = None
            if o and len(o) > 1 and hasattr(o[1], "get") and "/MCID" in o[1]:
                mc = int(o[1]["/MCID"])
            stack.append((mc, i))
        elif op == b"BMC":
            stack.append((None, i))
        elif op == b"EMC":
            mc, s = stack.pop()
            if mc is not None:
                out.append((mc, s, i))
    return out


def decode(font, s):
    if isinstance(s, str):
        b = s.encode("latin1")
    else:
        b = bytes(s)
    if font["subtype"] == "/Type0":  # Identity-H: two bytes per code
        codes = [(b[i] << 8) | b[i + 1] for i in range(0, len(b) - 1, 2)]
    else:
        codes = list(b)
    return [(c, font["tu"].get(c, " " if (c == 32 and not font["tu"]) else "?")) for c in codes]


def norm(u):
    """Normalise for matching: NFKC folds the mathematical italic letters Word's ToUnicode gives (U+1D465) to the
    plain letter its MathML uses (U+0078)."""
    import unicodedata
    return unicodedata.normalize("NFKC", u)


def match_leaves(glyph_texts, leaves):
    """Greedy in-order match of leaf texts to glyph texts. Returns (leaf->glyph index or None list, unmatched glyph idx)."""
    gi = 0
    res = []
    used = set()
    for _, lt in leaves:
        j = gi
        while j < len(glyph_texts) and norm(glyph_texts[j]) != norm(lt):
            j += 1
        if j < len(glyph_texts):
            res.append(j)
            used.add(j)
            gi = j + 1
        else:
            res.append(None)
    return res, [i for i in range(len(glyph_texts)) if i not in used]


def units(ops, lo, hi):
    """Split ops[lo+1:hi] into units: ('q', start, end) for a q..Q block; ('path', start, end) for loose
    path-construction ops through their paint operator; ('other', i, i) for anything else. Returns list of tuples."""
    out = []
    i = lo + 1
    PATHCON = {b"m", b"l", b"c", b"v", b"y", b"h", b"re"}
    while i < hi:
        op = ops[i][1]
        if op == b"q":
            depth, j = 1, i + 1
            while depth:
                if ops[j][1] == b"q":
                    depth += 1
                elif ops[j][1] == b"Q":
                    depth -= 1
                j += 1
            out.append(("q", i, j - 1))
            i = j
        elif op in PATHCON or op in (b"W", b"W*"):
            j = i
            while j < hi and ops[j][1] not in PAINT:
                j += 1
            out.append(("path", i, j))
            i = j + 1
        else:
            out.append(("other", i, i))
            i += 1
    return out


def q_info(ops, a, b, fonts):
    """Describe a q..Q block: text show glyphs (font, codes, unicode, Tm position) or path painting."""
    font = None
    tm = None
    glyphs = []
    painted = []
    for k in range(a, b + 1):
        o, op = ops[k]
        if op == b"Tf":
            font = str(o[0])
        elif op == b"Tm":
            tm = (float(o[4]), float(o[5]))
        elif op in (b"TJ", b"Tj"):
            arr = o[0] if op == b"TJ" else [o[0]]
            for el in arr:
                if isinstance(el, (str, bytes)) or hasattr(el, "original_bytes"):
                    s = el.original_bytes if hasattr(el, "original_bytes") else el
                    glyphs.extend(decode(fonts[font], s))
        elif op in PAINT and op != b"n":
            painted.append(op.decode())
    return font, tm, glyphs, painted


def mathml_leaves(pdf_path):
    """Per Formula in document order: list of (element, text) for token leaves, from the attached MathML."""
    r = pypdf.PdfReader(pdf_path)
    st = r.trailer["/Root"]["/StructTreeRoot"].get_object()
    seen, formulas = set(), []

    def walk(node):
        el = node.get_object()
        if not isinstance(el, DictionaryObject):
            return
        if isinstance(node, IndirectObject):
            if node.idnum in seen:
                return
            seen.add(node.idnum)
        if str(el.get("/S")) == "/Formula":
            formulas.append(el)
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
    res = []
    for f in formulas:
        af = f["/AF"].get_object()
        a = (af[0] if isinstance(af, ArrayObject) else af).get_object()
        root = ET.fromstring(a["/EF"]["/F"].get_object().get_data())
        leaves = []
        for e in root.iter():
            local = e.tag.rsplit("}", 1)[-1]
            if local in TOKEN_ELEMENTS:
                leaves.append((local, (e.text or "").strip()))
        res.append(leaves)
    return res
