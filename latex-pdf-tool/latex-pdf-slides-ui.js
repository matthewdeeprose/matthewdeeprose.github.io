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
  function convertFiles() {
    return ctx.convertFiles();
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
  /** One list item of the converter's words: the line in bold, then what it found and why. No rule number (2.12). */
  function convertItem(item) {
    const parts = utils().convertItemParts(item);
    const children = [];
    if (parts.lead) children.push(el("strong", { text: parts.lead }), " ");
    children.push(parts.rest);
    return el("li", {}, children);
  }

  /**
   * One plain sentence, or two, on the deck's other files (6.15): how many were folded into the converted deck, and each one
   * that was named and not folded. "" when the service folded and listed nothing. `conv` carries `folded` and `notFolded`.
   */
  function foldedSentence(conv) {
    const folded = conv.folded || [];
    const notFolded = conv.notFolded || [];
    const parts = [];
    if (folded.length > 0) parts.push(plural(folded.length, "file was", "files were") + " folded into the converted deck.");
    if (notFolded.length > 0) {
      const names = notFolded.map(function (item) {
        return item.target;
      });
      parts.push("Not folded in: " + names.join(", ") + ".");
    }
    return parts.join(" ");
  }

  /**
   * What the converter changed and what it left for the person (D-95): both lists, and the download. Written
   * from state.conv; nothing is shown when this file did not come from a conversion.
   */
  function renderConverted() {
    const conv = state.conv;
    show(IDS.CONVERTED, Boolean(conv));
    if (!conv) return;
    const foldedWords = foldedSentence(conv);
    const advice = deckTexAdvice(); // 6.18b: the same sentence the announcement ends with, so it is on screen too
    renderConvertedFacts(conv, foldedWords, advice);
    setText(IDS.CONVERTED_CHANGES_LABEL, "The " + plural(conv.changes.length, "change", "changes"));
    const changes = clear(IDS.CONVERTED_LIST);
    conv.changes.forEach(function (item) {
      changes.appendChild(convertItem(item));
    });
    leftDrawn = "";
    renderLeft();
    setText(IDS.DOWNLOAD_CONVERTED_LABEL, "Download the converted file (" + conv.name + ")");
  }

  function populate(node) {
    if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(node);
  }

  /** One fact on a line: a library icon, then the words, with an optional bold start. */
  function factLine(icon, bold, rest) {
    const parts = [el("span", { "aria-hidden": "true", "data-icon": icon }), " "];
    if (bold) parts.push(el("strong", { text: bold }));
    if (rest) parts.push(rest);
    return el("li", {}, parts);
  }

  /** "What the converter changed", one fact a line (2.18). */
  function renderConvertedFacts(conv, foldedWords, advice) {
    const list = byId(IDS.CONVERTED_SUMMARY);
    if (!list) return;
    const lines = [
      factLine("pencil", plural(conv.changes.length, "change", "changes"), (conv.changes.length === 1 ? " was" : " were") + " made to your slides."),
      factLine("check", "", "Your beamer file is not changed."),
      factLine("refresh", "", "This page now works on the converted file, " + conv.name + "."),
    ];
    if (foldedWords) lines.push(factLine("folder", "", foldedWords));
    if (advice) lines.push(factLine("infoCircle", "", advice));
    list.replaceChildren.apply(list, lines);
    populate(list);
  }

  let leftDrawn = ""; // what "Left for you to decide" shows now, so a redraw never takes focus away

  /** True when step 3 has a card for what the converter left on this line. */
  function hasCard(item) {
    const findings = (state.check && state.check.findings) || [];
    return findings.some(function (f) {
      return !f.file && f.rule === item.rule && f.line === item.outputLine;
    });
  }

  /** The picture card on this line of the converted file: its index, or -1. */
  function pictureAt(item) {
    return item.rule !== utils().ALT_RULE
      ? -1
      : state.refs.findIndex(function (ref) {
          return ref.line === item.outputLine && ctx.isDescribable(ref);
        });
  }

  /**
   * "Left for you to decide" (D-95, shortened in 2.18): what a card below already shows is one line with a link to it;
   * what has no card keeps its place in the list. Drawn again with the counts, so a finished card leaves its number.
   */
  function renderLeft() {
    const conv = state.conv;
    const box = byId(IDS.LEFT_SUMMARY);
    const list = byId(IDS.LEFT_LIST);
    if (!conv || !box || !list) return;
    let pictures = 0;
    let decide = 0;
    const others = [];
    const made = window.LatexPdfFixes ? ctx.madeFixKeys() : [];
    conv.left.forEach(function (item) {
      const picture = pictureAt(item);
      if (picture !== -1) {
        if (!ctx.altEntry(picture).confirmed) pictures += 1;
        return;
      }
      if (!hasCard(item)) {
        others.push(item);
        return;
      }
      const fixed = (state.check.findings || []).some(function (f) {
        return f.rule === item.rule && f.line === item.outputLine && f.edit && made.indexOf(window.LatexPdfFixes.editKey(f.edit)) !== -1;
      });
      if (!fixed) decide += 1;
    });
    const signature = JSON.stringify([conv.name, pictures, decide, others.length, conv.left.length]);
    if (signature === leftDrawn) return;
    leftDrawn = signature;

    const lines = [];
    if (decide > 0) lines.push(jumpLine("search", decide + " to decide", ", in step 3.", "Go to step 3", IDS.FINDINGS_HEADING));
    if (pictures > 0) lines.push(jumpLine("image", plural(pictures, "picture", "pictures") + " to describe", ", in step 2.", "Go to step 2", IDS.IMAGES_HEADING));
    const parts = [];
    if (lines.length > 0) parts.push(el("ul", { class: "latex-pdf-needs-list", role: "list" }, lines));
    if (others.length > 0) {
      const found = lines.length > 0 ? plural(others.length, "more issue is", "more issues are") + " listed below." : plural(others.length, "issue was", "issues were") + " found that the converter could not decide for you.";
      parts.push(el("p", { text: found + " Each line number is in the converted file." }));
    }
    if (parts.length === 0) parts.push(el("p", { text: conv.left.length === 0 ? "Nothing was left for you to decide." : "Nothing is left for you to decide." }));
    box.replaceChildren.apply(box, parts);
    populate(box);

    const items = clear(IDS.LEFT_LIST);
    show(IDS.LEFT_LIST, others.length > 0);
    others.forEach(function (item) {
      items.appendChild(convertItem(item));
    });
  }

  /** A fact with a link that moves focus to the heading it names. */
  function jumpLine(icon, bold, rest, linkText, headingId) {
    const line = factLine(icon, bold, rest);
    const link = el("a", { href: "#" + headingId, text: linkText });
    link.addEventListener("click", function (event) {
      event.preventDefault();
      focusHeading(headingId);
    });
    line.append(" ", link);
    return line;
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
   * "Convert and build PDF": POST /convert, then the check on the converted source, as one event with one
   * announcement; then, when nothing is left for the person, the build (6.18). If the conversion is refused or
   * either call fails, the file stays as it was.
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
    let chained = false; // 6.18: the press went on into the build
    try {
      // With the deck's other text files the body is JSON; with none it is the raw text, as it always was (6.15).
      const files = convertFiles();
      const sentFiles = Object.keys(files).length > 0;
      const converted = await api().convert(state.tex.text, sentFiles ? files : null);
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
      // A service from before 6.15 reads the JSON body as the deck and answers with garbage and no `folded`: never take it.
      const olderService = sentFiles && (!Array.isArray(reply.folded) || !Array.isArray(reply.notFolded));
      if (olderService || typeof reply.source !== "string" || !Array.isArray(reply.changes) || !Array.isArray(reply.leftForAPerson)) {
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
      state.conv = { changes: reply.changes, left: reply.leftForAPerson, source: reply.source, name: name, folded: reply.folded || [], notFolded: reply.notFolded || [] };
      ctx.setFileName(name + " (" + utils().formatBytes(size) + ")");
      const keptSentence = showCheckResult(checked.body);
      renderConverted();
      dismissConvertFirstToast(); // the "convert first" message is no longer true; closing it says nothing
      // 6.18: with nothing for the person to do, the press goes straight on into the build. 2.12: missing alt text is not
      // something that needs the person first, since it never stops a build (D-64), so it is neither counted nor waited for.
      const things = thingsNeedingThePerson(reply.leftForAPerson);
      const advice = deckTexAdvice(); // 6.18b: a .tex the deck still names cannot be added as a file; the advice says what to do instead
      const goOn = things === 0 && !advice;
      const folded = foldedSentence(state.conv);
      // One announcement for the whole event. Going on: the conversion's counts, the check's words, what was kept, then the
      // build starting. Stopping: how many things need the person, then the advice and the "Next" words (2.12). The check
      // that follows does not announce on its own (D-94, point 2).
      if (goOn) {
        say([utils().convertedAnnouncement(reply.changes.length, 0), folded, utils().checkAnnouncement(needsCounts(checked.body)), keptSentence, buildingNow()].filter(Boolean).join(" "));
      } else {
        const step = utils().nextStep(needsCounts(checked.body));
        const stopped = things > 0 ? utils().mustStopSentence(things) : advice ? "Converted. Your file is not ready to build yet." : "Converted.";
        showMustStop(stopped);
        say([stopped, folded, keptSentence, advice, step ? step.text : ""].filter(Boolean).join(" "));
        focusHeading(IDS.CONVERTED_HEADING);
        return;
      }
      // The Convert button is hidden now that the file is converted. Put focus on Build PDF, which stays, while the build runs.
      focusHeading(IDS.BUILD_BTN);
      chained = true;
      state.working = false; // buildFlow runs as its own working period; the buttons stay busy across the join
      await ctx.buildFlow(null, { quietStart: true });
    } finally {
      if (myRun === state.runId || (chained && !state.working)) {
        state.working = false;
        setBusyButtons(false);
      }
    }
  }

  /** The words Convert and build PDF's announcement ends with when it goes on into the build (6.18; "tagged", 2.13). */
  function buildingNow() {
    const tagged = window.LatexPdfTaggingUI && window.LatexPdfTaggingUI.willBeTagged();
    return "Building your " + (tagged ? "tagged PDF" : "PDF") + " now. This can take a few minutes.";
  }

  /**
   * How many things stop Convert and build PDF going on into the build (6.18, 2.12). The same tests Build PDF makes before
   * any request (pictures with no file, too much to send), the other files the check names, which the service would refuse
   * the build for, and what the converter left for the person. Missing alt text is left out: it never stops a build.
   * Called quietly: no toast, no focus move.
   */
  function thingsNeedingThePerson(left) {
    const decide = left.filter(function (item) {
      return item.rule !== utils().ALT_RULE;
    }).length;
    const files = window.LatexPdfFilesUI;
    const missing = files ? files.missingCount() : 0;
    const overLimit = (ctx.updateLimitsAndBuild() || []).length > 0 ? 1 : 0;
    return decide + ctx.computeAssignments().wanting.length + missing + overLimit;
  }

  /** The same words the announcement starts with, on screen at the top of what the converter did (2.12). */
  function showMustStop(words) {
    const summary = byId(IDS.CONVERTED_SUMMARY);
    if (!summary) return;
    summary.insertBefore(factLine("warning", words, ""), summary.firstChild);
    populate(summary);
  }

  /** What to do about the .tex files the converted deck still names, as one sentence; "" when it names none (6.18b). */
  function deckTexAdvice() {
    const files = window.LatexPdfFilesUI;
    const project = window.LatexPdfProjectUI;
    return utils().deckTexAdvice(files ? files.deckTexNames() : [], Boolean(project && project.hasZip()));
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
    renderLeft: renderLeft,
    onDownloadConverted: onDownloadConverted,
    showConvertBox: showConvertBox,
    onConvert: onConvert,
    renderProjectorOffer: renderProjectorOffer,
    finishProjector: finishProjector,
    onDownloadProjector: onDownloadProjector,
  };
})();
