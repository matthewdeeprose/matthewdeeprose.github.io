/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LATEX PDF TOOL — the page (window.LatexPdfUI)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Reads the markup in tools.html (#latex-pdf-app), listens, calls
 * window.LatexPdfApi, and writes results. The static parts of the page are in
 * the HTML; only lists that depend on the service's answer are built here, and
 * every service string goes in through textContent, never innerHTML.
 *
 * ANNOUNCEMENTS (AGENTS.md § Announcements). NO LIVE REGION IS CREATED HERE.
 * One announcement per event, through window.accessibilityHelpers, resolved at
 * call time:
 *   - a run starting     "Checking your file." / "Building your PDF."
 *   - a run finishing    one sentence with the outcome
 *   - the service busy   once, on the first busy answer, not on each retry
 *   - pictures added     one sentence per add
 *   - alt text confirmed one sentence ("Alt text set for figs/graph. 2 of 5
 *                        described."), after focus has moved; the count is NOT live
 * Errors and warnings a person must read go through notifyError / notifyWarning
 * with { duration: 0 }, which announce themselves and stay on screen; they are
 * NOT announced again here. The panels' progress and status lines are plain
 * paragraphs.
 *
 * FOCUS. When a panel appears, focus goes to its heading (tabindex="-1"). No
 * control is disabled while it may hold focus: buttons use aria-disabled and
 * aria-busy, with a re-entry guard.
 *
 * Architecture: IIFE with a window global, no import/export.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfUI = (function () {
  "use strict";

  // ── Logging (British spelling) ────────────────────────────────────────────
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfUI]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfUI]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfUI]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfUI]", message, ...args);
  }

  const IDS = Object.freeze({
    ARTICLE: "latex-pdf-app",
    SIGNIN: "latex-pdf-signin",
    GOTO_SETUP: "latex-pdf-goto-setup",
    SERVICE_STATUS: "latex-pdf-service-status",
    FILE_INPUT: "latex-pdf-file-input",
    FILE_NAME: "latex-pdf-file-name",
    CHECK_BTN: "latex-pdf-check-btn",
    CHOOSE: "latex-pdf-choose",
    FILE_SUMMARY: "latex-pdf-file-summary",
    CHOOSE_OTHER_BTN: "latex-pdf-choose-other-btn",
    PROGRESS: "latex-pdf-progress",
    PROGRESS_TEXT: "latex-pdf-progress-text",
    PROGRESS_DETAIL: "latex-pdf-progress-detail",
    ERROR: "latex-pdf-error",
    ERROR_HEADING: "latex-pdf-error-heading",
    ERROR_BODY: "latex-pdf-error-body",
    BUILD_PROGRESS: "latex-pdf-build-progress",
    BUILD_PROGRESS_TEXT: "latex-pdf-build-progress-text",
    BUILD_PROGRESS_DETAIL: "latex-pdf-build-progress-detail",
    BUILD_ERROR: "latex-pdf-build-error",
    BUILD_ERROR_HEADING: "latex-pdf-build-error-heading",
    BUILD_ERROR_BODY: "latex-pdf-build-error-body",
    NEEDS: "latex-pdf-needs",
    NEEDS_HEADING: "latex-pdf-needs-heading",
    NEEDS_LIST: "latex-pdf-needs-list",
    NEEDS_READY: "latex-pdf-needs-ready",
    NEEDS_NOTE: "latex-pdf-needs-note",
    FINDINGS: "latex-pdf-findings",
    FINDINGS_HEADING: "latex-pdf-findings-heading",
    FINDINGS_SUMMARY: "latex-pdf-findings-summary",
    FINDINGS_LIST: "latex-pdf-findings-list",
    IMAGES: "latex-pdf-images",
    IMAGES_HEADING: "latex-pdf-images-heading",
    IMAGES_NONE: "latex-pdf-images-none",
    IMAGES_TOOLS: "latex-pdf-images-tools",
    IMAGES_INTRO: "latex-pdf-images-intro",
    ADD_AREA: "latex-pdf-add-area",
    ADD_BTN: "latex-pdf-batch-input", // 2.4f parcel 10: the hidden native input is the focusable control; its label is the visible one
    BATCH_INPUT: "latex-pdf-batch-input",
    REF_LIST: "latex-pdf-ref-list",
    UNRESOLVED: "latex-pdf-unresolved",
    EXTRAS: "latex-pdf-extras",
    LIMITS: "latex-pdf-limits",
    BUILD: "latex-pdf-build",
    BUILD_BTN: "latex-pdf-build-btn",
    RESULT: "latex-pdf-result",
    RESULT_HEADING: "latex-pdf-result-heading",
    RESULT_BODY: "latex-pdf-result-body",
    DOWNLOAD_BTN: "latex-pdf-download-btn",
    ALT_COUNT: "latex-pdf-alt-count",
    ALT_GUIDE: "latex-pdf-alt-guide",
    ALT_GUIDELINES: "latex-pdf-alt-guidelines",
    ALT_GUIDELINES_TEXT: "latex-pdf-alt-guidelines-text",
    READY_LIST: "latex-pdf-ready-list",
    STALE: "latex-pdf-stale",
    OUTCOME: "latex-pdf-outcome",
    FAILED: "latex-pdf-failed",
    DOWNLOAD_LABEL: "latex-pdf-download-label",
    ALT_COPY: "latex-pdf-alt-copy",
    ALT_COPY_NOTE: "latex-pdf-alt-copy-note",
    DOWNLOAD_TEX_BTN: "latex-pdf-download-tex-btn",
    KEPT: "latex-pdf-kept",
    KEPT_TEXT: "latex-pdf-kept-text",
    START_AGAIN_BTN: "latex-pdf-start-again-btn",
    // 6.6b (D-94): the slides panel, the converted file and the projector PDF
    SLIDES: "latex-pdf-slides",
    CONVERT_BTN: "latex-pdf-convert-btn",
    CONVERT_PROGRESS: "latex-pdf-convert-progress",
    CONVERT_PROGRESS_TEXT: "latex-pdf-convert-progress-text",
    CONVERT_PROGRESS_DETAIL: "latex-pdf-convert-progress-detail",
    CONVERT_ERROR: "latex-pdf-convert-error",
    CONVERT_ERROR_HEADING: "latex-pdf-convert-error-heading",
    CONVERT_ERROR_BODY: "latex-pdf-convert-error-body",
    CONVERTED: "latex-pdf-converted",
    CONVERTED_HEADING: "latex-pdf-converted-heading",
    CONVERTED_SUMMARY: "latex-pdf-converted-summary",
    CONVERTED_CHANGES_LABEL: "latex-pdf-converted-changes-label",
    CONVERTED_LIST: "latex-pdf-converted-list",
    LEFT_SUMMARY: "latex-pdf-left-summary",
    LEFT_LIST: "latex-pdf-left-list",
    DOWNLOAD_CONVERTED_BTN: "latex-pdf-download-converted-btn",
    DOWNLOAD_CONVERTED_LABEL: "latex-pdf-download-converted-label",
    PROJECTOR: "latex-pdf-projector",
    PROJECTOR_BTN: "latex-pdf-projector-btn",
    DOWNLOAD_PROJECTOR_BTN: "latex-pdf-download-projector-btn",
    DOWNLOAD_PROJECTOR_LABEL: "latex-pdf-download-projector-label",
    PROJECTOR_OUTCOME: "latex-pdf-projector-outcome",
  });

  const SLIDES_MODE = Object.freeze({ HANDOUT: "handout", PROJECTOR: "projector" });

  // The four alt text guidelines (Matthew's wording from 2.4d) are written once in tools.html, inside the
  // closed "How to write alt text" fold-away. Every alt text box points to that list (2.4f parcel 3).
  const PICTURE_MIME = Object.freeze({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" });

  const SEVERITY_LABEL = Object.freeze({ error: "Must fix", warning: "Check this", suggestion: "Suggestion" });
  // The icon beside each severity word (UX-PLAN.md § 3): the word and the icon carry the meaning, never colour alone.
  const SEVERITY_ICON = Object.freeze({ error: "error", warning: "warning", suggestion: "pencil" });
  const HEADING_RULE = 2; // the service's "looks like a heading but is only styled text" rule
  const KIND_NOTE = Object.freeze({
    human: "You need to decide this one.",
    build: "Only a build can show whether this is an issue.",
  });

  const PHASE = Object.freeze({ IDLE: "idle", CHECKING: "checking", CHECKED: "checked", BUILDING: "building", BUILT: "built" });

  // The check, the conversion and the build each have a progress box and a problem box under their own button.
  const BOX = Object.freeze({
    CONVERT: Object.freeze({
      progress: "CONVERT_PROGRESS",
      progressText: "CONVERT_PROGRESS_TEXT",
      progressDetail: "CONVERT_PROGRESS_DETAIL",
      error: "CONVERT_ERROR",
      errorHeading: "CONVERT_ERROR_HEADING",
      errorBody: "CONVERT_ERROR_BODY",
    }),
    CHECK: Object.freeze({
      progress: "PROGRESS",
      progressText: "PROGRESS_TEXT",
      progressDetail: "PROGRESS_DETAIL",
      error: "ERROR",
      errorHeading: "ERROR_HEADING",
      errorBody: "ERROR_BODY",
    }),
    BUILD: Object.freeze({
      progress: "BUILD_PROGRESS",
      progressText: "BUILD_PROGRESS_TEXT",
      progressDetail: "BUILD_PROGRESS_DETAIL",
      error: "BUILD_ERROR",
      errorHeading: "BUILD_ERROR_HEADING",
      errorBody: "BUILD_ERROR_BODY",
    }),
  });
  const DRAG_OVER_CLASS = "is-dragover";
  const DROP_ZONE_ID = "latex-pdf-step-one";
  const WAIT_TICK_MS = 1000;
  const REVOKE_DELAY_MS = 60000;

  // ── State ─────────────────────────────────────────────────────────────────
  const state = {
    phase: PHASE.IDLE,
    working: false, // re-entry guard for a request in flight
    runId: 0, // bumped by every new run and by cleanup, so a stale answer is dropped
    tex: null, // { name, text }
    limits: null,
    check: null, // the last /check body
    refs: [], // resolvable references from /check
    unresolved: [],
    pool: [], // uploads matched by name: { name, bytes, from }
    direct: {}, // refIndex -> { name, bytes } chosen for one reference
    chosen: {}, // refIndex (in the name-matched list) -> pool index, where several fit
    waking: null, // { ok, status, failure, authenticated } of the last wake
    build: null, // the last successful /build body
    pdfBlob: null,
    timer: null,
    startedAt: 0,
    busyAnnounced: false,
    needed: [], // refs the service said are missing, by "line:target"
    alts: {}, // refIndex -> { text, confirmed, msg, msgLine }: what the person wrote for a picture with no alt text (2.4d)
    box: BOX.CHECK, // which progress box is running (the check's or the build's)
    checkedAt: "", // the clock time of the last successful check, for step 1's one line
    describeUrls: [], // blob addresses of the pictures shown beside their boxes, revoked on every redraw
    builtCopy: null, // { source, applied, refused } for the last build that used a copy (D-60)
    builtSig: "", // what the last build was made from, to tell when a later change makes the PDF out of date (2.4f parcel 5)
    carry: null, // { name, refs, pool, direct, chosen, alts }: the work held for a same-named file until its check finishes (D-66)
    beamer: false, // the last check reported rule 101: the file is beamer slides and cannot be built until converted (D-94)
    conv: null, // { changes, left, source, name }: the last conversion this file came from, kept until another file is chosen
    projector: null, // { blob, body }: the projector PDF built after a handout (D-75)
  };

  let listeners = [];
  let wired = false;

  // ── Small helpers ─────────────────────────────────────────────────────────
  function byId(id) {
    return document.getElementById(id);
  }

  /** Builds an element. Text goes in through textContent. */
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === "text") node.textContent = attrs[key];
      else if (key === "class") node.className = attrs[key];
      else node.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) {
      if (child) node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    });
    return node;
  }

  function on(target, type, fn) {
    if (!target) return;
    target.addEventListener(type, fn);
    listeners.push({ target: target, type: type, fn: fn });
  }

  function say(message) {
    const announcer = window.accessibilityHelpers;
    if (announcer && typeof announcer.announce === "function") announcer.announce(message, "polite");
  }

  function toastError(message) {
    if (typeof window.notifyError === "function") window.notifyError(message);
    else logError(message);
  }

  function toastWarning(message) {
    if (typeof window.notifyWarning === "function") return window.notifyWarning(message, { duration: 0 });
    logWarn(message);
    return null;
  }

  // The "convert first" toast stays on screen (AGENTS.md § Notifications), so its id is kept to close it
  // silently once the deck is converted and the message is no longer true.
  let convertFirstToastId = null;

  function dismissConvertFirstToast() {
    if (!convertFirstToastId) return;
    if (typeof window.dismissNotification === "function") window.dismissNotification(convertFirstToastId);
    convertFirstToastId = null;
  }

  function show(id, visible) {
    const node = byId(id);
    if (node) node.hidden = !visible;
  }

  function setText(id, text) {
    const node = byId(id);
    if (node) node.textContent = text;
  }

  function clear(id) {
    const node = byId(id);
    if (node) node.replaceChildren();
    return node;
  }

  /** Moves focus to a heading made for it. */
  function focusHeading(id) {
    const node = byId(id);
    if (node) node.focus();
  }

  function plural(n, one, many) {
    return n + " " + (n === 1 ? one : many);
  }

  function utils() {
    return window.LatexPdfUtils;
  }

  function api() {
    return window.LatexPdfApi;
  }

  /** The bibliography panel (5.4b), in its own file. Undefined if that file did not load. */
  function bib() {
    return window.LatexPdfBibUI;
  }

  /** A file was added or replaced in the bibliography panel: limits and the "built before your last change" line follow. */
  function afterBibChange() {
    updateLimitsAndBuild();
    updateStale();
  }

  function currentLimits() {
    return state.limits || window.LatexPdfConfig.CONFIG.LIMITS;
  }

  // ── Sign-in and waking the service (D-30) ─────────────────────────────────
  function signedIn() {
    return Boolean(api() && api().isSignedIn());
  }

  function renderSignIn() {
    show(IDS.SIGNIN, !signedIn());
  }

  /**
   * Starts the wake as soon as the tool is opened. A failed wake is NOT an
   * error to show: before sign-in it is expected (the platform answers 401,
   * which carries no CORS headers, so the browser reports a network failure),
   * and a token that fails here will fail again on the first real request,
   * where it is reported properly.
   */
  async function startUp() {
    const myRun = state.runId;
    try {
      if (window.EntraAuth && typeof window.EntraAuth.init === "function") await window.EntraAuth.init();
    } catch (error) {
      logWarn("EntraAuth.init failed", error);
    }
    if (myRun !== state.runId) return;
    renderSignIn();
    setText(IDS.SERVICE_STATUS, "Waking the service. If nobody has used it for a few minutes it takes about 30 seconds to start.");
    const woke = await api().wake();
    if (myRun !== state.runId) return;
    state.waking = { ok: woke.ok, status: woke.status, failure: woke.failure, authenticated: woke.authenticated };
    logInfo("Wake finished", state.waking);
    if (woke.ok) {
      state.limits = api().readLimits(woke.body);
      setText(IDS.SERVICE_STATUS, ""); // nothing to say once the service is ready (2.4f)
    } else if (woke.failure === api().FAILURE.FORBIDDEN) {
      setText(IDS.SERVICE_STATUS, "You do not have access to this service. Something is wrong, because it is open to any University account that is signed in. Contact Matthew Deeprose.");
    } else if (woke.failure === api().FAILURE.SIGNED_OUT && !woke.authenticated) {
      // Measured 2 December 2026: with no token the service answers 401 once it is awake
      // (readable from this page, CORS headers present), so the container is now running.
      setText(IDS.SERVICE_STATUS, "The service is awake. Sign in to use it.");
    } else {
      setText(IDS.SERVICE_STATUS, "The service is starting. Your first check may take about 30 seconds.");
    }
  }

  function onAuthChange() {
    renderSignIn();
  }

  function gotoSetUp() {
    if (typeof window.showSetUp === "function") window.showSetUp(true);
  }

  // ── Progress ──────────────────────────────────────────────────────────────
  /** Starts the progress box under the button that started the run (the check's or the build's). */
  function startProgress(box, text, detail) {
    stopProgress();
    state.box = box;
    state.startedAt = Date.now();
    setText(IDS[box.progressText], text);
    show(IDS[box.progress], true);
    const tick = function () {
      const seconds = Math.round((Date.now() - state.startedAt) / WAIT_TICK_MS);
      setText(IDS[box.progressDetail], detail + " " + seconds + " seconds so far.");
    };
    tick();
    state.timer = setInterval(tick, WAIT_TICK_MS);
  }

  function stopProgress() {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    show(IDS.PROGRESS, false);
    show(IDS.BUILD_PROGRESS, false);
    show(IDS.CONVERT_PROGRESS, false);
  }

  function setBusyButtons(busy) {
    [IDS.CHECK_BTN, IDS.BUILD_BTN, IDS.CONVERT_BTN, IDS.PROJECTOR_BTN].forEach(function (id) {
      const node = byId(id);
      if (!node) return;
      if (busy) node.setAttribute("aria-busy", "true");
      else node.removeAttribute("aria-busy");
    });
  }

  // ── Choosing the .tex file ────────────────────────────────────────────────
  function resetResults() {
    if (window.LatexPdfDraftsUI) window.LatexPdfDraftsUI.reset();
    state.check = null;
    state.build = null;
    state.pdfBlob = null;
    state.refs = [];
    state.unresolved = [];
    state.pool = [];
    state.direct = {};
    state.chosen = {};
    state.needed = [];
    state.busyAnnounced = false;
    state.builtCopy = null;
    state.builtSig = "";
    state.beamer = false;
    state.projector = null;
    revokeDescribeUrls();
    if (bib()) {
      bib().reset();
      bib().hideResult();
    }
    show(IDS.KEPT, false);
    ["ERROR", "BUILD_ERROR", "CONVERT_ERROR", "CONVERTED", "NEEDS", "FINDINGS", "IMAGES", "BUILD", "RESULT"].forEach(function (key) {
      show(IDS[key], false);
    });
    showStepOneForm();
    state.phase = PHASE.IDLE;
  }

  // ── Step 1: the chooser, and the one line it shrinks to after a check ──────
  function setStepOneHeading(text) {
    setText("latex-pdf-step1", text);
  }

  /** Before a check: the chooser, the file's name and Check file. */
  function showStepOneForm() {
    show(IDS.CHOOSE, true);
    show(IDS.FILE_SUMMARY, false);
    show(IDS.CHOOSE_OTHER_BTN, false);
    show(IDS.CHECK_BTN, true);
    setStepOneHeading("Step 1: choose your file");
  }

  /** After a check: one line, and a small button to choose a different file. */
  function shrinkStepOne() {
    const summary = clear(IDS.FILE_SUMMARY);
    if (summary && state.tex) {
      summary.appendChild(el("strong", { text: state.tex.name }));
      summary.appendChild(document.createTextNode(", " + utils().formatBytes(state.tex.size) + ", checked at " + state.checkedAt + "."));
    }
    show(IDS.CHOOSE, false);
    show(IDS.FILE_SUMMARY, true);
    show(IDS.CHOOSE_OTHER_BTN, true);
    show(IDS.CHECK_BTN, false);
    setStepOneHeading("Step 1: your file");
  }

  /** What the person has added for the pictures of the last check, held while a same-named file is checked (D-66). */
  function stashWork() {
    const confirmed = {};
    Object.keys(state.alts).forEach(function (key) {
      if (state.alts[key] && state.alts[key].confirmed) confirmed[key] = state.alts[key];
    });
    return { name: state.tex.name, refs: state.refs.slice(), pool: state.pool, direct: state.direct, chosen: state.chosen, alts: confirmed };
  }

  /**
   * Puts the held work onto the pictures of the check that has just finished (D-66). Returns how many
   * pictures now have a file and how many confirmed alt texts came back (only for a picture whose line
   * still has none in the file).
   */
  function applyCarry() {
    const carry = state.carry;
    state.carry = null;
    if (!carry) return { pictures: 0, alts: 0 };
    state.pool = carry.pool;
    state.direct = utils().mapByRef(carry.refs, state.refs, carry.direct);
    state.chosen = utils().mapByRef(carry.refs, state.refs, carry.chosen);
    const alts = utils().mapByRef(carry.refs, state.refs, carry.alts);
    let keptAlts = 0;
    Object.keys(alts).forEach(function (key) {
      if (!isDescribable(state.refs[key])) return;
      state.alts[key] = alts[key];
      keptAlts += 1;
    });
    return { pictures: computeAssignments().items.length, alts: keptAlts };
  }

  /** Start again (D-66): clears the pictures and alt text, keeps the check and what it found. */
  function onStartAgain() {
    state.pool = [];
    state.direct = {};
    state.chosen = {};
    state.alts = {};
    state.carry = null;
    renderImages();
    updateLimitsAndBuild();
    if (state.check) renderNeeds(state.check);
    show(IDS.KEPT, false);
    say("Started again. The pictures and alt text you added are cleared.");
    const add = byId(IDS.ADD_BTN);
    if (add && !byId(IDS.IMAGES_TOOLS).hidden) add.focus();
    else focusHeading(IDS.NEEDS_HEADING);
  }

  /**
   * Takes one .tex file, from the chooser or from a drop (D-65): both come here,
   * so a dropped file is checked, shown and announced exactly as a chosen one.
   */
  async function loadTexFile(file) {
    const input = byId(IDS.FILE_INPUT);
    // D-66: a file with the same name as the last one keeps the pictures and the confirmed alt text, by
    // path in the file, until its check says what was kept. A different name, or a file that is refused,
    // starts clean (D-62's rule, for those cases).
    const lastName = state.tex ? state.tex.name : state.carry ? state.carry.name : "";
    const same = Boolean(file) && utils().isTexName(file.name) && file.name === lastName;
    if (same && !state.carry) state.carry = stashWork();
    if (!same) state.carry = null;
    if (!same && bib()) bib().clearFiles(); // a different file starts without the last one's bibliography files
    resetResults();
    state.tex = null;
    state.alts = {};
    state.conv = null; // a conversion belongs to the file it made, not to the next one (6.6b)
    if (!file) {
      setText(IDS.FILE_NAME, "No file chosen");
      return;
    }
    if (!utils().isTexName(file.name)) {
      setText(IDS.FILE_NAME, "No file chosen");
      toastWarning(file.name + " is not a .tex file. Choose a LaTeX file whose name ends in .tex.");
      if (input) input.value = "";
      return;
    }
    const limit = currentLimits().UPLOAD_BYTES;
    if (file.size > limit) {
      state.carry = null; // a refused file starts clean
      setText(IDS.FILE_NAME, "No file chosen");
      toastError(
        file.name + " is " + utils().formatBytes(file.size) + ". The service takes a .tex file of at most " + utils().formatBytes(limit) + ".",
      );
      if (input) input.value = "";
      return;
    }
    try {
      state.tex = { name: file.name, text: await file.text(), size: file.size };
      setText(IDS.FILE_NAME, file.name + " (" + utils().formatBytes(file.size) + ")");
      say(file.name + " chosen.");
      const check = byId(IDS.CHECK_BTN);
      if (check) check.focus(); // the button a person presses next
    } catch (error) {
      logError("Could not read the .tex file", error);
      state.carry = null;
      setText(IDS.FILE_NAME, "No file chosen");
      toastError("That file could not be read. Choose it again.");
    }
  }

  async function onTexChosen() {
    const input = byId(IDS.FILE_INPUT);
    await loadTexFile(input && input.files && input.files[0]);
  }

  /** "Choose a different file" opens the same chooser. */
  function onChooseOther() {
    const input = byId(IDS.FILE_INPUT);
    if (input) input.click();
  }

  // Drag and drop (D-65): the real chooser stays the control; a drop is a second way to give it a file.
  function onTexDragOver(event) {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    const zone = byId(DROP_ZONE_ID);
    if (zone) zone.classList.add(DRAG_OVER_CLASS);
  }

  function onTexDragLeave(event) {
    const zone = byId(DROP_ZONE_ID);
    if (!zone || (event.relatedTarget && zone.contains(event.relatedTarget))) return;
    zone.classList.remove(DRAG_OVER_CLASS);
  }

  async function onTexDrop(event) {
    event.preventDefault();
    const zone = byId(DROP_ZONE_ID);
    if (zone) zone.classList.remove(DRAG_OVER_CLASS);
    const files = event.dataTransfer && event.dataTransfer.files;
    if (!files || files.length === 0) return;
    if (files.length > 1) {
      toastWarning("Drop one .tex file at a time.");
      return;
    }
    const input = byId(IDS.FILE_INPUT);
    try {
      if (input) input.files = files; // so the chooser shows the same file
    } catch (error) {
      logDebug("The chooser could not take the dropped file", error);
    }
    await loadTexFile(files[0]);
  }

  // ── Check ─────────────────────────────────────────────────────────────────
  async function onCheck() {
    if (state.working) return;
    if (!state.tex) {
      toastWarning("Choose a .tex file first.");
      return;
    }
    if (!signedIn()) {
      toastWarning("Sign in with your University account on the Set Up page first.");
      return;
    }
    state.working = true;
    setBusyButtons(true);
    const myRun = ++state.runId;
    resetResults();
    state.phase = PHASE.CHECKING;
    startProgress(
      BOX.CHECK,
      "Checking " + state.tex.name + ".",
      "If the service has been idle it may take about 30 seconds to start; the check itself takes a moment.",
    );
    say("Checking your file.");
    try {
      const result = await api().check(state.tex.text);
      if (myRun !== state.runId) return;
      stopProgress();
      if (!result.ok) {
        state.phase = PHASE.IDLE;
        showFailure(result, "check");
        return;
      }
      const keptSentence = showCheckResult(result.body);
      renderConverted(); // nothing unless this file came from a conversion (6.6b)
      // One announcement for the whole event: the check's words, then what was kept (UX-PLAN.md § 5).
      say(utils().checkAnnouncement(needsCounts(result.body)) + (keptSentence ? " " + keptSentence : "") + (bib() && bib().needsSentence() ? " " + bib().needsSentence() : ""));
      focusHeading(IDS.NEEDS_HEADING);
    } finally {
      if (myRun === state.runId) {
        state.working = false;
        setBusyButtons(false);
      }
    }
  }

  /**
   * Puts a successful /check onto the page: the cards, the pictures, the needs list, step 1's one line.
   * It announces and moves focus nowhere; the caller does that once for the whole event (a check, or a
   * conversion and the check that follows it). Returns the "Kept ..." sentence, or "".
   */
  function showCheckResult(body) {
    state.check = body;
    state.phase = PHASE.CHECKED;
    state.beamer = utils().isBeamerDeck(body.findings);
    state.refs = (body.images || []).filter(function (r) {
      return r.resolvable;
    });
    state.unresolved = (body.images || []).filter(function (r) {
      return !r.resolvable;
    });
    state.checkedAt = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    const kept = applyCarry(); // D-66: the work held for a same-named file, put onto this check's pictures
    renderFindings(body);
    renderImages();
    if (bib()) bib().setCheck(body); // the bibliography files the file names (5.4b)
    show(IDS.BUILD, true);
    updateLimitsAndBuild();
    renderNeeds(body);
    shrinkStepOne();
    const keptSentence = utils().keptSentence(kept.pictures, kept.alts);
    show(IDS.KEPT, keptSentence !== "");
    setText(IDS.KEPT_TEXT, keptSentence);
    return keptSentence;
  }

  // ── What your file needs ──────────────────────────────────────────────────
  /** The sizes of the work after a check: pictures to add, pictures to describe, things to fix in the file. */
  function needsCounts(body) {
    const cardLines = [];
    let noAlt = 0;
    state.refs.forEach(function (ref, refIndex) {
      if (!isDescribable(ref)) return;
      cardLines.push(ref.line);
      if (!altEntry(refIndex).confirmed) noAlt += 1; // alt text kept from an earlier check (D-66) is already written
    });
    const placed = computeAssignments();
    return {
      pictures: placed.wanting.length + placed.ambiguous.length, // kept pictures (D-66) are already added
      noAlt: noAlt,
      fixes: utils().thingsToFix(body.findings || [], cardLines),
      convert: state.beamer, // beamer slides: the next thing to do is to convert them (6.6b)
    };
  }

  function renderNeeds(body) {
    const lines = utils().needsLines(needsCounts(body));
    const list = clear(IDS.NEEDS_LIST);
    show(IDS.NEEDS, true);
    show(IDS.SLIDES, state.beamer);
    show(IDS.NEEDS_LIST, lines.length > 0);
    show(IDS.NEEDS_READY, lines.length === 0);
    show(IDS.NEEDS_NOTE, lines.length > 0 && !state.beamer); // "You can build at any point" is untrue for beamer slides (6.6b)
    lines.forEach(function (line) {
      const icon = el("span", { "aria-hidden": "true", "data-icon": line.icon });
      list.appendChild(el("li", { class: "latex-pdf-needs-" + line.key }, [icon, " ", el("strong", { text: line.lead }), " " + line.rest]));
    });
    if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(list);
  }

  // ── Findings ──────────────────────────────────────────────────────────────
  /**
   * What a draft panel needs, read at the moment a Draft button is pressed:
   * the source text, and the picture added for a line (or why there is none).
   */
  function draftContext() {
    return {
      texText: state.tex ? state.tex.text : "",
      pictureFor: function (line) {
        const refIndex = state.refs.findIndex(function (r) {
          return r.line === line;
        });
        if (refIndex === -1) {
          const hasUnresolved = state.unresolved.some(function (r) {
            return r.line === line;
          });
          return hasUnresolved ? { unresolved: true, name: "" } : null;
        }
        const item = computeAssignments().items.filter(function (i) {
          return i.refIndex === refIndex;
        })[0];
        return item ? { name: item.upload.name, bytes: item.upload.bytes, target: state.refs[refIndex].target } : null;
      },
    };
  }

  function renderFindings(body) {
    if (window.LatexPdfDraftsUI) window.LatexPdfDraftsUI.reset();
    // One card for each rule (2.4f parcel 4, UX-PLAN.md § 3). A rule 12 finding on a picture's line is dealt
    // with on that picture's card in step 2, so it is not listed again here.
    const cards = utils().ruleCards(body.findings || [], describableLines());
    const list = clear(IDS.FINDINGS_LIST);
    // The step is there only when something is left to fix in the person's own file.
    show(IDS.FINDINGS, cards.length > 0);
    if (cards.length === 0) {
      setText(IDS.FINDINGS_SUMMARY, "");
      return;
    }
    const total = cards.reduce(function (sum, card) {
      return sum + card.items.length;
    }, 0);
    const one = total === 1;
    if (state.beamer) {
      // Beamer slides cannot be built, so "build now and fix later" would be untrue (6.6b).
      setText(IDS.FINDINGS_SUMMARY, "The check found " + plural(total, "issue", "issues") + ". Convert the slides first, under What your file needs. The page then checks the converted file again.");
    } else {
      setText(IDS.FINDINGS_SUMMARY, "The check found " + plural(total, "issue", "issues") + " to fix. Change " + (one ? "it" : "them") + " in your file, then choose the file again. Or build the PDF now and fix " + (one ? "it" : "them") + " later. The page keeps the pictures and alt text you added.");
    }
    cards.forEach(function (card) {
      list.appendChild(buildRuleCard(card));
    });
  }

  /** The lines of the pictures that have a card to describe them (a rule 12 finding there is not listed). */
  function describableLines() {
    const lines = [];
    state.refs.forEach(function (ref) {
      if (isDescribable(ref)) lines.push(ref.line);
    });
    return lines;
  }

  /** The small line under a card's title: what a person has to decide, or when only a build can tell, then the rule number in brackets. */
  function ruleNote(card) {
    const tag = "(Rule " + card.rule + ")";
    if (card.kind === "human" && card.rule === HEADING_RULE) return "Is this line a heading? If it is, make it a real one. " + tag;
    if (KIND_NOTE[card.kind]) return KIND_NOTE[card.kind] + " " + tag;
    return tag;
  }

  function buildRuleCard(card) {
    const severity = SEVERITY_LABEL[card.severity] ? card.severity : "unknown";
    const base = "latex-pdf-rule-" + card.rule;
    const head = el("div", { class: "latex-pdf-finding-head" }, [
      el("span", { class: "latex-pdf-chip latex-pdf-sev-" + severity, "data-severity": severity }, [iconSpan(SEVERITY_ICON[severity] || "warning"), SEVERITY_LABEL[severity] || card.severity]),
      el("h3", { id: base + "-heading", text: card.title }),
    ]);
    const note = ruleNote(card);
    const lines = el("ul", { class: "latex-pdf-line-list" });
    card.items.forEach(function (f) {
      const li = el("li", { class: "latex-pdf-finding" });
      li.appendChild(el("p", {}, [el("strong", { text: "Line " + f.line + " of your file" })]));
      // The person's own line, as they wrote it, so they can find it in their editor.
      const own = (texLine(f.line) || "").trim();
      if (own) li.appendChild(window.LatexPdfUtils.latexBox(own));
      // Roadmap 2.4c: a Draft button on the rule 2 and rule 12 findings, only when a draft can help.
      if (window.LatexPdfDraftsUI && state.tex) window.LatexPdfDraftsUI.decorate(li, f, draftContext);
      lines.appendChild(li);
    });
    // The service's explanation and fix, once for the rule, folded away.
    const why = el("details", { id: base + "-why", class: "latex-pdf-fold" }, [
      el("summary", { text: "Why this matters and how to fix it" }),
      el("p", { text: card.explanation }),
      el("p", {}, [el("strong", { text: "How to fix it: " }), card.fix]),
    ]);
    return el("div", { class: "latex-pdf-rule latex-pdf-rule-" + severity, id: base }, [head, el("p", { class: "latex-pdf-help", text: note }), lines, why]);
  }

  // ── Images (roadmap 2.4b) ─────────────────────────────────────────────────
  function refKey(ref) {
    return ref.line + ":" + ref.target;
  }

  /** Refs with no direct pick, so the name matching has something to do. */
  function namedRefs() {
    const out = [];
    state.refs.forEach(function (ref, refIndex) {
      if (!state.direct[refIndex]) out.push({ ref: ref, refIndex: refIndex });
    });
    return out;
  }

  /**
   * Everything the person has added, as the matching sees it: direct picks first,
   * then the name matching over the rest. Returns what to show and what to send.
   */
  function computeAssignments() {
    const U = utils();
    const items = []; // { refIndex, upload, path }
    Object.keys(state.direct).forEach(function (key) {
      const refIndex = Number(key);
      const upload = state.direct[key];
      const path = U.pathFor(state.refs[refIndex], upload.name);
      if (path) items.push({ refIndex: refIndex, upload: upload, path: path });
    });
    const rest = namedRefs();
    const chosenForRest = {};
    rest.forEach(function (r, i) {
      if (typeof state.chosen[r.refIndex] === "number") chosenForRest[i] = state.chosen[r.refIndex];
    });
    const m = U.matchUploads(
      rest.map(function (r) {
        return r.ref;
      }),
      state.pool,
      chosenForRest,
    );
    m.matches.forEach(function (x) {
      items.push({ refIndex: rest[x.refIndex].refIndex, upload: state.pool[x.uploadIndex], path: x.path });
    });
    const ambiguous = m.ambiguous.map(function (a) {
      return { refIndex: rest[a.refIndex].refIndex, uploadIndexes: a.uploadIndexes };
    });
    const matchedRefs = new Set(
      items.map(function (i) {
        return i.refIndex;
      }),
    );
    const wanting = [];
    state.refs.forEach(function (_r, refIndex) {
      const isAmbiguous = ambiguous.some(function (a) {
        return a.refIndex === refIndex;
      });
      if (!matchedRefs.has(refIndex) && !isAmbiguous) wanting.push(refIndex);
    });
    const usedPool = new Set();
    m.matches.forEach(function (x) {
      usedPool.add(x.uploadIndex);
    });
    const unusedPool = [];
    state.pool.forEach(function (_u, i) {
      const inChoice = ambiguous.some(function (a) {
        return a.uploadIndexes.indexOf(i) !== -1;
      });
      if (!usedPool.has(i) && !inChoice) unusedPool.push(i);
    });
    // Distinct paths to send; a different picture for one path is a clash.
    const byPath = {};
    const clashes = [];
    items.forEach(function (item) {
      const existing = byPath[item.path];
      if (existing && existing.upload !== item.upload) clashes.push(item.path);
      else byPath[item.path] = item;
    });
    return { items: items, byPath: byPath, ambiguous: ambiguous, wanting: wanting, unusedPool: unusedPool, clashes: clashes };
  }

  function filesForLimits(assign) {
    const files = Object.keys(assign.byPath).map(function (path) {
      return { path: path, bytes: assign.byPath[path].upload.bytes.length };
    });
    return files.concat(bibFiles().map(function (f) {
      return { path: f.path, bytes: f.bytes.length };
    }));
  }

  /** The bibliography files a build would send: [{ path, bytes }] (5.4b). */
  function bibFiles() {
    return bib() ? bib().sendFiles() : [];
  }

  // ── Describe every picture (roadmap 2.4d, D-60) ───────────────────────────
  /** A picture with no alt text and not marked as decoration: the ones a person is asked to describe. */
  function isDescribable(ref) {
    return Boolean(ref) && !ref.hasAlt && !ref.isArtifact;
  }

  /** What the person has written for one picture. Created on first read. */
  function altEntry(refIndex) {
    if (!state.alts[refIndex]) state.alts[refIndex] = { text: "", confirmed: false, msg: "", msgLine: "" };
    return state.alts[refIndex];
  }

  function altStats() {
    let total = 0;
    let done = 0;
    state.refs.forEach(function (ref, refIndex) {
      if (!isDescribable(ref)) return;
      total += 1;
      if (altEntry(refIndex).confirmed) done += 1;
    });
    return { total: total, done: done };
  }

  function confirmationList() {
    const out = [];
    state.refs.forEach(function (ref, refIndex) {
      if (isDescribable(ref) && altEntry(refIndex).confirmed) out.push({ line: ref.line, alt: altEntry(refIndex).text });
    });
    return out;
  }

  /**
   * The source the page sends: a copy that carries the alt text the person
   * confirmed (D-60), or their own text when nothing is confirmed. The text held
   * in state.tex is never changed.
   */
  function effectiveCopy() {
    const original = state.tex ? state.tex.text : "";
    const drafts = window.LatexPdfDrafts;
    if (!drafts || !state.tex) return { source: original, applied: [], refused: [] };
    return drafts.applyConfirmedAlts(original, confirmationList());
  }

  function texLine(line) {
    return state.tex ? state.tex.text.split(/\r\n|\r|\n/)[line - 1] : undefined;
  }

  function revokeDescribeUrls() {
    state.describeUrls.forEach(function (url) {
      URL.revokeObjectURL(url);
    });
    state.describeUrls = [];
  }

  /** The count above the list and the "still have no alt text" line in the Build area. Plain paragraphs, not live. */
  function updateAltSummary(assign) {
    const stats = altStats();
    const placed = assign || computeAssignments();
    const added = state.refs.filter(function (ref, refIndex) {
      return placed.items.some(function (item) {
        return item.refIndex === refIndex;
      });
    }).length;
    const count = byId(IDS.ALT_COUNT);
    if (count) {
      count.hidden = state.refs.length === 0;
      count.textContent = utils().altCountSentence({ total: state.refs.length, added: added, describable: stats.total, described: stats.done });
    }
    // The guidelines fold-away is there while any picture needs alt text.
    show(IDS.ALT_GUIDE, stats.total > 0);
    // What the boxes are described by: the same four sentences, in a hidden paragraph, because a
    // description cannot be read from inside a closed fold-away. Written from the visible list.
    const description = byId(IDS.ALT_GUIDELINES_TEXT);
    const items = document.querySelectorAll("#" + IDS.ALT_GUIDELINES + " li");
    if (description) {
      description.textContent = Array.prototype.map
        .call(items, function (item) {
          return item.textContent.replace(/\s+/g, " ").trim();
        })
        .join(" ");
    }
    renderReadiness(added, stats);
    updateStale();
  }

  /**
   * Step 4's list of what is and is not ready (UX-PLAN.md § 3). Plain list items, not a live region. It
   * is drawn again every time the pictures or the alt text change, because renderImages is the one place
   * those changes pass through.
   */
  function renderReadiness(added, stats) {
    const list = clear(IDS.READY_LIST);
    if (!list) return;
    const body = state.check;
    show(IDS.READY_LIST, Boolean(body));
    if (!body) return;
    const lines = utils().readinessLines({
      convert: state.beamer,
      pictures: state.refs.length,
      added: added,
      noAlt: stats.total - stats.done,
      fixes: utils().thingsToFix(body.findings || [], describableLines()),
    });
    lines.forEach(function (line) {
      const parts = [iconSpan(line.icon), " ", el("strong", { text: line.lead })];
      if (line.rest) parts.push(" " + line.rest);
      list.appendChild(el("li", { class: "latex-pdf-ready-" + line.key }, parts));
    });
    if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(list);
  }

  /** What a build would send right now: the text (the copy when alt text is confirmed) and the matched files. */
  function currentBuildInputs() {
    const copy = effectiveCopy();
    const text = copy.applied.length > 0 ? copy.source : state.tex ? state.tex.text : "";
    const assign = computeAssignments();
    const files = Object.keys(assign.byPath).map(function (path) {
      return { path: path, bytes: assign.byPath[path].upload.bytes };
    });
    return { text: text, files: files.concat(bibFiles()), copy: copy };
  }

  /** The line above the outcome when the pictures or alt text have changed since the last build (UX-PLAN.md § 3). */
  function updateStale() {
    const note = byId(IDS.STALE);
    if (!note) return;
    if (state.phase !== PHASE.BUILT || !state.builtSig || !state.tex) {
      note.hidden = true;
      return;
    }
    const now = currentBuildInputs();
    note.hidden = utils().buildSignature(now.text, now.files) === state.builtSig;
  }

  function describeMessageFor(reason, line) {
    if (reason === "empty") return "Describe the picture first, then press Use this alt text.";
    if (reason === "more-than-one-picture") {
      return "Line " + line + " of your file has more than one picture, so this page cannot place the alt text for you. Copy this line into your file yourself, and add the alt text to the picture.";
    }
    return "This page could not add that to line " + line + " without a risk of changing your wording or maths. Copy this line into your file yourself.";
  }

  function paintDescribeMessage(refIndex) {
    const node = byId("latex-pdf-describe-" + refIndex + "-msg");
    if (!node) return;
    node.replaceChildren();
    const entry = altEntry(refIndex);
    if (!entry.msg) return;
    node.appendChild(el("p", { class: "latex-pdf-describe-msg", text: entry.msg }));
    if (entry.msgLine) node.appendChild(window.LatexPdfUtils.latexBox(entry.msgLine));
  }

  /** A draft from "Draft with AI" lands in the box for the person to edit. It counts for nothing yet. */
  function fillDescribeBox(refIndex, text) {
    const entry = altEntry(refIndex);
    entry.text = text;
    entry.msg = "";
    entry.msgLine = "";
    const box = byId("latex-pdf-describe-" + refIndex + "-text");
    if (box) {
      box.value = text;
      box.focus();
    }
    paintDescribeMessage(refIndex);
  }

  function onUseAlt(refIndex) {
    const drafts = window.LatexPdfDrafts;
    const ref = state.refs[refIndex];
    if (!drafts || !ref) return;
    const entry = altEntry(refIndex);
    const box = byId("latex-pdf-describe-" + refIndex + "-text");
    if (box) entry.text = box.value;
    const lineText = texLine(ref.line);
    const draft = drafts.altDraft(lineText === undefined ? "" : lineText, entry.text);
    if (draft.status !== "line") {
      // Say why next to the box, keep what the person wrote, and let the toast be the one voice.
      entry.msg = describeMessageFor(draft.reason, ref.line);
      entry.msgLine = draft.reason === "empty" ? "" : lineText || "";
      paintDescribeMessage(refIndex);
      toastWarning(entry.msg);
      return;
    }
    entry.text = draft.alt;
    entry.confirmed = true;
    entry.msg = "";
    entry.msgLine = "";
    renderImages();
    const stats = altStats();
    // Focus first, then the one announcement (UX-PLAN.md § 5). No toast fires on success and the count is a
    // plain paragraph, so this is the only voice.
    focusAfterConfirm(refIndex);
    say("Alt text set for " + ref.target + ". " + stats.done + " of " + stats.total + " described.");
  }

  /**
   * Focus goes to the next picture's alt text box that still needs describing (the ones after this card
   * first, then from the top). When none is left it goes to THIS card's Change alt text button, which the
   * redraw has just put where the box was (D-71).
   */
  function focusAfterConfirm(fromIndex) {
    const assign = computeAssignments();
    const open = [];
    state.refs.forEach(function (ref, refIndex) {
      if (!isDescribable(ref) || altEntry(refIndex).confirmed) return;
      const hasPicture = assign.items.some(function (item) {
        return item.refIndex === refIndex;
      });
      if (hasPicture) open.push(refIndex);
    });
    const later = open.filter(function (refIndex) {
      return refIndex > fromIndex;
    });
    const next = later.length ? later[0] : open.length ? open[0] : -1;
    const target = byId(next === -1 ? "latex-pdf-describe-" + fromIndex + "-change" : "latex-pdf-describe-" + next + "-text");
    if (target) target.focus();
  }

  function onChangeAlt(refIndex) {
    altEntry(refIndex).confirmed = false;
    renderImages();
    const box = byId("latex-pdf-describe-" + refIndex + "-text");
    if (box) box.focus();
  }

  /** The "Describe this picture" box for one picture with no alt text. */
  function renderDescribe(li, ref, refIndex, added) {
    if (!isDescribable(ref) || !window.LatexPdfDrafts) return;
    const entry = altEntry(refIndex);
    const base = "latex-pdf-describe-" + refIndex;
    const headId = "latex-pdf-ref-head-" + refIndex;
    const box = el("div", { class: "latex-pdf-describe", id: base });
    li.appendChild(box);

    if (entry.confirmed) {
      box.appendChild(el("p", { class: "latex-pdf-describe-done" }, [el("strong", { text: "Alt text you wrote here:" })]));
      box.appendChild(el("p", { id: base + "-confirmed-text", class: "latex-pdf-describe-text", text: entry.text }));
      const change = el("button", { type: "button", id: base + "-change", class: "latex-pdf-small", "aria-describedby": headId }, [iconSpan("pencil"), " Change alt text"]);
      change.addEventListener("click", function () {
        onChangeAlt(refIndex);
      });
      box.appendChild(el("p", { class: "latex-pdf-draft-actions" }, [change]));
      return;
    }
    // No file yet: the card itself says so, and the box appears once the file is added (2.4f parcel 2).
    // The picture is shown on the card, in its left column, not repeated here.
    if (!added) {
      li.removeChild(box);
      return;
    }

    // The label names the picture, so the box needs no other pointer to it. The four guidelines
    // are the one list in the closed fold-away above the cards.
    const textId = base + "-text";
    box.appendChild(el("label", { for: textId, text: "Alt text for " + ref.target }));
    const area = el("textarea", { id: textId, rows: "3", "aria-describedby": IDS.ALT_GUIDELINES_TEXT + " " + base + "-msg" });
    area.value = entry.text;
    area.addEventListener("input", function () {
      const current = altEntry(refIndex);
      current.text = area.value;
      if (current.msg) {
        current.msg = "";
        current.msgLine = "";
        paintDescribeMessage(refIndex);
      }
    });
    box.appendChild(area);
    box.appendChild(el("div", { id: base + "-msg" }));

    // One row of buttons, in this order: Use this alt text, then Draft with AI (so Tab goes box, Use, Draft).
    const actions = el("p", { class: "latex-pdf-draft-actions", id: base + "-actions" });
    const use = el("button", { type: "button", id: base + "-use", class: "latex-pdf-primary latex-pdf-small", "aria-describedby": headId, text: "Use this alt text" });
    use.addEventListener("click", function () {
      onUseAlt(refIndex);
    });
    actions.appendChild(use);
    box.appendChild(actions);
    box.appendChild(el("p", { class: "latex-pdf-help", text: "Draft with AI shows you exactly what it will send before anything leaves this page." }));

    // "Draft with AI" opens 2.4c's own confirm view under the buttons; its draft fills the box above.
    const aiHost = el("div", { id: base + "-ai" });
    box.appendChild(aiHost);
    const draftsUi = window.LatexPdfDraftsUI;
    if (draftsUi && typeof draftsUi.attachAlt === "function") {
      const aiButton = draftsUi.attachAlt(aiHost, {
        line: ref.line,
        base: base + "-draft",
        label: "Draft with AI",
        buttonHost: actions,
        getContext: draftContext,
        onFill: function (text) {
          fillDescribeBox(refIndex, text);
        },
        extraNote: function () {
          return altEntry(refIndex).text.trim() !== ""
            ? "The draft will replace what is in the alt text box. Nothing is used until you press Use this alt text."
            : "";
        },
      });
      if (aiButton) {
        aiButton.setAttribute("aria-describedby", headId);
        aiButton.classList.add("latex-pdf-small");
      }
    }
    paintDescribeMessage(refIndex);
  }

  // ── Picture cards (roadmap 2.4f parcel 2) ─────────────────────────────────
  /** An icon from the shared library as a hidden span. The inline pattern, so a redraw needs no follow-up call. */
  function iconSpan(name) {
    const span = el("span", { "aria-hidden": "true" });
    if (typeof window.getIcon === "function") span.innerHTML = window.getIcon(name);
    return span;
  }

  /** The chip at the end of a card's top row: a word and an icon. It is plain text, never a live region. */
  function renderChip(chip) {
    return el("span", { class: "latex-pdf-chip " + (chip.done ? "latex-pdf-chip-done" : "latex-pdf-chip-todo"), "data-chip": chip.key }, [iconSpan(chip.icon), chip.label]);
  }

  /** The left column: the picture itself (or a box saying it is not added), its name and size, and one file button. */
  function renderCardPicture(ref, refIndex, added) {
    const col = el("div", { class: "latex-pdf-card-picture" });
    const headId = "latex-pdf-ref-head-" + refIndex;
    if (!added) {
      col.appendChild(el("div", { class: "latex-pdf-thumb-empty" }, [iconSpan("image"), el("span", { text: "Not added yet" })]));
    } else {
      const mime = PICTURE_MIME[utils().extensionOf(added.upload.name)];
      if (mime) {
        const url = URL.createObjectURL(new Blob([added.upload.bytes], { type: mime }));
        state.describeUrls.push(url);
        // The picture is the thing being described, so its text alternative names the file and never the draft.
        col.appendChild(el("img", { class: "latex-pdf-thumb", src: url, alt: "Picture to describe: " + added.upload.name }));
      } else {
        col.appendChild(
          el("p", { text: "This picture is a PDF, so the page cannot show it." + (isDescribable(ref) ? " Describe it from your own copy." : "") }),
        );
      }
      col.appendChild(el("p", { class: "latex-pdf-help" }, [el("strong", { text: added.upload.name }), ", " + utils().formatBytes(added.upload.bytes.length)]));
    }
    // 2.4f parcel 10 (D-83): a compact version of the site's upload area. The label is the visible control
    // (icon and words); the native input is visually hidden, stays the focusable named control, and the area
    // shows the focus ring through :focus-within. No formats line here, so a grid of cards stays readable.
    const inputId = "latex-pdf-ref-input-" + refIndex;
    const input = el("input", { type: "file", id: inputId, class: "visually-hidden", accept: ".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf", "aria-describedby": headId, "data-ref": String(refIndex) });
    // Rebuilt on every redraw, so it is not tracked for cleanup: it goes with its element.
    input.addEventListener("change", onRefFileChosen);
    const label = el("label", { for: inputId, id: "latex-pdf-ref-label-" + refIndex, class: "latex-pdf-upload-label" }, [iconSpan("fileUpload"), el("span", { class: "latex-pdf-upload-text", text: added ? "Replace file" : "Choose file" })]);
    col.appendChild(el("div", { class: "latex-pdf-upload-area latex-pdf-upload-compact" }, [label, input]));
    return col;
  }

  /** Several files fit one picture: the choice sits inside this card (D-44 matching, 2.4f parcel 2). */
  function renderChoice(ref, refIndex, choice) {
    const fs = el("fieldset", { class: "latex-pdf-choice" });
    fs.appendChild(el("legend", { text: "Which file is " + ref.target + " (line " + ref.line + ")?" }));
    choice.uploadIndexes.forEach(function (uploadIndex) {
      const id = "latex-pdf-choice-" + refIndex + "-" + uploadIndex;
      const upload = state.pool[uploadIndex];
      const radio = el("input", { type: "radio", id: id, name: "latex-pdf-choice-" + refIndex, value: String(uploadIndex) });
      radio.addEventListener("change", function () {
        state.chosen[refIndex] = uploadIndex;
        renderImages();
        updateLimitsAndBuild();
        // The radios have gone now the choice is made, so focus would fall to the page.
        // Send it to this card's file button, the nearest stable control.
        const next = byId("latex-pdf-ref-input-" + refIndex);
        if (next) next.focus();
        say(upload.name + " chosen for " + ref.target + ". " + progressSentence());
      });
      fs.appendChild(
        el("div", {}, [radio, el("label", { for: id, text: upload.name + (upload.from ? " (from " + upload.from + ")" : "") + ", " + utils().formatBytes(upload.bytes.length) })]),
      );
    });
    return fs;
  }

  /** The right column, by state. */
  function renderCardText(ref, refIndex, added, choice) {
    const col = el("div", { class: "latex-pdf-card-text" });
    const U = utils();
    if (choice) {
      col.appendChild(el("p", { text: "More than one file could be this picture. Choose one." }));
      col.appendChild(renderChoice(ref, refIndex, choice));
      return col;
    }
    if (!added) {
      const last = U.lastPart(ref.target);
      const looking = el("p", {}, ["The page is looking for a file named ", el("strong", { text: U.isImageName(last) ? last : U.lookingForName(ref) }), U.isImageName(last) ? "." : ", as a PNG, JPEG or PDF."]);
      col.appendChild(looking);
      if (state.needed.indexOf(refKey(ref)) !== -1) col.appendChild(el("p", { text: "The service still needs this picture." }));
      if (isDescribable(ref)) col.appendChild(el("p", { text: "This picture has no alt text. You can describe it once the file is added." }));
      return col;
    }
    if (ref.isArtifact) col.appendChild(el("p", { text: "Your file marks this picture as decoration, so it needs no alt text." }));
    else if (ref.hasAlt) col.appendChild(el("p", { text: "Your file already gives this picture alt text." }));
    return col;
  }

  function renderCard(ref, refIndex, added, choice) {
    const chip = utils().pictureChip({
      added: Boolean(added),
      ambiguous: Boolean(choice),
      isArtifact: Boolean(ref.isArtifact),
      hasAlt: Boolean(ref.hasAlt),
      confirmed: isDescribable(ref) && altEntry(refIndex).confirmed,
    });
    const card = el("li", { class: "latex-pdf-ref latex-pdf-card", id: "latex-pdf-card-" + refIndex });
    const head = el("div", { class: "latex-pdf-card-head" });
    head.appendChild(el("h3", { class: "latex-pdf-card-title", id: "latex-pdf-ref-head-" + refIndex }, [ref.target + " ", el("span", { class: "latex-pdf-help", text: "line " + ref.line })]));
    head.appendChild(renderChip(chip));
    card.appendChild(head);
    const body = el("div", { class: "latex-pdf-card-body" });
    body.appendChild(renderCardPicture(ref, refIndex, added));
    const text = renderCardText(ref, refIndex, added, choice);
    body.appendChild(text);
    card.appendChild(body);
    renderDescribe(text, ref, refIndex, added);
    attachDrop(card, function (files) {
      return onCardDrop(refIndex, files);
    });
    return card;
  }

  // ── Drag and drop on the picture areas (D-65) ─────────────────────────────
  /**
   * Makes one element take dropped files. The real button stays the control; a drop gives the same
   * handler the files a chooser would. The highlight is a class (the border changes, so it shows
   * under forced colours) and says nothing aloud.
   */
  function dropHandlers(zone, onFiles) {
    return {
      over: function (event) {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
        zone.classList.add(DRAG_OVER_CLASS);
      },
      leave: function (event) {
        if (event.relatedTarget && zone.contains(event.relatedTarget)) return;
        zone.classList.remove(DRAG_OVER_CLASS);
      },
      drop: function (event) {
        event.preventDefault();
        event.stopPropagation(); // a card sits inside nothing that also takes drops, but the area round Add pictures must not see it twice
        zone.classList.remove(DRAG_OVER_CLASS);
        const files = event.dataTransfer && event.dataTransfer.files;
        if (!files || files.length === 0) return;
        onFiles(Array.prototype.slice.call(files));
      },
    };
  }

  /** For an element rebuilt on every redraw: its listeners go with it. */
  function attachDrop(zone, onFiles) {
    const h = dropHandlers(zone, onFiles);
    zone.addEventListener("dragover", h.over);
    zone.addEventListener("dragleave", h.leave);
    zone.addEventListener("drop", h.drop);
  }

  /** For an element that stays: tracked, so cleanup removes the listeners. */
  function wireDrop(zone, onFiles) {
    if (!zone) return;
    const h = dropHandlers(zone, onFiles);
    on(zone, "dragover", h.over);
    on(zone, "dragleave", h.leave);
    on(zone, "drop", h.drop);
  }

  async function onCardDrop(refIndex, files) {
    if (files.length > 1) {
      toastWarning("Drop one file at a time on a picture. To add several, drop them on Add pictures.");
      return;
    }
    await handleRefFile(refIndex, files[0], null);
  }

  function renderImages() {
    const section = byId(IDS.IMAGES);
    if (!section) return;
    show(IDS.IMAGES, true);
    const none = state.refs.length === 0 && state.unresolved.length === 0;
    show(IDS.IMAGES_NONE, none);
    show(IDS.IMAGES_TOOLS, state.refs.length > 0);
    const assign = computeAssignments();

    // Remember which control had focus, so a redraw does not drop it.
    const activeId = document.activeElement && document.activeElement.id;

    revokeDescribeUrls();
    const total = state.refs.length;
    setText(IDS.IMAGES_INTRO, "Your file uses " + plural(total, "picture", "pictures") + ". Add them all at once and the page matches them by name.");
    const list = clear(IDS.REF_LIST);
    state.refs.forEach(function (ref, refIndex) {
      const added = assign.items.filter(function (i) {
        return i.refIndex === refIndex;
      })[0];
      const choice = assign.ambiguous.filter(function (a) {
        return a.refIndex === refIndex;
      })[0];
      list.appendChild(renderCard(ref, refIndex, added, choice));
    });
    updateAltSummary(assign);

    // References nobody could resolve: say which and carry on. A fold-away, closed, shown only when needed
    // (2.4f parcel 3); a redraw keeps it open if the person had opened it.
    const wasOpen = Boolean(byId(IDS.UNRESOLVED) && byId(IDS.UNRESOLVED).querySelector("details[open]"));
    const unresolved = clear(IDS.UNRESOLVED);
    show(IDS.UNRESOLVED, state.unresolved.length > 0);
    if (state.unresolved.length) {
      const ul = el("ul");
      state.unresolved.forEach(function (r) {
        ul.appendChild(el("li", { text: "Line " + r.line + ": " + (r.target || "(no name)") + ". " + unresolvedReason(r.reason) }));
      });
      const fold = el("details", { class: "latex-pdf-fold", id: "latex-pdf-unresolved-fold" }, [
        el("summary", { text: "Pictures this page cannot ask for (" + state.unresolved.length + ")" }),
        el("p", { text: "For these the page cannot work out which file is wanted. The build carries on, and LaTeX will say if one is missing." }),
        ul,
      ]);
      if (wasOpen) fold.open = true;
      unresolved.appendChild(fold);
    }

    // Uploads nothing asked for: worth saying, never an error.
    const extras = clear(IDS.EXTRAS);
    const unused = assign.unusedPool.map(function (i) {
      return state.pool[i].name;
    });
    show(IDS.EXTRAS, unused.length > 0);
    if (unused.length) {
      extras.textContent = "Not used by any picture in your file, so not sent: " + unused.join(", ") + ".";
    }

    if (activeId && byId(activeId)) byId(activeId).focus();
  }

  function unresolvedReason(reason) {
    switch (reason) {
      case "macro":
        return "The name uses a LaTeX command or a placeholder.";
      case "graphicspath-macro":
        return "The folder list (graphicspath) uses a LaTeX command.";
      case "name-not-allowed":
        return "The name has a space or a character the service does not accept in a picture path.";
      case "outside-folder":
        return "The name points outside the project folder.";
      case "unsupported-format":
        return "This type of picture is not accepted. Use PNG, JPEG or PDF.";
      case "no-target":
        return "No picture name follows the command.";
      default:
        return "The page cannot work out the file.";
    }
  }

  async function readFileBytes(file) {
    return new Uint8Array(await file.arrayBuffer());
  }

  /** A card's file chooser changed. The drop on a card comes to the same handler below. */
  async function onRefFileChosen(event) {
    const input = event.target;
    const refIndex = Number(input.getAttribute("data-ref"));
    const file = input.files && input.files[0];
    if (!file) return;
    await handleRefFile(refIndex, file, input);
  }

  /**
   * One file for one picture, from the card's chooser or from a drop on the card (D-65): a dropped
   * file is checked, matched, announced and focused exactly as a chosen one. Focus stays on the
   * card's file button, which keeps its place and becomes Replace file.
   */
  async function handleRefFile(refIndex, file, input) {
    const ref = state.refs[refIndex];
    if (!ref) return;
    if (!utils().isImageName(file.name) || !utils().pathFor(ref, file.name)) {
      toastWarning(
        file.name + " cannot be used for " + ref.target + ". Choose a " + utils().EXTENSION_ORDER.join(", ").toUpperCase() + " file whose type the picture's name allows.",
      );
      if (input) input.value = "";
      return;
    }
    state.direct[refIndex] = { name: file.name, bytes: await readFileBytes(file), from: "" };
    delete state.chosen[refIndex];
    renderImages();
    updateLimitsAndBuild();
    const button = byId("latex-pdf-ref-input-" + refIndex);
    if (button) button.focus();
    say(file.name + " added for " + ref.target + ". " + progressSentence());
  }

  function progressSentence() {
    const a = computeAssignments();
    const missing = a.wanting.length + a.ambiguous.length;
    if (missing === 0) return "All pictures added.";
    return state.refs.length - missing + " of " + state.refs.length + " pictures added.";
  }

  /** Add pictures: the one hidden input takes files and ZIPs; a drop on the area comes to addPictureFiles too. */
  async function onBatchChosen() {
    const input = byId(IDS.BATCH_INPUT);
    const files = Array.prototype.slice.call((input && input.files) || []);
    if (!files.length) return;
    await addPictureFiles(files);
    input.value = "";
  }

  /**
   * Every file chosen or dropped on Add pictures goes through here: a ZIP is opened, a PNG, JPEG or
   * PDF joins the pool, anything else is named as left out. One announcement for the whole event.
   */
  async function addPictureFiles(files) {
    const skipped = [];
    const zips = []; // { name, count }
    let loose = 0;
    let zipFailed = false;
    for (const file of files) {
      if (utils().isZipName(file.name)) {
        const count = await readZip(file);
        if (count === null) zipFailed = true;
        else zips.push({ name: file.name, count: count });
        continue;
      }
      if (!utils().isImageName(file.name)) {
        skipped.push(file.name);
        continue;
      }
      state.pool.push({ name: file.name, bytes: await readFileBytes(file), from: "" });
      loose += 1;
    }
    // A ZIP that could not be read has already said so through its own error toast: that is the one voice.
    if (zipFailed && loose === 0 && zips.length === 0 && skipped.length === 0) return;
    afterPoolChange(loose, skipped, zips);
    // After the dialog closes focus can be on the page; the button a person used is the place to be.
    const active = document.activeElement;
    if (!active || active === document.body) {
      const add = byId(IDS.ADD_BTN);
      if (add) add.focus();
    }
  }

  /** Opens one ZIP into the pool. Returns how many pictures it gave, or null when it could not be read. */
  async function readZip(file) {
    const JSZipLib = window.JSZip; // resolved at call time, never captured
    if (!JSZipLib) {
      toastError("The ZIP reader did not load, so a ZIP cannot be opened. Add the pictures one by one or together instead.");
      return null;
    }
    try {
      const zip = await JSZipLib.loadAsync(file);
      const entries = Object.keys(zip.files).map(function (name) {
        return { name: name, dir: zip.files[name].dir };
      });
      const kept = utils().filterZipEntries(entries);
      const cap = currentLimits().FILES_TOTAL_BYTES * 3;
      let total = 0;
      let added = 0;
      for (const entry of kept) {
        const bytes = await zip.files[entry.entryName].async("uint8array");
        total += bytes.length;
        if (total > cap) {
          toastError("That ZIP holds far more picture data than the service accepts, so it was not read further.");
          break;
        }
        state.pool.push({ name: entry.name, bytes: bytes, from: file.name });
        added += 1;
      }
      return added;
    } catch (error) {
      logError("ZIP could not be read", error);
      toastError("That ZIP could not be opened. Check it is a ZIP file, or add the pictures one by one.");
      return null;
    }
  }

  function afterPoolChange(added, skipped, zips) {
    renderImages();
    updateLimitsAndBuild();
    const parts = zips.map(function (z) {
      return plural(z.count, "picture", "pictures") + " found in " + z.name + ".";
    });
    if (added > 0 || zips.length === 0) parts.push(plural(added, "picture", "pictures") + " added.");
    let message = parts.join(" ");
    if (skipped.length) message += " Not a PNG, JPEG or PDF, so left out: " + skipped.join(", ") + ".";
    say(message + " " + progressSentence());
  }

  // ── Limits (before anything is sent) ──────────────────────────────────────
  function updateLimitsAndBuild() {
    const box = clear(IDS.LIMITS);
    if (!state.tex) return;
    const assign = computeAssignments();
    const files = filesForLimits(assign);
    const sendText = effectiveCopy().source; // the copy is a little longer than the person's file
    const problems = utils().limitProblems(sendText, files, currentLimits());
    assign.clashes.forEach(function (path) {
      problems.push({ code: "clash", message: "Two different files are both meant to be " + path + ". Remove one." });
    });
    const body = utils().estimateBodyBytes(sendText, files);
    show(IDS.LIMITS, problems.length > 0 || body > window.LatexPdfConfig.CONFIG.SLOW_BODY_BYTES);
    if (problems.length) {
      box.appendChild(el("h3", { text: "Too much to send" }));
      const ul = el("ul");
      problems.forEach(function (p) {
        ul.appendChild(el("li", { text: p.message }));
      });
      box.appendChild(ul);
    } else if (body > window.LatexPdfConfig.CONFIG.SLOW_BODY_BYTES) {
      box.appendChild(
        el("p", { text: "This is " + utils().formatBytes(body) + " to send. A large set is slower to upload, so allow some extra time." }),
      );
    }
    const buildBtn = byId(IDS.BUILD_BTN);
    if (buildBtn) {
      if (problems.length) buildBtn.setAttribute("aria-disabled", "true");
      else buildBtn.removeAttribute("aria-disabled");
    }
    return problems;
  }

  // ── Build ─────────────────────────────────────────────────────────────────
  function onBuild() {
    return buildFlow(null);
  }

  /** "Build the projector PDF too" (D-75): the same build, asking for the projector PDF. */
  function onBuildProjector() {
    return buildFlow(SLIDES_MODE.PROJECTOR);
  }

  /** @param {string|null} slides - "projector" for the projector PDF, or null for the default (the handout for a deck) */
  async function buildFlow(slides) {
    if (state.working) return;
    if (!state.tex || state.phase === PHASE.IDLE) {
      toastWarning("Check a file first.");
      return;
    }
    if (!signedIn()) {
      toastWarning("Sign in with your University account on the Set Up page first.");
      return;
    }
    // D-94: the service cannot build beamer (D-78), so a deck that has not been converted stops here, before any
    // request. The toast is the one voice (it stays on screen and announces once); focus goes to Convert to ltx-talk.
    if (state.beamer) {
      // A repeat press inside the duplicate window returns null; keep the id of the toast still showing.
      convertFirstToastId = toastWarning("Convert the slides to ltx-talk before you build. The service cannot build beamer slides.") || convertFirstToastId;
      const convertBtn = byId(IDS.CONVERT_BTN);
      if (convertBtn) convertBtn.focus();
      return;
    }
    const assign = computeAssignments();
    // D-64: a picture the page listed and has no file for stops the build here, before any request. Missing
    // alt text never does. The toast is the one voice (it stays on screen and announces once); focus goes
    // to the first missing picture's Choose file button. A picture the page could not list, or one with
    // several files that fit, still goes to the service, which stays the authority.
    if (assign.wanting.length > 0) {
      toastWarning(
        utils().missingPicturesMessage(
          assign.wanting.map(function (refIndex) {
            return state.refs[refIndex].target;
          }),
        ),
      );
      const choose = byId("latex-pdf-ref-input-" + assign.wanting[0]);
      if (choose) choose.focus();
      return;
    }
    const problems = updateLimitsAndBuild() || [];
    if (problems.length) {
      toastWarning("Too much to send. " + problems[0].message);
      focusHeading(IDS.IMAGES_HEADING);
      return;
    }
    // JSON, even with no pictures, whenever the file names a bibliography: only a JSON body makes the service
    // compare the .bib files it names with what was sent (a missing-file answer before LaTeX starts).
    let files = null;
    if (state.refs.length > 0 || (bib() && bib().hasBibliography())) {
      files = {};
      Object.keys(assign.byPath).forEach(function (path) {
        files[path] = utils().bytesToBase64(assign.byPath[path].upload.bytes);
      });
      bibFiles().forEach(function (f) {
        files[f.path] = utils().bytesToBase64(f.bytes);
      });
    }
    // D-60: with confirmed alt text the page builds from a copy that carries it. The person's own text is
    // never changed, and with nothing confirmed the request is exactly what it was before 2.4d.
    const copy = effectiveCopy();
    const sendText = copy.applied.length > 0 ? copy.source : state.tex.text;
    state.working = true;
    setBusyButtons(true);
    const myRun = ++state.runId;
    state.busyAnnounced = false;
    show(IDS.BUILD_ERROR, false);
    // The projector PDF is built beside the handout, so the handout's result stays on screen while it builds.
    if (!slides) show(IDS.RESULT, false);
    const priorPhase = state.phase;
    state.phase = PHASE.BUILDING;
    const cfg = window.LatexPdfConfig.CONFIG;
    startProgress(
      BOX.BUILD,
      slides ? "Building the projector PDF." : "Building the PDF.",
      "The service may take about " + cfg.COLD_START_SECONDS + " seconds to start, then about " + cfg.BUILD_SECONDS_FROM + " to " + cfg.BUILD_SECONDS_TO + " seconds to build.",
    );
    say(slides ? "Building your projector PDF. This can take up to a minute." : "Building your PDF. This can take up to a minute.");
    try {
      const outcome = await api().buildWithRetry(sendText, files, {
        onBusy: function (info) {
          // Announced once, on the first busy answer. The visible line updates each time.
          setText(IDS.BUILD_PROGRESS_TEXT, "The service is busy with another build. Trying again in " + info.seconds + " seconds (try " + (info.attempt + 1) + " of " + info.maxAttempts + ").");
          if (!state.busyAnnounced) {
            state.busyAnnounced = true;
            say("The service is busy with another build. It will try again by itself.");
          }
        },
        shouldStop: function () {
          return myRun !== state.runId;
        },
      }, slides);
      if (myRun !== state.runId) return;
      stopProgress();
      const result = outcome.result;
      if (outcome.gaveUp) {
        state.phase = slides ? priorPhase : PHASE.CHECKED;
        toastWarning(
          "The service is still busy after " + outcome.attempts + " tries. Press " + (slides ? "Build the projector PDF too" : "Build PDF") + " to try again.",
        );
        return;
      }
      if (!result.ok) {
        state.phase = slides ? priorPhase : PHASE.CHECKED;
        showFailure(result, "build");
        return;
      }
      if (slides) {
        finishProjector(result.body);
        state.phase = priorPhase;
        return;
      }
      state.projector = null; // a new handout makes an older projector PDF out of date
      state.build = result.body;
      state.builtCopy = copy.applied.length > 0 || copy.refused.length > 0 ? copy : null;
      state.builtSig = utils().buildSignature(sendText, currentBuildInputs().files);
      state.phase = PHASE.BUILT;
      try {
        state.pdfBlob = utils().base64ToBlob(result.body.pdf.base64, result.body.pdf.mediaType || "application/pdf");
      } catch (error) {
        logError("PDF could not be decoded", error);
        toastError("The service built a PDF but this page could not read it. Try again.");
        state.phase = PHASE.CHECKED;
        return;
      }
      renderResult(result.body);
      announceResult(result.body);
      focusHeading(IDS.RESULT_HEADING);
    } finally {
      if (myRun === state.runId) {
        state.working = false;
        setBusyButtons(false);
      }
    }
  }

  function announceResult(body) {
    // One announcement for the build: the outcome, then (only when the references came out wrong) what BibTeX or Biber did.
    const extra = bib() ? bib().resultSentence(body) : "";
    say(utils().outcomeSummary(body.validation).announcement + (extra ? " " + extra : ""));
  }

  // ── Result ────────────────────────────────────────────────────────────────
  function dl(rows) {
    const list = el("dl", { class: "latex-pdf-facts" });
    rows.forEach(function (row) {
      list.appendChild(el("dt", { text: row[0] }));
      // Values in bold, labels in normal weight (Matthew's standing rule for label and value rows).
      list.appendChild(el("dd", {}, [el("strong", { text: row[1] })]));
    });
    return list;
  }

  /** A fold-away. Native details, closed unless asked. */
  function fold(id, label, open, children) {
    const node = el("details", { id: id, class: "latex-pdf-fold" }, [el("summary", { text: label })].concat(children));
    if (open) node.open = true;
    return node;
  }

  /** The outcome box: the icon and the words say Passed, Failed or Not checked, and a failed list sits under it. */
  function renderOutcome(v) {
    const summary = utils().outcomeSummary(v);
    const box = clear(IDS.OUTCOME);
    box.className = "latex-pdf-verdict latex-pdf-verdict-" + summary.key;
    box.appendChild(iconSpan(summary.icon));
    box.appendChild(el("div", {}, [el("p", { class: "latex-pdf-verdict-lead", text: summary.lead }), el("p", { text: summary.rest })]));
    if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(box);
    return summary;
  }

  function renderFailedRules(out, v) {
    if (!out || !(v.failedRules || []).length) return;
    const ul = el("ul", { class: "latex-pdf-failed-rules" });
    v.failedRules.forEach(function (r) {
      ul.appendChild(
        el("li", { text: "Clause " + r.clause + ", test " + r.test + " (" + r.specification + "): " + r.description + " Found " + r.count + " time" + (r.count === 1 ? "" : "s") + "." }),
      );
    });
    out.appendChild(ul);
  }

  /** "Check these yourself": the two lists only a person can judge, and any alt text this page could not place. */
  function renderChecks(out, body) {
    const tags = body.tags || {};
    out.appendChild(el("h3", { text: "Check these yourself" }));

    out.appendChild(el("h4", { text: "Headings, as a screen reader will list them" }));
    const headings = tags.headings || [];
    if (headings.length === 0) out.appendChild(el("p", { text: "The PDF has no headings." }));
    else {
      const ol = el("ol", { class: "latex-pdf-outline" });
      headings.forEach(function (h) {
        ol.appendChild(el("li", { class: "latex-pdf-outline-" + h.level, text: "Level " + h.level + ": " + h.text }));
      });
      out.appendChild(ol);
      if (tags.headingJumps) out.appendChild(el("p", { text: plural(tags.headingJumps, "place skips", "places skip") + " a heading level." }));
    }

    out.appendChild(el("h4", { text: "Pictures and their alt text" }));
    const rows = utils().figureRows(tags.figures || [], (body.images || {}).used || []);
    if (rows.length === 0) out.appendChild(el("p", { text: "The PDF has no pictures." }));
    else {
      const ol = el("ol", { class: "latex-pdf-figures" });
      rows.forEach(function (row) {
        const li = el("li", { class: row.missing ? "latex-pdf-figure-missing" : "latex-pdf-figure" });
        if (row.missing) {
          li.appendChild(el("strong", { text: "No alt text." }));
          if (row.where) li.appendChild(document.createTextNode(" " + row.where));
        } else {
          li.appendChild(document.createTextNode(row.alt));
        }
        ol.appendChild(li);
      });
      out.appendChild(ol);
    }

    // Alt text this page could not place in its copy: the PDF was built without it (D-60).
    const refused = (state.builtCopy && state.builtCopy.refused) || [];
    if (refused.length) {
      out.appendChild(el("h4", { text: "Alt text to add to your file yourself" }));
      refused.forEach(function (item) {
        out.appendChild(el("p", { text: "Line " + item.line + ": copy this line into your file yourself. The PDF was built without this alt text. Your alt text: " + item.alt }));
        if (item.lineText) out.appendChild(window.LatexPdfUtils.latexBox(item.lineText));
      });
    }
  }

  /** "What is in the PDF": the counts and the pictures, with the path each picture was sent under. */
  function renderContents(out, body) {
    const v = body.validation || {};
    const tags = body.tags || {};
    const f = tags.formulas || {};
    const c = tags.counts || {};
    const rows = [
      ["Title", tags.title || "none"],
      ["Language", (tags.languages || []).join(", ") || "none"],
      ["Formulas", f.total != null ? f.total + " (" + f.withStructureElements + " with structure, " + f.withAssociatedFile + " with MathML attached, " + f.withAltText + " with alt text, " + f.withNothing + " with nothing)" : "none reported"],
      ["Lists", String(c.lists != null ? c.lists : 0)],
      ["Tables", String(c.tables != null ? c.tables : 0)],
      ["Links", String(c.links != null ? c.links : 0)],
      ["PDF version", tags.pdfVersion || "unknown"],
    ];
    if (v.profile) rows.push(["Checked against", v.profile]);
    const children = [dl(rows)];

    // The path each picture was sent under is shown only here (the card no longer carries it).
    const im = body.images || {};
    if ((im.used || []).length || (im.unused || []).length || (im.unresolved || []).length) {
      children.push(el("h4", { text: "Pictures" }));
      const ul = el("ul");
      (im.used || []).forEach(function (u) {
        ul.appendChild(el("li", { text: "Used: " + u.target + " (line " + u.line + "), sent as " + u.path }));
      });
      (im.unused || []).forEach(function (p) {
        ul.appendChild(el("li", { text: "Sent but not used by your file: " + p }));
      });
      (im.unresolved || []).forEach(function (r) {
        ul.appendChild(el("li", { text: "Could not check: " + r.target + " (line " + r.line + "). " + unresolvedReason(r.reason) }));
      });
      children.push(ul);
    }
    out.appendChild(fold("latex-pdf-contents", "What is in the PDF", false, children));
  }

  /** "Notes from LaTeX", in plain words (UX-PLAN.md § 3). Left out when LaTeX said nothing. */
  function renderNotes(out, body) {
    const notes = utils().latexNotes(body.warnings, (body.validation || {}).status);
    if (notes.none) return;
    const children = [];
    notes.lookAt.forEach(function (group) {
      children.push(el("p", { text: group.lead }));
      const ul = el("ul", { class: "latex-pdf-note-lines" });
      group.lines.forEach(function (line) {
        ul.appendChild(el("li", { text: line }));
      });
      children.push(ul);
    });
    if (notes.packages) {
      children.push(el("p", { text: notes.packages.lead }));
      const ul = el("ul", { class: "latex-pdf-note-lines" });
      if (notes.packages.partly.length) ul.appendChild(el("li", { text: "partly tested: " + notes.packages.partly.join(", ") }));
      if (notes.packages.unrated.length) ul.appendChild(el("li", { text: "not yet rated: " + notes.packages.unrated.join(", ") }));
      notes.packages.other.forEach(function (line) {
        ul.appendChild(el("li", { text: line }));
      });
      children.push(ul);
    }
    out.appendChild(fold("latex-pdf-notes", notes.label, notes.open, children));
  }

  function renderResult(body) {
    const U = utils();
    const out = clear(IDS.RESULT_BODY);
    show(IDS.RESULT, true);
    renderAltCopy();
    const v = body.validation || {};

    // The outcome and the downloads come first; the failed checks sit straight under the outcome box.
    renderOutcome(v);
    renderFailedRules(clear(IDS.FAILED), v);
    if (bib()) bib().renderResult(body); // what BibTeX did: a failed step is still a built PDF that passed (5.4a, Finding 3)
    renderChecks(out, body);
    renderContents(out, body);
    renderNotes(out, body);

    const pdf = body.pdf || {};
    const label = byId(IDS.DOWNLOAD_LABEL);
    if (label) label.textContent = "Download " + U.downloadName(state.tex.name) + " (" + U.formatBytes(pdf.bytes || 0) + ")";
    renderProjectorOffer(body);
    updateStale();
  }

  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, REVOKE_DELAY_MS);
  }

  function onDownload() {
    if (!state.pdfBlob || !state.tex) return;
    saveBlob(state.pdfBlob, utils().downloadName(state.tex.name));
  }

  /** The offer beside the PDF download: the copy the build used, only when it carries confirmed alt text (D-60). */
  function renderAltCopy() {
    const copy = state.builtCopy;
    const has = Boolean(copy) && copy.applied.length > 0 && Boolean(state.tex) && Boolean(window.LatexPdfDrafts);
    show(IDS.ALT_COPY, has);
    show(IDS.DOWNLOAD_TEX_BTN, has);
    if (!has) return;
    setText(
      IDS.ALT_COPY_NOTE,
      "The PDF was built from a copy of your file that holds the alt text you wrote here, for " + plural(copy.applied.length, "picture", "pictures") + ". Your own file was not changed.",
    );
  }

  function onDownloadTex() {
    if (!state.builtCopy || !state.builtCopy.applied.length || !state.tex || !window.LatexPdfDrafts) return;
    saveBlob(new Blob([state.builtCopy.source], { type: "text/plain;charset=utf-8" }), window.LatexPdfDrafts.correctedTexName(state.tex.name));
  }

  // ── Slides: the converted file, and the projector PDF (6.6b, D-94, D-75) ──
  /** One list item of the converter's words: the line in bold, then what it found and why, then "(Rule N)". */
  function convertItem(item) {
    const parts = utils().convertItemParts(item);
    const children = [];
    if (parts.lead) children.push(el("strong", { text: parts.lead }), " ");
    children.push(parts.rest);
    return el("li", {}, children);
  }

  /**
   * What the converter changed and what it left for the person (D-95): both lists, and the download. Written
   * from state.conv; nothing is shown when this file did not come from a conversion.
   */
  function renderConverted() {
    const conv = state.conv;
    show(IDS.CONVERTED, Boolean(conv));
    if (!conv) return;
    setText(IDS.CONVERTED_SUMMARY, plural(conv.changes.length, "change was", "changes were") + " made to your slides. Your beamer file is not changed. This page now works on the converted file, " + conv.name + ".");
    setText(IDS.CONVERTED_CHANGES_LABEL, "The " + plural(conv.changes.length, "change", "changes"));
    const changes = clear(IDS.CONVERTED_LIST);
    conv.changes.forEach(function (item) {
      changes.appendChild(convertItem(item));
    });
    setText(
      IDS.LEFT_SUMMARY,
      conv.left.length === 0
        ? "Nothing was left for you to decide."
        : plural(conv.left.length, "issue was", "issues were") + " found that the converter could not decide for you. Each line number is in the converted file.",
    );
    const left = clear(IDS.LEFT_LIST);
    show(IDS.LEFT_LIST, conv.left.length > 0);
    conv.left.forEach(function (item) {
      left.appendChild(convertItem(item));
    });
    setText(IDS.DOWNLOAD_CONVERTED_LABEL, "Download the converted file (" + conv.name + ")");
  }

  function onDownloadConverted() {
    if (!state.conv) return;
    saveBlob(new Blob([state.conv.source], { type: "text/plain;charset=utf-8" }), state.conv.name);
  }

  /** The panel's problem box: the converter's own words for a refusal, or the failure's. Focus goes to its heading. */
  function showConvertProblem(message) {
    toastError(message); // the toast is the one voice; the box below is for reading
    showConvertBox(message);
  }

  function showConvertBox(message) {
    const body = clear(IDS.CONVERT_ERROR_BODY);
    show(IDS.CONVERT_ERROR, true);
    body.appendChild(el("p", { text: message }));
    focusHeading(IDS.CONVERT_ERROR_HEADING);
  }

  /**
   * "Convert to ltx-talk": POST /convert, then the check on the converted source, as one event with one
   * announcement. If the conversion is refused or either call fails, the file stays as it was.
   */
  async function onConvert() {
    if (state.working) return;
    if (!state.tex || !state.beamer) return;
    if (!signedIn()) {
      toastWarning("Sign in with your University account on the Set Up page first.");
      return;
    }
    state.working = true;
    setBusyButtons(true);
    const myRun = ++state.runId;
    show(IDS.CONVERT_ERROR, false);
    startProgress(
      BOX.CONVERT,
      "Converting " + state.tex.name + ".",
      "If the service has been idle it may take about 30 seconds to start; the conversion itself takes a moment.",
    );
    say("Converting your slides.");
    try {
      const converted = await api().convert(state.tex.text);
      if (myRun !== state.runId) return;
      if (!converted.ok) {
        stopProgress();
        showFailure(converted, "convert");
        return;
      }
      const reply = converted.body || {};
      if (reply.refused) {
        stopProgress();
        showConvertProblem(String(reply.refused)); // the file stays as it was
        return;
      }
      if (typeof reply.source !== "string" || !Array.isArray(reply.changes) || !Array.isArray(reply.leftForAPerson)) {
        stopProgress();
        showFailure({ ok: false, status: converted.status, body: null, failure: null, headers: {} }, "convert");
        return;
      }
      // The converted file is checked before the page takes it, so a failed check leaves the beamer file as it was.
      const checked = await api().check(reply.source);
      if (myRun !== state.runId) return;
      stopProgress();
      if (!checked.ok) {
        showFailure(checked, "convert");
        return;
      }
      // Hold the pictures and alt text for the converted file's check (D-66), then make the converted file the working one.
      state.carry = stashWork();
      const name = utils().convertedName(state.tex.name);
      const size = new Blob([reply.source]).size;
      const input = byId(IDS.FILE_INPUT);
      if (input) input.value = ""; // so choosing the beamer file again is a change the page hears
      resetResults();
      state.alts = {};
      state.tex = { name: name, text: reply.source, size: size };
      state.conv = { changes: reply.changes, left: reply.leftForAPerson, source: reply.source, name: name };
      setText(IDS.FILE_NAME, name + " (" + utils().formatBytes(size) + ")");
      const keptSentence = showCheckResult(checked.body);
      renderConverted();
      dismissConvertFirstToast(); // the "convert first" message is no longer true; closing it says nothing
      // One announcement for the whole event: the conversion's counts, then the check's words and what was kept.
      // The check that follows does not announce on its own (D-94, point 2).
      say(
        utils().convertedAnnouncement(reply.changes.length, reply.leftForAPerson.length) + " " + utils().checkAnnouncement(needsCounts(checked.body)) + (keptSentence ? " " + keptSentence : ""),
      );
      focusHeading(IDS.CONVERTED_HEADING);
    } finally {
      if (myRun === state.runId) {
        state.working = false;
        setBusyButtons(false);
      }
    }
  }

  /** After a handout of a slide deck builds: offer the projector PDF, and clear any projector PDF of an earlier build. */
  function renderProjectorOffer(body) {
    const offer = Boolean(body && body.slides && body.slides.mode === SLIDES_MODE.HANDOUT);
    show(IDS.PROJECTOR, offer);
    show(IDS.DOWNLOAD_PROJECTOR_BTN, false);
    show(IDS.PROJECTOR_OUTCOME, false);
  }

  /** The projector PDF has built: keep it for download, say so once, and put focus on its download button. */
  function finishProjector(body) {
    let blob;
    try {
      blob = utils().base64ToBlob(body.pdf.base64, body.pdf.mediaType || "application/pdf");
    } catch (error) {
      logError("Projector PDF could not be decoded", error);
      toastError("The service built the projector PDF but this page could not read it. Try again.");
      return;
    }
    state.projector = { blob: blob, body: body };
    setText(IDS.DOWNLOAD_PROJECTOR_LABEL, "Download " + utils().projectorName(state.tex.name) + " (" + utils().formatBytes((body.pdf || {}).bytes || 0) + ")");
    show(IDS.DOWNLOAD_PROJECTOR_BTN, true);
    setText(IDS.PROJECTOR_OUTCOME, "The projector PDF: " + utils().outcomeSummary(body.validation).lead);
    show(IDS.PROJECTOR_OUTCOME, true);
    say("The projector PDF is built.");
    const download = byId(IDS.DOWNLOAD_PROJECTOR_BTN);
    if (download) download.focus();
  }

  function onDownloadProjector() {
    if (!state.projector || !state.tex) return;
    saveBlob(state.projector.blob, utils().projectorName(state.tex.name));
  }

  // ── Failures ──────────────────────────────────────────────────────────────
  /**
   * Plain words for everything that can go wrong (API.md § Errors). A short
   * message goes to notifyError (it announces itself and stays until
   * dismissed); the detail goes in the error panel, which is not announced.
   */
  function describe(result, phase) {
    const F = api().FAILURE;
    const err = (result.body && result.body.error) || {};
    switch (result.failure) {
      case F.NO_SIGN_IN:
        return { message: "Sign in again with your University account on the Set Up page. This page could not get a sign-in for the service." };
      case F.SIGNED_OUT:
        return { message: "Your sign-in has expired or is missing. Sign in again on the Set Up page." };
      case F.FORBIDDEN:
        return { message: "You do not have access to this service. Something is wrong, because it is open to any University account that is signed in. Contact Matthew Deeprose." };
      case F.TIMEOUT:
        return { message: "The service did not answer within 4 minutes, so this request has failed. Try again." };
      case F.NETWORK:
        return { message: "The service could not be reached. It may still be starting, or your connection may have dropped. Wait a minute and try again." };
      case F.CANCELLED:
        return null;
      default:
        break;
    }
    switch (err.type) {
      case "bad-request":
        return { message: "The service could not use that file. It was empty, or not plain text." };
      case "bad-image":
        return {
          message: "The service refused the picture " + (err.path || "") + ": " + (err.message || "it was not accepted") + ".",
          detail: [["Picture", err.path], ["Why", err.reason], ["Looks like", err.looksLike], ["Name says", err.extensionSays]],
        };
      case "bad-file":
        return {
          message: "The service refused the file " + (err.path || "") + ": " + (err.message || "it was not accepted") + ".",
          detail: [["File", err.path], ["Why", err.reason], ["Looks like", err.looksLike], ["Name says", err.extensionSays]],
        };
      case "missing-file":
        return { message: bib() ? bib().missingMessage(err.missing) : "The service needs bibliography files you have not added.", missingFiles: err.missing || [] };
      case "origin-not-allowed":
        return { message: "The service does not accept requests from this page's address." };
      case "too-large":
        return { message: "That is too large for the service. " + (err.message || "") };
      case "missing-image":
        return { message: "The service needs " + plural((err.missing || []).length, "picture", "pictures") + " you have not added. They are listed under Pictures.", missing: err.missing || [] };
      case "latex-error":
        return {
          message: "LaTeX stopped" + (err.line ? " at line " + err.line : "") + ". " + (err.latexMessage || ""),
          latex: err,
        };
      case "no-pdf":
        return { message: "LaTeX finished without a PDF. " + (err.cause || ""), detail: [["Why", err.cause], ["What to try", err.fix]] };
      case "timeout":
        return { message: "The build took too long and was stopped. " + (err.cause || ""), detail: [["Why", err.cause], ["What to try", err.fix]] };
      case "output-too-large":
        return { message: "The PDF came out larger than the service allows (" + utils().formatBytes(err.bytes || 0) + ")." };
      case "validator-error":
      case "internal-error":
        return { message: "The service had a problem and could not finish. Try again; if it keeps happening, tell the tool's owner. " + (err.cause || "") };
      case "tool-missing":
        return { message: "The service is missing a tool it needs. Tell the tool's owner. " + (err.cause || "") };
      default:
        return { message: "The service gave an answer this page does not recognise (status " + result.status + ")." };
    }
  }

  function showFailure(result, phase) {
    const info = describe(result, phase);
    if (!info) return;
    toastError(info.message);
    if (phase === "convert") {
      showConvertBox(info.message); // the slides panel's own problem box (6.6b)
      return;
    }

    // The problem shows under the button that started the run: the check's, or the build's.
    const box = phase === "build" ? BOX.BUILD : BOX.CHECK;
    const body = clear(IDS[box.errorBody]);
    show(IDS[box.error], true);
    body.appendChild(el("p", { text: info.message }));

    if (info.detail) {
      body.appendChild(dl(info.detail.filter(function (row) { return row[1]; })));
    }

    if (info.latex) {
      const e = info.latex;
      const rows = [
        ["Where", (e.file && e.file !== "your file" ? "In " + e.file + " (not your file)" : "Your file") + (e.line ? ", line " + e.line : "")],
        ["LaTeX said", e.latexMessage],
        ["Why", e.cause],
        ["What to try", e.fix],
      ].filter(function (row) { return row[1]; });
      body.appendChild(dl(rows));
      if (e.context) {
        body.appendChild(el("h3", { text: "What LaTeX was reading" }));
        body.appendChild(window.LatexPdfUtils.latexBox(e.context));
      }
      if (e.line && state.tex && (!e.file || e.file === "your file")) {
        const lines = state.tex.text.split(/\r\n|\r|\n/);
        const src = lines[e.line - 1];
        if (src !== undefined) {
          body.appendChild(el("h3", { text: "Line " + e.line + " of your file" }));
          body.appendChild(window.LatexPdfUtils.latexBox(src));
        }
      }
    }

    if (info.missing) {
      state.needed = info.missing.map(function (m) {
        return m.line + ":" + m.target;
      });
      const ul = el("ul");
      info.missing.forEach(function (m) {
        // Each picture's card, in the step above, says which file it is looking for.
        ul.appendChild(el("li", { text: "Line " + m.line + ": " + m.target + ". Add its file in the pictures step." }));
      });
      body.appendChild(ul);
      renderImages();
    }

    if (info.missingFiles) {
      const ul = el("ul");
      info.missingFiles.forEach(function (m) {
        ul.appendChild(el("li", { text: "Line " + m.line + ": " + (m.file || m.target) + ". Add it in the bibliography step." }));
      });
      body.appendChild(ul);
    }

    // The checker's own suggestions travel on a build error too (API.md § Errors).
    if (result.body && result.body.findings && !state.check) {
      renderFindings(result.body);
    }

    if (info.missingFiles && bib()) bib().focusHeading();
    else focusHeading(info.missing ? IDS.IMAGES_HEADING : IDS[box.errorHeading]);
  }

  // ── Wiring ────────────────────────────────────────────────────────────────
  function wire() {
    on(byId(IDS.FILE_INPUT), "change", onTexChosen);
    on(byId(IDS.CHECK_BTN), "click", onCheck);
    on(byId(IDS.CHOOSE_OTHER_BTN), "click", onChooseOther);
    on(byId(IDS.START_AGAIN_BTN), "click", onStartAgain);
    const zone = byId(DROP_ZONE_ID);
    on(zone, "dragover", onTexDragOver);
    on(zone, "dragleave", onTexDragLeave);
    on(zone, "drop", onTexDrop);
    on(byId(IDS.BATCH_INPUT), "change", onBatchChosen);
    if (bib()) bib().init({ onChange: afterBibChange });
    wireDrop(byId(IDS.ADD_AREA), addPictureFiles); // D-65: a drop gives Add pictures the same files a chooser would
    on(byId(IDS.BUILD_BTN), "click", onBuild);
    on(byId(IDS.CONVERT_BTN), "click", onConvert);
    on(byId(IDS.DOWNLOAD_CONVERTED_BTN), "click", onDownloadConverted);
    on(byId(IDS.PROJECTOR_BTN), "click", onBuildProjector);
    on(byId(IDS.DOWNLOAD_PROJECTOR_BTN), "click", onDownloadProjector);
    on(byId(IDS.DOWNLOAD_BTN), "click", onDownload);
    on(byId(IDS.DOWNLOAD_TEX_BTN), "click", onDownloadTex);
    on(byId(IDS.GOTO_SETUP), "click", gotoSetUp);
    if (window.EntraAuth && window.EntraAuth.CHANGE_EVENT) on(window, window.EntraAuth.CHANGE_EVENT, onAuthChange);
    wired = true;
  }

  function init() {
    if (!byId(IDS.ARTICLE)) {
      logError("Markup missing: #" + IDS.ARTICLE);
      return false;
    }
    if (!window.LatexPdfApi || !window.LatexPdfUtils) {
      logError("latex-pdf-api.js or latex-pdf-utils.js did not load");
      return false;
    }
    if (!wired) wire();
    renderSignIn();
    startUp();
    return true;
  }

  /** Cancels anything in flight and removes the listeners. */
  function cleanup() {
    state.runId += 1;
    state.working = false;
    stopProgress();
    revokeDescribeUrls();
    if (window.LatexPdfDraftsUI) window.LatexPdfDraftsUI.reset();
    if (bib()) bib().cleanup();
    if (window.LatexPdfApi) window.LatexPdfApi.cancelAll();
    listeners.forEach(function (l) {
      l.target.removeEventListener(l.type, l.fn);
    });
    listeners = [];
    wired = false;
    setBusyButtons(false);
  }

  logDebug("UI loaded");

  return { init: init, cleanup: cleanup, getState: function () { return state; } };
})();
