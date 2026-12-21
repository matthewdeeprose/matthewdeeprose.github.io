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
  const { readStyles, headingLevel, paragraphText, holdsSomething, colourRuns, contrastRatio } = OF.checksKit;
  const { deckColourRuns } = OF.checksKit; // OA-21: the per-run reader for a deck; absent in an older checks module, and then a deck is refused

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

  /** True when every file entry of `a` is in `b` with the same bytes, and the reverse, apart from `skip` (one name, or a list of them). */
  async function sameEntries(a, b, skip) {
    const skipped = [].concat(skip);
    const names = (zip) => Object.values(zip.files).filter((e) => !e.dir && !skipped.includes(e.name)).map((e) => e.name).sort();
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
  // TEXT COLOUR (OA-20): faint text in a Word file
  // ============================================================================
  //
  // OfficeFiles.fixes.textColour(pkg, { choices, date }). With no choices it answers what it would do: every failing pair of colours, its
  // runs, its options and whether the style offer applies. With choices it writes a plain colour on each failing run of a chosen pair (route A of
  // OA-20r), and, where the person also chose it, on the style that gives that text its colour. Only text the check failed changes.
  // Ported from the OA-20r prototype (colour.mjs, writer-proto.mjs); the contrast ratio is the checks' own, through checksKit.

  const COLOUR = Object.freeze({
    /** Above the check's own 0.25 "too close to call" band, so a fixed run is never left "not judged". */
    MARGIN: 0.3,
    NEAR_BLACK: "111111",
    NEAR_WHITE: "FAFAFA",
    BLACK: "000000",
    WHITE: "FFFFFF",
    LIGHTNESS_STEP: 0.25,
    LIGHTNESS_MAX: 100,
    SAMPLE_CHARS: 40,
    RATIO_SCALE: 100,
    GAMUT_STEPS: 30,
    HEX: /^[0-9A-F]{6}$/,
  });
  const OPTION_KIND = Object.freeze({ DARKER: "darker", LIGHTER: "lighter", NEUTRAL: "neutral" });
  const COLOUR_KEPT = Object.freeze({ TRACKED: "TRACKED", FIELD: "FIELD" });
  const BUCKET = Object.freeze({ FAILED: "failed", PASSED: "passed" });
  /** Where a style can hold a run's colour (checksKit.COLOUR_SOURCE). */
  const STYLE_SOURCES = Object.freeze(["charStyle", "paraStyle", "defaultParaStyle"]);
  const TRACKED_PARENTS = Object.freeze(["ins", "del", "moveFrom", "moveTo"]);
  /** Parts the checks do not read, whose text a style change would recolour unseen. */
  const UNREAD_STYLE_PARTS = /^word\/(header\d*|footer\d*|footnotes|endnotes|comments\w*)\.xml$/;
  /** CT_RPr order (ECMA-376 Part 1, 17.3.2.28): the children that must come AFTER w:color. A new w:color goes before the first of them. */
  const AFTER_COLOUR = new Set(["spacing", "w", "kern", "position", "sz", "szCs", "highlight", "u", "effect", "bdr", "shd", "fitText", "vertAlign", "rtl", "cs", "em", "lang", "eastAsianLayout", "specVanish", "oMath", "rPrChange"]);

  // ----- the picker: colour maths. Standard formulas (sRGB to CIE L*a*b* under D65, CIEDE2000), so their constants are the standards' own.

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const hexToRgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const rgbToHex = (rgb) => rgb.map((c) => clamp(Math.round(c), 0, 255).toString(16).padStart(2, "0")).join("").toUpperCase();
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const fromLinear = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  const D65 = [0.95047, 1, 1.08883];
  const labF = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const labFInverse = (t) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));

  function hexToLab(hex) {
    const [R, G, B] = hexToRgb(hex).map(toLinear);
    const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / D65[0];
    const y = (0.2126729 * R + 0.7151522 * G + 0.072175 * B) / D65[1];
    const z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / D65[2];
    return [116 * labF(y) - 16, 500 * (labF(x) - labF(y)), 200 * (labF(y) - labF(z))];
  }

  /** Lab to UNCLAMPED sRGB channels (0 to 255, may fall outside): the caller decides what "out of gamut" means. */
  function labToRgbRaw([L, a, b]) {
    const fy = (L + 16) / 116;
    const X = D65[0] * labFInverse(fy + a / 500);
    const Y = D65[1] * labFInverse(fy);
    const Z = D65[2] * labFInverse(fy - b / 200);
    return [fromLinear(3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z), fromLinear(-0.969266 * X + 1.8760108 * Y + 0.041556 * Z), fromLinear(0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z)];
  }
  const inGamut = (rgb) => rgb.every((c) => c >= -0.5 && c <= 255.5);

  /** CIEDE2000 between two hex colours: how different they look. */
  function deltaE(hexA, hexB) {
    const [L1, a1, b1] = hexToLab(hexA);
    const [L2, a2, b2] = hexToLab(hexB);
    const rad = Math.PI / 180;
    const C1 = Math.hypot(a1, b1);
    const C2 = Math.hypot(a2, b2);
    const Cb = (C1 + C2) / 2;
    const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
    const a1p = a1 * (1 + G);
    const a2p = a2 * (1 + G);
    const C1p = Math.hypot(a1p, b1);
    const C2p = Math.hypot(a2p, b2);
    const hueOf = (b, a) => (b === 0 && a === 0 ? 0 : (Math.atan2(b, a) / rad + 360) % 360);
    const h1p = hueOf(b1, a1p);
    const h2p = hueOf(b2, a2p);
    const dLp = L2 - L1;
    const dCp = C2p - C1p;
    let dhp = 0;
    if (C1p * C2p !== 0) {
      dhp = h2p - h1p;
      if (dhp > 180) dhp -= 360;
      else if (dhp < -180) dhp += 360;
    }
    const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
    const Lbp = (L1 + L2) / 2;
    const Cbp = (C1p + C2p) / 2;
    let hbp = h1p + h2p;
    if (C1p * C2p !== 0) {
      if (Math.abs(h1p - h2p) <= 180) hbp = (h1p + h2p) / 2;
      else hbp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
    }
    const T = 1 - 0.17 * Math.cos((hbp - 30) * rad) + 0.24 * Math.cos(2 * hbp * rad) + 0.32 * Math.cos((3 * hbp + 6) * rad) - 0.2 * Math.cos((4 * hbp - 63) * rad);
    const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
    const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
    const Sl = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
    const Sc = 1 + 0.045 * Cbp;
    const Sh = 1 + 0.015 * Cbp * T;
    const Rt = -Math.sin(2 * dTheta * rad) * Rc;
    return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
  }

  /** The colour at lightness L with the original's hue and as much of its chroma as sRGB can show there. */
  function atLightness(lab, L) {
    const [, a, b] = lab;
    if (Math.hypot(a, b) < 1e-9) return rgbToHex(labToRgbRaw([L, 0, 0]));
    let lo = 0;
    let hi = 1;
    if (inGamut(labToRgbRaw([L, a, b]))) lo = 1;
    else {
      for (let i = 0; i < COLOUR.GAMUT_STEPS; i++) {
        const mid = (lo + hi) / 2;
        if (inGamut(labToRgbRaw([L, a * mid, b * mid]))) lo = mid;
        else hi = mid;
      }
    }
    return rgbToHex(labToRgbRaw([L, a * lo, b * lo]));
  }

  /**
   * The nearest colour of the SAME HUE, darker (direction -1) or lighter (+1), whose ratio against `bg` is at least `target`. Walks lightness
   * from the original and takes the first hex that passes, so the answer is checked on the rounded hex that would be written. Null when none passes.
   */
  function sameHue(fg, bg, target, direction) {
    const lab = hexToLab(fg);
    // white reads a hair over 100 and black a hair under 0, so the walk starts from a clamped lightness
    for (let L = clamp(lab[0], 0, COLOUR.LIGHTNESS_MAX); L >= 0 && L <= COLOUR.LIGHTNESS_MAX; L += direction * COLOUR.LIGHTNESS_STEP) {
      const hex = atLightness(lab, L);
      if (hex !== fg && contrastRatio(hex, bg) >= target) return hex;
    }
    const end = atLightness(lab, direction < 0 ? 0 : COLOUR.LIGHTNESS_MAX);
    return contrastRatio(end, bg) >= target ? end : null;
  }

  /** Near-black or near-white, else pure black or white, whichever passes; the one nearest the original wins. */
  function neutral(fg, bg, target) {
    const passing = [COLOUR.NEAR_BLACK, COLOUR.NEAR_WHITE].filter((c) => contrastRatio(c, bg) >= target);
    const pool = passing.length ? passing : [COLOUR.BLACK, COLOUR.WHITE].filter((c) => contrastRatio(c, bg) >= target);
    if (!pool.length) return null;
    return pool.sort((x, y) => deltaE(fg, x) - deltaE(fg, y))[0];
  }

  /** Up to three options for one failing pair, each passing `need + margin`: nearest darker, nearest lighter, neutral. Nearest first; neutral last. */
  function pickOptions(fg, bg, need, margin) {
    const target = need + margin;
    const raw = [
      { kind: OPTION_KIND.DARKER, hex: sameHue(fg, bg, target, -1) },
      { kind: OPTION_KIND.LIGHTER, hex: sameHue(fg, bg, target, 1) },
      { kind: OPTION_KIND.NEUTRAL, hex: neutral(fg, bg, target) },
    ].filter((o) => o.hex);
    const ranked = raw.map((o) => ({ ...o, distance: deltaE(fg, o.hex) })).sort((x, y) => (x.kind === OPTION_KIND.NEUTRAL) - (y.kind === OPTION_KIND.NEUTRAL) || x.distance - y.distance);
    const seen = new Set();
    const options = [];
    for (const o of ranked) {
      if (seen.has(o.hex)) continue;
      seen.add(o.hex);
      options.push({ kind: o.kind, hex: o.hex, ratio: Math.round(contrastRatio(o.hex, bg) * COLOUR.RATIO_SCALE) / COLOUR.RATIO_SCALE });
    }
    return options;
  }

  // ----- reading the body

  /** Document-order elements, the same walk as office-write.js, so an ordinal from the checks names the same element here. */
  function elementsOf(dom) {
    const out = [];
    const stack = [dom.documentElement];
    while (stack.length) {
      const el = stack.pop();
      out.push(el);
      const kids = el.childNodes;
      for (let i = kids.length - 1; i >= 0; i--) {
        const k = kids.item ? kids.item(i) : kids[i];
        if (k.nodeType === 1) stack.push(k);
      }
    }
    return out;
  }

  const hasAncestorNamed = (el, names) => {
    for (let n = el.parentNode; n && n.nodeType === 1; n = n.parentNode) if (names.includes(n.localName)) return true;
    return false;
  };

  /** The runs that sit inside a field's result or code (a simple field, or between a complex field's begin and end). */
  function fieldRuns(elements) {
    const inside = new Set();
    let depth = 0;
    for (const el of elements) {
      if (el.localName === "fldChar") {
        const type = el.getAttribute("w:fldCharType");
        if (type === "begin") depth++;
        else if (type === "end") depth = Math.max(0, depth - 1);
      } else if (el.localName === "r" && (depth > 0 || hasAncestorNamed(el, ["fldSimple"]))) inside.add(el);
    }
    return inside;
  }

  /** Why a failing run is left alone, or null. */
  function colourKeptReason(el, inField) {
    if (child(child(el, NS.W, "rPr"), NS.W, "rPrChange") || hasAncestorNamed(el, TRACKED_PARENTS)) return COLOUR_KEPT.TRACKED;
    if (inField) return COLOUR_KEPT.FIELD;
    return null;
  }

  /** The run's own words, cut for a short sample. Words of the document: returned only by the no-choice answer, for the panel to show. */
  function sampleOf(el) {
    const words = children(el, NS.W, "t").map((t) => t.textContent || "").join("").replace(/\s+/g, " ").trim();
    const chars = Array.from(words);
    return chars.length > COLOUR.SAMPLE_CHARS ? `${chars.slice(0, COLOUR.SAMPLE_CHARS).join("")}…` : words;
  }

  const isWordFile = (state) => state.kind === PACKAGE_KIND.DOCX;
  const dateOf = (options) => (options && isDate(options.date) ? options.date : new Date());
  const pairKey = (r) => `${r.fg}|${r.bg}|${r.need}`;
  const roundRatio = (v) => Math.round(v * COLOUR.RATIO_SCALE) / COLOUR.RATIO_SCALE;

  /** Every style id whose chain of basedOn includes `id` (and `id` itself). */
  function styleFamily(styles, id) {
    const family = new Set([id]);
    for (const s of styles.map.values()) {
      let at = s;
      for (let n = 0; at && n < 50; n++) {
        if (at.id === id) {
          family.add(s.id);
          break;
        }
        at = styles.map.get(at.basedOn);
      }
    }
    return family;
  }

  const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  /** True when a part the checks do not read (header, footer, note, comment) names one of these styles. */
  async function styleUsedUnread(reader, partNames, ids, decoder) {
    for (const name of partNames.filter((n) => UNREAD_STYLE_PARTS.test(n))) {
      const raw = await reader.bytes(name);
      if (!raw) continue;
      const text = decoder.decode(raw);
      for (const id of ids) if (new RegExp(`<[^>]*(?:pStyle|rStyle)\\b[^>]*\\bval="${escapeRegExp(id)}"`).test(text)) return true;
    }
    return false;
  }

  /**
   * What the fix would do, from the checks' per-run rows. `pairs` is what the panel shows; `internal` (by pair key) is what the writer uses.
   * The style offer for a pair needs: every failing run of the style's colour is in this pair, every run it would recolour was judged, no part the
   * checks do not read uses the style, and every option passes for every one of those runs.
   */
  async function buildPlan(rows, elements, inField, styles, reader, partNames, decoder) {
    const groups = new Map();
    rows.forEach((r, i) => {
      if (r.bucket !== BUCKET.FAILED) return;
      const k = pairKey(r);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(i);
    });
    const pairs = [];
    const internal = new Map();
    for (const [key, idx] of groups) {
      const list = idx.map((i) => rows[i]);
      const first = list[0];
      let options = pickOptions(first.fg, first.bg, first.need, COLOUR.MARGIN);
      let bare = false;
      // Where nothing reaches the margin and the background is a plain colour (so no tint puts a result in the "too close" band), the bare threshold will do.
      if (!options.length && list.every((r) => !r.bgVia)) {
        options = pickOptions(first.fg, first.bg, first.need, 0);
        bare = options.length > 0;
      }
      const margin = (r) => (r.bgVia || !bare ? COLOUR.MARGIN : 0);
      const isKept = (i) => !!colourKeptReason(elements[rows[i].ord], inField.has(elements[rows[i].ord]));
      // The sample is the first failing run the fix will change; a run it keeps back is shown only when there is no other.
      const shown = idx.find((i) => !isKept(i));
      const pair = {
        fg: first.fg,
        bg: first.bg,
        need: first.need,
        ratio: roundRatio(first.ratio),
        runs: idx.length,
        keptRuns: idx.filter(isKept).length,
        options,
        bare,
        cannotFix: !options.length,
        sameColour: first.fg === first.bg,
        sample: sampleOf(elements[rows[shown === undefined ? idx[0] : shown].ord]),
        style: null,
        styleWithheld: false,
      };
      let styleRows = [];
      const ids = new Set(list.map((r) => r.styleId));
      if (options.length && list.every((r) => STYLE_SOURCES.includes(r.src) && r.styleId) && ids.size === 1) {
        const id = first.styleId;
        styleRows = rows.map((r, i) => i).filter((i) => STYLE_SOURCES.includes(rows[i].src) && rows[i].styleId === id);
        const inPair = new Set(idx);
        const owners = styleRows.map((i) => rows[i]);
        const fine =
          styleRows.every((i) => rows[i].bucket === BUCKET.PASSED || (rows[i].bucket === BUCKET.FAILED && inPair.has(i))) &&
          options.every((o) => owners.every((r) => contrastRatio(o.hex, r.bg) >= r.need + margin(r))) &&
          !(await styleUsedUnread(reader, partNames, styleFamily(styles, id), decoder));
        if (fine) {
          const entry = styles.map.get(id);
          pair.style = { id, name: entry ? entry.name : id, others: styleRows.length - idx.length };
        } else pair.styleWithheld = true;
      }
      pairs.push(pair);
      internal.set(key, { idx, styleRows: pair.style ? styleRows : [], pair });
    }
    pairs.sort((a, b) => b.runs - a.runs || a.ratio - b.ratio);
    return { pairs, internal };
  }

  // ----- writing

  /** The one splice that gives a run the plain colour `hex`: its own w:color replaced, or a new one put in schema order, or a new w:rPr. */
  function runColourEdit(scan, text, runEl, hex) {
    const span = scan.spans[scan.indexOf.get(runEl)];
    const prefix = span.qname.includes(":") ? `${span.qname.split(":")[0]}:` : "";
    const tag = `<${prefix}color ${prefix}val="${hex}"/>`;
    const rPr = child(runEl, NS.W, "rPr");
    if (!rPr) return { start: span.openEnd, end: span.openEnd, text: `<${prefix}rPr>${tag}</${prefix}rPr>` };
    const rSpan = scan.spans[scan.indexOf.get(rPr)];
    const own = child(rPr, NS.W, "color");
    if (own) {
      const c = scan.spans[scan.indexOf.get(own)];
      return { start: c.openStart, end: c.end, text: tag };
    }
    if (rSpan.selfClosing) return { start: rSpan.openStart, end: rSpan.end, text: `${text.slice(rSpan.openStart, rSpan.openEnd - 2).replace(/\s+$/, "")}>${tag}</${rSpan.qname}>` };
    const next = children(rPr, NS.W, null).find((k) => AFTER_COLOUR.has(k.localName));
    const at = next ? scan.spans[scan.indexOf.get(next)].openStart : rSpan.closeStart;
    return { start: at, end: at, text: tag };
  }

  /** The splice that gives a style's w:color the plain colour `hex` (any theme attributes go with the old element). */
  function styleColourEdit(scan, stylesDom, id, hex) {
    const style = descendants(stylesDom, NS.W, "style").find((s) => OF.checksKit.wAttr(s, "styleId") === id);
    const own = style && child(child(style, NS.W, "rPr"), NS.W, "color");
    if (!own) throw fail(REFUSAL.READ_BACK_FAILED, "A style's colour could not be found again in the file.");
    const c = scan.spans[scan.indexOf.get(own)];
    const prefix = c.qname.includes(":") ? `${c.qname.split(":")[0]}:` : "";
    return { start: c.openStart, end: c.end, text: `<${prefix}color ${prefix}val="${hex}"/>` };
  }

  /** The original text with exactly these splices, built by its own loop (it shares no code with applyEdits). */
  function withSplices(text, splices) {
    let out = "";
    let at = 0;
    for (const e of splices.slice().sort((x, y) => x.start - y.start || x.end - y.end)) {
      out += text.slice(at, e.start) + e.text;
      at = e.end;
    }
    return out + text.slice(at);
  }

  const rowKey = (r) => JSON.stringify([r.bucket, r.reason, r.fg, r.bg, r.need, r.large, r.src, r.styleId]);
  const paragraphWords = (styles, dom) => readParagraphs(styles, dom).map((p) => p.text);
  const problemOf = (result, id) => result.problems.find((q) => q.ruleId === id) || null;
  const otherProblems = (result) => JSON.stringify(result.problems.filter((q) => q.ruleId !== "W16").map((q) => [q.ruleId, q.count, q.where, q.found]));

  /** The read-back of the colour fix (OA-20r Q5, extended for the style offer). Anything short of every condition refuses the WHOLE file. */
  async function colourReadBack(state, comparison, newBytes, ctx) {
    const reopened = await OF.open(newBytes, { deps: state.deps, caps: state.caps });
    const reopenedState = stateOf(reopened);
    const reader = createReader(reopenedState);
    const decode = (raw) => new state.deps.TextDecoder("utf-8").decode(raw);
    const afterText = decode(await reader.bytes(PART.BODY));
    const afterDom = parseXml(state.deps.DOMParser, afterText, PART.BODY);
    const afterStylesText = ctx.stylesText === null ? null : decode(await reader.bytes(PART.STYLES));
    const afterStyles = readStyles(await reader.xml(PART.STYLES));
    const afterRows = await colourRuns(reopened);
    const afterResult = await OF.checks(reopened);

    const failedAfter = afterRows.filter((r) => r.bucket === BUCKET.FAILED).length;
    const failedBefore = ctx.rows.filter((r) => r.bucket === BUCKET.FAILED).length;
    const passedAfter = afterRows.filter((r) => r.bucket === BUCKET.PASSED).length;
    const passedBefore = ctx.rows.filter((r) => r.bucket === BUCKET.PASSED).length;
    const turned = ctx.expect.size && [...ctx.expect.keys()].filter((i) => ctx.rows[i].bucket === BUCKET.FAILED).length;
    const cb = ctx.before.contrast;
    const ca = afterResult.contrast;

    const problems = [];
    if (afterRows.length !== ctx.rows.length) problems.push("the number of runs the check counts changed");
    if (JSON.stringify(paragraphWords(afterStyles, afterDom)) !== JSON.stringify(ctx.words)) problems.push("a paragraph's words changed");
    if (failedAfter !== failedBefore - turned) problems.push("the failing count did not fall by the number fixed");
    if (passedAfter !== passedBefore + turned) problems.push("the passing count did not rise by the number fixed");
    if (ca.automatic !== cb.automatic || ca.cantTell !== cb.cantTell || ca.runs !== cb.runs || JSON.stringify(ca.reasons) !== JSON.stringify(cb.reasons)) problems.push("a count that should not move moved");
    let wrong = 0;
    ctx.rows.forEach((row, i) => {
      const a = afterRows[i];
      const want = ctx.expect.get(i);
      if (!a) return void wrong++;
      if (want) {
        const sourceOk = want.viaStyle ? a.src === row.src && a.styleId === row.styleId : a.src === "run";
        if (!(a.bucket === BUCKET.PASSED && a.fg === want.to && a.bg === row.bg && a.need === row.need && sourceOk)) wrong++;
      } else if (rowKey(a) !== rowKey(row)) wrong++;
    });
    if (wrong) problems.push(`${wrong} run(s) did not read back as planned`);
    const stillFailing = ctx.rows.filter((r, i) => r.bucket === BUCKET.FAILED && !ctx.expect.has(i)).length;
    if (stillFailing === 0 ? problemOf(afterResult, "W16") !== null : problemOf(afterResult, "W16") === null) problems.push("the text-colour problem is not what the plan leaves");
    if (otherProblems(afterResult) !== otherProblems(ctx.before)) problems.push("another check's answer changed");
    if (afterResult.headings !== ctx.before.headings) problems.push("the heading count changed");
    if (afterText !== withSplices(ctx.text, ctx.bodySplices)) problems.push("document.xml is not the original with exactly the planned colours");
    if (ctx.stylesText !== null && afterStylesText !== withSplices(ctx.stylesText, ctx.styleSplices)) problems.push("styles.xml is not the original with exactly the planned colours");
    // The parts that were rewritten are compared above, against their own splices; every other entry must be byte for byte the same.
    if (!(await sameEntries(comparison.zip, reopenedState.zip, ctx.replaced))) problems.push("another entry changed");
    if (problems.length) throw fail(REFUSAL.READ_BACK_FAILED, `The recoloured file did not read back as expected: ${problems.join("; ")}.`);
  }

  /**
   * @param {object} pkg a package returned by OfficeFiles.open (anything else is BAD_INPUT; so is a PowerPoint file)
   * @param {{ choices?: Array<{fg: string, bg: string, need: number, to: string, style?: boolean}>, date?: Date }} [options] with no
   *   choices the answer is the plan (`pairs`) and nothing is written
   * @returns {Promise<{ bytes: Uint8Array|null, fixed: Array, kept: Array, styles: Array, pairs?: Array }>}
   */
  async function textColour(pkg, options) {
    const state = stateOf(pkg);
    if (state.kind === PACKAGE_KIND.PPTX) return deckTextColour(state, options); // OA-21
    if (!isWordFile(state)) throw fail(REFUSAL.BAD_INPUT, "Only a Word file can have faint text fixed.");
    const date = dateOf(options);
    const given = options ? options.choices : undefined;
    if (given !== undefined && given !== null && !Array.isArray(given)) throw fail(REFUSAL.BAD_INPUT, "choices must be a list.");
    const choices = given || [];

    // Step 1: a fresh copy of the original bytes, so the package the caller holds is never changed.
    const freshPkg = await OF.open(state.original, { deps: state.deps, caps: state.caps });
    const freshState = stateOf(freshPkg);
    const reader = createReader(freshState);
    const decoder = new freshState.deps.TextDecoder("utf-8");
    const raw = await reader.bytes(PART.BODY);
    if (raw === null) throw fail(REFUSAL.NOT_OFFICE, "The file has no main document part.");
    const hasBom = (bytes) => UTF8_BOM.every((b, i) => bytes[i] === b);
    const text = decoder.decode(raw);
    const dom = parseXml(freshState.deps.DOMParser, text, PART.BODY);
    const stylesRaw = await reader.bytes(PART.STYLES);
    const stylesText = stylesRaw === null ? null : decoder.decode(stylesRaw);
    const stylesDom = stylesText === null ? null : parseXml(freshState.deps.DOMParser, stylesText, PART.STYLES);
    const styles = readStyles(stylesDom);
    const before = await OF.checks(freshPkg);
    const rows = await colourRuns(freshPkg);
    const elements = elementsOf(dom);
    for (const r of rows) if (!elements[r.ord] || elements[r.ord].localName !== "r") throw fail(REFUSAL.READ_BACK_FAILED, "A run the check counts could not be found again in the document.");
    const inField = fieldRuns(elements);
    const partNames = Object.keys(freshState.zip.files);
    const plan = await buildPlan(rows, elements, inField, styles, reader, partNames, decoder);

    if (!choices.length) return { bytes: null, fixed: [], kept: [], styles: [], pairs: plan.pairs };

    // The choices: each names a pair the check failed, a colour that pair was offered, and (for the style) a style the plan allowed.
    const chosen = [];
    const seen = new Set();
    for (const c of choices) {
      const key = c && `${c.fg}|${c.bg}|${c.need}`;
      const entry = key && plan.internal.get(key);
      if (!entry || seen.has(key)) throw fail(REFUSAL.BAD_INPUT, "A choice does not name a pair of colours this file fails, or names one twice.");
      seen.add(key);
      if (!COLOUR.HEX.test(c.to) || !entry.pair.options.some((o) => o.hex === c.to)) throw fail(REFUSAL.BAD_INPUT, "A chosen colour is not one this pair was offered, so it does not pass against its background with room to spare.");
      if (c.style === true && !entry.pair.style) throw fail(REFUSAL.BAD_INPUT, "The style cannot be changed for this pair.");
      chosen.push({ entry, to: c.to, style: c.style === true });
    }

    // What changes: a plain colour on each failing run of a chosen pair, and the style's own colour where the person chose that too.
    const kept = [];
    const fixed = [];
    const styleChanges = [];
    const expect = new Map(); // row index -> { to, viaStyle }
    const runEdits = [];
    for (const c of chosen) {
      const { idx, styleRows, pair } = c.entry;
      if (c.style) {
        styleChanges.push({ id: pair.style.id, to: c.to });
        styleRows.forEach((i) => expect.set(i, { to: c.to, viaStyle: true }));
        idx.forEach((i) => fixed.push({ run: i, fg: rows[i].fg, bg: rows[i].bg, need: rows[i].need, to: c.to }));
        continue;
      }
      for (const i of idx) {
        const el = elements[rows[i].ord];
        const reason = colourKeptReason(el, inField.has(el));
        if (reason) kept.push({ run: i, reason });
        else {
          runEdits.push({ i, el, to: c.to });
          expect.set(i, { to: c.to, viaStyle: false });
          fixed.push({ run: i, fg: rows[i].fg, bg: rows[i].bg, need: rows[i].need, to: c.to });
        }
      }
    }
    if (!fixed.length) {
      logInfo(`nothing to fix: ${kept.length} run(s) kept`);
      return { bytes: null, fixed: [], kept, styles: [] };
    }

    // Steps 2 to 5: the scan must agree with the parse, then the splices are made on the raw text and the result parsed again.
    const bodySplices = [];
    const styleSplices = [];
    if (runEdits.length) {
      refuseOtherEncoding(PART.BODY, text);
      const scan = scanAgainstDom(PART.BODY, text, dom);
      for (const e of runEdits) bodySplices.push(runColourEdit(scan, text, e.el, e.to));
    }
    if (styleChanges.length) {
      refuseOtherEncoding(PART.STYLES, stylesText);
      const scan = scanAgainstDom(PART.STYLES, stylesText, stylesDom);
      for (const s of styleChanges) styleSplices.push(styleColourEdit(scan, stylesDom, s.id, s.to));
    }
    const newBody = bodySplices.length ? applyEdits(text, bodySplices) : text;
    const newStyles = styleSplices.length ? applyEdits(stylesText, styleSplices) : stylesText;
    parseXml(freshState.deps.DOMParser, newBody, PART.BODY);
    if (styleSplices.length) parseXml(freshState.deps.DOMParser, newStyles, PART.STYLES);

    const zip = freshState.zip;
    const methodOf = new Map(Object.values(zip.files).map((entry) => [entry.name, compressionOf(entry)]));
    const replace = (name, newText, bom) => {
      const body = encodeUtf8(newText);
      const old = zip.file(name);
      zip.file(name, bom ? Uint8Array.from([...UTF8_BOM, ...body]) : body, {
        date,
        createFolders: false,
        compression: methodOf.get(name) || DEFAULT_COMPRESSION,
        unixPermissions: old.unixPermissions,
        dosPermissions: old.dosPermissions,
        comment: old.comment,
      });
    };
    const replaced = [];
    if (bodySplices.length) {
      replace(PART.BODY, newBody, hasBom(raw));
      replaced.push(PART.BODY);
    }
    if (styleSplices.length) {
      replace(PART.STYLES, newStyles, hasBom(stylesRaw));
      replaced.push(PART.STYLES);
    }
    for (const entry of Object.values(zip.files)) {
      if (replaced.includes(entry.name)) continue;
      entry.options.compression = methodOf.get(entry.name) || entry.options.compression;
    }
    const written = await zip.generateAsync({ type: "uint8array", compression: DEFAULT_COMPRESSION });

    // Step 6: the read-back, against a SECOND fresh copy of the original (the first one's zip was just changed).
    const comparison = stateOf(await OF.open(state.original, { deps: state.deps, caps: state.caps }));
    await colourReadBack(state, comparison, written, {
      rows,
      before,
      text,
      stylesText,
      bodySplices,
      styleSplices,
      expect,
      replaced,
      words: paragraphWords(styles, dom),
    });

    logInfo(`fixed ${fixed.length} run(s), changed ${styleChanges.length} style(s), kept ${kept.length}`);
    return { bytes: written, fixed, kept, styles: styleChanges.map((s) => ({ id: s.id, to: s.to })) };
  }

  // ============================================================================
  // TEXT COLOUR ON A DECK (OA-21)
  // ============================================================================
  //
  // The PowerPoint twin of textColour. Route A of OA-20r: a plain colour written on each failing run, in the slide part only (never a layout,
  // master or theme: route B moved 137 other runs). Three rules the measurements added: where no part of a run's chain states a size the
  // options aim at 4.5 (the check records "needs 3" for such a run, and a fixed run at 3.3 would read "can't tell"); a failing hyperlink is left
  // alone (PowerPoint draws it in the theme's link colour); same-colour text keeps the panel's warning. No style offer on a deck.

  const DECK_KEPT = Object.freeze({ LINK: "LINK" });
  const DECK_NEED_NORMAL = 4.5;
  /** CT_TextCharacterProperties (ECMA-376 Part 1, 21.1.2.3.9): the fill is one of these; `ln` is the only child that may come before it. */
  const DECK_FILL_NAMES = Object.freeze(["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"]);
  const DECK_BEFORE_FILL = "ln";

  /** A run's own words, cut for a short sample (a:t children of the run). */
  function deckSampleOf(el) {
    const words = children(el, NS.A, "t").map((t) => t.textContent || "").join("").replace(/\s+/g, " ").trim();
    const chars = Array.from(words);
    return chars.length > COLOUR.SAMPLE_CHARS ? `${chars.slice(0, COLOUR.SAMPLE_CHARS).join("")}…` : words;
  }

  /** The splice that gives a run the plain colour `hex`: its own fill replaced, or a new one put after a:ln and before the rest, or a new a:rPr. */
  function deckRunEdit(scan, text, runEl, hex) {
    const span = scan.spans[scan.indexOf.get(runEl)];
    const prefix = span.qname.includes(":") ? `${span.qname.split(":")[0]}:` : "";
    const fill = `<${prefix}solidFill><${prefix}srgbClr val="${hex}"/></${prefix}solidFill>`;
    const rPr = child(runEl, NS.A, "rPr");
    if (!rPr) return { start: span.openEnd, end: span.openEnd, text: `<${prefix}rPr>${fill}</${prefix}rPr>` };
    const rSpan = scan.spans[scan.indexOf.get(rPr)];
    const own = children(rPr, NS.A, null).find((k) => DECK_FILL_NAMES.includes(k.localName));
    if (own) {
      const c = scan.spans[scan.indexOf.get(own)];
      return { start: c.openStart, end: c.end, text: fill };
    }
    if (rSpan.selfClosing) return { start: rSpan.openStart, end: rSpan.end, text: `${text.slice(rSpan.openStart, rSpan.openEnd - 2).replace(/\s+$/, "")}>${fill}</${rSpan.qname}>` };
    const next = children(rPr, NS.A, null).find((k) => k.localName !== DECK_BEFORE_FILL);
    const at = next ? scan.spans[scan.indexOf.get(next)].openStart : rSpan.closeStart;
    return { start: at, end: at, text: fill };
  }

  /** What the fix would do for a deck, from the checks' per-run rows: one entry per failing pair, with the runs the fix will write and the links it keeps back. */
  function buildDeckPlan(rows, slides) {
    const groups = new Map();
    rows.forEach((r, i) => {
      if (r.bucket !== BUCKET.FAILED) return;
      const k = pairKey(r);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(i);
    });
    const pairs = [];
    const internal = new Map();
    for (const [key, idx] of groups) {
      const list = idx.map((i) => rows[i]);
      const first = list[0];
      const sizeUnknown = list.some((r) => !r.sizeKnown);
      const writable = idx.filter((i) => !rows[i].isLink);
      const links = idx.length - writable.length;
      // The size rule: a run whose size nothing states is recorded as "needs 3", but is large only if it is; aim at 4.5 for the pair if any run is unknown.
      const aim = sizeUnknown ? DECK_NEED_NORMAL : first.need;
      const options = writable.length ? pickOptions(first.fg, first.bg, aim, COLOUR.MARGIN) : [];
      const shown = writable.length ? writable[0] : idx[0];
      const el = slides.get(rows[shown].path).elements[rows[shown].ord];
      const pair = {
        fg: first.fg,
        bg: first.bg,
        need: first.need,
        ratio: roundRatio(first.ratio),
        runs: idx.length,
        keptRuns: links,
        links,
        sizeUnknown,
        options,
        bare: false,
        cannotFix: writable.length > 0 && !options.length,
        linksOnly: writable.length === 0,
        sameColour: first.fg === first.bg,
        sample: deckSampleOf(el),
        style: null,
        styleWithheld: false,
      };
      pairs.push(pair);
      internal.set(key, { idx, writable, pair });
    }
    pairs.sort((a, b) => b.runs - a.runs || a.ratio - b.ratio);
    return { pairs, internal };
  }

  const deckRowKey = (r) => JSON.stringify([r.path, r.slide, r.bucket, r.reason, r.fg, r.bg, r.need, r.ratio, r.sizeKnown, r.isLink, r.fgSource]);

  /** The read-back of the deck colour fix. Anything short of every condition refuses the WHOLE file. */
  async function deckReadBack(state, comparison, newBytes, ctx) {
    const reopened = await OF.open(newBytes, { deps: state.deps, caps: state.caps });
    const reopenedState = stateOf(reopened);
    const reader = createReader(reopenedState);
    const decode = (raw) => new state.deps.TextDecoder("utf-8").decode(raw);
    const afterRows = await deckColourRuns(reopened);
    const afterResult = await OF.checks(reopened);

    const failedBefore = ctx.rows.filter((r) => r.bucket === BUCKET.FAILED).length;
    const passedBefore = ctx.rows.filter((r) => r.bucket === BUCKET.PASSED).length;
    const turned = ctx.expect.size;
    const cb = ctx.before.contrast;
    const ca = afterResult.contrast;
    const problems = [];
    if (afterRows.length !== ctx.rows.length) problems.push("the number of runs the check counts changed");
    if (afterRows.filter((r) => r.bucket === BUCKET.FAILED).length !== failedBefore - turned) problems.push("the failing count did not fall by the number fixed");
    if (afterRows.filter((r) => r.bucket === BUCKET.PASSED).length !== passedBefore + turned) problems.push("the passing count did not rise by the number fixed");
    if (ca.automatic !== cb.automatic || ca.cantTell !== cb.cantTell || ca.runs !== cb.runs || JSON.stringify(ca.reasons) !== JSON.stringify(cb.reasons)) problems.push("a count that should not move moved");
    let wrong = 0;
    ctx.rows.forEach((row, i) => {
      const a = afterRows[i];
      const want = ctx.expect.get(i);
      if (!a) return void wrong++;
      if (want) {
        // A run whose size nothing states is recorded "needs 3" while it fails and "needs 4.5" once it passes both thresholds.
        const needOk = row.sizeKnown ? a.need === row.need : a.need === DECK_NEED_NORMAL;
        const same = a.path === row.path && a.slide === row.slide && a.bg === row.bg && a.sizeKnown === row.sizeKnown && a.isLink === false;
        if (!(a.bucket === BUCKET.PASSED && a.reason === null && a.fg === want.to && a.fgSource === "run" && needOk && same)) wrong++;
      } else if (deckRowKey(a) !== deckRowKey(row)) wrong++;
    });
    if (wrong) problems.push(`${wrong} run(s) did not read back as planned`);
    const stillFailing = failedBefore - turned;
    const p13After = afterResult.problems.find((q) => q.ruleId === DECK_PROBLEM_ID) || null;
    if (stillFailing === 0 ? p13After !== null : p13After === null) problems.push("the text-colour problem is not what the plan leaves");
    const others = (res) => JSON.stringify(res.problems.filter((q) => q.ruleId !== DECK_PROBLEM_ID).map((q) => [q.ruleId, q.count, q.where, q.found]));
    if (others(afterResult) !== others(ctx.before)) problems.push("another check's answer changed");
    for (const [path, splices] of ctx.splicesByPart) {
      const text = ctx.textByPart.get(path);
      if (decode(await reader.bytes(path)) !== withSplices(text, splices)) problems.push(`${path} is not the original with exactly the planned colours`);
    }
    const othersSame = await sameEntries(comparison.zip, reopenedState.zip, ctx.replaced);
    if (!othersSame) problems.push("another entry changed");
    if (problems.length) throw fail(REFUSAL.READ_BACK_FAILED, `The recoloured deck did not read back as expected: ${problems.join("; ")}.`);
  }

  const DECK_PROBLEM_ID = "P13";

  /**
   * textColour for a PowerPoint file. With no choices it answers what it would do (`pairs`, no style), and writes nothing. A choice for a pair
   * made only of links, or for a colour the pair was not offered, is refused BAD_INPUT before anything is written.
   */
  async function deckTextColour(state, options) {
    if (typeof deckColourRuns !== "function") throw fail(REFUSAL.BAD_INPUT, "The checks module in this page cannot read a deck's text colours.");
    const date = dateOf(options);
    const given = options ? options.choices : undefined;
    if (given !== undefined && given !== null && !Array.isArray(given)) throw fail(REFUSAL.BAD_INPUT, "choices must be a list.");
    const choices = given || [];

    // Step 1: a fresh copy of the original bytes, so the package the caller holds is never changed.
    const freshPkg = await OF.open(state.original, { deps: state.deps, caps: state.caps });
    const freshState = stateOf(freshPkg);
    const reader = createReader(freshState);
    const decoder = new freshState.deps.TextDecoder("utf-8");
    const before = await OF.checks(freshPkg);
    const rows = await deckColourRuns(freshPkg);

    // Every slide part a failing run sits in, read once as raw text and parsed; each failing run is found again by its element number.
    const slides = new Map();
    for (const r of rows.filter((x) => x.bucket === BUCKET.FAILED)) {
      if (r.ord === null) throw fail(REFUSAL.READ_BACK_FAILED, "A run the check counts could not be found again in its slide.");
      if (!slides.has(r.path)) {
        const raw = await reader.bytes(r.path);
        if (raw === null) throw fail(REFUSAL.NOT_OFFICE, "A slide the check read is not in the file.");
        const text = decoder.decode(raw);
        const dom = parseXml(freshState.deps.DOMParser, text, r.path);
        slides.set(r.path, { raw, text, dom, elements: elementsOf(dom) });
      }
      const el = slides.get(r.path).elements[r.ord];
      if (!el || el.localName !== "r") throw fail(REFUSAL.READ_BACK_FAILED, "A run the check counts could not be found again in its slide.");
    }
    const plan = buildDeckPlan(rows, slides);
    if (!choices.length) return { bytes: null, fixed: [], kept: [], styles: [], pairs: plan.pairs };

    // The choices: each names a pair the check failed and a colour that pair was offered.
    const chosen = [];
    const seen = new Set();
    for (const c of choices) {
      const key = c && `${c.fg}|${c.bg}|${c.need}`;
      const entry = key && plan.internal.get(key);
      if (!entry || seen.has(key)) throw fail(REFUSAL.BAD_INPUT, "A choice does not name a pair of colours this deck fails, or names one twice.");
      seen.add(key);
      if (!COLOUR.HEX.test(c.to) || !entry.pair.options.some((o) => o.hex === c.to)) throw fail(REFUSAL.BAD_INPUT, "A chosen colour is not one this pair was offered, so it does not pass against its background with room to spare.");
      if (c.style === true) throw fail(REFUSAL.BAD_INPUT, "A deck has no style to change.");
      chosen.push({ entry, to: c.to });
    }

    const kept = [];
    const fixed = [];
    const expect = new Map(); // row index -> { to }
    const edits = []; // { path, el, to }
    for (const c of chosen) {
      for (const i of c.entry.idx) {
        if (rows[i].isLink) {
          kept.push({ run: i, reason: DECK_KEPT.LINK });
          continue;
        }
        edits.push({ path: rows[i].path, el: slides.get(rows[i].path).elements[rows[i].ord], to: c.to });
        expect.set(i, { to: c.to });
        fixed.push({ run: i, fg: rows[i].fg, bg: rows[i].bg, need: rows[i].need, to: c.to });
      }
    }
    if (!fixed.length) return { bytes: null, fixed: [], kept, styles: [] };

    // Steps 2 to 5: the scan must agree with the parse, then the splices are made on the raw text of each slide and the result parsed again.
    const splicesByPart = new Map();
    const textByPart = new Map();
    for (const path of new Set(edits.map((e) => e.path))) {
      const s = slides.get(path);
      refuseOtherEncoding(path, s.text);
      const scan = scanAgainstDom(path, s.text, s.dom);
      const splices = edits.filter((e) => e.path === path).map((e) => deckRunEdit(scan, s.text, e.el, e.to));
      splicesByPart.set(path, splices);
      textByPart.set(path, s.text);
    }
    const zip = freshState.zip;
    const methodOf = new Map(Object.values(zip.files).map((entry) => [entry.name, compressionOf(entry)]));
    const replaced = [];
    for (const [path, splices] of splicesByPart) {
      const s = slides.get(path);
      const newText = applyEdits(s.text, splices);
      parseXml(freshState.deps.DOMParser, newText, path);
      const body = encodeUtf8(newText);
      const old = zip.file(path);
      zip.file(path, UTF8_BOM.every((b, i) => s.raw[i] === b) ? Uint8Array.from([...UTF8_BOM, ...body]) : body, {
        date,
        createFolders: false,
        compression: methodOf.get(path) || DEFAULT_COMPRESSION,
        unixPermissions: old.unixPermissions,
        dosPermissions: old.dosPermissions,
        comment: old.comment,
      });
      replaced.push(path);
    }
    for (const entry of Object.values(zip.files)) {
      if (replaced.includes(entry.name)) continue;
      entry.options.compression = methodOf.get(entry.name) || entry.options.compression;
    }
    const deckBytes = await zip.generateAsync({ type: "uint8array", compression: DEFAULT_COMPRESSION });

    // Step 6: the read-back, against a SECOND fresh copy of the original (the first one's zip was just changed).
    const comparison = stateOf(await OF.open(state.original, { deps: state.deps, caps: state.caps }));
    await deckReadBack(state, comparison, deckBytes, { rows, before, expect, replaced, splicesByPart, textByPart });

    logInfo(`fixed ${fixed.length} run(s) in a deck, kept ${kept.length} link(s)`);
    return { bytes: deckBytes, fixed, kept, styles: [] };
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  if (OF.fixes) {
    logWarn("OfficeFiles.fixes is already published; keeping the first one");
  } else {
    // textColour needs the per-run reader checks gained in OA-20; without it only the empty-heading fix is published.
    OF.fixes = Object.freeze(colourRuns ? { emptyHeadings, textColour } : { emptyHeadings });
    OF.FIX_KEPT = FIX_KEPT;
    if (colourRuns) OF.COLOUR_KEPT = COLOUR_KEPT;
    OF.DECK_COLOUR_KEPT = DECK_KEPT; // OA-21
  }
})();
