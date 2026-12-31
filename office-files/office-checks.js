/**
 * Office files - checks (OA-9)
 *
 * OfficeFiles.checks(pkg, options) reads a Word or PowerPoint package already opened by OfficeFiles.open and returns
 * { kind, problems }: the faults that code can find by reading a fact the file states. OfficeFiles.CHECKS is the frozen table of
 * the twelve checks, most severe first. READ ONLY: it never writes to the package, and a file the safe opener refuses never
 * reaches it, because the only way in is a package returned by OfficeFiles.open (anything else is a BAD_INPUT refusal).
 *
 * The Image Describer's document panel loads this file (since OA-14) and image-describer/image-describer-checks-panel.js shows
 * what it returns. It was proved in code first (.claude/office-files/checks/prove-checks.mjs). Requires office-package.js to be
 * loaded first. It uses nothing else.
 *
 * A problem is { ruleId, severity, title, heuristic, count, where, found }, the shape word-forms/word-forms-audit.js returns:
 * - severity is the rule's place in CHECKS (1 is most severe), the order OA-8 ranked them in;
 * - count is how many things the rule found (see CHECKS[].countUnit);
 * - where holds up to MAX_WHERE STRUCTURAL locations (a part name, a paragraph, table or slide number counted from 1), never a
 *   quotation of the document's words, UNLESS the caller passes { quote: true } (OA-15, Matthew's ruling of 16 December 2026: Word
 *   shows no paragraph numbers, so "paragraph 12" is no use to a person; the words near the fault are). With quote: true, a Word
 *   problem for W05, W06 or W09 gains `places`, one { where, near, nearRole, preview } per `where`, built from the page's own
 *   reading and cut to QUOTE_WORDS words: `near` is the document's words alone (or ""), and `nearRole` says where they stand
 *   (NEAR_ROLE). The words go to the caller and nowhere else. Without quote the output holds no word of the document;
 * - a Word result also carries `headings`, the heading total, whatever the options (OA-15);
 * - OA-16: a Word result also carries `contrast`, { runs, failed, passed, automatic, cantTell, reasons }: every visible text run of
 *   word/document.xml sorted into one bucket, so a screen can say what was NOT judged. W16 (text colour) reports only runs whose
 *   text colour and background the code can read; automatic colour, a text box, a table style, a page or picture that may sit behind
 *   the text, or a colour too close to the line to be sure of after a theme tint or shade is `cantTell`, never "passed". A W16 problem
 *   also carries `pairs`, up to five { fg, bg, ratio, need, runs }: hex and numbers, never the document's words;
 * - OA-19: a PowerPoint result also carries `contrast`, the same shape with fifteen reason keys, and P13 (the same title as W16) raises
 *   one item per slide holding a failing run, `where` "slide N". A run is judged against its own fill or what lies behind its box
 *   (rule B of OA-17), or left can't tell with one reason. Gradients, pictures, charts, rotated or unreadable boxes, animated or soft-edged
 *   shapes behind the text, a colour-map override, text that may overflow its box and a size or colour too close to call are never judged;
 * - found is a plain sentence made of counts only;
 * - heuristic is false for all twelve: each reads a fact the file states (whether the fact is a fault can still need a person).
 * One problem per rule that fires, most severe first.
 *
 * THE TWELVE CHECKS, in severity order: P03 and P04 (slide titles), W09 and P10 (table header rows), W01 and P01 (document title),
 * W04, W05 and W06 (headings), W02 and P02 (default language), then W16 (Word text colour, OA-16, last so no earlier severity moves).
 * The ids are OA-8's (.claude/measurements/oa-8-office-checks/plan.md); W16 is the OA-8 plan's W16, certain cases only.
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

  /** OA-15: how many words of the document a quoted place keeps before it is cut with an ellipsis. */
  const QUOTE_WORDS = 8;
  const ELLIPSIS = "…";
  /** OA-15: the rules whose `where` names paragraphs or tables in a Word file, so they can be given `places`. */
  const PLACE_RULES = Object.freeze(["W05", "W06", "W09", "W16"]);
  const PLACE_ROLE = Object.freeze({ BEFORE: "before", MEANT: "meant", AFTER: "after" });
  const PLACE_KIND = Object.freeze({ HEADING: "heading", PARAGRAPH: "paragraph" });
  /**
   * Where a place's `near` words stand, from the item's own side: AFTER means the item comes after those words (words found before
   * an empty heading), BEFORE that it comes before them (words found only after it), TABLE the table's first cell's words,
   * TABLE_EMPTY a table whose first cell has none, OWN the item's own words, NONE no words at all. The panel writes the line.
   */
  const NEAR_ROLE = Object.freeze({
    AFTER: "after",
    BEFORE: "before",
    TABLE: "table",
    TABLE_EMPTY: "table-empty",
    OWN: "own",
    NONE: "none",
  });

  const NS_EXTRA = Object.freeze({
    DC: "http://purl.org/dc/elements/1.1/",
    MATH: "http://schemas.openxmlformats.org/officeDocument/2006/math",
  });
  /** OA-23a: the namespace of a link's colour extension, and its value for "draw this link as ordinary text". */
  const NS_HLINK_COLOUR = "http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor";
  const LINK_AS_TEXT = "tx";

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
    { id: "P03", format: PACKAGE_KIND.PPTX, slug: "slide-no-title", title: "Missing slide title", countUnit: "slide" },
    { id: "P04", format: PACKAGE_KIND.PPTX, slug: "slide-title-repeated", title: "Duplicate slide title", countUnit: "slide after the first with that title" },
    { id: "W09", format: PACKAGE_KIND.DOCX, slug: "table-no-header-row", title: "Table has no header row", countUnit: "table" },
    { id: "P10", format: PACKAGE_KIND.PPTX, slug: "table-no-header-row", title: "Table has no header row", countUnit: "table" },
    { id: "W01", format: PACKAGE_KIND.DOCX, slug: "title-missing-or-default", title: "Missing document title", countUnit: "file" },
    { id: "P01", format: PACKAGE_KIND.PPTX, slug: "title-missing-or-default", title: "Missing presentation title", countUnit: "file" },
    { id: "W04", format: PACKAGE_KIND.DOCX, slug: "no-headings", title: "No headings", countUnit: "file" },
    { id: "W05", format: PACKAGE_KIND.DOCX, slug: "heading-level-skipped", title: "Skipped heading level", countUnit: "heading" },
    { id: "W06", format: PACKAGE_KIND.DOCX, slug: "heading-empty", title: "Empty heading", countUnit: "heading" },
    { id: "W02", format: PACKAGE_KIND.DOCX, slug: "language-missing", title: "No language set", countUnit: "file" },
    { id: "P02", format: PACKAGE_KIND.PPTX, slug: "language-missing", title: "No language set", countUnit: "file" },
    // OA-16: last, so no earlier check's severity moves.
    { id: "W16", format: PACKAGE_KIND.DOCX, slug: "text-colour-contrast", title: "Low contrast text", countUnit: "paragraph" },
    // OA-19: after W16, so no severity moves. Same title as W16: one name for a person, whichever file it is.
    { id: "P13", format: PACKAGE_KIND.PPTX, slug: "text-colour-contrast", title: "Low contrast text", countUnit: "slide" },
  ];

  const CHECKS = Object.freeze(CHECK_LIST.map((c, index) => Object.freeze({ ...c, heuristic: false, severity: index + 1 })));
  const CHECK_BY_ID = Object.freeze(Object.fromEntries(CHECKS.map((c) => [c.id, c])));

  // ============================================================================
  // SMALL HELPERS
  // ============================================================================

  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const wAttr = (el, name) => attrNS(el, NS.W, name);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  /** OA-15: the first QUOTE_WORDS words of a string, with an ellipsis when there were more. "" stays "". */
  function cut(text) {
    const words = norm(text).split(" ").filter(Boolean);
    if (words.length <= QUOTE_WORDS) return words.join(" ");
    return words.slice(0, QUOTE_WORDS).join(" ") + ELLIPSIS;
  }

  /**
   * One reported fault: which check, and where (a structural location, never the document's words). `ref` is what the quoted
   * places are built from; it is kept on the item and only read when the caller asked for quote.
   */
  function collector() {
    const items = [];
    return {
      add: (id, where, extra, ref) => items.push({ id, where, extra: extra || null, ref: ref || null }),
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

  /** OA-15: where a table's quoted place is read from: its first paragraph (-1 when none is read) and its first cell's words. */
  function tableRef(paras, tbl, firstRow) {
    const indexOf = (el) => paras.findIndex((p) => p.el === el);
    const first = descendants(tbl, NS.W, "p").map(indexOf).find((i) => i >= 0);
    const cell = child(firstRow, NS.W, "tc");
    const words = cell ? descendants(cell, NS.W, "p").map(indexOf).filter((i) => i >= 0).map((i) => paras[i].text).join(" ") : "";
    return { kind: "table", i: first === undefined ? -1 : first, text: norm(words) };
  }

  // ----- OA-16: contrast (W16). Text colour against what is behind it, reported only where code can be sure.
  // Ported from .claude/measurements/oa-12-ally-examples/contrast.mjs (the Word half); nothing is imported from there.

  const CONTRAST_BUCKET = Object.freeze({ FAILED: "failed", PASSED: "passed", AUTOMATIC: "automatic", CANT_TELL: "cantTell" });
  /** Why a run was not judged. Every run in the cantTell bucket carries exactly one. Order here is the order a run's reasons are tried. */
  const CONTRAST_REASON = Object.freeze({
    TABLE_STYLE: "TABLE_STYLE",
    TEXT_BOX: "TEXT_BOX",
    UNREADABLE: "UNREADABLE",
    PAGE_COLOUR: "PAGE_COLOUR",
    BEHIND_TEXT: "BEHIND_TEXT",
    WATERMARK: "WATERMARK",
    NEAR_LINE: "NEAR_LINE",
  });
  const CONTRAST_NEED = Object.freeze({ NORMAL: 4.5, LARGE: 3 });
  /** R4: a ratio within this of its threshold, after a theme tint or shade, is too close to call. */
  const NEAR_LINE_BAND = 0.25;
  /** R3: sizes are half-points in w:sz. 36 is 18 pt, 28 is 14 pt (large only when bold), 20 is the 10 pt used when no size is found anywhere. */
  const LARGE_HALF_POINTS = 36;
  const LARGE_BOLD_HALF_POINTS = 28;
  const DEFAULT_HALF_POINTS = 20;
  const MAX_PAIRS = 5;
  const RATIO_SCALE = 100; // two decimals
  const HEX_COLOUR = /^[0-9a-f]{6}$/i;
  const HEX_BASE = 16;
  const WHITE = "FFFFFF";
  const HEADER_PART = /^word\/header\d*\.xml$/;
  const PART_THEME = "word/theme/theme1.xml";
  const PART_SETTINGS = "word/settings.xml";
  const BEHIND_DOC_ON = Object.freeze(["1", "true", "on"]);

  /**
   * Whether an old-style (VML) shape's style puts it behind the text (OA-39). Word writes a negative z-index for behind, a positive one
   * for in front, and no position at all for in the line. A place that cannot be read counts as behind: no style, a z-index that is not
   * a number, or a floating shape that states none.
   */
  function vmlStyleIsBehind(style) {
    if (!style) return true;
    const z = /(?:^|;)\s*z-index\s*:([^;]*)/i.exec(style);
    if (!z) return /(?:^|;)\s*position\s*:\s*absolute\b/i.test(style);
    const order = z[1].trim() === "" ? NaN : Number(z[1]);
    return !Number.isFinite(order) || order < 0;
  }
  /** The WCAG relative-luminance constants (sRGB). */
  const SRGB = Object.freeze({ MAX: 255, LINEAR_CUT: 0.03928, LINEAR_DIV: 12.92, OFFSET: 0.055, SCALE: 1.055, GAMMA: 2.4, R: 0.2126, G: 0.7152, B: 0.0722, FLARE: 0.05 });
  const THEME_COLOUR_NAMES = Object.freeze(["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"]);
  /** Word's themeColor values to the theme's own names. */
  const WORD_THEME_TO_SCHEME = Object.freeze({
    dark1: "dk1", light1: "lt1", dark2: "dk2", light2: "lt2", text1: "dk1", background1: "lt1", text2: "dk2", background2: "lt2",
    accent1: "accent1", accent2: "accent2", accent3: "accent3", accent4: "accent4", accent5: "accent5", accent6: "accent6",
    hyperlink: "hlink", followedHyperlink: "folHlink",
  });
  const HIGHLIGHT_HEX = Object.freeze({
    yellow: "FFFF00", green: "00FF00", cyan: "00FFFF", magenta: "FF00FF", blue: "0000FF", red: "FF0000", darkBlue: "000080", darkCyan: "008080",
    darkGreen: "008000", darkMagenta: "800080", darkRed: "800000", darkYellow: "808000", darkGray: "808080", lightGray: "C0C0C0", black: "000000", white: "FFFFFF",
  });
  const SHADING = Object.freeze({ CLEAR: "clear", SOLID: "solid", NIL: "nil", AUTO: "auto" });

  const hexToRgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), HEX_BASE));
  const rgbToHex = (rgb) => rgb.map((c) => Math.max(0, Math.min(SRGB.MAX, Math.round(c))).toString(HEX_BASE).padStart(2, "0")).join("").toUpperCase();
  const linearChannel = (c) => {
    const s = c / SRGB.MAX;
    return s <= SRGB.LINEAR_CUT ? s / SRGB.LINEAR_DIV : ((s + SRGB.OFFSET) / SRGB.SCALE) ** SRGB.GAMMA;
  };
  const luminanceOf = (hex) => {
    const [r, g, b] = hexToRgb(hex);
    return SRGB.R * linearChannel(r) + SRGB.G * linearChannel(g) + SRGB.B * linearChannel(b);
  };
  const contrastRatio = (a, b) => {
    const la = luminanceOf(a);
    const lb = luminanceOf(b);
    return (Math.max(la, lb) + SRGB.FLARE) / (Math.min(la, lb) + SRGB.FLARE);
  };
  /** Word's themeShade s: c' = c * s / 255. themeTint t: c' = 255 - (255 - c) * t / 255. Approximate (see R4). */
  function tintOrShade(hex, tint, shade) {
    let rgb = hexToRgb(hex);
    if (shade) rgb = rgb.map((c) => (c * parseInt(shade, HEX_BASE)) / SRGB.MAX);
    if (tint) rgb = rgb.map((c) => SRGB.MAX - ((SRGB.MAX - c) * parseInt(tint, HEX_BASE)) / SRGB.MAX);
    return rgbToHex(rgb);
  }

  /** Theme colour name to hex, from word/theme/theme1.xml (an empty object when there is no theme). */
  function readTheme(dom) {
    const colours = {};
    const scheme = descendants(dom, NS.A, "clrScheme")[0];
    for (const name of THEME_COLOUR_NAMES) {
      const holder = child(scheme, NS.A, name);
      const c = children(holder, NS.A, null)[0];
      if (!c) continue;
      const hex = c.localName === "srgbClr" ? attr(c, "val") : c.localName === "sysClr" ? attr(c, "lastClr") : null;
      if (hex && HEX_COLOUR.test(hex)) colours[name] = hex.toUpperCase();
    }
    return colours;
  }

  const isOnValue = (v) => v === null || !isOff(v);

  /**
   * Reads what is behind and in front of every visible text run of word/document.xml, and sorts each into one bucket (R1).
   * Returns { runs, failed, passed, automatic, cantTell, reasons, problemRuns: [{ para, fg, bg, need, ratio }] }.
   */
  async function readContrast(reader, dom, styles, paras, partNames) {
    const theme = readTheme(await reader.xml(PART_THEME));
    const settings = await reader.xml(PART_SETTINGS);
    const showBackground = !!settings && descendants(settings, NS.W, "displayBackgroundShape").length > 0;
    const paraIndex = new Map(paras.map((p) => [p.el, p.i]));
    const defaultsRPr = styles.defaults;
    const rawStyles = new Map();
    // styles.map holds only pPr; the run properties and the table style rules are read again from the part.
    const stylesDom = await reader.xml(PART.STYLES);
    for (const s of descendants(stylesDom, NS.W, "style")) rawStyles.set(wAttr(s, "styleId"), s);
    const chain = (id) => {
      const out = [];
      const seen = new Set();
      for (let s = rawStyles.get(id); id && s && !seen.has(id); s = rawStyles.get(id)) {
        seen.add(id);
        out.push(s);
        id = wAttr(child(s, NS.W, "basedOn"), "val");
      }
      return out;
    };

    // ----- the page behind an unshaded run (R5): decided once for the whole file
    const pageColour = (() => {
      const bg = descendants(dom, NS.W, "background")[0];
      if (!bg) return null;
      // A background that holds a picture or fill (a child element) is not a plain colour; one without the display setting is not shown.
      const hasFill = Array.from(bg.childNodes).some((n) => n.nodeType === 1);
      if (!showBackground || hasFill) return { unknown: CONTRAST_REASON.PAGE_COLOUR };
      const theme1 = wAttr(bg, "themeColor");
      if (theme1) return themed(theme1, wAttr(bg, "themeTint"), wAttr(bg, "themeShade"));
      const v = wAttr(bg, "color");
      return v && HEX_COLOUR.test(v) ? { hex: v.toUpperCase() } : { unknown: CONTRAST_REASON.PAGE_COLOUR };
    })();
    const behindDoc = (part) => descendants(part, NS.WP, "anchor").some((a) => !inFallback(a) && BEHIND_DOC_ON.includes((attr(a, "behindDoc") || "").toLowerCase()));
    // A holder with no old-style shape is unreadable unless it holds a drawing, whose own anchor behindDoc() has already read.
    const holderBehind = (holder) => {
      const shapes = children(holder, NS.V, null).filter((e) => e.localName !== "shapetype");
      return shapes.length ? shapes.some((e) => vmlStyleIsBehind(attr(e, "style"))) : !descendants(holder, NS.W, "drawing").length;
    };
    const shapeBehind = (part) => ["pict", "object"].some((l) => descendants(part, NS.W, l).some((e) => !inFallback(e) && holderBehind(e)));
    const bodyBehind = behindDoc(dom) || shapeBehind(dom);
    let watermark = false;
    for (const name of partNames.filter((n) => HEADER_PART.test(n))) {
      const part = await reader.xml(name);
      if (part && (behindDoc(part) || shapeBehind(part))) watermark = true;
    }

    function themed(base, tint, shade) {
      const mapped = WORD_THEME_TO_SCHEME[base];
      const hex = mapped && theme[mapped];
      if (!hex) return { unknown: CONTRAST_REASON.UNREADABLE };
      return tint || shade ? { hex: tintOrShade(hex, tint, shade), viaTintShade: true } : { hex };
    }
    function colourOf(el) {
      const tc = wAttr(el, "themeColor");
      if (tc) return themed(tc, wAttr(el, "themeTint"), wAttr(el, "themeShade"));
      const v = wAttr(el, "val");
      if (v === SHADING.AUTO) return { auto: true };
      return v && HEX_COLOUR.test(v) ? { hex: v.toUpperCase() } : { unknown: CONTRAST_REASON.UNREADABLE };
    }
    /** null means no shading here, so the next place is tried. */
    function shadingOf(shd) {
      if (!shd) return null;
      const v = wAttr(shd, "val");
      if (v === null || v === SHADING.NIL) return null;
      const pick = (hex, themeName, tint, shade) => {
        if (themeName) return themed(themeName, tint, shade);
        if (hex === null) return null;
        if (hex === SHADING.AUTO) return v === SHADING.CLEAR ? null : { unknown: CONTRAST_REASON.UNREADABLE };
        return HEX_COLOUR.test(hex) ? { hex: hex.toUpperCase() } : { unknown: CONTRAST_REASON.UNREADABLE };
      };
      if (v === SHADING.CLEAR) return pick(wAttr(shd, "fill"), wAttr(shd, "themeFill"), wAttr(shd, "themeFillTint"), wAttr(shd, "themeFillShade"));
      if (v === SHADING.SOLID) return pick(wAttr(shd, "color"), wAttr(shd, "themeColor"), wAttr(shd, "themeTint"), wAttr(shd, "themeShade"));
      return { unknown: CONTRAST_REASON.UNREADABLE };
    }
    const ancestorOf = (el, local) => {
      for (let n = el.parentNode; n && n.nodeType === 1; n = n.parentNode) if (n.namespaceURI === NS.W && n.localName === local) return n;
      return null;
    };
    const firstOf = (list, local) => {
      for (const x of list) {
        const e = child(x, NS.W, local);
        if (e) return e;
      }
      return null;
    };

    const out = { runs: 0, failed: 0, passed: 0, automatic: 0, cantTell: 0, reasons: Object.fromEntries(Object.values(CONTRAST_REASON).map((k) => [k, 0])), problemRuns: [] };
    // OA-20: one row per visible run (hex, numbers and ids, never words), for the colour fix. Read by colourRuns; never returned by checks().
    out.rows = [];
    const ordinals = elementOrdinals(dom);
    let cur = null;
    const settle = (bucket, reason) => {
      out[bucket]++;
      if (reason) out.reasons[reason]++;
      if (cur) Object.assign(cur, { bucket, reason: reason || null });
    };

    for (const r of descendants(dom, NS.W, "r")) {
      if (inFallback(r)) continue;
      // Only this run's own w:t: a run that holds a text box has no words of its own (the box's runs are read as their own).
      if (!children(r, NS.W, "t").map((t) => t.textContent || "").join("").trim()) continue;
      const rPr = child(r, NS.W, "rPr");
      const para = ancestorOf(r, "p");
      const pPr = para && child(para, NS.W, "pPr");
      const paraStyle = chain(wAttr(child(pPr, NS.W, "pStyle"), "val") || styles.defaultPara);
      const charStyle = chain(wAttr(child(rPr, NS.W, "rStyle"), "val"));
      const tbl = ancestorOf(r, "tbl");
      const tblStyle = tbl ? chain(wAttr(child(child(tbl, NS.W, "tblPr"), NS.W, "tblStyle"), "val")) : [];
      const rPrs = [rPr, ...charStyle.map((s) => child(s, NS.W, "rPr")), ...paraStyle.map((s) => child(s, NS.W, "rPr"))];
      const rPrsWithTable = [...rPrs, ...tblStyle.map((s) => child(s, NS.W, "rPr")), defaultsRPr];

      const vanish = firstOf(rPrsWithTable, "vanish");
      if (vanish && isOnValue(wAttr(vanish, "val"))) continue;
      out.runs++;
      cur = { ord: ordinals.get(r) };
      out.rows.push(cur);

      // the text colour
      let fg;
      const colourEl = firstOf(rPrs, "color");
      if (colourEl) fg = colourOf(colourEl);
      else {
        const tableConditional = tblStyle.some((s) => descendants(s, NS.W, "tblStylePr").some((p) => descendants(p, NS.W, "color").length));
        const tableColour = firstOf(tblStyle.map((s) => child(s, NS.W, "rPr")), "color");
        if (tableColour) fg = colourOf(tableColour);
        else if (tableConditional) fg = { unknown: CONTRAST_REASON.TABLE_STYLE };
        else {
          const d = defaultsRPr && child(defaultsRPr, NS.W, "color");
          fg = d ? colourOf(d) : { auto: true };
        }
      }

      // OA-20: where the colour was stated (the run, a character style, the paragraph's style, or the default paragraph style) and which style holds it.
      const colourAt = colourEl ? rPrs.findIndex((p) => p && child(p, NS.W, "color") === colourEl) : -1;
      const colourStyle = colourAt > 0 && colourEl.parentNode && colourEl.parentNode.parentNode ? colourEl.parentNode.parentNode : null;
      Object.assign(cur, {
        fg: fg.hex || null,
        fgVia: !!fg.viaTintShade,
        src: !colourEl ? COLOUR_SOURCE.OTHER : colourAt === 0 ? COLOUR_SOURCE.RUN : colourAt <= charStyle.length ? COLOUR_SOURCE.CHAR_STYLE : wAttr(child(pPr, NS.W, "pStyle"), "val") ? COLOUR_SOURCE.PARA_STYLE : COLOUR_SOURCE.DEFAULT_PARA_STYLE,
        styleId: colourStyle ? wAttr(colourStyle, "styleId") : null,
        themed: !!colourEl && !!wAttr(colourEl, "themeColor"),
      });
      // R2: automatic is never a fault and never passed
      if (fg.auto) {
        settle(CONTRAST_BUCKET.AUTOMATIC);
        continue;
      }

      // size and weight (R3)
      const szEl = firstOf(rPrsWithTable, "sz");
      const half = szEl ? parseInt(wAttr(szEl, "val"), 10) : DEFAULT_HALF_POINTS;
      const boldEl = firstOf(rPrsWithTable, "b");
      const bold = !!boldEl && isOnValue(wAttr(boldEl, "val"));
      const large = half >= LARGE_HALF_POINTS || (half >= LARGE_BOLD_HALF_POINTS && bold);

      // what is behind it
      let bg = null;
      for (const props of rPrs) {
        const hl = child(props, NS.W, "highlight");
        if (hl && wAttr(hl, "val") !== "none") {
          bg = HIGHLIGHT_HEX[wAttr(hl, "val")] ? { hex: HIGHLIGHT_HEX[wAttr(hl, "val")] } : { unknown: CONTRAST_REASON.UNREADABLE };
          break;
        }
        bg = shadingOf(child(props, NS.W, "shd"));
        if (bg) break;
      }
      if (!bg) bg = shadingOf(child(pPr, NS.W, "shd"));
      if (!bg) for (const s of paraStyle) { bg = shadingOf(child(child(s, NS.W, "pPr"), NS.W, "shd")); if (bg) break; }
      if (!bg) {
        for (let c = ancestorOf(r, "tc"); c && !bg; c = c.parentNode && ancestorOf(c, "tc")) bg = shadingOf(child(child(c, NS.W, "tcPr"), NS.W, "shd"));
      }
      const inBox = !!ancestorOf(r, "txbxContent");
      if (!bg && tblStyle.some((s) => descendants(s, NS.W, "shd").length)) bg = { unknown: CONTRAST_REASON.TABLE_STYLE };
      if (!bg) {
        // R5: no shading of its own, so the page is behind it, and the page is white only when nothing says otherwise
        if (pageColour) bg = pageColour;
        else if (bodyBehind) bg = { unknown: CONTRAST_REASON.BEHIND_TEXT };
        else if (watermark) bg = { unknown: CONTRAST_REASON.WATERMARK };
        else bg = { hex: WHITE };
      }

      Object.assign(cur, { bg: bg.hex || null, bgVia: !!bg.viaTintShade, large });
      // R6: a run in a text box is never judged (the box's own fill is not read)
      const reason = inBox ? CONTRAST_REASON.TEXT_BOX : fg.unknown || bg.unknown || null;
      if (reason) {
        settle(CONTRAST_BUCKET.CANT_TELL, reason);
        continue;
      }
      const need = large ? CONTRAST_NEED.LARGE : CONTRAST_NEED.NORMAL;
      const ratio = contrastRatio(fg.hex, bg.hex);
      Object.assign(cur, { need, ratio });
      // R4: a tint or shade is approximate, so a result close to the line is not certain
      if ((fg.viaTintShade || bg.viaTintShade) && Math.abs(ratio - need) <= NEAR_LINE_BAND) {
        settle(CONTRAST_BUCKET.CANT_TELL, CONTRAST_REASON.NEAR_LINE);
        continue;
      }
      if (ratio >= need) {
        settle(CONTRAST_BUCKET.PASSED);
        continue;
      }
      settle(CONTRAST_BUCKET.FAILED);
      out.problemRuns.push({ para: paraIndex.has(para) ? paraIndex.get(para) : -1, fg: fg.hex, bg: bg.hex, need, ratio });
    }
    return out;
  }

  /** R8: up to five { fg, bg, ratio, need, runs } pairs, most runs first, ties by lower ratio. */
  function contrastPairs(problemRuns) {
    const map = new Map();
    for (const run of problemRuns) {
      const key = `${run.fg}|${run.bg}|${run.need}`;
      const pair = map.get(key) || { fg: run.fg, bg: run.bg, ratio: run.ratio, need: run.need, runs: 0 };
      pair.runs++;
      map.set(key, pair);
    }
    return [...map.values()]
      .sort((a, b) => b.runs - a.runs || a.ratio - b.ratio)
      .slice(0, MAX_PAIRS)
      .map((p) => ({ fg: p.fg, bg: p.bg, ratio: Math.round(p.ratio * RATIO_SCALE) / RATIO_SCALE, need: p.need, runs: p.runs }));
  }

  async function checkWord(reader, found, totals, partNames) {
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
    totals.paras = paras; // OA-15: what a quoted place is read from; never returned
    if (headings.length === 0) found.add("W04", PART.BODY);
    let previous = 0;
    for (const h of headings) {
      if (!h.text) {
        if (!holdsSomething(h.el)) found.add("W06", at(h), null, { kind: "para", i: h.i });
        continue;
      }
      if (h.level > previous + 1) found.add("W05", at(h), null, { kind: "para", i: h.i });
      previous = h.level;
    }

    // ----- tables: the first row carries w:tblHeader. w:tblLook firstRow is NOT read: python-docx writes it on every table.
    const tables = descendants(dom, NS.W, "tbl").filter((t) => !inFallback(t));
    totals.tables = tables.length;
    tables.forEach((tbl, n) => {
      const rows = children(tbl, NS.W, "tr");
      const headerCell = rows.length ? child(child(rows[0], NS.W, "trPr"), NS.W, "tblHeader") : null;
      const headerRowMarked = !!headerCell && !isOff(wAttr(headerCell, "val"));
      if (rows.length && !headerRowMarked) found.add("W09", `table ${n + 1}`, null, tableRef(paras, tbl, rows[0]));
    });

    // ----- OA-16: text colour (W16), one item per paragraph holding a run that fails
    const contrast = await readContrast(reader, dom, styles, paras, partNames);
    totals.contrast = {
      runs: contrast.runs,
      failed: contrast.failed,
      passed: contrast.passed,
      automatic: contrast.automatic,
      cantTell: contrast.cantTell,
      reasons: contrast.reasons,
    };
    totals.contrastPairs = contrastPairs(contrast.problemRuns);
    totals.contrastRows = contrast.rows; // OA-20: read by colourRuns; never returned by checks()
    const failedParas = [...new Set(contrast.problemRuns.map((x) => x.para).filter((i) => i >= 0))].sort((a, b) => a - b);
    for (const i of failedParas) found.add("W16", `paragraph ${i + 1}`, null, { kind: "para", i });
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
    totals.slidePaths = slidePaths; // OA-19: P13 reads the same slides, in the same order; never returned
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

  // ----- OA-19: PowerPoint contrast (P13). Text colour against what lies behind its box, or "can't tell" with a reason.
  // Rule B of .claude/measurements/oa-17-pptx-contrast-grounding/pptx-geometry.mjs, PORTED (nothing is imported from there), with
  // OA-17's agreed deviations kept and the dispatch's changes added: S3a (fontScale), S3b (unknown size), S4 (near the line),
  // S6 (overflow), S7 (animated), S8 (colour-map override) and S9 (soft edges). Gradients stay can't tell (S5). Every run lands in
  // exactly one bucket, and the answer is hex, numbers and reason codes, never the deck's words.

  const { toArray } = OF.internals;

  /** S10: every reason a PowerPoint run can be left unjudged. A run carries one. */
  const DECK_REASON = Object.freeze({
    PICTURE: "PICTURE",
    CHART_OR_TABLE: "CHART_OR_TABLE",
    NOT_SOLID: "NOT_SOLID",
    PARTIAL: "PARTIAL",
    UNRESOLVED_BOX: "UNRESOLVED_BOX",
    ROTATED: "ROTATED",
    MASTER_ART: "MASTER_ART",
    TABLE_STYLE: "TABLE_STYLE",
    FG_UNKNOWN: "FG_UNKNOWN",
    BG_UNRESOLVED: "BG_UNRESOLVED",
    SIZE_UNKNOWN: "SIZE_UNKNOWN",
    NEAR_LINE: "NEAR_LINE",
    OVERFLOW: "OVERFLOW",
    ANIMATED: "ANIMATED",
    COLOUR_MAP: "COLOUR_MAP",
  });
  const DECK_SOURCE = Object.freeze({ SLIDE: "slide", LAYOUT: "layout", MASTER: "master" });
  const DECK_REL = Object.freeze({ LAYOUT: "/slideLayout", MASTER: "/slideMaster", THEME: "/theme" });
  /** a:rPr sz is in hundredths of a point: 18 pt, or 14 pt when bold, is large text. */
  const DECK_LARGE = Object.freeze({ SIZE: 1800, BOLD_SIZE: 1400 });
  /** a:lumMod, a:lumOff, a:alpha and a:normAutofit fontScale are thousandths of a percent. */
  const PERCENT_FULL = 100000;
  /** p:bgRef idx above this reads the theme's background fill list, below it the ordinary one. */
  const BG_STYLE_BASE = 1000;
  const FIT = Object.freeze({ NORM: "normAutofit", SHAPE: "spAutoFit", NONE: "noAutofit" });
  const FIT_NAMES = Object.freeze([FIT.NORM, FIT.SHAPE, FIT.NONE]);
  const WRAP_NONE = "none";
  const FILL_NOT_SOLID = Object.freeze(["gradFill", "pattFill", "blipFill", "grpFill"]);
  const LUM_MODIFIERS = Object.freeze(["lumMod", "lumOff"]);
  const PLACEHOLDER_COLOUR = "phClr";
  const HUE_SECTORS = 6;
  const THIRD = 1 / 3;
  const TITLE_ROLE_TYPES = Object.freeze(["title", "ctrTitle"]);
  const FOOTER_ROLE_TYPES = Object.freeze(["dt", "ftr", "sldNum"]);
  /** A read the module could not finish (a layout, master or theme that will not parse): every run on that slide is can't tell. */
  const BROKEN_PART = Object.freeze({ broken: true });

  const isTrueValue = (v) => v === "1" || v === "true";
  const isFalseValue = (v) => v === "0" || v === "false";
  /** Rule B's reading of an attribute: an empty value is "not stated". */
  const stated = (el, name) => {
    const v = attr(el, name);
    return v ? v : null;
  };
  const toInt = (s) => {
    if (s === null || s === undefined || s === "") return null;
    const n = Number(s);
    return Number.isFinite(n) ? Math.round(n) : null;
  };
  const elementKids = (el) => (el ? toArray(el.childNodes).filter((n) => n.nodeType === 1) : []);

  function rgbToHsl([r, g, b]) {
    const rr = r / SRGB.MAX;
    const gg = g / SRGB.MAX;
    const bb = b / SRGB.MAX;
    const max = Math.max(rr, gg, bb);
    const min = Math.min(rr, gg, bb);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === rr ? (gg - bb) / d + (gg < bb ? HUE_SECTORS : 0) : max === gg ? (bb - rr) / d + 2 : (rr - gg) / d + 4;
    return [h / HUE_SECTORS, s, l];
  }

  function hslToRgb([h, s, l]) {
    if (s === 0) return [l * SRGB.MAX, l * SRGB.MAX, l * SRGB.MAX];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const channel = (t0) => {
      let t = t0;
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / HUE_SECTORS) return p + (q - p) * HUE_SECTORS * t;
      if (t < 1 / 2) return q;
      if (t < 2 * THIRD) return p + (q - p) * (2 * THIRD - t) * HUE_SECTORS;
      return p;
    };
    return [channel(h + THIRD) * SRGB.MAX, channel(h) * SRGB.MAX, channel(h - THIRD) * SRGB.MAX];
  }

  /** The theme part: colour names to hex, and the two fill style lists (what a style's fillRef idx and a bgRef idx point at). */
  function readDeckTheme(dom) {
    const out = { colours: {}, fill: [], bgFill: [] };
    if (!dom) return out;
    out.colours = readTheme(dom);
    const fmt = descendants(dom, NS.A, "fmtScheme")[0];
    out.fill = elementKids(child(fmt, NS.A, "fillStyleLst"));
    out.bgFill = elementKids(child(fmt, NS.A, "bgFillStyleLst"));
    return out;
  }

  // ---- box geometry, in slide EMUs
  const boxesOverlap = (a, b) => Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 0 && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > 0;
  const boxCovers = (a, b) => a.x1 <= b.x1 && a.y1 <= b.y1 && a.x2 >= b.x2 && a.y2 >= b.y2;

  function transformOf(xe) {
    if (!xe) return null;
    const off = child(xe, NS.A, "off");
    const ext = child(xe, NS.A, "ext");
    const chOff = child(xe, NS.A, "chOff");
    const chExt = child(xe, NS.A, "chExt");
    return {
      x: off ? toInt(stated(off, "x")) : null,
      y: off ? toInt(stated(off, "y")) : null,
      cx: ext ? toInt(stated(ext, "cx")) : null,
      cy: ext ? toInt(stated(ext, "cy")) : null,
      chX: chOff ? toInt(stated(chOff, "x")) : null,
      chY: chOff ? toInt(stated(chOff, "y")) : null,
      chCx: chExt ? toInt(stated(chExt, "cx")) : null,
      chCy: chExt ? toInt(stated(chExt, "cy")) : null,
      rot: toInt(stated(xe, "rot")) || 0,
      flip: isTrueValue(stated(xe, "flipH")) || isTrueValue(stated(xe, "flipV")),
    };
  }

  const mapThroughGroup = (g, b) => {
    const kx = g.cx / g.chCx;
    const ky = g.cy / g.chCy;
    return {
      x1: Math.round(g.x + (b.x1 - g.chX) * kx),
      y1: Math.round(g.y + (b.y1 - g.chY) * ky),
      x2: Math.round(g.x + (b.x2 - g.chX) * kx),
      y2: Math.round(g.y + (b.y2 - g.chY) * ky),
    };
  };

  /**
   * Judges every visible text run of one slide. `env` holds the parsed slide, layout, master and theme, the deck's default text style
   * and slide size. `emit` is called once per run with its bucket, reason and numbers.
   */
  function judgeSlide(env, emit) {
    const { slide, layout, master, theme, defaultTextStyle, slideSize } = env;
    const isParentPart = (el) => el.ownerDocument !== slide;

    // ----- the colour map: the slide's override, else the layout's, else the master's (S8 says what is certain under an override)
    const overrideOf = (dom) => {
      const ovr = dom && descendants(dom, NS.P, "clrMapOvr")[0];
      return (ovr && child(ovr, NS.A, "overrideClrMapping")) || null;
    };
    const slideOverride = !!overrideOf(slide);
    const mapEl = overrideOf(slide) || overrideOf(layout) || (master && descendants(master, NS.P, "clrMap")[0]);
    const clrMap = {};
    if (mapEl) for (const a of toArray(mapEl.attributes)) clrMap[a.name] = a.value;

    // ----- colour and fill resolution. An unknown carries its reason code; a colour carries whether a lumMod or lumOff touched it (S4)
    // and whether a scheme colour was read from a layout or master part (S8).
    function resolveColour(el, phClr) {
      let base;
      let viaParent = false;
      let viaMod = false;
      const name = el.localName;
      if (name === "srgbClr") base = HEX_COLOUR.test(stated(el, "val") || "") ? stated(el, "val").toUpperCase() : null;
      else if (name === "sysClr") base = HEX_COLOUR.test(stated(el, "lastClr") || "") ? stated(el, "lastClr").toUpperCase() : null;
      else if (name === "schemeClr") {
        const v = stated(el, "val");
        if (v === PLACEHOLDER_COLOUR) {
          if (!phClr) return { unknown: DECK_REASON.NOT_SOLID };
          base = phClr.hex;
          viaParent = phClr.viaParent;
          viaMod = phClr.viaMod;
        } else {
          base = theme.colours[clrMap[v] || v] || null;
          viaParent = isParentPart(el);
        }
      } else return { unknown: DECK_REASON.NOT_SOLID };
      if (!base) return { unknown: DECK_REASON.NOT_SOLID };
      for (const m of elementKids(el)) {
        const val = parseInt(stated(m, "val") || "0", 10);
        if (LUM_MODIFIERS.includes(m.localName)) {
          const hsl = rgbToHsl(hexToRgb(base));
          hsl[2] = Math.max(0, Math.min(1, m.localName === "lumMod" ? hsl[2] * (val / PERCENT_FULL) : hsl[2] + val / PERCENT_FULL));
          base = rgbToHex(hslToRgb(hsl));
          viaMod = true;
        } else if (m.localName === "alpha") {
          if (val < PERCENT_FULL) return { unknown: DECK_REASON.NOT_SOLID };
        } else return { unknown: DECK_REASON.NOT_SOLID };
      }
      return { hex: base, viaParent, viaMod };
    }

    function fillIn(container, phClr) {
      for (const c of elementKids(container)) {
        if (c.localName === "solidFill") {
          const col = elementKids(c)[0];
          return col ? resolveColour(col, phClr) : { unknown: DECK_REASON.NOT_SOLID };
        }
        if (c.localName === "noFill") return { none: true };
        if (FILL_NOT_SOLID.includes(c.localName)) return { unknown: c.localName === "blipFill" ? DECK_REASON.PICTURE : DECK_REASON.NOT_SOLID };
      }
      return null;
    }

    function themeFill(list, idx, ref) {
      if (idx <= 0) return { none: true };
      const style = list[idx - 1 - (idx > BG_STYLE_BASE ? BG_STYLE_BASE : 0)];
      if (!style) return { unknown: DECK_REASON.NOT_SOLID };
      const col = elementKids(ref)[0];
      const phClr = col ? resolveColour(col) : null;
      if (phClr && phClr.unknown) return phClr;
      if (style.localName === "solidFill") {
        const c = elementKids(style)[0];
        return c ? resolveColour(c, phClr) : { unknown: DECK_REASON.NOT_SOLID };
      }
      if (style.localName === "noFill") return { none: true };
      return { unknown: style.localName === "blipFill" ? DECK_REASON.PICTURE : DECK_REASON.NOT_SOLID };
    }

    function backgroundOf(dom) {
      const bg = dom && descendants(dom, NS.P, "bg")[0];
      if (!bg) return null;
      const pr = child(bg, NS.P, "bgPr");
      if (pr) return fillIn(pr);
      const ref = child(bg, NS.P, "bgRef");
      if (ref) {
        const idx = parseInt(stated(ref, "idx") || "0", 10);
        return themeFill(idx > BG_STYLE_BASE ? theme.bgFill : theme.fill, idx > BG_STYLE_BASE ? idx - BG_STYLE_BASE : idx, ref);
      }
      return null;
    }

    const slideBackground = () => {
      for (const d of [slide, layout, master]) {
        const b = backgroundOf(d);
        if (b && !b.none) return b;
      }
      return { unknown: DECK_REASON.BG_UNRESOLVED };
    };

    // ----- placeholders and the chain a run's text properties are read through
    const placeholderOfShape = (el) => {
      const nv = child(el, NS.P, "nvSpPr") || child(el, NS.P, "nvPicPr") || child(el, NS.P, "nvGraphicFramePr") || child(el, NS.P, "nvCxnSpPr");
      const ph = child(child(nv, NS.P, "nvPr"), NS.P, "ph");
      return ph ? { type: stated(ph, "type") || "obj", idx: stated(ph, "idx") } : null;
    };
    const phOfSp = (sp) => {
      const ph = child(child(child(sp, NS.P, "nvSpPr"), NS.P, "nvPr"), NS.P, "ph");
      return ph ? { type: stated(ph, "type") || "obj", idx: stated(ph, "idx") } : null;
    };
    const roleOf = (t) => (TITLE_ROLE_TYPES.includes(t) ? "title" : FOOTER_ROLE_TYPES.includes(t) ? t : "body");
    const findPlaceholder = (dom, ph, isMaster) => {
      if (!dom) return null;
      const all = descendants(dom, NS.P, "sp").filter((s) => phOfSp(s));
      if (!isMaster) {
        if (ph.idx) {
          const m = all.find((s) => phOfSp(s).idx === ph.idx);
          if (m) return m;
        }
        const t = all.find((s) => phOfSp(s).type === ph.type);
        if (t) return t;
      }
      return all.find((s) => roleOf(phOfSp(s).type) === roleOf(ph.type)) || null;
    };

    function runChain(sp, run, lvl, tableStyled) {
      const out = [{ el: child(run, NS.A, "rPr") }];
      const lvlName = `lvl${lvl}pPr`;
      const def = (lst) => child(child(lst, NS.A, lvlName), NS.A, "defRPr");
      const ph = sp && phOfSp(sp);
      if (sp) out.push({ el: def(child(child(sp, NS.P, "txBody"), NS.A, "lstStyle")) });
      if (ph) {
        const lp = findPlaceholder(layout, ph, false);
        if (lp) out.push({ el: def(child(child(lp, NS.P, "txBody"), NS.A, "lstStyle")) });
        const mp = findPlaceholder(master, ph, true);
        if (mp) out.push({ el: def(child(child(mp, NS.P, "txBody"), NS.A, "lstStyle")) });
      }
      const fontRef = sp && child(child(sp, NS.P, "style"), NS.A, "fontRef");
      if (fontRef && elementKids(fontRef)[0]) out.push({ fontRef: elementKids(fontRef)[0] });
      if (tableStyled) out.push({ tableStyle: true });
      const tx = master && descendants(master, NS.P, "txStyles")[0];
      const role = ph ? (TITLE_ROLE_TYPES.includes(ph.type) ? "titleStyle" : FOOTER_ROLE_TYPES.includes(ph.type) ? "otherStyle" : "bodyStyle") : "otherStyle";
      out.push({ el: def(child(tx, NS.P, role)) });
      out.push({ el: def(defaultTextStyle) });
      return out;
    }

    /** S3b: `sz` is null when nothing in the chain states a size (rule B read that as 18 pt, which is large). */
    function sizeAndBold(chain) {
      let sz = null;
      let b = null;
      for (const c of chain) {
        if (!c.el) continue;
        if (sz === null && stated(c.el, "sz")) sz = parseInt(stated(c.el, "sz"), 10);
        if (b === null && attr(c.el, "b") !== null) b = isTrueValue(attr(c.el, "b"));
      }
      return { sz, b: !!b };
    }

    /**
     * OA-23a: true for a link whose markup tells PowerPoint to draw it as ordinary text (a hlinkClr extension saying "tx"): the run's own colour, or the
     * one it would inherit. Our description slides write it, and PowerPoint does when a person recolours a link.
     */
    function linkTakesTextColour(run) {
      const link = child(child(run, NS.A, "rPr"), NS.A, "hlinkClick");
      return descendants(link, NS_HLINK_COLOUR, "hlinkClr").some((e) => stated(e, "val") === LINK_AS_TEXT);
    }

    function foreground(chain, run) {
      // OA-23c: any other link is drawn in the theme's link colour, whatever fill it carries (measured in a text box, OA-23r and OA-23a). That this
      // holds in a table cell or a styled shape too is inferred, not measured.
      const link = child(child(run, NS.A, "rPr"), NS.A, "hlinkClick");
      if (link && !linkTakesTextColour(run)) {
        const h = theme.colours[clrMap.hlink || "hlink"];
        return h ? { hex: h, viaParent: false, viaMod: false } : { unknown: DECK_REASON.FG_UNKNOWN };
      }
      for (const c of chain) {
        if (c.tableStyle) return { unknown: DECK_REASON.FG_UNKNOWN };
        if (c.fontRef) return resolveColour(c.fontRef);
        if (!c.el) continue;
        const f = fillIn(c.el);
        if (f) return f.none ? { unknown: DECK_REASON.FG_UNKNOWN } : f;
      }
      return { unknown: DECK_REASON.FG_UNKNOWN };
    }

    /** OA-21: what the colour fix needs to find a run again and to aim its options: the run, its slide, whether any link in its chain states a size, whether it has its own solid colour, whether it is a hyperlink. */
    function runIdentity(slideDom, run, chain) {
      const rPr = child(run, NS.A, "rPr");
      const own = fillIn(rPr);
      return { run, slide: slideDom, sizeKnown: sizeAndBold(chain).sz !== null, ownFill: !!(own && own.hex), isLink: !!child(rPr, NS.A, "hlinkClick") };
    }

    // ----- a shape's own fill: its spPr, else its layout or master placeholder's, else its style's fillRef; useBgFill is the slide's background
    const ownFillOf = (sp) => {
      if (isTrueValue(stated(sp, "useBgFill"))) return slideBackground();
      let f = fillIn(child(sp, NS.P, "spPr"));
      if (!f) {
        const ph = phOfSp(sp);
        if (ph) {
          for (const d of [findPlaceholder(layout, ph, false), findPlaceholder(master, ph, true)]) {
            const ff = d && fillIn(child(d, NS.P, "spPr"));
            if (ff) {
              f = ff;
              break;
            }
          }
        }
      }
      if (!f) {
        const ref = child(child(sp, NS.P, "style"), NS.A, "fillRef");
        if (ref) f = themeFill(theme.fill, parseInt(stated(ref, "idx") || "0", 10), ref);
      }
      return f;
    };

    // ----- the elements on the slide, layout and master, in drawing order, with boxes in slide EMUs
    const showLayoutArt = !isFalseValue(stated(slide.documentElement, "showMasterSp"));
    const showMasterArt = showLayoutArt && !isFalseValue(layout && stated(layout.documentElement, "showMasterSp"));

    // S7: shapes a click makes appear, or moves, named by the slide's own timing
    const animatedIds = new Set(descendants(descendants(slide, NS.P, "timing")[0], NS.P, "spTgt").map((t) => stated(t, "spid")).filter(Boolean));
    const idOfShape = (n, groupFrame) => {
      const nv = groupFrame ? child(n, NS.P, "nvGrpSpPr") : child(n, NS.P, "nvSpPr") || child(n, NS.P, "nvPicPr") || child(n, NS.P, "nvGraphicFramePr") || child(n, NS.P, "nvCxnSpPr");
      return child(nv, NS.P, "cNvPr");
    };

    function leafRecord(n, kind, groups, unres, source, order, animated) {
      const ph = placeholderOfShape(n);
      if (source !== DECK_SOURCE.SLIDE && ph) return null; // layout and master placeholders do not draw on the slide
      const cNv = idOfShape(n, false);
      const rec = { el: n, kind, source, order, box: null, unres: null, bound: null, hidden: isTrueValue(stated(cNv, "hidden")), animated: animated || animatedIds.has(stated(cNv, "id")) };
      if (unres) {
        rec.unres = unres;
        return rec;
      }
      const xe = kind === "graphicFrame" ? child(n, NS.P, "xfrm") : child(child(n, NS.P, "spPr"), NS.A, "xfrm");
      let xf = transformOf(xe);
      if (!xf && source === DECK_SOURCE.SLIDE && ph) {
        for (const d of [findPlaceholder(layout, ph, false), findPlaceholder(master, ph, true)]) {
          const e = d && transformOf(child(child(d, NS.P, "spPr"), NS.A, "xfrm"));
          if (e && e.x !== null) {
            xf = e;
            break;
          }
        }
      }
      if (!xf || xf.x === null || xf.y === null || xf.cx === null || xf.cy === null) {
        rec.unres = { reason: DECK_REASON.UNRESOLVED_BOX };
        return rec;
      }
      let box = { x1: xf.x, y1: xf.y, x2: xf.x + xf.cx, y2: xf.y + xf.cy };
      if (xf.rot || xf.flip) {
        rec.unres = { reason: DECK_REASON.ROTATED };
        if (groups.length === 0) {
          // a rotated shape stays inside a square of half-diagonal radius round its centre
          const cx = (box.x1 + box.x2) / 2;
          const cy = (box.y1 + box.y2) / 2;
          const r = Math.hypot(xf.cx, xf.cy) / 2;
          rec.bound = { x1: cx - r, y1: cy - r, x2: cx + r, y2: cy + r };
        }
        rec.box = box;
        return rec;
      }
      for (let i = groups.length - 1; i >= 0; i--) box = mapThroughGroup(groups[i], box);
      rec.box = box;
      return rec;
    }

    function walkTree(parent, groups, unres, source, out, animated) {
      for (const n of elementKids(parent)) {
        if (n.namespaceURI === NS.MC && n.localName === "AlternateContent") {
          const choice = child(n, NS.MC, "Choice");
          if (choice) walkTree(choice, groups, unres, source, out, animated);
          continue;
        }
        if (n.namespaceURI !== NS.P || !SHAPE_KINDS.includes(n.localName)) continue;
        if (n.localName === "grpSp") {
          const x = transformOf(child(child(n, NS.P, "grpSpPr"), NS.A, "xfrm"));
          let groupUnres = unres;
          let g = null;
          if (!groupUnres) {
            if (!x || [x.x, x.y, x.cx, x.cy, x.chX, x.chY, x.chCx, x.chCy].some((v) => v === null) || x.chCx === 0 || x.chCy === 0) groupUnres = { reason: DECK_REASON.UNRESOLVED_BOX };
            else if (x.rot || x.flip) groupUnres = { reason: DECK_REASON.ROTATED };
            else g = x;
          }
          const groupAnimated = animated || animatedIds.has(stated(idOfShape(n, true), "id"));
          walkTree(n, g ? [...groups, g] : groups, groupUnres, source, out, groupAnimated);
          continue;
        }
        const rec = leafRecord(n, n.localName, groups, unres, source, out.length, animated);
        if (rec) out.push(rec);
      }
    }

    const treeOf = (dom) => (dom ? child(descendants(dom, NS.P, "cSld")[0], NS.P, "spTree") : null);
    const slideRecs = [];
    const layoutRecs = [];
    const masterRecs = [];
    walkTree(treeOf(slide), [], null, DECK_SOURCE.SLIDE, slideRecs, false);
    if (layout && showLayoutArt) walkTree(treeOf(layout), [], null, DECK_SOURCE.LAYOUT, layoutRecs, false);
    if (master && showMasterArt) walkTree(treeOf(master), [], null, DECK_SOURCE.MASTER, masterRecs, false);
    const recOf = new Map(slideRecs.map((r) => [r.el, r]));

    /** What a recorded element does to text behind it: nothing, something it cannot read ("block"), or a solid fill. */
    const classes = new Map();
    function classify(rec) {
      if (classes.has(rec)) return classes.get(rec);
      let c;
      if (rec.hidden) c = { k: "none" };
      else if (rec.kind === "pic") c = { k: "block", reason: DECK_REASON.PICTURE };
      else if (rec.kind === "graphicFrame") c = { k: "block", reason: DECK_REASON.CHART_OR_TABLE };
      else if (rec.kind === "cxnSp") c = { k: "none" };
      else {
        const f = ownFillOf(rec.el);
        if (!f || f.none) c = { k: "none" };
        else if (f.unknown) c = { k: "block", reason: f.unknown };
        else {
          const spPr = child(rec.el, NS.P, "spPr");
          c = {
            k: "solid",
            hex: f.hex,
            viaMod: f.viaMod,
            viaParent: f.viaParent,
            rect: stated(child(spPr, NS.A, "prstGeom"), "prst") === "rect",
            soft: !!child(child(spPr, NS.A, "effectLst"), NS.A, "softEdge"), // S9: a soft edge is not a full cover
          };
        }
      }
      classes.set(rec, c);
      return c;
    }
    const drawsOnSlide = (rec) => classify(rec).k !== "none";

    const slideBackgroundVerdict = () => {
      const b = slideBackground();
      return b.unknown ? { cant: b.unknown } : { hex: b.hex, src: "slideBg", viaMod: b.viaMod, viaParent: b.viaParent };
    };

    /** RULE B step 2: a text shape with no fill of its own is judged by what lies behind its box, or can't tell. `S` needs order, box and unres. */
    function geometryVerdict(S) {
      const behind = [...masterRecs, ...layoutRecs, ...slideRecs.filter((r) => r.order < S.order)].filter(drawsOnSlide);
      if (!behind.length) return slideBackgroundVerdict();
      if (S.unres) return { cant: S.unres.reason };
      const ov = []; // nearest to the text first
      for (let i = behind.length - 1; i >= 0; i--) {
        const r = behind[i];
        const c = classify(r);
        if (r.unres && !r.bound) {
          ov.push({ r, c, unresolved: true });
          continue;
        }
        if (r.unres) {
          if (boxesOverlap(r.bound, S.box)) ov.push({ r, c, rotated: true });
          continue;
        }
        if (boxesOverlap(r.box, S.box)) ov.push({ r, c });
      }
      if (!ov.length) return slideBackgroundVerdict();
      const reasonOf = (o) => (o.r.source !== DECK_SOURCE.SLIDE ? DECK_REASON.MASTER_ART : o.unresolved || o.rotated ? o.r.unres.reason : o.c.k === "block" ? o.c.reason : DECK_REASON.PARTIAL);
      const top = ov[0];
      const exact = !top.unresolved && !top.rotated && top.c.k === "solid";
      const covered = exact && boxCovers(top.r.box, S.box);
      const solidAll = (o) => !o.unresolved && !o.rotated && o.c.k === "solid";
      if (covered && top.c.rect && !top.c.soft) {
        const bad = ov.slice(1).find((o) => !solidAll(o));
        if (!bad) return { hex: top.c.hex, src: `shape:${top.r.source}`, viaMod: top.c.viaMod, viaParent: top.c.viaParent, animated: ov.some((o) => o.r.animated) };
        return { cant: reasonOf(bad) };
      }
      return { cant: reasonOf(top), soft: covered && top.c.rect && top.c.soft };
    }
    const verdictMemo = new Map();
    const geometryBackground = (S) => {
      if (!verdictMemo.has(S)) verdictMemo.set(S, geometryVerdict(S));
      return verdictMemo.get(S);
    };

    // ----- S6: can the text grow past its box, and does what it could grow onto differ?
    const bodyPrChain = (sp, tb) => {
      const out = [child(tb, NS.A, "bodyPr")];
      const ph = phOfSp(sp);
      if (ph) for (const d of [findPlaceholder(layout, ph, false), findPlaceholder(master, ph, true)]) out.push(d ? child(child(d, NS.P, "txBody"), NS.A, "bodyPr") : null);
      return out.filter(Boolean);
    };
    const firstStated = (chain, name) => {
      for (const bp of chain) {
        const v = stated(bp, name);
        if (v) return v;
      }
      return null;
    };
    /** The effective fit is the first bodyPr in the chain (shape, layout placeholder, master placeholder) that states one. */
    function growthOf(sp, tb) {
      const chain = bodyPrChain(sp, tb);
      let fit = null;
      let fitEl = null;
      for (const bp of chain) {
        fit = FIT_NAMES.find((n) => child(bp, NS.A, n)) || null;
        if (fit) {
          fitEl = child(bp, NS.A, fit);
          break;
        }
      }
      const scale = fit === FIT.NORM ? toInt(stated(fitEl, "fontScale")) : null; // S3a
      return { growSide: firstStated(chain, "wrap") === WRAP_NONE, growDown: fit !== FIT.NORM, fontScale: scale === null ? PERCENT_FULL : scale };
    }
    /** True when growing the box to the slide's edge, in each direction it can grow, puts a different background or a can't-tell under the text. */
    function mayOverflow(S, growth, judgedHex) {
      if (!growth || !(growth.growSide || growth.growDown)) return false;
      if (S.unres || !S.box || !slideSize) return true;
      const b = S.box;
      const grown = {
        x1: growth.growSide ? Math.min(b.x1, 0) : b.x1,
        x2: growth.growSide ? Math.max(b.x2, slideSize.cx) : b.x2,
        y1: b.y1,
        y2: growth.growDown ? Math.max(b.y2, slideSize.cy) : b.y2,
      };
      const v = geometryVerdict({ unres: null, order: S.order, box: grown });
      return !!v.cant || v.hex !== judgedHex;
    }

    // ----- the verdict for one run
    /** `size`: { sz, b }; `growth`: from growthOf, or null for a table cell (a row grows with its text and is not assessed). */
    function judgeRun(S, fg, bgB, size, growth) {
      const flags = {};
      const row = { path: env.path, slide: env.number, bucket: CONTRAST_BUCKET.CANT_TELL, reason: null, fg: null, bg: null, need: null, ratio: null, flags };
      const cant = (reason) => {
        row.reason = reason;
        emit(row);
      };
      if (fg.unknown) return cant(DECK_REASON.FG_UNKNOWN);
      if (bgB.cant) {
        flags.s9 = !!bgB.soft;
        return cant(bgB.cant);
      }
      row.fg = fg.hex;
      row.bg = bgB.hex;
      if (slideOverride && (fg.viaParent || bgB.viaParent)) {
        flags.s8 = true;
        return cant(DECK_REASON.COLOUR_MAP);
      }
      if (bgB.animated) {
        flags.s7 = true;
        return cant(DECK_REASON.ANIMATED);
      }
      if (mayOverflow(S, growth, bgB.hex)) {
        flags.s6 = true;
        return cant(DECK_REASON.OVERFLOW);
      }
      const ratio = contrastRatio(fg.hex, bgB.hex);
      row.ratio = ratio;
      const known = size.sz !== null;
      // S3a: PowerPoint shrinks the text by fontScale to make it fit, so the shrunk size decides the threshold (whole hundredths of a point)
      const shrunk = known ? Math.round((size.sz * (growth ? growth.fontScale : PERCENT_FULL)) / PERCENT_FULL) : null;
      const isLarge = (sz) => sz >= DECK_LARGE.SIZE || (sz >= DECK_LARGE.BOLD_SIZE && size.b);
      const need = known ? (isLarge(shrunk) ? CONTRAST_NEED.LARGE : CONTRAST_NEED.NORMAL) : null;
      if (known && shrunk !== size.sz) flags.s3a = isLarge(shrunk) !== isLarge(size.sz);
      row.need = need;
      const lines = known ? [need] : [CONTRAST_NEED.LARGE, CONTRAST_NEED.NORMAL];
      if ((fg.viaMod || bgB.viaMod) && lines.some((n) => Math.abs(ratio - n) <= NEAR_LINE_BAND)) {
        flags.s4 = true;
        return cant(DECK_REASON.NEAR_LINE);
      }
      if (!known) {
        // S3b: judged only when the verdict is the same at both thresholds
        if (ratio >= CONTRAST_NEED.NORMAL) row.bucket = CONTRAST_BUCKET.PASSED;
        else if (ratio < CONTRAST_NEED.LARGE) row.bucket = CONTRAST_BUCKET.FAILED;
        else {
          flags.s3b = true;
          return cant(DECK_REASON.SIZE_UNKNOWN);
        }
        row.need = row.bucket === CONTRAST_BUCKET.FAILED ? CONTRAST_NEED.LARGE : CONTRAST_NEED.NORMAL;
        emit(row);
        return null;
      }
      row.bucket = ratio >= need ? CONTRAST_BUCKET.PASSED : CONTRAST_BUCKET.FAILED;
      emit(row);
      return null;
    }

    const bgOf = (own, S, extra) => {
      if (own && !own.none) return own.unknown ? { cant: own.unknown } : { hex: own.hex, src: "own", viaMod: own.viaMod, viaParent: own.viaParent };
      return extra ? extra() : S ? geometryBackground(S) : { cant: DECK_REASON.UNRESOLVED_BOX };
    };
    const levelOf = (para) => parseInt(stated(child(para, NS.A, "pPr"), "lvl") || "0", 10) + 1;
    const runText = (run) => descendants(run, NS.A, "t").map((x) => x.textContent).join("");

    // shapes
    for (const sp of descendants(slide, NS.P, "sp")) {
      if (inFallback(sp)) continue;
      const tb = child(sp, NS.P, "txBody");
      if (!tb) continue;
      const S = recOf.get(sp) || null;
      const own = ownFillOf(sp);
      const growth = S ? growthOf(sp, tb) : null;
      for (const para of children(tb, NS.A, "p")) {
        for (const run of children(para, NS.A, "r")) {
          if (!runText(run).trim()) continue;
          if (env.broken) {
            judgeBroken(emit, env);
            continue;
          }
          const chain = runChain(sp, run, levelOf(para), false);
          env.at = runIdentity(slide, run, chain); // OA-21: who this run is, read by deckColourRuns; nothing the checks decide uses it
          judgeRun(S, foreground(chain, run), bgOf(own, S), sizeAndBold(chain), growth);
        }
      }
    }
    // table cells: the text shape is the table's graphic frame
    for (const tc of descendants(slide, NS.A, "tc")) {
      if (inFallback(tc)) continue;
      const tblEl = ancestorElement(tc, NS.A, "tbl");
      const frame = ancestorElement(tc, NS.P, "graphicFrame");
      const S = (frame && recOf.get(frame)) || null;
      const styled = !!(tblEl && descendants(tblEl, NS.A, "tableStyleId").length);
      const tb = child(tc, NS.A, "txBody");
      const cellFill = fillIn(child(tc, NS.A, "tcPr"));
      const extra = () => (!cellFill && styled ? { cant: DECK_REASON.TABLE_STYLE } : S ? geometryBackground(S) : { cant: DECK_REASON.UNRESOLVED_BOX });
      for (const para of children(tb, NS.A, "p")) {
        for (const run of children(para, NS.A, "r")) {
          if (!runText(run).trim()) continue;
          if (env.broken) {
            judgeBroken(emit, env);
            continue;
          }
          const chain = runChain(null, run, levelOf(para), styled);
          env.at = runIdentity(slide, run, chain); // OA-21 (see above)
          judgeRun(S, foreground(chain, run), bgOf(cellFill, S, extra), sizeAndBold(chain), null);
        }
      }
    }
  }

  const ancestorElement = (el, ns, local) => {
    for (let n = el.parentNode; n && n.nodeType === 1; n = n.parentNode) if (n.namespaceURI === ns && n.localName === local) return n;
    return null;
  };

  /** A slide whose layout, master or theme could not be read: its text is counted and none of it is judged. */
  function judgeBroken(emit, env) {
    emit({ path: env.path, slide: env.number, bucket: CONTRAST_BUCKET.CANT_TELL, reason: DECK_REASON.BG_UNRESOLVED, fg: null, bg: null, need: null, ratio: null, flags: {} });
  }

  /**
   * Reads every slide in presentation order and sorts every visible text run into one bucket (S2).
   * Returns the Word shape: { runs, failed, passed, automatic, cantTell, reasons, problemRuns: [{ slide, fg, bg, need, ratio }] } and `rows`.
   */
  async function readDeckContrast(reader, slidePaths) {
    const out = {
      runs: 0,
      failed: 0,
      passed: 0,
      automatic: 0, // PowerPoint has no automatic colour: every run resolves a colour through its chain or is FG_UNKNOWN. Present so the shape matches Word's.
      cantTell: 0,
      reasons: Object.fromEntries(Object.values(DECK_REASON).map((k) => [k, 0])),
      problemRuns: [],
      rows: [],
      at: [], // OA-21: one identity per row, in the same order (null for a run on a slide that could not be read)
    };
    const cache = new Map();
    const loadPart = async (partPath) => {
      if (!partPath) return null;
      if (!cache.has(partPath)) {
        try {
          cache.set(partPath, await reader.xml(partPath));
        } catch (e) {
          logWarn(`P13 could not read ${partPath}:`, e && e.code);
          cache.set(partPath, BROKEN_PART);
        }
      }
      return cache.get(partPath);
    };
    const relCache = new Map();
    const relTarget = async (partPath, typeEnd) => {
      if (!relCache.has(partPath)) {
        try {
          relCache.set(partPath, await readRelationships(reader, partPath));
        } catch (e) {
          relCache.set(partPath, BROKEN_PART);
        }
      }
      const rels = relCache.get(partPath);
      if (rels === BROKEN_PART) return BROKEN_PART;
      for (const rel of rels.values()) if ((rel.type || "").endsWith(typeEnd)) return rel.path;
      return null;
    };
    const themes = new Map();

    const pres = await loadPart(PART.PRESENTATION);
    const presRoot = pres && pres !== BROKEN_PART ? pres.documentElement : null;
    const defaultTextStyle = presRoot ? child(presRoot, NS.P, "defaultTextStyle") : null;
    const size = presRoot ? child(presRoot, NS.P, "sldSz") : null;
    const slideSize = size && toInt(stated(size, "cx")) > 0 && toInt(stated(size, "cy")) > 0 ? { cx: toInt(stated(size, "cx")), cy: toInt(stated(size, "cy")) } : null;

    for (let i = 0; i < slidePaths.length; i++) {
      const slide = await reader.xml(slidePaths[i]);
      if (!slide) continue;
      let broken = false;
      const part = async (path) => {
        const dom = await loadPart(path);
        if (dom === BROKEN_PART) {
          broken = true;
          return null;
        }
        return dom;
      };
      const target = async (from, typeEnd) => {
        const t = await relTarget(from, typeEnd);
        if (t === BROKEN_PART) {
          broken = true;
          return null;
        }
        return t;
      };
      const layoutPath = await target(slidePaths[i], DECK_REL.LAYOUT);
      const layout = await part(layoutPath);
      const masterPath = layoutPath ? await target(layoutPath, DECK_REL.MASTER) : null;
      const master = await part(masterPath);
      const themePath = masterPath ? await target(masterPath, DECK_REL.THEME) : null;
      if (themePath && !themes.has(themePath)) themes.set(themePath, readDeckTheme(await part(themePath)));
      const theme = (themePath && themes.get(themePath)) || readDeckTheme(null);
      const env = { slide, layout, master, theme, defaultTextStyle, slideSize, path: slidePaths[i], number: i + 1, broken };
      judgeSlide(env, (row) => {
        out.runs++;
        out[row.bucket]++;
        if (row.reason) out.reasons[row.reason]++;
        out.rows.push(row);
        out.at.push(env.at || null);
        env.at = null;
        if (row.bucket === CONTRAST_BUCKET.FAILED) out.problemRuns.push({ slide: i, fg: row.fg, bg: row.bg, need: row.need, ratio: row.ratio });
      });
    }
    return out;
  }

  /** P13: one item per slide holding a run that fails. Reads its own copy of the slides, so the first pass's byte count is not doubled. */
  async function checkDeckContrast(reader, found, totals) {
    const contrast = await readDeckContrast(reader, totals.slidePaths);
    totals.contrast = {
      runs: contrast.runs,
      failed: contrast.failed,
      passed: contrast.passed,
      automatic: contrast.automatic,
      cantTell: contrast.cantTell,
      reasons: contrast.reasons,
    };
    totals.contrastPairs = contrastPairs(contrast.problemRuns);
    const failedSlides = [...new Set(contrast.problemRuns.map((x) => x.slide))].sort((a, b) => a - b);
    for (const i of failedSlides) found.add("P13", `slide ${i + 1}`);
    return contrast;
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
      case "W04": return totals.filledParagraphs === 0 ? "This document has no text." : `This document has ${plural(totals.filledParagraphs, "paragraph of text and it is not a heading", "paragraphs of text and none is a heading")}.`;
      case "W05": return `${plural(count, "heading skips", "headings skip")} a level, out of ${plural(totals.headings, "heading", "headings")}.`;
      case "W06": return `${plural(count, "heading is", "headings are")} empty, out of ${plural(totals.headings, "heading", "headings")}.`;
      case "W16": return `Found in ${plural(count, "paragraph", "paragraphs")}.`;
      case "P13": return `Found on ${plural(count, "slide", "slides")}.`;
      case "W02": return "No default language is set.";
      case "P02": return totals.runsNoLanguage === totals.runs ? "None of the text on the slides has a language set." : "Some of the text on the slides has no language set.";
      default: return "";
    }
  }

  /** OA-15: one paragraph as a preview item. */
  function previewItem(role, para) {
    return { role, kind: para.level === null ? PLACE_KIND.PARAGRAPH : PLACE_KIND.HEADING, level: para.level, text: cut(para.text) };
  }

  /**
   * OA-15: the quoted place for one reported item: the document's words that say where (`near`, with `nearRole` saying where they
   * stand) and the paragraph before, the one meant and the one after, all read from the same `paras` the checks count with. Only
   * called when the caller passed quote: true.
   */
  function placeOf(item, paras) {
    const ref = item.ref;
    const meant = ref && paras[ref.i];
    if (!ref || !meant) return { where: item.where, near: "", nearRole: ref && ref.kind === "table" ? NEAR_ROLE.TABLE_EMPTY : NEAR_ROLE.NONE, preview: [] };
    let near;
    let nearRole;
    if (ref.kind === "table") {
      near = ref.text ? cut(ref.text) : "";
      nearRole = near ? NEAR_ROLE.TABLE : NEAR_ROLE.TABLE_EMPTY;
    } else if (item.id === "W06") {
      const words = (j) => paras[j].text;
      let before = -1;
      for (let j = ref.i - 1; j >= 0 && before < 0; j--) if (words(j)) before = j;
      let after = -1;
      for (let j = ref.i + 1; j < paras.length && after < 0; j++) if (words(j)) after = j;
      // Words BEFORE the heading: the heading is AFTER them. Words only after it: the heading is BEFORE them.
      if (before >= 0) [near, nearRole] = [cut(words(before)), NEAR_ROLE.AFTER];
      else if (after >= 0) [near, nearRole] = [cut(words(after)), NEAR_ROLE.BEFORE];
      else [near, nearRole] = ["", NEAR_ROLE.NONE];
    } else {
      near = cut(meant.text);
      nearRole = near ? NEAR_ROLE.OWN : NEAR_ROLE.NONE;
    }
    const preview = [];
    if (paras[ref.i - 1]) preview.push(previewItem(PLACE_ROLE.BEFORE, paras[ref.i - 1]));
    preview.push(previewItem(PLACE_ROLE.MEANT, meant));
    if (paras[ref.i + 1]) preview.push(previewItem(PLACE_ROLE.AFTER, paras[ref.i + 1]));
    return { where: item.where, near, nearRole, preview };
  }

  /** Group the reports by rule, most severe first. W01, P01, W02, P02 and W04 describe the whole file, so they count 1. */
  function buildProblems(items, totals, quote) {
    const WHOLE_FILE = ["W01", "P01", "W02", "P02", "W04"];
    const problems = [];
    for (const check of CHECKS) {
      const mine = items.filter((x) => x.id === check.id);
      if (!mine.length) continue;
      const count = WHOLE_FILE.includes(check.id) ? 1 : mine.length;
      const where = mine.flatMap((x) => [].concat(x.where)).slice(0, MAX_WHERE);
      const problem = {
        ruleId: check.id,
        severity: check.severity,
        title: check.title,
        heuristic: check.heuristic,
        count,
        where,
        found: sentence(check.id, count, totals, mine[0].extra),
      };
      // OA-15: only when asked for, and only for the rules whose `where` names a paragraph or a table.
      if (check.id === "W16" || check.id === "P13") problem.pairs = totals.contrastPairs; // OA-16 R8, OA-19 S11: hex and ratios, never the document's words
      if (quote && totals.paras && PLACE_RULES.includes(check.id)) problem.places = mine.slice(0, MAX_WHERE).map((x) => placeOf(x, totals.paras));
      problems.push(problem);
    }
    return problems;
  }

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  /**
   * @param {object} pkg a package returned by OfficeFiles.open (anything else is refused BAD_INPUT)
   * @param {object} [options] `quote: true` (OA-15) adds `places`, with words of the document, to a Word problem for W05, W06 or W09
   * @returns {Promise<{kind: string, problems: Array, headings?: number}>} `headings` (the heading total) is on a Word result only
   */
  async function checks(pkg, options) {
    const state = stateOf(pkg);
    const reader = createReader(state);
    const found = collector();
    const totals = {};
    const quote = !!options && options.quote === true;
    const isWord = state.kind === PACKAGE_KIND.DOCX;
    if (isWord) await checkWord(reader, found, totals, Object.keys(state.zip.files));
    else {
      await checkDeck(reader, found, totals);
      // OA-19: its own reader, so the byte count of the first pass is not doubled. A deck the text-colour pass cannot read still gets every
      // other check: no `contrast` totals and no P13 then, so nothing is reported as judged that was not.
      try {
        await checkDeckContrast(createReader(state), found, totals);
      } catch (e) {
        logWarn("P13 could not run on this deck:", e && e.message);
        delete totals.contrast;
        delete totals.contrastPairs;
        found.items = found.items.filter((x) => x.id !== "P13");
      }
    }
    const problems = buildProblems(found.items, totals, quote);
    logInfo(`checked a ${state.kind}: ${problems.length} kind(s) of problem`);
    return isWord ? { kind: state.kind, problems, headings: totals.headings, contrast: totals.contrast } : { kind: state.kind, problems, contrast: totals.contrast };
  }

  /** OA-19: every visible text run of a deck with its bucket and reason (hex and numbers, never words). For the agreement proof only; not part of the public API. */
  async function deckRuns(pkg) {
    const deck = stateOf(pkg);
    if (deck.kind !== PACKAGE_KIND.PPTX) throw OF.internals.fail(OF.REFUSAL.BAD_INPUT, "deckRuns reads a PowerPoint file.");
    const totals = {};
    await checkDeck(createReader(deck), collector(), totals);
    return (await readDeckContrast(createReader(deck), totals.slidePaths)).rows;
  }

  // ----- OA-20: the per-run reader the Word text-colour fix works from (additions only; nothing above this block was changed).

  /** Where a run's text colour was stated. OTHER is a table style, the document defaults, or nowhere. */
  const COLOUR_SOURCE = Object.freeze({ RUN: "run", CHAR_STYLE: "charStyle", PARA_STYLE: "paraStyle", DEFAULT_PARA_STYLE: "defaultParaStyle", OTHER: "other" });

  /** Every element of a part in document order, numbered from 0: the same walk as office-write.js, so an ordinal here names the same element there. */
  function elementOrdinals(dom) {
    const map = new Map();
    const stack = [dom.documentElement];
    let i = 0;
    while (stack.length) {
      const el = stack.pop();
      map.set(el, i++);
      const kids = el.childNodes;
      for (let k = kids.length - 1; k >= 0; k--) {
        const kid = kids.item ? kids.item(k) : kids[k];
        if (kid.nodeType === 1) stack.push(kid);
      }
    }
    return map;
  }

  /**
   * OA-20: every visible text run of a Word file with its bucket and reason, its colours and need, and where its colour was stated
   * (`src`, and `styleId` when a style holds it). `ord` is the run's element number in word/document.xml (see elementOrdinals).
   * Hex, numbers and ids only: never words. Not part of the public API.
   */
  async function colourRuns(pkg) {
    const word = stateOf(pkg);
    if (word.kind !== PACKAGE_KIND.DOCX) throw OF.internals.fail(OF.REFUSAL.BAD_INPUT, "colourRuns reads a Word file.");
    const totals = {};
    await checkWord(createReader(word), collector(), totals, Object.keys(word.zip.files));
    return totals.contrastRows || [];
  }

  if (typeof OF.checks === "function") {
    logWarn("OfficeFiles.checks is already published; keeping the first one");
  } else {
    OF.checks = checks;
    OF.CHECKS = CHECKS;
    /** OA-13: the Word readers office-fixes.js reuses, so a fix picks its paragraphs by the same definition W06 does. Not part of the public API. */
    OF.checksKit = Object.freeze({ readStyles, headingLevel, paragraphText, hasObject, holdsSomething, wAttr, deckRuns });
  }
  // OA-20: the kit is frozen, so the colour reader is added by publishing a second frozen kit that holds everything the first held.
  if (OF.checksKit && !OF.checksKit.colourRuns) {
    const widened = Object.freeze({ ...OF.checksKit, colourRuns, contrastRatio, COLOUR_SOURCE });
    Object.defineProperty(OF, "checksKit", { value: widened, writable: true, configurable: true, enumerable: true });
  }

  // ----- OA-21: the per-run reader the PowerPoint text-colour fix works from (additions only).

  /**
   * OA-21: every visible text run of a deck with the same row the checks use (slide path, bucket, reason, colours, need, ratio) and what the fix
   * needs to find the run again: `ord` (its element number in its slide part, see elementOrdinals), `sizeKnown`, `isLink` and `fgSource`
   * ("run" when the run states its own solid colour, else "inherited"). A run on a slide that could not be read has `ord` null. Hex, numbers
   * and paths only: never words. Not part of the public API.
   */
  async function deckColourRuns(pkg) {
    const deck = stateOf(pkg);
    if (deck.kind !== PACKAGE_KIND.PPTX) throw OF.internals.fail(OF.REFUSAL.BAD_INPUT, "deckColourRuns reads a PowerPoint file.");
    const totals = {};
    await checkDeck(createReader(deck), collector(), totals);
    const read = await readDeckContrast(createReader(deck), totals.slidePaths);
    const ordinals = new Map();
    return read.rows.map((row, i) => {
      const at = read.at[i];
      let ord = null;
      if (at) {
        if (!ordinals.has(at.slide)) ordinals.set(at.slide, elementOrdinals(at.slide));
        ord = ordinals.get(at.slide).get(at.run);
      }
      return { path: row.path, slide: row.slide, bucket: row.bucket, reason: row.reason, fg: row.fg, bg: row.bg, need: row.need, ratio: row.ratio, ord: ord === undefined ? null : ord, sizeKnown: at ? at.sizeKnown : null, isLink: at ? at.isLink : null, fgSource: at ? (at.ownFill ? "run" : "inherited") : null };
    });
  }

  if (OF.checksKit && !OF.checksKit.deckColourRuns) {
    const widened = Object.freeze({ ...OF.checksKit, deckColourRuns });
    Object.defineProperty(OF, "checksKit", { value: widened, writable: true, configurable: true, enumerable: true });
  }
})();
