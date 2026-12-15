/**
 * office-appendix-docx.js: the Word long-descriptions appendix for the shared Office module, as TEXT IN, TEXT OUT.
 *
 * OfficeFiles.appendixDocx.build(pkg, entries, options) reads an opened .docx (OfficeFiles.open) and the picture list
 * (OfficeFiles.pictures), and returns the new text of every part it changes or adds: word/document.xml, and where needed
 * word/styles.xml, word/numbering.xml, [Content_Types].xml and word/_rels/document.xml.rels. It WRITES NOTHING itself and nothing in
 * the app calls it yet; a later parcel (OA-4e) makes OfficeFiles.write call it. The appendix is "Long descriptions" (Heading 1, new
 * page), one Heading 2 entry per picture that has a long description, bookmarks on the entries and the pictures, and a link under
 * each picture (design section 4 of docs/office-files/office-alt-text-mode-design.md; rulings 7 to 12 and 18).
 *
 * Requires office-package.js, office-pictures.js and office-write.js to be loaded first (it uses OfficeFiles.open's package, the
 * picture list, OfficeFiles.locators.word and OfficeFiles.parts). It never uses markdown-it: a small writer of its own handles the
 * subset the description prompt produces, and anything it does not know is written as plain text, never dropped.
 *
 * @version 1.0.0 (OA-4b)
 * @date 7 December 2026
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error(`[OfficeAppendixDocx ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn(`[OfficeAppendixDocx WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log(`[OfficeAppendixDocx INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log(`[OfficeAppendixDocx DEBUG] ${message}`, ...args);
  }

  const OF = window.OfficeFiles;
  if (!OF || !OF.internals || !OF.locators || !OF.locators.word || !OF.parts || !OF.pictures) {
    logError("office-package.js, office-pictures.js and office-write.js must be loaded before office-appendix-docx.js");
    return;
  }
  const { NS, REFUSAL, PACKAGE_KIND, fail, stateOf, createReader, resolvePartPath, directoryOf, parseXml, descendants } = OF.internals;

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const MAIN_PART = "word/document.xml";
  const MAIN_RELS_PART = "word/_rels/document.xml.rels";
  const CONTENT_TYPES_PART = "[Content_Types].xml";
  const NUMBERING_PART = "word/numbering.xml";
  const NUMBERING_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml";
  const REL_BASE = `${NS.R}`;
  const REL_NUMBERING = `${REL_BASE}/numbering`;
  const REL_STYLES = `${REL_BASE}/styles`;
  const CODE_UNSAFE = "APPENDIX_UNSAFE";
  const UNSAFE_REASON = Object.freeze({
    ONE_END: "one-end-missing",
    NOT_BODY_LEVEL: "not-body-level",
    DUPLICATE: "more-than-one-appendix",
    ORDER: "end-before-start",
  });

  /** The wording and names the design fixes (section 4). */
  const TEXT = Object.freeze({
    TOP_HEADING: "Long descriptions",
    ENTRY_PREFIX: "Description of ",
    LINK_PREFIX: "Long description of ",
    TEXT_IN_IMAGE: "Text in the image",
    BACK_LINK: "Back to the picture",
    POINTER_LEAD: "A long description is at the end of this document, under",
  });
  const BOOKMARK = Object.freeze({ APPENDIX: "_ImgDescAppendix", LONG: "_ImgDescLong", PICTURE: "_ImgDescPic", PREFIX: "_ImgDesc" });

  /** The closing line every finished description carries: image-describer-controller-generate.js AI_NOTICE (:483-484). Copied, never imported. */
  const AI_NOTICE = "Description created using AI. Verify with a subject matter expert before use.";
  /** The "no words" sentence the generation prompt asks for: mathpix-scripts/ai-alt-text/alt-text-write-stage.js NO_TEXT_SENTINEL (:168). */
  const NO_TEXT_SENTINEL = "No text content.";

  const HEADING_LEVELS = 9;
  const FIRST_INNER_LEVEL = 3;
  const HEADING_POINTS = Object.freeze([16, 14, 12, 11]);
  const HALF_POINTS = 2;
  const TOP_LEVEL = 1;
  const ENTRY_LEVEL = 2;
  const MAX_LIST_LEVEL = 8;
  const INDENT_STEP = 360;
  const INDENT_BASE = 720;
  const TABLE_WIDTH = 9000;
  const LINK_COLOUR = "0563C1";
  const REPLACEMENT_CHAR = "�";
  const BOM = "﻿";
  const INVALID_XML_CHARS = /[^\u0009\u000A\u000D -퟿-�\u{10000}-\u{10FFFF}]/gu;
  const BOOKMARK_PARTS = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
  /** OA-5d: alt text that already ends a sentence (a closing quote or bracket may follow the mark) gets no full stop added before the pointer. */
  const SENTENCE_END = /[.!?][)\]}"'”’»]*$/;
  const SENTENCE_STOP = ".";
  const POINTER_TAIL =/\sA long description is at the end of this document, under "Description of [^"]*"\.$/;
  const POINTER_ONLY = /^A long description is at the end of this document, under "Description of [^"]*"\.$/;
  /** OA-4e: the w:name of the two list definitions this module writes, which is how a later save finds them again. */
  const LIST_NAME = Object.freeze({ BULLET: "ImgDescBullets", ORDERED: "ImgDescOrdered" });

  // ============================================================================
  // SMALL HELPERS
  // ============================================================================

  const cleanXmlText = (s) => String(s).replace(/\r\n?/g, "\n").replace(INVALID_XML_CHARS, REPLACEMENT_CHAR);
  const escText = (s) => cleanXmlText(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const escAttr = (s) => escText(s).replace(/"/g, "&quot;").replace(/\n/g, "&#10;").replace(/\t/g, "&#9;");
  const flat = (s) => String(s).replace(/\s+/g, " ").trim();
  const CLOSING_STOP = ".";
  const ELLIPSIS = "...";
  const SINGLE_LETTER_ABBREVIATION = /(^|[\s.(])[A-Za-z]\.$/;
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  /** OA-6f (ruling 42): a name built from alt text is cut at a word end to about this many characters, then ends with one ellipsis. */
  const ENTRY_NAME_LIMIT = 60;
  const NAME_ELLIPSIS = String.fromCharCode(0x2026);
  const NAME_TRAILING = /[\s.,;:!?\-–—]+$/;

  /** What a picture's entry is called: its title (never cut), else its alt text (cut at a word end), else "picture N" (MathPix _entryHeadingText, :1421-1428). */
  function entryName(title, alt, number) {
    if (typeof title === "string" && title.trim()) return flat(title);
    if (typeof alt === "string" && alt.trim()) return shortenName(withoutClosingStop(flat(alt)));
    return `picture ${number}`;
  }

  /** OA-6h (ruling 44): the number a repeated name starts at (the first keeps its name) and the text round it, added after the OA-6f cut. */
  const NAME_REPEAT_FIRST = 2;
  const NAME_REPEAT_OPEN = " (";
  const NAME_REPEAT_CLOSE = ")";

  /**
   * OA-6h (ruling 44): the name of every entry in one save, for items { title, alt, number } listed in appendix order (picture order).
   * Returns one name per item, in the same order, so the Word heading, the slide title, the index line and the pointer sentence can all
   * take the same one. A title the person gave is never changed, so given titles claim their names first, equal or not. A name built
   * from alt text (or "picture N") that is already taken, by a given title or by an earlier entry, ends " (2)", " (3)" and so on, taking
   * the first number that leaves it unlike every other name. With no repeats every name is exactly what entryName gives.
   */
  function entryNames(items) {
    const list = Array.isArray(items) ? items : [];
    const given = list.map((it) => typeof it.title === "string" && it.title.trim() !== "");
    const base = list.map((it) => entryName(it.title, it.alt, it.number));
    const taken = new Set(base.filter((_, i) => given[i]));
    return list.map((_, i) => {
      if (given[i]) return base[i];
      let name = base[i];
      for (let n = NAME_REPEAT_FIRST; taken.has(name); n++) name = `${base[i]}${NAME_REPEAT_OPEN}${n}${NAME_REPEAT_CLOSE}`;
      taken.add(name);
      return name;
    });
  }

  /**
   * OA-6f: a name of ENTRY_NAME_LIMIT characters or fewer is unchanged. A longer one is cut at the last space at or before the limit
   * (at the limit itself when there is none), trailing punctuation and spaces are dropped, and one ellipsis is added.
   */
  function shortenName(text) {
    if (text.length <= ENTRY_NAME_LIMIT) return text;
    const head = text.slice(0, ENTRY_NAME_LIMIT);
    const space = text.charAt(ENTRY_NAME_LIMIT) === " " ? ENTRY_NAME_LIMIT : head.lastIndexOf(" ");
    const cut = (space > 0 ? text.slice(0, space) : head).replace(NAME_TRAILING, "");
    return (cut === "" ? head : cut) + NAME_ELLIPSIS;
  }

  /**
   * OA-5e: a heading made from alt text drops ONE closing full stop. Left alone: "?" and "!", an ellipsis ("..."), a text that ends in a
   * closing quote or bracket (the stop sits inside it), and a final single-letter abbreviation ("U.S.", "e.g."). A GIVEN title is never touched.
   * Not told apart, so stripped: a longer abbreviation such as "etc.".
   */
  function withoutClosingStop(text) {
    if (!text.endsWith(CLOSING_STOP) || text.endsWith(ELLIPSIS) || SINGLE_LETTER_ABBREVIATION.test(text)) return text;
    const stripped = text.slice(0, -CLOSING_STOP.length).trimEnd();
    return stripped === "" ? text : stripped;
  }

  /**
   * The `descr` text for a picture that has a long description: the alt text, then one pointer sentence naming the entry heading.
   * With no title (no long description) it is the alt text alone, and a text that already ends with a pointer is returned unchanged.
   */
  function pointerSentence(alt, title) {
    const text = typeof alt === "string" ? alt : "";
    if (typeof title !== "string" || title.trim() === "") return text;
    if (POINTER_TAIL.test(text) || POINTER_ONLY.test(text.trim())) return text;
    const sentence = `${TEXT.POINTER_LEAD} "${TEXT.ENTRY_PREFIX}${flat(title)}".`;
    const lead = text.trim();
    return lead === "" ? sentence : `${lead}${SENTENCE_END.test(lead) ? "" : SENTENCE_STOP} ${sentence}`;
  }

  /**
   * OA-4e: the alt text with our pointer sentence taken off its end (the plain alt text), or the text unchanged when it has none.
   * OA-5d: a full stop that pointerSentence added stays, because it cannot be told from one the person wrote, so
   * stripPointer(pointerSentence(a, t)) is `a` when `a` already ended a sentence and `a` plus "." (trimmed) when it did not.
   */
  function stripPointer(text) {
    if (typeof text !== "string") return "";
    if (POINTER_ONLY.test(text.trim())) return "";
    return POINTER_TAIL.test(text) ? text.replace(POINTER_TAIL, "") : text;
  }

  /** The closing AI line removed from the end of one description (mirrors image-describer-controller-generate.js _stripAiNotice :1427). */
  function stripAiNotice(text) {
    if (typeof text !== "string") return { text: "", had: false };
    const trimmed = text.replace(/\s+$/, "");
    if (!trimmed.endsWith(AI_NOTICE)) return { text, had: false };
    return { text: trimmed.slice(0, trimmed.length - AI_NOTICE.length).replace(/\s+$/, ""), had: true };
  }

  // ============================================================================
  // A TAG SCANNER over part text (so nothing is re-serialised: edits are splices)
  // ============================================================================

  /** Every element of an XML text in document order, with its tag positions. Comments, CDATA, processing instructions are skipped. */
  function scan(xml) {
    const els = [];
    const stack = [];
    let i = 0;
    const skipTo = (marker, from) => {
      const at = xml.indexOf(marker, from);
      return at < 0 ? xml.length : at + marker.length;
    };
    while (i < xml.length) {
      const lt = xml.indexOf("<", i);
      if (lt < 0) break;
      if (xml.startsWith("<!--", lt)) i = skipTo("-->", lt + 4);
      else if (xml.startsWith("<![CDATA[", lt)) i = skipTo("]]>", lt + 9);
      else if (xml.startsWith("<?", lt)) i = skipTo("?>", lt + 2);
      else if (xml.startsWith("<!", lt)) i = skipTo(">", lt + 2);
      else if (xml[lt + 1] === "/") {
        const gt = xml.indexOf(">", lt);
        const el = stack.pop();
        if (!el) throw new Error("unbalanced close tag");
        el.closeStart = lt;
        el.end = gt + 1;
        i = gt + 1;
      } else {
        let j = lt + 1;
        let quote = null;
        while (j < xml.length) {
          const c = xml[j];
          if (quote) {
            if (c === quote) quote = null;
          } else if (c === '"' || c === "'") quote = c;
          else if (c === ">") break;
          j++;
        }
        const qname = /^[^\s/>]+/.exec(xml.slice(lt + 1, j))[0];
        const selfClosing = xml[j - 1] === "/";
        const el = {
          index: els.length, qname, local: qname.includes(":") ? qname.split(":")[1] : qname, openStart: lt, openEnd: j + 1,
          closeStart: -1, end: j + 1, selfClosing, parent: stack.length ? stack[stack.length - 1].index : -1,
        };
        els.push(el);
        if (!selfClosing) stack.push(el);
        i = j + 1;
      }
    }
    if (stack.length) throw new Error("unbalanced open tag");
    return els;
  }

  const UNESCAPES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
  /** One attribute's value from an element's open tag, or null. `qname` is the full attribute name. */
  function attrOf(xml, el, qname) {
    const open = xml.slice(el.openStart, el.openEnd);
    const m = new RegExp(`\\s${escRe(qname)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(open);
    if (!m) return null;
    return (m[1] !== undefined ? m[1] : m[2]).replace(/&(amp|lt|gt|quot|apos);/g, (x) => UNESCAPES[x]);
  }

  /** The prefix main-namespace ATTRIBUTES carry: the root's own prefix, else one the root binds to the namespace, else "w:". */
  function attrPrefixOf(xml, root) {
    if (root.qname.includes(":")) return `${root.qname.split(":")[0]}:`;
    const m = new RegExp(`\\sxmlns:([A-Za-z_][\\w.-]*)\\s*=\\s*["']${escRe(NS.W)}["']`).exec(xml.slice(root.openStart, root.openEnd));
    return m ? `${m[1]}:` : "w:";
  }

  const childrenOf = (els, el) => els.filter((e) => e.parent === el.index);

  /** Apply text insertions { pos, text, seq } and removals { from, to } to `xml`. Inserts at one position keep their given order. */
  function splice(xml, edits) {
    const sorted = edits.map((e, seq) => ({ ...e, seq })).sort((a, b) => (a.from ?? a.pos) - (b.from ?? b.pos) || a.seq - b.seq);
    let out = "";
    let at = 0;
    for (const e of sorted) {
      if (e.from !== undefined) {
        if (e.from < at) continue;
        out += xml.slice(at, e.from) + (e.text || "");
        at = e.to;
      } else {
        out += xml.slice(at, e.pos) + e.text;
        at = e.pos;
      }
    }
    return out + xml.slice(at);
  }

  // ============================================================================
  // THE XML WRITER: prefixes follow the document's own
  // ============================================================================

  /** Element and attribute names for a part whose root uses `prefix` (null = the main namespace is the default one). */
  function makeWriter(rootPrefix) {
    const P = rootPrefix ? `${rootPrefix}:` : "w:";
    const decl = rootPrefix ? "" : ` xmlns:w="${NS.W}"`;
    const attrs = (a) => Object.entries(a || {}).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => ` ${k.includes(":") ? k : P + k}="${escAttr(v)}"`).join("");
    const el = (tag, a, inner) => `<${P}${tag}${attrs(a)}${inner === undefined || inner === null ? "/>" : `>${inner}</${P}${tag}>`}`;
    /** Declares the main namespace on the first tag of a fragment when the document has it as its default namespace (no prefix). */
    const top = (xml) => (decl ? xml.replace(new RegExp(`^<${P}([A-Za-z]+)`), (m) => `${m}${decl}`) : xml);
    return { P, el, attrs, top, prefixed: !!rootPrefix };
  }

  // ============================================================================
  // INLINE MARKDOWN: bold, italic, code, and maths kept as source text
  // ============================================================================

  /**
   * OA-11: the words that mark a dollar-delimited span as ordinary prose, and how many it takes. This is OA-10's list
   * (.claude/measurements/oa-10-equations-spike/build-latex-set.mjs), which set aside 68 prose spans in 20,404.
   */
  const PROSE_STOP_WORDS = /\b(the|and|is|are|of|for|to|in|with|use|that|this|when|as|or)\b/gi;
  const PROSE_MIN_STOP_WORDS = 3;
  const BLANK_LINE = /\n\s*\n/;
  /** Words inside \text{...} and its kin are prose by design and do not count. */
  const TEXT_IN_MATHS = /\\(text|mathrm|textbf|mbox)\{[^{}]*\}/g;

  /** OA-11a: bold marks inside a dollar pair mean the pair is two dollar signs paired across a sentence, not maths (OA-11 report, finding 2). */
  const EMPHASIS_MARKS_IN_PROSE = Object.freeze(["**", "__"]);

  /** True when the text between two dollar signs reads as a sentence, not as maths (a price pair, a quoted "$$", bold marks round a "$"). */
  function looksLikeProse(body) {
    if (BLANK_LINE.test(body)) return true;
    if (EMPHASIS_MARKS_IN_PROSE.some((mark) => body.includes(mark))) return true;
    const bare = body.replace(TEXT_IN_MATHS, " ");
    return (bare.match(PROSE_STOP_WORDS) || []).length >= PROSE_MIN_STOP_WORDS;
  }

  /**
   * A delimited span starting at `i` as { text, prose } (delimiters included), or null. `prose` is true for a dollar span that reads as a sentence.
   * OA-11 (a measured departure from the dispatch's wording): a prose span is stepped over WHOLE as plain text, not refused with scanning resumed
   * at the next character. Resuming there lets the span's closing "$$" open a new span and swallow the real equation after it: measured over
   * 11,876 texts, that lost 7 genuine "$$" equations; stepping over the whole span lost none (.claude/measurements/oa-11-word-equations/arm1-variants.json).
   */
  function spanAt(s, i) {
    if (s.startsWith("$$", i)) {
      const end = s.indexOf("$$", i + 2);
      if (!(end > i + 2)) return null;
      return { text: s.slice(i, end + 2), prose: looksLikeProse(s.slice(i + 2, end)) };
    }
    if (s.startsWith("\\[", i)) {
      const end = s.indexOf("\\]", i + 2);
      return end > i + 2 ? { text: s.slice(i, end + 2), prose: false } : null;
    }
    if (s.startsWith("\\(", i)) {
      const end = s.indexOf("\\)", i + 2);
      return end > i + 2 ? { text: s.slice(i, end + 2), prose: false } : null;
    }
    if (s[i] === "$" && i + 1 < s.length && !/[\s$]/.test(s[i + 1])) {
      for (let j = i + 1; j < s.length; j++) {
        if (s[j] === "\\") {
          j++;
          continue;
        }
        if (s[j] === "$" && !/\s/.test(s[j - 1]) && !/\d/.test(s[j + 1] || "")) return { text: s.slice(i, j + 1), prose: looksLikeProse(s.slice(i + 1, j)) };
      }
    }
    return null;
  }

  /** A maths span starting at `i`, as text (delimiters included), or null. */
  function mathAt(s, i) {
    const span = spanAt(s, i);
    return span && !span.prose ? span.text : null;
  }

  /** A dollar-delimited stretch of prose starting at `i` (kept as plain text, never counted as maths), or null. */
  function proseAt(s, i) {
    const span = spanAt(s, i);
    return span && span.prose ? span.text : null;
  }

  const EMPHASIS = Object.freeze([
    { marker: "***", fmt: { b: true, i: true } },
    { marker: "**", fmt: { b: true } },
    { marker: "__", fmt: { b: true } },
    { marker: "*", fmt: { i: true } },
    { marker: "_", fmt: { i: true } },
  ]);

  /** The index of the marker that closes an emphasis opened before `from`, or -1. Maths and code spans are jumped over. */
  function findClose(s, marker, from) {
    for (let j = from; j < s.length; j++) {
      const m = mathAt(s, j) || proseAt(s, j);
      if (m) {
        j += m.length - 1;
        continue;
      }
      if (s[j] === "`") {
        const e = s.indexOf("`", j + 1);
        if (e > j) {
          j = e;
          continue;
        }
      }
      if (!s.startsWith(marker, j) || /\s/.test(s[j - 1] || " ") || j === from) continue;
      const single = marker.length === 1;
      if (single && (s[j + 1] === marker || s[j - 1] === marker)) continue;
      if (marker.startsWith("_") && /[A-Za-z0-9]/.test(s[j + marker.length] || "")) continue;
      return j;
    }
    return -1;
  }

  /** Segments { text, b, i, code, math } of one run of inline text. `stats.mathSpans` counts the maths spans. */
  function inlineSegments(src, stats, fmt = {}, out = []) {
    const s = cleanXmlText(src);
    let buf = "";
    const flush = () => {
      if (buf) out.push({ ...fmt, text: buf });
      buf = "";
    };
    let i = 0;
    outer: while (i < s.length) {
      const m = mathAt(s, i);
      if (m) {
        flush();
        out.push({ ...fmt, text: m, math: true });
        stats.mathSpans++;
        i += m.length;
        continue;
      }
      // OA-11: a dollar pair that reads as prose is ordinary text, stepped over whole so its closing "$" is not re-used as an opener.
      const prose = proseAt(s, i);
      if (prose) {
        buf += prose;
        i += prose.length;
        continue;
      }
      if (s[i] === "`") {
        const e = s.indexOf("`", i + 1);
        if (e > i + 1) {
          flush();
          out.push({ ...fmt, text: s.slice(i + 1, e), code: true });
          i = e + 1;
          continue;
        }
      }
      for (const { marker, fmt: add } of EMPHASIS) {
        if (!s.startsWith(marker, i) || /\s/.test(s[i + marker.length] || " ")) continue;
        if (marker.startsWith("_") && /[A-Za-z0-9]/.test(s[i - 1] || "")) continue;
        if (marker.length === 1 && s[i + 1] === marker) continue;
        const close = findClose(s, marker, i + marker.length);
        if (close < 0) continue;
        flush();
        inlineSegments(s.slice(i + marker.length, close), stats, { ...fmt, ...add }, out);
        i = close + marker.length;
        continue outer;
      }
      buf += s[i];
      i++;
    }
    flush();
    return out;
  }

  // ============================================================================
  // BLOCK MARKDOWN
  // ============================================================================

  const HEADING_LINE = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
  const LIST_LINE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
  const TABLE_SEPARATOR = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

  const splitRow = (line) => {
    let t = line.trim();
    if (t.startsWith("|")) t = t.slice(1);
    if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
    return t.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
  };

  /** Blocks: { type: "heading"|"paragraph"|"list"|"table", ... }. A list item is { ordered, level, text }. */
  function parseBlocks(markdown) {
    const lines = cleanXmlText(markdown).split("\n");
    const blocks = [];
    let i = 0;
    const isBlank = (l) => l.trim() === "";
    const startsBlock = (l, next) => HEADING_LINE.test(l) || LIST_LINE.test(l) || (l.includes("|") && next !== undefined && TABLE_SEPARATOR.test(next) && next.includes("-"));
    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) {
        i++;
        continue;
      }
      const h = HEADING_LINE.exec(line);
      if (h) {
        blocks.push({ type: "heading", level: h[1].length, text: h[2] });
        i++;
        continue;
      }
      if (line.includes("|") && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1]) && lines[i + 1].includes("-")) {
        const header = splitRow(line);
        const rows = [];
        i += 2;
        while (i < lines.length && !isBlank(lines[i]) && lines[i].includes("|")) rows.push(splitRow(lines[i++]));
        blocks.push({ type: "table", header, rows });
        continue;
      }
      if (LIST_LINE.test(line)) {
        const items = [];
        const indents = [];
        while (i < lines.length && !isBlank(lines[i])) {
          const m = LIST_LINE.exec(lines[i]);
          if (m) {
            const indent = m[1].replace(/\t/g, "    ").length;
            while (indents.length && indent < indents[indents.length - 1]) indents.pop();
            if (!indents.length || indent > indents[indents.length - 1]) indents.push(indent);
            items.push({ ordered: /\d/.test(m[2]), level: Math.min(indents.length - 1, MAX_LIST_LEVEL), text: m[3] });
            i++;
          } else if (/^\s+\S/.test(lines[i]) && items.length) {
            items[items.length - 1].text += `\n${lines[i].trim()}`;
            i++;
          } else break;
        }
        blocks.push({ type: "list", items });
        continue;
      }
      const para = [line];
      i++;
      while (i < lines.length && !isBlank(lines[i]) && !startsBlock(lines[i], lines[i + 1])) para.push(lines[i++]);
      blocks.push({ type: "paragraph", text: para.map((l) => l.replace(/\s+$/, "")).join("\n") });
    }
    return blocks;
  }

  // ============================================================================
  // STYLES, NUMBERING AND THE LINK LOOK
  // ============================================================================

  /** What the file's styles part holds: styles by name, taken ids, and the default paragraph style. */
  function readStyles(text) {
    const info = { text, els: [], root: null, byName: new Map(), ids: new Set(), defaultParagraph: null, hyperlink: null };
    if (text === null) return info;
    info.els = scan(text);
    info.root = info.els[0];
    const wp = info.root.qname.includes(":") ? `${info.root.qname.split(":")[0]}:` : "";
    info.wp = wp;
    const ap = attrPrefixOf(text, info.root);
    for (const st of info.els.filter((e) => e.qname === `${wp}style`)) {
      const id = attrOf(text, st, `${ap}styleId`);
      const type = attrOf(text, st, `${ap}type`);
      const nameEl = childrenOf(info.els, st).find((c) => c.qname === `${ap}name`);
      const name = nameEl ? attrOf(text, nameEl, `${ap}val`) : null;
      if (id) info.ids.add(id);
      if (name && type === "paragraph") info.byName.set(name.trim().toLowerCase(), id);
      if (type === "paragraph" && attrOf(text, st, `${ap}default`) === "1" && !info.defaultParagraph) info.defaultParagraph = id;
      if (name && type === "character" && name.trim().toLowerCase() === "hyperlink") info.hyperlink = id;
    }
    return info;
  }

  /** The numbering part: free abstract and list ids, and the places new definitions go. New numbers are added lazily. */
  function readNumbering(text) {
    const info = { text, exists: text !== null, maxAbstract: -1, maxNum: 0, abstractAt: null, numAt: null, wp: "w:", rootPrefix: null };
    if (text === null) return info;
    const els = scan(text);
    const root = els[0];
    const wp = root.qname.includes(":") ? `${root.qname.split(":")[0]}:` : "";
    info.wp = wp;
    const ap = attrPrefixOf(text, root);
    info.rootPrefix = wp ? wp.slice(0, -1) : null;
    for (const e of els) {
      if (e.qname === `${wp}abstractNum`) info.maxAbstract = Math.max(info.maxAbstract, Number(attrOf(text, e, `${ap}abstractNumId`)) || 0);
      if (e.qname === `${wp}num`) info.maxNum = Math.max(info.maxNum, Number(attrOf(text, e, `${ap}numId`)) || 0);
    }
    const kids = childrenOf(els, root);
    const firstNum = kids.find((k) => k.qname === `${wp}num`);
    const cleanup = kids.find((k) => k.qname === `${wp}numIdMacAtCleanup`);
    info.abstractAt = firstNum ? firstNum.openStart : cleanup ? cleanup.openStart : root.closeStart;
    info.numAt = cleanup ? cleanup.openStart : root.closeStart;
    return info;
  }

  const bulletGlyph = "•";
  function abstractNumXml(W, id, ordered) {
    const lvls = [];
    for (let l = 0; l <= MAX_LIST_LEVEL; l++) {
      const left = INDENT_BASE + INDENT_STEP * l * 2;
      lvls.push(
        W.el("lvl", { ilvl: l }, W.el("start", { val: 1 }) + W.el("numFmt", { val: ordered ? "decimal" : "bullet" }) + W.el("lvlText", { val: ordered ? `%${l + 1}.` : bulletGlyph }) +
          W.el("lvlJc", { val: "left" }) + W.el("pPr", {}, W.el("ind", { left, hanging: INDENT_STEP })))
      );
    }
    // OA-4e: a w:name on the definition is how a later save knows it is ours (schema order: multiLevelType, then name, then lvl).
    return W.el("abstractNum", { abstractNumId: id }, W.el("multiLevelType", { val: "hybridMultilevel" }) + W.el("name", { val: ordered ? LIST_NAME.ORDERED : LIST_NAME.BULLET }) + lvls.join(""));
  }

  /**
   * OA-4e: the numbering text with every list definition THIS module wrote taken out (an abstractNum whose w:name is one of ours, and
   * each w:num that points at one), so a repeated save puts back the same definitions and the part does not grow. The author's own
   * definitions are never touched. ASSUMED, not measured: Word keeps a w:name child on a w:abstractNum when it saves; if it drops it,
   * the next save cannot recognise ours and adds a pair again, as before.
   */
  function removeOwnLists(text) {
    const els = scan(text);
    const root = els[0];
    const wp = root.qname.includes(":") ? `${root.qname.split(":")[0]}:` : "";
    const ap = attrPrefixOf(text, root);
    const ours = new Set();
    const edits = [];
    for (const e of els.filter((x) => x.qname === `${wp}abstractNum`)) {
      const nameEl = childrenOf(els, e).find((c) => c.qname === `${wp}name`);
      const name = nameEl ? attrOf(text, nameEl, `${ap}val`) : null;
      if (name !== LIST_NAME.BULLET && name !== LIST_NAME.ORDERED) continue;
      ours.add(attrOf(text, e, `${ap}abstractNumId`));
      edits.push({ from: e.openStart, to: e.end });
    }
    if (!ours.size) return text;
    for (const e of els.filter((x) => x.qname === `${wp}num`)) {
      const ref = childrenOf(els, e).find((c) => c.qname === `${wp}abstractNumId`);
      if (ref && ours.has(attrOf(text, ref, `${ap}val`))) edits.push({ from: e.openStart, to: e.end });
    }
    return splice(text, edits);
  }

  // ============================================================================
  // MATHS: A SPAN BECOMES A WHOLE WORD EQUATION OR STAYS THE TEXT THE MODEL WROTE (OA-11)
  // ============================================================================

  /** Why a maths span stayed text. `no-converter` is the case with no toMathml, or with office-omml.js missing: the module then behaves as before OA-11. */
  const MATH_KEPT = Object.freeze({ MATHJAX_ERROR: "mathjax-error", UNSUPPORTED: "unsupported", CONTENT_DIFFERS: "content-differs", NO_CONVERTER: "no-converter" });
  /** What MathJax writes for a span it could not read: an merror element, or (noundefined) a red mtext that starts with the backslash of the unknown macro. */
  const MATHJAX_MERROR = /<merror\b/;
  const MATHJAX_UNDEFINED_MACRO = /<mtext\b[^>]*mathcolor="red"[^>]*>\s*\\/;
  const DISPLAY_DELIMITERS = Object.freeze(["$$", "\\["]);
  const NO_MATHS_COUNTS = () => ({ [MATH_KEPT.MATHJAX_ERROR]: 0, [MATH_KEPT.UNSUPPORTED]: 0, [MATH_KEPT.CONTENT_DIFFERS]: 0, [MATH_KEPT.NO_CONVERTER]: 0 });

  /** A maths span (delimiters included) as its LaTeX body and whether the delimiter makes it display maths. */
  function splitSpan(span) {
    const delimiter = span.startsWith("$$") ? "$$" : span.startsWith("\\[") ? "\\[" : span.startsWith("\\(") ? "\\(" : "$";
    const width = delimiter.length;
    return { tex: span.slice(width, span.length - width), display: DISPLAY_DELIMITERS.includes(delimiter) };
  }

  /** Every text the renderer will read for inline Markdown: headings, paragraphs, list items and table cells, in the renderer's own order. */
  function inlineTextsOf(markdown) {
    const texts = [];
    for (const b of parseBlocks(markdown)) {
      if (b.type === "table") texts.push(...b.header, ...b.rows.flat());
      else if (b.type === "list") texts.push(...b.items.map((item) => item.text));
      else texts.push(b.text);
    }
    return texts;
  }

  /** One span to { inline, para } Word equations, or { kept: reason }. Nothing here throws: a failure is a reason. */
  async function convertSpan(span, toMathml) {
    const { tex, display } = splitSpan(span);
    let mathml;
    try {
      mathml = await toMathml(tex, { display });
    } catch (e) {
      logWarn("MathJax refused a maths span; it stays text:", e && e.message);
      return { kept: MATH_KEPT.MATHJAX_ERROR };
    }
    if (typeof mathml !== "string" || MATHJAX_MERROR.test(mathml) || MATHJAX_UNDEFINED_MACRO.test(mathml)) return { kept: MATH_KEPT.MATHJAX_ERROR };
    let inline;
    let para = null;
    try {
      inline = OF.omml.fromMathml(mathml, { display: false });
      if (display) para = OF.omml.fromMathml(mathml, { display: true });
    } catch (e) {
      return { kept: MATH_KEPT.UNSUPPORTED };
    }
    if (!OF.omml.sameContent(mathml, inline) || (para !== null && !OF.omml.sameContent(mathml, para))) return { kept: MATH_KEPT.CONTENT_DIFFERS };
    return { inline, para, display };
  }

  /**
   * Convert first, render after: every different maths span the descriptions hold is converted once (the renderer is synchronous), and the answers are
   * kept in a map from the span's text. Returns null when there is nothing to convert with, so the renderer writes every span as text, as before.
   */
  async function convertMaths(markdowns, toMathml) {
    if (typeof toMathml !== "function" || !OF.omml || typeof OF.omml.fromMathml !== "function") return null;
    const spans = new Set();
    for (const markdown of markdowns) for (const text of inlineTextsOf(markdown)) for (const seg of inlineSegments(text, { mathSpans: 0 })) if (seg.math) spans.add(seg.text);
    const map = new Map();
    for (const span of spans) map.set(span, await convertSpan(span, toMathml));
    return map;
  }

  // ============================================================================
  // RENDERING ONE LONG DESCRIPTION INTO WORD PARAGRAPHS
  // ============================================================================

  /** Everything a render needs: the writer, the heading style choices, the list numbering, the converted maths (or null) and the maths counters. */
  function makeRenderer({ W, headingFor, linkStyle, numbering, mathMap = null }) {
    const stats = { mathSpans: 0, equations: 0, mathKept: NO_MATHS_COUNTS() };

    /** Run properties in the schema's order: fonts, bold, italic, colour, size, underline. */
    const rPrXml = ({ code, b, i, color, points, underline, style } = {}) => {
      const bits = [];
      if (style) bits.push(W.el("rStyle", { val: style }));
      if (code) bits.push(W.el("rFonts", { ascii: "Consolas", hAnsi: "Consolas", cs: "Consolas" }));
      if (b) bits.push(W.el("b"));
      if (i) bits.push(W.el("i"));
      if (color) bits.push(W.el("color", { val: color }));
      if (points) bits.push(W.el("sz", { val: points * HALF_POINTS }) + W.el("szCs", { val: points * HALF_POINTS }));
      if (underline) bits.push(W.el("u", { val: "single" }));
      return bits.length ? W.el("rPr", {}, bits.join("")) : "";
    };
    /** One run; a new line inside the text becomes a line break, so no line is lost. */
    const runXml = (text, props) => W.el("r", {}, rPrXml(props) + cleanXmlText(text).split("\n").map((t) => W.el("t", { "xml:space": "preserve" }, escText(t))).join(W.el("br")));
    /**
     * One maths segment: a whole Word equation when it was converted, otherwise the text the model wrote, counted by reason. `own` is true when the
     * span is the only thing in its paragraph, which is the one place a display span may be written as its own equation paragraph (m:oMathPara);
     * anywhere else a display span is written as an inline equation, so no paragraph is ever split.
     */
    const mathXml = (seg, extra, own) => {
      const hit = mathMap ? mathMap.get(seg.text) : null;
      if (hit && hit.inline) {
        stats.equations++;
        return own && hit.para ? hit.para : hit.inline;
      }
      stats.mathKept[hit ? hit.kept : MATH_KEPT.NO_CONVERTER]++;
      return runXml(seg.text, { ...extra, code: seg.code, b: seg.b, i: seg.i });
    };
    const inlineRuns = (text, base = {}, extra = {}, { allowDisplay = false } = {}) => {
      const segments = inlineSegments(text, stats, base);
      const maths = segments.filter((seg) => seg.math);
      // A display equation stands alone: it is the only maths span and everything else in the paragraph is white space.
      const own = allowDisplay && maths.length === 1 && segments.every((seg) => seg.math || !seg.text.trim());
      if (own && mathMap && mathMap.get(maths[0].text) && mathMap.get(maths[0].text).para) return mathXml(maths[0], extra, true);
      return segments.map((seg) => (seg.math ? mathXml(seg, extra, false) : runXml(seg.text, { ...extra, code: seg.code, b: seg.b, i: seg.i }))).join("");
    };

    /** A heading paragraph; the real heading style when there is one, otherwise direct formatting with an outline level. */
    const headingXml = (level, text, { pageBreak = false, bookmark = null, literal = false } = {}) => {
      const style = headingFor(level);
      const pPr = style.id
        ? W.el("pPr", {}, W.el("pStyle", { val: style.id }) + (pageBreak ? W.el("pageBreakBefore") : ""))
        : W.el("pPr", {}, W.el("keepNext") + (pageBreak ? W.el("pageBreakBefore") : "") + W.el("outlineLvl", { val: level - 1 }));
      const extra = style.id ? {} : { b: true, points: style.points };
      const runs = literal ? runXml(text, extra) : inlineRuns(text, {}, extra);
      const open = bookmark ? W.el("bookmarkStart", { id: bookmark.id, name: bookmark.name }) : "";
      const close = bookmark ? W.el("bookmarkEnd", { id: bookmark.id }) : "";
      return W.el("p", {}, pPr + open + runs + close);
    };

    const paragraphXml = (text) => W.el("p", {}, inlineRuns(text, {}, {}, { allowDisplay: true }));
    const tableXml = (block) => {
      const cols = block.header.length;
      const w = Math.floor(TABLE_WIDTH / cols);
      const border = (n) => W.el(n, { val: "single", sz: 4, space: 0, color: "auto" });
      const tblPr = W.el("tblPr", {}, W.el("tblW", { w: 0, type: "auto" }) + W.el("tblBorders", {}, ["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")));
      const grid = W.el("tblGrid", {}, Array.from({ length: cols }, () => W.el("gridCol", { w })).join(""));
      const cell = (text, header) => W.el("tc", {}, W.el("tcPr", {}, W.el("tcW", { w, type: "dxa" })) + W.el("p", {}, inlineRuns(text, header ? { b: true } : {})));
      const row = (cells, header) => W.el("tr", {}, (header ? W.el("trPr", {}, W.el("tblHeader")) : "") + Array.from({ length: cols }, (_, c) => cell(cells[c] || "", header)).join(""));
      // An empty paragraph follows, so two tables never join into one.
      return [W.el("tbl", {}, tblPr + grid + row(block.header, true) + block.rows.map((r) => row(r, false)).join("")), W.el("p")];
    };
    const listXml = (block) => {
      // One numbered list per run of numbered items at a level: a bullet, or a shallower item, ends the run below it.
      const ordered = [];
      return block.items.map((item) => {
        ordered.length = Math.min(ordered.length, item.level + 1);
        let numId;
        if (item.ordered) {
          if (!ordered[item.level]) ordered[item.level] = numbering.newOrderedList(item.level);
          numId = ordered[item.level];
        } else {
          ordered.length = Math.min(ordered.length, item.level);
          numId = numbering.bulletNum();
        }
        return W.el("p", {}, W.el("pPr", {}, W.el("numPr", {}, W.el("ilvl", { val: item.level }) + W.el("numId", { val: numId }))) + inlineRuns(item.text));
      });
    };

    /** The blocks of a description as top-level Word fragments, its headings pushed down so the shallowest is "Heading 3". */
    const render = (markdown) => {
      const blocks = parseBlocks(markdown);
      const levels = blocks.filter((b) => b.type === "heading").map((b) => b.level);
      const shift = levels.length ? FIRST_INNER_LEVEL - Math.min(...levels) : 0;
      return blocks.flatMap((b) => {
        if (b.type === "heading") return [headingXml(Math.min(HEADING_LEVELS, Math.max(FIRST_INNER_LEVEL, b.level + shift)), b.text)];
        if (b.type === "table") return tableXml(b);
        if (b.type === "list") return listXml(b);
        return [paragraphXml(b.text)];
      });
    };
    /** The text found in the image: plain paragraphs, never read as Markdown. */
    const renderPlain = (text) => cleanXmlText(text).split(/\n\s*\n/).filter((t) => t.trim()).map((t) => W.el("p", {}, runXml(t.trim())));
    const linkPara = (anchor, label) => {
      const props = linkStyle.id ? { style: linkStyle.id } : { color: LINK_COLOUR, underline: true };
      return W.el("p", {}, W.el("hyperlink", { anchor, history: 1 }, runXml(label, props)));
    };
    return { render, renderPlain, linkPara, headingXml, stats };
  }

  // ============================================================================
  // FINDING AND REMOVING AN EARLIER APPENDIX
  // ============================================================================

  const unsafe = (reason, message) => ({ ok: false, code: CODE_UNSAFE, reason, message, parts: {}, added: [] });

  /**
   * Take an earlier appendix out of the main part's text: everything from the `_ImgDescAppendix` start to its end, the old links
   * under pictures (found by their `_ImgDescLong` anchors) and the old picture bookmarks. Returns { text, removed } or an unsafe result.
   */
  function removeEarlier(xml, wp) {
    const els = scan(xml);
    const root = els[0];
    const ap = attrPrefixOf(xml, root);
    const body = els.find((e) => e.parent === root.index && e.qname === `${wp}body`);
    if (!body) return { text: xml, removed: { appendix: false, links: 0, bookmarks: 0 } };
    const named = (e) => (e.qname === `${wp}bookmarkStart` ? attrOf(xml, e, `${ap}name`) : null);
    const starts = els.filter((e) => e.qname === `${wp}bookmarkStart` && (named(e) || "").startsWith(BOOKMARK.PREFIX));
    const appendixStarts = starts.filter((e) => named(e) === BOOKMARK.APPENDIX);
    const edits = [];
    const removed = { appendix: false, links: 0, bookmarks: 0 };
    let range = null;

    if (appendixStarts.length > 1) return unsafe(UNSAFE_REASON.DUPLICATE, "The document holds more than one long descriptions section marker.");
    if (appendixStarts.length === 1) {
      const start = appendixStarts[0];
      const id = attrOf(xml, start, `${ap}id`);
      const ends = els.filter((e) => e.qname === `${wp}bookmarkEnd` && attrOf(xml, e, `${ap}id`) === id);
      if (ends.length !== 1) return unsafe(UNSAFE_REASON.ONE_END, "Only one end of the long descriptions section was found.");
      const end = ends[0];
      if (start.parent !== body.index || end.parent !== body.index) return unsafe(UNSAFE_REASON.NOT_BODY_LEVEL, "An end of the long descriptions section is not at the top level of the body.");
      if (end.openStart < start.openStart) return unsafe(UNSAFE_REASON.ORDER, "The long descriptions section ends before it starts.");
      range = { from: start.openStart, to: end.end };
      edits.push(range);
      removed.appendix = true;
    }
    const outside = (e) => !range || e.openStart < range.from || e.openStart >= range.to;

    // Old links under pictures: the whole paragraph when it holds nothing else, otherwise only the link.
    const links = els.filter((e) => e.qname === `${wp}hyperlink` && (attrOf(xml, e, `${ap}anchor`) || "").startsWith(BOOKMARK.LONG) && outside(e));
    const removedParas = new Set();
    for (const link of links) {
      const p = els[link.parent];
      if (p && p.qname === `${wp}p` && !removedParas.has(p.index)) {
        const others = childrenOf(els, p).filter((c) => c.qname !== `${wp}pPr` && c.qname !== `${wp}bookmarkStart` && c.qname !== `${wp}bookmarkEnd` && !(c.qname === `${wp}hyperlink` && (attrOf(xml, c, `${ap}anchor`) || "").startsWith(BOOKMARK.LONG)));
        if (!others.length) {
          removedParas.add(p.index);
          edits.push({ from: p.openStart, to: p.end });
          removed.links++;
          continue;
        }
      }
      if (!removedParas.has(link.parent)) {
        edits.push({ from: link.openStart, to: link.end });
        removed.links++;
      }
    }

    // Old picture bookmarks, each with its end.
    for (const start of starts.filter((s) => (named(s) || "").startsWith(BOOKMARK.PICTURE) && outside(s))) {
      const id = attrOf(xml, start, `${ap}id`);
      edits.push({ from: start.openStart, to: start.end });
      removed.bookmarks++;
      for (const end of els.filter((e) => e.qname === `${wp}bookmarkEnd` && attrOf(xml, e, `${ap}id`) === id && outside(e))) edits.push({ from: end.openStart, to: end.end });
    }
    // Drop any removal that sits inside another, then apply.
    const kept = edits.filter((a) => !edits.some((b) => b !== a && b.from <= a.from && a.to <= b.to && (b.from < a.from || a.to < b.to)));
    return { text: splice(xml, kept), removed };
  }

  // ============================================================================
  // BUILD
  // ============================================================================

  async function readText(state, reader, path) {
    const bytes = await reader.bytes(path);
    if (bytes === null) return null;
    return new state.deps.TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  }

  const withoutBom = (text) => (text.startsWith(BOM) ? text.slice(1) : text);
  const checkWellFormed = (state, text, name) => parseXml(state.deps.DOMParser, withoutBom(text), name);

  /** The nearest ancestor of `node` in the main namespace with this local name, or null. */
  function ancestor(node, local) {
    for (let n = node && node.parentNode; n; n = n.parentNode) if (n.namespaceURI === NS.W && n.localName === local) return n;
    return null;
  }

  /** A part's path from a relationship type in document.xml.rels, or null. */
  function relatedPart(relsText, type) {
    if (relsText === null) return null;
    const els = scan(relsText);
    for (const e of els.filter((x) => x.local === "Relationship")) {
      if (attrOf(relsText, e, "Type") !== type || attrOf(relsText, e, "TargetMode") === "External") continue;
      return resolvePartPath(directoryOf(MAIN_PART), attrOf(relsText, e, "Target"));
    }
    return null;
  }

  /**
   * Build the appendix. Returns { ok: true, parts, added, counts, skipped } where `parts` maps a part name to its new full text, or
   * { ok: false, code: "APPENDIX_UNSAFE", ... } with nothing changed. Throws BAD_INPUT for a package that is not a Word file.
   * @param {object} pkg      a Package from OfficeFiles.open (a .docx)
   * @param {Array<{key: string, alt?: string, title?: string, longDescription?: string, textInImage?: string, decorative?: boolean}>} entries
   * @param {{ linkFromPicture?: boolean, toMathml?: function(string, { display: boolean }): Promise<string> }} [options]  the link under each picture is on by
   *   default (ruling 9). OA-11: `toMathml(tex, { display })` returns a promise of MathML; with it, and office-omml.js loaded, each maths span becomes a whole
   *   Word equation or stays the text the model wrote, and `counts` says which (`equations`, `mathKept`). Without it the bytes are what they were before.
   */
  async function build(pkg, entries, options) {
    const state = stateOf(pkg);
    if (state.kind !== PACKAGE_KIND.DOCX) throw fail(REFUSAL.BAD_INPUT, "The long descriptions section is built for a Word file.");
    if (!Array.isArray(entries)) throw fail(REFUSAL.BAD_INPUT, "The entries must be a list.");
    const linkFromPicture = !options || options.linkFromPicture !== false;
    const reader = createReader(state);

    const listing = await OF.pictures(pkg);
    const byKey = new Map(listing.pictures.map((p, index) => [p.key, { picture: p, number: index + 1 }]));

    // The entries that get a section, in the order the pictures appear.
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

    // Read the parts the work touches, as text.
    const mainText = await readText(state, reader, MAIN_PART);
    if (mainText === null) throw fail(REFUSAL.BAD_INPUT, "The file has no main document part.");
    const mainDom = await reader.xml(MAIN_PART);
    const rootQname = mainDom.documentElement.nodeName;
    const rootPrefix = rootQname.includes(":") ? rootQname.split(":")[0] : null;
    const wp = rootPrefix ? `${rootPrefix}:` : "";
    const W = makeWriter(rootPrefix);

    const cleaned = removeEarlier(mainText, wp);
    if (cleaned.ok === false) return cleaned;
    const baseText = cleaned.text;
    const els = scan(baseText);
    const root = els[0];
    const body = els.find((e) => e.parent === root.index && e.qname === `${wp}body`);
    if (!body) throw fail(REFUSAL.BAD_INPUT, "The main part has no body.");

    // Bookmark ids: one above the highest on any bookmark start in the document.
    let maxId = -1;
    const noteMax = (text) => {
      const all = scan(text);
      const prefix = all[0].qname.includes(":") ? `${all[0].qname.split(":")[0]}:` : "";
      const ap = attrPrefixOf(text, all[0]);
      for (const e of all) if (e.qname === `${prefix}bookmarkStart`) maxId = Math.max(maxId, Number(attrOf(text, e, `${ap}id`)) || 0);
    };
    noteMax(baseText);
    for (const name of Object.keys(state.zip.files).filter((n) => BOOKMARK_PARTS.test(n) && n !== MAIN_PART)) {
      const text = await readText(state, reader, name);
      if (text !== null) noteMax(text);
    }
    let nextId = maxId + 1;
    const newId = () => nextId++;

    // Styles.
    const stylesPath = relatedPart(await readText(state, reader, MAIN_RELS_PART), REL_STYLES) || (state.zip.file("word/styles.xml") ? "word/styles.xml" : null);
    const stylesText = stylesPath ? await readText(state, reader, stylesPath) : null;
    const styles = readStyles(stylesText);
    const stylesAdded = [];
    const newStyleXml = [];
    const sw = styles.root ? makeWriter(styles.wp ? styles.wp.slice(0, -1) : null) : null;
    const headingChoices = new Map();
    const headingFor = (level) => {
      if (headingChoices.has(level)) return headingChoices.get(level);
      const points = HEADING_POINTS[Math.min(level, HEADING_POINTS.length) - 1];
      let choice;
      if (!styles.root) choice = { id: null, points };
      else {
        const name = `heading ${level}`;
        let id = styles.byName.get(name);
        if (!id) {
          id = `Heading${level}`;
          for (let n = 1; styles.ids.has(id); n++) id = `ImgDescHeading${level}${n > 1 ? `-${n}` : ""}`;
          styles.ids.add(id);
          styles.byName.set(name, id);
          const pPr = sw.el("pPr", {}, sw.el("keepNext") + sw.el("spacing", { before: 240, after: 120 }) + sw.el("outlineLvl", { val: level - 1 }));
          const rPr = sw.el("rPr", {}, sw.el("b") + sw.el("sz", { val: points * HALF_POINTS }) + sw.el("szCs", { val: points * HALF_POINTS }));
          newStyleXml.push(
            sw.top(sw.el("style", { type: "paragraph", styleId: id }, sw.el("name", { val: name }) + (styles.defaultParagraph ? sw.el("basedOn", { val: styles.defaultParagraph }) + sw.el("next", { val: styles.defaultParagraph }) : "") + sw.el("uiPriority", { val: 9 }) + sw.el("qFormat") + pPr + rPr))
          );
          stylesAdded.push(name);
        }
        choice = { id, points };
      }
      headingChoices.set(level, choice);
      return choice;
    };
    const linkStyle = { id: styles.hyperlink };

    // Lists: definitions are made only when a description holds a list.
    const relsText = await readText(state, reader, MAIN_RELS_PART);
    const numberingPath = relatedPart(relsText, REL_NUMBERING) || (state.zip.file(NUMBERING_PART) ? NUMBERING_PART : null);
    const numberingOriginal = numberingPath ? await readText(state, reader, numberingPath) : null;
    // OA-4e: our own earlier definitions are taken out first, so the ids below are the ones the last save used and nothing piles up.
    const numberingText = numberingOriginal === null ? null : removeOwnLists(numberingOriginal);
    const num = readNumbering(numberingText);
    const NW = makeWriter(num.exists ? num.rootPrefix : "w");
    let nextAbstract = num.maxAbstract + 1;
    let nextNum = num.maxNum + 1;
    const abstractXml = [];
    const numXml = [];
    let orderedAbstract = null;
    let bulletNumId = null;
    const numbering = {
      bulletNum() {
        if (bulletNumId === null) {
          const abstractId = nextAbstract++;
          abstractXml.push(NW.top(abstractNumXml(NW, abstractId, false)));
          bulletNumId = nextNum++;
          numXml.push(NW.top(NW.el("num", { numId: bulletNumId }, NW.el("abstractNumId", { val: abstractId }))));
        }
        return bulletNumId;
      },
      newOrderedList(level) {
        if (orderedAbstract === null) {
          orderedAbstract = nextAbstract++;
          abstractXml.push(NW.top(abstractNumXml(NW, orderedAbstract, true)));
        }
        const id = nextNum++;
        numXml.push(NW.top(NW.el("num", { numId: id }, NW.el("abstractNumId", { val: orderedAbstract }) + NW.el("lvlOverride", { ilvl: level }, NW.el("startOverride", { val: 1 })))));
        return id;
      },
    };

    // OA-11: with a toMathml function (and office-omml.js) every different maths span is converted first; without, the map is null and every span stays text.
    const mathMap = await convertMaths(wanted.map((w) => w.long.text), options && options.toMathml);
    const R = makeRenderer({ W, headingFor, linkStyle, numbering, mathMap });

    // Where each wanted picture sits in the main part: its paragraph, and whether it can take a bookmark and a link.
    const located = new Map();
    const mainPictures = wanted.filter((w) => w.picture.part === MAIN_PART);
    if (mainPictures.length) {
      const baseDom = checkWellFormed(state, baseText, MAIN_PART);
      const found = await OF.locators.word(state, reader, MAIN_PART, baseDom);
      const allParas = descendants(baseDom, NS.W, "p");
      const textParas = els.filter((e) => e.qname === `${wp}p`);
      if (allParas.length !== textParas.length) throw fail(REFUSAL.NOT_WELL_FORMED, "The paragraphs of the main part could not be matched to its text.");
      for (const w of mainPictures) {
        const loc = found.find((f) => f.key === w.picture.key);
        const dom = loc && ancestor(loc.elements.read, "p");
        if (!dom) continue;
        const k = allParas.indexOf(dom);
        if (k < 0 || textParas[k].selfClosing) continue;
        located.set(w.picture.key, { p: textParas[k], inTextBox: !!ancestor(loc.elements.read, "txbxContent") });
      }
    }

    // Build the appendix and the edits to the picture paragraphs.
    const edits = [];
    const counts = { entries: 0, pictureBookmarks: 0, linksUnderPictures: 0, backLinks: 0, mathEntries: 0, mathSpans: 0 };
    let sawNotice = false;
    const appendixId = newId();
    const pieces = [W.el("bookmarkStart", { id: appendixId, name: BOOKMARK.APPENDIX }), R.headingXml(TOP_LEVEL, TEXT.TOP_HEADING, { pageBreak: true, literal: true })];

    const kids = childrenOf(els, body);
    // OA-6h: one name per entry, numbered where two would be alike, taken by the heading, the link under the picture and (in write()) the pointer.
    const names = entryNames(wanted.map((w) => ({ title: w.e.title !== undefined ? w.e.title : w.picture.title, alt: w.e.alt !== undefined ? w.e.alt : w.picture.alt, number: w.number })));
    for (const [index, w] of wanted.entries()) {
      const name = names[index];
      const longName = `${BOOKMARK.LONG}${w.number}`;
      const picName = `${BOOKMARK.PICTURE}${w.number}`;
      const where = located.get(w.picture.key);
      const canLink = !!where && !where.inTextBox;
      const before = R.stats.mathSpans;

      // The entry heading is written literally (a title is not Markdown), with its bookmark round the text.
      pieces.push(R.headingXml(ENTRY_LEVEL, `${TEXT.ENTRY_PREFIX}${name}`, { literal: true, bookmark: { id: newId(), name: longName } }));
      pieces.push(...R.render(w.long.text));
      if (w.long.had) sawNotice = true;
      const inImage = typeof w.e.textInImage === "string" ? w.e.textInImage.trim() : "";
      if (inImage && inImage !== NO_TEXT_SENTINEL) pieces.push(R.headingXml(FIRST_INNER_LEVEL, TEXT.TEXT_IN_IMAGE, { literal: true }), ...R.renderPlain(inImage));
      if (canLink) pieces.push(R.linkPara(picName, TEXT.BACK_LINK));
      counts.entries++;
      if (canLink) counts.backLinks++;
      if (R.stats.mathSpans > before) counts.mathEntries++;

      if (canLink) {
        const { p } = where;
        const pPr = childrenOf(els, p).find((c) => c.qname === `${wp}pPr`);
        const pictureId = newId();
        edits.push({ pos: pPr ? pPr.end : p.openEnd, text: W.top(W.el("bookmarkStart", { id: pictureId, name: picName })) });
        edits.push({ pos: p.closeStart, text: W.top(W.el("bookmarkEnd", { id: pictureId })) });
        counts.pictureBookmarks++;
        if (linkFromPicture) {
          edits.push({ pos: p.end, text: W.top(R.linkPara(longName, `${TEXT.LINK_PREFIX}${name}`)) });
          counts.linksUnderPictures++;
        }
      }
    }
    counts.mathSpans = R.stats.mathSpans;
    // OA-11: equations written plus the spans kept as text (by reason) always add up to mathSpans.
    counts.equations = R.stats.equations;
    counts.mathKept = R.stats.mathKept;

    if (!wanted.length) {
      // Nothing to write: an earlier appendix, if any, has been taken out and none is built.
      logInfo("no entries: the earlier appendix, if any, is removed and none is built");
    } else {
      if (sawNotice) pieces.push(W.el("p", {}, W.el("r", {}, W.el("t", { "xml:space": "preserve" }, escText(AI_NOTICE)))));
      pieces.push(W.el("bookmarkEnd", { id: appendixId }));
      const last = kids[kids.length - 1];
      const tail = last && last.qname === `${wp}sectPr` && /^\s*$/.test(baseText.slice(last.end, body.closeStart));
      edits.push({ pos: tail ? last.openStart : body.closeStart, text: pieces.map((x) => W.top(x)).join("") });
    }

    // The new text of every part the work changes.
    const parts = {};
    const added = [];
    const mainOut = splice(baseText, edits);
    if (mainOut !== mainText) parts[MAIN_PART] = mainOut;

    if (newStyleXml.length) parts[stylesPath] = splice(stylesText, [{ pos: styles.root.closeStart, text: newStyleXml.join("") }]);
    if (!abstractXml.length && numberingText !== numberingOriginal) parts[numberingPath] = numberingText;
    if (abstractXml.length) {
      if (num.exists) {
        const abstractAt = num.abstractAt;
        const numAt = num.numAt;
        const edit = abstractAt === numAt ? [{ pos: abstractAt, text: abstractXml.join("") + numXml.join("") }] : [{ pos: abstractAt, text: abstractXml.join("") }, { pos: numAt, text: numXml.join("") }];
        const numberingOut = splice(numberingText, edit);
        // Our earlier definitions came out and the same ones went back: the part is as it was, so it is not returned (as P38 does for the main part).
        if (numberingOut !== numberingOriginal) parts[numberingPath] = numberingOut;
      } else {
        parts[NUMBERING_PART] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering xmlns:w="${NS.W}">${abstractXml.join("")}${numXml.join("")}</w:numbering>`;
        added.push(NUMBERING_PART);
        const ct = await readText(state, reader, CONTENT_TYPES_PART);
        parts[CONTENT_TYPES_PART] = OF.parts.addContentTypeOverride(ct, `/${NUMBERING_PART}`, NUMBERING_CONTENT_TYPE);
        const rel = OF.parts.addRelationship(relsText, { type: REL_NUMBERING, target: "numbering.xml" });
        parts[MAIN_RELS_PART] = rel.xml;
      }
    }
    for (const [name, text] of Object.entries(parts)) checkWellFormed(state, text, name);

    counts.stylesAdded = stylesAdded;
    counts.numberingAdded = added.includes(NUMBERING_PART);
    counts.numberingChanged = abstractXml.length > 0;
    counts.removed = cleaned.removed;
    counts.firstBookmarkId = maxId + 1;
    counts.lastBookmarkId = nextId - 1;
    logInfo(`appendix: ${counts.entries} entries, ${counts.linksUnderPictures} links, parts ${Object.keys(parts).join(", ")}`);
    return { ok: true, parts, added, counts, skipped };
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  if (OF.appendixDocx) {
    logWarn("OfficeFiles.appendixDocx is already published; keeping the first one");
  } else {
    OF.appendixDocx = Object.freeze({
      build, pointerSentence, entryName, entryNames, stripAiNotice, stripPointer, parseBlocks, inlineSegments, scan, splice, LIST_NAME, AI_NOTICE, NO_TEXT_SENTINEL, BOOKMARK, TEXT, CODE_UNSAFE, UNSAFE_REASON,
    });
  }
})();
