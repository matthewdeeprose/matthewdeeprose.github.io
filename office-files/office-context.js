/**
 * Office files - what the file says about each picture (OA-7b)
 *
 * OfficeFiles.pictureContext(pkg, options) reads, for each picture OfficeFiles.pictures(pkg) lists, what the Word file or deck
 * says about it: the headings above it, its caption, the sentence or table row it sits in, the text around it, the slide's
 * title, other text and speaker notes, where it sits and how big it is, and which other pictures are the same picture.
 * OfficeFiles.pictureContextBlock(entry, options) turns one picture's entry into the block of short notes in design section 2
 * (docs/office-files/office-picture-job-design.md).
 *
 * Read only: it never writes to the package. It finds each picture with OfficeFiles.locators, the same reader pictures() runs,
 * so its keys are the listing's own. Only the file's title is read from docProps/core.xml: author, last changed by, company,
 * manager, dates, comments and tracked changes are never read (design section 5).
 *
 * Requires office-package.js and office-pictures.js loaded first (the page's OFFICE_LOAD_ORDER loads it, optional, since OA-7c).
 *
 * OA-7b2 (four fixes found in real teaching files): slide number, footer and date placeholders are never a caption or slide
 * text, and a caption that is only digits is never a caption; alt text in OfficeFiles.NOT_REAL_ALT is never passed on; text
 * before and after stops at another picture; a title Office gives by itself, or the file's own name, is left out.
 *
 * OA-7b3 (ruling 45): the text between two pictures in a Word file goes to the first as its text after, except the lead-in lines
 * at its end ("Source B:", "The chart below shows…"), which go to the second as its text before; a lead-in line is never a
 * picture's text after; pictures with nothing between them share the first one's text before.
 *
 * OA-24b: what our own save adds to a deck is not read as the author's: the section PowerPoint calls "Default Section" is left
 * out, and our description slides at the end of the deck are not counted in "slide 2 of 6".
 *
 * OA-24c: nor are our link lines under a Word picture ("Long description of …", known by their anchor) or the pointer sentence
 * our save adds to alt text, and a description slide a person has put a picture on is counted.
 *
 * @version 1.4.0 (OA-24c)
 * @date 22 December 2026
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
      console.error(`[OfficeFilesContext ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[OfficeFilesContext WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[OfficeFilesContext INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[OfficeFilesContext DEBUG] ${message}`, ...args);
  }

  const OF = window.OfficeFiles;
  if (!OF || !OF.internals || typeof OF.pictures !== "function" || !OF.locators) {
    logError("office-package.js and office-pictures.js must be loaded before office-context.js");
    return;
  }
  const { NS, PACKAGE_KIND, stateOf, createReader, readRelationships, descendants, children, child, attr, attrNS, inFallback } = OF.internals;

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const NS_EXTRA = Object.freeze({
    DC: "http://purl.org/dc/elements/1.1/",
    P14: "http://schemas.microsoft.com/office/powerpoint/2010/main",
  });

  const PART = Object.freeze({
    CORE: "docProps/core.xml",
    STYLES: "word/styles.xml",
    BODY: "word/document.xml",
    PRESENTATION: "ppt/presentation.xml",
  });

  const REL_TYPE_END = Object.freeze({ LAYOUT: "/slideLayout", MASTER: "/slideMaster", NOTES: "/notesSlide" });

  /** How far to read (design section 1, "How far to read", and the four traps). */
  const READ = Object.freeze({
    PARAGRAPHS_EACH_SIDE: 2,
    CAPTION_REACH: 1,
    CAPTION_BOX_REACH: 0.5,
  });

  /** The most characters each block line's value may hold (design section 2). The last three are not in the design's table. */
  const LINE_LIMIT = Object.freeze({
    FILE: 150,
    PLACE: 200,
    SLIDE_TITLE: 200,
    CAPTION: 300,
    SENTENCE: 600,
    TABLE_ROW: 300,
    TEXT_BEFORE: 600,
    TEXT_AFTER: 400,
    SLIDE_TEXT: 600,
    NOTES: 600,
    NEIGHBOUR_ALT: 100,
    ON_SLIDE: 100,
    SAME_AS: 200,
  });
  const BLOCK_MAX = 2000;
  /** Quote marks round a quoted value; the reader keeps each text this much under its line's limit, so the block never re-cuts it. */
  const QUOTES = 2;
  /** Under the 2,000 cap, a line is cut to fit only when at least this much of its value still fits; otherwise it is left out. */
  const MIN_FIT = 40;

  const CAPTION_BY = Object.freeze({ STYLE: "style", FIELD: "field", WORDS: "words", TEXT_BOX: "text box" });
  const CAPTION_WORDS = /^(figure|fig\.?|table|image|chart|diagram|plate|photo|photograph|illustration|map|graph)\s*\d+/i;
  const FILE_NAME_ALT = /^[^\s\\/]+\.(png|jpe?g|gif|bmp|tiff?|emf|wmf|svg|webp|heic)$/i;
  /** A caption that is only digits is a slide or page number, never a caption (OA-7b2 fix 1). */
  const DIGITS_ONLY = /^\d+$/;

  /**
   * Alt text that says nothing a person wrote about the picture, left out wherever alt text is passed on (OA-7b2 fix 2): a file
   * name, Office's automatic description and its AI notice, a search engine's leftover, and a bare web address. One frozen list,
   * published as OfficeFiles.NOT_REAL_ALT, so the page can share it.
   */
  const NOT_REAL_ALT = Object.freeze([
    Object.freeze({ name: "file name", pattern: FILE_NAME_ALT }),
    Object.freeze({ name: "Office automatic description", pattern: /Description automatically generated\.?$/i }),
    Object.freeze({ name: "Office AI notice", pattern: /AI-generated content may be incorrect/i }),
    Object.freeze({ name: "search result", pattern: /^Image result for\b/i }),
    Object.freeze({ name: "related image", pattern: /^Related image$/i }),
    Object.freeze({ name: "web address only", pattern: /^(?:https?:\/\/|www\.)\S+$/i }),
  ]);

  /** Slide furniture: slide number, footer and date placeholders are never a caption or slide text (OA-7b2 fix 1). */
  const FURNITURE_TYPES = Object.freeze(["sldNum", "ftr", "dt"]);

  /** Titles Office gives a file by itself, in lower case; the file's own name is left out as well (OA-7b2 fix 4). */
  const DEFAULT_TITLES = Object.freeze(["powerpoint presentation", "presentation", "document"]);
  const SEQ_FIELD = /\bSEQ\b/;
  const HEADING_STYLE = /^heading\s*(\d)$/i;
  const TITLE_STYLE = /^title$/i;
  const CAPTION_STYLE = /^caption$/i;
  const BODY_OUTLINE_LEVEL = 9;
  /** PowerPoint's own name for the section it makes for the earlier slides; it says nothing about them, so it is never sent (OA-24b). */
  const DEFAULT_SECTION_NAME = "Default Section";
  /** The p:cSld name our description slides carry: office-appendix-pptx.js MARKER, repeated because that module may not be loaded yet. */
  const APPENDIX_MARKER = "ImgDescAppendix";
  /** The start of the anchor of our link under a Word picture: office-appendix-docx.js BOOKMARK.LONG, repeated for the same reason. */
  const LINK_ANCHOR = "_ImgDescLong";
  /** What may sit beside our link in a paragraph that is still wholly ours (the test office-appendix-docx.js removeEarlier uses). */
  const BESIDE_OUR_LINK = Object.freeze(["pPr", "bookmarkStart", "bookmarkEnd"]);
  /** The module whose stripPointer knows the sentence our save adds to alt text, by the kind of file. */
  const POINTER_MODULE = Object.freeze({ [PACKAGE_KIND.DOCX]: "appendixDocx", [PACKAGE_KIND.PPTX]: "appendixPptx" });
  const SENTENCE_BREAK = /(?<=[.!?])\s+/;
  const PICTURE_MARK = "[picture]";
  const ELLIPSIS = "…";
  const JOIN = Object.freeze({ PARAGRAPHS: " ", SLIDE: " / ", CELLS: " | ", HEADINGS: " then " });
  const EMU_PER_TWIP = 635;
  const SHARE_STEPS = 1000;
  const RATIO_STEPS = 100;
  const TITLE_TYPES = Object.freeze(["title", "ctrTitle"]);
  const HEADER_FOOTER = Object.freeze(["header", "footer"]);
  const DEFAULT_PLACEHOLDER_TYPE = "obj";
  /** A slide placeholder's type as the master names it: content and subtitle placeholders take the master's body. */
  const MASTER_TYPE = Object.freeze({ obj: "body", subTitle: "body", ctrTitle: "title" });

  /** The page's own words for a place (image-describer-controller-document.js PLACE_WORDS), so the block reads as the card does. */
  const PLACE_WORDS = Object.freeze({
    body: "Page body", header: "Header", footer: "Footer", footnote: "Footnote", endnote: "Endnote", design: "Slide design",
  });
  const FILE_WORDS = Object.freeze({ docx: "Word document", pptx: "PowerPoint presentation" });

  /** Characters that never belong in the notes: the byte-order mark and the two non-characters, and control characters. */
  const UNWANTED = new RegExp(
    `[${String.fromCharCode(0xfeff)}${String.fromCharCode(0xfffe)}${String.fromCharCode(0xffff)}\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f]`,
    "g",
  );

  /** The block's lines, in the order design section 2 gives. */
  const LINE_ORDER = Object.freeze(["file", "place", "slideTitle", "caption", "sentence", "tableRow", "textBefore", "textAfter", "slideText", "notes", "onSlide", "sameAs", "neighbours"]);
  const LABEL = Object.freeze({
    file: "File",
    place: "Place",
    slideTitle: "Slide title",
    caption: "Caption",
    sentence: "The sentence the picture sits in",
    tableRow: "In a table, in a row with",
    textBefore: "Text before the picture",
    textAfter: "Text after the picture",
    slideText: "Other text on the slide",
    notes: "Speaker notes for the slide",
    onSlide: "On the slide",
    sameAs: "The same picture is also used as",
    neighbours: "The pictures next to it in the file",
  });

  // ============================================================================
  // TEXT HELPERS
  // ============================================================================

  const clean = (s) => String(s || "").replace(UNWANTED, "").replace(/\s+/g, " ").trim();

  /** Keep the start, cut at a word where one is near, and mark the cut. */
  function clipStart(s, n) {
    if (s.length <= n) return s;
    const keep = n - (ELLIPSIS.length + 1);
    let head = s.slice(0, keep);
    if (s[keep] !== " ") {
      const space = head.lastIndexOf(" ");
      if (space > 0) head = head.slice(0, space);
    }
    return `${head.trimEnd()} ${ELLIPSIS}`;
  }

  /** Keep the end (the words nearest the picture), cut at a word where one is near, and mark the cut. */
  function clipEnd(s, n) {
    if (s.length <= n) return s;
    const keep = n - (ELLIPSIS.length + 1);
    const start = s.length - keep;
    let tail = s.slice(start);
    if (s[start - 1] !== " ") {
      const space = tail.indexOf(" ");
      if (space >= 0) tail = tail.slice(space + 1);
    }
    return `${ELLIPSIS} ${tail.trimStart()}`;
  }

  const within = (limit) => limit - QUOTES;
  const round = (v, steps) => (Number.isFinite(v) ? Math.round(v * steps) / steps : null);
  const textOf = (dom, ns, local) => {
    const el = dom ? descendants(dom, ns, local)[0] : null;
    return el ? clean(el.textContent) : "";
  };
  const nearestAncestor = (el, ns, local) => {
    for (let p = el ? el.parentNode : null; p; p = p.parentNode) if (p.namespaceURI === ns && p.localName === local) return p;
    return null;
  };
  const isNotRealAlt = (s) => NOT_REAL_ALT.some((rule) => rule.pattern.test(s));
  /** A picture's alt text when it says something: not empty and matching none of NOT_REAL_ALT (such as "image.png"). */
  const realAlt = (alt) => {
    const a = clean(alt);
    return a && !isNotRealAlt(a) ? a : "";
  };

  /** Text that can be a caption: filled, and not only digits (OA-7b2 fix 1). */
  const isCaptionText = (s) => !!s && !DIGITS_ONLY.test(s);

  /** A file title worth sending: not empty, not a title Office gives by itself, and not the file's own name (OA-7b2 fix 4). */
  function realTitle(title, fileName) {
    const t = clean(title);
    const low = t.toLowerCase();
    if (!t || DEFAULT_TITLES.includes(low)) return "";
    const own = clean(String(fileName || "").replace(/^.*[\\/]/, "").replace(/\.[^.]*$/, "")).toLowerCase();
    return own && low === own ? "" : t;
  }

  /**
   * A picture's alt text without our pointer sentence. The appendix modules load after this file, so they are looked up when the
   * notes are read; with none, the alt text is used as it is.
   */
  function withoutPointer(alt, kind) {
    const module = OF[POINTER_MODULE[kind]];
    const text = clean(alt);
    return module && typeof module.stripPointer === "function" ? module.stripPointer(text) : text;
  }

  // ============================================================================
  // WORD
  // ============================================================================

  /** Our link to a long description: known by its anchor, never by its words. */
  const isOurLink = (n) => n.namespaceURI === NS.W && n.localName === "hyperlink" && (attrNS(n, NS.W, "anchor") || "").startsWith(LINK_ANCHOR);

  /** A paragraph that holds our link and nothing a person wrote. */
  function isOurLinkParagraph(p) {
    const parts = Array.from(p.childNodes).filter((n) => n.nodeType === 1);
    return parts.some(isOurLink) && parts.every((n) => isOurLink(n) || (n.namespaceURI === NS.W && BESIDE_OUR_LINK.includes(n.localName)));
  }

  /** styleId to { level, caption }: a heading level (Title is 0) or null, and whether it is the Caption style. */
  async function wordStyles(reader) {
    const dom = await reader.xml(PART.STYLES);
    const map = new Map();
    for (const style of descendants(dom, NS.W, "style")) {
      const name = attrNS(child(style, NS.W, "name"), NS.W, "val") || "";
      const outline = attrNS(child(child(style, NS.W, "pPr"), NS.W, "outlineLvl"), NS.W, "val");
      const heading = HEADING_STYLE.exec(name);
      let level = null;
      if (heading) level = Number(heading[1]);
      else if (TITLE_STYLE.test(name)) level = 0;
      else if (outline !== null && Number(outline) < BODY_OUTLINE_LEVEL) level = Number(outline) + 1;
      map.set(attrNS(style, NS.W, "styleId"), { level, caption: CAPTION_STYLE.test(name) });
    }
    return map;
  }

  /**
   * A paragraph's words as a reader sees them: text runs, tabs and breaks, with deleted (tracked) text, text boxes, backup
   * copies and our own link left out. `mark`, when given, is a w:drawing whose place is written as PICTURE_MARK.
   */
  function paragraphText(p, mark) {
    const out = [];
    const walk = (node) => {
      for (let n = node.firstChild; n; n = n.nextSibling) {
        if (n.nodeType !== 1) continue;
        const local = n.localName;
        if (n.namespaceURI === NS.MC && local === "Fallback") continue;
        if (isOurLink(n)) continue;
        if (n.namespaceURI === NS.W) {
          if (local === "txbxContent" || local === "del" || local === "moveFrom" || local === "delText" || local === "instrText") continue;
          if (local === "t") out.push(n.textContent || "");
          else if (local === "tab" || local === "br" || local === "cr") out.push(" ");
          else if (local === "drawing") {
            if (n === mark) out.push(` ${PICTURE_MARK} `);
            continue;
          }
        }
        walk(n);
      }
    };
    walk(p);
    return clean(out.join(""));
  }

  function wordParagraphs(dom, styles) {
    const list = descendants(dom, NS.W, "p").filter((p) => !nearestAncestor(p, NS.W, "txbxContent") && !inFallback(p));
    // Our link lines are left out, so a caption is next to its picture again; one that ends a section stays, for sectionFor.
    const authors = list.filter((p) => !isOurLinkParagraph(p) || child(child(p, NS.W, "pPr"), NS.W, "sectPr"));
    return authors.map((p) => {
      const pPr = child(p, NS.W, "pPr");
      const style = styles.get(attrNS(child(pPr, NS.W, "pStyle"), NS.W, "val")) || { level: null, caption: false };
      const ownOutline = attrNS(child(pPr, NS.W, "outlineLvl"), NS.W, "val");
      const level = ownOutline !== null ? (Number(ownOutline) < BODY_OUTLINE_LEVEL ? Number(ownOutline) + 1 : null) : style.level;
      const seq =
        descendants(p, NS.W, "instrText").some((i) => SEQ_FIELD.test(i.textContent || "")) ||
        descendants(p, NS.W, "fldSimple").some((f) => SEQ_FIELD.test(attrNS(f, NS.W, "instr") || ""));
      return {
        el: p,
        text: paragraphText(p, null),
        level,
        captionStyle: style.caption,
        seq,
        pictures: descendants(p, NS.W, "drawing").filter((d) => !inFallback(d)).length,
        row: nearestAncestor(p, NS.W, "tr"),
        sectPr: child(pPr, NS.W, "sectPr"),
      };
    });
  }

  /** How a paragraph is a caption, or null. Only a filled paragraph with no picture and no heading level can be one. */
  function captionKind(p) {
    if (!p || !isCaptionText(p.text) || p.pictures > 0 || p.level !== null) return null;
    if (p.captionStyle) return CAPTION_BY.STYLE;
    if (p.seq) return CAPTION_BY.FIELD;
    if (CAPTION_WORDS.test(p.text)) return CAPTION_BY.WORDS;
    return null;
  }

  /** Trap 1: the caption is the paragraph directly before or after, and each caption goes to one picture. */
  function findCaption(paras, i, step, taken) {
    for (let d = 1; d <= READ.CAPTION_REACH; d++) {
      const j = i + step * d;
      const by = captionKind(paras[j]);
      if (by && !taken.has(j)) return { j, by };
    }
    return null;
  }

  /** A lead-in line introduces what follows it (OA-7b3, ruling 45 rule 2): it ends with ":" or holds the word "below" or "following". */
  const LEAD_IN_END = /:$/;
  const LEAD_IN_WORDS = /\b(?:below|following)\b/i;
  const isLeadIn = (text) => LEAD_IN_END.test(text) || LEAD_IN_WORDS.test(text);

  /** How many texts at the end of a list are lead-in lines, in one unbroken run (rule 2: an earlier one does not count). */
  function leadInTail(texts) {
    let n = 0;
    while (n < texts.length && isLeadIn(texts[texts.length - 1 - n])) n++;
    return n;
  }

  /**
   * Up to two filled paragraphs on one side, stopping at a heading, skipping captions and the picture's own table row. `until`,
   * when given, ends the reading at the first paragraph it matches (a lead-in line after a picture, OA-7b3 rule 3). Used only
   * where no other picture stands between this one and a heading or the end of the part, so it never reaches another picture.
   */
  function nearText(paras, i, step, skip, until) {
    const found = [];
    for (let j = i + step; j >= 0 && j < paras.length && found.length < READ.PARAGRAPHS_EACH_SIDE; j += step) {
      const p = paras[j];
      if (p.level !== null && p.text) break;
      if (skip.has(j) || !p.text) continue;
      if (until && until(p.text)) break;
      found.push(p.text);
    }
    if (step < 0) found.reverse();
    return found;
  }

  /** The filled paragraphs strictly between picture paragraphs i and k (i < k), or null when a heading stands between them. */
  function between(paras, i, k) {
    const filled = [];
    for (let j = i + 1; j < k; j++) {
      const p = paras[j];
      if (p.level !== null && p.text) return null;
      if (p.text) filled.push(j);
    }
    return filled;
  }

  /**
   * The text before and after each paragraph that holds a picture (OA-7b3, ruling 45), as lists of paragraph texts:
   * 1. the text between two pictures goes to the first as its text after, except the unbroken run of lead-in lines at its end,
   *    which goes to the second as its text before, and only that;
   * 3. a lead-in line is never a picture's text after: reading after the last picture before a heading or the part's end stops at one;
   * 4. pictures with no filled paragraph between them share the first one's text before.
   * The first picture's text before is read as before. Captions are taken first; the two-paragraph limit holds on each side.
   */
  function shareNearText(paras, pics, taken) {
    const rowOf = new Map();
    for (const pic of pics) if (pic.i >= 0 && !rowOf.has(pic.i)) rowOf.set(pic.i, tableRowOf(pic.drawing).row);
    const order = Array.from(rowOf.keys()).sort((a, b) => a - b);
    const limit = READ.PARAGRAPHS_EACH_SIDE;
    const textsOf = (js) => js.map((j) => paras[j].text);
    const out = new Map();
    order.forEach((i, n) => {
      const row = rowOf.get(i);
      const skip = new Set(taken.keys());
      if (row) paras.forEach((p, j) => p.row === row && skip.add(j));
      const keep = (js) => textsOf(js.filter((j) => !skip.has(j)));
      const prev = n > 0 ? between(paras, order[n - 1], i) : null;
      const next = n < order.length - 1 ? between(paras, i, order[n + 1]) : null;

      let before;
      if (prev === null) before = nearText(paras, i, -1, skip);
      else if (prev.length === 0) before = out.get(order[n - 1]).before;
      else {
        const open = prev.filter((j) => !taken.has(j));
        const tail = open.slice(open.length - leadInTail(textsOf(open)));
        before = keep(tail).slice(-limit);
      }

      let after;
      if (next === null) after = nearText(paras, i, 1, skip, isLeadIn);
      else {
        const open = next.filter((j) => !taken.has(j));
        const body = open.slice(0, open.length - leadInTail(textsOf(open)));
        after = keep(body).slice(0, limit);
      }
      out.set(i, { before, after });
    });
    return out;
  }

  function headingPath(paras, i) {
    const path = [];
    let ceiling = Infinity;
    for (let j = i - 1; j >= 0 && ceiling > 0; j--) {
      const p = paras[j];
      if (p.level === null || !p.text || p.level >= ceiling) continue;
      path.unshift(clipStart(p.text, within(LINE_LIMIT.PLACE)));
      ceiling = p.level;
    }
    return path;
  }

  /** The sentence the picture sits in, when its own paragraph has words besides the picture. */
  function sentenceOf(host, drawing) {
    if (!host.text) return "";
    const marked = paragraphText(host.el, drawing);
    const sentence = marked.split(SENTENCE_BREAK).find((s) => s.includes(PICTURE_MARK)) || "";
    return clipStart(sentence, within(LINE_LIMIT.SENTENCE));
  }

  /** The other cells of the picture's table row, and the row's paragraphs (trap 3: never repeated as text before or after). */
  function tableRowOf(drawing) {
    const cell = nearestAncestor(drawing, NS.W, "tc");
    const row = nearestAncestor(drawing, NS.W, "tr");
    if (!cell || !row) return { text: "", row: null };
    const cells = children(row, NS.W, "tc")
      .filter((c) => c !== cell)
      .map((c) => clean(descendants(c, NS.W, "p").filter((p) => !nearestAncestor(p, NS.W, "txbxContent")).map((p) => paragraphText(p, null)).join(JOIN.PARAGRAPHS)))
      .filter(Boolean);
    return { text: clipStart(cells.join(JOIN.CELLS), within(LINE_LIMIT.TABLE_ROW)), row };
  }

  /** The text column's width in EMU from a section's page size and side margins, or null. */
  function columnWidth(sectPr) {
    const size = child(sectPr, NS.W, "pgSz");
    if (!size) return null;
    const margin = child(sectPr, NS.W, "pgMar");
    const page = Number(attrNS(size, NS.W, "w"));
    const left = Number(attrNS(margin, NS.W, "left")) || 0;
    const right = Number(attrNS(margin, NS.W, "right")) || 0;
    const width = (page - left - right) * EMU_PER_TWIP;
    return width > 0 ? width : null;
  }

  /** The section that holds body paragraph i: the first paragraph at or after it that ends a section, else the body's own. */
  function sectionFor(paras, i, bodySect) {
    for (let j = i; j < paras.length; j++) if (paras[j].sectPr) return paras[j].sectPr;
    return bodySect;
  }

  async function readWord(state, reader, listing) {
    const styles = await wordStyles(reader);
    const body = await reader.xml(PART.BODY);
    const bodyParas = wordParagraphs(body, styles);
    const bodySect = child(child(body.documentElement, NS.W, "body"), NS.W, "sectPr");
    const byKey = new Map();
    const listed = new Set(listing.map((p) => p.key));

    const parts = Array.from(new Set(listing.map((p) => p.part)));
    for (const partPath of parts) {
      const dom = partPath === PART.BODY ? body : await reader.xml(partPath);
      const paras = partPath === PART.BODY ? bodyParas : wordParagraphs(dom, styles);
      const indexOf = new Map(paras.map((p, i) => [p.el, i]));
      const located = await OF.locators.word(state, reader, partPath, dom);

      // Each picture's drawing and host paragraph (the outer one when the drawing sits in a text box).
      const pics = located.map((loc) => {
        const drawing = nearestAncestor(loc.elements.read, NS.W, "drawing");
        let host = nearestAncestor(drawing, NS.W, "p");
        while (host && nearestAncestor(host, NS.W, "txbxContent")) host = nearestAncestor(host, NS.W, "p");
        return { key: loc.key, drawing, i: host ? indexOf.get(host) : -1 };
      });
      // Captions: after a picture first, then before; the last picture of a paragraph takes the one after, the first the one before.
      const taken = new Map();
      const captionOf = new Map();
      const lastInPara = new Map();
      const firstInPara = new Map();
      for (const pic of pics) {
        lastInPara.set(pic.i, pic.key);
        if (!firstInPara.has(pic.i)) firstInPara.set(pic.i, pic.key);
      }
      for (const [step, owners] of [[1, lastInPara], [-1, firstInPara]]) {
        for (const pic of pics) {
          if (pic.i < 0 || captionOf.has(pic.key) || owners.get(pic.i) !== pic.key) continue;
          const found = findCaption(paras, pic.i, step, taken);
          if (!found) continue;
          taken.set(found.j, pic.key);
          captionOf.set(pic.key, { text: clipStart(paras[found.j].text, within(LINE_LIMIT.CAPTION)), by: found.by });
        }
      }

      // Text before and after, shared out between neighbouring pictures (OA-7b3); nearby text never runs past a picture (OA-7b2 fix 3).
      const near = shareNearText(paras, pics, taken);

      // Every picture in the part takes part in sharing out captions; only listed ones (the listing stops at its cap) are read further.
      for (const pic of pics) {
        if (!listed.has(pic.key)) continue;
        const out = { headings: [], caption: captionOf.get(pic.key) || null, sentence: "", tableRow: "", textBefore: "", textAfter: "", widthShare: null, widthOverHeight: null };
        const holder = child(pic.drawing, NS.WP, "inline") || child(pic.drawing, NS.WP, "anchor");
        const extent = child(holder, NS.WP, "extent");
        const cx = Number(attr(extent, "cx"));
        const cy = Number(attr(extent, "cy"));
        const column = columnWidth(partPath === PART.BODY && pic.i >= 0 ? sectionFor(paras, pic.i, bodySect) : sectionFor(bodyParas, bodyParas.length, bodySect));
        if (cx > 0 && column) out.widthShare = round(cx / column, SHARE_STEPS);
        if (cx > 0 && cy > 0) out.widthOverHeight = round(cx / cy, RATIO_STEPS);

        if (pic.i >= 0) {
          const host = paras[pic.i];
          const table = tableRowOf(pic.drawing);
          const nearby = near.get(pic.i);
          out.headings = headingPath(paras, pic.i);
          out.sentence = sentenceOf(host, pic.drawing);
          out.tableRow = table.text;
          out.textBefore = clipEnd(nearby.before.join(JOIN.PARAGRAPHS), within(LINE_LIMIT.TEXT_BEFORE));
          out.textAfter = clipStart(nearby.after.join(JOIN.PARAGRAPHS), within(LINE_LIMIT.TEXT_AFTER));
        }
        byKey.set(pic.key, out);
      }
    }
    return { byKey, slideCount: null };
  }

  // ============================================================================
  // POWERPOINT
  // ============================================================================

  const placeholderOf = (el) => {
    const nv = children(el, NS.P, null).find((c) => /^nv/.test(c.localName));
    const ph = child(child(nv, NS.P, "nvPr"), NS.P, "ph");
    return ph ? { type: attr(ph, "type") || DEFAULT_PLACEHOLDER_TYPE, idx: attr(ph, "idx") } : null;
  };

  /** A shape's own box from its spPr (or grpSpPr) transform, in EMU, or null. */
  function ownBox(el) {
    const spPr = child(el, NS.P, "spPr") || child(el, NS.P, "grpSpPr");
    const xfrm = child(spPr, NS.A, "xfrm") || child(el, NS.P, "xfrm");
    const off = child(xfrm, NS.A, "off");
    const ext = child(xfrm, NS.A, "ext");
    if (!off || !ext) return null;
    return { x: Number(attr(off, "x")), y: Number(attr(off, "y")), w: Number(attr(ext, "cx")), h: Number(attr(ext, "cy")) };
  }

  /** Map a box through every group it sits in, from the inside out. */
  function throughGroups(el, box) {
    let b = box;
    for (let g = nearestAncestor(el, NS.P, "grpSp"); g && b; g = nearestAncestor(g, NS.P, "grpSp")) {
      const xfrm = child(child(g, NS.P, "grpSpPr"), NS.A, "xfrm");
      const off = child(xfrm, NS.A, "off");
      const ext = child(xfrm, NS.A, "ext");
      const chOff = child(xfrm, NS.A, "chOff");
      const chExt = child(xfrm, NS.A, "chExt");
      if (!off || !ext || !chOff || !chExt) continue;
      const sx = Number(attr(chExt, "cx")) ? Number(attr(ext, "cx")) / Number(attr(chExt, "cx")) : 1;
      const sy = Number(attr(chExt, "cy")) ? Number(attr(ext, "cy")) / Number(attr(chExt, "cy")) : 1;
      b = {
        x: Number(attr(off, "x")) + (b.x - Number(attr(chOff, "x"))) * sx,
        y: Number(attr(off, "y")) + (b.y - Number(attr(chOff, "y"))) * sy,
        w: b.w * sx,
        h: b.h * sy,
      };
    }
    return b;
  }

  const designPlaceholders = (dom) =>
    dom ? [...descendants(dom, NS.P, "sp"), ...descendants(dom, NS.P, "pic")].map((el) => ({ el, ph: placeholderOf(el) })).filter((x) => x.ph) : [];

  /** Trap 4: a placeholder with no position of its own takes it from the layout (by index, else by type), then the master (by type). */
  function inheritedBox(ph, design) {
    const inLayout = (ph.idx !== null && design.layout.find((x) => x.ph.idx === ph.idx)) || design.layout.find((x) => x.ph.type === ph.type);
    const layoutBox = inLayout ? ownBox(inLayout.el) : null;
    if (layoutBox) return layoutBox;
    const wanted = MASTER_TYPE[ph.type] || ph.type;
    const inMaster = design.master.find((x) => (MASTER_TYPE[x.ph.type] || x.ph.type) === wanted);
    const masterBox = inMaster ? ownBox(inMaster.el) : null;
    if (masterBox) return masterBox;
    return null;
  }

  function boxOf(el, design) {
    let box = ownBox(el);
    const ph = placeholderOf(el);
    if (!box && ph) box = inheritedBox(ph, design);
    return box ? throughGroups(el, box) : null;
  }

  /** Slide furniture (OA-7b2 fix 1): typed sldNum, ftr or dt on the slide, or, with no type of its own, by the layout's placeholder of the same idx. */
  function isFurniture(ph, design) {
    if (!ph) return false;
    if (FURNITURE_TYPES.includes(ph.type)) return true;
    if (ph.type !== DEFAULT_PLACEHOLDER_TYPE || ph.idx === null) return false;
    const inLayout = design.layout.find((x) => x.ph.idx === ph.idx);
    return !!inLayout && FURNITURE_TYPES.includes(inLayout.ph.type);
  }

  const shapeText = (el) =>
    clean(
      descendants(el, NS.A, "p")
        .map((p) => clean(descendants(p, NS.A, "t").map((t) => t.textContent || "").join("")))
        .filter(Boolean)
        .join(JOIN.SLIDE),
    );

  /** The slide's shapes in reading order, looking into groups and into the first choice of alternate content. */
  function slideShapes(root, design) {
    const out = [];
    const walk = (node) => {
      for (let n = node.firstChild; n; n = n.nextSibling) {
        if (n.nodeType !== 1) continue;
        if (n.namespaceURI === NS.MC && n.localName === "AlternateContent") {
          const choice = child(n, NS.MC, "Choice");
          if (choice) walk(choice);
          continue;
        }
        if (n.namespaceURI !== NS.P) continue;
        if (n.localName === "grpSp") walk(n);
        else if (n.localName === "sp") {
          const ph = placeholderOf(n);
          out.push({ el: n, kind: "sp", ph, furniture: isFurniture(ph, design), text: shapeText(n), box: boxOf(n, design) });
        } else if (n.localName === "pic") out.push({ el: n, kind: "pic", ph: placeholderOf(n), text: "", box: boxOf(n, design) });
        else if (n.localName === "graphicFrame" || n.localName === "cxnSp") {
          const table = descendants(n, NS.A, "tbl")[0];
          out.push({ el: n, kind: "frame", ph: null, text: table ? shapeText(table) : "", box: null });
        }
      }
    };
    walk(child(child(root.documentElement, NS.P, "cSld"), NS.P, "spTree") || root.documentElement);
    return out;
  }

  const isTitle = (s) => s.ph && TITLE_TYPES.includes(s.ph.type);
  const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
  const distance = (a, b) => Math.hypot(centre(a).x - centre(b).x, centre(a).y - centre(b).y);

  /** Trap 2: a text box is a caption only when it starts within half the picture's height under it, and the picture is the nearest. */
  const under = (b, p) => b.y >= p.y + p.h && b.y <= p.y + p.h + p.h * READ.CAPTION_BOX_REACH && b.x < p.x + p.w && b.x + b.w > p.x;

  function slideCaptions(shapes, pics) {
    const positioned = pics.filter((p) => p.box);
    const best = new Map();
    for (const cand of shapes) {
      if (cand.kind !== "sp" || !isCaptionText(cand.text) || cand.furniture || !cand.box || isTitle(cand)) continue;
      const nearest = positioned.reduce((a, p) => (!a || distance(cand.box, p.box) < distance(cand.box, a.box) ? p : a), null);
      for (const pic of positioned) {
        if (!under(cand.box, pic.box)) continue;
        if (pic !== nearest) continue;
        const gap = cand.box.y - (pic.box.y + pic.box.h);
        const held = best.get(pic.key);
        if (!held || gap < held.gap) best.set(pic.key, { shape: cand, gap });
      }
    }
    return best;
  }

  /** Whether a slide is one of our description slides. A slide that cannot be read is not. */
  async function isAppendixSlide(reader, partPath) {
    try {
      const dom = await reader.xml(partPath);
      return !!dom && attr(child(dom.documentElement, NS.P, "cSld"), "name") === APPENDIX_MARKER;
    } catch (e) {
      logWarn(`could not read ${partPath}, so it is counted as the author's slide`, e && e.message);
      return false;
    }
  }

  /**
   * How many of our description slides end the deck (OA-24b). Read back from the last slide and stop at the first that is not ours:
   * one of ours placed before an author's slide stays counted, and a deck without ours costs one extra slide read. One a person has
   * put a listed picture on is counted too (OA-24c), so "slide 8 of 6" cannot happen.
   */
  async function trailingAppendixSlides(reader, partPaths, pictureParts) {
    let found = 0;
    for (let i = partPaths.length - 1; i >= 0; i--) {
      if (pictureParts.has(partPaths[i]) || !(await isAppendixSlide(reader, partPaths[i]))) break;
      found++;
    }
    return found;
  }

  /**
   * OA-25c: the lines an earlier save wrote into speaker notes, from the reload record. Our words never go back to the model as the author's. A run
   * a person has edited no longer matches, so it is theirs and is read. The writer and the record reader are looked up when called.
   */
  async function writtenNotesRuns(pkg) {
    const notes = OF.appendixPptx && OF.appendixPptx.notes;
    if (!notes || !OF.registry) return [];
    const record = await OF.registry.read(pkg);
    return notes.recorded(record.data);
  }

  /** A body placeholder's text without the recorded runs; with none, exactly shapeText. */
  function authorText(shape, runs) {
    if (!runs.length) return shapeText(shape);
    const notes = OF.appendixPptx.notes;
    const paragraphs = descendants(shape, NS.A, "p");
    const ours = notes.indexesInRuns(paragraphs.map(notes.paragraphText), runs);
    return clean(
      paragraphs
        .filter((_, i) => !ours.has(i))
        .map((p) => clean(descendants(p, NS.A, "t").map((t) => t.textContent || "").join("")))
        .filter(Boolean)
        .join(JOIN.SLIDE),
    );
  }

  async function readSlides(state, reader, listing, runs) {
    const pres = await reader.xml(PART.PRESENTATION);
    const presRels = await readRelationships(reader, PART.PRESENTATION);
    const size = descendants(pres, NS.P, "sldSz")[0];
    const slideW = Number(attr(size, "cx")) || null;
    const slideH = Number(attr(size, "cy")) || null;
    const ids = children(descendants(pres, NS.P, "sldIdLst")[0], NS.P, "sldId");
    const idOfPart = new Map();
    const slidePaths = [];
    for (const id of ids) {
      const rel = presRels.get(attrNS(id, NS.R, "id"));
      slidePaths.push(rel ? rel.path : null);
      if (rel) idOfPart.set(rel.path, attr(id, "id"));
    }
    const sectionOfId = new Map();
    for (const section of descendants(pres, NS_EXTRA.P14, "section")) {
      const name = clean(attr(section, "name"));
      const sent = name === DEFAULT_SECTION_NAME ? "" : name;
      for (const id of descendants(section, NS_EXTRA.P14, "sldId")) sectionOfId.set(attr(id, "id"), sent);
    }

    const byKey = new Map();
    const parts = Array.from(new Set(listing.map((p) => p.part)));
    for (const partPath of parts) {
      const dom = await reader.xml(partPath);
      const rels = Array.from((await readRelationships(reader, partPath)).values());
      const layoutPath = (rels.find((r) => r.type.endsWith(REL_TYPE_END.LAYOUT)) || {}).path || null;
      const notesPath = (rels.find((r) => r.type.endsWith(REL_TYPE_END.NOTES)) || {}).path || null;
      const layout = layoutPath ? await reader.xml(layoutPath) : null;
      const layoutRels = layoutPath ? Array.from((await readRelationships(reader, layoutPath)).values()) : [];
      const masterPath = (layoutRels.find((r) => r.type.endsWith(REL_TYPE_END.MASTER)) || {}).path || null;
      const master = masterPath ? await reader.xml(masterPath) : null;
      const design = { layout: designPlaceholders(layout), master: designPlaceholders(master) };
      const notes = notesPath ? await reader.xml(notesPath) : null;

      const shapes = slideShapes(dom, design);
      const located = await OF.locators.pptx(state, reader, partPath, dom);
      const shapeOfEl = new Map(shapes.map((s) => [s.el, s]));
      const pics = located.map((loc) => {
        const el = nearestAncestor(loc.elements.read, NS.P, "pic");
        const shape = shapeOfEl.get(el);
        return { key: loc.key, el, box: shape ? shape.box : boxOf(el, design) };
      });
      const captions = slideCaptions(shapes, pics);
      const captionShapes = new Set(Array.from(captions.values(), (c) => c.shape));
      const title = shapes.find((s) => isTitle(s) && s.text);
      // Slide furniture is never slide text; it still counts as something else on the slide (busy, below).
      const others = shapes.filter((s) => s.text && !s.furniture && s !== title && !captionShapes.has(s)).map((s) => s.text);
      const notesText = notes
        ? descendants(notes, NS.P, "sp").filter((sp) => { const ph = placeholderOf(sp); return ph && ph.type === "body"; }).map((sp) => authorText(sp, runs)).filter(Boolean).join(JOIN.SLIDE)
        : "";
      const busy = shapes.some((s) => (s.kind === "sp" && (s.text || !s.ph)) || s.kind === "frame" || (s.kind === "pic" && !pics.some((p) => p.el === s.el)));
      const sectionName = sectionOfId.get(idOfPart.get(partPath)) || null;
      const layoutName = layout ? clean(attr(child(layout.documentElement, NS.P, "cSld"), "name")) || null : null;

      for (const pic of pics) {
        const caption = captions.get(pic.key);
        const b = pic.box;
        byKey.set(pic.key, {
          section: sectionName,
          layoutName,
          slideTitle: title ? clipStart(title.text, within(LINE_LIMIT.SLIDE_TITLE)) : "",
          caption: caption ? { text: clipStart(caption.shape.text, within(LINE_LIMIT.CAPTION)), by: CAPTION_BY.TEXT_BOX } : null,
          slideText: clipStart(others.join(JOIN.SLIDE), within(LINE_LIMIT.SLIDE_TEXT)),
          notes: clipStart(clean(notesText), within(LINE_LIMIT.NOTES)),
          picturesOnSlide: pics.length,
          aloneOnSlide: pics.length === 1 && !busy,
          position: b && slideW && slideH ? { x: round(b.x / slideW, SHARE_STEPS), y: round(b.y / slideH, SHARE_STEPS), w: round(b.w / slideW, SHARE_STEPS), h: round(b.h / slideH, SHARE_STEPS) } : null,
          widthShare: b && slideW ? round(b.w / slideW, SHARE_STEPS) : null,
          areaShare: b && slideW && slideH ? round((b.w * b.h) / (slideW * slideH), SHARE_STEPS) : null,
          widthOverHeight: b && b.h > 0 ? round(b.w / b.h, RATIO_STEPS) : null,
        });
      }
    }
    return { byKey, slideCount: ids.length - (await trailingAppendixSlides(reader, slidePaths, new Set(parts))) };
  }

  // ============================================================================
  // PUBLIC: THE READER
  // ============================================================================

  const numbersWhere = (list, self, test) => list.filter((p) => p !== self && test(p)).map((p) => p.number);

  /**
   * @param {object} pkg  a Package from OfficeFiles.open
   * @param {{ listing?: object, fileName?: string }} [options]  `listing`: the result of OfficeFiles.pictures(pkg), to save reading
   *   the pictures again; `fileName`: the file's name, so a title that only repeats it is left out (else pkg.fileName is used)
   * @returns {Promise<{ file: {kind: string, title: string}, entries: object[] }>}  one entry per listed picture, in listing order
   */
  async function pictureContext(pkg, options) {
    const opts = options && typeof options === "object" ? options : {};
    const state = stateOf(pkg);
    const listing = opts.listing && Array.isArray(opts.listing.pictures) ? opts.listing : await OF.pictures(pkg);
    const reader = createReader(state);
    const core = await reader.xml(PART.CORE);
    const fileName = typeof opts.fileName === "string" ? opts.fileName : pkg.fileName;
    const title = clipStart(realTitle(textOf(core, NS_EXTRA.DC, "title"), fileName), within(LINE_LIMIT.FILE));
    const file = Object.freeze({ kind: pkg.kind, title });

    const list = listing.pictures.map((p, i) => ({ ...p, number: i + 1 }));
    const read = pkg.kind === PACKAGE_KIND.DOCX ? await readWord(state, reader, list) : await readSlides(state, reader, list, await writtenNotesRuns(pkg));

    const quotableAlt = (alt) => realAlt(withoutPointer(alt, pkg.kind));
    const entries = list.map((p, i) => {
      const r = read.byKey.get(p.key) || {};
      const sameStoredFileAs = p.media ? numbersWhere(list, p, (q) => q.media && q.media.part === p.media.part) : [];
      const sameContentAs = p.media && p.media.hash ? numbersWhere(list, p, (q) => q.media && q.media.hash === p.media.hash && q.media.part !== p.media.part) : [];
      const neighbour = (q) => (q ? { number: q.number, alt: clipStart(quotableAlt(q.alt), within(LINE_LIMIT.NEIGHBOUR_ALT)) } : null);
      return {
        key: p.key,
        number: p.number,
        of: list.length,
        file,
        place: { kind: p.place.kind, slideNumber: p.place.slideNumber, hidden: p.place.hidden },
        slideCount: read.slideCount,
        section: r.section || null,
        layoutName: r.layoutName || null,
        headings: r.headings || [],
        caption: r.caption || null,
        sentence: r.sentence || "",
        tableRow: r.tableRow || "",
        textBefore: r.textBefore || "",
        textAfter: r.textAfter || "",
        slideTitle: r.slideTitle || "",
        slideText: r.slideText || "",
        notes: r.notes || "",
        picturesOnSlide: r.picturesOnSlide === undefined ? null : r.picturesOnSlide,
        aloneOnSlide: r.aloneOnSlide === undefined ? null : r.aloneOnSlide,
        alt: quotableAlt(p.alt),
        decorative: !!p.decorative,
        inHeaderFooter: HEADER_FOOTER.includes(p.place.kind),
        sameStoredFileAs,
        sameContentAs,
        neighbours: { before: neighbour(list[i - 1]), after: neighbour(list[i + 1]) },
        size: { widthShare: r.widthShare === undefined ? null : r.widthShare, areaShare: r.areaShare === undefined ? null : r.areaShare, widthOverHeight: r.widthOverHeight === undefined ? null : r.widthOverHeight },
        position: r.position || null,
      };
    });
    logInfo(`read what the file says about ${entries.length} pictures`);
    return { file, entries };
  }

  // ============================================================================
  // PUBLIC: THE BLOCK
  // ============================================================================

  const quoted = (s, limit) => `"${clipStart(s, within(limit))}"`;
  const numberList = (numbers) => {
    if (numbers.length === 1) return `picture ${numbers[0]}`;
    return `pictures ${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;
  };

  function placeValue(e) {
    if (e.place.kind === "slide") {
      const hidden = e.place.hidden ? " (hidden slide)" : "";
      const section = e.section ? `, in the section "${e.section}"` : "";
      return `Picture ${e.number} of ${e.of}, slide ${e.place.slideNumber} of ${e.slideCount}${hidden}${section}.`;
    }
    const headings = e.headings.length ? `, under the headings ${e.headings.map((h) => `"${h}"`).join(JOIN.HEADINGS)}` : "";
    return `Picture ${e.number} of ${e.of}. ${PLACE_WORDS[e.place.kind] || ""}${headings}.`;
  }

  function fileValue(e) {
    const words = FILE_WORDS[e.file.kind] || "";
    if (!e.file.title) return `${words}.`;
    const frame = `${words}, titled "".`;
    return `${words}, titled "${clipStart(e.file.title, LINE_LIMIT.FILE - frame.length)}".`;
  }

  /** Each line's value, or "" when the file has nothing for it. */
  const VALUE = Object.freeze({
    file: (e) => fileValue(e),
    place: (e) => clipStart(placeValue(e), LINE_LIMIT.PLACE),
    slideTitle: (e) => (e.slideTitle ? quoted(e.slideTitle, LINE_LIMIT.SLIDE_TITLE) : ""),
    caption: (e) => (e.caption && e.caption.text ? quoted(e.caption.text, LINE_LIMIT.CAPTION) : ""),
    sentence: (e) => (e.sentence ? quoted(e.sentence, LINE_LIMIT.SENTENCE) : ""),
    tableRow: (e) => (e.tableRow ? quoted(e.tableRow, LINE_LIMIT.TABLE_ROW) : ""),
    textBefore: (e) => (e.textBefore ? `"${clipEnd(e.textBefore, within(LINE_LIMIT.TEXT_BEFORE))}"` : ""),
    textAfter: (e) => (e.textAfter ? quoted(e.textAfter, LINE_LIMIT.TEXT_AFTER) : ""),
    slideText: (e) => (e.slideText ? quoted(e.slideText, LINE_LIMIT.SLIDE_TEXT) : ""),
    notes: (e) => (e.notes ? quoted(e.notes, LINE_LIMIT.NOTES) : ""),
    onSlide: (e) => {
      if (e.aloneOnSlide) return "this picture is the only thing on the slide.";
      if (e.picturesOnSlide > 1) return clipStart(`one of ${e.picturesOnSlide} pictures on the slide.`, LINE_LIMIT.ON_SLIDE);
      return "";
    },
    sameAs: (e) => {
      const numbers = Array.from(new Set([...(e.sameStoredFileAs || []), ...(e.sameContentAs || [])])).sort((a, b) => a - b);
      return numbers.length ? clipStart(`${numberList(numbers)}.`, LINE_LIMIT.SAME_AS) : "";
    },
    neighbours: (e) => {
      const n = e.neighbours || {};
      const parts = [];
      if (n.before && n.before.alt) parts.push(`picture ${n.before.number}, before it: ${quoted(n.before.alt, LINE_LIMIT.NEIGHBOUR_ALT)}`);
      if (n.after && n.after.alt) parts.push(`picture ${n.after.number}, after it: ${quoted(n.after.alt, LINE_LIMIT.NEIGHBOUR_ALT)}`);
      return parts.length ? `${parts.join("; ")}.` : "";
    },
  });

  /**
   * The block of notes for one picture: labelled lines in the design's order, a line left out when empty, each value within its
   * own limit, and the whole within 2,000 characters (later lines are cut, then left out, to fit).
   * @param {object} entry  one entry from pictureContext
   * @returns {string}
   */
  function pictureContextBlock(entry) {
    const lines = [];
    let used = 0;
    for (const name of LINE_ORDER) {
      const value = VALUE[name](entry);
      if (!value) continue;
      const prefix = `- **${LABEL[name]}:** `;
      const sep = lines.length ? 1 : 0;
      if (used + sep + prefix.length + value.length <= BLOCK_MAX) {
        lines.push(prefix + value);
        used += sep + prefix.length + value.length;
        continue;
      }
      const room = BLOCK_MAX - used - sep - prefix.length;
      if (room >= MIN_FIT) lines.push(prefix + clipStart(value, room));
      break;
    }
    return lines.join("\n");
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  if (typeof OF.pictureContext === "function") {
    logWarn("OfficeFiles.pictureContext is already published; keeping the first one");
  } else {
    OF.pictureContext = pictureContext;
    OF.pictureContextBlock = pictureContextBlock;
    OF.CONTEXT_LIMITS = Object.freeze({ lines: LINE_LIMIT, block: BLOCK_MAX, read: READ });
    OF.NOT_REAL_ALT = NOT_REAL_ALT;
    OF.CONTEXT_APPENDIX_MARKER = APPENDIX_MARKER;
    logDebug("published pictureContext and pictureContextBlock");
  }
})();
