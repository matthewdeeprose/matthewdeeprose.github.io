/**
 * Office files - package (OA-1a)
 *
 * OfficeFiles.open(bytes, options) opens a .docx or .pptx held in memory and returns a Package
 * { kind, fileName, notes, registry }. This file holds `open`, the refusal codes, the size guards and the part and
 * relationship helpers that office-pictures.js uses. It READS only: setAlt, setDecorative and write are in office-write.js (OA-4a).
 *
 * Dependencies are INJECTED, never imported: options.deps = { JSZip, DOMParser, TextDecoder?, subtle? }. A missing one is looked
 * up on window at call time and never cached, so the same file runs in the browser and in the Node proofs (jszip, xmldom).
 *
 * Elements are matched by namespace URI and local name, never by prefix. External relationships are never followed, and a
 * relationship target that climbs out of the package is not resolved. A zip whose directory understates its sizes still stops at
 * the cap, because real bytes are counted as they are inflated.
 *
 * Lifted from word-forms-read.js (dependencies, byte coercion, OLE signature, parseXml, declared sizes) and
 * openrouter-embed/documents/embed-doc-pptx.js (part paths, counted inflation, relationships). Nothing there is changed.
 *
 * @version 1.0.0 (OA-1a)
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
      console.error(`[OfficeFilesPackage ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[OfficeFilesPackage WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[OfficeFilesPackage INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[OfficeFilesPackage DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const FORMAT_VERSION = 1;
  const MEBIBYTE = 1024 * 1024;

  /** Every code in design section 3. The write-side codes are published now so a consumer can name them; OA-4a raises them. */
  const REFUSAL = Object.freeze({
    DEPENDENCY_MISSING: "DEPENDENCY_MISSING",
    BAD_INPUT: "BAD_INPUT",
    LEGACY_FILE: "LEGACY_FILE",
    NOT_A_ZIP: "NOT_A_ZIP",
    NOT_OFFICE: "NOT_OFFICE",
    UNSUPPORTED_KIND: "UNSUPPORTED_KIND",
    TOO_LARGE: "TOO_LARGE",
    DAMAGED_ZIP: "DAMAGED_ZIP",
    UNSAFE_XML: "UNSAFE_XML",
    NOT_WELL_FORMED: "NOT_WELL_FORMED",
    PICTURE_NOT_FOUND: "PICTURE_NOT_FOUND",
    PICTURE_CHANGED: "PICTURE_CHANGED",
    NOT_WRITABLE: "NOT_WRITABLE",
    ILLEGAL_TEXT: "ILLEGAL_TEXT",
    COUNT_MISMATCH: "COUNT_MISMATCH",
    APPENDIX_UNSAFE: "APPENDIX_UNSAFE",
    READ_BACK_FAILED: "READ_BACK_FAILED",
  });

  /** Why an UNSUPPORTED_KIND refusal happened; the page shows different words for each (design section 9). */
  const UNSUPPORTED_REASON = Object.freeze({ SPREADSHEET: "spreadsheet", MACRO: "macro", TEMPLATE: "template", STRICT: "strict" });

  const PACKAGE_KIND = Object.freeze({ DOCX: "docx", PPTX: "pptx" });

  /**
   * Measured in OA-1a (.claude/measurements/oa-1a-office-read/report.md section 5). The owner ruled on 6 December 2026 (ruling 28)
   * that what the XML parts unpack to is capped at 25 MiB: at 95 MiB the read cost about 3.8 GB and 14 s, at 25 MiB about 1.0 GB
   * and 3.5 s, and 25 MiB is 300 times the largest XML part in the tree.
   */
  const DEFAULT_CAPS = Object.freeze({
    maxFileBytes: 100 * MEBIBYTE,
    maxInflatedBytes: 25 * MEBIBYTE,
    maxMediaBytes: 50 * MEBIBYTE,
    maxPictures: 300,
  });

  /** A legacy .doc or .ppt is an OLE compound file; a password-protected .docx is stored the same way. */
  const OLE_SIGNATURE = Object.freeze([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

  const NS = Object.freeze({
    W: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    WP: "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    A: "http://schemas.openxmlformats.org/drawingml/2006/main",
    PIC: "http://schemas.openxmlformats.org/drawingml/2006/picture",
    R: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    PKG_REL: "http://schemas.openxmlformats.org/package/2006/relationships",
    CT: "http://schemas.openxmlformats.org/package/2006/content-types",
    MC: "http://schemas.openxmlformats.org/markup-compatibility/2006",
    V: "urn:schemas-microsoft-com:vml",
    WPS: "http://schemas.microsoft.com/office/word/2010/wordprocessingShape",
    WPG: "http://schemas.microsoft.com/office/word/2010/wordprocessingGroup",
    P: "http://schemas.openxmlformats.org/presentationml/2006/main",
    CHART: "http://schemas.openxmlformats.org/drawingml/2006/chart",
    DIAGRAM: "http://schemas.openxmlformats.org/drawingml/2006/diagram",
    DECORATIVE: "http://schemas.microsoft.com/office/drawing/2017/decorative",
    STRICT_PREFIX: "http://purl.oclc.org/ooxml/",
  });

  const MAIN_PART = Object.freeze({ docx: "word/document.xml", pptx: "ppt/presentation.xml" });
  const SPREADSHEET_PART = "xl/workbook.xml";
  const CONTENT_TYPES_PART = "[Content_Types].xml";
  const DOCTYPE_MARKER = /<!DOCTYPE/i;
  const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
  const MEDIA_PATH = /(^|\/)media\//;
  const OFF_VALUES = Object.freeze(["0", "false", "off"]);

  // ============================================================================
  // ERRORS AND DEPENDENCIES
  // ============================================================================

  /** Every refusal is an Error with a `code` from REFUSAL (Word forms style), and `reason` for UNSUPPORTED_KIND. */
  function fail(code, message, extra) {
    const error = new Error(message || code);
    error.code = code;
    if (extra) Object.assign(error, extra);
    return error;
  }

  /** Resolve the dependencies at call time; a missing one is a DEPENDENCY_MISSING refusal. */
  function resolveDeps(deps) {
    const given = deps && typeof deps === "object" ? deps : {};
    const win = typeof window !== "undefined" ? window : {};
    const JSZip = given.JSZip || win.JSZip;
    const DOMParserCtor = given.DOMParser || win.DOMParser;
    const TextDecoderCtor = given.TextDecoder || win.TextDecoder;
    if (!JSZip || typeof JSZip.loadAsync !== "function") {
      throw fail(REFUSAL.DEPENDENCY_MISSING, "The Office file reader needs JSZip, and it is not available.");
    }
    if (typeof DOMParserCtor !== "function") {
      throw fail(REFUSAL.DEPENDENCY_MISSING, "The Office file reader needs a DOM parser, and it is not available.");
    }
    if (typeof TextDecoderCtor !== "function") {
      throw fail(REFUSAL.DEPENDENCY_MISSING, "The Office file reader needs TextDecoder, and it is not available.");
    }
    const subtle = given.subtle || (win.crypto && win.crypto.subtle) || null;
    return { JSZip, DOMParser: DOMParserCtor, TextDecoder: TextDecoderCtor, subtle };
  }

  function toBytes(bytes) {
    if (Object.prototype.toString.call(bytes) === "[object ArrayBuffer]") return new Uint8Array(bytes);
    if (ArrayBuffer.isView(bytes)) return bytes;
    throw fail(REFUSAL.BAD_INPUT, "The Office file reader needs the file as an ArrayBuffer or a Uint8Array.");
  }

  const isLegacyFile = (data) => data.length >= OLE_SIGNATURE.length && OLE_SIGNATURE.every((byte, i) => data[i] === byte);

  // ============================================================================
  // DOM HELPERS (namespace URI and local name, never the prefix)
  // ============================================================================

  const toArray = (list) => {
    const out = [];
    if (!list) return out;
    for (let i = 0; i < list.length; i++) out.push(list.item ? list.item(i) : list[i]);
    return out;
  };
  /** Every descendant, in document order. */
  const descendants = (node, ns, local) => (node ? toArray(node.getElementsByTagNameNS(ns, local)) : []);
  /** Direct element children; `local` null takes any. */
  const children = (node, ns, local) =>
    node ? toArray(node.childNodes).filter((c) => c.nodeType === 1 && c.namespaceURI === ns && (local === null || c.localName === local)) : [];
  const child = (node, ns, local) => children(node, ns, local)[0] || null;
  const attr = (el, name) => (el && el.hasAttribute(name) ? el.getAttribute(name) : null);
  const attrNS = (el, ns, name) => (el && el.hasAttributeNS(ns, name) ? el.getAttributeNS(ns, name) : null);
  const hasAncestor = (el, ns, local) => {
    for (let p = el.parentNode; p; p = p.parentNode) if (p.namespaceURI === ns && p.localName === local) return true;
    return false;
  };
  /** A backup copy Word writes beside the real one; it is skipped everywhere. */
  const inFallback = (el) => hasAncestor(el, NS.MC, "Fallback");
  const isOff = (v) => v !== null && OFF_VALUES.includes(v);

  // ============================================================================
  // PART PATHS AND RELATIONSHIPS
  // ============================================================================

  function directoryOf(partPath) {
    return partPath.slice(0, partPath.lastIndexOf("/") + 1);
  }

  function relsPathFor(partPath) {
    const slash = partPath.lastIndexOf("/");
    return `${partPath.slice(0, slash + 1)}_rels/${partPath.slice(slash + 1)}.rels`;
  }

  /**
   * A relationship target resolved to a zip entry name, or null when it cannot name a part inside the package: a target that
   * climbs above the package root, or one with a URL scheme. embed-doc-pptx.js:180-189 clamps a climb at the root instead, which
   * would let "../../x" find a real part called "x"; here it finds nothing.
   */
  function resolvePartPath(baseDirectory, target) {
    if (URL_SCHEME.test(target)) return null;
    const raw = target.startsWith("/") ? target.slice(1) : `${baseDirectory}${target}`;
    const segments = [];
    for (const segment of raw.split("/")) {
      if (segment === "" || segment === ".") continue;
      if (segment === "..") {
        if (segments.length === 0) return null;
        segments.pop();
      } else segments.push(segment);
    }
    return segments.join("/");
  }

  // ============================================================================
  // THE READER: counted inflation and parsing
  // ============================================================================

  const concatChunks = (chunks, total) => {
    if (chunks.length === 1) return chunks[0];
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  };

  /**
   * Inflates one entry through its stream and counts the bytes actually produced, so a zip whose directory understates its sizes
   * still stops at the cap. `counter.n` is shared by every read that should count together. Stops at once when over `limit`.
   */
  function readEntry(entry, counter, limit) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      let settled = false;
      const stop = (error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      const stream = entry.internalStream("uint8array");
      stream.on("data", (chunk) => {
        if (settled) return;
        counter.n += chunk.length;
        total += chunk.length;
        if (counter.n > limit) {
          stop(fail(REFUSAL.TOO_LARGE, "The file unpacks to more than the limit."));
          stream.pause();
          return;
        }
        chunks.push(chunk);
      });
      stream.on("error", () => stop(fail(REFUSAL.DAMAGED_ZIP, "A part of the file cannot be unpacked.")));
      stream.on("end", () => {
        if (settled) return;
        settled = true;
        resolve(chunks.length ? concatChunks(chunks, total) : new Uint8Array(0));
      });
      stream.resume();
    });
  }

  /** A fresh reader per operation, so the XML byte count is per read and never builds up across calls. */
  function createReader(state) {
    const counter = { n: 0 };
    const decoder = new state.deps.TextDecoder("utf-8");
    const has = (path) => !!state.zip.file(path);

    async function bytes(path) {
      const entry = state.zip.file(path);
      if (!entry) return null;
      return readEntry(entry, counter, state.caps.maxInflatedBytes);
    }

    async function xml(path) {
      const data = await bytes(path);
      return data === null ? null : parseXml(state.deps.DOMParser, decoder.decode(data), path);
    }

    return { bytes, xml, has, inflated: () => counter.n };
  }

  /**
   * A DOCTYPE is refused outright. xmldom reports a malformed part only through its error callbacks and a browser through a
   * parsererror element, so both are watched: any report, or no root element, is NOT_WELL_FORMED.
   */
  function parseXml(DOMParserCtor, text, partName) {
    if (DOCTYPE_MARKER.test(text)) throw fail(REFUSAL.UNSAFE_XML, `${partName} holds a DOCTYPE.`);
    let reports = 0;
    const note = () => {
      reports++;
    };
    let dom;
    try {
      dom = new DOMParserCtor({ errorHandler: { warning: note, error: note, fatalError: note } }).parseFromString(text, "text/xml");
    } catch (e) {
      throw fail(REFUSAL.NOT_WELL_FORMED, `${partName} is not well-formed.`);
    }
    if (reports > 0 || !dom || !dom.documentElement || toArray(dom.getElementsByTagName("parsererror")).length) {
      throw fail(REFUSAL.NOT_WELL_FORMED, `${partName} is not well-formed.`);
    }
    return dom;
  }

  /** Relationship id to { type, path }, skipping external ones and any target that cannot name a part inside the package. */
  async function readRelationships(reader, partPath) {
    const doc = await reader.xml(relsPathFor(partPath));
    const map = new Map();
    if (!doc) return map;
    const baseDirectory = directoryOf(partPath);
    for (const rel of descendants(doc, NS.PKG_REL, "Relationship")) {
      if (attr(rel, "TargetMode") === "External") continue;
      const target = attr(rel, "Target");
      if (!target) continue;
      const path = resolvePartPath(baseDirectory, target);
      if (path === null) continue;
      map.set(attr(rel, "Id"), { type: attr(rel, "Type") || "", path });
    }
    return map;
  }

  // ============================================================================
  // OPEN
  // ============================================================================

  const STATE = new WeakMap();

  /** The private state behind a Package; anything else is BAD_INPUT. */
  function stateOf(pkg) {
    const state = pkg && typeof pkg === "object" ? STATE.get(pkg) : null;
    if (!state) throw fail(REFUSAL.BAD_INPUT, "That is not a package returned by OfficeFiles.open.");
    return state;
  }

  /**
   * The sum of the sizes the zip directory declares, read without inflating any part. A size that is not a number cannot be trusted.
   * Stored pictures (a media folder) are left out of the sum: they are never unpacked together, only one at a time under the
   * one-picture cap, so a deck of compressible bitmaps must not be refused for bytes that are never inflated.
   */
  function checkDeclaredSizes(zip, caps) {
    let total = 0;
    for (const entry of Object.values(zip.files)) {
      if (entry.dir) continue;
      const size = entry._data && entry._data.uncompressedSize;
      if (!Number.isFinite(size) || size < 0) throw fail(REFUSAL.DAMAGED_ZIP, "A size in the zip directory cannot be trusted.");
      if (!MEDIA_PATH.test(entry.name)) total += size;
    }
    if (total > caps.maxInflatedBytes) throw fail(REFUSAL.TOO_LARGE, "The file declares more than the limit when unpacked.");
  }

  /** The content type the package states for its main part, or null. */
  async function mainContentType(reader, mainPart) {
    const dom = await reader.xml(CONTENT_TYPES_PART);
    if (!dom) return undefined;
    for (const o of descendants(dom, NS.CT, "Override")) if (attr(o, "PartName") === `/${mainPart}`) return attr(o, "ContentType") || "";
    return null;
  }

  /**
   * @param {ArrayBuffer|Uint8Array} bytes
   * @param {{ deps?: object, caps?: object }} [options]
   * @returns {Promise<{kind: string, fileName: null, notes: Array, registry: null}>}
   */
  async function open(bytes, options) {
    const opts = options && typeof options === "object" ? options : {};
    const deps = resolveDeps(opts.deps);
    const caps = Object.freeze({ ...DEFAULT_CAPS, ...(opts.caps || {}) });
    const data = toBytes(bytes);

    if (isLegacyFile(data)) throw fail(REFUSAL.LEGACY_FILE, "An older Word or PowerPoint file, or one with a password.");
    if (data.length > caps.maxFileBytes) throw fail(REFUSAL.TOO_LARGE, "The file is over the size limit.");

    let zip;
    try {
      zip = await deps.JSZip.loadAsync(data);
    } catch (e) {
      throw fail(REFUSAL.NOT_A_ZIP, "The file is not a zip.");
    }
    checkDeclaredSizes(zip, caps);

    const has = (path) => !!zip.file(path);
    let kind = null;
    if (has(MAIN_PART.docx)) kind = PACKAGE_KIND.DOCX;
    else if (has(MAIN_PART.pptx)) kind = PACKAGE_KIND.PPTX;
    else if (has(SPREADSHEET_PART)) throw fail(REFUSAL.UNSUPPORTED_KIND, "A spreadsheet.", { reason: UNSUPPORTED_REASON.SPREADSHEET });
    else throw fail(REFUSAL.NOT_OFFICE, "No Word or PowerPoint content.");

    // `original` is the caller's own bytes, held by reference (no copy), so write() can load a fresh zip and never touch this one.
    const state = { zip, deps, caps, kind, index: null, original: data };
    const reader = createReader(state);

    const contentType = await mainContentType(reader, MAIN_PART[kind]);
    if (contentType === undefined) throw fail(REFUSAL.NOT_OFFICE, "No content types part.");
    if (contentType && /macroEnabled/i.test(contentType)) throw fail(REFUSAL.UNSUPPORTED_KIND, "A file with macros.", { reason: UNSUPPORTED_REASON.MACRO });
    if (contentType && /template/i.test(contentType)) throw fail(REFUSAL.UNSUPPORTED_KIND, "A template.", { reason: UNSUPPORTED_REASON.TEMPLATE });

    const main = await reader.xml(MAIN_PART[kind]);
    if (main.documentElement.namespaceURI && main.documentElement.namespaceURI.startsWith(NS.STRICT_PREFIX)) {
      throw fail(REFUSAL.UNSUPPORTED_KIND, "Strict Open XML.", { reason: UNSUPPORTED_REASON.STRICT });
    }

    const pkg = { kind, fileName: null, notes: [], registry: null };
    STATE.set(pkg, state);
    logInfo(`opened a ${kind}`);
    return pkg;
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  window.OfficeFiles = window.OfficeFiles || {};
  if (typeof window.OfficeFiles.open === "function") {
    logWarn("OfficeFiles.open is already published; keeping the first one");
  } else {
    window.OfficeFiles.open = open;
    window.OfficeFiles.REFUSAL = REFUSAL;
    window.OfficeFiles.UNSUPPORTED_REASON = UNSUPPORTED_REASON;
    window.OfficeFiles.PACKAGE_KIND = PACKAGE_KIND;
    window.OfficeFiles.DEFAULT_CAPS = DEFAULT_CAPS;
    window.OfficeFiles.FORMAT_VERSION = FORMAT_VERSION;
    /** For office-pictures.js and later files in this folder only; not part of the public API. */
    window.OfficeFiles.internals = Object.freeze({
      NS, REFUSAL, PACKAGE_KIND, fail, stateOf, createReader, readEntry, readRelationships, resolvePartPath, directoryOf, relsPathFor, parseXml,
      descendants, children, child, attr, attrNS, hasAncestor, inFallback, isOff, toArray, logInfo, logWarn, logDebug, logError,
    });
  }
})();
