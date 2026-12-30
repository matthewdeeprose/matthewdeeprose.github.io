/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LATEX PDF TOOL — the summary and the folding (window.LatexPdfSummaryUI)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Roadmap 2.12. "What your file needs": the counts by what happens, the one
 * "Next:" line with a link to its place, and the note while a picture is
 * missing. Step 3's long cards show their first three lines, suggestions are
 * folded, and the Word maths fold opens when that task is in use.
 *
 * NOTHING HERE ANNOUNCES. The lists and the Next line are plain text; the
 * check's one announcement (latex-pdf-ui.js) ends with the Next line's words.
 * A link only moves focus to the heading or button it names.
 *
 * Words and rules are pure functions in latex-pdf-utils.js. The lines and the
 * link are changed in place, and only when the words differ, so a redraw never
 * takes focus away.
 *
 * Architecture: IIFE with a window global, no import/export.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfSummaryUI = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfSummaryUI]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfSummaryUI]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfSummaryUI]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfSummaryUI]", message, ...args);
  }

  const LINES_SHOWN = 3; // a card shows this many lines before its button
  const FOLD_FROM = 5; // a card with this many lines or more has the button
  const SUGGESTIONS_ID = "latex-pdf-suggestions";
  const NEXT_ID = "latex-pdf-next";
  const NEXT_TEXT_ID = "latex-pdf-next-text";
  const NEXT_LINK_ID = "latex-pdf-next-link";

  /** Where each "Next" link goes: the id it names (for href) and what takes focus. */
  const PLACES = Object.freeze({
    pictures: "latex-pdf-images-heading",
    findings: "latex-pdf-findings-heading",
    build: "latex-pdf-build-btn",
    slides: "latex-pdf-slides-heading",
    bib: "latex-pdf-bib-heading",
    files: "latex-pdf-files-heading",
    converted: "latex-pdf-converted-heading",
  });

  // ── What latex-pdf-ui.js gives this file (init) ─────────────────────────────
  let ctx = null;
  let nextTo = ""; // where the Next link goes now

  function byId(id) {
    return ctx.byId(id);
  }
  function el(tag, attrs, children) {
    return ctx.el(tag, attrs, children);
  }
  function utils() {
    return ctx.utils();
  }

  /** Called once by latex-pdf-ui.js as it loads. */
  function init(context) {
    ctx = context;
    const link = byId(NEXT_LINK_ID);
    if (link && !link.dataset.summaryWired) {
      link.dataset.summaryWired = "true";
      link.addEventListener("click", onNext);
    }
    watchWordMaths();
    logDebug("Given the page's state and helpers");
  }

  // ── The Next line ──────────────────────────────────────────────────────────
  function onNext(event) {
    event.preventDefault();
    if (nextTo === "files" && window.LatexPdfFilesUI) {
      window.LatexPdfFilesUI.focusHeading();
      return;
    }
    const target = byId(PLACES[nextTo]);
    if (target) target.focus();
    else logWarn("No place to go to for", nextTo);
  }

  function renderNext(counts) {
    const step = utils().nextStep(counts);
    ctx.show(NEXT_ID, Boolean(step));
    if (!step) return;
    nextTo = step.to;
    const words = byId(NEXT_TEXT_ID);
    if (words && words.textContent !== step.text) words.textContent = step.text;
    const link = byId(NEXT_LINK_ID);
    if (!link) return;
    if (link.textContent !== step.link) link.textContent = step.link;
    link.setAttribute("href", "#" + PLACES[step.to]);
  }

  // ── What your file needs ──────────────────────────────────────────────────
  let drawn = ""; // the lines last drawn, so an unchanged list is left alone

  function renderList(lines) {
    const list = byId(ctx.IDS.NEEDS_LIST);
    if (!list) return;
    const signature = JSON.stringify(lines);
    if (signature === drawn && list.children.length === lines.length) return;
    drawn = signature;
    list.replaceChildren();
    lines.forEach(function (line) {
      const icon = el("span", { "aria-hidden": "true", "data-icon": line.icon });
      const parts = [icon, " ", el("strong", { text: line.lead })];
      if (line.rest) parts.push(" " + line.rest);
      list.appendChild(el("li", { class: "latex-pdf-needs-" + line.key }, parts));
    });
    if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(list);
  }

  /** Draws the needs section from the counts latex-pdf-ui.js took. */
  function render(counts) {
    const lines = utils().needsLines(counts);
    ctx.show(ctx.IDS.NEEDS, true);
    ctx.show(ctx.IDS.SLIDES, Boolean(counts.convert));
    ctx.show(ctx.IDS.NEEDS_LIST, lines.length > 0);
    ctx.show(ctx.IDS.NEEDS_READY, lines.length === 0 && counts.deckTexFiles === 0);
    ctx.show(ctx.IDS.NEEDS_NOT_READY, counts.deckTexFiles > 0); // 6.18d: the written section agrees with the spoken sentence
    const note = utils().needsNote(counts);
    ctx.show(ctx.IDS.NEEDS_NOTE, note !== "");
    ctx.setText(ctx.IDS.NEEDS_NOTE, note);
    renderList(lines);
    renderNext(counts);
  }

  // ── Long cards and folded suggestions ──────────────────────────────────────
  /**
   * A card with many lines shows the first three and a button for the rest. Every line stays in the DOM; the hidden
   * ones are hidden from sight and from a screen reader until the button is pressed.
   *
   * 2.15: the button says whether it is open with aria-expanded (and a chevron that turns, for the eye). Its words
   * never change, so its name and its state do not both change at one press. Nothing is announced.
   */
  function foldLines(list, cardId) {
    const items = Array.prototype.slice.call(list.children);
    if (items.length < FOLD_FROM) return null;
    list.id = cardId + "-lines";
    const rest = items.slice(LINES_SHOWN);
    const button = el("button", { type: "button", id: cardId + "-more", class: "latex-pdf-small latex-pdf-more", "aria-expanded": "false", "aria-controls": list.id }, [
      el("span", { text: "Show all " + items.length + " lines" }),
      el("span", { class: "latex-pdf-more-icon", "aria-hidden": "true", "data-icon": "chevronDown" }),
    ]);
    if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(button);
    rest.forEach(function (li) {
      li.hidden = true;
    });
    button.addEventListener("click", function () {
      const opening = button.getAttribute("aria-expanded") !== "true";
      rest.forEach(function (li) {
        li.hidden = !opening;
      });
      button.setAttribute("aria-expanded", String(opening));
    });
    return el("p", { class: "latex-pdf-actions" }, [button]);
  }

  /**
   * Puts step 3's cards in the list: suggestions together in one closed fold-away, the other groups open.
   *
   * @param {Element} container - the list of cards
   * @param {Array<object>} cards - utils().ruleCards(), each with a `group`
   * @param {function(object):Element} build - makes one card
   */
  function appendCards(container, cards, build) {
    let fold = null;
    let count = 0;
    cards.forEach(function (card) {
      if (card.group !== "suggestion") {
        container.appendChild(build(card));
        return;
      }
      if (!fold) fold = el("details", { id: SUGGESTIONS_ID, class: "latex-pdf-fold latex-pdf-suggestions" }, [el("summary", {})]);
      count += card.items.length;
      fold.appendChild(build(card));
    });
    if (!fold) return;
    fold.firstChild.textContent = "Suggestions (" + count + ")";
    container.appendChild(fold);
  }

  /**
   * Opens what hides a card ("Go to that card", 2.11): the Suggestions fold, and the rest of its lines when the
   * line the build stopped on is one of the hidden ones.
   */
  function reveal(heading, line, file) {
    const fold = heading.closest("details");
    if (fold) fold.open = true;
    const card = heading.closest(".latex-pdf-rule");
    if (!card || !line) return;
    const item = card.querySelector('.latex-pdf-finding[data-line="' + Number(line) + '"][data-file="' + (file || "").replace(/["\\]/g, "") + '"]');
    const more = card.querySelector(".latex-pdf-more");
    if (item && item.hidden && more) more.click();
  }

  // ── The Word maths fold ────────────────────────────────────────────────────
  /** The fold-away opens by itself when its task is in use: a file chosen there, or a result showing. */
  function watchWordMaths() {
    const fold = byId("latex-pdf-wm-fold");
    const input = byId("latex-pdf-wm-file");
    if (!fold || !input) return;
    const result = byId("latex-pdf-wm-result");
    if ((input.files && input.files.length > 0) || (result && !result.hidden)) fold.open = true;
    if (input.dataset.summaryWired) return;
    input.dataset.summaryWired = "true";
    input.addEventListener("change", function () {
      if (input.files && input.files.length > 0) fold.open = true;
    });
  }

  return {
    init: init,
    render: render,
    foldLines: foldLines,
    appendCards: appendCards,
    reveal: reveal,
  };
})();
