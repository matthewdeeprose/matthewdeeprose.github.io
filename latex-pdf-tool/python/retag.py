"""8.7: rewrite only the tag tree of a Word PDF so each Formula gains MathML structure elements built from the MathML
file Word attached to it (/AF), in the MathML namespace; the file becomes PDF 2.0 with the namespaces the LaTeX
reference declares. No page content stream is touched.

Usage: python retag.py in.pdf out.pdf [--leaf-actualtext] [--all-pdf2-ns]
  --leaf-actualtext : give each MathML token element (mi, mn, mo, mtext, ms) an /ActualText with its token text.
                      Without it the token elements are empty (Word has ONE marked-content sequence per equation, so
                      no per-token MCID exists to point at; the equation's MCID stays on the Formula).
  --all-pdf2-ns     : also put every other structure element in the PDF 2.0 namespace (/NS), as UA-2 asks of Document.
Prints counts only, never document text."""
import re
import sys
import xml.etree.ElementTree as ET
import pypdf
from pypdf import PdfWriter
from pypdf.generic import (ArrayObject, DictionaryObject, IndirectObject, NameObject, NumberObject,
                           TextStringObject)

NS_MATHML = "http://www.w3.org/1998/Math/MathML"
NS_PDF2 = "http://iso.org/pdf2/ssn"
NS_PDF17 = "http://iso.org/pdf/ssn"
TOKEN_ELEMENTS = {"mi", "mn", "mo", "mtext", "ms"}
# 8.13: Word writes a bar over a letter as <mover><base/><mo>-</mo></mover> (hyphen-minus) and draws it as U+0305. A
# reader that names the character says "minus above". The same accent in the LaTeX build is U+00AF, read "bar".
ACCENT_PARENTS = {"mover"}
ACCENT_HYPHEN = "-"
ACCENT_BAR = "\u00af"


def fix_accents(root):
    """Give an accent `mo` whose text is exactly "-" (the second child of a mover) the text U+00AF. Returns the count."""
    changed = 0
    for parent in root.iter():
        if parent.tag.rsplit("}", 1)[-1] not in ACCENT_PARENTS:
            continue
        kids = list(parent)
        if len(kids) != 2:
            continue
        accent = kids[1]
        if accent.tag.rsplit("}", 1)[-1] == "mo" and accent.text == ACCENT_HYPHEN:
            accent.text = ACCENT_BAR
            changed += 1
    return changed


# 8.13c: Word also keeps the whole MathML as a string in each Formula's /A dictionary (key /MSFT_MathML), and Acrobat
# hands a screen reader that string, not the tree or the attached file. The string is edited as text, so its entities
# and everything else stay as Word wrote them; only the accent mo's hyphen changes.
MSFT_KEY = "/MSFT_MathML"
ACCENT_MO_AT_END = re.compile(r"(<mo(?:\s[^<>]*)?>)-(</mo></mover>)")


def fix_msft_string(text):
    """Return the string with each accent mo's hyphen changed to U+00AF, or the string itself when it has none."""
    try:
        root = ET.fromstring(text)
    except (ET.ParseError, ValueError):
        return text
    expected = fix_accents(root)
    if not expected:
        return text
    fixed, count = ACCENT_MO_AT_END.subn(lambda m: m.group(1) + ACCENT_BAR + m.group(2), text)
    if count != expected:
        raise SystemExit(f"/MSFT_MathML: {expected} accent(s) found by parsing but {count} edited as text; refusing")
    return fixed


def fix_msft_strings(formula_el):
    """Apply fix_msft_string to every /MSFT_MathML string in a Formula's /A. Returns how many strings changed."""
    a = formula_el.get("/A")
    if a is None:
        return 0
    a = a.get_object()
    changed = 0
    for entry in (list(a) if isinstance(a, ArrayObject) else [a]):
        entry = entry.get_object()
        if not isinstance(entry, DictionaryObject) or MSFT_KEY not in entry:
            continue
        old = str(entry.raw_get(MSFT_KEY))
        new = fix_msft_string(old)
        if new != old:
            entry[NameObject(MSFT_KEY)] = TextStringObject(new)
            changed += 1
    return changed


def nested_formulas(formula_el):
    """Every Formula structure element below this one, at any depth."""
    found, seen = [], set()

    def walk(node):
        el = node.get_object()
        if not isinstance(el, DictionaryObject):
            return
        if isinstance(node, IndirectObject):
            if node.idnum in seen:
                return
            seen.add(node.idnum)
        if str(el.get("/S")) == "/Formula":
            found.append(el)
        k = el.get("/K")
        if k is None:
            return
        k = k.get_object()
        for c in (list(k) if isinstance(k, ArrayObject) else [k]):
            if isinstance(c, (DictionaryObject, IndirectObject)):
                walk(c)

    k = formula_el.get("/K")
    if k is None:
        return found
    k = k.get_object()
    for c in (list(k) if isinstance(k, ArrayObject) else [k]):
        if isinstance(c, (DictionaryObject, IndirectObject)):
            walk(c)
    return found


