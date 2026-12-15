/**
 * Word forms - answer places (WF-14c)
 *
 * WordForms.resolvePlaces(dom, map, options) turns a form's question map into the places in the ORIGINAL Word document where an
 * answer can be written, and says why any entry cannot be written. It is the first half of the fill-in path; word-forms-write.js is
 * the second. Neither file is loaded by the page yet (WF-14d wires them in).
 *
 * dom     a parsed word/document.xml (native DOMParser in the browser, xmldom in the Node proof)
 * map     the question map: [{ id, answerType, anchor: { kind, block, row, cell, paragraph, ... }, choices, group }, ...]
 * options { drawnBoxMode }: "B" (default, ruling 72) or "A". Anything else throws an error with code BAD_DRAWN_BOX_MODE.
 *
 * It returns one record per place, in map order. A record whose `kind` is null cannot be written, and `why` says so in structural
 * words only: no form text is ever put in a reason. A written kind carries the DOM nodes it needs (`tc`, `sdt`, `p`, `ps`, ...) and
 * their document-order indexes (`tcIndex`, `sdtIndex`, `pIndex`, ...), which the writer uses to find the same places in the raw XML.
 *
 * It is a port of the proved prototype (.claude/measurements/wf-12t-example-3-shapes/lib-12r.mjs and wf12n-boxes.mjs), with every
 * rule switch frozen on and the proof hooks left out. It reads the parse only; it never writes, fetches or creates a DOM.
 *
 * The private helpers below keep the PROTOTYPE'S meaning, not word-forms-read.js's: `childElements(n)` with no tag returns every child
 * element (the reader's `kids` returns nothing then), `cellsOfRowThroughControls` keeps a cell inside an mc:Fallback copy and returns
 * bare w:tc nodes, and `listItemRecordsOf` returns { display, value, hasDisplayText } and keeps empty items. Do not swap in the
 * reader's helpers of similar names: the results change without any error.
 *
 * @version 1.0.0 (WF-14c)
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
      console.error(`[WordFormsPlaces ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[WordFormsPlaces WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[WordFormsPlaces INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[WordFormsPlaces DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  /** The kinds of answer place. Anything else is skipped by shape, with a reason. */
  const PLACE = Object.freeze({
    CHECKBOX: "checkbox",
    ROW_CONTROL: "row-level-control",
    BLANK_CELL: "blank-cell",
    EMPTY_PARAGRAPH: "empty-paragraph-in-label-cell",
    LONG_BOX: "long-box-first-blank-paragraph",
    LABEL_LINE: "label-line-run",
    NESTED: "nested-cell",
    DOTTED_LINE: "dotted-line-single-run",
    DRAWN_BOX: "drawn-tick-box",
    TAB_LINE: "tab-drawn-line",
    DROPDOWN: "drop-down-list",
    DATE: "date-box",
    WRITING_LINES: "writing-lines-first-empty-paragraph",
    TYPED_CHOICE: "typed-choice-words",
    TICK_GLYPH: "typed-tick-glyph",
    PARAGRAPH_TICK: "paragraph-tick-controls",
    SPACE_ONLY_CELL: "space-only-cell",
  });

  /** The anchor kinds the map builder gives. */
  const ANCHOR = Object.freeze({
    CONTENT_CONTROL: "content-control",
    BLANK_CELL: "blank-cell",
    LABEL_LINE: "label-line",
    EMPTY_PARAGRAPH: "empty-paragraph-after-label",
    DOTS: "underscores-or-dots",
    DRAWN_BOX: "drawn-box",
    TYPED_CHOICE: "typed-choice-words",
    TICK_GLYPH: "tick-glyph",
  });

  /** The family a map entry belongs to, from the map alone (before any shape is looked at). */
  const FAMILY = Object.freeze({
    SINGLE: "single cell",
    SPLIT: "split-row field",
    REPEAT: "repeat-row cell",
    LONG: "long box",
    LABEL: "label line",
    NESTED: "nested cell",
    SIGNATURE: "signature",
    DOTTED: "dotted line",
    DRAWN: "drawn tick box",
    OTHER: "other",
  });

  /** The families of a drawn tick box, from the paragraph it sits in. */
  const BOX_FAMILY = Object.freeze({
    LABELLED: "one box, label text in its paragraph",
    ALONE: "one box, no text in its paragraph",
    SEVERAL: "several boxes in one paragraph",
  });

  /** The drawn-box modes: B takes the drawing out and adds a ticked-box character; A keeps the drawing and adds a mark. */
  const DRAWN_MODE = Object.freeze({ B: "B", A: "A" });
  const DEFAULT_DRAWN_MODE = DRAWN_MODE.B;
  const BAD_DRAWN_BOX_MODE = "BAD_DRAWN_BOX_MODE";

  const SIGNATURE_TYPE = "signature";
  const REPEAT_GROUP_SUFFIX = ".rows";
  const REPEAT_ID_SEPARATOR = "#";

  /** The only date format string the date writer supports (the one form E holds); any other is skipped by name. */
  const DATE_FORMAT_SUPPORTED = Object.freeze(["dd/MM/yyyy"]);

  /** Why a place is skipped, where the reason is a fixed phrase. Reasons are structural and never carry form text. */
  const SIGNATURE_SKIP_REASON = "signature (ruling 56)";
  const DOTTED_OTHER_SHAPE_REASON = "dotted line of another shape (ruling 69)";
  const TAB_LINE_NOT_THE_SHAPE = "tab-drawn line of another shape";
  const BLANK_CELL_HOLDS_RUN = "blank-cell anchor on a cell that holds a run";

  /** U+2610, the empty tick box a typed glyph place holds. */
  const GLYPH_EMPTY = String.fromCodePoint(0x2610);
  /** Every code point that reads as a box or a tick: a paragraph holding one beside a choice already holds an answer. */
  const BOX_OR_TICK = new RegExp(`[${[0x2610, 0x2611, 0x2612, 0x2713, 0x2714, 0x2715, 0x2716, 0x2717, 0x2718].map((c) => String.fromCodePoint(c)).join("")}]`);
  /** The only characters a dotted-line run may hold: dots (full stop, ellipsis, middle dot) and underscores. No space. */
  const DOTS_ONLY = new RegExp(`^[._${String.fromCharCode(0x2026, 0x00b7)}]+$`);
  /** A label that already ends in an answer line: three or more underscores, full stops or ellipsis characters, then only white space. */
  const ENDS_IN_ANSWER_LINE = new RegExp(`[_.${String.fromCharCode(0x2026)}]{3,}\\s*$`);
  /** What may lie between and round typed choice words: spaces and solidus characters only. */
  const SEPARATOR_ONLY = /^[ /]*$/;
  const SINGLE_UNDERLINE_VALUE = "single";

  /** A drawn tick box is a shape with no text, within 5% of square, whose longer side is 2 mm to 1 cm (EMU) after group scaling. */
  const TICK_SHAPE = Object.freeze({ MIN_EMU: 72000, MAX_EMU: 360000, SQUARE_TOLERANCE: 0.05 });
  const GROUP_TAGS = Object.freeze(["wpg:wgp", "wpg:grpSp"]);
  const TRUE_VALUES = new Set(["1", "true", "on"]);

  // ============================================================================
  // DOM HELPERS (the prototype's meanings; see the header)
  // ============================================================================

  const all = (n, tag) => {
    const list = n.getElementsByTagName(tag);
    const out = [];
    for (let i = 0; i < list.length; i++) out.push(list.item(i));
    return out;
  };

  /** Child elements of `n`: those named `tag`, or EVERY child element when no tag is given. */
  const childElements = (n, tag) => {
    const out = [];
    if (!n) return out;
    for (let c = n.firstChild; c; c = c.nextSibling) if (c.nodeType === 1 && (!tag || c.tagName === tag)) out.push(c);
    return out;
  };

  const firstChildElement = (n, tag) => (n ? childElements(n, tag)[0] || null : null);

  const ancestor = (n, tag) => {
    for (let p = n.parentNode; p; p = p.parentNode) if (p.tagName === tag) return p;
    return null;
  };

  const inFallback = (n) => !!ancestor(n, "mc:Fallback");

  /** Top-level blocks in document order, as the reader counts them: a block-level w:sdt is looked through, a fallback copy is skipped. */
  function topBlocks(body) {
    const tops = [];
    const walk = (parent) => {
      for (let c = parent.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1 || inFallback(c)) continue;
        if (c.tagName === "w:p" || c.tagName === "w:tbl") tops.push(c);
        else if (c.tagName === "w:sdt") {
          const content = firstChildElement(c, "w:sdtContent");
          if (content) walk(content);
        }
      }
    };
    walk(body);
    return tops;
  }

  /** The cells of a row as the reader counts them: a cell inside a row-level control counts in place. Bare w:tc nodes, fallback kept. */
  function cellsOfRowThroughControls(tr) {
    const out = [];
    for (const c of childElements(tr)) {
      if (c.tagName === "w:tc") out.push(c);
      else if (c.tagName === "w:sdt") out.push(...childElements(firstChildElement(c, "w:sdtContent"), "w:tc"));
    }
    return out;
  }

  /** The kind of a content control, by its properties. Unlike the reader's, it separates plain text from the rest. */
  function controlKindOf(sdt) {
    const pr = firstChildElement(sdt, "w:sdtPr");
    if (!pr) return "other";
    if (firstChildElement(pr, "w14:checkbox")) return "checkbox";
    if (firstChildElement(pr, "w:dropDownList") || firstChildElement(pr, "w:comboBox")) return "dropdown";
    if (firstChildElement(pr, "w:date")) return "date";
    if (firstChildElement(pr, "w:text")) return "text";
    return "other";
  }

  /** The state a checkbox control holds: the w14:checked value and the glyph shown. */
  function checkboxState(sdt) {
    const cb = firstChildElement(firstChildElement(sdt, "w:sdtPr"), "w14:checkbox");
    const checkedEl = firstChildElement(cb, "w14:checked");
    const raw = checkedEl ? checkedEl.getAttribute("w14:val") : null;
    const glyph = all(firstChildElement(sdt, "w:sdtContent"), "w:t").map((t) => t.textContent).join("");
    return { checked: raw !== null && TRUE_VALUES.has(raw.toLowerCase()), glyph };
  }

  /** A string with the white space folded, trimmed and lower-cased: how a choice is compared with the text beside a box. */
  const normal = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();

  const textLength = (n) => all(n, "w:t").reduce((s, t) => s + t.textContent.length, 0);
  const hasRunOrText = (n) => all(n, "w:r").length > 0 || textLength(n) > 0 || all(n, "w:br").length > 0;

  /** A paragraph's text as a person reads it: w:t joined, w:br as a line break. */
  function paragraphText(p) {
    let out = "";
    const walk = (n) => {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1) continue;
        if (c.tagName === "w:t") out += c.textContent;
        else if (c.tagName === "w:br") out += "\n";
        else walk(c);
      }
    };
    walk(p);
    return out;
  }

  /** Grid column where cell `index` of a row starts: the row's gridBefore plus the spans of the cells before it. */
  function gridStart(tr, index) {
    const before = firstChildElement(firstChildElement(tr, "w:trPr"), "w:gridBefore");
    let at = before ? parseInt(before.getAttribute("w:val"), 10) || 0 : 0;
    cellsOfRowThroughControls(tr)
      .slice(0, index)
      .forEach((tc) => {
        const span = firstChildElement(firstChildElement(tc, "w:tcPr"), "w:gridSpan");
        at += span ? parseInt(span.getAttribute("w:val"), 10) || 1 : 1;
      });
    return at;
  }

  /** The row-level control (a w:sdt that is a child of the row) holding this cell, or null. */
  function rowControlOf(tc) {
    const content = tc.parentNode;
    const sdt = content && content.tagName === "w:sdtContent" ? content.parentNode : null;
    return sdt && sdt.tagName === "w:sdt" && sdt.parentNode && sdt.parentNode.tagName === "w:tr" ? sdt : null;
  }

  // ============================================================================
  // DRAWN TICK BOXES (found on the parse)
  // ============================================================================

  const isBlankText = (s) => !s || !s.trim();
  const sizeOf = (el, name) => (el && el.hasAttribute(name) ? parseInt(el.getAttribute(name), 10) : NaN);

  /** A shape's size on the page: its own a:ext scaled by every group round it. */
  function shapeSize(wsp) {
    const own = firstChildElement(firstChildElement(firstChildElement(wsp, "wps:spPr"), "a:xfrm"), "a:ext");
    let cx = sizeOf(own, "cx");
    let cy = sizeOf(own, "cy");
    for (let p = wsp.parentNode; p && p.tagName !== "w:drawing"; p = p.parentNode) {
      if (!GROUP_TAGS.includes(p.tagName)) continue;
      const xfrm = firstChildElement(firstChildElement(p, "wpg:grpSpPr"), "a:xfrm");
      const sx = sizeOf(firstChildElement(xfrm, "a:ext"), "cx") / sizeOf(firstChildElement(xfrm, "a:chExt"), "cx");
      const sy = sizeOf(firstChildElement(xfrm, "a:ext"), "cy") / sizeOf(firstChildElement(xfrm, "a:chExt"), "cy");
      if (!Number.isFinite(sx) || !Number.isFinite(sy)) continue;
      cx *= sx;
      cy *= sy;
    }
    return { cx: Math.round(cx), cy: Math.round(cy) };
  }

  function isTickBox(wsp) {
    if (inFallback(wsp) || all(wsp, "w:t").some((t) => !isBlankText(t.textContent))) return false;
    const { cx, cy } = shapeSize(wsp);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return false;
    const longer = Math.max(cx, cy);
    return Math.abs(cx - cy) <= longer * TICK_SHAPE.SQUARE_TOLERANCE && longer >= TICK_SHAPE.MIN_EMU && longer <= TICK_SHAPE.MAX_EMU;
  }

  /** The outermost w:drawing round a node, and the paragraph that drawing sits in (the host paragraph). */
  function hostOf(node) {
    let drawing = null;
    for (let p = node.parentNode; p; p = p.parentNode) if (p.tagName === "w:drawing") drawing = p;
    return { drawing, paragraph: drawing ? ancestor(drawing, "w:p") : null };
  }

  /** Text of a paragraph that a person reads, leaving out text inside drawings (text boxes) and fallback copies. */
  function ownText(p) {
    let out = "";
    const walk = (n) => {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1) continue;
        if (c.tagName === "w:drawing" || c.tagName === "w:pict" || c.tagName === "mc:Fallback" || c.tagName === "w:pPr") continue;
        if (c.tagName === "w:t") out += c.textContent;
        else if (c.tagName === "w:tab") out += "\t";
        else walk(c);
      }
    };
    walk(p);
    return out;
  }

  /** Where a paragraph sits: top block index, and row, cell and paragraph index when it is a direct paragraph of a table cell. */
  function placeOfParagraph(p, tops) {
    const direct = tops.indexOf(p);
    if (direct >= 0) return { block: direct, row: null, cell: null, paragraph: null };
    const tc = ancestor(p, "w:tc");
    if (!tc) return { block: -1, row: null, cell: null, paragraph: null };
    const tr = ancestor(tc, "w:tr");
    const tbl = ancestor(tr, "w:tbl");
    const block = tops.indexOf(tbl);
    return {
      block,
      row: block >= 0 ? childElements(tbl, "w:tr").indexOf(tr) : null,
      cell: block >= 0 ? cellsOfRowThroughControls(tr).indexOf(tc) : null,
      paragraph: childElements(tc, "w:p").indexOf(p),
    };
  }

  /** Every drawn tick box, in document order, with only the facts the place rules read. */
  function boxesOf(dom) {
    const tops = topBlocks(all(dom, "w:body")[0]);
    const out = [];
    for (const wsp of all(dom, "wps:wsp")) {
      if (!isTickBox(wsp)) continue;
      const { drawing, paragraph } = hostOf(wsp);
      if (!drawing || !paragraph) continue;
      const run = ancestor(drawing, "w:r");
      out.push({
        paragraphNode: paragraph,
        drawingNode: drawing,
        place: placeOfParagraph(paragraph, tops),
        runIsDrawingOnly: run ? childElements(run).filter((c) => c.tagName !== "w:rPr").length === 1 : false,
        boxesInDrawing: all(drawing, "wps:wsp").filter((s) => isTickBox(s)).length,
      });
    }
    return out;
  }

  const boxIndexCache = new WeakMap();

  /** Every drawn tick box of a document, indexed by paragraph. Cached per parsed document. */
  function boxIndexOf(dom) {
    if (!boxIndexCache.has(dom)) {
      const byParagraph = new Map();
      for (const b of boxesOf(dom)) byParagraph.set(b.paragraphNode, [...(byParagraph.get(b.paragraphNode) || []), b]);
      boxIndexCache.set(dom, { byParagraph });
    }
    return boxIndexCache.get(dom);
  }

  // ============================================================================
  // ANCHORS TO CELLS AND PARAGRAPHS
  // ============================================================================

  /** The cell an anchor names, counted as the reader counts (through row-level controls). Throws, naming the entry. */
  function cellForAnchor(dom, q, rowOffset = 0) {
    const a = q.anchor;
    const block = topBlocks(all(dom, "w:body")[0])[a.block];
    if (!block || block.tagName !== "w:tbl") throw new Error(`${q.id}: anchor block is not a table`);
    const trs = childElements(block, "w:tr");
    const tr = trs[a.row];
    const tc0 = tr ? cellsOfRowThroughControls(tr)[a.cell] : null;
    if (!tc0) throw new Error(`${q.id}: anchor row or cell not found`);
    if (!rowOffset) return tc0;
    // A repeat: the same grid column, `rowOffset` rows further down.
    const wantStart = gridStart(tr, a.cell);
    const tr2 = trs[a.row + rowOffset];
    if (!tr2) throw new Error(`${q.id}: no row ${rowOffset} below the anchor`);
    const cells2 = cellsOfRowThroughControls(tr2);
    const at = cells2.findIndex((_, i) => gridStart(tr2, i) === wantStart);
    if (at < 0) throw new Error(`${q.id}: no cell at the anchor's grid column ${rowOffset} rows down`);
    return cells2[at];
  }

  /** The nested cell a nested anchor names: table, row, cell inside the outer cell. Throws naming the entry. */
  function nestedCellForAnchor(dom, q) {
    const n = q.anchor.nested;
    const outer = cellForAnchor(dom, q);
    const tbl = childElements(outer, "w:tbl")[n.table];
    const tr = tbl ? childElements(tbl, "w:tr")[n.row] : null;
    const tc = tr ? cellsOfRowThroughControls(tr)[n.cell] : null;
    if (!tc) throw new Error(`${q.id}: nested table, row or cell not found`);
    return { outer, tc };
  }

  /** The paragraph a coordinate names: { block, row, cell, paragraph }; row null means a body paragraph. Returns null when it is not found. */
  function paragraphAt(dom, c) {
    const tops = topBlocks(all(dom, "w:body")[0]);
    const block = tops[c.block];
    if (!block) return null;
    if (c.row === null || c.row === undefined) return block.tagName === "w:p" ? block : null;
    if (block.tagName !== "w:tbl") return null;
    const tr = childElements(block, "w:tr")[c.row];
    const tc = tr ? cellsOfRowThroughControls(tr)[c.cell] : null;
    return tc ? childElements(tc, "w:p")[c.paragraph || 0] || null : null;
  }

  /** The paragraph a dotted anchor names: a body paragraph, or the anchor cell's paragraph. Throws if the anchor cannot be found. */
  function dottedParagraphOf(dom, q) {
    const a = q.anchor;
    if (a.row === null || a.row === undefined) {
      const block = topBlocks(all(dom, "w:body")[0])[a.block];
      return block && block.tagName === "w:p" ? block : null;
    }
    return childElements(cellForAnchor(dom, q), "w:p")[a.paragraph || 0] || null;
  }

  // ============================================================================
  // SHAPE TESTS
  // ============================================================================

  /** The family of a map entry, from the map alone. */
  function familyOf(q) {
    const a = q.anchor;
    if (q.answerType === SIGNATURE_TYPE) return FAMILY.SIGNATURE;
    if (a.kind === ANCHOR.DRAWN_BOX) return FAMILY.DRAWN;
    if (a.kind === ANCHOR.LABEL_LINE) return FAMILY.LABEL;
    if (a.kind === ANCHOR.DOTS) return FAMILY.DOTTED;
    if (a.nested) return FAMILY.NESTED;
    if (a.kind === ANCHOR.BLANK_CELL) {
      if ((a.repeats && a.repeats > 1) || (q.group && q.group.endsWith(REPEAT_GROUP_SUFFIX))) return FAMILY.REPEAT;
      if (q.group) return FAMILY.SPLIT;
      return FAMILY.SINGLE;
    }
    return FAMILY.OTHER;
  }

  /** The blank-cell shape: no control in or round the cell, no table, exactly one paragraph, and it holds no run or text. */
  function blankCellShape(tc) {
    if (all(tc, "w:sdt").length || rowControlOf(tc)) return "blank-cell anchor on a cell with a control";
    if (childElements(tc, "w:tbl").length) return "blank-cell anchor on a cell holding a table";
    if (childElements(tc, "w:p").length !== 1) return `blank cell holds ${childElements(tc, "w:p").length} paragraphs`;
    if (all(tc, "w:r").length || textLength(tc)) return BLANK_CELL_HOLDS_RUN;
    return null;
  }

  /** The long-box shape: no control, no table, at least two paragraphs, every paragraph blank. Returns { index } of the first blank paragraph, or { why }. */
  function longBoxShape(tc) {
    if (all(tc, "w:sdt").length || rowControlOf(tc)) return { why: "long box with a control" };
    if (childElements(tc, "w:tbl").length) return { why: "long box holding a table" };
    const ps = childElements(tc, "w:p");
    if (ps.length < 2) return { why: "long box with fewer than two paragraphs" };
    if (ps.some((p) => hasRunOrText(p))) return { why: "long box holds a paragraph with text" };
    return { index: 0 };
  }

  /** The label-line shape: a paragraph with text, no control, picture or field in it, that does not already end in an answer line. */
  function labelLineShape(p) {
    if (all(p, "w:sdt").length || all(p, "w:drawing").length || all(p, "w:pict").length || all(p, "w:fldChar").length || all(p, "w:instrText").length) {
      return "label paragraph holds a control, picture or field";
    }
    const text = paragraphText(p);
    if (!text.trim()) return "label paragraph has no text";
    if (ENDS_IN_ANSWER_LINE.test(text)) return "label paragraph already ends in an answer line";
    if (/\s$/.test(text)) return "label paragraph ends in a space";
    return null;
  }

  /**
   * A dotted line's shape test: the paragraph's only element children are one w:pPr (optional) and ONE w:r; that run's only children are
   * an optional w:rPr and ONE w:t; the text is dots or underscores only. Returns null when it is that shape, else a structural reason.
   */
  function dottedShapeWhy(p) {
    const children = childElements(p);
    const runs = children.filter((c) => c.tagName === "w:r");
    if (children.some((c) => c.tagName !== "w:pPr" && c.tagName !== "w:r")) return "paragraph holds something besides properties and runs";
    if (runs.length !== 1) return `paragraph holds ${runs.length} runs`;
    const inside = childElements(runs[0]);
    if (inside.some((c) => c.tagName !== "w:rPr" && c.tagName !== "w:t")) return "run holds something besides properties and text";
    const texts = inside.filter((c) => c.tagName === "w:t");
    if (texts.length !== 1) return `run holds ${texts.length} text elements`;
    if (!DOTS_ONLY.test(texts[0].textContent)) return "run text is not dots or underscores only";
    return null;
  }

  /** The lines of a paragraph, on the parse: a direct run whose only content is run properties holding a single underline, and one tab. */
  function tabLineRunsOf(p) {
    return childElements(p, "w:r").filter((r) => {
      const content = childElements(r);
      const props = content.filter((c) => c.tagName === "w:rPr");
      const rest = content.filter((c) => c.tagName !== "w:rPr");
      if (props.length !== 1 || rest.length !== 1 || rest[0].tagName !== "w:tab") return false;
      const underlines = childElements(props[0], "w:u");
      return underlines.length === 1 && underlines[0].getAttribute("w:val") === SINGLE_UNDERLINE_VALUE;
    });
  }

  /** The list items of a drop-down control: { display, value, hasDisplayText } (display is w:displayText, or w:value where there is none). */
  function listItemRecordsOf(sdt) {
    const pr = firstChildElement(sdt, "w:sdtPr");
    const list = pr ? firstChildElement(pr, "w:dropDownList") || firstChildElement(pr, "w:comboBox") : null;
    return list
      ? childElements(list, "w:listItem").map((li) => ({
          display: li.hasAttribute("w:displayText") ? li.getAttribute("w:displayText") : li.getAttribute("w:value"),
          value: li.getAttribute("w:value"),
          hasDisplayText: li.hasAttribute("w:displayText"),
        }))
      : [];
  }

  /** True when `parent` holds exactly one run, that run holds only run properties and ONE text element, and `parent` holds no other text. */
  function oneRunOneText(parent) {
    const runs = all(parent, "w:r");
    if (runs.length !== 1) return false;
    const inside = childElements(runs[0]);
    if (inside.some((c) => c.tagName !== "w:rPr" && c.tagName !== "w:t")) return false;
    return inside.filter((c) => c.tagName === "w:t").length === 1 && all(parent, "w:t").length === 1;
  }

  /** The shape test for a drop-down list control. Returns { why } or { level }. */
  function dropDownShape(sdt) {
    const content = firstChildElement(sdt, "w:sdtContent");
    const tags = content ? childElements(content).map((c) => c.tagName) : [];
    if (tags.length === 1 && tags[0] === "w:tc") {
      const tc = childElements(content, "w:tc")[0];
      if (childElements(tc, "w:p").length !== 1 || childElements(tc, "w:tbl").length) return { why: "cell-level drop-down list: the cell is not one paragraph" };
      if (!oneRunOneText(tc)) return { why: "cell-level drop-down list: content is not one run holding one text" };
      return { level: "cell-level" };
    }
    if (tags.length === 1 && tags[0] === "w:r") {
      if (!oneRunOneText(content)) return { why: "run-level drop-down list: content is not one run holding one text" };
      return { level: "run-level" };
    }
    return { why: `drop-down list of another level (${tags.join(",") || "empty"})` };
  }

  /** The shape test for a date box: block level, one paragraph, one run, one text, and a w:dateFormat. */
  function dateShape(sdt) {
    const content = firstChildElement(sdt, "w:sdtContent");
    const tags = content ? childElements(content).map((c) => c.tagName) : [];
    if (tags.length !== 1 || tags[0] !== "w:p") return { why: `date box of another level (${tags.join(",") || "empty"})` };
    if (!oneRunOneText(content)) return { why: "date box: content is not one run holding one text" };
    const date = firstChildElement(firstChildElement(sdt, "w:sdtPr"), "w:date");
    const fmt = date ? firstChildElement(date, "w:dateFormat") : null;
    if (!fmt) return { why: "date box has no date format" };
    const format = fmt.getAttribute("w:val");
    if (!DATE_FORMAT_SUPPORTED.includes(format)) return { why: `date format ${format} is not supported` };
    return { level: "block-level", format };
  }

  /**
   * A blank-cell anchor's cell whose ONE paragraph holds ONE run, and that run holds only run properties and ONE text element of
   * whitespace only. Returns null when it is that shape, else a short structural reason.
   */
  function spaceOnlyShape(tc) {
    const runs = all(tc, "w:r");
    if (runs.length !== 1) return `${runs.length} runs`;
    const inside = childElements(runs[0]);
    if (inside.some((c) => c.tagName !== "w:rPr" && c.tagName !== "w:t")) return "the run holds more than text";
    const texts = inside.filter((c) => c.tagName === "w:t");
    if (texts.length !== 1) return `${texts.length} text elements`;
    return /^\s+$/.test(texts[0].textContent) ? null : "the run's text is not whitespace only";
  }

  /** A run's text (w:t joined; a tab reads as a space). */
  const runTextOf = (r) =>
    childElements(r)
      .filter((c) => c.tagName === "w:t" || c.tagName === "w:tab")
      .map((c) => (c.tagName === "w:tab" ? " " : c.textContent))
      .join("");

  /** A run that is only run properties and one text element. */
  const plainTextRun = (r) => {
    const inside = childElements(r).filter((c) => c.tagName !== "w:rPr");
    return inside.length === 1 && inside[0].tagName === "w:t";
  };

  const countOf = (haystack, needle) => (needle ? haystack.split(needle).length - 1 : 0);

  /**
   * The choice text each box is paired with, normalised. `units` is the paragraph in order: { box, text }. The text between a box and
   * the next box, or the paragraph's end, is that box's choice. The caller must find the labels one to one with the choices, or refuse.
   */
  function boxLabels(units) {
    const at = units.map((u, i) => (u.box ? i : -1)).filter((i) => i >= 0);
    const join = (from, to) => normal(units.slice(from, to).map((u) => u.text).join(""));
    return at.map((b, k) => join(b + 1, k + 1 < at.length ? at[k + 1] : units.length));
  }

  /** Writing lines: no control, no table; label paragraph(s) with text, then two or more empty paragraphs to the end of the cell. */
  function writingLinesShape(tc) {
    if (all(tc, "w:sdt").length || rowControlOf(tc)) return { why: "writing lines in a cell with a control" };
    if (childElements(tc, "w:tbl").length) return { why: "writing lines in a cell holding a table" };
    const ps = childElements(tc, "w:p");
    const first = ps.findIndex((p) => !hasRunOrText(p));
    if (first < 1) return { why: "writing lines: no label paragraph before the empty ones" };
    if (ps.slice(0, first).some((p) => textLength(p) === 0)) return { why: "writing lines: a label paragraph holds no text" };
    if (ps.slice(first).some((p) => hasRunOrText(p))) return { why: "writing lines: a paragraph after the first empty one is not empty" };
    if (ps.length - first < 2) return { why: "writing lines: fewer than two empty paragraphs" };
    return { index: first, labels: first, lines: ps.length - first };
  }

  // ============================================================================
  // DRAWN TICK BOX ENTRIES
  // ============================================================================

  /**
   * The paragraphs of a drawn-box entry, as coordinates. An overlay entry carries them (`drawnPlaces`). Any other entry: from the
   * anchor paragraph through the paragraphs after it in the same container (and the later cells of the same row), take boxes in
   * document order until the entry's `places` is reached; each box's paragraph is one place.
   */
  function drawnPlacesOf(dom, q) {
    if (q.drawnPlaces) return q.drawnPlaces;
    const a = q.anchor;
    const tops = topBlocks(all(dom, "w:body")[0]);
    const block = tops[a.block];
    const idx = boxIndexOf(dom);
    const list = [];
    if (!block) return [];
    if (a.row === null || a.row === undefined) {
      for (let i = a.block; i < tops.length && tops[i].tagName === "w:p"; i += 1) list.push(tops[i]);
    } else if (block.tagName === "w:tbl") {
      const tr = childElements(block, "w:tr")[a.row];
      const tc = tr ? cellsOfRowThroughControls(tr)[a.cell] : null;
      if (tc) {
        list.push(
          ...childElements(tc, "w:p").slice(a.paragraph || 0),
          ...cellsOfRowThroughControls(tr)
            .slice(a.cell + 1)
            .flatMap((c) => childElements(c, "w:p")),
        );
      }
    }
    const claimed = [];
    for (const p of list) for (const b of idx.byParagraph.get(p) || []) if (claimed.length < a.places) claimed.push(b);
    return claimed.map((b) => ({ block: b.place.block, row: b.place.row, cell: b.place.cell, paragraph: b.place.paragraph }));
  }

  /** Facts about one paragraph that holds a drawn tick box, read on the parse (a fallback copy is never counted). */
  function paragraphFacts(dom, p) {
    const bs = boxIndexOf(dom).byParagraph.get(p) || [];
    const drawings = all(p, "w:drawing").filter((d) => !inFallback(d) && !ancestor(d, "w:drawing"));
    const boxDrawings = [...new Set(bs.map((b) => b.drawingNode))];
    return {
      boxDrawings: boxDrawings.length,
      shapesInTheBoxDrawing: boxDrawings.length === 1 ? bs[0].boxesInDrawing : null,
      drawings: drawings.length,
      drawingAloneInItsRun: boxDrawings.length === 1 ? bs[0].runIsDrawingOnly : false,
      text: ownText(p),
      inFallbackCopy: inFallback(p),
    };
  }

  /**
   * Can this drawn-box entry be written, and if not, why. Returns { family, ok, why, ps, labels, hasText }. `mode` is "A" or "B".
   * A place passes (both modes) when its paragraph holds ONE drawing that holds a tick shape and exactly one; mode B also needs the
   * paragraph to hold no other drawing and the drawing to be alone in its run (B removes the drawing). An entry passes when every
   * place passes and either it has one place, or each place's paragraph text equals a different one of its choices.
   */
  function drawnEntryStatus(dom, q, mode) {
    const coords = drawnPlacesOf(dom, q);
    const ps = coords.map((c) => paragraphAt(dom, c));
    const out = { family: null, ok: false, why: null, ps, labels: [], hasText: [], places: coords.length };
    if (!coords.length) return { ...out, family: BOX_FAMILY.ALONE, why: "entry names no place" };
    if (ps.some((p) => !p)) return { ...out, family: BOX_FAMILY.ALONE, why: "place paragraph not found" };
    const facts = ps.map((p) => paragraphFacts(dom, p));
    out.labels = facts.map((f) => normal(f.text));
    out.hasText = facts.map((f) => f.text.trim() !== "");
    const sharedParagraph = new Set(ps).size !== ps.length;
    const several = sharedParagraph || facts.some((f) => f.boxDrawings > 1 || (f.boxDrawings === 1 && f.shapesInTheBoxDrawing !== 1));
    out.family = several ? BOX_FAMILY.SEVERAL : out.hasText.some(Boolean) ? BOX_FAMILY.LABELLED : BOX_FAMILY.ALONE;
    if (facts.some((f) => f.inFallbackCopy)) return { ...out, why: "place lies inside a fallback copy" };
    if (facts.some((f) => f.boxDrawings === 0)) return { ...out, why: "no tick box in the place paragraph" };
    if (several) return { ...out, why: "several boxes in one paragraph" };
    if (mode === DRAWN_MODE.B) {
      if (facts.some((f) => f.drawings !== 1)) return { ...out, why: "paragraph holds a second drawing" };
      if (facts.some((f) => !f.drawingAloneInItsRun)) return { ...out, why: "drawing shares its run" };
    }
    const choices = (q.choices || []).map(normal);
    if (coords.length === 1) {
      if (choices.length > 1) return { ...out, why: "a choice with no place" };
      return { ...out, ok: true };
    }
    if (choices.length !== coords.length) return { ...out, why: "a choice with no place" };
    if (new Set(out.labels).size !== out.labels.length || !out.labels.every((l) => choices.includes(l))) return { ...out, why: "place labels differ from the choices" };
    return { ...out, ok: true };
  }

  // ============================================================================
  // ONE ENTRY TO ITS PLACE(S)
  // ============================================================================

  /** A skipped-by-shape result. */
  const skip = (why) => ({ kind: null, why });

  function dottedLinePlace(dom, q) {
    let p;
    try {
      p = dottedParagraphOf(dom, q);
    } catch (e) {
      return skip(e.message.replace(`${q.id}: `, ""));
    }
    if (!p) return skip("dotted line: paragraph not found");
    const why = dottedShapeWhy(p);
    if (why) return skip(`${DOTTED_OTHER_SHAPE_REASON}: ${why}`);
    return { kind: PLACE.DOTTED_LINE, p };
  }

  /** An underscores-or-dots entry's tab-drawn line: the paragraph must hold as many lines as the paragraph has entries of the kind. */
  function tabLinePlace(dom, q, map) {
    let p;
    try {
      p = dottedParagraphOf(dom, q);
    } catch (e) {
      return skip(e.message.replace(`${q.id}: `, ""));
    }
    if (!p) return skip("tab-drawn line: paragraph not found");
    const lines = tabLineRunsOf(p);
    if (!lines.length) return skip(`${TAB_LINE_NOT_THE_SHAPE}: no underlined tab-only run`);
    const siblings = map.filter(
      (e) =>
        e.anchor.kind === ANCHOR.DOTS &&
        (() => {
          try {
            return dottedParagraphOf(dom, e) === p;
          } catch {
            return false;
          }
        })(),
    );
    if (lines.length !== siblings.length) return skip(`${TAB_LINE_NOT_THE_SHAPE}: ${lines.length} lines for ${siblings.length} entries`);
    const n = siblings.findIndex((e) => e.id === q.id);
    if (n < 0) return skip("tab-drawn line: entry not found in its paragraph");
    return { kind: PLACE.TAB_LINE, p, lineIndex: n, lineCount: lines.length };
  }

  function drawnBoxPlace(dom, q, mode) {
    const s = drawnEntryStatus(dom, q, mode);
    if (!s.ok) return skip(`drawn tick box: ${s.why}`);
    return { kind: PLACE.DRAWN_BOX, ps: s.ps, labels: s.labels, hasText: s.hasText, mode };
  }

  function controlPlace(dom, q) {
    let tc;
    try {
      tc = cellForAnchor(dom, q);
    } catch (e) {
      return skip(e.message.replace(`${q.id}: `, ""));
    }
    const inside = all(tc, "w:sdt");
    const wrapper = rowControlOf(tc);
    if (inside.length === 1 && controlKindOf(inside[0]) === "checkbox") return { kind: PLACE.CHECKBOX, tc, sdt: inside[0] };
    if (inside.length === 1 && controlKindOf(inside[0]) === "dropdown") {
      const s = dropDownShape(inside[0]);
      return s.why ? skip(s.why) : { kind: PLACE.DROPDOWN, tc, sdt: inside[0], level: s.level, items: listItemRecordsOf(inside[0]), choices: q.choices || [] };
    }
    if (inside.length === 1 && controlKindOf(inside[0]) === "date") {
      const s = dateShape(inside[0]);
      return s.why ? skip(s.why) : { kind: PLACE.DATE, tc, sdt: inside[0], level: s.level, dateFormat: s.format };
    }
    if (inside.length === 0 && wrapper && controlKindOf(wrapper) === "dropdown" && childElements(firstChildElement(wrapper, "w:sdtContent"), "w:tc").length === 1) {
      const s = dropDownShape(wrapper);
      return s.why ? skip(s.why) : { kind: PLACE.DROPDOWN, tc, sdt: wrapper, level: s.level, items: listItemRecordsOf(wrapper), choices: q.choices || [] };
    }
    if (inside.length === 0 && wrapper) {
      const kind = controlKindOf(wrapper);
      if (kind !== "other" && kind !== "text" && kind !== "checkbox") return skip(`row-level control of kind ${kind}`);
      if (childElements(firstChildElement(wrapper, "w:sdtContent"), "w:tc").length !== 1) return skip("row-level control wraps more than one cell");
      if (kind === "checkbox") return { kind: PLACE.CHECKBOX, tc, sdt: wrapper, wrapsCell: true };
      return { kind: PLACE.ROW_CONTROL, tc, sdt: wrapper };
    }
    return skip(inside.length ? `control in the cell of kind ${controlKindOf(inside[0])} (${inside.length})` : "no control in or round the anchor cell");
  }

  function blankPlace(dom, q, family, rowOffset) {
    let tc;
    try {
      tc = cellForAnchor(dom, q, rowOffset);
    } catch (e) {
      return skip(e.message.replace(`${q.id}: `, ""));
    }
    // A single-cell entry whose cell holds several paragraphs is a long box; a split or repeat cell is not allowed to be one.
    const several = childElements(tc, "w:p").length > 1;
    if (several && family === FAMILY.SINGLE) {
      const lb = longBoxShape(tc);
      if (lb.why) return skip(lb.why);
      return { kind: PLACE.LONG_BOX, family: FAMILY.LONG, tc, paragraphIndex: lb.index };
    }
    const why = blankCellShape(tc);
    // A cell whose one run holds only whitespace is blank. Every other reason stands.
    if (why === BLANK_CELL_HOLDS_RUN && spaceOnlyShape(tc) === null) return { kind: PLACE.SPACE_ONLY_CELL, tc };
    if (why) return skip(why);
    return { kind: PLACE.BLANK_CELL, tc };
  }

  /**
   * Typed choice words in a cell. The cell is one paragraph with no control, table, drawing or symbol; exactly ONE run (plain:
   * properties and one text element) holds every choice once, whole, as the pieces between space-solidus-space and nothing else; no
   * other run holds a choice word or a box or tick character. A choice not found exactly once is refused by name.
   */
  function typedChoicePlace(dom, q) {
    let tc;
    try {
      tc = cellForAnchor(dom, q);
    } catch (e) {
      return skip(e.message.replace(`${q.id}: `, ""));
    }
    const ps = childElements(tc, "w:p");
    if (all(tc, "w:sdt").length || rowControlOf(tc)) return skip("typed choice words in a cell with a control");
    if (childElements(tc, "w:tbl").length) return skip("typed choice words in a cell holding a table");
    if (ps.length !== 1) return skip(`typed choice words: the cell holds ${ps.length} paragraphs`);
    const p = ps[0];
    if (all(p, "w:drawing").length || all(p, "w:pict").length || all(p, "w:sym").length) return skip("typed choice words: the paragraph holds a drawing or a symbol");
    const choices = q.choices || [];
    if (choices.length < 2) return skip("typed choice words: fewer than two choices in the map");
    const runs = all(p, "w:r");
    if (runs.length !== childElements(p, "w:r").length) return skip("typed choice words: a run is nested");
    const texts = runs.map(runTextOf);
    if (texts.some((t) => BOX_OR_TICK.test(t))) return skip("typed choice words: a box or tick character is already in the paragraph (it holds an answer)");
    // Every choice exactly once in the whole paragraph, and every choice inside ONE run; what is left between and round them (in that
    // run, and in any other run) is only spaces and solidus characters.
    const whole = texts.join("");
    const found = choices.map((c) => countOf(whole, c));
    if (found.some((n) => n !== 1)) return skip(`typed choice words: a choice is not found exactly once (${choices.length} choices; found ${found.join(",")} times)`);
    const holders = texts.map((t, i) => ({ t, i })).filter(({ t }) => choices.every((c) => countOf(t, c) === 1));
    if (holders.length !== 1) return skip(`typed choice words: the choices are not all whole in one run (${holders.length} runs hold them all)`);
    const holder = holders[0];
    if (!plainTextRun(runs[holder.i])) return skip("typed choice words: the run holds more than one text element or something besides text");
    const leftOver = (t) => choices.reduce((s, c) => s.split(c).join(""), t);
    if (texts.some((t) => !SEPARATOR_ONLY.test(leftOver(t)))) return skip("typed choice words: something besides spaces and solidus characters lies between or round the choices");
    return { kind: PLACE.TYPED_CHOICE, tc, paragraphIndex: 0, runIndex: holder.i, choices };
  }

  /**
   * A typed tick glyph. A body paragraph (no control, no drawing) where U+2610 sits alone in its own plain run, and the text after one
   * glyph (up to the next, or the paragraph's end) equals exactly one of the entry's choices; the pairing must be one to one.
   */
  function tickGlyphPlace(dom, q) {
    const block = topBlocks(all(dom, "w:body")[0])[q.anchor.block];
    if (!block || block.tagName !== "w:p") return skip("tick glyph: anchor block is not a paragraph");
    if (all(block, "w:sdt").length || all(block, "w:drawing").length || all(block, "w:pict").length) return skip("tick glyph: the paragraph holds a control or a drawing");
    const runs = all(block, "w:r");
    if (runs.length !== childElements(block, "w:r").length) return skip("tick glyph: a run is nested");
    const texts = runs.map(runTextOf);
    const glyphRuns = texts.map((t, i) => (t === GLYPH_EMPTY ? i : -1)).filter((i) => i >= 0);
    if (!glyphRuns.length) return skip("tick glyph: no empty-box character alone in a run");
    if (texts.some((t, i) => t !== GLYPH_EMPTY && BOX_OR_TICK.test(t) && !glyphRuns.includes(i))) return skip("tick glyph: a box or tick character shares a run (or the paragraph already holds a tick)");
    if (glyphRuns.some((i) => !plainTextRun(runs[i]))) return skip("tick glyph: a glyph run holds more than its text");
    const choices = q.choices || [];
    if (glyphRuns.length !== choices.length) return skip(`tick glyph: ${glyphRuns.length} boxes for ${choices.length} choices`);
    const wanted = choices.map(normal);
    const labels = boxLabels(texts.map((t, i) => ({ box: glyphRuns.includes(i), text: t })));
    if (new Set(labels).size !== labels.length || !labels.every((l) => wanted.includes(l))) return skip("tick glyph: the text after the boxes does not pair one to one with the choices");
    return { kind: PLACE.TICK_GLYPH, p: block, glyphRuns, labels, choices };
  }

  /**
   * Checkbox controls in a body paragraph. Returns null when the anchor is not that kind of thing (a body paragraph holding at least
   * one checkbox control), so the caller falls through to the ordinary control reading.
   */
  function paragraphTickPlace(dom, q) {
    const block = topBlocks(all(dom, "w:body")[0])[q.anchor.block];
    if (!block || block.tagName !== "w:p") return null;
    const sdts = all(block, "w:sdt");
    if (!sdts.length || sdts.some((s) => controlKindOf(s) !== "checkbox")) return null;
    if (sdts.some((s) => s.parentNode !== block)) return skip("tick controls in a body paragraph: a control is not run-level");
    const choices = q.choices || [];
    if (sdts.length !== choices.length) return skip(`tick controls in a body paragraph: ${sdts.length} boxes for ${choices.length} choices`);
    if (sdts.some((s) => checkboxState(s).checked)) return skip("tick controls in a body paragraph: a box is already ticked (it holds an answer)");
    const units = childElements(block)
      .filter((c) => c.tagName !== "w:pPr")
      .map((c) => ({
        box: c.tagName === "w:sdt",
        text: c.tagName === "w:sdt" ? "" : all(c, "w:t").map((t) => t.textContent).join("") + all(c, "w:tab").map(() => " ").join(""),
      }));
    const wanted = choices.map(normal);
    const labels = boxLabels(units);
    if (new Set(labels).size !== labels.length || !labels.every((l) => wanted.includes(l))) return skip("tick controls in a body paragraph: the text after the boxes does not pair one to one with the choices");
    return { kind: PLACE.PARAGRAPH_TICK, p: block, sdts, labels, choices };
  }

  function nestedPlace(dom, q) {
    let found;
    try {
      found = nestedCellForAnchor(dom, q);
    } catch (e) {
      return skip(e.message.replace(`${q.id}: `, ""));
    }
    const why = blankCellShape(found.tc);
    if (why) return skip(`nested ${why}`);
    return { kind: PLACE.NESTED, tc: found.tc, outer: found.outer };
  }

  function labelLinePlace(dom, q) {
    const a = q.anchor;
    let p;
    if (a.row === null || a.row === undefined) {
      const block = topBlocks(all(dom, "w:body")[0])[a.block];
      if (!block || block.tagName !== "w:p") return skip("label line: anchor block is not a paragraph");
      p = block;
    } else {
      let tc;
      try {
        tc = cellForAnchor(dom, q);
      } catch (e) {
        return skip(e.message.replace(`${q.id}: `, ""));
      }
      p = childElements(tc, "w:p")[a.paragraph || 0];
      if (!p) return skip("label line: paragraph not found in the cell");
    }
    const why = labelLineShape(p);
    if (why) return skip(why);
    return { kind: PLACE.LABEL_LINE, p };
  }

  /**
   * An empty paragraph is an answer place only when it shares a TABLE CELL with its label; a cell that ends in a nested table keeps
   * its terminating paragraph (skipped by shape). A repeated one is the writing-lines shape.
   */
  function emptyParagraphPlace(dom, q) {
    const a = q.anchor;
    const block = a.block === null || a.block === undefined ? null : topBlocks(all(dom, "w:body")[0])[a.block];
    if (!block || block.tagName !== "w:tbl") return skip("empty paragraph outside a table cell");
    let tc;
    try {
      tc = cellForAnchor(dom, q);
    } catch (e) {
      return skip(e.message.replace(`${q.id}: `, ""));
    }
    if (a.repeats && a.repeats > 1) {
      const s = writingLinesShape(tc);
      return s.why ? skip(s.why) : { kind: PLACE.WRITING_LINES, tc, paragraphIndex: s.index, labels: s.labels, lines: s.lines, anchorParagraphIsFirstEmpty: a.paragraph === s.index };
    }
    if (all(tc, "w:sdt").length || rowControlOf(tc)) return skip("empty paragraph in a cell with a control");
    if (childElements(tc, "w:tbl").length) return skip("empty paragraph in a cell holding a table");
    const ps = childElements(tc, "w:p");
    const p = ps[a.paragraph];
    if (!p) return skip("empty paragraph not found in the cell");
    if (hasRunOrText(p)) return skip("paragraph is not empty");
    if (!ps.some((o, i) => i !== a.paragraph && textLength(o) > 0)) return skip("no label paragraph shares the cell");
    return { kind: PLACE.EMPTY_PARAGRAPH, tc, paragraphIndex: a.paragraph };
  }

  /** One entry's place(s). A repeat entry gives one place per row; every other entry gives one. */
  function placesOfEntry(dom, q, map, drawnBoxMode) {
    const a = q.anchor;
    const family = familyOf(q);
    const base = { id: q.id, entryId: q.id, answerType: q.answerType, family, group: q.group || null };
    // A signature is not a typed answer (ruling 56): skipped by kind, before any shape is looked at.
    if (family === FAMILY.SIGNATURE) return [{ ...base, ...skip(SIGNATURE_SKIP_REASON) }];
    if (family === FAMILY.DRAWN) return [{ ...base, ...drawnBoxPlace(dom, q, drawnBoxMode) }];
    // A dotted answer line: a line drawn by underlined tabs is a place when its paragraph passes the tab-line test; otherwise the
    // single-run dotted test decides.
    if (family === FAMILY.DOTTED) {
      const tab = tabLinePlace(dom, q, map);
      if (tab.kind) return [{ ...base, ...tab }];
      return [{ ...base, ...dottedLinePlace(dom, q) }];
    }
    if (a.kind === ANCHOR.EMPTY_PARAGRAPH) return [{ ...base, ...emptyParagraphPlace(dom, q) }];
    if (a.kind === ANCHOR.LABEL_LINE) return [{ ...base, ...labelLinePlace(dom, q) }];
    if (a.kind === ANCHOR.TYPED_CHOICE) return [{ ...base, ...typedChoicePlace(dom, q) }];
    if (a.kind === ANCHOR.TICK_GLYPH) return [{ ...base, ...tickGlyphPlace(dom, q) }];
    if (a.kind === ANCHOR.CONTENT_CONTROL && (a.row === null || a.row === undefined)) {
      const tick = paragraphTickPlace(dom, q);
      if (tick) return [{ ...base, ...tick }];
    }
    if (a.kind !== ANCHOR.CONTENT_CONTROL && a.kind !== ANCHOR.BLANK_CELL) return [{ ...base, ...skip(`anchor kind ${a.kind}`) }];
    if (a.kind === ANCHOR.CONTENT_CONTROL) return [{ ...base, ...controlPlace(dom, q) }];
    if (a.nested) return [{ ...base, ...nestedPlace(dom, q) }];
    const rows = a.repeats && a.repeats > 1 ? a.repeats : 1;
    const isRepeat = family === FAMILY.REPEAT;
    const out = [];
    for (let i = 0; i < Math.max(rows, 1); i += 1) {
      const id = isRepeat ? `${q.id}${REPEAT_ID_SEPARATOR}${i + 1}` : q.id;
      out.push({ ...base, id, rowInRepeat: isRepeat ? i + 1 : null, ...blankPlace(dom, q, family, i) });
    }
    return out;
  }

  // ============================================================================
  // PUBLIC
  // ============================================================================

  /**
   * Every place of every entry, in map order, with the document-order indexes of its cell, control and paragraphs.
   *
   * @param {Document} dom a parsed word/document.xml
   * @param {Array<Object>} map the question map
   * @param {{drawnBoxMode?: string}} [options] "B" (default) or "A"
   * @returns {Array<Object>} one record per place; `kind` is null when the entry cannot be written, and `why` says why
   */
  function resolvePlaces(dom, map, options) {
    const drawnBoxMode = options && options.drawnBoxMode !== undefined ? options.drawnBoxMode : DEFAULT_DRAWN_MODE;
    if (drawnBoxMode !== DRAWN_MODE.A && drawnBoxMode !== DRAWN_MODE.B) {
      const error = new Error(`drawnBoxMode must be "A" or "B", not "${drawnBoxMode}"`);
      error.code = BAD_DRAWN_BOX_MODE;
      throw error;
    }
    const tcs = all(dom, "w:tc");
    const sdts = all(dom, "w:sdt");
    const ps = all(dom, "w:p");
    return map.flatMap((q) =>
      placesOfEntry(dom, q, map, drawnBoxMode).map((p) => ({
        ...p,
        tcIndex: p.tc ? tcs.indexOf(p.tc) : -1,
        sdtIndex: p.sdt ? sdts.indexOf(p.sdt) : -1,
        pIndex: p.p ? ps.indexOf(p.p) : -1,
        pIndexes: p.ps ? p.ps.map((x) => ps.indexOf(x)) : null,
        sdtIndexes: p.sdts ? p.sdts.map((x) => sdts.indexOf(x)) : null,
        outerIndex: p.outer ? tcs.indexOf(p.outer) : -1,
      })),
    );
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  window.WordForms = window.WordForms || {};
  if (typeof window.WordForms.resolvePlaces === "function") {
    logWarn("WordForms.resolvePlaces is already published; keeping the first one");
  } else {
    window.WordForms.resolvePlaces = resolvePlaces;
  }
})();
