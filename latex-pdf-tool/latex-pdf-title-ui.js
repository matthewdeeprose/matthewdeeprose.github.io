/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LaTeX PDF tool: a box for the document's title (roadmap 2.19, D-409 row 1)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * A file with no title fails one PDF/UA-2 check, and one that has \maketitle and
 * no title does not build at all. Step 4 has a box for it. The page writes
 * \title{...} into the copy it builds from, joined to the front of
 * \begin{document} on the same line, so no line number moves. The person's own
 * file is never changed.
 *
 * THE BOX IS THERE only when the check's "No document title" card is open on the
 * main file, the class is article, report or book (the ones the line was built
 * with), the file has no \title of its own outside comments and exactly one
 * \begin{document} outside comments.
 *
 * A TITLE THAT IS TYPED counts the card as fixed in the copy, the way an
 * automatic fix does. The words are kept in the page's state, for a file of the
 * same name, as alt text is. Nothing is written to storage.
 *
 * ANNOUNCEMENTS. Nothing here speaks. Typing redraws no count; the counts are
 * drawn again when the box loses focus. The error under the box is read through
 * the box's description.
 *
 * Architecture: IIFE with a window global, no import/export. Load it before
 * latex-pdf-ui.js. latex-pdf-tagging-ui.js calls init(context).
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfTitleUI = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfTitleUI]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfTitleUI]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfTitleUI]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfTitleUI]", message, ...args);
  }

  // ── Constants ─────────────────────────────────────────────────────────────
  const CLASSES = Object.freeze(["article", "report", "book"]);
  const CARD_RULE = 39;
  const CARD_TITLE = "No document title";
  const CARD_WORDS = "Title added in a copy.";
  const BUTTON_WORDS = "Type a title";
  const CARD_BUTTON_ID = "latex-pdf-title-card-btn";

  const IDS = Object.freeze({
    BLOCK: "latex-pdf-title-block",
    INPUT: "latex-pdf-title",
    HELP: "latex-pdf-title-help",
    ERROR: "latex-pdf-title-error",
  });

  // The characters LaTeX reads as commands, and what stands for each. \textasciitilde and \textasciicircum
  // are not used: the PDF's title then holds those words (measured, 2.19). A backslash has no safe form.
  const NEEDS_BACKSLASH = /[{}$&#_%]/g;
  const WRITTEN_AS = Object.freeze({ "~": "\\string~", "^": "\\string^" });

  // ── Reading the source (pure) ─────────────────────────────────────────────
  /** Lines and the endings between them: [line, ending, line, ...]. */
  function pieces(text) {
    return String(text).split(/(\r\n|\r|\n)/);
  }

  /** One line with its comment taken off. An escaped % stays, and what is before the % keeps its place. */
  function uncommented(line) {
    return line.replace(/(^|[^\\])((?:\\\\)*)%.*$/, "$1$2");
  }

  /** Where each \begin{document} outside comments is: {piece, column}. */
  function beginnings(parts) {
    const found = [];
    for (let i = 0; i < parts.length; i += 2) {
      const pattern = /\\begin\s*\{document\}/g;
      const own = uncommented(parts[i]);
      let match;
      while ((match = pattern.exec(own)) !== null) found.push({ piece: i, column: match.index });
    }
    return found;
  }

  /** Whether the line can safely be added to this source. */
  function takesTitle(text) {
    const parts = pieces(text);
    const code = parts
      .map(function (part, i) {
        return i % 2 ? part : uncommented(part);
      })
      .join("");
    const found = /\\documentclass(?![A-Za-z@])\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/.exec(code);
    if (!found || CLASSES.indexOf(found[1].trim()) === -1) return false;
    return !/\\title(?![A-Za-z@])/.test(code) && beginnings(parts).length === 1;
  }

  /** What was typed, as one line. */
  function clean(value) {
    return String(value || "")
      .replace(/[\r\n\t]+/g, " ")
      .trim();
  }

  function hasBackslash(value) {
    return String(value || "").indexOf("\\") !== -1;
  }

  /** The words that go in the line, or "" when no line goes in. */
  function usable(value) {
    const words = clean(value);
    return hasBackslash(words) ? "" : words;
  }

  function titleLine(words) {
    const safe = words.replace(NEEDS_BACKSLASH, "\\$&").replace(/[~^]/g, function (c) {
      return WRITTEN_AS[c];
    });
    return "\\title{" + safe + "}";
  }

  /** The source with the title joined to the front of \begin{document}. Unchanged when there is not exactly one. */
  function join(source, words) {
    const parts = pieces(source);
    const at = beginnings(parts);
    if (at.length !== 1 || !words) return String(source);
    const line = parts[at[0].piece];
    parts[at[0].piece] = line.slice(0, at[0].column) + titleLine(words) + line.slice(at[0].column);
    return parts.join("");
  }

  // ── The page's state ──────────────────────────────────────────────────────
  let ctx = null;

  function byId(id) {
    return document.getElementById(id);
  }

  /** The open "No document title" finding on the main file, or null. */
  function finding() {
    const body = ctx && ctx.state.check;
    if (!body) return null;
    return (
      (body.findings || []).filter(function (f) {
        return f.rule === CARD_RULE && f.title === CARD_TITLE && !f.file;
      })[0] || null
    );
  }

  /** Whether the box is there for the file on the page now. */
  function offered() {
    if (!ctx || !ctx.state.tex || ctx.state.beamer) return false;
    return Boolean(finding()) && takesTitle(ctx.state.tex.text);
  }

  function words() {
    return offered() ? usable(ctx.state.title) : "";
  }

  /** The copy to build, with the title when one is typed. `applied` gains an entry, so the copy is the one sent. */
  function apply(copy) {
    const typed = words();
    if (!typed) return copy;
    const source = join(copy.source, typed);
    if (source === copy.source) return copy;
    return Object.assign(copy, { source: source, title: true, applied: copy.applied.concat([{ title: true }]) });
  }

  /** Marks the title finding as done or not, before the counts are taken. */
  function mark(findings) {
    const done = words() !== "";
    const own = finding();
    (findings || []).forEach(function (f) {
      if (f === own) f.titleAdded = done;
    });
  }

  // ── Drawing ───────────────────────────────────────────────────────────────
  function goToBox() {
    const input = byId(IDS.INPUT);
    if (!input) return;
    input.focus();
    input.scrollIntoView({ block: "center" });
  }

  /** A button that moves focus to the box. */
  function button(id) {
    const node = document.createElement("button");
    node.type = "button";
    node.id = id;
    node.className = "latex-pdf-small";
    node.textContent = BUTTON_WORDS;
    node.addEventListener("click", goToBox);
    return node;
  }

  /** Whether the box stands for this finding, so that its button takes the place of "Go to that card". */
  function offeredFor(other) {
    return offered() && other === finding();
  }

  function renderError() {
    const input = byId(IDS.INPUT);
    const error = byId(IDS.ERROR);
    if (!input || !error) return;
    const wrong = hasBackslash(ctx.state.title);
    if (error.hidden !== !wrong) error.hidden = !wrong;
    const described = wrong ? IDS.ERROR + " " + IDS.HELP : IDS.HELP;
    if (input.getAttribute("aria-describedby") !== described) input.setAttribute("aria-describedby", described);
    if (wrong) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }

  /** The card's line and button. Made once for each card drawn, then only shown or hidden. */
  function renderCard(there) {
    const heading = Array.prototype.slice.call(document.querySelectorAll("#latex-pdf-findings .latex-pdf-rule[data-rule='" + CARD_RULE + "'] h3")).filter(function (node) {
      return node.textContent === CARD_TITLE;
    })[0];
    const card = heading ? heading.closest(".latex-pdf-rule") : null;
    if (!card) return;
    let extra = card.querySelector(".latex-pdf-title-card");
    if (!extra) {
      if (!there) return;
      extra = document.createElement("div");
      extra.className = "latex-pdf-title-card";
      const said = document.createElement("p");
      said.className = "latex-pdf-fix-status";
      said.textContent = CARD_WORDS;
      const actions = document.createElement("p");
      actions.className = "latex-pdf-actions";
      actions.appendChild(button(CARD_BUTTON_ID));
      extra.append(said, actions);
      card.insertBefore(extra, card.querySelector("details[id$='-why']"));
    }
    extra.hidden = !there;
    extra.firstChild.hidden = words() === "";
  }

  /** Draws the box and the card from the state now. */
  function render() {
    if (!ctx) return;
    const block = byId(IDS.BLOCK);
    const input = byId(IDS.INPUT);
    if (!block || !input) return;
    const there = offered();
    block.hidden = !there;
    const kept = ctx.state.title || "";
    if (input.value !== kept) input.value = kept;
    renderError();
    renderCard(there);
  }

  // ── Typing ────────────────────────────────────────────────────────────────
  let pointerDown = false;

  /** The counts, step 4's list and whether the PDF is out of date. */
  function redraw() {
    ctx.changed();
    if (window.LatexPdfPicturesUI) window.LatexPdfPicturesUI.renderReadinessOnly();
  }

  // A redraw can move what is under a pointer that is still down (the press that took focus from the box),
  // and the press would then be lost. So it waits until the press is over.
  function redrawWhenFree() {
    if (!pointerDown) {
      redraw();
      return;
    }
    const later = function () {
      document.removeEventListener("pointerup", later, true);
      document.removeEventListener("pointercancel", later, true);
      setTimeout(redraw, 0);
    };
    document.addEventListener("pointerup", later, true);
    document.addEventListener("pointercancel", later, true);
  }

  function init(context) {
    ctx = context;
    const input = byId(IDS.INPUT);
    if (!input) {
      logError("Markup missing: #" + IDS.INPUT);
      return;
    }
    if (input.dataset.titleWired) return;
    input.dataset.titleWired = "true";
    input.addEventListener("input", function () {
      ctx.state.title = input.value;
      renderError();
    });
    input.addEventListener("change", function () {
      ctx.state.title = input.value;
      redrawWhenFree();
    });
    document.addEventListener("pointerdown", function () { pointerDown = true; }, true);
    document.addEventListener("pointerup", function () { pointerDown = false; }, true);
    document.addEventListener("pointercancel", function () { pointerDown = false; }, true);
  }

  logDebug("Title box loaded");

  return {
    takesTitle: takesTitle,
    clean: clean,
    usable: usable,
    titleLine: titleLine,
    join: join,
    init: init,
    apply: apply,
    mark: mark,
    render: render,
    button: button,
    isOffered: offered, // 2.20: the stopped-build box asks, as it has no finding to hand over
    offeredFor: offeredFor,
  };
})();
