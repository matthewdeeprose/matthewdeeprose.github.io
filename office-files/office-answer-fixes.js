/**
 * Office files - fixes that need a person's answer (OA-41)
 *
 * OfficeFiles.answerFixes has three calls. The person chooses every word; the module may only suggest, and with no answer nothing changes.
 *
 *   plan(pkg)                       what could be asked. Writes nothing.
 *   check(plan, answers)            is this answer all right? Pure, for use while a person types.
 *   apply(pkg, answers, { date })   writes the answers: { bytes, fixed, kept }. `bytes` is a NEW file or null. It plans and checks
 *                                   again itself, so an answer the panel let through by mistake is still refused.
 *
 * ANSWERS: { title, language, tables: [{ table }] (Word) or [{ slide, table }] (deck), slideTitles: { slideNumber: words },
 *            useWords: [slideNumber] }.
 * Words that are only spaces are no answer. check() and apply() refuse ANSWER_IS_DEFAULT, DUPLICATE_TITLE, LINE_BREAK and
 * ILLEGAL_CHARACTER (a refused answer is reported in `kept` and the rest are still written). A wrong TYPE is BAD_INPUT and throws,
 * and so is one slide given both a typed title and useWords.
 *
 * USE THE WORDS ALREADY THERE (OA-43, from OA-42's prototype): a slide whose `cannot` is OVERLAPS may carry `useWords`. When one
 * text box stands in the title's place, that box can become the title, keeping every setting it used to inherit written on itself,
 * so the slide looks the same. plan() gives { words, sameAs, link, animated, readBefore, cannot: null } or { cannot: reason }.
 * The order a text box takes its settings in was measured in PowerPoint 16.0: paragraph, the box's own list style, the
 * presentation's default text style, then the built-in default. The theme's text-box defaults and the master's "other" style do
 * not reach a text box.
 *
 * A repeat is counted across the titles already in the deck, the titles typed in this answer (judged first) and other slides'
 * words. A slide title or a box that would change another check's answer (a new title on a dark slide) is left alone,
 * CHANGES_ANOTHER_CHECK, and the rest of the deck is still written.
 *
 * WHAT apply() WRITES, in this order, each step with its own read-back over a fresh copy of the bytes: the file's title, the
 * language, slide titles (adding the title box a layout has and the slide lacks), then table header rows. Each step splices raw text,
 * parses the part again, and refuses the WHOLE file (READ_BACK_FAILED) unless its problem fell by the number fixed, no other check's
 * answer changed, every changed part is the original with exactly the planned edits and every other entry is identical.
 *
 * LANGUAGE OF AN ADDED SLIDE TITLE: a title run keeps the language the slide's own run marks; otherwise it takes answers.language.
 * Where the deck's text is all marked, a run with no mark would add a problem, so it is kept NEEDS_LANGUAGE. plan() reports
 * slideTitles.needsLanguage and slideTitles.deckLanguage (the language on the most runs), for the panel to pass back.
 *
 * A slide is given a new box only when nothing a person moved or added is in the title's place; a placeholder still where its layout
 * puts it never counts (PowerPoint's own Comparison layout overlaps its title by 0.75 pt).
 *
 * Grown from three prototypes: .claude/measurements/oa-34-four-more-fixes, oa-38-add-a-title-box and
 * oa-42-use-these-words-as-title.
 * PREVIEW OF A TABLE (OA-56): each entry of plan().tables has { place, cells, cannot, preview }. `preview` is
 * { rowCount, columnCount, rows } for the table's first five rows, or null (no row, or it could not be read); see
 * "A TABLE'S FIRST ROWS" below. It changes nothing apply() writes.
 *
 * Loaded by the Image Describer's document panel and by MathPix's Word finishing step. Requires office-package.js,
 * office-pictures.js, office-write.js (writeKit, textKit and parts) and office-checks.js (checks and checksKit); if one is
 * missing, nothing is published.
 *
 * @version 1.2.0 (OA-56)
 * @date 1 January 2027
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
      console.error(`[OfficeFilesAnswerFixes ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[OfficeFilesAnswerFixes WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[OfficeFilesAnswerFixes INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[OfficeFilesAnswerFixes DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // DEPENDENCIES
  // ============================================================================

  const OF = window.OfficeFiles;
  if (!OF || !OF.internals || typeof OF.open !== "function" || typeof OF.checks !== "function" || !OF.checksKit || !OF.writeKit || !OF.textKit || !OF.parts) {
    logError("office-package.js, office-pictures.js, office-write.js and office-checks.js must be loaded before office-answer-fixes.js; nothing was published");
    return;
  }
  const { NS, REFUSAL, PACKAGE_KIND, fail, stateOf, createReader, readRelationships, parseXml, descendants, children, child, attr, attrNS, hasAncestor, inFallback, isOff } = OF.internals;
  const { scanAgainstDom, applyEdits, encodeUtf8, compressionOf, refuseOtherEncoding, UTF8_BOM, DEFAULT_COMPRESSION } = OF.writeKit;
  const { hasIllegalXmlCharacter, escapeAttribute, escapeText } = OF.textKit;
  const { readStyles, headingLevel, paragraphText } = OF.checksKit;

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const NS_DC = "http://purl.org/dc/elements/1.1/";
  const NS_CP = "http://schemas.openxmlformats.org/package/2006/metadata/core-properties";
  const PART = Object.freeze({
    CORE: "docProps/core.xml",
    BODY: "word/document.xml",
    STYLES: "word/styles.xml",
    PRESENTATION: "ppt/presentation.xml",
    TYPES: "[Content_Types].xml",
    ROOT_RELS: "_rels/.rels",
  });
  const CORE_TYPE = "application/vnd.openxmlformats-package.core-properties+xml";
  const CORE_REL = "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties";
  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

  /** office-checks.js DEFAULT_TITLES (not published, so copied), lower case. */
  const DEFAULT_TITLES = Object.freeze(["powerpoint presentation", "presentation", "document"]);
  const TITLE_TYPES = Object.freeze(["title", "ctrTitle"]);
  const BODY_TYPES = Object.freeze(["body", "obj", "subTitle", "tbl", "chart", "clipArt", "dgm", "media", "pic"]);
  const FOOTER_TYPES = Object.freeze(["dt", "ftr", "sldNum"]);
  /** What a slide's first words are read from (office-checks.js SHAPE_KINDS, plus contentPart for the overlap test). */
  const SHAPE_KINDS = Object.freeze(["sp", "pic", "graphicFrame", "grpSp", "cxnSp", "contentPart"]);
  const TRACKED_MARKS = Object.freeze(["ins", "del", "moveFrom", "moveTo"]);
  const ROW_HOLDERS = Object.freeze(["tr", "sdt", "customXml"]);

  /** The list a person picks from. Word's w:val is the Latin-script language only, so Arabic and East Asian ones are for decks. */
  const LANGUAGES_BOTH = Object.freeze(["en-GB", "en-US", "cy-GB", "fr-FR", "de-DE", "es-ES", "it-IT", "pt-PT", "pl-PL", "el-GR"]);
  const LANGUAGES_DECK_ONLY = Object.freeze(["ar-SA", "zh-CN", "ja-JP"]);
  const LANGUAGES_DECK = Object.freeze(LANGUAGES_BOTH.concat(LANGUAGES_DECK_ONLY));

  const LIMITS = Object.freeze({ CELL: 80, FIRST_WORDS: 120, SUGGESTION: 100, LONG_TITLE: 60, PREVIEW_ROWS: 5, ELLIPSIS: "…" });
  const FIX = Object.freeze({ TITLE: "title", LANGUAGE: "language", TABLES: "tables", SLIDE_TITLES: "slideTitles", USE_WORDS: "useWords" });
  const FROM = Object.freeze({ FIRST_HEADING: "FIRST_HEADING", SLIDE_1: "SLIDE_1" });

  /** Why an answer is refused by check() (and apply()). */
  const CODE = Object.freeze({
    ANSWER_IS_DEFAULT: "ANSWER_IS_DEFAULT",
    DUPLICATE_TITLE: "DUPLICATE_TITLE",
    LINE_BREAK: "LINE_BREAK",
    ILLEGAL_CHARACTER: "ILLEGAL_CHARACTER",
  });

  /** Why something was left alone (`cannot` in a plan, `reason` in kept). The CODE values appear in kept too. */
  const KEPT = Object.freeze({
    TITLE_EXISTS: "TITLE_EXISTS",
    OTHER_CORE_PART: "OTHER_CORE_PART",
    ALREADY_SET: "ALREADY_SET",
    NO_STYLES_PART: "NO_STYLES_PART",
    UNUSUAL_PREFIX: "UNUSUAL_PREFIX",
    NOT_FOUND: "NOT_FOUND",
    NESTED: "NESTED",
    FIRST_ROW_WRAPPED: "FIRST_ROW_WRAPPED",
    TRACKED: "TRACKED",
    DOWNWARD_MERGE: "DOWNWARD_MERGE",
    NEEDS_LANGUAGE: "NEEDS_LANGUAGE",
    NO_LAYOUT: "NO_LAYOUT",
    LAYOUT_NO_TITLE: "LAYOUT_NO_TITLE",
    UNUSUAL_LAYOUT: "UNUSUAL_LAYOUT",
    UNUSUAL_SLIDE: "UNUSUAL_SLIDE",
    OVERLAPS: "OVERLAPS",
    CANNOT_TELL: "CANNOT_TELL",
    // The rest are for useWords, which also uses CANNOT_TELL and UNUSUAL_PREFIX above, and CHANGES_ANOTHER_CHECK for typed titles
    NOT_ONE_SHAPE: "NOT_ONE_SHAPE",
    NOT_A_TEXT_BOX: "NOT_A_TEXT_BOX",
    IS_PLACEHOLDER: "IS_PLACEHOLDER",
    NOT_ONE_PARAGRAPH: "NOT_ONE_PARAGRAPH",
    NO_WORDS: "NO_WORDS",
    TOO_LONG: "TOO_LONG",
    LINE_BREAK: "LINE_BREAK",
    FIELD_OR_EQUATION: "FIELD_OR_EQUATION",
    REPEATED_TITLE: "REPEATED_TITLE",
    DEFAULT_WORDS: "DEFAULT_WORDS",
    HAS_SHAPE_STYLE: "HAS_SHAPE_STYLE",
    UNKNOWN_TITLE_SETTING: "UNKNOWN_TITLE_SETTING",
    NOT_ON_OFFER: "NOT_ON_OFFER",
    CHANGES_ANOTHER_CHECK: "CHANGES_ANOTHER_CHECK",
  });

  const OTHERS_CHANGED = "another check's answer changed";

  // ----- what useWords writes: [name, built-in value]; null = write only when the presentation's default text style says it
  const PARA_ATTRS = [["marL", "0"], ["marR", "0"], ["indent", "0"], ["algn", "l"], ["defTabSz", "914400"], ["rtl", "0"], ["eaLnBrk", "1"], ["fontAlgn", "base"], ["latinLnBrk", "0"], ["hangingPunct", "0"]];
  const CHAR_ATTRS = [["kumimoji", null], ["sz", "1800"], ["b", "0"], ["i", "0"], ["u", "none"], ["strike", "noStrike"], ["kern", "0"], ["cap", "none"], ["spc", "0"], ["normalizeH", "0"], ["baseline", "0"]];
  // compatLnSpc is "1" by measurement: with "0" the words moved (OA-42, bisect.txt).
  const BODY_ATTRS = [["rot", "0"], ["spcFirstLastPara", "0"], ["vertOverflow", "overflow"], ["horzOverflow", "overflow"], ["vert", "horz"], ["wrap", "square"], ["lIns", "91440"], ["tIns", "45720"], ["rIns", "91440"], ["bIns", "45720"], ["numCol", "1"], ["spcCol", "0"], ["rtlCol", "0"], ["fromWordArt", "0"], ["anchor", "t"], ["anchorCtr", "0"], ["forceAA", "0"], ["upright", "0"], ["compatLnSpc", "1"]];
  // Element order, from pml.xsd and dml-main.xsd.
  const PARA_ORDER = [["lnSpc"], ["spcBef"], ["spcAft"], ["buClrTx", "buClr"], ["buSzTx", "buSzPct", "buSzPts"], ["buFontTx", "buFont"], ["buNone", "buAutoNum", "buChar", "buBlip"], ["tabLst"], ["defRPr"], ["extLst"]];
  const FILLS = ["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"];
  const CHAR_ORDER = [["ln"], FILLS, ["effectLst", "effectDag"], ["highlight"], ["uLnTx", "uLn"], ["uFillTx", "uFill"], ["latin"], ["ea"], ["cs"], ["sym"], ["hlinkClick"], ["hlinkMouseOver"], ["rtl"], ["extLst"]];
  const BODY_ORDER = [["prstTxWarp"], ["noAutofit", "normAutofit", "spAutoFit"], ["scene3d"], ["sp3d"], ["flatTx"], ["extLst"]];
  const SHAPE_ORDER = [["xfrm"], ["custGeom", "prstGeom"], FILLS, ["ln"], ["effectLst", "effectDag"], ["scene3d"], ["sp3d"], ["extLst"]];
  const PARA_CHILDREN = [["lnSpc", '<a:lnSpc><a:spcPct val="100000"/></a:lnSpc>'], ["spcBef", '<a:spcBef><a:spcPts val="0"/></a:spcBef>'], ["spcAft", '<a:spcAft><a:spcPts val="0"/></a:spcAft>'], ["buNone", "<a:buNone/>"], ["tabLst", "<a:tabLst/>"]];
  const CHAR_CHILDREN = [["ln", "<a:ln><a:noFill/></a:ln>"], ["fill", '<a:solidFill><a:schemeClr val="tx1"/></a:solidFill>'], ["latin", '<a:latin typeface="+mn-lt"/>'], ["ea", '<a:ea typeface="+mn-ea"/>'], ["cs", '<a:cs typeface="+mn-cs"/>']];
  const CHAR_IGNORED = ["lang", "altLang", "dirty", "err", "noProof", "smtClean", "smtId", "bmk"];
  const CHAR_KNOWN_CHILDREN = ["ln", ...FILLS, "effectLst", "effectDag", "uLnTx", "uFillTx", "latin", "ea", "cs", "hlinkClick", "extLst"];
  const PARA_KNOWN_CHILDREN = PARA_ORDER.flat();
  const DEFAULT_SHAPE_NAME = /^(title|slide|textbox|text box)\s*\d*$/i;

  // ============================================================================
  // SMALL HELPERS
  // ============================================================================

  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const LINE_BREAKS = /[\r\n\t\u0085\u2028\u2029]/;
  const isDate = (v) => Object.prototype.toString.call(v) === "[object Date]";
  const prefixOf = (qname) => (qname.includes(":") ? qname.slice(0, qname.indexOf(":") + 1) : "");
  const hasBom = (raw) => UTF8_BOM.every((b, i) => raw[i] === b);
  const wAttr = (el, name) => attrNS(el, NS.W, name);
  const elementChildren = (node) => Array.from(node.childNodes).filter((n) => n.nodeType === 1);
  const textContentOf = (els) => els.map((t) => t.textContent || "").join("");
  const closest = (el, ns, local) => {
    for (let n = el.parentNode; n && n.nodeType === 1; n = n.parentNode) if (n.namespaceURI === ns && n.localName === local) return n;
    return null;
  };
  const badInput = (message) => fail(REFUSAL.BAD_INPUT, message);

  /** At most `max` characters, cut at a word, with an ellipsis (inside the limit) when anything was left off. */
  function cutAtWord(text, max) {
    const chars = Array.from(text);
    if (chars.length <= max) return text;
    let head = chars.slice(0, max - 1);
    if (chars[max - 1] !== " " && head.lastIndexOf(" ") > 0) head = head.slice(0, head.lastIndexOf(" "));
    return head.join("").trimEnd() + LIMITS.ELLIPSIS;
  }

  /** A person's words: null when there is no answer (absent, empty or only spaces), else { text, code }. */
  function readWords(value) {
    if (value === undefined || value === null) return null;
    if (typeof value !== "string") throw badInput("A title must be text.");
    if (hasIllegalXmlCharacter(value)) return { text: value, code: CODE.ILLEGAL_CHARACTER };
    if (!norm(value)) return null;
    return { text: value, code: LINE_BREAKS.test(value) ? CODE.LINE_BREAK : null };
  }

  // ============================================================================
  // CHECK (pure)
  // ============================================================================

  const titleKey = (s) => norm(s).toLowerCase();
  const isDefaultTitle = (s) => DEFAULT_TITLES.includes(titleKey(s));

  function judgeDocumentTitle(value) {
    const words = readWords(value);
    if (words === null) return null;
    const code = words.code || (isDefaultTitle(words.text) ? CODE.ANSWER_IS_DEFAULT : null);
    return { text: words.text, code, otherSlide: null, long: false };
  }

  /** The answered slide numbers in order, with their words. */
  function answeredSlides(titles) {
    if (titles === undefined || titles === null) return [];
    if (typeof titles !== "object" || Array.isArray(titles)) throw badInput("slideTitles must map slide numbers to words.");
    return Object.keys(titles)
      .map((key) => {
        const slide = Number(key);
        if (!Number.isInteger(slide) || slide < 1) throw badInput("A slide number must be a whole number from 1.");
        return { slide, words: readWords(titles[key]) };
      })
      .filter((x) => x.words !== null)
      .sort((a, b) => a.slide - b.slide);
  }

  function judgeSlideTitles(plan, titles) {
    const part = plan && plan.slideTitles;
    const taken = new Map();
    if (part) for (const t of part.titles) if (!taken.has(titleKey(t.title))) taken.set(titleKey(t.title), t.slide);
    const fixable = new Set(part ? part.slides.filter((s) => !s.cannot).map((s) => s.slide) : []);
    const out = {};
    for (const { slide, words } of answeredSlides(titles)) {
      let code = words.code;
      let otherSlide = null;
      const key = titleKey(words.text);
      if (!code && taken.has(key) && taken.get(key) !== slide) {
        code = CODE.DUPLICATE_TITLE;
        otherSlide = taken.get(key);
      }
      if (!code && fixable.has(slide)) taken.set(key, slide);
      out[slide] = { text: words.text, code, otherSlide, long: !code && Array.from(words.text).length > LIMITS.LONG_TITLE };
    }
    return out;
  }

  /** The slide numbers answered with useWords, each once, in order. */
  function wordSlides(value) {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw badInput("useWords must be a list of slide numbers.");
    if (value.some((n) => !Number.isInteger(n) || n < 1)) throw badInput("A slide number must be a whole number from 1.");
    return [...new Set(value)].sort((a, b) => a - b);
  }

  function refuseBothAnswers(titles, words) {
    if (!words.length) return;
    const typed = new Set(answeredSlides(titles).map((x) => x.slide));
    if (words.some((n) => typed.has(n))) throw badInput("A slide can have a typed title or use the words already on it, not both.");
  }

  /** `typed` is judgeSlideTitles' result, judged first: a slide's words can never push out a title a person typed. */
  function judgeUseWords(plan, typed, numbers) {
    const part = plan && plan.slideTitles;
    const taken = new Map();
    const slides = new Map(part ? part.slides.map((s) => [s.slide, s]) : []);
    if (part) for (const t of part.titles) if (!taken.has(titleKey(t.title))) taken.set(titleKey(t.title), t.slide);
    for (const [number, verdict] of Object.entries(typed)) {
      const entry = slides.get(Number(number));
      if (!verdict.code && entry && (!entry.cannot || entry.cannot === KEPT.NEEDS_LANGUAGE)) taken.set(titleKey(verdict.text), Number(number));
    }
    const out = {};
    for (const number of numbers) {
      const offer = slides.get(number)?.useWords;
      let code = !offer ? KEPT.NOT_ON_OFFER : offer.cannot;
      let otherSlide = null;
      if (!code) {
        const key = titleKey(offer.words);
        if (taken.has(key) && taken.get(key) !== number) [code, otherSlide] = [CODE.DUPLICATE_TITLE, taken.get(key)];
        else taken.set(key, number);
      }
      out[number] = { code: code || null, otherSlide };
    }
    return out;
  }

  /**
   * Each given answer as { code, otherSlide, long } (code null means accepted); no entry for no answer. A useWords verdict is
   * { code, otherSlide }.
   * @returns {{ title: object|null, slideTitles: Object<string, object>, useWords: Object<string, object> }}
   */
  function check(plan, answers) {
    const given = answers || {};
    const drop = (j) => (j ? { code: j.code, otherSlide: j.otherSlide, long: j.long } : null);
    const words = wordSlides(given.useWords);
    refuseBothAnswers(given.slideTitles, words);
    const slides = judgeSlideTitles(plan, given.slideTitles);
    return {
      title: drop(judgeDocumentTitle(given.title)),
      slideTitles: Object.fromEntries(Object.entries(slides).map(([k, v]) => [k, drop(v)])),
      useWords: judgeUseWords(plan, slides, words),
    };
  }

  // ============================================================================
  // THE SESSION: parts read, parts changed, and the read-back
  // ============================================================================

  async function session(pkg) {
    const state = stateOf(pkg);
    const reopen = async () => stateOf(await OF.open(state.original, { deps: state.deps, caps: state.caps }));
    const freshPkg = await OF.open(state.original, { deps: state.deps, caps: state.caps });
    const fresh = stateOf(freshPkg);
    const reader = createReader(fresh);
    const decoder = new fresh.deps.TextDecoder("utf-8");
    const loaded = new Map();
    const added = new Map();
    const before = await OF.checks(freshPkg);

    /** A part as { text, dom, splices }, or null when the file has no such part. `span(el)` is the element's place in the raw text. */
    async function load(name) {
      if (loaded.has(name)) return loaded.get(name);
      const raw = await reader.bytes(name);
      let part = null;
      if (raw !== null) {
        const text = decoder.decode(raw);
        const dom = parseXml(fresh.deps.DOMParser, text, name);
        let scan = null;
        part = { name, raw, text, dom, splices: [], whole: null };
        part.span = (el) => {
          scan = scan || scanAgainstDom(name, text, dom);
          return scan.spans[scan.indexOf.get(el)];
        };
        part.source = (el) => text.slice(part.span(el).openStart, part.span(el).end);
      }
      loaded.set(name, part);
      return part;
    }

    async function slidePaths() {
      const pres = (await load(PART.PRESENTATION)).dom;
      const rels = await readRelationships(reader, PART.PRESENTATION);
      return children(descendants(pres, NS.P, "sldIdLst")[0], NS.P, "sldId")
        .map((id) => rels.get(attrNS(id, NS.R, "id")))
        .filter(Boolean)
        .map((r) => r.path);
    }

    const problemOf = (result, id) => result.problems.find((q) => q.ruleId === id) || null;
    const countOf = (result, id) => (problemOf(result, id) || { count: 0 }).count;
    /** Every other check's answer. For a rule in `presenceOnly` only that it is reported at all. */
    const others = (result, id, presenceOnly) =>
      JSON.stringify(result.problems.filter((q) => q.ruleId !== id).map((q) => (presenceOnly.includes(q.ruleId) ? [q.ruleId] : [q.ruleId, q.count, q.where])));

    /**
     * Steps 4 to 6. `wantCount` is what the check must report afterwards; `verify(after, original)` reads the values back.
     * @returns {Promise<{ bytes: Uint8Array|null, fixed: Array, kept: Array }>}
     */
    async function finish({ ruleId, fixed, kept, wantCount, verify, date, presenceOnly = [] }) {
      if (!fixed.length) return { bytes: null, fixed: [], kept };
      const changed = [...loaded.values()].filter((p) => p && (p.splices.length || p.whole !== null));
      const zip = fresh.zip;
      const methodOf = new Map(Object.values(zip.files).map((e) => [e.name, compressionOf(e)]));
      for (const p of changed) {
        refuseOtherEncoding(p.name, p.text);
        const next = p.whole !== null ? p.whole : applyEdits(p.text, p.splices);
        parseXml(fresh.deps.DOMParser, next, p.name);
        const body = encodeUtf8(next);
        const old = zip.file(p.name);
        zip.file(p.name, hasBom(p.raw) ? Uint8Array.from([...UTF8_BOM, ...body]) : body, {
          date,
          createFolders: false,
          compression: methodOf.get(p.name) || DEFAULT_COMPRESSION,
          unixPermissions: old.unixPermissions,
          dosPermissions: old.dosPermissions,
          comment: old.comment,
        });
      }
      for (const [name, text] of added) {
        parseXml(fresh.deps.DOMParser, text, name);
        zip.file(name, encodeUtf8(text), { date, createFolders: false, compression: DEFAULT_COMPRESSION });
      }
      const touched = new Set([...changed.map((p) => p.name), ...added.keys()]);
      for (const entry of Object.values(zip.files)) {
        if (!touched.has(entry.name) && methodOf.get(entry.name)) entry.options.compression = methodOf.get(entry.name);
      }
      const bytes = await zip.generateAsync({ type: "uint8array", compression: DEFAULT_COMPRESSION });

      // Step 6: the read-back.
      const reopened = await OF.open(bytes, { deps: state.deps, caps: state.caps });
      const after = stateOf(reopened);
      const afterReader = createReader(after);
      const comparison = await reopen();
      const comparisonReader = createReader(comparison);
      const xmlFrom = (from) => async (name) => {
        const raw = await from.bytes(name);
        return raw === null ? null : parseXml(state.deps.DOMParser, decoder.decode(raw), name);
      };
      const result = await OF.checks(reopened);
      const problems = [];
      if (countOf(result, ruleId) !== wantCount) problems.push(`${ruleId} did not fall by the number fixed`);
      if (others(result, ruleId, presenceOnly) !== others(before, ruleId, presenceOnly)) problems.push(OTHERS_CHANGED);
      for (const p of changed) {
        // Built by its own loop, so it shares no code with applyEdits.
        let want = p.whole;
        if (want === null) {
          want = "";
          let at = 0;
          for (const e of p.splices.slice().sort((x, y) => x.start - y.start || x.end - y.end)) {
            want += p.text.slice(at, e.start) + e.text;
            at = e.end;
          }
          want += p.text.slice(at);
        }
        if (decoder.decode(await afterReader.bytes(p.name)) !== want) problems.push(`${p.name} is not the original with the planned edits`);
      }
      const names = (z) => Object.values(z.files).filter((e) => !e.dir && !touched.has(e.name)).map((e) => e.name).sort();
      if (JSON.stringify(names(comparison.zip)) !== JSON.stringify(names(after.zip))) problems.push("the list of other entries changed");
      else {
        for (const name of names(comparison.zip)) {
          const x = await comparison.zip.file(name).async("uint8array");
          const y = await after.zip.file(name).async("uint8array");
          if (x.length !== y.length || x.some((v, i) => v !== y[i])) problems.push(`${name} changed`);
        }
      }
      problems.push(...(await verify(xmlFrom(afterReader), xmlFrom(comparisonReader))));
      if (problems.length) {
        const error = fail(REFUSAL.READ_BACK_FAILED, `The fixed file did not read back as expected: ${problems.join("; ")}.`);
        // Only this one may be answered by leaving a slide out and trying again (see sparing()).
        error.onlyOthers = problems.length === 1 && problems[0] === OTHERS_CHANGED;
        throw error;
      }
      return { bytes, fixed, kept };
    }

    return {
      fresh,
      kind: fresh.kind,
      isDeck: fresh.kind === PACKAGE_KIND.PPTX,
      reader,
      load,
      added,
      before,
      problemOf: (id) => problemOf(before, id),
      countOf: (id) => countOf(before, id),
      slidePaths,
      finish,
    };
  }

  // ============================================================================
  // READING SLIDES
  // ============================================================================

  const treeOf = (dom) => child(child(dom.documentElement, NS.P, "cSld"), NS.P, "spTree");
  const shapesOf = (tree) => elementChildren(tree).filter((n) => n.namespaceURI === NS.P && SHAPE_KINDS.includes(n.localName));
  const nvOf = (shape) => elementChildren(shape).find((c) => /^nv/.test(c.localName));
  const phOf = (shape) => child(child(nvOf(shape), NS.P, "nvPr"), NS.P, "ph");
  const classOf = (type) => (TITLE_TYPES.includes(type) ? "title" : BODY_TYPES.includes(type) ? "body" : type);
  const typeOf = (ph) => attr(ph, "type") || "obj";
  const idxOf = (ph) => attr(ph, "idx") || "0";

  /** The slide's top-level shapes, looking into the first choice of alternate content (as office-checks.js topShapes does). */
  function topShapes(dom) {
    const out = [];
    const walk = (node) => {
      for (const n of elementChildren(node)) {
        if (n.namespaceURI === NS.MC && n.localName === "AlternateContent") {
          const choice = child(n, NS.MC, "Choice");
          if (choice) walk(choice);
        } else if (n.namespaceURI === NS.P && SHAPE_KINDS.includes(n.localName)) out.push(n);
      }
    };
    const tree = treeOf(dom);
    if (tree) walk(tree);
    return out;
  }

  const isTitleShape = (sp) => {
    const ph = phOf(sp);
    return sp.localName === "sp" && !!ph && TITLE_TYPES.includes(typeOf(ph));
  };
  const titleShapes = (dom) => topShapes(dom).filter(isTitleShape);

  /** A DrawingML paragraph's words: its runs and fields joined as written, a line break as a space. */
  const paragraphWords = (p) =>
    elementChildren(p)
      .map((n) => (n.localName === "br" ? " " : textContentOf(descendants(n, NS.A, "t"))))
      .join("");
  const shapeLines = (sp) => descendants(sp, NS.A, "p").map((p) => norm(paragraphWords(p))).filter(Boolean);
  const titleTextOf = (dom) => norm(titleShapes(dom).flatMap(shapeLines).join(" "));

  /** The first line of the slide's other words (no title, date, footer or slide number), or "". */
  function firstWordsOf(dom) {
    const tree = treeOf(dom);
    if (!tree) return "";
    for (const sp of descendants(tree, NS.P, "sp").filter((s) => !inFallback(s))) {
      const ph = phOf(sp);
      const type = ph ? typeOf(ph) : null;
      if (type && (TITLE_TYPES.includes(type) || FOOTER_TYPES.includes(type))) continue;
      const lines = shapeLines(sp);
      if (lines.length) return lines[0];
    }
    return "";
  }

  const textRuns = (dom) => descendants(dom, NS.A, "r").filter((r) => !inFallback(r) && textContentOf(children(r, NS.A, "t")).trim());

  /**
   * The language marked on the most runs of slide text, when it is one a person could pick; null for a tie or no mark at all.
   * PowerPoint mixes en-GB and en-US in one deck by itself, so "only one language" would answer null for most real decks.
   */
  async function deckLanguageOf(s, paths) {
    const tally = new Map();
    for (const path of paths) {
      const part = await s.load(path);
      if (!part) continue;
      for (const r of textRuns(part.dom)) {
        const lang = norm(attr(child(r, NS.A, "rPr"), "lang"));
        if (lang) tally.set(lang, (tally.get(lang) || 0) + 1);
      }
    }
    const [first, second] = [...tally].sort((x, y) => y[1] - x[1]);
    if (!first || (second && second[1] === first[1])) return null;
    return LANGUAGES_DECK.includes(first[0]) ? first[0] : null;
  }

  // ----- where things are on a slide

  /** An mc:AlternateContent standing where a shape would. */
  const wrapsShapes = (tree) => descendants(tree, NS.MC, "AlternateContent").some((m) => m.parentNode === tree || m.parentNode.localName === "grpSp");

  /** The rectangle of an element's own xfrm: a rect, null (none written) or "unsure" (rotated or incomplete). */
  function ownRect(shape) {
    const xfrm = shape.localName === "graphicFrame" ? child(shape, NS.P, "xfrm") : child(child(shape, NS.P, "spPr"), NS.A, "xfrm");
    if (!xfrm) return null;
    if (Number(attr(xfrm, "rot") || 0) % 21600000 !== 0) return "unsure";
    const off = child(xfrm, NS.A, "off");
    const ext = child(xfrm, NS.A, "ext");
    const r = off && ext ? { x: Number(attr(off, "x")), y: Number(attr(off, "y")), w: Number(attr(ext, "cx")), h: Number(attr(ext, "cy")) } : null;
    return r && Object.values(r).every(Number.isFinite) ? r : "unsure";
  }

  /** A placeholder's partner in a layout or master tree: same idx and family first, then same family. */
  function partner(tree, ph) {
    const all = tree ? shapesOf(tree).filter((s) => phOf(s)) : [];
    const family = classOf(typeOf(ph));
    return all.find((s) => idxOf(phOf(s)) === idxOf(ph) && classOf(typeOf(phOf(s))) === family) || all.find((s) => classOf(typeOf(phOf(s))) === family) || null;
  }

  /** Where a shape on the slide is: its own xfrm, else the layout's, else the master's. "unsure" when nobody says. */
  function placeOf(shape, layoutTree, masterTree) {
    if (shape.localName === "grpSp" || shape.localName === "contentPart") return "unsure";
    const own = ownRect(shape);
    if (own !== null) return own;
    const ph = phOf(shape);
    if (!ph) return "unsure";
    const onLayout = partner(layoutTree, ph);
    const fromLayout = onLayout ? ownRect(onLayout) : null;
    if (fromLayout !== null) return fromLayout;
    const onMaster = partner(masterTree, (onLayout && phOf(onLayout)) || ph);
    const fromMaster = onMaster ? ownRect(onMaster) : null;
    return fromMaster === null ? "unsure" : fromMaster;
  }

  /** True when a placeholder has a partner of the same idx and family in the layout and still sits exactly where that puts it. */
  function inLayoutPlace(shape, layoutTree, masterTree) {
    const ph = phOf(shape);
    if (!ph) return false;
    const twin = shapesOf(layoutTree).find((s) => phOf(s) && idxOf(phOf(s)) === idxOf(ph) && classOf(typeOf(phOf(s))) === classOf(typeOf(ph)));
    if (!twin) return false;
    const own = ownRect(shape);
    if (own === null) return true;
    const theirs = placeOf(twin, layoutTree, masterTree);
    return own !== "unsure" && theirs !== "unsure" && own.x === theirs.x && own.y === theirs.y && own.w === theirs.w && own.h === theirs.h;
  }

  /** Strict: touching edges do not count; a flat line strictly inside the box does. */
  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  /** The one related part of a kind ("/slideLayout", "/slideMaster"), or undefined. */
  const relatedPart = async (s, name, suffix) => [...(await readRelationships(s.reader, name)).values()].find((r) => r.type.endsWith(suffix))?.path;

  /** A layout or master that does not parse leaves its own slides alone; it must not refuse the whole file. */
  async function tryLoad(s, name) {
    try {
      return await s.load(name);
    } catch (e) {
      if (e.code !== "NOT_WELL_FORMED") throw e;
      return null;
    }
  }

  /** How a box is added to a slide with none, or why it cannot be. */
  async function analyseMissingBox(s, part) {
    const no = (reason) => ({ reason, addsBox: true });
    const tree = treeOf(part.dom);
    if (!tree) return no(KEPT.NOT_FOUND);
    const layoutPath = await relatedPart(s, part.name, "/slideLayout");
    if (!layoutPath) return no(KEPT.NO_LAYOUT);
    const layout = await tryLoad(s, layoutPath);
    const layoutTree = layout && treeOf(layout.dom);
    if (!layoutTree) return no(KEPT.UNUSUAL_LAYOUT);
    const boxes = shapesOf(layoutTree).filter((sp) => sp.localName === "sp" && phOf(sp) && TITLE_TYPES.includes(typeOf(phOf(sp))));
    if (wrapsShapes(layoutTree) || boxes.length > 1) return no(KEPT.UNUSUAL_LAYOUT);
    if (!boxes.length) return no(KEPT.LAYOUT_NO_TITLE);
    const ph = phOf(boxes[0]);
    if (wrapsShapes(tree)) return no(KEPT.UNUSUAL_SLIDE);
    // A title placeholder deeper down (a group), or another placeholder already using the box's idx, would make two of one.
    if (descendants(tree, NS.P, "ph").some((p) => TITLE_TYPES.includes(typeOf(p)) || idxOf(p) === idxOf(ph))) return no(KEPT.UNUSUAL_SLIDE);
    const p = part.dom.documentElement.lookupPrefix(NS.P);
    const a = part.dom.documentElement.lookupPrefix(NS.A);
    const grpSpPr = child(tree, NS.P, "grpSpPr");
    if (!p || !a || !grpSpPr) return no(KEPT.UNUSUAL_PREFIX);

    const masterPath = await relatedPart(s, layoutPath, "/slideMaster");
    const master = masterPath ? await tryLoad(s, masterPath) : null;
    const masterTree = master && treeOf(master.dom);
    let titleRect = ownRect(boxes[0]);
    if (titleRect === null) {
      const onMaster = masterTree && shapesOf(masterTree).find((sp) => phOf(sp) && typeOf(phOf(sp)) === "title");
      titleRect = (onMaster && ownRect(onMaster)) || "unsure";
    }
    if (titleRect === "unsure") return no(KEPT.CANNOT_TELL);
    const shapes = shapesOf(tree);
    const rects = shapes.filter((sp) => !inLayoutPlace(sp, layoutTree, masterTree)).map((sp) => placeOf(sp, layoutTree, masterTree));
    if (rects.some((r) => r !== "unsure" && overlaps(titleRect, r))) {
      // What examineWords needs, to see whether the thing in the way can itself become the title.
      return { ...no(KEPT.OVERLAPS), words: { layoutTree, masterTree, master, layoutBox: boxes[0], titleRect } };
    }
    if (rects.includes("unsure")) return no(KEPT.CANNOT_TELL);
    return { reason: null, addsBox: true, ph, p, a, grpSpPr, shapes };
  }

  /**
   * Whether one untitled slide can be given a title, and how. `lang` is the language the new run would take, `marked` whether every
   * run of the deck already has one. Shared by plan() and apply(), so they cannot disagree.
   * @returns {Promise<{ reason: string|null, addsBox: boolean, needsLanguage?: boolean }>}
   */
  async function analyseSlide(s, path, { lang, marked }) {
    const part = path ? await s.load(path) : null;
    if (!part) return { reason: KEPT.NOT_FOUND, addsBox: false };
    if (titleTextOf(part.dom)) return { reason: KEPT.TITLE_EXISTS, addsBox: false };
    const boxes = titleShapes(part.dom);
    let found;
    let hasLang = false;
    if (boxes.length) {
      const a = part.dom.documentElement.lookupPrefix(NS.A);
      if (!a) return { reason: KEPT.UNUSUAL_PREFIX, addsBox: false };
      const txBody = child(boxes[0], NS.P, "txBody");
      const para = txBody && children(txBody, NS.A, "p")[0];
      const blank = para ? children(para, NS.A, "r").filter((r) => !textContentOf(children(r, NS.A, "t")).trim()) : [];
      const end = para && child(para, NS.A, "endParaRPr");
      // The new run looks as typing would: it takes the paragraph's end mark, else a removed space run's properties.
      const source = end || (blank[0] && child(blank[0], NS.A, "rPr"));
      hasLang = !!(source && norm(attr(source, "lang")));
      found = { reason: null, addsBox: false, a, sp: boxes[0], txBody, para, blank, end, source };
    } else {
      found = await analyseMissingBox(s, part);
    }
    const needsLanguage = !hasLang && marked;
    if (!found.reason && needsLanguage && !lang) return { reason: KEPT.NEEDS_LANGUAGE, addsBox: found.addsBox, needsLanguage };
    return { ...found, needsLanguage, hasLang, part };
  }

  // ============================================================================
  // USE THE WORDS ALREADY THERE
  // ============================================================================

  const groupOf = (name) => (FILLS.includes(name) ? "fill" : name);
  const attrNames = (el) => Array.from(el?.attributes || []).map((a) => a.name).filter((n) => !n.startsWith("xmlns"));
  const childElements = (el) => (el ? elementChildren(el) : []);
  const namesOf = (pairs) => pairs.map((p) => p[0]);

  /** Every setting the title side (layout box, master box, master title style) could hand the box. */
  function titleSide(layoutBox, masterBox, titleStyle) {
    const unknown = [];
    let effects = false;
    const hasEffect = (el) => childElements(el).some((e) => e.localName === "effectDag" || (e.localName === "effectLst" && childElements(e).length));
    const levels = [titleStyle, ...[layoutBox, masterBox].map((s) => s && child(child(s, NS.P, "txBody"), NS.A, "lstStyle"))];
    for (const list of levels) {
      for (const level of childElements(list).filter((e) => e.localName !== "extLst")) {
        unknown.push(...attrNames(level).filter((n) => !namesOf(PARA_ATTRS).includes(n)));
        unknown.push(...childElements(level).map((e) => e.localName).filter((n) => !PARA_KNOWN_CHILDREN.includes(n)));
        const def = child(level, NS.A, "defRPr");
        unknown.push(...attrNames(def).filter((n) => !namesOf(CHAR_ATTRS).includes(n) && !CHAR_IGNORED.includes(n)));
        unknown.push(...childElements(def).map((e) => e.localName).filter((n) => !CHAR_KNOWN_CHILDREN.includes(n)));
        if (hasEffect(def)) effects = true;
      }
    }
    for (const box of [layoutBox, masterBox].filter(Boolean)) {
      if (child(box, NS.P, "style")) unknown.push("p:style");
      const spPr = child(box, NS.P, "spPr");
      unknown.push(...childElements(spPr).map((e) => e.localName).filter((n) => ["scene3d", "sp3d"].includes(n)));
      if (hasEffect(spPr)) effects = true;
      const bodyPr = child(child(box, NS.P, "txBody"), NS.A, "bodyPr");
      unknown.push(...attrNames(bodyPr).filter((n) => !namesOf(BODY_ATTRS).includes(n)));
      unknown.push(...childElements(bodyPr).map((e) => e.localName).filter((n) => ["prstTxWarp", "scene3d", "sp3d", "flatTx"].includes(n)));
    }
    return { unknown: [...new Set(unknown)], effects };
  }

  /** Every title already in the deck, in the forms this module and the checks read it (lower case). */
  async function titlesTaken(s, paths) {
    const taken = new Set();
    for (const path of paths) {
      const part = path ? await s.load(path) : null;
      if (!part) continue;
      const texts = titleShapes(part.dom).flatMap((sp) => descendants(sp, NS.A, "t").map((t) => t.textContent || ""));
      for (const form of [texts.join(""), texts.join(" "), titleTextOf(part.dom)]) if (titleKey(form)) taken.add(titleKey(form));
    }
    return taken;
  }

  /**
   * One slide the title box would cover: { cannot } or what writing it needs. The module's own rule about what is in the way is
   * used, so a placeholder still where its layout puts it never counts.
   */
  async function examineWords(s, part, context, taken) {
    const { layoutTree, masterTree, master, layoutBox, titleRect } = context;
    const no = (cannot) => ({ cannot });
    const tree = treeOf(part.dom);
    const shapes = shapesOf(tree);
    const rects = shapes.map((x) => (inLayoutPlace(x, layoutTree, masterTree) ? null : placeOf(x, layoutTree, masterTree)));
    if (rects.includes("unsure")) return no(KEPT.CANNOT_TELL);
    const inPlace = shapes.filter((x, i) => rects[i] && overlaps(titleRect, rects[i]));
    if (inPlace.length !== 1) return no(KEPT.NOT_ONE_SHAPE);
    const box = inPlace[0];
    if (box.localName !== "sp") return no(KEPT.NOT_A_TEXT_BOX);
    if (phOf(box)) return no(KEPT.IS_PLACEHOLDER);
    const cNvSpPr = child(child(box, NS.P, "nvSpPr"), NS.P, "cNvSpPr");
    if (attr(cNvSpPr, "txBox") !== "1") return no(KEPT.NOT_A_TEXT_BOX);
    if (child(box, NS.P, "style")) return no(KEPT.HAS_SHAPE_STYLE);

    const paragraphs = children(child(box, NS.P, "txBody"), NS.A, "p");
    if (paragraphs.length !== 1) {
      return no(paragraphs.some((p) => textContentOf(descendants(p, NS.A, "t")).trim()) ? KEPT.NOT_ONE_PARAGRAPH : KEPT.NO_WORDS);
    }
    const pieces = elementChildren(paragraphs[0]);
    if (pieces.some((e) => e.localName === "br")) return no(KEPT.LINE_BREAK);
    if (pieces.some((e) => e.namespaceURI !== NS.A || !["pPr", "r", "endParaRPr"].includes(e.localName))) return no(KEPT.FIELD_OR_EQUATION);
    const texts = descendants(paragraphs[0], NS.A, "t").map((t) => t.textContent || "");
    const words = texts.join("");
    if (!norm(words)) return no(KEPT.NO_WORDS);
    if (LINE_BREAKS.test(words) || words.includes("\v")) return no(KEPT.LINE_BREAK);
    if (Array.from(words).length > LIMITS.LONG_TITLE) return no(KEPT.TOO_LONG);
    const forms = [...new Set([titleKey(words), titleKey(texts.join(" "))])];
    if (forms.some((f) => taken.has(f))) return no(KEPT.REPEATED_TITLE);
    if (isDefaultTitle(words) || DEFAULT_SHAPE_NAME.test(forms[0])) return no(KEPT.DEFAULT_WORDS);

    const masterBox = masterTree ? shapesOf(masterTree).find((x) => phOf(x) && typeOf(phOf(x)) === "title") : null;
    const styles = master && child(master.dom.documentElement, NS.P, "txStyles");
    const side = titleSide(layoutBox, masterBox, styles && child(styles, NS.P, "titleStyle"));
    if (side.unknown.length) return no(KEPT.UNKNOWN_TITLE_SETTING);
    const pres = await s.load(PART.PRESENTATION);
    const prefixes = [part.dom.documentElement.lookupPrefix(NS.A), pres.dom.documentElement.lookupPrefix(NS.A), part.dom.documentElement.lookupPrefix(NS.P)];
    if (prefixes.join() !== "a,a,p") return no(KEPT.UNUSUAL_PREFIX);

    const id = attr(child(nvOf(box), NS.P, "cNvPr"), "id");
    return {
      cannot: null,
      words,
      forms,
      link: descendants(box, NS.A, "hlinkClick").length > 0,
      animated: descendants(part.dom, NS.P, "spTgt").some((t) => attr(t, "spid") === id),
      // What a screen reader reaches before the new title: the shape order is left as it is.
      readBefore: shapes.slice(0, shapes.indexOf(box)).map((x) => textContentOf(descendants(x, NS.A, "t")) || attr(child(nvOf(x), NS.P, "cNvPr"), "name")),
      box,
      layoutPh: phOf(layoutBox),
      effects: side.effects,
      level: Number(attr(child(paragraphs[0], NS.A, "pPr"), "lvl") || 0) + 1,
    };
  }

  /** Each OVERLAPS slide's useWords, with `sameAs`: the other offered slides holding the same words (only one can have them). */
  async function planUseWords(s, paths, found) {
    const taken = await titlesTaken(s, paths);
    const offers = [];
    for (const { entry, path, context } of found) {
      const seen = await examineWords(s, await s.load(path), context, taken);
      if (seen.cannot) entry.useWords = { cannot: seen.cannot };
      else offers.push({ entry, seen });
    }
    for (const { entry, seen } of offers) {
      const { words, link, animated, readBefore, forms } = seen;
      const sameAs = offers.filter((o) => o.entry !== entry && o.seen.forms.some((f) => forms.includes(f))).map((o) => o.entry.slide);
      entry.useWords = { words, sameAs, link, animated, readBefore, cannot: null };
    }
  }

  /** Adds attributes and children to one element, keeping everything it has. Returns one splice per place. */
  function extend(part, el, { attrs = [], add = [], order = [] }) {
    if (!attrs.length && !add.length) return [];
    const span = part.span(el);
    const rank = (name) => order.findIndex((group) => group.includes(name));
    const sorted = add.slice().sort((x, y) => rank(x.name) - rank(y.name));
    const open = part.text.slice(span.openStart, span.openEnd);
    const extra = attrs.map(([n, v]) => ` ${n}="${escapeAttribute(v)}"`).join("");
    const opened = open.replace(/\s*\/?>$/, "") + extra;
    if (span.selfClosing) {
      const text = sorted.length ? `${opened}>${sorted.map((c) => c.markup).join("")}</${el.tagName}>` : `${opened}/>`;
      return [{ start: span.openStart, end: span.openEnd, text }];
    }
    const splices = extra ? [{ start: span.openStart, end: span.openEnd, text: `${opened}>` }] : [];
    const places = new Map();
    for (const c of sorted) {
      const next = elementChildren(el).find((e) => rank(e.localName) > rank(c.name));
      const at = next ? part.span(next).openStart : span.closeStart;
      places.set(at, (places.get(at) || "") + c.markup);
    }
    for (const [at, text] of places) splices.push({ start: at, end: at, text });
    return splices;
  }

  /** The presentation's default text style for a level: where an unwritten setting came from. */
  function presentationDefaults(pres, level) {
    const list = child(pres.dom.documentElement, NS.P, "defaultTextStyle");
    const nodes = [child(list, NS.A, `lvl${level}pPr`), child(list, NS.A, "defPPr")].filter(Boolean);
    const defs = nodes.map((n) => child(n, NS.A, "defRPr")).filter(Boolean);
    const first = (els, name) => els.map((e) => attr(e, name)).find((v) => v !== null && v !== "") ?? null;
    const firstChild = (els, group) => els.flatMap(childElements).find((c) => groupOf(c.localName) === group);
    return {
      para: (name) => first(nodes, name),
      char: (name) => first(defs, name),
      paraChild: (name) => firstChild(nodes, name),
      charChild: (name) => firstChild(defs, name),
    };
  }

  /** Splices that turn a text box into the layout's title, writing down what it used to inherit. Its own settings stay. */
  function writeWordsBox(pres, part, offer) {
    const { box } = offer;
    const splices = [];
    const nv = child(box, NS.P, "nvSpPr");

    // 1. The title mark and the lock, and txBox off.
    const cNvSpPr = child(nv, NS.P, "cNvSpPr");
    const span = part.span(cNvSpPr);
    const open = part.text.slice(span.openStart, span.openEnd).replace(/\stxBox\s*=\s*("[^"]*"|'[^']*')/, "").replace(/\s*\/?>$/, ">");
    const inner = span.selfClosing ? "" : part.text.slice(span.openEnd, span.closeStart);
    const locks = child(cNvSpPr, NS.A, "spLocks");
    let body = inner;
    if (!locks) body = `<a:spLocks noGrp="1"/>${inner}`;
    else if (attr(locks, "noGrp") !== "1") body = inner.replace(/<a:spLocks/, '<a:spLocks noGrp="1"');
    splices.push({ start: span.openStart, end: span.end, text: `${open}${body}</${cNvSpPr.tagName}>` });
    const type = typeOf(offer.layoutPh);
    const idx = attr(offer.layoutPh, "idx");
    const mark = `<p:ph type="${type}"${idx === null || idx === "" ? "" : ` idx="${escapeAttribute(idx)}"`}/>`;
    const nvPr = child(nv, NS.P, "nvPr");
    const nvSpan = part.span(nvPr);
    if (nvSpan.selfClosing) {
      const opening = part.text.slice(nvSpan.openStart, nvSpan.openEnd).replace(/\s*\/>$/, "");
      splices.push({ start: nvSpan.openStart, end: nvSpan.openEnd, text: `${opening}>${mark}</${nvPr.tagName}>` });
    } else splices.push({ start: nvSpan.openEnd, end: nvSpan.openEnd, text: mark });

    // 2. The shape: no fill and no line, unless the box says otherwise.
    const spPr = child(box, NS.P, "spPr");
    const has = (el, names) => elementChildren(el).some((e) => names.includes(e.localName));
    const shapeAdd = [];
    if (!has(spPr, ["custGeom", "prstGeom"])) shapeAdd.push({ name: "prstGeom", markup: '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' });
    if (!has(spPr, FILLS)) shapeAdd.push({ name: "noFill", markup: "<a:noFill/>" });
    if (!has(spPr, ["ln"])) shapeAdd.push({ name: "ln", markup: "<a:ln><a:noFill/></a:ln>" });
    if (offer.effects && !has(spPr, ["effectLst", "effectDag"])) shapeAdd.push({ name: "effectLst", markup: "<a:effectLst/>" });
    splices.push(...extend(part, spPr, { add: shapeAdd, order: SHAPE_ORDER }));

    // 3. The text body's own settings.
    const txBody = child(box, NS.P, "txBody");
    const bodyPr = child(txBody, NS.A, "bodyPr");
    const bodyAttrs = BODY_ATTRS.filter(([name]) => !bodyPr.hasAttribute(name));
    const autofit = has(bodyPr, BODY_ORDER[1]) ? [] : [{ name: "noAutofit", markup: "<a:noAutofit/>" }];
    splices.push(...extend(part, bodyPr, { attrs: bodyAttrs, add: autofit, order: BODY_ORDER }));

    // 4. The list style, at the paragraph's level. What the box already says is never overwritten.
    const from = presentationDefaults(pres, offer.level);
    const list = child(txBody, NS.A, "lstStyle");
    const own = list && child(list, NS.A, "defPPr");
    const level = list && child(list, NS.A, `lvl${offer.level}pPr`);
    const def = level && child(level, NS.A, "defRPr");
    const ownDef = own && child(own, NS.A, "defRPr");
    const said = (els, name) => els.some((e) => e && e.hasAttribute(name));
    const saidChild = (els, group) => els.some((e) => e && elementChildren(e).some((c) => groupOf(c.localName) === group));
    const attrsFor = (pairs, elements, lookup) => {
      const out = [];
      for (const [name, builtin] of pairs) {
        if (said(elements, name)) continue;
        const value = lookup(name) ?? builtin;
        if (value !== null) out.push([name, value]);
      }
      return out;
    };
    const childrenFor = (pairs, elements, lookup) => {
      const out = [];
      for (const [group, builtin] of pairs) {
        if (saidChild(elements, group)) continue;
        const inherited = lookup(group);
        out.push(inherited ? { name: inherited.localName, markup: pres.source(inherited) } : { name: /^<a:(\w+)/.exec(builtin)[1], markup: builtin });
      }
      return out;
    };

    const paraAttrs = attrsFor(PARA_ATTRS, [level, own], from.para);
    const paraChildren = childrenFor(PARA_CHILDREN, [level, own], from.paraChild);
    const charAttrs = attrsFor(CHAR_ATTRS, [def, ownDef], from.char);
    const charPairs = offer.effects ? [...CHAR_CHILDREN, ["effectLst", "<a:effectLst/>"]] : CHAR_CHILDREN;
    const charChildren = childrenFor(charPairs, [def, ownDef], from.charChild);
    const rankIn = (order) => (x, y) => order.findIndex((g) => g.includes(x.name)) - order.findIndex((g) => g.includes(y.name));
    charChildren.sort(rankIn(CHAR_ORDER));
    const written = (pairs) => pairs.map(([n, v]) => ` ${n}="${escapeAttribute(v)}"`).join("");

    if (def) splices.push(...extend(part, def, { attrs: charAttrs, add: charChildren, order: CHAR_ORDER }));
    else paraChildren.push({ name: "defRPr", markup: `<a:defRPr${written(charAttrs)}>${charChildren.map((c) => c.markup).join("")}</a:defRPr>` });
    paraChildren.sort(rankIn(PARA_ORDER));
    const levelMarkup = () => `<a:lvl${offer.level}pPr${written(paraAttrs)}>${paraChildren.map((c) => c.markup).join("")}</a:lvl${offer.level}pPr>`;
    const listOrder = [["defPPr"], ...Array.from({ length: 9 }, (_, i) => [`lvl${i + 1}pPr`]), ["extLst"]];
    if (level) splices.push(...extend(part, level, { attrs: paraAttrs, add: paraChildren, order: PARA_ORDER }));
    else if (list) splices.push(...extend(part, list, { add: [{ name: `lvl${offer.level}pPr`, markup: levelMarkup() }], order: listOrder }));
    else {
      const at = part.span(bodyPr).end;
      splices.push({ start: at, end: at, text: `<a:lstStyle>${levelMarkup()}</a:lstStyle>` });
    }
    return splices;
  }

  // ============================================================================
  // READING TABLES
  // ============================================================================

  const liveWordTables = (dom) => descendants(dom, NS.W, "tbl").filter((t) => !inFallback(t));
  const liveDeckTables = (dom) => descendants(dom, NS.A, "tbl").filter((t) => !inFallback(t));

  const isMarkedRow = (row) => {
    const h = child(child(row, NS.W, "trPr"), NS.W, "tblHeader");
    return !!h && !isOff(wAttr(h, "val"));
  };

  function wordRowReason(tbl, row) {
    if (hasAncestor(tbl, NS.W, "tbl")) return KEPT.NESTED;
    const firstHolder = children(tbl, NS.W, null).find((k) => ROW_HOLDERS.includes(k.localName));
    if (firstHolder !== row) return KEPT.FIRST_ROW_WRAPPED;
    const trPr = child(row, NS.W, "trPr");
    if (TRACKED_MARKS.some((l) => hasAncestor(row, NS.W, l)) || ["ins", "del", "trPrChange"].some((l) => child(trPr, NS.W, l))) return KEPT.TRACKED;
    if (descendants(row, NS.W, "vMerge").some((m) => closest(m, NS.W, "tr") === row)) return KEPT.DOWNWARD_MERGE;
    return null;
  }

  /** A cell's words as given out, in `cells` and in a preview alike: spaces run together, cut at LIMITS.CELL. */
  const shortWords = (text) => cutAtWord(norm(text), LIMITS.CELL);

  /** The table's own rows in order, those inside a content control too, never a nested table's. */
  const wordRowsOf = (tbl) => descendants(tbl, NS.W, "tr").filter((r) => closest(r, NS.W, "tbl") === tbl);

  function wordRowCells(row) {
    const cells = [];
    const walk = (node) => {
      for (const n of children(node, NS.W, null)) {
        if (n.localName === "tc") cells.push(n);
        else if (ROW_HOLDERS.includes(n.localName) || n.localName === "sdtContent") walk(n);
      }
    };
    walk(row);
    return cells;
  }

  /** A cell's own paragraphs: not a nested table's, not a text box's. */
  const wordCellText = (tc) =>
    descendants(tc, NS.W, "p")
      .filter((p) => closest(p, NS.W, "tc") === tc && !inFallback(p) && !hasAncestor(p, NS.W, "txbxContent"))
      .map(paragraphText)
      .join(" ");

  /** The words of each cell of the table's first visible row (which may sit inside a content control), an empty cell as "". */
  function wordCellWords(tbl) {
    const row = wordRowsOf(tbl)[0];
    return row ? wordRowCells(row).map((tc) => shortWords(wordCellText(tc))) : [];
  }

  const deckMarked = (tbl) => {
    const v = attr(child(tbl, NS.A, "tblPr"), "firstRow");
    return v !== null && !isOff(v);
  };
  const deckRowMerged = (row) => children(row, NS.A, "tc").some((c) => Number(attr(c, "rowSpan")) > 1);
  const deckCellText = (tc) => descendants(tc, NS.A, "p").map(paragraphWords).join(" ");
  const deckCellWords = (row) => children(row, NS.A, "tc").map((tc) => shortWords(deckCellText(tc)));

  // ============================================================================
  // A TABLE'S FIRST ROWS, for a page to draw
  // ============================================================================
  //
  // preview: { rowCount, columnCount, rows } or null (no row, or it could not be read). `rows` holds the first LIMITS.PREVIEW_ROWS
  // rows, each a list of { words, across, down, holds, gap }. A cell covered by a joined one is left out; `down` counts only the
  // rows shown. So in every row, the `across` of its cells plus the columns covered from above equals columnCount.
  //
  // A layout is every row of the table as { before, cells: [{ el, across, down }], after, width }: `before` and `after` are the
  // columns a Word row leaves out, `width` the columns the row accounts for.

  const wholeAtLeast = (value, least, otherwise) => {
    const n = Number(value);
    return Number.isInteger(n) && n >= least ? n : otherwise;
  };

  /** Word: joined across by gridSpan, down by vMerge ("restart", then cells that continue it). */
  function wordLayout(tbl) {
    let open = new Map(); // start column -> the cell that may be continued from the row above
    return wordRowsOf(tbl)
      .filter((row) => !inFallback(row))
      .map((row) => {
        const trPr = child(row, NS.W, "trPr");
        const skipped = (name) => wholeAtLeast(wAttr(child(trPr, NS.W, name), "val"), 1, 0);
        const before = skipped("gridBefore");
        const after = skipped("gridAfter");
        const next = new Map();
        const kept = [];
        let column = before;
        for (const tc of wordRowCells(row)) {
          const tcPr = child(tc, NS.W, "tcPr");
          const across = wholeAtLeast(wAttr(child(tcPr, NS.W, "gridSpan"), "val"), 1, 1);
          const merge = child(tcPr, NS.W, "vMerge");
          const continues = !!merge && wAttr(merge, "val") !== "restart";
          const above = continues ? open.get(column) : undefined;
          if (above && above.across === across) {
            above.down += 1;
            next.set(column, above);
          } else {
            // Nothing above to continue: a cell of its own.
            const own = { el: tc, across, down: 1 };
            kept.push(own);
            if (merge) next.set(column, own);
          }
          column += across;
        }
        open = next;
        return { before, cells: kept, after, width: column + after };
      });
  }

  const joined = (tc, name) => {
    const v = attr(tc, name);
    return v !== null && !isOff(v);
  };

  /** PowerPoint: every column has its a:tc; a covered one says hMerge or vMerge and its anchor says gridSpan or rowSpan. */
  function deckLayout(tbl) {
    const rows = children(tbl, NS.A, "tr").map((row) => children(row, NS.A, "tc"));
    const covered = new Set();
    return rows.map((cells, r) => {
      const kept = [];
      cells.forEach((tc, c) => {
        if (covered.has(tc)) return;
        const wide = wholeAtLeast(attr(tc, "gridSpan"), 1, 1);
        const deep = wholeAtLeast(attr(tc, "rowSpan"), 1, 1);
        let across = 1;
        while (across < wide && joined(cells[c + across], "hMerge")) across += 1;
        const below = (j) => rows[r + j] && Array.from({ length: across }, (_, i) => rows[r + j][c + i]);
        let down = 1;
        while (down < deep && below(down)?.every((t) => joined(t, "vMerge"))) down += 1;
        for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) if (i || j) covered.add(rows[r + j][c + i]);
        kept.push({ el: tc, across, down });
      });
      return { before: 0, cells: kept, after: 0, width: cells.length };
    });
  }

  const HOLDS = Object.freeze({ PICTURE: "picture", TABLE: "table" });

  const wordHasTable = (tc) => descendants(tc, NS.W, "tbl").some((t) => !inFallback(t));

  /** A picture of the cell's own: not a nested table's, not deleted or moved away, not an embedded object's. */
  function wordHasPicture(tc) {
    const own = (el) => closest(el, NS.W, "tc") === tc && !inFallback(el) && !["del", "moveFrom", "object"].some((l) => hasAncestor(el, NS.W, l));
    return (
      descendants(tc, NS.W, "drawing").some((d) => own(d) && descendants(d, NS.PIC, "pic").length > 0) ||
      descendants(tc, NS.W, "pict").some((p) => own(p) && descendants(p, NS.V, "imagedata").length > 0)
    );
  }

  const WORD_READ = Object.freeze({
    text: wordCellText,
    holds: (tc) => {
      if (wordHasTable(tc)) return HOLDS.TABLE;
      return wordHasPicture(tc) ? HOLDS.PICTURE : null;
    },
  });

  /** A PowerPoint cell holds no table and no picture shape; the one picture it can have is its fill. */
  const DECK_READ = Object.freeze({
    text: deckCellText,
    holds: (tc) => (child(child(tc, NS.A, "tcPr"), NS.A, "blipFill") ? HOLDS.PICTURE : null),
  });

  function previewOf(layout, read) {
    if (!layout.length) return null;
    const shown = layout.slice(0, LIMITS.PREVIEW_ROWS);
    const columnCount = layout.reduce((most, row) => Math.max(most, row.width), 0);
    const gap = (across) => ({ words: "", across, down: 1, holds: null, gap: true });
    const rows = shown.map((row, r) => {
      const out = row.cells.map((cell) => ({
        words: shortWords(read.text(cell.el)),
        across: cell.across,
        down: Math.min(cell.down, shown.length - r),
        holds: read.holds(cell.el),
        gap: false,
      }));
      if (row.before) out.unshift(gap(row.before));
      const end = row.after + (columnCount - row.width); // a row the file leaves short ends in a gap too
      if (end > 0) out.push(gap(end));
      return out;
    });
    return { rowCount: layout.length, columnCount, rows };
  }

  /** A preview must never cost the person the tick box: whatever goes wrong in it, the table is still offered. */
  function safePreview(layoutOf, tbl, read) {
    try {
      return previewOf(layoutOf(tbl), read);
    } catch (e) {
      logWarn("a table's preview could not be read", e);
      return null;
    }
  }

  /** Every table without a header row, numbered as the checks number them. */
  async function listTables(s) {
    const out = [];
    if (!s.isDeck) {
      const body = await s.load(PART.BODY);
      liveWordTables(body.dom).forEach((tbl, n) => {
        const row = children(tbl, NS.W, "tr")[0];
        if (!row || isMarkedRow(row)) return;
        out.push({ place: { table: n + 1 }, cells: wordCellWords(tbl), cannot: wordRowReason(tbl, row), preview: safePreview(wordLayout, tbl, WORD_READ) });
      });
      return out;
    }
    const paths = await s.slidePaths();
    for (let i = 0; i < paths.length; i++) {
      const part = await s.load(paths[i]);
      if (!part) continue;
      liveDeckTables(part.dom).forEach((tbl, n) => {
        if (deckMarked(tbl)) return;
        const row = children(tbl, NS.A, "tr")[0];
        const cells = row ? deckCellWords(row) : [];
        const cannot = !row ? KEPT.NOT_FOUND : deckRowMerged(row) ? KEPT.DOWNWARD_MERGE : null;
        out.push({ place: { slide: i + 1, table: n + 1 }, cells, cannot, preview: safePreview(deckLayout, tbl, DECK_READ) });
      });
    }
    return out;
  }

  // ============================================================================
  // PLAN (writes nothing)
  // ============================================================================

  /** A suggestion worth offering has a letter and is short; whether apply would take it is asked of check(). */
  const worthSuggesting = (s) => /\p{L}/u.test(s) && Array.from(s).length <= LIMITS.SUGGESTION;

  /** The file's title, when the check says it has none. */
  async function planTitle(s) {
    if (!s.problemOf(s.isDeck ? "P01" : "W01")) return null;
    let cannot = null;
    if ((await s.load(PART.CORE)) === null) {
      const rels = await s.load(PART.ROOT_RELS);
      const existing = rels && descendants(rels.dom, NS.PKG_REL, "Relationship").find((r) => attr(r, "Type") === CORE_REL);
      if (existing && attr(existing, "Target").replace(/^\//, "") !== PART.CORE) cannot = KEPT.OTHER_CORE_PART;
    }
    let found = "";
    let from = null;
    if (!cannot && s.isDeck) {
      const first = (await s.slidePaths())[0];
      const part = first ? await s.load(first) : null;
      if (part) [found, from] = [titleTextOf(part.dom), FROM.SLIDE_1];
    } else if (!cannot) {
      const body = await s.load(PART.BODY);
      const stylesPart = await s.load(PART.STYLES);
      const styles = readStyles(stylesPart ? stylesPart.dom : null);
      const paras = descendants(body.dom, NS.W, "p").filter((p) => !inFallback(p) && !hasAncestor(p, NS.W, "txbxContent"));
      const hit =
        paras.find((p) => wAttr(child(child(p, NS.W, "pPr"), NS.W, "pStyle"), "val") === "Title" && norm(paragraphText(p))) ||
        paras.find((p) => headingLevel(styles, p) === 1 && norm(paragraphText(p)));
      if (hit) [found, from] = [norm(paragraphText(hit)), FROM.FIRST_HEADING];
    }
    const judged = found && worthSuggesting(found) ? judgeDocumentTitle(found) : null;
    const suggestion = judged && !judged.code ? found : null;
    return { suggestion, from: suggestion ? from : null, cannot };
  }

  async function planLanguage(s) {
    if (!s.problemOf(s.isDeck ? "P02" : "W02")) return null;
    if (s.isDeck) return { languages: LANGUAGES_DECK.slice(), cannot: null };
    const styles = await s.load(PART.STYLES);
    const cannot = styles === null ? KEPT.NO_STYLES_PART : styles.dom.documentElement.lookupPrefix(NS.W) ? null : KEPT.UNUSUAL_PREFIX;
    return { languages: LANGUAGES_BOTH.slice(), cannot };
  }

  async function planSlideTitles(s) {
    if (!s.isDeck || !s.problemOf("P03")) return null;
    const paths = await s.slidePaths();
    const marked = s.countOf("P02") === 0;
    const deckLanguage = await deckLanguageOf(s, paths);
    const titles = [];
    const slides = [];
    const covered = [];
    let needsLanguage = false;
    for (let i = 0; i < paths.length; i++) {
      const part = await s.load(paths[i]);
      if (!part) continue;
      const title = titleTextOf(part.dom);
      if (title) {
        titles.push({ slide: i + 1, title });
        continue;
      }
      const found = await analyseSlide(s, paths[i], { lang: deckLanguage, marked });
      if (found.needsLanguage && (!found.reason || found.reason === KEPT.NEEDS_LANGUAGE)) needsLanguage = true;
      const entry = { slide: i + 1, firstWords: cutAtWord(firstWordsOf(part.dom), LIMITS.FIRST_WORDS) || null, whole: firstWordsOf(part.dom), suggestion: null, addsBox: found.addsBox, cannot: found.reason, useWords: null };
      slides.push(entry);
      if (found.reason === KEPT.OVERLAPS) covered.push({ entry, path: paths[i], context: found.words });
    }
    await planUseWords(s, paths, covered);
    // Offer each slide's first words only if check() would accept them beside every other suggestion offered before it.
    const offered = {};
    for (const slide of slides) {
      const whole = slide.whole;
      delete slide.whole;
      if (slide.cannot || !whole || !worthSuggesting(whole)) continue;
      const verdict = judgeSlideTitles({ slideTitles: { titles, slides } }, { ...offered, [slide.slide]: whole })[slide.slide];
      if (verdict && !verdict.code) {
        slide.suggestion = whole;
        offered[slide.slide] = whole;
      }
    }
    return { slides, titles, needsLanguage, deckLanguage };
  }

  async function planFrom(s) {
    const tableRule = s.isDeck ? "P10" : "W09";
    return {
      kind: s.kind,
      title: await planTitle(s),
      language: await planLanguage(s),
      tables: s.problemOf(tableRule) ? await listTables(s) : null,
      slideTitles: await planSlideTitles(s),
    };
  }

  /** @returns {Promise<{ kind: string, title: object|null, language: object|null, tables: Array|null, slideTitles: object|null }>} */
  async function plan(pkg) {
    stateOf(pkg);
    return planFrom(await session(pkg));
  }

  // ============================================================================
  // WRITERS
  // ============================================================================

  const coreTitleOf = (dom) => {
    const el = dom && descendants(dom, NS_DC, "title")[0];
    return norm(el ? el.textContent : "");
  };

  async function writeTitle(pkg, title, date) {
    const s = await session(pkg);
    const ruleId = s.isDeck ? "P01" : "W01";
    const keep = (reason) => ({ bytes: null, fixed: [], kept: [{ fix: FIX.TITLE, reason }] });
    const core = await s.load(PART.CORE);
    if (core === null) {
      const rels = await s.load(PART.ROOT_RELS);
      const existing = descendants(rels.dom, NS.PKG_REL, "Relationship").find((r) => attr(r, "Type") === CORE_REL);
      if (existing && attr(existing, "Target").replace(/^\//, "") !== PART.CORE) return keep(KEPT.OTHER_CORE_PART);
      const types = await s.load(PART.TYPES);
      types.whole = OF.parts.addContentTypeOverride(types.text, `/${PART.CORE}`, CORE_TYPE);
      if (!existing) rels.whole = OF.parts.addRelationship(rels.text, { type: CORE_REL, target: PART.CORE }).xml;
      s.added.set(PART.CORE, `${XML_HEAD}<cp:coreProperties xmlns:cp="${NS_CP}" xmlns:dc="${NS_DC}"><dc:title>${escapeText(title)}</dc:title></cp:coreProperties>`);
    } else {
      const el = descendants(core.dom, NS_DC, "title")[0];
      const now = coreTitleOf(core.dom);
      if (now && !isDefaultTitle(now)) return keep(KEPT.TITLE_EXISTS);
      if (el) {
        const span = core.span(el);
        if (span.selfClosing) {
          const open = core.text.slice(span.openStart, span.openEnd).replace(/\s*\/>$/, ">");
          core.splices.push({ start: span.openStart, end: span.end, text: `${open}${escapeText(title)}</${span.qname}>` });
        } else core.splices.push({ start: span.openEnd, end: span.closeStart, text: escapeText(title) });
      } else {
        const root = core.span(core.dom.documentElement);
        const bound = core.dom.documentElement.lookupPrefix(NS_DC);
        const p = bound || "dc";
        const markup = `<${p}:title${bound ? "" : ` xmlns:${p}="${NS_DC}"`}>${escapeText(title)}</${p}:title>`;
        if (root.selfClosing) core.splices.push({ start: root.openStart, end: root.end, text: `${core.text.slice(root.openStart, root.openEnd).replace(/\s*\/>$/, ">")}${markup}</${root.qname}>` });
        else core.splices.push({ start: root.closeStart, end: root.closeStart, text: markup });
      }
    }
    const verify = async (after, original) => {
      const problems = [];
      const old = coreTitleOf(await original(PART.CORE));
      if (old && !isDefaultTitle(old)) problems.push("a title a person wrote was replaced");
      const got = descendants(await after(PART.CORE), NS_DC, "title").map((t) => t.textContent);
      if (got.length !== 1 || got[0] !== title) problems.push("the title does not read back as typed");
      return problems;
    };
    return s.finish({ ruleId, fixed: [{ fix: FIX.TITLE }], kept: [], wantCount: 0, verify, date });
  }

  async function writeWordLanguage(s, lang, date) {
    const keep = (reason) => ({ bytes: null, fixed: [], kept: [{ fix: FIX.LANGUAGE, reason }] });
    const styles = await s.load(PART.STYLES);
    if (styles === null) return keep(KEPT.NO_STYLES_PART);
    const rootEl = styles.dom.documentElement;
    const p = rootEl.lookupPrefix(NS.W);
    if (!p) return keep(KEPT.UNUSUAL_PREFIX);
    const tag = `<${p}:lang ${p}:val="${escapeAttribute(lang)}"/>`;
    const defaults = child(rootEl, NS.W, "docDefaults");
    const rPrDefault = child(defaults, NS.W, "rPrDefault");
    const rPr = child(rPrDefault, NS.W, "rPr");
    const own = child(rPr, NS.W, "lang");
    if (norm(wAttr(own, "val"))) return keep(KEPT.ALREADY_SET);

    /** Put `markup` inside `el`: before the first child named in `before`, else last; a self-closing element is opened. */
    const into = (el, markup, before = [], first = false) => {
      const span = styles.span(el);
      if (span.selfClosing) {
        const open = styles.text.slice(span.openStart, span.openEnd).replace(/\s*\/>$/, ">");
        styles.splices.push({ start: span.openStart, end: span.end, text: `${open}${markup}</${span.qname}>` });
        return;
      }
      const next = children(el, NS.W, null).find((k) => before.includes(k.localName));
      const at = first ? span.openEnd : next ? styles.span(next).openStart : span.closeStart;
      styles.splices.push({ start: at, end: at, text: markup });
    };
    if (own) {
      const span = styles.span(own);
      const at = span.openStart + 1 + span.qname.length;
      const open = styles.text.slice(span.openStart, span.openEnd);
      const empty = new RegExp(`\\s${p}:val\\s*=\\s*(["'])\\s*\\1`).exec(open);
      if (empty) styles.splices.push({ start: span.openStart + empty.index, end: span.openStart + empty.index + empty[0].length, text: ` ${p}:val="${escapeAttribute(lang)}"` });
      else styles.splices.push({ start: at, end: at, text: ` ${p}:val="${escapeAttribute(lang)}"` });
    } else if (rPr) into(rPr, tag, ["eastAsianLayout", "specVanish", "oMath", "rPrChange"]);
    else if (rPrDefault) into(rPrDefault, `<${p}:rPr>${tag}</${p}:rPr>`);
    else if (defaults) into(defaults, `<${p}:rPrDefault><${p}:rPr>${tag}</${p}:rPr></${p}:rPrDefault>`, [], true);
    else into(rootEl, `<${p}:docDefaults><${p}:rPrDefault><${p}:rPr>${tag}</${p}:rPr></${p}:rPrDefault></${p}:docDefaults>`, [], true);

    const verify = async (after) => {
      const d = child(child(descendants(await after(PART.STYLES), NS.W, "docDefaults")[0], NS.W, "rPrDefault"), NS.W, "rPr");
      return wAttr(child(d, NS.W, "lang"), "val") === lang ? [] : ["the language does not read back"];
    };
    return s.finish({ ruleId: "W02", fixed: [{ fix: FIX.LANGUAGE }], kept: [], wantCount: 0, verify, date });
  }

  /** A deck has no default to set: every run of slide text with no language is marked. */
  async function writeDeckLanguage(s, lang, date) {
    let marked = 0;
    const paths = await s.slidePaths();
    for (const path of paths) {
      const part = await s.load(path);
      if (!part) continue;
      for (const r of textRuns(part.dom)) {
        const rPr = child(r, NS.A, "rPr");
        if (rPr && norm(attr(rPr, "lang"))) continue;
        const run = part.span(r);
        if (!rPr) part.splices.push({ start: run.openEnd, end: run.openEnd, text: `<${prefixOf(run.qname)}rPr lang="${escapeAttribute(lang)}"/>` });
        else {
          const span = part.span(rPr);
          const open = part.text.slice(span.openStart, span.openEnd);
          const empty = /\slang\s*=\s*(["'])\s*\1/.exec(open);
          const at = span.openStart + (empty ? empty.index : 1 + span.qname.length);
          part.splices.push({ start: at, end: empty ? at + empty[0].length : at, text: ` lang="${escapeAttribute(lang)}"` });
        }
        marked++;
      }
    }
    if (!marked) return { bytes: null, fixed: [], kept: [{ fix: FIX.LANGUAGE, reason: KEPT.ALREADY_SET }] };
    const verify = async (after) => {
      let unmarked = 0;
      for (const path of paths) {
        const dom = await after(path);
        if (dom) unmarked += textRuns(dom).filter((r) => !norm(attr(child(r, NS.A, "rPr"), "lang"))).length;
      }
      return unmarked ? [`${unmarked} run(s) still have no language`] : [];
    };
    return s.finish({ ruleId: "P02", fixed: [{ fix: FIX.LANGUAGE }], kept: [], wantCount: 0, verify, date });
  }

  async function writeLanguage(pkg, lang, date) {
    const s = await session(pkg);
    return s.isDeck ? writeDeckLanguage(s, lang, date) : writeWordLanguage(s, lang, date);
  }

  /** Words into a title box the slide already has. */
  function fillBox(found, title, lang) {
    const { part, sp, txBody, para, blank, end, source, a } = found;
    let rPr = "";
    if (source) {
      const span = part.span(source);
      rPr = part.text.slice(span.openStart, span.end).replace(/^<([\w.-]+:)?endParaRPr/, "<$1rPr").replace(/<\/([\w.-]+:)?endParaRPr>$/, "</$1rPr>");
    }
    // A run that carries its own language keeps it; otherwise the person's is set on it.
    if (!found.hasLang && lang) rPr = rPr ? rPr.replace(/^<([\w.:-]+)/, `<$1 lang="${escapeAttribute(lang)}"`) : `<${a}:rPr lang="${escapeAttribute(lang)}"/>`;
    const run = `<${a}:r>${rPr}<${a}:t>${escapeText(title)}</${a}:t></${a}:r>`;
    const paragraph = `<${a}:p>${run}</${a}:p>`;

    if (!txBody) {
      const span = part.span(sp);
      const p = prefixOf(span.qname);
      const ext = child(sp, NS.P, "extLst");
      const at = ext ? part.span(ext).openStart : span.closeStart;
      part.splices.push({ start: at, end: at, text: `<${p}txBody><${a}:bodyPr/><${a}:lstStyle/>${paragraph}</${p}txBody>` });
    } else if (!para) {
      const at = part.span(txBody).closeStart;
      part.splices.push({ start: at, end: at, text: paragraph });
    } else {
      const span = part.span(para);
      if (span.selfClosing) part.splices.push({ start: span.openStart, end: span.end, text: paragraph });
      else {
        for (const r of blank) part.splices.push({ start: part.span(r).openStart, end: part.span(r).end, text: "" });
        const at = end ? part.span(end).openStart : span.closeStart;
        part.splices.push({ start: at, end: at, text: run });
      }
    }
  }

  /** A new title box, first in the shape tree (read first), taking its place and look from the layout. */
  function addBox(found, title, lang) {
    const { part, ph, p, a, grpSpPr, shapes } = found;
    const cNvPrs = descendants(part.dom, NS.P, "cNvPr");
    const id = Math.max(0, ...cNvPrs.map((c) => Number(attr(c, "id")) || 0)) + 1;
    const names = new Set(cNvPrs.map((c) => attr(c, "name")));
    let n = Math.max(1, id - 1);
    while (names.has(`Title ${n}`)) n++;
    const type = attr(ph, "type");
    const idx = attr(ph, "idx");
    const phMarkup = `<${p}:ph type="${type}"${idx === null || idx === "" ? "" : ` idx="${escapeAttribute(idx)}"`}/>`;
    const rPr = lang ? `<${a}:rPr lang="${escapeAttribute(lang)}"/>` : "";
    const markup =
      `<${p}:sp><${p}:nvSpPr><${p}:cNvPr id="${id}" name="Title ${n}"/><${p}:cNvSpPr><${a}:spLocks noGrp="1"/></${p}:cNvSpPr><${p}:nvPr>${phMarkup}</${p}:nvPr></${p}:nvSpPr><${p}:spPr/>` +
      `<${p}:txBody><${a}:bodyPr/><${a}:lstStyle/><${a}:p><${a}:r>${rPr}<${a}:t>${escapeText(title)}</${a}:t></${a}:r></${a}:p></${p}:txBody></${p}:sp>`;
    const at = part.span(grpSpPr).end;
    part.splices.push({ start: at, end: at, text: markup });
    return { wantType: typeOf(ph), originalShapes: shapes.map((s) => part.text.slice(part.span(s).openStart, part.span(s).end)) };
  }

  /** `wanted` is a list of { slide, title } the check has accepted. */
  async function writeSlideTitles(pkg, wanted, lang, date) {
    const s = await session(pkg);
    const paths = await s.slidePaths();
    const marked = s.countOf("P02") === 0;
    const fixed = [];
    const kept = [];
    const done = [];
    for (const w of wanted) {
      const found = await analyseSlide(s, paths[w.slide - 1], { lang, marked });
      if (found.reason) {
        kept.push({ fix: FIX.SLIDE_TITLES, slide: w.slide, reason: found.reason });
        continue;
      }
      let added = null;
      if (found.addsBox) added = addBox(found, w.title, lang);
      else fillBox(found, w.title, lang);
      done.push({ path: paths[w.slide - 1], title: w.title, added });
      fixed.push({ fix: FIX.SLIDE_TITLES, slide: w.slide, added: found.addsBox });
    }
    const verify = async (after) => {
      const problems = [];
      for (const d of done) {
        const dom = await after(d.path);
        const got = titleShapes(dom).map((sp) => textContentOf(descendants(sp, NS.A, "t"))).join("");
        if (got !== d.title) problems.push("a slide title does not read back as typed");
        if (!d.added) continue;
        const [first, ...rest] = shapesOf(treeOf(dom));
        const firstPh = first && phOf(first);
        if (!firstPh || !TITLE_TYPES.includes(typeOf(firstPh))) problems.push("the new title box is not first");
        else if (typeOf(firstPh) !== d.added.wantType) problems.push("the new box is not the layout's type");
        const ids = descendants(dom, NS.P, "cNvPr").map((c) => attr(c, "id"));
        if (new Set(ids).size !== ids.length) problems.push("a shape id is repeated");
        // The other shapes, exactly as they were in the file.
        const part = await s.load(d.path);
        const text = applyEdits(part.text, part.splices);
        const scan = scanAgainstDom(d.path, text, dom);
        const now = rest.map((el) => text.slice(scan.spans[scan.indexOf.get(el)].openStart, scan.spans[scan.indexOf.get(el)].end));
        if (JSON.stringify(now) !== JSON.stringify(d.added.originalShapes)) problems.push("another shape on the slide changed");
      }
      return problems;
    };
    // An unmarked new title can add slides to P02's list without adding a problem, so only its presence is compared.
    return s.finish({ ruleId: "P03", fixed, kept, wantCount: s.countOf("P03") - fixed.length, verify, date, presenceOnly: ["P02"] });
  }

  /** `wanted` is a list of { slide } the check has accepted. The box keeps its words, runs and place in the reading order. */
  async function writeUseWords(pkg, wanted, date) {
    const s = await session(pkg);
    const paths = await s.slidePaths();
    const taken = await titlesTaken(s, paths);
    const pres = await s.load(PART.PRESENTATION);
    const fixed = [];
    const kept = [];
    const done = [];
    for (const { slide } of wanted) {
      const path = paths[slide - 1];
      const part = path ? await s.load(path) : null;
      const found = part && !titleTextOf(part.dom) && !titleShapes(part.dom).length ? await analyseMissingBox(s, part) : null;
      const offer = found && found.reason === KEPT.OVERLAPS ? await examineWords(s, part, found.words, taken) : { cannot: KEPT.NOT_ON_OFFER };
      if (offer.cannot) {
        kept.push({ fix: FIX.USE_WORDS, slide, reason: offer.cannot });
        continue;
      }
      offer.forms.forEach((f) => taken.add(f));
      part.splices.push(...writeWordsBox(pres, part, offer));
      done.push({ path, part, offer });
      fixed.push({ fix: FIX.USE_WORDS, slide, words: offer.words });
    }
    const verify = async (after) => {
      const problems = [];
      for (const { path, part, offer } of done) {
        const dom = await after(path);
        const was = shapesOf(treeOf(part.dom));
        const now = shapesOf(treeOf(dom));
        if (now.length !== was.length) {
          problems.push("the number of shapes changed");
          continue;
        }
        const text = applyEdits(part.text, part.splices);
        const scan = scanAgainstDom(path, text, dom);
        const sourceNow = (el) => text.slice(scan.spans[scan.indexOf.get(el)].openStart, scan.spans[scan.indexOf.get(el)].end);
        const at = was.indexOf(offer.box);
        if (was.some((shape, i) => i !== at && part.source(shape) !== sourceNow(now[i]))) problems.push("another shape on the slide changed");
        const box = now[at];
        if (!isTitleShape(box) || typeOf(phOf(box)) !== typeOf(offer.layoutPh)) problems.push("the box is not the layout's title type, in its old place");
        const paragraphs = (shape, sourceOf) => children(child(shape, NS.P, "txBody"), NS.A, "p").map(sourceOf).join("");
        if (paragraphs(box, sourceNow) !== paragraphs(offer.box, part.source)) problems.push("a paragraph or run changed");
      }
      return problems;
    };
    return s.finish({ ruleId: "P03", fixed, kept, wantCount: s.countOf("P03") - fixed.length, verify, date });
  }

  /**
   * One awkward slide must not refuse the deck. If `attempt` over every item fails only because another check's answer changed,
   * the items are halved until each one responsible stands alone; those are kept CHANGES_ANOTHER_CHECK. Each try adds its slides
   * to the ones already known to be good, so two slides that only clash together are caught too. Any other failure still throws.
   */
  async function sparing(items, fix, attempt) {
    let good = [];
    let last = { bytes: null, fixed: [], kept: [] };
    const bad = [];
    const tryWith = async (list) => {
      try {
        last = await attempt(good.concat(list));
        good = good.concat(list);
        return true;
      } catch (e) {
        if (!e.onlyOthers) throw e;
        return false;
      }
    };
    const halve = async (list) => {
      if (list.length === 1) {
        bad.push(list[0]);
        return;
      }
      const middle = Math.ceil(list.length / 2);
      for (const half of [list.slice(0, middle), list.slice(middle)]) if (!(await tryWith(half))) await halve(half);
    };
    if (!(await tryWith(items))) await halve(items);
    const left = bad.map((x) => ({ fix, slide: x.slide, reason: KEPT.CHANGES_ANOTHER_CHECK }));
    return { bytes: last.bytes, fixed: last.fixed, kept: [...last.kept, ...left] };
  }

  async function writeWordTables(s, wanted, date) {
    const body = await s.load(PART.BODY);
    const tables = liveWordTables(body.dom);
    const fixed = [];
    const kept = [];
    for (const w of wanted) {
      const tbl = tables[w.table - 1];
      const row = tbl && children(tbl, NS.W, "tr")[0];
      const reason = !row ? KEPT.NOT_FOUND : isMarkedRow(row) ? KEPT.ALREADY_SET : wordRowReason(tbl, row);
      if (reason) {
        kept.push({ fix: FIX.TABLES, table: w.table, reason });
        continue;
      }
      const rowSpan = body.span(row);
      const p = prefixOf(rowSpan.qname);
      const mark = `<${p}tblHeader/>`;
      const trPr = child(row, NS.W, "trPr");
      if (!trPr) {
        const ex = child(row, NS.W, "tblPrEx");
        const at = ex ? body.span(ex).end : rowSpan.openEnd;
        body.splices.push({ start: at, end: at, text: `<${p}trPr>${mark}</${p}trPr>` });
      } else {
        const span = body.span(trPr);
        const off = child(trPr, NS.W, "tblHeader");
        if (off) {
          const o = body.span(off);
          body.splices.push({ start: o.openStart, end: o.end, text: mark });
        } else if (span.selfClosing) {
          const open = body.text.slice(span.openStart, span.openEnd).replace(/\s*\/>$/, ">");
          body.splices.push({ start: span.openStart, end: span.end, text: `${open}${mark}</${span.qname}>` });
        } else body.splices.push({ start: span.closeStart, end: span.closeStart, text: mark });
      }
      fixed.push({ fix: FIX.TABLES, table: w.table });
    }
    const verify = async (after) => {
      const now = liveWordTables(await after(PART.BODY));
      return fixed.every((f) => isMarkedRow(children(now[f.table - 1], NS.W, "tr")[0])) ? [] : ["a table's first row is not marked"];
    };
    return s.finish({ ruleId: "W09", fixed, kept, wantCount: s.countOf("W09") - fixed.length, verify, date });
  }

  async function writeDeckTables(s, wanted, date) {
    const paths = await s.slidePaths();
    const fixed = [];
    const kept = [];
    for (const w of wanted) {
      const part = paths[w.slide - 1] ? await s.load(paths[w.slide - 1]) : null;
      const tbl = part && liveDeckTables(part.dom)[w.table - 1];
      const row = tbl && children(tbl, NS.A, "tr")[0];
      const reason = !row ? KEPT.NOT_FOUND : deckMarked(tbl) ? KEPT.ALREADY_SET : deckRowMerged(row) ? KEPT.DOWNWARD_MERGE : null;
      if (reason) {
        kept.push({ fix: FIX.TABLES, slide: w.slide, table: w.table, reason });
        continue;
      }
      const tblPr = child(tbl, NS.A, "tblPr");
      if (!tblPr) {
        const t = part.span(tbl);
        part.splices.push({ start: t.openEnd, end: t.openEnd, text: `<${prefixOf(t.qname)}tblPr firstRow="1"/>` });
      } else {
        const span = part.span(tblPr);
        const open = part.text.slice(span.openStart, span.openEnd);
        const off = /\sfirstRow\s*=\s*(["'])[^"']*\1/.exec(open);
        const at = span.openStart + (off ? off.index : 1 + span.qname.length);
        part.splices.push({ start: at, end: off ? at + off[0].length : at, text: ' firstRow="1"' });
      }
      fixed.push({ fix: FIX.TABLES, slide: w.slide, table: w.table });
    }
    const verify = async (after) => {
      for (const f of fixed) if (!deckMarked(liveDeckTables(await after(paths[f.slide - 1]))[f.table - 1])) return ["a table's first row is not marked"];
      return [];
    };
    return s.finish({ ruleId: "P10", fixed, kept, wantCount: s.countOf("P10") - fixed.length, verify, date });
  }

  async function writeTables(pkg, wanted, date) {
    const s = await session(pkg);
    return s.isDeck ? writeDeckTables(s, wanted, date) : writeWordTables(s, wanted, date);
  }

  /** The tables answered, each once: { table } for Word, { slide, table } for a deck. */
  function tableAnswers(value, deck) {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw badInput("tables must be a list.");
    const whole = (n) => Number.isInteger(n) && n >= 1;
    const seen = new Map();
    for (const w of value) {
      if (!w || !whole(w.table) || (deck && !whole(w.slide))) throw badInput("Each table is named by its number (and, on a deck, its slide).");
      seen.set(deck ? `${w.slide}/${w.table}` : `${w.table}`, deck ? { slide: w.slide, table: w.table } : { table: w.table });
    }
    return [...seen.values()];
  }

  function languageAnswer(value, deck) {
    if (value === undefined || value === null || value === "") return null;
    if (!(deck ? LANGUAGES_DECK : LANGUAGES_BOTH).includes(value)) throw badInput("That language is not in the list for this kind of file.");
    return value;
  }

  // ============================================================================
  // APPLY
  // ============================================================================

  /**
   * @param {object} pkg a package returned by OfficeFiles.open
   * @param {object} answers see the header
   * @param {{ date?: Date }} [options] a fixed date makes two calls give the same bytes
   * @returns {Promise<{ bytes: Uint8Array|null, fixed: Array, kept: Array }>}
   */
  async function apply(pkg, answers, options) {
    const state = stateOf(pkg);
    if (answers !== undefined && answers !== null && typeof answers !== "object") throw badInput("answers must be an object.");
    const given = answers || {};
    const deck = state.kind === PACKAGE_KIND.PPTX;
    const date = options && isDate(options.date) ? options.date : new Date();

    // Everything is judged before anything is written.
    const lang = languageAnswer(given.language, deck);
    const tables = tableAnswers(given.tables, deck);
    const words = wordSlides(given.useWords);
    refuseBothAnswers(given.slideTitles, words);
    const s = await session(pkg);
    const planned = await planFrom(s);
    const title = judgeDocumentTitle(given.title);
    const typed = judgeSlideTitles(planned, given.slideTitles);
    const slides = Object.entries(typed).map(([slide, v]) => ({ slide: Number(slide), ...v }));
    const chosen = Object.entries(judgeUseWords(planned, typed, words)).map(([slide, v]) => ({ slide: Number(slide), ...v }));
    if ((slides.length || chosen.length) && !deck) throw badInput("Only a PowerPoint file has slide titles.");

    const fixed = [];
    const kept = [];
    let current = pkg;
    let bytes = null;
    const step = async (work) => {
      const result = await work(current);
      fixed.push(...result.fixed);
      kept.push(...result.kept);
      if (!result.bytes) return;
      bytes = result.bytes;
      current = await OF.open(bytes, { deps: state.deps, caps: state.caps });
    };

    if (title) {
      if (title.code) kept.push({ fix: FIX.TITLE, reason: title.code });
      else await step((p) => writeTitle(p, title.text, date));
    }
    // A language passed only so that new slide titles can carry it is not "already set" news.
    const languageIsAsked = !!planned.language || (!slides.length && !chosen.length);
    if (lang !== null && languageIsAsked) await step((p) => writeLanguage(p, lang, date));

    for (const x of slides.filter((v) => v.code)) kept.push({ fix: FIX.SLIDE_TITLES, slide: x.slide, reason: x.code });
    const accepted = slides.filter((v) => !v.code).map((v) => ({ slide: v.slide, title: v.text }));
    if (accepted.length) await step((p) => sparing(accepted, FIX.SLIDE_TITLES, (some) => writeSlideTitles(p, some, lang, date)));

    for (const x of chosen.filter((v) => v.code)) kept.push({ fix: FIX.USE_WORDS, slide: x.slide, reason: x.code });
    const boxes = chosen.filter((v) => !v.code).map((v) => ({ slide: v.slide }));
    if (boxes.length) await step((p) => sparing(boxes, FIX.USE_WORDS, (some) => writeUseWords(p, some, date)));

    if (tables.length) await step((p) => writeTables(p, tables, date));

    logInfo(`fixed ${fixed.length}, kept ${kept.length}`);
    return { bytes, fixed, kept };
  }

  // ============================================================================
  // PUBLISH
  // ============================================================================

  if (OF.answerFixes) {
    logWarn("OfficeFiles.answerFixes is already published; keeping the first one");
  } else {
    OF.answerFixes = Object.freeze({ plan, check, apply, CODE, KEPT, FROM, LANGUAGES_BOTH, LANGUAGES_DECK_ONLY });
    logDebug("answer fixes published");
  }
})();
