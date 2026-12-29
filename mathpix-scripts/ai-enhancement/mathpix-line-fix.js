/**
 * @fileoverview MathPix Line Fix - fix one typed line beside its handwriting, in the "Original page" tab (LT-13b)
 * @module MathPixLineFix
 * @version 1.0.0
 * @since LT-13b
 *
 * While a tie's lines are shown (from "Show this line on page" or a note's "Show on page"), the tab holds: a task
 * line; the handwriting cut out and drawn big enough to read, across the top; then a preview of the typed line beside
 * a box holding it, with Accept and Cancel (one column on a narrower window, LT-16b); and the whole page behind a
 * closed "Whole page" disclosure. Accept calls the restorer's replaceLines (one undo step, the line's link to the
 * page kept). Cancel puts the box back to what the document holds.
 *
 * The page check owns the tab and calls in: open() when lines are shown, drawCut() after each page draw, refresh()
 * when the tab is shown again, close() when the shown lines are cleared. Nothing here runs in the page-check trial's
 * own tab.
 *
 * The preview is a SECOND INSTANCE of the Text tab's own renderer (MathPixMMDPreview), so the main preview's state is
 * untouched. There is no second renderer here.
 *
 * Typing that has not been accepted is held per line, in memory only, for the open session.
 *
 * Load order: after mathpix-page-check.js. Everything else is looked up at call time and may be absent.
 * Every public function never throws.
 *
 * @accessibility No live region. One announcement for each Accept (the toast's). A refusal and Cancel move focus into
 *   the box, which reads its name and description. The preview is silent.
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
      console.error(`[LineFix] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[LineFix] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[LineFix] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[LineFix] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  /** Every word this module puts on the page or has spoken. */
  const WORDS = Object.freeze({
    preview: "Preview",
    text: "Text",
    accept: "Accept",
    cancel: "Cancel",
    wholePage: "Whole page",
    task: "Change the text if it does not match the handwriting.",
    help: "Maths goes between dollar signs, as in the rest of your text.",
    noLink: "This note has no link to the page, so there is no handwriting to show. You can still change the typed line.",
    draft: "You have typing here that is not accepted yet.",
    cannotShow: "This cannot be shown as maths yet. Check the dollar signs and the brackets.",
    accepted: "Line changed. To take it back, use Undo on the Text tab.",
    unchanged: "Nothing has changed in the box.",
    empty: "The box is empty. To remove a line, delete it on the Text tab.",
    moved: "This line has changed in your text since you opened it here. Press Cancel to load it again.",
    cannotTell: "The tool cannot tell which line in your text this is, so nothing has been changed. Change it on the Text tab.",
    folded: "This line cannot be changed here while pictures are folded. Change it on the Text tab.",
    notSaved: "This line could not be changed here. Change it on the Text tab.",
    // LT-16b: a heading that already names the page needs no page number here.
    cutLead: (page, pages, pageInHeading) => (pageInHeading ? "Handwriting" : `Handwriting, page ${page} of ${pages}`),
    cutName: (page, pages, count) =>
      `Handwriting from page ${page} of ${pages} of the original, with ${count} matching ${count === 1 ? "line" : "lines"} outlined`,
    cutScrolls: "Handwriting. Scrolls sideways.",
    previewScrolls: "Preview. Scrolls sideways.",
  });

  /** replaceLines' own reasons, in this view's words. */
  const REFUSALS = Object.freeze({
    "the new text is empty": WORDS.empty,
    "the text there is not what was expected": WORDS.moved,
    "nothing would change": WORDS.unchanged,
    "the folded document numbers its lines differently": WORDS.folded,
  });

  const PREFIX = "resume-page-check-";
  const IDS = Object.freeze({
    section: `${PREFIX}fix`,
    note: `${PREFIX}fix-note`,
    noLink: `${PREFIX}fix-unlinked`,
    task: `${PREFIX}fix-task`,
    cutPart: `${PREFIX}fix-cut-part`,
    cutLead: `${PREFIX}fix-cut-lead`,
    frame: `${PREFIX}fix-frame`,
    cut: `${PREFIX}fix-cut`,
    cutInner: `${PREFIX}fix-cut-inner`,
    canvas: `${PREFIX}fix-canvas`,
    ring: `${PREFIX}fix-ring`,
    previewHeading: `${PREFIX}fix-preview-heading`,
    preview: `${PREFIX}fix-preview`,
    problem: `${PREFIX}fix-problem`,
    label: `${PREFIX}fix-label`,
    text: `${PREFIX}fix-text`,
    help: `${PREFIX}fix-help`,
    reason: `${PREFIX}fix-reason`,
    draft: `${PREFIX}fix-draft`,
    accept: `${PREFIX}fix-accept`,
    cancel: `${PREFIX}fix-cancel`,
    whole: `${PREFIX}whole`,
    wholeSummary: `${PREFIX}whole-summary`,
  });

  const CUT_LINE_REM = 3; // the shortest shown line is drawn at least this tall
  const CUT_CONTEXT = 0.25; // page shown round the lines, as a share of one line's height
  const BOX_MIN_ROWS = 2;
  const BOX_MAX_ROWS = 12;
  const PREVIEW_PAUSE_MS = 300;
  /** The notification system and the announcer drop a repeat of their last text; a trailing space is not a repeat. */
  const REPEAT_MARK = " ";
  const LINE_BREAK = "\n";

  const byId = (id) => document.getElementById(id);
  const normalise = (text) => String(text).replace(/\r\n/g, LINE_BREAK);

  // ============================================================================
  // STATE
  // ============================================================================

  let current = null; // { key, lineIds, noteId, startLine, endLine, base, loadedText, copies }
  const drafts = new Map(); // key -> { text, base, startLine, endLine, loadedText, copies }
  let draftSession = null;
  let cutSource = null; // the last drawCut argument, for a redraw on resize
  let cutObserver = null;
  let renderer = null;
  let previewTimer = null;
  let previewChain = Promise.resolve();
  let previewToken = 0;
  let lastToast = { id: null, text: null };

  // ============================================================================
  // FINDING THE LINES
  // ============================================================================

  const restorer = () => window.getMathPixSessionRestorer?.() || null;

  /** The working text as the editor holds it now. */
  function textNow() {
    const rr = restorer();
    const text = rr?.restoredSession ? rr._editorTextNow?.() : null;
    return typeof text === "string" ? text : null;
  }

  const linesOf = (text) => normalise(text).split(LINE_BREAK);
  const slice = (lines, startLine, endLine) => lines.slice(startLine - 1, endLine).join(LINE_BREAK);

  function noteById(id) {
    if (!id) return null;
    return window.MathPixNotesStore?.list?.().find((n) => n.id === id) || null;
  }

  /** The tie holding exactly these handwriting lines, as it sits in the text now. */
  function locateTie(text, lineIds) {
    const ties = window.MathPixLineTieStore;
    const held = ties?.tiesForSession?.();
    if (!held || !Array.isArray(held.ties)) return null;
    const resolved = ties.resolveNow(text);
    const wanted = lineIds.join("|");
    const at = held.ties.findIndex(
      (tie, i) => resolved[i]?.tied === true && Array.isArray(tie.lineIds) && tie.lineIds.join("|") === wanted,
    );
    return at < 0 ? null : { startLine: resolved[at].startLine, endLine: resolved[at].endLine };
  }

  /** The note's line, widened to its whole maths block when it is inside one. */
  function locateNote(text, noteId) {
    const note = noteById(noteId);
    const found = note && window.MathPixNotesStore.findQuoteLine(text, note.quote, note.line);
    if (!found) return null;
    let first = found.index;
    let last = found.index;
    const inMaths = window.MathPixLineTies?.mathsLines?.(linesOf(text));
    if (inMaths && inMaths[found.index]) {
      while (first > 0 && inMaths[first - 1]) first -= 1;
      while (inMaths[last + 1]) last += 1;
    }
    return { startLine: first + 1, endLine: last + 1 };
  }

  function locate(text, subject) {
    return subject.lineIds.length ? locateTie(text, subject.lineIds) : locateNote(text, subject.noteId);
  }

  /** Every place in `lines` that holds exactly `base`, as line numbers. */
  function placesOf(lines, base) {
    const length = base.split(LINE_BREAK).length;
    const places = [];
    for (let start = 1; start + length - 1 <= lines.length; start++) {
      if (slice(lines, start, start + length - 1) === base) places.push({ startLine: start, endLine: start + length - 1 });
    }
    return places;
  }

  /** Where the link says the lines are now, or where the note does; null when neither can say which place it is. */
  function saysWhere(text, subject) {
    if (subject.lineIds.length) return locateTie(text, subject.lineIds);
    const note = noteById(subject.noteId);
    const found = note && window.MathPixNotesStore.findQuoteLine(text, note.quote, note.line);
    // A note whose words are on two lines cannot say which one it means.
    return found && found.hits === 1 ? locateNote(text, subject.noteId) : null;
  }

  /**
   * Where the lines the box was loaded with are now; null when that cannot be told. Two lines can be word for word the
   * same, so the old line number is never taken on the words alone: the link (or the note) is asked first. Without its
   * answer, the old place holds only while the text is untouched, or while there was, and is, just one such place.
   */
  function whereLoaded(text) {
    const lines = linesOf(text);
    const said = saysWhere(text, current);
    if (said) return slice(lines, said.startLine, said.endLine) === current.base ? said : null;
    if (text === current.loadedText) return current;
    const places = placesOf(lines, current.base);
    return current.copies === 1 && places.length === 1 ? places[0] : null;
  }

  // ============================================================================
  // THE BOX AND THE PREVIEW
  // ============================================================================

  const isDirty = () => Boolean(current) && byId(IDS.text) && normalise(byId(IDS.text).value) !== current.base;

  function setLine(id, text) {
    const el = byId(id);
    if (!el) return;
    el.textContent = text || "";
    el.hidden = !text;
  }

  /** The box is described by the reason (when there is one), the task line (when it shows) and the hint. A hidden
   * element named here would still be read, so only what shows is named. */
  function describeBox() {
    const ids = [IDS.reason, IDS.task].filter((id) => byId(id) && !byId(id).hidden);
    byId(IDS.text)?.setAttribute("aria-describedby", [...ids, IDS.help].join(" "));
  }

  function setReason(text) {
    setLine(IDS.reason, text);
    describeBox();
  }

  /** LT-16b: the task line is true only when there is handwriting to compare with. */
  function setTask(shown) {
    setLine(IDS.task, shown ? WORDS.task : "");
    describeBox();
  }

  function fillBox(value) {
    const box = byId(IDS.text);
    if (!box) return;
    box.value = value;
    box.rows = Math.min(BOX_MAX_ROWS, Math.max(BOX_MIN_ROWS, value.split(LINE_BREAK).length));
  }

  function previewRenderer() {
    if (renderer) return renderer;
    const main = window.getMathPixMMDPreview?.() || window.getMathPixController?.()?.getMMDPreview?.();
    if (!main || typeof window.MathPixMMDPreview !== "function") return null;
    renderer = new window.MathPixMMDPreview(main.config);
    return renderer;
  }

  /** Ids the text tab would use again are taken off; those something inside the preview points at are kept. */
  function dropRepeatedIds(host) {
    const pointedAt = new Set();
    for (const el of host.querySelectorAll("[aria-labelledby], [aria-describedby]")) {
      for (const name of ["aria-labelledby", "aria-describedby"]) {
        (el.getAttribute(name) || "").split(/\s+/).forEach((id) => pointedAt.add(id));
      }
    }
    for (const el of host.querySelectorAll("h1[id], h2[id], h3[id], h4[id], h5[id], h6[id], div[id], span[id], a[id], table[id], figure[id]")) {
      if (!pointedAt.has(el.id)) el.removeAttribute("id");
    }
  }

  /** Did any of the maths fail to draw? */
  function mathsFailed(view, host, source) {
    if (host.querySelector("[data-mjx-error], mjx-merror")) return true;
    if (view.detectUnrenderedMath(host)) return true;
    // A dollar sign left in the words, when the person typed none as money, is maths that never closed.
    return !source.includes("\\$") && view.getTextExcludingCodeBlocks(host).includes("$");
  }

  async function drawPreview(token) {
    const host = byId(IDS.preview);
    const box = byId(IDS.text);
    const view = previewRenderer();
    if (!host || !box || !view || token !== previewToken) return;
    const source = normalise(box.value);
    if (!source.trim()) {
      host.replaceChildren();
      setLine(IDS.problem, "");
      return;
    }
    host.style.minHeight = `${host.offsetHeight}px`; // the box below must not jump while this is redrawn
    try {
      await view.render(source, host);
      dropRepeatedIds(host);
      setLine(IDS.problem, mathsFailed(view, host, source) ? WORDS.cannotShow : "");
    } catch (e) {
      logWarn("The preview could not be drawn", e);
      host.textContent = source;
      setLine(IDS.problem, WORDS.cannotShow);
    } finally {
      host.style.minHeight = "";
      markScrolling(IDS.preview, WORDS.previewScrolls);
    }
  }

  /** One draw at a time; a later one supersedes an earlier one. */
  function redrawPreview() {
    clearTimeout(previewTimer);
    const token = ++previewToken;
    previewChain = previewChain.then(() => drawPreview(token)).catch((e) => logWarn("Preview draw failed", e));
    return previewChain;
  }

  function onInput() {
    if (!current) return;
    setReason("");
    setLine(IDS.draft, "");
    const value = normalise(byId(IDS.text).value);
    if (value === current.base) drafts.delete(current.key);
    else {
      const { base, startLine, endLine, loadedText, copies } = current;
      drafts.set(current.key, { text: value, base, startLine, endLine, loadedText, copies });
    }
    clearTimeout(previewTimer);
    previewTimer = setTimeout(redrawPreview, PREVIEW_PAUSE_MS);
  }

  // ============================================================================
  // ACCEPT AND CANCEL
  // ============================================================================

  /** "Press Cancel" only when Cancel can find the line again; otherwise Accept would only be refused again. */
  function movedWords(text) {
    return locate(text, current) ? WORDS.moved : WORDS.cannotTell;
  }

  function refuse(words) {
    setReason(words);
    byId(IDS.text)?.focus();
    return { written: false, reason: words };
  }

  /** Remember the text the box's lines were read from, and how often they stand in it. */
  function markLoaded(text) {
    current.loadedText = text;
    current.copies = placesOf(linesOf(text), current.base).length;
  }

  /** The one voice for an Accept: a toast, with any copy of it still up taken away first. */
  function sayAccepted(words) {
    const text = lastToast.text === words ? words + REPEAT_MARK : words;
    if (lastToast.id) window.UniversalNotifications?.dismiss?.(lastToast.id);
    lastToast = { id: window.notifySuccess?.(text) || null, text };
  }

  function accept() {
    if (!current) return { written: false, reason: null };
    try {
      const value = normalise(byId(IDS.text).value);
      const text = textNow();
      if (text === null) return refuse(WORDS.notSaved);
      const at = value.trim() === "" ? current : whereLoaded(text);
      if (!at) return refuse(movedWords(text));

      const result = restorer().replaceLines(at.startLine, at.endLine, current.base, value);
      if (!result.written) {
        const words = REFUSALS[result.reason] || WORDS.notSaved;
        return refuse(words === WORDS.moved ? movedWords(text) : words);
      }

      current.base = value;
      current.startLine = at.startLine;
      current.endLine = at.startLine + value.split(LINE_BREAK).length - 1;
      markLoaded(textNow() ?? text);
      drafts.delete(current.key);
      setReason("");
      setLine(IDS.draft, "");
      redrawPreview();
      // LT-13c: from a note, that one note is dismissed and the one toast says both.
      sayAccepted(window.MathPixReviewNotes?.accepted?.(current.noteId) || WORDS.accepted);
      // The notes list is drawn again, so none of its buttons is out of date.
      const changed = window.MathPixNotesStore?.CHANGE_EVENT;
      if (changed) document.dispatchEvent(new CustomEvent(changed));
      return { written: true, reason: null };
    } catch (e) {
      logError("Accept failed", e);
      return refuse(WORDS.notSaved);
    }
  }

  /** Load the box with what the document holds now for this line. */
  function reload() {
    const text = textNow();
    if (text === null) return;
    const found = whereLoaded(text) || locate(text, current);
    if (!found) return;
    current.startLine = found.startLine;
    current.endLine = found.endLine;
    current.base = slice(linesOf(text), found.startLine, found.endLine);
    markLoaded(text);
    fillBox(current.base);
  }

  function cancel() {
    if (!current) return;
    try {
      drafts.delete(current.key);
      fillBox(current.base); // the typing goes even when the line's place cannot be told
      reload();
      setReason("");
      setLine(IDS.draft, "");
      redrawPreview();
      byId(IDS.text)?.focus();
    } catch (e) {
      logError("Cancel failed", e);
    }
  }

  // ============================================================================
  // THE CUT-OUT
  // ============================================================================

  const union = (boxes) => {
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
  };

  /** A frame that scrolls takes keyboard focus and has a name; one that does not has neither. */
  function markScrolling(id = IDS.frame, name = WORDS.cutScrolls) {
    const frame = byId(id);
    if (!frame || !frame.clientWidth) return;
    if (frame.scrollWidth > frame.clientWidth) {
      frame.setAttribute("tabindex", "0");
      frame.setAttribute("role", "group");
      frame.setAttribute("aria-label", name);
    } else {
      frame.removeAttribute("tabindex");
      frame.removeAttribute("role");
      frame.removeAttribute("aria-label");
    }
  }

  /** Size the cut-out from the page units: CSS pixels for each unit, so it follows the text size. */
  function sizeCut() {
    const inner = byId(IDS.cutInner);
    if (!inner || !cutSource?.view) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const width = `${(cutSource.view.w * CUT_LINE_REM * rem) / cutSource.unit}px`;
    if (inner.style.width !== width) inner.style.width = width;
    markScrolling();
  }

  /**
   * Cut the shown lines out of the page already drawn.
   * @param {{ canvas: HTMLCanvasElement, pageWidth: number, pageHeight: number, boxes: object[],
   *   lineHeights: number[], page: number, pages: number }} source - boxes and heights are in page units
   */
  function drawCut(source) {
    try {
      const part = byId(IDS.cutPart);
      if (!part) return;
      const usable = current && source && source.boxes.length && source.canvas.width && source.pageWidth;
      part.hidden = !usable;
      if (current?.lineIds.length) setTask(Boolean(usable));
      if (!usable) {
        cutSource = null;
        return;
      }
      const heights = [...source.lineHeights].sort((a, b) => a - b);
      const median = heights[Math.floor(heights.length / 2)] || Infinity;
      // A tall box (a fraction, a diagram) is not squeezed to one line's height.
      const unit = Math.min(median, ...source.boxes.map((b) => b.h));
      const lines = union(source.boxes);
      const pad = unit * CUT_CONTEXT;
      const x = Math.max(0, lines.x - pad);
      const y = Math.max(0, lines.y - pad);
      const view = {
        x,
        y,
        w: Math.min(source.pageWidth, lines.x + lines.w + pad) - x,
        h: Math.min(source.pageHeight, lines.y + lines.h + pad) - y,
      };

      const toX = source.canvas.width / source.pageWidth;
      const toY = source.canvas.height / source.pageHeight;
      const canvas = byId(IDS.canvas);
      canvas.width = Math.max(1, Math.round(view.w * toX));
      canvas.height = Math.max(1, Math.round(view.h * toY));
      canvas.getContext("2d").drawImage(
        source.canvas,
        view.x * toX, view.y * toY, view.w * toX, view.h * toY,
        0, 0, canvas.width, canvas.height,
      );

      const ring = byId(IDS.ring);
      ring.style.left = `${((lines.x - view.x) / view.w) * 100}%`;
      ring.style.top = `${((lines.y - view.y) / view.h) * 100}%`;
      ring.style.width = `${(lines.w / view.w) * 100}%`;
      ring.style.height = `${(lines.h / view.h) * 100}%`;

      setLine(IDS.cutLead, WORDS.cutLead(source.page, source.pages, current.pageInHeading));
      byId(IDS.cut).setAttribute("aria-label", WORDS.cutName(source.page, source.pages, source.boxes.length));
      cutSource = { view, unit };
      sizeCut();
    } catch (e) {
      logWarn("The handwriting could not be cut out", e);
    }
  }

  // ============================================================================
  // OPEN, CLOSE, REFRESH
  // ============================================================================

  function wire() {
    const section = byId(IDS.section);
    if (!section || section.dataset.wired === "true") return;
    section.dataset.wired = "true";
    const words = {
      [IDS.previewHeading]: WORDS.preview,
      [IDS.label]: WORDS.text,
      [IDS.help]: WORDS.help,
      [IDS.cancel]: WORDS.cancel,
      [IDS.wholeSummary]: WORDS.wholePage,
    };
    for (const [id, text] of Object.entries(words)) {
      const el = byId(id);
      if (el) el.textContent = text;
    }
    // Accept's words go beside its tick, never over it. The template is inert, so its icon is drawn here.
    const acceptButton = byId(IDS.accept);
    if (acceptButton) {
      const wording = acceptButton.querySelector(".page-check-accept-words");
      if (wording) wording.textContent = WORDS.accept;
      window.IconLibrary?.populateIcons(acceptButton);
    }
    byId(IDS.text)?.addEventListener("input", onInput);
    byId(IDS.accept)?.addEventListener("click", accept);
    byId(IDS.cancel)?.addEventListener("click", cancel);
    cutObserver?.disconnect();
    if (typeof ResizeObserver === "function") {
      cutObserver = new ResizeObserver(sizeCut);
      cutObserver.observe(byId(IDS.frame));
    }
  }

  /** The whole page is a closed disclosure while a line is being fixed, and plain page otherwise. */
  function setWhole(behind) {
    const whole = byId(IDS.whole);
    const summary = byId(IDS.wholeSummary);
    if (!whole || !summary) return;
    summary.hidden = !behind;
    whole.open = !behind;
  }

  /**
   * Show the fix view for these handwriting lines, or for a note whose line has no link.
   * @param {{ lineIds?: string[], noteId?: (string|null), pageInHeading?: boolean }} subject - pageInHeading (LT-16b):
   *   the view's heading already names the page
   * @returns {boolean} true when the view is showing
   */
  function open(subject) {
    try {
      const section = byId(IDS.section);
      const rr = restorer();
      if (!section || !rr?.restoredSession) return false;
      if (draftSession !== rr.restoredSession) {
        drafts.clear();
        draftSession = rr.restoredSession;
      }
      const lineIds = Array.isArray(subject?.lineIds) ? subject.lineIds : [];
      const noteId = subject?.noteId || null;
      const key = lineIds.length ? `tie:${lineIds.join("|")}` : `note:${noteId}`;
      const text = textNow();
      const draft = drafts.get(key);
      const found = text === null ? null : locate(text, { lineIds, noteId }) || draft;
      if (!found) {
        close();
        return false;
      }

      wire();
      const base = draft ? draft.base : slice(linesOf(text), found.startLine, found.endLine);
      const pageInHeading = subject?.pageInHeading === true;
      current = { key, lineIds, noteId, pageInHeading, startLine: found.startLine, endLine: found.endLine, base };
      // A held draft found only by its old numbers keeps the text they belong to.
      if (found === draft) Object.assign(current, { loadedText: draft.loadedText, copies: draft.copies });
      else markLoaded(text);
      fillBox(draft ? draft.text : base);
      setReason("");
      setLine(IDS.draft, draft ? WORDS.draft : "");

      const note = noteById(noteId);
      const kind = note ? window.MathPixNotesStore.kindLabel?.(note.kind, note.words) : "";
      setLine(IDS.note, note ? `${kind || ""} ${note.words || ""}`.trim() : "");
      setLine(IDS.noLink, lineIds.length ? "" : WORDS.noLink);
      setTask(lineIds.length > 0);

      cutSource = null;
      byId(IDS.cutPart).hidden = true; // drawn when the page has been
      byId(IDS.preview).replaceChildren();
      setLine(IDS.problem, "");
      section.hidden = false;
      setWhole(true);
      redrawPreview();
      return true;
    } catch (e) {
      logError("The fix view could not be opened", e);
      return false;
    }
  }

  /** Hide the view. Typing that was not accepted stays held for its line. */
  function close() {
    try {
      current = null;
      cutSource = null;
      clearTimeout(previewTimer);
      previewToken += 1;
      const section = byId(IDS.section);
      if (section) section.hidden = true;
      setWhole(false);
    } catch (e) {
      logWarn("The fix view could not be closed", e);
    }
  }

  /** LT-13c: a note with no line shows no fix view; the whole page is still behind its closed disclosure. */
  function wholeBehind() {
    wire();
    setWhole(true);
  }

  /** The tab is shown again: a box with no typing of its own follows the document (an Undo on the Text tab). */
  function refresh() {
    try {
      if (!current || isDirty()) return;
      const before = byId(IDS.text)?.value;
      reload();
      if (byId(IDS.text)?.value !== before) {
        setReason("");
        redrawPreview();
      }
    } catch (e) {
      logWarn("The fix view could not be refreshed", e);
    }
  }

  window.MathPixLineFix = Object.freeze({
    WORDS,
    IDS,
    open,
    close,
    refresh,
    wholeBehind,
    drawCut,
    isOpen: () => current !== null,
    /** The preview draw in progress (or the last one). */
    whenPreviewed: () => previewChain,
  });
  logDebug("MathPixLineFix loaded");
})();
