/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LaTeX PDF tool: the slides panel (roadmap 6.6b; D-94, D-95, D-75)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Beamer slides: Convert to ltx-talk, what the converter changed and left, the converted file's
 * download, and the projector PDF offered after a handout. Moved out of latex-pdf-ui.js unchanged
 * (roadmap 4.12); latex-pdf-ui.js keeps the wiring, the check, the build and the failures.
 *
 * ANNOUNCEMENTS AND FOCUS follow latex-pdf-ui.js's header: one announcement per event through the
 * shared announcer, resolved at call time, and no live region is created here.
 *
 * WHAT IT IS GIVEN. latex-pdf-ui.js calls init(context) once, as it loads. The context carries
 * the page's shared state object, its constants, and its helpers. Each helper is reached here
 * through a one-line function of the same name, so the code below reads exactly as it did in
 * latex-pdf-ui.js and there is still only one copy of each helper. No new globals are read.
 *
 * Architecture: IIFE with a window global, no import/export. Load it before latex-pdf-ui.js.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfSlidesUI = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfSlidesUI]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfSlidesUI]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfSlidesUI]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfSlidesUI]", message, ...args);
  }

  // ── What latex-pdf-ui.js gives this file (init) ─────────────────────────────
  let ctx = null;
  let state = null;
  let IDS = null;
  let SLIDES_MODE = null;
  let BOX = null;

  function byId(id) {
    return ctx.byId(id);
  }
  function el(tag, attrs, children) {
    return ctx.el(tag, attrs, children);
  }
  function say(message) {
    return ctx.say(message);
  }
  function toastError(message) {
    return ctx.toastError(message);
  }
  function toastWarning(message) {
    return ctx.toastWarning(message);
  }
  function dismissConvertFirstToast() {
    return ctx.dismissConvertFirstToast();
  }
  function show(id, visible) {
    return ctx.show(id, visible);
  }
  function setText(id, text) {
    return ctx.setText(id, text);
  }
  function clear(id) {
    return ctx.clear(id);
  }
  function focusHeading(id) {
    return ctx.focusHeading(id);
  }
  function plural(n, one, many) {
    return ctx.plural(n, one, many);
  }
  function utils() {
    return ctx.utils();
  }
  function api() {
    return ctx.api();
  }
  function signedIn() {
    return ctx.signedIn();
  }
  function startProgress(box, text, detail) {
    return ctx.startProgress(box, text, detail);
  }
  function stopProgress() {
    return ctx.stopProgress();
  }
  function setBusyButtons(busy) {
    return ctx.setBusyButtons(busy);
  }
  function resetResults() {
    return ctx.resetResults();
  }
  function stashWork() {
    return ctx.stashWork();
  }
  function showCheckResult(body) {
    return ctx.showCheckResult(body);
  }
  function needsCounts(body) {
    return ctx.needsCounts(body);
  }
  function saveBlob(blob, name) {
    return ctx.saveBlob(blob, name);
  }
  function showFailure(result, phase) {
    return ctx.showFailure(result, phase);
  }

  /** Called once by latex-pdf-ui.js as it loads. */
  function init(context) {
    ctx = context;
    state = context.state;
    IDS = context.IDS;
    SLIDES_MODE = context.SLIDES_MODE;
    BOX = context.BOX;
    logDebug("Given the page's state and helpers");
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

  return {
    init: init,
    renderConverted: renderConverted,
    onDownloadConverted: onDownloadConverted,
    showConvertBox: showConvertBox,
    onConvert: onConvert,
    renderProjectorOffer: renderProjectorOffer,
    finishProjector: finishProjector,
    onDownloadProjector: onDownloadProjector,
  };
})();
