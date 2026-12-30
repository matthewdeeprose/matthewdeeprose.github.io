/**
 * @fileoverview MathPix Page Check trial (TB-1, 8 December 2026; TB-2, 9 December 2026): stamps a "Check this
 *   page" tab and panel into the Resume tab strip, while the trial or "Show on page" is on, and (TB-2) draws one
 *   page of the handwritten original in the panel with every MathPix box outlined, with Previous page and Next page.
 * @module MathPixPageCheck
 *
 * The trial lives in this folder. With both switches off (MATHPIX_CONFIG.MMD_PREVIEW.isShowOnPageOn() is false)
 * stamp() adds nothing to the document. The trial is off by default; "Show on page" is on by default since LT-10,
 * so the simple tab (LT-7, below) is what a person gets. The tab and the panel are held in <template> elements in
 * tools.html, so with both switches off no query in the page can find them.
 *
 * Who calls stamp(): the session restorer's registerPageCheckTab() (session-restorer-init.js), which
 * switchTab calls first, so the restorer finds the tab and wires it like every other Resume tab. stamp() is
 * idempotent.
 *
 * TB-2: nothing is drawn until the panel is shown (a MutationObserver on the panel's hidden attribute, put
 * there by stamp()), so a restore costs nothing extra. The page comes from the restored session's
 * confidenceData ({ linesData, pdfBlob }), drawn with pdf.js into this panel's own canvas. This never reuses
 * PDFConfidenceVisualiser (fixed ids, its own live region). A box is a positioned outline in percentages of
 * the page, so it follows the picture at any width.
 *
 * LT-7 (23 December 2026): with "Show on page" on and the trial off, the SAME tab and panel are stamped as the
 *   simple "Original page" tab: the picture questions, the picture list and the type box are taken out before
 *   insertion (not hidden), only the lines a caller asked to see are outlined, and the introduction says how to
 *   get a line shown. The panel's data-page-check-mode ("trial" or "simple") makes a switch changed in the same
 *   page restamp. With the trial on, everything is as it was, whatever the other switch says.
 *
 * TB-3 (9 December 2026): under the page, a list of the pictures MathPix cut out on that page (PP-4's
 * definition of a picture). Choosing one outlines its box with a thicker outline and the word "Selected", cuts
 * its handwriting out of the page drawing and shows it beside what the typed text holds for it (the link's alt
 * text and the line the link is on). The picture is tied to its link by the crop numbers in the link's original
 * address (within 12 pixels), reached through the image registry and the restorer's filename map where the text
 * holds a blob: or images/ address. Never by nearby words. Everything is read: the registry (fresh clones, never
 * kept), the editor text and the session's confidenceData are never written. Nothing is listed or tied until the
 * tab is shown.
 *
 * TB-4 (9 December 2026): in the detail area the person says what the chosen picture is (a native fieldset of four
 * radio buttons and a "Clear my answer" button). The answer is kept at once, shown at the end of the picture's
 * button name, and keyed by the page number and the picture's box from linesData (not the blob: address, which
 * does not survive a reload). It changes no text and no registry. The picks are held here and saved in the session
 * ZIP as metadata/page-checks.json (written by the total downloader only when there is a pick; read back by the
 * session restorer). With the switch off the file is kept as raw text and written back unchanged. The picks are
 * not kept in the browser's own storage.
 *
 * TB-5 (9 December 2026): for a picture marked "Maths: type it out", a labelled box and Accept / Cancel. Nothing
 *   changes before Accept. Accept calls the restorer's insertAfterImage (one undo step, the editor's existing save
 *   path), which puts the typed text after the picture's block and keeps the picture and its link. The one voice is
 *   a notifySuccess toast.
 *
 * @accessibility Nothing is spoken, except (TB-5) the one success toast after Accept. No announce(), no live region, no toast. The tab's own name and
 *   selected state are what a screen reader reads, as for every other Resume tab. A page change is not
 *   announced: the picture's text alternative and the visible "Page N of M" change. Choosing a picture moves
 *   focus once to the detail area's heading (tabindex -1), which names the picture; "Back to the list" returns
 *   focus to that picture's button. The buttons carry aria-pressed, one at a time.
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
      console.error(`[PageCheck] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[PageCheck] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[PageCheck] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[PageCheck] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const IDS = Object.freeze({
    TAB_TEMPLATE: "page-check-tab-template",
    PANEL_TEMPLATE: "page-check-panel-template",
    TAB: "resume-tab-page-check",
    PANEL: "resume-panel-page-check",
    AFTER_TAB: "resume-tab-ai",
    AFTER_PANEL: "resume-panel-ai",
    MESSAGE: "resume-page-check-message",
    VIEWER: "resume-page-check-viewer",
    PREV: "resume-page-check-prev",
    NEXT: "resume-page-check-next",
    PAGE_LABEL: "resume-page-check-page-label",
    STAGE: "resume-page-check-stage",
    CANVAS: "resume-page-check-canvas",
    BOXES: "resume-page-check-boxes",
    // TB-3: the list of pictures and the detail area
    PICTURES_HOLDER: "resume-page-check-pictures-holder",
    NO_PICTURES: "resume-page-check-no-pictures",
    LIST: "resume-page-check-list",
    DETAIL: "resume-page-check-detail",
    DETAIL_HEADING: "resume-page-check-detail-heading",
    DETAIL_CANVAS: "resume-page-check-detail-canvas",
    DETAIL_ALT: "resume-page-check-detail-alt",
    DETAIL_SOURCE: "resume-page-check-detail-source",
    DETAIL_SOURCE_ROW: "resume-page-check-detail-source-row",
    BACK: "resume-page-check-back",
    // TB-4: the picks
    PICK_GROUP: "resume-page-check-pick-group",
    PICK_LEGEND: "resume-page-check-pick-legend",
    PICK_CLEAR: "resume-page-check-pick-clear",
    // TB-5: typing a picture's maths out
    TYPE_BOX: "resume-page-check-type-box",
    TYPE_TEXT: "resume-page-check-type-text",
    TYPE_REASON: "resume-page-check-type-reason",
    TYPE_ACCEPT: "resume-page-check-type-accept",
    TYPE_CANCEL: "resume-page-check-type-cancel",
    // TB-6: what Accept added after the chosen picture
    ADDED: "resume-page-check-added",
    ADDED_LIST: "resume-page-check-added-list",
    EDITOR: "resume-mmd-editor-textarea",
    // LT-3a: showing a tie's lines
    SHOW_HEADING: "resume-page-check-show-heading",
    SHOW_BACK: "resume-page-check-show-back",
    // LT-7: what the simple tab renames or takes out
    HEADING: "resume-page-check-heading",
    INTRO: "resume-page-check-intro",
    MAIN: "resume-page-check-main",
    PICTURES_HEADING: "resume-page-check-pictures-heading",
  });

  // LT-7: which tab was stamped, kept on the panel.
  const MODES = Object.freeze({ TRIAL: "trial", SIMPLE: "simple" });
  const SIMPLE_MAIN_CLASS = "page-check-main--simple";
  const SIMPLE_REMOVED = Object.freeze([IDS.DETAIL, IDS.PICTURES_HEADING, IDS.NO_PICTURES, IDS.PICTURES_HOLDER]);
  // LT-7: the simple tab's own words.
  const SIMPLE_TEXT = Object.freeze({
    NAME: "Original page",
    INTRO_START: "See the page your text came from.",
    INTRO_HOW: "Choose Show on page on a note, or Show this line on page in the editor, and the matching lines are outlined here.",
    INTRO_NO_TIES: "This text has no links to the page yet. They are made when you correct it with AI.",
  });

  // TB-4: the four answers, the words each adds to a picture button's name, and where they are saved.
  const PICK_VALUES = Object.freeze({
    DRAWING: "drawing",
    MATHS: "maths",
    DRAWING_WORKING: "drawing-working",
    SIDE_WORKING: "side-working",
  });
  const PICK_ENDINGS = Object.freeze({
    [PICK_VALUES.DRAWING]: "a drawing",
    [PICK_VALUES.MATHS]: "maths to type out",
    [PICK_VALUES.DRAWING_WORKING]: "a drawing with working inside",
    [PICK_VALUES.SIDE_WORKING]: "side working, to leave out",
  });
  // TB-6: the two picks that get the typing box, and the box's label for each.
  const TYPE_LABELS = Object.freeze({
    [PICK_VALUES.MATHS]: "Type the maths for this picture",
    [PICK_VALUES.DRAWING_WORKING]: "Type the working inside this picture",
  });
  const TYPE_TOASTS = Object.freeze({
    [PICK_VALUES.MATHS]: "Typed maths",
    [PICK_VALUES.DRAWING_WORKING]: "Typed working",
  });
  const PICK_RADIO_NAME = "resume-page-check-pick";
  const SAVED_PATH = "metadata/page-checks.json";
  const SAVED_FORMAT = 1;
  const UNNAMED_PICTURE = "(picture)";
  const UNNAMED_PICTURE_BARE = "picture"; // TB-6: the same stand-in where the address already sits inside brackets

  const BOX_CLASS = "page-check-box";
  const BOX_SELECTED_CLASS = "page-check-box--selected";
  const BOX_LABEL_CLASS = "page-check-box-label";
  const BOX_SHOWN_CLASS = "page-check-box-shown"; // LT-3a: a box that is one of the shown tie's lines
  const SHOWN_LABEL_CLASS = "page-check-shown-label";
  const LABEL_GAP_REM = 0.25; // LT-14: between the label and the outline round the shown lines
  // LT-13b: the outline is drawn OUTSIDE the shown lines, so it never covers them: 0.3rem of ring and a 0.2rem halo.
  const RING_CLASS = "page-check-ring";
  const RING_ID = "resume-page-check-ring";
  const RING_REACH_REM = 0.5;
  const FIX_CANVAS_PX = 2400; // LT-13b: the page is drawn this wide while a line is fixed, so its cut-out is sharp
  const PICTURE_BUTTON_CLASS = "page-check-picture-button";
  const PICTURE_NOTE_CLASS = "page-check-picture-note";
  const ADDED_ITEM_CLASS = "page-check-added-item";
  const NEAR = 12; // pixels a crop may differ from the line's box and still be that box (PP-4)
  const NAME_MAX_CHARS = 60; // longest alt text kept in a button's name, cut at a word
  const MAX_CANVAS_PX = 1600; // widest canvas drawn, in device pixels
  const FALLBACK_CSS_WIDTH = 320; // used only when the stage has no layout width yet
  const FALLBACK_PDFJS_URL =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
  const FALLBACK_PDFJS_WORKER_URL =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  const PDFJS_LOAD_TIMEOUT_MS = 10000;

  const TEXT = Object.freeze({
    NO_PAGE: "There is no page picture for this session, so there is nothing to show here.",
    NOT_LOADED: "The page picture could not be loaded.",
    NO_PICTURES: "No pictures on this page.",
    NOT_FOUND: "Not found in the typed text",
    NO_DESCRIPTION: "no description",
    SELECTED: "Selected",
    // TB-5
    EMPTY_BOX: "Type the maths in the box first. Accept adds nothing while the box is empty.",
    NO_LINK_FOR_TYPING: "This picture was not found in the typed text, so there is nowhere to add the maths after it.",
    NOT_ADDED: "The maths could not be added after this picture. The typed text is unchanged.",
    // TB-6
    ALREADY_ADDED: "This maths is already added after this picture.",
    // LT-3a: showing a tie's lines on the page
    LABEL_ONE: "Matching line",
    LABEL_MANY: "Matching lines",
    SHOW_NO_SWITCH: "The page check is not switched on.",
    SHOW_NO_DATA: "There is no page picture data for this session.",
    SHOW_NO_IDS: "No line was given to show.",
    SHOW_NOT_FOUND: "None of those lines is on a page.",
  });
  const ACCEPT_PROBE = "\u0000page-check-probe\u0000"; // stands in for typed text when asking the restorer where a block ends

  let loggedEffectiveValue = false;

  function configSays(name) {
    const cfg = window.MATHPIX_CONFIG && window.MATHPIX_CONFIG.MMD_PREVIEW;
    return !!cfg && typeof cfg[name] === "function" && cfg[name]() === true;
  }

  /** LT-7: is the tab wanted at all (Show on page or the trial)? */
  const isOn = () => configSays("isShowOnPageOn");
  /** Are the trial's picture questions wanted? */
  const isTrialOn = () => configSays("isPageCheckTrialOn");

  /** LT-7: is the tab now in the page the simple one? */
  const isSimple = () => document.getElementById(IDS.PANEL)?.dataset.pageCheckMode === MODES.SIMPLE;

  /** LT-7: the simple tab's introduction, true to the open session. Plain text, not a live region. */
  function updateSimpleIntro() {
    if (!isSimple()) return;
    const intro = document.getElementById(IDS.INTRO);
    if (!intro) return;
    const linked = window.MathPixShowOnPage?.hasTies?.() === true;
    const text = `${SIMPLE_TEXT.INTRO_START} ${linked ? SIMPLE_TEXT.INTRO_HOW : SIMPLE_TEXT.INTRO_NO_TIES}`;
    if (intro.textContent !== text) intro.textContent = text;
  }

  /** LT-10: with no page picture the simple tab leaves its introduction out: it tells how to see a page there is none of.
   * LT-16b: and while a line is shown, the person has arrived, so the words go too (the Review notes button stays). */
  function setSimpleIntroHidden(noPage) {
    if (!isSimple()) return;
    state.noPage = noPage;
    const intro = document.getElementById(IDS.INTRO);
    if (intro) intro.hidden = noPage || Boolean(state.shown);
  }

  /** LT-16b: the view's heading at the top of the window, at once. */
  function headingToTop() {
    byId(IDS.SHOW_HEADING)?.scrollIntoView({ block: "start", behavior: "instant" });
  }

  /** The trial view's heading: where focus() itself would put it (the middle, only when out of view), but at once. */
  function headingIntoView() {
    const heading = byId(IDS.SHOW_HEADING);
    if (!heading) return;
    const { top, bottom } = heading.getBoundingClientRect();
    if (top < 0 || bottom > window.innerHeight) heading.scrollIntoView({ block: "center", behavior: "instant" });
  }

  /*
   * LT-21: drawing takes time, and the page moves the window again when it ends. It does that only for a person who
   * has done nothing: no wheel, touch, press or key, the window still where the page last put it, and focus still
   * where it was. The last two catch a dragged scroll bar and a screen reader, which send no event; the events catch
   * a push against the end of a short page, which moves nothing. It cannot see reading that sends no event and moves
   * neither. A resize or zoom that moves the window counts as the person's.
   */
  const INPUT_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"];
  const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta"]); // alone, they stop speech and move nothing
  const LISTEN = { capture: true, passive: true };

  const leftAt = () => ({ y: window.scrollY, focus: document.activeElement });

  function watchReader(shown) {
    shown.onInput = (event) => {
      if (!MODIFIER_KEYS.has(event.key)) shown.acted = true;
    };
    for (const type of INPUT_EVENTS) window.addEventListener(type, shown.onInput, LISTEN);
  }

  function unwatchReader(shown) {
    if (!shown?.onInput) return;
    for (const type of INPUT_EVENTS) window.removeEventListener(type, shown.onInput, LISTEN);
    shown.onInput = null;
  }

  const readerMoved = (shown) =>
    shown.acted || (!!shown.left && (Math.abs(window.scrollY - shown.left.y) > 1 || document.activeElement !== shown.left.focus));

  /** LT-7: make the cloned trial templates into the simple tab: rename it and take the picture questions out. */
  function simplify(tabFragment, panelFragment) {
    const tab = tabFragment.querySelector(`#${IDS.TAB}`);
    if (tab) tab.textContent = SIMPLE_TEXT.NAME;
    const panel = panelFragment.querySelector(`#${IDS.PANEL}`);
    const heading = panelFragment.querySelector(`#${IDS.HEADING}`);
    if (heading) heading.textContent = SIMPLE_TEXT.NAME;
    for (const id of SIMPLE_REMOVED) panelFragment.querySelector(`#${id}`)?.remove();
    panelFragment.querySelector(`#${IDS.MAIN}`)?.classList.add(SIMPLE_MAIN_CLASS);
    if (panel) panel.dataset.pageCheckMode = MODES.SIMPLE;
  }

  /**
   * Put the tab after the AI tab and the panel after the AI panel, once. Does nothing when both switches
   * are off, when either template or either anchor is missing, or when the wanted tab is already stamped.
   * A tab stamped for the other mode (trial or simple) is taken out first, so there are never two.
   * @returns {boolean} true when the tab and the panel are in the page after the call
   */
  function stamp() {
    const on = isOn();
    if (!loggedEffectiveValue) {
      loggedEffectiveValue = true;
      logInfo("Page check tab is", on ? "on" : "off");
    }
    if (!on) return false;

    const mode = isTrialOn() ? MODES.TRIAL : MODES.SIMPLE;
    const panelNow = document.getElementById(IDS.PANEL);
    if (panelNow && (panelNow.dataset.pageCheckMode || MODES.TRIAL) !== mode) unstamp();
    if (document.getElementById(IDS.TAB) && document.getElementById(IDS.PANEL)) {
      window.MathPixReviewNotes?.sync?.(); // LT-13c: the page data can arrive after the notes
      return true;
    }

    const tabTemplate = document.getElementById(IDS.TAB_TEMPLATE);
    const panelTemplate = document.getElementById(IDS.PANEL_TEMPLATE);
    const afterTab = document.getElementById(IDS.AFTER_TAB);
    const afterPanel = document.getElementById(IDS.AFTER_PANEL);
    if (!tabTemplate || !panelTemplate || !afterTab || !afterPanel) {
      logWarn("Page check templates or anchors missing; nothing stamped");
      return false;
    }

    const tabFragment = tabTemplate.content.cloneNode(true);
    const panelFragment = panelTemplate.content.cloneNode(true);
    if (mode === MODES.SIMPLE) simplify(tabFragment, panelFragment);
    if (!document.getElementById(IDS.TAB)) {
      afterTab.after(tabFragment);
    }
    if (!document.getElementById(IDS.PANEL)) {
      afterPanel.after(panelFragment);
    }
    updateSimpleIntro();
    wirePanel();
    window.MathPixReviewNotes?.sync?.();
    logDebug("Page check tab and panel stamped");
    return true;
  }

  /**
   * Take the stamped tab and panel out again (used by tests and by a switch-off in the same page).
   */
  function unstamp() {
    unwirePanel();
    document.getElementById(IDS.TAB)?.remove();
    document.getElementById(IDS.PANEL)?.remove();
  }

  // ============================================================================
  // TB-2: THE PAGE AND ITS BOXES
  // ============================================================================

  const state = {
    source: null, // the confidenceData object the current page state belongs to
    page: 1,
    numPages: 0,
    pdfDoc: null,
    docPromise: null,
    seq: 0, // a later render supersedes an earlier one
    observer: null,
    renderPromise: Promise.resolve(),
    // TB-3
    pictures: [], // the pictures on the drawn page: { line, box, number, total }
    boxFor: new Map(), // a line object -> the box element drawn for it
    choice: null, // { number, page } while a picture is chosen
    // LT-3a: a tie's lines being shown: { ids: Set, count, pages: number[], onBack, scrollPending }. Survives page turns.
    shown: null,
    labelObserver: null, // LT-14: puts the shown label right again when the page or the label changes size
    noPage: false, // LT-16b: what setSimpleIntroHidden was last told, so the introduction comes back as it was
  };

  // TB-4: the answers. Held here, never in browser storage; saved only in the session ZIP.
  let picks = new Map(); // key (page|x,y,w,h) -> { page, box: {x,y,w,h}, pick }
  let picksOwner = null; // the restored session the picks and the carried text belong to
  let carriedRaw = null; // the picks file as the ZIP held it, kept to be written back unchanged
  let accepted = new Map(); // TB-6: picture key -> the texts Accept added, in order. Only candidates: the editor's text decides what is shown

  const byId = (id) => document.getElementById(id);

  function getConfidenceData() {
    const rr = window.getMathPixSessionRestorer?.();
    return rr?.restoredSession?.confidenceData || null;
  }

  /** The box for one line: its region, or the bounds of its contour; null when it has neither. */
  function lineToBox(line) {
    const r = line && line.region;
    if (r && [r.top_left_x, r.top_left_y, r.width, r.height].every(Number.isFinite)) {
      return { x: r.top_left_x, y: r.top_left_y, w: r.width, h: r.height };
    }
    const cnt = line && line.cnt;
    if (Array.isArray(cnt) && cnt.length >= 3 && cnt.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))) {
      const xs = cnt.map((p) => p[0]);
      const ys = cnt.map((p) => p[1]);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    }
    return null;
  }

  function pageDataFor(data, n) {
    const pages = data && data.linesData && data.linesData.pages;
    if (!Array.isArray(pages)) return null;
    return pages.find((p) => p && p.page === n) || pages[n - 1] || null;
  }

  function getPdfLib() {
    return window.pdfjsLib || null;
  }

  /** Make pdf.js available: the global when it is there, otherwise the same CDN build the visualiser loads. */
  function ensurePdfLib() {
    if (getPdfLib()) return Promise.resolve(getPdfLib());
    const cfg = (window.PDF_VISUALISER_CONFIG && window.PDF_VISUALISER_CONFIG.PDFJS) || {};
    const libUrl = cfg.LIB_URL || FALLBACK_PDFJS_URL;
    const workerUrl = cfg.WORKER_URL || FALLBACK_PDFJS_WORKER_URL;
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const timer = setTimeout(() => reject(new Error("pdf.js load timed out")), cfg.LOAD_TIMEOUT || PDFJS_LOAD_TIMEOUT_MS);
      script.src = libUrl;
      script.onload = () => {
        clearTimeout(timer);
        const lib = getPdfLib();
        if (!lib) return reject(new Error("pdf.js not available after load"));
        if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = workerUrl;
        resolve(lib);
      };
      script.onerror = () => {
        clearTimeout(timer);
        reject(new Error("pdf.js failed to load"));
      };
      document.head.appendChild(script);
    });
  }

  function resetFor(data) {
    clearShown();
    state.source = data;
    state.pictures = [];
    state.boxFor = new Map();
    state.choice = null;
    state.page = 1;
    state.numPages = 0;
    state.docPromise = null;
    const old = state.pdfDoc;
    state.pdfDoc = null;
    try {
      old?.destroy?.();
    } catch (e) {
      logDebug("pdf document destroy threw", e);
    }
  }

  function loadDocument(data) {
    if (!state.docPromise) {
      state.docPromise = (async () => {
        const lib = await ensurePdfLib();
        const buffer = await data.pdfBlob.arrayBuffer();
        const doc = await lib.getDocument({ data: buffer }).promise;
        state.pdfDoc = doc;
        state.numPages = doc.numPages;
        return doc;
      })();
    }
    return state.docPromise;
  }

  function showMessage(text) {
    const message = byId(IDS.MESSAGE);
    const viewer = byId(IDS.VIEWER);
    if (!message || !viewer) return;
    message.textContent = text;
    message.hidden = false;
    viewer.hidden = true;
  }

  function showViewer() {
    const message = byId(IDS.MESSAGE);
    const viewer = byId(IDS.VIEWER);
    if (!message || !viewer) return;
    message.hidden = true;
    message.textContent = "";
    viewer.hidden = false;
  }

  /** Page label and the two buttons. aria-disabled, never disabled, so focus is never dropped to <body>. */
  function updateNav() {
    const label = byId(IDS.PAGE_LABEL);
    const prev = byId(IDS.PREV);
    const next = byId(IDS.NEXT);
    if (!label || !prev || !next) return;
    label.textContent = `Page ${state.page} of ${state.numPages}`;
    prev.setAttribute("aria-disabled", state.page <= 1 ? "true" : "false");
    next.setAttribute("aria-disabled", state.page >= state.numPages ? "true" : "false");
  }

  function drawBoxes(pageData) {
    const holder = byId(IDS.BOXES);
    if (!holder) return 0;
    holder.replaceChildren();
    state.boxFor = new Map();
    if (!pageData || !pageData.page_width || !pageData.page_height) return 0;
    const lines = Array.isArray(pageData.lines) ? pageData.lines : [];
    const frag = document.createDocumentFragment();
    let count = 0;
    let labelled = false; // LT-3a: one label, on the first shown box of this page
    const shownOnly = isSimple(); // LT-7: MathPix's own boxes belong to the trial's questions
    for (const line of lines) {
      const b = lineToBox(line);
      if (!b) continue;
      if (shownOnly && !(state.shown && line && state.shown.ids.has(line.id))) continue;
      const el = document.createElement("div");
      el.className = BOX_CLASS;
      if (state.shown && line && state.shown.ids.has(line.id)) {
        el.classList.add(BOX_SHOWN_CLASS);
        if (!labelled) {
          labelled = true;
          const tag = document.createElement("span");
          tag.className = SHOWN_LABEL_CLASS;
          tag.textContent = shownLabelText(state.shown.count);
          el.appendChild(tag);
        }
      }
      el.style.left = `${(b.x / pageData.page_width) * 100}%`;
      el.style.top = `${(b.y / pageData.page_height) * 100}%`;
      el.style.width = `${(b.w / pageData.page_width) * 100}%`;
      el.style.height = `${(b.h / pageData.page_height) * 100}%`;
      frag.appendChild(el);
      state.boxFor.set(line, el);
      count += 1;
    }
    holder.appendChild(frag);
    return count;
  }

  /** LT-13b: the bounds, in page units, of the shown lines on this page; null when it holds none. */
  function shownBoxes(pageData) {
    if (!state.shown || !pageData) return [];
    return (Array.isArray(pageData.lines) ? pageData.lines : [])
      .filter((line) => line && state.shown.ids.has(line.id))
      .map(lineToBox)
      .filter(Boolean);
  }

  const removeRing = () => byId(RING_ID)?.remove();

  /** LT-13b: one ring round the shown lines of the drawn page, outside them all. */
  function drawRing(pageData) {
    removeRing();
    const stage = byId(IDS.STAGE);
    const boxes = shownBoxes(pageData);
    if (!stage || !boxes.length || !pageData.page_width || !pageData.page_height) return;
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    const ring = document.createElement("div");
    ring.id = RING_ID;
    ring.className = RING_CLASS;
    ring.style.left = `${(x / pageData.page_width) * 100}%`;
    ring.style.top = `${(y / pageData.page_height) * 100}%`;
    ring.style.width = `${((Math.max(...boxes.map((b) => b.x + b.w)) - x) / pageData.page_width) * 100}%`;
    ring.style.height = `${((Math.max(...boxes.map((b) => b.y + b.h)) - y) / pageData.page_height) * 100}%`;
    stage.appendChild(ring);
  }

  /** LT-13b: hand the drawn page to the fix view, for its cut-out. Does nothing when that view is not open. */
  function drawFixCut(canvas, pageData) {
    const fix = window.MathPixLineFix;
    if (!fix?.isOpen?.() || !pageData) return;
    fix.drawCut({
      canvas,
      pageWidth: pageData.page_width,
      pageHeight: pageData.page_height,
      boxes: shownBoxes(pageData),
      lineHeights: (Array.isArray(pageData.lines) ? pageData.lines : []).map(lineToBox).filter(Boolean).map((b) => b.h),
      page: state.page,
      pages: state.numPages,
    });
  }

  function figureName(count) {
    if (isSimple()) {
      const outlined = count ? `, with ${count} matching ${count === 1 ? "line" : "lines"} outlined` : "";
      return `Page ${state.page} of ${state.numPages} of the original${outlined}`;
    }
    return `Page ${state.page} of ${state.numPages} of the handwritten original, with ${count} MathPix ${count === 1 ? "box" : "boxes"} outlined`;
  }

  async function renderCurrent(token) {
    const data = state.source;
    setSimpleIntroHidden(!data || !data.pdfBlob);
    if (!data || !data.pdfBlob) {
      showMessage(TEXT.NO_PAGE);
      return;
    }
    let doc;
    try {
      doc = await loadDocument(data);
    } catch (e) {
      logWarn("Page picture could not be loaded", e);
      state.docPromise = null; // a later show tries again
      if (token === state.seq) showMessage(TEXT.NOT_LOADED);
      return;
    }
    if (token !== state.seq) return;
    state.page = Math.min(Math.max(state.page, 1), state.numPages);
    showViewer();
    updateNav();

    const stage = byId(IDS.STAGE);
    const canvas = byId(IDS.CANVAS);
    if (!stage || !canvas) return;
    try {
      const pageNumber = state.page;
      const pdfPage = await doc.getPage(pageNumber);
      const unit = pdfPage.getViewport({ scale: 1 });
      const cssWidth = stage.clientWidth || FALLBACK_CSS_WIDTH;
      const dpr = window.devicePixelRatio || 1;
      // LT-13b: while a line is fixed the page is drawn larger than it is shown, and is behind a closed disclosure.
      const fixing = window.MathPixLineFix?.isOpen?.() === true || state.shown?.noLine === true;
      const scale = (fixing ? FIX_CANVAS_PX : Math.min(cssWidth * dpr, MAX_CANVAS_PX)) / unit.width;
      const viewport = pdfPage.getViewport({ scale });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await pdfPage.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
      if (token !== state.seq) return;
      const pageData = pageDataFor(data, pageNumber);
      const count = drawBoxes(pageData);
      drawRing(pageData);
      drawFixCut(canvas, pageData);
      watchShownLabel();
      stage.setAttribute("aria-label", figureName(count));
      buildPictureList(pageData, pageNumber);
      updateShownHeading();
      scrollShownIntoView();
    } catch (e) {
      logWarn("Page could not be drawn", e);
      if (token === state.seq) showMessage(TEXT.NOT_LOADED);
    }
  }

  /** Draw the current page (a later call supersedes an earlier one). Resolves when this draw has finished. */
  function render() {
    const token = ++state.seq;
    // One draw at a time: pdf.js refuses a second render() on the same canvas while one is running. A draw
    // that was superseded before it began does nothing.
    state.renderPromise = state.renderPromise
      .catch(() => {})
      .then(() => (token === state.seq ? renderCurrent(token) : undefined));
    return state.renderPromise;
  }

  /** The tab was shown: a new restore starts at page 1; the same session keeps its page. */
  function onShown() {
    const panel = byId(IDS.PANEL);
    if (!panel || panel.hidden) return;
    updateSimpleIntro();
    const data = getConfidenceData();
    if (data !== state.source) resetFor(data);
    window.MathPixLineFix?.refresh?.(); // LT-13b: an Undo on the Text tab shows in the box
    window.MathPixReviewNotes?.sync?.(); // LT-13c: the note's number, and whether its line is still there
    // TB-6: the redraw clears the chosen picture, so remember it and put it back (same session, same page only).
    const keep = state.choice && state.choice.page === state.page ? { ...state.choice } : null;
    const drawn = render();
    if (!keep) return;
    drawn.then(() => {
      const stillSamePlace = state.choice === null && state.page === keep.page && state.source === data;
      if (stillSamePlace && state.pictures.some((p) => p.number === keep.number)) choosePicture(keep.number, { focus: false });
    });
  }

  function goTo(delta) {
    const target = state.page + delta;
    if (target < 1 || target > state.numPages) return;
    state.page = target;
    updateNav();
    // The label changes at once, so the picture must not keep naming (or outlining) the old page while the
    // new one is drawn.
    byId(IDS.BOXES)?.replaceChildren();
    removeRing();
    state.boxFor = new Map();
    clearPictures();
    const original = isSimple() ? "original" : "handwritten original";
    byId(IDS.STAGE)?.setAttribute("aria-label", `Page ${state.page} of ${state.numPages} of the ${original}, being drawn`);
    render();
  }

  // ============================================================================
  // TB-3: THE LIST OF PICTURES
  // ============================================================================
  //
  // Read-only. This reads the image registry (fresh clones each time, never kept), the Resume editor's current
  // text and the restored session's confidenceData. It writes to none of them. Nothing here is spoken.

  /** Every picture link in a text, with where it starts: markdown ![alt](url) and \includegraphics{url}. */
  function linksIn(text) {
    const out = [];
    const re = /!\[([^\]]*)\]\(([^)\s]+)\)|\\includegraphics/g;
    for (let m; (m = re.exec(text)); ) {
      if (m[2]) {
        out.push({ alt: m[1] || "", url: m[2], index: m.index });
        continue;
      }
      const hit = includeGraphicsAfter(text, re.lastIndex);
      if (!hit) continue;
      out.push({ alt: hit.alt, url: hit.url, index: m.index });
      re.lastIndex = hit.end;
    }
    return out;
  }

  /**
   * TB-8: what follows `\includegraphics` at `from`: optional [options], then {url}. The URL is captured exactly as
   * before (`{([^}]+)}`). The alt is the options' `alt` value, braces balanced (so a `]` or `,` inside alt={…} does not
   * end it), or a bare `alt=…` up to the next top-level comma. No `alt`, or options that do not close, gives "".
   */
  function includeGraphicsAfter(text, from) {
    let alt = "";
    let at = from;
    if (text[at] === "[") {
      const close = optionsEnd(text, at);
      if (close === -1) {
        // Unbalanced options: fall back to the old reading, a [..] with no ] inside, then the {url}.
        const old = /\[[^\]]*\]\{([^}]+)\}/y;
        old.lastIndex = at;
        const o = old.exec(text);
        return o ? { alt: "", url: o[1], end: old.lastIndex } : null;
      }
      alt = altFromOptions(text.slice(at + 1, close));
      at = close + 1;
    }
    const tail = /\{([^}]+)\}/y;
    tail.lastIndex = at;
    const u = tail.exec(text);
    return u ? { alt, url: u[1], end: tail.lastIndex } : null;
  }

  /** Index of the `]` that closes the options opened at `open`, ignoring any `]` inside braces; -1 if none. */
  function optionsEnd(text, open) {
    let depth = 0;
    for (let i = open + 1; i < text.length; i++) {
      const c = text[i];
      if (c === "{") depth++;
      else if (c === "}") depth = Math.max(0, depth - 1);
      else if (c === "]" && depth === 0) return i;
    }
    return -1;
  }

  /** The value of `alt` in a `\includegraphics` option list, or "". */
  function altFromOptions(options) {
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < options.length; i++) {
      const c = options[i];
      if (c === "{") depth++;
      else if (c === "}") depth = Math.max(0, depth - 1);
      else if (c === "," && depth === 0) {
        parts.push(options.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(options.slice(start));
    for (const part of parts) {
      const eq = part.indexOf("=");
      if (eq === -1 || part.slice(0, eq).trim() !== "alt") continue;
      const value = part.slice(eq + 1).trim();
      const braced = /^\{([\s\S]*)\}$/.exec(value);
      return (braced ? braced[1] : value).trim();
    }
    return "";
  }

  /** The crop a MathPix address names (its box on the page picture), or null. */
  function cropOf(url) {
    if (typeof url !== "string") return null;
    const q = (k) => {
      const m = new RegExp(`[?&]${k}=(\\d+)`).exec(url);
      return m ? Number(m[1]) : null;
    };
    const c = { x: q("top_left_x"), y: q("top_left_y"), w: q("width"), h: q("height") };
    return [c.x, c.y, c.w, c.h].some((v) => v === null) ? null : c;
  }

  /** One of the lines PP-4 counts as a picture: a diagram, a chart or a picture link, with a box. */
  function isPictureLine(line) {
    if (!line || !line.conversion_output) return false;
    const looksLikePicture = line.type === "diagram" || line.type === "chart" || String(line.text || "").trim().startsWith("![");
    return looksLikePicture && !!lineToBox(line);
  }

  /**
   * address -> crop, from the registry and the restorer's own maps, read fresh. This is how a link that holds a
   * blob: or images/ address is taken back to the MathPix crop it came from. Read only.
   */
  function buildCropIndex() {
    const index = new Map();
    // TB-4: address -> the picture's file name in the ZIP (images/...), for showing a link line without a blob: address
    const display = new Map();
    // TB-5: address -> the picture's registry id, for the one write this tab makes (insertAfterImage)
    const ids = new Map();
    const rr = window.getMathPixSessionRestorer?.();
    if (!rr) return { index, display, ids };
    const names = rr.imageFilenameMap || {};
    const entries = new Map();
    for (const e of rr.imageRegistry?.getAllImages?.() || []) entries.set(e.id, e);
    for (const id of new Set([...entries.keys(), ...Object.keys(names)])) {
      const entry = entries.get(id);
      const named = names[id];
      const crop = cropOf(entry?.originalUrl) || cropOf(named?.url);
      if (!crop) continue;
      const shownName = named?.filename ? `images/${named.filename}` : null;
      const addresses = [
        entry?.originalUrl,
        named?.url,
        named?.filename ? `images/${named.filename}` : null,
        entry?.originalUrl ? rr.imageBlobUrlMap?.get?.(entry.originalUrl) : null,
        rr._archiveImageUrls?.get?.(id)?.blobUrl,
      ];
      for (const a of addresses) {
        if (typeof a !== "string" || !a) continue;
        index.set(a, crop);
        ids.set(a, id);
        if (shownName) display.set(a, shownName);
      }
    }
    return { index, display, ids };
  }

  /** The current editor text, its links, the crop index and the display names, read now. */
  function readTieContext() {
    const editor = byId(IDS.EDITOR);
    const text = editor && typeof editor.value === "string" ? editor.value : "";
    const { index, display, ids } = buildCropIndex();
    return { text, links: linksIn(text), index, display, ids };
  }

  /**
   * A line of the typed text for showing to a person: every blob: address is replaced by the picture's file
   * name (images/...) where the restorer's map holds one, or by "(picture)". Other addresses are left as they are.
   */
  function showableLine(line, display) {
    // TB-6: an address inside ( ) or { } already has its brackets, so the stand-in is bare there.
    return String(line || "").replace(/blob:[^\s)}\]]+/g, (address, offset, whole) => {
      const named = display.get(address);
      if (named) return named;
      const before = whole[offset - 1];
      return before === "(" || before === "{" ? UNNAMED_PICTURE_BARE : UNNAMED_PICTURE;
    });
  }

  /**
   * The link in the typed text whose crop numbers are this line's box (within NEAR pixels), or null. Never by
   * nearby words. Two links of the same box are told apart only by the line's own link; otherwise no link.
   */
  function tieLink(pic, ctx) {
    const b = pic.box;
    const hits = ctx.links.filter((l) => {
      const c = cropOf(l.url) || ctx.index.get(l.url);
      return !!c && Math.abs(c.x - b.x) <= NEAR && Math.abs(c.y - b.y) <= NEAR && Math.abs(c.w - b.w) <= NEAR && Math.abs(c.h - b.h) <= NEAR;
    });
    const own = linksIn(String(pic.line.text || ""))[0]?.url;
    const pick = hits.length > 1 && own ? hits.filter((l) => l.url === own) : hits;
    return pick.length === 1 ? pick[0] : null;
  }

  /** The alt text cut at a word so it fits in a button's name. */
  function shortAlt(alt) {
    const text = String(alt || "").replace(/\s+/g, " ").trim();
    if (!text) return TEXT.NO_DESCRIPTION;
    if (text.length <= NAME_MAX_CHARS) return text;
    const cut = text.slice(0, NAME_MAX_CHARS + 1);
    const at = cut.lastIndexOf(" ");
    return `${(at > 0 ? cut.slice(0, at) : cut.slice(0, NAME_MAX_CHARS)).replace(/[\s,;:.-]+$/, "")}…`;
  }

  /** The line of the text a link sits on. */
  function sourceLineOf(text, link) {
    const start = text.lastIndexOf("\n", link.index - 1) + 1;
    const end = text.indexOf("\n", link.index);
    return text.slice(start, end === -1 ? text.length : end).trim();
  }

  const pictureName = (pic, alt) => `Picture ${pic.number} of ${pic.total}: ${shortAlt(alt)}`;

  // ============================================================================
  // TB-4: THE ANSWERS
  // ============================================================================

  const currentOwner = () => window.getMathPixSessionRestorer?.()?.restoredSession || null;

  /** A picture's key: the page and its box from linesData, so it survives a changed blob: address and a reload. */
  function pickKey(page, box) {
    return `${page}|${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.w)},${Math.round(box.h)}`;
  }

  /** The picks and the carried text belong to one restored session; a different one starts empty. */
  function ownPicks() {
    const now = currentOwner();
    if (picksOwner !== now) {
      picks = new Map();
      accepted = new Map();
      carriedRaw = null;
      picksOwner = now;
    }
    return picks;
  }

  const pickOf = (pic) => ownPicks().get(pickKey(pic.page, pic.box))?.pick || null;

  /** A picture button's whole name: the picture, then the answer in words when there is one. */
  function fullName(pic) {
    const answer = pickOf(pic);
    const base = pictureName(pic, pic.alt);
    return answer ? `${base}. Marked: ${PICK_ENDINGS[answer]}` : base;
  }

  function refreshButtonName(pic) {
    const button = byId(IDS.PICTURES_HOLDER)?.querySelector(`.${PICTURE_BUTTON_CLASS}[data-number="${pic.number}"]`);
    if (button) button.textContent = fullName(pic);
  }

  /** Show the chosen picture's answer in the radio buttons (nothing checked when there is none). */
  function showPick(pic) {
    const answer = pickOf(pic);
    for (const radio of byId(IDS.PICK_GROUP)?.querySelectorAll(`input[name="${PICK_RADIO_NAME}"]`) || []) {
      radio.checked = radio.value === answer;
    }
    const legend = byId(IDS.PICK_LEGEND);
    if (legend) legend.textContent = `What is picture ${pic.number} of ${pic.total} on page ${pic.page}?`;
    syncTypeBox(pic, { clear: true });
  }

  /** Keep (or, with null, take back) the answer for the chosen picture. Writes nothing but the picks. */
  function setPick(value) {
    const pic = state.choice && state.pictures.find((p) => p.number === state.choice.number);
    if (!pic) return;
    const key = pickKey(pic.page, pic.box);
    const all = ownPicks();
    if (value && Object.values(PICK_VALUES).includes(value)) {
      all.set(key, { page: pic.page, box: { x: Math.round(pic.box.x), y: Math.round(pic.box.y), w: Math.round(pic.box.w), h: Math.round(pic.box.h) }, pick: value });
    } else {
      all.delete(key);
    }
    refreshButtonName(pic);
    syncTypeBox(pic, { clear: true });
  }

  // ============================================================================
  // TB-5: TYPING A PICTURE'S MATHS OUT
  // ============================================================================
  //
  // Only for a picture marked "Maths: type it out". The one write this tab makes is the restorer's own
  // insertAfterImage (one undo step, the editor's existing save path), and only on Accept. Typing, Cancel and an
  // empty Accept change nothing. The only voice is the toast; the reason paragraph is plain text.

  function setTypeReason(text) {
    const reason = byId(IDS.TYPE_REASON);
    if (!reason) return;
    reason.textContent = text;
    reason.hidden = !text;
  }

  /**
   * Show the box when the chosen picture is marked "maths", hide it otherwise. With { clear: true } the box is
   * emptied and the reason removed (a new picture, a changed pick, Cancel). Writes nothing outside the box.
   */
  function syncTypeBox(pic, { clear }) {
    const box = byId(IDS.TYPE_BOX);
    const text = byId(IDS.TYPE_TEXT);
    if (!box || !text) return;
    // TB-6: "maths" and "a drawing with working inside" both get the box, each with its own label.
    const answer = pic ? pickOf(pic) : null;
    const wanted = Object.prototype.hasOwnProperty.call(TYPE_LABELS, answer);
    if (clear || !wanted) {
      text.value = "";
      setTypeReason("");
    }
    box.hidden = !wanted;
    const labelEl = box.querySelector("label");
    if (wanted && labelEl) labelEl.textContent = TYPE_LABELS[answer];
    const ctx = wanted ? readTieContext() : null;
    const tied = wanted && !!tieLink(pic, ctx);
    // A picture not found in the typed text has no Accept: only the plain-text reason shows.
    const fieldsHidden = wanted && !tied;
    text.hidden = fieldsHidden;
    for (const row of [box.querySelector("label")?.parentElement, byId(IDS.TYPE_ACCEPT)?.parentElement]) {
      if (row) row.hidden = fieldsHidden;
    }
    if (fieldsHidden) setTypeReason(TEXT.NO_LINK_FOR_TYPING);
  }

  /** The registry id of the picture's link, through the same tie the list uses; null when none. */
  function registryIdFor(pic) {
    const ctx = readTieContext();
    const link = tieLink(pic, ctx);
    return link ? ctx.ids.get(link.url) || null : null;
  }

  // ----------------------------------------------------------------------------
  // TB-6: WHAT ACCEPT ADDED
  // ----------------------------------------------------------------------------
  //
  // Read from the editor's current text each time, never from a remembered list alone: the list only says which
  // texts to look for. A text counts as added when it sits, whole, directly after the picture's block, so an
  // Undo (which puts the old text back) takes it out of what is shown. Read only; nothing here is spoken.

  const linesOf = (text) => String(text).split("\n").map((l) => l.replace(/\r$/, ""));
  const isBlank = (line) => line.trim() === "";

  /** The lines of the typed text that follow the picture's block (leading blank lines dropped); null when the block is not found. */
  function linesAfterBlock(pic) {
    const rr = window.getMathPixSessionRestorer?.();
    const id = registryIdFor(pic);
    const editor = byId(IDS.EDITOR);
    const entry = rr && id ? rr.imageRegistry?.getImage?.(id) : null;
    if (!rr || !entry || !editor || typeof rr._mmdWithTextAfterPicture !== "function") return null;
    const current = editor.value;
    // The restorer's own pure function says where the block ends: the probe sits two line breaks after it.
    const probe = rr._mmdWithTextAfterPicture(current, entry, ACCEPT_PROBE);
    const at = typeof probe === "string" ? probe.indexOf(ACCEPT_PROBE) : -1;
    if (at < 2) return null;
    const blockText = probe.slice(0, at - 2);
    if (!current.startsWith(blockText)) return null;
    const rest = linesOf(current.slice(blockText.length));
    rest.shift(); // the line break that ended the block's last line
    while (rest.length && isBlank(rest[0])) rest.shift();
    return rest;
  }

  /**
   * Which of the candidate texts sit whole, one after another, directly after the picture's block. Each match is
   * peeled off the front (the restorer puts the newest first), so a text further down the page never counts.
   * @returns {string[]} the matched candidates, each once
   */
  function textsDirectlyAfter(pic, candidates) {
    const rest = linesAfterBlock(pic);
    if (!rest) return [];
    const found = [];
    let progressed = true;
    while (progressed && rest.length) {
      progressed = false;
      for (const candidate of candidates) {
        if (found.includes(candidate)) continue;
        const want = linesOf(candidate).map((l) => l.trimEnd());
        const same = want.every((line, i) => i < rest.length && rest[i].trimEnd() === line);
        if (!same || (rest.length > want.length && !isBlank(rest[want.length]))) continue;
        rest.splice(0, want.length);
        while (rest.length && isBlank(rest[0])) rest.shift();
        found.push(candidate);
        progressed = true;
        break;
      }
    }
    return found;
  }

  const acceptedFor = (pic) => {
    ownPicks(); // a different restored session starts with nothing remembered
    return accepted.get(pickKey(pic.page, pic.box)) || [];
  };

  /** Show (or hide) the paragraph of what Accept added after this picture and is still in the typed text. */
  function showAdded(pic) {
    const holder = byId(IDS.ADDED);
    const list = byId(IDS.ADDED_LIST);
    if (!holder || !list) return;
    const remembered = pic ? acceptedFor(pic) : [];
    const present = pic && remembered.length ? textsDirectlyAfter(pic, remembered) : [];
    const shown = remembered.filter((t) => present.includes(t));
    list.replaceChildren();
    for (const t of shown) {
      const item = document.createElement("span");
      item.className = ADDED_ITEM_CLASS;
      item.textContent = t;
      list.appendChild(item);
    }
    holder.hidden = shown.length === 0;
  }

  function onTypeAccept() {
    const pic = state.choice && state.pictures.find((p) => p.number === state.choice.number);
    const text = byId(IDS.TYPE_TEXT);
    if (!pic || !text) return;
    if (text.value.trim() === "") {
      setTypeReason(TEXT.EMPTY_BOX);
      return;
    }
    // TB-6: the same text already sits directly after this picture: add nothing, say why.
    if (textsDirectlyAfter(pic, [...acceptedFor(pic), text.value]).includes(text.value)) {
      setTypeReason(TEXT.ALREADY_ADDED);
      return;
    }
    const rr = window.getMathPixSessionRestorer?.();
    const id = registryIdFor(pic);
    const added = !!rr && !!id && typeof rr.insertAfterImage === "function" && rr.insertAfterImage(id, text.value) === true;
    if (!added) {
      setTypeReason(TEXT.NOT_ADDED);
      return;
    }
    const key = pickKey(pic.page, pic.box);
    accepted.set(key, [...acceptedFor(pic).filter((t) => t !== text.value), text.value]);
    const toastStart = TYPE_TOASTS[pickOf(pic)] || TYPE_TOASTS[PICK_VALUES.MATHS];
    text.value = "";
    setTypeReason("");
    showAdded(pic);
    // The one voice: the toast. No announce() and no live region here.
    window.notifySuccess?.(`${toastStart} added after picture ${pic.number} on page ${pic.page}. To take it back, use Undo on the Text tab.`);
    // Keep focus where the person pressed (the button is never disabled).
    const accept = byId(IDS.TYPE_ACCEPT);
    if (accept && document.activeElement !== accept) accept.focus();
  }

  function onTypeCancel() {
    const pic = state.choice && state.pictures.find((p) => p.number === state.choice.number);
    syncTypeBox(pic, { clear: true });
  }

  function onPickChange(event) {
    const radio = event.target;
    if (!radio || radio.name !== PICK_RADIO_NAME || !radio.checked) return;
    setPick(radio.value);
  }

  function onPickClear() {
    setPick(null);
    const pic = state.choice && state.pictures.find((p) => p.number === state.choice.number);
    if (pic) showPick(pic);
  }

  /**
   * The picks as the list that is saved: [{ page, box, pick }], in page then position order. Empty when there
   * are none, or when they belong to another session.
   */
  function picksForSession() {
    return [...ownPicks().values()]
      .map((p) => ({ page: p.page, box: { ...p.box }, pick: p.pick }))
      .sort((a, b) => a.page - b.page || a.box.y - b.box.y || a.box.x - b.box.x);
  }

  /** A new restore starts with no picks and nothing carried; the session it belongs to is the one just restored. */
  function beginRestore(session) {
    picks = new Map();
    accepted = new Map();
    carriedRaw = null;
    picksOwner = session === undefined ? currentOwner() : session;
  }

  /** Keep the picks file exactly as the ZIP held it, to be written back unchanged. */
  function carryRaw(text) {
    ownPicks();
    carriedRaw = typeof text === "string" && text ? text : null;
  }

  /**
   * Load a saved picks file (already parsed). A file that is not an object with a picks list is refused and
   * nothing is held. An entry that is not understood is skipped; a higher format is read for the fields known.
   * @returns {{ok: boolean, count?: number, reason?: string}}
   */
  function restoreSaved(saved) {
    if (!saved || typeof saved !== "object" || !Array.isArray(saved.picks)) {
      return { ok: false, reason: "no picks list" };
    }
    const next = new Map();
    for (const entry of saved.picks) {
      const b = entry && entry.box;
      const valid =
        entry && Number.isInteger(entry.page) && entry.page >= 1 && b && [b.x, b.y, b.w, b.h].every(Number.isFinite) &&
        Object.values(PICK_VALUES).includes(entry.pick);
      if (!valid) continue;
      const box = { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) };
      next.set(pickKey(entry.page, box), { page: entry.page, box, pick: entry.pick });
    }
    picks = next;
    carriedRaw = null;
    return { ok: true, count: next.size };
  }

  /**
   * The text of metadata/page-checks.json for the session being saved, or null when nothing is to be written.
   * Switch on: the picks, when there is at least one (else any text the ZIP carried that could not be read).
   * Switch off: the text the ZIP carried, unchanged. Never writes an empty file.
   */
  function savedText() {
    ownPicks();
    if (isTrialOn()) {
      const list = picksForSession();
      if (list.length > 0) {
        return JSON.stringify({ format: SAVED_FORMAT, savedAt: new Date().toISOString(), picks: list }, null, 2);
      }
    }
    return carriedRaw;
  }

  /** Back to nothing chosen and no list (used while a page is being drawn, and at a page change). */
  function clearPictures() {
    state.pictures = [];
    state.choice = null;
    byId(IDS.PICTURES_HOLDER)?.replaceChildren();
    hideDetail();
  }

  function hideDetail() {
    const detail = byId(IDS.DETAIL);
    if (detail) detail.hidden = true;
    for (const el of byId(IDS.BOXES)?.querySelectorAll(`.${BOX_SELECTED_CLASS}`) || []) {
      el.classList.remove(BOX_SELECTED_CLASS);
      el.querySelector(`.${BOX_LABEL_CLASS}`)?.remove();
    }
    for (const b of byId(IDS.PICTURES_HOLDER)?.querySelectorAll(`.${PICTURE_BUTTON_CLASS}`) || []) {
      b.setAttribute("aria-pressed", "false");
    }
  }

  /** Build the list for the page just drawn. Nothing is chosen. Nothing is spoken. */
  function buildPictureList(pageData, pageNumber) {
    clearPictures();
    const holder = byId(IDS.PICTURES_HOLDER);
    const none = byId(IDS.NO_PICTURES);
    if (!holder) return;
    const lines = pageData && Array.isArray(pageData.lines) ? pageData.lines.filter(isPictureLine) : [];
    state.pictures = lines.map((line, i) => ({ line, box: lineToBox(line), number: i + 1, total: lines.length, page: pageNumber }));
    if (none) {
      none.textContent = TEXT.NO_PICTURES;
      none.hidden = state.pictures.length > 0;
    }
    if (!state.pictures.length) return;

    const ctx = readTieContext();
    const list = document.createElement("ul");
    list.id = IDS.LIST;
    list.className = "page-check-picture-list";
    for (const pic of state.pictures) {
      const link = tieLink(pic, ctx);
      pic.alt = link ? link.alt : "";
      const li = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = PICTURE_BUTTON_CLASS;
      button.dataset.number = String(pic.number);
      button.setAttribute("aria-pressed", "false");
      button.textContent = fullName(pic);
      li.appendChild(button);
      if (!link) {
        const note = document.createElement("span");
        note.className = PICTURE_NOTE_CLASS;
        note.textContent = ` ${TEXT.NOT_FOUND}`;
        li.appendChild(note);
      }
      list.appendChild(li);
    }
    holder.appendChild(list);
  }

  function onListClick(event) {
    const button = event.target && event.target.closest ? event.target.closest(`.${PICTURE_BUTTON_CLASS}`) : null;
    if (!button) return;
    choosePicture(Number(button.dataset.number));
  }

  /** Cut the picture's handwriting out of the page drawing into the detail canvas. */
  function drawHandwriting(pic, pageData) {
    const source = byId(IDS.CANVAS);
    const target = byId(IDS.DETAIL_CANVAS);
    if (!source || !target || !pageData || !source.width || !source.height) return;
    const sx = Math.max(0, Math.floor((pic.box.x / pageData.page_width) * source.width));
    const sy = Math.max(0, Math.floor((pic.box.y / pageData.page_height) * source.height));
    const sw = Math.max(1, Math.min(source.width - sx, Math.ceil((pic.box.w / pageData.page_width) * source.width)));
    const sh = Math.max(1, Math.min(source.height - sy, Math.ceil((pic.box.h / pageData.page_height) * source.height)));
    target.width = sw;
    target.height = sh;
    target.getContext("2d").drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  }

  /**
   * Choose one picture: outline its box, fill the detail area, move focus once to the detail's heading.
   * With { focus: false } (putting a chosen picture back after a visit to another tab) focus is left alone.
   */
  function choosePicture(number, { focus = true } = {}) {
    const pic = state.pictures.find((p) => p.number === number);
    const detail = byId(IDS.DETAIL);
    const heading = byId(IDS.DETAIL_HEADING);
    if (!pic || !detail || !heading) return;
    hideDetail();
    state.choice = { number, page: state.page };

    const ctx = readTieContext();
    const link = tieLink(pic, ctx);
    const name = `${pictureName(pic, link ? link.alt : "")}`;
    const buttons = byId(IDS.PICTURES_HOLDER)?.querySelectorAll(`.${PICTURE_BUTTON_CLASS}`) || [];
    for (const b of buttons) b.setAttribute("aria-pressed", Number(b.dataset.number) === number ? "true" : "false");

    const box = state.boxFor.get(pic.line);
    if (box) {
      box.classList.add(BOX_SELECTED_CLASS);
      const label = document.createElement("span");
      label.className = BOX_LABEL_CLASS;
      label.textContent = TEXT.SELECTED;
      box.appendChild(label);
    }

    heading.textContent = `Picture ${pic.number} of ${pic.total} on page ${state.page}${link ? `: ${shortAlt(link.alt)}` : ""}`;
    const canvas = byId(IDS.DETAIL_CANVAS);
    canvas?.setAttribute("aria-label", `Handwriting for picture ${pic.number} on page ${state.page}`);
    drawHandwriting(pic, pageDataFor(state.source, state.page));

    const altEl = byId(IDS.DETAIL_ALT);
    const sourceEl = byId(IDS.DETAIL_SOURCE);
    const sourceRow = byId(IDS.DETAIL_SOURCE_ROW);
    if (link) {
      altEl.textContent = link.alt.trim() ? link.alt.trim() : TEXT.NO_DESCRIPTION;
      sourceEl.textContent = showableLine(sourceLineOf(ctx.text, link), ctx.display);
      sourceRow.hidden = false;
    } else {
      altEl.textContent = TEXT.NOT_FOUND;
      sourceEl.textContent = "";
      sourceRow.hidden = true;
    }

    showPick(pic);
    showAdded(pic);
    detail.hidden = false;
    if (focus) heading.focus();
    logDebug("Picture chosen", name);
  }

  /** Back to the list: focus goes to the chosen picture's button, then the choice is cleared. */
  function backToList() {
    const number = state.choice && state.choice.number;
    const button = number ? byId(IDS.PICTURES_HOLDER)?.querySelector(`.${PICTURE_BUTTON_CLASS}[data-number="${number}"]`) : null;
    button?.focus();
    state.choice = null;
    hideDetail();
  }

  // ============================================================================
  // LT-3a: SHOWING A TIE'S LINES ON THE PAGE
  // ============================================================================
  //
  // A caller (the note card, LT-3b) hands over MathPix line ids; the page they sit on is drawn with those boxes
  // ringed (a thick border, a halo and one label, so colour is never the only cue) and a heading names them. The
  // kept ids survive a page turn (goTo does not touch them) and go only with clearShown, a changed session, or
  // the switch. Nothing here is spoken: no toast, no live region. Focus moving once to the heading is the one event.

  const shownLabelText = (count) => (count === 1 ? TEXT.LABEL_ONE : `${TEXT.LABEL_MANY} (${count})`);

  /** "4 and 5", "3, 4 and 5": page numbers in words for the heading. */
  function pageList(pages) {
    if (pages.length <= 1) return String(pages[0]);
    return `${pages.slice(0, -1).join(", ")} and ${pages[pages.length - 1]}`;
  }

  /** The heading's text for what is shown now: the pages are those holding a kept line, the total is the paper's. */
  function shownHeadingText() {
    const shown = state.shown;
    if (!shown) return "";
    if (shown.heading) return shown.heading; // LT-13c: the note view names the note
    if (shown.line) return `Line ${shown.line} of your text`; // LT-13b: a line with no link to the page
    const total = state.numPages || (state.source?.linesData?.pages?.length ?? 0);
    const lines = `${shown.count} matching ${shown.count === 1 ? "line" : "lines"}`;
    if (shown.pages.length === 1) return `Showing ${lines} on page ${shown.pages[0]} of ${total}`;
    return `Showing ${lines} on pages ${pageList(shown.pages)}, now page ${state.page}`;
  }

  /** Keep the heading's words true to the page now drawn (only the two-page wording changes with the page). */
  function updateShownHeading() {
    const heading = byId(IDS.SHOW_HEADING);
    if (!heading || !state.shown) return;
    const text = shownHeadingText();
    if (heading.textContent !== text) heading.textContent = text;
  }

  /** How much of a and b lie on each other, in square pixels. Both are { x, y, w, h }. */
  function overlapArea(a, b) {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
  }

  /**
   * LT-14: put the shown label beside an outlined line, never over one. Every place that touches an outlined line
   * (above, below, right, left) is tried; one that would leave the page or meet ANY outlined line is refused, and of
   * the rest the one covering least of the page's other lines is used. When no place is left, the label goes under
   * the page picture, with room made for it.
   */
  function placeShownLabel() {
    const holder = byId(IDS.BOXES);
    const stage = byId(IDS.STAGE);
    if (!holder || !stage) return;
    if (stage.style.marginBottom) stage.style.marginBottom = "";
    const label = holder.querySelector(`.${SHOWN_LABEL_CLASS}`);
    const page = holder.getBoundingClientRect();
    if (!label || !page.width || !page.height) return; // no layout yet: the observer calls again

    label.style.maxWidth = `${page.width}px`;
    const { width: w, height: h } = label.getBoundingClientRect();
    const gap = LABEL_GAP_REM * parseFloat(getComputedStyle(document.documentElement).fontSize);
    const host = label.parentElement;
    const ring = byId(RING_ID);
    if (!ring) return;
    const reach = RING_REACH_REM * parseFloat(getComputedStyle(document.documentElement).fontSize);
    const around = ring.getBoundingClientRect();
    // The shown lines and their outline, as one thing the label keeps off.
    const lines = [{
      x: around.left - page.left - reach,
      y: around.top - page.top - reach,
      w: around.width + 2 * reach,
      h: around.height + 2 * reach,
    }];

    // The page's other lines, from the same data the boxes are drawn from.
    const pageData = pageDataFor(state.source, state.page);
    const toX = page.width / (pageData?.page_width || 1);
    const toY = page.height / (pageData?.page_height || 1);
    const others = (Array.isArray(pageData?.lines) ? pageData.lines : [])
      .filter((line) => line && !state.shown?.ids.has(line.id))
      .map(lineToBox)
      .filter(Boolean)
      .map((b) => ({ x: b.x * toX, y: b.y * toY, w: b.w * toX, h: b.h * toY }));

    const insideX = (x) => Math.max(0, Math.min(x, page.width - w));
    let best = null;
    for (const line of lines) {
      const starts = insideX(line.x);
      const ends = insideX(line.x + line.w - w);
      const above = line.y - gap - h;
      const below = line.y + line.h + gap;
      const places = [
        [starts, above],
        [ends, above],
        [starts, below],
        [ends, below],
        [line.x + line.w + gap, line.y],
        [line.x - gap - w, line.y],
      ];
      for (const [x, y] of places) {
        if (x < 0 || y < 0 || x + w > page.width || y + h > page.height) continue;
        const spot = { x, y, w, h };
        if (lines.some((l) => overlapArea(l, spot) > 0)) continue;
        const cost = others.reduce((sum, o) => sum + overlapArea(o, spot), 0);
        if (!best || cost < best.cost) best = { x, y, cost };
      }
    }
    if (!best) {
      best = { x: insideX(lines[0].x), y: page.height + gap };
      stage.style.marginBottom = `${h + gap}px`;
    }

    // The label is inside the first outlined box, so its place is measured from inside that box.
    const at = host.getBoundingClientRect();
    label.style.left = `${best.x - (at.left - page.left) - host.clientLeft}px`;
    label.style.top = `${best.y - (at.top - page.top) - host.clientTop}px`;
  }

  /** Place the label now, and again whenever the page picture or the label itself changes size (width, zoom, text). */
  function watchShownLabel() {
    state.labelObserver?.disconnect();
    state.labelObserver = null;
    placeShownLabel();
    const stage = byId(IDS.STAGE);
    const label = byId(IDS.BOXES)?.querySelector(`.${SHOWN_LABEL_CLASS}`);
    if (!stage || !label || typeof ResizeObserver !== "function") return;
    state.labelObserver = new ResizeObserver(placeShownLabel);
    state.labelObserver.observe(stage);
    state.labelObserver.observe(label);
  }

  /** Once, after the first draw of a show: bring the shown boxes and their label into view (top-aligned when taller than the view). */
  function scrollShownIntoView() {
    const shown = state.shown;
    if (!shown || !shown.scrollPending || byId(IDS.PANEL)?.hidden) return; // a hidden panel has no layout to scroll to
    if (window.MathPixLineFix?.isOpen?.()) return; // LT-13b: the page is behind "Whole page"; nothing moves by itself
    const boxes = [...(byId(IDS.BOXES)?.querySelectorAll(`.${BOX_SHOWN_CLASS}, .${SHOWN_LABEL_CLASS}`) || [])];
    if (!boxes.length) return;
    shown.scrollPending = false;
    if (readerMoved(shown)) return; // LT-21
    const rects = boxes.map((b) => b.getBoundingClientRect());
    const top = Math.min(...rects.map((r) => r.top));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    const topBox = boxes[rects.findIndex((r) => r.top === top)];
    const view = window.innerHeight || document.documentElement.clientHeight;
    // Instant, not animated: the page sets scroll-behavior: smooth, and a moving page is no place to read a position from.
    topBox.scrollIntoView({ block: bottom - top > view ? "start" : "nearest", behavior: "instant" });
    // A union that fits but ends below the window: move on until its bottom shows, never past its top.
    const after = boxes.map((b) => b.getBoundingClientRect());
    const over = Math.max(...after.map((r) => r.bottom)) - view;
    const room = Math.min(...after.map((r) => r.top));
    if (over > 0 && room > 0) window.scrollBy({ top: Math.min(over, room), behavior: "instant" });
    shown.left = leftAt(); // LT-21: this move was the page's own
  }

  /**
   * Outline a tie's lines on the page. Does nothing, and says why, when the switch is off, the session has no
   * page data, or none of the ids is on a page. Otherwise it goes to the first page holding one, draws, shows the
   * heading and the back button, and moves focus once to the heading.
   * @param {string[]} lineIds MathPix line ids (a tie's lineIds)
   * @param {{onBack?: function, backLabel?: string, noteId?: string, unlinkedLine?: number, heading?: string,
   *   noLine?: boolean, focus?: boolean}} [options] onBack runs
   *   after the back button has cleared this module's own state; backLabel (LT-7) replaces the back button's words for
   *   this show only; noteId (LT-13b) is the note the person came from; unlinkedLine (LT-13b, simple tab only) opens
   *   the fix view for a note's line that has no link, with no ids and nothing outlined; heading (LT-13c) replaces the
   *   heading's words; noLine (LT-13c, simple tab only) shows the heading and back button with no line and no fix view;
   *   focus: false (LT-13c) draws again without moving focus
   * @returns {{shown: boolean, reason?: string, pages?: number[], count?: number}}
   */
  function showLines(lineIds, options) {
    try {
      if (!isOn()) return { shown: false, reason: TEXT.SHOW_NO_SWITCH };
      const data = getConfidenceData();
      const dataPages = data && data.linesData && data.linesData.pages;
      if (!data || !Array.isArray(dataPages)) return { shown: false, reason: TEXT.SHOW_NO_DATA };
      const ids = new Set((Array.isArray(lineIds) ? lineIds : []).filter((id) => typeof id === "string" && id));
      const unlinked = isSimple() && Number.isInteger(options?.unlinkedLine) && options.noteId ? options.unlinkedLine : null;
      const noLine = isSimple() && options?.noLine === true;
      if (!ids.size && !unlinked && !noLine) return { shown: false, reason: TEXT.SHOW_NO_IDS };

      const found = new Set();
      const pages = [];
      dataPages.forEach((p, index) => {
        let here = 0;
        for (const line of Array.isArray(p && p.lines) ? p.lines : []) {
          if (line && ids.has(line.id) && !found.has(line.id) && lineToBox(line)) {
            found.add(line.id);
            here += 1;
          }
        }
        if (here) pages.push(Number.isFinite(p.page) ? p.page : index + 1);
      });
      if (!found.size && !unlinked && !noLine) return { shown: false, reason: TEXT.SHOW_NOT_FOUND };
      pages.sort((a, b) => a - b);
      if (!pages.length) pages.push(1);

      if (data !== state.source) resetFor(data);
      clearShown();
      state.shown = {
        ids: found,
        count: found.size,
        pages,
        onBack: options && typeof options.onBack === "function" ? options.onBack : null,
        scrollPending: !unlinked && !noLine,
        line: unlinked,
        noLine,
        heading: typeof options?.heading === "string" ? options.heading : "",
      };
      state.page = pages[0];
      const boxes = byId(IDS.BOXES);
      boxes?.replaceChildren();
      state.boxFor = new Map();
      clearPictures();

      const heading = byId(IDS.SHOW_HEADING);
      const back = byId(IDS.SHOW_BACK);
      if (heading) {
        heading.textContent = shownHeadingText();
        heading.hidden = false;
      }
      if (back) {
        if (options && typeof options.backLabel === "string" && options.backLabel) {
          back.dataset.defaultText = back.textContent;
          back.textContent = options.backLabel;
        }
        back.hidden = false;
      }
      if (noLine) window.MathPixLineFix?.wholeBehind?.();
      else if (isSimple()) {
        const pageInHeading = !state.shown.heading; // the default headings name the page; a note's does not
        window.MathPixLineFix?.open?.({ lineIds: [...found], noteId: options?.noteId || null, pageInHeading });
      }
      setSimpleIntroHidden(state.noPage);
      const drawing = render();
      const mine = state.shown;
      if (options?.focus !== false) {
        // LT-16b: the heading goes to the top of the window, so the view fits under it. Again once the page is drawn,
        // for a page that was too short to scroll that far at once.
        const toTop = isSimple();
        heading?.focus({ preventScroll: true });
        if (toTop) headingToTop();
        else headingIntoView();
      }
      // LT-21: read after the page's own move and before the drawing can end; the listeners go when it has.
      mine.left = leftAt();
      watchReader(mine);
      const again = options?.focus !== false && isSimple();
      drawing
        .then(() => window.MathPixLineFix?.whenPreviewed?.())
        .then(() => {
          if (again && state.shown === mine && !readerMoved(mine)) headingToTop();
        })
        .finally(() => unwatchReader(mine));
      return { shown: true, pages: pages.slice(), count: found.size };
    } catch (e) {
      logWarn("showLines failed", e);
      return { shown: false, reason: TEXT.SHOW_NO_DATA };
    }
  }

  /** Drop the kept ids, the rings and the label, and hide the heading and the back button. Never throws. */
  function clearShown() {
    try {
      unwatchReader(state.shown); // LT-21: another line, or none
      state.shown = null;
      removeRing();
      window.MathPixLineFix?.close?.();
      window.MathPixReviewNotes?.detach?.(); // LT-13c
      setSimpleIntroHidden(state.noPage); // LT-16b: the person has left the view
      const simple = isSimple();
      let removed = 0;
      for (const el of byId(IDS.BOXES)?.querySelectorAll(`.${BOX_SHOWN_CLASS}`) || []) {
        // LT-7: the simple tab has no box of its own to leave behind.
        if (simple) {
          el.remove();
          removed += 1;
          continue;
        }
        el.classList.remove(BOX_SHOWN_CLASS);
        el.querySelector(`.${SHOWN_LABEL_CLASS}`)?.remove();
      }
      watchShownLabel(); // no label is left: stop watching, and give back any room made for it
      if (removed) byId(IDS.STAGE)?.setAttribute("aria-label", figureName(0));
      const heading = byId(IDS.SHOW_HEADING);
      if (heading) {
        heading.hidden = true;
        heading.textContent = "";
      }
      const back = byId(IDS.SHOW_BACK);
      if (back) {
        back.hidden = true;
        if (back.dataset.defaultText !== undefined) {
          back.textContent = back.dataset.defaultText;
          delete back.dataset.defaultText;
        }
      }
    } catch (e) {
      logWarn("clearShown failed", e);
    }
  }

  /** LT-13c: change the shown heading's words (a note dismissed, or renumbered). Moves no focus, says nothing. */
  function setShownHeading(text) {
    if (!state.shown || typeof text !== "string" || !text) return;
    state.shown.heading = text;
    updateShownHeading();
  }

  /** The back button: clear this module's state first, then hand back to whoever asked. */
  function onShowBack() {
    const onBack = state.shown && state.shown.onBack;
    clearShown();
    if (!onBack) return;
    try {
      onBack();
    } catch (e) {
      logWarn("onBack threw", e);
    }
  }

  function wirePanel() {
    const panel = byId(IDS.PANEL);
    if (!panel || panel.dataset.pageCheckWired === "true") return;
    panel.dataset.pageCheckWired = "true";
    // LT-7: the simple tab's introduction follows the ties. Adding the same listener twice adds it once.
    const tiesChanged = window.MathPixShowOnPage?.CHANGE_EVENT;
    if (tiesChanged) document.addEventListener(tiesChanged, updateSimpleIntro);
    byId(IDS.PREV)?.addEventListener("click", () => goTo(-1));
    byId(IDS.NEXT)?.addEventListener("click", () => goTo(1));
    byId(IDS.PICTURES_HOLDER)?.addEventListener("click", onListClick);
    byId(IDS.BACK)?.addEventListener("click", backToList);
    byId(IDS.SHOW_BACK)?.addEventListener("click", onShowBack);
    byId(IDS.PICK_GROUP)?.addEventListener("change", onPickChange);
    byId(IDS.PICK_CLEAR)?.addEventListener("click", onPickClear);
    byId(IDS.TYPE_ACCEPT)?.addEventListener("click", onTypeAccept);
    byId(IDS.TYPE_CANCEL)?.addEventListener("click", onTypeCancel);
    state.observer = new MutationObserver(onShown);
    state.observer.observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  }

  function unwirePanel() {
    state.observer?.disconnect();
    state.observer = null;
    state.labelObserver?.disconnect();
    state.labelObserver = null;
    state.seq += 1;
    resetFor(null);
    state.renderPromise = Promise.resolve();
  }

  /** The draw in progress (or the last one): resolves when the page and its boxes are on screen. */
  function whenRendered() {
    return state.renderPromise;
  }

  window.MathPixPageCheck = Object.freeze({
    stamp,
    unstamp,
    isOn,
    isTrialOn,
    whenRendered,
    showLines,
    clearShown,
    setShownHeading,
    IDS,
    // TB-4: the answers and their place in the session ZIP
    SAVED_PATH,
    SAVED_FORMAT,
    PICK_VALUES,
    picksForSession,
    beginRestore,
    carryRaw,
    restoreSaved,
    savedText,
  });
  logDebug("MathPixPageCheck loaded");
})();
