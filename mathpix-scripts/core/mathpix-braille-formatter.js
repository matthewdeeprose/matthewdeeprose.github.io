/**
 * @fileoverview MathPixBrailleFormatter (BR-3b) - lays the shared document tree out as braille pages.
 *
 * Reads a MathPixDocumentTree tree, translates every text run and every maths node through MathPixBrailleEngine
 * (separately, then joined with the source spacing, so a contraction never crosses a text-to-maths boundary),
 * and lays the result out under a LAYOUT PROFILE: a plain data object. Two profiles ship:
 *   profiles.aba    - Australian Braille Authority, Rules and Guidelines for Formatting Braille (2016).
 *   profiles.ukaaf  - UKAAF guidance (B004 Guiding Principles 2016, Additional Guidance on UEB Mathematics 2015, B009).
 * The two share all code; only the data differs. Where a source does not settle a value it is marked DRAFT DEFAULT
 * in the profile's `provenance` table, so nothing unsourced reads as sourced.
 *
 * Also writes the two file forms: toBRF (Braille ASCII, CRLF, form feed between pages) and toUnicodeText.
 * Neither writer touches the page. The formatter never runs on its own: nothing calls the engine until format().
 *
 * @module MathPixBrailleFormatter
 * @version 1.1.0 (BR-3b, BR-3c)
 */

