"""Consistency of page-index-3 MCIDs: content stream BDC ids vs structure-tree MCRs vs ParentTree entries.
Usage: py -3.12 -E -P consist.py file.pdf  -- prints counts and differences only"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *

path = sys.argv[1]
r, ops = get_ops(path)
page = r.pages[PAGE_INDEX]
content = [m for m, a, b in sequences(ops)]
dups = len(content) - len(set(content))
st = r.trailer["/Root"]["/StructTreeRoot"].get_object()
tree = {}
seen = set()


def walk(n, owner):
    el = n.get_object() if hasattr(n, "get_object") else n
    if isinstance(el, int):
        return
    if not isinstance(el, DictionaryObject):
        return
    if isinstance(n, IndirectObject):
        if n.idnum in seen:
            return
        seen.add(n.idnum)
    if "/S" not in el:
        if "/MCID" in el and el.get("/Pg") is not None and el.raw_get("/Pg").idnum == page.indirect_reference.idnum:
            tree[int(el["/MCID"])] = owner
        return
    k = el.get("/K")
    if k is None:
        return
    k = k.get_object()
    for c in (list(k) if isinstance(k, ArrayObject) else [k]):
        if isinstance(c, int):
            pg = el.raw_get("/Pg") if "/Pg" in el else None
            if pg is not None and pg.idnum == page.indirect_reference.idnum:
                tree[c] = n.idnum if isinstance(n, IndirectObject) else None
        else:
            walk(c, n.idnum if isinstance(n, IndirectObject) else None)


k = st["/K"].get_object()
for c in (list(k) if isinstance(k, ArrayObject) else [st["/K"]]):
    walk(c, None)
sp = int(page["/StructParents"])
arr = None


def nums(node):
    node = node.get_object()
    if "/Nums" in node:
        yield node["/Nums"].get_object()
    for kid in node.get("/Kids", []):
        yield from nums(kid)


for nm in nums(st["/ParentTree"]):
    for i in range(0, len(nm), 2):
        if int(nm[i]) == sp:
            arr = nm[i + 1].get_object()
pt = {i: (v.idnum if isinstance(v, IndirectObject) else None) for i, v in enumerate(arr) if v is not None and not isinstance(v, type(None)) and str(v) != "None"}
pt = {i: v for i, v in pt.items() if v is not None}
print("content MCIDs", len(content), "duplicates", dups)
print("tree MCRs on page", len(tree), "| ParentTree entries", len(pt))
print("in content, not in tree:", sorted(set(content) - set(tree)))
print("in tree, not in content:", sorted(set(tree) - set(content)))
print("in content, not in ParentTree:", sorted(set(content) - set(pt)))
print("in ParentTree, not in content:", sorted(set(pt) - set(content)))
print("ParentTree owner differs from tree owner:", sorted(m for m in pt if m in tree and pt[m] != tree[m]))
