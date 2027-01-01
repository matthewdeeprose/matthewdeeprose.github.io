/**
 * @fileoverview The "Original page" tab (TB-1, TB-2, LT-3a, LT-7): stamps the tab and panel into the Resume tab
 *   strip while "Show on page" is on, draws one page of the handwritten original in the panel, with Previous page
 *   and Next page, and outlines the lines a caller asked to see.
 * @module MathPixPageCheck
 *
 * With the switch off (MATHPIX_CONFIG.MMD_PREVIEW.isShowOnPageOn() is false) stamp() adds nothing to the document.
 * The switch is on by default. The tab and the panel are held in <template> elements in tools.html, so with the
 * switch off no query in the page can find them.
 *
 * Who calls stamp(): the session restorer's registerPageCheckTab() (session-restorer-init.js), which
 * switchTab calls first, so the restorer finds the tab and wires it like every other Resume tab. stamp() is
 * idempotent.
 *
 * TB-2: nothing is drawn until the panel is shown (a MutationObserver on the panel's hidden attribute, put
 * there by stamp()), so a restore costs nothing extra. The page comes from the restored session's
 * confidenceData ({ linesData, pdfBlob }), drawn with pdf.js into this panel's own canvas. This never reuses
 * PDFConfidenceVisualiser (fixed ids, its own live region). A box is a positioned outline in percentages of
 * the page, so it follows the picture at any width. Only shown lines get a box.
 *
 * TB-9 (30 December 2026): the picture questions trial that this module also held (TB-3 to TB-8) is gone. A
 * session ZIP may still hold its answers in metadata/page-checks.json. That file is never read or shown: it is
 * held as text and written back unchanged when the session is saved.
 *
 * @accessibility Nothing is spoken. No announce(), no live region, no toast. The tab's own name and selected
 *   state are what a screen reader reads, as for every other Resume tab. A page change is not announced: the
 *   picture's text alternative and the visible "Page N of M" change. Showing lines moves focus once to the
 *   view's heading.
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
    AFTER_TAB: "resume-tab-mmd",
    AFTER_PANEL: "resume-panel-ai",
    MESSAGE: "resume-page-check-message",
    VIEWER: "resume-page-check-viewer",
    PREV: "resume-page-check-prev",
    NEXT: "resume-page-check-next",
    PAGE_LABEL: "resume-page-check-page-label",
    STAGE: "resume-page-check-stage",
    CANVAS: "resume-page-check-canvas",
    BOXES: "resume-page-check-boxes",
    // LT-3a: showing a tie's lines
    SHOW_HEADING: "resume-page-check-show-heading",
    SHOW_BACK: "resume-page-check-show-back",
    // LT-7: the introduction, which follows the open session
    INTRO: "resume-page-check-intro",
  });

  // LT-7: the introduction's words.
  const INTRO_TEXT = Object.freeze({
    START: "See the page your text came from.",
    HOW: "Choose Show on page on a note, or Show this line on page in the editor, and the matching lines are outlined here.",
    NO_TIES: "This text has no links to the page yet. They are made when you correct it with AI.",
  });

  const SAVED_PATH = "metadata/page-checks.json";

  const BOX_CLASS = "page-check-box";
  const BOX_SHOWN_CLASS = "page-check-box-shown"; // LT-3a: a box that is one of the shown tie's lines
  const SHOWN_LABEL_CLASS = "page-check-shown-label";
  const LABEL_GAP_REM = 0.25; // LT-14: between the label and the outline round the shown lines
  // LT-13b: the outline is drawn OUTSIDE the shown lines, so it never covers them: 0.3rem of ring and a 0.2rem halo.
  const RING_CLASS = "page-check-ring";
  const RING_ID = "resume-page-check-ring";
  const RING_REACH_REM = 0.5;
  const FIX_CANVAS_PX = 2400; // LT-13b: the page is drawn this wide while a line is fixed, so its cut-out is sharp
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
    // LT-3a: showing a tie's lines on the page
    LABEL_ONE: "Matching line",
    LABEL_MANY: "Matching lines",
    SHOW_NO_SWITCH: "The page check is not switched on.",
    SHOW_NO_DATA: "There is no page picture data for this session.",
    SHOW_NO_IDS: "No line was given to show.",
    SHOW_NOT_FOUND: "None of those lines is on a page.",
  });

  let loggedEffectiveValue = false;

  function configSays(name) {
    const cfg = window.MATHPIX_CONFIG && window.MATHPIX_CONFIG.MMD_PREVIEW;
    return !!cfg && typeof cfg[name] === "function" && cfg[name]() === true;
  }

  /** LT-7: is the tab wanted at all (Show on page)? */
  const isOn = () => configSays("isShowOnPageOn");

  /** Is the tab's panel in the page now? */
  const inPage = () => Boolean(document.getElementById(IDS.PANEL));

  /** LT-7: the introduction, true to the open session. Plain text, not a live region. */
  function updateIntro() {
    const intro = document.getElementById(IDS.INTRO);
    if (!intro) return;
    const linked = window.MathPixShowOnPage?.hasTies?.() === true;
    const text = `${INTRO_TEXT.START} ${linked ? INTRO_TEXT.HOW : INTRO_TEXT.NO_TIES}`;
    if (intro.textContent !== text) intro.textContent = text;
  }

  /** LT-10: with no page picture the tab leaves its introduction out: it tells how to see a page there is none of.
   * LT-16b: and while a line is shown, the person has arrived, so the words go too (the Review notes button stays). */
  function setIntroHidden(noPage) {
    if (!inPage()) return;
    state.noPage = noPage;
    const intro = document.getElementById(IDS.INTRO);
    if (intro) intro.hidden = noPage || Boolean(state.shown);
  }

  /** LT-16b: the view's heading at the top of the window, at once. */
  function headingToTop() {
    byId(IDS.SHOW_HEADING)?.scrollIntoView({ block: "start", behavior: "instant" });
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

  /**
   * Put the tab second, after the Text tab (MS-3), and the panel after the AI panel, once. Does nothing when the switch is off,
   * when either template or either anchor is missing, or when the tab is already stamped.
   * @returns {boolean} true when the tab and the panel are in the page after the call
   */
  function stamp() {
    const on = isOn();
    if (!loggedEffectiveValue) {
      loggedEffectiveValue = true;
      logInfo("Page check tab is", on ? "on" : "off");
    }
    if (!on) return false;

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

    if (!document.getElementById(IDS.TAB)) {
      afterTab.after(tabTemplate.content.cloneNode(true));
    }
    if (!document.getElementById(IDS.PANEL)) {
      afterPanel.after(panelTemplate.content.cloneNode(true));
    }
    updateIntro();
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
    // LT-3a: a tie's lines being shown: { ids: Set, count, pages: number[], onBack, scrollPending }. Survives page turns.
    shown: null,
    labelObserver: null, // LT-14: puts the shown label right again when the page or the label changes size
    noPage: false, // LT-16b: what setIntroHidden was last told, so the introduction comes back as it was
  };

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

  /** Draw a box for each shown line of this page. Returns how many. */
  function drawBoxes(pageData) {
    const holder = byId(IDS.BOXES);
    if (!holder) return 0;
    holder.replaceChildren();
    if (!pageData || !pageData.page_width || !pageData.page_height) return 0;
    const lines = Array.isArray(pageData.lines) ? pageData.lines : [];
    const frag = document.createDocumentFragment();
    let count = 0;
    let labelled = false; // LT-3a: one label, on the first shown box of this page
    for (const line of lines) {
      const b = lineToBox(line);
      if (!b) continue;
      if (!(state.shown && line && state.shown.ids.has(line.id))) continue;
      const el = document.createElement("div");
      el.className = BOX_CLASS;
      el.classList.add(BOX_SHOWN_CLASS);
      if (!labelled) {
        labelled = true;
        const tag = document.createElement("span");
        tag.className = SHOWN_LABEL_CLASS;
        tag.textContent = shownLabelText(state.shown.count);
        el.appendChild(tag);
      }
      el.style.left = `${(b.x / pageData.page_width) * 100}%`;
      el.style.top = `${(b.y / pageData.page_height) * 100}%`;
      el.style.width = `${(b.w / pageData.page_width) * 100}%`;
      el.style.height = `${(b.h / pageData.page_height) * 100}%`;
      frag.appendChild(el);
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
    const outlined = count ? `, with ${count} matching ${count === 1 ? "line" : "lines"} outlined` : "";
    return `Page ${state.page} of ${state.numPages} of the original${outlined}`;
  }

  async function renderCurrent(token) {
    const data = state.source;
    setIntroHidden(!data || !data.pdfBlob);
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
    updateIntro();
    const data = getConfidenceData();
    if (data !== state.source) resetFor(data);
    window.MathPixLineFix?.refresh?.(); // LT-13b: an Undo on the Text tab shows in the box
    window.MathPixReviewNotes?.sync?.(); // LT-13c: the note's number, and whether its line is still there
    render();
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
    byId(IDS.STAGE)?.setAttribute("aria-label", `Page ${state.page} of ${state.numPages} of the original, being drawn`);
    render();
  }

  // ============================================================================
  // THE SAVED PAGE-CHECKS FILE, CARRIED UNCHANGED
  // ============================================================================
  //
  // metadata/page-checks.json held the answers of the picture questions trial. Nothing reads it now. A person's
  // file is never dropped silently: the restorer hands its text to carryRaw, and the total downloader writes
  // savedText() back. The text belongs to one restored session and is not kept in the browser's own storage.

  let carriedRaw = null; // the file as the ZIP held it
  let carriedOwner = null; // the restored session it belongs to

  const currentOwner = () => window.getMathPixSessionRestorer?.()?.restoredSession || null;

  /** A different restored session starts with nothing carried. */
  function ownCarried() {
    const now = currentOwner();
    if (carriedOwner !== now) {
      carriedRaw = null;
      carriedOwner = now;
    }
  }

  /** A new restore starts with nothing carried; what is carried next belongs to the session just restored. */
  function beginRestore(session) {
    carriedRaw = null;
    carriedOwner = session === undefined ? currentOwner() : session;
  }

  /** Keep the file exactly as the ZIP held it, to be written back unchanged. */
  function carryRaw(text) {
    ownCarried();
    carriedRaw = typeof text === "string" && text ? text : null;
  }

  /** The text of metadata/page-checks.json for the session being saved, or null when nothing is to be written. */
  function savedText() {
    ownCarried();
    return carriedRaw;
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
   *   this show only; noteId (LT-13b) is the note the person came from; unlinkedLine (LT-13b) opens the fix view for a
   *   note's line that has no link, with no ids and nothing outlined; heading (LT-13c) replaces the heading's words;
   *   noLine (LT-13c) shows the heading and back button with no line and no fix view; focus: false (LT-13c) draws
   *   again without moving focus
   * @returns {{shown: boolean, reason?: string, pages?: number[], count?: number}}
   */
  function showLines(lineIds, options) {
    try {
      if (!isOn()) return { shown: false, reason: TEXT.SHOW_NO_SWITCH };
      const data = getConfidenceData();
      const dataPages = data && data.linesData && data.linesData.pages;
      if (!data || !Array.isArray(dataPages)) return { shown: false, reason: TEXT.SHOW_NO_DATA };
      const ids = new Set((Array.isArray(lineIds) ? lineIds : []).filter((id) => typeof id === "string" && id));
      const unlinked = inPage() && Number.isInteger(options?.unlinkedLine) && options.noteId ? options.unlinkedLine : null;
      const noLine = inPage() && options?.noLine === true;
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
      byId(IDS.BOXES)?.replaceChildren();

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
      else if (inPage()) {
        const pageInHeading = !state.shown.heading; // the default headings name the page; a note's does not
        window.MathPixLineFix?.open?.({ lineIds: [...found], noteId: options?.noteId || null, pageInHeading });
      }
      setIntroHidden(state.noPage);
      const drawing = render();
      const mine = state.shown;
      if (options?.focus !== false) {
        // LT-16b: the heading goes to the top of the window, so the view fits under it. Again once the page is drawn,
        // for a page that was too short to scroll that far at once.
        heading?.focus({ preventScroll: true });
        headingToTop();
      }
      // LT-21: read after the page's own move and before the drawing can end; the listeners go when it has.
      mine.left = leftAt();
      watchReader(mine);
      const again = options?.focus !== false;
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
      setIntroHidden(state.noPage); // LT-16b: the person has left the view
      let removed = 0;
      for (const el of byId(IDS.BOXES)?.querySelectorAll(`.${BOX_SHOWN_CLASS}`) || []) {
        el.remove();
        removed += 1;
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
    // LT-7: the introduction follows the ties. Adding the same listener twice adds it once.
    const tiesChanged = window.MathPixShowOnPage?.CHANGE_EVENT;
    if (tiesChanged) document.addEventListener(tiesChanged, updateIntro);
    byId(IDS.PREV)?.addEventListener("click", () => goTo(-1));
    byId(IDS.NEXT)?.addEventListener("click", () => goTo(1));
    byId(IDS.SHOW_BACK)?.addEventListener("click", onShowBack);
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
    whenRendered,
    showLines,
    clearShown,
    setShownHeading,
    IDS,
    // The saved page-checks file and its place in the session ZIP
    SAVED_PATH,
    beginRestore,
    carryRaw,
    savedText,
  });
  logDebug("MathPixPageCheck loaded");
})();
