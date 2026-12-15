/**
 * Word forms - answer writer (WF-14c)
 *
 * WordForms.writeAnswers(bytes, map, answers, options) writes a person's answers into the ORIGINAL .docx and returns the new file's
 * bytes. It is the second half of the fill-in path; word-forms-places.js (WordForms.resolvePlaces) is the first and must be loaded
 * before this file is used. Neither is loaded by the page yet (WF-14d wires them in).
 *
 * bytes    the original file, as an ArrayBuffer or a Uint8Array
 * map      the question map the places were found from
 * answers  [{ id, value }]. A repeat-row cell's id is the entry's id, "#" and the row's number from 1 (q12#2 is the second existing row);
 *          no row is ever added. A question left out is left as the file has it. Values are text; a tick is "yes" or "no", a choice
 *          is one of the entry's own choices, a date is YYYY-MM-DD.
 * options  { drawnBoxMode } and nothing else: "B" (default, ruling 72) takes a drawn tick box's drawing out and puts U+2612 in its
 *          place; "A" keeps the drawing and adds a space and X.
 *
 * Every answer is written by text substitution inside its own XML; nothing else in the main document is re-serialised, and every
 * other zip part is copied through as the same decompressed bytes. Text is escaped (& < >), a line break becomes w:br inside the
 * same run, and a character XML does not allow is refused. A signature is never written.
 *
 * Like the reader, it opens the zip with two guards before any part is inflated: a legacy Word file (OLE signature), and a zip whose
 * declared uncompressed sizes add up to more than 100 MB (the same constants as word-forms-read.js, copied). A part that is not
 * well-formed XML is refused. EVERY refusal throws an Error carrying a `code` from the frozen list WordForms.WRITE_REFUSAL. The
 * message is a developer's message and never carries the answer; the page turns the code into plain words.
 *
 * Dependencies are resolved at call time and never cached: JSZip and DOMParser from window (production JSZip and the native parser in
 * the browser; jszip and xmldom in the Node proof).
 *
 * It is a port of the proved prototype (.claude/measurements/wf-12t-example-3-shapes/write-answers-12r.mjs), with every rule switch
 * frozen on, every proof hook left out, and one option kept. The private helpers keep the PROTOTYPE'S meaning, not the reader's:
 * `childElements(n)` with no tag returns every child element (the reader's `kids` returns nothing then). Do not swap them.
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
      console.error(`[WordFormsWrite ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[WordFormsWrite WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[WordFormsWrite INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[WordFormsWrite DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const MAIN_PART = "word/document.xml";

  /**
   * The refusal codes. Every error the writer throws carries one as `error.code`. The page maps each to plain words (WF-14d).
   * BAD_INPUT and BAD_OPTION: the call was wrong. DEPENDENCY_MISSING: JSZip, DOMParser or WordForms.resolvePlaces is not there.
   * LEGACY_FILE, NOT_A_ZIP, TOO_LARGE, DAMAGED_ZIP (a size the zip directory cannot vouch for), NO_MAIN_PART, NOT_WELL_FORMED: the
   * file cannot be opened safely. COUNT_MISMATCH and
   * XML_STRUCTURE: the raw text and the parse disagree, so no place can be trusted. PLACE_IN_FALLBACK: a place lies inside an
   * mc:Fallback copy. UNKNOWN_QUESTION, NOT_WRITABLE, ANSWERED_TWICE: the answer list is wrong. VALUE_*, DATE_INVALID: an answer
   * cannot go in its place. NOT_COPYABLE and UNEXPECTED_SHAPE: the document's own XML is not a shape the writer can edit safely.
   * OVERLAP: two answers land on overlapping text.
   */
  const WRITE_REFUSAL = Object.freeze({
    BAD_INPUT: "BAD_INPUT",
    BAD_OPTION: "BAD_OPTION",
    DEPENDENCY_MISSING: "DEPENDENCY_MISSING",
    LEGACY_FILE: "LEGACY_FILE",
    NOT_A_ZIP: "NOT_A_ZIP",
    TOO_LARGE: "TOO_LARGE",
    DAMAGED_ZIP: "DAMAGED_ZIP",
    NO_MAIN_PART: "NO_MAIN_PART",
    NOT_WELL_FORMED: "NOT_WELL_FORMED",
    COUNT_MISMATCH: "COUNT_MISMATCH",
    XML_STRUCTURE: "XML_STRUCTURE",
    PLACE_IN_FALLBACK: "PLACE_IN_FALLBACK",
    UNKNOWN_QUESTION: "UNKNOWN_QUESTION",
    NOT_WRITABLE: "NOT_WRITABLE",
    ANSWERED_TWICE: "ANSWERED_TWICE",
    VALUE_NOT_YES_NO: "VALUE_NOT_YES_NO",
    VALUE_NOT_TEXT: "VALUE_NOT_TEXT",
    VALUE_BAD_CHARACTER: "VALUE_BAD_CHARACTER",
    VALUE_ONE_LINE: "VALUE_ONE_LINE",
    VALUE_NOT_A_CHOICE: "VALUE_NOT_A_CHOICE",
    DATE_INVALID: "DATE_INVALID",
    NOT_COPYABLE: "NOT_COPYABLE",
    UNEXPECTED_SHAPE: "UNEXPECTED_SHAPE",
    OVERLAP: "OVERLAP",
  });

  /** An Error carrying a code from WRITE_REFUSAL. The message never carries an answer. */
  function refusal(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  /**
   * A legacy Word file (.doc) is an OLE compound file and starts with these bytes. A .docx protected with a password is stored
   * the same way (copied from word-forms-read.js).
   */
  const OLE_SIGNATURE = Object.freeze([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

  /** The most a zip may declare when unpacked, summed from its directory before any part is inflated (copied from word-forms-read.js). */
  const MAX_ZIP_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;

  /** The place kinds the resolver gives (the strings are word-forms-places.js's). */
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

  const ANSWER = Object.freeze({ YES: "yes", NO: "no" });
  const DRAWN_MODE = Object.freeze({ B: "B", A: "A" });
  const DEFAULT_DRAWN_MODE = DRAWN_MODE.B;

  /** U+2610 and U+2612: the empty and the ticked box a typed glyph holds. */
  const GLYPH_EMPTY = String.fromCodePoint(0x2610);
  const GLYPH_TICKED = String.fromCodePoint(0x2612);
  /** Mode B's mark is U+2612, the ticked-box character. Mode A's mark is a capital X, which every font holds. */
  const MARK_B = GLYPH_TICKED;
  const MARK_A = "X";
  const MARK_SPACE = " ";
  /** Ruling 63: one leading space before a label-line answer. */
  const LABEL_LINE_SPACE = " ";

  /** The date box's stored date is the ISO date at midnight UTC; the page's date field gives YYYY-MM-DD. */
  const DATE_FORMAT_SUPPORTED = "dd/MM/yyyy";
  const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
  const DATE_OPEN = /<w:date(?:\s[^>]*)?>/;
  const FULL_DATE_ATTRIBUTE = /\sw:fullDate="[^"]*"/;
  const MIDNIGHT_SUFFIX = "T00:00:00Z";

  const SDT_OPEN = /<w:sdt[ >]/g;
  const SDT_CLOSE = "</w:sdt>";
  const CHECKED_TAG = /<w14:checked\b[^>]*\/>/;
  const TEXT_TAG = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/;
  const TEXT_TAG_ALL = /<w:t(?:\s[^>]*)?(?:\/>|>[^<]*<\/w:t>)/g;
  const STATE_TAG = (name) => new RegExp(`<w14:${name}\\b[^>]*w14:val="([0-9A-Fa-f]+)"`);
  /** An opening tag with or without attributes, a self-closing one (ends "/>"), or a closing tag. */
  const TC_EDGE = /<w:tc(?:\s[^>]*?)?\/?>|<\/w:tc>/g;
  const P_EDGE = /<w:p(?:\s[^>]*?)?\/?>|<\/w:p>/g;
  const PLACEHOLDER_MARK = /<w:showingPlcHdr\b[^>]*\/>/;
  const RUN_STYLE = /<w:rStyle\b[^>]*\/>/;
  /** Ruling 74: the one run style that comes off, and the run colour that comes off with it where a placeholder showed. */
  const PLACEHOLDER_STYLE = /<w:rStyle\b[^>]*w:val="PlaceholderText"[^>]*\/>/;
  const RUN_COLOUR = /<w:color\b[^>]*\/>/;
  /** Ruling 54: an answer run carries no highlight; everything else in its properties stays. */
  const HIGHLIGHT = /<w:highlight\b[^>]*\/>/g;
  const EMPTY_RUN_PROPERTIES = /<w:rPr>\s*<\/w:rPr>|<w:rPr\/>/;
  const RUN_OPEN = /<w:r[ >]/g;
  const ONE_RUN = /<w:r[ >][\s\S]*?<\/w:r>/;
  const PARAGRAPH_OPEN = /<w:p(?:[ >]|\/>)/g;
  const EMPTY_PARAGRAPH = /<w:p((?:\s[^>]*)?)\/>/;
  /** Children of a paragraph-mark w:rPr that are not allowed in a run's w:rPr, plus tracked-change wrappers that nest a second w:rPr. */
  const NOT_RUN_PROPERTIES = Object.freeze(["w:ins", "w:del", "w:moveFrom", "w:moveTo", "w:rPrChange"]);
  /** Characters XML 1.0 does not allow (tab, line feed and carriage return are allowed): U+0000 to U+0008, U+000B, U+000C, U+000E to U+001F, U+FFFE, U+FFFF. */
  const BAD_CHARACTER = new RegExp(`[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F${String.fromCharCode(0xfffe, 0xffff)}]`);
  const ALTERNATE_OPEN = /<mc:AlternateContent(?:\s[^>]*)?>/g;
  const ALTERNATE_CLOSE = "</mc:AlternateContent>";
  const RUN_HEAD_AT_END = /<w:r(?:\s[^>]*)?>(?:<w:rPr>(?:(?!<\/w:rPr>)[\s\S])*<\/w:rPr>)?$/;
  const RUN_CLOSE = "</w:r>";
  const TAB = "<w:tab/>";
  /** A run that holds its properties and one tab, nothing else; group 1 is the inside of the run properties. */
  const TAB_ONLY_RUN = /<w:r(?:\s[^>]*)?><w:rPr>((?:(?!<\/w:rPr>)[\s\S])*)<\/w:rPr><w:tab\/><\/w:r>/g;
  const SINGLE_UNDERLINE = '<w:u w:val="single"/>';
  const RUN_PROPERTIES_BLOCK = /<w:rPr>[\s\S]*?<\/w:rPr>/;
  const RUN_OPENING = /^<w:r(?:\s[^>]*)?>/;

  // ============================================================================
  // DEPENDENCIES AND DOM HELPERS (the prototype's meanings; see the header)
  // ============================================================================

  /** Resolve JSZip, DOMParser and the place resolver at call time; a missing one is a coded error. */
  function resolveDeps() {
    const win = typeof window !== "undefined" ? window : {};
    const JSZip = win.JSZip;
    const DOMParserCtor = win.DOMParser;
    const resolvePlaces = win.WordForms && win.WordForms.resolvePlaces;
    if (!JSZip || typeof JSZip.loadAsync !== "function") throw refusal(WRITE_REFUSAL.DEPENDENCY_MISSING, "The Word file writer needs JSZip, and it is not available.");
    if (typeof DOMParserCtor !== "function") throw refusal(WRITE_REFUSAL.DEPENDENCY_MISSING, "The Word file writer needs a DOM parser, and it is not available.");
    if (typeof resolvePlaces !== "function") throw refusal(WRITE_REFUSAL.DEPENDENCY_MISSING, "The Word file writer needs WordForms.resolvePlaces (word-forms-places.js), and it is not available.");
    return { JSZip, DOMParser: DOMParserCtor, resolvePlaces };
  }

  function toBytes(bytes) {
    if (Object.prototype.toString.call(bytes) === "[object ArrayBuffer]") return new Uint8Array(bytes);
    if (ArrayBuffer.isView(bytes)) return bytes;
    throw refusal(WRITE_REFUSAL.BAD_INPUT, "The Word file writer needs the file as an ArrayBuffer or a Uint8Array.");
  }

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

  const isLegacyWordFile = (data) => data.length >= OLE_SIGNATURE.length && OLE_SIGNATURE.every((byte, i) => data[i] === byte);

  /** Adds up the uncompressed sizes the zip directory declares WITHOUT inflating any part (copied from word-forms-read.js). */
  function declaredUncompressedBytes(zip) {
    let total = 0;
    for (const entry of Object.values(zip.files)) {
      if (entry.dir) continue;
      const size = entry._data && entry._data.uncompressedSize;
      if (!Number.isFinite(size) || size < 0) throw refusal(WRITE_REFUSAL.DAMAGED_ZIP, "The Word file is damaged: its size information cannot be trusted.");
      total += size;
    }
    return total;
  }

  /** Parse a part; a part that is not well-formed throws (the prototype swallowed every parse error; the shipped reader does not). */
  function parseXml(DOMParserCtor, xml, partName) {
    const dom = new DOMParserCtor().parseFromString(xml, "text/xml");
    if (!dom || !dom.documentElement || all(dom, "parsererror").length) {
      throw refusal(WRITE_REFUSAL.NOT_WELL_FORMED, `The Word file is damaged: ${partName} is not well-formed.`);
    }
    return dom;
  }

  /** Open the zip with the reader's two guards, before any part is inflated. Returns { zip, xml }. */
  async function openDocx(JSZip, bytes) {
    const data = toBytes(bytes);
    if (isLegacyWordFile(data)) throw refusal(WRITE_REFUSAL.LEGACY_FILE, "That file is not a Word document (.docx): it is an older Word file (.doc), or a file protected with a password.");
    let zip;
    try {
      zip = await JSZip.loadAsync(data);
    } catch (error) {
      logDebug("loadAsync failed", error);
      throw refusal(WRITE_REFUSAL.NOT_A_ZIP, "That file is not a Word document (.docx): it could not be opened as a zip package.");
    }
    if (declaredUncompressedBytes(zip) > MAX_ZIP_UNCOMPRESSED_BYTES) throw refusal(WRITE_REFUSAL.TOO_LARGE, "The Word file is too large to open safely: it would unpack to more than 100 MB.");
    if (!zip.file(MAIN_PART)) throw refusal(WRITE_REFUSAL.NO_MAIN_PART, "That file is not a Word document (.docx): it has no word/document.xml part.");
    return { zip, xml: await zip.file(MAIN_PART).async("string") };
  }

  /** A string with the white space folded, trimmed and lower-cased: how a choice is compared with a drawn box's own label. */
  const normal = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();

  // ============================================================================
  // TEXT HELPERS
  // ============================================================================

  const escapeXml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const unescapeXml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const textElement = (s) => `<w:t xml:space="preserve">${escapeXml(s)}</w:t>`;

  /** The answer as run content: one w:t per line, w:br between lines. */
  function runContent(value) {
    return value
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => textElement(line))
      .join("<w:br/>");
  }

  /**
   * An ISO day (YYYY-MM-DD) that is a real date, as { text, full } for the format dd/MM/yyyy: the text the box shows and the value for
   * w:fullDate. Throws DATE_INVALID (without echoing the answer) when the answer is not a real date or the format is not supported.
   */
  function formatDate(answer, format) {
    if (format !== DATE_FORMAT_SUPPORTED) throw refusal(WRITE_REFUSAL.DATE_INVALID, `date format ${format} is not supported`);
    const m = ISO_DAY.exec(answer);
    if (!m) throw refusal(WRITE_REFUSAL.DATE_INVALID, "the date answer is not a day written YYYY-MM-DD");
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const t = new Date(Date.UTC(y, mo - 1, d));
    if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) throw refusal(WRITE_REFUSAL.DATE_INVALID, "the date answer is not a real date");
    return { text: `${m[3]}/${m[2]}/${m[1]}`, full: `${answer}${MIDNIGHT_SUFFIX}` };
  }

  // ============================================================================
  // SPANS IN THE RAW XML
  // ============================================================================

  /** Start and end offsets of each w:sdt in the raw XML, in document order. Refuses nested controls (none are written here). */
  function sdtSpans(xml) {
    const spans = [];
    for (const m of xml.matchAll(SDT_OPEN)) {
      const end = xml.indexOf(SDT_CLOSE, m.index);
      if (end < 0) throw refusal(WRITE_REFUSAL.XML_STRUCTURE, "unclosed w:sdt");
      const inner = xml.slice(m.index + 1, end);
      if (inner.includes("<w:sdt>") || inner.includes("<w:sdt ")) throw refusal(WRITE_REFUSAL.XML_STRUCTURE, "nested w:sdt: not handled");
      spans.push([m.index, end + SDT_CLOSE.length]);
    }
    return spans;
  }

  /** Start and end offsets of every element matched by an open/close pair of tag patterns, in the order the elements open. May nest. */
  function nestedSpans(xml, edge, closeTag, name) {
    const spans = [];
    const open = [];
    for (const m of xml.matchAll(edge)) {
      if (m[0] === closeTag) {
        const i = open.pop();
        if (i === undefined) throw refusal(WRITE_REFUSAL.XML_STRUCTURE, `${name} closed but not opened`);
        spans[i][1] = m.index + m[0].length;
      } else if (m[0].endsWith("/>")) spans.push([m.index, m.index + m[0].length]);
      else {
        open.push(spans.length);
        spans.push([m.index, -1]);
      }
    }
    if (open.length) throw refusal(WRITE_REFUSAL.XML_STRUCTURE, `unclosed ${name}`);
    return spans;
  }

  /** Every w:tc, in the order the cells open (the order a DOM walk gives). */
  const tcSpans = (xml) => nestedSpans(xml, TC_EDGE, "</w:tc>", "w:tc");
  /** Every w:p, in the order the paragraphs open (the order a DOM walk gives). */
  const pSpans = (xml) => nestedSpans(xml, P_EDGE, "</w:p>", "w:p");

  /**
   * Start and end offsets, inside one cell's XML, of the cell's OWN paragraphs (direct children), in order. Paragraphs inside a nested
   * table, or nested inside a paragraph (a text box), are not counted, so the index is the one the parse gives for the cell's w:p children.
   */
  function directParagraphSpans(cellXml) {
    const spans = [];
    let tableDepth = 0;
    let paragraphDepth = 0;
    let start = -1;
    for (const m of cellXml.matchAll(/<w:p(?:\s[^>]*?)?\/?>|<\/w:p>|<w:tbl[ >]|<\/w:tbl>/g)) {
      const tag = m[0];
      if (tag.startsWith("<w:tbl")) tableDepth += 1;
      else if (tag === "</w:tbl>") tableDepth -= 1;
      else if (tag === "</w:p>") {
        paragraphDepth -= 1;
        if (paragraphDepth === 0 && tableDepth === 0) spans.push([start, m.index + tag.length]);
      } else if (tag.endsWith("/>")) {
        if (paragraphDepth === 0 && tableDepth === 0) spans.push([m.index, m.index + tag.length]);
      } else {
        if (paragraphDepth === 0 && tableDepth === 0) start = m.index;
        paragraphDepth += 1;
      }
    }
    return spans;
  }

  /** Start and end offsets of each run in a paragraph's raw XML, in order. The place test refuses nested runs, so a run ends at the next </w:r>. */
  function runSpansOf(pXml, runCount) {
    const spans = [];
    for (const m of pXml.matchAll(RUN_OPEN)) {
      const end = pXml.indexOf(RUN_CLOSE, m.index);
      if (end < 0) throw refusal(WRITE_REFUSAL.XML_STRUCTURE, "a run is not closed");
      spans.push([m.index, end + RUN_CLOSE.length]);
    }
    if (spans.length !== runCount) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, `paragraph holds ${spans.length} runs in the text and ${runCount} in the parse`);
    return spans;
  }

  /** Apply `edit` to one of a cell's own paragraphs (by its direct-child index) and put it back. */
  function inCellParagraph(cellXml, paragraphIndex, edit) {
    const span = directParagraphSpans(cellXml)[paragraphIndex];
    if (!span) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, `cell holds no paragraph at index ${paragraphIndex}`);
    return cellXml.slice(0, span[0]) + edit(cellXml.slice(span[0], span[1])) + cellXml.slice(span[1]);
  }

  // ============================================================================
  // THE EDITS, ONE PER PLACE KIND (each a text substitution inside its own XML)
  // ============================================================================

  /** One checkbox control's XML with its state set. */
  function setCheckbox(sdtXml, checked) {
    const stateName = checked ? "checkedState" : "uncheckedState";
    const state = sdtXml.match(STATE_TAG(stateName));
    if (!state) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, `control has no ${stateName}`);
    if (!CHECKED_TAG.test(sdtXml)) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "control has no w14:checked");
    if (!TEXT_TAG.test(sdtXml)) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "control has no text run for the glyph");
    const glyph = String.fromCodePoint(parseInt(state[1], 16));
    return sdtXml
      .replace(CHECKED_TAG, (tag) => tag.replace(/w14:val="[^"]*"/, `w14:val="${checked ? "1" : "0"}"`))
      .replace(TEXT_TAG, (tag) => tag.replace(/>[^<]*</, `>${glyph}<`));
  }

  /** A row-level control's XML with its shown text set to the answer. The placeholder mark, the run style and any highlight come out. */
  function setRowControl(sdtXml, value) {
    if (!PLACEHOLDER_MARK.test(sdtXml)) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "row-level control is not showing a placeholder (it may already hold an answer)");
    const at = sdtXml.indexOf("<w:sdtContent>");
    if (at < 0) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "row-level control has no content");
    const [head, content] = [sdtXml.slice(0, at), sdtXml.slice(at)];
    const paragraphs = (content.match(PARAGRAPH_OPEN) || []).length;
    const runs = (content.match(RUN_OPEN) || []).length;
    const texts = content.match(TEXT_TAG_ALL) || [];
    if (paragraphs !== 1 || runs !== 1 || texts.length !== 1) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, `row-level control shape not known: ${paragraphs} paragraphs, ${runs} runs, ${texts.length} text elements`);
    const newContent = content.replace(ONE_RUN, (run) => run.replace(HIGHLIGHT, "").replace(EMPTY_RUN_PROPERTIES, "").replace(RUN_STYLE, "").replace(texts[0], () => runContent(value)));
    return head.replace(PLACEHOLDER_MARK, "") + newContent;
  }

  /**
   * Ruling 74: the run of a written list or date loses its `w:rStyle` ONLY when its value is `PlaceholderText`, and loses its `w:color`
   * ONLY when the control showed its placeholder before the write (`showed`). Nothing else in the run changes (an emptied w:rPr stays).
   */
  function dropPlaceholderLook(content, showed) {
    return content.replace(ONE_RUN, (run) => {
      let out = run.replace(PLACEHOLDER_STYLE, "");
      if (showed) out = out.replace(RUN_COLOUR, "");
      return out;
    });
  }

  /** A drop-down list's XML with its one text set to the answer. The run's properties are untouched and the placeholder mark comes out. */
  function setDropDown(sdtXml, value) {
    const at = sdtXml.indexOf("<w:sdtContent>");
    if (at < 0) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "drop-down list has no content");
    const [head, content] = [sdtXml.slice(0, at), sdtXml.slice(at)];
    const runs = (content.match(RUN_OPEN) || []).length;
    const texts = content.match(TEXT_TAG_ALL) || [];
    if (runs !== 1 || texts.length !== 1) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, `drop-down list shape not known: ${runs} runs, ${texts.length} text elements`);
    const newContent = dropPlaceholderLook(content.replace(texts[0], () => runContent(value)), PLACEHOLDER_MARK.test(head));
    return head.replace(PLACEHOLDER_MARK, "") + newContent;
  }

  /** A date box's XML with its one text set to the formatted date, w:fullDate set to the ISO date, and the placeholder mark taken out. */
  function setDate(sdtXml, isoDay, format) {
    const { text, full } = formatDate(isoDay, format);
    const at = sdtXml.indexOf("<w:sdtContent>");
    if (at < 0) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "date box has no content");
    const [head, content] = [sdtXml.slice(0, at), sdtXml.slice(at)];
    const runs = (content.match(RUN_OPEN) || []).length;
    const texts = content.match(TEXT_TAG_ALL) || [];
    if (runs !== 1 || texts.length !== 1) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, `date box shape not known: ${runs} runs, ${texts.length} text elements`);
    if (!DATE_OPEN.test(head)) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "date box has no w:date element");
    const newHead = head
      .replace(DATE_OPEN, (tag) => (FULL_DATE_ATTRIBUTE.test(tag) ? tag.replace(FULL_DATE_ATTRIBUTE, ` w:fullDate="${full}"`) : tag.replace(/^<w:date/, `<w:date w:fullDate="${full}"`)))
      .replace(PLACEHOLDER_MARK, "");
    const newContent = dropPlaceholderLook(content.replace(texts[0], () => runContent(text)), PLACEHOLDER_MARK.test(head));
    return newHead + newContent;
  }

  /** The run properties to copy from an empty paragraph: its own w:pPr/w:rPr, as text with no highlight, or "" when it has none. */
  function paragraphRunProperties(cellXml) {
    const pPr = cellXml.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/);
    if (!pPr) return "";
    const rPr = pPr[1].match(/<w:rPr>[\s\S]*?<\/w:rPr>/);
    if (!rPr) return "";
    const stripped = rPr[0].replace(HIGHLIGHT, "");
    return EMPTY_RUN_PROPERTIES.test(stripped) ? "" : stripped;
  }

  /** A blank answer cell's XML with one run holding the answer in its one empty paragraph. */
  function setBlankCell(cellXml, value) {
    const paragraphs = (cellXml.match(PARAGRAPH_OPEN) || []).length;
    if (paragraphs !== 1) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, `blank cell holds ${paragraphs} paragraphs`);
    if ((cellXml.match(RUN_OPEN) || []).length) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "blank cell already holds a run");
    const run = `<w:r>${paragraphRunProperties(cellXml)}${runContent(value)}</w:r>`;
    if (EMPTY_PARAGRAPH.test(cellXml)) return cellXml.replace(EMPTY_PARAGRAPH, (_, attrs) => `<w:p${attrs}>${run}</w:p>`);
    const close = cellXml.lastIndexOf("</w:p>");
    if (close < 0) throw refusal(WRITE_REFUSAL.XML_STRUCTURE, "blank cell paragraph is not closed");
    return cellXml.slice(0, close) + run + cellXml.slice(close);
  }

  /** The answer goes into the cell's own empty paragraph at `paragraphIndex`, in THAT paragraph's run properties, with no highlight. */
  function setEmptyParagraphInCell(cellXml, paragraphIndex, value) {
    const spans = directParagraphSpans(cellXml);
    const span = spans[paragraphIndex];
    if (!span) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, `cell holds ${spans.length} paragraphs, none at index ${paragraphIndex}`);
    const changed = setBlankCell(cellXml.slice(span[0], span[1]), value);
    return cellXml.slice(0, span[0]) + changed + cellXml.slice(span[1]);
  }

  /** The paragraph mark's run properties, only when the paragraph's own w:pPr is its first child. No highlight. */
  function markRunProperties(pXml) {
    const own = pXml.match(/^<w:p(?:\s[^>]*)?>\s*<w:pPr>([\s\S]*?)<\/w:pPr>/);
    if (!own) return "";
    const rPr = own[1].match(/<w:rPr>[\s\S]*?<\/w:rPr>/);
    if (!rPr) return "";
    const stripped = rPr[0].replace(HIGHLIGHT, "");
    return EMPTY_RUN_PROPERTIES.test(stripped) ? "" : stripped;
  }

  /** A label paragraph's XML with a new run after the label: one leading space, then the answer, in the paragraph MARK's run properties. */
  function setLabelLine(pXml, value) {
    if (EMPTY_PARAGRAPH.test(pXml) && pXml.endsWith("/>")) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "label paragraph is empty");
    const close = pXml.lastIndexOf("</w:p>");
    if (close < 0) throw refusal(WRITE_REFUSAL.XML_STRUCTURE, "label paragraph is not closed");
    return `${pXml.slice(0, close)}<w:r>${markRunProperties(pXml)}${runContent(LABEL_LINE_SPACE + value)}</w:r>${pXml.slice(close)}`;
  }

  /**
   * A dotted line's paragraph XML with the answer IN PLACE OF the dots. The paragraph holds one run and the run one w:t; that w:t is
   * replaced by the answer's text elements. The run's opening tag and its w:rPr stay as they are, except that a w:highlight is taken out.
   */
  function setDottedLine(pXml, value) {
    if ((pXml.match(RUN_OPEN) || []).length !== 1) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "dotted paragraph does not hold exactly one run");
    const texts = pXml.match(TEXT_TAG_ALL) || [];
    if (texts.length !== 1) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "dotted run does not hold exactly one text element");
    return pXml.replace(texts[0], () => runContent(value)).replace(HIGHLIGHT, "");
  }

  /** A new last run of the paragraph, in the paragraph mark's run properties (no highlight). */
  function appendRun(pXml, text) {
    const close = pXml.lastIndexOf("</w:p>");
    if (close < 0) throw refusal(WRITE_REFUSAL.XML_STRUCTURE, "paragraph is not closed");
    return `${pXml.slice(0, close)}<w:r>${markRunProperties(pXml)}${textElement(text)}</w:r>${pXml.slice(close)}`;
  }

  /** The paragraph without its one drawing run. Throws unless the paragraph holds exactly one drawing and it is alone in its run. */
  function removeDrawingRun(pXml) {
    const opens = [...pXml.matchAll(ALTERNATE_OPEN)];
    if (opens.length !== 1) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, `paragraph holds ${opens.length} drawings`);
    const start = opens[0].index;
    const end = pXml.indexOf(ALTERNATE_CLOSE, start) + ALTERNATE_CLOSE.length;
    const head = pXml.slice(0, start).match(RUN_HEAD_AT_END);
    if (!head) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "the drawing is not the first thing in its run");
    if (!pXml.startsWith(RUN_CLOSE, end)) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "the drawing is not the last thing in its run");
    return pXml.slice(0, head.index) + pXml.slice(end + RUN_CLOSE.length);
  }

  /**
   * Tick one drawn-box place. Mode B: the drawing run comes out and U+2612 goes in at the end of the paragraph (one space first when the
   * paragraph has text). Mode A: the drawing stays and a space and X go in.
   */
  function tickParagraph(pXml, mode, hasText) {
    if (mode === DRAWN_MODE.A) return appendRun(pXml, MARK_SPACE + MARK_A);
    return appendRun(removeDrawingRun(pXml), (hasText ? MARK_SPACE : "") + MARK_B);
  }

  /** The lines of a paragraph's XML: its underlined tab-only runs, in order, with their offsets. */
  function lineRuns(pXml) {
    return [...pXml.matchAll(TAB_ONLY_RUN)].filter((m) => m[1].includes(SINGLE_UNDERLINE)).map((m) => ({ index: m.index, text: m[0] }));
  }

  /**
   * The paragraph's XML with each answer's text element put inside its underlined tab-only run, before the tab. `answers` is a list of
   * { n, value }: n is the line's number in the paragraph. Applied from the last line back, so offsets stay valid.
   */
  function setTabLines(pXml, answers, lineCount) {
    const runs = lineRuns(pXml);
    if (runs.length !== lineCount) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, `paragraph holds ${runs.length} lines in the text and ${lineCount} in the parse`);
    let out = pXml;
    for (const { n, value } of [...answers].sort((a, b) => b.n - a.n)) {
      const run = runs[n];
      if (!run) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, `paragraph has no line ${n}`);
      out = out.slice(0, run.index) + run.text.replace(TAB, textElement(value) + TAB) + out.slice(run.index + run.text.length);
    }
    return out;
  }

  /**
   * In the paragraph, the run holding the typed choices is split at the start of the chosen word into runs with the same properties, and
   * a run holding U+2612 and one space is put before the chosen word, in the run's own properties with no highlight. Both words stay;
   * nothing else in the run changes. Throws, without echoing the answer, unless the chosen word is found exactly once.
   */
  function setTypedChoice(pXml, runIndex, runCount, value) {
    const [start, end] = runSpansOf(pXml, runCount)[runIndex];
    const run = pXml.slice(start, end);
    const open = run.match(RUN_OPENING)[0];
    const props = (run.match(RUN_PROPERTIES_BLOCK) || [""])[0];
    const found = run.match(TEXT_TAG);
    if (!found) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "the choice run holds no text element");
    const text = unescapeXml(found[1]);
    const offset = text.indexOf(value);
    if (offset < 0 || text.lastIndexOf(value) !== offset) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "the chosen word is not found exactly once in the choice run");
    const noHighlight = props.replace(HIGHLIGHT, "");
    const markProps = EMPTY_RUN_PROPERTIES.test(noHighlight) ? "" : noHighlight;
    const piece = (pr, s) => `${open}${pr}${textElement(s)}${RUN_CLOSE}`;
    return pXml.slice(0, start) + (offset > 0 ? piece(props, text.slice(0, offset)) : "") + piece(markProps, `${GLYPH_TICKED} `) + piece(props, text.slice(offset)) + pXml.slice(end);
  }

  /** The chosen glyph's run: its one U+2610 becomes U+2612; the run's font and everything else stay. */
  function setTickGlyph(pXml, runIndex, runCount) {
    const [start, end] = runSpansOf(pXml, runCount)[runIndex];
    const run = pXml.slice(start, end);
    if (!run.includes(GLYPH_EMPTY)) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "the chosen run holds no empty-box character");
    return pXml.slice(0, start) + run.replace(GLYPH_EMPTY, GLYPH_TICKED) + pXml.slice(end);
  }

  /** The one run of a space-only cell takes the answer as its text; its properties stay, less any highlight. */
  function setSpaceOnlyCell(cellXml, value) {
    const run = cellXml.match(ONE_RUN);
    if (!run) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "space-only cell holds no run");
    const texts = run[0].match(TEXT_TAG_ALL) || [];
    if (texts.length !== 1) throw refusal(WRITE_REFUSAL.UNEXPECTED_SHAPE, "space-only cell's run does not hold exactly one text element");
    const clean = run[0].replace(HIGHLIGHT, "").replace(EMPTY_RUN_PROPERTIES, "");
    return cellXml.replace(run[0], () => clean.replace(clean.match(TEXT_TAG_ALL)[0], () => runContent(value)));
  }

  // ============================================================================
  // CHECKS ON THE ANSWERS AND ON THE DOCUMENT
  // ============================================================================

  /** Which of a choice place's boxes or words an answer names (the answer must be one of the entry's own choices), or -1. Never echoes the answer. */
  function choiceIndex(labels, value) {
    return typeof value === "string" ? labels.indexOf(normal(value)) : -1;
  }

  /** Which of a drawn-box place's paragraphs the answer ticks, or -1 for "leave it alone" (a one-place entry answered no). Throws on a value it cannot place. */
  function tickTarget(place, value) {
    const v = normal(String(value));
    if (place.ps.length === 1) {
      if (v === ANSWER.YES) return 0;
      if (v === ANSWER.NO) return -1;
      throw refusal(WRITE_REFUSAL.VALUE_NOT_YES_NO, "the value is not yes or no");
    }
    const at = place.labels.indexOf(v);
    if (at < 0) throw refusal(WRITE_REFUSAL.VALUE_NOT_A_CHOICE, "the value is not one of the choices");
    return at;
  }

  /** Refuse a paragraph-mark w:rPr that cannot be copied into a run as it stands. Read from the parse, so the text copy is safe. */
  function checkCopyable(id, p) {
    const pPr = firstChildElement(p, "w:pPr");
    if (!pPr) return;
    if (firstChildElement(pPr, "w:pPrChange")) throw refusal(WRITE_REFUSAL.NOT_COPYABLE, `${id}: paragraph carries a tracked property change`);
    const rPr = firstChildElement(pPr, "w:rPr");
    const bad = rPr ? childElements(rPr).map((e) => e.tagName).filter((t) => NOT_RUN_PROPERTIES.includes(t)) : [];
    if (bad.length) throw refusal(WRITE_REFUSAL.NOT_COPYABLE, `${id}: paragraph run properties hold ${bad.join(", ")}, which a run cannot carry`);
  }

  function checkValue(a, kind) {
    if (kind === PLACE.CHECKBOX) {
      if (a.value !== ANSWER.YES && a.value !== ANSWER.NO) throw refusal(WRITE_REFUSAL.VALUE_NOT_YES_NO, `${a.id}: the value is not yes or no`);
      return;
    }
    if (typeof a.value !== "string" || a.value.trim() === "") {
      throw refusal(WRITE_REFUSAL.VALUE_NOT_TEXT, `${a.id}: ${kind === PLACE.DRAWN_BOX ? "a drawn-box answer" : "a typed answer"} must be text and not empty`);
    }
    if (BAD_CHARACTER.test(a.value)) throw refusal(WRITE_REFUSAL.VALUE_BAD_CHARACTER, `${a.id}: the answer holds a character XML does not allow`);
    if (kind === PLACE.TAB_LINE && /[\r\n]/.test(a.value)) throw refusal(WRITE_REFUSAL.VALUE_ONE_LINE, `${a.id}: an answer on a tab-drawn line is one line`);
  }

  /** The ids of places (of any kind) whose own XML lies inside an mc:Fallback copy. Empty is the guard's pass. */
  function placesInFallback(places) {
    return places.filter((p) => p.kind && [p.tc, p.sdt, p.p, p.outer, ...(p.ps || [])].some((n) => n && inFallback(n))).map((p) => p.id);
  }

  /**
   * The fallback guard, applied to a parsed document and the raw text. Returns the spans, and throws COUNT_MISMATCH, naming the
   * disagreement, when the text and the parse disagree on controls, cells or paragraphs.
   */
  function guardCounts(xml, dom) {
    const sdt = sdtSpans(xml);
    const tc = tcSpans(xml);
    const pp = pSpans(xml);
    const parse = { controls: all(dom, "w:sdt").length, cells: all(dom, "w:tc").length, paragraphs: all(dom, "w:p").length };
    if (sdt.length !== parse.controls) throw refusal(WRITE_REFUSAL.COUNT_MISMATCH, `control count disagrees: ${sdt.length} in the text, ${parse.controls} in the parse`);
    if (tc.length !== parse.cells) throw refusal(WRITE_REFUSAL.COUNT_MISMATCH, `cell count disagrees: ${tc.length} in the text, ${parse.cells} in the parse`);
    if (pp.length !== parse.paragraphs) throw refusal(WRITE_REFUSAL.COUNT_MISMATCH, `paragraph count disagrees: ${pp.length} in the text, ${parse.paragraphs} in the parse`);
    return { sdt, tc, pp };
  }

  // ============================================================================
  // PUBLIC
  // ============================================================================

  /**
   * One answer to its edit: checks the value against the place, and returns { span, apply } (or, for a tab-drawn line, records it in
   * `lineAnswers` to be applied once per paragraph), or null when the answer leaves the file as it is.
   */
  function editFor(a, place, spans, lineAnswers) {
    const { sdt, tc, pp } = spans;
    checkValue(a, place.kind);
    if (place.kind === PLACE.CHECKBOX) return { span: sdt[place.sdtIndex], apply: (s) => setCheckbox(s, a.value === ANSWER.YES) };
    if (place.kind === PLACE.ROW_CONTROL) return { span: sdt[place.sdtIndex], apply: (s) => setRowControl(s, a.value) };
    if (place.kind === PLACE.DROPDOWN) {
      // The answer must be one of the list's own items AND one of the map's choices. Refused by name, never echoed.
      if (!place.items.some((i) => i.display === a.value)) throw refusal(WRITE_REFUSAL.VALUE_NOT_A_CHOICE, `${a.id}: the answer is not one of the list's items`);
      if (!place.choices.includes(a.value)) throw refusal(WRITE_REFUSAL.VALUE_NOT_A_CHOICE, `${a.id}: the answer is not one of the map's choices`);
      return { span: sdt[place.sdtIndex], apply: (s) => setDropDown(s, a.value) };
    }
    if (place.kind === PLACE.DATE) {
      try {
        formatDate(a.value, place.dateFormat);
      } catch (e) {
        throw refusal(WRITE_REFUSAL.DATE_INVALID, `${a.id}: ${e.message}`);
      }
      return { span: sdt[place.sdtIndex], apply: (s) => setDate(s, a.value, place.dateFormat) };
    }
    if (place.kind === PLACE.WRITING_LINES) {
      checkCopyable(a.id, childElements(place.tc, "w:p")[place.paragraphIndex] || place.tc);
      return { span: tc[place.tcIndex], apply: (s) => setEmptyParagraphInCell(s, place.paragraphIndex, a.value) };
    }
    if (place.kind === PLACE.DOTTED_LINE) return { span: pp[place.pIndex], apply: (s) => setDottedLine(s, a.value) };
    if (place.kind === PLACE.DRAWN_BOX) {
      let at;
      try {
        at = tickTarget(place, a.value);
      } catch (e) {
        throw refusal(e.code || WRITE_REFUSAL.VALUE_NOT_A_CHOICE, `${a.id}: ${e.message}`);
      }
      if (at < 0) return null;
      checkCopyable(a.id, place.ps[at]);
      return { span: pp[place.pIndexes[at]], apply: (s) => tickParagraph(s, place.mode, place.hasText[at]) };
    }
    if (place.kind === PLACE.TYPED_CHOICE) {
      if (!place.choices.includes(a.value)) throw refusal(WRITE_REFUSAL.VALUE_NOT_A_CHOICE, `${a.id}: the answer is not one of the entry's choices`);
      const paragraph = childElements(place.tc, "w:p")[place.paragraphIndex];
      checkCopyable(a.id, paragraph);
      const runCount = all(paragraph, "w:r").length;
      return { span: tc[place.tcIndex], apply: (s) => inCellParagraph(s, place.paragraphIndex, (p) => setTypedChoice(p, place.runIndex, runCount, a.value)) };
    }
    if (place.kind === PLACE.TICK_GLYPH) {
      const k = choiceIndex(place.labels, a.value);
      if (k < 0) throw refusal(WRITE_REFUSAL.VALUE_NOT_A_CHOICE, `${a.id}: the answer is not one of the entry's choices`);
      const runCount = all(place.p, "w:r").length;
      return { span: pp[place.pIndex], apply: (s) => setTickGlyph(s, place.glyphRuns[k], runCount) };
    }
    if (place.kind === PLACE.PARAGRAPH_TICK) {
      const k = choiceIndex(place.labels, a.value);
      if (k < 0) throw refusal(WRITE_REFUSAL.VALUE_NOT_A_CHOICE, `${a.id}: the answer is not one of the entry's choices`);
      return { span: sdt[place.sdtIndexes[k]], apply: (s) => setCheckbox(s, true) };
    }
    if (place.kind === PLACE.SPACE_ONLY_CELL) {
      checkCopyable(a.id, childElements(place.tc, "w:p")[0]);
      return { span: tc[place.tcIndex], apply: (s) => setSpaceOnlyCell(s, a.value) };
    }
    if (place.kind === PLACE.TAB_LINE) {
      checkCopyable(a.id, place.p);
      lineAnswers.set(place.pIndex, { place, list: [...((lineAnswers.get(place.pIndex) || {}).list || []), { n: place.lineIndex, value: a.value }] });
      return null;
    }
    if (place.kind === PLACE.LABEL_LINE) {
      checkCopyable(a.id, place.p);
      return { span: pp[place.pIndex], apply: (s) => setLabelLine(s, a.value) };
    }
    if (place.kind === PLACE.LONG_BOX) {
      checkCopyable(a.id, childElements(place.tc, "w:p")[place.paragraphIndex] || place.tc);
      return { span: tc[place.tcIndex], apply: (s) => setEmptyParagraphInCell(s, place.paragraphIndex, a.value) };
    }
    if (place.kind === PLACE.EMPTY_PARAGRAPH) {
      checkCopyable(a.id, childElements(place.tc, "w:p")[place.paragraphIndex]);
      return { span: tc[place.tcIndex], apply: (s) => setEmptyParagraphInCell(s, place.paragraphIndex, a.value) };
    }
    // A blank cell, a split-row field, a repeat-row cell or a nested cell: one run in the cell's one empty paragraph.
    checkCopyable(a.id, childElements(place.tc, "w:p")[0]);
    return { span: tc[place.tcIndex], apply: (s) => setBlankCell(s, a.value) };
  }

  /**
   * Original bytes + map + answers -> new bytes.
   *
   * @param {ArrayBuffer|Uint8Array} bytes the original .docx
   * @param {Array<Object>} map the question map
   * @param {Array<{id: string, value: string}>} answers the answers; a question left out is left as the file has it
   * @param {{drawnBoxMode?: string}} [options] "B" (default) or "A"
   * @returns {Promise<Uint8Array>} the new .docx
   * @throws {Error} an Error whose `code` is one of WordForms.WRITE_REFUSAL
   */
  async function writeAnswers(bytes, map, answers, options) {
    const drawnBoxMode = options && options.drawnBoxMode !== undefined ? options.drawnBoxMode : DEFAULT_DRAWN_MODE;
    if (drawnBoxMode !== DRAWN_MODE.A && drawnBoxMode !== DRAWN_MODE.B) throw refusal(WRITE_REFUSAL.BAD_OPTION, 'drawnBoxMode must be "A" or "B"');
    if (!Array.isArray(map) || !Array.isArray(answers)) throw refusal(WRITE_REFUSAL.BAD_INPUT, "The Word file writer needs the map and the answers as lists.");
    const deps = resolveDeps();
    const { zip, xml } = await openDocx(deps.JSZip, bytes);
    const dom = parseXml(deps.DOMParser, xml, MAIN_PART);
    const spans = guardCounts(xml, dom);

    const places = deps.resolvePlaces(dom, map, { drawnBoxMode });
    const stuck = placesInFallback(places);
    if (stuck.length) throw refusal(WRITE_REFUSAL.PLACE_IN_FALLBACK, `a place lies inside an mc:Fallback copy: ${stuck.slice(0, 3).join(", ")}${stuck.length > 3 ? " and more" : ""}`);

    const byId = new Map(places.map((p) => [p.id, p]));
    const edits = [];
    const lineAnswers = new Map();
    const seen = new Set();
    for (const a of answers) {
      const place = byId.get(a.id);
      if (!place) throw refusal(WRITE_REFUSAL.UNKNOWN_QUESTION, `answer for unknown question ${a.id}`);
      if (!place.kind) throw refusal(WRITE_REFUSAL.NOT_WRITABLE, `${a.id}: cannot be written (${place.why})`);
      if (seen.has(a.id)) throw refusal(WRITE_REFUSAL.ANSWERED_TWICE, `${a.id}: answered twice`);
      seen.add(a.id);
      const edit = editFor(a, place, spans, lineAnswers);
      if (edit) edits.push(edit);
    }
    // Several answers on one paragraph's lines are ONE edit of that paragraph (two edits on one span would overlap).
    for (const [pIndex, { place, list }] of lineAnswers) edits.push({ span: spans.pp[pIndex], apply: (s) => setTabLines(s, list, place.lineCount) });

    edits.sort((x, y) => x.span[0] - y.span[0]);
    let out = "";
    let at = 0;
    for (const { span: [s, e], apply } of edits) {
      if (s < at) throw refusal(WRITE_REFUSAL.OVERLAP, "two answers land on overlapping places");
      out += xml.slice(at, s) + apply(xml.slice(s, e));
      at = e;
    }
    out += xml.slice(at);

    const entry = zip.file(MAIN_PART);
    zip.file(MAIN_PART, out, { date: entry.date, compression: "DEFLATE" });
    logInfo(`wrote ${edits.length} edits`);
    return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  window.WordForms = window.WordForms || {};
  if (typeof window.WordForms.writeAnswers === "function") {
    logWarn("WordForms.writeAnswers is already published; keeping the first one");
  } else {
    window.WordForms.writeAnswers = writeAnswers;
    window.WordForms.WRITE_REFUSAL = WRITE_REFUSAL;
  }
})();
