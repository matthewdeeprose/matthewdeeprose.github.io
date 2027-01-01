/**
 * MathPix PowerPoint mend (PW-2)
 *
 * window.MathPixPptxMend.mend(blob, options) gives a converted PowerPoint file what the converter
 * leaves out, using only what the text that was sent makes certain:
 *   - each picture's description or decorative mark, matched by the picture's own bytes;
 *   - a title on each slide, from the document's own headings (the heading's own box becomes the
 *     title; a slide that carries on gets a title above the slide, out of sight), or from the
 *     document's name when no heading comes before the slide;
 *   - a file title, chosen by the same rule as for a Word file;
 *   - a number of its own for every shape.
 *
 * ALL OR NOTHING: the result is read back against the plan. On any difference, any error, a missing
 * or slow Office module, the blob given is returned unchanged. It never throws and never speaks.
 * The office-files/ scripts are another lane's: loaded (by mathpix-docx-finish.js's loader) and
 * called, never edited.
 *
 * @version 1.0.0
 * @date 31 December 2026
 */
(function () {
  "use strict";

  // Logging configuration
  const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }

  function logError(message, ...args) {
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[PptxMend]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[PptxMend]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[PptxMend]", message, ...args);
  }

  // =========================================================================
  // Constants
  // =========================================================================

  /** How long the whole step (loading, writing and reading back) may take before the file goes out as it is. */
  const TIMEOUT_MS = 15000;

  const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

  const NS = Object.freeze({
    p: "http://schemas.openxmlformats.org/presentationml/2006/main",
    a: "http://schemas.openxmlformats.org/drawingml/2006/main",
    m: "http://schemas.openxmlformats.org/officeDocument/2006/math",
    r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    mc: "http://schemas.openxmlformats.org/markup-compatibility/2006",
    dc: "http://purl.org/dc/elements/1.1/",
  });

  const EMU_PER_PT = 12700;
  /** Where an added title sits, in points: above the slide, so nothing on it moves. */
  const OFF_SLIDE = Object.freeze({ x: 120, y: -60, w: 720, h: 36 });
  /** What every run in the converter's deck already says; the text sent names no language. */
  const DECK_LANG = "en-US";

  /** A picture whose bytes the text holds. Any other address is never fetched. */
  const DATA_IMAGE_RE = /^data:image\/[a-z+]+;base64,([A-Za-z0-9+/=]+)/;
  const SHAPE_NAMES = ["sp", "pic", "graphicFrame", "grpSp", "cxnSp"];
  const GRP_PROPERTIES_END_RE = /(<p:grpSpPr\s*\/>|<\/p:grpSpPr>)/;

  const LAYOUT_TITLE =
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title placeholder"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="1524000" y="457200"/><a:ext cx="9144000" cy="457200"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>';

  // =========================================================================
  // What the text sent says
  // =========================================================================

  async function shaOf(bytes) {
    const digest = await window.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function bytesOfBase64(base64) {
    const binary = window.atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }

  /** Every picture in the text, in order, read the one way the alt text plan reads it. */
  function picturesIn(mmd) {
    const read = window.MathPixDocxAltText?.picturesOfMMD;
    if (!read) throw new Error("the picture reader is not there");
    return read(mmd);
  }

  /** For a caller with no picture registry: only what the text's own markup says, never decorative. */
  function expectedFromText(mmd) {
    const alts = picturesIn(mmd).map((p) => p.alt);
    return { alts, decorative: alts.map(() => false) };
  }

  /**
   * Picture bytes to what the text holds for them. A picture sent as a web address has no bytes
   * here, so it is counted and left as the converter made it.
   * @param {string} bodyMmd - the text posted to the converter
   * @param {{alts: Array, decorative: boolean[]}} expected - one entry for each picture in the text
   */
  async function picturePlan(bodyMmd, expected) {
    const sent = picturesIn(bodyMmd);
    if (sent.length !== expected.alts.length) {
      return { ok: false, reason: `text sent holds ${sent.length} pictures, the plan ${expected.alts.length}` };
    }
    const byHash = new Map();
    let web = 0;
    let webDescribed = 0;
    for (let i = 0; i < sent.length; i++) {
      const alt = expected.alts[i];
      const data = DATA_IMAGE_RE.exec(sent[i].url);
      if (!data) {
        web++;
        if (expected.decorative[i] || (typeof alt === "string" && alt !== "")) webDescribed++;
        continue;
      }
      const hash = await shaOf(bytesOfBase64(data[1]));
      let want = { kind: "leave" };
      if (alt !== null && typeof alt !== "object") {
        if (expected.decorative[i]) want = { kind: "decorative" };
        else if (alt !== "") want = { kind: "alt", text: alt };
      }
      // The same bytes with two different answers cannot be told apart in the deck, so neither is touched.
      const before = byHash.get(hash);
      if (!before) byHash.set(hash, want);
      else if (JSON.stringify(before) !== JSON.stringify(want)) byHash.set(hash, { kind: "leave", conflict: true });
    }
    return { ok: true, byHash, web, webDescribed };
  }

  const normalise = (s) =>
    s
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\\([&%#_])/g, "$1")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();

  /** The document's own headings, in order, outside fenced code. */
  function headingsOf(sourceMmd) {
    const out = [];
    let fence = false;
    for (const line of sourceMmd.split("\n")) {
      if (/^\s*```/.test(line)) {
        fence = !fence;
        continue;
      }
      if (fence) continue;
      const md = /^(#{1,6})\s+(.*\S)\s*$/.exec(line);
      const tex = /^\\(?:sub)*section\*?\{(.*)\}\s*$/.exec(line.trim());
      const text = md ? md[2] : tex ? tex[1] : null;
      if (text !== null) out.push({ text: text.replace(/\\([&%#_])/g, "$1"), key: normalise(text) });
    }
    return out;
  }

  // =========================================================================
  // Reading a deck
  // =========================================================================

  const parse = (xml) => new window.DOMParser().parseFromString(xml, "application/xml");
  const all = (el, ns, name) => Array.from(el.getElementsByTagNameNS(ns, name));
  const first = (el, ns, name) => el.getElementsByTagNameNS(ns, name)[0] || null;
  const elementChildren = (el) => Array.from(el.childNodes).filter((n) => n.nodeType === 1);

  /** Top-level shapes in file order; AlternateContent is read through its Choice. */
  function topShapes(doc) {
    const out = [];
    for (const el of elementChildren(first(doc, NS.p, "spTree"))) {
      if (el.namespaceURI === NS.mc && el.localName === "AlternateContent") {
        out.push(...elementChildren(first(el, NS.mc, "Choice")));
      } else if (SHAPE_NAMES.includes(el.localName)) out.push(el);
    }
    return out;
  }

  function paragraphText(paragraph) {
    let text = "";
    const walk = (n) => {
      if (n.nodeType !== 1) return;
      if ((n.namespaceURI === NS.a || n.namespaceURI === NS.m) && n.localName === "t") {
        text += n.textContent;
        return;
      }
      if (n.namespaceURI === NS.mc && n.localName === "Fallback") return;
      for (const child of Array.from(n.childNodes)) walk(child);
    };
    walk(paragraph);
    return text;
  }

  function readShape(el) {
    const properties = first(el, NS.p, "cNvPr");
    const placeholder = first(el, NS.p, "ph");
    const table = first(el, NS.a, "tbl");
    return {
      kind: el.localName,
      id: properties?.getAttribute("id") ?? null,
      ph: placeholder ? placeholder.getAttribute("type") || "body" : null,
      paras: all(el, NS.a, "p").map((p) => {
        const runs = all(p, NS.a, "rPr");
        return { text: paragraphText(p), bold: runs.length > 0 && runs.every((r) => r.getAttribute("b") === "1") };
      }),
      table: table
        ? all(table, NS.a, "tr").map((tr) => all(tr, NS.a, "tc").map((tc) => all(tc, NS.a, "p").map(paragraphText).join(" ")))
        : null,
    };
  }

  /** Slide order is the order of p:sldIdLst, not the file numbers. */
  async function slidePaths(zip) {
    const presentation = parse(await zip.file("ppt/presentation.xml").async("string"));
    const rels = parse(await zip.file("ppt/_rels/presentation.xml.rels").async("string"));
    const byId = new Map(Array.from(rels.getElementsByTagName("Relationship")).map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
    return all(presentation, NS.p, "sldId").map((s) => "ppt/" + byId.get(s.getAttributeNS(NS.r, "id")).replace(/^\/?(ppt\/)?/, ""));
  }

  async function slidesOf(bytes) {
    const zip = await window.JSZip.loadAsync(bytes);
    const slides = [];
    for (const path of await slidePaths(zip)) {
      const xml = await zip.file(path).async("string");
      slides.push({ path, xml, shapes: topShapes(parse(xml)).map(readShape) });
    }
    return { zip, slides };
  }

  const wordsOf = (slide) =>
    slide.shapes.flatMap((sh) => (sh.table ? sh.table.flat() : sh.paras.map((p) => p.text))).filter((t) => t !== "");
  const textOfShape = (shape) => shape.paras.map((p) => p.text).join("");

  // =========================================================================
  // Titles
  // =========================================================================

  /** A group of slides that would share a title is told apart: "Resistors", "Resistors (2 of 3)". */
  function numberTitles(rows) {
    const groups = new Map();
    for (const row of rows) {
      if (!row.words) continue;
      const key = normalise(row.words);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    for (const group of groups.values()) {
      group.forEach((row, i) => {
        // A document-name title is numbered from the first: "Thermofluids (1 of 5)".
        const bare = group.length === 1 || (i === 0 && !row.fromName);
        row.title = bare ? row.words : `${row.words} (${i + 1} of ${group.length})`;
        row.how = i === 0 && row.opens ? "heading" : "added";
      });
    }
  }

  /**
   * Which title each slide gets, or why it gets none.
   * @param {Array<{shapes: Object[]}>} slides
   * @param {Array<{text:string, key:string}>} headings
   * @param {string|null} documentTitle - for a slide with no heading before it
   */
  function titlePlan(slides, headings, documentTitle) {
    let next = 0; // the next heading not yet found in the deck
    let inForce = -1; // index of the last heading found
    const found = new Set();
    const rows = slides.map((slide) => {
      const content = slide.shapes.filter((sh) => sh.kind !== "sp" || sh.paras.some((p) => p.text.trim()));
      const atTop = inForce;
      let opening = -1;
      let openingIndex = -1;
      slide.shapes.forEach((sh, index) => {
        if (sh.kind !== "sp") return;
        const paras = sh.paras.filter((p) => p.text.trim());
        if (paras.length !== 1 || !paras[0].bold) return;
        const j = headings.findIndex((h, k) => k >= next && h.key === normalise(paras[0].text));
        if (j < 0) return;
        found.add(j);
        next = j + 1;
        inForce = j;
        if (sh === content[0]) {
          opening = j;
          openingIndex = index;
        }
      });
      if (slide.shapes.some((sh) => sh.ph === "title")) return { skip: "already has a title box" };
      if (opening >= 0) return { heading: opening, opens: true, shapeIndex: openingIndex };
      return { heading: atTop };
    });

    for (const row of rows) {
      if (row.skip) continue;
      if (row.opens) row.words = headings[row.heading].text;
      else if (row.heading < 0) {
        if (documentTitle) Object.assign(row, { words: documentTitle, fromName: true });
        else row.skip = "no heading comes before it, and there is no usable name";
      } else if (row.heading + 1 < headings.length && !found.has(row.heading + 1)) {
        // A slide that carries on is only certain if no unfound heading lies before the next found one.
        row.skip = "a later heading was not found, so its section is not certain";
      } else row.words = headings[row.heading].text;
    }
    numberTitles(rows);
    return rows;
  }

  const xmlEscape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const emu = (points) => Math.round(points * EMU_PER_PT);

  function titleBoxXml(id, title) {
    return (
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Title"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>` +
      `<p:spPr><a:xfrm><a:off x="${emu(OFF_SLIDE.x)}" y="${emu(OFF_SLIDE.y)}"/><a:ext cx="${emu(OFF_SLIDE.w)}" cy="${emu(OFF_SLIDE.h)}"/></a:xfrm></p:spPr>` +
      `<p:txBody><a:bodyPr><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="l"/><a:r><a:rPr lang="${DECK_LANG}" sz="1800" dirty="0"/><a:t>${xmlEscape(title)}</a:t></a:r></a:p></p:txBody></p:sp>`
    );
  }

  /** Turn the heading's own box into the title box: same place, same words, left aligned as before. */
  const markAsTitle = (xml) =>
    xml.replace(/<p:nvPr\s*\/>/, '<p:nvPr><p:ph type="title"/></p:nvPr>').replace(/<a:pPr(?![^>]*\balgn=)/, '<a:pPr algn="l"');

  /** The top-level shapes of a slide's XML text, in the order topShapes reads them. */
  function shapeSpans(xml) {
    return [...xml.matchAll(/<p:(sp|pic|graphicFrame|grpSp|cxnSp)>[\s\S]*?<\/p:\1>/g)]
      .filter((m) => !/<mc:Fallback>(?![\s\S]*<\/mc:Fallback>)/.test(xml.slice(0, m.index)))
      .map((m) => ({ start: m.index, end: m.index + m[0].length, text: m[0] }));
  }

  const SHAPE_ID_RE = /(<p:cNvPr\b[^>]*?\bid=")(\d+)(")/g;
  const renumberIds = (xml) => {
    let n = 0;
    return xml.replace(SHAPE_ID_RE, (match, before, id, after) => `${before}${++n}${after}`);
  };
  const hasDuplicateIds = (xml) => {
    const ids = [...xml.matchAll(SHAPE_ID_RE)].map((m) => m[2]);
    return new Set(ids).size !== ids.length;
  };

  // =========================================================================
  // Reading the result back
  // =========================================================================

  async function listedPictures(of, pkg) {
    const listed = await of.pictures(pkg);
    const out = [];
    for (const picture of listed.pictures || listed) {
      const media = await of.mediaBytes(pkg, picture.key);
      const bytes = media?.bytes ?? media;
      out.push({ ...picture, hash: bytes ? await shaOf(bytes) : null });
    }
    return out;
  }

  async function checkCounts(of, bytes) {
    const result = await of.checks(await of.open(bytes, "deck.pptx"));
    return Object.fromEntries(result.problems.map((p) => [p.ruleId, p.count]));
  }

  /** Read the result again, from scratch, and say every way it differs from what was asked. */
  async function readBack(of, original, mended, plan, rows, fileTitle) {
    const problems = [];
    const before = await slidesOf(original);
    const after = await slidesOf(mended);
    if (before.slides.length !== after.slides.length) return ["slide count changed"];

    // As many strangers as there are web addresses; with any, every other answer must be found.
    let strangers = 0;
    const found = new Set();
    for (const p of await listedPictures(of, await of.open(mended, "deck.pptx"))) {
      const want = plan.byHash.get(p.hash);
      if (want) found.add(p.hash);
      if (!want) strangers++;
      else if (want.kind === "alt" && p.descr !== want.text) problems.push(`wrong or missing description on ${p.name}`);
      else if (want.kind === "decorative" && !p.decorative) problems.push(`decorative mark missing on ${p.name}`);
      else if (want.kind === "leave" && (p.descr || p.decorative)) problems.push(`a picture that should be untouched was changed (${p.name})`);
    }
    if (strangers > plan.web) problems.push("a picture that is not in the text sent");
    if (plan.web && [...plan.byHash].some(([hash, want]) => want.kind !== "leave" && !found.has(hash))) {
      problems.push("a described picture is not in the deck");
    }

    const titles = [];
    after.slides.forEach((slide, i) => {
      const row = rows[i];
      const old = wordsOf(before.slides[i]);
      const now = wordsOf(slide);
      if (row.title && row.how === "added" && now.includes(row.title)) now.splice(now.indexOf(row.title), 1);
      if (JSON.stringify(old) !== JSON.stringify(now)) problems.push(`words changed on slide ${i + 1}`);
      if (row.title) {
        const boxes = slide.shapes.filter((sh) => sh.ph === "title");
        const text = boxes.length === 1 ? textOfShape(boxes[0]) : null;
        const asPlanned = text !== null && (row.how === "added" ? text === row.title : normalise(text) === normalise(row.title));
        if (!asPlanned) problems.push(`title not as planned on slide ${i + 1}`);
        else titles.push(normalise(text));
      }
      if (hasDuplicateIds(slide.xml)) problems.push(`duplicate shape ids on slide ${i + 1}`);
    });
    if (new Set(titles).size !== titles.length) problems.push("two slides have the same title");

    for (const [name, file] of Object.entries(after.zip.files)) {
      if (file.dir || !/\.(xml|rels)$/.test(name)) continue;
      if (parse(await file.async("string")).getElementsByTagName("parsererror").length) problems.push(`${name} does not parse`);
    }
    if (fileTitle) {
      const core = await after.zip.file("docProps/core.xml")?.async("string");
      const written = core ? first(parse(core), NS.dc, "title")?.textContent : null;
      if (written !== fileTitle) problems.push("the file title does not read back");
    }
    const was = await checkCounts(of, original);
    const is = await checkCounts(of, mended);
    for (const [id, n] of Object.entries(is)) {
      if (n > (was[id] || 0)) problems.push(`shipped check ${id} reports more (${was[id] || 0} to ${n})`);
    }
    return problems;
  }

  // =========================================================================
  // The mend
  // =========================================================================

  /** Descriptions and decorative marks, with the Office writer as it is. */
  async function writePictures(of, bytes, plan, date, report) {
    const pkg = await of.open(bytes, "deck.pptx");
    let queued = 0;
    const counts = { inDeck: 0, described: 0, decorative: 0, leftAlone: 0, unmatched: 0 };
    for (const p of await listedPictures(of, pkg)) {
      counts.inDeck++;
      const want = plan.byHash.get(p.hash);
      if (!want) counts.unmatched++;
      else if (want.kind === "alt") {
        counts.described++;
        if (p.descr !== want.text) {
          of.setAlt(pkg, p.key, want.text);
          queued++;
        }
      } else if (want.kind === "decorative") {
        counts.decorative++;
        if (!p.decorative) {
          of.setDecorative(pkg, p.key, true);
          queued++;
        }
      } else counts.leftAlone++;
    }
    report.pictures = counts;
    if (!queued) return bytes;
    const out = await of.write(pkg, { date });
    if (out.skipped.length) report.problems.push(`the Office writer skipped ${out.skipped.length} picture(s)`);
    return new Uint8Array(out.bytes);
  }

  /** Slide titles and shape numbers. The converter's one layout has no title box, so this is our own step. */
  async function writeTitles(bytes, headings, documentTitle, date) {
    const { zip, slides } = await slidesOf(bytes);
    const rows = titlePlan(slides, headings, documentTitle);
    let changed = false;
    for (const [i, slide] of slides.entries()) {
      const row = rows[i];
      let xml = slide.xml;
      if (row.title && row.how === "heading") {
        const span = shapeSpans(xml)[row.shapeIndex];
        xml = xml.slice(0, span.start) + markAsTitle(span.text) + xml.slice(span.end);
      } else if (row.title) {
        xml = xml.replace(GRP_PROPERTIES_END_RE, (m) => m + titleBoxXml(9000, row.title));
      }
      if (xml !== slide.xml || hasDuplicateIds(xml)) {
        zip.file(slide.path, renumberIds(xml), { date });
        changed = true;
      }
    }
    if (rows.some((r) => r.title)) {
      const masters = Object.keys(zip.files).filter((n) => /^ppt\/(slideLayouts\/slideLayout|slideMasters\/slideMaster)\d+\.xml$/.test(n));
      for (const name of masters) {
        const xml = await zip.file(name).async("string");
        if (/<p:ph\b[^>]*type="title"/.test(xml)) continue;
        zip.file(name, xml.replace(GRP_PROPERTIES_END_RE, (m) => m + LAYOUT_TITLE), { date });
        changed = true;
      }
    }
    const out = changed ? await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }) : bytes;
    return { bytes: out, rows };
  }

  async function attempt(original, options, report) {
    const load = options.load || window.MathPixDocxFinish?.loadModules;
    if (!load) throw new Error("the Office loader is not there");
    const { bodyMmd, sourceMmd } = options;
    // Read before anything can fail, so a failure knows whether descriptions were owed.
    const expected = options.expected || expectedFromText(bodyMmd);
    report.textDescribed = expected.alts.some((alt) => typeof alt === "string" && alt !== "");
    const of = await load();
    const date = options.date || new Date();

    const plan = await picturePlan(bodyMmd, expected);
    if (!plan.ok) {
      report.problems.push(plan.reason);
      return original;
    }
    report.webLeft = plan.web;
    report.webDescribed = plan.webDescribed;
    // WX-1's rule, for the file's title and for a slide with no heading before it.
    const documentTitle = window.MathPixDocxFinish?.titleFrom(bodyMmd, options.documentName).title ?? null;

    let bytes = await writePictures(of, original, plan, date, report);
    const titled = await writeTitles(bytes, headingsOf(sourceMmd), documentTitle, date);
    bytes = titled.bytes;
    report.titles = titled.rows.map((r) => ({ title: r.title ?? null, how: r.how ?? null, skipped: r.skip ?? null }));

    let fileTitle = null;
    if (documentTitle) {
      const pkg = await of.open(bytes, "deck.pptx");
      const result = await of.answerFixes.apply(pkg, { title: documentTitle }, { date });
      if (result.bytes) {
        bytes = new Uint8Array(result.bytes);
        fileTitle = documentTitle;
      } else report.kept.push(...result.kept.map((k) => `file title: ${k.reason}`));
    }
    report.fileTitle = fileTitle;

    if (bytes === original) return original;
    report.problems.push(...(await readBack(of, original, bytes, plan, titled.rows, fileTitle)));
    return report.problems.length ? original : bytes;
  }

  /**
   * @param {Blob} blob - the PowerPoint file as the converter sent it
   * @param {Object} options
   * @param {string} options.bodyMmd - the text posted to the converter
   * @param {string} options.sourceMmd - the same copy before the pictures were embedded
   * @param {Object} [options.expected] - MathPixDocxAltText.expectedAltsFromMMD over sourceMmd;
   *   left out, the descriptions are read from bodyMmd's own markup
   * @param {string} [options.documentName]
   * @param {Date} [options.date] - a fixed date gives the same bytes each time
   * @param {number} [options.timeoutMs]
   * @param {Function} [options.load] - resolves to an OfficeFiles (tests)
   * @returns {Promise<{blob: Blob, failed: boolean, partial: boolean, report: Object}>} `blob` is the
   *   one given unless mended. `failed` is true when descriptions were owed and could not be added;
   *   `partial` when the rest was done but a described picture sent as a web address was left.
   */
  async function mend(blob, options) {
    const report = { delivered: "original", pictures: {}, titles: [], kept: [], problems: [] };
    // With a plan from the caller, any picture counts; without one, only a described picture.
    const owed = () => (options?.expected ? Boolean(options.expected.alts?.length) : Boolean(report.textDescribed));
    let timer = null;
    try {
      const original = new Uint8Array(await blob.arrayBuffer());
      const limit = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("took too long")), options.timeoutMs ?? TIMEOUT_MS);
      });
      const bytes = await Promise.race([attempt(original, options, report), limit]);
      if (report.problems.length) {
        logWarn("PowerPoint delivered as received:", report.problems.join("; "));
        return { blob, failed: owed(), partial: false, report };
      }
      const partial = Boolean(report.webDescribed);
      if (bytes === original) return { blob, failed: false, partial, report };
      report.delivered = "mended";
      logDebug("PowerPoint mended", report.pictures);
      return { blob: new Blob([bytes], { type: blob.type || PPTX_MIME }), failed: false, partial, report };
    } catch (error) {
      logWarn("PowerPoint delivered as received:", error?.message || error);
      report.problems.push(`error: ${error?.message || error}`);
      return { blob, failed: owed(), partial: false, report };
    } finally {
      clearTimeout(timer);
    }
  }

  if (window.MathPixPptxMend) {
    logError("MathPixPptxMend is already published; keeping the first one");
    return;
  }
  window.MathPixPptxMend = Object.freeze({ mend, titlePlan, headingsOf });
})();
