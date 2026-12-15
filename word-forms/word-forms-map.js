/**
 * Word forms - question map (WF-14b)
 *
 * WordForms.buildFillMap(bytes, deps) reads a .docx held in memory and returns the QUESTION MAP of the form: for each
 * question, its label words, its answer type, its choices, and the exact place of its answer in the ORIGINAL file (block,
 * row, cell, paragraph and anchor kind). It is built by code alone: no model, no network.
 * WordForms.buildFillMapFrom(extraction, dom) is the pure core: it takes the shipped reader's extraction and the parsed
 * word/document.xml, and returns the same map.
 *
 * Ported from the verified prototype (.claude/measurements/wf-11h-dots-line-label/wf11h-map.mjs, with WF-11f, WF-11g and
 * WF-11h rules) with EVERY rule on. The prototype's rule switches, its per-rule off paths and its Node edges are not here.
 * The proof is that this file returns the prototype's map on every form it was proved on (.claude/measurements/wf-14b-port-map/).
 *
 * Dependencies are INJECTED, as in word-forms-read.js: deps = { JSZip, DOMParser }, each one looked up on window at call time
 * when it is missing. This file needs word-forms-read.js loaded first, because buildFillMap calls WordForms.readDocx.
 * It holds no form text: only generic English type words ("date", "email", "signature") and character classes.
 *
 * Pure: it never writes, never fetches and creates no DOM. A word/document.xml that is not well-formed throws, as in the reader.
 *
 * @version 1.0.0 (WF-14b)
 * @date 22 November 2026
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
      console.error(`[WordFormsMap ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[WordFormsMap WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[WordFormsMap INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[WordFormsMap DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS (the frozen lists the draft schema names)
  // ============================================================================

  const ANSWER_TYPE = Object.freeze({
    SHORT_TEXT: "short text", LONG_TEXT: "long text", DATE: "date", NUMBER: "number", EMAIL: "email", PHONE: "phone",
    YES_NO: "yes/no", SINGLE_CHOICE: "single choice", SEVERAL_CHOICES: "several choices", SIGNATURE: "signature", NONE: "none",
  });
  const ANCHOR_KIND = Object.freeze({
    CONTENT_CONTROL: "content-control", LEGACY_FIELD: "legacy-field", TICK_GLYPH: "tick-glyph", DRAWN_BOX: "drawn-box",
    BLANK_CELL: "blank-cell", UNDERSCORES_OR_DOTS: "underscores-or-dots", EMPTY_PARAGRAPH: "empty-paragraph-after-label",
    /** Added in WF-11b after the first hand check: the choice is typed words in a cell ("Yes / No") to keep or delete; the cell is exact, the write is not. */
    TYPED_CHOICE_WORDS: "typed-choice-words", NONE_FOUND: "none-found",
    /** Added in WF-11b: the answer cell holds only a format hint ("(dd/mm/yyyy)"); the cell is exact, the write replaces the hint. */
    HINT_TEXT_CELL: "hint-text-cell",
    /** Added in WF-11f (rule f-label-line): a short colon label on a body line; the answer is a new run after it, in the same paragraph. */
    LABEL_LINE: "label-line",
  });
  const CONFIDENCE = Object.freeze({ HIGH: "high", MEDIUM: "medium", LOW: "low" });
  const CONF_RANK = { high: 3, medium: 2, low: 1 };
  const minConf = (a, b) => (CONF_RANK[a] <= CONF_RANK[b] ? a : b);
  const GLYPH = /[☐☑☒☓✓✔✗✘□▢]/u;
  const GLYPH_G = /[☐☑☒☓✓✔✗✘□▢]/gu;
  const RUNS = /_{3,}|\.{4,}|…{2,}|(?:\. ){4,}/g;
  const LABEL_END = /[:?]\s*$/;
  const MIN_UNDERLINED_BLANK_CHARS = 3;
  /** Two or more typed choice words in one cell: "Yes / No", "YES/No /Don't know", "Yes, No, N/A". */
  const TYPED_CHOICE = /^(?:yes|no|n\/a|don[’']t know|not applicable|maybe)(?:\s*[\/,|]\s*(?:yes|no|n\/a|don[’']t know|not applicable|maybe))+$/i;
  /** A format hint in an answer cell: "(dd/mm/yyyy)", "dd/mm/yy", or a short parenthesised note. */
  const HINT_CELL = /^\(\s*[^)]{1,30}\)$|^[dmy]{1,4}(?:\s*[\/.\-]\s*[dmy]{1,4}){1,2}$/i;
  /** One typed choice word on its own ("Yes", "No"). */
  const OPTION_WORD = /^(?:yes|no|n\/a|don[’']t know|not applicable|maybe)[.:]?$/i;
  const EMAIL_ADDRESS = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
  /**
   * Empty paragraphs after a label, in one cell, that make a writing area. NOT chosen blind: at 2 the rule also fired on a filled-in cell's trailing
   * spacing (example_3, 2 and 3 empty lines) and on a lone "YES/NO" label (4 lines, guarded separately below). 4 keeps every box that looked like a
   * comment area on the nine forms and drops those two; it was set after seeing the diff, so it is tuned on these forms.
   */
  const WRITING_LINES_MIN = 4;
  const SHORT_PROVIDE_LABEL_MAX = 40;
  const MAX_VERTICAL_LABEL_CHARS = 120;
  const LONG_LABEL_MAX = 80;
  const SHORT_OPTION_MAX = 40;
  const LOOKBACK_LINES = 3;
  const MAX_VERTICAL_REPEATS = 200;
  // Generic English type words (no form text).
  const WORDS = Object.freeze({
    signature: /\bsignatures?\b|\bsigned\b|\bsign here\b/i,
    email: /e-?mail/i,
    phone: /\bphone\b|\btelephone\b|\bmobile\b|\btel\b/i,
    date: /\bdate\b|\bdob\b|\bbirthdays?\b/i,
    number: /\bage\b|\bquantity\b|\bamount\b|\btotal\b|\bhow many\b|£|%/i,
    /** "number" alone is weak: a room number, a staff ID or a phone number is text. Found wrong 5 of 5 times on the first hand check. */
    numberWeak: /\bnumber\b|\bno\./i,
    yesNo: /\byes\s*\/\s*no\b|\byes or no\b/i,
    several: /\ball that apply\b|\btick all\b|\bselect all\b|\bany that apply\b|\bmore than one\b|\bmultiple\b/i,
    long: /\bdescribe\b|\bexplain\b|\bcomments?\b|\bdetails\b|\bsummary\b|\breasons?\b|\boutline\b|\bfurther information\b/i,
    /** "please give/provide" cues a long answer, but only when the label is long enough to be asking for more than one thing: a short "please provide" label with one thing to give is a short answer. (WF-11f: wording changed from WF-11b's comment, which quoted a label.) */
    providePhrase: /\bplease give\b|\bplease provide\b/i,
    /** WF-11f f-number-words: "score" and "ranking" over a COLUMN of blank cells are numbers. A row label "Score:" is NOT matched (WF-12i: one such label is rightly text). */
    numberHeading: /\bscores?\b|\branking\b/i,
    /** WF-11f f-heading-yes-no: the next column heading opens "If yes". */
    ifYes: /^\s*if\s+(?:yes|so)\b/i,
  });
  /** Two options named inside a label: "(A/B)" at the end, or "...: A or B" after a colon, each one or two words. */
  const OPTIONS_IN_BRACKETS = /\(\s*([\w’'-]+(?: [\w’'-]+)?)\s*\/\s*([\w’'-]+(?: [\w’'-]+)?)\s*\)\s*$/;
  const OPTIONS_AFTER_COLON = /:\s*([\w’'-]+(?: [\w’'-]+)?)\s+or\s+([\w’'-]+(?: [\w’'-]+)?)\s*$/i;
  const twoOptionsOf = (L) => {
    const m = OPTIONS_IN_BRACKETS.exec(L) || OPTIONS_AFTER_COLON.exec(L);
    return m ? [m[1], m[2]] : null;
  };
  /** A note in brackets that is the whole cell or line. */
  const BRACKET_NOTE = /^\(.*\)$/;
  /** A heading that is only dots: a spare column, not a label. */
  const DOTS_ONLY = /^[.…·\s]+$/;
  const PLACEHOLDER_LABEL = "(placeholder column)";

  // ============================================================================
  // DEPENDENCIES AND DOM HELPERS
  // ============================================================================

  /** Resolve JSZip and DOMParser at call time; a missing one is a plain error. (A private copy of the reader's, as -verify.js keeps one.) */
  function resolveDeps(deps) {
    const given = deps && typeof deps === "object" ? deps : {};
    const win = typeof window !== "undefined" ? window : {};
    const JSZip = given.JSZip || win.JSZip;
    const DOMParserCtor = given.DOMParser || win.DOMParser;
    if (!JSZip || typeof JSZip.loadAsync !== "function") {
      throw new Error("The Word form map needs JSZip, and it is not available.");
    }
    if (typeof DOMParserCtor !== "function") {
      throw new Error("The Word form map needs a DOM parser, and it is not available.");
    }
    return { JSZip, DOMParser: DOMParserCtor };
  }

  const all = (n, tag) => {
    const list = n.getElementsByTagName(tag);
    const out = [];
    for (let i = 0; i < list.length; i++) out.push(list.item(i));
    return out;
  };
  /**
   * Child elements of n. WITH a tag, only that tag; with NO tag, EVERY child element. This is the prototype's meaning and the map
   * builder relies on it. The reader's own kids() returns an empty list with no tag, which is why this one has another name.
   */
  const childElements = (n, tag) => {
    const out = [];
    if (!n) return out;
    for (let c = n.firstChild; c; c = c.nextSibling) if (c.nodeType === 1 && (!tag || c.tagName === tag)) out.push(c);
    return out;
  };
  const kid = (n, tag) => (n ? childElements(n, tag)[0] || null : null);
  const ancestor = (n, tag) => {
    for (let p = n.parentNode; p; p = p.parentNode) if (p.tagName === tag) return p;
    return null;
  };
  const inFallback = (n) => !!ancestor(n, "mc:Fallback");

  /** Parse an XML part; one that is not well-formed throws, exactly as the reader's parseXml does. */
  function parseXml(DOMParserCtor, xml, partName) {
    const dom = new DOMParserCtor().parseFromString(xml, "text/xml");
    if (!dom || !dom.documentElement || all(dom, "parsererror").length) {
      throw new Error(`The Word file is damaged: ${partName} is not well-formed.`);
    }
    return dom;
  }

  /** Top-level blocks in document order, exactly as the reader's collectBlocks walks them: a block-level w:sdt is looked through. */
  function topBlocks(body) {
    const tops = [];
    const walk = (parent) => {
      for (let c = parent.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1 || inFallback(c)) continue;
        if (c.tagName === "w:p" || c.tagName === "w:tbl") tops.push(c);
        else if (c.tagName === "w:sdt") {
          const content = kid(c, "w:sdtContent");
          if (content) walk(content);
        }
      }
    };
    walk(body);
    return tops;
  }

  /** The kind the reader gives a content control (word-forms-read.js sdtKind). */
  function sdtKindOf(sdt) {
    const pr = kid(sdt, "w:sdtPr");
    if (!pr) return "other";
    if (kid(pr, "w14:checkbox")) return "checkbox";
    if (kid(pr, "w:dropDownList") || kid(pr, "w:comboBox")) return "dropdown";
    if (kid(pr, "w:text")) return "text";
    if (kid(pr, "w:date")) return "date";
    return "other";
  }

  // ============================================================================
  // INDEXING: raw XML element -> (block, row, cell, paragraph) in the reader's own numbering
  // ============================================================================

  /** A row's cells in order, looking through row-level content controls, exactly as the reader's rowCells does. */
  function rowCellEls(tr) {
    const out = [];
    const walk = (parent) => {
      for (let c = parent.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1 || inFallback(c)) continue;
        if (c.tagName === "w:tc") out.push(c);
        else if (c.tagName === "w:sdt") {
          const content = kid(c, "w:sdtContent");
          if (content) walk(content);
        }
      }
    };
    walk(tr);
    return out;
  }

  const rawBlank = (s) => s.replace(/[\s ]/g, "") === "";
  const rawParaText = (p) => all(p, "w:t").filter((t) => !inFallback(t)).map((t) => t.textContent).join("");

  /** A cell's paragraphs in the reader's order: its own, then the non-blank ones of any table inside it. */
  function cellParagraphEls(tc) {
    const own = [];
    const nested = [];
    for (const p of all(tc, "w:p")) {
      if (inFallback(p)) continue;
      if (ancestor(p, "w:tc") === tc) own.push(p);
      else if (!rawBlank(rawParaText(p))) nested.push(p);
    }
    return [...own, ...nested];
  }

  function indexBody(body, ex) {
    const tops = topBlocks(body);
    const placeOfP = new Map();
    let alignmentChecks = 0;
    let alignmentFailures = 0;
    tops.forEach((el, b) => {
      if (el.tagName === "w:p") {
        placeOfP.set(el, { block: b, row: null, cell: null, paragraph: null });
        return;
      }
      const exRows = (ex.blocks[b] && ex.blocks[b].rows) || [];
      childElements(el, "w:tr").forEach((tr, r) => {
        const tcs = rowCellEls(tr);
        alignmentChecks += 1;
        if (!exRows[r] || exRows[r].cells.length !== tcs.length) alignmentFailures += 1;
        tcs.forEach((tc, c) => {
          const ps = cellParagraphEls(tc);
          alignmentChecks += 1;
          const exCell = exRows[r] && exRows[r].cells[c];
          if (!exCell || exCell.paragraphs.length !== ps.length) alignmentFailures += 1;
          ps.forEach((p, k) => placeOfP.set(p, { block: b, row: r, cell: c, paragraph: k }));
        });
      });
    });
    const placeOfEl = (el) => {
      if (el.tagName === "w:sdt") {
        const inner = all(el, "w:p").find((p) => placeOfP.has(p));
        if (inner) return placeOfP.get(inner);
      }
      for (let n = el; n; n = n.parentNode) if (placeOfP.has(n)) return placeOfP.get(n);
      return null;
    };
    return { tops, placeOfP, placeOfEl, alignmentChecks, alignmentFailures };
  }

  const keyOf = (pl) => `${pl.block}.${pl.row === null ? "-" : pl.row}.${pl.cell === null ? "-" : pl.cell}.${pl.paragraph === null ? "-" : pl.paragraph}`;

  /** Underlined blank runs and tab leaders: a drawn answer line made by formatting, not by characters. */
  function underlinedBlankRuns(p) {
    let n = 0;
    for (const r of all(p, "w:r")) {
      if (inFallback(r) || ancestor(r, "w:sdt")) continue;
      const u = kid(kid(r, "w:rPr"), "w:u");
      if (!u || u.getAttribute("w:val") === "none") continue;
      const text = all(r, "w:t").map((t) => t.textContent).join("");
      // A tab, or a stretch of spaces, drawn with an underline is an answer line; one underlined space after a heading is not.
      if (rawBlank(text) && (all(r, "w:tab").length > 0 || text.length >= MIN_UNDERLINED_BLANK_CHARS)) n += 1;
    }
    return n;
  }

  /** The paragraph's text split at each choice mark (a glyph, or a checkbox content control), read from the raw XML. */
  function rawSegments(p) {
    const segs = [""];
    const walk = (n) => {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1 || inFallback(c)) continue;
        if (c.tagName === "w:sdt" && sdtKindOf(c) === "checkbox") segs.push("");
        else if (c.tagName === "w:t") segs[segs.length - 1] += c.textContent;
        else if (c.tagName === "w:tab") segs[segs.length - 1] += " ";
        else walk(c);
      }
    };
    walk(p);
    return segs.flatMap((s, i) => (i === 0 ? s.split(GLYPH) : [...s.split(GLYPH)]));
  }

  const tidy = (s) => s.replace(RUNS, " ").replace(/\s+/g, " ").trim();

  /**
   * A line with choice marks, as {label, options}. A mark FOLLOWING its word ("Staff [] Student []": the last piece is empty) means each
   * option is the word before its mark; otherwise each option is the text after its mark.
   */
  function choiceOf(segs) {
    if (segs.length < 2) return { label: tidy(segs[0] || ""), options: [] };
    const last = tidy(segs[segs.length - 1]);
    if (last === "") {
      const head = tidy(segs[0]);
      const m = /^(.*[?:.!])\s*(\S.*)$/.exec(head);
      const label = m ? m[1] : "";
      const first = m ? m[2] : head;
      return { label, options: [first, ...segs.slice(1, -1).map(tidy)].filter(Boolean) };
    }
    return { label: tidy(segs[0]), options: segs.slice(1).map(tidy).filter(Boolean) };
  }

  // ============================================================================
  // MARKS: every answer mechanism at its place
  // ============================================================================

  function collectMarks(body, idx) {
    const marks = []; // {kind, controlKind?, items?, place, key}
    const isStructural = (sdt) => {
      const pr = kid(sdt, "w:sdtPr");
      return !!pr && (kid(pr, "w:docPartObj") || kid(pr, "w:docPartList"));
    };
    for (const sdt of all(body, "w:sdt")) {
      if (inFallback(sdt) || isStructural(sdt)) continue;
      const place = idx.placeOfEl(sdt);
      if (!place) continue;
      const kind = sdtKindOf(sdt);
      const items = kind === "dropdown" ? all(sdt, "w:listItem").filter((li) => li.getAttribute("w:value") !== "").map((li) => li.getAttribute("w:displayText") || li.getAttribute("w:value") || "").filter((s) => s && !/^(choose|select) an? item\.?$/i.test(s.trim())) : undefined;
      const placeholder = all(sdt, "w:sdtContent").length ? all(kid(sdt, "w:sdtContent"), "w:t").map((t) => t.textContent).join("") : "";
      marks.push({ kind: ANCHOR_KIND.CONTENT_CONTROL, controlKind: kind === "other" ? "rich-text" : kind, items, place, key: keyOf(place), placeholder });
    }
    for (const ff of all(body, "w:ffData")) {
      if (inFallback(ff)) continue;
      const place = idx.placeOfEl(ff);
      if (!place) continue;
      const kind = kid(ff, "w:checkBox") ? "checkbox" : kid(ff, "w:ddList") ? "dropdown" : kid(ff, "w:textInput") ? "text" : "other";
      marks.push({ kind: ANCHOR_KIND.LEGACY_FIELD, controlKind: kind, place, key: keyOf(place) });
    }
    return marks;
  }

  // ============================================================================
  // LINES: the paragraphs of one container (the body, or one cell), with what each holds
  // ============================================================================

  /** The reader's paragraph record at a place. */
  const exPara = (ex, pl) => (pl.row === null ? ex.blocks[pl.block] : ex.blocks[pl.block].rows[pl.row].cells[pl.cell].paragraphs[pl.paragraph]);

  function makeLine(ex, pl, marksByKey, rawUnderlined, pElOf) {
    const para = exPara(ex, pl);
    const marks = marksByKey.get(keyOf(pl)) || [];
    let text = String(para.text || "");
    for (const m of marks) if (m.placeholder) text = text.replace(m.placeholder, " ");
    const glyphs = para.tickGlyphs || 0;
    const shapes = para.tickShapes || 0;
    const runs = (text.match(RUNS) || []).length + (rawUnderlined.get(keyOf(pl)) || 0);
    const label = text.replace(GLYPH_G, " ").replace(RUNS, " ").replace(/\s+/g, " ").trim();
    const checkboxes = marks.filter((m) => m.kind === ANCHOR_KIND.CONTENT_CONTROL && m.controlKind === "checkbox").length;
    // Choice marks (glyphs and checkbox controls) split the text; a line with none has one piece.
    const segs = glyphs + checkboxes > 0 ? (checkboxes > 0 && pElOf.get(keyOf(pl)) ? rawSegments(pElOf.get(keyOf(pl))) : text.split(GLYPH)) : [text];
    const startsWithMark = segs.length > 1 && tidy(segs[0]) === "";
    return { place: pl, key: keyOf(pl), text, label, glyphs, shapes, runs, marks, checkboxes, segs, startsWithMark, empty: !!para.empty && marks.length === 0 && !glyphs && !shapes, para };
  }

  const hasAnswer = (l) => l.marks.length > 0 || l.glyphs > 0 || l.shapes > 0 || l.runs > 0;
  const choiceMarks = (l) => l.glyphs + l.shapes + l.checkboxes;
  /** An option line: choice marks, and either it starts with a mark or its words are short ("Yes", "No") and ask nothing. */
  const optionLike = (l) => {
    if (choiceMarks(l) === 0) return false;
    if (l.startsWithMark) return true;
    // The words before the first mark (the whole text, when the marks are drawn boxes): short and not asking anything.
    const pre = l.segs.length > 1 ? tidy(l.segs[0]) : l.label;
    return pre.length <= SHORT_OPTION_MAX && !LABEL_END.test(pre);
  };
  /** The option words of a line of choice marks. */
  const lineOptions = (l) => (l.glyphs + l.checkboxes > 0 ? choiceOf(l.segs).options : l.shapes > 0 && l.label && l.label.length <= SHORT_OPTION_MAX ? [l.label] : []);

  /** "YesNo" or "Yes No" glued into one option: split it when every part is a typed choice word. Anything else is left as found. */
  function unglueOptionWords(o) {
    const parts = String(o).replace(/([a-z])([A-Z])/g, "$1 $2").split(/\s+/).filter(Boolean);
    return parts.length >= 2 && parts.every((w) => OPTION_WORD.test(w)) ? parts : [o];
  }

  /** The labels of the fields in ONE paragraph that holds several answer runs ("Alpha ____ Bravo ____"): the words before each run. */
  function fieldLabelsOf(p) {
    const labels = [];
    let current = "";
    const cut = () => {
      labels.push(tidy(current));
      current = "";
    };
    for (const r of all(p, "w:r")) {
      if (inFallback(r) || ancestor(r, "w:sdt")) continue;
      const text = all(r, "w:t").map((t) => t.textContent).join("");
      const u = kid(kid(r, "w:rPr"), "w:u");
      const underlinedBlank = !!u && u.getAttribute("w:val") !== "none" && rawBlank(text) && (all(r, "w:tab").length > 0 || text.length >= MIN_UNDERLINED_BLANK_CHARS);
      if (underlinedBlank) {
        cut();
        continue;
      }
      const parts = text.split(new RegExp(RUNS.source));
      parts.forEach((part, i) => {
        current += part;
        if (i < parts.length - 1) cut();
      });
      if (all(r, "w:tab").length && !text) current += " ";
    }
    return labels.filter(Boolean);
  }

  // ============================================================================
  // TYPE AND CONFIDENCE
  // ============================================================================

  function typeFor({ label, anchorKind, mark, options, choiceCount, emptyRepeats, blankParas, headingText, columnHeading = null }) {
    const L = label || "";
    if (anchorKind === ANCHOR_KIND.TYPED_CHOICE_WORDS) {
      const words = (options || []).map((o) => o.trim().toLowerCase());
      if (words.length === 2 && words.includes("yes") && words.includes("no")) return { type: ANSWER_TYPE.YES_NO, rule: "T-typed-yes-no", conf: CONFIDENCE.HIGH };
      return { type: ANSWER_TYPE.SINGLE_CHOICE, rule: "T-typed-words-single", conf: CONFIDENCE.MEDIUM };
    }
    // A row of choice marks (glyphs, drawn boxes, or checkbox controls): a choice question.
    const checkboxGroup = mark && mark.controlKind === "checkbox" && choiceCount >= 2;
    if (anchorKind === ANCHOR_KIND.TICK_GLYPH || anchorKind === ANCHOR_KIND.DRAWN_BOX || checkboxGroup) {
      const opts = (options || []).map((o) => o.trim().toLowerCase().replace(/[.,;:]+$/, ""));
      const named = opts.length === choiceCount;
      if (choiceCount >= 2 && opts.length === 2 && opts.includes("yes") && opts.includes("no")) return { type: ANSWER_TYPE.YES_NO, rule: "T-two-marks-yes-no", conf: CONFIDENCE.HIGH };
      if (choiceCount >= 2 && WORDS.several.test(L)) return { type: ANSWER_TYPE.SEVERAL_CHOICES, rule: "T-marks-several-word", conf: named ? CONFIDENCE.MEDIUM : CONFIDENCE.LOW };
      if (choiceCount >= 2) return { type: ANSWER_TYPE.SINGLE_CHOICE, rule: "T-marks-default-single", conf: named ? CONFIDENCE.MEDIUM : CONFIDENCE.LOW };
      if (!checkboxGroup && anchorKind !== ANCHOR_KIND.CONTENT_CONTROL) return { type: ANSWER_TYPE.YES_NO, rule: "T-lone-mark", conf: CONFIDENCE.MEDIUM };
    }
    // Controls and fields carry their own type.
    if (mark && mark.kind === ANCHOR_KIND.CONTENT_CONTROL) {
      if (mark.controlKind === "date") return { type: ANSWER_TYPE.DATE, rule: "T-control-date", conf: CONFIDENCE.HIGH };
      if (mark.controlKind === "checkbox") return { type: ANSWER_TYPE.YES_NO, rule: "T-control-checkbox", conf: CONFIDENCE.HIGH };
      if (mark.controlKind === "dropdown") return { type: ANSWER_TYPE.SINGLE_CHOICE, rule: "T-control-dropdown", conf: CONFIDENCE.HIGH, choices: mark.items || [] };
    }
    if (mark && mark.kind === ANCHOR_KIND.LEGACY_FIELD) {
      if (mark.controlKind === "checkbox") return { type: ANSWER_TYPE.YES_NO, rule: "T-legacy-checkbox", conf: CONFIDENCE.HIGH };
      if (mark.controlKind === "dropdown") return { type: ANSWER_TYPE.SINGLE_CHOICE, rule: "T-legacy-dropdown", conf: CONFIDENCE.MEDIUM };
    }
    // Label words, then the answer place's size, then the default.
    const textConf = mark && mark.kind === ANCHOR_KIND.CONTENT_CONTROL && mark.controlKind === "text" ? CONFIDENCE.HIGH : CONFIDENCE.MEDIUM;
    if (WORDS.signature.test(L)) return { type: ANSWER_TYPE.SIGNATURE, rule: "T-word-signature", conf: CONFIDENCE.MEDIUM };
    if (WORDS.email.test(L)) return { type: ANSWER_TYPE.EMAIL, rule: "T-word-email", conf: CONFIDENCE.MEDIUM };
    if (WORDS.phone.test(L)) return { type: ANSWER_TYPE.PHONE, rule: "T-word-phone", conf: CONFIDENCE.MEDIUM };
    if (WORDS.date.test(L)) return { type: ANSWER_TYPE.DATE, rule: "T-word-date", conf: CONFIDENCE.MEDIUM };
    if (WORDS.yesNo.test(L)) return { type: ANSWER_TYPE.YES_NO, rule: "T-word-yes-no", conf: CONFIDENCE.MEDIUM };
    if (WORDS.number.test(L)) return { type: ANSWER_TYPE.NUMBER, rule: "T-word-number", conf: CONFIDENCE.MEDIUM };
    // WF-11f: the words of a COLUMN HEADING (columnHeading is set only where L is a heading over blank cells).
    if (columnHeading && WORDS.numberHeading.test(L)) return { type: ANSWER_TYPE.NUMBER, rule: "T-word-number-heading", conf: CONFIDENCE.MEDIUM };
    if (columnHeading && /\?\s*$/.test(L) && (columnHeading.nextIfYes || columnHeading.split)) return { type: ANSWER_TYPE.YES_NO, rule: "T-heading-question-yes-no", conf: CONFIDENCE.MEDIUM, choices: ["Yes", "No"] };
    if (WORDS.numberWeak.test(L)) return { type: ANSWER_TYPE.SHORT_TEXT, rule: "T-word-number-weak", conf: CONFIDENCE.LOW };
    if (WORDS.signature.test(headingText || "")) return { type: ANSWER_TYPE.SIGNATURE, rule: "T-heading-signature", conf: CONFIDENCE.MEDIUM };
    if (anchorKind === ANCHOR_KIND.NONE_FOUND) return { type: ANSWER_TYPE.NONE, rule: "T-no-anchor", conf: CONFIDENCE.LOW };
    const two = twoOptionsOf(L);
    if (two) return { type: ANSWER_TYPE.SINGLE_CHOICE, rule: "T-label-names-two-options", conf: CONFIDENCE.MEDIUM, choices: two };
    const providesLong = WORDS.providePhrase.test(L) && L.length > SHORT_PROVIDE_LABEL_MAX;
    if (WORDS.long.test(L) || providesLong || (emptyRepeats || 0) >= 2 || (blankParas || 0) >= 2) return { type: ANSWER_TYPE.LONG_TEXT, rule: "T-long-word-or-height", conf: CONFIDENCE.MEDIUM };
    if (mark && mark.kind === ANCHOR_KIND.CONTENT_CONTROL && mark.controlKind === "text") return { type: ANSWER_TYPE.SHORT_TEXT, rule: "T-control-text", conf: textConf };
    return { type: ANSWER_TYPE.SHORT_TEXT, rule: "T-default-short", conf: CONFIDENCE.MEDIUM };
  }

  // ============================================================================
  // THE BUILDER
  // ============================================================================

  function buildFillMapFrom(ex, dom) {
    const body = all(dom, "w:body")[0];
    const idx = indexBody(body, ex);
    const marks = collectMarks(body, idx);
    const marksByKey = new Map();
    for (const m of marks) marksByKey.set(m.key, [...(marksByKey.get(m.key) || []), m]);
    const rawUnderlined = new Map();
    for (const [p, pl] of idx.placeOfP) {
      const n = underlinedBlankRuns(p);
      if (n) rawUnderlined.set(keyOf(pl), n);
    }

    const questions = [];
    const claimed = new Set(); // mark keys (kind:key) claimed by a question
    const consumedLines = new Set();
    const claim = (...kinds) => kinds.forEach((k) => claimed.add(k));
    const lastHeadingBefore = (block) => {
      for (let b = block; b >= 0; b -= 1) if (ex.blocks[b].type === "paragraph" && ex.blocks[b].headingLevel > 0) return b;
      return null;
    };

    const lineMark = (l) => l.marks.find((m) => m.kind === ANCHOR_KIND.CONTENT_CONTROL) || l.marks.find((m) => m.kind === ANCHOR_KIND.LEGACY_FIELD) || null;
    const anchorKindOfLine = (l) => (lineMark(l) ? lineMark(l).kind : l.glyphs > 0 ? ANCHOR_KIND.TICK_GLYPH : l.shapes > 0 ? ANCHOR_KIND.DRAWN_BOX : l.runs > 0 ? ANCHOR_KIND.UNDERSCORES_OR_DOTS : null);
    const claimLine = (l) => {
      l.marks.forEach((m) => claim(`mark:${m.kind}:${l.key}:${m.controlKind}`));
      if (l.glyphs) claim(`glyph:${l.key}`);
      if (l.shapes) claim(`shape:${l.key}`);
    };
    const pElOf = new Map();
    for (const [p, pl] of idx.placeOfP) pElOf.set(keyOf(pl), p);
    const mk = (pl) => makeLine(ex, pl, marksByKey, rawUnderlined, pElOf);
    const placesOf = (l) => choiceMarks(l) || l.marks.length || l.runs;

    const push = (q) => {
      q.id = `q${questions.length + 1}`;
      questions.push(q);
    };

    /** Build an entry from a label and the lines that answer it. */
    function emit({ label, headingBlock, lines, anchorKind, extra = {}, sourcePrefix, anchorConf, via }) {
      const first = lines[0];
      const mark = first ? lineMark(first) : null;
      const choiceCount = extra.choiceCount !== undefined ? extra.choiceCount : lines.reduce((n, l) => n + choiceMarks(l), 0);
      let options = extra.options || [];
      if (!options.length && choiceCount > 0) options = lines.flatMap(lineOptions);
      options = options.flatMap(unglueOptionWords);
      const headingText = headingBlock !== null && headingBlock !== undefined && ex.blocks[headingBlock] ? ex.blocks[headingBlock].text : "";
      // `typeLabel` lets a split field be typed from its column heading while its question text names the row too.
      let t = typeFor({ label: extra.typeLabel !== undefined ? extra.typeLabel : label, anchorKind, mark, options, choiceCount, emptyRepeats: extra.emptyRepeats, blankParas: extra.blankParas, headingText, columnHeading: extra.columnHeading || null });
      // f-type-from-header: a single blank cell whose row label only reached the default takes its type from its column heading too.
      // WF-11g g-type-from-header: the cell above counts as a heading only when it does not hold typed choice words (another question's answer place).
      const headerIsHeading = !TYPED_CHOICE.test((extra.headerFallback || "").trim());
      if (extra.headerFallback && headerIsHeading && t.rule === "T-default-short") {
        const fromHeader = typeFor({ label: extra.headerFallback, anchorKind, mark, options, choiceCount, emptyRepeats: extra.emptyRepeats, blankParas: extra.blankParas, headingText, columnHeading: { nextIfYes: false, split: false } });
        if (fromHeader.rule !== "T-default-short") t = { ...fromHeader, rule: `T-from-header ${fromHeader.rule}` };
      }
      const choices = t.choices || (t.type === ANSWER_TYPE.SINGLE_CHOICE || t.type === ANSWER_TYPE.SEVERAL_CHOICES || t.type === ANSWER_TYPE.YES_NO ? options : []);
      const pl = first ? first.place : extra.place || { block: null, row: null, cell: null, paragraph: null };
      // f-placeholder-header: a heading that is only dots is a spare column; the entry stays (its cells are still places) but carries no false label.
      // WF-11g g-placeholder-header: never on an underscores-or-dots answer line (that is an answer place, not a heading).
      const isAnswerLine = anchorKind === ANCHOR_KIND.UNDERSCORES_OR_DOTS;
      const questionText = !isAnswerLine && DOTS_ONLY.test(label) ? PLACEHOLDER_LABEL : label;
      push({
        question: questionText,
        heading: headingBlock,
        answerType: t.type,
        choices,
        anchor: { block: pl.block, row: pl.row, cell: pl.cell, paragraph: pl.paragraph, kind: anchorKind, ...(mark ? { controlKind: mark.controlKind } : {}), ...(extra.places ? { places: extra.places } : {}), ...(extra.repeats ? { repeats: extra.repeats } : {}), ...(extra.nested ? { nested: extra.nested } : {}) },
        ...(extra.group ? { group: extra.group } : {}),
        source: `${via}; ${t.rule}${extra.dotsLineLabel ? "; h-dots-line-label" : ""}`,
        confidence: minConf(anchorConf, t.conf),
      });
    }

    /**
     * WF-11h h-dots-line-label: for an underscores-or-dots entry in a cell whose own label is dots only, the nearest non-blank line above it in the same cell
     * that ends in a colon. Plain lines between are passed over. Returns null (no change) when the entry is not in a cell, or no such line exists.
     */
    function dotsLineLabelFor(lines, i, label, kind, inCell) {
      if (!inCell || kind !== ANCHOR_KIND.UNDERSCORES_OR_DOTS || !label || !DOTS_ONLY.test(label)) return null;
      for (let k = i - 1; k >= 0; k -= 1) {
        const above = lines[k];
        if (above.empty || !String(above.text || "").trim()) continue;
        if (/:\s*$/.test(above.text) && above.label) return above.label;
      }
      return null;
    }

    // ---- a container's lines (the body's paragraphs, or one cell's paragraphs) ----
    let introsToTable = 0;
    let strayShapesSkipped = 0;
    let directoryRowsSkipped = 0;
    function processLines(lines, { inCell, headingBlock, followedByTable = false, beforeHeading = false }) {
      for (let i = 0; i < lines.length; i += 1) {
        const l = lines[i];
        if (consumedLines.has(l.key)) continue;
        const answer = hasAnswer(l);
        const label = l.label;
        // An option line (starts with a mark, or short words beside a mark) or an answer-only line has its label above; a line with its own label and answer is a question by itself.
        const optionOrBare = optionLike(l) || !label;
        if (answer && label && !optionOrBare) {
          // Label and answer on the same line.
          const kind = anchorKindOfLine(l);
          let labelUsed = label;
          let extraOptions = [];
          if (choiceMarks(l) > 0 && l.glyphs + l.checkboxes > 0) {
            const ch = choiceOf(l.segs);
            labelUsed = ch.label || label;
            extraOptions = ch.options;
          }
          claimLine(l);
          consumedLines.add(l.key);
          // Several answer runs in one paragraph ("Alpha ____ Bravo ____"): one entry per field, each labelled by the words before its run.
          if (kind === ANCHOR_KIND.UNDERSCORES_OR_DOTS && l.runs >= 2 && pElOf.get(l.key)) {
            const fields = fieldLabelsOf(pElOf.get(l.key));
            if (fields.length >= 2) {
              for (const f of fields) emit({ label: f, headingBlock, lines: [l], anchorKind: kind, extra: { places: 1 }, anchorConf: CONFIDENCE.MEDIUM, via: "R-split-fields-in-one-paragraph underscores-or-dots" });
              continue;
            }
          }
          const conf = kind === ANCHOR_KIND.UNDERSCORES_OR_DOTS ? CONFIDENCE.MEDIUM : CONFIDENCE.HIGH;
          const lineLabel = dotsLineLabelFor(lines, i, labelUsed, kind, inCell);
          emit({ label: lineLabel === null ? labelUsed : lineLabel, headingBlock, lines: [l], anchorKind: kind, extra: { places: placesOf(l), options: extraOptions, dotsLineLabel: lineLabel !== null }, anchorConf: conf, via: `R-same-line ${kind}` });
          continue;
        }
        if (answer && optionOrBare) {
          // An answer-only line, or a line of options: gather the run of such lines, then find the label above.
          const group = [l];
          let j = i + 1;
          while (j < lines.length && hasAnswer(lines[j]) && (optionLike(lines[j]) || !lines[j].label) && !consumedLines.has(lines[j].key)) {
            group.push(lines[j]);
            j += 1;
          }
          let k = i - 1;
          let labelLine = null;
          for (let back = 0; back < LOOKBACK_LINES && k >= 0; back += 1, k -= 1) {
            if (consumedLines.has(lines[k].key) || hasAnswer(lines[k]) || lines[k].empty) continue;
            labelLine = lines[k];
            break;
          }
          const kind = anchorKindOfLine(l);
          // A drawn box in the body with no text on its line and no label above it is a stray shape, not a question. It is left unclaimed.
          if (!inCell && (!labelLine || !labelLine.label) && kind === ANCHOR_KIND.DRAWN_BOX && group.every((g) => !g.label)) {
            group.forEach((g) => consumedLines.add(g.key));
            strayShapesSkipped += 1;
            continue;
          }
          group.forEach((g) => {
            claimLine(g);
            consumedLines.add(g.key);
          });
          const ownLabelText = labelLine ? labelLine.label : "";
          const dotsLabel = dotsLineLabelFor(lines, i, ownLabelText, kind, inCell);
          const labelText = dotsLabel === null ? ownLabelText : dotsLabel;
          if (labelLine) consumedLines.add(labelLine.key);
          const places = group.reduce((n, g) => n + placesOf(g), 0);
          const conf = labelLine ? (LABEL_END.test(labelLine.label) ? CONFIDENCE.HIGH : CONFIDENCE.MEDIUM) : CONFIDENCE.LOW;
          emit({ label: labelText, headingBlock, lines: group, anchorKind: kind, extra: { places, dotsLineLabel: dotsLabel !== null }, anchorConf: kind === ANCHOR_KIND.UNDERSCORES_OR_DOTS ? minConf(CONFIDENCE.MEDIUM, conf) : conf, via: `R-answer-lines-under-label ${kind}${labelLine ? "" : " (no label found)"}` });
          continue;
        }
        // A label (with at most blank lines after it) that sits right before a table introduces that table: its answers are the table's, not its own.
        if (label && !answer && followedByTable && lines.slice(i + 1).every((x) => x.empty)) {
          consumedLines.add(l.key);
          introsToTable += 1;
          continue;
        }
        // A label in a cell, not ending in a colon or question mark, followed by a run of empty paragraphs in the same cell: a writing area.
        if (inCell && label && !answer && !LABEL_END.test(label) && !TYPED_CHOICE.test(label) && !OPTION_WORD.test(label)) {
          let reps = 0;
          while (lines[i + 1 + reps] && lines[i + 1 + reps].empty && !consumedLines.has(lines[i + 1 + reps].key)) reps += 1;
          if (reps >= WRITING_LINES_MIN) {
            for (let r = 0; r < reps; r += 1) consumedLines.add(lines[i + 1 + r].key);
            consumedLines.add(l.key);
            emit({ label, headingBlock, lines: [lines[i + 1]], anchorKind: ANCHOR_KIND.EMPTY_PARAGRAPH, extra: { emptyRepeats: reps, repeats: reps }, anchorConf: CONFIDENCE.LOW, via: "R-cell-label-then-writing-lines" });
            continue;
          }
        }
        // A label with no answer on its line: look at the line after.
        if (label && !answer && LABEL_END.test(label)) {
          const next = lines[i + 1];
          // f-list-question: a list item ending in a question mark, with no answer place on its line, is a sample question in a body list, not a question for the person filling the form.
          if (!inCell && l.para.list && /\?\s*$/.test(label)) {
            consumedLines.add(l.key);
            continue;
          }
          // WF-11f, body lines only. A short colon label whose next line is another short colon label or a note in brackets is a label line: the answer is a new run after it.
          const isShortColon = (x) => x && !consumedLines.has(x.key) && !x.empty && !hasAnswer(x) && !!x.label && /:\s*$/.test(x.label) && x.label.length <= LONG_LABEL_MAX;
          const isBracketNote = (x) => x && !consumedLines.has(x.key) && !x.empty && !hasAnswer(x) && BRACKET_NOTE.test(x.label.trim());
          const colonLabel = /:\s*$/.test(label);
          if (!inCell && colonLabel && label.length <= LONG_LABEL_MAX && (isShortColon(next) || isBracketNote(next))) {
            consumedLines.add(l.key);
            emit({ label, headingBlock, lines: [], anchorKind: ANCHOR_KIND.LABEL_LINE, extra: { place: l.place }, anchorConf: CONFIDENCE.MEDIUM, via: "R-label-line-no-space" });
            continue;
          }
          // f-colon-introduces: a body colon line whose next line is ordinary text introduces that text and asks nothing.
          if (!inCell && colonLabel && next && !consumedLines.has(next.key) && !next.empty && !hasAnswer(next) && !!next.label && !isShortColon(next) && !isBracketNote(next)) {
            consumedLines.add(l.key);
            continue;
          }
          // f-spacing-before-heading (ruling 60): body empty paragraphs that run to a heading are spacing, never an answer place and never asked.
          const spacingBeforeHeading = !inCell && beforeHeading && lines.slice(i + 1).every((x) => x.empty);
          if (next && !consumedLines.has(next.key) && next.empty && spacingBeforeHeading) {
            lines.slice(i + 1).forEach((x) => consumedLines.add(x.key));
          } else if (next && !consumedLines.has(next.key) && next.empty) {
            let reps = 0;
            while (lines[i + 1 + reps] && lines[i + 1 + reps].empty) reps += 1;
            for (let r = 0; r < reps; r += 1) consumedLines.add(lines[i + 1 + r].key);
            consumedLines.add(l.key);
            emit({ label, headingBlock, lines: [next], anchorKind: ANCHOR_KIND.EMPTY_PARAGRAPH, extra: { emptyRepeats: reps, repeats: reps }, anchorConf: CONFIDENCE.MEDIUM, via: "R-empty-paragraph-after-label" });
            continue;
          }
          const lastOfContainer = lines.slice(i + 1).every((x) => x.empty);
          // A colon label alone under an empty line in a cell ("Alpha:" with the answer space above it): the empty line is the answer place.
          const above = lines[i - 1];
          if (inCell && above && above.empty && !consumedLines.has(above.key) && lastOfContainer && label.length <= LONG_LABEL_MAX) {
            consumedLines.add(l.key);
            consumedLines.add(above.key);
            emit({ label, headingBlock, lines: [above], anchorKind: ANCHOR_KIND.EMPTY_PARAGRAPH, extra: { emptyRepeats: 1, repeats: 1 }, anchorConf: CONFIDENCE.MEDIUM, via: "R-label-under-empty-line" });
            continue;
          }
          // A colon label that ends a cell with other content and nothing to answer in: a question with no answer place.
          if (inCell && /:\s*$/.test(label) && lastOfContainer && label.length <= LONG_LABEL_MAX && lines.length > 1) {
            consumedLines.add(l.key);
            emit({ label, headingBlock, lines: [], anchorKind: ANCHOR_KIND.NONE_FOUND, extra: { place: l.place }, anchorConf: CONFIDENCE.LOW, via: "R-cell-colon-label-without-answer" });
            continue;
          }
          // A colon line that sits straight before a heading leads into the section; it asks nothing.
          const leadsIntoHeading = beforeHeading && lastOfContainer && /:\s*$/.test(label);
          if (leadsIntoHeading && !inCell) consumedLines.add(l.key);
          if (!inCell && !leadsIntoHeading && (/\?\s*$/.test(label) || (/:\s*$/.test(label) && label.length <= LONG_LABEL_MAX))) {
            consumedLines.add(l.key);
            emit({ label, headingBlock, lines: [], anchorKind: ANCHOR_KIND.NONE_FOUND, extra: { place: l.place }, anchorConf: CONFIDENCE.LOW, via: /\?\s*$/.test(label) ? "R-question-mark-without-answer" : "R-colon-label-without-answer" });
          }
        }
      }
    }

    // ---- tables ----
    function processTable(b, headingBlock) {
      const tbl = ex.blocks[b];
      const tcEls = [];
      childElements(idx.tops[b], "w:tr").forEach((tr) => tcEls.push(rowCellEls(tr)));
      const grid = tbl.rows.map((row) => {
        let col = 0;
        return row.cells.map((c) => {
          const start = col;
          col += c.gridSpan || 1;
          return start;
        });
      });
      const linesOf = (r, c) => tbl.rows[r].cells[c].paragraphs.map((_, k) => mk({ block: b, row: r, cell: c, paragraph: k }));
      const info = tbl.rows.map((row, r) =>
        row.cells.map((cell, c) => {
          const lines = linesOf(r, c);
          const text = lines.map((l) => l.label).filter(Boolean).join(" ");
          const hasMarks = lines.some(hasAnswer);
          const lead = lines.find((l) => l.text.trim() !== "" || hasAnswer(l));
          const optionCell = !!lead && optionLike(lead);
          const controlOnly = lines.some((l) => l.marks.length) && !text;
          const blankCell = !text && !hasMarks && cell.nestedTables === 0 && cell.vMerge !== "continue";
          return { lines, text, hasMarks, optionCell, controlOnly, blankCell, vcont: cell.vMerge === "continue", answerCell: blankCell || optionCell || controlOnly };
        })
      );
      const claimedCells = new Set();
      const cellKey = (r, c) => `${r}.${c}`;
      /** The cell of row rr that covers grid column col (a merged cell covers several). */
      const cellCovering = (rr, col) => tbl.rows[rr].cells.findIndex((cc, k) => grid[rr][k] <= col && col < grid[rr][k] + (cc.gridSpan || 1));

      // Rows holding a literal email address are data (a contact directory), not a form to fill.
      const directoryRows = new Set();
      tbl.rows.forEach((row, r) => row.cells.forEach((_, c) => EMAIL_ADDRESS.test(info[r][c].text) && directoryRows.add(r)));

      // A cell of option text and boxes whose own words are not a question, under a cell that ends in a colon or question mark: the cell above is the label.
      const labelFromAbove = new Map();
      const consumedAbove = new Set();
      tbl.rows.forEach((row, r) => {
        if (r === 0) return;
        row.cells.forEach((_, c) => {
          const ci = info[r][c];
          if (ci.vcont || ci.answerCell || !ci.hasMarks || !ci.text || LABEL_END.test(ci.text.trim())) return;
          const ac = cellCovering(r - 1, grid[r][c]);
          if (ac < 0) return;
          const a = info[r - 1][ac];
          const right = info[r - 1][ac + 1];
          if (a.vcont || a.hasMarks || !a.text || !LABEL_END.test(a.text.trim()) || (right && right.answerCell)) return;
          labelFromAbove.set(cellKey(r, c), { r: r - 1, c: ac, text: a.text });
          consumedAbove.add(cellKey(r - 1, ac));
        });
      });
      const optionCellsDone = new Set();

      // pass 1: a label cell with answer cells to its right
      tbl.rows.forEach((row, r) => {
        row.cells.forEach((cell, c) => {
          const ci = info[r][c];
          if (ci.vcont || ci.answerCell || !ci.text) return;
          if (directoryRows.has(r)) {
            directoryRowsSkipped += 1;
            return;
          }
          if (consumedAbove.has(cellKey(r, c)) || optionCellsDone.has(cellKey(r, c))) return;
          // answer in the label's own cell
          if (ci.hasMarks) {
            const above = labelFromAbove.get(cellKey(r, c));
            if (above) {
              const lines = ci.lines.filter(hasAnswer);
              lines.forEach((l) => {
                claimLine(l);
                consumedLines.add(l.key);
              });
              const kind = anchorKindOfLine(lines[0]);
              emit({ label: above.text, headingBlock, lines, anchorKind: kind, extra: { places: lines.reduce((n, l) => n + placesOf(l), 0) }, anchorConf: CONFIDENCE.MEDIUM, via: `R-option-cell-label-from-above ${kind}` });
              return;
            }
            processLines(ci.lines, { inCell: true, headingBlock });
            return;
          }
          const answers = [];
          for (let j = c + 1; j < row.cells.length && info[r][j].answerCell && !claimedCells.has(cellKey(r, j)); j += 1) answers.push(j);
          if (!answers.length) {
            // The next cell holds typed choice words ("Yes / No"): the cell is the exact place, and the write is a choice of words.
            const next = info[r][c + 1];
            if (next && !next.vcont && !claimedCells.has(cellKey(r, c + 1)) && TYPED_CHOICE.test(next.text.trim())) {
              claimedCells.add(cellKey(r, c + 1));
              emit({ label: ci.text, headingBlock, lines: [], anchorKind: ANCHOR_KIND.TYPED_CHOICE_WORDS, extra: { place: { block: b, row: r, cell: c + 1, paragraph: 0 }, options: next.text.trim().split(/\s*[\/,|]\s*/).filter(Boolean) }, anchorConf: CONFIDENCE.MEDIUM, via: "R-row-label-then-typed-choice-words" });
              return;
            }
            // The next cell holds only a format hint ("(dd/mm/yyyy)"): the cell is the answer place, and the write replaces the hint.
            if (next && !next.vcont && !next.hasMarks && !claimedCells.has(cellKey(r, c + 1)) && HINT_CELL.test(next.text.trim())) {
              claimedCells.add(cellKey(r, c + 1));
              const hintParagraph = Math.max(0, next.lines.findIndex((l) => l.label));
              emit({ label: ci.text, headingBlock, lines: [], anchorKind: ANCHOR_KIND.HINT_TEXT_CELL, extra: { place: { block: b, row: r, cell: c + 1, paragraph: hintParagraph } }, anchorConf: CONFIDENCE.MEDIUM, via: "R-row-label-then-hint-cell" });
              return;
            }
            // The next cells each START with a typed choice word ("Yes", "No"), with or without a drawn box: they are the options of the label's question.
            const optCells = [];
            for (let j = c + 1; j < row.cells.length; j += 1) {
              const first = info[r][j].lines.find((l) => l.label);
              if (info[r][j].vcont || claimedCells.has(cellKey(r, j)) || !first || !OPTION_WORD.test(first.label.trim())) break;
              optCells.push({ j, first });
            }
            if (optCells.length >= 2) {
              optCells.forEach(({ j }) => {
                claimedCells.add(cellKey(r, j));
                optionCellsDone.add(cellKey(r, j));
              });
              const words = optCells.map((o) => o.first.label.trim().replace(/[.:]$/, ""));
              // Only a box on the option word's own line belongs to this question; boxes further down the cell answer something else.
              const boxLines = optCells.map((o) => o.first).filter((l) => l.shapes > 0 || l.glyphs > 0 || l.marks.length > 0);
              if (boxLines.length) {
                boxLines.forEach((l) => {
                  claimLine(l);
                  consumedLines.add(l.key);
                });
                const kind = anchorKindOfLine(boxLines[0]);
                emit({ label: ci.text, headingBlock, lines: boxLines, anchorKind: kind, extra: { places: boxLines.length, options: words, choiceCount: optCells.length }, anchorConf: CONFIDENCE.MEDIUM, via: `R-row-label-then-option-word-cells ${kind}` });
              } else {
                optCells.forEach((o) => consumedLines.add(o.first.key));
                emit({ label: ci.text, headingBlock, lines: [], anchorKind: ANCHOR_KIND.TYPED_CHOICE_WORDS, extra: { place: optCells[0].first.place, options: words, places: optCells.length }, anchorConf: CONFIDENCE.MEDIUM, via: "R-row-label-then-option-word-cells typed-choice-words" });
              }
              optCells.forEach((o) => consumedLines.add(o.first.key));
              // Anything else in those cells (a follow-up line such as "If yes, please say:") is read on its own.
              optCells.forEach((o) => processLines(info[r][o.j].lines, { inCell: true, headingBlock }));
              return;
            }
            // Otherwise the label may have empty paragraphs after it in its own cell.
            processLines(ci.lines, { inCell: true, headingBlock });
            return;
          }
          answers.forEach((j) => claimedCells.add(cellKey(r, j)));
          const firstAns = info[r][answers[0]];
          const markCells = answers.filter((j) => info[r][j].hasMarks);
          const place = { block: b, row: r, cell: answers[0], paragraph: 0 };
          if (markCells.length) {
            // A cell listing several items, beside a cell with one lone box per item: one entry per item, in order.
            const itemLines = ci.lines.filter((l) => l.label && !hasAnswer(l));
            const itemBoxes = markCells.length === 1 ? info[r][markCells[0]].lines.filter(hasAnswer) : [];
            if (itemLines.length >= 2 && itemBoxes.length === itemLines.length && itemBoxes.every((l) => !l.label)) {
              itemBoxes.forEach((box, k) => {
                claimLine(box);
                consumedLines.add(box.key);
                const kind = anchorKindOfLine(box);
                emit({ label: itemLines[k].label, headingBlock, lines: [box], anchorKind: kind, extra: { places: placesOf(box) }, anchorConf: CONFIDENCE.MEDIUM, via: `R-item-list-cell-then-box-cell ${kind}` });
              });
              return;
            }
            const lines = markCells.flatMap((j) => info[r][j].lines.filter(hasAnswer));
            lines.forEach(claimLine);
            const kind = anchorKindOfLine(lines[0]);
            const options = lines.flatMap(lineOptions);
            emit({ label: ci.text, headingBlock, lines, anchorKind: kind, extra: { places: lines.reduce((n, l) => n + placesOf(l), 0), options }, anchorConf: CONFIDENCE.HIGH, via: `R-row-label-then-answer-cell ${kind}` });
            return;
          }
          const headerRow = tbl.rows.findIndex((hr, hi) => hi < r && info[hi].filter((x) => x.text).length >= 2);
          if (answers.length === 1) {
            const blankParas = firstAns.lines.filter((l) => l.empty || (!l.text.trim() && !hasAnswer(l))).length;
            // WF-11f: the heading over this cell's column, and a label cell that is only a note in brackets (its question is the row above).
            const headCell = headerRow >= 0 ? grid[headerRow].findIndex((s, hi) => s === grid[r][answers[0]] && info[headerRow][hi].text) : -1;
            const headText = headCell >= 0 ? info[headerRow][headCell].text : "";
            let labelText = ci.text;
            if (BRACKET_NOTE.test(ci.text.trim()) && r > 0) {
              const ac = cellCovering(r - 1, grid[r][c]);
              const above = ac >= 0 ? info[r - 1][ac] : null;
              if (above && above.text && !above.hasMarks) labelText = headText ? `${above.text} | ${headText}` : above.text;
            }
            emit({ label: labelText, headingBlock, lines: [], anchorKind: ANCHOR_KIND.BLANK_CELL, extra: { place, blankParas, ...(headText ? { headerFallback: headText } : {}) }, anchorConf: CONFIDENCE.MEDIUM, via: "R-row-label-then-one-blank-cell" });
            return;
          }
          // several blank cells: choices if a header cell above names each column
          const headTexts = headerRow >= 0 ? answers.map((j) => {
            const col = grid[r][j];
            const hc = grid[headerRow].findIndex((s, hi) => s === col && info[headerRow][hi].text);
            return hc >= 0 ? info[headerRow][hc].text : "";
          }) : [];
          const named = headTexts.length === answers.length && headTexts.every(Boolean);
          // f-split-row: each blank cell is its own field, named by the row label and its column heading, typed from the heading. Single choice stays only when every heading is an option word.
          if (named && !headTexts.every((h) => OPTION_WORD.test(h.trim()))) {
            answers.forEach((j, k) => emit({ label: `${ci.text} | ${headTexts[k]}`, headingBlock, lines: [], anchorKind: ANCHOR_KIND.BLANK_CELL, extra: { place: { block: b, row: r, cell: j, paragraph: 0 }, typeLabel: headTexts[k], columnHeading: { nextIfYes: false, split: true }, group: `B${b}.R${r}` }, anchorConf: CONFIDENCE.MEDIUM, via: "R-row-label-then-blank-cells-split-by-header" }));
            return;
          }
          emit({ label: ci.text, headingBlock, lines: [], anchorKind: ANCHOR_KIND.BLANK_CELL, extra: { place, places: answers.length, options: named ? headTexts : [] }, anchorConf: named ? CONFIDENCE.MEDIUM : CONFIDENCE.LOW, via: named ? "R-row-label-then-blank-cells-named-by-header" : "R-row-label-then-several-blank-cells" });
          if (named) questions[questions.length - 1].answerType = ANSWER_TYPE.SINGLE_CHOICE;
        });
      });

      // pass 1b: answer cells that hold marks but no label in the row (a column of tick cells under a header, or a lone control)
      // pass 2: a label cell with an unclaimed blank (or marked) cell below it in the same grid column
      tbl.rows.forEach((row, r) => {
        row.cells.forEach((cell, c) => {
          const ci = info[r][c];
          // f-long-header-box: a long label is allowed when its cell is alone in its row and the cell below is the only cell of the next row (a box under its own question).
          const aloneAboveBox = row.cells.length === 1 && !!tbl.rows[r + 1] && tbl.rows[r + 1].cells.length === 1;
          if (ci.vcont || ci.answerCell || !ci.text || ci.hasMarks || (ci.text.length > MAX_VERTICAL_LABEL_CHARS && !aloneAboveBox) || directoryRows.has(r) || consumedAbove.has(cellKey(r, c))) return;
          if (claimedCells.has(cellKey(r, c)) || !tbl.rows[r + 1]) return;
          const col = grid[r][c];
          // did a right-hand answer already serve this label?
          const rightServed = claimedCells.has(cellKey(r, c + 1));
          if (rightServed) return;
          const below = [];
          for (let rr = r + 1; rr < tbl.rows.length && below.length < MAX_VERTICAL_REPEATS; rr += 1) {
            const cc = grid[rr].findIndex((s) => s === col);
            if (cc < 0 || claimedCells.has(cellKey(rr, cc)) || !info[rr][cc].answerCell) break;
            below.push({ rr, cc });
          }
          if (!below.length) return;
          below.forEach(({ rr, cc }) => claimedCells.add(cellKey(rr, cc)));
          const first = info[below[0].rr][below[0].cc];
          if (first.hasMarks) {
            const lines = first.lines.filter(hasAnswer);
            lines.forEach(claimLine);
            const kind = anchorKindOfLine(lines[0]);
            emit({ label: ci.text, headingBlock, lines, anchorKind: kind, extra: { repeats: below.length }, anchorConf: CONFIDENCE.MEDIUM, via: `R-column-header-then-answer-cells ${kind}` });
          } else {
            // WF-11f: f-type-height-column passes the cell's height to the type rule; columnHeading marks the label as a heading over blank cells (number words, a question heading before "If yes").
            const colExtra = { place: { block: b, row: below[0].rr, cell: below[0].cc, paragraph: 0 }, repeats: below.length };
            // WF-11g g-type-height-column: the column is as tall as its SHORTEST cell, so one tall first cell no longer makes a long answer.
            const blankParasOf = (cell) => cell.lines.filter((l) => l.empty || (!l.text.trim() && !hasAnswer(l))).length;
            colExtra.blankParas = Math.min(...below.map(({ rr, cc }) => blankParasOf(info[rr][cc])));
            colExtra.columnHeading = { nextIfYes: !!info[r][c + 1] && WORDS.ifYes.test(info[r][c + 1].text), split: false };
            emit({ label: ci.text, headingBlock, lines: [], anchorKind: ANCHOR_KIND.BLANK_CELL, extra: colExtra, anchorConf: CONFIDENCE.MEDIUM, via: "R-column-header-then-blank-cells" });
          }
        });
      });

      // pass 3: a marked cell no label claimed. The label is the cell to its left, else the nearest text above in its grid column.
      tbl.rows.forEach((row, r) => {
        row.cells.forEach((cell, c) => {
          const ci = info[r][c];
          if (claimedCells.has(cellKey(r, c)) || !ci.hasMarks) return;
          const open = ci.lines.filter((l) => hasAnswer(l) && !consumedLines.has(l.key));
          if (!open.length) return;
          // a labelled cell was handled in pass 1; only answer-only cells are left here
          if (!ci.answerCell) return;
          let label = c > 0 ? info[r][c - 1].text : "";
          let via = "R-marked-cell-label-from-left";
          if (!label) {
            for (let rr = r - 1; rr >= 0 && !label; rr -= 1) {
              const cc = cellCovering(rr, grid[r][c]);
              if (cc >= 0 && info[rr][cc].text && !info[rr][cc].hasMarks) label = info[rr][cc].text;
            }
            via = "R-marked-cell-label-from-above";
          }
          open.forEach((l) => {
            claimLine(l);
            consumedLines.add(l.key);
          });
          const kind = anchorKindOfLine(open[0]);
          emit({ label, headingBlock, lines: open, anchorKind: kind, extra: { places: open.reduce((n, l) => n + placesOf(l), 0) }, anchorConf: label ? CONFIDENCE.MEDIUM : CONFIDENCE.LOW, via: `${label ? via : "R-marked-cell-no-label"} ${kind}` });
        });
      });

      // f-nested-table: a table INSIDE a cell, read from the raw XML (the reader flattens its non-blank paragraphs into the outer cell and drops the blank ones).
      // Each row of two cells, a label on the left and one blank cell on the right, is one question; the anchor names the nested cell by a path.
      const textOf = (tc) => all(tc, "w:p").filter((p) => !inFallback(p)).map(rawParaText).join(" ");
      tbl.rows.forEach((row, r) =>
        row.cells.forEach((cell, c) => {
          if (!cell.nestedTables || !tcEls[r] || !tcEls[r][c]) return;
          childElements(tcEls[r][c], "w:tbl").forEach((nestedTbl, t) =>
            childElements(nestedTbl, "w:tr").forEach((ntr, nr) => {
              const ntcs = rowCellEls(ntr);
              if (ntcs.length !== 2 || rawBlank(textOf(ntcs[0])) || !rawBlank(textOf(ntcs[1])) || all(ntcs[1], "w:sdt").length || all(ntcs[1], "w:ffData").length) return;
              emit({ label: tidy(textOf(ntcs[0])), headingBlock, lines: [], anchorKind: ANCHOR_KIND.BLANK_CELL, extra: { place: { block: b, row: r, cell: c, paragraph: null }, nested: { table: t, row: nr, cell: 1, paragraph: 0 } }, anchorConf: CONFIDENCE.MEDIUM, via: "R-nested-table-row-label-then-one-blank-cell" });
            })
          );
        })
      );
    }

    // ---- walk the blocks in order ----
    const bodyLines = [];
    const flushBodyLines = (headingBlock, followedByTable = false, beforeHeading = false) => {
      if (bodyLines.length) processLines(bodyLines.splice(0), { inCell: false, headingBlock, followedByTable, beforeHeading });
    };
    let heading = null;
    ex.blocks.forEach((blk, b) => {
      if (blk.type === "paragraph") {
        if (blk.headingLevel > 0) {
          flushBodyLines(heading, false, true);
          heading = b;
          return;
        }
        bodyLines.push(mk({ block: b, row: null, cell: null, paragraph: null }));
        return;
      }
      flushBodyLines(heading, true);
      processTable(b, heading);
    });
    flushBodyLines(heading);

    // ---- marks no question claims ----
    const unclaimed = { control: 0, legacy: 0, glyphParagraph: 0, shapeParagraph: 0 };
    for (const m of marks) {
      if (claimed.has(`mark:${m.kind}:${m.key}:${m.controlKind}`)) continue;
      if (m.kind === ANCHOR_KIND.CONTENT_CONTROL) unclaimed.control += 1;
      else unclaimed.legacy += 1;
    }
    const paragraphPlaces = [];
    ex.blocks.forEach((blk, b) => {
      if (blk.type === "paragraph") paragraphPlaces.push([{ block: b, row: null, cell: null, paragraph: null }, blk]);
      else blk.rows.forEach((row, r) => row.cells.forEach((cell, c) => cell.paragraphs.forEach((p, k) => paragraphPlaces.push([{ block: b, row: r, cell: c, paragraph: k }, p]))));
    });
    for (const [pl, p] of paragraphPlaces) {
      if (p.tickGlyphs > 0 && !claimed.has(`glyph:${keyOf(pl)}`)) unclaimed.glyphParagraph += 1;
      if (p.tickShapes > 0 && !claimed.has(`shape:${keyOf(pl)}`)) unclaimed.shapeParagraph += 1;
    }
    const totals = { controlsRead: marks.filter((m) => m.kind === ANCHOR_KIND.CONTENT_CONTROL).length, legacyRead: marks.filter((m) => m.kind === ANCHOR_KIND.LEGACY_FIELD).length, glyphParagraphs: paragraphPlaces.filter(([, p]) => p.tickGlyphs > 0).length, shapeParagraphs: paragraphPlaces.filter(([, p]) => p.tickShapes > 0).length };
    totals.labelsIntroducingATable = introsToTable;
    totals.strayShapesSkipped = strayShapesSkipped;
    totals.directoryCellsSkipped = directoryRowsSkipped;
    return { questions, unclaimed, totals, alignment: { checks: idx.alignmentChecks, failures: idx.alignmentFailures } };
  }


  // ============================================================================
  // PUBLIC
  // ============================================================================

  /**
   * Read a .docx from bytes and build its question map.
   * @param {ArrayBuffer|Uint8Array} bytes the .docx file
   * @param {{JSZip?: object, DOMParser?: Function}} [deps] looked up on window when missing
   * @returns {Promise<{questions: object[], unclaimed: object, totals: object, alignment: object}>}
   */
  async function buildFillMap(bytes, deps) {
    const { JSZip, DOMParser: DOMParserCtor } = resolveDeps(deps);
    const reader = window.WordForms && window.WordForms.readDocx;
    if (typeof reader !== "function") throw new Error("The Word form map needs the Word file reader (word-forms-read.js), and it is not loaded.");
    // readDocx runs first, so a legacy Word file or an oversized zip is refused before this file inflates anything.
    const extraction = await reader(bytes, deps);
    const zip = await JSZip.loadAsync(bytes);
    const part = zip.file("word/document.xml");
    if (!part) throw new Error("The Word file is damaged: word/document.xml is missing.");
    const dom = parseXml(DOMParserCtor, await part.async("string"), "word/document.xml");
    const map = buildFillMapFrom(extraction, dom);
    logInfo(`mapped ${map.questions.length} questions`);
    return map;
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  window.WordForms = window.WordForms || {};
  for (const [name, fn] of [["buildFillMapFrom", buildFillMapFrom], ["buildFillMap", buildFillMap]]) {
    if (typeof window.WordForms[name] === "function") {
      logWarn(`WordForms.${name} is already published; keeping the first one`);
    } else {
      window.WordForms[name] = fn;
    }
  }
})();
