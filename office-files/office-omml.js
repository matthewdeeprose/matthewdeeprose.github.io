/**
 * office-omml.js: MathML in, Word equation (OMML) out, as TEXT IN, TEXT OUT.
 *
 * OfficeFiles.omml.fromMathml(mathml, { display }) returns the text of one Word equation: an m:oMath, or an m:oMathPara holding one m:oMath
 * when `display` is true. Each carries its own xmlns:m declaration, because most Word files do not bind the maths namespace on their root.
 * A span is converted WHOLE or not at all: anything the converter does not handle throws OfficeFiles.omml.Unsupported, and the caller keeps
 * the LaTeX text the model wrote. It WRITES NOTHING itself and reads no file.
 *
 * PORTED from .claude/measurements/oa-10-equations-spike/own-mml2omml.mjs (OA-10, 14 December 2026) and not redesigned; OA-36 (28 December 2026)
 * repaired what OA-35's 613 examples found. Over OA-10's 1,463 clean spans it converts 1,456 and refuses 7 (\tag tables). Figures for both sets:
 * .claude/office-files/omml/prove-omml.mjs. The input is the MathML MathJax 3.2.2 writes (data-mjx-texclass attributes included); other MathML
 * is untested.
 *
 * OA-40 (28 December 2026): an accent is written as the combining mark Word draws ABOVE the letter (ACCENT_TWINS), not as the ordinary character
 * MathJax sends, which Word draws through it; \overleftarrow and \overleftrightarrow are accents too.
 *
 * Needs `window.DOMParser`, looked up at call time and never cached, so the same file runs in the browser and in the Node proofs (xmldom).
 * Nothing third-party is loaded: the converter is ours.
 *
 * @version 1.2.0 (OA-40)
 * @date 28 December 2026
 */

