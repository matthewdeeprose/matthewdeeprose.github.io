/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LaTeX PDF tool: a build job's progress line and Stop the build (roadmap 4.10b; D-122, D-125)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * While a build runs as a job (latex-pdf-api.js, POST /jobs and a poll every 5 s), the line under
 * the Build button says what the service is doing and for how long: "Running LaTeX, pass 2 of up
 * to 5. 1 min 20 s so far." Matthew (D-122): show progress about every 15 s, "so people don't think
 * it's failed when it is still working".
 *
 * ANNOUNCEMENTS. The line is a plain paragraph, NOT a live region: it is read when someone reaches
 * it, and nothing here speaks on a poll or a stage change. The build's start and end are announced
 * by latex-pdf-ui.js, once each; Stop the build's "Build stopped." is said there too, once the
 * service has been told. No live region is created here (AGENTS.md § Announcements).
 *
 * FOCUS. Stop the build is hidden when the build ends or is stopped. Focus is moved to the button
 * that started the build BEFORE Stop is hidden, so it never drops to the page.
 *
 * WHAT IT IS GIVEN. latex-pdf-ui.js calls init(context) once, as it loads, and wire() each time the
 * tool is opened. No new globals are read.
 *
 * Architecture: IIFE with a window global, no import/export. Load it before latex-pdf-ui.js.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfProgressUI = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfProgressUI]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfProgressUI]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfProgressUI]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfProgressUI]", message, ...args);
  }

  const IDS = Object.freeze({
    LINE: "latex-pdf-build-stage",
    STOP: "latex-pdf-build-stop",
  });

  // The stage in plain words (API.md § GET /jobs/{id}, `stage`).
  const STAGE_WORDS = Object.freeze({
    starting: "Starting the build",
    bibtex: "Running BibTeX",
    validating: "Checking accessibility (veraPDF)",
    tags: "Reading the tags",
  });
  const LATEX_STAGE = "latex";

  // D-122: the time is refreshed at least every 15 s. A poll comes every POLL_MS, so the line is rewritten
  // on the last poll before 15 s would pass since the last write; never more often than each poll.
  const REFRESH_MS = 15000;
  const MS_PER_SECOND = 1000;
  const SECONDS_PER_MINUTE = 60;

  let ctx = null;
  let active = false; // a build is running and Stop the build is offered
  let stopping = false; // re-entry guard: Stop the build was pressed and the page is waiting for the build to end
  let startButtonId = null; // the button that started this build; focus returns here
  let lastStageText = "";
  let lastWriteAt = 0;

  function byId(id) {
    return ctx.byId(id);
  }

  /** "Running LaTeX, pass 2 of up to 5", or the stage's own words. */
  function stageText(job) {
    if (job.stage === LATEX_STAGE) {
      if (job.pass > 0 && job.maxPasses > 0) return "Running LaTeX, pass " + job.pass + " of up to " + job.maxPasses;
      return "Running LaTeX";
    }
    return STAGE_WORDS[job.stage] || "Building";
  }

  /** "45 s so far", "1 min 20 s so far", "2 min so far". */
  function elapsedText(ms) {
    const total = Math.max(0, Math.round((ms || 0) / MS_PER_SECOND));
    const minutes = Math.floor(total / SECONDS_PER_MINUTE);
    const seconds = total % SECONDS_PER_MINUTE;
    if (minutes === 0) return seconds + " s so far";
    if (seconds === 0) return minutes + " min so far";
    return minutes + " min " + seconds + " s so far";
  }

  function writeLine(text) {
    const line = byId(IDS.LINE);
    if (!line) return;
    line.textContent = text;
    line.hidden = false;
    lastWriteAt = Date.now();
  }

  // ── What latex-pdf-ui.js calls ────────────────────────────────────────────

  /** A build has been pressed: offer Stop the build. `buttonId` is the button that started it. */
  function begin(buttonId) {
    active = true;
    stopping = false;
    startButtonId = buttonId;
    lastStageText = "";
    lastWriteAt = 0;
    const stop = byId(IDS.STOP);
    if (stop) stop.hidden = false;
  }

  /** The service took the build as a job: the line replaces the request's own progress box. */
  function jobStarted() {
    if (!active || stopping) return;
    ctx.stopProgress();
    lastStageText = STAGE_WORDS.starting;
    writeLine(STAGE_WORDS.starting + ".");
  }

  /** One running poll. Rewrites the line when the stage changes, and the time about every 15 s. */
  function update(job) {
    if (!active || stopping || !job) return;
    const stage = stageText(job);
    const due = Date.now() - lastWriteAt + ctx.pollMs() > REFRESH_MS;
    if (stage === lastStageText && !due) return;
    lastStageText = stage;
    writeLine(stage + ". " + elapsedText(job.elapsedMs) + ".");
  }

  /** The build has ended, however it ended: hide the line and Stop the build, keeping focus on the page. */
  function end() {
    const stop = byId(IDS.STOP);
    if (stop && document.activeElement === stop) focusStart();
    if (stop) stop.hidden = true;
    const line = byId(IDS.LINE);
    if (line) {
      line.hidden = true;
      line.textContent = "";
    }
    active = false;
    stopping = false;
  }

  /** True between Stop the build and the build's end. */
  function isStopping() {
    return stopping;
  }

  function focusStart() {
    const button = startButtonId ? byId(startButtonId) : null;
    if (button) button.focus();
  }

  function onStopClick() {
    if (!active || stopping) return;
    stopping = true;
    // Focus first, then hide: a hidden control that holds focus drops it to the page.
    focusStart();
    const stop = byId(IDS.STOP);
    if (stop) stop.hidden = true;
    writeLine("Stopping the build.");
    logInfo("Stop the build pressed");
    ctx.onStop();
  }

  /** Listens to Stop the build. Called by latex-pdf-ui.js's wire(), whose cleanup removes the listener. */
  function wire() {
    ctx.on(byId(IDS.STOP), "click", onStopClick);
  }

  /** @param {{byId:function, on:function, stopProgress:function, onStop:function, pollMs:function():number}} context */
  function init(context) {
    ctx = context;
    logDebug("Progress UI ready");
  }

  logDebug("Progress UI loaded");

  return {
    IDS: IDS,
    init: init,
    wire: wire,
    begin: begin,
    jobStarted: jobStarted,
    update: update,
    end: end,
    isStopping: isStopping,
    stageText: stageText,
    elapsedText: elapsedText,
  };
})();
