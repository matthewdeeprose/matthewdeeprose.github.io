/**
 * Office files - fixes (OA-13)
 *
 * OfficeFiles.fixes.emptyHeadings(pkg, { date? }) is the first fix code makes by itself: a Word paragraph that is a heading and holds
 * nothing (the paragraphs office-checks.js reports as W06) loses the heading style it carries, so a screen reader stops saying
 * "heading level 2" with nothing after it. Matthew's ruling of 14 December 2026: "empty headings, remove the style".
 * Returns { bytes, fixed: [{ paragraph }], kept: [{ paragraph, reason }] }. `bytes` is a NEW file (the original is never changed) or
 * null when nothing needed fixing. `paragraph` counts body paragraphs from 1 in document order, exactly as OfficeFiles.checks does.
 *
 * WHAT IT CHANGES: the paragraph's own w:pStyle and its own w:outlineLvl (direct children of its w:pPr), cut from the raw text of
 * word/document.xml as spans. Nothing is re-serialised, nothing inside w:pPrChange is touched, an emptied <w:pPr></w:pPr> stays as
 * it is, and no w:spacing is written (the line's spacing may change; the ruling accepts that).
 *
 * WHAT IT LEAVES (reported in `kept`, first matching reason of OfficeFiles.FIX_KEPT, in this order): a field (FIELD), a bookmark
 * (BOOKMARK), the paragraph's own w:numPr (NUMBERED), a tracked change to the paragraph or its mark (TRACKED), or a heading level
 * that would survive the removal because the default paragraph style is itself a heading (DEFAULT_STYLE).
 *
 * THE SIX STEPS of office-write.js are followed: a fresh copy of the original bytes, the scan checked against the DOM, the splice,
 * the part parsed again, every other entry keeping its bytes and compression method, and a read-back that refuses the WHOLE file
 * (READ_BACK_FAILED, no bytes) unless: the paragraph count is equal; W06 fell by exactly the number fixed; every other heading has
 * the same number, level and text; document.xml is the original with exactly the removed spans cut; every other entry is identical.
 *
 * NO PAGE LOADS THIS FILE YET (OA-13). Requires office-package.js, office-pictures.js, office-write.js (OfficeFiles.writeKit) and
 * office-checks.js (OfficeFiles.checksKit and OfficeFiles.checks) to be loaded first; if one is missing, nothing is published.
 *
 * @version 1.0.0 (OA-13)
 * @date 15 December 2026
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
      console.error(`[OfficeFilesFixes ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[OfficeFilesFixes WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[OfficeFilesFixes INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[OfficeFilesFixes DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // DEPENDENCIES
  // ============================================================================

  const OF = window.OfficeFiles;
  if (!OF || !OF.internals || typeof OF.open !== "function" || typeof OF.checks !== "function" || !OF.writeKit || !OF.checksKit) {
    logError("office-package.js, office-pictures.js, office-write.js and office-checks.js must be loaded before office-fixes.js; nothing was published");
    return;
  }
  const { NS, REFUSAL, PACKAGE_KIND, fail, stateOf, createReader, parseXml, descendants, children, child, hasAncestor, inFallback } = OF.internals;
  const { scanAgainstDom, applyEdits, encodeUtf8, compressionOf, refuseOtherEncoding, UTF8_BOM, DEFAULT_COMPRESSION } = OF.writeKit;
  const { readStyles, headingLevel, paragraphText, holdsSomething } = OF.checksKit;

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const PART = Object.freeze({ BODY: "word/document.xml", STYLES: "word/styles.xml" });

  /** Why an empty heading was left alone. */
  const FIX_KEPT = Object.freeze({
    FIELD: "FIELD",
    BOOKMARK: "BOOKMARK",
    NUMBERED: "NUMBERED",
    TRACKED: "TRACKED",
    DEFAULT_STYLE: "DEFAULT_STYLE",
  });

  const FIELD_ELEMENTS = Object.freeze(["fldSimple", "fldChar", "instrText"]);
  const BOOKMARK_ELEMENTS = Object.freeze(["bookmarkStart", "bookmarkEnd"]);
  /** A tracked insert or delete on the paragraph mark lives in w:pPr/w:rPr. */
  const MARK_CHANGES = Object.freeze(["ins", "del"]);
  /** The two direct children of a paragraph's w:pPr that give it a heading level of its own. */
  const OWN_LEVEL_ELEMENTS = Object.freeze(["pStyle", "outlineLvl"]);
  const W06_ID = "W06";

  // ============================================================================
  // READING THE BODY (the same definition of a paragraph as office-checks.js)
  // ============================================================================

  const isDate = (v) => Object.prototype.toString.call(v) === "[object Date]";
  const hasAny = (el, names) => names.some((l) => descendants(el, NS.W, l).length > 0);

  /** Every body paragraph in document order, counted from 1, with its words and heading level (text boxes and fallbacks excluded). */
  function readParagraphs(styles, dom) {
    return descendants(dom, NS.W, "p")
      .filter((p) => !hasAncestor(p, NS.W, "txbxContent") && !inFallback(p))
      .map((p, i) => ({ el: p, number: i + 1, text: paragraphText(p), level: headingLevel(styles, p) }));
  }

  /** Why an empty heading must stay as it is, or null when its style can go. The first matching reason, in the order of FIX_KEPT. */
  function keptReason(p, styles) {
    const pPr = child(p.el, NS.W, "pPr");
    if (hasAny(p.el, FIELD_ELEMENTS)) return FIX_KEPT.FIELD;
    if (hasAny(p.el, BOOKMARK_ELEMENTS)) return FIX_KEPT.BOOKMARK;
    if (child(pPr, NS.W, "numPr")) return FIX_KEPT.NUMBERED;
    if (child(pPr, NS.W, "pPrChange")) return FIX_KEPT.TRACKED;
    if (MARK_CHANGES.some((l) => child(child(pPr, NS.W, "rPr"), NS.W, l))) return FIX_KEPT.TRACKED;
    // The level the paragraph would still have with its own style and outline level gone: the default paragraph style's.
    if (headingLevel(styles, null) !== null) return FIX_KEPT.DEFAULT_STYLE;
    return null;
  }

  /** The raw-text spans of a paragraph's own w:pStyle and w:outlineLvl (direct children of its w:pPr only, never w:pPrChange's). */
  function removalSpans(scan, p) {
    const pPr = child(p.el, NS.W, "pPr");
    return OWN_LEVEL_ELEMENTS.flatMap((l) => children(pPr, NS.W, l)).map((el) => scan.spans[scan.indexOf.get(el)]);
  }

  const w06Count = (result) => {
    const found = result.problems.find((q) => q.ruleId === W06_ID);
    return found ? found.count : 0;
  };

  // ============================================================================
  // THE READ-BACK
  // ============================================================================

  const headingsOf = (paragraphs) => paragraphs.filter((q) => q.level !== null).map((q) => ({ number: q.number, level: q.level, text: q.text }));

  /** True when every file entry of `a` is in `b` with the same bytes, and the reverse, apart from `skip`. */
  async function sameEntries(a, b, skip) {
    const names = (zip) => Object.values(zip.files).filter((e) => !e.dir && e.name !== skip).map((e) => e.name).sort();
    const left = names(a);
    const right = names(b);
    if (JSON.stringify(left) !== JSON.stringify(right)) return false;
    for (const name of left) {
      const x = await a.file(name).async("uint8array");
      const y = await b.file(name).async("uint8array");
      if (x.length !== y.length) return false;
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    }
    return true;
  }

  /** Open the new bytes and check every condition. Anything short of all of them refuses the whole file. */
  async function readBack(state, freshState, newBytes, ctx) {
    const reopened = await OF.open(newBytes, { deps: state.deps, caps: state.caps });
    const reopenedState = stateOf(reopened);
    const reader = createReader(reopenedState);
    const raw = await reader.bytes(PART.BODY);
    const afterText = new state.deps.TextDecoder("utf-8").decode(raw);
    const afterDom = parseXml(state.deps.DOMParser, afterText, PART.BODY);
    const afterParas = readParagraphs(readStyles(await reader.xml(PART.STYLES)), afterDom);

    // The original text with exactly the removed spans cut, built by its own loop (it shares no code with applyEdits).
    let expectedText = "";
    let at = 0;
    for (const cut of ctx.cuts.slice().sort((x, y) => x.start - y.start)) {
      expectedText += ctx.text.slice(at, cut.start);
      at = cut.end;
    }
    expectedText += ctx.text.slice(at);

    const fixedNumbers = new Set(ctx.fixedParas.map((p) => p.number));
    const beforeHeadings = headingsOf(ctx.beforeParas.filter((p) => !fixedNumbers.has(p.number)));
    const afterHeadings = headingsOf(afterParas);
    const w06After = w06Count(await OF.checks(reopened));

    const problems = [];
    if (afterParas.length !== ctx.beforeParas.length) problems.push("the paragraph count changed");
    if (w06After !== ctx.w06Before - ctx.fixedParas.length) problems.push("W06 did not fall by the number fixed");
    if (JSON.stringify(afterHeadings) !== JSON.stringify(beforeHeadings)) problems.push("a heading that was not fixed changed");
    if (afterText !== expectedText) problems.push("document.xml is not the original with the removed spans cut");
    if (!(await sameEntries(freshState.zip, reopenedState.zip, PART.BODY))) problems.push("another entry changed");
    if (problems.length) throw fail(REFUSAL.READ_BACK_FAILED, `The fixed file did not read back as expected: ${problems.join("; ")}.`);
  }

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  /**
   * @param {object} pkg a package returned by OfficeFiles.open (anything else is BAD_INPUT; so is a PowerPoint file)
   * @param {{ date?: Date }} [options] a fixed date makes two calls give the same bytes
   * @returns {Promise<{ bytes: Uint8Array|null, fixed: Array<{paragraph: number}>, kept: Array<{paragraph: number, reason: string}> }>}
   */
  async function emptyHeadings(pkg, options) {
    const state = stateOf(pkg);
    if (state.kind !== PACKAGE_KIND.DOCX) throw fail(REFUSAL.BAD_INPUT, "Only a Word file can have an empty heading fixed.");
    const date = options && isDate(options.date) ? options.date : new Date();

    // Step 1: a fresh copy of the original bytes, so the package the caller holds is never changed.
    const freshPkg = await OF.open(state.original, { deps: state.deps, caps: state.caps });
    const freshState = stateOf(freshPkg);
    const reader = createReader(freshState);
    const raw = await reader.bytes(PART.BODY);
    if (raw === null) throw fail(REFUSAL.NOT_OFFICE, "The file has no main document part.");
    const hasBom = UTF8_BOM.every((b, i) => raw[i] === b);
    const text = new freshState.deps.TextDecoder("utf-8").decode(raw);
    const dom = parseXml(freshState.deps.DOMParser, text, PART.BODY);
    const styles = readStyles(await reader.xml(PART.STYLES));
    const beforeParas = readParagraphs(styles, dom);
    const w06Before = w06Count(await OF.checks(freshPkg));

    // Which empty headings lose their style and which stay. The candidates are the paragraphs W06 reports: a heading with no
    // words and no drawing, picture, object, equation, footnote or endnote reference or symbol (OA-13b).
    const candidates = beforeParas.filter((p) => p.level !== null && !p.text && !holdsSomething(p.el));
    const kept = [];
    const fixedParas = [];
    for (const p of candidates) {
      const reason = keptReason(p, styles);
      if (reason) kept.push({ paragraph: p.number, reason });
      else fixedParas.push(p);
    }
    if (!fixedParas.length) {
      logInfo(`nothing to fix: ${kept.length} empty heading(s) kept`);
      return { bytes: null, fixed: [], kept };
    }

    // Steps 2 to 5: the scan must agree with the parse, then the spans are cut from the raw text and the result parsed again.
    refuseOtherEncoding(PART.BODY, text);
    const scan = scanAgainstDom(PART.BODY, text, dom);
    const toEdit = fixedParas;
    const cuts = [];
    for (const p of toEdit) {
      const spans = removalSpans(scan, p);
      for (const s of spans) cuts.push({ start: s.openStart, end: s.end });
    }
    const spliced = applyEdits(text, cuts.map((c) => ({ start: c.start, end: c.end, text: "" })));
    parseXml(freshState.deps.DOMParser, spliced, PART.BODY);
    const body = encodeUtf8(spliced);
    const bodyBytes = hasBom ? Uint8Array.from([...UTF8_BOM, ...body]) : body;

    // Every other entry keeps its own compression method, read now, before the body is replaced.
    const zip = freshState.zip;
    const methodOf = new Map(Object.values(zip.files).map((entry) => [entry.name, compressionOf(entry)]));
    const old = zip.file(PART.BODY);
    zip.file(PART.BODY, bodyBytes, {
      date,
      createFolders: false,
      compression: methodOf.get(PART.BODY) || DEFAULT_COMPRESSION,
      unixPermissions: old.unixPermissions,
      dosPermissions: old.dosPermissions,
      comment: old.comment,
    });
    for (const entry of Object.values(zip.files)) {
      if (entry.name === PART.BODY) continue;
      const method = methodOf.get(entry.name);
      if (method) entry.options.compression = method;
    }
    const bytes = await zip.generateAsync({ type: "uint8array", compression: DEFAULT_COMPRESSION });

    // Step 6: the read-back, against a SECOND fresh copy of the original (the first one's zip was just changed).
    const comparison = stateOf(await OF.open(state.original, { deps: state.deps, caps: state.caps }));
    await readBack(state, comparison, bytes, { text, cuts, fixedParas, beforeParas, w06Before });

    logInfo(`fixed ${fixedParas.length} empty heading(s), kept ${kept.length}`);
    return { bytes, fixed: fixedParas.map((p) => ({ paragraph: p.number })), kept };
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  if (OF.fixes) {
    logWarn("OfficeFiles.fixes is already published; keeping the first one");
  } else {
    OF.fixes = Object.freeze({ emptyHeadings });
    OF.FIX_KEPT = FIX_KEPT;
  }
})();
