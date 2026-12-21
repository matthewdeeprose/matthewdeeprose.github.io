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
 *   - a run starting     "Checking your file." / "Building your PDF. This can take a few minutes. ..."
 *   - a run finishing    one sentence with the outcome
 *   - a build stopped    "Build stopped." (4.10b); a build job's progress line is NOT spoken
 *   - the service busy   once, on the first busy answer, not on each retry
 *   - pictures added     one sentence per add
 *   - another file added one sentence per add, said by latex-pdf-files-ui.js after the page has checked again
 *                        (B2c); the check it runs is silent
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
    NEEDS_NOT_READY: "latex-pdf-needs-not-ready", // 6.18d: shown instead while a converted deck still names a .tex nobody folded in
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
  const NO_FILE_TEXT = "No file chosen";
  const HELP_CLASS = "latex-pdf-help";
  const FILE_CHOSEN_CLASS = "latex-pdf-file-chosen";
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

  /** An icon from the shared library as a hidden span. The inline pattern, so a redraw needs no follow-up call. */
  function iconSpan(name) {
    const span = el("span", { "aria-hidden": "true" });
    if (typeof window.getIcon === "function") span.innerHTML = window.getIcon(name);
    return span;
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

  /**
   * Step 1's line about the file (6.17). A chosen file shows as a check icon and the name in bold at normal size, so it
   * is easy to see that a file is chosen; "No file chosen" keeps the small help style. Not a live region, so it says nothing:
   * the page's one "<name> chosen." sentence is still the only announcement.
   */
  function setFileName(text) {
    const node = byId(IDS.FILE_NAME);
    if (!node) return;
    const chosen = text !== NO_FILE_TEXT;
    node.classList.toggle(HELP_CLASS, !chosen);
    node.classList.toggle(FILE_CHOSEN_CLASS, chosen);
    if (!chosen) {
      node.textContent = text;
      return;
    }
    const icon = el("span", { "aria-hidden": "true", "data-icon": "check" });
    node.replaceChildren(icon, " ", el("strong", { text: text }));
    if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(node);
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

  /** A build job's progress line and Stop the build (4.10b), in its own file. Undefined if that file did not load. */
  function progress() {
    return window.LatexPdfProgressUI;
  }

  /** Stop the build (4.10b): cuts the request or the poll short; buildFlow then cancels the job and says so. */
  function stopBuild() {
    if (state.working && api()) api().cancelAll();
  }

  /** Start again or leaving the tool while a build runs: drop it silently (the job is cancelled by the API). */
  function dropBuild() {
    if (progress()) progress().end();
    if (!state.working) return;
    state.runId += 1;
    state.working = false;
    if (state.phase === PHASE.BUILDING) state.phase = PHASE.CHECKED;
    stopProgress();
    setBusyButtons(false);
    if (api()) api().cancelAll();
  }

  /** The bibliography panel (5.4b), in its own file. Undefined if that file did not load. */
  function bib() {
    return window.LatexPdfBibUI;
  }

  /** A file was added or replaced in the bibliography panel: limits and the "built before your last change" line follow. */
  function afterBibChange() {
    updateLimitsAndBuild();
    updateStale();
    pictures().renderReadinessOnly(); // 4.18b: step 4's bibliography line follows the files; focus is not touched
  }

  /** The other-files panel (B2c), in its own file. Undefined if that file did not load. */
  function files() {
    return window.LatexPdfFilesUI;
  }

  /** The ZIP of a whole paper (B2c2), in its own file. Undefined if that file did not load. */
  function project() {
    return window.LatexPdfProjectUI;
  }

  /**
   * The source files a check reads: the other-files panel's own, then the ZIP's whose path no panel holds (the one merge
   * point's text half). [{ path, bytes }]. Only the text types /check takes; a picture is refused there.
   */
  function checkFiles() {
    const added = files() ? files().sendFiles() : [];
    const zip = project() && project().hasZip() ? project().textRemainder(added.map(function (f) { return f.path; })) : [];
    // 6.18b: a converted deck's other .tex files are folded in and a build cannot send them, so a re-check does not read them either.
    return project() && state.tex ? project().forDeck(added.concat(zip), state.tex.text) : added.concat(zip);
  }

  /**
   * The deck's text files for Convert (6.15): the files /check takes, as { path: base64 }, or {} when there are none, when the
   * service's check reply had no `loads` (a service that cannot take several files), or when a limit would be passed
   * (nothing is sent then, as for the check). {} means Convert sends the raw body.
   */
  function convertFiles() {
    if (!state.tex || !state.check || !Array.isArray(state.check.loads)) return {};
    const payload = checkFiles();
    if (payload.length === 0) return {};
    const sizes = payload.map(function (f) {
      return { path: f.path, bytes: f.bytes.length };
    });
    if (utils().limitProblems(state.tex.text, sizes, currentLimits()).length > 0) return {};
    const body = {};
    payload.forEach(function (f) {
      body[f.path] = utils().bytesToBase64(f.bytes);
    });
    return body;
  }

  /** A file was added or replaced in the other-files panel: the same follow-ups as the bibliography panel's. */
  function afterFilesChange() {
    afterBibChange();
  }

  let recheckSeq = 0; // each re-check carries the number it was started with, so an older answer never overwrites a newer one

  /**
   * The check again, with the text files the person has added (B2c): the JSON /check, so findings in an added .tex
   * appear with its name, and what those files load or use is asked for in its turn. SILENT: latex-pdf-files-ui.js
   * says the one sentence for the add, after this returns. Only when the first check's reply carried `loads`
   * (files().isSupported()): a service without it is never sent a JSON check, so it behaves as it did before.
   * Resolves { failed, morePictures }: failed means an error toast was raised (its own one voice).
   */
  async function recheckWithFiles() {
    const panel = files();
    const tex = state.tex;
    const quiet = { failed: false, morePictures: 0 };
    if (!panel || !panel.isSupported() || !tex || state.phase === PHASE.BUILDING || state.phase === PHASE.CHECKING) return quiet;
    if ((updateLimitsAndBuild() || []).length > 0) return quiet; // over a limit: nothing is sent, and the limits box says so
    const added = checkFiles(); // the panel's files and, at the merge point, the ZIP's source files (B2c2)
    if (added.length === 0) return quiet;
    const myRun = state.runId;
    const mySeq = ++recheckSeq;
    const payload = {};
    added.forEach(function (f) {
      payload[f.path] = utils().bytesToBase64(f.bytes);
    });
    const result = await api().checkWithFiles(tex.text, payload);
    if (myRun !== state.runId || mySeq !== recheckSeq || state.tex !== tex) return quiet; // a newer re-check or a new file took over
    if (!result.ok) {
      const info = describe(result, "check");
      if (!info) return quiet;
      toastError(info.message);
      return { failed: true, morePictures: 0 };
    }
    return { failed: false, morePictures: applyRecheck(result.body) };
  }

  /**
   * Puts the re-check onto the page without the check's own focus move or announcement. The pictures the added
   * files use join the list (what the person did for each picture follows it by file, line and path); the
   * findings, the bibliography, the panel and the lists are drawn again. Returns how many MORE pictures now need
   * a file than did before.
   */
  function applyRecheck(body) {
    const before = computeAssignments();
    const wantedBefore = before.wanting.length + before.ambiguous.length;
    const old = state.refs;
    const refs = (body.images || []).filter(function (r) {
      return r.resolvable;
    });
    state.direct = utils().mapByRef(old, refs, state.direct);
    state.chosen = utils().mapByRef(old, refs, state.chosen);
    state.alts = utils().mapByRef(old, refs, state.alts);
    state.refs = refs;
    state.unresolved = (body.images || []).filter(function (r) {
      return !r.resolvable;
    });
    state.check = body;
    renderFindings(body);
    renderImages();
    if (bib()) bib().setCheck(body);
    if (files()) files().setCheck(body, state.tex.name, state.tex.text);
    pictures().renderReadinessOnly();
    updateLimitsAndBuild();
    updateStale();
    renderNeeds(body);
    const after = computeAssignments();
    return Math.max(0, after.wanting.length + after.ambiguous.length - wantedBefore);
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
    if (window.LatexPdfFixesUI) window.LatexPdfFixesUI.reset();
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
    if (files()) files().reset(); // the added files stay until a different file is chosen (loadTexFile)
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
    return { name: state.tex.identity || state.tex.name, refs: state.refs.slice(), pool: state.pool, direct: state.direct, chosen: state.chosen, alts: confirmed };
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
    dropBuild(); // 4.10b: a build still running stops; "Started again" below is the one voice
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
    // B2c2: a ZIP (or a .tar.gz, which is refused) goes to its own file, which comes back here with the main file it found.
    if (file && !file.fromZip && project() && project().handles(file.name)) {
      await openProject(file);
      return;
    }
    if (!file || !file.fromZip) {
      if (project()) project().clear(); // a plain .tex, or a refusal, forgets the last ZIP's files
    }
    // D-66: a file with the same name as the last one keeps the pictures and the confirmed alt text, by
    // path in the file, until its check says what was kept. A different name, or a file that is refused,
    // starts clean (D-62's rule, for those cases). A main file from a ZIP is the same file only when it is the
    // same file of the same ZIP (its identity), never just the same name.
    const identity = file ? file.identity || file.name : "";
    const lastName = state.tex ? state.tex.identity || state.tex.name : state.carry ? state.carry.name : "";
    const same = Boolean(file) && utils().isTexName(file.name) && identity === lastName;
    if (same && !state.carry) state.carry = stashWork();
    if (!same) state.carry = null;
    if (!same && bib()) bib().clearFiles(); // a different file starts without the last one's bibliography files
    if (!same && files()) files().clearFiles(); // ... and without the last one's other files (B2c)
    resetResults();
    state.tex = null;
    state.alts = {};
    state.conv = null; // a conversion belongs to the file it made, not to the next one (6.6b)
    if (!file) {
      setFileName(NO_FILE_TEXT);
      return;
    }
    if (!utils().isTexName(file.name)) {
      setFileName(NO_FILE_TEXT);
      toastWarning(file.name + " is not a .tex file. Choose a LaTeX file whose name ends in .tex.");
      if (input) input.value = "";
      return;
    }
    const limit = currentLimits().UPLOAD_BYTES;
    if (file.size > limit) {
      state.carry = null; // a refused file starts clean
      setFileName(NO_FILE_TEXT);
      toastError(
        file.name + " is " + utils().formatBytes(file.size) + ". The service takes a .tex file of at most " + utils().formatBytes(limit) + ".",
      );
      if (input) input.value = "";
      return;
    }
    try {
      state.tex = { name: file.name, text: await file.text(), size: file.size, identity: identity, label: file.label || "" };
      setFileName(file.shownAs || file.name + " (" + utils().formatBytes(file.size) + ")");
      say(file.announce || file.name + " chosen."); // a ZIP's one sentence replaces "<name> chosen." (B2c2)
      const check = byId(IDS.CHECK_BTN);
      if (check) check.focus(); // the button a person presses next
    } catch (error) {
      logError("Could not read the .tex file", error);
      state.carry = null;
      setFileName(NO_FILE_TEXT);
      toastError("That file could not be read. Choose it again.");
    }
  }

  /** B2c2: opens a ZIP of a whole paper; the project file calls back into loadMain, reset or refuse. */
  async function openProject(file) {
    const input = byId(IDS.FILE_INPUT);
    // A ZIP of slides loads like a paper's ZIP (6.17); Convert sends its other text files (6.15).
    await project().open(file);
    if (input) input.value = "";
  }

  /** What the project file may ask of this page (init at the end of this file). */
  const projectHost = {
    say: say,
    toastWarning: toastWarning,
    limits: function () {
      return currentLimits();
    },
    // The ZIP has several candidates: the page is cleared as for any new file, and step 1 names the ZIP while it waits for the answer.
    reset: async function (shownAs) {
      await loadTexFile(null);
      setFileName(shownAs);
    },
    // A refused ZIP: the page is cleared as for any refused file, and the warning that stays is the one voice.
    refuse: async function (message) {
      await loadTexFile(null);
      toastWarning(message);
    },
    loadMain: function (pseudoFile) {
      return loadTexFile(pseudoFile);
    },
  };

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
      if (project() && project().isAsking()) {
        toastWarning("Choose your paper's main file first, then press Use this main file.");
        return;
      }
      // 6.19: no file yet, so open the chooser (before any await, so the press still counts); the dialog is the feedback.
      const chooser = byId(IDS.FILE_INPUT);
      if (chooser) chooser.click();
      else toastWarning("Choose a .tex file first.");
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
      let result = await api().check(state.tex.text);
      if (myRun !== state.runId) return;
      // B2c2: with a ZIP, the page checks again WITH its files before anything is drawn or said, so the one "Check finished" counts the whole paper.
      if (result.ok) result = await checkWithProject(result);
      if (myRun !== state.runId) return;
      stopProgress();
      if (!result.ok) {
        state.phase = PHASE.IDLE;
        showFailure(result, "check");
        return;
      }
      const keptSentence = showCheckResult(result.body);
      // B2c: this file's added files were kept (same name), and a raw check does not read them: check again with them, silently.
      if (files() && files().isSupported() && files().hasUploads()) await recheckWithFiles();
      if (myRun !== state.runId) return;
      renderConverted(); // nothing unless this file came from a conversion (6.6b)
      // One announcement for the whole event: the check's words, then what was kept (UX-PLAN.md § 5).
      const counts = needsCounts(result.body);
      // A beamer deck that names other files says: slides, the files to add, then convert (6.17), the order the page shows.
      const filesSentence = files() && files().needsSentence() ? " " + files().needsSentence() + utils().convertAfterFilesSentence(counts) : "";
      say(utils().checkAnnouncement(counts) + (keptSentence ? " " + keptSentence : "") + (bib() && bib().needsSentence() ? " " + bib().needsSentence() : "") + filesSentence);
      focusHeading(IDS.NEEDS_HEADING);
    } finally {
      if (myRun === state.runId) {
        state.working = false;
        setBusyButtons(false);
      }
    }
  }

  /**
   * The check with the ZIP's source files (B2c2), JSON, silent. `first` is the raw check's reply. A service whose reply has no
   * `loads` cannot take a paper in several files: the ZIP's text files are not sent, the project file says so in one plain line,
   * and the first reply stands. Over a limit nothing is sent either, and the limits box says so once the check is drawn.
   * Returns the reply to draw: the JSON check's when it succeeded, otherwise `first`; a failed JSON check is returned as the failure.
   */
  async function checkWithProject(first) {
    const zip = project();
    const panel = files();
    if (!zip || !zip.hasZip()) return first;
    const supported = Array.isArray(first.body && first.body.loads);
    zip.setUnsupported(!supported && zip.hasTextFiles());
    if (!supported || !panel || !zip.hasTextFiles()) return first;
    const payload = checkFiles();
    const problems = utils().limitProblems(
      state.tex.text,
      payload.map(function (f) {
        return { path: f.path, bytes: f.bytes.length };
      }),
      currentLimits(),
    );
    if (problems.length > 0) return first;
    const body = {};
    payload.forEach(function (f) {
      body[f.path] = utils().bytesToBase64(f.bytes);
    });
    return api().checkWithFiles(state.tex.text, body);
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
    // B2c2: the ZIP's pictures join the pool as a ZIP added under Add pictures would (from = the ZIP's name); the ZIP's own
    // earlier ones go first, so a carried pool never holds a picture twice.
    if (project() && project().hasZip()) {
      state.pool = state.pool
        .filter(function (u) {
          return !u.fromZip;
        })
        .concat(project().pictures());
    }
    renderFindings(body);
    renderImages();
    if (bib()) bib().setCheck(body); // the bibliography files the file names (5.4b)
    if (files()) files().setCheck(body, state.tex.name, state.tex.text); // the other files the file loads or names (B2c); nothing from a service with no `loads`
    pictures().renderReadinessOnly(); // 4.18b: renderImages drew step 4 before the bibliography was known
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
      // 4.18: the bibliography, for the needs list only. checkAnnouncement does not read these, so what is spoken
      // is unchanged; the bibliography sentence stays the one bib().needsSentence() adds.
      bibFiles: bib() ? bib().missingCount() : 0,
      biber: bib() ? bib().needsBiber() : false,
      deckTexFiles: files() ? files().deckTexNames().length : 0, // 6.18c: .tex files a converted deck still names; the announcement is not "ready to build" while any remain
      otherFiles: files() ? files().missingCount() : 0, // B2c: the needs list; the check's announcement carries files().needsSentence(), and for a beamer deck (6.17) reads this count to put Convert after it
    };
  }

  function renderNeeds(body) {
    const counts = needsCounts(body);
    const lines = utils().needsLines(counts);
    const list = clear(IDS.NEEDS_LIST);
    show(IDS.NEEDS, true);
    show(IDS.SLIDES, state.beamer);
    show(IDS.NEEDS_LIST, lines.length > 0);
    show(IDS.NEEDS_READY, lines.length === 0 && counts.deckTexFiles === 0);
    show(IDS.NEEDS_NOT_READY, counts.deckTexFiles > 0); // 6.18d: the written section agrees with the spoken sentence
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
        // A draft reads the main file, so a picture in an added file (it names its file) is never the one on this line (B2c).
        const refIndex = state.refs.findIndex(function (r) {
          return r.line === line && !r.file;
        });
        if (refIndex === -1) {
          const hasUnresolved = state.unresolved.some(function (r) {
            return r.line === line && !r.file;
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
    if (window.LatexPdfFixesUI) window.LatexPdfFixesUI.reset(); // 4.28: a new list switches no fix on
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
      setText(IDS.FINDINGS_SUMMARY, "The check found " + plural(total, "issue", "issues") + ". Press Convert and build PDF, under Convert your slides. The page then checks the converted file again.");
    } else {
      setText(IDS.FINDINGS_SUMMARY, "The check found " + plural(total, "issue", "issues") + " to fix. Change " + (one ? "it" : "them") + " in your file, then choose the file again. Or build the PDF now and fix " + (one ? "it" : "them") + " later. The page keeps the pictures and alt text you added.");
    }
    cards.forEach(function (card) {
      list.appendChild(buildRuleCard(card));
    });
    if (window.LatexPdfFixesUI) window.LatexPdfFixesUI.refresh(); // 4.28: the fix-all button, once every item is in place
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

  /** What one finding says that its card does not (D-184): the added sentence only when the card's text is its start, else the whole text. "" when the same. */
  function findingOwnText(f, card) {
    const pieces = [];
    [[f.explanation, card.explanation], [f.fix, card.fix]].forEach(function (pair) {
      const own = typeof pair[0] === "string" ? pair[0] : "";
      const shared = typeof pair[1] === "string" ? pair[1] : "";
      if (own === shared) return;
      pieces.push(shared && own.indexOf(shared) === 0 ? own.slice(shared.length).trim() : own);
    });
    return pieces.filter(Boolean).join(" ");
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
      // B2c: a finding in an added file names it ("Line 6 of sections/method.tex"); one with no file is the main file, as before.
      li.appendChild(el("p", {}, [el("strong", { text: "Line " + f.line + " of " + (f.file ? f.file : "your file") })]));
      // The person's own line, as they wrote it, so they can find it in their editor.
      const own = ((f.file ? (files() && files().lineOf(f.file, f.line)) || "" : texLine(f.line)) || "").trim();
      if (own) li.appendChild(window.LatexPdfUtils.latexBox(own));
      // 4.28 (D-184): a finding whose own text differs from the card's (a sent class or style file's added sentence) shows it here.
      const ownText = findingOwnText(f, card);
      if (ownText) li.appendChild(el("p", { class: "latex-pdf-help latex-pdf-finding-own", text: ownText }));
      if (window.LatexPdfFixesUI && !f.file) window.LatexPdfFixesUI.decorate(li, f); // 4.28: "Fix this in a copy", only when the finding carries an edit
      // Roadmap 2.4c: a Draft button on the rule 2 and rule 12 findings, only when a draft can help. A draft reads the main file, so not on a finding in an added one.
      if (window.LatexPdfDraftsUI && state.tex && !f.file) window.LatexPdfDraftsUI.decorate(li, f, draftContext);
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

  // ── Pictures: in latex-pdf-pictures-ui.js (roadmap 4.12) ─────────────────────
  // Each name below is the moved function, reached through its file. The file is given this page's
  // state and helpers once, as this file loads (see the end of this file).
  function pictures() {
    return window.LatexPdfPicturesUI;
  }
  function computeAssignments() {
    return pictures().computeAssignments();
  }
  function filesForLimits(assign) {
    return pictures().filesForLimits(assign);
  }
  function bibFiles(assign) {
    return pictures().bibFiles(assign);
  }
  function isDescribable(ref) {
    return pictures().isDescribable(ref);
  }
  function altEntry(refIndex) {
    return pictures().altEntry(refIndex);
  }
  function effectiveCopy() {
    return pictures().effectiveCopy();
  }
  function texLine(line) {
    return pictures().texLine(line);
  }
  function revokeDescribeUrls() {
    return pictures().revokeDescribeUrls();
  }
  function currentBuildInputs() {
    return pictures().currentBuildInputs();
  }
  function updateStale() {
    return pictures().updateStale();
  }
  function wireDrop(zone, onFiles) {
    return pictures().wireDrop(zone, onFiles);
  }
  function renderImages() {
    return pictures().renderImages();
  }
  function unresolvedReason(reason) {
    return pictures().unresolvedReason(reason);
  }
  function onBatchChosen() {
    return pictures().onBatchChosen();
  }
  function addPictureFiles(files) {
    return pictures().addPictureFiles(files);
  }

  /** The three biggest files of the paper's ZIP that nothing in the paper names: not a matched picture, not a card, not a bibliography file. */
  function largestUnnamedFiles(assign) {
    if (!project() || !project().hasZip()) return [];
    const named = Object.keys(assign.byPath);
    if (files()) {
      files().sendFiles().forEach(function (f) { named.push(f.path); });
      files().getState().asked.forEach(function (e) { named.push(e.file); });
    }
    if (bib()) {
      bib().sendFiles().forEach(function (f) { named.push(f.path); });
      bib().getState().entries.concat(bib().getState().styles).forEach(function (e) { named.push(e.file); });
    }
    return project().largestUnnamed(named);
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
      const overSize = problems.some(function (p) {
        return p.code === "files-too-large" || p.code === "body-too-large" || p.code === "too-many-files";
      });
      const biggest = overSize ? largestUnnamedFiles(assign) : [];
      if (biggest.length > 0) {
        // B2c2: nothing is dropped silently, so say which files of the ZIP the paper does not name and are the biggest.
        const sizes = biggest.map(function (f) {
          return f.path + " (" + utils().formatBytes(f.bytes) + ")";
        });
        box.appendChild(el("p", { text: "The biggest files in " + project().zipName() + " that nothing in your paper names: " + sizes.join(", ") + ". Take what you do not need out of the ZIP, then choose it again." }));
      }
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

  /**
   * @param {string|null} slides - "projector" for the projector PDF, or null for the default (the handout for a deck)
   * @param {{quietStart?: boolean}} [options] - quietStart: the caller's own announcement already said the build is starting (6.18)
   */
  async function buildFlow(slides, options) {
    const quietStart = Boolean(options && options.quietStart);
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
      convertFirstToastId = toastWarning("Press Convert and build PDF to build these slides. The service cannot build beamer slides as they are.") || convertFirstToastId;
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
    // JSON, even with no pictures, whenever the file names a bibliography or the check asked for other files: only a
    // JSON body makes the service compare what the source names with what was sent (a missing-file answer before LaTeX starts).
    let sendFiles = null;
    if (state.refs.length > 0 || (bib() && bib().hasBibliography()) || (files() && files().isAsking()) || (project() && project().hasZip())) {
      sendFiles = {};
      Object.keys(assign.byPath).forEach(function (path) {
        sendFiles[path] = utils().bytesToBase64(assign.byPath[path].upload.bytes);
      });
      bibFiles(assign).forEach(function (f) { // the panels' files, then the ZIP's remainder (the merge point)
        sendFiles[f.path] = utils().bytesToBase64(f.bytes);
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
    if (progress()) progress().begin(slides ? IDS.PROJECTOR_BTN : IDS.BUILD_BTN);
    if (!quietStart) say((slides ? "Building your projector PDF." : "Building your PDF.") + " This can take a few minutes. Progress is shown under the Build button.");
    try {
      const outcome = await api().buildWithRetry(sendText, sendFiles, {
        // 4.10b: a build job's progress is shown in a plain line, never spoken (one announcement per event).
        onJobStarted: function () {
          if (progress()) progress().jobStarted();
        },
        onProgress: function (job) {
          if (progress()) progress().update(job);
        },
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
      const stopped = progress() && progress().isStopping() && (outcome.stopped || result.failure === api().FAILURE.CANCELLED);
      if (progress()) progress().end();
      if (stopped || outcome.lost || outcome.jobCancelled) {
        state.phase = slides ? priorPhase : PHASE.CHECKED;
        // Each is its own one voice: the stop is said once; a lost or cancelled job's error toast speaks and stays.
        if (stopped) say("Build stopped.");
        else if (outcome.lost) toastError("The service lost this build. It may have restarted, or the result was kept too long. Build again.");
        else toastError("The service stopped this build. Build again.");
        return;
      }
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
        if (progress()) progress().end(); // also after a throw, so Stop the build never outlives its build
      }
    }
  }

  function announceResult(body) {
    // One announcement for the build: the outcome, then (only when the references came out wrong) what BibTeX or Biber did.
    const extra = bib() ? bib().resultSentence(body) : "";
    say(utils().outcomeSummary(body.validation, body.tags).announcement + (extra ? " " + extra : ""));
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
  function renderOutcome(v, tags) {
    const summary = utils().outcomeSummary(v, tags);
    const box = clear(IDS.OUTCOME);
    box.className = "latex-pdf-verdict latex-pdf-verdict-" + summary.key;
    box.appendChild(iconSpan(summary.icon));
    const paragraphs = [el("p", { class: "latex-pdf-verdict-lead", text: summary.lead }), el("p", { text: summary.rest })];
    // B2c (D-143): a build with no tags at all is called untagged, with a pointer to the \DocumentMetadata finding, not a failed tagging attempt.
    if (summary.untagged) paragraphs.push(el("p", { class: "latex-pdf-untagged", text: utils().untaggedNote(state.check ? state.check.findings : []) }));
    box.appendChild(el("div", {}, paragraphs));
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
    renderOutcome(v, body.tags);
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
    // 4.28: the copy holds confirmed alt text and the automatic fixes; the note names whichever it holds.
    const holds = [];
    if (copy.altCount > 0) holds.push("the alt text you wrote here, for " + plural(copy.altCount, "picture", "pictures"));
    const fixCount = copy.fixes ? copy.fixes.applied.length : 0;
    if (fixCount > 0) holds.push(plural(fixCount, "automatic fix", "automatic fixes"));
    setText(IDS.ALT_COPY_NOTE, "The PDF was built from a copy of your file that holds " + holds.join(" and ") + ". Your own file was not changed.");
  }

  function onDownloadTex() {
    if (!state.builtCopy || !state.builtCopy.applied.length || !state.tex || !window.LatexPdfDrafts) return;
    const hasFixes = state.builtCopy.fixes && state.builtCopy.fixes.applied.length > 0 && window.LatexPdfFixes;
    const name = hasFixes ? window.LatexPdfFixes.fixedTexName(state.tex.name) : window.LatexPdfDrafts.correctedTexName(state.tex.name);
    saveBlob(new Blob([state.builtCopy.source], { type: "text/plain;charset=utf-8" }), name);
  }

  // ── Slides: in latex-pdf-slides-ui.js (roadmap 4.12) ─────────────────────────
  // Each name below is the moved function, reached through its file. The file is given this page's
  // state and helpers once, as this file loads (see the end of this file).
  function slides() {
    return window.LatexPdfSlidesUI;
  }
  function renderConverted() {
    return slides().renderConverted();
  }
  function onDownloadConverted() {
    return slides().onDownloadConverted();
  }
  function showConvertBox(message) {
    return slides().showConvertBox(message);
  }
  function onConvert() {
    return slides().onConvert();
  }
  function renderProjectorOffer(body) {
    return slides().renderProjectorOffer(body);
  }
  function finishProjector(body) {
    return slides().finishProjector(body);
  }
  function onDownloadProjector() {
    return slides().onDownloadProjector();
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
      case "missing-file": {
        // A missing load carries `candidates` (B2a); a missing .bib does not (D-117). The two are asked for in different panels.
        const all = err.missing || [];
        const loads = all.filter(function (m) {
          return Array.isArray(m.candidates);
        });
        const bibs = all.filter(function (m) {
          return !Array.isArray(m.candidates);
        });
        const parts = [];
        if (bibs.length > 0) parts.push(bib() ? bib().missingMessage(bibs) : "The service needs bibliography files you have not added.");
        if (loads.length > 0) parts.push(files() ? files().missingMessage(loads) : "The service needs other files you have not added.");
        return { message: parts.join(" "), missingFiles: bibs.length > 0 ? bibs : null, missingLoads: loads.length > 0 ? loads : null };
      }
      case "origin-not-allowed":
        return { message: "The service does not accept requests from this page's address." };
      case "too-large":
        // B2c: which limit it was, read against the limits the page was told (API.md § Errors: limitBytes, or limit for the file count).
        return { message: utils().tooLargeSentence(err, currentLimits()) };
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
      case "output-too-large": {
        // 4.30 (D-159): the size, the limit when the service says it (`limitBytes`; an older service sends only `bytes`, so no figure is invented), and what to try.
        const size = typeof err.bytes === "number" && err.bytes > 0 ? "at " + utils().formatBytes(err.bytes) + ", " : "";
        const limit = typeof err.limitBytes === "number" && err.limitBytes > 0 ? " of " + utils().formatBytes(err.limitBytes) : "";
        return {
          message: "The PDF came out " + size + "over the service's limit" + limit + ".",
          detail: [["What to try", "Use smaller or fewer pictures: save each one at a lower resolution, or leave out the ones the document does not need. Then build again."]],
        };
      }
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
        return (m.from ? m.from + ":" : "") + m.line + ":" + m.target; // the pictures panel's refKey: a picture in an added .tex names it
      });
      const ul = el("ul");
      info.missing.forEach(function (m) {
        // Each picture's card, in the step above, says which file it is looking for.
        ul.appendChild(el("li", { text: "Line " + m.line + (m.from ? " of " + m.from : "") + ": " + m.target + ". Add its file in the pictures step." }));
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

    if (info.missingLoads) {
      const ul = el("ul");
      info.missingLoads.forEach(function (m) {
        ul.appendChild(el("li", { text: "Line " + m.line + " of " + (m.from || (state.tex ? state.tex.name : "your file")) + ": " + m.file + ". Add it under " + utils().FILES_PANEL_NAME + "." }));
      });
      body.appendChild(ul);
    }

    // The checker's own suggestions travel on a build error too (API.md § Errors).
    if (result.body && result.body.findings && !state.check) {
      renderFindings(result.body);
    }

    if (info.missingLoads && files()) files().focusHeading();
    else if (info.missingFiles && bib()) bib().focusHeading();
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
    if (files()) {
      files().init({
        onChange: afterFilesChange,
        onAdded: recheckWithFiles,
        zipSource: function (path) {
          return project() ? project().sourceOf(path) : "";
        },
      });
    }
    if (project()) project().init(projectHost);
    wireDrop(byId(IDS.ADD_AREA), addPictureFiles); // D-65: a drop gives Add pictures the same files a chooser would
    on(byId(IDS.BUILD_BTN), "click", onBuild);
    if (progress()) progress().wire(); // Stop the build (4.10b)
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
    if (progress()) progress().end(); // 4.10b: polling stops with cancelAll below, which also cancels the job
    revokeDescribeUrls();
    if (window.LatexPdfDraftsUI) window.LatexPdfDraftsUI.reset();
    if (window.LatexPdfFixesUI) window.LatexPdfFixesUI.reset();
    if (bib()) bib().cleanup();
    if (files()) files().cleanup();
    if (project()) project().clear();
    if (window.LatexPdfApi) window.LatexPdfApi.cancelAll();
    listeners.forEach(function (l) {
      l.target.removeEventListener(l.type, l.fn);
    });
    listeners = [];
    wired = false;
    setBusyButtons(false);
  }

  // latex-pdf-pictures-ui.js is given this page's state and helpers once, here (roadmap 4.12).
  if (pictures()) {
    pictures().init({
      state: state,
      IDS: IDS,
      PHASE: PHASE,
      PICTURE_MIME: PICTURE_MIME,
      DRAG_OVER_CLASS: DRAG_OVER_CLASS,
      byId: byId,
      el: el,
      on: on,
      say: say,
      toastError: toastError,
      toastWarning: toastWarning,
      show: show,
      setText: setText,
      clear: clear,
      plural: plural,
      utils: utils,
      bib: bib,
      currentLimits: currentLimits,
      draftContext: draftContext,
      describableLines: describableLines,
      updateLimitsAndBuild: updateLimitsAndBuild,
      iconSpan: iconSpan,
    });
  } else {
    logError("latex-pdf-pictures-ui.js did not load");
  }

  // latex-pdf-slides-ui.js is given this page's state and helpers once, here (roadmap 4.12).
  if (slides()) {
    slides().init({
      state: state,
      IDS: IDS,
      SLIDES_MODE: SLIDES_MODE,
      BOX: BOX,
      byId: byId,
      el: el,
      say: say,
      toastError: toastError,
      toastWarning: toastWarning,
      dismissConvertFirstToast: dismissConvertFirstToast,
      convertFiles: convertFiles,
      buildFlow: buildFlow, // 6.18: Convert and build PDF goes on into the build
      computeAssignments: computeAssignments,
      updateLimitsAndBuild: updateLimitsAndBuild,
      show: show,
      setText: setText,
      setFileName: setFileName,
      clear: clear,
      focusHeading: focusHeading,
      plural: plural,
      utils: utils,
      api: api,
      signedIn: signedIn,
      startProgress: startProgress,
      stopProgress: stopProgress,
      setBusyButtons: setBusyButtons,
      resetResults: resetResults,
      stashWork: stashWork,
      showCheckResult: showCheckResult,
      needsCounts: needsCounts,
      saveBlob: saveBlob,
      showFailure: showFailure,
    });
  } else {
    logError("latex-pdf-slides-ui.js did not load");
  }

  // latex-pdf-progress-ui.js (4.10b) is given what it needs once, here.
  if (progress()) {
    progress().init({
      byId: byId,
      on: on,
      stopProgress: stopProgress,
      onStop: stopBuild,
      pollMs: function () {
        return api().JOB_POLL_SECONDS * 1000;
      },
    });
  } else {
    logError("latex-pdf-progress-ui.js did not load");
  }

  logDebug("UI loaded");

  return { init: init, cleanup: cleanup, getState: function () { return state; } };
})();
