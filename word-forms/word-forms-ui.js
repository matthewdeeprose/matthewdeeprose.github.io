/**
 * Word forms - the page controller (WF-3)
 *
 * The Word forms mode of tools.html, built to
 * openrouter-embed/docs/tool-calling/word-forms/wf-3-wireframe.md:
 *   1 Choose a .docx  ->  Check this form  ->  2 What we found  ->  3 The plan (Agree and build | Stop)
 *   ->  4 Your new form (checks, Download, what to do before sending it).
 * Each step's section appears only when it is reached, and choosing a new file resets everything after step 1.
 *
 * Only this file and word-forms.css load on every page. `init` loads the tool registry, the tool runner and the six
 * word-forms-*.js files on the first switch to the tool, unless they are already there (the dev loader has them
 * under ?dev=1). It returns false, and the tool says so, if one would not load.
 *
 * The model is Foundry `azure-openai/gpt-6.1-terra` and nothing else: there is no fallback to any other model. If the
 * person is not signed in to Foundry, Check this form explains that and points to the Set Up tool.
 *
 * Agree builds the agreed specification by code (`WordForms.buildDocx`, then `verifyDocx`): no second model call.
 *
 * WF-14e: Fill in this form, beside Check this form, opens the fill-in path (word-forms-fill-ui.js, loaded by LOAD_ORDER with
 * the map, places, write and fill-items files). It needs no provider and calls no model. It speaks and reports through this
 * file's speak() and reportError(), handed to it as FILL_HOOKS.
 *
 * SPEECH: one status line per step change, through window.accessibilityHelpers (resolved at call time), and a failure
 * through notifyError. Nothing here creates or writes to a live region, and nothing is announced for the initial
 * state. The visible status paragraph is a plain element with no role.
 *
 * FOCUS: after Check this form finishes, focus moves to the step 2 heading; after Agree and build, to the step 4
 * heading; after Stop, to the one-line message under the plan. Cancel and the buttons that start work stay focusable
 * while busy (`aria-disabled` plus a re-entry guard, never `disabled`).
 *
 * @version 1.0.0 (WF-3)
 * @date 4 November 2026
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error(`[WordFormsUI] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn(`[WordFormsUI] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log(`[WordFormsUI] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log(`[WordFormsUI] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  /** The one model this tool uses. There is no fallback. */
  const MODEL_ID = "azure-openai/gpt-6.1-terra";
  const OUTPUT_TOKEN_LIMIT = 16000;

  /** WF-8d (owner's ruling 34): the one model on the OpenRouter route. There is no picker. */
  const OPENROUTER_MODEL_ID = "openai/gpt-6.1-terra";

  /**
   * WF-8d (rulings 35 and 36): the privacy policy every OpenRouter request carries. Not `allow_fallbacks: false`: a fallback among
   * the endpoints this policy admits is still private, and turning fallbacks off would stop the tool whenever one host is busy.
   */
  const OPENROUTER_PROVIDER = Object.freeze({ zdr: true, data_collection: "deny", require_parameters: true });

  /** Where a check goes. Neither route is ever a fallback for the other. */
  const ROUTE = Object.freeze({ FOUNDRY: "foundry", OPENROUTER: "openrouter", NONE: "none" });
  const OPENROUTER_KEY_STORAGE = "openrouter_api_key";

  /** The files `init` loads when they are not already present, in dependency order. */
  const LOAD_ORDER = Object.freeze([
    { src: "openrouter-embed/openrouter-embed-tools-registry.js", ready: () => !!(window.EmbedTools && typeof window.EmbedTools.defineToolkit === "function") },
    { src: "openrouter-embed/openrouter-embed-tools-runner.js", ready: () => !!(window.EmbedTools && typeof window.EmbedTools.session === "function") },
    { src: "word-forms/word-forms-read.js", ready: () => !!(window.WordForms && window.WordForms.readDocx) },
    { src: "word-forms/word-forms-audit.js", ready: () => !!(window.WordForms && window.WordForms.runAudit) },
    { src: "word-forms/word-forms-spec.js", ready: () => !!(window.WordForms && window.WordForms.validateSpec) },
    { src: "word-forms/word-forms-build.js", ready: () => !!(window.WordForms && window.WordForms.buildDocx) },
    { src: "word-forms/word-forms-verify.js", ready: () => !!(window.WordForms && window.WordForms.verifyDocx) },
    { src: "word-forms/word-forms-tools.js", ready: () => !!(window.WordForms && window.WordForms.planForm) },
    // WF-14e: the fill-in path. No model and no provider: the map, the place resolver, the writer, the items and words, the page script.
    { src: "word-forms/word-forms-map.js", ready: () => !!(window.WordForms && window.WordForms.buildFillMap) },
    { src: "word-forms/word-forms-places.js", ready: () => !!(window.WordForms && window.WordForms.resolvePlaces) },
    { src: "word-forms/word-forms-write.js", ready: () => !!(window.WordForms && window.WordForms.writeAnswers) },
    { src: "word-forms/word-forms-fill-items.js", ready: () => !!(window.WordForms && window.WordForms.fillItems) },
    { src: "word-forms/word-forms-fill-ui.js", ready: () => !!(window.WordFormsFillUI && typeof window.WordFormsFillUI.open === "function") },
  ]);

  const ELEMENT_IDS = Object.freeze({
    app: "word-forms-app",
    dropArea: "word-forms-drop-area",
    fileInput: "word-forms-file-input",
    fileName: "word-forms-file-name",
    check: "word-forms-check",
    fill: "word-forms-fill-start",
    cancel: "word-forms-cancel",
    providerLine: "word-forms-provider-line",
    providerNotice: "word-forms-provider-notice",
    privacy: "word-forms-privacy",
    status: "word-forms-status",
    error: "word-forms-error",
    found: "word-forms-found",
    foundHeading: "word-forms-step2",
    foundList: "word-forms-found-list",
    planSection: "word-forms-plan-section",
    plan: "word-forms-plan",
    agree: "word-forms-agree",
    stop: "word-forms-stop",
    stopped: "word-forms-stopped",
    stoppedText: "word-forms-stopped-text",
    different: "word-forms-different",
    built: "word-forms-built",
    builtHeading: "word-forms-step4",
    checks: "word-forms-checks",
    allowed: "word-forms-allowed",
    allowedSummary: "word-forms-allowed-summary",
    allowedList: "word-forms-allowed-list",
    download: "word-forms-download",
    downloadText: "word-forms-download-text",
    delivery: "word-forms-delivery",
    progress: "word-forms-progress",
    progressTotal: "word-forms-progress-total-clock",
    progressList: "word-forms-progress-list",
  });

  /**
   * WF-7e (owner's ruling 37): the "Run progress" step list. Four rows, in this order. A row's `data-step` is the planForm stage that
   * starts it; `check` and `plan` are the runner's own stage names. The list is static text and is never spoken (ruling 27).
   */
  const STEP_ORDER = Object.freeze(["read", "plan", "check", "repair"]);
  const STATUS = Object.freeze({
    WAITING: "waiting",
    WORKING: "working",
    DONE: "done",
    NOT_NEEDED: "notneeded",
    STOPPED: "stopped",
    CANCELLED: "cancelled",
    NOT_RUN: "notrun",
  });
  const STATUS_WORDS = Object.freeze({
    [STATUS.WAITING]: "Waiting",
    [STATUS.WORKING]: "Working",
    [STATUS.DONE]: "Done",
    [STATUS.NOT_NEEDED]: "Not needed",
    [STATUS.STOPPED]: "Stopped",
    [STATUS.CANCELLED]: "Cancelled",
    [STATUS.NOT_RUN]: "Not run",
  });
  /** Library icon names (checked with .claude/icon-check/check-icons.mjs). */
  const STATUS_ICONS = Object.freeze({
    [STATUS.WAITING]: "hourglass",
    [STATUS.WORKING]: "refresh",
    [STATUS.DONE]: "checkCircle",
    [STATUS.NOT_NEEDED]: "minus",
    [STATUS.STOPPED]: "error",
    [STATUS.CANCELLED]: "close",
    [STATUS.NOT_RUN]: "hourglass",
  });
  const ROW_SELECTORS = Object.freeze({
    status: ".mathpix-progress-status",
    icon: ".mathpix-progress-icon",
    clock: ".word-forms-queue-clock",
    detail: ".word-forms-queue-detail",
    sep: ".word-forms-queue-sep",
  });
  /** The ways a run's list can end. */
  const RUN_END = Object.freeze({ DONE: "done", FAILED: "failed", CANCELLED: "cancelled" });
  /** Sub-lines: counts only, never any text from the form. */
  const DETAIL_LINES = Object.freeze({
    read: (step) => (step.page > 0 ? `Page ${step.page} of ${step.pages} read` : ""),
    repair: (step) => `Try ${step.repair} of ${step.repairsMax}`,
  });
  const PROGRESS_TICK_MS = 1000;
  const SECONDS_PER_MINUTE = 60;
  const SECONDS_PAD = 2;

  /** Added to the drop zone's wrapper while a file is dragged over it. Declared in word-forms.css. */
  const DRAG_ACTIVE_CLASS = "word-forms-drag-active";
  const DRAG_EVENT_TYPES = Object.freeze(["dragenter", "dragover", "drop"]);

  const DOCX_EXTENSION = ".docx";
  const OUTPUT_SUFFIX = "-accessible";
  const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  const MESSAGES = Object.freeze({
    noFile: "No file chosen",
    notDocx: "That file is not a Word document (.docx). Open it in Word, save it as a Word Document (.docx), and choose that file.",
    needFile: "Choose a Word file (.docx) first.",
    notSignedIn:
      "Word forms needs a Microsoft Foundry sign-in or an OpenRouter key, and this browser has neither. Open the Set Up tool, sign in to Microsoft Foundry or add an OpenRouter key, then come back and check your form.",
    // WF-8d (ruling 36). Nothing was sent: OpenRouter refused before any model saw the form.
    noPrivateHostWithFoundry: "No private service is available for this model right now. Nothing was sent. Try again later, or use Foundry.",
    noPrivateHost: "No private service is available for this model right now. Nothing was sent. Try again later.",
    checking: "Checking your form. This can take a minute or two.",
    cancelled: "Cancelled. Your form was not changed.",
    building: "Building your new form.",
    stopped: "You stopped here, so your form was not changed. You can convert it yourself, or choose a different form.",
    checkStopped: "The check stopped before it finished, so there is no plan. Your form was not changed.",
    costStopped: "The check reached its spending limit for one form before it finished, so there is no plan. Your form was not changed. Trying again will spend again, so convert this form by hand or ask for help.",
    specRejected: "The plan the assistant wrote did not pass the checks, so nothing was built. Your form was not changed. You can check it again.",
    buildFailed: "The new form could not be built, so nothing is offered for download. Your form was not changed.",
    notVerified: "The new form did not pass every check, so it is not offered for download. Your form was not changed.",
    noProblems: "No problems found.",
    // WF-14e: the fill-in code did not load (a load that failed outright already stops the tool from opening).
    fillNotLoaded: "Part of this tool did not load, so it could not do that. Reload the page and try again. Your form was not changed.",
  });

  /** Person words, singular then plural, for what the verifier says the new form leaves out. A key not here becomes OTHER_KIND. */
  const OTHER_KIND = "other";
  const NOT_CARRIED_WORDS = Object.freeze({
    equations: Object.freeze(["equation", "equations"]),
    charts: Object.freeze(["chart", "charts"]),
    smartArt: Object.freeze(["SmartArt diagram", "SmartArt diagrams"]),
    objects: Object.freeze(["embedded object", "embedded objects"]),
    drawings: Object.freeze(["picture not stored in the file", "pictures not stored in the file"]),
    [OTHER_KIND]: Object.freeze(["other item", "other items"]),
  });

  /**
   * WF-6a (owner's ruling 25): person words, singular then plural, for each kind the final check forgave
   * (`verdict.parity.forgiven`), in the verifier's own key order. A key not here is never shown and never counted.
   */
  const FORGIVEN_WORDS = Object.freeze({
    typedMarker: Object.freeze(["typed bullet or number became a real list item", "typed bullets or numbers became real list items"]),
    orChoice: Object.freeze(['"A or B" line became a choice', '"A or B" lines became choices']),
    deleteNote: Object.freeze(['"delete as appropriate" note was dropped from a choice', '"delete as appropriate" notes were dropped from choices']),
    paired: Object.freeze(["rating line was laid out with each score beside its label", "rating lines were laid out with each score beside its label"]),
    linkWords: Object.freeze(['vague link, such as "here", now says where it goes', 'vague link words, such as "here", now say where the link goes']),
    captionPrefix: Object.freeze(['"Table N:" heading with no table under it lost its "Table N:"', '"Table N:" headings with no table under them lost their "Table N:"']),
    headerCell: Object.freeze(["header cell was left out of a table rebuilt as lines", "header cells were left out of tables rebuilt as lines"]),
    contentsPage: Object.freeze(["contents entry kept without its page number", "contents entries kept without their page numbers"]),
    itemInChoice: Object.freeze(["option label kept inside the choice that repeats it", "option labels kept inside the choices that repeat them"]),
    rowNumber: Object.freeze(["row number left out of a question line", "row numbers left out of question lines"]),
  });
  const ALLOWED_SUMMARY_TEXT = "What the check allowed";

  /** How the unmatched lines are located: words quoted from a block's start, and how many places are named before "N more". */
  const QUOTE_WORDS = 6;
  const MAX_PLACES = 3;

  /** Plain words for each check `verifyDocx` runs, used only when one does not pass. */
  const CHECK_LABELS = Object.freeze({
    "tables-structure": "table structure",
    "tables-header": "table header rows",
    "tables-fixed-widths": "table widths",
    "tables-centred": "table alignment",
    "tables-numbered-heading": "a heading or paragraph before each table",
    "no-italics": "no italic text",
    "no-whole-bold": "no whole-line bold used as headings",
    "headings-order": "heading order",
    "links-preserved": "links kept",
    "min-size": "text size",
    "response-lines-plain": "YES / NO lines as plain text",
    "no-controls": "no form controls",
    "no-blank-spacing": "no blank lines used as spacing",
    "document-settings": "document settings",
    "images-alt": "picture descriptions",
    "audit-clean": "the problem check on the new form",
    "tables-look": "table look",
  });

  const DELIVERY_STEPS = Object.freeze([
    "Open the new form in Word and read it through with a screen reader before you send it. Word does the final drawing of the page, so only a person can confirm it reads well.",
    "Arrow down through the document, reading each line.",
    "Tab through the document.",
    "Put the cursor directly on each response point.",
    "For each of these, note whether you heard the item wording, the way to respond, and the current state.",
  ]);
  const YES_NO_STEP =
    "Search the form for YES / NO. Yes / no questions are plain text, so nothing stops someone deleting both words; any line still showing both words has not been answered.";

  // ============================================================================
  // STATE
  // ============================================================================

  const state = {
    initialised: false,
    elements: null,
    loading: null,
    file: null,
    fileName: "",
    bytes: null,
    extraction: null,
    plan: null,
    busy: false,
    runId: 0,
    embed: null,
    downloadUrl: null,
    downloadName: "",
    progressTimer: null,
    progressStart: 0,
    /** The step list: each row's status, when it started (ms) and the rank of the furthest row reached (-1 before any). */
    rowStatus: {},
    rowStarted: {},
    furthest: -1,
  };

  // ============================================================================
  // HELPERS
  // ============================================================================

  const byId = (id) => document.getElementById(id);

  /** Looks every element up once; returns null, naming the first one missing. */
  function collectElements() {
    const found = {};
    for (const [key, id] of Object.entries(ELEMENT_IDS)) {
      const el = byId(id);
      if (!el) {
        logError(`element #${id} is missing`);
        return null;
      }
      found[key] = el;
    }
    return found;
  }

  /** The shared announcer, resolved at call time and never cached. */
  function speak(text) {
    const announcer = window.accessibilityHelpers;
    if (!announcer || typeof announcer.announce !== "function") return;
    announcer.announce(text, "polite");
  }

  /** A failure a person has to read: stays on screen until dismissed, spoken once. */
  function reportError(text) {
    state.elements.error.textContent = text;
    state.elements.error.hidden = false;
    if (typeof window.notifyError === "function") window.notifyError(text);
  }

  function clearError() {
    state.elements.error.textContent = "";
    state.elements.error.hidden = true;
  }

  function setStatus(text) {
    state.elements.status.textContent = text;
  }

  /** `aria-disabled` plus a re-entry guard: the control stays focusable. */
  function setBusyControl(button, busy) {
    if (busy) button.setAttribute("aria-disabled", "true");
    else button.removeAttribute("aria-disabled");
  }

  const isBusyControl = (button) => button.getAttribute("aria-disabled") === "true";

  function focusSoon(element) {
    if (!element) return;
    // A heading is not in the tab order; it takes focus programmatically only.
    if (!element.hasAttribute("tabindex") && !/^(BUTTON|INPUT|A)$/.test(element.tagName)) element.setAttribute("tabindex", "-1");
    element.focus();
  }

  function baseName(name) {
    const stem = name.replace(/\.[^.]*$/, "");
    return stem || "form";
  }

  function revokeDownload() {
    if (state.downloadUrl) {
      URL.revokeObjectURL(state.downloadUrl);
      state.downloadUrl = null;
    }
    state.downloadName = "";
    // The label goes in its own span, so the icon beside it survives.
    const label = state.elements && state.elements.downloadText;
    if (label) label.textContent = "Download";
  }

  // ----------------------------------------------------------------------------
  // The "Run progress" step list (WF-7e). Static text: no live attribute, no announcer call.
  // ----------------------------------------------------------------------------

  const elapsedText = (seconds) => `${Math.floor(seconds / SECONDS_PER_MINUTE)}:${String(seconds % SECONDS_PER_MINUTE).padStart(SECONDS_PAD, "0")}`;

  /** "12 seconds" or "1 minute 5 seconds": the plain words a finished row and the total carry. */
  function durationWords(ms) {
    const total = Math.floor(Math.max(0, ms) / PROGRESS_TICK_MS);
    if (total < 1) return "under a second";
    const minutes = Math.floor(total / SECONDS_PER_MINUTE);
    const seconds = total % SECONDS_PER_MINUTE;
    const parts = [];
    if (minutes > 0) parts.push(`${minutes} ${minutes === 1 ? "minute" : "minutes"}`);
    if (seconds > 0) parts.push(`${seconds} ${seconds === 1 ? "second" : "seconds"}`);
    return parts.join(" ");
  }

  const rowOf = (key) => state.elements.progressList.querySelector(`li[data-step="${key}"]`);

  /** One row's status word, data-status and icon; an icon swap is repopulated (the state-swap rule). */
  function setRowStatus(key, status, text) {
    const row = rowOf(key);
    if (!row) return;
    state.rowStatus[key] = status;
    row.dataset.status = status;
    row.querySelector(ROW_SELECTORS.status).textContent = text === undefined ? STATUS_WORDS[status] : text;
    const icon = row.querySelector(ROW_SELECTORS.icon);
    if (!icon || icon.getAttribute("data-icon") === STATUS_ICONS[status]) return;
    icon.setAttribute("data-icon", STATUS_ICONS[status]);
    if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(icon);
  }

  /** The row's sub-line (counts only). An empty text hides its hidden separator too, so no stray comma is read. */
  function setRowDetail(key, text) {
    const row = rowOf(key);
    const detail = row && row.querySelector(ROW_SELECTORS.detail);
    if (!detail) return;
    detail.textContent = text;
    const seps = row.querySelectorAll(ROW_SELECTORS.sep);
    seps[seps.length - 1].hidden = text === "";
  }

  const setRowClock = (key, text) => {
    const row = rowOf(key);
    if (row) row.querySelector(ROW_SELECTORS.clock).textContent = text;
  };

  function tickMeter() {
    const now = Date.now();
    STEP_ORDER.forEach((key) => {
      if (state.rowStatus[key] === STATUS.WORKING) setRowClock(key, elapsedText(Math.floor((now - state.rowStarted[key]) / PROGRESS_TICK_MS)));
    });
    state.elements.progressTotal.textContent = elapsedText(Math.floor((now - state.progressStart) / PROGRESS_TICK_MS));
  }

  function startRow(key) {
    state.rowStarted[key] = Date.now();
    setRowStatus(key, STATUS.WORKING);
    setRowClock(key, elapsedText(0));
  }

  /** A row that ends takes its status; a finished one also says how long it took, in words. Its running clock goes. */
  function endRow(key, status) {
    const took = status === STATUS.DONE && state.rowStarted[key] ? `${STATUS_WORDS[status]} in ${durationWords(Date.now() - state.rowStarted[key])}` : undefined;
    setRowStatus(key, status, took);
    setRowClock(key, "");
  }

  /**
   * One report from planForm. A stage starting marks every earlier row Done; a row never goes backwards, so the second check after
   * a repair changes nothing. A report for the furthest row only refreshes its sub-line. Counts only: no form text is ever used.
   */
  function showStep(step) {
    const rank = step ? STEP_ORDER.indexOf(step.stage) : -1;
    if (rank < 0 || rank < state.furthest) return;
    if (rank > state.furthest) {
      STEP_ORDER.slice(0, rank).forEach((key) => {
        if (state.rowStatus[key] === STATUS.WORKING) endRow(key, STATUS.DONE);
        else if (state.rowStatus[key] !== STATUS.DONE) setRowStatus(key, STATUS.DONE);
      });
      state.furthest = rank;
      startRow(step.stage);
    }
    if (DETAIL_LINES[step.stage]) setRowDetail(step.stage, DETAIL_LINES[step.stage](step));
  }

  function stopTimer() {
    if (state.progressTimer === null) return;
    clearInterval(state.progressTimer);
    state.progressTimer = null;
  }

  /** Shows the list with every row Waiting and starts the one interval. */
  function startMeter() {
    resetMeter();
    state.progressStart = Date.now();
    state.elements.progressTotal.textContent = elapsedText(0);
    state.elements.progress.hidden = false;
    showStep({ stage: "read", page: 0, pages: 1, repair: 0, repairsMax: 0 });
    state.progressTimer = setInterval(tickMeter, PROGRESS_TICK_MS);
  }

  /**
   * The run is over: the timer stops, the row that was working takes the end status, and the list STAYS on screen until the next run
   * starts, a new form is chosen or the person leaves the tool. On a finish, the fix row reads Not needed when no repair was sent. After
   * a stop or a cancel, a row the run never reached reads Not run. The total, like each finished row, becomes plain words.
   */
  function endMeter(outcome) {
    stopTimer();
    const ended = outcome === RUN_END.DONE ? STATUS.DONE : outcome === RUN_END.FAILED ? STATUS.STOPPED : STATUS.CANCELLED;
    STEP_ORDER.forEach((key) => {
      const status = state.rowStatus[key];
      if (status === STATUS.WORKING) endRow(key, ended);
      else if (status === STATUS.WAITING) setRowStatus(key, outcome === RUN_END.DONE ? STATUS.NOT_NEEDED : STATUS.NOT_RUN);
    });
    const total = state.elements.progressTotal;
    total.textContent = durationWords(Date.now() - state.progressStart);
    total.removeAttribute("aria-hidden");
  }

  /** Stops the timer and puts the list back to hidden with every row Waiting. Safe to call at any time. */
  function resetMeter() {
    stopTimer();
    const el = state.elements;
    if (!el) return;
    state.furthest = -1;
    state.rowStatus = {};
    state.rowStarted = {};
    el.progress.hidden = true;
    STEP_ORDER.forEach((key) => {
      setRowStatus(key, STATUS.WAITING);
      setRowDetail(key, "");
      setRowClock(key, "");
    });
    el.progressTotal.textContent = "";
    el.progressTotal.setAttribute("aria-hidden", "true");
  }

  /** Back to the empty state of steps 2 to 4 (and the status and error lines); step 1's file stays. */
  function resetAfterStep1() {
    const el = state.elements;
    el.found.hidden = true;
    el.planSection.hidden = true;
    el.built.hidden = true;
    el.stopped.hidden = true;
    el.foundList.replaceChildren();
    el.plan.replaceChildren();
    el.checks.textContent = "";
    hideAllowed();
    el.delivery.replaceChildren();
    el.agree.parentElement.hidden = false;
    setBusyControl(el.agree, false);
    setBusyControl(el.check, false);
    setBusyControl(el.fill, false);
    resetFill();
    el.cancel.hidden = true;
    resetMeter();
    revokeDownload();
    clearError();
    setStatus("");
    state.plan = null;
    state.busy = false;
  }

  // ============================================================================
  // LOADING
  // ============================================================================

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const tag = document.createElement("script");
      tag.src = src;
      tag.async = false;
      tag.onload = () => resolve();
      tag.onerror = () => reject(new Error(`${src} did not load`));
      document.head.appendChild(tag);
    });
  }

  /** Loads, in order, whichever of the Word forms files are not already present. */
  async function loadDependencies() {
    for (const file of LOAD_ORDER) {
      if (file.ready()) continue;
      await loadScript(file.src);
      if (!file.ready()) logWarn(`${file.src} loaded but did not publish what was expected`);
    }
    const WF = window.WordForms;
    return !!(WF && WF.readDocx && WF.runAudit && WF.planForm && WF.describePlan && WF.buildDocx && WF.verifyDocx);
  }

  // ============================================================================
  // SIGN-IN AND THE MODEL
  // ============================================================================

  /** The same two signals Set Up uses: an Entra sign-in, or a stored Foundry token. */
  function isFoundryReachable() {
    try {
      const auth = window.EntraAuth;
      if (auth && typeof auth.isSignedIn === "function" && auth.isSignedIn() === true) return true;
    } catch (error) {
      logWarn("EntraAuth.isSignedIn threw", error);
    }
    try {
      const token = localStorage.getItem("foundry-user-token");
      return typeof token === "string" && token.trim() !== "";
    } catch (error) {
      return false;
    }
  }

  /** True when an OpenRouter key is stored. The key itself is never read into a variable that outlives this test, logged or sent. */
  function hasOpenRouterKey() {
    try {
      const stored = localStorage.getItem(OPENROUTER_KEY_STORAGE);
      return typeof stored === "string" && stored.trim() !== "";
    } catch (error) {
      return false;
    }
  }

  /** WF-8g (ruling 39): the app's Active Provider ids, as ProviderSwitcher.getActive() returns them, and the route each one means. */
  const PROVIDER_ID = Object.freeze({ OPENROUTER: "openrouter", FOUNDRY: "azure-openai" });
  const PROVIDER_ROUTE = Object.freeze({ [PROVIDER_ID.OPENROUTER]: ROUTE.OPENROUTER, [PROVIDER_ID.FOUNDRY]: ROUTE.FOUNDRY });
  const PROVIDER_LABEL_FALLBACK = Object.freeze({ [PROVIDER_ID.OPENROUTER]: "OpenRouter", [PROVIDER_ID.FOUNDRY]: "Microsoft Foundry" });
  /** WF-8h (ruling 40): fills "doesn't support ___." in the shared notice's own sentence, saying what is missing for the ACTIVE provider. */
  const NOTICE_CAPABILITY_OPENROUTER = "Word forms until an OpenRouter key is added in Set Up";
  const NOTICE_CAPABILITY_FOUNDRY = "Word forms until you sign in to Foundry in Set Up";
  const NOTICE_CAPABILITY = Object.freeze({
    [PROVIDER_ID.OPENROUTER]: NOTICE_CAPABILITY_OPENROUTER,
    [PROVIDER_ID.FOUNDRY]: NOTICE_CAPABILITY_FOUNDRY,
  });
  const NOTICE_FOCUS_TARGET = "#word-forms-check";

  /** The Active Provider id. Without the switcher (not expected on tools.html) the switcher's own default applies. */
  function activeProviderId() {
    const switcher = window.ProviderSwitcher;
    if (switcher && typeof switcher.getActive === "function") return switcher.getActive();
    return PROVIDER_ID.OPENROUTER;
  }

  function providerLabel(id) {
    const switcher = window.ProviderSwitcher;
    if (switcher && typeof switcher.getKnown === "function") {
      const entry = switcher.getKnown().find((p) => p && p.id === id);
      if (entry && entry.label) return entry.label;
    }
    return PROVIDER_LABEL_FALLBACK[id] || id;
  }

  /** Can Word forms use this provider now? Its own two signals, not ProviderSwitcher.isAvailable (which counts Foundry's default proxy). */
  function isProviderUsable(id) {
    if (id === PROVIDER_ID.FOUNDRY) return isFoundryReachable();
    if (id === PROVIDER_ID.OPENROUTER) return hasOpenRouterKey();
    return false;
  }

  /** The provider that is not active, when it is one Word forms knows; null otherwise. */
  function otherProviderId(activeId) {
    if (activeId === PROVIDER_ID.OPENROUTER) return PROVIDER_ID.FOUNDRY;
    if (activeId === PROVIDER_ID.FOUNDRY) return PROVIDER_ID.OPENROUTER;
    return null;
  }

  /**
   * WF-8g (ruling 39, replacing ruling 33's choice). The route is the Active Provider's, read when it is asked for (Check, and the
   * page's own refresh). NONE when that provider cannot be used. Never a fallback to the other provider.
   */
  function chooseRoute() {
    const id = activeProviderId();
    return isProviderUsable(id) ? PROVIDER_ROUTE[id] : ROUTE.NONE;
  }

  /** The one plain line saying which provider a check will use. Static text: nothing here is announced. */
  function providerLineText(id) {
    return `This check uses ${providerLabel(id)}. Change it in Set Up, Active Provider.`;
  }

  /**
   * Renders the shared notice (its one-click switch) only when the active provider cannot be used and the other can; otherwise the
   * slot is empty (when neither can, Check says so with MESSAGES.notSignedIn, unchanged). The notice's own behaviour is the shared
   * helper's and is not altered here.
   */
  function refreshNotice(activeId) {
    const slot = state.elements.providerNotice;
    const other = otherProviderId(activeId);
    const needed = !isProviderUsable(activeId) && other !== null && isProviderUsable(other);
    slot.innerHTML = "";
    slot.hidden = true;
    if (!needed) return;
    const notice = window.ProviderMismatchNotice;
    if (!notice || typeof notice.render !== "function") {
      logWarn("ProviderMismatchNotice unavailable; Check will say Word forms cannot start");
      return;
    }
    const ok = notice.render(slot, {
      activeProvider: activeId,
      alternativeProvider: other,
      requiredCapabilities: NOTICE_CAPABILITY[activeId],
      focusAfterSwitch: NOTICE_FOCUS_TARGET,
    });
    slot.hidden = !ok;
  }

  /**
   * Writes the provider line, the notice and the privacy paragraph (shown only while OpenRouter is the active provider and usable). Nothing
   * here is announced: the switch that causes a change is in another tool.
   */
  function refreshRoute() {
    const el = state.elements;
    if (!el) return;
    const id = activeProviderId();
    el.providerLine.textContent = providerLineText(id);
    el.privacy.hidden = chooseRoute() !== ROUTE.OPENROUTER; // only while OpenRouter is the active provider AND usable, as ruling 35 had it
    refreshNotice(id);
  }

  /** `provider:changed`. A run in flight keeps the route it started with, and so keeps its page; it is refreshed when the run ends. */
  function onProviderChanged() {
    if (state.busy) return;
    refreshRoute();
  }

  /** Check was pressed with a provider that cannot be used and a notice offering the other one: the notice's text takes focus, read once. */
  function focusNotice() {
    const text = state.elements.providerNotice.querySelector("p");
    if (text) focusSoon(text);
  }

  /**
   * WF-8d (ruling 36): is this failure OpenRouter saying that no endpoint satisfies the privacy policy?
   * MEASURED (WF-8e, .claude/measurements/wf-8e-openrouter-terra-probe/q4.json): when no private host exists OpenRouter answers
   * HTTP 404 "No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy",
   * and the runner's reason is "the request failed: " plus that message. This matches only those words, in the runner's reason or
   * first error. Any other failure (a bare 404, "model not found", "No allowed providers ...") gets the generic failure message: the
   * safe direction, because a person is never told "no private service" for something else, and nothing is ever resent.
   */
  const NO_PRIVATE_HOST_PATTERN = /\bno endpoints found matching your data policy\b/i;

  function isNoPrivateHostFailure(result) {
    if (!result || result.ok) return false;
    const texts = [result.reason].concat(Array.isArray(result.errors) ? result.errors : []);
    return texts.some((value) => typeof value === "string" && NO_PRIVATE_HOST_PATTERN.test(value));
  }

  /** The embed for terra on the chosen route, built the way the app builds one: a holder element and a model id. */
  function createEmbed(route) {
    const holder = byId("word-forms-embed-holder") || document.createElement("div");
    if (!holder.id) {
      holder.id = "word-forms-embed-holder";
      holder.hidden = true;
      holder.setAttribute("aria-live", "off");
      document.body.appendChild(holder);
    }
    return new window.OpenRouterEmbed({
      containerId: holder.id,
      model: route === ROUTE.OPENROUTER ? OPENROUTER_MODEL_ID : MODEL_ID,
      max_tokens: OUTPUT_TOKEN_LIMIT,
      showNotifications: false,
      enableLogging: false,
      showStreamingProgress: false,
      announceContainer: false,
      systemPrompt: null,
    });
  }

  // ============================================================================
  // STEP 1: CHOOSING A FILE
  // ============================================================================

  async function pageCountOf(bytes) {
    try {
      const JSZip = window.JSZip;
      if (!JSZip) return null;
      const zip = await JSZip.loadAsync(bytes);
      const app = zip.file("docProps/app.xml");
      if (!app) return null;
      const match = /<Pages>(\d+)<\/Pages>/.exec(await app.async("string"));
      return match ? Number(match[1]) : null;
    } catch (error) {
      return null;
    }
  }

  /** Choosing a file with the picker. A drop reaches `takeFile` by the same road. */
  function onFileChosen() {
    const files = state.elements.fileInput.files;
    return takeFile(files && files[0]);
  }

  /** Whether a drag carries files (and not, say, selected text). */
  function dragHasFiles(event) {
    const types = event.dataTransfer && event.dataTransfer.types;
    return !!types && Array.prototype.indexOf.call(types, "Files") !== -1;
  }

  /**
   * A dropped file goes through exactly the path choosing one does. The input is kept in step with it (so a
   * later "choose a different form" and the browser's own state agree) where the browser lets a script set it.
   */
  function onDrop(event) {
    event.preventDefault();
    state.elements.dropArea.classList.remove(DRAG_ACTIVE_CLASS);
    const files = event.dataTransfer && event.dataTransfer.files;
    const file = files && files[0];
    if (!file) return;
    try {
      state.elements.fileInput.files = files;
    } catch (error) {
      logDebug("the file input could not be set from the drop", error);
    }
    return takeFile(file);
  }

  /** Binds the drop zone's wrapper (not the label, which flickers as the pointer crosses its children) and keeps the rest of the article from opening a file dropped beside it. */
  function bindDrop() {
    const el = state.elements;
    const area = el.dropArea;
    area.addEventListener("dragenter", (event) => {
      event.preventDefault();
      if (dragHasFiles(event)) area.classList.add(DRAG_ACTIVE_CLASS);
    });
    area.addEventListener("dragover", (event) => {
      event.preventDefault();
      if (!dragHasFiles(event)) return;
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      area.classList.add(DRAG_ACTIVE_CLASS);
    });
    area.addEventListener("dragleave", (event) => {
      // Only when the pointer has really left the box, not when it crosses between its own children.
      if (!area.contains(event.relatedTarget)) area.classList.remove(DRAG_ACTIVE_CLASS);
    });
    area.addEventListener("drop", onDrop);
    // Inside this article only: a file dropped beside the zone must not navigate the page away. The page outside is left alone.
    DRAG_EVENT_TYPES.forEach((type) => el.app.addEventListener(type, (event) => event.preventDefault()));
  }

  async function takeFile(file) {
    const el = state.elements;
    state.runId += 1; // any run still in flight now belongs to the old file
    cancelEmbed();
    resetAfterStep1();
    state.file = null;
    state.bytes = null;
    state.extraction = null;
    state.fileName = "";
    if (!file) {
      el.fileName.textContent = MESSAGES.noFile;
      return;
    }
    const chosenId = state.runId;
    let bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch (error) {
      el.fileName.textContent = MESSAGES.noFile;
      reportError("That file could not be read. Choose it again.");
      return;
    }
    if (chosenId !== state.runId) return;
    // The reader gives the plain messages for an older .doc, a password-protected file and one that is too large.
    let extraction;
    try {
      extraction = await window.WordForms.readDocx(bytes, { JSZip: window.JSZip });
    } catch (error) {
      el.fileName.textContent = `${file.name}: not used`;
      const text = error && typeof error.message === "string" && error.message ? error.message : MESSAGES.notDocx;
      reportError(text);
      return;
    }
    if (chosenId !== state.runId) return;
    state.file = file;
    state.fileName = file.name;
    state.bytes = bytes;
    state.extraction = extraction;
    const pages = await pageCountOf(bytes);
    if (chosenId !== state.runId) return;
    el.fileName.textContent = pages ? `${file.name}, ${pages} ${pages === 1 ? "page" : "pages"}` : file.name;
  }

  // ============================================================================
  // STEP 1 TO 3: CHECK THIS FORM
  // ============================================================================

  function cancelEmbed() {
    const embed = state.embed;
    state.embed = null;
    if (embed && typeof embed.cancelRequest === "function") {
      try {
        embed.cancelRequest("Word forms: cancelled");
      } catch (error) {
        logDebug("cancelRequest threw", error);
      }
    }
  }

  /** What to tell the person when planForm stopped, using only text the runner gave and fixed plain words. */
  function failureText(result, route) {
    // WF-6a (owner's ruling 26): a money stop says so, and that trying again spends again. The stop code is the runner's own, read at call time.
    const tools = window.EmbedTools;
    if (tools && tools.STOP && result.stop === tools.STOP.MAX_COST) {
      logWarn(`the check stopped at ${result.stage}: ${result.stop} ${result.reason || ""}`);
      return MESSAGES.costStopped;
    }
    // WF-8d (ruling 36): on the OpenRouter route only. The request is never resent without the privacy policy, and never on Foundry.
    if (route === ROUTE.OPENROUTER && isNoPrivateHostFailure(result)) {
      logWarn(`the check stopped at ${result.stage}: no private service`);
      return isFoundryReachable() ? MESSAGES.noPrivateHostWithFoundry : MESSAGES.noPrivateHost;
    }
    if (result.stage === "spec") return MESSAGES.specRejected;
    // The runner's own reason for a stop in the conversation is technical ("tool_choice forced a call..."): log it, say it plainly.
    if (result.stage === "ask" || result.stage === "structure") {
      logWarn(`the check stopped at ${result.stage}: ${result.stop || ""} ${result.reason || ""}`);
      return MESSAGES.checkStopped;
    }
    if (typeof result.reason === "string" && result.reason.trim() !== "") return result.reason;
    if (Array.isArray(result.errors) && typeof result.errors[0] === "string" && result.errors[0].trim() !== "") return result.errors[0];
    return MESSAGES.checkStopped;
  }

  function problemLine(problem) {
    const places = Number.isInteger(problem.count) ? ` (${problem.count} ${problem.count === 1 ? "place" : "places"})` : "";
    return problem.heuristic === true ? `${problem.title}: please check${places}` : `${problem.title}${places}`;
  }

  function showFound(audit) {
    const el = state.elements;
    const problems = audit && Array.isArray(audit.problems) ? audit.problems : [];
    el.foundList.replaceChildren();
    if (problems.length === 0) {
      const item = document.createElement("li");
      item.textContent = MESSAGES.noProblems;
      el.foundList.appendChild(item);
    }
    problems.forEach((problem) => {
      const item = document.createElement("li");
      item.textContent = problemLine(problem);
      el.foundList.appendChild(item);
    });
    return problems.length;
  }

  async function onCheck() {
    const el = state.elements;
    if (state.busy || isBusyControl(el.check)) return;
    if (!state.bytes) {
      reportError(MESSAGES.needFile);
      return;
    }
    resetAfterStepsKeepFile();
    refreshRoute();
    const route = chooseRoute();
    if (route === ROUTE.NONE) {
      // WF-8g: nothing starts. With a usable other provider the shared notice is in step 1 and takes focus; with neither, the message.
      if (!el.providerNotice.hidden) focusNotice();
      else reportError(MESSAGES.notSignedIn);
      return;
    }
    state.busy = true;
    state.runId += 1;
    const runId = state.runId;
    setBusyControl(el.check, true);
    setBusyControl(el.fill, true); // WF-14e: filling waits for the check to end or be cancelled
    el.cancel.hidden = false;
    setStatus(MESSAGES.checking);
    speak(MESSAGES.checking);
    startMeter();

    // A step from an old run (cancelled or replaced) must not move the new run's meter.
    const onProgress = (step) => {
      if (runId === state.runId && state.busy) showStep(step);
    };
    let result;
    try {
      state.embed = createEmbed(route);
      const deps = { JSZip: window.JSZip, onProgress };
      // WF-8d: the one place an OpenRouter request is made, and it always carries the privacy policy.
      if (route === ROUTE.OPENROUTER) deps.provider = OPENROUTER_PROVIDER;
      result = await window.WordForms.planForm(state.embed, state.bytes, deps);
    } catch (error) {
      logError("planForm threw", error);
      result = { ok: false, stage: "setup", errors: [MESSAGES.checkStopped] };
    }
    if (runId !== state.runId) return; // cancelled or replaced while it ran
    state.embed = null;
    state.busy = false;
    endMeter(result.ok ? RUN_END.DONE : RUN_END.FAILED);
    setBusyControl(el.check, false);
    setBusyControl(el.fill, false);
    el.cancel.hidden = true;
    refreshRoute(); // a provider switch made during the run takes effect now

    if (!result.ok) {
      setStatus("");
      reportError(failureText(result, route));
      focusSoon(el.check);
      return;
    }

    state.plan = result;
    const count = showFound(result.audit);
    showPlan(result.planParts);
    el.found.hidden = false;
    el.planSection.hidden = false;
    const done = count === 0 ? "Check finished. No problems found. The plan is in step 3." : `Check finished. ${count} ${count === 1 ? "kind of problem" : "kinds of problem"} found. The plan is in step 3.`;
    setStatus(done);
    speak(done);
    focusSoon(el.foundHeading);
  }

  /**
   * WF-7b: puts the plan in step 3 as headings, paragraphs and nested lists. Every string goes in with textContent, so
   * the form's own text is never read as markup. A list item at depth n sits in a list inside the last item at depth n - 1.
   */
  function showPlan(parts) {
    const box = state.elements.plan;
    box.replaceChildren();
    parts.forEach((section) => {
      if (section.heading !== null) {
        const heading = document.createElement("h3");
        heading.textContent = section.heading;
        box.appendChild(heading);
      }
      let lists = []; // lists[d] is the open <ul> for depth d
      section.items.forEach((item) => {
        if (item.kind === "p") {
          lists = [];
          const paragraph = document.createElement("p");
          paragraph.textContent = item.text;
          box.appendChild(paragraph);
          return;
        }
        // WF-7c: an item never opens more than one new level, so a list always has an item above to sit in and no empty
        // <li> is ever made. A depth-1 item with nothing open sits at depth 0; the words do not change.
        const depth = Math.min(item.depth, lists.length);
        lists.length = Math.min(lists.length, depth + 1);
        while (lists.length < depth + 1) {
          const list = document.createElement("ul");
          if (lists.length === 0) {
            box.appendChild(list);
          } else {
            lists[lists.length - 1].lastElementChild.appendChild(list);
          }
          lists.push(list);
        }
        const entry = document.createElement("li");
        entry.textContent = item.text;
        lists[depth].appendChild(entry);
      });
    });
  }

  /** Clears steps 2 to 4 and messages when starting a new check on the same file. */
  function resetAfterStepsKeepFile() {
    resetAfterStep1();
  }

  function onCancel() {
    const el = state.elements;
    if (!state.busy) return;
    state.runId += 1;
    cancelEmbed();
    state.busy = false;
    endMeter(RUN_END.CANCELLED);
    setBusyControl(el.check, false);
    setBusyControl(el.fill, false);
    el.cancel.hidden = true;
    refreshRoute();
    setStatus(MESSAGES.cancelled);
    speak(MESSAGES.cancelled);
    focusSoon(el.check);
  }

  // ============================================================================
  // STEP 3 TO 4: AGREE AND BUILD, OR STOP
  // ============================================================================

  function failedChecks(verdict) {
    return (verdict.checks || []).filter((check) => !check.pass).map((check) => CHECK_LABELS[check.id] || check.id);
  }

  /**
   * The content-parity result in plain words, or "". It is a note and not a block: the person has just agreed to a plan that
   * lists what the assistant says it moved or joined, so a line that no longer matches the original word for word is
   * something to compare when reading the file through, not a reason to withhold it.
   */
  function parityNote(verdict, original) {
    const missing = verdict.parity && Number.isInteger(verdict.parity.missing) ? verdict.parity.missing : 0;
    if (missing <= 0) return "";
    const blocks = Array.isArray(verdict.parity.where) ? verdict.parity.where.filter((n) => Number.isInteger(n) && n >= 0) : [];
    const place = blocks.length === 0 ? "" : `, ${placesIn(blocks, original)},`;
    return ` ${missing} ${missing === 1 ? "line" : "lines"} of the original${place} could not be matched word for word in the new form. Compare ${missing === 1 ? "it" : "them"} with the original when you read the new form through.`;
  }

  /** The first non-empty paragraph text of an original block: a paragraph's own, or a table's in reading order. */
  function firstTextOf(block) {
    if (!block) return "";
    if (block.type === "paragraph") return typeof block.text === "string" ? block.text.trim() : "";
    for (const row of block.rows || []) {
      for (const cell of row.cells || []) {
        for (const paragraph of cell.paragraphs || []) {
          const text = typeof paragraph.text === "string" ? paragraph.text.trim() : "";
          if (text) return text;
        }
      }
    }
    return "";
  }

  /** The first QUOTE_WORDS words in straight double quotes, with an ellipsis inside the quotes when there are more. */
  function quoteStart(text) {
    const words = text.split(/\s+/).filter(Boolean);
    return `"${words.slice(0, QUOTE_WORDS).join(" ")}${words.length > QUOTE_WORDS ? "…" : ""}"`;
  }

  /**
   * Where the unmatched lines are, in the person's own words: the start of the original block's text, or "part N of the form"
   * (counted from 1) for a block with none. The text is the person's own form on their own page and goes nowhere else.
   */
  function placesIn(blocks, original) {
    const list = original && Array.isArray(original.blocks) ? original.blocks : [];
    const shown = blocks.slice(0, MAX_PLACES).map((index) => {
      const text = firstTextOf(list[index]);
      return text ? { quote: quoteStart(text) } : { part: `in part ${index + 1} of the form` };
    });
    const more = blocks.length - shown.length;
    const tail = more > 0 ? [`${more} more ${more === 1 ? "place" : "places"}`] : [];
    if (shown.every((place) => place.quote)) return `starting ${joinWords([...shown.map((place) => place.quote), ...tail])}`;
    return joinWords([...shown.map((place) => place.quote ? `starting ${place.quote}` : place.part), ...tail]);
  }

  /** "7", "7 and 9", "7, 9 and 12". */
  function joinWords(items) {
    if (items.length <= 1) return items.join("");
    return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  }

  /**
   * What the new form leaves out, from the optional `notCarried` field WF-1f may add to the verdict: counts by kind, as an
   * object ({ equations: 2 }) or a list of { kind, count }. Absent or empty says nothing.
   */
  function notCarriedNote(verdict) {
    const raw = verdict && verdict.notCarried;
    if (!raw) return "";
    const entries = Array.isArray(raw)
      ? raw.map((item) => [item && (item.kind || item.label || item.name), item && item.count])
      : Object.entries(raw);
    // A key the map does not name is never printed as given: it is summed into "other item(s)".
    const totals = new Map();
    entries
      .filter(([kind, count]) => typeof kind === "string" && kind !== "" && Number.isInteger(count) && count > 0)
      .forEach(([kind, count]) => {
        const name = Object.prototype.hasOwnProperty.call(NOT_CARRIED_WORDS, kind) ? kind : OTHER_KIND;
        totals.set(name, (totals.get(name) || 0) + count);
      });
    // In the map's own order, so the sentence does not depend on which kind the verifier listed first.
    const parts = Object.keys(NOT_CARRIED_WORDS).filter((name) => totals.has(name)).map((name) => [name, totals.get(name)]).map(([name, count]) => `${count} ${count === 1 ? NOT_CARRIED_WORDS[name][0] : NOT_CARRIED_WORDS[name][1]}`);
    if (parts.length === 0) return "";
    return ` It leaves out ${joinWords(parts)}.`;
  }

  /** Step 4's "What the check allowed" disclosure back to its HTML state: hidden, closed, empty. */
  function hideAllowed() {
    const el = state.elements;
    el.allowed.hidden = true;
    el.allowed.open = false;
    el.allowedList.replaceChildren();
    el.allowedSummary.textContent = ALLOWED_SUMMARY_TEXT;
  }

  /**
   * WF-6a (owner's ruling 25): what the final check forgave, one list item per kind with a count, in a CLOSED disclosure.
   * Shown only when the positive counts add up to more than 0. Not spoken: the built announcement does not mention it.
   */
  function showAllowed(verdict) {
    hideAllowed();
    const raw = verdict && verdict.parity && verdict.parity.forgiven;
    if (!raw || typeof raw !== "object") return;
    Object.keys(raw)
      .filter((key) => !Object.prototype.hasOwnProperty.call(FORGIVEN_WORDS, key))
      .forEach((key) => logWarn(`the check forgave a kind with no words on the page, so it is not shown: ${key}`));
    const counts = Object.keys(FORGIVEN_WORDS)
      .map((key) => [key, Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : 0])
      .filter(([, count]) => Number.isInteger(count) && count > 0);
    const total = counts.reduce((sum, [, count]) => sum + count, 0);
    if (total <= 0) return;
    const el = state.elements;
    counts.forEach(([key, count]) => {
      const item = document.createElement("li");
      item.textContent = `${count} ${count === 1 ? FORGIVEN_WORDS[key][0] : FORGIVEN_WORDS[key][1]}`;
      el.allowedList.appendChild(item);
    });
    el.allowedSummary.textContent = `${ALLOWED_SUMMARY_TEXT} (${total} ${total === 1 ? "change" : "changes"})`;
    el.allowed.open = false;
    el.allowed.hidden = false;
  }

  function showDelivery(spec) {
    const list = state.elements.delivery;
    list.replaceChildren();
    const hasResponseLines = !!(spec && Array.isArray(spec.blocks) && spec.blocks.some((block) => block.kind === "response_line"));
    const steps = DELIVERY_STEPS.slice();
    if (hasResponseLines) steps.splice(1, 0, YES_NO_STEP);
    steps.forEach((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      list.appendChild(item);
    });
  }

  async function onAgree() {
    const el = state.elements;
    if (state.busy || isBusyControl(el.agree) || !state.plan) return;
    state.busy = true;
    const runId = state.runId;
    setBusyControl(el.agree, true);
    setStatus(MESSAGES.building);
    speak(MESSAGES.building);

    let built;
    let verdict;
    try {
      built = await window.WordForms.buildDocx(state.plan.spec, { JSZip: window.JSZip, source: state.bytes });
      verdict = await window.WordForms.verifyDocx(built, state.extraction, { JSZip: window.JSZip }, state.plan.spec);
    } catch (error) {
      logError("build failed", error);
      built = null;
      verdict = null;
    }
    if (runId !== state.runId) return;
    state.busy = false;
    setBusyControl(el.agree, false);

    if (!built || !verdict) {
      setStatus("");
      reportError(MESSAGES.buildFailed);
      focusSoon(el.agree);
      return;
    }
    const names = failedChecks(verdict);
    if (names.length > 0) {
      setStatus("");
      reportError(`${MESSAGES.notVerified} Not passed: ${names.join(", ")}.`);
      focusSoon(el.agree);
      return;
    }

    revokeDownload();
    const blob = new Blob([built], { type: DOCX_MIME });
    state.downloadUrl = URL.createObjectURL(blob);
    const downloadName = `${baseName(state.fileName)}${OUTPUT_SUFFIX}${DOCX_EXTENSION}`;
    state.downloadName = downloadName;
    el.downloadText.textContent = `Download ${downloadName}`;
    const total = verdict.checks.length;
    const passed = `All ${total} checks passed.${parityNote(verdict, state.extraction)}${notCarriedNote(verdict)}`;
    el.checks.textContent = passed;
    showAllowed(verdict);
    showDelivery(state.plan.spec);
    el.agree.parentElement.hidden = true;
    el.built.hidden = false;
    const done = `Your new form is built. ${passed}`;
    setStatus(done);
    speak(done);
    focusSoon(el.builtHeading);
  }

  /**
   * WF-6b (owner's ruling 28): the download is a button. A temporary link carries the built file and is dropped at once; it is
   * never inserted into the page, so it never reaches the accessibility tree, and focus stays on the button.
   */
  function onDownload() {
    if (!state.downloadUrl) return;
    const link = document.createElement("a");
    link.href = state.downloadUrl;
    link.download = state.downloadName;
    link.click();
  }

  function onStop() {
    const el = state.elements;
    if (state.busy) return;
    el.agree.parentElement.hidden = true;
    el.stopped.hidden = false;
    setStatus("");
    focusSoon(el.stoppedText);
  }

  function onDifferent() {
    const el = state.elements;
    el.fileInput.value = "";
    state.runId += 1;
    cancelEmbed();
    resetAfterStep1();
    state.file = null;
    state.bytes = null;
    state.extraction = null;
    state.fileName = "";
    el.fileName.textContent = MESSAGES.noFile;
    focusSoon(el.fileInput);
  }

  // ============================================================================
  // FILL IN THIS FORM (WF-14e)
  // ============================================================================

  /**
   * WF-14e: the hook the fill-in script (word-forms-fill-ui.js) speaks, reports and focuses through. These are this file's own
   * functions, passed by reference and never copied, so the fill path has the same one voice and the same error paragraph.
   */
  const FILL_HOOKS = Object.freeze({ speak, reportError, clearError, focusSoon, setBusyControl, isBusyControl, baseName });

  function resetFill() {
    const fill = window.WordFormsFillUI;
    if (fill && typeof fill.reset === "function") fill.reset();
  }

  /**
   * Fill in this form: steps 2 to 4 are put away and the fill-in section shows the form's questions. No provider is needed and
   * none is consulted: nothing here calls a model, starts the model check or reads a key.
   */
  async function onFill() {
    const el = state.elements;
    if (state.busy || isBusyControl(el.fill)) return;
    if (!state.bytes) {
      reportError(MESSAGES.needFile);
      return;
    }
    const fill = window.WordFormsFillUI;
    if (!fill || typeof fill.open !== "function") {
      reportError(MESSAGES.fillNotLoaded);
      return;
    }
    resetAfterStep1();
    setBusyControl(el.fill, true);
    try {
      await fill.open(FILL_HOOKS, { bytes: state.bytes, name: state.fileName });
    } finally {
      // A check started meanwhile owns the button's busy state.
      if (!state.busy) setBusyControl(el.fill, false);
    }
  }

  // ============================================================================
  // INIT AND CLEANUP
  // ============================================================================

  function bind() {
    const el = state.elements;
    el.fileInput.addEventListener("change", onFileChosen);
    bindDrop();
    el.check.addEventListener("click", onCheck);
    el.fill.addEventListener("click", onFill);
    el.cancel.addEventListener("click", onCancel);
    window.addEventListener("provider:changed", onProviderChanged);
    el.agree.addEventListener("click", onAgree);
    el.stop.addEventListener("click", onStop);
    el.download.addEventListener("click", onDownload);
    el.different.addEventListener("click", onDifferent);
  }

  /**
   * Called by TOOL_CONFIG["Word Forms"].init on each switch to the tool. The first call loads the Word forms code and
   * binds the controls; later calls do nothing more.
   * @returns {Promise<boolean>} false when the markup or the code is missing, so the tool refuses to open.
   */
  async function init() {
    if (state.initialised) {
      refreshRoute(); // a sign-in or key added in Set Up since the last visit
      return true;
    }
    if (!state.loading) {
      state.loading = (async () => {
        const elements = collectElements();
        if (!elements) return false;
        state.elements = elements;
        try {
          if (!(await loadDependencies())) {
            logError("the Word forms code did not load completely");
            return false;
          }
        } catch (error) {
          logError("a Word forms file did not load", error);
          return false;
        }
        bind();
        state.initialised = true;
        refreshRoute();
        logInfo("initialised");
        return true;
      })();
    }
    const ok = await state.loading;
    if (!ok) state.loading = null; // a later switch may try again
    return ok;
  }

  /** Called when the person leaves the tool: stops a run in flight; the page keeps its state. */
  function cleanup() {
    if (!state.initialised) return;
    if (state.busy) {
      state.runId += 1;
      cancelEmbed();
      state.busy = false;
      setBusyControl(state.elements.check, false);
      setBusyControl(state.elements.agree, false);
      setBusyControl(state.elements.fill, false);
      state.elements.cancel.hidden = true;
      setStatus("");
    }
    resetMeter();
  }

  window.WordFormsUI = Object.freeze({ init, cleanup, MODEL_ID, OPENROUTER_MODEL_ID });
})();