def fix_attached_file(formula_el):
    """Give the accent in a Formula's attached MathML file the text U+00AF, rewriting the stream only if one changed."""
    af = formula_el.get("/AF")
    if af is None:
        return 0
    af = af.get_object()
    spec = (af[0] if isinstance(af, ArrayObject) else af).get_object()
    stream = spec["/EF"]["/F"].get_object()
    root = ET.fromstring(stream.get_data())
    n = fix_accents(root)
    if n:
        ET.register_namespace("", NS_MATHML)
        stream.set_data(ET.tostring(root, encoding="unicode").encode("utf-8"))
    return n


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    leaf_actual = "--leaf-actualtext" in sys.argv
    all_pdf2 = "--all-pdf2-ns" in sys.argv
    src, dst = args
    w = PdfWriter(clone_from=src)
    root = w._root_object
    st = root["/StructTreeRoot"].get_object()

    # --- namespaces -------------------------------------------------------------------------------------------
    ns_refs = {}

    def ns_obj(uri):
        if uri in ns_refs:
            return ns_refs[uri]
        d = DictionaryObject({NameObject("/Type"): NameObject("/Namespace"), NameObject("/NS"): TextStringObject(uri)})
        ns_refs[uri] = w._add_object(d)
        return ns_refs[uri]

    # Reuse Word's own pdf2 namespace object where Formula already points at it.
    seen = set()
    formulas = []

    def walk(node, parent_ref):
        el = node.get_object()
        if not isinstance(el, DictionaryObject):
            return
        if isinstance(node, IndirectObject):
            if node.idnum in seen:
                return
            seen.add(node.idnum)
        if "/S" in el:
            if all_pdf2 and "/NS" not in el:
                el[NameObject("/NS")] = ns_obj(NS_PDF2)
            if "/NS" in el:
                raw = el.raw_get("/NS")  # keep the indirect reference; el["/NS"] would resolve it to a copy
                uri = str(raw.get_object().get("/NS"))
                ns_refs.setdefault(uri, raw)
            if str(el["/S"]) == "/Formula":
                formulas.append(node)
                return
        k = el.get("/K")
        if k is None:
            return
        k = k.get_object()
        for c in (list(k) if isinstance(k, ArrayObject) else [k]):
            if isinstance(c, (DictionaryObject, IndirectObject)):
                walk(c, node)

    k = st["/K"].get_object()
    for c in (list(k) if isinstance(k, ArrayObject) else [st["/K"]]):
        walk(c, None)
    for uri in (NS_PDF17, NS_PDF2, NS_MATHML):
        ns_obj(uri)
    st[NameObject("/Namespaces")] = ArrayObject([ns_refs[NS_PDF17], ns_refs[NS_PDF2], ns_refs[NS_MATHML]])

    # --- build MathML structure under each Formula --------------------------------------------------------------
    made = 0
    accents = 0
    per_formula = []

    def build(xml_el, parent_ref):
        nonlocal made
        local = xml_el.tag.rsplit("}", 1)[-1]
        d = DictionaryObject({
            NameObject("/Type"): NameObject("/StructElem"),
            NameObject("/S"): NameObject("/" + local),
            NameObject("/NS"): ns_refs[NS_MATHML],
            NameObject("/P"): parent_ref,
        })
        ref = w._add_object(d)
        made += 1
        kids = list(xml_el)
        if kids:
            d[NameObject("/K")] = ArrayObject([build(c, ref) for c in kids])
        elif leaf_actual and local in TOKEN_ELEMENTS and (xml_el.text or "").strip():
            d[NameObject("/ActualText")] = TextStringObject(xml_el.text.strip())
        return ref

    for f in formulas:
        fel = f.get_object()
        af = fel["/AF"].get_object()
        a = (af[0] if isinstance(af, ArrayObject) else af).get_object()
        stream = a["/EF"]["/F"].get_object()
        data = stream.get_data()
        mml = ET.fromstring(data)
        if fix_accents(mml):
            # The attached file changes too, so a reader that uses it says "bar". Only an equation with such an
            # accent is rewritten; every other attached file keeps its bytes.
            ET.register_namespace("", NS_MATHML)
            stream.set_data(ET.tostring(mml, encoding="unicode").encode("utf-8"))
            accents += 1
        # 8.13c: the /MSFT_MathML string of this Formula and of every Formula nested in it, and each nested Formula's
        # own attached file. This runs before the MathML structure is added under the Formula.
        fix_msft_strings(fel)
        for inner in nested_formulas(fel):
            fix_msft_strings(inner)
            fix_attached_file(inner)
        before = made
        math_ref = build(mml, f)
        old_k = fel["/K"].get_object()
        old = list(old_k) if isinstance(old_k, ArrayObject) else [fel["/K"]]
        fel[NameObject("/K")] = ArrayObject([math_ref] + old)
        per_formula.append(made - before)

    w.pdf_header = b"%PDF-2.0"
    w.write(dst)
    print(f"formulas {len(formulas)}, MathML structure elements added {made} {per_formula}, "
          f"leaf ActualText {leaf_actual}, all-pdf2-ns {all_pdf2}, namespaces {sorted(ns_refs)}")


main()
