/**
 * Office files - pictures (OA-1a)
 *
 * OfficeFiles.pictures(pkg) lists a Word or PowerPoint file's pictures as { pictures, others, counts }, and
 * OfficeFiles.mediaBytes(pkg, key) reads the stored bytes of one picture. Read only: setAlt, setDecorative and write are in
 * office-write.js (OA-4a), which uses OfficeFiles.locators.word from here to find each picture's own elements.
 *
 * A picture is one USE of a picture (one card), identified by its part and its order among the live pictures in that part.
 * `others` holds what is counted and not listed as a card (owner's rulings 4 and 5, 6 December 2026): charts, SmartArt, drawn
 * shapes, a picture used as a shape or slide background fill, older-style (VML) pictures, pictures on a slide layout or master, and
 * embedded objects (OA-39: the object's own preview picture is never a card).
 * They are read only, grouped by kind and part, each group carrying the detail of its items.
 *
 * Requires office-package.js to be loaded first. Lifted from word-forms-read.js:789-821 (picture and alt reading) and
 * embed-doc-pptx.js:217-231, :313-329 (picture details, slide order), changed to match by namespace and to read the decorative flag.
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
      console.error(`[OfficeFilesPictures ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[OfficeFilesPictures WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[OfficeFilesPictures INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[OfficeFilesPictures DEBUG] ${message}`, ...args);
  }

  const OF = window.OfficeFiles;
  if (!OF || !OF.internals) {
    logError("office-package.js must be loaded before office-pictures.js");
    return;
  }
  const {
    NS, REFUSAL, fail, stateOf, createReader, readEntry, readRelationships, relsPathFor,
    descendants, children, child, attr, attrNS, hasAncestor, inFallback, isOff,
  } = OF.internals;

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const EMU_PER_PX = 9525;

  const PLACE_KIND = Object.freeze({
    BODY: "body", HEADER: "header", FOOTER: "footer", FOOTNOTE: "footnote", ENDNOTE: "endnote", SLIDE: "slide", DESIGN: "design",
  });

  /** What is counted and not listed as a card (rulings 4 and 5). */
  const OTHER_KIND = Object.freeze({
    CHART: "chart",
    SMARTART: "smartart",
    DRAWN_SHAPE: "drawn-shape",
    FILL: "fill",
    LEGACY: "legacy",
    SLIDE_DESIGN: "slide-design",
    OBJECT: "embedded-object",
  });

  const GRAPHIC_URI = Object.freeze({
    PICTURE: NS.PIC,
    CHART: NS.CHART,
    DIAGRAM: NS.DIAGRAM,
    WORD_SHAPE: NS.WPS,
    WORD_GROUP: NS.WPG,
    OLE: "http://schemas.openxmlformats.org/presentationml/2006/ole",
  });

  const MIME_BY_EXTENSION = Object.freeze({
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp",
    tif: "image/tiff", tiff: "image/tiff", emf: "image/x-emf", wmf: "image/x-wmf", svg: "image/svg+xml",
  });
  const UNKNOWN_MIME = "application/octet-stream";
  /** A browser can draw these. TIFF is listed as not previewable (ruling 6: most browsers cannot decode it); EMF and WMF never can. */
  const PREVIEWABLE_MIMES = Object.freeze(["image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp", "image/svg+xml"]);
  /** Raster kinds the describer can send (GIF and BMP through a canvas); an SVG is described from its PNG fallback, never itself. */
  const DESCRIBABLE_MIMES = Object.freeze(["image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp"]);
  const HIDDEN_VALUES = Object.freeze(["0", "false"]);
  const HEX_RADIX = 16;
  const HASH_ALGORITHM = "SHA-256";
  const WORD_PART_PATTERN = /^word\/(header|footer)(\d*)\.xml$/;
  const DESIGN_PART_PATTERN = /^ppt\/(slideLayouts|slideMasters)\/[^/]+\.xml$/;
  const NATURAL_NUMBER = /\d+/;

  // ============================================================================
  // SMALL HELPERS
  // ============================================================================

  const trimmedOrNull = (s) => (s === null || s.trim() === "" ? null : s);

  /** A picture's alt text is its description, else its title (the document reader's rule). The text is kept exactly as stored. */
  const altOf = (descr, title) => trimmedOrNull(descr) || trimmedOrNull(title) || "";

  function mimeOf(path) {
    const dot = path.lastIndexOf(".");
    return MIME_BY_EXTENSION[dot >= 0 ? path.slice(dot + 1).toLowerCase() : ""] || UNKNOWN_MIME;
  }

  function extentOf(el) {
    if (!el) return null;
    const w = Number(attr(el, "cx")) / EMU_PER_PX;
    const h = Number(attr(el, "cy")) / EMU_PER_PX;
    return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? { w: Math.round(w), h: Math.round(h) } : null;
  }

  /** "Mark as decorative" is an extension inside the picture's own properties element. */
  function isDecorative(props) {
    return descendants(props, NS.DECORATIVE, "decorative").some((e) => !isOff(attr(e, "val")));
  }

  /** The part's own header and footer files, headers first, each in numeric order. */
  const naturalOrder = (a, b) => {
    const na = Number((NATURAL_NUMBER.exec(a) || [0])[0]);
    const nb = Number((NATURAL_NUMBER.exec(b) || [0])[0]);
    return na - nb || (a < b ? -1 : a > b ? 1 : 0);
  };

  const place = (kind, slideNumber = null, hidden = false) => ({ kind, slideNumber, hidden });

  /** The fields every picture and other item reads from a properties element (docPr, cNvPr). */
  function propsOf(props) {
    return {
      shapeId: attr(props, "id"),
      name: attr(props, "name") || "",
      descr: attr(props, "descr") || "",
      title: attr(props, "title") || "",
      decorative: props ? isDecorative(props) : false,
    };
  }

  // ============================================================================
  // COLLECTING: ONE SCAN PER PART
  // ============================================================================

  /**
   * Scan state for one package read: the pictures in order, and the others. `order` counts live pictures per part, in document
   * order, so a picture's key is its part, "#" and that count.
   */
  function newScan() {
    return { raws: [], others: [], orderByPart: new Map() };
  }

  function addPicture(scan, partPath, where, fields) {
    const order = scan.orderByPart.get(partPath) || 0;
    scan.orderByPart.set(partPath, order + 1);
    scan.raws.push({ key: `${partPath}#${order}`, part: partPath, order, place: where, kind: "picture", ...fields });
  }

  function addOther(scan, kind, partPath, where, fields) {
    scan.others.push({ kind, part: partPath, place: where, shapeId: fields.shapeId || null, name: fields.name || "", alt: fields.alt || "", decorative: !!fields.decorative });
  }

  /** The relationship targets of a picture's blip: the stored part (or null), and whether it is a link to a file outside. */
  function blipTarget(blip, rels, hasPart) {
    const embed = blip ? attrNS(blip, NS.R, "embed") : null;
    const link = blip ? attrNS(blip, NS.R, "link") : null;
    const rel = embed ? rels.get(embed) : null;
    return { mediaPart: rel && hasPart(rel.path) ? rel.path : null, linked: !embed && !!link };
  }

  // ----- Word -----

  /** A drawn shape or a shape with a picture fill. A shape holding a text box is text, not a drawing (counted nowhere). */
  function classifyWordShape(scan, partPath, where, wsp, props) {
    if (children(wsp, NS.WPS, "txbx").length) return;
    const fields = propsOf(props);
    const spPr = child(wsp, NS.WPS, "spPr");
    const fill = child(spPr, NS.A, "blipFill");
    const kind = fill && child(fill, NS.A, "blip") ? OTHER_KIND.FILL : OTHER_KIND.DRAWN_SHAPE;
    addOther(scan, kind, partPath, where, { ...fields, alt: altOf(fields.descr, fields.title) });
  }

  function readWordDrawing(scan, partPath, where, drawing, rels, hasPart) {
    const holder = child(drawing, NS.WP, "inline") || child(drawing, NS.WP, "anchor");
    const docPr = child(holder, NS.WP, "docPr");
    const extent = child(holder, NS.WP, "extent");
    const graphic = child(holder, NS.A, "graphic");
    const data = child(graphic, NS.A, "graphicData");
    const uri = attr(data, "uri");
    const outer = propsOf(docPr);

    if (uri === GRAPHIC_URI.CHART) return addOther(scan, OTHER_KIND.CHART, partPath, where, { ...outer, alt: altOf(outer.descr, outer.title) });
    if (uri === GRAPHIC_URI.DIAGRAM) return addOther(scan, OTHER_KIND.SMARTART, partPath, where, { ...outer, alt: altOf(outer.descr, outer.title) });

    if (uri === GRAPHIC_URI.WORD_SHAPE) {
      return children(data, NS.WPS, "wsp").forEach((wsp) => classifyWordShape(scan, partPath, where, wsp, docPr));
    }

    if (uri === GRAPHIC_URI.WORD_GROUP) {
      const group = child(data, NS.WPG, "wgp");
      for (const pic of descendants(group, NS.PIC, "pic")) readWordPicture(scan, partPath, where, pic, { inGroup: true, docPr: null, extent: null, rels, hasPart });
      for (const wsp of descendants(group, NS.WPS, "wsp")) classifyWordShape(scan, partPath, where, wsp, child(wsp, NS.WPS, "cNvPr") || docPr);
      return undefined;
    }

    if (uri === GRAPHIC_URI.PICTURE) {
      const pics = descendants(data, NS.PIC, "pic");
      // A drawing with exactly one picture takes its identity from the outer wp:docPr, which is what Word shows; a drawing with
      // more than one gives each picture its own pic:cNvPr.
      const single = pics.length === 1;
      for (const pic of pics) readWordPicture(scan, partPath, where, pic, { inGroup: false, docPr: single ? docPr : null, extent, rels, hasPart });
      return undefined;
    }

    // An unknown kind of drawing (an ink canvas, for instance) is counted as a drawn shape.
    return addOther(scan, OTHER_KIND.DRAWN_SHAPE, partPath, where, { ...outer, alt: altOf(outer.descr, outer.title) });
  }

  function readWordPicture(scan, partPath, where, pic, { inGroup, docPr, extent, rels, hasPart }) {
    const inner = child(child(pic, NS.PIC, "nvPicPr"), NS.PIC, "cNvPr");
    const fields = propsOf(docPr || inner);
    const blip = descendants(pic, NS.A, "blip")[0] || null;
    const spPr = child(pic, NS.PIC, "spPr");
    const xfrmExt = child(child(spPr, NS.A, "xfrm"), NS.A, "ext");
    addPicture(scan, partPath, where, {
      ...fields,
      alt: altOf(fields.descr, fields.title),
      inGroup: inGroup || hasAncestor(pic, NS.WPG, "wgp"),
      drawn: extentOf(extent) || extentOf(xfrmExt),
      ...blipTarget(blip, rels, hasPart),
      // The elements a write changes: the one the reader takes its fields from, and the outer and inner properties (OA-4a).
      elements: { read: docPr || inner, outer: docPr, inner },
    });
  }

  /**
   * The copy a tracked move leaves at the old place. Word wraps every moved run in w:moveFrom, so the wrapper decides, run by run; the
   * range markers only name the move. A range that is half in one part and half in another (a move from the body to a footnote, say)
   * therefore still reads correctly: each part skips its own w:moveFrom wrappers and lists its own w:moveTo ones.
   */
  const movedFrom = (el) => hasAncestor(el, NS.W, "moveFrom");

  /** An embedded object (w:object) is one item, so nothing inside it is read as a picture of its own. */
  const inObject = (el) => hasAncestor(el, NS.W, "object");

  /** Embedded objects: counted, never cards. The name and alt text come from the object's shape, else from its drawing. */
  function readWordObjects(scan, partPath, where, root) {
    for (const object of descendants(root, NS.W, "object")) {
      if (inFallback(object) || movedFrom(object)) continue;
      const shape = children(object, NS.V, null).find((e) => e.localName !== "shapetype") || null;
      const drawn = shape ? null : propsOf(descendants(object, NS.WP, "docPr")[0] || null);
      const fields = shape
        ? { shapeId: attr(shape, "id"), name: attr(shape, "id") || "", alt: altOf(attr(shape, "alt") || "", attr(shape, "title") || "") }
        : { ...drawn, alt: altOf(drawn.descr, drawn.title) };
      addOther(scan, OTHER_KIND.OBJECT, partPath, where, fields);
    }
  }

  /** Older-style pictures (VML, w:pict with v:imagedata): counted, never cards. */
  function readWordLegacy(scan, partPath, where, root) {
    for (const pict of descendants(root, NS.W, "pict")) {
      if (inFallback(pict) || inObject(pict) || movedFrom(pict) || !descendants(pict, NS.V, "imagedata").length) continue;
      const shape = descendants(pict, NS.V, "shape")[0] || null;
      addOther(scan, OTHER_KIND.LEGACY, partPath, where, { shapeId: attr(shape, "id"), name: attr(shape, "id") || "", alt: (attr(shape, "alt") || "").trim() });
    }
  }

  async function scanWord(state, reader, scan, hasPart) {
    const parts = [{ path: "word/document.xml", kind: PLACE_KIND.BODY }];
    if (hasPart("word/footnotes.xml")) parts.push({ path: "word/footnotes.xml", kind: PLACE_KIND.FOOTNOTE });
    if (hasPart("word/endnotes.xml")) parts.push({ path: "word/endnotes.xml", kind: PLACE_KIND.ENDNOTE });
    const hf = Object.keys(state.zip.files).filter((n) => WORD_PART_PATTERN.test(n));
    const kindOf = (n) => WORD_PART_PATTERN.exec(n)[1];
    for (const wanted of [PLACE_KIND.HEADER, PLACE_KIND.FOOTER]) {
      for (const n of hf.filter((x) => kindOf(x) === wanted).sort(naturalOrder)) parts.push({ path: n, kind: wanted });
    }

    for (const part of parts) {
      const dom = await reader.xml(part.path);
      const rels = await readRelationships(reader, part.path);
      const where = place(part.kind);
      for (const drawing of descendants(dom, NS.W, "drawing")) {
        if (inFallback(drawing) || inObject(drawing) || movedFrom(drawing)) continue;
        readWordDrawing(scan, part.path, where, drawing, rels, hasPart);
      }
      readWordLegacy(scan, part.path, where, dom);
      readWordObjects(scan, part.path, where, dom);
    }
  }

  // ----- PowerPoint -----

  /** Slide part paths in presentation order (p:sldIdLst), never file numbering. */
  async function orderedSlidePaths(reader) {
    const presentation = await reader.xml("ppt/presentation.xml");
    const rels = await readRelationships(reader, "ppt/presentation.xml");
    const list = descendants(presentation, NS.P, "sldIdLst")[0];
    if (!list) return [];
    const ordered = [];
    for (const slideId of children(list, NS.P, "sldId")) {
      const rel = rels.get(attrNS(slideId, NS.R, "id"));
      if (!rel) throw fail(REFUSAL.NOT_WELL_FORMED, "ppt/presentation.xml names a slide that has no relationship.");
      ordered.push(rel.path);
    }
    return ordered;
  }

  const hasText = (el, ns) => descendants(el, ns, "t").some((t) => (t.textContent || "").trim() !== "");

  function readSlidePicture(scan, partPath, where, pic, rels, hasPart) {
    const props = child(child(pic, NS.P, "nvPicPr"), NS.P, "cNvPr");
    const fields = propsOf(props);
    const blip = descendants(child(pic, NS.P, "blipFill"), NS.A, "blip")[0] || null;
    const xfrmExt = child(child(child(pic, NS.P, "spPr"), NS.A, "xfrm"), NS.A, "ext");
    addPicture(scan, partPath, where, {
      ...fields,
      alt: altOf(fields.descr, fields.title),
      inGroup: hasAncestor(pic, NS.P, "grpSp"),
      drawn: extentOf(xfrmExt),
      ...blipTarget(blip, rels, hasPart),
      // The element a write changes (OA-5a): the picture's own p:cNvPr. A group's own properties are never this element.
      elements: { read: props, outer: null, inner: null },
    });
  }

  const frameUri = (frame) => attr(child(child(frame, NS.A, "graphic"), NS.A, "graphicData"), "uri");

  /** A picture that only shows what an embedded object looks like. PowerPoint shows the frame's alt text, never this one's. */
  const isObjectPicture = (pic) => hasAncestor(pic, NS.P, "oleObj");

  function addFrame(scan, kind, partPath, where, frame) {
    const fields = propsOf(child(child(frame, NS.P, "nvGraphicFramePr"), NS.P, "cNvPr"));
    addOther(scan, kind, partPath, where, { ...fields, alt: altOf(fields.descr, fields.title) });
  }

  function scanSlideShapes(scan, partPath, where, root) {
    const kindByUri = { [GRAPHIC_URI.CHART]: OTHER_KIND.CHART, [GRAPHIC_URI.DIAGRAM]: OTHER_KIND.SMARTART, [GRAPHIC_URI.OLE]: OTHER_KIND.OBJECT };
    for (const frame of descendants(root, NS.P, "graphicFrame")) {
      if (inFallback(frame)) continue;
      const kind = kindByUri[frameUri(frame)];
      if (kind) addFrame(scan, kind, partPath, where, frame);
    }
    for (const sp of descendants(root, NS.P, "sp")) {
      if (inFallback(sp)) continue;
      const props = child(child(sp, NS.P, "nvSpPr"), NS.P, "cNvPr");
      const fields = { ...propsOf(props), alt: "" };
      fields.alt = altOf(fields.descr, fields.title);
      const fill = child(child(sp, NS.P, "spPr"), NS.A, "blipFill");
      if (fill && child(fill, NS.A, "blip")) {
        addOther(scan, OTHER_KIND.FILL, partPath, where, fields);
        continue;
      }
      // A placeholder or a shape holding words is not "a drawn shape"; a text-free geometric one is.
      const placeholder = descendants(child(child(sp, NS.P, "nvSpPr"), NS.P, "nvPr"), NS.P, "ph").length > 0;
      if (!placeholder && !hasText(sp, NS.A)) addOther(scan, OTHER_KIND.DRAWN_SHAPE, partPath, where, fields);
    }
    const background = descendants(root, NS.P, "bg")[0];
    if (background && descendants(background, NS.A, "blip").length) {
      addOther(scan, OTHER_KIND.FILL, partPath, where, { name: "Background", alt: "" });
    }
  }

  async function scanPptx(state, reader, scan, hasPart) {
    const slidePaths = await orderedSlidePaths(reader);
    for (let i = 0; i < slidePaths.length; i++) {
      const path = slidePaths[i];
      const dom = await reader.xml(path);
      if (!dom) continue;
      const rels = await readRelationships(reader, path);
      const show = attr(dom.documentElement, "show");
      const where = place(PLACE_KIND.SLIDE, i + 1, show !== null && HIDDEN_VALUES.includes(show.trim().toLowerCase()));
      for (const pic of descendants(dom, NS.P, "pic")) {
        if (inFallback(pic) || isObjectPicture(pic)) continue;
        readSlidePicture(scan, path, where, pic, rels, hasPart);
      }
      scanSlideShapes(scan, path, where, dom);
    }
    // Pictures on slide layouts and masters repeat on every slide: counted, with their detail, never cards.
    const designs = Object.keys(state.zip.files).filter((n) => DESIGN_PART_PATTERN.test(n)).sort(naturalOrder);
    for (const path of designs) {
      const dom = await reader.xml(path);
      for (const pic of descendants(dom, NS.P, "pic")) {
        if (inFallback(pic) || isObjectPicture(pic)) continue;
        const fields = propsOf(child(child(pic, NS.P, "nvPicPr"), NS.P, "cNvPr"));
        addOther(scan, OTHER_KIND.SLIDE_DESIGN, path, place(PLACE_KIND.DESIGN), { ...fields, alt: altOf(fields.descr, fields.title) });
      }
      // An object on a layout or master is counted as an object, or leaving its picture out above would make it vanish.
      for (const frame of descendants(dom, NS.P, "graphicFrame")) {
        if (!inFallback(frame) && frameUri(frame) === GRAPHIC_URI.OLE) addFrame(scan, OTHER_KIND.OBJECT, path, place(PLACE_KIND.DESIGN), frame);
      }
    }
  }

  // ============================================================================
  // FINISHING: MEDIA, FLAGS, GROUPS, THE CAP
  // ============================================================================

  const toHex = (buffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(HEX_RADIX).padStart(2, "0")).join("");

  /** Size and SHA-256 of one stored media part, read through its own stream and let go. Never throws: an unreadable one has no hash. */
  async function describeMedia(state, mediaPart) {
    const entry = state.zip.file(mediaPart);
    const declared = entry._data && Number.isFinite(entry._data.uncompressedSize) ? entry._data.uncompressedSize : null;
    const info = { part: mediaPart, mime: mimeOf(mediaPart), bytes: declared, hash: null };
    if (declared !== null && declared > state.caps.maxMediaBytes) return info;
    try {
      const data = await readEntry(entry, { n: 0 }, state.caps.maxMediaBytes);
      info.bytes = data.length;
      if (state.deps.subtle) info.hash = toHex(await state.deps.subtle.digest(HASH_ALGORITHM, data));
    } catch (e) {
      logWarn(`media ${mediaPart} could not be read: ${e && e.code}`);
    }
    return info;
  }

  function finishPictures(raws, mediaInfo, maxMediaBytes) {
    const firstUse = new Map();
    return raws.map((r) => {
      const media = r.mediaPart ? mediaInfo.get(r.mediaPart) : null;
      const previewable = !!media && PREVIEWABLE_MIMES.includes(media.mime);
      const canDescribe = previewable && DESCRIBABLE_MIMES.includes(media.mime) && media.bytes !== null && media.bytes <= maxMediaBytes;
      let sameMediaAs = null;
      if (r.mediaPart) {
        if (firstUse.has(r.mediaPart)) sameMediaAs = firstUse.get(r.mediaPart);
        else firstUse.set(r.mediaPart, r.key);
      }
      return {
        key: r.key, part: r.part, order: r.order, place: r.place, kind: r.kind,
        shapeId: r.shapeId, name: r.name, descr: r.descr, title: r.title, alt: r.alt, decorative: r.decorative,
        inGroup: r.inGroup, linked: r.linked, media, drawn: r.drawn, sameMediaAs,
        previewable, canDescribe, canWrite: true,
      };
    });
  }

  /** Items of the same kind in the same part become one entry with a count, keeping each item's own detail. */
  function groupOthers(others) {
    const groups = new Map();
    for (const o of others) {
      const id = `${o.part}|${o.kind}`;
      if (!groups.has(id)) groups.set(id, { kind: o.kind, part: o.part, place: o.place, count: 0, items: [] });
      const g = groups.get(id);
      g.count++;
      g.items.push({ shapeId: o.shapeId, name: o.name, alt: o.alt, decorative: o.decorative });
    }
    return Array.from(groups.values());
  }

  // ============================================================================
  // PUBLIC
  // ============================================================================

  /**
   * @param {object} pkg  a Package from OfficeFiles.open
   * @returns {Promise<{pictures: object[], others: object[], counts: object}>}
   */
  async function pictures(pkg) {
    const state = stateOf(pkg);
    const reader = createReader(state);
    const hasPart = (p) => !!state.zip.file(p);
    const scan = newScan();
    if (pkg.kind === OF.PACKAGE_KIND.DOCX) await scanWord(state, reader, scan, hasPart);
    else await scanPptx(state, reader, scan, hasPart);

    const found = scan.raws.length;
    const kept = scan.raws.slice(0, state.caps.maxPictures);
    const mediaInfo = new Map();
    for (const r of kept) {
      if (r.mediaPart && !mediaInfo.has(r.mediaPart)) mediaInfo.set(r.mediaPart, await describeMedia(state, r.mediaPart));
    }
    const list = finishPictures(kept, mediaInfo, state.caps.maxMediaBytes);
    state.index = new Map(list.map((p) => [p.key, p.media ? p.media.part : null]));
    // What write() checks before it changes a picture: the shape id, the name and the stored file it points at (design section 3, step 3).
    state.fingerprints = new Map(list.map((p) => [p.key, fingerprintOf(p.shapeId, p.name, p.media ? p.media.part : null, p.part, p.order)]));

    const others = groupOthers(scan.others);
    const byKind = Object.fromEntries(Object.values(OTHER_KIND).map((k) => [k, 0]));
    for (const o of scan.others) byKind[o.kind]++;
    const counts = { found, listed: list.length, cut: found - list.length, others: scan.others.length, byKind };

    pkg.notes = [];
    if (counts.others) pkg.notes.push({ code: "others", count: counts.others });
    if (counts.cut) pkg.notes.push({ code: "cut", count: counts.cut });
    logInfo(`listed ${counts.listed} of ${found} pictures, ${counts.others} other items`);
    return { pictures: list, others, counts };
  }

  const fingerprintOf = (shapeId, name, mediaPart, part, order) => Object.freeze({ part, order, shapeId, name, mediaPart });

  /**
   * The pictures of one Word part, found again from a parsed copy of that part, each with the DOM elements a write would change.
   * Counts live pictures in document order exactly as pictures() does, because it runs the same reader. Used by office-write.js only.
   */
  async function locateWordPictures(state, reader, partPath, dom) {
    const hasPart = (p) => !!state.zip.file(p);
    const rels = await readRelationships(reader, partPath);
    const scan = newScan();
    const where = place(PLACE_KIND.BODY);
    for (const drawing of descendants(dom, NS.W, "drawing")) {
      if (inFallback(drawing) || inObject(drawing) || movedFrom(drawing)) continue;
      readWordDrawing(scan, partPath, where, drawing, rels, hasPart);
    }
    return scan.raws.map((r) => ({
      key: r.key, part: r.part, order: r.order, descr: r.descr, decorative: r.decorative, elements: r.elements,
      fingerprint: fingerprintOf(r.shapeId, r.name, r.mediaPart, r.part, r.order),
    }));
  }

  /**
   * The pictures of one slide part, found again from a parsed copy of that part (OA-5a). The same reader as pictures() runs, so the
   * count, the keys and the fingerprints are the listing's own. Only p:pic is a picture here: a shape with a picture fill and an old-style
   * picture are never in this list, so a write cannot reach them. Used by office-write.js only.
   */
  async function locateSlidePictures(state, reader, partPath, dom) {
    const hasPart = (p) => !!state.zip.file(p);
    const rels = await readRelationships(reader, partPath);
    const scan = newScan();
    const where = place(PLACE_KIND.SLIDE);
    for (const pic of descendants(dom, NS.P, "pic")) {
      if (inFallback(pic) || isObjectPicture(pic)) continue;
      readSlidePicture(scan, partPath, where, pic, rels, hasPart);
    }
    return scan.raws.map((r) => ({
      key: r.key, part: r.part, order: r.order, descr: r.descr, decorative: r.decorative, elements: r.elements,
      fingerprint: fingerprintOf(r.shapeId, r.name, r.mediaPart, r.part, r.order),
    }));
  }

  /** The stored bytes of one listed picture, counted against the one-picture cap. */
  async function mediaBytes(pkg, key) {
    const state = stateOf(pkg);
    if (!state.index) await pictures(pkg);
    if (!state.index.has(key)) throw fail(REFUSAL.PICTURE_NOT_FOUND, `No picture ${key}.`);
    const mediaPart = state.index.get(key);
    if (!mediaPart) throw fail(REFUSAL.PICTURE_NOT_FOUND, `Picture ${key} has no stored file.`);
    return readEntry(state.zip.file(mediaPart), { n: 0 }, state.caps.maxMediaBytes);
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  if (typeof OF.pictures === "function") {
    logWarn("OfficeFiles.pictures is already published; keeping the first one");
  } else {
    OF.pictures = pictures;
    OF.mediaBytes = mediaBytes;
    OF.PLACE_KIND = PLACE_KIND;
    OF.OTHER_KIND = OTHER_KIND;
    /** For office-write.js only; not part of the public API. */
    OF.locators = Object.freeze({ word: locateWordPictures, pptx: locateSlidePictures });
  }
})();