(function () {
  "use strict";

  // ============================================================================
  // LOGGING CONFIGURATION
  // ============================================================================

  const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }
  function logError(message, ...args) {
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[BrailleFormatter]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[BrailleFormatter]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[BrailleFormatter]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.debug("[BrailleFormatter]", message, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const BLANK = "⠀"; // the blank braille cell; the engine's own space character
  const FORM_FEED = "\f";
  const CRLF = "\r\n";
  const NEWLINE_TEXT = "\n";
  const MATHML_NS = "http://www.w3.org/1998/Math/MathML";
  const FAILED_CELLS = "⠿⠿⠿"; // three full cells stand in for an entry the engine could not translate
  const FAILED_MARK = new RegExp(`(\u2800*${FAILED_CELLS}\u2800*)`); // captured, so split() keeps the mark
  // A cell with dot 7 or 8 cannot be written to a BRF file. Nemeth uses one for a new row (matrices, cases, aligned),
  // and liblouis uses them to spell out a character it has no sign for.
  const EIGHT_DOT_CELL = /[\u2840-\u28FF]/;
  const NUMERIC_INDICATOR = "⠼";
  const DIGIT_CELLS = Object.freeze(["⠚", "⠁", "⠃", "⠉", "⠙", "⠑", "⠋", "⠛", "⠓", "⠊"]);
  const BULLET_CELLS = "⠸⠲"; // dots 456 then 256

  const MATH_CODES = Object.freeze({ UEB: "UEB", NEMETH: "Nemeth" });
  const GRADES = Object.freeze({ g2: "en-ueb-g2", g1: "en-ueb-g1" });
  const DEFAULT_GRADE = "g2";

  const BREAK_RULES = Object.freeze({ RELATION: "relation", OPERATION: "operation", UNIT: "unit", CELL_LIMIT: "cell-limit" });

  // BR-3c: emphasis kept as UEB typeform. The tree's strong and em become the engine's bold and italic runs, and liblouis
  // adds the typeform indicators itself. Anything else the tree names is not carried, and that is counted and listed.
  const FORM_OF_EMPHASIS = Object.freeze({ strong: "bold", em: "italic" });
  const FORM_SEPARATOR = "+";
  const WARNING_EMPHASIS = "Some emphasis could not be carried into braille and was left out.";

  // BR-9: where the maths engine has no sign for a symbol it writes the symbol's code number in ordinary cells, so
  // nothing else marks it. Each pattern is the exact cells the engine puts round the number, in each code.
  const SPELLED_SYMBOL = Object.freeze({
    UEB: /⠄⠸⠡⠭⠼[⠚⠁⠃⠉⠙⠑⠋⠛⠓⠊⠰⠼]+⠄/g,
    Nemeth: /⠸⠄⠸⠡⠭⠐[⠐⠴⠂⠆⠒⠲⠢⠖⠶⠦⠔⠁⠃⠉⠙⠑⠋⠰]+⠸⠄/g,
  });
  const WARNING_SPELLED = "Some maths has a symbol with no braille sign here. Its code number is written instead.";

  // BR-9: the parts of the MathML the "prepare" step reads.
  const NO_BREAK_SPACE = "\u00A0";
  const WORD_ROW_PARENTS = Object.freeze(["math", "mrow", "mstyle", "mtd", "msqrt", "mpadded", "menclose"]);
  const WORD_OPENING = Object.freeze(["(", "[", "{", "⟨"]);
  const WORD_CLOSING_OR_MARK = Object.freeze([")", "]", "}", "⟩", ",", ".", ";", ":", "!", "?"]);
  const TABLE_ROWS = Object.freeze(["mtr", "mlabeledtr"]);
  const TABLE_WRAPPERS = Object.freeze(["math", "mrow", "mstyle"]);

  // BR-10: rows of equations set out one below another. The layout is one piece of code for both maths codes; what
  // differs is in this table. Indents are cells counted from where set-out maths starts in the layout profile.
  //   linkIndent     a row that starts with a comparison sign (BANA Nemeth 2022 26.5.3.b; UKAAF maths 3, BANA UEB 4-4)
  //   carriedRunover where a long row of a carried-on equation runs over to (26.5.3.b; UKAAF maths 3)
  //   spatial        separate equations take a blank line before and after (Nemeth 25.9; ICEB 15.1 asks only for tall signs)
  //   wideLinedUp    lined-up equations too wide from the display cell: start in cell 1, or give up lining them up
  //   beforeSign     what may stand in front of a row's first sign: in UEB, grade 1 indicators (dots 56)
  const ROW_RULES = Object.freeze({
    UEB: Object.freeze({ linkIndent: 2, carriedRunover: 2, spatial: false, wideLinedUp: "cell-one", beforeSign: /^⠰+/ }),
    Nemeth: Object.freeze({ linkIndent: 2, carriedRunover: 4, spatial: true, wideLinedUp: "unalign", beforeSign: null }),
  });
  const ROW_WRAPPERS = Object.freeze(["mrow", "mstyle", "semantics"]);
  const WARNING_ROWS = "Some maths is set out in rows. Ask a braille reader to check it.";

  // BR-14, BR-15: matrices and a brace over several lines. The cut, the placing and the page break are one piece of
  // code; what differs between the maths codes is in TALL_RULES.
  // UEB, ICEB Guidelines for Technical Material (2014): the enlarged signs are the usual ones after dot 6, one directly
  // under another (15.1); columns start at the left, one blank cell between them, minus signs standing out (15.2); what
  // stands outside goes on the top line (15.2). Bars are not covered: 15.3 and 15.4 close a determinant two ways.
  // Nemeth, BANA 2022: enlarged signs by dot 6, on every line (19.1, 19.6); columns start at the left, one blank between
  // (25.8.1); no letter sign on a lone letter entry (6.4.4); no number sign on the first number after a brace's left
  // sign (25.10); a line down a matrix is a bar with a blank each side (25.8.4); arrangements side by side keep three
  // cells apart (26.6.3). An opening sign alone is a brace, or a square bracket (example 19-33).
  const sign = (close, openCells, closeCells) => Object.freeze({ close, openCells, closeCells });
  const NEMETH_BAR = sign("|", "⠠⠳", "⠠⠳");
  const NEMETH_DOUBLE_BAR = "⠠⠳⠠⠳";
  const TALL_RULES = Object.freeze({
    UEB: Object.freeze({
      signs: Object.freeze({ "(": sign(")", "⠠⠐⠣", "⠠⠐⠜"), "[": sign("]", "⠠⠨⠣", "⠠⠨⠜"), "{": sign("}", "⠠⠸⠣", "⠠⠸⠜") }),
      alone: Object.freeze(["{"]),
      minusStandsOut: "⠐⠤",
      lineDown: null,
      markAfterRows: Object.freeze({ ".": "⠲" }),
      sideBySide: 1, // print's own space between two arrangements
      dropsLetterSign: false,
      dropsNumberSign: false,
    }),
    Nemeth: Object.freeze({
      signs: Object.freeze({
        "(": sign(")", "⠠⠷", "⠠⠾"), "[": sign("]", "⠈⠠⠷", "⠈⠠⠾"), "{": sign("}", "⠨⠠⠷", "⠨⠠⠾"),
        "|": NEMETH_BAR, "∣": sign("∣", NEMETH_BAR.openCells, NEMETH_BAR.closeCells),
        "‖": sign("‖", NEMETH_DOUBLE_BAR, NEMETH_DOUBLE_BAR), "∥": sign("∥", NEMETH_DOUBLE_BAR, NEMETH_DOUBLE_BAR),
      }),
      alone: Object.freeze(["{", "["]),
      minusStandsOut: "",
      lineDown: "⠳",
      markAfterRows: Object.freeze({ ".": "⠸⠲" }),
      // BR-16: a comma taken from the sentence is the mathematical comma, with no punctuation indicator (8.3, 8.6).
      markInSentence: Object.freeze({ ",": "⠠" }),
      sideBySide: 3,
      dropsLetterSign: true,
      dropsNumberSign: true,
    }),
  });
  const LETTER_SIGN_NEMETH = "⠰";
  const MINUS_NEMETH = "⠤";
  const TALL_KINDS = Object.freeze({ MATRIX: "matrix", CASES: "cases", ALIGNED: "aligned" });
  const DRAWN_ACROSS = Object.freeze(["rowlines", "frame"]); // a line across or round a matrix: no sign is given
  const PRINT_MARKS = Object.freeze([".", ",", ";", ":", "!", "?"]);
  // BR-16: one of those straight after maths, and then a space, a closing bracket or quote, or nothing.
  const MARK_STRAIGHT_AFTER = /^[.,;:!?](?=\s|$|[)\]”’])/;
  // BR-16: a table with no brackets (BANA Braille Formats 2016, 11.2.5 and 11.6.1).
  const COLUMN_GAP = 2;
  const RUNOVER_STEP = 2;
  const GUIDE_DOT = "⠐"; // dot 5
  const GUIDE_DOTS_FROM = 3; // the shortfall that leaves room for one blank and two dots

  // BR-11: in a Nemeth file the words are UEB and the maths is Nemeth, so a sign stands each side of the maths
  // (BANA Nemeth 2022, 4.2). Braille ASCII "_%" opens and "_:" closes. UEB files never get them.
  const SWITCH = Object.freeze({ open: "⠸⠩", close: "⠸⠱" });
  const OPENS_BEFORE_MATHS = /[([{“‘]$/; // print's own bracket or quote: the opening sign stays joined to it
  const OUTER_BLANKS = /^⠀+|⠀+$/g;
  const OUTER_END_BLANKS = /⠀+$/;

  /** What kind of line each layout entry is, for stats.linesByKind. */
  const LINE_KINDS = Object.freeze({
    HEADING: "heading", PARAGRAPH: "paragraph", LIST: "list", TABLE: "table", MATHS: "maths",
    FIGURE_NOTE: "figureNote", PRELIMINARY: "preliminary", PAGE_NUMBER: "pageNumber", BLANK: "blank",
  });
  const KIND_OF_BLOCK = Object.freeze({
    heading: LINE_KINDS.HEADING, paragraph: LINE_KINDS.PARAGRAPH, list: LINE_KINDS.LIST, table: LINE_KINDS.TABLE, note: LINE_KINDS.FIGURE_NOTE,
  });

  // What each cell of a laid-out line is, kept beside the line so the proof file can tell maths from text.
  const MASK = Object.freeze({ TEXT: "t", MATHS: "m", RAW: "r", SPACE: "s", SWITCH: "w" });

  /** Fixed plain English; raw engine errors never reach a person. */
  const REASONS = Object.freeze({
    noTree: "There is no document to turn into braille.",
    badProfile: "That braille layout is not available.",
    badMathCode: "That maths braille code is not available.",
    badGrade: "That braille grade is not available.",
    noEngine: "The braille converter is not available on this page.",
    failed: "The braille layout could not be completed.",
  });

  const TEXTS = Object.freeze({
    figure: "Figure",
    description: "Description:",
    textInImage: "Text in the image:",
    noDescription: "No description is available.",
    prelimLines: Object.freeze([
      "This braille file was produced automatically.",
      "It has not been checked by a qualified braille transcriber.",
    ]),
    prelimProfile: "Layout:",
    prelimMaths: "Maths code:",
    prelimDate: "Date:",
  });

  // Calibration expressions: the engine itself says how a relation or operation sign looks between two operands.
  const RELATION_SIGNS = Object.freeze(["=", "≠", "&lt;", "&gt;", "≤", "≥", "≈", "≡", "∼", "≅", "∝"]);
  const OPERATION_SIGNS = Object.freeze(["+", "−", "×", "÷", "⋅", "±"]);
  const COMPARISON_SIGNS = Object.freeze(RELATION_SIGNS.map((s) => s.replace("&lt;", "<").replace("&gt;", ">")));
  const CAL_FIRST_CELL = "⠁"; // the cell for the operand a
  const CAL_LAST_CELLS = Object.freeze(["⠃", "⠰⠃"]); // the operand b, bare or after a grade 1 indicator
  const LEADING_GRADE_1 = /^⠰/;
  // BR-12: signs that only matter to line breaking, where they stay with what follows as a comparison sign does. Kept
  // out of RELATION_SIGNS, which also decides how a set of rows is set out.
  const BREAK_ONLY_SIGNS = Object.freeze(["→", "⇒", "⇌", "∈", "⊂", "⊆", "≪", "≫", "↦"]);

  // ============================================================================
  // PROFILES (plain data; every value traced to a source or marked DRAFT DEFAULT)
  // ============================================================================

  const deepFreeze = (o) => {
    Object.values(o).forEach((v) => { if (v && typeof v === "object") deepFreeze(v); });
    return Object.freeze(o);
  };

  const SRC = Object.freeze({
    ABA: "ABA Rules and Guidelines for Formatting Braille (2016)",
    B004: "UKAAF B004 Guiding Principles for the Presentation of Braille (2016)",
    B009: "UKAAF B009 Embossing, Binding and Labelling Guidelines (2017)",
    UKM: "UKAAF Additional Guidance on UEB Mathematics (2015)",
    ICEB: "ICEB Guidelines for Technical Material (2014)",
  });

  const profileAba = deepFreeze({
    name: "aba",
    label: "Australian (ABA 2016)",
    cellsPerLine: 40,
    linesPerPage: 25,
    pageNumberPosition: "top-right",
    printPageIndicator: "off",
    headings: {
      1: { align: "centre", margin: 6, first: 1, runover: 1, blankBefore: 1 },
      2: { align: "blocked", margin: 0, first: 5, runover: 5, blankBefore: 1 },
      3: { align: "blocked", margin: 0, first: 3, runover: 3, blankBefore: 1 },
      4: { align: "blocked", margin: 0, first: 1, runover: 1, blankBefore: 1 },
    },
    paragraph: { first: 3, runover: 1 },
    list: { first: [1, 3, 5, 7], runover: [3, 5, 7, 9], blankBefore: 0, blankAfter: 0 },
    displayMaths: { first: 5, runover: 7, blankBefore: 0, blankAfter: 0 },
    blockquote: { first: 5, runover: 3 },
    table: { method: "linear", first: 1, runover: 3, cellSeparator: "⠸⠳", blankBefore: 0, blankAfter: 0 },
    note: { open: "@.<", close: "@.>", first: 3, runover: 1, indicatorSpacing: "unspaced", blankBefore: 0, blankAfter: 0 },
    blankLines: { betweenParagraphs: 0, afterHeading: 0, betweenHeadings: 0 },
    preliminaryPage: true,
    provenance: {
      cellsPerLine: { source: "no paper standard stated (Introduction, 7.1.4); 40 is the common BRF width", draft: true },
      linesPerPage: { source: "25 is stated for braille e-books only (Appendix 3); not for paper", draft: true },
      pageNumberPosition: { source: SRC.ABA + " 1.3.1: braille page number top right", draft: false },
      printPageIndicator: { source: "off by this parcel's ruling; ABA 1.4.2 puts it top left", draft: false },
      headings: { source: SRC.ABA + " 2.3.3: H1 centred with at least 6 blank cells each side, H2 cell 5, H3 cell 3, H4 cell 1, a blank line before; runover cell not stated, taken as the block cell", draft: false },
      paragraph: { source: SRC.ABA + " 2.4.1: first line indented two cells, runover at the margin", draft: false },
      list: { source: SRC.ABA + " 2.8.6 method 1: runover two cells in, each sub-level two more; levels beyond the first extrapolated", draft: false },
      displayMaths: { source: SRC.ABA + " 4.3.1 gives no cell numbers and refers to " + SRC.ICEB + " 1.4.1 (cell 3/5 or cell 5/7); 5/7 chosen to match " + SRC.UKM, draft: true },
      blockquote: { source: SRC.ABA + " 2.7.1: two-cell increments from the paragraph cells", draft: false },
      table: { source: SRC.ABA + " 3.10.25 linear form: one list item per row, runover indented; the separator mark is not stated", draft: true },
      note: { source: SRC.ABA + " 2.16.6: indicators @.< and @.>; indent as a paragraph; no spacing rule stated, unspaced chosen", draft: true },
      blankLines: { source: SRC.ABA + " 2.13.1 no blank line between paragraphs, 2.13.2 none after headings, 2.3.4 none needed between sequential headings", draft: false },
      preliminaryPage: { source: "this parcel's ruling; ABA 5.2 title page is a layout choice", draft: true },
    },
  });

  const profileUkaaf = deepFreeze({
    name: "ukaaf",
    label: "United Kingdom (UKAAF)",
    cellsPerLine: 40,
    linesPerPage: 28,
    pageNumberPosition: "top-right",
    printPageIndicator: "off",
    headings: {
      1: { align: "centre", margin: 0, first: 1, runover: 1, blankBefore: 1 },
      2: { align: "blocked", margin: 0, first: 1, runover: 5, blankBefore: 1 },
      3: { align: "blocked", margin: 0, first: 3, runover: 5, blankBefore: 1 },
      4: { align: "blocked", margin: 0, first: 3, runover: 5, blankBefore: 1 },
    },
    paragraph: { first: 3, runover: 1 },
    list: { first: [1, 3, 5, 7], runover: [3, 5, 7, 9], blankBefore: 1, blankAfter: 1 },
    displayMaths: { first: 5, runover: 7, blankBefore: 0, blankAfter: 0 },
    blockquote: { first: 7, runover: 5 },
    table: { method: "linear", first: 1, runover: 3, cellSeparator: "⠸⠳", blankBefore: 0, blankAfter: 0 },
    note: { open: "@.<", close: "@.>", first: 3, runover: 1, indicatorSpacing: "unspaced", blankBefore: 0, blankAfter: 0 },
    blankLines: { betweenParagraphs: 0, afterHeading: 0, betweenHeadings: 1 },
    preliminaryPage: true,
    provenance: {
      cellsPerLine: { source: SRC.B009 + " 1.2: up to 40 cells (a maximum, not a standard)", draft: false },
      linesPerPage: { source: SRC.B009 + " 1.2: up to 28 lines (a maximum, not a standard)", draft: false },
      pageNumberPosition: { source: SRC.B004 + " section 6: braille page number top right", draft: false },
      printPageIndicator: { source: "off by this parcel's ruling; B004 section 7 puts the print page top left", draft: false },
      headings: { source: SRC.B004 + " section 5: H1 centred, H2 cell 1 with runovers in cell 5, H3 cell 3 with runovers in cell 5; level 4 and below not read, taken as H3; H1 margin and indicator line not stated", draft: true },
      paragraph: { source: SRC.B004 + " section 9: paragraphs commence in cell 3 with runovers in cell 1", draft: false },
      list: { source: SRC.B004 + " section 10 example 1: blank line before and after, items in cell 1, runovers in cell 3; deeper levels extrapolated", draft: true },
      displayMaths: { source: SRC.UKM + " section 3: new line in cell 5, runovers in cell 7; blank lines around not stated", draft: false },
      blockquote: { source: SRC.B004 + " Appendix B and G: extracts start in cell 7, runovers in cell 5", draft: false },
      table: { source: SRC.B004 + " section 12 paragraph form; the separator mark is not stated", draft: true },
      note: { source: SRC.B004 + " section 12 example: indicators @.< and @.>; no form, wording or spacing rule", draft: true },
      blankLines: { source: SRC.B004 + " gives no general blank-line policy; none chosen between paragraphs or after headings; H2 and H3 are each preceded by a blank line (section 5), so one stays between sequential headings", draft: true },
      preliminaryPage: { source: "this parcel's ruling; B004 section 4 lists title and contents pages", draft: true },
    },
  });

  const profiles = Object.freeze({ aba: profileAba, ukaaf: profileUkaaf });

  /** Setting keys whose value differs between two profiles (provenance and name excluded). */
  function differingKeys(a, b) {
    const skip = new Set(["name", "provenance"]);
    return Object.keys(a).filter((k) => !skip.has(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  }

  /** Setting keys of a profile that carry the DRAFT DEFAULT mark. */
  function draftKeys(profile) {
    return Object.keys(profile.provenance).filter((k) => profile.provenance[k].draft);
  }

  // ============================================================================
  // HELPERS
  // ============================================================================

  const refusal = (reason) => ({ ok: false, reason });
  const lenOf = (s) => s.length;
  const blanks = (n) => BLANK.repeat(Math.max(0, n));
  const cellAscii = (a) => (window.MathPixBrailleEngine ? window.MathPixBrailleEngine.fromBrailleAscii(a) : a);

  function resolveProfile(p) {
    if (typeof p === "string") return profiles[p] || null;
    if (p && typeof p === "object" && p.cellsPerLine && p.headings) return p;
    return null;
  }

  function mathmlOf(inner) {
    return `<math xmlns="${MATHML_NS}">${inner}</math>`;
  }

  const escapeXml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  /** Plain text of an inline list, or null if it holds maths (which a sub or sup cannot take as text here). */
  function plainTextOf(inlines) {
    let out = "";
    for (const n of inlines) {
      if (n.type === "text") out += n.text;
      else if (n.inlines) {
        const inner = plainTextOf(n.inlines);
        if (inner === null) return null;
        out += inner;
      } else return null;
    }
    return out;
  }

  /** MathML for a sub or sup with an empty base; null when it cannot be expressed. */
  function subSupMathml(node) {
    const text = plainTextOf(node.inlines || []);
    if (text === null) return null;
    const trimmed = text.trim();
    if (trimmed === "") return null;
    const parts = [];
    for (const m of trimmed.matchAll(/[0-9]+|[A-Za-z]|[^0-9A-Za-z\s]/g)) {
      const tok = m[0];
      if (/^[0-9]+$/.test(tok)) parts.push(`<mn>${tok}</mn>`);
      else if (/^[A-Za-z]$/.test(tok)) parts.push(`<mi>${tok}</mi>`);
      else parts.push(`<mo>${escapeXml(tok)}</mo>`);
    }
    const tag = node.type === "sub" ? "msub" : "msup";
    return mathmlOf(`<${tag}><mrow></mrow><mrow>${parts.join("")}</mrow></${tag}>`);
  }

  /** The typeform forms a text run carries, and whether the tree named emphasis this formatter cannot carry. */
  function formsOf(emphasis) {
    const forms = [];
    let dropped = false;
    for (const e of emphasis || []) {
      const form = FORM_OF_EMPHASIS[e];
      if (!form) dropped = true;
      else if (!forms.includes(form)) forms.push(form);
    }
    return { forms: forms.sort(), dropped };
  }

  /**
   * Whether an engine answer may go on a page. Decided here, once per expression or text run, so the braille file, the
   * Unicode file and the proof all say the same thing.
   */
  const usable = (answer) => !!answer && answer.ok === true && !EIGHT_DOT_CELL.test(answer.braille);

  const formSignature = (forms) => forms.join(FORM_SEPARATOR);
  const textKey = (grade, s, signature = "") => `${GRADES[grade]}\u0000${signature}\u0000${s}`;
  const runKey = (s, signature) => `${signature}\u0000${s}`;
  const mathKey = (code, ml) => `${code}\u0000${ml}`;

  // ============================================================================
  // PLAN: the tree as layout blocks with ready inline lists
  // ============================================================================

  function figureNoteInlines(fig, number, profile, includeTextInImage) {
    const note = profile.note;
    const spaced = note.indicatorSpacing === "spaced";
    const open = { type: "raw", braille: cellAscii(note.open), spaceAfter: spaced };
    const close = { type: "raw", braille: cellAscii(note.close), spaceBefore: spaced };
    const T = (text) => ({ type: "text", text, emphasis: [] });
    const out = [open, T(`${TEXTS.figure} ${number}.`)];
    if (fig.captionInlines && fig.captionInlines.length) out.push(T(" "), ...fig.captionInlines);
    const desc = fig.longDescriptionInlines && fig.longDescriptionInlines.length ? fig.longDescriptionInlines : fig.altInlines || [];
    const hasText = fig.textInImageInlines && fig.textInImageInlines.length;
    if (desc.length) out.push(T(` ${TEXTS.description} `), ...desc);
    if (hasText && includeTextInImage) out.push(T(` ${TEXTS.textInImage} `), ...fig.textInImageInlines);
    // The text in the image counts as present even when it is left out by choice, so that choice never adds "No description".
    if (!desc.length && !hasText && !(fig.captionInlines && fig.captionInlines.length)) out.push(T(` ${TEXTS.noDescription}`));
    out.push(close);
    return out;
  }

  function buildPlan(tree, profile, warnings, stats, includeTextInImage) {
    let figureNumber = 0;

    const planBlocks = (blocks, quote) => {
      const out = [];
      for (const b of blocks) {
        if (b.type === "heading") out.push({ kind: "heading", rank: b.rank || b.level || 1, inlines: b.inlines });
        else if (b.type === "paragraph") out.push({ kind: "paragraph", inlines: b.inlines, quote });
        else if (b.type === "list") {
          const items = b.items.map((blocksOfItem, i) => ({
            marker: b.ordered
              ? { type: "text", text: `${i + 1}. `, emphasis: [] }
              : { type: "raw", braille: BULLET_CELLS, spaceAfter: true },
            blocks: planBlocks(blocksOfItem, false),
          }));
          out.push({ kind: "list", items });
        } else if (b.type === "table") {
          const sep = { type: "raw", braille: profile.table.cellSeparator, spaceBefore: true, spaceAfter: true };
          const rows = b.rows.map((cells) => cells.flatMap((cell, i) => (i === 0 ? cell : [sep, ...cell])));
          out.push({ kind: "table", rows });
          stats.tables += 1;
        } else if (b.type === "figure") {
          if (b.decorative === true) { stats.decorativeSkipped += 1; continue; }
          figureNumber += 1;
          stats.figureNotes += 1;
          if (!includeTextInImage && b.textInImageInlines && b.textInImageInlines.length) stats.textInImageOmitted += 1;
          const inlines = figureNoteInlines(b, figureNumber, profile, includeTextInImage);
          if (!b.id) warnings.push(`Figure ${figureNumber} has no picture details, so its note holds only what the document says.`);
          out.push({ kind: "note", inlines });
        } else if (b.type === "code") {
          warnings.push("A block of code was laid out as plain paragraphs.");
          for (const line of String(b.text).split("\n")) {
            if (line.trim()) out.push({ kind: "paragraph", inlines: [{ type: "text", text: line.trim(), emphasis: [] }], quote });
          }
        } else if (b.type === "blockquote") out.push(...planBlocks(b.blocks, true));
        else {
          warnings.push(`A ${b.tag || "block"} element was kept as plain text.`);
          if (b.text) out.push({ kind: "paragraph", inlines: [{ type: "text", text: b.text, emphasis: [] }], quote });
        }
      }
      return out;
    };

    return planBlocks(tree.blocks || [], false);
  }

  function buildPrelim(profile, mathCode, date) {
    const T = (text) => ({ type: "paragraph", kind: "paragraph", quote: false, inlines: [{ type: "text", text, emphasis: [] }] });
    const lines = [...TEXTS.prelimLines.map(T)];
    lines.push(T(`${TEXTS.prelimProfile} ${profile.label}`), T(`${TEXTS.prelimMaths} ${mathCode}`), T(`${TEXTS.prelimDate} ${date}`));
    return lines;
  }

  // ============================================================================
  // PREPARE (BR-9): one equation's MathML, mended before it is sent to the engine
  // ============================================================================

  /**
   * A word inside maths (mtext) keeps ONE space, as U+00A0 (the engine drops a plain one at the edge of a word), on a
   * side where print has a space AND something stands beside it on the same line. Never straight after an opening
   * bracket, straight before a closing bracket or a punctuation mark, or at an end of its row.
   * @returns {number} words changed
   */
  function keepWordSpaces(math) {
    const signOf = (el) => (el && el.localName === "mo" ? el.textContent.trim() : null);
    let changed = 0;
    for (const word of math.querySelectorAll("mtext")) {
      const text = word.textContent;
      if (word.children.length || text.trim() === "") continue;
      const lead = /^ /.test(text);
      const trail = / $/.test(text);
      if (!lead && !trail) continue;
      const rowLike = WORD_ROW_PARENTS.includes(word.parentElement.localName);
      const before = word.previousElementSibling;
      const after = word.nextElementSibling;
      const keepLead = lead && rowLike && !!before && !WORD_OPENING.includes(signOf(before));
      const keepTrail = trail && rowLike && !!after && !WORD_CLOSING_OR_MARK.includes(signOf(after));
      const mended =
        (keepLead ? NO_BREAK_SPACE : "") + text.replace(/^ +/, "").replace(/ +$/, "") + (keepTrail ? NO_BREAK_SPACE : "");
      if (mended !== text) { word.textContent = mended; changed += 1; }
    }
    return changed;
  }

  /**
   * Takes the number cell out of every numbered row (mlabeledtr), which is where the engine's words "row label" come
   * from. The row becomes a plain row. A table left with exactly one row and one cell is no table, so its content takes
   * its place. Returns the numbers in row order, with the row each belonged to.
   */
  function takeNumbersOut(math) {
    const numbers = [];
    for (const row of [...math.querySelectorAll("mlabeledtr")]) {
      const cells = [...row.children];
      const plain = math.ownerDocument.createElementNS(MATHML_NS, "mtr");
      cells.slice(1).forEach((cell) => plain.appendChild(cell));
      row.replaceWith(plain);
      // Read from the innermost elements, so the line breaks between elements do not become spaces inside the number.
      const leaves = cells[0] ? [...cells[0].querySelectorAll("*")].filter((el) => !el.children.length) : [];
      numbers.push({ text: leaves.map((el) => el.textContent).join("").replace(/\s+/g, " ").trim(), row: plain });
    }
    const tables = [...math.querySelectorAll("mtable")];
    if (numbers.length === 1 && tables.length === 1) {
      const rows = [...tables[0].children];
      const cells = rows.length === 1 ? [...rows[0].children] : [];
      if (cells.length === 1 && cells[0].localName === "mtd") tables[0].replaceWith(...cells[0].childNodes);
    }
    return numbers;
  }

  /** Whether nothing but wrappers stands between a table and its <math>: the numbered rows are the whole equation. */
  function isWholeEquation(table, math) {
    for (let el = table; el !== math; el = el.parentElement) {
      const parent = el.parentElement;
      if (!parent || !TABLE_WRAPPERS.includes(parent.localName)) return false;
      if ([...parent.children].some((other) => other !== el && other.textContent.trim() !== "")) return false;
    }
    return true;
  }

  // BR-17: where a label of plain words may stand, and what may wrap it there.
  const LABEL_WRAPPERS = Object.freeze(["mrow", "mstyle", "mpadded"]);
  const SCRIPT_PARENTS = Object.freeze(["msub", "msup", "msubsup"]); // the words are the subscript or superscript
  const OVER_UNDER_PARENTS = Object.freeze(["mover", "munder", "munderover"]); // any part of these stands over or under

  /** The lines of a one-column table whose every cell is plain words, as one run; null for any other table. */
  function wordsOfTable(table) {
    if (["frame", "columnlines", "rowlines"].some((name) => /solid|dashed/.test(table.getAttribute(name) || ""))) return null;
    const lines = [];
    const variants = new Set();
    for (const row of table.children) {
      const cell = row.children[0];
      if (row.localName !== "mtr" || row.children.length !== 1 || cell.localName !== "mtd") return null;
      const inside = [...cell.querySelectorAll("*")].filter((el) => !el.closest("mtext") || el.localName === "mtext");
      if (inside.some((el) => el.localName !== "mtext" && !LABEL_WRAPPERS.includes(el.localName))) return null;
      const words = inside.filter((el) => el.localName === "mtext");
      if (words.some((el) => el.children.length)) return null;
      words.forEach((el) => variants.add(el.getAttribute("mathvariant") || ""));
      const line = words.map((el) => el.textContent).join("").replace(/[ \t\r\n]+/g, " ").trim();
      // A line that compares two things is maths typed as words: two conditions are not one run of words.
      if (COMPARISON_SIGNS.some((sign) => line.includes(sign))) return null;
      if (line) lines.push(line);
    }
    return lines.length && variants.size === 1 ? { text: lines.join(" "), variant: [...variants][0] } : null;
  }

  /**
   * BR-17: words a writer broke over two or more lines to save room, as a limit, a script, or over or under a sign,
   * are sent as one run of words. A table in the line of the equation is left alone. Returns the tables changed.
   */
  function joinLabelLines(math) {
    let changed = 0;
    for (const table of [...math.querySelectorAll("mtable")]) {
      let el = table;
      while (el.parentElement !== math && LABEL_WRAPPERS.includes(el.parentElement.localName) && el.parentElement.children.length === 1) {
        el = el.parentElement;
      }
      const parent = el.parentElement;
      const stands = OVER_UNDER_PARENTS.includes(parent.localName)
        || (SCRIPT_PARENTS.includes(parent.localName) && el !== parent.firstElementChild);
      const words = stands ? wordsOfTable(table) : null;
      if (!words) continue;
      const run = math.ownerDocument.createElementNS(MATHML_NS, "mtext");
      run.textContent = words.text;
      if (words.variant) run.setAttribute("mathvariant", words.variant);
      table.replaceWith(run);
      changed += 1;
    }
    return changed;
  }

  /**
   * What to send for one equation.
   *   { send }          the MathML to translate (the original string when nothing is mended)
   *   { rows, today }   a numbered equation: each row { send, number }, and the original, used instead when a row or a
   *                     number cannot be converted
   * Anything not covered, or MathML that cannot be read, is { send: the original }.
   */
  function prepareMathml(mathml, code) {
    let asToday = { send: mathml };
    try {
      const math = new DOMParser().parseFromString(mathml, "text/html").querySelector("math");
      if (!math) return asToday;
      // BR-17, Nemeth only: UEB already writes every line. This comes first, so that the fallbacks below keep it.
      const joined = code === MATH_CODES.NEMETH ? joinLabelLines(math) : 0;
      if (joined) asToday = { send: math.outerHTML };
      const wordsChanged = keepWordSpaces(math);
      const labelled = math.querySelector("mlabeledtr");
      if (!labelled) return wordsChanged || joined ? { send: math.outerHTML } : asToday;

      // Read the shape of the numbered table before the numbers are taken out of it.
      const table = labelled.parentElement;
      if (!isWholeEquation(table, math)) return asToday;
      const rowCount = [...table.children].filter((row) => TABLE_ROWS.includes(row.localName)).length;
      const numbers = takeNumbersOut(math);
      if (!numbers.every((n) => n.text && n.row.parentElement === table)) return asToday;

      if (rowCount === 1) return { rows: [{ send: math.outerHTML, number: numbers[0].text }], today: asToday.send };
      const rows = [...table.children].map((row) => {
        const found = numbers.find((n) => n.row === row);
        const inner = [...row.children].map((cell) => cell.innerHTML).join("");
        return { send: mathmlOf(inner), number: found ? found.text : null };
      });
      return { rows, today: asToday.send };
    } catch (e) {
      logDebug("MathML could not be prepared, so it is sent as it is", String((e && e.message) || e).slice(0, 200));
      return asToday;
    }
  }

  const preparedNodes = Object.freeze({ [MATH_CODES.UEB]: new WeakMap(), [MATH_CODES.NEMETH]: new WeakMap() });
  /** The prepared form of one maths node, worked out once for each code. Inline maths keeps any number as it is today. */
  function preparedOf(node, code) {
    const store = preparedNodes[code];
    if (!store.has(node)) {
      const made = prepareMathml(node.mathml, code);
      store.set(node, made.rows && !node.display ? { send: made.today } : made);
    }
    return store.get(node);
  }

  // ============================================================================
  // ROWS OF EQUATIONS (BR-10): the cut, then the layout
  // ============================================================================

  const isBlankElement = (el) => !el.children.length && el.textContent.trim() === "";

  /** The table an mrow holds when it is exactly: a fence, one table, a fence (\left. and \right. are empty fences). */
  function fencedTable(el) {
    const kids = [...el.children];
    if (el.localName !== "mrow" || kids.length !== 3) return null;
    if (kids[0].localName !== "mo" || kids[1].localName !== "mtable" || kids[2].localName !== "mo") return null;
    return { fenced: !!(kids[0].textContent || kids[2].textContent), table: kids[1] };
  }

  /** The table that IS the whole expression, with no tall sign round it; null when there is anything else. */
  function loneTable(math) {
    let el = math;
    while (el.children.length === 1) {
      const child = el.children[0];
      if (child.localName === "mtable") return child;
      const fence = fencedTable(child);
      if (fence) return fence.fenced ? null : fence.table;
      if (!ROW_WRAPPERS.includes(child.localName)) return null;
      el = child;
    }
    return null;
  }

  const inkedOf = (cell) =>
    [...cell.querySelectorAll("*")].filter((e) => !e.children.length && e.localName !== "mspace" && e.textContent.trim() !== "");

  /**
   * Whether joining two cells of a row could stick a word to its neighbour: one of the two edges that meet is a word.
   * Not when the right cell opens with a comparison sign, which the engine spaces on both sides itself.
   */
  function wordsMeet(leftCell, rightCell) {
    const last = inkedOf(leftCell).at(-1);
    const first = inkedOf(rightCell)[0];
    if (!last || !first) return false;
    if (first.localName === "mo" && COMPARISON_SIGNS.includes(first.textContent.trim())) return false;
    return last.localName === "mtext" || first.localName === "mtext";
  }

  /**
   * The rows of one expression as the MathML to send for each, or null when the rows layout does not cover it:
   * anything beside or inside the rows, a tall sign, numbered rows, two equations on one row, one row only.
   */
  function rowsOfMathml(mathml) {
    const math = new DOMParser().parseFromString(mathml, "text/html").querySelector("math");
    if (!math || math.querySelector("mlabeledtr")) return null;
    const table = loneTable(math);
    if (!table || table.getAttribute("displaystyle") !== "true" || table.querySelector("mtable")) return null;
    const pairsOfColumns = /^right left/.test(table.getAttribute("columnalign") || "");

    const rows = [];
    for (const tr of [...table.children].filter((r) => r.localName === "mtr")) {
      const cells = [...tr.children].filter((c) => c.localName === "mtd");
      const empty = cells.map((c) => [...c.children].every(isBlankElement) && c.textContent.trim() === "");
      if (empty.every(Boolean)) continue;
      if (pairsOfColumns && cells.length > 2) return null;
      if (cells.some((c, i) => i > 0 && !empty[i] && !empty[i - 1] && wordsMeet(cells[i - 1], c))) return null;
      const bothSides = cells.length === 2 && !empty[0] && !empty[1];
      rows.push({
        whole: mathmlOf(cells.map((c) => c.innerHTML).join("")),
        right: bothSides ? mathmlOf(cells[1].innerHTML) : null,
        emptyLeft: cells.length > 1 && empty[0],
      });
    }
    return rows.length > 1 ? rows : null;
  }

  // BR-16: in Nemeth, maths inside a sentence may be set apart too (the sentence is broken round it).
  const maySetApart = (node, code) => node.display || (code === MATH_CODES.NEMETH && node.type === "math");

  const rowNodes = Object.freeze({ [MATH_CODES.UEB]: new WeakMap(), [MATH_CODES.NEMETH]: new WeakMap() });
  /** The rows of one set-apart maths node, worked out once. A numbered equation never comes this way (BR-9). */
  function rowsOf(node, code) {
    if (!maySetApart(node, code) || preparedOf(node, code).rows) return null;
    const store = rowNodes[code];
    if (!store.has(node)) {
      let rows = null;
      try {
        rows = rowsOfMathml(preparedOf(node, code).send);
      } catch (e) {
        logDebug("Rows could not be cut, so the equation is sent whole", String((e && e.message) || e).slice(0, 200));
      }
      store.set(node, rows);
    }
    return store.get(node);
  }

  // ---- BR-14: the same cut for an arrangement with tall signs --------------

  const rowsOfTable = (table) => [...table.children].filter((r) => r.localName === "mtr");
  const hasTallTable = (el) => [el, ...el.querySelectorAll("mtable")].some((t) => t.localName === "mtable" && rowsOfTable(t).length > 1);
  const hasRelation = (el) => [...el.querySelectorAll("mo")].some((mo) => COMPARISON_SIGNS.includes(mo.textContent.trim()));

  /** Whether a cell holds one letter and nothing else. */
  function isLoneLetter(cell) {
    let el = cell;
    while (el.children.length === 1 && (el === cell || ROW_WRAPPERS.includes(el.localName))) el = el.children[0];
    return el.localName === "mi" && Array.from(el.textContent.trim()).length === 1;
  }

  /** One table between tall signs as the pieces to send, or null when it is not covered. */
  function tallTableOf(open, table, close, rules) {
    const sign = rules.signs[open];
    if (!sign || (close !== sign.close && !(close === "" && rules.alone.includes(open)))) return null;
    if (table.querySelector("mtable, mlabeledtr")) return null;
    const drawn = (name) => (table.getAttribute(name) || "").split(/\s+/).some((v) => v && v !== "none");
    if (DRAWN_ACROSS.some(drawn)) return null;

    const cellRows = rowsOfTable(table).map((tr) => [...tr.children].filter((c) => c.localName === "mtd"));
    const isEmpty = (c) => [...c.children].every(isBlankElement) && c.textContent.trim() === "";
    const columns = Math.max(...cellRows.map((cells) => cells.length));
    const aligned = table.getAttribute("displaystyle") === "true" && /^right left/.test(table.getAttribute("columnalign") || "");
    const pieces = { openCells: sign.openCells, closeCells: close ? sign.closeCells : "" };
    const whole = (cells) => mathmlOf(cells.map((c) => c.innerHTML).join(""));

    // A system of equations: cut as BR-10 cuts a row, so its comparison signs can be lined up.
    if (aligned) {
      if (drawn("columnlines")) return null;
      const rows = [];
      for (const cells of cellRows) {
        const empty = cells.map(isEmpty);
        if (empty.every(Boolean)) continue;
        if (cells.length > 2) return null;
        if (cells.some((c, i) => i > 0 && !empty[i] && !empty[i - 1] && wordsMeet(cells[i - 1], c))) return null;
        const bothSides = cells.length === 2 && !empty[0] && !empty[1];
        rows.push({ whole: whole(cells), right: bothSides ? mathmlOf(cells[1].innerHTML) : null });
      }
      return rows.length > 1 ? { ...pieces, kind: TALL_KINDS.ALIGNED, rows } : null;
    }

    if (cellRows.some((cells) => cells.length !== columns || cells.some(isEmpty))) return null;
    const oneColumnOfEquations = columns === 1 && hasRelation(table);
    const kind = !close || oneColumnOfEquations ? TALL_KINDS.CASES : TALL_KINDS.MATRIX;
    // MathML repeats the last value of a column-lines list for the columns it does not name.
    const named = (table.getAttribute("columnlines") || "").split(/\s+/).filter(Boolean);
    const linesDown = Array.from({ length: columns }, (_, c) => c > 0 && named.length > 0 && named[Math.min(c, named.length) - 1] !== "none");
    if (linesDown.some(Boolean) && (!rules.lineDown || kind !== TALL_KINDS.MATRIX)) return null;
    const rows = cellRows.map((cells) => ({
      cells: cells.map((c) => mathmlOf(c.innerHTML)),
      letters: cells.map(isLoneLetter),
    }));
    return { ...pieces, kind, linesDown, rows };
  }

  /** A stretch of the expression that stands outside the tall signs. */
  function outsideRun(elements) {
    const leaves = elements.flatMap((el) => (el.children.length ? [...el.querySelectorAll("*")].filter((e) => !e.children.length) : [el]));
    const inked = leaves.filter((e) => e.localName !== "mspace" && e.textContent.trim() !== "");
    const soleMark = inked.length === 1 && inked[0].localName === "mo" ? inked[0].textContent.trim() : null;
    return { run: mathmlOf(elements.map((el) => el.outerHTML).join("")), spaceOnly: !inked.length, soleMark };
  }

  /**
   * An expression as runs and tall tables, left to right, or null: no tall table, rows inside another sign, or a table
   * that is not covered. `numbered` steps into the one-cell table MathJax puts round a numbered equation.
   */
  function tallOfMathml(mathml, numbered, rules) {
    const math = new DOMParser().parseFromString(mathml, "text/html").querySelector("math");
    if (!math || math.querySelector("mlabeledtr")) return null;
    let root = math;
    const wrapper = numbered ? loneTable(math) : null;
    if (wrapper) {
      const rows = rowsOfTable(wrapper);
      const cells = rows.length === 1 ? [...rows[0].children] : [];
      if (cells.length === 1) root = cells[0];
    }

    const segments = [];
    let run = [];
    let covered = true;
    let tables = 0;
    const flush = () => { if (run.length) segments.push(outsideRun(run)); run = []; };
    const walk = (parent) => {
      for (const el of parent.children) {
        const fence = fencedTable(el);
        // One row has no tall sign in print, so it stays part of the run round it.
        if (fence && rowsOfTable(fence.table).length > 1) {
          flush();
          const table = tallTableOf(el.children[0].textContent, fence.table, el.children[2].textContent, rules);
          if (!table) covered = false;
          else { segments.push({ table }); tables += 1; }
        } else if (!fence && ROW_WRAPPERS.includes(el.localName) && el.querySelector("mtable")) walk(el);
        else {
          if (hasTallTable(el)) covered = false; // under a brace, in a fraction, a power or a limit, or with no signs
          run.push(el);
        }
      }
    };
    walk(root);
    flush();
    return covered && tables ? segments : null;
  }

  /**
   * An equation number as maths. Inside the Nemeth switches a number may not be written in UEB (BANA Nemeth 2022, 4.3),
   * so a Nemeth arrangement asks the maths call for it.
   */
  function numberMathml(number) {
    const tokens = number.match(/\d+(?:\.\d+)?|\p{L}|\S/gu) || [];
    const tag = (t) => (/^\d/.test(t) ? "mn" : /^\p{L}/u.test(t) ? "mi" : "mo");
    const escaped = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    return mathmlOf(tokens.map((t) => `<${tag(t)}>${escaped(t)}</${tag(t)}>`).join(""));
  }

  // One store for each maths code: the signs and what is covered differ between them.
  const tallNodes = Object.freeze({ [MATH_CODES.UEB]: new WeakMap(), [MATH_CODES.NEMETH]: new WeakMap() });
  /** The tall arrangement of one set-apart maths node, worked out once. */
  function tallOf(node, code) {
    if (!maySetApart(node, code) || rowsOf(node, code)) return null;
    const store = tallNodes[code];
    if (!store.has(node)) {
      let found = null;
      try {
        const prepared = preparedOf(node, code);
        const rules = TALL_RULES[code];
        if (!prepared.rows) found = tallOfMathml(prepared.send, false, rules);
        else if (prepared.rows.length === 1) found = tallOfMathml(prepared.rows[0].send, true, rules);
        if (found) {
          const number = prepared.rows ? prepared.rows[0].number || "" : "";
          found = { segments: found, number, numberMathml: number && code === MATH_CODES.NEMETH ? numberMathml(number) : "" };
        }
      } catch (e) {
        logDebug("A matrix could not be cut, so the equation is sent whole", String((e && e.message) || e).slice(0, 200));
        found = null;
      }
      store.set(node, found);
    }
    return store.get(node);
  }

  // ---- BR-16: a table with no brackets, and a sentence broken round rows ----

  // Anything that makes a table's entries technical. A table of words, letters and numbers alone belongs in UEB
  // (BANA Nemeth 2022, 4.8), which this path does not write, so it is left as it is.
  const TECHNICAL_ENTRY = "mo, mfrac, msup, msub, msubsup, msqrt, mroot, mover, munder, munderover";

  /**
   * The entries of an expression that is one table with no brackets, as MathML, or null when not covered: an empty
   * entry, a table inside it, a drawn line, one row or column, or nothing technical in it.
   */
  function tableOfMathml(mathml) {
    const math = new DOMParser().parseFromString(mathml, "text/html").querySelector("math");
    if (!math || math.querySelector("mlabeledtr")) return null;
    const table = loneTable(math);
    // A table set in display style is rows of equations, which are cut by rowsOfMathml.
    if (!table || table.getAttribute("displaystyle") === "true" || table.querySelector("mtable")) return null;
    const drawn = (name) => (table.getAttribute(name) || "").split(/\s+/).some((v) => v && v !== "none");
    if (["frame", "columnlines", "rowlines"].some(drawn)) return null;

    const rows = rowsOfTable(table).map((tr) => [...tr.children].filter((c) => c.localName === "mtd"));
    const columns = Math.max(0, ...rows.map((cells) => cells.length));
    const isEmpty = (c) => [...c.children].every(isBlankElement) && c.textContent.trim() === "";
    if (rows.length < 2 || columns < 2) return null;
    if (rows.some((cells) => cells.length !== columns || cells.some(isEmpty))) return null;
    if (!table.querySelector(TECHNICAL_ENTRY)) return null;
    return {
      entries: rows.map((cells) => cells.map((c) => mathmlOf(c.innerHTML))),
      // Whether each row's last entry is words alone, which may be run over at a space.
      words: rows.map((cells) => inkedOf(cells[columns - 1]).every((e) => e.localName === "mtext")),
    };
  }

  const tableNodes = new WeakMap();
  /** The table of one maths node, worked out once. Nemeth only. */
  function tableOf(node, code) {
    if (code !== MATH_CODES.NEMETH || !maySetApart(node, code) || preparedOf(node, code).rows) return null;
    if (rowsOf(node, code) || tallOf(node, code)) return null;
    if (!tableNodes.has(node)) {
      let table = null;
      try {
        table = tableOfMathml(preparedOf(node, code).send);
      } catch (e) {
        logDebug("A table could not be cut, so the equation is sent whole", String((e && e.message) || e).slice(0, 200));
      }
      tableNodes.set(node, table);
    }
    return tableNodes.get(node);
  }

  /**
   * BANA Braille Formats 2016, 11.2.5 and 11.6.1: the first column starts in cell 1, two blank cells between columns,
   * entries start at the left of their column, and guide dots lead from a short entry (one blank, then two dots or
   * more). A last entry of words that does not fit runs over once, two cells in from its column (11.6.1.a). Nemeth
   * 2022, 4.8, puts a switch sign each side of the whole table. Null when an entry cannot be written or does not fit.
   */
  function tableLines(table, answer, cellsPerLine) {
    const entries = table.entries.map((row) => row.map((mathml) => answer(mathml)));
    if (entries.some((row) => row.includes(null))) return null;
    const bare = entries.map((row) => row.map((entry) => entry.replace(OUTER_BLANKS, "")));
    const widths = bare[0].slice(0, -1).map((_, c) => widestOf(bare.map((row) => row[c])));
    const fill = (pad) => (pad < GUIDE_DOTS_FROM ? blanks(pad) : BLANK + GUIDE_DOT.repeat(pad - 1)) + blanks(COLUMN_GAP);
    const start = widths.reduce((sum, width) => sum + width + COLUMN_GAP, 0); // where the last column starts
    const room = cellsPerLine - start;
    const line = (indent, text) => ({ indent, text, runover: null });

    const lines = [];
    for (let r = 0; r < bare.length; r++) {
      const head = widths.map((width, c) => bare[r][c] + fill(width - bare[r][c].length)).join("");
      const last = bare[r][widths.length];
      if (last.length <= room) { lines.push(line(0, head + last)); continue; }
      const cut = table.words[r] ? last.lastIndexOf(BLANK, room) : -1;
      const rest = last.slice(cut + 1);
      if (cut < 1 || rest.length > room - RUNOVER_STEP) return null;
      lines.push(line(0, head + last.slice(0, cut)), line(start + RUNOVER_STEP, rest));
    }
    return { spatial: true, lines };
  }

  /** The mark of print punctuation that stands straight after maths, or "". */
  function markAfter(next) {
    const found = next && next.type === "text" ? MARK_STRAIGHT_AFTER.exec(next.text) : null;
    return found ? found[0] : "";
  }

  const markedNodes = new WeakMap();
  /**
   * The maths node with that mark inside it, where the mark stands when the maths is on its own: at the end of the last
   * entry of a table or of rows with no tall sign, otherwise after everything.
   */
  function markedNode(node, mark) {
    if (!markedNodes.has(node)) markedNodes.set(node, new Map());
    const made = markedNodes.get(node);
    if (!made.has(mark)) {
      const math = new DOMParser().parseFromString(node.mathml, "text/html").querySelector("math");
      const table = math ? loneTable(math) : null;
      const lastCell = table ? rowsOfTable(table).flatMap((tr) => [...tr.children]).filter((c) => c.textContent.trim() !== "").pop() : null;
      const holder = lastCell || math;
      if (holder) holder.insertAdjacentHTML("beforeend", `<mo>${mark}</mo>`);
      made.set(mark, math ? { ...node, mathml: mathmlOf(math.innerHTML) } : node);
    }
    return made.get(mark);
  }

  /**
   * Maths inside a sentence that is set apart: only in Nemeth, only when it cannot be written where it stands, and only
   * when its rows can be set out. Returns { arrangement, taken } (the characters of punctuation it took), or null.
   */
  function breakOut(node, next, ctx) {
    if (node.display || ctx.code !== MATH_CODES.NEMETH || !node.mathml) return null;
    if (usable(ctx.cache.math.get(mathKey(ctx.code, preparedOf(node, ctx.code).send)))) return null;
    const mark = markAfter(next);
    const arrangement = layRows(mark ? markedNode(node, mark) : node, ctx, { inSentence: true });
    return arrangement ? { arrangement, taken: mark.length } : null;
  }

  /** Every piece of one set-apart maths node that a layout may ask the engine for. */
  function piecesOf(node, code) {
    const out = [];
    for (const row of rowsOf(node, code) || []) out.push(row.whole, row.right);
    for (const row of tableOf(node, code)?.entries || []) out.push(...row);
    const tall = tallOf(node, code);
    if (tall) out.push(tall.numberMathml);
    for (const segment of tall?.segments || []) {
      if (segment.run) out.push(segment.run);
      else for (const row of segment.table.rows) out.push(...(row.cells || [row.whole, row.right]));
    }
    return out.filter(Boolean);
  }

  /** A row's two sides, cut out of the row's own answer because a side asked for alone can come back differently. */
  function sidesOf(row, answer) {
    const whole = answer(row.whole);
    if (whole === null) return null;
    const right = row.right ? answer(row.right) : null;
    const cut = right !== null && whole.endsWith(BLANK + right);
    return { whole, left: cut ? whole.slice(0, whole.length - right.length - 1) : null, right: cut ? right : null };
  }

  const padEnd = (text, width) => text + blanks(width - text.length);
  const padStart = (text, width) => blanks(width - text.length) + text;
  const widestOf = (texts) => Math.max(...texts.map(lenOf));

  /** 25.10: the first number after a brace's left sign has no number sign. */
  function withoutNumberSign(text) {
    if (text.startsWith(NUMERIC_INDICATOR)) return text.slice(1);
    return text.startsWith(MINUS_NEMETH + NUMERIC_INDICATOR) ? MINUS_NEMETH + text.slice(2) : text;
  }

  /** The lines of one table between its tall signs, or null when a piece cannot be written. */
  function tallBlock(table, answer, rules) {
    const opening = rules.dropsNumberSign ? withoutNumberSign : (text) => text;
    let texts;
    if (table.kind === TALL_KINDS.ALIGNED) {
      const sides = table.rows.map((row) => sidesOf(row, answer));
      if (sides.includes(null)) return null;
      const lined = sides.every((s) => s.left !== null);
      const lefts = lined ? sides.map((s) => opening(s.left)) : [];
      const width = lined ? widestOf(lefts) : 0;
      texts = sides.map((s, i) => (lined ? padStart(lefts[i], width) + BLANK + s.right : opening(s.whole)));
    } else {
      const entry = (mathml, letter) => {
        const cells = answer(mathml);
        const drop = rules.dropsLetterSign && letter && cells !== null && cells.startsWith(LETTER_SIGN_NEMETH);
        return drop ? cells.slice(1) : cells;
      };
      const cells = table.rows.map((row) => row.cells.map((mathml, c) => entry(mathml, row.letters[c])));
      if (cells.some((line) => line.includes(null))) return null;
      if (table.kind === TALL_KINDS.CASES) texts = cells.map((line) => opening(line.join(BLANK)));
      else {
        // UEB 15.2: in a column holding a minus sign, an entry without one starts two cells further right.
        const minus = rules.minusStandsOut;
        const columns = cells[0].map((_, c) => {
          const column = cells.map((line) => line[c]);
          const standsOut = !!minus && column.some((e) => e.startsWith(minus));
          const moved = column.map((e) => (!standsOut || e.startsWith(minus) ? e : blanks(minus.length) + e));
          const width = widestOf(moved);
          return moved.map((e) => padEnd(e, width));
        });
        const between = (c) => (c === 0 ? "" : table.linesDown[c] ? BLANK + rules.lineDown + BLANK : BLANK);
        texts = cells.map((_, r) => columns.map((column, c) => between(c) + column[r]).join(""));
      }
    }
    // 15.1: the signs stand directly under one another, so every line has both and shorter ones are padded.
    const width = widestOf(texts);
    return texts.map((text) => table.openCells + (table.closeCells ? padEnd(text, width) + table.closeCells : text));
  }

  /** The lines of an expression with tall signs, what stands outside them on the top line. Null when not covered. */
  function tallLines(segments, answer, startsWithRelation, endsWithRelation, rules) {
    const lines = [""];
    let previous = null; // the segment before, once placed
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      const next = segments[i + 1];
      if (segment.run) {
        if (segment.spaceOnly) {
          if (previous?.table && next?.table) { lines[0] = padEnd(lines[0], lines[0].length + rules.sideBySide); previous = { gap: true }; }
          continue;
        }
        let cells;
        if (previous?.table && PRINT_MARKS.includes(segment.soleMark)) cells = rules.markAfterRows[segment.soleMark] || null;
        else {
          cells = answer(segment.run);
          // After rows with no closing sign only a full stop can be told apart from the last row.
          if (cells !== null && previous?.table && !previous.closed) return null;
          if (cells !== null && previous?.table && startsWithRelation(cells)) cells = BLANK + cells;
        }
        if (cells === null) return null;
        if (next?.table && endsWithRelation(cells)) cells += BLANK;
        lines[0] += cells;
        previous = { run: true };
        continue;
      }
      const block = tallBlock(segment.table, answer, rules);
      if (!block) return null;
      const column = lines[0].length;
      block.forEach((text, r) => { lines[r] = padEnd(lines[r] || "", column) + text; });
      previous = { table: true, closed: !!segment.table.closeCells };
    }
    return lines.map((line) => line.replace(OUTER_END_BLANKS, ""));
  }

  /**
   * Where a tall arrangement goes: from the display cell, else from cell 1, else not at all. A number stands before
   * the top line (as BR-9 writes it); when the two do not fit, it stands alone above.
   */
  function placeTall(found, ctx, answer, startsWithRelation, inSentence) {
    const endsWithRelation = (cells) => ctx.patterns.relations.some((p) => cells.endsWith(p));
    const own = TALL_RULES[ctx.code];
    const rules = inSentence ? { ...own, markAfterRows: { ...own.markAfterRows, ...own.markInSentence } } : own;
    const texts = tallLines(found.segments, answer, startsWithRelation, endsWithRelation, rules);
    if (!texts) return null;
    let number = "";
    const numberMaths = !!found.numberMathml;
    if (found.number) {
      const r = numberMaths
        ? ctx.cache.math.get(mathKey(ctx.code, found.numberMathml))
        : ctx.cache.text.get(textKey(ctx.grade, found.number));
      if (!usable(r) || r.marks) return null;
      number = r.braille.replace(OUTER_BLANKS, "");
    }

    const base = ctx.profile.displayMaths.first - 1;
    const cells = ctx.profile.cellsPerLine;
    const indentFor = (width) => [base, 0].find((indent) => indent + width <= cells);
    const line = (indent, text, extra) => ({ indent, text, runover: null, ...extra });
    const widest = widestOf(texts);
    if (number) {
      const step = number.length + 1;
      const beside = indentFor(step + widest);
      if (beside !== undefined) {
        return { spatial: true, lines: texts.map((text, i) => (i ? line(beside + step, text) : line(beside, text, { number, numberMaths }))) };
      }
    }
    const indent = indentFor(widest);
    if (indent === undefined || (number && base + number.length > cells)) return null;
    const head = number ? [line(base, "", { number, numberMaths })] : [];
    return { spatial: true, lines: [...head, ...texts.map((text) => line(indent, text))] };
  }

  /**
   * The lines of a set of rows or of a tall arrangement, or null when not covered (the equation then comes out as it
   * did before). Each line is { indent, text, runover }: cells before it, its cells, and the cells before a run-over
   * line (null when the line must not be run over); a numbered top line also has its number's cells.
   */
  function layRows(node, ctx, { inSentence = false } = {}) {
    const found = rowsOf(node, ctx.code);
    const tall = found ? null : tallOf(node, ctx.code);
    const table = found || tall ? null : tableOf(node, ctx.code);
    if (!found && !tall && !table) return null;
    const answer = (mathml) => {
      const r = ctx.cache.math.get(mathKey(ctx.code, mathml));
      return usable(r) ? r.braille : null;
    };
    const rules = ROW_RULES[ctx.code];
    const startsWithLink = (text) => {
      const sign = rules.beforeSign ? text.replace(rules.beforeSign, "") : text;
      return ctx.patterns.relations.some((p) => sign.startsWith(p));
    };

    if (tall) return placeTall(tall, ctx, answer, startsWithLink, inSentence);
    if (table) return tableLines(table, answer, ctx.profile.cellsPerLine);

    const rows = [];
    for (const row of found) {
      const sides = sidesOf(row, answer);
      if (!sides) return null;
      rows.push({ ...sides, emptyLeft: row.emptyLeft });
    }

    const d = ctx.profile.displayMaths;
    const base = d.first - 1;
    const later = rows.slice(1);

    // One equation carried on: every later row starts with a comparison sign under the first one.
    if (later.every((row) => row.emptyLeft && startsWithLink(row.whole))) {
      const line = (text, step) => ({ indent: base + step, text, runover: base + rules.carriedRunover });
      const [first] = rows;
      let lines;
      if (startsWithLink(first.whole)) lines = [line(first.whole, rules.linkIndent)];
      else if (first.left !== null && startsWithLink(first.right)) lines = [line(first.left, 0), line(first.right, rules.linkIndent)];
      else lines = [line(first.whole, 0)];
      return { spatial: false, lines: [...lines, ...later.map((row) => line(row.whole, rules.linkIndent))] };
    }

    // Separate equations, one a row. Print's lining-up is kept when every row has both sides and it fits.
    const own = () => ({ spatial: rules.spatial, lines: rows.map((row) => ({ indent: base, text: row.whole, runover: d.runover - 1 })) });
    if (!rows.every((row) => row.left !== null && startsWithLink(row.right))) return own();

    const width = Math.max(...rows.map((row) => row.left.length));
    const texts = rows.map((row) => blanks(width - row.left.length) + row.left + BLANK + row.right);
    const widest = Math.max(...texts.map(lenOf));
    const aligned = (indent) => ({ spatial: rules.spatial, lines: texts.map((text) => ({ indent, text, runover: null })) });
    if (base + widest <= ctx.profile.cellsPerLine) return aligned(base);
    if (rules.wideLinedUp === "unalign") return own();
    return widest <= ctx.profile.cellsPerLine ? aligned(0) : null;
  }

  // ============================================================================
  // COLLECT + TRANSLATE
  // ============================================================================

  function collectInlines(inlines, texts, maths, code, depthSafe) {
    const addText = (text, emphasis) => {
      const core = text.trim();
      if (text === NEWLINE_TEXT || !core) return;
      const forms = formsOf(emphasis).forms;
      const signature = formSignature(forms);
      texts.set(runKey(core, signature), { text: core, forms, signature });
    };
    for (let i = 0; i < inlines.length; i++) {
      const n = inlines[i];
      if (n.type === "text") addText(n.text, n.emphasis);
      else if (n.type === "math") {
        if (!n.mathml) continue;
        const prepared = preparedOf(n, code);
        // BR-10, BR-14: the pieces of a set of rows or of a tall arrangement ride in the same maths call.
        piecesOf(n, code).forEach((piece) => maths.add(piece));
        // BR-16: maths in a sentence may take the mark after it, so both forms of each are asked for now.
        const mark = !n.display && code === MATH_CODES.NEMETH ? markAfter(inlines[i + 1]) : "";
        if (mark) {
          piecesOf(markedNode(n, mark), code).forEach((piece) => maths.add(piece));
          addText(inlines[i + 1].text.slice(mark.length), inlines[i + 1].emphasis);
        }
        if (!prepared.rows) {
          maths.add(prepared.send);
          continue;
        }
        maths.add(prepared.today);
        for (const row of prepared.rows) {
          maths.add(row.send);
          // An equation number is text, so it rides in the text call.
          if (row.number) texts.set(runKey(row.number, ""), { text: row.number, forms: [], signature: "" });
        }
      } else if (n.type === "sub" || n.type === "sup") {
        const ml = subSupMathml(n);
        if (ml) maths.add(ml);
        else collectInlines(n.inlines || [], texts, maths, code, depthSafe);
      } else if (n.inlines) collectInlines(n.inlines, texts, maths, code, depthSafe);
    }
  }

  function collectPlan(plan, texts, maths, code) {
    for (const b of plan) {
      if (b.inlines) collectInlines(b.inlines, texts, maths, code);
      if (b.kind === "list") {
        for (const item of b.items) {
          collectInlines([item.marker], texts, maths, code);
          collectPlan(item.blocks, texts, maths, code);
        }
      }
      if (b.kind === "table") b.rows.forEach((row) => collectInlines(row, texts, maths, code));
    }
  }

  const caches = new WeakMap();
  const cacheFor = (tree) => {
    if (!caches.has(tree)) caches.set(tree, { text: new Map(), math: new Map() });
    return caches.get(tree);
  };

  /** A run with emphasis goes to the engine as { text, runs } covering the whole run; plain text goes as a string. */
  const textItem = (text, forms) => (forms.length ? { text, runs: [{ start: 0, end: Array.from(text).length, forms }] } : text);

  /**
   * BR-6: a run whose answer holds an eight-dot cell is translated again in pieces, so that only the word holding the
   * character with no sign is marked. Each of its words is tried alone to find that word; the words between are then
   * translated together. Only such runs are sent again. The new answer says how many `marks` it holds and how many
   * pieces were `translated`.
   */
  async function markUnknownWords(engine, cache, runs, grade) {
    const keyOf = (run) => textKey(grade, run.text, run.signature);
    const translate = (items) => engine.translateText(items, { table: GRADES[grade] });
    const toCut = runs
      .filter((run) => {
        const answer = cache.text.get(keyOf(run));
        return !!answer && answer.ok === true && EIGHT_DOT_CELL.test(answer.braille);
      })
      .map((run) => ({ run, words: [...run.text.matchAll(/\S+/g)] }));
    if (!toCut.length) return;

    const alone = await translate(toCut.flatMap(({ run, words }) => words.map((w) => textItem(w[0], run.forms))));
    let next = 0;
    for (const cut of toCut) {
      // A piece is either a mark (null) or the stretch of the run from one good word to the last good word after it.
      cut.pieces = [];
      let stretch = null;
      for (const word of cut.words) {
        const end = word.index + word[0].length;
        if (!usable(alone[next++])) { cut.pieces.push(null); stretch = null; }
        else if (stretch) stretch.end = end;
        else cut.pieces.push((stretch = { start: word.index, end }));
      }
    }
    // A run where no single word fails is left as it is, and so is marked whole.
    const found = toCut.filter((cut) => cut.pieces.includes(null));
    const good = found.flatMap(({ run, pieces }) =>
      pieces.filter(Boolean).map((p) => textItem(run.text.slice(p.start, p.end), run.forms))
    );
    const answers = good.length ? await translate(good) : [];
    let at = 0;
    for (const { run, pieces } of found) {
      let marks = 0;
      const cells = pieces.map((piece) => {
        const answer = piece ? answers[at++] : null;
        if (usable(answer)) return answer.braille;
        marks += 1;
        return FAILED_CELLS;
      });
      cache.text.set(keyOf(run), { ok: true, braille: cells.join(BLANK), marks, translated: cells.length - marks });
    }
  }

  /** Translate whatever the cache lacks: one call for the text, one for the maths. */
  async function translateMissing(engine, cache, texts, maths, grade, code, stats) {
    const missingText = [...texts.values()].filter((run) => !cache.text.has(textKey(grade, run.text, run.signature)));
    const missingMath = [...maths].filter((s) => !cache.math.has(mathKey(code, s)));
    if (missingText.length) {
      const items = missingText.map((run) => textItem(run.text, run.forms));
      const res = await engine.translateText(items, { table: GRADES[grade] });
      missingText.forEach((run, i) => cache.text.set(textKey(grade, run.text, run.signature), res[i]));
      await markUnknownWords(engine, cache, missingText, grade);
      stats.textCalls += 1;
      stats.textTranslated += missingText.length;
    }
    if (missingMath.length) {
      const res = await engine.translateMath(missingMath, { code });
      missingMath.forEach((s, i) => cache.math.set(mathKey(code, s), res[i]));
      stats.mathCalls += 1;
      stats.mathTranslated += missingMath.length;
    }
  }

  /** The relation and operation sign patterns the engine itself produces, read from cached calibration results. */
  function signPatterns(cache, code) {
    const relations = [];
    const operations = [];
    for (const sign of RELATION_SIGNS) {
      const r = cache.math.get(mathKey(code, calibrationMathml(sign)));
      if (!r || !r.ok) continue;
      const mid = r.braille.split(BLANK)[1];
      if (mid) relations.push(mid);
    }
    for (const sign of OPERATION_SIGNS) {
      const r = cache.math.get(mathKey(code, calibrationMathml(sign)));
      if (!r || !r.ok || !r.braille.startsWith(CAL_FIRST_CELL)) continue;
      const tail = CAL_LAST_CELLS.find((c) => r.braille.endsWith(c));
      if (!tail) continue;
      const mid = r.braille.slice(1, r.braille.length - tail.length);
      if (mid && !mid.includes(BLANK)) operations.push(mid);
    }
    const byLength = (a, b) => b.length - a.length;
    const arrows = BREAK_ONLY_SIGNS.map((sign) => cache.math.get(mathKey(code, calibrationMathml(sign))))
      .map((r) => (r && r.ok ? r.braille.split(BLANK)[1] : ""))
      .filter(Boolean)
      .map((sign) => sign.replace(LEADING_GRADE_1, "")); // UEB adds it beside a lone letter, not inside a real expression
    const sorted = (list) => [...new Set(list)].sort(byLength);
    return { code, relations: sorted(relations), breakRelations: sorted([...relations, ...arrows]), operations: sorted(operations) };
  }

  const calibrationMathml = (sign) => mathmlOf(`<mi>a</mi><mo>${sign}</mo><mi>b</mi>`);

  // ============================================================================
  // TOKENS AND WORDS
  // ============================================================================

  /** Counts the symbols the engine wrote as code numbers in an answer that is going on the page. */
  function countSpelled(braille, ctx) {
    const found = (braille.match(SPELLED_SYMBOL[ctx.code]) || []).length;
    if (!found) return;
    ctx.stats.spelledSymbols += found;
    ctx.warnings.push(WARNING_SPELLED);
  }

  /** A numbered equation's rows as [{ braille, number }], or null when any row or number cannot be converted. */
  function numberedRows(prepared, ctx) {
    const rows = [];
    for (const row of prepared.rows) {
      const maths = ctx.cache.math.get(mathKey(ctx.code, row.send));
      if (!usable(maths)) return null;
      let number = "";
      if (row.number) {
        const text = ctx.cache.text.get(textKey(ctx.grade, row.number));
        if (!usable(text) || text.marks) return null;
        number = text.braille;
      }
      if (number || maths.braille) rows.push({ braille: maths.braille, number });
    }
    return rows;
  }

  /**
   * BR-11: one expression in a sentence with its two switch signs. A blank follows the opening sign and comes before
   * the closing one; text that follows the maths with no space in the source joins the closing sign.
   */
  function pushSwitched(tokens, braille, ctx, state) {
    const before = tokens[tokens.length - 1];
    const joined = !state.pendingSpace && !!before && before.kind === "text" && before.opensBracket;
    tokens.push({ kind: "switch", braille: SWITCH.open, opens: true, spaceBefore: !joined });
    tokens.push({ kind: "math", braille, spaceBefore: true });
    tokens.push({ kind: "switch", braille: SWITCH.close, spaceBefore: true });
    state.pendingSpace = false;
    ctx.stats.nemethSwitches += 1;
  }

  /**
   * Walk an inline list into tokens: { braille, spaceBefore, kind } with kind text | math | switch | raw | display |
   * break. Failed entries become FAILED_CELLS with a warning, never an exception.
   */
  function tokensOf(inlines, ctx, state) {
    const tokens = [];
    let taken = 0; // BR-16: punctuation the maths before took from the next text
    const walk = (list) => {
      for (let at = 0; at < list.length; at++) {
        const n = list[at];
        if (n.type === "text") {
          const text = n.text.slice(taken);
          taken = 0;
          if (text === NEWLINE_TEXT) { tokens.push({ kind: "break" }); state.pendingSpace = false; continue; }
          const core = text.trim();
          const leading = /^\s/.test(text);
          const trailing = /\s$/.test(text);
          if (!core) { if (text.length) state.pendingSpace = true; continue; }
          const emphasis = formsOf(n.emphasis);
          const r = ctx.cache.text.get(textKey(ctx.grade, core, formSignature(emphasis.forms)));
          const braille = usable(r) ? r.braille : FAILED_CELLS;
          const marks = usable(r) ? r.marks || 0 : 1;
          if (marks) { ctx.stats.failedText += marks; ctx.warnings.push("Some text could not be converted to braille and is marked with full cells."); }
          if (usable(r) && r.translated !== 0 && emphasis.forms.length) ctx.stats.emphasisCarried += 1;
          if (emphasis.dropped) { ctx.stats.emphasisDropped += 1; ctx.warnings.push(WARNING_EMPHASIS); }
          tokens.push({ kind: "text", braille, spaceBefore: leading || state.pendingSpace, opensBracket: OPENS_BEFORE_MATHS.test(n.text) });
          state.pendingSpace = trailing;
        } else if (n.type === "raw") {
          tokens.push({ kind: "raw", braille: n.braille, spaceBefore: n.spaceBefore === true || state.pendingSpace });
          state.pendingSpace = n.spaceAfter === true;
        } else if (n.type === "math" || n.type === "sub" || n.type === "sup") {
          let ml = n.type === "math" ? n.mathml : subSupMathml(n);
          if (n.type === "math" && ml) {
            const prepared = preparedOf(n, ctx.code);
            // BR-14: a numbered matrix is an arrangement too, so the arrangement is tried before the numbered line.
            // BR-16: maths in a sentence breaks it, but not in a heading, whose set-apart lines follow its words.
            const broken = n.display || state.inHeading ? null : breakOut(n, list[at + 1], ctx);
            if (broken) taken = broken.taken;
            const arrangement = n.display ? layRows(n, ctx) : broken && broken.arrangement;
            const rows = !arrangement && prepared.rows ? numberedRows(prepared, ctx) : null;
            if (rows) {
              rows.forEach((row) => countSpelled(row.braille, ctx));
              tokens.push({ kind: "display", rows });
              ctx.stats.mathDisplay += 1;
              state.pendingSpace = false;
              continue;
            }
            if (arrangement) {
              arrangement.lines.forEach((line) => countSpelled(line.text, ctx));
              tokens.push({ kind: "display", arrangement });
              if (n.display) ctx.stats.mathDisplay += 1;
              else ctx.stats.mathInline += 1;
              ctx.stats.mathRows += 1;
              ctx.warnings.push(WARNING_ROWS);
              state.pendingSpace = false;
              continue;
            }
            ml = prepared.rows ? prepared.today : prepared.send;
          }
          if (!ml) {
            if (n.type === "math") { ctx.stats.failedMath += 1; ctx.warnings.push("Some maths could not be converted to braille and is marked with full cells."); tokens.push({ kind: "math", braille: FAILED_CELLS, spaceBefore: state.pendingSpace }); state.pendingSpace = false; }
            else walk(n.inlines || []);
            continue;
          }
          const r = ctx.cache.math.get(mathKey(ctx.code, ml));
          let braille = FAILED_CELLS;
          if (usable(r)) {
            braille = n.type === "math" ? r.braille : r.braille.replace(/^⠀+/, "");
            countSpelled(braille, ctx);
          }
          else { ctx.stats.failedMath += 1; ctx.warnings.push("Some maths could not be converted to braille and is marked with full cells."); }
          // BR-11: only maths the engine could write is Nemeth. Three full cells take no signs, nor does ordinary
          // text's own sub or sup.
          const switched = n.type === "math" && ctx.code === MATH_CODES.NEMETH && usable(r) && braille.replace(OUTER_BLANKS, "") !== "";
          if (n.type === "math" && n.display) { tokens.push({ kind: "display", braille, switched }); ctx.stats.mathDisplay += 1; state.pendingSpace = false; }
          else if (switched) {
            pushSwitched(tokens, braille.replace(OUTER_BLANKS, ""), ctx, state);
            ctx.stats.mathInline += 1;
          } else {
            tokens.push({ kind: "math", braille, spaceBefore: state.pendingSpace });
            state.pendingSpace = false;
            if (n.type === "math") ctx.stats.mathInline += 1;
            else ctx.stats.subSup += 1;
          }
        } else if (n.inlines) walk(n.inlines);
      }
    };
    walk(inlines);
    return tokens;
  }

  /** Group tokens into words. A token with no space before joins the word before it. Maths stays whole. */
  function wordsOf(tokens) {
    const words = [];
    let current = null;
    let opening = null; // the word holding the last opening switch sign, until its closing sign is met
    const startWord = () => { current = { text: "", mask: "", mathy: false }; words.push(current); };
    for (const t of tokens) {
      if (t.kind === "break" || t.kind === "display") continue;
      if (!current || t.spaceBefore) startWord();
      if (t.kind === "switch") {
        current.text += t.braille;
        current.mask += MASK.SWITCH.repeat(t.braille.length);
        // unitLast marks a word that opens a unit (sign, maths, sign) and names the word that ends it.
        if (t.opens) opening = current;
        else if (opening) { opening.unitLast = current; opening = null; }
        continue;
      }
      if (t.kind === "math") { current.text += t.braille; current.mask += MASK.MATHS.repeat(t.braille.length); current.mathy = true; continue; }
      const cellMask = t.kind === "raw" ? MASK.RAW : MASK.TEXT;
      const pieces = t.braille.split(BLANK);
      pieces.forEach((piece, i) => {
        if (i > 0) startWord();
        current.text += piece;
        current.mask += cellMask.repeat(piece.length);
      });
    }
    return words.filter((w) => w.text.length);
  }

  /** Split a token list into runs separated by display maths and hard breaks: [{ words, display?, hardBreak? }]. */
  function segmentsOf(tokens) {
    const segs = [];
    let run = [];
    const flush = () => { if (run.length) segs.push({ words: wordsOf(run) }); run = []; };
    for (const t of tokens) {
      if (t.kind === "display") { flush(); segs.push({ display: t }); }
      else if (t.kind === "break") { flush(); segs.push({ hardBreak: true }); }
      else run.push(t);
    }
    flush();
    return segs;
  }

  // ============================================================================
  // MATHS BREAKS
  // ============================================================================

  // BR-12: where a long expression may be divided. The order is BANA Nemeth 2022, 26.2 a to e, and BANA's 2026 UEB
  // guidance (after GTM 1.4.2): before a comparison sign; before an operation sign; before a whole unit (a fraction or a
  // bracketed group, then a fraction line); after a closing indicator; between items inside brackets. A cut never falls
  // inside a sign, never leaves a comparison sign alone, and never moves a closing bracket on to the next line.

  const cellSet = (s) => new Set(s);
  /**
   * prefix: cells that govern the cell after them. holds: cells a line may not end on. level: a change of level, never
   * parted from its item. open and close: bracket, fraction and radical ends, for depth.
   */
  const CUT_CELLS = Object.freeze({
    UEB: {
      prefix: cellSet("⠈⠘⠸⠐⠨⠰⠠⠼"), holds: cellSet("⠔⠢⠌⠷⠣⠩"), level: cellSet("⠔⠢"),
      open: cellSet("⠣⠷⠩"), close: cellSet("⠜⠾⠬"), comma: "⠂", digits: cellSet("⠚⠁⠃⠉⠙⠑⠋⠛⠓⠊"), point: "⠲",
      numberEnd: "⠐", numberStart: "",
    },
    Nemeth: {
      prefix: cellSet("⠐⠨⠈⠸⠠⠰⠘⠫"), holds: cellSet("⠹⠷⠜⠌⠘⠰"), level: cellSet("⠘⠰"),
      open: cellSet("⠷⠹⠜"), close: cellSet("⠾⠻"), comma: "⠠", digits: cellSet("⠴⠂⠆⠒⠲⠢⠖⠶⠦⠔"), point: "⠨",
      numberEnd: "⠤", numberStart: NUMERIC_INDICATOR,
    },
  });
  const FRACTION_LINE = "⠌";
  const TERMINATION_NEMETH = "⠻";
  const RADICAL_NEMETH = "⠜";
  const MODIFIER_NEMETH = /[⠩⠣]/; // directly under, directly over
  const OFF_BASELINE = 10;
  const FRACTION_CLOSE_NEMETH = "⠼"; // the same cell as the numeric indicator; a digit after it tells them apart
  const BASELINE_NEMETH = "⠐";
  const LETTER_CELLS = cellSet("⠁⠃⠉⠙⠑⠋⠛⠓⠊⠚⠅⠇⠍⠝⠕⠏⠟⠗⠎⠞⠥⠧⠺⠭⠽⠵");
  const LEVELS = Object.freeze({ COMPARISON: 0, OPERATION: 1, UNIT: 2, FRACTION_LINE: 3, AFTER_CLOSE: 4, INSIDE: 5 });
  const WARNING_POINT = "An expression was split before an operation sign with no space; a braille reader should check it.";
  const WARNING_UNIT = "An expression was split at a bracket, fraction or comma; a braille reader should check it.";
  const WARNING_LIMIT = "An expression had to be cut at the end of the line; a braille reader should check it.";

  /** Everything about each position of one expression that does not depend on the line width. */
  function readExpression(text, patterns) {
    const set = CUT_CELLS[patterns.code];
    const nemeth = patterns.code === MATH_CODES.NEMETH;
    const n = text.length;
    const isDigit = (i) => set.digits.has(text[i]);
    const closesFraction = (i) => nemeth && text[i] === FRACTION_CLOSE_NEMETH && !isDigit(i + 1) && text[i + 1] !== set.point;
    // UEB "<" and ">" end in the group cells but follow dot 4, and open or close nothing.
    const comparisonCell = (i) => !nemeth && text[i - 1] === "⠈";
    const opens = (i) => set.open.has(text[i]) && !comparisonCell(i);
    const closes = (i) => (set.close.has(text[i]) && !comparisonCell(i)) || closesFraction(i);
    /** The first cell from i that is not a prefix: what a sign starting at i turns out to be. */
    const rootOf = (i) => {
      let j = i;
      while (j < n - 1 && !closes(j) && !opens(j) && (set.prefix.has(text[j]) || (text[j] === NUMERIC_INDICATOR && !closesFraction(j)))) j += 1;
      return j;
    };

    const depth = new Array(n + 1).fill(0);
    let radicals = 0;
    for (let i = 0; i < n; i++) {
      // Nemeth's termination indicator ends a radical or a modified expression. Only the first closes a level here.
      const ends = closes(i) && !(nemeth && text[i] === TERMINATION_NEMETH && !radicals);
      if (nemeth && text[i] === RADICAL_NEMETH) radicals += 1;
      else if (ends && text[i] === TERMINATION_NEMETH) radicals -= 1;
      depth[i + 1] = Math.max(0, depth[i] + (opens(i) ? 1 : ends ? -1 : 0));
    }
    if (nemeth) markModified(text, depth);
    // Nemeth writes a superscript or subscript level once: it lasts until the baseline indicator or a space.
    const raised = new Array(n + 1).fill(false);
    for (let i = 0, off = false; i < n; i++) {
      if (text[i] === BLANK || text[i] === BASELINE_NEMETH) off = false;
      raised[i] = nemeth && off;
      if (set.level.has(text[i])) off = true;
    }

    // Digits of one number. UEB digits are letters, so only those after a numeric indicator count.
    const inNumber = new Array(n).fill(false);
    let numeric = false;
    for (let i = 0; i < n; i++) {
      if (text[i] === NUMERIC_INDICATOR && !closesFraction(i)) { numeric = true; continue; }
      const separator = (text[i] === set.comma || text[i] === set.point) && isDigit(i + 1) && inNumber[i - 1];
      inNumber[i] = (nemeth ? isDigit(i) : numeric && isDigit(i)) || separator;
      if (!inNumber[i]) numeric = false;
    }

    const inside = new Array(n + 1).fill(false); // strictly inside one of the engine's own comparison or operation signs
    const signs = [...patterns.breakRelations, ...patterns.operations];
    for (const sign of signs) {
      for (let at = text.indexOf(sign); at >= 0; at = text.indexOf(sign, at + 1)) {
        for (let i = at + 1; i < at + sign.length; i++) inside[i] = true;
      }
    }

    const relationAt = (i) => patterns.breakRelations.some((p) => text.startsWith(p, i));
    const operationAt = (i) =>
      patterns.operations.some((p) => text.startsWith(p, i)) ||
      (nemeth && text[i] === BASELINE_NEMETH && patterns.operations.some((p) => text.startsWith(p, i + 1)));
    const endsWithRelation = (end) => patterns.breakRelations.some((p) => text.slice(0, end).endsWith(p));
    const endsWithOperation = (end) => patterns.operations.some((p) => text.slice(0, end).endsWith(p));
    return {
      text, set, nemeth, depth, raised, inNumber, inside, opens, closes, closesFraction, rootOf, relationAt, operationAt,
      endsWithRelation, endsWithOperation,
    };
  }

  /** A modified expression (a limit under a sum, say) runs from its indicator to its end, and is off the baseline. */
  function markModified(text, depth) {
    let from = 0;
    for (let end = text.indexOf(TERMINATION_NEMETH); end >= 0; end = text.indexOf(TERMINATION_NEMETH, end + 1)) {
      const part = text.slice(from, end);
      const mark = part.search(MODIFIER_NEMETH);
      const start = mark < 0 ? -1 : part.lastIndexOf(BASELINE_NEMETH, mark);
      if (start >= 0 && !part.includes(RADICAL_NEMETH)) for (let i = from + start + 1; i <= end; i++) depth[i] += 1;
      from = end + 1;
    }
  }

  /** True when text[start, i] holds nothing but one comparison or operation sign. */
  function signAlone(x, patterns, start, i) {
    const line = x.text.slice(start, i).replace(OUTER_BLANKS, "");
    return patterns.breakRelations.includes(line) || patterns.operations.includes(line);
  }

  /** The level of a cut at i (the line would be text[start, i]), or null when no rule allows one there. */
  function cutAt(x, patterns, start, i) {
    const { text, set, depth } = x;
    // Off the baseline counts as far inside: an exponent is divided only when nothing else will do.
    const deep = depth[i] + (x.raised[i] && text[i] !== BLANK ? OFF_BASELINE : 0);
    if (signAlone(x, patterns, start, i)) return null;
    if (text[i] === BLANK) {
      if (x.endsWithRelation(i)) return null; // the sign stays with what follows it
      if (x.closes(x.rootOf(i + 1))) return null;
      if (x.relationAt(i + 1)) return { level: deep ? LEVELS.INSIDE : LEVELS.COMPARISON, deep, skip: 1 };
      if (text[i - 1] === set.comma) return { level: LEVELS.INSIDE, deep, skip: 1 };
      // Any other space (after a function name, say) is not a sign, so it ranks with "after a closing indicator".
      const plain = x.operationAt(i + 1) ? LEVELS.OPERATION : LEVELS.AFTER_CLOSE;
      return { level: deep ? LEVELS.INSIDE : plain, deep, skip: 1 };
    }
    const before = text[i - 1];
    if (before === BLANK || x.inside[i] || set.prefix.has(before) || set.holds.has(before)) return null;
    if (before === NUMERIC_INDICATOR && !x.closesFraction(i - 1)) return null;
    if (x.endsWithOperation(i)) return null; // an operation sign goes with what follows it
    if (x.inNumber[i - 1] && x.inNumber[i]) return null;
    const root = x.rootOf(i);
    if (x.closes(root) || set.level.has(text[root])) return null;

    const found = (level) => ({ level, deep, skip: 0, point: level === LEVELS.OPERATION || (level === LEVELS.INSIDE && x.operationAt(i)) });
    if (x.operationAt(i)) return found(deep ? LEVELS.INSIDE : LEVELS.OPERATION);
    // A bracket straight after a letter is that letter's argument, as in f(x), so it counts only as an inner place.
    if (x.opens(root)) return found(deep || LETTER_CELLS.has(before) ? LEVELS.INSIDE : LEVELS.UNIT);
    if (deep && text[root] === FRACTION_LINE) return found(LEVELS.FRACTION_LINE);
    const terminated = x.nemeth ? x.closesFraction(i - 1) || before === "⠻" : before === "⠾";
    if (terminated) return found(deep ? LEVELS.INSIDE : LEVELS.AFTER_CLOSE);
    return null;
  }

  const ruleOf = (level) =>
    level === LEVELS.COMPARISON ? BREAK_RULES.RELATION : level === LEVELS.OPERATION ? BREAK_RULES.OPERATION : BREAK_RULES.UNIT;

  /** The best cut for a line starting at `start` that may end no later than `limit`. */
  function chooseCut(x, patterns, start, limit) {
    const { text, set } = x;
    let best = null;
    for (let i = start + 1; i <= limit && i < text.length; i++) {
      const c = cutAt(x, patterns, start, i);
      if (!c) continue;
      // An earlier rule wins; inside brackets the shallower place wins; then the one furthest along the line.
      if (!best || c.level < best.level || (c.level === best.level && (c.level < LEVELS.FRACTION_LINE || c.deep <= best.deep))) {
        best = { cut: i, level: c.level, deep: c.deep, skip: c.skip, point: c.point };
      }
    }
    if (best) return { cut: best.cut, skip: best.skip, rule: ruleOf(best.level), point: best.point };

    // No rule gives a place: the end of the line, still between whole signs.
    const indicates = (i) => text[i] === NUMERIC_INDICATOR && !x.closesFraction(i); // a number's indicator
    const whole = (i) =>
      !x.inside[i] && !set.prefix.has(text[i - 1]) && !indicates(i - 1) && !(x.inNumber[i - 1] && x.inNumber[i]) &&
      !signAlone(x, patterns, start, i);
    const tidy = (i) =>
      whole(i) && !set.holds.has(text[i - 1]) && !x.closes(x.rootOf(i)) && !set.level.has(text[i]) &&
      !(LETTER_CELLS.has(text[i - 1]) && LETTER_CELLS.has(text[i])) && !x.endsWithRelation(i) && !x.endsWithOperation(i);
    for (const allowed of [tidy, whole]) {
      for (let i = Math.min(limit, text.length - 1); i > start; i--) {
        if (allowed(i)) return { cut: i, skip: text[i] === BLANK ? 1 : 0, rule: BREAK_RULES.CELL_LIMIT };
      }
    }
    // Only a number longer than the line is left. Divide it after a comma if one is there, with the code's own mark.
    const end = limit - set.numberEnd.length;
    for (let i = end; i > start + 1; i--) {
      if (x.inNumber[i] && text[i - 1] === set.comma) return { cut: i, skip: 0, rule: BREAK_RULES.CELL_LIMIT, number: true };
    }
    const number = x.inNumber[end - 1] && x.inNumber[end];
    // A number that starts on this line starts on the next instead, when that leaves this line more than a sign.
    if (number) {
      for (let i = end - 1; i > start; i--) {
        if (indicates(i) && whole(i) && !x.endsWithRelation(i)) return { cut: i, skip: text[i - 1] === BLANK ? 1 : 0, rule: BREAK_RULES.CELL_LIMIT };
      }
    }
    return { cut: number ? end : limit, skip: 0, rule: BREAK_RULES.CELL_LIMIT, number };
  }

  /** The cuts for one expression. `everyLink` divides before every comparison sign, not only where a line is full. */
  function divide(x, patterns, firstAvail, runAvail, everyLink) {
    const { text, set } = x;
    const pieces = [];
    let start = 0;
    let lead = "";
    for (;;) {
      const avail = (pieces.length ? runAvail : firstAvail) - lead.length;
      let found = null;
      if (everyLink) {
        for (let i = start + 1; i <= start + avail && i < text.length && !found; i++) {
          const c = cutAt(x, patterns, start, i);
          if (c && c.level === LEVELS.COMPARISON) found = { cut: i, skip: c.skip, rule: BREAK_RULES.RELATION };
        }
      }
      if (!found) {
        if (text.length - start <= avail) break;
        found = chooseCut(x, patterns, start, start + avail);
      }
      const tail = found.number ? set.numberEnd : "";
      pieces.push({ from: start, to: found.cut, lead, tail, rule: found.rule, point: found.point });
      lead = found.number ? set.numberStart : "";
      start = found.cut + found.skip;
    }
    pieces.push({ from: start, to: text.length, lead, tail: "" });
    return pieces;
  }

  /**
   * Break a long expression into lines. The space at a break is dropped. Returns { lines, ranges, rules, added }: one
   * rule per break, and for each line how many cells were added before and after its range (a divided number only).
   */
  function breakMaths(text, firstAvail, runAvail, patterns, stats, warnings, where) {
    if (text.length <= firstAvail) return { lines: [text], ranges: [[0, text.length]], rules: [], added: [[0, 0]] };
    const x = readExpression(text, patterns);
    let pieces = divide(x, patterns, firstAvail, runAvail, false);
    // Nemeth 26.5.3: once an expression in a sentence is divided inside a link, it is divided before every link too.
    if (x.nemeth && where === "inline" && pieces.some((p) => p.rule && p.rule !== BREAK_RULES.RELATION)) {
      pieces = divide(x, patterns, firstAvail, runAvail, true);
    }
    const rules = [];
    for (const p of pieces.slice(0, -1)) {
      rules.push(p.rule);
      stats.breaks[p.rule] += 1;
      stats.breakLog.push({ where, rule: p.rule, exprCells: text.length, lineCells: p.to - p.from });
      if (p.rule === BREAK_RULES.CELL_LIMIT) warnings.push(WARNING_LIMIT);
      else if (p.rule === BREAK_RULES.UNIT) warnings.push(WARNING_UNIT);
      else if (p.point) warnings.push(WARNING_POINT);
    }
    return {
      lines: pieces.map((p) => p.lead + text.slice(p.from, p.to) + p.tail),
      ranges: pieces.map((p) => [p.from, p.to]),
      rules,
      added: pieces.map((p) => [p.lead.length, p.tail.length]),
    };
  }

  // ============================================================================
  // LAYOUT
  // ============================================================================

  /** A laid-out line: its cells, and what each cell is (see MASK). */
  const lineOf = (text, mask) => ({ text, mask });
  const indentMask = (n) => MASK.SPACE.repeat(Math.max(0, n));

  function createLayout(profile, ctx, forcedKind) {
    const entries = [];
    let pendingBlank = 0;
    const cells = profile.cellsPerLine;
    let lastKind = null;
    let currentKind = LINE_KINDS.PARAGRAPH;
    // BR-11: whose text a line is, so an opening switch sign only joins the line above when it is the same owner's.
    let scope = "top";
    let scopes = 0;
    const inScope = (name, run) => {
      const outer = scope;
      scope = name;
      try { run(); } finally { scope = outer; }
    };

    const blank = (n) => { pendingBlank = Math.max(pendingBlank, n); };
    const flushBlank = () => {
      if (entries.length) for (let i = 0; i < pendingBlank; i++) entries.push({ text: "", mask: "", blank: true, kind: LINE_KINDS.BLANK });
      pendingBlank = 0;
    };
    /** `line` is a { text, mask } line, or a bare string for a line made only of text cells. */
    const emit = (line, opts) => {
      flushBlank();
      const text = typeof line === "string" ? line : line.text;
      const mask = typeof line === "string" ? MASK.TEXT.repeat(text.length) : line.mask;
      const kind = forcedKind || (opts && opts.kind) || currentKind;
      // glue: never the last line of a page (BR-11, a switch sign stays with its maths). owner: see openAbove.
      entries.push({
        text, mask, kind, keepNext: !!(opts && opts.keepNext), group: (opts && opts.group) || 0,
        glue: !!(line.glue || (opts && opts.glue)), owner: (opts && opts.owner) || null,
      });
    };
    let arrangements = 0;

    /** Fill words into lines. Returns the lines (indent included) as { text, mask }. */
    function fill(words, firstCell, runCell, label) {
      const lines = [];
      let cur = "";
      let curMask = "";
      let indent = firstCell - 1;
      const push = () => { lines.push(lineOf(blanks(indent) + cur, indentMask(indent) + curMask)); cur = ""; curMask = ""; indent = runCell - 1; };
      const spans = []; // per word, the first and last line it landed on
      for (let at = 0; at < words.length; at++) {
        const w = words[at];
        // BR-11: maths and both its signs start a new line together when that line can hold all three.
        if (cur && w.unitLast) {
          const unit = unitLength(words, at);
          if (indent + cur.length + 1 + unit > cells && runCell - 1 + unit <= cells) push();
        }
        const need = cur ? cur.length + 1 + w.text.length : w.text.length;
        if (indent + need <= cells) {
          cur = cur ? cur + BLANK + w.text : w.text;
          curMask = curMask ? curMask + MASK.SPACE + w.mask : w.mask;
          spans.push([lines.length, lines.length]);
          continue;
        }
        if (cur) push();
        if (indent + w.text.length <= cells) { cur = w.text; curMask = w.mask; spans.push([lines.length, lines.length]); continue; }
        const startLine = lines.length;
        // The word alone is longer than the line.
        let pieces;
        if (w.mathy) {
          const r = breakMaths(w.text, cells - indent, cells - (runCell - 1), ctx.patterns, ctx.stats, ctx.warnings, "inline");
          pieces = r.lines.map((t, i) => {
            const [lead, tail] = r.added[i]; // cells a divided number gained
            return lineOf(t, MASK.MATHS.repeat(lead) + w.mask.slice(r.ranges[i][0], r.ranges[i][1]) + MASK.MATHS.repeat(tail));
          });
        } else {
          pieces = [];
          let rest = w.text;
          let restMask = w.mask;
          let width = cells - indent;
          while (rest.length > width) {
            pieces.push(lineOf(rest.slice(0, width), restMask.slice(0, width)));
            rest = rest.slice(width);
            restMask = restMask.slice(width);
            width = cells - (runCell - 1);
          }
          pieces.push(lineOf(rest, restMask));
          ctx.stats.wordsCut += 1;
          ctx.warnings.push("A word was longer than a braille line and was cut at the end of the line.");
        }
        pieces.slice(0, -1).forEach((p) => { cur = p.text; curMask = p.mask; push(); });
        cur = pieces[pieces.length - 1].text;
        curMask = pieces[pieces.length - 1].mask;
        spans.push([startLine, lines.length]);
      }
      if (cur) push();
      glueUnits(words, spans, lines);
      return lines;
    }

    /** BR-11: the cells of an opening sign's word, the maths and the closing sign's word, with their spaces. */
    function unitLength(words, from) {
      const unit = words.slice(from, words.indexOf(words[from].unitLast, from) + 1);
      return unit.reduce((n, w) => n + w.text.length, unit.length - 1);
    }

    /** BR-11: where a sign and its maths fell on two lines, a page may not turn between them. */
    function glueUnits(words, spans, lines) {
      words.forEach((w, from) => {
        if (!w.unitLast) return;
        const to = words.indexOf(w.unitLast, from);
        if (spans[from][1] < spans[from + 1][0]) lines[spans[from][1]].glue = true;
        if (spans[to - 1][1] < spans[to][0]) lines[spans[to][0] - 1].glue = true;
      });
    }

    /**
     * A numbered equation (BR-9): each row after its own number, one blank cell between, from the first display cell.
     * When the two do not fit, the number stands alone and the equation starts on the next line in the runover cell.
     */
    function numberedLines(rows) {
      const d = profile.displayMaths;
      const indent = d.first - 1;
      const runWidth = cells - (d.runover - 1);
      const mathsMask = (s) => MASK.MATHS.repeat(s.length);
      return rows.flatMap(({ braille, number }) => {
        if (!number) return displayLines(braille);
        const numberMask = MASK.TEXT.repeat(number.length);
        if (braille && indent + number.length + 1 + braille.length <= cells) {
          return [lineOf(blanks(indent) + number + BLANK + braille, indentMask(indent) + numberMask + MASK.SPACE + mathsMask(braille))];
        }
        const words = number.split(BLANK).map((text) => ({ text, mask: MASK.TEXT.repeat(text.length), mathy: false }));
        const lines = fill(words, d.first, d.runover);
        if (!braille) return lines;
        const r = breakMaths(braille, runWidth, runWidth, ctx.patterns, ctx.stats, ctx.warnings, "display");
        const runover = d.runover - 1;
        return lines.concat(r.lines.map((t) => lineOf(blanks(runover) + t, indentMask(runover) + mathsMask(t))));
      });
    }

    function displayLines(text) {
      const d = profile.displayMaths;
      const r = breakMaths(text, cells - (d.first - 1), cells - (d.runover - 1), ctx.patterns, ctx.stats, ctx.warnings, "display");
      return r.lines.map((l, i) => {
        const indent = (i === 0 ? d.first : d.runover) - 1;
        return lineOf(blanks(indent) + l, indentMask(indent) + MASK.MATHS.repeat(l.length));
      });
    }

    /** Writes each row of a set, run over where it may be. Returns how many lines were written. */
    function emitRowLines(lines, group) {
      const mathsLine = (indent, text, number, numberMaths) => {
        const lead = text.length - text.replace(/^⠀+/, "").length; // padding that lines rows up is space, not maths
        const mask = indentMask(lead) + MASK.MATHS.repeat(text.length - lead);
        if (!number) return lineOf(blanks(indent) + text, indentMask(indent) + mask);
        // BR-14: an equation number is text, so the proof file shows it in print.
        const gap = text ? BLANK : "";
        return lineOf(
          blanks(indent) + number + gap + text,
          indentMask(indent) + (numberMaths ? MASK.MATHS : MASK.TEXT).repeat(number.length) + indentMask(gap.length) + mask
        );
      };
      let written = 0;
      for (const { indent, text, runover, number, numberMaths } of lines) {
        const broken =
          runover === null
            ? [text]
            : breakMaths(text, cells - indent, cells - runover, ctx.patterns, ctx.stats, ctx.warnings, "display").lines;
        broken.forEach((part, i) => emit(mathsLine(i === 0 ? indent : runover, part, i === 0 ? number : "", numberMaths), { kind: LINE_KINDS.MATHS, group }));
        written += broken.length;
      }
      return written;
    }

    /** A set of rows (BR-10): each row on its own line, all marked as one group so a page break does not split them. */
    function emitArrangement({ lines, spatial }) {
      const d = profile.displayMaths;
      const around = (n) => blank(spatial ? Math.max(1, n) : n);
      around(d.blankBefore);
      emitRowLines(lines, ++arrangements);
      around(d.blankAfter);
    }

    // ---- BR-11: Nemeth set-apart maths with its switch signs -----------------

    const signLine = (cell, sign) => lineOf(blanks(cell - 1) + sign, indentMask(cell - 1) + MASK.SWITCH.repeat(sign.length));
    const fitsAfter = (text, sign) => text.length + 1 + sign.length <= cells;
    const appendSign = (line, sign) => {
      line.text += BLANK + sign;
      line.mask += MASK.SPACE + MASK.SWITCH.repeat(sign.length);
    };
    const glue = (from, to) => { for (let i = from; i < to; i++) entries[i].glue = true; };

    /**
     * The opening sign goes at the end of the line of text above when that line is the same owner's and has room
     * (4.8.3, 4.8.5). Otherwise it stands alone: never on a heading, another list item or table cell, or across a
     * blank line. Returns the index of the line that holds it.
     */
    function openAbove(owner, aloneCell) {
      const last = entries[entries.length - 1];
      const mine = !pendingBlank && !!last && !!last.owner && last.owner.scope === owner.scope &&
        !last.text.endsWith(profile.table.cellSeparator); // the line above ends with the separator: another cell's
      if (mine && fitsAfter(last.text, SWITCH.open)) appendSign(last, SWITCH.open);
      else emit(signLine(aloneCell || (mine ? last.owner.runCell : owner.runCell), SWITCH.open), { kind: LINE_KINDS.MATHS });
      entries[entries.length - 1].glue = true;
      return entries.length - 1;
    }

    /**
     * One set-apart expression with its signs. All on one line when it fits. If not, the opening sign goes on the
     * text above and the closing sign ends the last maths line, or stands alone in the display runover cell. A
     * numbered equation keeps its number first, then the opening sign (example 26-37).
     */
    function emitSwitched({ braille, number }, owner) {
      const d = profile.displayMaths;
      const indent = d.first - 1;
      const maths = braille.replace(OUTER_BLANKS, "");
      if (!maths) { // a row that is only a number: nothing to switch
        numberedLines([{ braille, number }]).forEach((l) => emit(l, { kind: LINE_KINDS.MATHS }));
        return;
      }
      ctx.stats.nemethSwitches += 1;
      const head = number ? number + BLANK : "";
      const before = head + SWITCH.open + BLANK;
      const mathsLine = (start, text, mask) => lineOf(blanks(start) + text, indentMask(start) + mask);
      const beforeMask = (number ? MASK.TEXT.repeat(number.length) + MASK.SPACE : "") + MASK.SWITCH.repeat(SWITCH.open.length) + MASK.SPACE;
      const first = mathsLine(indent, before + maths, beforeMask + MASK.MATHS.repeat(maths.length));

      if (fitsAfter(first.text, SWITCH.close)) {
        appendSign(first, SWITCH.close);
        emit(first, { kind: LINE_KINDS.MATHS });
        return;
      }
      let lines;
      if (number && first.text.length <= cells) lines = [first];
      else if (number) {
        const words = number.split(BLANK).map((text) => ({ text, mask: MASK.TEXT.repeat(text.length), mathy: false }));
        words.push({ text: SWITCH.open, mask: MASK.SWITCH.repeat(SWITCH.open.length), mathy: false });
        fill(words, d.first, d.runover).forEach((l, i, all) => emit(l, { kind: LINE_KINDS.MATHS, glue: i === all.length - 1 }));
        const runover = d.runover - 1;
        lines = breakMaths(maths, cells - runover, cells - runover, ctx.patterns, ctx.stats, ctx.warnings, "display").lines
          .map((t) => mathsLine(runover, t, MASK.MATHS.repeat(t.length)));
      } else {
        openAbove(owner, 0);
        lines = displayLines(maths);
      }
      const last = lines[lines.length - 1];
      if (fitsAfter(last.text, SWITCH.close)) appendSign(last, SWITCH.close);
      else {
        last.glue = true;
        lines.push(signLine(d.runover, SWITCH.close));
      }
      lines.forEach((l) => emit(l, { kind: LINE_KINDS.MATHS }));
    }

    /**
     * A set of rows with one pair round the whole (never one a row). Separate equations (spatial, 4.8.5): the sign,
     * a blank line, the rows, a blank line, the closing sign alone in cell 1. One equation carried on: as a long
     * expression. The signs and their blank lines are part of the group a page keeps together.
     */
    function emitSwitchedRows({ lines, spatial }, owner) {
      const d = profile.displayMaths;
      const open = openAbove(owner, spatial ? 1 : 0);
      if (spatial) blank(Math.max(1, d.blankBefore));
      const written = emitRowLines(lines, 0);
      const firstRow = entries.length - written;
      const lastRow = entries.length - 1;
      if (!spatial && fitsAfter(entries[lastRow].text, SWITCH.close)) appendSign(entries[lastRow], SWITCH.close);
      else {
        if (spatial) blank(1);
        emit(signLine(spatial ? 1 : d.runover, SWITCH.close), { kind: LINE_KINDS.MATHS });
      }
      glue(open, firstRow);
      glue(lastRow, entries.length - 1);
      const group = ++arrangements;
      for (let i = open; i < entries.length; i++) entries[i].group = group;
      ctx.stats.nemethSwitches += 1;
    }

    /** One set-apart token, whatever it holds. `owner` is the text it belongs to: { scope, runCell }. */
    function emitDisplay(token, owner) {
      const d = profile.displayMaths;
      const nemeth = ctx.code === MATH_CODES.NEMETH;
      if (token.arrangement) {
        if (!nemeth) { emitArrangement(token.arrangement); return; }
        emitSwitchedRows(token.arrangement, owner);
        blank(d.blankAfter);
        return;
      }
      blank(d.blankBefore);
      if (nemeth && token.rows) token.rows.forEach((row) => emitSwitched(row, owner)); // each row has its own number and pair
      else if (token.switched) emitSwitched({ braille: token.braille, number: "" }, owner);
      else {
        const made = token.rows ? numberedLines(token.rows) : displayLines(token.braille);
        made.forEach((l) => emit(l, { kind: LINE_KINDS.MATHS }));
      }
      blank(d.blankAfter);
    }

    function paragraphLike(inlines, firstCell, runCell, blankAround) {
      const tokens = tokensOf(inlines, ctx, { pendingSpace: false });
      const segs = segmentsOf(tokens);
      let first = true;
      if (blankAround) blank(blankAround.before || 0);
      const owner = { scope, runCell };
      for (const seg of segs) {
        if (seg.display !== undefined) {
          emitDisplay(seg.display, owner);
          first = false;
        } else if (seg.hardBreak) {
          first = false;
        } else {
          fill(seg.words, first ? firstCell : runCell, runCell).forEach((l) => emit(l, { owner }));
          first = false;
        }
      }
      if (blankAround) blank(blankAround.after || 0);
    }

    function heading(b) {
      const forms = profile.headings;
      const maxRank = Math.max(...Object.keys(forms).map(Number));
      const form = forms[Math.min(b.rank, maxRank)];
      if (!(lastKind === "heading" && profile.blankLines.betweenHeadings === 0)) blank(form.blankBefore);
      const tokens = tokensOf(b.inlines, ctx, { pendingSpace: false, inHeading: true });
      const segs = segmentsOf(tokens);
      const words = segs.flatMap((s) => s.words || []);
      if (form.align === "centre") {
        const width = cells - 2 * form.margin;
        const lines = wrapPlain(words, width);
        lines.forEach((l, i) => {
          const pad = Math.floor((cells - l.text.length) / 2);
          emit(lineOf(blanks(pad) + l.text, indentMask(pad) + l.mask), { keepNext: i === lines.length - 1, glue: l.glue });
        });
      } else {
        const lines = fill(words, form.first, form.runover);
        lines.forEach((l, i) => emit(l, { keepNext: i === lines.length - 1 }));
      }
      // BR-11: an equation set apart inside a heading comes out after the heading's words (it was dropped before).
      const owner = { scope: `heading${++scopes}`, runCell: form.runover };
      segs.filter((s) => s.display !== undefined).forEach((s) => emitDisplay(s.display, owner));
      blank(profile.blankLines.afterHeading);
    }

    function wrapPlain(words, width) {
      const lines = [];
      let cur = "";
      let curMask = "";
      const spans = []; // per word, the first and last line it landed on (as fill)
      for (let at = 0; at < words.length; at++) {
        const w = words[at];
        const unit = w.unitLast ? unitLength(words, at) : 0;
        if (cur && unit && unit <= width && cur.length + 1 + unit > width) { lines.push(lineOf(cur, curMask)); cur = ""; curMask = ""; }
        if (cur && cur.length + 1 + w.text.length > width) { lines.push(lineOf(cur, curMask)); cur = ""; curMask = ""; }
        const startLine = lines.length;
        cur = cur ? cur + BLANK + w.text : w.text;
        curMask = curMask ? curMask + MASK.SPACE + w.mask : w.mask;
        while (cur.length > width) {
          lines.push(lineOf(cur.slice(0, width), curMask.slice(0, width)));
          cur = cur.slice(width);
          curMask = curMask.slice(width);
        }
        spans.push([startLine, lines.length]);
      }
      if (cur) lines.push(lineOf(cur, curMask));
      glueUnits(words, spans, lines);
      return lines;
    }

    function list(b, level) {
      const l = profile.list;
      const lv = Math.min(level, l.first.length - 1);
      if (level === 0) blank(l.blankBefore);
      for (const item of b.items) {
        inScope(`item${++scopes}`, () => {
          item.blocks.forEach((blk, i) => {
            if (blk.kind === "paragraph" && i === 0) paragraphLike([item.marker, ...blk.inlines], l.first[lv], l.runover[lv]);
            else if (blk.kind === "list") list(blk, level + 1);
            else if (blk.kind === "paragraph") paragraphLike(blk.inlines, l.runover[lv], l.runover[lv]);
            else block(blk);
          });
          if (!item.blocks.length) paragraphLike([item.marker], l.first[lv], l.runover[lv]);
        });
      }
      if (level === 0) blank(l.blankAfter);
    }

    function block(b) {
      const before = currentKind;
      currentKind = KIND_OF_BLOCK[b.kind] || LINE_KINDS.PARAGRAPH;
      try {
        blockInner(b);
      } finally {
        currentKind = before;
      }
      lastKind = b.kind;
    }

    function blockInner(b) {
      if (b.kind === "heading") heading(b);
      else if (b.kind === "paragraph") {
        const p = b.quote ? profile.blockquote : profile.paragraph;
        if (b.quote) inScope("quote", () => paragraphLike(b.inlines, p.first, p.runover));
        else paragraphLike(b.inlines, p.first, p.runover);
        blank(profile.blankLines.betweenParagraphs);
      } else if (b.kind === "list") list(b, 0);
      else if (b.kind === "table") {
        const t = profile.table;
        blank(t.blankBefore);
        b.rows.forEach((row) => inScope(`row${++scopes}`, () => paragraphLike(row, t.first, t.runover)));
        blank(t.blankAfter);
      } else if (b.kind === "note") {
        const n = profile.note;
        blank(n.blankBefore);
        inScope(`note${++scopes}`, () => paragraphLike(b.inlines, n.first, n.runover));
        blank(n.blankAfter);
      }
    }

    return { block, entries };
  }

  // ============================================================================
  // PAGES
  // ============================================================================

  function pageNumberCells(n) {
    return NUMERIC_INDICATOR + String(n).split("").map((d) => DIGIT_CELLS[Number(d)]).join("");
  }

  function paginate(entries, profile, firstNumber, numbered) {
    const rows = profile.linesPerPage - (numbered ? 1 : 0);
    const pages = [];
    let page = [];
    const closePage = () => {
      while (page.length && page[page.length - 1].blank) page.pop();
      pages.push(page.slice());
      page = [];
    };
    const groupSizes = new Map();
    entries.forEach((e) => { if (e.group) groupSizes.set(e.group, (groupSizes.get(e.group) || 0) + 1); });
    // BR-10: a set of rows that would be split, and fits on one page, starts the next page. A heading (or other line
    // kept with what follows) at the foot of the page goes with it.
    const startNewPageFor = (size) => {
      if (size > rows || page.length + size <= rows) return;
      let from = page.length;
      while (from > 0 && (page[from - 1].blank || page[from - 1].keepNext)) from -= 1;
      const carried = page.slice(from);
      while (carried.length && carried[0].blank) carried.shift();
      if (from === 0 || carried.length + size > rows) { if (page.length) closePage(); return; }
      page.length = from;
      closePage();
      page = carried;
    };
    const keepTogether = (e, i) => {
      if (!e.group || (i > 0 && entries[i - 1].group === e.group)) return;
      startNewPageFor(groupSizes.get(e.group));
    };
    // BR-11: a run of glued lines and the line after it (a switch sign, any blank line, the maths) share a page.
    const keepGlued = (e, i) => {
      if (!e.glue || (i > 0 && entries[i - 1].glue)) return;
      let size = 1;
      while (i + size < entries.length && entries[i + size - 1].glue) size += 1;
      startNewPageFor(size);
    };
    entries.forEach((e, i) => {
      if (page.length === 0 && e.blank) return;
      keepTogether(e, i);
      keepGlued(e, i);
      const lastRow = page.length === rows - 1;
      const hasMore = i < entries.length - 1;
      if (page.length >= rows || (lastRow && (e.keepNext || e.glue) && hasMore)) closePage();
      if (page.length === 0 && e.blank) return;
      page.push(e);
    });
    if (page.length || !pages.length) closePage();
    // Each page is a list of entries { text, mask, kind }; the page number line is made here.
    return pages.map((entriesOnPage, i) => {
      if (!numbered) return entriesOnPage;
      const num = pageNumberCells(firstNumber + i);
      const pad = profile.cellsPerLine - num.length;
      const numEntry = { text: blanks(pad) + num, mask: indentMask(pad) + MASK.RAW.repeat(num.length), kind: LINE_KINDS.PAGE_NUMBER };
      if (profile.pageNumberPosition === "bottom-right") {
        const padded = entriesOnPage.slice();
        while (padded.length < profile.linesPerPage - 1) padded.push({ text: "", mask: "", kind: LINE_KINDS.BLANK });
        return [...padded, numEntry];
      }
      return [numEntry, ...entriesOnPage];
    });
  }

  // ============================================================================
  // PUBLIC: format
  // ============================================================================

  const newStats = () => ({
    pages: 0, lines: 0, maxLineLength: 0, mathInline: 0, mathDisplay: 0, subSup: 0, failedMath: 0, failedText: 0,
    textCalls: 0, mathCalls: 0, textTranslated: 0, mathTranslated: 0, figureNotes: 0, decorativeSkipped: 0, tables: 0,
    emphasisCarried: 0, emphasisDropped: 0, textInImageOmitted: 0, wordsCut: 0, spelledSymbols: 0, mathRows: 0, nemethSwitches: 0,
    linesByKind: Object.fromEntries(Object.values(LINE_KINDS).map((k) => [k, 0])),
    breaks: { relation: 0, operation: 0, unit: 0, "cell-limit": 0 }, breakLog: [], warnings: [], warningTotal: 0,
  });

  const todayIso = () => new Date().toISOString().slice(0, 10);

  /**
   * Lay the tree out as braille pages.
   * @param {object} tree - a MathPixDocumentTree tree
   * @param {object} options - { profile: "aba" | "ukaaf" | object, mathCode: "UEB" | "Nemeth", grade: "g2" | "g1", date?, engine?,
   *   includeTextInImage?: boolean (default true; false leaves the text-in-the-image part out of every figure note) }
   * @returns {Promise<{ok:true,pages:string[][],masks:string[][],warnings:string[],stats:object,profile:string,mathCode:string,grade:string}|{ok:false,reason:string}>}
   *   `masks` holds, for every cell of every page line, t (text), m (maths), r (indicator or number) or s (space); it is also
   *   attached to `pages` (not enumerable) so toProof(pages, engine) can tell maths from text.
   */
  async function format(tree, options = {}) {
    if (!tree || !Array.isArray(tree.blocks)) return refusal(REASONS.noTree);
    const profile = resolveProfile(options.profile);
    if (!profile) return refusal(REASONS.badProfile);
    const mathCode = options.mathCode || MATH_CODES.UEB;
    if (!Object.values(MATH_CODES).includes(mathCode)) return refusal(REASONS.badMathCode);
    const grade = options.grade || DEFAULT_GRADE;
    if (!GRADES[grade]) return refusal(REASONS.badGrade);
    const engine = options.engine || window.MathPixBrailleEngine;
    if (!engine) return refusal(REASONS.noEngine);

    try {
      const ready = await engine.ensureReady();
      if (!ready || !ready.ok) return refusal((ready && ready.reason) || REASONS.failed);

      const warnings = [];
      const stats = newStats();
      const date = options.date || todayIso();
      const includeTextInImage = options.includeTextInImage !== false;
      const plan = buildPlan(tree, profile, warnings, stats, includeTextInImage);
      const prelim = profile.preliminaryPage ? buildPrelim(profile, mathCode, date) : [];

      const texts = new Map();
      const maths = new Set();
      collectPlan(plan, texts, maths, mathCode);
      collectPlan(prelim, texts, maths, mathCode);
      [...RELATION_SIGNS, ...OPERATION_SIGNS, ...BREAK_ONLY_SIGNS].forEach((s) => maths.add(calibrationMathml(s)));

      const cache = cacheFor(tree);
      await translateMissing(engine, cache, texts, maths, grade, mathCode, stats);
      const patterns = signPatterns(cache, mathCode);

      const ctx = { cache, grade, code: mathCode, stats, warnings, patterns, profile };

      const laidOut = [];
      if (prelim.length) {
        const layout = createLayout(profile, ctx, LINE_KINDS.PRELIMINARY);
        prelim.forEach((b) => layout.block(b));
        laidOut.push(...paginate(layout.entries, profile, 1, false));
      }
      const body = createLayout(profile, ctx);
      plan.forEach((b) => body.block(b));
      laidOut.push(...paginate(body.entries, profile, 1, true));

      const pages = laidOut.map((page) => page.map((e) => e.text));
      const masks = laidOut.map((page) => page.map((e) => e.mask));
      // Attached, not enumerable, so toProof(pages, engine) can tell maths from text without a third argument.
      Object.defineProperty(pages, "masks", { value: masks });
      Object.defineProperty(pages, "grade", { value: grade });
      Object.defineProperty(pages, "profile", { value: profile.name });

      stats.pages = pages.length;
      laidOut.forEach((page) => page.forEach((e) => {
        stats.lines += 1;
        stats.maxLineLength = Math.max(stats.maxLineLength, e.text.length);
        stats.linesByKind[e.kind] += 1;
      }));
      const uniqueWarnings = [...new Set(warnings)];
      stats.warnings = uniqueWarnings;
      stats.warningTotal = warnings.length;
      logInfo("Formatted", { profile: profile.name, pages: stats.pages });
      return { ok: true, pages, masks, warnings: uniqueWarnings, stats, profile: profile.name, mathCode, grade };
    } catch (e) {
      logError("format failed", e);
      logDebug("format failure detail", String((e && e.message) || e).slice(0, 200));
      return refusal(REASONS.failed);
    }
  }

  // ============================================================================
  // PUBLIC: writers
  // ============================================================================

  /**
   * Braille ASCII file text. UKAAF B010 (Reading Electronic Braille, BRF Files): characters ASCII 33 to 95 and space,
   * "Carriage Return + Line Feed (ASCII 13+10): represents start of new line", "Form Feed (ASCII 12): begins a new page".
   * Every line ends CRLF; one form feed sits between pages (none after the last).
   */
  function toBRF(pages, engine) {
    const eng = engine || window.MathPixBrailleEngine;
    return pages.map((lines) => lines.map((l) => eng.toBrailleAscii(l) + CRLF).join("")).join(FORM_FEED);
  }

  /**
   * Unicode braille text. LF line endings. pageSeparator "formfeed" (default) puts one form feed between pages;
   * "blank" puts one empty line there instead, for a display that does not treat a form feed as a break.
   */
  function toUnicodeText(pages, options = {}) {
    const sep = options.pageSeparator === "blank" ? "\n" : FORM_FEED;
    return pages.map((lines) => lines.map((l) => l + "\n").join("")).join(sep);
  }

  // ============================================================================
  // PUBLIC: proof writer (BR-3c)
  // ============================================================================

  const PROOF = Object.freeze({
    page: "Braille page",
    warnings: "Warnings",
    textFailed: "[text could not be shown]",
    pageNumber: "[braille page number",
    other: "[braille:",
    bullet: "[bullet]",
    noteStart: "[transcriber's note start]",
    noteEnd: "[transcriber's note end]",
    tableSeparator: "[table cell separator]",
    switchOpen: "[Nemeth code start]",
    switchClose: "[Nemeth code end]",
  });

  /** Page-number cells back to a number, or null when the run is not a numeric indicator and digits. */
  function decodePageNumber(cells) {
    if (!cells.startsWith(NUMERIC_INDICATOR) || cells.length < 2) return null;
    let n = "";
    for (const c of cells.slice(1)) {
      const d = DIGIT_CELLS.indexOf(c);
      if (d < 0) return null;
      n += String(d);
    }
    return n;
  }

  /** A line's cells as runs of one class each. A space inside a run stays in it; a space between two runs becomes one separator. */
  function runsOfLine(text, mask) {
    const runs = [];
    let current = null;
    let pendingSpaces = "";
    for (let i = 0; i < text.length; i++) {
      const cls = mask[i] || MASK.TEXT;
      if (cls === MASK.SPACE) { if (current) pendingSpaces += text[i]; continue; }
      // A closing sign and the next opening sign stay two runs, so each is named.
      const merges = !!current && current.cls === cls && !(cls === MASK.SWITCH && pendingSpaces);
      if (merges) { current.cells += pendingSpaces + text[i]; pendingSpaces = ""; continue; }
      const joined = !!current && pendingSpaces === ""; // two runs with no space between them stay joined in the proof
      if (current) runs.push(current);
      current = { cls, cells: text[i], joined };
      pendingSpaces = "";
    }
    if (current) runs.push(current);
    return runs;
  }

  /**
   * The proof file: each braille page as "Braille page N" (N is the page's place in the file, the unnumbered preliminary page
   * being 1), then its lines turned back into print with the same table, for a sighted person to check. Text is
   * back-translated; maths is NEVER guessed (the maths engine has no back-translation): it appears as
   * "[maths: N cells, untranslated]" followed by its braille cells. Plain text, LF line endings.
   * @param {string[][]} pages - the pages from format() (carries masks)
   * @param {object} [engine] - defaults to window.MathPixBrailleEngine
   * @param {{warnings?: string[]}} [options] - warnings are listed at the end of the file
   * @returns {Promise<string>}
   */
  async function toProof(pages, engine, options = {}) {
    const eng = engine || window.MathPixBrailleEngine;
    const masks = pages.masks || null;
    const table = GRADES[pages.grade] || GRADES[DEFAULT_GRADE];
    const lineRuns = pages.map((page, p) => page.map((line, l) => runsOfLine(line, masks && masks[p] ? masks[p][l] : MASK.TEXT.repeat(line.length))));

    // Marked text is kept out of back-translation: three full cells would read back as "forforfor". The odd-numbered parts
    // of a split run are the marks, with any blank cells beside them.
    const partsOf = (cells) => cells.split(FAILED_MARK);
    const spans = new Set();
    lineRuns.forEach((page) => page.forEach((runs) => runs.forEach((run) => {
      if (run.cls === MASK.TEXT) partsOf(run.cells).forEach((part, i) => { if (i % 2 === 0 && part) spans.add(part); });
    })));
    const spanList = [...spans];
    const back = spanList.length ? await eng.backTranslateText(spanList, { table, forms: true }) : [];
    const printOf = new Map(spanList.map((s, i) => [s, back[i] && back[i].ok ? back[i].braille.trim() : PROOF.textFailed]));

    // The indicators the layout wrote itself, named so a sighted checker can read them.
    const profile = profiles[pages.profile];
    const named = new Map([[BULLET_CELLS, PROOF.bullet], [SWITCH.open, PROOF.switchOpen], [SWITCH.close, PROOF.switchClose]]);
    if (profile) {
      named.set(cellAscii(profile.note.open), PROOF.noteStart);
      named.set(cellAscii(profile.note.close), PROOF.noteEnd);
      named.set(profile.table.cellSeparator, PROOF.tableSeparator);
    }

    const render = (run) => {
      if (run.cls === MASK.TEXT) {
        return partsOf(run.cells).map((part, i) => {
          if (i % 2 === 0) return part ? printOf.get(part) : "";
          const before = part.startsWith(BLANK) ? " " : "";
          const after = part.endsWith(BLANK) ? " " : "";
          return `${before}${PROOF.textFailed} ${FAILED_CELLS}${after}`;
        }).join("");
      }
      if (run.cls === MASK.MATHS) return `[maths: ${run.cells.length} cells, untranslated] ${run.cells}`;
      if (named.has(run.cells)) return named.get(run.cells);
      const n = decodePageNumber(run.cells);
      return n !== null ? `${PROOF.pageNumber} ${n}]` : `${PROOF.other} ${run.cells}]`;
    };
    // A run with no space before it stays joined to the one before, except beside an indicator, which is always set apart to read.
    const indicator = (run) => run.cls === MASK.RAW || run.cls === MASK.SWITCH;
    const renderLine = (runs) =>
      runs.reduce((line, run, i) => line + (i > 0 && (!run.joined || indicator(run) || indicator(runs[i - 1])) ? " " : "") + render(run), "");

    const out = [];
    lineRuns.forEach((page, p) => {
      if (p > 0) out.push("");
      out.push(`${PROOF.page} ${p + 1}`);
      page.forEach((runs) => out.push(renderLine(runs)));
    });
    const warnings = Array.isArray(options.warnings) ? options.warnings : [];
    if (warnings.length) {
      out.push("", PROOF.warnings);
      warnings.forEach((w) => out.push(`- ${w}`));
    }
    return out.join("\n") + "\n";
  }

  window.MathPixBrailleFormatter = Object.freeze({
    format, toBRF, toUnicodeText, toProof, profiles, differingKeys, draftKeys, BREAK_RULES, REASONS, version: "1.1.0",
  });
  logInfo("MathPixBrailleFormatter registered (calls the engine only when format() runs)");
})();
