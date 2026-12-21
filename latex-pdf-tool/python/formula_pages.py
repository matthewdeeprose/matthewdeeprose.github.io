"""8.12: print the zero-based page indexes that hold a Formula structure element with attached MathML (/AF, the shape
Word writes), one line, space separated, in ascending order. Prints an empty line when the file has no structure
tree or no such Formula.
A Formula's page is its own /Pg, or the /Pg of the first element or marked-content reference found below it.
Standard library and pypdf only.
Usage: py -3.12 -E -P formula_pages.py in.pdf"""
import sys

from pypdf import PdfReader
from pypdf.generic import ArrayObject, DictionaryObject, IndirectObject


def kids_of(el):
    k = el.get("/K")
    if k is None:
        return []
    k = k.get_object()
    return list(k) if isinstance(k, ArrayObject) else [k]


def page_ref_id(el, seen):
    """The object number of the page this element (or its first descendant with a /Pg) sits on, or None."""
    if "/Pg" in el:
        return el.raw_get("/Pg").idnum
    for c in kids_of(el):
        if not isinstance(c, (DictionaryObject, IndirectObject)):
            continue
        if isinstance(c, IndirectObject):
            if c.idnum in seen:
                continue
            seen.add(c.idnum)
        ce = c.get_object()
        if isinstance(ce, DictionaryObject):
            found = page_ref_id(ce, seen)
            if found is not None:
                return found
    return None


def main():
    r = PdfReader(sys.argv[1])
    root = r.trailer["/Root"]
    if "/StructTreeRoot" not in root:
        print("")
        return
    page_index = {p.indirect_reference.idnum: i for i, p in enumerate(r.pages)}
    st = root["/StructTreeRoot"].get_object()
    found = set()
    seen = set()
    stack = list(kids_of(st))
    while stack:
        n = stack.pop()
        if not isinstance(n, (DictionaryObject, IndirectObject)):
            continue
        if isinstance(n, IndirectObject):
            if n.idnum in seen:
                continue
            seen.add(n.idnum)
        el = n.get_object()
        if not isinstance(el, DictionaryObject):
            continue
        if str(el.get("/S")) == "/Formula" and "/AF" in el:  # only a Formula with attached MathML can be re-tagged
            pid = page_ref_id(el, set())
            if pid in page_index:
                found.add(page_index[pid])
        stack.extend(kids_of(el))
    print(" ".join(str(i) for i in sorted(found)))


main()
