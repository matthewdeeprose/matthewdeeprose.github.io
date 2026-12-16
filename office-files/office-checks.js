/**
 * Office files - checks (OA-9)
 *
 * OfficeFiles.checks(pkg, options) reads a Word or PowerPoint package already opened by OfficeFiles.open and returns
 * { kind, problems }: the faults that code can find by reading a fact the file states. OfficeFiles.CHECKS is the frozen table of
 * the eleven checks, most severe first. READ ONLY: it never writes to the package, and a file the safe opener refuses never
 * reaches it, because the only way in is a package returned by OfficeFiles.open (anything else is a BAD_INPUT refusal).
 *
 * NO PAGE LOADS THIS FILE YET. It was proved in code first (.claude/office-files/checks/prove-checks.mjs); a screen is a later
 * parcel and only if the proof holds. Requires office-package.js to be loaded first. It uses nothing else.
 *
 * A problem is { ruleId, severity, title, heuristic, count, where, found }, the shape word-forms/word-forms-audit.js returns:
 * - severity is the rule's place in CHECKS (1 is most severe), the order OA-8 ranked them in;
 * - count is how many things the rule found (see CHECKS[].countUnit);
 * - where holds up to MAX_WHERE STRUCTURAL locations (a part name, a paragraph, table or slide number counted from 1), never a
 *   quotation of the document's words;
 * - found is a plain sentence made of counts only;
 * - heuristic is false for all eleven: each reads a fact the file states (whether the fact is a fault can still need a person).
 * One problem per rule that fires, most severe first.
 *
 * THE ELEVEN CHECKS, in severity order: P03 and P04 (slide titles), W09 and P10 (table header rows), W01 and P01 (document title),
 * W04, W05 and W06 (headings), W02 and P02 (default language). The ids are OA-8's (.claude/measurements/oa-8-office-checks/plan.md).
 *
 * DEFINITION OF A HEADING (W04, W05, W06), decided in OA-9: a paragraph is a heading when its paragraph style, or a style that
 * style is based on, is named "heading 1" to "heading 9", or when the paragraph itself or its style carries w:outlineLvl 0 to 8.
 * The Title style is NOT a heading. A heading paragraph with no words still counts as a heading, so an empty heading does not by
 * itself make W04 fire (W06 reports it). word-forms-audit.js counts Title or Heading 1 to 3 (its HEADING_LEVEL_MAX) instead, and
 * requires the default language en-GB; this module accepts ANY default language, because a Welsh or French handout marked as
 * Welsh or French is correct, and only a missing language is the fault.
 *
 * Not shared with word-forms/: that audit reads an extraction made by its own reader and applies the forms guide's house rules.
 *
 * @version 1.0.0 (OA-9)
 * @date 14 December 2026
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
      console.error(`[OfficeFilesChecks ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[OfficeFilesChecks WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[OfficeFilesChecks INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[OfficeFilesChecks DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // DEPENDENCIES
  // ============================================================================

  const OF = window.OfficeFiles;
  if (!OF || !OF.internals || typeof OF.open !== "function") {
    logError("office-package.js must be loaded before office-checks.js; nothing was published");
    return;
  }
  const { NS, PACKAGE_KIND, stateOf, createReader, readRelationships, descendants, children, child, attr, attrNS, hasAncestor, inFallback, isOff } = OF.internals;

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  /** How many locations a problem lists. */
  const MAX_WHERE = 5;

  const NS_EXTRA = Object.freeze({
    DC: "http://purl.org/dc/elements/1.1/",
    MATH: "http://schemas.openxmlformats.org/officeDocument/2006/math",
  });

  const PART = Object.freeze({
    CORE: "docProps/core.xml",
    BODY: "word/document.xml",
    STYLES: "word/styles.xml",
    PRESENTATION: "ppt/presentation.xml",
  });

  /** office-context.js DEFAULT_TITLES (that module does not publish it, so it is copied here), lower case. */
  const DEFAULT_TITLES = Object.freeze(["powerpoint presentation", "presentation", "document"]);

  /** Placeholder types that make a shape a slide's title. */
  const TITLE_TYPES = Object.freeze(["title", "ctrTitle"]);
  /** Elements of a slide's shape tree that are shapes. */
  const SHAPE_KINDS = Object.freeze(["sp", "pic", "graphicFrame", "grpSp", "cxnSp"]);

  /** Highest heading level Word names, and the outline level that means "body text" (w:outlineLvl 9). */
  const HEADING_NAME = /^heading\s*(\d)$/i;
  const OUTLINE_BODY_TEXT = 9;
  /**
   * OA-13b: what a heading can hold, besides words and an object, that a reader still meets, so W06 does not call it empty: an
   * equation, a footnote or endnote number, a symbol. Counted outside mc:Fallback (the Choice holds the real one). One entry each.
   */
  const CONTENT_ELEMENTS = Object.freeze([
    Object.freeze({ ns: "MATH", local: "oMath" }),
    Object.freeze({ ns: "MATH", local: "oMathPara" }),
    Object.freeze({ ns: "W", local: "footnoteReference" }),
    Object.freeze({ ns: "W", local: "endnoteReference" }),
    Object.freeze({ ns: "W", local: "sym" }),
  ]);
  /** A loop in w:basedOn stops here. */
  const STYLE_CHAIN_MAX = 10;

  /**
   * The eleven checks. `format` says which kind of file the check reads, `countUnit` what one count means. The array order IS the
   * severity order (OA-8's first five, in its ranking, then headings and language).
   */
  const CHECK_LIST = [
    { id: "P03", format: PACKAGE_KIND.PPTX, slug: "slide-no-title", title: "A slide has no title, or an empty one", countUnit: "slide" },
    { id: "P04", format: PACKAGE_KIND.PPTX, slug: "slide-title-repeated", title: "Two or more slides have the same title", countUnit: "slide after the first with that title" },
    { id: "W09", format: PACKAGE_KIND.DOCX, slug: "table-no-header-row", title: "A table has no header row marked", countUnit: "table" },
    { id: "P10", format: PACKAGE_KIND.PPTX, slug: "table-no-header-row", title: "A table has no header row marked", countUnit: "table" },
    { id: "W01", format: PACKAGE_KIND.DOCX, slug: "title-missing-or-default", title: "The document has no title, or a default one", countUnit: "file" },
    { id: "P01", format: PACKAGE_KIND.PPTX, slug: "title-missing-or-default", title: "The presentation has no title, or a default one", countUnit: "file" },
    { id: "W04", format: PACKAGE_KIND.DOCX, slug: "no-headings", title: "The document has no headings", countUnit: "file" },
    { id: "W05", format: PACKAGE_KIND.DOCX, slug: "heading-level-skipped", title: "A heading level is skipped", countUnit: "heading" },
    { id: "W06", format: PACKAGE_KIND.DOCX, slug: "heading-empty", title: "A heading has no words", countUnit: "heading" },
    { id: "W02", format: PACKAGE_KIND.DOCX, slug: "language-missing", title: "No default language is set", countUnit: "file" },
    { id: "P02", format: PACKAGE_KIND.PPTX, slug: "language-missing", title: "Text on slides has no language set", countUnit: "file" },
  ];

  const CHECKS = Object.freeze(CHECK_LIST.map((c, index) => Object.freeze({ ...c, heuristic: false, severity: index + 1 })));
  const CHECK_BY_ID = Object.freeze(Object.fromEntries(CHECKS.map((c) => [c.id, c])));

  // ============================================================================
  // SMALL HELPERS
  // ============================================================================

  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const wAttr = (el, name) => attrNS(el, NS.W, name);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  /** One reported fault: which check, and where (a structural location, never the document's words). */
  function collector() {
    const items = [];
    return {
      add: (id, where, extra) => items.push({ id, where, extra: extra || null }),
      items,
    };
  }

  /** Why a file's title is a fault: "missing" (no core part), "empty", "default", or null when it is a real title. */
  function titleFault(core) {
    if (!core) return "missing";
    const el = descendants(core, NS_EXTRA.DC, "title")[0];
    const title = norm(el ? el.textContent : "");
    if (!title) return "empty";
    if (DEFAULT_TITLES.includes(title.toLowerCase())) return "default";
    return null;
  }

  const TITLE_SENTENCE = Object.freeze({
    missing: "The file has no document properties part, so it has no title.",
    empty: "The title is empty.",
    default: "The title is one that Office gives by itself.",
  });

  // ============================================================================
  // WORD
  // ============================================================================

  function readStyles(dom) {
    const map = new Map();
    let defaults = null;
    let defaultPara = null;
    if (!dom) return { map, defaults, defaultPara };
    defaults = child(child(descendants(dom, NS.W, "docDefaults")[0], NS.W, "rPrDefault"), NS.W, "rPr");
    for (const s of descendants(dom, NS.W, "style")) {
      const id = wAttr(s, "styleId");
      map.set(id, { id, name: wAttr(child(s, NS.W, "name"), "val") || "", basedOn: wAttr(child(s, NS.W, "basedOn"), "val"), pPr: child(s, NS.W, "pPr") });
      if (wAttr(s, "type") === "paragraph" && wAttr(s, "default") !== null && !isOff(wAttr(s, "default"))) defaultPara = id;
    }
    return { map, defaults, defaultPara };
  }

  /** A style and everything it is based on, nearest first. */
  function styleChain(styles, id) {
    const out = [];
    for (let s = styles.map.get(id), n = 0; s && n < STYLE_CHAIN_MAX; s = styles.map.get(s.basedOn), n++) out.push(s);
    return out;
  }

  /** A paragraph's heading level (1 to 9) by the definition in the header, or null. */
  function headingLevel(styles, p) {
    const pPr = child(p, NS.W, "pPr");
    const ownOutline = wAttr(child(pPr, NS.W, "outlineLvl"), "val");
    if (ownOutline !== null) return Number(ownOutline) < OUTLINE_BODY_TEXT ? Number(ownOutline) + 1 : null;
    for (const s of styleChain(styles, wAttr(child(pPr, NS.W, "pStyle"), "val") || styles.defaultPara)) {
      const named = HEADING_NAME.exec(s.name);
      if (named) return Number(named[1]);
      const styleOutline = wAttr(child(s.pPr, NS.W, "outlineLvl"), "val");
      if (styleOutline !== null) return Number(styleOutline) < OUTLINE_BODY_TEXT ? Number(styleOutline) + 1 : null;
    }
    return null;
  }

  /** The words of a paragraph as a reader meets them. Used to tell an empty paragraph from a filled one; never returned to the caller. */
  function paragraphText(p) {
    const out = [];
    const walk = (node) => {
      for (let n = node.firstChild; n; n = n.nextSibling) {
        if (n.nodeType !== 1) continue;
        if (n.namespaceURI === NS.MC && n.localName === "Fallback") continue;
        if (n.namespaceURI === NS.W) {
          const l = n.localName;
          if (l === "txbxContent" || l === "del" || l === "moveFrom" || l === "delText" || l === "instrText" || l === "drawing" || l === "pict") continue;
          if (l === "t") out.push(n.textContent || "");
          else if (l === "tab") out.push("\t");
          else if (l === "br" || l === "cr") out.push(" ");
        }
        walk(n);
      }
    };
    walk(p);
    return norm(out.join(""));
  }

  const hasObject = (p) => ["drawing", "pict", "object"].some((l) => descendants(p, NS.W, l).length > 0);

  /** OA-13b: true when the paragraph holds an equation, a footnote or endnote reference or a symbol (CONTENT_ELEMENTS), outside mc:Fallback. */
  const hasContent = (p) => CONTENT_ELEMENTS.some((c) => descendants(p, NS[c.ns] || NS_EXTRA[c.ns], c.local).some((el) => !inFallback(el)));

  /** OA-13b: a heading with no words is still not empty when it holds an object (hasObject) or content (hasContent). W06 and the fix share this. */
  const holdsSomething = (p) => hasObject(p) || hasContent(p);

  async function checkWord(reader, found, totals) {
    const titleKind = titleFault(await reader.xml(PART.CORE));
    if (titleKind) found.add("W01", PART.CORE, TITLE_SENTENCE[titleKind]);

    const styles = readStyles(await reader.xml(PART.STYLES));
    const language = wAttr(child(styles.defaults, NS.W, "lang"), "val");
    if (!norm(language)) found.add("W02", `${PART.STYLES} docDefaults`);

    const dom = await reader.xml(PART.BODY);
    const paras = descendants(dom, NS.W, "p")
      .filter((p) => !hasAncestor(p, NS.W, "txbxContent") && !inFallback(p))
      .map((p, i) => ({ el: p, i, text: paragraphText(p), level: headingLevel(styles, p) }));
    const at = (p) => `paragraph ${p.i + 1}`;

    // ----- headings: none (W04), a level skipped (W05), one with no words (W06)
    const headings = paras.filter((p) => p.level !== null);
    totals.headings = headings.length;
    totals.filledParagraphs = paras.filter((p) => p.text).length;
    if (headings.length === 0) found.add("W04", PART.BODY);
    let previous = 0;
    for (const h of headings) {
      if (!h.text) {
        if (!holdsSomething(h.el)) found.add("W06", at(h));
        continue;
      }
      if (h.level > previous + 1) found.add("W05", at(h));
      previous = h.level;
    }

    // ----- tables: the first row carries w:tblHeader. w:tblLook firstRow is NOT read: python-docx writes it on every table.
    const tables = descendants(dom, NS.W, "tbl").filter((t) => !inFallback(t));
    totals.tables = tables.length;
    tables.forEach((tbl, n) => {
      const rows = children(tbl, NS.W, "tr");
      const headerCell = rows.length ? child(child(rows[0], NS.W, "trPr"), NS.W, "tblHeader") : null;
      const headerRowMarked = !!headerCell && !isOff(wAttr(headerCell, "val"));
      if (rows.length && !headerRowMarked) found.add("W09", `table ${n + 1}`);
    });
  }

  // ============================================================================
  // POWERPOINT
  // ============================================================================

  function placeholderOf(el) {
    const nv = children(el, NS.P, null).find((c) => /^nv/.test(c.localName));
    const ph = child(child(nv, NS.P, "nvPr"), NS.P, "ph");
    return ph ? { type: attr(ph, "type") || "obj", idx: attr(ph, "idx") } : null;
  }

  /** The slide's top-level shapes in file order, looking into the first choice of alternate content. */
  function topShapes(dom) {
    const out = [];
    const walk = (node) => {
      for (let n = node.firstChild; n; n = n.nextSibling) {
        if (n.nodeType !== 1) continue;
        if (n.namespaceURI === NS.MC && n.localName === "AlternateContent") {
          const choice = child(n, NS.MC, "Choice");
          if (choice) walk(choice);
        } else if (n.namespaceURI === NS.P && SHAPE_KINDS.includes(n.localName)) out.push(n);
      }
    };
    const tree = child(child(dom.documentElement, NS.P, "cSld"), NS.P, "spTree");
    if (tree) walk(tree);
    return out;
  }

  const shapeText = (el) => descendants(el, NS.A, "t").map((t) => t.textContent || "").join(" ");

  async function checkDeck(reader, found, totals) {
    const titleKind = titleFault(await reader.xml(PART.CORE));
    if (titleKind) found.add("P01", PART.CORE, TITLE_SENTENCE[titleKind]);

    const pres = await reader.xml(PART.PRESENTATION);
    const presRels = await readRelationships(reader, PART.PRESENTATION);
    const slidePaths = children(descendants(pres, NS.P, "sldIdLst")[0], NS.P, "sldId")
      .map((id) => presRels.get(attrNS(id, NS.R, "id")))
      .filter(Boolean)
      .map((rel) => rel.path);
    totals.slides = slidePaths.length;
    totals.tables = 0;

    const seenTitles = new Map();
    const unmarkedSlides = [];
    totals.runs = 0;
    totals.runsNoLanguage = 0;
    for (let i = 0; i < slidePaths.length; i++) {
      const dom = await reader.xml(slidePaths[i]);
      if (!dom) continue;
      const where = `slide ${i + 1}`;

      // ----- title: none, empty (P03), or the same as an earlier slide's (P04)
      const titles = topShapes(dom).filter((s) => {
        const ph = placeholderOf(s);
        return s.localName === "sp" && ph && TITLE_TYPES.includes(ph.type);
      });
      const titleText = norm(titles.map(shapeText).join(" "));
      if (!titleText) found.add("P03", where);
      else {
        const key = titleText.toLowerCase();
        if (seenTitles.has(key)) found.add("P04", where);
        else seenTitles.set(key, i + 1);
      }

      // ----- tables: a:tblPr firstRow marks the header row (P10)
      descendants(dom, NS.A, "tbl").filter((t) => !inFallback(t)).forEach((tbl, n) => {
        totals.tables++;
        const firstRow = attr(child(tbl, NS.A, "tblPr"), "firstRow");
        if (firstRow === null || isOff(firstRow)) found.add("P10", `${where}, table ${n + 1}`);
      });

      // ----- language: every run of slide text should carry one (a:rPr lang)
      let slideUnmarked = 0;
      for (const r of descendants(dom, NS.A, "r").filter((e) => !inFallback(e))) {
        const text = children(r, NS.A, "t").map((t) => t.textContent || "").join("");
        if (!text.trim()) continue;
        totals.runs++;
        if (!norm(attr(child(r, NS.A, "rPr"), "lang"))) {
          totals.runsNoLanguage++;
          slideUnmarked++;
        }
      }
      if (slideUnmarked > 0) unmarkedSlides.push(where);
    }
    if (totals.runsNoLanguage > 0) found.add("P02", unmarkedSlides);
  }

  // ============================================================================
  // THE PROBLEMS
  // ============================================================================

  /** The plain sentence for a rule, made of counts only. */
  function sentence(id, count, totals, extra) {
    switch (id) {
      case "P03": return `${plural(count, "slide has", "slides have")} no title, or an empty one, out of ${plural(totals.slides, "slide", "slides")}.`;
      case "P04": return `${plural(count, "slide repeats", "slides repeat")} the title of an earlier slide.`;
      case "W09": return `${plural(count, "table has", "tables have")} no header row marked, out of ${plural(totals.tables, "table", "tables")}.`;
      case "P10": return `${plural(count, "table has", "tables have")} no header row marked, out of ${plural(totals.tables, "table", "tables")}.`;
      case "W01":
      case "P01": return extra;
      case "W04": return `No paragraph has a heading level, out of ${plural(totals.filledParagraphs, "paragraph with words", "paragraphs with words")}.`;
      case "W05": return `${plural(count, "heading skips", "headings skip")} a level, out of ${plural(totals.headings, "heading", "headings")}.`;
      case "W06": return `${plural(count, "heading has", "headings have")} no words, out of ${plural(totals.headings, "heading", "headings")}.`;
      case "W02": return "No default language is set.";
      case "P02": return `${totals.runsNoLanguage} of ${plural(totals.runs, "run", "runs")} of slide text have no language.`;
      default: return "";
    }
  }

  /** Group the reports by rule, most severe first. W01, P01, W02, P02 and W04 describe the whole file, so they count 1. */
  function buildProblems(items, totals) {
    const WHOLE_FILE = ["W01", "P01", "W02", "P02", "W04"];
    const problems = [];
    for (const check of CHECKS) {
      const mine = items.filter((x) => x.id === check.id);
      if (!mine.length) continue;
      const count = WHOLE_FILE.includes(check.id) ? 1 : mine.length;
      const where = mine.flatMap((x) => [].concat(x.where)).slice(0, MAX_WHERE);
      problems.push({
        ruleId: check.id,
        severity: check.severity,
        title: check.title,
        heuristic: check.heuristic,
        count,
        where,
        found: sentence(check.id, count, totals, mine[0].extra),
      });
    }
    return problems;
  }

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  /**
   * @param {object} pkg a package returned by OfficeFiles.open (anything else is refused BAD_INPUT)
   * @param {object} [options] reserved; nothing is read from it yet
   * @returns {Promise<{kind: string, problems: Array}>}
   */
  async function checks(pkg, options) {
    const state = stateOf(pkg);
    const reader = createReader(state);
    const found = collector();
    const totals = {};
    if (state.kind === PACKAGE_KIND.DOCX) await checkWord(reader, found, totals);
    else await checkDeck(reader, found, totals);
    const problems = buildProblems(found.items, totals);
    logInfo(`checked a ${state.kind}: ${problems.length} kind(s) of problem`);
    return { kind: state.kind, problems };
  }

  if (typeof OF.checks === "function") {
    logWarn("OfficeFiles.checks is already published; keeping the first one");
  } else {
    OF.checks = checks;
    OF.CHECKS = CHECKS;
    /** OA-13: the Word readers office-fixes.js reuses, so a fix picks its paragraphs by the same definition W06 does. Not part of the public API. */
    OF.checksKit = Object.freeze({ readStyles, headingLevel, paragraphText, hasObject, holdsSomething, wAttr });
  }
})();
