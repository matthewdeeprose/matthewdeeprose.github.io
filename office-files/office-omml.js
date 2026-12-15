/**
 * office-omml.js: MathML in, Word equation (OMML) out, as TEXT IN, TEXT OUT.
 *
 * OfficeFiles.omml.fromMathml(mathml, { display }) returns the text of one Word equation: an m:oMath, or an m:oMathPara holding one m:oMath
 * when `display` is true. Each carries its own xmlns:m declaration, because most Word files do not bind the maths namespace on their root.
 * A span is converted WHOLE or not at all: anything the converter does not handle throws OfficeFiles.omml.Unsupported, and the caller keeps
 * the LaTeX text the model wrote. It WRITES NOTHING itself and reads no file.
 *
 * PORTED from .claude/measurements/oa-10-equations-spike/own-mml2omml.mjs (OA-10, 14 December 2026) and not redesigned. Over OA-10's 1,463 clean
 * spans it converts 1,451 with no content difference and refuses 12 (7 \tag tables, 5 \boxed). The input is the MathML MathJax 3.2.2 writes
 * (data-mjx-texclass attributes included); other MathML is untested.
 *
 * Needs `window.DOMParser`, looked up at call time and never cached, so the same file runs in the browser and in the Node proofs (xmldom).
 * Nothing third-party is loaded: the converter is ours.
 *
 * @version 1.0.0 (OA-11)
 * @date 14 December 2026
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

  /** Operators Word draws as a big operator (m:nary), and the integral family whose limits sit beside the sign, not above and below it. */
  const NARY = new Set(["∑", "∏", "∐", "∫", "∬", "∭", "∮", "⋃", "⋂", "⋁", "⋀"]);
  const INTEGRALS = new Set(["∫", "∬", "∭", "∮"]);
  const ACCENT_CHARS = new Set(["^", "ˆ", "¯", "~", "˜", "˙", "¨", "→", "⃗", "´", "`", "ˇ", "˘", "‾"]);
  /** A sibling that ends an n-ary body: a relation or sign at the top level (the thin space before the d of dx is handled in endsNaryBody). */
  const STOP_OPS = new Set(["=", "+", "−", "-", "<", ">", "≤", "≥", "≈", "≠", ",", ";", "→"]);
  const NARY_HOLDERS = new Set(["msubsup", "msub", "msup", "munder", "mover", "munderover"]);
  const EMPTY_NARY_BODY = "<m:e></m:e></m:nary>";
  const OVER_BAR_OR_ARROW = /^[‾¯―→⃗]$/;
  const UNDER_BAR = /^[_―¯]$/;
  const VECTOR_ARROWS = new Set(["→", "⃗"]);
  const VECTOR_ACCENT = "⃗";
  const ALIGNMENT_MARK = "&";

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
    const t = textOf(el);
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

  // ============================================================================
  // THE CONVERSION
  // ============================================================================

  /** A run of siblings. A big operator takes the terms after it, up to the next sign, relation or thin space, as its body. */
  function seq(nodes) {
    const out = [];
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      const piece = conv(el);
      const c = kids(el);
      if (NARY_HOLDERS.has(el.localName) && c[0] && c[0].localName === "mo" && NARY.has(textOf(c[0])) && piece.endsWith(EMPTY_NARY_BODY)) {
        const body = [];
        while (i + 1 < nodes.length && !endsNaryBody(nodes[i + 1])) body.push(conv(nodes[++i]));
        out.push(piece.slice(0, -EMPTY_NARY_BODY.length) + box("e", body.join("")) + "</m:nary>");
        continue;
      }
      out.push(piece);
    }
    return out.join("");
  }

  function conv(el) {
    const name = el.localName;
    const c = kids(el);
    switch (name) {
      case "math":
      case "mstyle":
      case "mpadded":
      case "semantics":
        return seq(name === "semantics" ? c.filter((x) => x.localName !== "annotation" && x.localName !== "annotation-xml") : c);
      case "mrow": {
        const f = fenceParts(el);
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
        return run(" ");
      case "mfrac": {
        const bar0 = attr(el, "linethickness") === "0";
        const pr = bar0 ? '<m:fPr><m:type m:val="noBar"/></m:fPr>' : "";
        return box("f", `${pr}${box("num", conv(c[0]))}${box("den", conv(c[1]))}`);
      }
      case "msup":
        if (c[0].localName === "mo" && NARY.has(textOf(c[0]))) return nary(textOf(c[0]), "", conv(c[1]), "subSup");
        return box("sSup", `${box("e", conv(c[0]))}${box("sup", conv(c[1]))}`);
      case "msub":
        if (c[0].localName === "mo" && NARY.has(textOf(c[0]))) return nary(textOf(c[0]), conv(c[1]), "", "subSup");
        return box("sSub", `${box("e", conv(c[0]))}${box("sub", conv(c[1]))}`);
      case "msubsup":
        if (c[0].localName === "mo" && NARY.has(textOf(c[0]))) return nary(textOf(c[0]), conv(c[1]), conv(c[2]), "subSup");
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
        return box("phant", box("e", seq(c)));
      case "mtable":
        return table(el, null);
      default:
        throw new Unsupported(name);
    }
  }

  function fenced(f) {
    const tableEl = f.inner.length === 1 && f.inner[0].localName === "mtable" ? f.inner[0] : null;
    const pr = `<m:dPr><m:begChr m:val="${esc(f.beg)}"/><m:endChr m:val="${esc(f.end)}"/></m:dPr>`;
    if (tableEl) return box("d", `${pr}${box("e", table(tableEl, f.end !== ""))}`);
    return box("d", `${pr}${box("e", seq(f.inner))}`);
  }

  const cellsOf = (row) => kids(row).filter((x) => x.localName === "mtd");

  /** A table: a matrix (when fenced both sides) or an equation array. Any other shape, such as a \tag table, is refused whole. */
  function table(el, matrix) {
    const rows = kids(el).filter((x) => x.localName === "mtr");
    if (rows.length === 0 || rows.length !== kids(el).length) throw new Unsupported("mtable shape");
    if (matrix === true) {
      const body = rows.map((r) => box("mr", cellsOf(r).map((td) => box("e", seq(kids(td)))).join(""))).join("");
      return box("m", `<m:mPr><m:mcs><m:mc><m:mcPr><m:count m:val="${cellsOf(rows[0]).length}"/><m:mcJc m:val="center"/></m:mcPr></m:mc></m:mcs></m:mPr>${body}`);
    }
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
      const loc = INTEGRALS.has(baseText) ? "subSup" : "undOvr";
      if (name === "munder") return nary(baseText, conv(c[1]), "", loc);
      if (name === "mover") return nary(baseText, "", conv(c[1]), loc);
      return nary(baseText, conv(c[1]), conv(c[2]), loc);
    }
    if (name === "munderover") throw new Unsupported("munderover on non-operator");
    const script = c[1];
    if (name === "mover" && script.localName === "mo" && ACCENT_CHARS.has(textOf(script)) && attr(script, "stretchy") !== "true") {
      return box("acc", `<m:accPr><m:chr m:val="${esc(textOf(script))}"/></m:accPr>${box("e", conv(base))}`);
    }
    if (name === "mover" && script.localName === "mo" && OVER_BAR_OR_ARROW.test(textOf(script))) {
      // \overline and \overrightarrow arrive as a stretchy mo.
      if (VECTOR_ARROWS.has(textOf(script))) return box("acc", `<m:accPr><m:chr m:val="${VECTOR_ACCENT}"/></m:accPr>${box("e", conv(base))}`);
      return box("bar", `<m:barPr><m:pos m:val="top"/></m:barPr>${box("e", conv(base))}`);
    }
    if (name === "munder" && script.localName === "mo" && UNDER_BAR.test(textOf(script))) {
      return box("bar", `<m:barPr><m:pos m:val="bot"/></m:barPr>${box("e", conv(base))}`);
    }
    // A limit such as lim with a condition below, or any other over/under script.
    const tag = name === "mover" ? "limUpp" : "limLow";
    return box(tag, `${box("e", conv(base))}${box("lim", conv(script))}`);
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

  const comparable = (s) => s.replace(IGNORED_WHEN_COMPARING, "");
  const sortedChars = (s) => [...s].sort().join("");

  /** The text a reader of the MathML meant: every token's text, comparable. */
  function meantText(doc) {
    const tokens = [];
    const walk = (n) => {
      if (n.nodeType === ELEMENT_NODE && MATHML_TEXT_ELEMENTS.has(n.localName)) tokens.push(n.textContent);
      else if (n.nodeType === ELEMENT_NODE && n.localName === "annotation") return;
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