(function () {
  "use strict";

  // ============================================================================
  // LOGGING CONFIGURATION
  // ============================================================================

  const LOG_LEVELS = {
    ERROR: 0,
    WARN: 1,
    INFO: 2,
    DEBUG: 3,
  };

  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }

  function logError(message, ...args) {
    if (shouldLog(LOG_LEVELS.ERROR))
      console.error(`[OfficeFilesOmml ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[OfficeFilesOmml WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[OfficeFilesOmml INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[OfficeFilesOmml DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const M_NS = "http://schemas.openxmlformats.org/officeDocument/2006/math";
  const ELEMENT_NODE = 1;
  const MATH_ROOT = "math";

  /** Operators Word draws as a big operator (m:nary). */
  const NARY = new Set(["∑", "∏", "∐", "∫", "∬", "∭", "∮", "⋃", "⋂", "⋁", "⋀"]);
  /** From the accent character MathJax sends to the combining mark Word draws above the letter. Escapes, never typed: an editor can drop a mark. */
  const ACCENT_TWINS = Object.freeze({
    "^": "\u0302",
    "\u02C6": "\u0302",
    "~": "\u0303",
    "\u02DC": "\u0303",
    "\u00AF": "\u0304",
    "\u203E": "\u0304",
    "\u02D9": "\u0307",
    "\u00A8": "\u0308",
    "\u2192": "\u20D7",
    "\u20D7": "\u20D7",
    "\u2190": "\u20D6",
    "\u2194": "\u20E1",
    "\u00B4": "\u0301",
    "`": "\u0300",
    "\u02C7": "\u030C",
    "\u02D8": "\u0306",
    "\u02DA": "\u030A",
  });
  /** A sibling that ends an n-ary body: a relation or sign at the top level (the thin space before the d of dx is handled in endsNaryBody). */
  const STOP_OPS = new Set(["=", "+", "−", "-", "<", ">", "≤", "≥", "≈", "≠", ",", ";", "→"]);
  const NARY_HOLDERS = new Set(["msubsup", "msub", "msup", "munder", "mover", "munderover"]);
  const EMPTY_NARY_BODY = "<m:e></m:e></m:nary>";
  const OVER_BAR = /^[‾¯―]$/;
  const UNDER_BAR = /^[_―¯]$/;
  /** These are accents even when stretchy; a stretchy bar is an \overline. */
  const VECTOR_ARROWS = new Set(["\u2192", "\u20D7"]);
  const ALIGNMENT_MARK = "&";
  /** A sum's body ends at these, when nothing is in the body yet they do not end it (−x_i is the term). */
  const LEADING_SIGNS = new Set(["+", "−", "-", "±"]);
  /** Brackets that open and close inside a sum's body. A vertical bar opens or closes, so it is in neither. */
  const OPENERS = new Set(["(", "[", "{", "⟨", "⌊", "⌈"]);
  const CLOSERS = new Set([")", "]", "}", "⟩", "⌋", "⌉"]);
  const AMBIGUOUS_BARS = new Set(["|", "‖", "∣", "∥"]);
  const SCRIPT_NAMES = new Set(["msub", "msup", "msubsup"]);
  const DEGREE_RING = "∘";
  const DEGREE_SIGN = "°";
  const BRACE_OVER = "⏞";
  const BRACE_UNDER = "⏟";
  /** A length that is zero in any unit ("0", "0pt", "0em"). */
  const isZeroLength = (v) => v !== null && parseFloat(v) === 0;

  /** MathML mathvariant to the OMML run properties that draw it. */
  const VARIANT = Object.freeze({
    normal: { plain: true },
    bold: { sty: "b" },
    italic: { sty: "i" },
    "bold-italic": { sty: "bi" },
    "double-struck": { scr: "double-struck", plain: true },
    script: { scr: "script" },
    "bold-script": { scr: "script", sty: "b" },
    fraktur: { scr: "fraktur", plain: true },
    "bold-fraktur": { scr: "fraktur", sty: "b" },
    "sans-serif": { scr: "sans-serif", plain: true },
    monospace: { scr: "monospace", plain: true },
  });

  /** Thrown for any construct this converter does not handle; the whole span is then kept as the text the model wrote. */
  class Unsupported extends Error {
    constructor(what) {
      super(`unsupported: ${what}`);
      this.name = "Unsupported";
      this.what = what;
    }
  }

  // ============================================================================
  // SMALL HELPERS
  // ============================================================================

  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const attr = (el, n) => (el.hasAttribute(n) ? el.getAttribute(n) : null);
  const kids = (el) => Array.from(el.childNodes).filter((n) => n.nodeType === ELEMENT_NODE);
  const textOf = (el) => (el.textContent || "").replace(/\s+/g, " ").trim();
  const box = (tag, inner) => `<m:${tag}>${inner}</m:${tag}>`;

  /** One run of maths text with its properties in schema order: nor, scr, sty. */
  function run(text, { plain = false, nor = false, sty = null, scr = null } = {}) {
    const props = [];
    if (nor) props.push("<m:nor/>");
    if (scr) props.push(`<m:scr m:val="${scr}"/>`);
    if (plain) props.push('<m:sty m:val="p"/>');
    else if (sty) props.push(`<m:sty m:val="${sty}"/>`);
    const rpr = props.length ? `<m:rPr>${props.join("")}</m:rPr>` : "";
    return `<m:r>${rpr}<m:t xml:space="preserve">${esc(text)}</m:t></m:r>`;
  }

  /** A leaf token: mtext is literal text, a variant is drawn as asked, a multi-letter name (log, sin, lim) is upright, a number is upright. */
  function leaf(el) {
    const name = el.localName;
    // \text keeps the spaces the LaTeX had at its ends (MathJax writes them as U+00A0); a run of spaces becomes one.
    const t = name === "mtext" ? (el.textContent || "").replace(/\s+/g, " ") : textOf(el);
    const v = attr(el, "mathvariant");
    if (name === "mtext") return run(t, { nor: true });
    if (v && VARIANT[v]) return run(t, VARIANT[v]);
    if (v) throw new Unsupported(`mathvariant ${v}`);
    // A multi-letter identifier (log, sin, lim) is upright; a single letter is left to Word's italic default.
    if (name === "mi" && [...t].length > 1) return run(t, { plain: true });
    if (name === "mn") return run(t, { plain: true });
    return run(t);
  }

  const texclass = (el) => attr(el, "data-mjx-texclass");

  /** The parts of an INNER mrow that begins with an OPEN mo and may end with a CLOSE mo (a \left...\right pair, or an open-only cases brace), or null. */
  function fenceParts(el) {
    if (el.localName !== "mrow" || texclass(el) !== "INNER") return null;
    const c = kids(el);
    if (c.length < 2) return null;
    const first = c[0];
    const last = c[c.length - 1];
    if (first.localName !== "mo" || texclass(first) !== "OPEN") return null;
    const hasClose = last.localName === "mo" && texclass(last) === "CLOSE";
    return { beg: textOf(first), end: hasClose ? textOf(last) : "", inner: c.slice(1, hasClose ? -1 : undefined) };
  }

  /** True for a sibling that ends an n-ary body: a relation or sign at the top level, or the thin space MathJax puts before the d of dx. */
  function endsNaryBody(el) {
    if (el.localName === "mo" && STOP_OPS.has(textOf(el))) return true;
    return el.localName === "mstyle" && kids(el).some((k) => k.localName === "mspace");
  }

  /** An element seen through the wrappers that hold exactly one thing. */
  function unwrap(el) {
    let at = el;
    while (at && /^(mrow|mstyle|mpadded)$/.test(at.localName) && kids(at).length === 1) at = kids(at)[0];
    return at;
  }

  const isNaryHolder = (el) => {
    const c = kids(el);
    return NARY_HOLDERS.has(el.localName) && !!c[0] && c[0].localName === "mo" && NARY.has(textOf(c[0]));
  };

  /** True for MathML that draws nothing a reader can see: a phantom, a space, or wrappers holding only such things. */
  function isBlank(el) {
    const name = el.localName;
    if (name === "mphantom" || name === "mspace") return true;
    if (MATHML_TEXT_ELEMENTS.has(name)) return (el.textContent || "").trim() === "";
    if (name === "mfrac" || name === "msqrt" || name === "mroot" || name === "mtable" || name === "menclose") return false;
    return kids(el).every(isBlank);
  }

  /** True when the OMML writes nothing, or only runs of spaces. */
  const writesOnlySpace = (omml) => /^(?:<m:r>(?:<m:rPr>(?:<[^>]*>)*?<\/m:rPr>)?<m:t xml:space="preserve">\s*<\/m:t><\/m:r>)*$/.test(omml);

  /** A sub or superscript whose base writes nothing, or only a space: the index has nothing to hang on. */
  function isLooseIndex(el) {
    if (!SCRIPT_NAMES.has(el.localName) || isNaryHolder(el)) return false;
    const base = kids(el)[0];
    // The cheap test first: converting a base that draws something would be done twice, and nested bases would compound it.
    return isBlank(base) && writesOnlySpace(conv(base));
  }

  /** The index of a loose script: { sub, sup } as MathML elements (null where there is none). */
  function indexOf(el) {
    const c = kids(el);
    const name = el.localName;
    return { sub: name === "msup" ? null : c[1], sup: name === "msup" ? c[1] : name === "msubsup" ? c[2] : null };
  }

  /** The loose index that writes itself: the degree sign, or nothing at all. Null when it has to hang on something. */
  function looseAlone(el) {
    const { sub, sup } = indexOf(el);
    const base = conv(kids(el)[0]);
    const sole = sup && unwrap(sup);
    if (!sub && sole && sole.localName === "mo" && (textOf(sole) === DEGREE_RING || textOf(sole) === DEGREE_SIGN)) return base + run(DEGREE_SIGN);
    if ([sub, sup].every((part) => !part || isBlank(part))) return base;
    return null;
  }

  /** What the item before a loose index is: "letter", "group", "index", "close" may carry it; "other" and "unsure" may not. */
  function itemKind(el) {
    const at = unwrap(el);
    const name = at.localName;
    const t = textOf(at);
    if (name === "mspace" || (name === "mstyle" && kids(at).every((k) => k.localName === "mspace"))) return "other";
    if (name === "mn") return "other";
    if (name === "mo") {
      if (AMBIGUOUS_BARS.has(t)) return "unsure";
      return CLOSERS.has(t) || texclass(at) === "CLOSE" || texclass(el) === "CLOSE" ? "close" : "other";
    }
    if (name === "mi") return "letter";
    if (name === "mtext") return /\p{L}\s*$/u.test(at.textContent) ? "letter" : "other";
    if (isNaryHolder(at)) return "unsure";
    if (SCRIPT_NAMES.has(name) || name === "munder" || name === "mover" || name === "munderover") return "index";
    return "group";
  }

  /** The script element for a loose index, around the given base (as OMML), after the item before it. */
  function scriptAround(base, el) {
    const { sub, sup } = indexOf(el);
    const e = box("e", base);
    if (sub && sup) return box("sSubSup", `${e}${box("sub", conv(sub))}${box("sup", conv(sup))}`);
    return sub ? box("sSub", `${e}${box("sub", conv(sub))}`) : box("sSup", `${e}${box("sup", conv(sup))}`);
  }

  /** The script element for a loose index in front of the item after it (m:sPre, sub then sup then e). */
  function scriptBefore(base, el) {
    const { sub, sup } = indexOf(el);
    return box("sPre", `${box("sub", sub ? conv(sub) : "")}${box("sup", sup ? conv(sup) : "")}${box("e", base)}`);
  }

  // ============================================================================
  // THE CONVERSION
  // ============================================================================

  /** The bracket a node opens (+1) or closes (-1) at the top of a sum's body, seen through its wrappers and any index on it. */
  function bracketStep(el) {
    let at = unwrap(el);
    if (SCRIPT_NAMES.has(at.localName)) at = unwrap(kids(at)[0]);
    if (at.localName !== "mo") return 0;
    const t = textOf(at);
    if (OPENERS.has(t)) return 1;
    return CLOSERS.has(t) ? -1 : 0;
  }

  /** The nodes after a big operator that are its body: up to a sign, relation or thin space, or a bracket opened before the sum. */
  function naryBodyEnd(nodes, from) {
    let depth = 0;
    let i = from;
    for (; i < nodes.length; i++) {
      const el = nodes[i];
      // A sign that starts the body, or starts an inner sum's body, is part of the term.
      const leading = el.localName === "mo" && LEADING_SIGNS.has(textOf(el)) && (i === from || isNaryHolder(nodes[i - 1]));
      if (endsNaryBody(el) && !leading) break;
      depth += bracketStep(el);
      if (depth < 0) break;
    }
    return i;
  }

  /** A run of siblings. A big operator takes the terms after it as its body; an index with nothing to hang on moves to its neighbour. */
  function seq(nodes) {
    const out = [];
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (isLooseIndex(el)) {
        const alone = looseAlone(el);
        if (alone !== null) {
          if (alone !== "") out.push({ el, omml: alone });
          continue;
        }
        const base = conv(kids(el)[0]);
        // A space that was the base is written first, so the index moves past it, not onto it.
        const before = base === "" ? out[out.length - 1] : null;
        const kind = before ? itemKind(before.el) : null;
        if (before && (kind === "letter" || kind === "group" || kind === "index" || kind === "close")) {
          out.pop();
          out.push({ el, omml: scriptAround(before.omml, el) });
          continue;
        }
        const next = nextVisible(nodes, i + 1);
        if (next !== null && kind !== "unsure" && canHoldIndex(nodes[next])) {
          if (base !== "") out.push({ el: kids(el)[0], omml: base });
          out.push({ el, omml: scriptBefore(conv(nodes[next]), el) });
          i = next;
          continue;
        }
        out.push({ el, omml: conv(el) });
        continue;
      }
      let omml = conv(el);
      if (isNaryHolder(el) && omml.endsWith(EMPTY_NARY_BODY)) {
        const end = naryBodyEnd(nodes, i + 1);
        const body = seq(nodes.slice(i + 1, end));
        omml = omml.slice(0, -EMPTY_NARY_BODY.length) + box("e", body) + "</m:nary>";
        i = end - 1;
      }
      // A node that writes nothing is not the item before or after an index.
      if (omml !== "") out.push({ el, omml });
    }
    return out.map((p) => p.omml).join("");
  }

  /** The place of the next node that writes something, or null. */
  function nextVisible(nodes, from) {
    for (let i = from; i < nodes.length; i++) if (conv(nodes[i]) !== "") return i;
    return null;
  }

  /** True for an item an index may be hung in front of: not a space, a big operator or another index with nothing to hang on. */
  function canHoldIndex(el) {
    return !isNaryHolder(el) && !writesOnlySpace(conv(el)) && !isLooseIndex(el);
  }

  function conv(el) {
    const name = el.localName;
    const c = kids(el);
    switch (name) {
      case "mpadded":
        // mhchem and \vphantom: a hidden copy that takes no width only holds room, so it writes nothing.
        if (isZeroLength(attr(el, "width")) && c.length === 1 && c[0].localName === "mphantom") return "";
        return seq(c);
      case "math":
      case "mstyle":
      case "semantics":
        return seq(name === "semantics" ? c.filter((x) => x.localName !== "annotation" && x.localName !== "annotation-xml") : c);
      case "mrow": {
        const f = fenceParts(el) || binomialParts(el);
        if (f) return fenced(f);
        return seq(c);
      }
      case "mi":
      case "mn":
      case "mtext":
        return leaf(el);
      case "mo":
        return run(textOf(el));
      case "mspace":
        // \! pulls symbols together; a space would push them apart, so a negative one writes nothing.
        return /^\s*(-|negative)/.test(attr(el, "width") || "") ? "" : run(" ");
      case "mfrac": {
        const bar0 = isZeroLength(attr(el, "linethickness"));
        const pr = bar0 ? '<m:fPr><m:type m:val="noBar"/></m:fPr>' : "";
        return box("f", `${pr}${box("num", conv(c[0]))}${box("den", conv(c[1]))}`);
      }
      case "msup":
        if (c[0].localName === "mo" && NARY.has(textOf(c[0]))) return nary(textOf(c[0]), "", conv(c[1]), "subSup");
        if (isLooseIndex(el) && looseAlone(el) !== null) return looseAlone(el);
        return box("sSup", `${box("e", conv(c[0]))}${box("sup", conv(c[1]))}`);
      case "msub":
        if (c[0].localName === "mo" && NARY.has(textOf(c[0]))) return nary(textOf(c[0]), conv(c[1]), "", "subSup");
        if (isLooseIndex(el) && looseAlone(el) !== null) return looseAlone(el);
        return box("sSub", `${box("e", conv(c[0]))}${box("sub", conv(c[1]))}`);
      case "msubsup":
        if (c[0].localName === "mo" && NARY.has(textOf(c[0]))) return nary(textOf(c[0]), conv(c[1]), conv(c[2]), "subSup");
        if (isLooseIndex(el) && looseAlone(el) !== null) return looseAlone(el);
        return box("sSubSup", `${box("e", conv(c[0]))}${box("sub", conv(c[1]))}${box("sup", conv(c[2]))}`);
      case "msqrt":
        return box("rad", `<m:radPr><m:degHide m:val="1"/></m:radPr>${box("deg", "")}${box("e", seq(c))}`);
      case "mroot":
        return box("rad", `${box("deg", conv(c[1]))}${box("e", conv(c[0]))}`);
      case "munder":
      case "mover":
      case "munderover":
        return limits(el, c);
      case "mphantom":
        // Word shows a phantom's content unless the equation says m:show 0.
        return box("phant", `<m:phantPr><m:show m:val="0"/></m:phantPr>${box("e", seq(c))}`);
      case "menclose":
        if (attr(el, "notation") === "box") return box("borderBox", box("e", seq(c)));
        throw new Unsupported(name);
      case "mtable":
        return table(el, null);
      default:
        throw new Unsupported(name);
    }
  }

  /** \binom: a row whose brackets sit in their own OPEN and CLOSE rows around one fraction, so they can grow. Or null. */
  function binomialParts(el) {
    if (el.localName !== "mrow") return null;
    const c = kids(el);
    if (c.length !== 3) return null;
    const bracket = (row, cls) => (row.localName === "mrow" && texclass(row) === cls && kids(row).length === 1 && kids(row)[0].localName === "mo" ? textOf(kids(row)[0]) : null);
    const beg = bracket(c[0], "OPEN");
    const end = bracket(c[2], "CLOSE");
    if (beg === null || end === null || unwrap(c[1]).localName !== "mfrac") return null;
    return { beg, end, inner: [c[1]] };
  }

  function fenced(f) {
    const tableEl = f.inner.length === 1 && f.inner[0].localName === "mtable" ? f.inner[0] : null;
    const pr = `<m:dPr><m:begChr m:val="${esc(f.beg)}"/><m:endChr m:val="${esc(f.end)}"/></m:dPr>`;
    if (tableEl) return box("d", `${pr}${box("e", table(tableEl, f.end !== ""))}`);
    return box("d", `${pr}${box("e", seq(f.inner))}`);
  }

  const cellsOf = (row) => kids(row).filter((x) => x.localName === "mtd");

  /** The alignment of each column: the last one listed repeats; with none listed MathML centres. */
  function columnAligns(el, count) {
    const listed = (attr(el, "columnalign") || "").trim().split(/\s+/).filter(Boolean);
    return Array.from({ length: count }, (_, i) => listed[Math.min(i, listed.length - 1)] || "center");
  }

  /** True for a table that is aligned working, not a table of values: alternating right and left, right-centre-left, or one column. */
  function isWorking(el, count) {
    if (count < 2) return true;
    const listed = (attr(el, "columnalign") || "").trim().split(/\s+/).filter(Boolean);
    if (listed.join(" ") === "right center left") return true;
    return listed.length > 1 && listed.every((a, i) => a === (i % 2 ? "left" : "right"));
  }

  /** A table with no brackets as a real m:m, keeping each column's alignment; a short row gets empty, hidden boxes. */
  function bareMatrix(el, rows) {
    const count = Math.max(...rows.map((r) => cellsOf(r).length));
    const cells = rows.map((r) => Array.from({ length: count }, (_, i) => (cellsOf(r)[i] ? seq(kids(cellsOf(r)[i])) : "")));
    const runs = [];
    for (const a of columnAligns(el, count)) {
      if (runs.length && runs[runs.length - 1].a === a) runs[runs.length - 1].n++;
      else runs.push({ a, n: 1 });
    }
    const mcs = runs.map(({ a, n }) => `<m:mc><m:mcPr><m:count m:val="${n}"/><m:mcJc m:val="${a}"/></m:mcPr></m:mc>`).join("");
    const holes = cells.some((r) => r.includes("")) ? '<m:plcHide m:val="1"/>' : "";
    const body = cells.map((r) => box("mr", r.map((e) => box("e", e)).join(""))).join("");
    return box("m", `<m:mPr>${holes}<m:mcs>${mcs}</m:mcs></m:mPr>${body}`);
  }

  /** A table: a matrix (when fenced both sides, or bare and not aligned working) or an equation array. Any other shape, such as a \tag table, is refused whole. */
  function table(el, matrix) {
    const rows = kids(el).filter((x) => x.localName === "mtr");
    if (rows.length === 0 || rows.length !== kids(el).length) throw new Unsupported("mtable shape");
    if (matrix === true) {
      const body = rows.map((r) => box("mr", cellsOf(r).map((td) => box("e", seq(kids(td)))).join(""))).join("");
      return box("m", `<m:mPr><m:mcs><m:mc><m:mcPr><m:count m:val="${cellsOf(rows[0]).length}"/><m:mcJc m:val="center"/></m:mcPr></m:mc></m:mcs></m:mPr>${body}`);
    }
    // A table with no brackets at all (a one-sided fence such as cases passes false and stays as lines).
    if (matrix === null && !isWorking(el, Math.max(...rows.map((r) => cellsOf(r).length)))) return bareMatrix(el, rows);
    // An equation array: the alignment point between cells of a row is "&" in the OMML text.
    const eqs = rows.map((r) => box("e", cellsOf(r).map((td) => seq(kids(td))).join(run(ALIGNMENT_MARK)))).join("");
    return box("eqArr", eqs);
  }

  function nary(chr, sub, sup, loc) {
    const subHide = sub === "" ? '<m:subHide m:val="1"/>' : "";
    const supHide = sup === "" ? '<m:supHide m:val="1"/>' : "";
    return box("nary", `<m:naryPr><m:chr m:val="${esc(chr)}"/><m:limLoc m:val="${loc}"/>${subHide}${supHide}</m:naryPr>${box("sub", sub)}${box("sup", sup)}${box("e", "")}`);
  }

  function limits(el, c) {
    const name = el.localName;
    const base = c[0];
    const baseText = textOf(base);
    if (base.localName === "mo" && NARY.has(baseText)) {
      // Limits that arrive above and below (\int\limits too) are drawn there.
      const loc = "undOvr";
      if (name === "munder") return nary(baseText, conv(c[1]), "", loc);
      if (name === "mover") return nary(baseText, "", conv(c[1]), loc);
      return nary(baseText, conv(c[1]), conv(c[2]), loc);
    }
    if (name === "munderover") throw new Unsupported("munderover on non-operator");
    const script = c[1];
    const brace = script.localName === "mo" ? textOf(script) : "";
    if (name === "mover" && brace === BRACE_OVER) return groupChr(BRACE_OVER, "top", "bot", base);
    if (name === "munder" && brace === BRACE_UNDER) return groupChr(BRACE_UNDER, "bot", "top", base);
    const twin = accentTwin(el);
    if (twin) return box("acc", `<m:accPr><m:chr m:val="${twin}"/></m:accPr>${box("e", conv(base))}`);
    if (name === "mover" && script.localName === "mo" && OVER_BAR.test(textOf(script))) {
      // \overline arrives as a stretchy mo.
      return box("bar", `<m:barPr><m:pos m:val="top"/></m:barPr>${box("e", conv(base))}`);
    }
    if (name === "munder" && script.localName === "mo" && UNDER_BAR.test(textOf(script))) {
      return box("bar", `<m:barPr><m:pos m:val="bot"/></m:barPr>${box("e", conv(base))}`);
    }
    // A limit such as lim with a condition below, or any other over/under script.
    const tag = name === "mover" ? "limUpp" : "limLow";
    return box(tag, `${box("e", conv(base))}${box("lim", conv(script))}`);
  }

  /** The combining mark for an mover this converter writes as m:acc, or null for any other element. The content check asks the same question. */
  function accentTwin(el) {
    if (el.localName !== "mover") return null;
    const [base, script] = kids(el);
    if (!script || script.localName !== "mo") return null;
    if (base.localName === "mo" && NARY.has(textOf(base))) return null;
    const mark = textOf(script);
    if (!Object.prototype.hasOwnProperty.call(ACCENT_TWINS, mark)) return null;
    if (attr(script, "stretchy") === "true" && !VECTOR_ARROWS.has(mark)) return null;
    return ACCENT_TWINS[mark];
  }

  /** A stretching brace over or under the base. */
  function groupChr(chr, pos, vertJc, base) {
    return box("groupChr", `<m:groupChrPr><m:chr m:val="${chr}"/><m:pos m:val="${pos}"/><m:vertJc m:val="${vertJc}"/></m:groupChrPr>${box("e", conv(base))}`);
  }

  // ============================================================================
  // THE CONTENT CHECK (OA-10's rule, q3-score.mjs)
  // ============================================================================

  /** Characters that do not count when two readings of one equation are compared: spaces, invisible operators, the alignment mark and the bar glyphs. */
  const IGNORED_WHEN_COMPARING = /[\s ⁡-⁤&¯―‾]/g;
  const MATHML_TEXT_ELEMENTS = new Set(["mi", "mn", "mo", "mtext", "ms"]);
  /** The OMML elements that keep a character in an attribute of their properties, with the property and the character Word assumes without it. */
  const OMML_ATTRIBUTE_CHARS = Object.freeze({ nary: ["chr", "∫"], acc: ["chr", "̂"], groupChr: ["chr", ""] });
  const DEFAULT_BEGIN = "(";
  const DEFAULT_END = ")";
  const DEFAULT_SEPARATOR = "|";

  // The ring operator ∘ and the degree sign ° are one character to a reader.
  const comparable = (s) => s.replace(IGNORED_WHEN_COMPARING, "").replaceAll(DEGREE_RING, DEGREE_SIGN);
  const sortedChars = (s) => [...s].sort().join("");

  /** The text a reader of the MathML meant: every token's text, comparable. */
  function meantText(doc) {
    const tokens = [];
    const walk = (n) => {
      // An accent is read as its combining twin, which is what m:acc holds. Only in the accent position: "x^" typed as text stays as it is.
      const twin = n.nodeType === ELEMENT_NODE ? accentTwin(n) : null;
      if (twin) {
        walk(kids(n)[0]);
        tokens.push(twin);
      } else if (n.nodeType === ELEMENT_NODE && MATHML_TEXT_ELEMENTS.has(n.localName)) tokens.push(n.textContent);
      // Hidden content (\phantom, mhchem's sizing copies) is not something the writer meant a reader to see.
      else if (n.nodeType === ELEMENT_NODE && (n.localName === "annotation" || n.localName === "mphantom")) return;
      else for (const c of Array.from(n.childNodes || [])) walk(c);
    };
    walk(doc.documentElement);
    return comparable(tokens.join(""));
  }

  /** The text of the OMML: every m:t, plus the characters Word keeps in attributes (big-operator sign, fences, accents), comparable. */
  function ommlText(doc) {
    const out = [];
    const valueOf = (el, child) => {
      const props = Array.from(el.childNodes).find((n) => n.nodeType === ELEMENT_NODE && n.localName.endsWith("Pr"));
      const c = props && Array.from(props.childNodes).find((n) => n.nodeType === ELEMENT_NODE && n.localName === child);
      return c ? c.getAttribute("m:val") : null;
    };
    const walk = (n) => {
      if (n.nodeType !== ELEMENT_NODE) return;
      const name = n.localName;
      if (name === "t") return void out.push(n.textContent);
      if (name === "phant" && valueOf(n, "show") === "0") return;
      if (OMML_ATTRIBUTE_CHARS[name]) out.push(valueOf(n, OMML_ATTRIBUTE_CHARS[name][0]) ?? OMML_ATTRIBUTE_CHARS[name][1]);
      if (name === "d") out.push(valueOf(n, "begChr") ?? DEFAULT_BEGIN);
      let seenE = 0;
      for (const c of Array.from(n.childNodes)) {
        if (name === "d" && c.nodeType === ELEMENT_NODE && c.localName === "e" && seenE++ > 0) out.push(valueOf(n, "sepChr") ?? DEFAULT_SEPARATOR);
        walk(c);
      }
      if (name === "d") out.push(valueOf(n, "endChr") ?? DEFAULT_END);
    };
    walk(doc.documentElement);
    return comparable(out.join(""));
  }

  /** True when the OMML parses and reads back as the text the MathML meant (the same characters, in the same or a re-ordered sequence, as OA-10 counted). */
  function sameContent(mathml, omml) {
    if (typeof mathml !== "string" || typeof omml !== "string") return false;
    const Parser = window.DOMParser;
    if (typeof Parser !== "function") return false;
    try {
      const mml = new Parser().parseFromString(mathml, "text/xml");
      const out = new Parser().parseFromString(omml, "text/xml");
      if (!mml.documentElement || !out.documentElement) return false;
      // A browser's DOMParser reports a malformed text with a parsererror element rather than an exception.
      if (out.getElementsByTagName("parsererror").length || mml.getElementsByTagName("parsererror").length) return false;
      const meant = meantText(mml);
      const got = ommlText(out);
      return got === meant || sortedChars(got) === sortedChars(meant);
    } catch (e) {
      logWarn("The content check could not read a span:", e && e.message);
      return false;
    }
  }

  // ============================================================================
  // THE ENTRY POINT
  // ============================================================================

  /**
   * MathML text to OMML text. `display` wraps the equation as its own paragraph (m:oMathPara); otherwise it is a bare m:oMath for the run flow.
   * Both declare xmlns:m on themselves. Throws Unsupported (or a TypeError for an unusable input); never returns half an equation.
   */
  function fromMathml(mathml, { display = false } = {}) {
    if (typeof mathml !== "string") throw new TypeError("fromMathml takes the MathML as text");
    const Parser = window.DOMParser;
    if (typeof Parser !== "function") throw new Unsupported("no DOMParser");
    const doc = new Parser().parseFromString(mathml, "text/xml");
    const root = doc.documentElement;
    if (!root || root.localName !== MATH_ROOT) throw new Unsupported("no math root");
    const body = conv(root);
    const math = box("oMath", body);
    return display ? `<m:oMathPara xmlns:m="${M_NS}">${math}</m:oMathPara>` : `<m:oMath xmlns:m="${M_NS}">${body}</m:oMath>`;
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  window.OfficeFiles = window.OfficeFiles || {};
  if (window.OfficeFiles.omml) {
    logWarn("OfficeFiles.omml is already published; keeping the first one");
  } else {
    window.OfficeFiles.omml = Object.freeze({ fromMathml, sameContent, Unsupported, MATHS_NAMESPACE: M_NS });
  }
})();
