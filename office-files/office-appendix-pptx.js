/**
 * office-appendix-pptx.js: the PowerPoint long-descriptions slides for the shared Office module, as TEXT IN, TEXT OUT.
 *
 * OfficeFiles.appendixPptx.build(pkg, entries, options) reads an opened .pptx (OfficeFiles.open) and the picture list
 * (OfficeFiles.pictures), and returns the new text of every part it changes or adds, plus the names of the parts it removes. It WRITES
 * NOTHING itself and nothing in the app calls it yet; a later parcel (OA-5d) makes OfficeFiles.write call it. The appendix is new slides
 * at the end: a first slide titled "Long descriptions" that links to each entry (cut into "Long descriptions (1 of 2)" and so on when the
 * entries do not fit one slide, OA-6e), then one slide per entry titled "Description of <title>"
 * (split across slides at a paragraph break when long), each with a "Back to slide N" link (design section 5 of
 * docs/office-files/office-alt-text-mode-design.md; rulings 7, 8, 13, 14 and 37). An earlier appendix is replaced, never added to (section 6).
 *
 * Requires office-package.js, office-pictures.js, office-write.js and office-appendix-docx.js to be loaded first. The entry name, the
 * wording of the headings, the closing AI line and the "no text" sentence are TAKEN from OfficeFiles.appendixDocx, so the Word and
 * PowerPoint appendices cannot drift apart. The Markdown reader (parseBlocks, inlineSegments) is the Word module's too, shared since
 * OA-5d: this file loads AFTER office-appendix-docx.js and does not load (it logs why) when that module or the reader is missing.
 *
 * @version 1.1.0 (OA-5d)
 * @date 8 December 2026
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error(`[OfficeAppendixPptx ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn(`[OfficeAppendixPptx WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log(`[OfficeAppendixPptx INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log(`[OfficeAppendixPptx DEBUG] ${message}`, ...args);
  }

  const OF = window.OfficeFiles;
  if (!OF || !OF.internals || !OF.parts || !OF.pictures || !OF.appendixDocx) {
    logError("office-package.js, office-pictures.js, office-write.js and office-appendix-docx.js must be loaded before office-appendix-pptx.js");
    return;
  }
  const { NS, REFUSAL, PACKAGE_KIND, fail, stateOf, createReader, resolvePartPath, directoryOf, relsPathFor, parseXml } = OF.internals;
  const DOCX = OF.appendixDocx;

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const PRESENTATION_PART = "ppt/presentation.xml";
  const PRESENTATION_RELS_PART = "ppt/_rels/presentation.xml.rels";
  const CONTENT_TYPES_PART = "[Content_Types].xml";
  const SLIDE_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";
  const SLIDE_DIRECTORY = "ppt/slides/";
  const SLIDE_PART_PATTERN = /^ppt\/slides\/slide(\d+)\.xml$/;
  const REL_BASE = `${NS.R}`;
  const REL_TYPE = Object.freeze({
    SLIDE: `${REL_BASE}/slide`,
    LAYOUT: `${REL_BASE}/slideLayout`,
    NOTES: `${REL_BASE}/notesSlide`,
    THEME: `${REL_BASE}/theme`,
  });
  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const CODE_UNSAFE = "APPENDIX_UNSAFE";
  const UNSAFE_REASON = Object.freeze({
    NO_LAYOUT: "no-usable-layout",
    LINKED_FROM_AUTHOR_SLIDE: "linked-from-author-slide",
    REFERENCED_BY_PRESENTATION: "referenced-by-presentation",
    EARLIER_SLIDE_HOLDS_PICTURE: "earlier-slide-holds-picture",
    NO_FREE_SLIDE_ID: "no-free-slide-id",
  });
  const LAYOUT_RULE = Object.freeze({ OBJ: "obj", TX: "tx", FIRST_WITH_TITLE_AND_BODY: "first-with-title-and-body" });

  /** The marker every appendix slide's p:cSld carries (design section 5). */
  const MARKER = "ImgDescAppendix";
  /**
   * OA-24a: our slides sit in their own PowerPoint section. A section of ours is known by its id and NEVER by its name: a person may have their own
   * section called "Long descriptions", or may rename ours. PowerPoint keeps the id through a save. The lead section is the one we add, for the
   * author's slides, when the deck had none: PowerPoint puts every slide in the first section if ours is the only one.
   */
  const SECTION_ID_OURS = "{1B0A6C52-7D1E-4C0B-9A35-0A24A0A24A01}";
  const SECTION_ID_LEAD = "{1B0A6C52-7D1E-4C0B-9A35-0A24A0A24A02}";
  const SECTION_LEAD_NAME = "Default Section";
  const SECTION_EXT_URI = "{521415D9-36F7-43E2-AB2F-B90AF26B5E84}";
  const NS_P14 = "http://schemas.microsoft.com/office/powerpoint/2010/main";
  /** OA-24a: what was done to the section list, reported as counts.sectionCase. */
  const SECTION_CASE = Object.freeze({
    NONE: "none",
    CREATED: "created",
    ADDED: "added",
    REWRITTEN: "rewritten",
    JOINED_LAST: "joined-last",
    UNTOUCHED: "untouched",
    REMOVED_OURS: "removed-ours",
    REMOVED_LIST: "removed-list",
  });
  /**
   * OA-6c, ruling 41 (Matthew, 8 December 2026): our slides carry their OWN text sizes, written on their runs and never on the layout or master, so a
   * deck whose layout says 32pt and one whose layout says 18pt get the same slides. OA-23b (Matthew, 22 December 2026): body text on our description
   * slides is 20pt (it was 24pt). 20pt is also ruling 41's floor, so this module never goes below it (it splits instead of shrinking). 28pt bold is
   * the house section-header size, since the house 36 to 44pt title does not fit these long titles.
   */
  const BODY_SIZE_PT = 20;
  const TITLE_SIZE_PT = 28;
  const SIZE_HUNDREDTHS = 100;
  /** Line spacing and space before are written on every paragraph too, so the fit does not depend on what the template's master happens to say. */
  const LINE_SPACING_PERCENT_THOUSANDTHS = 100000;
  const SPACE_BEFORE_PERCENT_THOUSANDTHS = 20000;
  /** OA-23a: no space after our paragraphs, said on each one, because a template's master can add its own (6pt on one real deck), which the fit does not count. */
  const SPACE_AFTER_HUNDREDTHS_PT = 0;
  /**
   * OA-23a: inside a link, tells PowerPoint to draw it in the slide's own text colour, still underlined, instead of the theme's link colour, which was
   * too pale to read on two of four real decks. This is the markup PowerPoint itself saves when a person recolours a link.
   */
  const LINK_TEXT_COLOUR_EXT =
    '<a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst>';
  const PERCENT_DIVISOR = 100000;
  /** The widest slide number the back link is expected to carry, for the room it keeps free. */
  const BACK_NUMBER_WIDEST = "0000";

  /**
   * OA-6c: how a description is cut into slides. The cut is by HEIGHT, from the body box the slide really has, not by a character count.
   * `WRAP_ALLOWANCE_CHARS` takes off each line the room a word that does not fit leaves empty; `SAFETY_LINES` leaves one line free at the bottom
   * because the estimate is not PowerPoint (INFERRED to be enough; the fit instrument measures it). Bold text is wider (per font, below) and code
   * text wider again.
   */
  const FIT = Object.freeze({
    EMU_PER_PT: 12700,
    WRAP_ALLOWANCE_CHARS: 6,
    TITLE_WRAP_ALLOWANCE_CHARS: 3,
    SAFETY_LINES: 1,
    CODE_WIDTH_EM: 0.55,
    TITLE_MAX_LINES: 2,
    /** The body box as a share of the slide, when neither the layout nor its master gives one: the 4:3 master's own (8229600 by 4525963 of 9144000 by 6858000). */
    DEFAULT_BODY_SHARE: Object.freeze({ W: 0.9, H: 0.66 }),
    DEFAULT_SLIDE: Object.freeze({ cx: 9144000, cy: 6858000 }),
    DEFAULT_INSETS: Object.freeze({ lIns: 91440, rIns: 91440, tIns: 45720, bIns: 45720 }),
  });
  /**
   * Average advance of a character in ems on description-like text (`width`), the same text in bold over regular (`bold`), and the font's own line
   * height in ems (`line`), MEASURED in Chromium for each font (`.claude/image-describer-document/measure-font-constants.mjs`, 8 December 2026)
   * and rounded UP. A font not listed gets the widest and tallest values here, so an unknown font splits earlier rather than overflowing.
   * OA-23a (22 December 2026): Aptos, Gill Sans MT and Avenir Next LT Pro are MEASURED in PowerPoint instead (OA-23r). PowerPoint draws one line at 1.20
   * times the type size in every font tried, so a line height below that was raised to it (Arial, Cambria, Georgia, Trebuchet MS, Times New Roman);
   * the higher ones stay.
   */
  const FONT_METRICS = Object.freeze({
    Aptos: Object.freeze({ width: 0.43, bold: 1.06, line: 1.2 }),
    "Gill Sans MT": Object.freeze({ width: 0.41, bold: 1.15, line: 1.2 }),
    "Avenir Next LT Pro": Object.freeze({ width: 0.46, bold: 1.08, line: 1.2 }),
    Calibri: Object.freeze({ width: 0.42, bold: 1.03, line: 1.23 }),
    Arial: Object.freeze({ width: 0.45, bold: 1.08, line: 1.2 }),
    Verdana: Object.freeze({ width: 0.52, bold: 1.12, line: 1.23 }),
    "Segoe UI": Object.freeze({ width: 0.45, bold: 1.08, line: 1.34 }),
    Tahoma: Object.freeze({ width: 0.46, bold: 1.14, line: 1.22 }),
    Cambria: Object.freeze({ width: 0.43, bold: 1.08, line: 1.2 }),
    Georgia: Object.freeze({ width: 0.45, bold: 1.17, line: 1.2 }),
    "Trebuchet MS": Object.freeze({ width: 0.47, bold: 1.05, line: 1.2 }),
    "Times New Roman": Object.freeze({ width: 0.41, bold: 1.07, line: 1.2 }),
  });
  const UNKNOWN_FONT_METRICS = Object.freeze({ width: 0.52, bold: 1.17, line: 1.34 });
  /** A slide id is at least 256 and below 2147483648 (ST_SlideId). */
  const SLIDE_ID_MIN = 256;
  const SLIDE_ID_MAX = 2147483647;

  /** The wording the design fixes. The headings are the Word module's own, so the two appendices cannot differ. */
  const TEXT = Object.freeze({
    INDEX_TITLE: DOCX.TEXT.TOP_HEADING,
    ENTRY_PREFIX: DOCX.TEXT.ENTRY_PREFIX,
    TEXT_IN_IMAGE: DOCX.TEXT.TEXT_IN_IMAGE,
    BACK_PREFIX: "Back to slide ",
    POINTER_LEAD: "A long description is on the slide titled",
    POINTER_TAIL: "at the end of this presentation.",
    DOCUMENT_POINTER_LEAD: "A long description is in the Word document that goes with this presentation, under",
  });

  /** OA-25a: where a deck's long descriptions go. "slides" is the default; "document" is a separate Word document (the docx module's companion). */
  const PLACE = Object.freeze({ SLIDES: "slides", DOCUMENT: "document" });
  const { AI_NOTICE, NO_TEXT_SENTINEL, entryName, entryNames, stripAiNotice } = DOCX;

  const LANGUAGE = "en-GB";
  const HEADING_LEVELS_FIRST = 3;
  const BULLET_INDENT = 342900;
  const BULLET_CHARACTER = "•";
  const CELL_SEPARATOR = " | ";
  const CODE_FONT = "Consolas";
  const SLIDE_ID_PREFIX_RID = "rId";
  const BOM = String.fromCharCode(0xfeff);
  const REPLACEMENT_CHAR = String.fromCharCode(0xfffd);
  const hexChar = (n) => String.fromCharCode(n);
  const INVALID_XML_CHARS = new RegExp(`[^\\t\\n\\r\\u0020-${hexChar(0xd7ff)}${hexChar(0xe000)}-${hexChar(0xfffd)}\\u{10000}-\\u{10FFFF}]`, "gu");
  /**
   * OA-25a2: the slide sentence. A name may hold a quotation mark, so anything on the line is allowed between the quotes, except the whole opening
   * of a second slide sentence: a match can never run from a person's own words, or an earlier sentence, into a later one. Group 1 is the name.
   * Saves before OA-25a2 stacked sentences whose names were cut from alt text still holding the earlier one; a name is cut at 60 characters, so it
   * can hold the earlier sentence's first words but never its whole opening.
   */
  const POINTER_TAIL = /\sA long description is on the slide titled "Description of ((?:(?!A long description is on the slide titled "Description of )[^\n])*)", at the end of this presentation\.$/;
  const POINTER_ONLY = /^A long description is on the slide titled "Description of ((?:(?!A long description is on the slide titled "Description of )[^\n])*)", at the end of this presentation\.$/;
  /** OA-25a: the document sentence. A name may hold a quotation mark, so anything on the line is allowed between the quotes. */
  const DOCUMENT_POINTER_TAIL = /\sA long description is in the Word document that goes with this presentation, under "Description of [^\n]*"\.$/;
  const DOCUMENT_POINTER_ONLY = /^A long description is in the Word document that goes with this presentation, under "Description of [^\n]*"\.$/;
  /** OA-5d: alt text that already ends a sentence (a closing quote or bracket may follow the mark) gets no full stop added before the pointer. */
  const SENTENCE_END = /[.!?][)\]}"'”’»]*$/;
  const SENTENCE_STOP = ".";
  const TITLE_TYPES =Object.freeze(["title", "ctrTitle"]);
  const BODY_TYPES = Object.freeze([null, "obj", "body"]);

  // ============================================================================
  // SMALL HELPERS
  // ============================================================================

  const cleanXmlText = (s) => String(s).replace(/\r\n?/g, "\n").replace(INVALID_XML_CHARS, REPLACEMENT_CHAR);
  const escText = (s) => cleanXmlText(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const escAttr = (s) => escText(s).replace(/"/g, "&quot;").replace(/\n/g, "&#10;").replace(/\t/g, "&#9;");
  const flat = (s) => String(s).replace(/\s+/g, " ").trim();
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  /**
   * The `descr` text for a picture that has a long description: the alt text, then one pointer sentence naming the entry's slide.
   * With no title (no long description) it is the alt text alone, and a text that already ends with a pointer is returned unchanged.
   * OA-25a: with `place` "document" the sentence names the Word document instead of a slide.
   */
  function pointerSentence(alt, title, place) {
    const text = typeof alt === "string" ? alt : "";
    if (typeof title !== "string" || title.trim() === "") return text;
    if (POINTER_TAIL.test(text) || POINTER_ONLY.test(text.trim())) return text;
    if (DOCUMENT_POINTER_TAIL.test(text) || DOCUMENT_POINTER_ONLY.test(text.trim())) return text;
    const named = `"${TEXT.ENTRY_PREFIX}${flat(title)}"`;
    const sentence = place === PLACE.DOCUMENT ? `${TEXT.DOCUMENT_POINTER_LEAD} ${named}.` : `${TEXT.POINTER_LEAD} ${named}, ${TEXT.POINTER_TAIL}`;
    const lead = text.trim();
    return lead === "" ? sentence : `${lead}${SENTENCE_END.test(lead) ? "" : SENTENCE_STOP} ${sentence}`;
  }

  /**
   * OA-5d: the alt text with our pointer sentence taken off its end, or the text unchanged when it has none. A full stop that
   * pointerSentence added stays, because it cannot be told from one the person wrote: stripPointer(pointerSentence(a, t)) is `a` when
   * `a` already ended a sentence, and `a` plus ".", trimmed, when it did not. Saving again therefore gives the same text.
   * OA-25a: either sentence comes off. OA-25a2: whatever is in the name; and, under it, every earlier slide sentence with a quotation mark in its
   * name, which saves before OA-25a2 could not take off and so added to. An earlier sentence without one was typed by a person and stays.
   */
  function stripPointer(text) {
    if (typeof text !== "string") return "";
    let out = takeOffOne(text);
    if (out === text) return text;
    for (;;) {
      const earlier = POINTER_TAIL.exec(out) || POINTER_ONLY.exec(out.trim());
      if (!earlier || !earlier[1].includes('"')) return out;
      out = takeOffOne(out);
    }
  }

  /** The text without the one pointer sentence that ends it, or unchanged. */
  function takeOffOne(text) {
    const patterns = [[DOCUMENT_POINTER_ONLY, DOCUMENT_POINTER_TAIL]];
    for (const [only, tail] of patterns) {
      if (only.test(text.trim())) return "";
      if (tail.test(text)) return text.replace(tail, "");
    }
    if (POINTER_ONLY.test(text.trim())) return "";
    return POINTER_TAIL.test(text) ? text.replace(POINTER_TAIL, "") : text;
  }

  // ============================================================================
  // A TAG SCANNER over part text: the Word module's, shared (OA-5e); this module holds no copy
  // ============================================================================

  const { scan, splice } = DOCX;

  const UNESCAPES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
  /** One attribute's value from an element's open tag, or null. `qname` is the full attribute name. */
  function attrOf(xml, el, qname) {
    const open = xml.slice(el.openStart, el.openEnd);
    const m = new RegExp(`\\s${escRe(qname)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(open);
    if (!m) return null;
    return (m[1] !== undefined ? m[1] : m[2]).replace(/&(amp|lt|gt|quot|apos);/g, (x) => UNESCAPES[x]);
  }

  const childrenOf = (els, el) => els.filter((e) => e.parent === el.index);
  const prefixOf = (qname) => (qname.includes(":") ? `${qname.split(":")[0]}:` : "");

  /** An element and then each of its ancestors up to the root. */
  function chainOf(els, el) {
    const chain = [];
    for (let e = el; e; e = e.parent >= 0 ? els[e.parent] : null) chain.push(e);
    return chain;
  }

  /** The prefix an element or the nearest ancestor binds to a namespace, or null. */
  function bindingOf(xml, els, el, ns) {
    for (const e of chainOf(els, el)) {
      const m = new RegExp(`\\sxmlns:([A-Za-z_][\\w.-]*)\\s*=\\s*["']${escRe(ns)}["']`).exec(xml.slice(e.openStart, e.openEnd));
      if (m) return m[1];
    }
    return null;
  }

  /** The value of an element's relationship-id attribute (r:id under whatever prefix is bound to the relationships namespace), or null. */
  function rIdOf(xml, els, el) {
    const prefix = bindingOf(xml, els, el, NS.R);
    return prefix === null ? null : attrOf(xml, el, `${prefix}:id`);
  }

  /** Where to put new children of an element: before its close tag, expanding a self-closing tag first. Returns an edit. */
  function appendChildEdit(xml, el, markup) {
    if (!el.selfClosing) return { pos: el.closeStart, text: markup };
    const open = xml.slice(el.openStart, el.openEnd).replace(/\s*\/>$/, ">");
    return { from: el.openStart, to: el.openEnd, text: `${open}${markup}</${el.qname}>` };
  }

  // ============================================================================
  // MARKDOWN: the reader is the Word module's, shared (OA-5d); this module holds no copy
  // ============================================================================

  const { parseBlocks, inlineSegments } = DOCX;
  if (typeof parseBlocks !== "function" || typeof inlineSegments !== "function" || typeof scan !== "function" || typeof splice !== "function") {
    logError("office-appendix-docx.js must be loaded first and must publish parseBlocks, inlineSegments, scan and splice (the shared Markdown reader and tag scanner); office-appendix-pptx.js is not loaded");
    return;
  }

  // ============================================================================
  // PARAGRAPH UNITS: a description as a list of slide paragraphs, each one a place a split may fall after
  // ============================================================================

  /**
   * One description as units { kind: "plain"|"bullet"|"number", level, ordinal, segs, chars, keepWithNext, bold }. A heading becomes a bold
   * plain paragraph that stays with the paragraph after it; a table row is one paragraph with its cells joined by " | ".
   */
  function unitsOf(markdown, stats, counters) {
    const units = [];
    const unit = (kind, segs, extra = {}) => ({ kind, level: 0, ordinal: 0, segs, keepWithNext: false, ...extra, chars: segs.reduce((n, s) => n + s.text.length, 0) });
    for (const block of parseBlocks(markdown)) {
      if (block.type === "heading") {
        units.push(unit("plain", inlineSegments(block.text, stats, { b: true }), { keepWithNext: true }));
      } else if (block.type === "table") {
        counters.tables++;
        const row = (cells, header) => {
          const segs = [];
          cells.forEach((cell, c) => {
            if (c) segs.push({ text: CELL_SEPARATOR });
            segs.push(...inlineSegments(cell, stats, header ? { b: true } : {}));
          });
          return unit("plain", segs);
        };
        units.push(row(block.header, true), ...block.rows.map((r) => row(r, false)));
      } else if (block.type === "list") {
        const counts = [];
        for (const item of block.items) {
          counts.length = Math.min(counts.length, item.level + 1);
          let ordinal = 0;
          if (item.ordered) {
            counts[item.level] = (counts[item.level] || 0) + 1;
            ordinal = counts[item.level];
          } else counts.length = Math.min(counts.length, item.level);
          units.push(unit(item.ordered ? "number" : "bullet", inlineSegments(item.text, stats), { level: item.level, ordinal }));
        }
      } else units.push(unit("plain", inlineSegments(block.text, stats)));
    }
    return units;
  }

  /** The text found in the image: plain paragraphs under a bold heading that stays with them. Never read as Markdown. */
  function textInImageUnits(text) {
    const heading = { kind: "plain", level: 0, ordinal: 0, segs: [{ text: TEXT.TEXT_IN_IMAGE, b: true }], keepWithNext: true, chars: TEXT.TEXT_IN_IMAGE.length };
    const paras = cleanXmlText(text).split(/\n\s*\n/).filter((t) => t.trim()).map((t) => ({ kind: "plain", level: 0, ordinal: 0, segs: [{ text: t.trim() }], keepWithNext: false, chars: t.trim().length }));
    return [heading, ...paras];
  }

  // ============================================================================
  // FIT (OA-6c): how tall a paragraph is at BODY_SIZE_PT (20pt since 22 December 2026) in the slide's own body box, and where the slides are cut
  // ============================================================================

  const unitText = (u) => u.segs.map((s) => cleanXmlText(s.text)).join("");

  /** The width of each hard line of a unit's text, in ems of body text (a line break starts a new line; bold and code text are wider). */
  function lineWidthsEm(u, metrics) {
    const lines = [0];
    for (const s of u.segs) {
      const em = s.code ? Math.max(metrics.width, FIT.CODE_WIDTH_EM) : s.b ? metrics.width * metrics.bold : metrics.width;
      cleanXmlText(s.text).split("\n").forEach((part, k) => {
        if (k) lines.push(0);
        lines[lines.length - 1] += part.length * em;
      });
    }
    return lines;
  }

  /** The height in points of one paragraph written at BODY_SIZE_PT in a body box `fit` describes, space before included. */
  function unitHeightPt(u, fit) {
    const indentPt = u.kind === "plain" ? 0 : (BULLET_INDENT * (u.level + 1)) / FIT.EMU_PER_PT;
    const roomPt = fit.widthPt - indentPt - FIT.WRAP_ALLOWANCE_CHARS * fit.metrics.width * BODY_SIZE_PT;
    const lineEm = Math.max(1, roomPt / BODY_SIZE_PT);
    const lines = lineWidthsEm(u, fit.metrics).reduce((n, w) => n + Math.max(1, Math.ceil(w / lineEm)), 0);
    return lines * fit.lineHeightPt + fit.spaceBeforePt;
  }

  /**
   * How many lines a title takes at TITLE_SIZE_PT bold in the title box: an ESTIMATE that only decides whether to warn (the fit instrument is what
   * measures it). A title wraps at about half a word a line, so its allowance is smaller than the body's.
   */
  function titleLines(title, fit) {
    const em = fit.metrics.width * fit.metrics.bold;
    const roomEm = Math.max(1, (fit.titleWidthPt - FIT.TITLE_WRAP_ALLOWANCE_CHARS * em * TITLE_SIZE_PT) / TITLE_SIZE_PT);
    return Math.max(1, Math.ceil((cleanXmlText(title).length * em) / roomEm));
  }

  /** The segments of a unit between two character positions of its text, each keeping its own emphasis, code face and link. */
  function sliceSegs(segs, from, to) {
    const out = [];
    let at = 0;
    for (const s of segs) {
      const text = cleanXmlText(s.text);
      const a = Math.max(from, at);
      const b = Math.min(to, at + text.length);
      if (b > a) out.push({ ...s, text: text.slice(a - at, b - at) });
      at += text.length;
    }
    return out;
  }

  const unitOf = (u, segs) => ({ ...u, segs, chars: segs.reduce((n, s) => n + s.text.length, 0) });

  /**
   * One paragraph cut in two so the first part is as much as fits in `limitPt`: at the last sentence end that fits, else the last space, else the
   * first word (so a cut always makes progress). The rest is a plain paragraph: it continues the text, so it has no bullet of its own.
   */
  function splitUnitToFit(u, limitPt, fit) {
    const text = unitText(u);
    const sentenceEnds = [...text.matchAll(/[.!?]["')\]”’]*\s+/g)].map((m) => m.index + m[0].length);
    const spaces = [...text.matchAll(/\s+/g)].map((m) => m.index + m[0].length);
    const fits = (at) => unitHeightPt(unitOf(u, sliceSegs(u.segs, 0, at)), fit) <= limitPt;
    const best = (cuts) => [...cuts].reverse().find((at) => at > 0 && at < text.length && fits(at));
    const at = best(sentenceEnds) || best(spaces) || spaces.find((n) => n > 0 && n < text.length) || text.length;
    const head = sliceSegs(u.segs, 0, at);
    const first = unitOf(u, head.map((s, k) => (k === head.length - 1 ? { ...s, text: s.text.replace(/\s+$/, "") } : s)));
    const restSegs = sliceSegs(u.segs, at, text.length);
    if (!restSegs.length) return [first, null];
    return [first, { kind: "plain", level: 0, ordinal: 0, keepWithNext: false, ...unitOf({}, restSegs) }];
  }

  /**
   * The units cut into slides: a new slide starts when the next unit would take a slide past `capacityPt` of text height, never straight after a
   * heading. A paragraph too tall for the room left on a slide that holds nothing else (or only the heading it follows) is cut at a sentence.
   */
  function cutIntoSlides(units, fit, capacityPt) {
    const slides = [[]];
    let size = 0;
    const queue = units.slice();
    while (queue.length) {
      const u = queue.shift();
      const current = slides[slides.length - 1];
      const height = unitHeightPt(u, fit);
      if (size + height <= capacityPt) {
        current.push(u);
        size += height;
        continue;
      }
      const onlyHeading = current.length === 1 && current[0].keepWithNext;
      if (current.length === 0 || onlyHeading) {
        // Nothing else on the slide to move: cut the paragraph itself.
        const [first, rest] = splitUnitToFit(u, capacityPt - size, fit);
        current.push(first);
        size += unitHeightPt(first, fit);
        if (rest) queue.unshift(rest);
        continue;
      }
      // A heading is never the last thing on a slide: it moves to the new slide with the paragraph it introduces.
      const previous = current[current.length - 1];
      const carry = previous && previous.keepWithNext && current.length > 1 ? [current.pop()] : [];
      slides.push(carry);
      size = carry.reduce((n, c) => n + unitHeightPt(c, fit), 0);
      queue.unshift(u);
    }
    return slides;
  }

  /**
   * OA-6e: the index entries cut into slides by the same height rule, in order, each entry whole (an entry is one line of text and one link, so it
   * is never cut across slides). An entry taller than a slide by itself still gets a slide of its own; `indexOverflows` then says so.
   */
  function cutIndexEntries(entries, fit, capacityPt) {
    const slides = [[]];
    let size = 0;
    for (const u of entries) {
      const height = unitHeightPt(u, fit);
      if (size + height > capacityPt && slides[slides.length - 1].length > 0) {
        slides.push([]);
        size = 0;
      }
      slides[slides.length - 1].push(u);
      size += height;
    }
    return slides;
  }

  // ============================================================================
  // DRAWINGML: runs, paragraphs, one slide part
  // ============================================================================

  /** One run: bold, italic, a code face, and optionally a slide-jump link (relationship id). A line break inside the text becomes a:br. */
  function runsXml(seg) {
    const attrs = ` lang="${LANGUAGE}" sz="${BODY_SIZE_PT * SIZE_HUNDREDTHS}"${seg.b ? ' b="1"' : ""}${seg.i ? ' i="1"' : ""}`;
    const inner = (seg.code ? `<a:latin typeface="${CODE_FONT}"/>` : "") + (seg.linkId ? `<a:hlinkClick r:id="${escAttr(seg.linkId)}" action="ppaction://hlinksldjump">${LINK_TEXT_COLOUR_EXT}</a:hlinkClick>` : "");
    const rPr = inner ? `<a:rPr${attrs}>${inner}</a:rPr>` : `<a:rPr${attrs}/>`;
    return cleanXmlText(seg.text).split("\n").map((t) => `<a:r>${rPr}<a:t>${escText(t)}</a:t></a:r>`).join("<a:br/>");
  }

  /** One paragraph. `startAt` is the first number of the run a numbered paragraph belongs to, or 0 when that run starts at 1 (see bodyXml). */
  function paragraphXml(u, startAt) {
    let pPr;
    // Line spacing, space before and space after come first in a:pPr, as the schema orders them; written so the fit does not depend on the template's master.
    const spacing = `<a:lnSpc><a:spcPct val="${LINE_SPACING_PERCENT_THOUSANDTHS}"/></a:lnSpc><a:spcBef><a:spcPct val="${SPACE_BEFORE_PERCENT_THOUSANDTHS}"/></a:spcBef><a:spcAft><a:spcPts val="${SPACE_AFTER_HUNDREDTHS_PT}"/></a:spcAft>`;
    if (u.kind === "plain") pPr = `<a:pPr marL="0" indent="0">${spacing}<a:buNone/></a:pPr>`;
    else {
      const level = u.level ? ` lvl="${u.level}"` : "";
      const lead = `marL="${BULLET_INDENT * (u.level + 1)}" indent="-${BULLET_INDENT}"${level}`;
      pPr = u.kind === "bullet"
        ? `<a:pPr ${lead}>${spacing}<a:buFont typeface="Arial"/><a:buChar char="${BULLET_CHARACTER}"/></a:pPr>`
        : `<a:pPr ${lead}>${spacing}<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"${startAt ? ` startAt="${startAt}"` : ""}/></a:pPr>`;
    }
    return `<a:p>${pPr}${u.segs.map(runsXml).join("")}</a:p>`;
  }

  /**
   * The paragraphs of one slide's body. OA-23a: PowerPoint counts on from one numbered item to the next only when both say the same `startAt`, so every
   * item of a run that starts above 1 (a list cut across slides) carries the run's first number. A run lives through deeper items inside it, and ends
   * at a plain paragraph, a shallower item, a bullet at its own level or a number that does not follow on.
   */
  function bodyXml(units) {
    const runs = []; // by level: { first, last } of the numbered run open there
    return units
      .map((u) => {
        runs.length = u.kind === "plain" ? 0 : Math.min(runs.length, u.level + 1);
        if (u.kind !== "number") {
          if (runs.length > u.level) runs[u.level] = null;
          return paragraphXml(u, 0);
        }
        const open = runs[u.level];
        const first = open && u.ordinal === open.last + 1 ? open.first : u.ordinal;
        runs[u.level] = { first, last: u.ordinal };
        return paragraphXml(u, first > 1 ? first : 0);
      })
      .join("");
  }

  const phXml = (info) => `<p:ph${info.type ? ` type="${escAttr(info.type)}"` : ""}${info.idx !== null ? ` idx="${escAttr(info.idx)}"` : ""}/>`;

  /** One appendix slide part: a title and a body placeholder that mirror the chosen layout's own, the marker on p:cSld. */
  function slideXml(title, body, layout) {
    const root = `<p:sld xmlns:a="${NS.A}" xmlns:r="${NS.R}" xmlns:p="${NS.P}">`;
    const group = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';
    const titleShape = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${phXml(layout.title)}</p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="${LANGUAGE}" sz="${TITLE_SIZE_PT * SIZE_HUNDREDTHS}" b="1"/><a:t>${escText(title)}</a:t></a:r></a:p></p:txBody></p:sp>`;
    const bodyShape = `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${phXml(layout.body)}</p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr><a:noAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody></p:sp>`;
    return `${XML_HEAD}${root}<p:cSld name="${MARKER}"><p:spTree>${group}${titleShape}${bodyShape}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  }

  /** A relationships part for one new slide: its layout first, then one slide-jump target for each slide it links to. */
  function slideRelsXml(layoutPart, slidePart, targets) {
    const rel = (id, type, target) => `<Relationship Id="${id}" Type="${type}" Target="${escAttr(target)}"/>`;
    const items = [rel(`${SLIDE_ID_PREFIX_RID}1`, REL_TYPE.LAYOUT, relativeTarget(slidePart, layoutPart))];
    targets.forEach((t, k) => items.push(rel(`${SLIDE_ID_PREFIX_RID}${k + 2}`, REL_TYPE.SLIDE, relativeTarget(slidePart, t))));
    return `${XML_HEAD}<Relationships xmlns="${NS.PKG_REL}">${items.join("")}</Relationships>`;
  }

  /** `to` as a relationship target from the part `from`. */
  function relativeTarget(from, to) {
    const a = from.split("/").slice(0, -1);
    const b = to.split("/");
    let k = 0;
    while (k < a.length && k < b.length - 1 && a[k] === b[k]) k++;
    return [...Array(a.length - k).fill(".."), ...b.slice(k)].join("/");
  }

  // ============================================================================
  // READING THE PACKAGE: relationships, slides, layouts
  // ============================================================================

  async function readText(state, reader, path) {
    const bytes = await reader.bytes(path);
    if (bytes === null) return null;
    return new state.deps.TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  }

  const withoutBom = (text) => (text.startsWith(BOM) ? text.slice(1) : text);
  const checkWellFormed = (state, text, name) => parseXml(state.deps.DOMParser, withoutBom(text), name);

  /** The relationships of a rels text: { el, id, type, target, external }. */
  function readRels(text) {
    if (text === null) return [];
    return scan(text)
      .filter((e) => e.local === "Relationship")
      .map((el) => ({ el, id: attrOf(text, el, "Id"), type: attrOf(text, el, "Type") || "", target: attrOf(text, el, "Target") || "", external: attrOf(text, el, "TargetMode") === "External" }));
  }

  const unsafe = (reason, message) => ({ ok: false, code: CODE_UNSAFE, reason, message, parts: {}, added: [], removed: [], slideIds: [] });

  /** True when this slide text's p:cSld carries the appendix marker. */
  function isMarked(text) {
    const els = scan(text);
    const cSld = els.find((e) => e.local === "cSld");
    return !!cSld && attrOf(text, cSld, "name") === MARKER;
  }

  const INSET_NAMES = Object.freeze(["lIns", "rIns", "tIns", "bIns"]);

  /**
   * OA-6c: what the first shape in a part whose placeholder passes `want` says about its own text box: its size from its a:xfrm (null where it
   * gives none, so the master's applies) and any text insets from its a:bodyPr. Read here with this module's scanner; the fit instrument reads
   * the same facts with a separate XML parser.
   */
  function shapeFacts(text, els, want) {
    const ph = els.find((e) => e.local === "ph" && want({ type: attrOf(text, e, "type"), idx: attrOf(text, e, "idx") }));
    if (!ph) return null;
    let sp = ph;
    while (sp && sp.local !== "sp") sp = sp.parent >= 0 ? els[sp.parent] : null;
    if (!sp) return null;
    const inside = (e) => chainOf(els, e).includes(sp);
    const ext = els.find((e) => e.local === "ext" && inside(e) && els[e.parent] && els[e.parent].local === "xfrm");
    const bodyPr = els.find((e) => e.local === "bodyPr" && inside(e));
    const facts = { cx: null, cy: null };
    if (ext) {
      facts.cx = Number(attrOf(text, ext, "cx"));
      facts.cy = Number(attrOf(text, ext, "cy"));
    }
    for (const name of INSET_NAMES) facts[name] = bodyPr && attrOf(text, bodyPr, name) !== null ? Number(attrOf(text, bodyPr, name)) : null;
    return facts;
  }

  /** A layout's box for one placeholder: its own facts, with the master's behind them, attribute by attribute, then PowerPoint's default insets. */
  function boxFrom(own, master) {
    const pick = (name) => [own, master].map((f) => (f && Number.isFinite(f[name]) ? f[name] : null)).find((v) => v !== null);
    const box = { cx: pick("cx"), cy: pick("cy"), source: own && Number.isFinite(own.cx) ? "layout" : master && Number.isFinite(master.cx) ? "master" : null };
    for (const name of INSET_NAMES) box[name] = pick(name) !== undefined ? pick(name) : FIT.DEFAULT_INSETS[name];
    return box.cx === undefined || box.cy === undefined ? null : box;
  }

  /** The theme's body font (its minor Latin face), or null. */
  async function readThemeFont(state, reader, masterPart, masterRels) {
    const rel = masterRels.find((r) => r.type === REL_TYPE.THEME && !r.external);
    const part = rel ? resolvePartPath(directoryOf(masterPart), rel.target) : null;
    const text = part ? await readText(state, reader, part) : null;
    const m = text === null ? null : /<a:minorFont>\s*<a:latin\s+typeface="([^"]*)"/.exec(text);
    return m ? m[1] : null;
  }

  /** The layouts the file offers, in the order its masters list them, each with the title and body placeholders it has. */
  async function readLayouts(state, reader, presText, presRoot, presEls, presRels) {
    const layouts = [];
    for (const idEl of presEls.filter((e) => e.local === "sldMasterId")) {
      const masterRel = presRels.find((r) => r.id === rIdOf(presText, presEls, idEl));
      const masterPart = masterRel && !masterRel.external ? resolvePartPath(directoryOf(PRESENTATION_PART), masterRel.target) : null;
      const masterText = masterPart ? await readText(state, reader, masterPart) : null;
      if (masterText === null) continue;
      const masterEls = scan(masterText);
      const masterRels = readRels(await readText(state, reader, relsPathFor(masterPart)));
      const font = await readThemeFont(state, reader, masterPart, masterRels);
      const masterBody = shapeFacts(masterText, masterEls, (p) => BODY_TYPES.includes(p.type));
      const masterTitle = shapeFacts(masterText, masterEls, (p) => TITLE_TYPES.includes(p.type));
      for (const layoutIdEl of masterEls.filter((e) => e.local === "sldLayoutId")) {
        const rel = masterRels.find((r) => r.id === rIdOf(masterText, masterEls, layoutIdEl));
        const part = rel && !rel.external ? resolvePartPath(directoryOf(masterPart), rel.target) : null;
        const text = part ? await readText(state, reader, part) : null;
        if (text === null) continue;
        const els = scan(text);
        const phs = els.filter((e) => e.local === "ph").map((e) => ({ type: attrOf(text, e, "type"), idx: attrOf(text, e, "idx") }));
        layouts.push({
          part,
          type: attrOf(text, els[0], "type"),
          title: phs.find((p) => TITLE_TYPES.includes(p.type)) || null,
          body: phs.find((p) => BODY_TYPES.includes(p.type)) || null,
          bodyBox: boxFrom(shapeFacts(text, els, (p) => BODY_TYPES.includes(p.type)), masterBody),
          titleBox: boxFrom(shapeFacts(text, els, (p) => TITLE_TYPES.includes(p.type)), masterTitle),
          font,
        });
      }
    }
    return layouts;
  }

  /** The layout to use, in the design's order: type "obj", then "tx", then the first with both a title and a body placeholder. */
  function chooseLayout(layouts) {
    const usable = layouts.filter((l) => l.title && l.body);
    const rules = [
      [LAYOUT_RULE.OBJ, (l) => l.type === "obj"],
      [LAYOUT_RULE.TX, (l) => l.type === "tx"],
      [LAYOUT_RULE.FIRST_WITH_TITLE_AND_BODY, () => true],
    ];
    for (const [rule, test] of rules) {
      const found = usable.find(test);
      if (found) return { ...found, rule };
    }
    return null;
  }

  /**
   * OA-6c: what the cut needs to know about the chosen layout, in points: the body box's width and height inside its insets, the title box's,
   * the theme font's metrics, and where the box came from ("layout", "master" or "default" when the file gives none and the slide size stands in).
   */
  function fitOf(layout, slideSize) {
    const known = Object.prototype.hasOwnProperty.call(FONT_METRICS, layout.font);
    const metrics = known ? FONT_METRICS[layout.font] : UNKNOWN_FONT_METRICS;
    const share = FIT.DEFAULT_BODY_SHARE;
    const body = layout.bodyBox || { ...FIT.DEFAULT_INSETS, cx: Math.round(slideSize.cx * share.W), cy: Math.round(slideSize.cy * share.H), source: "default" };
    const title = layout.titleBox || { ...FIT.DEFAULT_INSETS, cx: Math.round(slideSize.cx * share.W), cy: Math.round(slideSize.cy * share.H), source: "default" };
    const widthOf = (box) => (box.cx - box.lIns - box.rIns) / FIT.EMU_PER_PT;
    const heightOf = (box) => (box.cy - box.tIns - box.bIns) / FIT.EMU_PER_PT;
    return {
      font: layout.font,
      fontKnown: known,
      metrics,
      source: body.source || "default",
      widthPt: widthOf(body),
      bodyPt: heightOf(body),
      titleWidthPt: widthOf(title),
      titleHeightPt: heightOf(title),
      lineHeightPt: metrics.line * BODY_SIZE_PT,
      spaceBeforePt: (SPACE_BEFORE_PERCENT_THOUSANDTHS / PERCENT_DIVISOR) * BODY_SIZE_PT,
    };
  }

  /** Slide ids for `count` new slides: above every id in use, or the lowest free ones when that would pass the format's limit. */
  function allocateSlideIds(count, used) {
    const ids = [];
    const highest = used.size ? Math.max(...used) : SLIDE_ID_MIN - 1;
    if (highest + count <= SLIDE_ID_MAX) {
      for (let k = 1; k <= count; k++) ids.push(highest + k);
      return ids;
    }
    for (let candidate = SLIDE_ID_MIN; ids.length < count && candidate <= SLIDE_ID_MAX; candidate++) if (!used.has(candidate)) ids.push(candidate);
    return ids.length === count ? ids : null;
  }

  // ============================================================================
  // SECTIONS (OA-24a)
  // ============================================================================

  /**
   * The edits to presentation.xml's section list: the removed slide ids out of every section, and the new ones into a section of ours, added last.
   *
   * With slides to write:
   *   no list, or no section but (at most) an empty one of ours: a lead section holding every author slide, then ours;
   *   sections, none ours: ours added last; ours and empty: taken out and written again last, keeping its own tag, so a rename survives;
   *   ours holding an author's slide: it stays where it is and the new slides join the LAST section.
   * With none to write (old ones are being removed): our empty section goes; if that leaves only the lead one we added, still under the name we
   * gave it, or nothing, the whole list goes, with its p:ext, and the p:extLst too when it then holds nothing. A lead one a person has renamed
   * holds their words, so it stays (OA-24b).
   *
   * No two edits overlap an insertion: splice() skips a removal inside an earlier removal, so ids inside a section being taken out need no care.
   */
  function sectionEdits(xml, els, root, pp, removedIds, keptIds, newIds) {
    const edits = [];
    const writing = newIds.length > 0;
    const listEl = els.find((e) => e.local === "sectionLst") || null;
    const sections = listEl ? childrenOf(els, listEl).filter((e) => e.local === "section") : [];
    const idListOf = (section) => childrenOf(els, section).find((e) => e.local === "sldIdLst") || null;
    const idsOf = (section) => {
      const list = idListOf(section);
      return list ? childrenOf(els, list).filter((c) => c.local === "sldId" && removedIds.has(Number(attrOf(xml, c, "id")))) : [];
    };
    const staysEmpty = (section) => {
      const list = idListOf(section);
      return !list || childrenOf(els, list).filter((c) => c.local === "sldId").length === idsOf(section).length;
    };
    for (const section of sections) for (const el of idsOf(section)) edits.push({ from: el.openStart, to: el.end });

    const sp = listEl ? prefixOf(listEl.qname) : "p14:";
    const ids = (list) => `<${sp}sldIdLst>${list.map((id) => `<${sp}sldId id="${id}"/>`).join("")}</${sp}sldIdLst>`;
    const section = (name, id, list) => `<${sp}section name="${escAttr(name)}" id="${id}">${ids(list)}</${sp}section>`;
    const ours = sections.find((s) => attrOf(xml, s, "id") === SECTION_ID_OURS) || null;
    const others = sections.filter((s) => s !== ours);
    const oursEmpty = !!ours && staysEmpty(ours);
    const takeOut = (el) => edits.push({ from: el.openStart, to: el.end });
    /** Ours, written again: its own open tag as it stands (so its name, however written, is kept), with the new ids. */
    const oursAgain = () => {
      if (!ours) return section(TEXT.INDEX_TITLE, SECTION_ID_OURS, newIds);
      const open = xml.slice(ours.openStart, ours.openEnd).replace(/\s*\/?>$/, ">");
      return `${open}${ids(newIds)}</${ours.qname}>`;
    };

    if (writing) {
      if (!others.length && (!ours || oursEmpty)) {
        const markup = `${section(SECTION_LEAD_NAME, SECTION_ID_LEAD, keptIds)}${oursAgain()}`;
        if (ours) takeOut(ours);
        if (listEl) edits.push(appendChildEdit(xml, listEl, markup));
        else {
          const ext = `<${pp}ext uri="${SECTION_EXT_URI}"><p14:sectionLst xmlns:p14="${NS_P14}">${markup}</p14:sectionLst></${pp}ext>`;
          const extLst = childrenOf(els, root).find((e) => e.qname === `${pp}extLst`) || null;
          edits.push(extLst ? appendChildEdit(xml, extLst, ext) : appendChildEdit(xml, root, `<${pp}extLst>${ext}</${pp}extLst>`));
        }
        return { edits, sectionCase: SECTION_CASE.CREATED };
      }
      if (!ours) {
        edits.push(appendChildEdit(xml, listEl, oursAgain()));
        return { edits, sectionCase: SECTION_CASE.ADDED };
      }
      if (oursEmpty) {
        takeOut(ours);
        edits.push(appendChildEdit(xml, listEl, oursAgain()));
        return { edits, sectionCase: SECTION_CASE.REWRITTEN };
      }
      const last = sections[sections.length - 1];
      const lastList = idListOf(last);
      const markup = newIds.map((id) => `<${sp}sldId id="${id}"/>`).join("");
      if (lastList) edits.push(appendChildEdit(xml, lastList, markup));
      else edits.push(appendChildEdit(xml, last, ids(newIds)));
      return { edits, sectionCase: SECTION_CASE.JOINED_LAST };
    }

    if (!listEl) return { edits, sectionCase: SECTION_CASE.NONE };
    const left = sections.filter((s) => !(s === ours && oursEmpty));
    const isUntouchedLead = (s) => attrOf(xml, s, "id") === SECTION_ID_LEAD && attrOf(xml, s, "name") === SECTION_LEAD_NAME;
    const onlyOurLead = left.length === 0 || (left.length === 1 && isUntouchedLead(left[0]));
    if (sections.length && onlyOurLead) {
      const ext = els[listEl.parent];
      const extLst = els[ext.parent];
      takeOut(extLst.parent === root.index && childrenOf(els, extLst).length === 1 ? extLst : ext);
      return { edits, sectionCase: SECTION_CASE.REMOVED_LIST };
    }
    if (oursEmpty) {
      takeOut(ours);
      return { edits, sectionCase: SECTION_CASE.REMOVED_OURS };
    }
    return { edits, sectionCase: SECTION_CASE.UNTOUCHED };
  }

  // ============================================================================
  // BUILD
  // ============================================================================

  /**
   * Build the appendix slides. Returns { ok: true, parts, added, removed, slideIds, slides, counts, skipped } where `parts` maps a part name to its
   * new full text, `added` names the parts that are new, `removed` names the parts to delete, and `slideIds` are the new slides' ids in order
   * (for the registry); or { ok: false, code: "APPENDIX_UNSAFE", ... } with nothing changed. Throws BAD_INPUT for a package that is not a PowerPoint file.
   * @param {object} pkg      a Package from OfficeFiles.open (a .pptx)
   * @param {Array<{key: string, alt?: string, title?: string, longDescription?: string, textInImage?: string, decorative?: boolean}>} entries
   * @param {{ earlierSlideIds?: number[] }} [options]  the slide ids the registry kept from an earlier save
   */
  async function build(pkg, entries, options) {
    const state = stateOf(pkg);
    if (state.kind !== PACKAGE_KIND.PPTX) throw fail(REFUSAL.BAD_INPUT, "The long descriptions slides are built for a PowerPoint file.");
    if (!Array.isArray(entries)) throw fail(REFUSAL.BAD_INPUT, "The entries must be a list.");
    const earlierIds = (options && Array.isArray(options.earlierSlideIds) ? options.earlierSlideIds : []).map(Number).filter(Number.isInteger);
    const reader = createReader(state);

    const listing = await OF.pictures(pkg);
    const byKey = new Map(listing.pictures.map((p, index) => [p.key, { picture: p, number: index + 1 }]));

    // The entries that get slides, in the order the pictures appear.
    const skipped = [];
    const wanted = [];
    for (const e of entries) {
      const found = e && byKey.get(e.key);
      if (!found) {
        skipped.push({ key: e && e.key, reason: "no-such-picture" });
        continue;
      }
      const long = typeof e.longDescription === "string" ? stripAiNotice(e.longDescription) : { text: "", had: false };
      if (found.picture.decorative || e.decorative) skipped.push({ key: e.key, reason: "decorative" });
      else if (long.text.trim() === "") skipped.push({ key: e.key, reason: "no-long-description" });
      else wanted.push({ e, ...found, long });
    }
    wanted.sort((a, b) => a.number - b.number);

    // The presentation: its slides in order, and which of them are an earlier appendix.
    const presText = await readText(state, reader, PRESENTATION_PART);
    const presRelsText = await readText(state, reader, PRESENTATION_RELS_PART);
    if (presText === null || presRelsText === null) throw fail(REFUSAL.BAD_INPUT, "The file has no presentation part.");
    const presEls = scan(presText);
    const presRoot = presEls[0];
    const pp = prefixOf(presRoot.qname);
    const presRels = readRels(presRelsText);
    const slideList = presEls.find((e) => e.parent === presRoot.index && e.qname === `${pp}sldIdLst`) || null;
    const slides = [];
    for (const el of slideList ? childrenOf(presEls, slideList).filter((e) => e.qname === `${pp}sldId`) : []) {
      const rId = rIdOf(presText, presEls, el);
      const rel = presRels.find((r) => r.id === rId);
      const part = rel && !rel.external ? resolvePartPath(directoryOf(PRESENTATION_PART), rel.target) : null;
      slides.push({ el, id: Number(attrOf(presText, el, "id")), rId, rel, part });
    }
    for (const s of slides) {
      const text = s.part ? await readText(state, reader, s.part) : null;
      s.removed = (text !== null && isMarked(text)) || earlierIds.includes(s.id);
    }
    const removedSlides = slides.filter((s) => s.removed);
    const removedParts = new Set(removedSlides.map((s) => s.part));

    // A slide the registry names (or that carries the marker) is only ever our own: if it holds a picture the person put there, it is not removed.
    if (listing.pictures.some((p) => removedParts.has(p.part))) return unsafe(UNSAFE_REASON.EARLIER_SLIDE_HOLDS_PICTURE, "A long descriptions slide holds a picture, so it was not removed.");

    // An author's own slide that links to a slide about to go would be left with a dangling link: nothing is changed.
    if (removedSlides.length) {
      for (const s of slides.filter((x) => !x.removed && x.part)) {
        const rels = readRels(await readText(state, reader, relsPathFor(s.part)));
        const hit = rels.find((r) => r.type === REL_TYPE.SLIDE && !r.external && removedParts.has(resolvePartPath(directoryOf(s.part), r.target)));
        if (hit) return unsafe(UNSAFE_REASON.LINKED_FROM_AUTHOR_SLIDE, `A slide you wrote links to a long descriptions slide (${s.part}).`);
      }
      const outside = (rId) => presEls.some((e) => e.local !== "sldId" && presText.slice(e.openStart, e.openEnd).includes(`"${rId}"`));
      if (removedSlides.some((s) => s.rId && outside(s.rId))) return unsafe(UNSAFE_REASON.REFERENCED_BY_PRESENTATION, "The presentation refers to a long descriptions slide somewhere other than its slide list.");
    }

    // Each entry's picture is on a slide that stays; its number is its place in the slide list once the old appendix is gone.
    const kept = slides.filter((s) => !s.removed);
    const slideNumberOf = (part) => kept.findIndex((s) => s.part === part) + 1;
    const live = wanted;

    // Everything the removal takes with it: the slide, its relationships, a notes slide it owns, and the content types and relationships to them.
    const removedNames = [];
    const removedOverrides = new Set();
    const leftBehind = [];
    for (const s of removedSlides) {
      if (!s.part) continue;
      removedNames.push(s.part, relsPathFor(s.part));
      removedOverrides.add(`/${s.part}`.toLowerCase());
      for (const r of readRels(await readText(state, reader, relsPathFor(s.part)))) {
        if (r.external || r.type === REL_TYPE.LAYOUT || r.type === REL_TYPE.SLIDE) continue;
        const target = resolvePartPath(directoryOf(s.part), r.target);
        if (r.type === REL_TYPE.NOTES && target && state.zip.file(target)) {
          removedNames.push(target, relsPathFor(target));
          removedOverrides.add(`/${target}`.toLowerCase());
        } else if (target) leftBehind.push(target);
      }
    }
    const removedFiles = removedNames.filter((n) => state.zip.file(n));

    // The layout, the slide ids and the part numbers, only when there is something to build.
    let layout = null;
    let fit = null;
    let ids = [];
    let partNumber = 0;
    const ctText = await readText(state, reader, CONTENT_TYPES_PART);
    if (live.length) {
      layout = chooseLayout(await readLayouts(state, reader, presText, presRoot, presEls, presRels));
      if (!layout) return unsafe(UNSAFE_REASON.NO_LAYOUT, "No slide layout has both a title and a body placeholder.");
      if (!slideList) throw fail(REFUSAL.BAD_INPUT, "The presentation has no slide list.");
      // The slide size from presentation.xml stands in for a body box the layout and master do not give.
      const sizeEl = presEls.find((e) => e.local === "sldSz");
      const sized = sizeEl && Number(attrOf(presText, sizeEl, "cx")) > 0 && Number(attrOf(presText, sizeEl, "cy")) > 0;
      fit = fitOf(layout, sized ? { cx: Number(attrOf(presText, sizeEl, "cx")), cy: Number(attrOf(presText, sizeEl, "cy")) } : FIT.DEFAULT_SLIDE);
      if (fit.source === "default") logInfo(`appendix: neither the layout nor its master gives a body box, so the slide size${sized ? "" : " (a 4:3 default, since the file gives none)"} stands in for it`);
      if (!fit.fontKnown) logInfo(`appendix: the theme font ${layout.font === null ? "is not named" : `"${layout.font}" has no measured widths`}, so the widest measured ones are used and slides split earlier`);
    }

    // The slides: an index, then each entry's slide or slides.
    const counters = { tables: 0 };
    const stats = { mathSpans: 0 };
    let sawNotice = false;
    const plan = [];
    // Room each slide keeps free for what is added after the cut: the back link on every slide, and the AI notice on the last entry's slides.
    const lineOf = (text) => ({ kind: "plain", level: 0, ordinal: 0, keepWithNext: false, chars: 0, segs: [{ text }] });
    const backPt = fit ? unitHeightPt(lineOf(`${TEXT.BACK_PREFIX}${BACK_NUMBER_WIDEST}`), fit) : 0;
    const noticePt = fit ? unitHeightPt(lineOf(AI_NOTICE), fit) : 0;
    const noticeAhead = live.some((w) => w.long.had);
    // OA-6h: one name per entry, numbered where two would be alike (the Word module's function, so a deck and a document agree).
    const names = entryNames(live.map((w) => ({ title: w.e.title !== undefined ? w.e.title : w.picture.title, alt: w.e.alt !== undefined ? w.e.alt : w.picture.alt, number: w.number })));
    for (const [index, w] of live.entries()) {
      const name = names[index];
      const before = stats.mathSpans;
      const units = unitsOf(w.long.text, stats, counters);
      const inImage = typeof w.e.textInImage === "string" ? w.e.textInImage.trim() : "";
      if (inImage && inImage !== NO_TEXT_SENTINEL) units.push(...textInImageUnits(inImage));
      if (w.long.had) sawNotice = true;
      const reservePt = backPt + (noticeAhead && w === live[live.length - 1] ? noticePt : 0);
      const capacityPt = Math.max(fit.lineHeightPt + fit.spaceBeforePt, fit.bodyPt - FIT.SAFETY_LINES * fit.lineHeightPt - reservePt);
      const cuts = cutIntoSlides(units, fit, capacityPt);
      plan.push({ w, name, cuts, math: stats.mathSpans > before, number: slideNumberOf(w.picture.part) });
    }
    // OA-6e: the index is cut by what fits, as the description slides are. How many index slides there are decides where every description slide
    // lands, so it is settled here, from the entry names alone (a link does not change a line's height).
    const indexEntries = plan.map((p) => ({ kind: "bullet", level: 0, ordinal: 0, keepWithNext: false, chars: 0, segs: [{ text: `${TEXT.ENTRY_PREFIX}${p.name}` }] }));
    const indexCapacityPt = fit ? Math.max(fit.lineHeightPt + fit.spaceBeforePt, fit.bodyPt - FIT.SAFETY_LINES * fit.lineHeightPt) : 0;
    const indexCuts = fit ? cutIndexEntries(indexEntries, fit, indexCapacityPt) : [];
    const slideTotal = live.length ? indexCuts.length + plan.reduce((n, p) => n + p.cuts.length, 0) : 0;

    const used = new Set([...slides.map((s) => s.id), ...earlierIds]);
    if (slideTotal) {
      ids = allocateSlideIds(slideTotal, used);
      if (!ids) return unsafe(UNSAFE_REASON.NO_FREE_SLIDE_ID, "There is no free slide id for the new slides.");
      // Part numbers above every slide file, content-type entry and relationship target already named, so a removed name is never reused.
      const named = [...Object.keys(state.zip.files), ...presRels.map((r) => resolvePartPath(directoryOf(PRESENTATION_PART), r.target) || "")];
      if (ctText !== null) for (const m of ctText.matchAll(/PartName="([^"]+)"/g)) named.push(m[1].replace(/^\//, ""));
      partNumber = Math.max(0, ...named.map((n) => Number((SLIDE_PART_PATTERN.exec(n) || [])[1]) || 0));
    }
    const partOf = (k) => `${SLIDE_DIRECTORY}slide${partNumber + 1 + k}.xml`;

    // Slides 0 to indexCuts.length - 1 are the index; the entries follow in order. Each entry's first slide is what the index links to.
    const built = [];
    let k = indexCuts.length;
    for (const p of plan) {
      p.first = k;
      p.count = p.cuts.length;
      k += p.count;
    }
    const lastEntry = plan[plan.length - 1];
    if (slideTotal) {
      let entryAt = 0;
      indexCuts.forEach((cut, c) => {
        const units = cut.map((u) => ({ ...u, segs: [{ text: u.segs[0].text, linkTo: partOf(plan[entryAt++].first) }] }));
        const title = indexCuts.length > 1 ? `${TEXT.INDEX_TITLE} (${c + 1} of ${indexCuts.length})` : TEXT.INDEX_TITLE;
        built.push({ title, units, links: units.map((u) => u.segs[0].linkTo) });
      });
      for (const p of plan) {
        p.cuts.forEach((cut, c) => {
          const title = p.count > 1 ? `${TEXT.ENTRY_PREFIX}${p.name} (${c + 1} of ${p.count})` : `${TEXT.ENTRY_PREFIX}${p.name}`;
          const units = cut.slice();
          const back = kept[p.number - 1].part;
          units.push({ kind: "plain", level: 0, ordinal: 0, keepWithNext: false, chars: 0, segs: [{ text: `${TEXT.BACK_PREFIX}${p.number}`, linkTo: back }] });
          if (sawNotice && p === lastEntry && c === p.count - 1) units.push({ kind: "plain", level: 0, ordinal: 0, keepWithNext: false, chars: 0, segs: [{ text: AI_NOTICE }] });
          built.push({ title, units, links: [back] });
        });
      }
    }

    // Write each slide part and its relationships.
    const parts = {};
    const added = [];
    const slideInfo = [];
    built.forEach((b, n) => {
      const part = partOf(n);
      const targets = [...new Set(b.links)];
      for (const u of b.units) for (const seg of u.segs) if (seg.linkTo) seg.linkId = `${SLIDE_ID_PREFIX_RID}${targets.indexOf(seg.linkTo) + 2}`;
      parts[part] = slideXml(b.title, bodyXml(b.units), layout);
      parts[relsPathFor(part)] = slideRelsXml(layout.part, part, targets);
      added.push(part, relsPathFor(part));
      slideInfo.push({ id: ids[n], part, title: b.title });
    });

    // presentation.xml.rels: the removed slides' relationships out, the new ones in.
    let relsOut = presRelsText;
    const newRelIds = [];
    if (removedSlides.length || slideTotal) {
      relsOut = splice(presRelsText, removedSlides.filter((s) => s.rel).map((s) => ({ from: s.rel.el.openStart, to: s.rel.el.end })));
      for (const info of slideInfo) {
        const added1 = OF.parts.addRelationship(relsOut, { type: REL_TYPE.SLIDE, target: relativeTarget(PRESENTATION_PART, info.part) });
        relsOut = added1.xml;
        newRelIds.push(added1.id);
      }
      parts[PRESENTATION_RELS_PART] = relsOut;
    }

    // presentation.xml: the removed slide ids out, the new ones at the end of the list, and the sections kept to match (OA-24a, sectionEdits):
    // our slides go in their own section, last, and the file is given a section list if it has none.
    let sectionCase = SECTION_CASE.NONE;
    if (removedSlides.length || slideTotal) {
      const edits = removedSlides.map((s) => ({ from: s.el.openStart, to: s.el.end }));
      const rPrefix = bindingOf(presText, presEls, slideList, NS.R);
      const declare = rPrefix === null ? ` xmlns:r="${NS.R}"` : "";
      const rName = rPrefix === null ? "r" : rPrefix;
      if (slideTotal) {
        const markup = slideInfo.map((info, n) => `<${pp}sldId id="${info.id}"${declare} ${rName}:id="${newRelIds[n]}"/>`).join("");
        edits.push(appendChildEdit(presText, slideList, markup));
      }
      const removedIdSet = new Set(removedSlides.map((s) => s.id));
      const sections = sectionEdits(presText, presEls, presRoot, pp, removedIdSet, kept.map((s) => s.id), slideInfo.map((info) => info.id));
      sectionCase = sections.sectionCase;
      edits.push(...sections.edits);
      parts[PRESENTATION_PART] = splice(presText, edits);
    }

    // [Content_Types].xml: the removed overrides out, one override for each new slide in.
    if ((removedSlides.length || slideTotal) && ctText !== null) {
      let ct = ctText;
      if (removedOverrides.size) {
        const drop = scan(ct).filter((e) => e.local === "Override" && removedOverrides.has((attrOf(ct, e, "PartName") || "").toLowerCase()));
        ct = splice(ct, drop.map((e) => ({ from: e.openStart, to: e.end })));
      }
      for (const info of slideInfo) ct = OF.parts.addContentTypeOverride(ct, `/${info.part}`, SLIDE_CONTENT_TYPE);
      if (ct !== ctText) parts[CONTENT_TYPES_PART] = ct;
    }
    for (const [name, text] of Object.entries(parts)) checkWellFormed(state, text, name);

    // OA-6c: titles that would need more than two lines at TITLE_SIZE_PT. Not cured by shrinking: the title text is the person's.
    // OA-6e: the index is cut by height, so it overflows only when a single entry is taller than a slide.
    const longTitles = fit ? built.filter((b) => titleLines(b.title, fit) > FIT.TITLE_MAX_LINES).length : 0;
    const indexOverflows = fit ? indexCuts.some((cut) => cut.reduce((n, u) => n + unitHeightPt(u, fit), 0) > indexCapacityPt) : false;
    if (longTitles) logWarn(`appendix: ${longTitles} slide title(s) need more than ${FIT.TITLE_MAX_LINES} lines at ${TITLE_SIZE_PT}pt in the title box; they are not shrunk`);
    if (indexOverflows) logWarn("appendix: an index entry is taller than a slide at the body size; it is not cut");

    const counts = {
      entries: plan.length,
      slides: slideInfo.length,
      splitEntries: plan.filter((p) => p.count > 1).length,
      indexLinks: plan.length,
      backLinks: built.length - indexCuts.length,
      indexSlides: built.length ? indexCuts.length : 0,
      tables: counters.tables,
      mathEntries: plan.filter((p) => p.math).length,
      mathSpans: stats.mathSpans,
      layout: layout ? { part: layout.part, type: layout.type, rule: layout.rule } : null,
      removed: { slides: removedSlides.length, parts: removedFiles.length, leftBehind },
      firstPartNumber: slideTotal ? partNumber + 1 : null,
      sectionCase,
      fit: fit ? { font: fit.font, fontKnown: fit.fontKnown, boxFrom: fit.source, widthPt: fit.widthPt, heightPt: fit.bodyPt, titleWidthPt: fit.titleWidthPt, longTitles, indexOverflows } : null,
    };
    logInfo(`appendix: ${counts.entries} entries on ${counts.slides} slides, ${removedSlides.length} earlier slides removed`);
    return { ok: true, parts, added, removed: removedFiles, slideIds: ids, slides: slideInfo, counts, skipped };
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  if (OF.appendixPptx) {
    logWarn("OfficeFiles.appendixPptx is already published; keeping the first one");
  } else {
    OF.appendixPptx = Object.freeze({
      build, pointerSentence, stripPointer, entryName, entryNames, stripAiNotice, AI_NOTICE, NO_TEXT_SENTINEL, MARKER, PLACE, BODY_SIZE_PT, TITLE_SIZE_PT, TEXT, CODE_UNSAFE, UNSAFE_REASON, LAYOUT_RULE,
    });
  }
})();
