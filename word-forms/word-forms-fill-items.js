/**
 * Word forms - fill-in items and words (WF-14d)
 *
 * The data half of the fill-in page, ported from the proved prototype page builder
 * (.claude/measurements/wf-12t-example-3-shapes/make-page.mjs and shapes-12s.mjs). It builds no HTML: the page itself is built by the
 * tool's own markup. It publishes four names:
 *
 *   WordForms.fillItems(map, places, dom)   one item per place the writer can write, in page order (the prototype's itemsFromPlaces)
 *   WordForms.leftToFill(dom, map, places)  what the writer cannot fill, counted by kind, so the page can say what is left for Word
 *   WordForms.FILL_WORDS                    frozen: every word the page shows, as pure functions and constants
 *   WordForms.FILL_REFUSAL                  frozen: the codes of the errors this file throws
 *
 * `places` comes from WordForms.resolvePlaces (word-forms-places.js); the caller passes it in, because this file never calls it.
 * `dom` is a parsed word/document.xml (native DOMParser in the browser, xmldom in the Node proof). Nothing here writes, fetches, or
 * creates a DOM.
 *
 * An item: { id, question, type, choices, cellYesNo, tick, group, family, list, dateBox, fromChoices }, where `group` is null or
 * { key, legend } (a repeat-table row also carries rowInRepeat and tableKey).
 *
 * A refusal is an Error with a `code` from WordForms.FILL_REFUSAL. Its message is fixed words and never carries form text, a question,
 * a choice or an answer.
 *
 * The private helpers keep the PROTOTYPE'S meaning, as word-forms-places.js does: `childElements(n, tag)` (with no tag it
 * returns every child element) and `cellsOfRow` keeps a cell inside a row-level control. They are copies, not imports: nothing in
 * word-forms-places.js is edited, and the structure reading and the box count are private to this file.
 *
 * @version 1.0.0 (WF-14d)
 * @date 23 November 2026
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
      console.error(`[WordFormsFillItems ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[WordFormsFillItems WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[WordFormsFillItems INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[WordFormsFillItems DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  /** The refusal codes. A refusal throws an Error carrying one of these as `code`. */
  const FILL_REFUSAL = Object.freeze({
    UNSUPPORTED_TYPE: "UNSUPPORTED_TYPE",
    BAD_INPUT: "BAD_INPUT",
  });

  /** Fixed words for each refusal. They never carry form text, a question, a choice or an answer. */
  const REFUSAL_MESSAGE = Object.freeze({
    UNSUPPORTED_TYPE: "a question has an answer type the fill-in page cannot show",
    BAD_INPUT: "the input is not in the shape the fill-in page needs",
  });

  /** The place kinds the items and the box count read (the strings word-forms-places.js gives). */
  const PLACE = Object.freeze({
    CHECKBOX: "checkbox",
    DRAWN_BOX: "drawn-tick-box",
    DROPDOWN: "drop-down-list",
    DATE: "date-box",
    TYPED_CHOICE: "typed-choice-words",
    TICK_GLYPH: "typed-tick-glyph",
    PARAGRAPH_TICK: "paragraph-tick-controls",
  });

  /** The families the items read (the strings word-forms-places.js gives). */
  const FAMILY = Object.freeze({
    SPLIT: "split-row field",
    REPEAT: "repeat-row cell",
    NESTED: "nested cell",
  });

  /** The anchor kinds whose refused place is read by structure. */
  const ANCHOR_KIND = Object.freeze({
    TYPED_CHOICE_WORDS: "typed-choice-words",
    TICK_GLYPH: "tick-glyph",
    CONTENT_CONTROL: "content-control",
    DOTS: "underscores-or-dots",
    EMPTY_PARAGRAPH: "empty-paragraph-after-label",
    BLANK_CELL: "blank-cell",
  });

  /** What an entry's place holds, read from the structure alone. */
  const STATE = Object.freeze({
    EMPTY: "empty",
    TEXT: "holds text",
    TICKED: "ticked control",
    CHOSEN: "chosen item",
    MARK: "holds a mark",
    UNKNOWN: "not decided by structure",
  });

  const ANSWER = Object.freeze({ YES: "yes", NO: "no" });
  const SIGNATURE_TYPE = "signature";
  /** The reason word-forms-places.js gives a signature it will not write. */
  const SIGNATURE_SKIP_REASON = "signature (ruling 56)";
  const SPLIT_SEPARATOR = " | ";
  const TICK_BOX_KEY = "tickBoxes";

  // A yes/no question whose answer place is a Word cell (not a tick box) saves the words Yes and No, so the cell holds the word chosen.
  const CELL_YES = "Yes";
  const CELL_NO = "No";
  const NOT_ANSWERED = "Not answered";
  const TICK_NOTE = "In the Word file, a question you answer No and a question you leave unanswered both show as an empty tick box.";
  const DATE_HINT = "For example, 16 11 2026";
  const CHOICE_TYPES = Object.freeze(["yes/no", "single choice"]);
  const TYPED = Object.freeze({
    "short text": Object.freeze({ field: "input" }),
    number: Object.freeze({ field: "input", inputmode: "numeric" }),
    date: Object.freeze({ field: "input", hint: DATE_HINT }),
    "long text": Object.freeze({ field: "textarea" }),
    email: Object.freeze({ field: "input", inputmode: "email" }),
    phone: Object.freeze({ field: "input", inputmode: "tel" }),
  });
  const CHOICE_PLACE_KINDS = Object.freeze([PLACE.TYPED_CHOICE, PLACE.TICK_GLYPH, PLACE.PARAGRAPH_TICK]);

  const FIELD = Object.freeze({ SELECT: "select", DATE: "date", CHOICE: "choice" });

  const INSTRUCTION = Object.freeze({
    CHOICES_ONLY: "Choose one answer for each question, or leave it as Not answered. Then review your answers.",
    TYPED_ONLY: "Type an answer for each question, or leave it empty. Then review your answers.",
    MIXED: "Answer each question, or leave it unanswered. Then review your answers.",
  });

  /** The kinds of place left for Word, in the order the sentence names them: [key, one, many]. */
  const LEFT_KINDS = Object.freeze([
    Object.freeze([TICK_BOX_KEY, "tick box", "tick boxes"]),
    Object.freeze(["typedChoices", "question with its choices typed as words", "questions with their choices typed as words"]),
    Object.freeze(["dropDownLists", "drop-down list", "drop-down lists"]),
    Object.freeze(["dateBoxes", "date box", "date boxes"]),
    Object.freeze(["writingLines", "set of writing lines", "sets of writing lines"]),
    Object.freeze(["signatures", "signature", "signatures"]),
    Object.freeze(["otherPlaces", "other place", "other places"]),
  ]);
  const OTHER_PLACES_KEY = "otherPlaces";
  const EMPTY_LEFT = Object.freeze(Object.fromEntries(LEFT_KINDS.map(([key]) => [key, 0])));

  /** A refused place's kind, from the writer's own refusal reason. A drawn tick box is counted apart. */
  const REFUSAL_KIND = Object.freeze([
    Object.freeze([/^drawn tick box/, TICK_BOX_KEY]),
    Object.freeze([/kind dropdown/, "dropDownLists"]),
    Object.freeze([/kind date/, "dateBoxes"]),
    Object.freeze([/^empty paragraph repeated \(writing lines\)$/, "writingLines"]),
  ]);

  /** The anchor kinds whose refused place is read by structure: the ones the writer has no rule for, and a cell that already holds text. */
  const READ_BY_STRUCTURE = Object.freeze([ANCHOR_KIND.TYPED_CHOICE_WORDS, ANCHOR_KIND.TICK_GLYPH, ANCHOR_KIND.CONTENT_CONTROL, ANCHOR_KIND.BLANK_CELL, ANCHOR_KIND.EMPTY_PARAGRAPH]);

  /** Run properties that make a choice look picked out: bold, italic, strike, underline, highlight, shading, colour, border. */
  const EMPHASIS = Object.freeze(["w:b", "w:i", "w:strike", "w:dstrike", "w:u", "w:highlight", "w:shd", "w:color", "w:bdr", "w:vanish"]);
  /** Code points that read as a tick or a cross, and as an empty box. */
  const TICKED_POINTS = Object.freeze([0x2611, 0x2612, 0x2713, 0x2714, 0x2715, 0x2716, 0x2717, 0x2718]);
  const EMPTY_POINTS = Object.freeze([0x2610, 0x25a1, 0x25fb]);
  /** Symbol-font characters (Wingdings family): an empty box; a ticked or crossed box. */
  const SYMBOL_EMPTY = Object.freeze(["00A8", "006F", "0071", "00A3"]);
  const SYMBOL_TICKED = Object.freeze(["00FE", "00FD", "00FC", "00FB"]);
  const ASCII_LIMIT = 0x7f;
  /** A run of three or more dots, underscores or ellipses: what an answer line is drawn with. */
  const DOTS_RUN = new RegExp(`[._${String.fromCharCode(0x2026, 0x00b7)}]{3,}`);
  const SINGLE_UNDERLINE_VALUE = "single";
  const TRUE_VALUES = new Set(["1", "true", "on"]);

  /** A drawn tick box is a shape with no text, within 5% of square, whose longer side is 2 mm to 1 cm (EMU) after group scaling. */
  const TICK_SHAPE = Object.freeze({ MIN_EMU: 72000, MAX_EMU: 360000, SQUARE_TOLERANCE: 0.05 });
  const GROUP_TAGS = Object.freeze(["wpg:wgp", "wpg:grpSp"]);

  // ============================================================================
  // REFUSALS
  // ============================================================================

  /** An Error carrying a code from FILL_REFUSAL and fixed words. */
  function refusal(code) {
    const error = new Error(REFUSAL_MESSAGE[code]);
    error.code = code;
    return error;
  }

  const isDom = (dom) => !!dom && typeof dom.getElementsByTagName === "function";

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

  const childElement = (n, tag) => (n ?childElements(n, tag)[0] || null : null);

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
          const content = childElement(c, "w:sdtContent");
          if (content) walk(content);
        }
      }
    };
    walk(body);
    return tops;
  }

  /** The cells of a row as the reader counts them: a cell inside a row-level control counts in place. Bare w:tc nodes, fallback kept. */
  function cellsOfRow(tr) {
    const out = [];
    for (const c of childElements(tr)) {
      if (c.tagName === "w:tc") out.push(c);
      else if (c.tagName === "w:sdt") out.push(...childElements(childElement(c, "w:sdtContent"), "w:tc"));
    }
    return out;
  }

  /** The kind of a content control, by its properties. It separates plain text from the rest. */
  function controlKind(sdt) {
    const pr = childElement(sdt, "w:sdtPr");
    if (!pr) return "other";
    if (childElement(pr, "w14:checkbox")) return "checkbox";
    if (childElement(pr, "w:dropDownList") || childElement(pr, "w:comboBox")) return "dropdown";
    if (childElement(pr, "w:date")) return "date";
    if (childElement(pr, "w:text")) return "text";
    return "other";
  }

  /** Whether a checkbox control is ticked: its w14:checked value. */
  function isChecked(sdt) {
    const cb = childElement(childElement(sdt, "w:sdtPr"), "w14:checkbox");
    const checkedEl = childElement(cb, "w14:checked");
    const raw = checkedEl ? checkedEl.getAttribute("w14:val") : null;
    return raw !== null && TRUE_VALUES.has(raw.toLowerCase());
  }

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

  const textOf = (n) => all(n, "w:t").map((t) => t.textContent).join("");
  const hasContent = (p) => all(p, "w:r").length > 0 || textOf(p).length > 0 || all(p, "w:br").length > 0 || all(p, "w:drawing").length > 0;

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

  /** The cell an anchor names, counted as the reader counts (through row-level controls). Throws on a missing cell; the callers catch it. */
  function cellForAnchor(dom, q) {
    const a = q.anchor;
    const block = topBlocks(all(dom, "w:body")[0])[a.block];
    if (!block || block.tagName !== "w:tbl") throw new Error("anchor block is not a table");
    const tr = childElements(block, "w:tr")[a.row];
    const tc = tr ? cellsOfRow(tr)[a.cell] : null;
    if (!tc) throw new Error("anchor row or cell not found");
    return tc;
  }

  // ============================================================================
  // THE BOXES A PERSON SEES (the count `leftToFill` needs)
  // ============================================================================

  const isBlankText = (s) => !s || !s.trim();
  const sizeOf = (el, name) => (el && el.hasAttribute(name) ? parseInt(el.getAttribute(name), 10) : NaN);

  /** A shape's size on the page: its own a:ext scaled by every group round it. */
  function shapeSize(wsp) {
    const own = childElement(childElement(childElement(wsp, "wps:spPr"), "a:xfrm"), "a:ext");
    let cx = sizeOf(own, "cx");
    let cy = sizeOf(own, "cy");
    for (let p = wsp.parentNode; p && p.tagName !== "w:drawing"; p = p.parentNode) {
      if (!GROUP_TAGS.includes(p.tagName)) continue;
      const xfrm = childElement(childElement(p, "wpg:grpSpPr"), "a:xfrm");
      const sx = sizeOf(childElement(xfrm, "a:ext"), "cx") / sizeOf(childElement(xfrm, "a:chExt"), "cx");
      const sy = sizeOf(childElement(xfrm, "a:ext"), "cy") / sizeOf(childElement(xfrm, "a:chExt"), "cy");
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

  /** A shape's rectangle inside its drawing (its own a:off and a:ext). */
  function rectOf(wsp) {
    const x = childElement(childElement(wsp, "wps:spPr"), "a:xfrm");
    const off = childElement(x, "a:off");
    const ext = childElement(x, "a:ext");
    return { x: sizeOf(off, "x") || 0, y: sizeOf(off, "y") || 0, w: sizeOf(ext, "cx"), h: sizeOf(ext, "cy") };
  }

  /** Layers of one box: the centre of one rectangle lies inside the other. Edges that merely touch do not count. */
  const centreInside = (a, b) => a.x + a.w / 2 > b.x && a.x + a.w / 2 < b.x + b.w && a.y + a.h / 2 > b.y && a.y + a.h / 2 < b.y + b.h;
  const overlap = (a, b) => centreInside(a, b) || centreInside(b, a);

  const visibleBoxCache = new WeakMap();

  /**
   * How many drawn tick boxes a person SEES: shapes of one drawing whose rectangles overlap are one visible box drawn in layers.
   * Cached per parsed document.
   */
  function visibleBoxCount(dom) {
    if (visibleBoxCache.has(dom)) return visibleBoxCache.get(dom);
    const byDrawing = new Map();
    for (const wsp of all(dom, "wps:wsp")) {
      if (!isTickBox(wsp)) continue;
      const { drawing, paragraph } = hostOf(wsp);
      if (!drawing || !paragraph) continue;
      byDrawing.set(drawing, [...(byDrawing.get(drawing) || []), wsp]);
    }
    let visible = 0;
    for (const group of byDrawing.values()) {
      const rects = group.map(rectOf);
      const parent = group.map((_, i) => i);
      const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
      for (let i = 0; i < group.length; i += 1) for (let j = i + 1; j < group.length; j += 1) if (overlap(rects[i], rects[j])) parent[find(j)] = find(i);
      visible += group.filter((_, i) => find(i) === i).length;
    }
    visibleBoxCache.set(dom, visible);
    return visible;
  }

  // ============================================================================
  // READING A REFUSED PLACE BY STRUCTURE (ported from shapes-12s.mjs)
  // ============================================================================

  const HEX = (n) => `U+${n.toString(16).toUpperCase().padStart(4, "0")}`;

  /** How a run is picked out: the names (and values) of its emphasis properties, sorted and joined. */
  function emphasisOf(run) {
    const rPr = childElement(run, "w:rPr");
    if (!rPr) return "";
    return childElements(rPr)
      .filter((e) => EMPHASIS.includes(e.tagName))
      .map((e) => (e.hasAttribute("w:val") ? `${e.tagName}=${e.getAttribute("w:val")}` : e.tagName))
      .sort()
      .join(",");
  }

  /** The characters that are not letters, as code points. */
  const nonLetters = (s) => {
    const points = [...s].map((c) => c.codePointAt(0));
    return [...new Set(points.filter((c) => !/\p{L}/u.test(String.fromCodePoint(c))))].map(HEX).sort();
  };

  /** One typed-choice-words entry's paragraph shape: only what the answer state reads. Structure only. */
  function typedChoiceShape(dom, q) {
    const tc = cellForAnchor(dom, q);
    const ps = childElements(tc, "w:p");
    const p = ps[q.anchor.paragraph || 0];
    const runs = all(p, "w:r");
    let text = "";
    const spans = [];
    for (const r of runs) {
      const t = all(r, "w:t").map((x) => x.textContent).join("") + all(r, "w:tab").map(() => "\t").join("");
      spans.push({ start: text.length, end: text.length + t.length, emphasis: emphasisOf(r) });
      text += t;
    }
    const lower = text.toLowerCase();
    const found = (q.choices || []).map((c) => ({ at: lower.indexOf(c.toLowerCase()), len: c.length })).filter((f) => f.at >= 0 && f.len > 0);
    found.sort((a, b) => a.at - b.at);
    const runsOf = (f) => spans.map((s, i) => (s.start < f.at + f.len && s.end > f.at ? i : -1)).filter((i) => i >= 0);
    const signatures = found.map((f) => [...new Set(runsOf(f).map((i) => spans[i].emphasis))].join("|"));
    // What lies between and around the found choices: separators and marks, as code points.
    let rest = "";
    let cursor = 0;
    for (const f of found) {
      rest += text.slice(cursor, f.at);
      cursor = Math.max(cursor, f.at + f.len);
    }
    rest += text.slice(cursor);
    return {
      markCodePointsAboveAscii: nonLetters(rest).filter((h) => parseInt(h.slice(2), 16) > ASCII_LIMIT),
      choiceEmphasisDiffers: new Set(signatures).size > 1,
      anyStrike: spans.some((s) => /w:strike|w:dstrike/.test(s.emphasis)),
      anyHighlight: spans.some((s) => s.emphasis.includes("w:highlight")),
    };
  }

  /** The body paragraph a tick-glyph entry names: its glyph characters and any symbol-font characters, each read as ticked or empty. */
  function tickGlyphShape(dom, q) {
    const out = { glyphs: [], symbols: [] };
    const block = topBlocks(all(dom, "w:body")[0])[q.anchor.block];
    if (!block) return out;
    for (const r of all(block, "w:r")) {
      for (const t of all(r, "w:t")) {
        for (const ch of t.textContent) {
          const cp = ch.codePointAt(0);
          if (cp > ASCII_LIMIT) out.glyphs.push({ readsAs: TICKED_POINTS.includes(cp) ? "ticked" : EMPTY_POINTS.includes(cp) ? "empty" : "unclassified" });
        }
      }
      for (const s of all(r, "w:sym")) {
        const ch = (s.getAttribute("w:char") || "").toUpperCase();
        out.symbols.push({ readsAs: SYMBOL_TICKED.includes(ch) ? "ticked" : SYMBOL_EMPTY.includes(ch) ? "empty" : "unclassified" });
      }
    }
    return out;
  }

  /** Every control an entry's anchor holds: in its cell, or (a body anchor) in its paragraph and any block-level control round it. */
  function controlsOfEntry(dom, q) {
    const a = q.anchor;
    if (a.row === null || a.row === undefined) {
      const block = topBlocks(all(dom, "w:body")[0])[a.block];
      if (!block) return [];
      // A block-level control that wraps the paragraph is the paragraph's parent, outside the walk of `all`.
      const wrapping = [];
      for (let n = block.parentNode; n && n.tagName !== "w:body"; n = n.parentNode) if (n.tagName === "w:sdt") wrapping.push(n);
      return [...wrapping, ...all(block, "w:sdt")];
    }
    return all(cellForAnchor(dom, q), "w:sdt");
  }

  /** One control as structure: its kind, whether its placeholder is showing, the length of the text it shows, and for a tick box its state. */
  function controlRow(sdt) {
    const kind = controlKind(sdt);
    const row = { kind, showingPlaceholder: !!childElement(childElement(sdt, "w:sdtPr"), "w:showingPlcHdr"), shownTextLength: textOf(childElement(sdt, "w:sdtContent") || sdt).length };
    if (kind === "checkbox") row.checked = isChecked(sdt);
    return row;
  }

  /** The detail an entry's shape needs, for whichever of the three special shapes it is (null for the others). */
  function detailOf(dom, q) {
    const kind = q.anchor.kind;
    return {
      typed: kind === ANCHOR_KIND.TYPED_CHOICE_WORDS ? typedChoiceShape(dom, q) : null,
      glyph: kind === ANCHOR_KIND.TICK_GLYPH ? tickGlyphShape(dom, q) : null,
      controls: kind === ANCHOR_KIND.CONTENT_CONTROL ? controlsOfEntry(dom, q).map(controlRow) : null,
    };
  }

  /** Text is an answer; a run, break or picture with no text is not decided by structure (it may be only formatting); nothing is empty. */
  function contentState(nodes) {
    if (nodes.some((n) => textOf(n).trim().length > 0)) return STATE.TEXT;
    return nodes.some(hasContent) ? STATE.UNKNOWN : STATE.EMPTY;
  }

  /**
   * An entry's answer state, read from the structure only (never from the writer's own verdict). A dotted answer line is answered when
   * no run of dots or underscores and no underlined tab-only line is left in its paragraph.
   */
  function stateOf(dom, q, detail) {
    const a = q.anchor;
    const { typed, glyph, controls } = detail;
    if (a.kind === ANCHOR_KIND.TYPED_CHOICE_WORDS) return typed.markCodePointsAboveAscii.length || typed.choiceEmphasisDiffers || typed.anyStrike || typed.anyHighlight ? STATE.MARK : STATE.EMPTY;
    if (a.kind === ANCHOR_KIND.TICK_GLYPH) {
      const marks = [...glyph.glyphs, ...glyph.symbols];
      return marks.some((g) => g.readsAs === "ticked") ? STATE.MARK : marks.length ? STATE.EMPTY : STATE.UNKNOWN;
    }
    if (a.kind === ANCHOR_KIND.CONTENT_CONTROL) {
      if (controls.some((c) => c.kind === "checkbox" && c.checked)) return STATE.TICKED;
      if (controls.some((c) => (c.kind === "dropdown" || c.kind === "date" || c.kind === "text") && !c.showingPlaceholder && c.shownTextLength > 0)) return STATE.CHOSEN;
      return STATE.EMPTY;
    }
    if (a.kind === ANCHOR_KIND.DOTS) {
      const block = topBlocks(all(dom, "w:body")[0])[a.block];
      if (!block) return STATE.UNKNOWN;
      return DOTS_RUN.test(textOf(block)) || (block.tagName === "w:p" && tabLineRunsOf(block).length > 0) ? STATE.EMPTY : STATE.TEXT;
    }
    // An empty paragraph after a label: its own paragraph and the ones after it (a set of writing lines is read to the end of the cell).
    if (a.kind === ANCHOR_KIND.EMPTY_PARAGRAPH) return contentState(childElements(cellForAnchor(dom, q), "w:p").slice(a.paragraph));
    // blank-cell
    const tc = cellForAnchor(dom, q);
    if (all(tc, "w:sdt").length) return STATE.UNKNOWN;
    return contentState([tc]);
  }

  /**
   * A refused entry's place read by structure. Returns null when the entry is not one of the kinds read this way, or its place cannot be
   * found; { held: true } when it already holds an answer; { kind, count } when it is left for Word and is a tick box (a control or a
   * glyph, counted as boxes) or a typed choice; else {} (counted by the writer's refusal reason).
   */
  function refusedPlaceReading(dom, q) {
    if (!q || !READ_BY_STRUCTURE.includes(q.anchor.kind)) return null;
    let detail;
    let state;
    try {
      detail = detailOf(dom, q);
      state = stateOf(dom, q, detail);
    } catch {
      return null;
    }
    if (state !== STATE.EMPTY && state !== STATE.UNKNOWN) return { held: true };
    if (q.anchor.kind === ANCHOR_KIND.TYPED_CHOICE_WORDS) return { kind: "typedChoices", count: 1 };
    if (q.anchor.kind === ANCHOR_KIND.TICK_GLYPH) return { kind: TICK_BOX_KEY, count: detail.glyph.glyphs.length + detail.glyph.symbols.length };
    if (q.anchor.kind === ANCHOR_KIND.CONTENT_CONTROL && detail.controls.length && detail.controls.every((c) => c.kind === "checkbox")) return { kind: TICK_BOX_KEY, count: detail.controls.length };
    return {};
  }

  // ============================================================================
  // ITEMS: one per written place, in page order
  // ============================================================================

  /** A repeat table is the table the entries sit in: the map names no group for it. */
  const tableOf = (q) => q.group || `T${q.anchor.block}`;

  /**
   * One item per place the writer can write, in page order. A repeat table is ordered row by row, each row one group.
   *
   * @param {Array<Object>} map the question map
   * @param {Array<Object>} places WordForms.resolvePlaces(dom, map, options)
   * @param {Document} dom the parsed word/document.xml the places were resolved against
   * @returns {Array<Object>} items: { id, question, type, choices, cellYesNo, tick, group, family, list, dateBox, fromChoices }
   */
  function fillItems(map, places, dom) {
    if (!Array.isArray(map) || !Array.isArray(places) || !isDom(dom)) throw refusal(FILL_REFUSAL.BAD_INPUT);
    const byId = new Map(map.map((q) => [q.id, q]));
    const order = new Map(map.map((q, i) => [q.id, i]));
    const writable = places.filter((p) => p.kind);
    const rowLabelOf = (p) => {
      const tr = p.tc.parentNode.tagName === "w:tr" ? p.tc.parentNode : p.tc.parentNode.parentNode.parentNode;
      const first = cellsOfRow(tr)[0];
      const text = first && first !== p.tc ? childElements(first, "w:p").map(paragraphText).join(" ").trim() : "";
      return text || `Row ${p.rowInRepeat}`;
    };
    const make = (p) => {
      const q = byId.get(p.entryId);
      if (!q) throw refusal(FILL_REFUSAL.BAD_INPUT);
      const drawn = p.kind === PLACE.DRAWN_BOX;
      // A drawn tick box: one place is ticked on Yes and left alone on No; several places are chosen between by the choice's words.
      const type = drawn && p.ps.length === 1 ? "yes/no" : q.answerType;
      const item = { id: p.id, question: q.question, type, choices: q.choices || [], cellYesNo: q.answerType === "yes/no" && p.kind !== PLACE.CHECKBOX && !drawn, tick: p.kind === PLACE.CHECKBOX || drawn, group: null, family: p.family, list: p.kind === PLACE.DROPDOWN, dateBox: p.kind === PLACE.DATE, fromChoices: CHOICE_PLACE_KINDS.includes(p.kind) };
      // A typed-choice place offers the entry's own words (they are what the writer marks), never the Yes and No of a one-cell answer.
      if (item.fromChoices) item.cellYesNo = false;
      if (p.family === FAMILY.SPLIT) {
        const at = q.question.indexOf(SPLIT_SEPARATOR);
        item.group = { key: `split:${q.group}`, legend: at < 0 ? `Row ${q.group}` : q.question.slice(0, at) };
        if (at >= 0) item.question = q.question.slice(at + SPLIT_SEPARATOR.length);
      } else if (p.family === FAMILY.REPEAT) item.group = { key: `repeat:${tableOf(q)}:row${p.rowInRepeat}`, legend: rowLabelOf(p), rowInRepeat: p.rowInRepeat, tableKey: tableOf(q) };
      else if (p.family === FAMILY.NESTED) {
        const outerFirst = childElements(p.outer, "w:p")[0];
        item.group = { key: `nested:${p.outerIndex}`, legend: !outerFirst ? "Nested grid" : paragraphText(outerFirst).trim() || "Nested grid" };
      }
      return item;
    };
    // Repeat tables: all of a table's items, row by row (then entry order), at the place of the table's first item.
    const emitted = new Set();
    const out = [];
    for (const p of writable) {
      if (p.family === FAMILY.REPEAT) {
        const entry = byId.get(p.entryId);
        if (!entry) throw refusal(FILL_REFUSAL.BAD_INPUT);
        const key = tableOf(entry);
        if (emitted.has(key)) continue;
        emitted.add(key);
        writable
          .filter((x) => x.family === FAMILY.REPEAT && tableOf(byId.get(x.entryId)) === key)
          .sort((a, b) => a.rowInRepeat - b.rowInRepeat || order.get(a.entryId) - order.get(b.entryId))
          .forEach((x) => out.push(make(x)));
      } else out.push(make(p));
    }
    return out;
  }

  // ============================================================================
  // LEFT IN WORD
  // ============================================================================

  /**
   * What the page cannot fill, counted on the form's own file, by kind. Tick boxes left = the boxes a person SEES in the document (layers
   * of one box counted once) less the boxes the page writes. Signatures = the map's signature entries. Every other refused place is
   * counted by the kind its refusal names; one that names none is an "other place". A refused place that already holds an answer is
   * counted apart, in `alreadyHeld`.
   *
   * @param {Document} dom the parsed word/document.xml
   * @param {Array<Object>} map the question map
   * @param {Array<Object>} places WordForms.resolvePlaces(dom, map, options)
   * @returns {Object} counts: tickBoxes, typedChoices, dropDownLists, dateBoxes, writingLines, signatures, otherPlaces, alreadyHeld
   */
  function leftToFill(dom, map, places) {
    if (!isDom(dom) || !Array.isArray(map) || !Array.isArray(places)) throw refusal(FILL_REFUSAL.BAD_INPUT);
    const written = places.filter((p) => p.kind === PLACE.DRAWN_BOX).reduce((n, p) => n + p.ps.length, 0);
    const left = { ...EMPTY_LEFT, [TICK_BOX_KEY]: Math.max(0, visibleBoxCount(dom) - written), signatures: map.filter((q) => q.answerType === SIGNATURE_TYPE).length, alreadyHeld: 0 };
    const byId = new Map(map.map((q) => [q.id, q]));
    for (const p of places.filter((x) => !x.kind && x.why !== SIGNATURE_SKIP_REASON)) {
      const hit = REFUSAL_KIND.find(([re]) => re.test(p.why));
      if (hit && hit[1] === TICK_BOX_KEY) continue;
      // A refused place that already holds an answer is counted apart; the new kinds are counted by their own rule.
      const own = p.rowInRepeat ? null : refusedPlaceReading(dom, byId.get(p.entryId));
      if (own && own.held) {
        left.alreadyHeld += 1;
        continue;
      }
      if (own && own.kind) {
        left[own.kind] += own.count;
        continue;
      }
      left[hit ? hit[1] : OTHER_PLACES_KEY] += 1;
    }
    return left;
  }

  // ============================================================================
  // THE WORDS
  // ============================================================================

  const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const typedOf = (type) => (typeof type === "string" && hasOwn(TYPED, type) ? TYPED[type] : null);
  const isItem = (item) => !!item && typeof item === "object" && typeof item.question === "string" && Array.isArray(item.choices) && typeof item.type === "string";
  const isPositiveInteger = (n) => Number.isInteger(n) && n > 0;

  /** The choices a question offers, as { value, label }. */
  function choicesFor(item) {
    if (!isItem(item)) throw refusal(FILL_REFUSAL.BAD_INPUT);
    if (item.fromChoices) return item.choices.map((c) => ({ value: c, label: c }));
    if (item.cellYesNo) return [{ value: CELL_YES, label: "Yes" }, { value: CELL_NO, label: "No" }];
    if (item.type === "yes/no") return [{ value: ANSWER.YES, label: "Yes" }, { value: ANSWER.NO, label: "No" }];
    return item.choices.map((c) => ({ value: c, label: c }));
  }

  /** The question's label: "Question n", then the question's own words when it has any. */
  function labelWords(item, n) {
    if (!isItem(item) || !isPositiveInteger(n)) throw refusal(FILL_REFUSAL.BAD_INPUT);
    return item.question.trim() === "" ? `Question ${n}` : `Question ${n}: ${item.question}`;
  }

  /** What the review shows for a question: a grouped one is named by its group's legend (the row), so two rows of one table are told apart. */
  function reviewWords(item, n) {
    return (item && item.group ? `${item.group.legend}: ` : "") + labelWords(item, n);
  }

  /**
   * The words the review shows for an answer: "Not answered" for none, a date box's value as dd/mm/yyyy, a typed or drop-down answer as
   * typed, and a choice by its label. `value` is what the page holds: "" for no answer.
   */
  function answerLabel(item, value) {
    if (!isItem(item) || typeof value !== "string") throw refusal(FILL_REFUSAL.BAD_INPUT);
    if (value === "") return NOT_ANSWERED;
    if (item.dateBox) return value.split("-").reverse().join("/");
    if (typedOf(item.type) || item.list) return value;
    const chosen = choicesFor(item).find((c) => c.value === value);
    if (!chosen) throw refusal(FILL_REFUSAL.BAD_INPUT);
    return chosen.label;
  }

  /**
   * How the question is asked: the TYPED entry for a typed question, else "select" (a drop-down list), "date" (a date box) or "choice".
   * Throws UNSUPPORTED_TYPE for an answer type the page cannot show.
   */
  function fieldOf(item) {
    if (!isItem(item)) throw refusal(FILL_REFUSAL.BAD_INPUT);
    const typed = typedOf(item.type);
    if (!CHOICE_TYPES.includes(item.type) && !typed) throw refusal(FILL_REFUSAL.UNSUPPORTED_TYPE);
    if (item.list) return FIELD.SELECT;
    if (item.dateBox) return FIELD.DATE;
    return typed || FIELD.CHOICE;
  }

  /** The paragraph that opens the questions view. Throws UNSUPPORTED_TYPE when any question has a type the page cannot show. */
  function instructionFor(items) {
    if (!Array.isArray(items)) throw refusal(FILL_REFUSAL.BAD_INPUT);
    items.forEach(fieldOf);
    const typed = items.filter((q) => typedOf(q.type) && !q.dateBox).length;
    if (typed === 0 && !items.some((q) => q.list || q.dateBox)) return INSTRUCTION.CHOICES_ONLY;
    return typed === items.length ? INSTRUCTION.TYPED_ONLY : INSTRUCTION.MIXED;
  }

  /**
   * The "left in Word" sentence for the counts `leftToFill` returns: every kind left, in a fixed order (two joined by "and", more by commas
   * and a last "and"), then how many places already hold an answer. An empty string when nothing is left and nothing is held.
   */
  function leftSentence(left) {
    if (!left || typeof left !== "object") throw refusal(FILL_REFUSAL.BAD_INPUT);
    const leftParts = LEFT_KINDS.map(([key, one, many]) => (left[key] ? `${left[key]} ${left[key] === 1 ? one : many}` : "")).filter(Boolean);
    const leftTotal = LEFT_KINDS.reduce((n, [key]) => n + (left[key] || 0), 0);
    const leftWords = leftParts.length > 2 ? `${leftParts.slice(0, -1).join(", ")} and ${leftParts[leftParts.length - 1]}` : leftParts.join(" and ");
    const held = left.alreadyHeld || 0;
    const heldWords = held ? `${held} ${held === 1 ? "place already holds an answer and is" : "places already hold an answer and are"} not changed.` : "";
    return [leftParts.length ? `${leftWords} ${leftTotal === 1 ? "needs" : "need"} filling in Word.` : "", heldWords].filter(Boolean).join(" ");
  }

  const FILL_WORDS = Object.freeze({
    choicesFor,
    labelWords,
    reviewWords,
    answerLabel,
    fieldOf,
    instructionFor,
    leftSentence,
    NOT_ANSWERED,
    TICK_NOTE,
    DATE_HINT,
    CELL_YES,
    CELL_NO,
  });

  // ============================================================================
  // PUBLISH
  // ============================================================================

  window.WordForms = window.WordForms || {};
  const published = { fillItems, leftToFill, FILL_WORDS, FILL_REFUSAL };
  for (const name of Object.keys(published)) {
    if (window.WordForms[name] !== undefined) {
      logWarn(`WordForms.${name} is already published; keeping the first one`);
    } else {
      window.WordForms[name] = published[name];
    }
  }
})();
