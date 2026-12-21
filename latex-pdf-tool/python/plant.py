"""8.9 verify plant: write a scratch copy of a PDF with ONE Tm on the page moved by a visible amount, to show verify.py
turns red. Moves the Nth Tm operator (default 40) by dx points. A scratch copy only; the input is never touched.
Usage: A89_PAGE=0 py -3.12 -E -P plant.py in.pdf out.pdf [dx_points] [nth_tm]"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
from pypdf import PdfWriter
from pypdf.generic import FloatObject, NameObject, StreamObject

src, dst = sys.argv[1], sys.argv[2]
dx = float(sys.argv[3]) if len(sys.argv) > 3 else 3.0
nth = int(sys.argv[4]) if len(sys.argv) > 4 else 40
w = PdfWriter(clone_from=src)
page = w.pages[PAGE_INDEX]
cs = ContentStream(page.get_contents(), w)
ops = list(cs.operations)
count = 0
done = False
for i, (o, op) in enumerate(ops):
    if op == b"Tm":
        count += 1
        if count == nth:
            ops[i] = ([o[0], o[1], o[2], o[3], FloatObject(float(o[4]) + dx), o[5]], b"Tm")
            done = True
            break
assert done, f"page has only {count} Tm operators"
cs.operations = ops
s = StreamObject()
s.set_data(cs.get_data())
page[NameObject("/Contents")] = w._add_object(s)
w.pdf_header = b"%PDF-2.0"
w.write(dst)
print("moved Tm number", nth, "by", dx, "points")
