/**
 * ═══════════════════════════════════════════════════════════════
 * IMAGE DESCRIBER — ACCESSIBILITY CHECKS PANEL (OA-14)
 * ═══════════════════════════════════════════════════════════════
 *
 * Shows what OfficeFiles.checks(pkg) found in a Word or PowerPoint file,
 * and offers the one fix the page can make for the person on save: removing
 * the heading style from empty headings (W06, Word only).
 *
 * The panel reads no Image Describer state and calls no controller method.
 * The controller calls it and owns the save; everything the panel needs is
 * passed in. That is the route-B seam: a separate "Office accessibility"
 * entry on the mode list can open this same panel, never a copy.
 *
 *   ImageDescriberChecksPanel.render(root, pkg, { kind, onFixChange })
 *       -> Promise<{ problems, passed, fixOffered, couldNotRun }>
 *   ImageDescriberChecksPanel.fixWanted(root)   true when the tick box is shown and ticked
 *   ImageDescriberChecksPanel.fixCount(root)    the empty headings the tick box covers (what the fix says it will fix), 0 when not wanted
 *   ImageDescriberChecksPanel.keptLine(kept)    the sentence naming the empty headings the fix keeps and why (OA-14b), "" for none
 *   ImageDescriberChecksPanel.notJudgedLine(contrast)   the "Not judged" sentence of the text-colour check (OA-16), "" when nothing was left out
 *   ImageDescriberChecksPanel.colourChoices(root)   OA-20: the colour boxes' choices, ready for OfficeFiles.fixes.textColour ([] when none is chosen)
 *   ImageDescriberChecksPanel.colourCount(root)     OA-20: { colours, places } the boxes would change now
 *   ImageDescriberChecksPanel.colourSentence(counts) OA-20: the sentence under the boxes for { colours, places }
 *   ImageDescriberChecksPanel.types          OA-44: the type label of each check id, { word, icon }
 *   ImageDescriberChecksPanel.titleAnswer(root)   OA-48: the accepted title typed for a file with none, or ""
 *   ImageDescriberChecksPanel.languageAnswer(root)   OA-49: the language chosen for a file with none, or ""
 *   ImageDescriberChecksPanel.languageName(code)     OA-49: the name the list shows for a language code (the code itself when unnamed)
 *   ImageDescriberChecksPanel.clear(root)
 *
 * The section is plain text reachable by heading, and "Checking the file…" is
 * not a live region. Two things are spoken, both through
 * window.accessibilityHelpers: the sentence after "Fix all in Part 1", and
 * (OA-48) a refused title, once.
 *
 * IIFE, window global, no ES module.
 *
 * OA-18 (17 December 2026): a listed empty heading the fix keeps carries "The fix leaves this one: it …" with the reason; the
 * Not judged line speaks of one piece of text in the singular.
 *
 * OA-44 (29 December 2026): the problems are two groups (what this page can fix, then what is fixed in Word or PowerPoint),
 * with h4 titles under them; a list of places folds away; the line at the top counts places; each problem carries a type
 * label; a colour box has a plain heading, and a swatch stands before every colour code.
 *
 * VERSION: 1.2.0
 * DATE: 29 December 2026
 * PHASE: OA-14, OA-18, OA-44
 * ═══════════════════════════════════════════════════════════════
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
      console.error(`[IDChecksPanel] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[IDChecksPanel] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[IDChecksPanel] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[IDChecksPanel] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const KIND = Object.freeze({ DOCX: "docx", PPTX: "pptx" });
  // OA-22w: how far one render has got, as summary() reports it.
  const PHASE = Object.freeze({ RUNNING: "running", DONE: "done", FAILED: "failed" });

  /** The empty-heading check: the only one the page can fix, and only in a Word file. */
  const EMPTY_HEADING_ID = "W06";

  /** These describe the whole file, so no "Where" line is shown for them. */
  const WHOLE_FILE_IDS = Object.freeze(["W01", "P01", "W02", "P02", "W04"]);

  /** One sentence per check id (OA-14 brief). W06 has none: it has the tick box. */
  const HOW_TO_FIX = Object.freeze({
    W01: "In Word, choose File, then Info, and type a title in the Title box under Properties.",
    P01: "In PowerPoint, choose File, then Info, and type a title in the Title box under Properties.",
    W02: "In Word, choose Review, then Language, then Set Proofing Language, pick the language and choose Set As Default.",
    P02: "In PowerPoint, select the text, then choose Review, then Language, then Set Proofing Language, and pick the language.",
    W04: "Use Word's heading styles (Home tab, Styles: Heading 1, Heading 2) for the titles of the sections.",
    W05: "Change each heading listed so it is one level below the heading before it (Home tab, Styles).",
    W09: "Click in the table's first row, then on the Table Layout tab choose Repeat Header Rows.",
    P10: "Click in the table, then on the Table Design tab tick Header Row.",
    P03: "Give each slide listed a title. If the slide's layout has no title box, choose Home, then Layout, and pick one that has.",
    P04: "Make each slide title different, for example by adding \"(continued)\" to a repeated one.",
    // OA-16
    W16: "Select the text, then on the Home tab choose Font Color and pick a darker colour (or a lighter one on a dark background).",
    // OA-19
    P13: "In PowerPoint, select the text, then on the Home tab choose Font Color and pick a darker colour (or a lighter one on a dark background).",
  });

  /** OA-16 and OA-19: the text-colour checks (Word, then PowerPoint), and the reasons a piece of text was not judged, in the order they are listed. */
  const CONTRAST_IDS = Object.freeze(["W16", "P13"]);
  const NOT_JUDGED = Object.freeze({
    LEAD: "Not judged: ",
    PIECE_ONE: "piece of text",
    PIECE_MANY: "pieces of text",
    BECAUSE: ", because ",
    // OA-19: one piece of text reads "Check it by eye", several read "Check these by eye".
    TAIL_ONE: ". Check it by eye.",
    TAIL: ". Check these by eye.",
    JOIN: "; ",
  });
  // OA-18: each reason has the wording for one piece of text and for several, as KEPT_PHRASES has. Two reasons do not speak of the text itself.
  const NOT_JUDGED_REASONS = Object.freeze([
    { keys: ["BEHIND_TEXT", "WATERMARK"], one: "a picture or watermark may sit behind it", many: "a picture or watermark may sit behind them" },
    { keys: ["PAGE_COLOUR"], one: "the page has a colour or fill this page cannot read", many: "the page has a colour or fill this page cannot read" },
    { keys: ["TABLE_STYLE"], one: "it uses a table style's colours", many: "they use a table style's colours" },
    { keys: ["TEXT_BOX"], one: "it is in a text box", many: "they are in a text box" },
    { keys: ["NEAR_LINE"], one: "its colour is too close to the line to be sure", many: "their colour is too close to the line to be sure" },
    // OA-19: a layout's or master's colour under a colour-map override, and a text colour the deck's chain did not give, are unreadable too.
    { keys: ["UNREADABLE", "COLOUR_MAP", "FG_UNKNOWN"], one: "a colour could not be read", many: "a colour could not be read" },
    // OA-19: the PowerPoint reasons, each once if any of its keys is non-zero.
    { keys: ["PICTURE", "CHART_OR_TABLE"], one: "a picture or chart may sit behind it", many: "a picture or chart may sit behind them" },
    {
      keys: ["NOT_SOLID", "PARTIAL", "ROTATED", "UNRESOLVED_BOX", "MASTER_ART", "BG_UNRESOLVED"],
      one: "a shape, a see-through fill or a gradient may sit behind it",
      many: "a shape, a see-through fill or a gradient may sit behind them",
    },
    { keys: ["ANIMATED"], one: "something behind it appears on a click", many: "something behind them appears on a click" },
    { keys: ["OVERFLOW"], one: "it may run outside its box", many: "they may run outside their boxes" },
    { keys: ["SIZE_UNKNOWN"], one: "its size could not be read", many: "their size could not be read" },
  ]);
  const MAX_PAIRS_SHOWN = 5;

  const SCOPE = Object.freeze({
    [KIND.DOCX]: "These checks cover the title, language, headings, tables and text colour. Word's own Check Accessibility finds more.",
    [KIND.PPTX]: "These checks cover the title, language, slide titles, tables and text colour. PowerPoint's own Check Accessibility finds more.",
  });

  const WORDS = Object.freeze({
    HEADING: "Accessibility checks",
    RUNNING: "Checking the file…",
    COULD_NOT_RUN: "The checks could not run on this file.",
    NO_PROBLEMS: "No problems found by these checks.",
    FIX_LABEL_LEAD: "Fix when I save: remove the heading style from ",
    // OA-14b: the page asked the fix in advance and it did not answer, so no tick box is offered.
    CANNOT_FIX: "This page cannot fix these empty headings.",
    KEPT_LEAD_ONE: "Left as it is: ",
    KEPT_LEAD_MANY: "Left as they are: ",
    KEPT_OTHER: "kept for another reason",
    // OA-18: the line under a listed empty heading the fix will keep; the reason's own phrase follows the lead.
    KEPT_PLACE_LEAD: "The fix leaves this one: it ",
    KEPT_PLACE_OTHER: "is kept for another reason",
    KEPT_PLACE_END: ".",
    WHERE: "Where: ",
    HOW: "How to fix: ",
    // OA-15: nearby words instead of paragraph numbers, and the line when the fix would leave no headings.
    NEAR_NONE: "No words nearby",
    NEAR_TABLE_EMPTY: "Table starting with an empty cell",
    ROLE_BEFORE: "Before: ",
    ROLE_MEANT: "This one: ",
    ROLE_AFTER: "After: ",
    EMPTY_PARAGRAPH: "Empty paragraph",
    NO_HEADINGS_AFTER_FIX: "After this fix the document will have no headings. Add headings in Word with the Home tab, Styles.",
  });

  /** OA-15: the roles a preview item can have, in the words the module gives them, and the line lead each one gets. */
  const ROLE_LEAD = Object.freeze({
    before: WORDS.ROLE_BEFORE,
    meant: WORDS.ROLE_MEANT,
    after: WORDS.ROLE_AFTER,
  });
  const PLACE_RULE_IDS = Object.freeze(["W05", "W06", "W09", "W16"]);

  /** The line over a place, by the module's `nearRole`; `words` is the document's own. A role not listed here gets NEAR_NONE. */
  const NEAR_LINES = Object.freeze({
    after: (words) => `After "${words}"`,
    before: (words) => `Before "${words}"`,
    table: (words) => `Table starting "${words}"`,
    "table-empty": () => WORDS.NEAR_TABLE_EMPTY,
    own: (words) => `Near "${words}"`,
    none: () => WORDS.NEAR_NONE,
  });

  /**
   * OA-14b: why the fix keeps an empty heading, in the order of OfficeFiles.FIX_KEPT (typed here so the panel's pure
   * keptLine needs no other module), with the words for one heading and for several.
   */
  const KEPT_PHRASES = Object.freeze([
    { reason: "FIELD", one: "holds a field", many: "hold a field" },
    { reason: "BOOKMARK", one: "holds a bookmark", many: "hold a bookmark" },
    { reason: "NUMBERED", one: "is numbered", many: "are numbered" },
    { reason: "TRACKED", one: "holds a tracked change", many: "hold a tracked change" },
    {
      reason: "DEFAULT_STYLE",
      one: "uses the file's normal style, which is a heading style",
      many: "use the file's normal style, which is a heading style",
    },
  ]);

  const CLASS = Object.freeze({
    HEADING: "imgdesc-checks-heading",
    SUMMARY: "imgdesc-checks-summary",
    PROBLEM: "imgdesc-checks-problem",
    FIX: "imgdesc-checks-fix",
    PASSED: "imgdesc-checks-passed",
    PLACES: "imgdesc-checks-places",
    PLACE: "imgdesc-checks-place",
    PREVIEW: "imgdesc-checks-preview",
    GROUP: "imgdesc-checks-group",
    FOLD: "imgdesc-checks-fold",
    TYPE: "imgdesc-checks-type",
    CODE: "imgdesc-swatch-code",
    SWATCH: "imgdesc-swatch",
  });

  /** OA-44: the headings type's icon. "hash" stands in until icon-library.js has "heading"; swap this one name then. */
  const HEADINGS_ICON = "hash";

  /** OA-44: each problem's type label, by check id (the words and icons Matthew ruled, OA-31). */
  const labelType = (word, icon) => Object.freeze({ word, icon });
  const HEADINGS_TYPE = labelType("Headings", HEADINGS_ICON);
  const CONTRAST_TYPE = labelType("Colour contrast", "pieHalf");
  const TABLES_TYPE = labelType("Tables", "tableHeader");
  const SLIDE_TITLES_TYPE = labelType("Slide titles", "projector");
  const LANGUAGE_TYPE = labelType("Language", "translate");
  const TYPES = Object.freeze({
    W01: labelType("Document title", "tag"),
    P01: labelType("Presentation title", "tag"),
    W02: LANGUAGE_TYPE,
    P02: LANGUAGE_TYPE,
    W04: HEADINGS_TYPE,
    W05: HEADINGS_TYPE,
    W06: HEADINGS_TYPE,
    W09: TABLES_TYPE,
    P10: TABLES_TYPE,
    P03: SLIDE_TITLES_TYPE,
    P04: SLIDE_TITLES_TYPE,
    W16: CONTRAST_TYPE,
    P13: CONTRAST_TYPE,
  });

  /** OA-44: Part 1's two groups. `icon` is a name in icon-library.js. */
  const GROUP = Object.freeze({
    FIX: { icon: "wrench", words: () => "This page can fix" },
    OWN: { icon: "external", words: (app) => `Fix these in ${app}` },
  });

  /** OA-44: the program a person fixes the rest in, by kind of file. */
  const appName = (kind) => (kind === KIND.PPTX ? "PowerPoint" : "Word");

  /** OA-20: the text-colour fix block, a box per pair of colours. Words are the panel's own; the colours and counts come from the fix's plan. */
  const COLOUR_WORDS = Object.freeze({
    LEAVE: "Leave it as it is",
    NOW: "Now",
    AFTER: "After saving",
    NO_CHANGE: "no change",
    TO_ONE: " to 1",
    SAMPLE_FALLBACK: "Sample text",
    NEAREST_DARKER: "Nearest darker colour",
    NEAREST_LIGHTER: "Nearest lighter colour",
    BARE: "as low as the check accepts, with no room to spare",
    SAME_COLOUR: "This text is the same colour as what is behind it, so it cannot be seen now. Changing its colour will make it show.",
    CANNOT_FIX: "This page cannot fix this one. No text colour passes against this background with room to spare. Change the background in Word.",
    KEPT_LEAD: "Left as they are, because they are in a tracked change or a field: ",
    STYLE_LEAD: "Also change the style ",
    NONE_CHANGE: "Saving will not change any colours.",
    LEGEND_ON: " on ",
    // OA-21: a deck's block. The same boxes, with the words that differ for PowerPoint.
    CANNOT_FIX_DECK: "This page cannot fix this one. No text colour passes against this background with room to spare. Change the background in PowerPoint.",
    LINK_NOTE: "This page does not change the colour of links. Change the link colour in PowerPoint.",
    LINKS_LEAD: "Left as they are, because they are links: ",
    LINKS_ONLY: "All of this text is made of links, and this page does not change the colour of links. Change the link colour in PowerPoint.",
    SIZE_UNKNOWN: "The file does not say how big this text is, so the colours offered pass for small text too.",
  });
  /** The neutral options by colour, so the label says what they are. */
  const NEUTRAL_NAMES = Object.freeze({ "111111": "Near-black", FAFAFA: "Near-white", "000000": "Black", FFFFFF: "White" });
  /** OA-22t: the "Fix all in Part 1" button and the one sentence a press announces. */
  const FIX_ALL_WORDS = Object.freeze({
    BUTTON: "Fix all in Part 1",
    LEAD: "Part 1: ",
    NOTHING: "nothing needed changing",
  });
  const HEX_COLOUR = /^[0-9A-F]{6}$/;
  const CODE_IN_TEXT = /(#[0-9A-F]{6})/; // OA-44: the codes the panel writes, kept by split() as their own parts
  const CONTRAST_WORD_ID = "W16";
  const CONTRAST_DECK_ID = "P13"; // OA-21: the deck's text-colour problem, which gets the same block
  const COLOUR_CLASS = Object.freeze({
    BLOCK: "imgdesc-colour-fix",
    GRID: "imgdesc-colour-grid",
    PAIR: "imgdesc-colour-pair",
    SAMPLES: "imgdesc-colour-samples",
    NOTE: "imgdesc-colour-note", // OA-21c: slot 1 of every box (the same-colour or size line, else empty)
    CHOICES: "imgdesc-colour-choices", // OA-21c: slot 3 of every box (the radios, the style tick box, or the no-radio line)
    SAMPLE: "imgdesc-colour-sample",
    TEXT: "imgdesc-colour-text",
    LINE: "imgdesc-colour-line",
    SENTENCE: "imgdesc-colour-sentence",
  });

  /** OA-21c: stops a render's line-up observer, then forgets its colour block. */
  function dropColour(state) {
    if (state.colour && state.colour.aligner) state.colour.aligner.stop();
    state.colour = null;
  }

  /** One state record per root element: the render it belongs to, and what the tick box covers. */
  const states = new WeakMap();

  // ============================================================================
  // OA-48: THE MISSING TITLE, ASKED FOR ON THE PAGE
  // ============================================================================

  const TITLE_IDS = Object.freeze(["W01", "P01"]);
  /** A refusal is said after this, so it follows the focus move; a newer answer inside it cancels it. */
  const TITLE_SAY_DELAY_MS = 200;
  /** OA-50: a control's description changes this long after focus has left it, so a screen reader still on it does not read it again. */
  const DESCRIBE_AFTER_LEAVING_MS = 1000;
  /** Where a question stands, for every question (OA-48, shared at OA-49). A language is never "Not accepted". */
  const QUESTION_MARK = Object.freeze({
    NEEDS: Object.freeze({ state: "needs", icon: "pencil", words: "Needs your answer" }),
    ANSWERED: Object.freeze({ state: "answered", icon: "check", words: "Answered" }),
    REFUSED: Object.freeze({ state: "refused", icon: "warning", words: "Not accepted" }),
  });
  const TITLE_WORDS = Object.freeze({
    LABEL: "Title",
    FROM_SLIDE_1: "Suggestion, from slide 1's title: ",
    FROM_HEADING: "Suggestion, from the first heading: ",
    USE: "Use this suggestion",
    HINT_WORD: "Shown in the window's title bar and read first by screen readers. It does not appear on the page.",
    HINT_DECK: "Shown in the window's title bar and read first by screen readers. It does not appear on a slide.",
    BAD_CHARACTER: "The title has a character a file cannot hold. Type it again without it.",
    SAID_LEAD: "Title not accepted. ",
    CANNOT_SET: "This page cannot set the title in this file.",
  });
  const TITLE_CLASS = Object.freeze({
    BOX: "imgdesc-question imgdesc-title-question",
    MARK: "imgdesc-question-mark imgdesc-title-mark",
    SUGGESTION: "imgdesc-title-suggestion",
    FIELD: "imgdesc-question-field imgdesc-title-field",
    INPUT: "imgdesc-title-input",
    HINT: "imgdesc-title-hint",
    ERROR: "imgdesc-title-error",
    DESCRIBED: "imgdesc-title-described",
    COUNT: "imgdesc-title-count",
  });

  // OA-49: a missing language, chosen from a list. The page never chooses one itself.
  const LANGUAGE_IDS = Object.freeze(["W02", "P02"]);
  const LANGUAGE_NAMES = Object.freeze({
    "en-GB": "English (United Kingdom)",
    "en-US": "English (United States)",
    "cy-GB": "Welsh",
    "fr-FR": "French",
    "de-DE": "German",
    "es-ES": "Spanish",
    "it-IT": "Italian",
    "pt-PT": "Portuguese (Portugal)",
    "pl-PL": "Polish",
    "el-GR": "Greek",
    "ar-SA": "Arabic",
    "zh-CN": "Chinese (Simplified)",
    "ja-JP": "Japanese",
  });
  const LANGUAGE_WORDS = Object.freeze({
    LABEL: "Language",
    NONE: "No language chosen",
    HINT_WORD: "Sets the language for the whole document, wherever none is set.",
    HINT_DECK: "Sets the language for the words on the slides now. Notes, and words added later in PowerPoint, are not changed.",
    NO_STYLES: "This page cannot set the language in this file, because the file has no list of styles to hold it.",
    CANNOT_SET: "This page cannot set the language in this file.",
  });
  /** The module's `cannot` code for a Word file with no styles part. */
  const NO_STYLES_PART = "NO_STYLES_PART";
  const LANGUAGE_CLASS = Object.freeze({
    BOX: "imgdesc-question imgdesc-language-question",
    MARK: "imgdesc-question-mark imgdesc-language-mark",
    FIELD: "imgdesc-question-field",
    SELECT: "imgdesc-language-select",
    HINT: "imgdesc-language-hint",
  });

  /** OA-48, OA-49: what a person typed or chose, by the open document's package, so drawing Part 1 again keeps it. A closed document's go with it. */
  const remembered = new WeakMap();
  const remember = (pkg, name, value) => remembered.set(pkg, { ...remembered.get(pkg), [name]: value });
  const recalled = (pkg, name) => (remembered.get(pkg) || {})[name];

  const defaultTitleWords = (typed, deck) =>
    `“${typed}” is a name ${deck ? "PowerPoint" : "Word"} gives a file by itself, so it is not a title. Type a title that says what this ${deck ? "presentation" : "document"} is about.`;

  /** OA-48, OA-49: asks the answer fixes, once, what they can do. null when the module is not there or fails. */
  async function askThePlan(pkg) {
    const fixes = window.OfficeFiles && window.OfficeFiles.answerFixes;
    if (!fixes || typeof fixes.plan !== "function" || typeof fixes.check !== "function") return null;
    try {
      return (await fixes.plan(pkg)) || null;
    } catch (e) {
      logWarn("The answer fixes could not say what they would do:", e && e.message);
      return null;
    }
  }

  function showMark(el, mark) {
    el.textContent = "";
    el.setAttribute("data-state", mark.state);
    const pill = make("span");
    const icon = iconSpan(mark.icon);
    if (icon) pill.appendChild(icon);
    pill.appendChild(document.createTextNode(mark.words));
    el.appendChild(pill);
  }

  /**
   * OA-50: runs apply() 1 second after focus has left the element. Focus back inside that second waits for the next leave.
   * It never asks document.activeElement: on Tab that has already moved on while a screen reader has not. Returns a cancel.
   */
  function afterLeaving(element, apply) {
    let timer = null;
    const cancel = () => {
      clearTimeout(timer);
      element.removeEventListener("blur", onBlur);
      element.removeEventListener("focus", onFocus);
    };
    const onBlur = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { cancel(); apply(); }, DESCRIBE_AFTER_LEAVING_MS);
    };
    const onFocus = () => clearTimeout(timer);
    element.addEventListener("blur", onBlur);
    element.addEventListener("focus", onFocus);
    return cancel;
  }

  function dropDescribeWait(title) {
    if (title.cancelDescribe) title.cancelDescribe();
    title.cancelDescribe = null;
  }

  /**
   * OA-50: what the field is described by. The error it points at is a hidden copy of the visible one, so that the description's
   * words change only when this says so: straight away for a redraw, and after focus has left for a person's own reading.
   */
  function describeTitle(title, message, later) {
    dropDescribeWait(title);
    const ids = message ? `${title.described.id} ${title.hint.id}` : title.hint.id;
    if (title.input.getAttribute("aria-describedby") === ids && title.described.textContent === message) return;
    const apply = () => {
      title.cancelDescribe = null;
      title.described.textContent = message;
      title.input.setAttribute("aria-describedby", ids);
    };
    if (!later) return apply();
    title.cancelDescribe = afterLeaving(title.input, apply);
  }

  /** Shows one reading of the field: the mark, the error and how the field describes itself. Announces nothing. */
  function showTitle(title, mark, message, { later = false } = {}) {
    showMark(title.mark, mark);
    title.error.textContent = message;
    title.error.hidden = !message;
    if (message) title.input.setAttribute("aria-invalid", "true");
    else title.input.removeAttribute("aria-invalid");
    describeTitle(title, message, later);
  }

  /** Says a refusal once, after a short delay. The same refused words read again say nothing; anything else cancels the wait. */
  function sayTitleRefusal(title, raw, message) {
    if (message && title.said === raw) return;
    clearTimeout(title.timer);
    title.said = message ? raw : null;
    if (!message) return;
    title.timer = setTimeout(() => {
      const announcer = window.accessibilityHelpers;
      if (title.input.isConnected && announcer && typeof announcer.announce === "function") announcer.announce(`${TITLE_WORDS.SAID_LEAD}${message}`, "polite");
    }, TITLE_SAY_DELAY_MS);
  }

  /** How many questions the section asks, and how many have an accepted answer. */
  function questionCounts(state) {
    const asked = [state.title, state.language].filter(Boolean);
    return { total: asked.length, answered: asked.filter((q) => q.accepted).length };
  }

  /** OA-49: takes a question's newly read answer ("" for none). Only a change moves the counts and tells the page. */
  function settleAnswer(state, question, accepted, redrawn) {
    if (accepted === question.accepted) return;
    question.accepted = accepted;
    refreshQuestionLine(state);
    if (!redrawn && typeof question.onChange === "function") question.onChange();
  }

  /** The line under "Fix all". Plain text, not a live region. */
  function refreshQuestionLine(state) {
    const line = state.questionLine;
    if (!line) return;
    const { total, answered } = questionCounts(state);
    line.textContent = "";
    line.appendChild(make("strong", `${answered} of ${total}`));
    let rest = ` ${total === 1 ? "question" : "questions"} answered.`;
    if (answered < total) {
      rest +=
        total === 1
          ? " Fix all does not answer it for you. If you leave it, it stays as it is when you save."
          : " Fix all does not answer them for you. Any you leave stay as they are when you save.";
    }
    line.appendChild(document.createTextNode(rest));
  }

  /**
   * Reads the field. A default name or a character a file cannot hold is refused; spaces only is no answer.
   * @param {{ redrawn?: boolean }} options redrawn: true when the words are being put back after a render, which says and changes nothing
   */
  function readTitle(state, title, { redrawn = false } = {}) {
    const raw = title.input.value;
    const verdict = window.OfficeFiles.answerFixes.check(title.plan, { title: raw }).title;
    const code = verdict ? verdict.code : null;
    const message = !code ? "" : code === "ANSWER_IS_DEFAULT" ? defaultTitleWords(raw.trim(), title.deck) : TITLE_WORDS.BAD_CHARACTER;
    const accepted = verdict && !code ? raw.trim() : "";
    remember(title.pkg, "title", raw);
    showTitle(title, message ? QUESTION_MARK.REFUSED : accepted ? QUESTION_MARK.ANSWERED : QUESTION_MARK.NEEDS, message, { later: !redrawn });
    if (redrawn) title.said = message ? raw : null;
    else sayTitleRefusal(title, raw, message);
    settleAnswer(state, title, accepted, redrawn);
  }

  /** The mark, the suggestion, the field, its hint and its error, in the order they are read. */
  function buildTitleQuestion(root, state, asked, kind) {
    const id = `${root.id || "imgdesc-checks"}-title`;
    const deck = kind === KIND.PPTX;
    const box = make("div", null, TITLE_CLASS.BOX);
    const mark = make("p", null, TITLE_CLASS.MARK);
    const input = document.createElement("input");
    input.type = "text";
    input.id = id;
    input.className = TITLE_CLASS.INPUT;
    input.autocomplete = "off";
    const hint = make("p", deck ? TITLE_WORDS.HINT_DECK : TITLE_WORDS.HINT_WORD, TITLE_CLASS.HINT);
    hint.id = `${id}-hint`;
    const error = make("p", "", TITLE_CLASS.ERROR);
    error.id = `${id}-error`;
    const described = make("p", "", TITLE_CLASS.DESCRIBED);
    described.id = `${id}-described`;
    described.hidden = true;
    const title = { input, mark, hint, error, described, plan: asked.plan, pkg: asked.pkg, deck, accepted: "", said: null, timer: null, cancelDescribe: null, onChange: asked.onChange };
    state.title = title;

    box.appendChild(mark);
    const suggestion = asked.plan.title.suggestion;
    if (suggestion) {
      const line = make("p", asked.plan.title.from === "SLIDE_1" ? TITLE_WORDS.FROM_SLIDE_1 : TITLE_WORDS.FROM_HEADING, TITLE_CLASS.SUGGESTION);
      line.appendChild(make("q", suggestion));
      box.appendChild(line);
      const use = make("button", TITLE_WORDS.USE);
      use.type = "button";
      use.addEventListener("click", () => {
        input.value = suggestion;
        input.focus();
        readTitle(state, title);
      });
      const row = make("p");
      row.appendChild(use);
      box.appendChild(row);
    }
    const field = make("p", null, TITLE_CLASS.FIELD);
    const label = make("label", TITLE_WORDS.LABEL);
    label.htmlFor = id;
    field.appendChild(label);
    field.appendChild(input);
    box.appendChild(field);
    box.appendChild(hint);
    box.appendChild(error);
    box.appendChild(described);

    showTitle(title, QUESTION_MARK.NEEDS, "");
    input.addEventListener("change", () => readTitle(state, title));
    // Enter reads the answer and stays where it is.
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      readTitle(state, title);
    });

    const typed = recalled(asked.pkg, "title");
    if (typed) {
      input.value = typed;
      readTitle(state, title, { redrawn: true });
    }
    return box;
  }

  const languageName = (code) => LANGUAGE_NAMES[code] || code;

  /** OA-49: reads the list. Nothing is announced: a list speaks for itself. */
  function readLanguage(state, language, { redrawn = false } = {}) {
    const chosen = language.select.value;
    remember(language.pkg, "language", chosen);
    showMark(language.mark, chosen ? QUESTION_MARK.ANSWERED : QUESTION_MARK.NEEDS);
    settleAnswer(state, language, chosen, redrawn);
  }

  /** OA-49: the mark, the labelled list and its hint, in the order they are read. */
  function buildLanguageQuestion(root, state, asked, kind) {
    const id = `${root.id || "imgdesc-checks"}-language`;
    const box = make("div", null, LANGUAGE_CLASS.BOX);
    const mark = make("p", null, LANGUAGE_CLASS.MARK);
    const select = document.createElement("select");
    select.id = id;
    select.className = LANGUAGE_CLASS.SELECT;
    const hint = make("p", kind === KIND.PPTX ? LANGUAGE_WORDS.HINT_DECK : LANGUAGE_WORDS.HINT_WORD, LANGUAGE_CLASS.HINT);
    hint.id = `${id}-hint`;
    select.setAttribute("aria-describedby", hint.id);
    const option = (value, words) => {
      const el = make("option", words);
      el.value = value;
      return el;
    };
    select.appendChild(option("", LANGUAGE_WORDS.NONE));
    for (const code of asked.plan.language.languages) {
      if (!LANGUAGE_NAMES[code]) logWarn("No name for the language", code);
      select.appendChild(option(code, languageName(code)));
    }
    select.value = "";
    const language = { select, mark, pkg: asked.pkg, accepted: "", onChange: asked.onChange };
    state.language = language;

    const field = make("p", null, LANGUAGE_CLASS.FIELD);
    const label = make("label", LANGUAGE_WORDS.LABEL);
    label.htmlFor = id;
    field.appendChild(label);
    field.appendChild(select);
    box.appendChild(mark);
    box.appendChild(field);
    box.appendChild(hint);

    showMark(mark, QUESTION_MARK.NEEDS);
    select.addEventListener("change", () => readLanguage(state, language));
    const chosen = recalled(asked.pkg, "language");
    if (chosen && asked.plan.language.languages.includes(chosen)) {
      select.value = chosen;
      readLanguage(state, language, { redrawn: true });
    }
    return box;
  }

  /** Forgets a render's questions, and any refusal still waiting to be said. */
  function dropQuestions(state) {
    if (state.title) {
      clearTimeout(state.title.timer);
      dropDescribeWait(state.title);
    }
    state.title = null;
    state.language = null;
    state.questionLine = null;
  }

  // ============================================================================
  // HELPERS
  // ============================================================================

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  function make(tag, text, className) {
    const el = document.createElement(tag);
    if (text !== undefined && text !== null) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  /** OA-44: an aria-hidden icon, or null when the icon library gives nothing (the words are then shown alone). */
  function iconSpan(name) {
    const svg = typeof window.getIcon === "function" ? window.getIcon(name) : "";
    if (!svg) return null;
    const span = make("span");
    span.setAttribute("aria-hidden", "true");
    span.innerHTML = svg; // our own icon library, never words from the file
    return span;
  }

  /**
   * OA-44: writes `text` into `el` with a small square of the colour straight before each colour code. The square is an empty,
   * aria-hidden span, so the element's text is `text` to the character; square and code stay on one line.
   */
  function withSwatches(el, text) {
    el.textContent = "";
    String(text)
      .split(CODE_IN_TEXT)
      .forEach((part, i) => {
        if (i % 2 === 0) {
          if (part) el.appendChild(document.createTextNode(part));
          return;
        }
        const code = make("span", null, CLASS.CODE);
        const swatch = make("span", null, CLASS.SWATCH);
        swatch.setAttribute("aria-hidden", "true");
        const hex = part.slice(1);
        if (HEX_COLOUR.test(hex)) swatch.style.setProperty("background-color", `#${hex}`);
        code.appendChild(swatch);
        code.appendChild(document.createTextNode(part));
        el.appendChild(code);
      });
    return el;
  }

  /** OA-44: the type label above a problem's title, or null for a check with no entry. Plain text and an icon, not a control. */
  function typeLabel(ruleId) {
    const type = TYPES[ruleId];
    if (!type) {
      logWarn("No type label for the check", ruleId);
      return null;
    }
    const row = make("p", null, CLASS.TYPE);
    const pill = make("span");
    const icon = iconSpan(type.icon);
    if (icon) pill.appendChild(icon);
    pill.appendChild(document.createTextNode(type.word));
    row.appendChild(pill);
    return row;
  }

  /**
   * OA-44: the line that counts places. Pure. `places` is every problem's count, `fixable` those this page can fix when it saves,
   * `unsure` true when some text-colour text cannot be changed here, so `fixable` is an upper figure.
   */
  function countLine({ places, problems, fixable, unsure }, kind) {
    if (!problems) return WORDS.NO_PROBLEMS;
    const app = appName(kind);
    const lead = places === 1 ? "1 place." : `${places} places in ${plural(problems, "problem", "problems")}.`;
    if (!fixable) return `${lead} Fix ${places === 1 ? "it" : "them"} in ${app}.`;
    if (places === 1) return `${lead} This page can fix it when you save.`;
    if (fixable === places && !unsure) return `${lead} This page can fix them all when you save.`;
    const line = `${lead} This page can fix ${unsure ? "up to " : ""}${fixable} of them when you save.`;
    const rest = places - fixable;
    return rest > 0 ? `${line} ${rest} ${rest === 1 ? "is" : "are"} for ${app}.` : line;
  }

  /** OA-44: the words on a problem's closed list of places. "first" when the problem has more places than the list holds. */
  function foldWords(held, count) {
    if (count > held) return `Show the first ${held} places`;
    return held === 1 ? "Show the place" : `Show the ${held} places`;
  }

  function stateFor(root) {
    let state = states.get(root);
    if (!state) {
      state = { seq: 0, box: null, count: 0, colour: null, phase: null, problems: 0, title: null, language: null, questionLine: null };
      states.set(root, state);
    }
    return state;
  }

  function empty(root) {
    while (root.firstChild) root.removeChild(root.firstChild);
  }

  function fixesAvailable(kind) {
    const OF = window.OfficeFiles;
    return kind === KIND.DOCX && !!(OF && OF.fixes && typeof OF.fixes.emptyHeadings === "function");
  }

  /**
   * OA-14b: the one sentence that says which empty headings the fix keeps and why. Pure: the same words are used by the
   * panel and by the save's warning line.
   * @param {Array<{reason: string}>} kept the `kept` list of OfficeFiles.fixes.emptyHeadings
   * @returns {string} the sentence, or "" for an empty or missing list
   */
  function keptLine(kept) {
    if (!Array.isArray(kept) || !kept.length) return "";
    const counts = new Map();
    for (const item of kept) {
      const reason = item && item.reason;
      counts.set(reason, (counts.get(reason) || 0) + 1);
    }
    const parts = [];
    for (const phrase of KEPT_PHRASES) {
      const n = counts.get(phrase.reason);
      if (!n) continue;
      parts.push(`${n} ${n === 1 ? phrase.one : phrase.many}`);
      counts.delete(phrase.reason);
    }
    // A reason this panel does not know is still counted, never dropped.
    for (const [reason, n] of counts) {
      logWarn("An unknown reason for keeping an empty heading:", reason);
      parts.push(`${n} ${WORDS.KEPT_OTHER}`);
    }
    return `${kept.length === 1 ? WORDS.KEPT_LEAD_ONE : WORDS.KEPT_LEAD_MANY}${parts.join(", ")}.`;
  }

  function colourFixAvailable(kind) {
    const OF = window.OfficeFiles;
    return (kind === KIND.DOCX || kind === KIND.PPTX) && !!(OF && OF.fixes && typeof OF.fixes.textColour === "function");
  }

  /**
   * OA-20: asks the colour fix what it would do (no choices, so nothing is written and the package is never changed).
   * @returns {Promise<{ ok: boolean, pairs: Array }>}
   */
  async function askTheColourFix(pkg) {
    try {
      const out = await window.OfficeFiles.fixes.textColour(pkg, {});
      if (!out || !Array.isArray(out.pairs)) throw new Error("the colour fix gave no list of pairs");
      return { ok: true, pairs: out.pairs };
    } catch (e) {
      logWarn("The colour fix could not say what it would do:", e && e.message);
      return { ok: false, pairs: [] };
    }
  }

  /**
   * OA-20: the one sentence under the boxes. Pure. Plain text; the panel has no live region.
   * @param {{ colours: number, places: number }} counts pairs given a new colour, and pieces of text that change
   */
  function colourSentence(counts) {
    const colours = counts ? counts.colours : 0;
    if (!(colours > 0)) return COLOUR_WORDS.NONE_CHANGE;
    return `Saving will change ${plural(colours, "colour", "colours")} in ${plural(counts.places, "place", "places")}.`;
  }

  const ratioWords = (ratio) => `${Number(ratio).toFixed(2)}${COLOUR_WORDS.TO_ONE}`;

  /** The label of one option: what it is, its code and its contrast in words (never colour alone). */
  function optionLabel(option, bare) {
    const name = option.kind === "darker" ? COLOUR_WORDS.NEAREST_DARKER : option.kind === "lighter" ? COLOUR_WORDS.NEAREST_LIGHTER : NEUTRAL_NAMES[option.hex] || "Neutral colour";
    return `${name}: #${option.hex} (${ratioWords(option.ratio)}${bare ? `; ${COLOUR_WORDS.BARE}` : ""})`;
  }

  /** Sets a sample's two colours. A value that is not a six-digit code is ignored, so nothing from the file is ever written as markup. */
  function paintSample(el, fg, bg) {
    if (HEX_COLOUR.test(fg)) el.style.setProperty("color", `#${fg}`);
    if (HEX_COLOUR.test(bg)) el.style.setProperty("background-color", `#${bg}`);
  }

  /** One Now / After saving sample: a caption that carries the meaning in words, and the text itself hidden from screen readers. */
  function buildSample(label, words, sampleText, fg, bg) {
    const box = make("div", null, COLOUR_CLASS.SAMPLE);
    const caption = withSwatches(make("div", null, COLOUR_CLASS.LINE), `${label}: ${words}`);
    const text = make("div", sampleText, COLOUR_CLASS.TEXT);
    text.setAttribute("aria-hidden", "true");
    paintSample(text, fg, bg);
    box.appendChild(caption);
    box.appendChild(text);
    return { box, caption, text };
  }

  /** The hex the group's chosen radio gives, or null for "Leave it as it is". */
  const chosenHex = (group) => {
    const picked = group.radios.find((r) => r.input.checked);
    return picked ? picked.hex : null;
  };

  /** Makes the After saving sample follow the chosen radio. Announces nothing: the radio's own label is what speaks. */
  function showAfter(group) {
    const hex = chosenHex(group);
    const pair = group.pair;
    if (hex === null) {
      withSwatches(group.after.caption, `${COLOUR_WORDS.AFTER}: ${COLOUR_WORDS.NO_CHANGE}, #${pair.fg}${COLOUR_WORDS.LEGEND_ON}#${pair.bg}, ${ratioWords(pair.ratio)}`);
      paintSample(group.after.text, pair.fg, pair.bg);
      return;
    }
    const option = pair.options.find((o) => o.hex === hex);
    withSwatches(group.after.caption, `${COLOUR_WORDS.AFTER}: #${hex}${COLOUR_WORDS.LEGEND_ON}#${pair.bg}, ${ratioWords(option ? option.ratio : 0)}`);
    paintSample(group.after.text, hex, pair.bg);
  }

  /** How many pairs are given a new colour, and how many pieces of text change (a ticked style also recolours the others that use it). */
  function colourCounts(colour) {
    let colours = 0;
    let places = 0;
    for (const group of colour.groups) {
      if (chosenHex(group) === null) continue;
      colours += 1;
      const pair = group.pair;
      places += group.styleBox && group.styleBox.checked ? pair.runs + pair.style.others : pair.runs - pair.keptRuns;
    }
    return { colours, places };
  }

  function refreshColourSentence(colour) {
    colour.sentence.textContent = colourSentence(colourCounts(colour));
  }

  /**
   * OA-22t: the one sentence a "Fix all in Part 1" press announces. Pure. A clause whose count is 0 is left out.
   * @param {{ pairs: number, kept: number, headings: number, open?: number }} counts pairs now on the nearest passing colour, pairs the person chose by hand, empty headings the ticked box covers, and (OA-48) questions still to answer
   */
  function fixAllSentence(counts) {
    const c = counts || {};
    const clauses = [];
    if (c.pairs > 0) clauses.push(`${plural(c.pairs, "colour pair now uses", "colour pairs now use")} the nearest passing colour`);
    if (c.kept > 0) clauses.push(`${plural(c.kept, "colour you chose is", "colours you chose are")} kept`);
    if (c.headings > 0) clauses.push(`${plural(c.headings, "empty heading will lose its", "empty headings will lose their")} heading style when you save`);
    const open = c.open > 0 ? ` ${plural(c.open, "question still needs", "questions still need")} your answer.` : "";
    if (!clauses.length) return `${FIX_ALL_WORDS.LEAD}${FIX_ALL_WORDS.NOTHING}.${open}`;
    const last = clauses.pop();
    const body = clauses.length ? `${clauses.join(", ")}, and ${last}` : last;
    return `${FIX_ALL_WORDS.LEAD}${body}.${open}`;
  }

  /** OA-22t: true when the section holds a fix choice: a colour pair with radios, or the empty-heading tick box. */
  function hasFixChoice(state) {
    const pairWithRadios = !!(state.colour && state.colour.groups.some((g) => g.radios.length > 0));
    return pairWithRadios || !!(state.box && state.box.isConnected);
  }

  /**
   * OA-22t: what "Fix all in Part 1" does. Every pair still on "Leave it as it is" gets its first listed radio; a pair set by hand
   * keeps its radio; a pair with no radio is skipped; the style tick box is never touched; an unticked empty-heading box is ticked.
   * Then the boxes, the sentence and the save summary refresh through the calls a radio and the tick box already use, and
   * the one sentence is announced. Focus stays where it is.
   */
  function pressFixAll(root, refresh, { announce = true } = {}) {
    const state = states.get(root);
    if (!state) return "";
    const colour = state.colour;
    let pairs = 0;
    let kept = 0;
    if (colour) {
      for (const group of colour.groups) {
        if (!group.radios.length) continue;
        if (chosenHex(group) !== null) {
          if (group.auto) pairs += 1;
          else kept += 1;
          continue;
        }
        const first = group.radios.find((r) => r.hex !== null);
        if (!first) continue;
        first.input.checked = true;
        group.auto = true;
        showAfter(group);
        pairs += 1;
      }
      refreshColourSentence(colour);
    }
    let headings = 0;
    let boxChanged = false;
    if (state.box && state.box.isConnected) {
      if (!state.box.checked) {
        state.box.checked = true;
        boxChanged = true;
      }
      headings = state.count;
    }
    refresh(boxChanged);
    // OA-48: Fix all never answers a question; it says how many are still open.
    const { total, answered } = questionCounts(state);
    const sentence = fixAllSentence({ pairs, kept, headings, open: total - answered });
    const announcer = window.accessibilityHelpers;
    if (announce && announcer && typeof announcer.announce === "function") announcer.announce(sentence, "polite");
    return sentence;
  }

  /**
   * OA-22w: what a press of Fix all would CHANGE, counted the way the sentence after it counts. pairs: pairs with radios still on
   * "Leave it as it is"; kept: pairs the person chose by hand; headings: the empty headings an unticked box would add. Changes nothing.
   */
  function fixPlan(root) {
    const state = root ? states.get(root) : null;
    const plan = { pairs: 0, kept: 0, headings: 0 };
    if (!state) return plan;
    for (const group of state.colour ? state.colour.groups : []) {
      if (!group.radios.length) continue;
      if (chosenHex(group) === null) plan.pairs += group.radios.some((r) => r.hex !== null) ? 1 : 0;
      else if (!group.auto) plan.kept += 1;
    }
    if (state.box && state.box.isConnected && !state.box.checked) plan.headings = state.count;
    return plan;
  }

  /**
   * OA-22w: Fix all for a page that speaks for itself. Does what the button does; { announce: false } leaves the sentence
   * unspoken. Returns the sentence, or "" when the section holds no fix choice.
   */
  function fixAll(root, options) {
    const state = root ? states.get(root) : null;
    return state && state.fixAllRefresh ? pressFixAll(root, state.fixAllRefresh, options) : "";
  }

  /** OA-22t: the "Fix all in Part 1" button, or null when the section holds no fix choice. */
  function buildFixAll(root, state, refresh) {
    if (!hasFixChoice(state)) return null;
    const button = make("button", FIX_ALL_WORDS.BUTTON);
    button.type = "button";
    button.id = `${root.id || "imgdesc-checks"}-fix-all`;
    button.addEventListener("click", () => {
      pressFixAll(root, refresh);
    });
    return button;
  }

  /** One box per pair: legend, Now and After saving, native radio buttons, and (when the fix allows it) the unticked style tick box. */
  function buildColourPair(rootId, colour, pair, index, notify, isDeck) {
    const set = make("fieldset", null, COLOUR_CLASS.PAIR);
    const pieces = plural(pair.runs, "piece of text", "pieces of text");
    set.appendChild(withSwatches(make("legend"), `#${pair.fg}${COLOUR_WORDS.LEGEND_ON}#${pair.bg}: ${pieces}`));
    const group = { pair, radios: [], styleBox: null, after: null, auto: false };

    // OA-21c: three fixed slots in every box, so a small script can line each slot up across a row of boxes. An empty note slot has no text and no role.
    const note = make("div", null, COLOUR_CLASS.NOTE);
    const samples = make("div", null, COLOUR_CLASS.SAMPLES);
    const choices = make("div", null, COLOUR_CLASS.CHOICES);
    set.appendChild(note);
    set.appendChild(samples);
    set.appendChild(choices);
    if (pair.sameColour) note.appendChild(make("div", COLOUR_WORDS.SAME_COLOUR, COLOUR_CLASS.LINE));
    if (isDeck && pair.sizeUnknown) note.appendChild(make("div", COLOUR_WORDS.SIZE_UNKNOWN, COLOUR_CLASS.LINE));
    const sampleText = pair.sample || COLOUR_WORDS.SAMPLE_FALLBACK;
    const now = buildSample(COLOUR_WORDS.NOW, `#${pair.fg}${COLOUR_WORDS.LEGEND_ON}#${pair.bg}, ${ratioWords(pair.ratio)} (needs ${pair.need}${COLOUR_WORDS.TO_ONE})`, sampleText, pair.fg, pair.bg);
    group.after = buildSample(COLOUR_WORDS.AFTER, "", sampleText, pair.fg, pair.bg);
    samples.appendChild(now.box);
    samples.appendChild(group.after.box);

    // OA-21: a pair made only of links has no radio buttons, and Fix all skips it.
    if (isDeck && pair.linksOnly) {
      choices.appendChild(make("div", COLOUR_WORDS.LINKS_ONLY, COLOUR_CLASS.LINE));
      group.after.box.hidden = true;
      colour.groups.push(group);
      return set;
    }
    if (pair.cannotFix || !pair.options.length) {
      choices.appendChild(make("div", isDeck ? COLOUR_WORDS.CANNOT_FIX_DECK : COLOUR_WORDS.CANNOT_FIX, COLOUR_CLASS.LINE));
      group.after.box.hidden = true;
      colour.groups.push(group);
      return set;
    }

    const name = `${rootId}-colour-${index}`;
    const addRadio = (hex, text, checked) => {
      const row = make("p", null, CLASS.FIX);
      const input = document.createElement("input");
      input.type = "radio";
      input.name = name;
      input.id = `${name}-${group.radios.length}`;
      input.checked = checked;
      const label = withSwatches(make("label"), text);
      label.htmlFor = input.id;
      row.appendChild(input);
      row.appendChild(label);
      choices.appendChild(row);
      input.addEventListener("change", () => {
        group.auto = false; // OA-22t: a hand change makes the choice the person's own
        showAfter(group);
        refreshColourSentence(colour);
        notify();
      });
      group.radios.push({ input, hex });
    };
    addRadio(null, COLOUR_WORDS.LEAVE, true);
    pair.options.forEach((option) => addRadio(option.hex, optionLabel(option, pair.bare), false));

    if (pair.style) {
      const row = make("p", null, CLASS.FIX);
      const box = document.createElement("input");
      box.type = "checkbox";
      box.id = `${name}-style`;
      const others = pair.style.others;
      const used = others === 0 ? "no other text uses it" : `${plural(others, "other piece of text uses", "other pieces of text use")} it`;
      const label = make("label", `${COLOUR_WORDS.STYLE_LEAD}${pair.style.name}: ${used}.`);
      label.htmlFor = box.id;
      row.appendChild(box);
      row.appendChild(label);
      choices.appendChild(row);
      box.addEventListener("change", () => {
        refreshColourSentence(colour);
        notify();
      });
      group.styleBox = box;
    }
    if (pair.keptRuns > 0) choices.appendChild(make("div", isDeck ? `${COLOUR_WORDS.LINKS_LEAD}${pair.keptRuns}. ${COLOUR_WORDS.LINK_NOTE}` : `${COLOUR_WORDS.KEPT_LEAD}${pair.keptRuns}.`, COLOUR_CLASS.LINE));
    colour.groups.push(group);
    showAfter(group);
    return set;
  }

  /**
   * OA-21c: lines the rows inside the colour boxes up. Within one row of boxes (boxes whose tops are within 1px), each slot (note,
   * samples, choices) gets a min-height equal to the tallest same slot in that row, so each part of a box starts at the same height as
   * the same part beside it. min-height only, never height or overflow, so text can never be clipped. It resets first (rows can shrink),
   * runs in requestAnimationFrame on a ResizeObserver on the grid and after a change inside a box, and writes a value only when it
   * differs, so it settles. Fails safe: with no ResizeObserver, or on any throw, the boxes keep their natural heights.
   * @returns {{ stop: function(): void, runs: function(): number }}
   */
  function alignColourRows(grid) {
    const SLOTS = [COLOUR_CLASS.NOTE, COLOUR_CLASS.SAMPLES, COLOUR_CLASS.CHOICES];
    const SAME_ROW_PX = 1;
    let runs = 0;
    let frame = 0;
    let observer = null;

    const slotsOf = (cls) => Array.from(grid.querySelectorAll(`:scope > .${COLOUR_CLASS.PAIR} > .${cls}`));

    // OA-21d: the caption over each painted sample, and the painted sample itself, in every box of the grid.
    const captionsOf = () => Array.from(grid.querySelectorAll(`:scope > .${COLOUR_CLASS.PAIR} .${COLOUR_CLASS.SAMPLE} > .${COLOUR_CLASS.LINE}`));
    const paintedOf = () => Array.from(grid.querySelectorAll(`:scope > .${COLOUR_CLASS.PAIR} .${COLOUR_CLASS.SAMPLE} > .${COLOUR_CLASS.TEXT}`));

    function clearAll() {
      for (const cls of SLOTS) for (const el of slotsOf(cls)) if (el.style.minHeight) el.style.minHeight = "";
      for (const el of [...captionsOf(), ...paintedOf()]) if (el.style.minHeight) el.style.minHeight = "";
    }

    /** OA-21d: min-height is a content-box height unless the element is border-box, so a padded and bordered sample needs them taken off. */
    function minHeightFor(el, boxHeight) {
      const css = getComputedStyle(el);
      if (css.boxSizing === "border-box") return boxHeight;
      const extra = ["paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth"].reduce((sum, k) => sum + (parseFloat(css[k]) || 0), 0);
      return Math.max(0, boxHeight - extra);
    }

    /**
     * OA-21d: groups elements that start on one line (tops within 1px, anywhere in the grid) and gives each group of two or more the
     * height of its tallest member. A member alone on its line gets nothing.
     */
    function lineUpByTop(elements) {
      const groups = [];
      for (const el of elements) {
        if (el.getClientRects().length === 0) continue; // not shown (a box with no After sample): nothing to line up
        const top = el.getBoundingClientRect().top;
        const group = groups.find((g) => Math.abs(g.top - top) <= SAME_ROW_PX);
        if (group) group.members.push(el);
        else groups.push({ top, members: [el] });
      }
      const wanted = new Map();
      for (const group of groups) {
        if (group.members.length < 2) continue;
        const tallest = Math.max(...group.members.map((m) => m.getBoundingClientRect().height));
        for (const m of group.members) wanted.set(m, `${Math.round(minHeightFor(m, tallest) * 100) / 100}px`);
      }
      wanted.forEach((value, el) => {
        el.style.minHeight = value;
      });
    }

    /** The slots of the boxes that share a row (tops within 1px), each to the tallest same slot in its row. */
    function lineUpSlots(boxes, classes) {
      const rows = [];
      for (const box of boxes) {
        const top = box.getBoundingClientRect().top;
        const row = rows.find((r) => Math.abs(r.top - top) <= SAME_ROW_PX);
        if (row) row.boxes.push(box);
        else rows.push({ top, boxes: [box] });
      }
      const wanted = new Map();
      for (const row of rows) {
        if (row.boxes.length < 2) continue; // one box in the row (one column): nothing to line up across boxes
        for (const cls of classes) {
          const slots = row.boxes.map((b) => b.querySelector(`:scope > .${cls}`)).filter(Boolean);
          const tallest = Math.max(0, ...slots.map((s) => s.getBoundingClientRect().height));
          if (tallest > 0) for (const s of slots) wanted.set(s, `${Math.round(tallest * 100) / 100}px`);
        }
      }
      for (const [el, value] of wanted) el.style.minHeight = value;
    }

    function align() {
      frame = 0;
      if (!grid.isConnected) return stop();
      runs += 1;
      try {
        clearAll(); // reset first: rows can shrink as well as grow
        const boxes = Array.from(grid.children).filter((b) => b.classList.contains(COLOUR_CLASS.PAIR));
        // In this order, so each step measures the layout the step before it settled.
        lineUpSlots(boxes, [COLOUR_CLASS.NOTE]); // 1: the note slots
        lineUpByTop(captionsOf()); // 2: the Now and After captions (OA-21d)
        lineUpByTop(paintedOf()); // 3: the painted samples (OA-21d)
        lineUpSlots(boxes, [COLOUR_CLASS.SAMPLES, COLOUR_CLASS.CHOICES]); // 4: the samples and choices slots
      } catch (e) {
        logWarn("The colour boxes could not be lined up:", e && e.message);
        try {
          clearAll();
        } catch (e2) {
          logWarn("Clearing the line-up failed:", e2 && e2.message);
        }
      }
    }

    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(align);
    }

    function stop() {
      if (observer) observer.disconnect();
      observer = null;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      grid.removeEventListener("change", schedule);
    }

    if (typeof ResizeObserver !== "function") {
      logWarn("ResizeObserver is missing, so the colour boxes keep their own heights");
      return { stop, runs: () => runs };
    }
    observer = new ResizeObserver(schedule);
    observer.observe(grid);
    grid.addEventListener("change", schedule);
    return { stop, runs: () => runs };
  }

  /**
   * OA-20: the colour-fix block for a Word file's faint text, and (OA-21, `isDeck`) a deck's. Built with textContent; a box per pair in a grid, and one
   * plain sentence. Changing a radio announces nothing (its label speaks); "Fix all in Part 1" announces once, through the
   * shared announcer resolved at call time. No live region is added. (H-220 removed the block's own shortcut button.)
   */
  function buildColourFix(root, state, pairs, notify, isDeck) {
    const rootId = root.id || "imgdesc-checks";
    const colour = { groups: [], sentence: null };
    const block = make("div", null, COLOUR_CLASS.BLOCK);
    const grid = make("div", null, COLOUR_CLASS.GRID);
    pairs.forEach((pair, i) => grid.appendChild(buildColourPair(rootId, colour, pair, i, notify, isDeck)));
    block.appendChild(grid);
    colour.aligner = alignColourRows(grid); // OA-21c
    colour.sentence =make("div", null, COLOUR_CLASS.SENTENCE);
    block.appendChild(colour.sentence);
    refreshColourSentence(colour);

    state.colour = colour;
    return block;
  }

  /**
   * OA-20: the choices the boxes hold now, ready for OfficeFiles.fixes.textColour: one { fg, bg, need, to, style } per pair whose
   * chosen radio is not "Leave it as it is". Empty when the block is not shown.
   */
  function colourChoices(root) {
    const state = states.get(root);
    const colour = state && state.colour;
    if (!colour || !colour.sentence.isConnected) return [];
    return colour.groups
      .filter((g) => chosenHex(g) !== null)
      .map((g) => ({ fg: g.pair.fg, bg: g.pair.bg, need: g.pair.need, to: chosenHex(g), style: !!(g.styleBox && g.styleBox.checked) }));
  }

  /** OA-20: { colours, places } for the boxes now, or zeros when the block is not shown. The same numbers as the sentence. */
  function colourCount(root) {
    const state = states.get(root);
    const colour = state && state.colour;
    return colour && colour.sentence.isConnected ? colourCounts(colour) : { colours: 0, places: 0 };
  }

  /**
   * OA-14b: asks the fix what it would do, before the person is offered it. emptyHeadings opens a fresh copy of the
   * file's original bytes and never changes the package it is given, so this is a question only.
   * @returns {Promise<{ ok: boolean, fixed: number, kept: Array }>}
   */
  async function askTheFix(pkg) {
    try {
      const out = await window.OfficeFiles.fixes.emptyHeadings(pkg);
      if (!out || !Array.isArray(out.fixed)) throw new Error("the fix gave no list of what it would fix");
      return { ok: true, fixed: out.fixed.length, kept: Array.isArray(out.kept) ? out.kept : [] };
    } catch (e) {
      logWarn("The fix could not say what it would do:", e && e.message);
      return { ok: false, fixed: 0, kept: [] };
    }
  }

  // ============================================================================
  // BUILDING THE SECTION
  // ============================================================================

  /**
   * OA-15: one preview item as one plain line. Never an h1 to h6: a real heading would join the page's heading list.
   * @param {{role: string, kind: string, level: number|null, text: string}} item
   */
  function previewLine(item) {
    const lead = ROLE_LEAD[item.role] || "";
    let words;
    if (item.kind === "heading") words = item.text ? `Heading ${item.level}: ${item.text}` : `Heading ${item.level}, empty`;
    else words = item.text || WORDS.EMPTY_PARAGRAPH;
    return make("p", lead + words);
  }

  /**
   * OA-18: the line under a listed empty heading that the fix will keep, in the reason's own words (KEPT_PHRASES, the "one" form).
   * Pure.
   * @param {string} reason a `reason` of OfficeFiles.fixes.emptyHeadings' `kept` list
   */
  function keptPlaceLine(reason) {
    const phrase = KEPT_PHRASES.find((k) => k.reason === reason);
    if (!phrase) logWarn("An unknown reason for keeping an empty heading:", reason);
    return WORDS.KEPT_PLACE_LEAD + (phrase ? phrase.one : WORDS.KEPT_PLACE_OTHER) + WORDS.KEPT_PLACE_END;
  }

  /** OA-18: the number in a "paragraph N" place; the fix and the checks count body paragraphs from 1 the same way. NaN when there is none. */
  const paragraphNumber = (where) => Number(String(where || "").replace(/\D/g, "") || NaN);

  /**
   * OA-15: the list of nearby words, one item per place, each with its three-line preview. Text only.
   * OA-18: `keptBy` (paragraph number -> reason) adds the "The fix leaves this one" line to the places the fix keeps.
   */
  function buildPlaces(places, keptBy) {
    const list = make("ul", null, CLASS.PLACES);
    for (const place of places) {
      const item = make("li", null, CLASS.PLACE);
      const nearLine = NEAR_LINES[place.nearRole] || NEAR_LINES.none;
      item.appendChild(make("p", nearLine(place.near)));
      const preview = Array.isArray(place.preview) ? place.preview : [];
      if (preview.length) {
        const box = make("div", null, CLASS.PREVIEW);
        preview.forEach((p) => box.appendChild(previewLine(p)));
        item.appendChild(box);
      }
      const reason = keptBy ? keptBy.get(paragraphNumber(place.where)) : undefined;
      if (reason !== undefined) item.appendChild(make("p", keptPlaceLine(reason)));
      list.appendChild(item);
    }
    return list;
  }

  /** OA-18: paragraph number -> reason for the headings the fix keeps, or null unless this is the empty-heading problem and the fix answered. */
  function keptByParagraph(problem, kind, asked) {
    if (problem.ruleId !== EMPTY_HEADING_ID || !fixesAvailable(kind) || !asked || !asked.ok) return null;
    const map = new Map();
    for (const item of asked.kept) if (item && Number.isFinite(item.paragraph)) map.set(item.paragraph, item.reason);
    return map;
  }

  /** True when the problem carries a usable `places` list (an older module gives none, and the Where line is used instead). */
  function hasPlaces(problem, where) {
    return (
      PLACE_RULE_IDS.includes(problem.ruleId) &&
      Array.isArray(problem.places) &&
      problem.places.length > 0 &&
      problem.places.length === where.length
    );
  }

  /**
   * OA-16: the "Not judged" sentence for the text-colour check, or "" when nothing was left unjudged. Pure.
   * @param {{cantTell?: number, reasons?: object}|null} contrast the module's `contrast` totals
   */
  function notJudgedLine(contrast) {
    if (!contrast || !(contrast.cantTell > 0)) return "";
    const reasons = contrast.reasons || {};
    const phrases = NOT_JUDGED_REASONS.filter((r) => r.keys.some((k) => reasons[k] > 0)).map((r) => (contrast.cantTell === 1 ? r.one : r.many));
    const pieces = plural(contrast.cantTell, NOT_JUDGED.PIECE_ONE, NOT_JUDGED.PIECE_MANY);
    const because = phrases.length ? NOT_JUDGED.BECAUSE + phrases.join(NOT_JUDGED.JOIN) : "";
    return `${NOT_JUDGED.LEAD}${pieces}${because}${contrast.cantTell === 1 ? NOT_JUDGED.TAIL_ONE : NOT_JUDGED.TAIL}`;
  }

  /** OA-16: one line per colour pair, built with textContent. */
  function colourLine(pair) {
    return withSwatches(make("p"), `Colours: #${pair.fg} on #${pair.bg}, ${pair.ratio.toFixed(2)} to 1 (needs ${pair.need} to 1), ${plural(pair.runs, "piece", "pieces")} of text.`);
  }

  /**
   * OA-44: besides the block, says what this page can do with the problem: `fixable` places it will change on save (0 sends the
   * problem to the group the person fixes in Word or PowerPoint) and `unsure` when that figure is only an upper one.
   */
  function buildProblem(root, state, problem, kind, onFixChange, asked, headings, contrast, colourAsked, onColourChange, planAsked) {
    const block = make("div", null, CLASS.PROBLEM);
    block.setAttribute("data-rule", problem.ruleId);
    const label = typeLabel(problem.ruleId);
    if (label) block.appendChild(label);
    block.appendChild(make("h4", problem.title));
    // OA-44: where the colour boxes are shown they list the pairs, so the "Colours:" lines go and the result line counts the pairs.
    const isContrastProblem = problem.ruleId === CONTRAST_WORD_ID || problem.ruleId === CONTRAST_DECK_ID;
    const boxesShown = isContrastProblem && !!colourAsked && colourAsked.ok && colourAsked.pairs.length > 0;
    const found = boxesShown ? `${problem.found.replace(/\.$/, "")}, in ${plural(colourAsked.pairs.length, "pair", "pairs")} of colours.` : problem.found;
    block.appendChild(make("p", found));
    const where = Array.isArray(problem.where) ? problem.where : [];
    const listed = where.length > 0 && !WHOLE_FILE_IDS.includes(problem.ruleId);
    // OA-44: a list of places folds away, closed, straight after the result line. A "Where:" line stays in view.
    if (listed && hasPlaces(problem, where)) {
      const fold = make("details", null, CLASS.FOLD);
      fold.appendChild(make("summary", foldWords(problem.places.length, problem.count)));
      fold.appendChild(buildPlaces(problem.places, keptByParagraph(problem, kind, asked)));
      block.appendChild(fold);
    }
    if (CONTRAST_IDS.includes(problem.ruleId) && Array.isArray(problem.pairs) && !boxesShown) {
      problem.pairs.slice(0, MAX_PAIRS_SHOWN).forEach((pair) => block.appendChild(colourLine(pair)));
    }
    if (listed && !hasPlaces(problem, where)) block.appendChild(make("p", WORDS.WHERE + where.join(", ")));

    // OA-48: a missing title the page can write is a question here, with no "How to fix" line.
    if (TITLE_IDS.includes(problem.ruleId) && planAsked && planAsked.plan.title) {
      if (!planAsked.plan.title.cannot) {
        block.appendChild(buildTitleQuestion(root, state, planAsked, kind));
        return { block, fixOffered: false, fixable: problem.count, unsure: false };
      }
      block.appendChild(make("p", TITLE_WORDS.CANNOT_SET));
    }
    // OA-49: the same for a missing language; where the page cannot write it, it says why, above "How to fix".
    if (LANGUAGE_IDS.includes(problem.ruleId) && planAsked && planAsked.plan.language) {
      const cannot = planAsked.plan.language.cannot;
      if (!cannot) {
        block.appendChild(buildLanguageQuestion(root, state, planAsked, kind));
        return { block, fixOffered: false, fixable: problem.count, unsure: false };
      }
      block.appendChild(make("p", cannot === NO_STYLES_PART ? LANGUAGE_WORDS.NO_STYLES : LANGUAGE_WORDS.CANNOT_SET));
    }

    if (problem.ruleId === EMPTY_HEADING_ID) {
      if (!fixesAvailable(kind) || !asked) return { block, fixOffered: false, fixable: 0, unsure: false };
      if (!asked.ok) {
        block.appendChild(make("p", WORDS.CANNOT_FIX));
        return { block, fixOffered: false, fixable: 0, unsure: false };
      }
      let fixOffered = false;
      // OA-14b: the box covers what the fix says it will do, not every empty heading the check found.
      if (asked.fixed > 0) {
        const row = make("p", null, CLASS.FIX);
        const box = document.createElement("input");
        box.type = "checkbox";
        box.id = `${root.id || "imgdesc-checks"}-fix-empty-headings`;
        box.checked = true;
        const label = make("label", `${WORDS.FIX_LABEL_LEAD}${plural(asked.fixed, "empty heading", "empty headings")}`);
        label.htmlFor = box.id;
        row.appendChild(box);
        row.appendChild(label);
        block.appendChild(row);
        // OA-15: the fix covers every heading the file has, so the file would be left with none. Shown whatever the box's state.
        if (typeof headings === "number" && asked.fixed === headings) block.appendChild(make("p", WORDS.NO_HEADINGS_AFTER_FIX));
        state.box = box;
        state.count = asked.fixed;
        box.addEventListener("change", () => {
          if (typeof onFixChange === "function") onFixChange(box.checked);
        });
        fixOffered = true;
      }
      const left = keptLine(asked.kept);
      if (left) block.appendChild(make("p", left));
      return { block, fixOffered, fixable: fixOffered ? asked.fixed : 0, unsure: false };
    }

    // OA-20: a Word file's faint text gets the colour-fix block, under the result and above "How to fix" (which still tells how to do it by hand).
    // OA-21: a deck's faint text gets the same block (no style tick box: the plan offers a deck no style), in the same place.
    let fixable = 0;
    let unsure = false;
    if (boxesShown) {
      block.appendChild(buildColourFix(root, state, colourAsked.pairs, onColourChange, kind === KIND.PPTX));
      // OA-44: a box with a radio is a change this page can make; a box with none, or text kept as it is, makes the figure an upper one.
      const groups = state.colour.groups;
      if (groups.some((g) => g.radios.length > 0)) {
        fixable = problem.count;
        unsure = groups.some((g) => g.radios.length === 0 || g.pair.keptRuns > 0);
      }
    }

    const how = HOW_TO_FIX[problem.ruleId];
    if (how) block.appendChild(make("p", WORDS.HOW + how));
    if (CONTRAST_IDS.includes(problem.ruleId)) {
      const unjudged = notJudgedLine(contrast);
      if (unjudged) block.appendChild(make("p", unjudged));
    }
    return { block, fixOffered: false, fixable, unsure };
  }

  /** OA-44: one group of problems: an h3 with its icon, then the problems' blocks. */
  function buildGroup(group, app, blocks) {
    const node = make("div", null, CLASS.GROUP);
    const title = make("h3");
    const icon = iconSpan(group.icon);
    if (icon) title.appendChild(icon);
    title.appendChild(document.createTextNode(group.words(app)));
    node.appendChild(title);
    blocks.forEach((block) => node.appendChild(block));
    return node;
  }

  function buildPassed(passedTitles) {
    const details = make("details", null, CLASS.PASSED);
    // H-220: the list is of checks that found nothing, so the summary says that rather than "Passed".
    details.appendChild(make("summary", `Not found in this file (${passedTitles.length})`));
    const list = document.createElement("ul");
    passedTitles.forEach((title) => list.appendChild(make("li", title)));
    details.appendChild(list);
    return details;
  }

  /** The check list for this kind of file, or null when the module does not publish it. */
  function checksOfKind(kind) {
    const OF = window.OfficeFiles;
    if (!OF || !Array.isArray(OF.CHECKS)) return null;
    return OF.CHECKS.filter((c) => c.format === kind);
  }

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  /**
   * Runs the checks and fills `root`. Everything inside `root` is replaced, the heading included.
   * @param {HTMLElement} root the section to fill
   * @param {object} pkg a package returned by OfficeFiles.open
   * @param {{ kind: string, onFixChange?: function(boolean), heading?: string, fixAll?: boolean }} options heading: the section's h2 text (default "Accessibility checks"); fixAll: true adds the "Fix all in Part 1" button (OA-22t), left out by default
   * @returns {Promise<{ problems: string[], passed: string[], fixOffered: boolean, couldNotRun: boolean }>} what was shown
   */
  async function render(root, pkg, options) {
    const opts = options || {};
    const kind = opts.kind;
    const state = stateFor(root);
    const seq = ++state.seq;
    state.box = null;
    state.count = 0;
    state.phase = PHASE.RUNNING;
    state.fixAllRefresh = null;
    state.problems = 0;
    state.own = [];
    dropColour(state);
    dropQuestions(state);

    const shown ={ problems: [], passed: [], fixOffered: false, couldNotRun: false };
    const headingId = `${root.id || "imgdesc-checks"}-heading`;
    // OA-22s: a page may name the section (the document panel's "Part 1: Fix the document"); with no name it keeps its own words.
    const headingText = typeof opts.heading === "string" && opts.heading.trim() ? opts.heading : WORDS.HEADING;

    empty(root);
    root.hidden = false;
    const heading = make("h2", headingText, CLASS.HEADING);
    heading.id = headingId;
    heading.tabIndex = -1; // OA-22t: Part 1's link in the parts list moves focus here
    root.appendChild(heading);
    root.appendChild(make("p", WORDS.RUNNING));

    const dropRunning = () => {
      while (root.children.length > 1) root.removeChild(root.lastChild);
    };

    let result;
    try {
      const OF = window.OfficeFiles;
      if (!OF || typeof OF.checks !== "function") throw new Error("OfficeFiles.checks is not loaded");
      // OA-15: ask for the nearby words; an older module ignores the option and the Where line is used.
      result = await OF.checks(pkg, { quote: true });
      if (!result || !Array.isArray(result.problems)) throw new Error("the checks returned no list of problems");
    } catch (e) {
      if (state.seq !== seq) return shown;
      logWarn("The checks could not run:", e && e.message);
      dropRunning();
      root.appendChild(make("p", WORDS.COULD_NOT_RUN));
      shown.couldNotRun = true;
      state.phase = PHASE.FAILED;
      return shown;
    }
    // A clear, or a newer render, has happened while the checks ran: this answer belongs to a file no longer shown.
    if (state.seq !== seq) return shown;

    // OA-14b: for a Word file with empty headings, ask the fix what it will do before the section is built.
    let asked = null;
    if (fixesAvailable(kind) && result.problems.some((p) => p.ruleId === EMPTY_HEADING_ID)) {
      asked = await askTheFix(pkg);
      if (state.seq !== seq) return shown;
    }

    // OA-20: for a Word file with faint text, ask the colour fix for its plan (no choices: nothing is written).
    let colourAsked = null;
    if (colourFixAvailable(kind) && result.problems.some((p) => p.ruleId === CONTRAST_WORD_ID || p.ruleId === CONTRAST_DECK_ID)) {
      colourAsked = await askTheColourFix(pkg);
      if (state.seq !== seq) return shown;
    }
    // OA-48, OA-49: for a file with no title or no language, ask whether this page can write one.
    let planAsked = null;
    if (result.problems.some((p) => TITLE_IDS.includes(p.ruleId) || LANGUAGE_IDS.includes(p.ruleId))) {
      const plan = await askThePlan(pkg);
      if (state.seq !== seq) return shown;
      if (plan) planAsked = { plan, pkg, onChange: opts.onAnswerChange };
    }
    // A colour change refreshes the save summary through the callback the controller already gives for the tick box.
    const colourCallback = typeof opts.onColourChange === "function" ? opts.onColourChange : opts.onFixChange;
    const onColourChange = () => {
      if (typeof colourCallback === "function") colourCallback(fixWanted(root));
    };

    try {
      dropRunning();
      const problems = result.problems;
      const summaryLine = make("p", null, CLASS.SUMMARY); // OA-44: filled once the problems are built and what can be fixed is known
      root.appendChild(summaryLine);
      root.appendChild(make("p", SCOPE[kind] || SCOPE[KIND.DOCX]));

      // OA-16: where the text-colour check found nothing but left some text unjudged, say so straight after the scope sentence.
      const contrastRaised = problems.some((p) => CONTRAST_IDS.includes(p.ruleId));
      if (!contrastRaised) {
        const unjudged = notJudgedLine(result.contrast);
        if (unjudged) root.appendChild(make("p", unjudged));
      }

      // OA-44: two groups, by what was built: a problem with a control this page can use, and the rest. Each keeps the checks' order.
      const canFix = [];
      const own = [];
      const tally = { places: 0, problems: problems.length, fixable: 0, unsure: false };
      for (const problem of problems) {
        const built = buildProblem(root, state, problem, kind, opts.onFixChange, asked, result.headings, result.contrast, colourAsked, onColourChange, planAsked);
        (built.fixable > 0 ? canFix : own).push(built.block);
        if (!(built.fixable > 0)) state.own.push(ownEntry(problem));
        tally.places += problem.count;
        tally.fixable += built.fixable;
        tally.unsure = tally.unsure || built.unsure;
        shown.problems.push(problem.ruleId);
        if (built.fixOffered) shown.fixOffered = true;
      }
      summaryLine.textContent = countLine(tally, kind);
      const app = appName(kind);
      const fixGroup = canFix.length ? buildGroup(GROUP.FIX, app, canFix) : null;
      if (fixGroup) root.appendChild(fixGroup);
      if (own.length) root.appendChild(buildGroup(GROUP.OWN, app, own));

      // OA-22t: only a page that asks for it (the document panel) gets the button, and only when there is a choice to set.
      if (opts.fixAll === true) {
        const refreshAll = (boxChanged) => {
          if (boxChanged && typeof opts.onFixChange === "function") opts.onFixChange(true);
          onColourChange();
        };
        const fixAllButton = buildFixAll(root, state, refreshAll);
        // OA-44: straight under the "This page can fix" heading.
        if (fixAllButton && fixGroup) fixGroup.insertBefore(fixAllButton, fixGroup.firstChild.nextSibling);
        // OA-48: under the button, only when it is there, what it leaves for the person.
        if (fixAllButton && fixGroup && questionCounts(state).total > 0) {
          state.questionLine = make("p", null, TITLE_CLASS.COUNT);
          fixGroup.insertBefore(state.questionLine, fixAllButton.nextSibling);
          refreshQuestionLine(state);
        }
        state.fixAllRefresh = fixAllButton ? refreshAll : null;
      }

      const raised = new Set(problems.map((p) => p.ruleId));
      const ofKind = checksOfKind(kind);
      if (ofKind) {
        // OA-16: the text-colour check is passed only when every run was judged and none failed; a "not judged" run is not a pass.
        const judgedAll = !!result.contrast && result.contrast.failed === 0 && result.contrast.cantTell === 0;
        const passed = ofKind.filter((c) => !raised.has(c.id) && (!CONTRAST_IDS.includes(c.id) || judgedAll));
        shown.passed = passed.map((c) => c.id);
        root.appendChild(buildPassed(passed.map((c) => c.title)));
      }
      state.problems = problems.length;
      state.phase = PHASE.DONE;
      logInfo("Checks shown:", shown);
    } catch (e) {
      logWarn("The checks could not be shown:", e && e.message);
      state.phase = PHASE.FAILED;
      state.box = null;
      state.count = 0;
      dropColour(state);
      dropQuestions(state);
      empty(root);
      root.appendChild(make("h2", headingText, CLASS.HEADING));
      root.appendChild(make("p", WORDS.COULD_NOT_RUN));
      return { problems: [], passed: [], fixOffered: false, couldNotRun: true };
    }
    return shown;
  }

  /** True when the tick box is shown and ticked. */
  function fixWanted(root) {
    const state = states.get(root);
    return !!(state && state.box && state.box.isConnected && state.box.checked);
  }

  /** How many empty headings the ticked box covers; 0 when it is not shown or not ticked. */
  function fixCount(root) {
    return fixWanted(root) ? states.get(root).count : 0;
  }

  /**
   * OA-22w: how far Part 1 has got, in numbers, for the bar (which never reads the panel's markup).
   * A "fix" is one colour pair with radio buttons, or the empty-heading tick box; "chosen" is a pair no longer on
   * "Leave it as it is", or the box ticked. phase is null before any render, then "running", "done" or "failed".
   */
  function summary(root) {
    const state = root ? states.get(root) : null;
    if (!state || !state.phase) return { phase: null, problems: 0, fixes: 0, chosen: 0 };
    let fixes = 0;
    let chosen = 0;
    for (const group of state.colour ? state.colour.groups : []) {
      if (!group.radios.length) continue;
      fixes += 1;
      if (chosenHex(group) !== null) chosen += 1;
    }
    if (state.box && state.box.isConnected) {
      fixes += 1;
      if (state.box.checked) chosen += 1;
    }
    // OA-48: a title question is one more fix, chosen once it has an accepted answer.
    const questions = questionCounts(state);
    fixes += questions.total;
    chosen += questions.answered;
    return { phase: state.phase, problems: state.problems, fixes, chosen };
  }

  /** OA-48: the accepted title, or "" (not asked, not answered, or refused). The save writes it; this file writes nothing. */
  function titleAnswer(root) {
    const state = root ? states.get(root) : null;
    return state && state.phase === PHASE.DONE && state.title ? state.title.accepted : "";
  }

  /** OA-49: the chosen language's code, or "" (not asked, or nothing chosen). The save writes it; this file writes nothing. */
  function languageAnswer(root) {
    const state = root ? states.get(root) : null;
    return state && state.phase === PHASE.DONE && state.language ? state.language.accepted : "";
  }

  /** OA-47: a problem this page cannot fix, as the save list and the copied text give it: the panel's own name and places. */
  function ownEntry(problem) {
    const where = Array.isArray(problem.where) ? problem.where : [];
    let places = [];
    if (where.length && !WHOLE_FILE_IDS.includes(problem.ruleId)) {
      places = hasPlaces(problem, where)
        ? problem.places.map((place) => (NEAR_LINES[place.nearRole] || NEAR_LINES.none)(place.near))
        : where.slice();
      if (problem.count > places.length) places.push(`and ${problem.count - places.length} more`);
    }
    // OA-48: the check's id (for its type's icon), and whether it is about the whole file, which has no count of places.
    return { ruleId: problem.ruleId, whole: WHOLE_FILE_IDS.includes(problem.ruleId), title: problem.title, count: problem.count, places };
  }

  /**
   * OA-47: the problems shown under the "you fix" group, read only. Empty before a finished render and after a clear.
   * @returns {Array<{ title: string, count: number, places: string[] }>}
   */
  function ownProblems(root) {
    const state = root ? states.get(root) : null;
    if (!state || state.phase !== PHASE.DONE) return [];
    return (state.own || []).map((entry) => ({ ...entry, places: entry.places.slice() }));
  }

  /** Empties and hides the section, and drops any render still waiting on its checks. */
  function clear(root) {
    if (!root) return;
    const state = stateFor(root);
    state.seq += 1;
    state.box = null;
    state.count = 0;
    state.phase = null;
    state.problems = 0;
    state.own = [];
    state.fixAllRefresh = null;
    dropColour(state);
    dropQuestions(state);
    empty(root);
    root.hidden = true;
  }

  if (window.ImageDescriberChecksPanel) {
    logWarn("ImageDescriberChecksPanel is already published; keeping the first one");
  } else {
    /** OA-21c: how many times the colour boxes' line-up has run for this root (for the proof that it settles); 0 when none. */
    const colourAlignRuns = (root) => {
      const state = states.get(root);
      return state && state.colour && state.colour.aligner ? state.colour.aligner.runs() : 0;
    };
    window.ImageDescriberChecksPanel = Object.freeze({ render, fixWanted, fixCount, clear, keptLine, notJudgedLine, colourChoices, colourCount, colourSentence, colourAlignRuns, fixAllSentence, summary, fixPlan, fixAll, ownProblems, titleAnswer, languageAnswer, languageName, afterLeaving, types: TYPES });
    logDebug("Checks panel loaded");
  }
})();
