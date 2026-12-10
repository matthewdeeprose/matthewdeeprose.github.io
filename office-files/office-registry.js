/**
 * Office files - registry (OA-4c)
 *
 * The reload record: what the page knows about each picture, kept inside the Word or PowerPoint file as one customXml part, so a
 * file the person built here can be opened again with the earlier work in place (design section 6). Text in, text out: nothing
 * here writes a file. OfficeFiles.write (OA-4e) will add the parts this returns.
 *
 *   OfficeFiles.registry.build(data)         the part's text: the imgdesc:registry element holding version-1 JSON, XML-escaped
 *   OfficeFiles.registry.parts(pkg, data)    { parts, removed, registryPart, itemNumber, replaced }: the new or changed part texts
 *   OfficeFiles.registry.read(pkg)           { data, reason, path }: Word and PowerPoint; never throws for a bad registry
 *   OfficeFiles.registry.match(entries, pictures)  rules A to D of design section 6
 *
 * The registry part is found by the namespace of its root element, never by its file name or number. An existing registry part is
 * replaced in place, never added beside, and other programs' customXml items are never touched. Every string read from a registry
 * is data: nothing here builds markup from it.
 *
 * Requires office-package.js, office-pictures.js and office-write.js (for OfficeFiles.parts) to be loaded first.
 *
 * @version 1.0.0 (OA-4c)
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
    if (shouldLog(LOG_LEVELS.ERROR))
      console.error(`[OfficeFilesRegistry ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[OfficeFilesRegistry WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[OfficeFilesRegistry INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[OfficeFilesRegistry DEBUG] ${message}`, ...args);
  }

  const OF = window.OfficeFiles;
  if (!OF || !OF.internals || !OF.parts) {
    logError("office-package.js, office-pictures.js and office-write.js must be loaded before office-registry.js");
    return;
  }
  const { NS, REFUSAL, PACKAGE_KIND, fail, stateOf, createReader, readEntry, directoryOf, relsPathFor, resolvePartPath, parseXml, attr, toArray } = OF.internals;

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const REGISTRY_NAMESPACE = "https://matthewdeeprose.github.io/ns/office-alt-text";
  const REGISTRY_PREFIX = "imgdesc";
  const REGISTRY_ELEMENT = "registry";
  const REGISTRY_FORMAT = "office-alt-text-registry";
  const REGISTRY_VERSION = 1;
  /** A registry bigger than this is never built and never read: 300 pictures with 3,000-character descriptions is about 1 MB. */
  const REGISTRY_MAX_BYTES = 8 * 1024 * 1024;

  const CUSTOM_XML_FOLDER = "customXml/";
  const ITEM_NAME = /^customXml\/item(\d+)\.xml$/;
  const ITEM_PROPS_NAME = /^customXml\/itemProps(\d+)\.xml$/;
  const REL_CUSTOM_XML = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml";
  const REL_CUSTOM_XML_PROPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXmlProps";
  const CT_CUSTOM_XML_PROPS = "application/vnd.openxmlformats-officedocument.customXmlProperties+xml";
  const CT_XML = "application/xml";
  const NS_DATASTORE = "http://schemas.openxmlformats.org/officeDocument/2006/customXml";
  const MAIN_PART = Object.freeze({ docx: "word/document.xml", pptx: "ppt/presentation.xml" });
  const CONTENT_TYPES_PART = "[Content_Types].xml";
  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const CONTENT_TYPES_NS_DEFAULT = "xml";

  /** Why a registry could not be used. The file then opens as a fresh document with a line saying so (design section 6). */
  const READ_REASON = Object.freeze({
    NONE: "none",
    NEWER_VERSION: "newer-version",
    WRONG_FORMAT: "wrong-format",
    BAD_JSON: "bad-json",
    TWO_PARTS: "two-parts",
    NOT_WELL_FORMED: "not-well-formed",
    TOO_LARGE: "too-large",
    /** OA-4e: the record says it is for the other kind of file (a Word record copied into a deck, or the reverse). */
    WRONG_KIND: "wrong-kind",
  });

  /** The four matching rules of design section 6, in the order they are tried. */
  const RULE = Object.freeze({ A: "A", B: "B", C: "C", D: "D" });
  const RULE_ORDER = Object.freeze([RULE.A, RULE.B, RULE.C, RULE.D]);
  /** Rules whose match means the person changed the alt text in Word: the file's alt text wins (ruling 16). */
  const CHANGED_IN_WORD_RULES = Object.freeze([RULE.C, RULE.D]);

  const BAD_REASON = Object.freeze({ TOO_LARGE: "too-large", ILLEGAL_TEXT: "illegal-text" });

  // ============================================================================
  // TEXT HELPERS
  // ============================================================================

  const badInput = (message, reason) => fail(REFUSAL.BAD_INPUT, message, reason ? { reason } : undefined);
  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const nonEmptyString = (v) => typeof v === "string" && v !== "";

  /** Text for an XML text node. Only these three characters matter there; "]]>" is covered because ">" is escaped. */
  const escapeText = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  /** Characters XML 1.0 cannot carry that JSON.stringify leaves as they are; written as \u escapes, which JSON.parse reads back. */
  const XML_ILLEGAL_IN_JSON = new RegExp(`[${String.fromCharCode(0xfffe)}${String.fromCharCode(0xffff)}]`, "g");
  const unicodeEscape = (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;

  /** The UTF-8 length of a string without needing a TextEncoder. */
  function utf8Length(text) {
    let n = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff) {
        n += 4;
        i++;
      } else n += 3;
    }
    return n;
  }

  /** A part is decoded with the default UTF-8 decoder, which drops a leading byte order mark, so no parse is ever handed one. */
  const decodeUtf8 = (state, bytes) => new state.deps.TextDecoder("utf-8").decode(bytes);

  // ============================================================================
  // BUILD
  // ============================================================================

  /**
   * The part's text for the registry data: the imgdesc:registry element holding the JSON, XML-escaped. The data is written as it
   * is given; a caller fills in format, version and the rest (design section 6). Refuses BAD_INPUT for a value JSON cannot carry
   * and for one that would be over the size the reader accepts.
   * @param {object} data
   * @returns {string}
   */
  function build(data) {
    if (!isObject(data)) throw badInput("The registry data must be an object.");
    let json;
    try {
      json = JSON.stringify(data);
    } catch (e) {
      throw badInput("The registry data cannot be written as JSON.");
    }
    if (typeof json !== "string") throw badInput("The registry data cannot be written as JSON.");
    json = json.replace(XML_ILLEGAL_IN_JSON, unicodeEscape);
    const text =
      `${XML_HEAD}<${REGISTRY_PREFIX}:${REGISTRY_ELEMENT} xmlns:${REGISTRY_PREFIX}="${REGISTRY_NAMESPACE}" version="${REGISTRY_VERSION}">` +
      `${escapeText(json)}</${REGISTRY_PREFIX}:${REGISTRY_ELEMENT}>`;
    if (utf8Length(text) > REGISTRY_MAX_BYTES) throw badInput("The registry would be too large to read back.", BAD_REASON.TOO_LARGE);
    return text;
  }

  // ============================================================================
  // FINDING THE REGISTRY PART (by the namespace of its root element)
  // ============================================================================

  /** Every entry under customXml/ that is a part (not a relationships part), in path order. */
  function customXmlPaths(state) {
    return Object.keys(state.zip.files)
      .filter((name) => !state.zip.files[name].dir && name.startsWith(CUSTOM_XML_FOLDER) && /\.xml$/i.test(name) && !name.includes("/_rels/"))
      .sort();
  }

  async function readText(state, path) {
    const bytes = await readEntry(state.zip.file(path), { n: 0 }, REGISTRY_MAX_BYTES);
    return decodeUtf8(state, bytes);
  }

  /**
   * Looks at every customXml item. A part is the registry when its root element is imgdesc's registry in imgdesc's namespace,
   * whatever its file is called. A text prefilter on the namespace keeps a large foreign item from being parsed at all.
   * @returns {{ found: {path, root}[], broken: string[], oversize: string[] }}
   */
  async function findRegistryParts(state) {
    const found = [];
    const broken = [];
    const oversize = [];
    for (const path of customXmlPaths(state)) {
      let text;
      try {
        text = await readText(state, path);
      } catch (e) {
        if (e && e.code === REFUSAL.TOO_LARGE) oversize.push(path);
        else logWarn(`${path} could not be read: ${e && e.code}`);
        continue;
      }
      if (!text.includes(REGISTRY_NAMESPACE)) continue;
      let dom;
      try {
        dom = parseXml(state.deps.DOMParser, text, path);
      } catch (e) {
        broken.push(path);
        continue;
      }
      const root = dom.documentElement;
      if (root.namespaceURI === REGISTRY_NAMESPACE && root.localName === REGISTRY_ELEMENT) found.push({ path, root });
    }
    return { found, broken, oversize };
  }

  // ============================================================================
  // READ
  // ============================================================================

  const refused = (reason, extra) => ({ data: null, reason, path: null, ...(extra || {}) });

  /** The data in an already-parsed registry element, or a reason it cannot be used. */
  function dataOf(root) {
    let data;
    try {
      data = JSON.parse(root.textContent);
    } catch (e) {
      return { reason: READ_REASON.BAD_JSON };
    }
    if (!isObject(data) || data.format !== REGISTRY_FORMAT) return { reason: READ_REASON.WRONG_FORMAT };
    if (typeof data.version !== "number" || !Number.isInteger(data.version) || data.version < 1) return { reason: READ_REASON.WRONG_FORMAT };
    if (data.version > REGISTRY_VERSION) return { reason: READ_REASON.NEWER_VERSION };
    if (!Array.isArray(data.pictures) || !data.pictures.every(isObject)) return { reason: READ_REASON.WRONG_FORMAT };
    return { data };
  }

  /**
   * The registry in a Word or PowerPoint package. Returns { data, reason, path }: the data and reason null, or data null and a
   * READ_REASON. It does not throw for a bad registry: the file opens fresh, with a line saying so. Only a value that is not a
   * package is refused (BAD_INPUT).
   * @param {object} pkg  a Package from OfficeFiles.open
   */
  async function read(pkg) {
    const state = stateOf(pkg);
    const { found, broken, oversize } = await findRegistryParts(state);
    if (found.length > 1) return refused(READ_REASON.TWO_PARTS);
    if (found.length === 0) {
      if (broken.length) return refused(READ_REASON.NOT_WELL_FORMED);
      if (oversize.length) return refused(READ_REASON.TOO_LARGE);
      return refused(READ_REASON.NONE);
    }
    const result = dataOf(found[0].root);
    if (!result.data) return refused(result.reason, { path: found[0].path });
    // OA-4e: a record names the kind of file it was written for; one copied into the other kind does not load (OA-4c finding 7).
    if (result.data.kind !== pkg.kind) return refused(READ_REASON.WRONG_KIND, { path: found[0].path });
    logInfo(`registry found in ${found[0].path}: ${result.data.pictures.length} pictures`);
    return { data: result.data, reason: null, path: found[0].path };
  }

  // ============================================================================
  // PARTS (the new or changed part texts)
  // ============================================================================

  /** A GUID in braces. A caller may pass one (a fixed one gives the same bytes twice); otherwise the page's own source of randomness. */
  function newItemId() {
    const c = typeof window.crypto === "object" && window.crypto ? window.crypto : null;
    if (c && typeof c.randomUUID === "function") return `{${c.randomUUID().toUpperCase()}}`;
    const bytes = new Uint8Array(16);
    if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const h = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    return `{${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}}`;
  }

  const ITEM_ID_PATTERN = /^\{[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\}$/;

  const itemPropsText = (itemId) =>
    `${XML_HEAD}<ds:datastoreItem ds:itemID="${itemId}" xmlns:ds="${NS_DATASTORE}"><ds:schemaRefs><ds:schemaRef ds:uri="${REGISTRY_NAMESPACE}"/></ds:schemaRefs></ds:datastoreItem>`;

  /** One above every item and itemProps number in the package, so the new part's name is free. */
  function nextItemNumber(state) {
    let next = 1;
    for (const name of Object.keys(state.zip.files)) {
      const m = ITEM_NAME.exec(name) || ITEM_PROPS_NAME.exec(name);
      if (m) next = Math.max(next, Number(m[1]) + 1);
    }
    return next;
  }

  /** Whether [Content_Types].xml has a Default for .xml, so a new .xml part needs no Override of its own. */
  function hasXmlDefault(typesText, state) {
    const dom = parseXml(state.deps.DOMParser, typesText, CONTENT_TYPES_PART);
    return toArray(dom.getElementsByTagNameNS(NS.CT, "Default")).some((d) => (attr(d, "Extension") || "").toLowerCase() === CONTENT_TYPES_NS_DEFAULT);
  }

  /**
   * The text of a relationships or content types part with the elements aimed at removed parts taken out. A text edit of whole
   * elements, followed by a parse, so nothing else in the part is re-serialised.
   */
  function dropElements(text, elementName, attributeName, ownerPart, removedSet, isRelationship) {
    const pattern = new RegExp(`<(?:[\\w.-]+:)?${elementName}\\b[^>]*?/>`, "g");
    return text.replace(pattern, (tag) => {
      const m = new RegExp(`\\b${attributeName}\\s*=\\s*"([^"]*)"`).exec(tag);
      if (!m) return tag;
      const value = m[1].replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
      if (isRelationship) {
        if (/TargetMode\s*=\s*"External"/.test(tag)) return tag;
        return removedSet.has(resolvePartPath(directoryOf(ownerPart), value)) ? "" : tag;
      }
      return removedSet.has(value.replace(/^\//, "")) ? "" : tag;
    });
  }

  /** The paths a registry item takes with it when it is removed: its relationships part and the properties part that names. */
  async function companionsOf(state, itemPath) {
    const relsPath = relsPathFor(itemPath);
    const out = [];
    if (!state.zip.file(relsPath)) return out;
    out.push(relsPath);
    const dom = parseXml(state.deps.DOMParser, decodeUtf8(state, await readEntry(state.zip.file(relsPath), { n: 0 }, REGISTRY_MAX_BYTES)), relsPath);
    for (const rel of toArray(dom.getElementsByTagNameNS(NS.PKG_REL, "Relationship"))) {
      if (attr(rel, "Type") !== REL_CUSTOM_XML_PROPS || attr(rel, "TargetMode") === "External") continue;
      const target = resolvePartPath(directoryOf(itemPath), attr(rel, "Target") || "");
      if (target && state.zip.file(target)) out.push(target);
    }
    return out;
  }

  /**
   * The parts that put this data in the package, as text. Nothing is written: the caller adds `parts` to the file and drops
   * `removed` from it. An existing registry part (found by its namespace) is REPLACED in place; none is ever added beside it. A
   * second registry part, if the file somehow has one, is named in `removed` with its companions and its relationships taken out.
   * Other programs' customXml items are never touched.
   * @param {object} pkg
   * @param {object} data
   * @param {{ itemId?: string }} [options] a fixed itemId gives the same text twice
   * @returns {Promise<{ parts: Object<string,string>, removed: string[], registryPart: string, itemNumber: number, replaced: boolean }>}
   */
  async function parts(pkg, data, options) {
    const state = stateOf(pkg);
    const itemText = build(data);
    const opts = options && typeof options === "object" ? options : {};
    if (opts.itemId !== undefined && !(typeof opts.itemId === "string" && ITEM_ID_PATTERN.test(opts.itemId))) throw badInput("An item id is a GUID in braces.");
    const reader = createReader(state);
    const decode = (bytes) => decodeUtf8(state, bytes);

    const { found } = await findRegistryParts(state);
    const out = {};

    if (found.length > 0) {
      const [keep, ...extra] = found;
      out[keep.path] = itemText;
      const removed = [];
      if (extra.length) {
        const removedSet = new Set();
        for (const e of extra) {
          removedSet.add(e.path);
          for (const c of await companionsOf(state, e.path)) removedSet.add(c);
        }
        const mainRels = relsPathFor(MAIN_PART[pkg.kind]);
        const mainRelsBytes = await reader.bytes(mainRels);
        if (mainRelsBytes) {
          const next = dropElements(decode(mainRelsBytes), "Relationship", "Target", MAIN_PART[pkg.kind], removedSet, true);
          parseXml(state.deps.DOMParser, next, mainRels);
          out[mainRels] = next;
        }
        const typesBytes = await reader.bytes(CONTENT_TYPES_PART);
        if (typesBytes) {
          const next = dropElements(decode(typesBytes), "Override", "PartName", CONTENT_TYPES_PART, removedSet, false);
          parseXml(state.deps.DOMParser, next, CONTENT_TYPES_PART);
          out[CONTENT_TYPES_PART] = next;
        }
        removed.push(...removedSet);
      }
      return { parts: out, removed: removed.sort(), registryPart: keep.path, itemNumber: Number((ITEM_NAME.exec(keep.path) || [])[1]) || 0, replaced: true };
    }

    // No registry yet: a new item at the next free number, its properties, its relationships, the link from the main part, the types.
    const n = nextItemNumber(state);
    const itemPath = `${CUSTOM_XML_FOLDER}item${n}.xml`;
    const propsPath = `${CUSTOM_XML_FOLDER}itemProps${n}.xml`;
    const typesBytes = await reader.bytes(CONTENT_TYPES_PART);
    if (!typesBytes) throw badInput("The file has no content types part.");
    let types = decode(typesBytes);
    types = OF.parts.addContentTypeOverride(types, `/${propsPath}`, CT_CUSTOM_XML_PROPS);
    if (!hasXmlDefault(types, state)) types = OF.parts.addContentTypeOverride(types, `/${itemPath}`, CT_XML);

    const mainPart = MAIN_PART[pkg.kind];
    const mainRels = relsPathFor(mainPart);
    const mainRelsBytes = await reader.bytes(mainRels);
    const linked = OF.parts.addRelationship(mainRelsBytes ? decode(mainRelsBytes) : null, { type: REL_CUSTOM_XML, target: `../${itemPath}` });
    const itemRels = OF.parts.addRelationship(null, { type: REL_CUSTOM_XML_PROPS, target: `itemProps${n}.xml` });

    out[itemPath] = itemText;
    out[propsPath] = itemPropsText(opts.itemId || newItemId());
    out[relsPathFor(itemPath)] = itemRels.xml;
    out[mainRels] = linked.xml;
    out[CONTENT_TYPES_PART] = types;
    logInfo(`registry will be added as ${itemPath}`);
    return { parts: out, removed: [], registryPart: itemPath, itemNumber: n, replaced: false };
  }

  // ============================================================================
  // MATCH
  // ============================================================================

  const hashOf = (x) => (x && typeof x.mediaHash === "string" && x.mediaHash !== "" ? x.mediaHash : null);
  const pictureHash = (p) => (p && p.media && typeof p.media.hash === "string" && p.media.hash !== "" ? p.media.hash : null);
  const writtenOf = (e) => (e && typeof e.writtenDescr === "string" ? e.writtenDescr : null);
  const descrOf = (p) => (p && typeof p.descr === "string" ? p.descr : "");

  /**
   * Which registry entries belong to which listed pictures after the file may have been edited in Office (design section 6). Each
   * rule is tried over every entry still unmatched before the next rule starts, so a sure match is never taken by a weaker one;
   * within a rule, entries go in registry order and each takes the first unmatched picture in document order that fits.
   *
   *   A  same writtenDescr as the picture's descr, and same media hash     unchanged, moved or reordered
   *   B  same writtenDescr (not empty)                                      a picture Office re-compressed
   *   C  same media hash, same part and same shape id                       the alt text was changed in Word
   *   D  same media hash, one unmatched candidate on each side              changed and moved
   *
   * A writtenDescr that is empty never matches by rule B: every undescribed picture would fit it.
   * @param {object[]} entries  the registry's pictures
   * @param {object[]} pictures the listed pictures, in document order
   * @returns {{ matched: object[], fresh: object[], gone: object[] }}
   */
  function match(entries, pictures) {
    if (!Array.isArray(entries) || !Array.isArray(pictures)) throw badInput("Matching needs the registry's pictures and the listed pictures, both as lists.");
    const entryTaken = new Array(entries.length).fill(false);
    const pictureTaken = new Array(pictures.length).fill(false);
    const matched = [];

    const fits = {
      [RULE.A]: (e, p) => writtenOf(e) !== null && writtenOf(e) === descrOf(p) && hashOf(e) !== null && hashOf(e) === pictureHash(p),
      [RULE.B]: (e, p) => nonEmptyString(writtenOf(e)) && writtenOf(e) === descrOf(p),
      [RULE.C]: (e, p) => hashOf(e) !== null && hashOf(e) === pictureHash(p) && e.part === p.part && e.shapeId === p.shapeId && e.shapeId !== undefined,
      [RULE.D]: (e, p) => hashOf(e) !== null && hashOf(e) === pictureHash(p),
    };

    for (const rule of RULE_ORDER) {
      const fit = fits[rule];
      for (let i = 0; i < entries.length; i++) {
        if (entryTaken[i]) continue;
        let chosen = -1;
        if (rule === RULE.D) {
          // Only one candidate on each side: the entry is the only unmatched one with this hash, and so is the picture.
          const hash = hashOf(entries[i]);
          if (hash === null) continue;
          const sameEntries = entries.filter((e, k) => !entryTaken[k] && hashOf(e) === hash).length;
          const samePictures = pictures.map((p, k) => (!pictureTaken[k] && pictureHash(p) === hash ? k : -1)).filter((k) => k >= 0);
          if (sameEntries !== 1 || samePictures.length !== 1) continue;
          chosen = samePictures[0];
        } else {
          for (let k = 0; k < pictures.length; k++) {
            if (!pictureTaken[k] && fit(entries[i], pictures[k])) {
              chosen = k;
              break;
            }
          }
        }
        if (chosen < 0) continue;
        entryTaken[i] = true;
        pictureTaken[chosen] = true;
        matched.push({ entryIndex: i, pictureIndex: chosen, entry: entries[i], picture: pictures[chosen], rule, changedInWord: CHANGED_IN_WORD_RULES.includes(rule) });
      }
    }

    matched.sort((a, b) => a.pictureIndex - b.pictureIndex);
    const fresh = pictures.map((picture, pictureIndex) => ({ pictureIndex, picture })).filter((x) => !pictureTaken[x.pictureIndex]);
    const gone = entries.map((entry, entryIndex) => ({ entryIndex, entry })).filter((x) => !entryTaken[x.entryIndex]);
    return { matched, fresh, gone };
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  if (OF.registry) {
    logWarn("OfficeFiles.registry is already published; keeping the first one");
  } else {
    OF.registry = Object.freeze({
      build, parts, read, match, READ_REASON, RULE, NAMESPACE: REGISTRY_NAMESPACE, FORMAT: REGISTRY_FORMAT, VERSION: REGISTRY_VERSION, MAX_BYTES: REGISTRY_MAX_BYTES,
    });
  }
})();
