/**
 * Office files - write (OA-4a)
 *
 * OfficeFiles.setAlt(pkg, key, text) and OfficeFiles.setDecorative(pkg, key, on) QUEUE an edit to one Word picture. Nothing changes
 * until OfficeFiles.write(pkg, { date? }), which returns { bytes, written, skipped }: a NEW file. The original bytes are never changed.
 * Word and PowerPoint (OA-5a): a deck's description and decorative mark go on the picture's own p:cNvPr, by the same six steps.
 * A part that declares an encoding other than UTF-8 is refused (NOT_WRITABLE, reason "encoding") before anything is written.
 *
 * write() applies the six steps of design section 3, in order: (1) re-read each touched part from a fresh copy of the original bytes;
 * (2) scan its raw text with a scanner that tracks nesting and check it finds the same elements, in the same order, as the DOM parse
 * (COUNT_MISMATCH refuses the whole file); (3) check each picture's fingerprint (a mismatch SKIPS that picture and names it);
 * (4) splice the new text into the raw string, so nothing is re-serialised and namespaces and self-closing tags stay as they were;
 * (5) parse every touched part again (a part that is not well-formed refuses the whole file); (6) open the new bytes, list the
 * pictures and check every written value is there and every other picture is unchanged (READ_BACK_FAILED refuses the whole file).
 *
 * Each untouched zip entry is asked for the compression method it already has, so its stored bytes are copied as they were. That reads
 * two JSZip internals, entry._data.compression.magic and entry.options.compression; a proof row pins both.
 *
 * OfficeFiles.parts holds three pure helpers: addContentTypeOverride, addRelationship and resolveTarget (called by the Word appendix,
 * the reload record and, from OA-5b, the PowerPoint appendix; their behaviour and return values are fixed).
 *
 * OA-4e: write(pkg, { date, appendix, registry }) can also rebuild the Word long descriptions section (office-appendix-docx.js) and
 * write the reload record (office-registry.js) into the SAME file, in one text in sequence: picture edits, then the appendix built
 * from the zip that holds them, then the record built from the zip that holds the appendix, then one generate and one widened
 * read-back. Both options are off unless named, and a write without them gives the bytes it always gave. Both modules are looked
 * up at call time, so this file does not need them loaded to write alt text alone.
 *
 * Requires office-package.js and office-pictures.js to be loaded first. Lifted from session-restorer-docx-alt.js:89-93, :411-437
 * (the decorative mark and setting one attribute on one tag, changed to match by namespace and to remove the mark) and
 * word-forms-write.js:341-375 (the nesting-aware scan and count check, generalised to every element).
 *
 * @version 1.0.0 (OA-4a)
 * @date 6 December 2026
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
      console.error(`[OfficeFilesWrite ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[OfficeFilesWrite WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[OfficeFilesWrite INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[OfficeFilesWrite DEBUG] ${message}`, ...args);
  }

  const OF = window.OfficeFiles;
  if (!OF || !OF.internals || !OF.locators) {
    logError("office-package.js and office-pictures.js must be loaded before office-write.js");
    return;
  }
  const { NS, REFUSAL, PACKAGE_KIND, fail, stateOf, createReader, resolvePartPath, directoryOf, parseXml, descendants, children, attr, attrNS, isOff, toArray } =
    OF.internals;

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  /** Why a picture was left as it was. The codes are the refusal table's own, so a consumer names them once. */
  const SKIP = Object.freeze({
    PICTURE_NOT_FOUND: REFUSAL.PICTURE_NOT_FOUND,
    PICTURE_CHANGED: REFUSAL.PICTURE_CHANGED,
    NOT_WRITABLE: REFUSAL.NOT_WRITABLE,
  });

  /**
   * Why a NOT_WRITABLE refusal happened (error.reason). POWERPOINT is kept as a published name though nothing throws it since OA-5a
   * (other parcels read the published names). ENCODING: a part that must change declares an encoding other than UTF-8 (OA-5a).
   */
  const NOT_WRITABLE_REASON = Object.freeze({ POWERPOINT: "powerpoint", ENCODING: "encoding" });

  /** Which picture locator reads which kind of package (published by office-pictures.js). */
  const LOCATOR_BY_KIND = Object.freeze({ [PACKAGE_KIND.DOCX]: "word", [PACKAGE_KIND.PPTX]: "pptx" });

  /** The encoding named in an XML declaration at the very start of a part, or null when there is none. */
  const XML_DECLARED_ENCODING = /^﻿?\s*<\?xml[^?]*?\sencoding\s*=\s*["']([^"']*)["']/i;
  const UTF8_NAME = /^utf-?8$/i;

  /** Word's "Mark as decorative": an extension inside the picture's own properties element (READ session-restorer-docx-alt.js:89-93). */
  const DECORATIVE_URI = "{C183D7F6-B498-43B3-948B-1728B52AA6E4}";
  const DECORATIVE_PREFIX = "adec";
  const DECORATIVE_ON = "1";
  /** Prefixes tried, in order, when the DrawingML namespace has no prefix in scope at the element being given an extension list. */
  const DRAWINGML_PREFIX_CANDIDATES = Object.freeze(["a", "dml", "dml1", "dml2", "dml3", "dml4"]);

  /** The two compression methods a zip entry here can have, by the two-byte magic JSZip keeps on every loaded entry. */
  const COMPRESSION_BY_MAGIC = Object.freeze({ "\u0000\u0000": "STORE", "\u0008\u0000": "DEFLATE" });
  const DEFAULT_COMPRESSION = "DEFLATE";

  /** The fields of a listed picture that a write is allowed to change; step 6 compares every other field. */
  const CHANGEABLE_FIELDS = Object.freeze(["descr", "alt", "decorative"]);
  /** OA-4e: the Word main part (the appendix and its markers live there), and the reasons a join option is refused. */
  const WORD_MAIN = "word/document.xml";
  const JOIN_REASON = Object.freeze({ DECK_APPENDIX: "deck-appendix-not-joined", REGISTRY_PICTURE: "registry-picture-not-found" });
  const ISO_MILLIS_TAIL = /\.\d{3}Z$/;
  /** OA-25a: where a deck's long descriptions go (the values the PowerPoint module publishes as PLACE). */
  const APPENDIX_PLACE = Object.freeze({ SLIDES: "slides", DOCUMENT: "document", NOTES: "notes" });

  const UTF8_BOM = Object.freeze([0xef, 0xbb, 0xbf]);
  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const RELATIONSHIP_ID_PATTERN = /^rId(\d+)$/;
  const RELATIONSHIP_ID_PREFIX = "rId";
  const SELF_CLOSE_TAIL = /\s*\/>$/;

  // ============================================================================
  // TEXT: ESCAPING, ILLEGAL CHARACTERS, UTF-8
  // ============================================================================

  const ATTRIBUTE_ESCAPES = Object.freeze({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "\n": "&#10;", "\r": "&#13;", "\t": "&#9;" });

  /** An attribute value for double quotes. New lines and tabs are written as references, or the parse would turn them into spaces. */
  const escapeAttribute = (value) => value.replace(/[&<>"\n\r\t]/g, (c) => ATTRIBUTE_ESCAPES[c]);

  /** True when XML 1.0 cannot carry the text: a control character, U+FFFE or U+FFFF, or half of a surrogate pair. */
  function hasIllegalXmlCharacter(text) {
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) return true;
      if (c === 0xfffe || c === 0xffff) return true;
      if (c >= 0xd800 && c <= 0xdbff) {
        const next = text.charCodeAt(i + 1);
        if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
        i++;
      } else if (c >= 0xdc00 && c <= 0xdfff) return true;
    }
    return false;
  }

  /** UTF-8 for a whole string in one piece, so no astral pair can be split (the reason scorm-builder/util/zip-helpers.js does the same). */
  function encodeUtf8(text) {
    const out = new Uint8Array(text.length * 3);
    let n = 0;
    for (let i = 0; i < text.length; i++) {
      let c = text.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          c = 0x10000 + ((c - 0xd800) << 10) + (next - 0xdc00);
          i++;
        }
      }
      if (c < 0x80) out[n++] = c;
      else if (c < 0x800) {
        out[n++] = 0xc0 | (c >> 6);
        out[n++] = 0x80 | (c & 0x3f);
      } else if (c < 0x10000) {
        out[n++] = 0xe0 | (c >> 12);
        out[n++] = 0x80 | ((c >> 6) & 0x3f);
        out[n++] = 0x80 | (c & 0x3f);
      } else {
        out[n++] = 0xf0 | (c >> 18);
        out[n++] = 0x80 | ((c >> 12) & 0x3f);
        out[n++] = 0x80 | ((c >> 6) & 0x3f);
        out[n++] = 0x80 | (c & 0x3f);
      }
    }
    return out.slice(0, n);
  }

  // ============================================================================
  // THE SCAN: every element of the raw text, with nesting (design section 3, step 2)
  // ============================================================================

  const mismatch = (message) => fail(REFUSAL.COUNT_MISMATCH, message);

  /** The index just past the end of a start tag that begins at `from`, skipping quoted attribute values (a value may hold ">"). */
  function endOfStartTag(text, from) {
    let i = from;
    while (i < text.length) {
      const c = text[i];
      if (c === '"' || c === "'") {
        const close = text.indexOf(c, i + 1);
        if (close < 0) throw mismatch("An attribute value is never closed.");
        i = close + 1;
      } else if (c === ">") return i + 1;
      else i++;
    }
    throw mismatch("A start tag is never closed.");
  }

  /**
   * Every element in the text, in the order it opens, each { qname, openStart, openEnd, selfClosing, closeStart, end }. Comments,
   * CDATA and processing instructions are skipped whole, so markup inside them is never counted. A part with anything the scan
   * cannot place (a stray close tag, an unclosed element) throws COUNT_MISMATCH.
   */
  function scanElements(text) {
    const spans = [];
    const open = [];
    let at = 0;
    for (;;) {
      const lt = text.indexOf("<", at);
      if (lt < 0) break;
      if (text.startsWith("<!--", lt)) {
        const end = text.indexOf("-->", lt + 4);
        if (end < 0) throw mismatch("A comment is never closed.");
        at = end + 3;
      } else if (text.startsWith("<![CDATA[", lt)) {
        const end = text.indexOf("]]>", lt + 9);
        if (end < 0) throw mismatch("A CDATA section is never closed.");
        at = end + 3;
      } else if (text.startsWith("<?", lt)) {
        const end = text.indexOf("?>", lt + 2);
        if (end < 0) throw mismatch("A processing instruction is never closed.");
        at = end + 2;
      } else if (text.startsWith("<!", lt)) {
        throw mismatch("A declaration the scan does not place.");
      } else if (text.startsWith("</", lt)) {
        const gt = text.indexOf(">", lt);
        if (gt < 0) throw mismatch("A close tag is never closed.");
        const index = open.pop();
        if (index === undefined || spans[index].qname !== text.slice(lt + 2, gt).trim()) throw mismatch("A close tag matches no open element.");
        spans[index].closeStart = lt;
        spans[index].end = gt + 1;
        at = gt + 1;
      } else {
        const openEnd = endOfStartTag(text, lt + 1);
        const nameEnd = text.slice(lt + 1, openEnd).search(/[\s/>]/);
        const selfClosing = text[openEnd - 2] === "/";
        spans.push({ qname: text.slice(lt + 1, lt + 1 + nameEnd), openStart: lt, openEnd, selfClosing, closeStart: selfClosing ? -1 : null, end: selfClosing ? openEnd : -1 });
        if (!selfClosing) open.push(spans.length - 1);
        at = openEnd;
      }
    }
    if (open.length) throw mismatch("An element is never closed.");
    return spans;
  }

  /** Every element of a parsed part, in document order (the order the scan finds them). Walks with a stack, so depth is no limit. */
  function domElements(dom) {
    const out = [];
    const stack = [dom.documentElement];
    while (stack.length) {
      const el = stack.pop();
      out.push(el);
      const kids = el.childNodes;
      for (let i = kids.length - 1; i >= 0; i--) {
        const kid = kids.item ? kids.item(i) : kids[i];
        if (kid.nodeType === 1) stack.push(kid);
      }
    }
    return out;
  }

  /** The scan and the DOM must agree on how many elements there are and what each is called, or the part is not written at all. */
  function scanAgainstDom(part, text, dom) {
    const spans = scanElements(text);
    const elements = domElements(dom);
    if (spans.length !== elements.length) throw mismatch(`${part}: the scan finds ${spans.length} elements and the parse finds ${elements.length}.`);
    for (let i = 0; i < spans.length; i++) {
      if (spans[i].qname !== elements[i].nodeName) throw mismatch(`${part}: element ${i} is ${spans[i].qname} in the text and ${elements[i].nodeName} in the parse.`);
    }
    return { spans, elements, indexOf: new Map(elements.map((el, i) => [el, i])) };
  }

  // ============================================================================
  // SPLICING ONE TAG
  // ============================================================================

  /** The attributes of one start tag, each { name, valueStart, valueEnd } (the value's quotes included), and where a new one goes. */
  function readAttributes(tag) {
    const attributes = [];
    let i = tag.search(/[\s/>]/);
    let insertAt = i;
    while (i < tag.length) {
      while (i < tag.length && /\s/.test(tag[i])) i++;
      if (tag[i] === ">" || tag[i] === "/") break;
      const nameStart = i;
      while (i < tag.length && !/[\s=/>]/.test(tag[i])) i++;
      const name = tag.slice(nameStart, i);
      while (i < tag.length && /\s/.test(tag[i])) i++;
      if (tag[i] !== "=") break;
      i++;
      while (i < tag.length && /\s/.test(tag[i])) i++;
      const quote = tag[i];
      const close = tag.indexOf(quote, i + 1);
      attributes.push({ name, valueStart: i, valueEnd: close + 1 });
      i = close + 1;
      insertAt = i;
    }
    return { attributes, insertAt };
  }

  const hasAttribute = (tag, name) => readAttributes(tag).attributes.some((a) => a.name === name);

  /** Set or add one attribute on one start tag, leaving everything else in the tag exactly as it was. */
  function setAttribute(tag, name, value) {
    const { attributes, insertAt } = readAttributes(tag);
    const existing = attributes.find((a) => a.name === name);
    const quoted = `"${escapeAttribute(value)}"`;
    if (existing) return tag.slice(0, existing.valueStart) + quoted + tag.slice(existing.valueEnd);
    return `${tag.slice(0, insertAt)} ${name}=${quoted}${tag.slice(insertAt)}`;
  }

  const prefixOf = (qname) => (qname.includes(":") ? qname.slice(0, qname.indexOf(":") + 1) : "");

  /** The prefix the DrawingML namespace has at this element: a string, "" for the default namespace, or null when it has none. */
  function drawingmlPrefixAt(el) {
    const found = typeof el.lookupPrefix === "function" ? el.lookupPrefix(NS.A) : null;
    return found === undefined ? null : found;
  }

  /** Markup for the decorative extension list. `declare` names a prefix to declare on the list itself. */
  function decorativeList(prefix, declare) {
    const p = prefix ? `${prefix}:` : "";
    const decl = declare ? ` xmlns:${declare}="${NS.A}"` : "";
    return `<${p}extLst${decl}>${decorativeExtension(p)}</${p}extLst>`;
  }
  const decorativeExtension = (p) =>
    `<${p}ext uri="${DECORATIVE_URI}"><${DECORATIVE_PREFIX}:decorative xmlns:${DECORATIVE_PREFIX}="${NS.DECORATIVE}" val="${DECORATIVE_ON}"/></${p}ext>`;

  /**
   * The changes that bring one properties element (wp:docPr or pic:cNvPr) to `want` = { descr?, mark? }, as splices
   * { start, end, text } into the raw text. `descr` undefined leaves the description alone. `mark` true adds the decorative
   * extension (or turns a switched-off one on), false removes it, undefined leaves it. Other extensions stay.
   */
  function propsEdits(text, scan, el, want) {
    const spanOf = (node) => {
      const index = scan.indexOf.get(node);
      if (index === undefined) throw mismatch("An element to change is not in the scan.");
      return scan.spans[index];
    };
    const span = spanOf(el);
    const edits = [];
    let openTag = text.slice(span.openStart, span.openEnd);
    // Writing an empty description onto an element that has none adds nothing.
    if (want.descr !== undefined && (want.descr !== "" || hasAttribute(openTag, "descr"))) openTag = setAttribute(openTag, "descr", want.descr);
    let inside = ""; // new markup that goes at the end of this element's children

    const marks = descendants(el, NS.DECORATIVE, "decorative");
    if (want.mark === true) {
      if (marks.length === 0) {
        const list = children(el, NS.A, "extLst")[0];
        if (list) {
          const listSpan = spanOf(list);
          const p = prefixOf(listSpan.qname);
          if (listSpan.selfClosing) {
            const listOpen = text.slice(listSpan.openStart, listSpan.openEnd).replace(SELF_CLOSE_TAIL, ">");
            edits.push({ start: listSpan.openStart, end: listSpan.openEnd, text: `${listOpen}${decorativeExtension(p)}</${listSpan.qname}>` });
          } else edits.push({ start: listSpan.closeStart, end: listSpan.closeStart, text: decorativeExtension(p) });
        } else {
          const bound = drawingmlPrefixAt(el);
          if (bound === null) {
            const free = DRAWINGML_PREFIX_CANDIDATES.find((c) => !el.lookupNamespaceURI(c));
            inside = decorativeList(free, free);
          } else inside = decorativeList(bound, null);
        }
      } else if (!marks.some((m) => !isOff(attr(m, "val")))) {
        // Every mark here is switched off: turn the first one on.
        const first = spanOf(marks[0]);
        edits.push({ start: first.openStart, end: first.openEnd, text: setAttribute(text.slice(first.openStart, first.openEnd), "val", DECORATIVE_ON) });
      }
    } else if (want.mark === false) {
      const removed = new Set();
      for (const mark of marks) {
        let target = mark;
        const parent = mark.parentNode;
        const onlyChild = (node) => toArray(node.childNodes).filter((c) => c.nodeType === 1).length === 1;
        if (parent && parent.namespaceURI === NS.A && parent.localName === "ext" && onlyChild(parent)) {
          target = parent;
          const list = parent.parentNode;
          if (list && list.namespaceURI === NS.A && list.localName === "extLst" && onlyChild(list)) target = list;
        }
        const t = spanOf(target);
        if (removed.has(t.openStart)) continue;
        removed.add(t.openStart);
        edits.push({ start: t.openStart, end: t.end, text: "" });
      }
    }

    if (inside) {
      if (span.selfClosing) {
        // <x a="1"/> becomes <x a="1"><list/></x>, in one splice.
        edits.push({ start: span.openStart, end: span.openEnd, text: `${openTag.replace(SELF_CLOSE_TAIL, ">")}${inside}</${span.qname}>` });
        return edits;
      }
      edits.push({ start: span.closeStart, end: span.closeStart, text: inside });
    }
    if (openTag !== text.slice(span.openStart, span.openEnd)) edits.push({ start: span.openStart, end: span.openEnd, text: openTag });
    return edits;
  }

  /** The text with every splice applied, built in one pass from the front. */
  function applyEdits(text, edits) {
    const ordered = edits.slice().sort((a, b) => a.start - b.start || a.end - b.end);
    const pieces = [];
    let at = 0;
    for (const e of ordered) {
      pieces.push(text.slice(at, e.start), e.text);
      at = e.end;
    }
    pieces.push(text.slice(at));
    return pieces.join("");
  }

  // ============================================================================
  // THE QUEUE
  // ============================================================================

  const QUEUES = new WeakMap();

  /** The queued edits of one package: key to { alt?: string, decorative?: boolean }. */
  function queueOf(state) {
    if (!QUEUES.has(state)) QUEUES.set(state, new Map());
    return QUEUES.get(state);
  }

  function checkKey(pkg, key) {
    const state = stateOf(pkg);
    if (!state.fingerprints || !state.fingerprints.has(key)) throw fail(REFUSAL.PICTURE_NOT_FOUND, `No listed picture ${key}. List the pictures first.`);
    return state;
  }

  /**
   * Queue the alt text for one picture. The text is written as given: the pointer sentence is the caller's (design section 4).
   * A non-empty text also cancels a queued "decorative", and writing it removes the decorative mark the picture has.
   */
  function setAlt(pkg, key, text) {
    const state = checkKey(pkg, key);
    if (typeof text !== "string") throw fail(REFUSAL.BAD_INPUT, "Alt text must be a string.");
    if (hasIllegalXmlCharacter(text)) throw fail(REFUSAL.ILLEGAL_TEXT, "The text holds a character that XML cannot carry.");
    const entry = { ...(queueOf(state).get(key) || {}), alt: text };
    if (text !== "") entry.decorative = false;
    queueOf(state).set(key, entry);
  }

  /**
   * Queue "decorative" on or off. On empties the description when the file is written; off removes the mark and leaves the
   * description as the file (or an earlier setAlt) has it, so on then off changes nothing.
   */
  function setDecorative(pkg, key, on) {
    const state = checkKey(pkg, key);
    if (typeof on !== "boolean") throw fail(REFUSAL.BAD_INPUT, "Decorative must be true or false.");
    queueOf(state).set(key, { ...(queueOf(state).get(key) || {}), decorative: on });
  }

  // ============================================================================
  // WRITE
  // ============================================================================

  const sameFingerprint = (a, b) => a.shapeId === b.shapeId && a.name === b.name && a.mediaPart === b.mediaPart;
  const isDate = (v) => Object.prototype.toString.call(v) === "[object Date]";

  /** What one queued entry asks for: the description (undefined = leave) and the mark (undefined = leave). */
  const targetOf = (entry) => ({ descr: entry.decorative === true ? "" : entry.alt, mark: entry.decorative });

  /**
   * A part is read as UTF-8 and written as UTF-8, so a part that declares anything else (or starts with a UTF-16 mark) would be
   * re-encoded under a declaration that is then false (a UTF-16 part cannot reach here: it does not parse at open). Refused before anything is written, for the whole file (OA-5a). Only a part that
   * has to change is looked at: an untouched part is copied as its own bytes.
   */
  function refuseOtherEncoding(part, text) {
    const declared = XML_DECLARED_ENCODING.exec(text);
    if (!declared || UTF8_NAME.test(declared[1].trim())) return;
    throw fail(REFUSAL.NOT_WRITABLE, `${part} is not UTF-8 (${declared[1]}), so it cannot be changed safely.`, { reason: NOT_WRITABLE_REASON.ENCODING });
  }

  /** Step 1 to 4 for one part: the new text, the keys written, the keys skipped, and what step 6 must find. */
  async function editPart(freshState, part, entries, stored) {
    const reader = createReader(freshState);
    const raw = await reader.bytes(part);
    if (raw === null) return { skipped: entries.map(([key]) => ({ key, code: SKIP.PICTURE_NOT_FOUND })), written: [], expectations: [] };

    const hasBom = UTF8_BOM.every((b, i) => raw[i] === b);
    const text = new freshState.deps.TextDecoder("utf-8").decode(raw);
    refuseOtherEncoding(part, text);
    const dom = parseXml(freshState.deps.DOMParser, text, part);
    const scan = scanAgainstDom(part, text, dom);
    const live = new Map((await OF.locators[LOCATOR_BY_KIND[freshState.kind]](freshState, reader, part, dom)).map((l) => [l.key, l]));

    const edits = [];
    const written = [];
    const skipped = [];
    const expectations = [];
    for (const [key, entry] of entries) {
      const found = live.get(key);
      if (!found) {
        skipped.push({ key, code: SKIP.PICTURE_NOT_FOUND });
        continue;
      }
      if (!sameFingerprint(stored.get(key), found.fingerprint)) {
        skipped.push({ key, code: SKIP.PICTURE_CHANGED });
        continue;
      }
      const { read, outer, inner } = found.elements;
      if (!read) {
        skipped.push({ key, code: SKIP.NOT_WRITABLE });
        continue;
      }
      const want = targetOf(entry);
      edits.push(...propsEdits(text, scan, read, want));
      // A drawing with exactly one picture has both properties elements, and both carry the description (as MathPix does).
      const both = !!outer && !!inner;
      if (both && want.descr !== undefined) edits.push(...propsEdits(text, scan, inner, { descr: want.descr }));
      written.push(key);
      expectations.push({
        key,
        descr: want.descr !== undefined ? want.descr : found.descr,
        decorative: want.mark !== undefined ? want.mark : found.decorative,
        both: both && want.descr !== undefined,
      });
    }
    if (!edits.length) return { skipped, written, expectations, part };

    const spliced = applyEdits(text, edits);
    const body = encodeUtf8(spliced);
    // Step 5: the part must parse again, or the whole write is refused.
    parseXml(freshState.deps.DOMParser, spliced, part);
    const bytes = hasBom ? Uint8Array.from([...UTF8_BOM, ...body]) : body;
    return { skipped, written, expectations, part, bytes };
  }

  /** The compression name an existing entry already has, or null when it cannot be read. */
  function compressionOf(entry) {
    const magic = entry && entry._data && entry._data.compression && entry._data.compression.magic;
    return COMPRESSION_BY_MAGIC[magic] || null;
  }

  /** Step 6: open the new bytes and check every written value is there and every other picture is unchanged. */
  async function readBack(state, bytes, before, results, join) {
    let after;
    let afterPkg;
    try {
      afterPkg = await OF.open(bytes, { deps: state.deps, caps: state.caps });
      after = await OF.pictures(afterPkg);
    } catch (e) {
      throw fail(REFUSAL.READ_BACK_FAILED, "The new file could not be read back.", { cause: e && e.code });
    }
    const problems = [];
    if (after.pictures.length !== before.pictures.length) problems.push(`${after.pictures.length} pictures, not ${before.pictures.length}`);
    const expected = new Map(results.flatMap((r) => r.expectations).map((x) => [x.key, x]));
    const wasByKey = new Map(before.pictures.map((p) => [p.key, p]));
    for (const p of after.pictures) {
      const was = wasByKey.get(p.key);
      if (!was) {
        problems.push(`${p.key} is new`);
        continue;
      }
      const want = expected.get(p.key);
      const left = { ...was };
      if (want) {
        if (p.descr !== want.descr) problems.push(`${p.key} description`);
        if (p.decorative !== want.decorative) problems.push(`${p.key} decorative`);
        for (const field of CHANGEABLE_FIELDS) {
          delete left[field];
          delete p[field];
        }
      }
      if (JSON.stringify(left) !== JSON.stringify(p)) problems.push(`${p.key} changed beyond what was asked`);
    }
    if (JSON.stringify(after.others) !== JSON.stringify(before.others) || JSON.stringify(after.counts) !== JSON.stringify(before.counts)) problems.push("the other items changed");
    // The inner properties element is not in the listing: read it from the new part itself.
    const afterState = stateOf(afterPkg);
    for (const r of results.filter((x) => x.expectations.some((e) => e.both))) {
      const reader = createReader(afterState);
      const dom = await reader.xml(r.part);
      const live = new Map((await OF.locators[LOCATOR_BY_KIND[afterState.kind]](afterState, reader, r.part, dom)).map((l) => [l.key, l]));
      for (const e of r.expectations.filter((x) => x.both)) {
        const found = live.get(e.key);
        if (!found || (attr(found.elements.inner, "descr") || "") !== e.descr) problems.push(`${e.key} inner description`);
      }
    }
    if (join) problems.push(...(await joinProblems(state, afterPkg, join)));
    if (problems.length) throw fail(REFUSAL.READ_BACK_FAILED, `The new file differs from what was asked: ${problems.slice(0, 5).join("; ")}.`, { problems });
  }

  /**
   * OA-4e, step 6 for the appendix and the reload record. The picture listing is already compared above (it is the listing after the
   * picture edits, pointers included). Here: exactly one appendix marker pair when entries were written and none when none were;
   * the record reads back as the data written; every part not touched or removed has the stored bytes it had (crc, sizes and method);
   * every new part name is one a result returned, and every removed one is gone.
   */
  async function joinProblems(state, afterPkg, join) {
    const problems = [];
    const afterState = stateOf(afterPkg);
    if (join.appendixEntries !== null) {
      const dom = await createReader(afterState).xml(WORD_MAIN);
      const starts = descendants(dom, NS.W, "bookmarkStart").filter((b) => attrNS(b, NS.W, "name") === OF.appendixDocx.BOOKMARK.APPENDIX);
      const ends = starts.length === 1 ? descendants(dom, NS.W, "bookmarkEnd").filter((b) => attrNS(b, NS.W, "id") === attrNS(starts[0], NS.W, "id")) : [];
      const wantPairs = join.appendixEntries > 0 ? 1 : 0;
      if (starts.length !== wantPairs || ends.length !== wantPairs) problems.push(`${starts.length} appendix starts and ${ends.length} ends, not ${wantPairs}`);
    }
    if (join.deckAppendix) problems.push(...(await deckProblems(state, afterState, join.deckAppendix)));
    if (join.notesWritten) problems.push(...(await notesProblems(afterState, join.notesWritten)));
    if (join.registryData) {
      const read = await OF.registry.read(afterPkg);
      if (!read.data) problems.push(`the reload record does not read back (${read.reason})`);
      else if (JSON.stringify(read.data) !== JSON.stringify(JSON.parse(JSON.stringify(join.registryData)))) problems.push("the reload record differs from what was written");
    }
    const was = state.zip.files;
    const now = afterState.zip.files;
    for (const name of Object.keys(was)) {
      if (join.removed.has(name)) {
        if (now[name]) problems.push(`${name} should have been removed`);
        continue;
      }
      if (!now[name]) {
        problems.push(`${name} is missing`);
        continue;
      }
      if (join.touched.has(name) || was[name].dir) continue;
      const a = was[name]._data || {};
      const b = now[name]._data || {};
      if (a.crc32 !== b.crc32 || a.uncompressedSize !== b.uncompressedSize || a.compressedSize !== b.compressedSize || compressionOf(was[name]) !== compressionOf(now[name])) problems.push(`${name} changed and was not asked to`);
    }
    for (const name of Object.keys(now)) if (!was[name] && !join.added.has(name)) problems.push(`${name} is new and no result named it`);
    return problems;
  }

  /** A deck's slides in presentation order, as { id, part, marked }: `marked` is whether the slide's p:cSld carries the appendix marker. */
  async function deckSlidesOf(deckState) {
    const reader = createReader(deckState);
    const presentation = "ppt/presentation.xml";
    const pres = await reader.xml(presentation);
    const rels = await reader.xml("ppt/_rels/presentation.xml.rels");
    const target = new Map(descendants(rels, NS.PKG_REL, "Relationship").map((r) => [attr(r, "Id"), attr(r, "Target")]));
    const list = descendants(pres, NS.P, "sldIdLst").find((l) => l.parentNode === pres.documentElement);
    const slides = [];
    for (const el of list ? descendants(list, NS.P, "sldId") : []) {
      const part = resolvePartPath(directoryOf(presentation), target.get(attrNS(el, NS.R, "id")) || "");
      const cSld = part ? descendants(await reader.xml(part), NS.P, "cSld")[0] : null;
      slides.push({ id: Number(attr(el, "id")), part, marked: !!cSld && attr(cSld, "name") === OF.appendixPptx.MARKER });
    }
    return slides;
  }

  /**
   * OA-5d, the deck's part of step 6: the slide count is what it was, less the earlier appendix slides, plus the new ones; exactly the
   * slides the build returned carry the marker (and no other slide does); and the new slides sit at the end of the list.
   */
  async function deckProblems(beforeState, afterState, appendix) {
    const problems = [];
    const was = await deckSlidesOf(beforeState);
    const now = await deckSlidesOf(afterState);
    const want = was.length - appendix.counts.removed.slides + appendix.counts.slides;
    if (now.length !== want) problems.push(`${now.length} slides, not ${want}`);
    const marked = now.filter((s) => s.marked).map((s) => s.id);
    if (JSON.stringify([...marked].sort((a, b) => a - b)) !== JSON.stringify([...appendix.slideIds].sort((a, b) => a - b))) problems.push(`slides carrying the appendix marker are [${marked}], not [${appendix.slideIds}]`);
    if (JSON.stringify(now.slice(now.length - appendix.slideIds.length).map((s) => s.id)) !== JSON.stringify(appendix.slideIds)) problems.push("the new slides are not the last ones, in order");
    return problems;
  }

  /** OA-25c, step 6 for the notes: every run the save recorded stands, line for line, in the body of some slide's notes. */
  async function notesProblems(afterState, runs) {
    const reader = createReader(afterState);
    const bodies = [];
    for (const name of Object.keys(afterState.zip.files).filter((n) => /^ppt\/notesSlides\/[^/]+\.xml$/.test(n))) {
      for (const b of OF.appendixPptx.notes.bodyParagraphs(await reader.xml(name))) bodies.push(b.paragraphs.map(OF.appendixPptx.notes.paragraphText));
    }
    const missing = runs.filter((run) => !bodies.some((texts) => OF.appendixPptx.notes.indexesInRuns(texts, [run]).size));
    return missing.length ? [`${missing.length} recorded notes runs are not in the new file`] : [];
  }

  /** What the page's join options mean for this package, checked before any work: refuses a misuse and names why. */
  function readJoinOptions(state, options) {
    const o = options && typeof options === "object" ? options : {};
    const join = { appendix: null, registry: null };
    if (o.appendix !== undefined && o.appendix !== null) {
      if (typeof o.appendix !== "object" || !Array.isArray(o.appendix.entries)) throw badInput("The appendix option needs a list of entries.");
      if (!OF.appendixDocx) throw fail(REFUSAL.DEPENDENCY_MISSING, "office-appendix-docx.js must be loaded to write an appendix.");
      // OA-5d: a deck is joined too, through the PowerPoint module (which itself needs the Word module's reader).
      if (state.kind === PACKAGE_KIND.PPTX && !OF.appendixPptx) throw fail(REFUSAL.DEPENDENCY_MISSING, "office-appendix-pptx.js (loaded after office-appendix-docx.js) must be loaded to write long descriptions slides.");
      // OA-11: toMathml is a function the page passes in (Word only); anything else means "no conversion", and maths stays the text the model wrote.
      // OA-25a: a deck's long descriptions go on slides (the default) or into a separate Word document.
      const place = o.appendix.place === undefined || o.appendix.place === null ? APPENDIX_PLACE.SLIDES : o.appendix.place;
      if (!Object.values(APPENDIX_PLACE).includes(place)) throw badInput("The place for the long descriptions is \"slides\", \"document\" or \"notes\".");
      // OA-25c: without the record the next save could not take the notes out again, so it would write them twice.
      if (place === APPENDIX_PLACE.NOTES && state.kind !== PACKAGE_KIND.PPTX) throw badInput("Long descriptions go into speaker notes for a PowerPoint file only.");
      if (place === APPENDIX_PLACE.NOTES && !o.registry) throw badInput("Writing into speaker notes needs the reload record, so a later save can take them out again.");
      if (place === APPENDIX_PLACE.NOTES && !OF.appendixPptx.notes) throw fail(REFUSAL.DEPENDENCY_MISSING, "An out-of-date office-appendix-pptx.js is loaded, so notes cannot be written. Reload the page.");
      if (place === APPENDIX_PLACE.DOCUMENT && state.kind !== PACKAGE_KIND.PPTX) throw badInput("A separate descriptions document is made for a PowerPoint file only.");
      join.appendix = { entries: o.appendix.entries, linkFromPicture: o.appendix.linkFromPicture !== false, toMathml: typeof o.appendix.toMathml === "function" ? o.appendix.toMathml : null };
      Object.assign(join.appendix, { place, deckName: typeof o.appendix.deckName === "string" ? o.appendix.deckName : "" });
    }
    if (o.registry !== undefined && o.registry !== null) {
      const r = o.registry;
      if (typeof r !== "object" || !r.data || typeof r.data !== "object" || Array.isArray(r.data)) throw badInput("The registry option needs the record's data as an object.");
      if (r.data.pictures !== undefined && (!Array.isArray(r.data.pictures) || !r.data.pictures.every((p) => p && typeof p === "object" && typeof p.key === "string"))) throw badInput("Each picture of the record needs its key.");
      if (!OF.registry) throw fail(REFUSAL.DEPENDENCY_MISSING, "office-registry.js must be loaded to write the reload record.");
      join.registry = { data: r.data, itemId: r.itemId };
    }
    return join;
  }

  /** Each kind's own pointer wording: a Word file's section, a deck's slides. */
  function kindWording(kind) {
    // OA-5d: the pointer wording is each kind's own (section or slide), so a deck uses the PowerPoint module's.
    const A = kind === PACKAGE_KIND.PPTX ? OF.appendixPptx : OF.appendixDocx;
    return A;
  }

  /** OA-25a: the same, with the document's sentence in place of the slide's when `place` is given. */
  function pointerWording(kind, place) {
    const A = kindWording(kind);
    if (!place) return A;
    return { ...A, stripPointer: (text) => A.stripPointer(text, place), pointerSentence: (alt, title, options) => A.pointerSentence(alt, title, place, options) };
  }

  /**
   * OA-25c: the names of the entries in the notes, unique within each slide, so the pointer names one entry. A title the person gave twice on one
   * slide is numbered too (the second " (2)"), which the slide and document places do not do.
   */
  function notesNames(A, named, itemOf) {
    const names = new Array(named.length);
    const bySlide = new Map();
    named.forEach((x, index) => {
      if (!bySlide.has(x.p.part)) bySlide.set(x.p.part, []);
      bySlide.get(x.p.part).push(index);
    });
    for (const indexes of bySlide.values()) {
      const made = A.entryNames(indexes.map((i) => itemOf(named[i])));
      const taken = new Set();
      indexes.forEach((i, k) => {
        let name = made[k];
        for (let n = 2; taken.has(name); n++) name = `${made[k]} (${n})`;
        taken.add(name);
        names[i] = name;
      });
    }
    return names;
  }

  /**
   * The pictures' queued edits with the appendix's pointer rule applied (design section 4), as a new map; the caller's queue is not
   * changed. A picture that gets an entry gets its plain alt text and one pointer sentence; one whose text ends with our pointer and
   * has no entry this time gets the plain alt text back; a decorative picture gets no entry. Also returns the entries for build():
   * the SAME plain alt text, so the entry heading and the pointer name the same thing.
   */
  function planPointers(queue, before, appendix, kind) {
    // OA-25a: undefined for slides and Word, so those calls are as they were.
    const place = appendix.place === APPENDIX_PLACE.DOCUMENT || appendix.place === APPENDIX_PLACE.NOTES ? appendix.place : undefined;
    const toNotes = appendix.place === APPENDIX_PLACE.NOTES;
    const A = pointerWording(kind, place);
    const byKey = new Map(before.pictures.map((p, index) => [p.key, { p, number: index + 1 }]));
    const wanted = new Map(queue);
    const buildEntries = [];
    const withEntry = new Set();
    const named = [];
    const seen = new Set();
    for (const e of appendix.entries) {
      const found = e ? byKey.get(e.key) : undefined;
      if (found === undefined) {
        buildEntries.push(e);
        continue;
      }
      // One entry per picture: a second entry for the same key is ignored, so two entries can never share a bookmark.
      if (seen.has(e.key)) continue;
      seen.add(e.key);
      const { p, number } = found;
      const queued = wanted.get(e.key) || {};
      const decorative = queued.decorative !== undefined ? queued.decorative : p.decorative;
      const plain = queued.alt !== undefined ? A.stripPointer(queued.alt) : A.stripPointer(p.descr);
      const long = typeof e.longDescription === "string" ? A.stripAiNotice(e.longDescription) : { text: "" };
      const hasEntry = !decorative && !e.decorative && long.text.trim() !== "";
      buildEntries.push({ ...e, alt: plain });
      if (!hasEntry) continue;
      withEntry.add(e.key);
      named.push({ e, p, number, plain, queued });
    }
    // OA-6h: the entries are named together, in picture order (the order build() writes them), so a repeated name is numbered once and the
    // pointer takes the very name the heading, the slide title and the index line will.
    named.sort((a, b) => a.number - b.number);
    // OA-25a: the document also lists pictures with alt text alone, and repeated names are numbered over everything it lists, so the pointer takes its
    // name from the document's own list, built from the file as it will be once the queued edits are in.
    let list = null;
    if (place === APPENDIX_PLACE.DOCUMENT) {
      const after = before.pictures.map((p) => {
        const q = queue.get(p.key) || {};
        const descr = q.alt !== undefined ? q.alt : p.descr;
        return { ...p, alt: descr.trim() ? descr : p.title, decorative: q.decorative !== undefined ? q.decorative : p.decorative };
      });
      list = OF.appendixDocx.companionList(after, buildEntries.map(({ alt, ...rest }) => rest));
    }
    const listNames = list && new Map(list.map((x) => [x.key, x.name]));
    const itemOf = (x) => ({ title: x.e.title !== undefined ? x.e.title : x.p.title, alt: x.plain, number: x.number });
    const names = toNotes ? notesNames(A, named, itemOf) : listNames ? named.map((x) => listNames.get(x.e.key)) : A.entryNames(named.map(itemOf));
    const perSlide = new Map();
    for (const x of named) perSlide.set(x.p.part, (perSlide.get(x.p.part) || 0) + 1);
    // OA-25c: what the notes are written from, in picture order.
    appendix.notesPlan = toNotes ? named.map((x, index) => ({ key: x.e.key, part: x.p.part, name: names[index], longDescription: x.e.longDescription, textInImage: x.e.textInImage })) : null;
    named.forEach((x, index) => {
      const descr = A.pointerSentence(x.plain, names[index], toNotes ? { alone: perSlide.get(x.p.part) === 1 } : undefined);
      if (x.queued.alt !== undefined || descr !== x.p.descr) wanted.set(x.e.key, { ...x.queued, alt: descr, decorative: false });
    });
    // A picture with no entry this time that still carries a pointer gets its plain alt text back.
    for (const { p } of byKey.values()) {
      if (withEntry.has(p.key)) continue;
      const queued = wanted.get(p.key) || {};
      if (queued.decorative === true) continue;
      const current = queued.alt !== undefined ? queued.alt : p.descr;
      const plain = A.stripPointer(current);
      if (plain !== current) wanted.set(p.key, { ...queued, alt: plain });
    }
    // OA-25a: the list the pointer names came from, for companion() to write the same headings.
    appendix.list = list;
    return { wanted, buildEntries };
  }

  /** The record's data with what only write() knows filled in (design section 6); the caller's context, options and per-picture fields stay as given. */
  function recordData(state, join, before, writtenDescr, date, appendixEntries, linkFromPicture, slideIds) {
    const R = OF.registry;
    const given = join.registry.data;
    const listed = new Map(before.pictures.map((p) => [p.key, p]));
    const pictures = (given.pictures || []).map((entry) => {
      const p = listed.get(entry.key);
      if (!p) throw badInput(`The record names ${entry.key}, which is not in the file.`, JOIN_REASON.REGISTRY_PICTURE);
      return {
        ...entry,
        key: p.key, part: p.part, order: p.order, shapeId: p.shapeId, name: p.name,
        mediaHash: p.media && p.media.hash ? p.media.hash : "",
        writtenDescr: writtenDescr.has(p.key) ? writtenDescr.get(p.key) : p.descr,
      };
    });
    // The order of design section 6: header fields, context, options, appendix, anything else the caller added, then the pictures.
    const { pictures: givenPictures, format, version, savedAt, kind, context, options, appendix, ...rest } = given;
    const givenAppendix = appendix && typeof appendix === "object" ? appendix : {};
    return {
      format: R.FORMAT,
      version: R.VERSION,
      savedAt: date.toISOString().replace(ISO_MILLIS_TAIL, "Z"),
      kind: state.kind,
      context: context !== undefined ? context : {},
      options: { ...(options || {}), ...(linkFromPicture === null ? {} : { linkFromPicture }) },
      appendix: { ...givenAppendix, heading: givenAppendix.heading || (OF.appendixDocx ? OF.appendixDocx.TEXT.TOP_HEADING : ""), entries: appendixEntries, slideIds: slideIds !== undefined ? slideIds : Array.isArray(givenAppendix.slideIds) ? givenAppendix.slideIds : [] },
      ...rest,
      pictures,
    };
  }

  /**
   * OA-25a: `place` is written for the document alone, so a slides save drops one an earlier save left in the record the page hands back.
   * `longDescriptions` is null for slides and Word; for the document it is also the record's number of entries.
   * OA-25c: the notes place is written too, with the runs of lines written (and those a person has edited, so the next save keeps off them).
   * The list in the file is the truth about this file, so one the caller hands back is never kept.
   */
  function markPlace(data, longDescriptions, notes) {
    delete data.appendix.place;
    delete data.appendix.notes;
    if (longDescriptions !== null) Object.assign(data.appendix, { entries: longDescriptions, place: APPENDIX_PLACE.DOCUMENT });
    if (notes && notes.toNotes) Object.assign(data.appendix, { entries: notes.entries, place: APPENDIX_PLACE.NOTES });
    if (notes && notes.record.length) data.appendix.notes = notes.record;
  }

  /**
   * OA-25c: the record's runs, with each key brought to the picture it now is (PowerPoint renames slide parts, so a key can move), and the
   * slide each of those pictures is on.
   */
  function notesRecord(kept, before) {
    const runs = OF.appendixPptx.notes.recorded(kept);
    const partOfKey = new Map(before.pictures.map((p) => [p.key, p.part]));
    const entries = runs.length && OF.registry && kept && Array.isArray(kept.pictures) ? kept.pictures : [];
    const nowKey = new Map();
    if (entries.length) for (const m of OF.registry.match(entries, before.pictures).matched) nowKey.set(m.entry.key, m.picture.key);
    return { runs: runs.map((r) => ({ ...r, key: nowKey.get(r.key) || r.key })), partOfKey };
  }

  /**
   * One build of the file, from a fresh copy of the original bytes. `skipAppendix` is the APPENDIX_UNSAFE retry: the caller's alt
   * text is written plain and the appendix is neither built nor touched. Returns { unsafe } when the appendix cannot be placed.
   */
  async function assemble(state, queue, date, join, skipAppendix) {
    const stored = state.fingerprints || new Map();

    // Step 1 starts from a FRESH copy of the original bytes, so the package the caller holds is never changed.
    const freshPkg = await OF.open(state.original, { deps: state.deps, caps: state.caps });
    const freshState = stateOf(freshPkg);
    const before = await OF.pictures(freshPkg);

    let wanted = queue;
    let buildEntries = null;
    const isDeck = freshState.kind === PACKAGE_KIND.PPTX;
    if (join.appendix && !skipAppendix) ({ wanted, buildEntries } = planPointers(queue, before, join.appendix, freshState.kind));
    const toDocument = !!join.appendix && join.appendix.place === APPENDIX_PLACE.DOCUMENT;
    const toNotes = !!join.appendix && join.appendix.place === APPENDIX_PLACE.NOTES;
    // OA-5d: the slides an earlier save built, from the record in the file and from the record the caller hands in (the deck module removes them).
    let earlierSlideIds = [];
    let fileRecord = null;
    if (isDeck && join.appendix) {
      const kept = OF.registry ? await OF.registry.read(freshPkg) : { data: null };
      fileRecord = kept.data;
      const fromFile = kept.data && kept.data.appendix && Array.isArray(kept.data.appendix.slideIds) ? kept.data.appendix.slideIds : [];
      const given = join.registry && join.registry.data.appendix && Array.isArray(join.registry.data.appendix.slideIds) ? join.registry.data.appendix.slideIds : [];
      earlierSlideIds = [...new Set([...fromFile, ...given].map(Number).filter(Number.isInteger))];
    }
    // A key the caller never queued (a pointer added or taken off) is checked against this file's own listing.
    const fingerprints = new Map([...freshState.fingerprints, ...stored]);

    const byPart = new Map();
    for (const [key, entry] of wanted) {
      const part = fingerprints.get(key).part;
      if (!byPart.has(part)) byPart.set(part, []);
      byPart.get(part).push([key, entry]);
    }
    const results = [];
    for (const [part, entries] of byPart) results.push(await editPart(freshState, part, entries, fingerprints));

    // Each untouched entry keeps its own compression method, so its stored bytes are copied as they were (design section 3).
    // The method of every entry is read now, before any is replaced, because a replaced entry no longer carries its original one.
    const zip = freshState.zip;
    const methodOf = new Map(Object.values(zip.files).map((entry) => [entry.name, compressionOf(entry)]));
    const touched = new Set();
    const added = new Set();
    const removed = new Set();
    const setPart = (name, bytes) => {
      const old = zip.file(name);
      const keep = old ? { unixPermissions: old.unixPermissions, dosPermissions: old.dosPermissions, comment: old.comment } : {};
      if (!old) added.add(name);
      zip.file(name, bytes, { date, createFolders: false, compression: methodOf.get(name) || DEFAULT_COMPRESSION, ...keep });
      touched.add(name);
    };
    const dropPart = (name) => {
      zip.remove(name);
      removed.add(name);
      touched.add(name);
    };
    for (const r of results.filter((x) => x.bytes)) setPart(r.part, r.bytes);

    // The appendix reads the live zip, so it sees the edited descr text; the record is built from the zip that holds the appendix.
    let appendix = null;
    if (buildEntries) {
      // OA-25a: for the document the deck gets no slides of ours, so earlier ones and our section come out, as a removal does.
      appendix = toDocument || toNotes
        ? await OF.appendixPptx.build(freshPkg, [], { earlierSlideIds })
        : isDeck
        ? await OF.appendixPptx.build(freshPkg, buildEntries, { earlierSlideIds })
        : await OF.appendixDocx.build(freshPkg, buildEntries, { linkFromPicture: join.appendix.linkFromPicture, toMathml: join.appendix.toMathml });
      if (!appendix.ok) return { unsafe: appendix };
      for (const [name, text] of Object.entries(appendix.parts)) setPart(name, encodeUtf8(text));
      // OA-5d: a deck's earlier appendix slides are deleted (a name in `removed` is a part to drop), and each counts as touched.
      for (const name of appendix.removed || []) dropPart(name);
    }
    // OA-25c: the runs an earlier save wrote into the notes come out whatever the place, after the slides have gone, and new ones go in for notes.
    // A save with no notes in the file and another place changes nothing here.
    let notes = null;
    const earlierNotes = isDeck && join.appendix && OF.appendixPptx && OF.appendixPptx.notes ? notesRecord(fileRecord, before) : { runs: [], partOfKey: new Map() };
    if (isDeck && appendix && (toNotes || earlierNotes.runs.length)) {
      const made = await OF.appendixPptx.notes.build(freshPkg, { recorded: earlierNotes.runs, partOfKey: earlierNotes.partOfKey, add: toNotes ? join.appendix.notesPlan : null });
      for (const [name, text] of Object.entries(made.parts)) setPart(name, encodeUtf8(text));
      for (const name of made.removed) dropPart(name);
      notes = made.notes;
    }
    // OA-25a: the document is made from the deck as it now stands, so its slide numbers are the ones the saved file has.
    let companion = null;
    let longDescriptions = 0;
    if (toDocument && appendix) {
      const entries = buildEntries.map(({ alt, ...rest }) => rest);
      const made = await OF.appendixDocx.companion(freshPkg, entries, { deckName: join.appendix.deckName, date, toMathml: join.appendix.toMathml, list: join.appendix.list });
      longDescriptions = made.counts.longDescriptions;
      if (made.bytes) companion = { bytes: made.bytes, counts: made.counts, skipped: made.skipped };
    }
    let record = null;
    let data = null;
    if (join.registry) {
      const writtenDescr = new Map(results.flatMap((r) => r.expectations).map((x) => [x.key, x.descr]));
      // A deck's record keeps the new slides' ids (an unsafe build leaves the earlier slides where they were, so their ids stay).
      const slideIds = !isDeck || !join.appendix ? undefined : appendix ? appendix.slideIds : earlierSlideIds;
      data = recordData(state, join, before, writtenDescr, date, appendix ? appendix.counts.entries : 0, join.appendix && !isDeck ? join.appendix.linkFromPicture : null, slideIds);
      // An unsafe build leaves the notes as they were, so their record stays.
      const notesMark = appendix
        ? notes && { toNotes, entries: notes.entries, record: notes.record }
        : { toNotes: false, record: earlierNotes.runs };
      if (join.appendix) markPlace(data, toDocument && appendix ? longDescriptions : null, notesMark);
      record = await OF.registry.parts(freshPkg, data, { itemId: join.registry.itemId });
      for (const [name, text] of Object.entries(record.parts)) setPart(name, encodeUtf8(text));
      for (const name of record.removed) {
        zip.remove(name);
        removed.add(name);
      }
    }
    for (const entry of Object.values(zip.files)) {
      if (touched.has(entry.name) || removed.has(entry.name)) continue;
      const method = methodOf.get(entry.name);
      if (method) entry.options.compression = method;
    }
    const bytes = await zip.generateAsync({ type: "uint8array", compression: DEFAULT_COMPRESSION });

    // Step 6.
    const joined =
      appendix || record
        ? { appendixEntries: appendix && !isDeck ? appendix.counts.entries : null, deckAppendix: appendix && isDeck ? appendix : null, registryData: data, notesWritten: notes ? notes.written : null, touched, removed, added }
        : null;
    await readBack(state, bytes, before, results, joined);
    return { bytes, before, results, appendix, record, companion, notes };
  }

  /**
   * Apply the queued edits and build a NEW file. Returns { bytes, written: [key], skipped: [{ key, code }] }.
   * Refuses the whole file (nothing returned) on COUNT_MISMATCH, NOT_WELL_FORMED and READ_BACK_FAILED.
   *
   * OA-4e: two optional joins, both off unless named, so a call without them gives the bytes it always gave.
   *  - `appendix: { entries, linkFromPicture?, toMathml? }` (Word and, since OA-5d, PowerPoint; OA-11: `toMathml(tex, { display })`, a function returning a promise
   *    of MathML, is for a Word file only and makes each maths span a whole Word equation or leaves it as the text written; a deck ignores it; a deck needs office-appendix-pptx.js, loaded after
   *    office-appendix-docx.js, and gets `slideIds`, `slides` and `removed` on its result): the long
   *    descriptions section (a deck's: slides at the end) is rebuilt from `entries` and each picture with an entry gets its alt text plus the pointer sentence.
   *    The result then carries `appendix`: { ok: true, counts, added, skipped } or, when the old section cannot be placed or replaced
   *    safely, { ok: false, code: "APPENDIX_UNSAFE", reason, message } with the alt text written and no pointers.
   *    OA-25a: `appendix.place` is "slides" (the default) or, for a deck only, "document": the pointers name a separate Word document, our description
   *    slides come out, and the result carries `companion: { bytes, counts, skipped }`, or null when nothing has a long description (or the old slides
   *    cannot be removed safely). `appendix.deckName` names the deck in that document.
   *    OA-25c: `place` "notes" (a deck only, and only with `registry`) writes each long description into the speaker notes of the picture's own
   *    slide, and the result carries `notes: { entries, slides, pagesMade, kept }`. Every save with an appendix first takes out the notes an
   *    earlier save wrote, leaving a run a person has edited (its key is in `kept`).
   *  - `registry: { data, itemId? }` (Word and PowerPoint): the reload record, with format, version, savedAt, kind and each picture's
   *    key, part, order, shapeId, name, mediaHash and writtenDescr filled in here. The result carries `registry`: { part, replaced }.
   * @param {object} pkg
   * @param {{ date?: Date, appendix?: object, registry?: object }} [options] a fixed date (and itemId) makes two writes give the same bytes
   */
  async function write(pkg, options) {
    const state = stateOf(pkg);
    const date = options && isDate(options.date) ? options.date : new Date();
    const queue = queueOf(state);
    const join = readJoinOptions(state, options);

    let out = await assemble(state, queue, date, join, false);
    let unsafe = null;
    if (out.unsafe) {
      unsafe = out.unsafe;
      out = await assemble(state, queue, date, join, true);
    }
    const { bytes, before, results } = out;

    const writtenKeys = new Set(results.flatMap((r) => r.written));
    const written = before.pictures.map((p) => p.key).filter((k) => writtenKeys.has(k));
    const skipped = results.flatMap((r) => r.skipped);
    logInfo(`wrote ${written.length} pictures, skipped ${skipped.length}`);
    const answer = { bytes, written, skipped };
    if (join.appendix) {
      answer.appendix = unsafe
        ? { ok: false, code: unsafe.code, reason: unsafe.reason, message: unsafe.message }
        : { ok: true, counts: out.appendix.counts, added: out.appendix.added, skipped: out.appendix.skipped, ...(out.appendix.slideIds ? { slideIds: out.appendix.slideIds, slides: out.appendix.slides, removed: out.appendix.removed } : {}) };
    }
    if (join.registry) answer.registry = { part: out.record.registryPart, replaced: out.record.replaced };
    if (join.appendix && join.appendix.place === APPENDIX_PLACE.DOCUMENT) answer.companion = unsafe ? null : out.companion;
    // OA-25c: what happened in the notes, when the notes were touched (written, or an earlier save's taken out).
    if (out.notes) answer.notes = { entries: out.notes.entries, slides: out.notes.slides, pagesMade: out.notes.pagesMade, kept: out.notes.kept };
    return answer;
  }

  // ============================================================================
  // PACKAGE HELPERS (nothing calls these yet; OA-4b and OA-4c will)
  // ============================================================================

  const badInput = (message, reason) => fail(REFUSAL.BAD_INPUT, message, reason ? { reason } : undefined);
  const CONFLICT = "content-type-conflict";

  /** The page's DOM parser, looked up at call time and never cached. The helpers take text, so they have no package to read it from. */
  function parserConstructor() {
    if (typeof window.DOMParser !== "function") throw fail(REFUSAL.DEPENDENCY_MISSING, "The Office file helpers need a DOM parser, and it is not available.");
    return window.DOMParser;
  }

  /** Insert `markup` as the last child of the root element, whether the root has children or is self-closing. */
  function appendToRoot(xml, markup) {
    const root = scanElements(xml)[0];
    if (root.selfClosing) return `${xml.slice(0, root.openStart)}${xml.slice(root.openStart, root.openEnd).replace(SELF_CLOSE_TAIL, ">")}${markup}</${root.qname}>${xml.slice(root.end)}`;
    return xml.slice(0, root.closeStart) + markup + xml.slice(root.closeStart);
  }

  /**
   * [Content_Types].xml with an Override for one part, as text. Adding the same override twice changes nothing; naming a part that
   * already has a DIFFERENT content type is refused (BAD_INPUT, reason "content-type-conflict"), never overwritten.
   */
  function addContentTypeOverride(xml, partName, contentType) {
    if (typeof xml !== "string" || typeof partName !== "string" || typeof contentType !== "string") throw badInput("An override needs the part text, a part name and a content type, all as text.");
    if (!partName.startsWith("/") || partName.length < 2 || hasIllegalXmlCharacter(partName + contentType) || contentType === "") throw badInput("That is not a usable part name and content type.");
    const dom = parseXml(parserConstructor(), xml, "[Content_Types].xml");
    const root = dom.documentElement;
    if (root.namespaceURI !== NS.CT || root.localName !== "Types") throw badInput("That is not a content types part.");
    const existing = descendants(dom, NS.CT, "Override").find((o) => (attr(o, "PartName") || "").toLowerCase() === partName.toLowerCase());
    if (existing) {
      if (attr(existing, "ContentType") === contentType) return xml;
      throw badInput(`${partName} already has a different content type.`, CONFLICT);
    }
    const p = prefixOf(root.nodeName);
    const result = appendToRoot(xml, `<${p}Override PartName="${escapeAttribute(partName)}" ContentType="${escapeAttribute(contentType)}"/>`);
    parseXml(parserConstructor(), result, "[Content_Types].xml");
    return result;
  }

  /**
   * A relationships part with one more relationship, as { xml, id }. The id is "rId" and a number above every number already used,
   * and is checked against every existing id, so it is never one the part already has. `xml` null starts a new relationships part.
   * @param {string|null} xml
   * @param {{ type: string, target: string, external?: boolean }} relationship
   */
  function addRelationship(xml, relationship) {
    const r = relationship || {};
    if (typeof r.type !== "string" || typeof r.target !== "string" || r.type === "" || r.target === "") throw badInput("A relationship needs a type and a target.");
    if (hasIllegalXmlCharacter(r.type + r.target)) throw badInput("A relationship type or target holds a character XML cannot carry.");
    const base = xml === null ? `${XML_HEAD}<Relationships xmlns="${NS.PKG_REL}"/>` : xml;
    if (typeof base !== "string") throw badInput("The relationships part must be text, or null for a new one.");
    const dom = parseXml(parserConstructor(), base, "a relationships part");
    const root = dom.documentElement;
    if (root.namespaceURI !== NS.PKG_REL || root.localName !== "Relationships") throw badInput("That is not a relationships part.");
    const used = new Set(descendants(dom, NS.PKG_REL, "Relationship").map((e) => attr(e, "Id")));
    // One above every number already in use, so the id cannot be one the part has (a number above all of them is in none of them).
    let next = 1;
    for (const id of used) {
      const m = RELATIONSHIP_ID_PATTERN.exec(id || "");
      if (m) next = Math.max(next, Number(m[1]) + 1);
    }
    const id = `${RELATIONSHIP_ID_PREFIX}${next}`;
    const p = prefixOf(root.nodeName);
    const mode = r.external ? ' TargetMode="External"' : "";
    const result = appendToRoot(base, `<${p}Relationship Id="${id}" Type="${escapeAttribute(r.type)}" Target="${escapeAttribute(r.target)}"${mode}/>`);
    parseXml(parserConstructor(), result, "a relationships part");
    return { xml: result, id };
  }

  /** A relationship target resolved against the part that holds the relationship, or null when it cannot name a part in the package. */
  function resolveTarget(sourcePart, target) {
    if (typeof sourcePart !== "string" || typeof target !== "string") throw badInput("A target is resolved from a part path and a target, both as text.");
    return resolvePartPath(directoryOf(sourcePart), target);
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  if (typeof OF.write === "function") {
    logWarn("OfficeFiles.write is already published; keeping the first one");
  } else {
    OF.setAlt = setAlt;
    OF.setDecorative = setDecorative;
    OF.write = write;
    OF.SKIP = SKIP;
    OF.NOT_WRITABLE_REASON = NOT_WRITABLE_REASON;
    OF.parts = Object.freeze({ addContentTypeOverride, addRelationship, resolveTarget });
    /** OA-13: the private helpers office-fixes.js reuses, so the fix splices raw text the way a write does. Not part of the public API. */
    OF.writeKit = Object.freeze({ scanElements, scanAgainstDom, applyEdits, encodeUtf8, compressionOf, refuseOtherEncoding, UTF8_BOM, DEFAULT_COMPRESSION });
    /**
     * OA-41: the text helpers office-answer-fixes.js reuses, so it keeps no copies. There is no separate escaper for element text here:
     * the attribute one escapes everything element text needs and more (a reference is valid in both), so it serves both names.
     */
    OF.textKit = Object.freeze({ hasIllegalXmlCharacter, escapeAttribute, escapeText: escapeAttribute });
  }
})();
