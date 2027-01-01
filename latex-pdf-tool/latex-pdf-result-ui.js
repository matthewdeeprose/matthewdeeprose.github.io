/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LaTeX PDF tool: the stopped-build box and the build's result (roadmap 2.11)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Moved here from latex-pdf-ui.js, which was near the house size limit: the "Your PDF" section
 * (outcome, failed checks, the person's own checks, what is in the PDF, LaTeX's notes) and the body of
 * the box shown when LaTeX stops. The words and the line mapping are pure functions in latex-pdf-utils.js.
 *
 * THE STOPPED-BUILD BOX says the cause once, keeps LaTeX's own words in a closed fold-away, never tells a
 * person to correct a file they did not give the page, offers the card that can stop a build, offers "Type a
 * title" for a stop that wants one, and offers "Build without tags" where the copy can be built that way. A
 * missing picture has its own words.
 *
 * ANNOUNCEMENTS. Nothing here speaks. latex-pdf-ui.js says the one sentence for each event.
 *
 * WHAT IT IS GIVEN. latex-pdf-ui.js calls init(context) once, as it loads.
 *
 * Architecture: IIFE with a window global, no import/export. Load it before latex-pdf-ui.js.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfResultUI = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfResultUI]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfResultUI]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfResultUI]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfResultUI]", message, ...args);
  }

  const NOT_YOURS_TAGGING = "This stopped inside LaTeX's own tagging code, not in your file.";
  const NOT_YOURS_PLAIN = "This stopped inside LaTeX's own code, not in your file.";
  const UNTAGGED_NOTE_ID = "latex-pdf-untagged-note";
  // 2.15: build.mjs's sentence for a stop with no file named, and what the page says in its place.
  const LOG_ABOVE = "See the log lines above.";
  const LOG_BELOW = "See the log lines below.";
  // 2.20: LaTeX's words for \maketitle with no title. The cure is the title box.
  const NO_TITLE_PATTERN = /No \\title given/;
  const STOP_TITLE_BUTTON_ID = "latex-pdf-stop-title-btn";

  let ctx = null;

  function init(context) {
    ctx = context;
  }

  function utils() {
    return window.LatexPdfUtils;
  }

  // ── Small builders ────────────────────────────────────────────────────────
  function dl(rows) {
    const list = ctx.el("dl", { class: "latex-pdf-facts" });
    rows.forEach(function (row) {
      list.appendChild(ctx.el("dt", { text: row[0] }));
      // Values in bold, labels in normal weight (Matthew's standing rule for label and value rows).
      list.appendChild(ctx.el("dd", {}, [ctx.el("strong", { text: row[1] })]));
    });
    return list;
  }

  /** A fold-away. Native details, closed unless asked. */
  function fold(id, label, open, children) {
    const node = ctx.el("details", { id: id, class: "latex-pdf-fold" }, [ctx.el("summary", { text: label })].concat(children));
    if (open) node.open = true;
    return node;
  }

  // ── The result ────────────────────────────────────────────────────────────
  /** Pictures the built PDF holds with no alt text. */
  function missingAltCount(body) {
    const tags = body.tags || {};
    return utils()
      .figureRows(tags.figures || [], (body.images || {}).used || [])
      .filter(function (row) {
        return row.missing;
      }).length;
  }

  /** The words and state of the outcome, for the box and for the announcement. */
  function summaryOf(body) {
    const tags = body.tags || {};
    return utils().outcomeSummary(body.validation || {}, tags, {
      tagging: ctx.state.builtUntagged ? "asked" : ctx.state.builtTagging ? "on" : "off",
      noAlt: missingAltCount(body),
      tagged: ctx.state.builtTagging && !ctx.state.builtUntagged, // 2.13: the words say "with tags"
    });
  }

  /** The outcome box: the icon and the words say what happened, and a failed list sits under it. */
  function renderOutcome(body) {
    const summary = summaryOf(body);
    const box = ctx.clear(ctx.IDS.OUTCOME);
    box.className = "latex-pdf-verdict latex-pdf-verdict-" + summary.key;
    box.appendChild(ctx.iconSpan(summary.icon));
    const paragraphs = [ctx.el("p", { class: "latex-pdf-verdict-lead", text: summary.lead })];
    if (summary.noAlt > 0) {
      const line = ctx.el("p", { class: "latex-pdf-verdict-lead latex-pdf-noalt" }, [utils().noAltSentence(summary.noAlt) + " A screen reader will say nothing useful for " + (summary.noAlt === 1 ? "it" : "them") + "."]);
      paragraphs.push(line);
      if (ctx.state.refs.length > 0) {
        const link = ctx.el("a", { href: "#" + ctx.IDS.IMAGES_HEADING, class: "latex-pdf-goto", text: "Go to step 2" });
        link.addEventListener("click", function (event) {
          event.preventDefault();
          ctx.focusHeading(ctx.IDS.IMAGES_HEADING);
        });
        paragraphs.push(ctx.el("p", {}, [link]));
      }
    }
    paragraphs.push(ctx.el("p", { class: summary.untagged ? "latex-pdf-untagged" : "latex-pdf-verdict-rest", text: summary.rest }));
    box.appendChild(ctx.el("div", {}, paragraphs));
    if (window.IconLibrary && typeof window.IconLibrary.populateIcons === "function") window.IconLibrary.populateIcons(box);
    return summary;
  }

  /**
   * 4.80: which of the person's PDF pictures have a font fault, or could not be looked at. It sits above the failed
   * checks. It does not say the pictures are the only cause, because the paper's own text can have font faults too.
   * Names go in as text. Nothing here speaks.
   */
  function renderPictureFonts(out, found) {
    if (!out) return;
    const notes = utils().pictureFontNotes(found);
    if (!notes.length) return;
    const box = ctx.el("div", { class: "latex-pdf-picture-fonts" });
    notes.forEach(function (note) {
      // One name stays a sentence; two or more are a list, with the advice said once.
      if (note.names.length === 1) {
        box.appendChild(ctx.el("p", {}, [note.before, ctx.el("strong", { text: note.names[0] }), note.after + (note.advice ? " " + note.advice : "")]));
        return;
      }
      box.appendChild(ctx.el("p", { text: note.before }));
      const ul = ctx.el("ul", { class: "latex-pdf-picture-names" });
      note.names.forEach(function (name) {
        ul.appendChild(ctx.el("li", {}, [ctx.iconSpan("image"), ctx.el("strong", { text: name })]));
      });
      box.appendChild(ul);
      if (note.advice) box.appendChild(ctx.el("p", { text: note.advice }));
    });
    out.appendChild(box);
  }

  /** The standard's own sentences for some failed checks, as a list. */
  function standardList(rules) {
    const ul = ctx.el("ul", { class: "latex-pdf-failed-rules" });
    rules.forEach(function (r) {
      ul.appendChild(ctx.el("li", { text: "Clause " + r.clause + ", test " + r.test + " (" + r.specification + "): " + r.description + " Found " + r.count + " time" + (r.count === 1 ? "" : "s") + "." }));
    });
    return ul;
  }

  /** The standard's sentences, closed. `which` is "it failed", or "above" when some failed checks are not in it. */
  function standardFold(rules, which) {
    const n = rules.length;
    const label = "The " + n + (n === 1 ? " check " : " checks ") + which + ", in the standard's own words";
    return fold("latex-pdf-failed-fold", label, false, [standardList(rules)]);
  }

  /**
   * The failed checks. A PDF with none of the tags has one cause, so they are folded away. In a tagged PDF a check
   * with an open card is said first in the page's words, with a button to the card (2.17); the others stay open.
   */
  function renderFailedRules(out, v, untagged) {
    if (!out || !(v.failedRules || []).length) return;
    if (untagged) {
      out.appendChild(standardFold(v.failedRules, "it failed"));
      return;
    }
    const open = ctx.state.check ? openFindings() : [];
    const carded = [];
    const others = [];
    v.failedRules.forEach(function (rule) {
      const found = utils().failedCheckCard(rule, open);
      const card = found ? cardFor(found.finding, false) : null;
      if (!card) {
        others.push(rule);
        return;
      }
      carded.push(rule);
      out.appendChild(ctx.el("p", { class: "latex-pdf-failed-card" }, [ctx.el("strong", { text: found.lead }), " " + found.rest]));
      // 2.19: where step 4 has a box for this, the button goes to the box instead of the card.
      const box = window.LatexPdfTitleUI && window.LatexPdfTitleUI.offeredFor(found.finding) ? window.LatexPdfTitleUI : null;
      const id = "latex-pdf-failed-goto-btn-" + carded.length;
      out.appendChild(ctx.el("p", { class: "latex-pdf-actions" }, [box ? box.button(id) : cardButton(card, id)]));
    });
    if (carded.length) out.appendChild(standardFold(carded, others.length ? "above" : "it failed"));
    if (others.length) out.appendChild(standardList(others));
    return carded.length > 0 && others.length === 0; // 2.18: every failed check is said in the page's words
  }

  /** "Check these yourself": the two lists only a person can judge, and any alt text this page could not place. */
  function renderChecks(out, body) {
    const tags = body.tags || {};
    out.appendChild(ctx.el("h3", { text: "Check these yourself" }));

    if (tags.tagged === false) {
      out.appendChild(ctx.el("p", { text: "Headings and pictures cannot be listed from a PDF with no tags." }));
    } else {
      out.appendChild(ctx.el("h4", { text: "Headings, as a screen reader will list them" }));
      const headings = tags.headings || [];
      if (headings.length === 0) out.appendChild(ctx.el("p", { text: "The PDF has no headings." }));
      else {
        const ol = ctx.el("ol", { class: "latex-pdf-outline" });
        headings.forEach(function (h) {
          ol.appendChild(ctx.el("li", { class: "latex-pdf-outline-" + h.level, text: "Level " + h.level + ": " + h.text }));
        });
        out.appendChild(ol);
        if (tags.headingJumps) out.appendChild(ctx.el("p", { text: ctx.plural(tags.headingJumps, "place skips", "places skip") + " a heading level." }));
      }

      out.appendChild(ctx.el("h4", { text: "Pictures and their alt text" }));
      const rows = utils().figureRows(tags.figures || [], (body.images || {}).used || []);
      if (rows.length === 0) out.appendChild(ctx.el("p", { text: "The PDF has no pictures." }));
      else {
        const ol = ctx.el("ol", { class: "latex-pdf-figures" });
        rows.forEach(function (row) {
          const li = ctx.el("li", { class: row.missing ? "latex-pdf-figure-missing" : "latex-pdf-figure" });
          if (row.missing) {
            li.appendChild(ctx.el("strong", { text: "No alt text." }));
            if (row.where) li.appendChild(document.createTextNode(" " + row.where));
          } else {
            li.appendChild(document.createTextNode(row.alt));
          }
          ol.appendChild(li);
        });
        out.appendChild(ol);
      }
    }

    // Alt text this page could not place in its copy: the PDF was built without it (D-60).
    const refused = (ctx.state.builtCopy && ctx.state.builtCopy.refused) || [];
    if (refused.length) {
      out.appendChild(ctx.el("h4", { text: "Alt text to add to your file yourself" }));
      refused.forEach(function (item) {
        // 2.17: "copy this line" is only said over a line that holds the person's words.
        const made = item.lineText && window.LatexPdfDrafts ? window.LatexPdfDrafts.oldPictureLine(item.lineText, item.alt) : null;
        const todo = made ? "copy this line into your file yourself." : "add this alt text to your file yourself. The line is shown as it is now.";
        out.appendChild(ctx.el("p", { text: "Line " + item.line + ": " + todo + " The PDF was built without this alt text. Your alt text: " + item.alt }));
        if (made) out.appendChild(utils().latexBox(made.line));
        else if (item.lineText) out.appendChild(utils().latexBox(item.lineText));
        if (made && made.needsGraphicx) out.appendChild(ctx.el("p", { class: "latex-pdf-help", text: "This line needs \\usepackage{graphicx} before \\begin{document}." }));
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

    // The path each picture was sent under is shown only here (the card no longer carries it). A picture the page sent
    // because LaTeX asked for it (2.11) is not "unused": LaTeX read it, though the service's list does not know that.
    const im = body.images || {};
    const late = ctx.latePaths();
    const unused = (im.unused || []).filter(function (p) {
      return late.indexOf(p) === -1;
    });
    if ((im.used || []).length || unused.length || late.length || (im.unresolved || []).length) {
      children.push(ctx.el("h4", { text: "Pictures" }));
      const ul = ctx.el("ul");
      (im.used || []).forEach(function (u) {
        ul.appendChild(ctx.el("li", { text: "Used: " + u.target + " (line " + u.line + "), sent as " + u.path }));
      });
      late.forEach(function (p) {
        ul.appendChild(ctx.el("li", { text: "Sent because LaTeX asked for it: " + p }));
      });
      unused.forEach(function (p) {
        ul.appendChild(ctx.el("li", { text: "Sent but not used by your file: " + p }));
      });
      (im.unresolved || []).forEach(function (r) {
        ul.appendChild(ctx.el("li", { text: "Could not check: " + r.target + " (line " + r.line + "). " + ctx.unresolvedReason(r.reason) }));
      });
      children.push(ul);
    }
    out.appendChild(fold("latex-pdf-contents", "What is in the PDF", false, children));
  }

  /** "Notes from LaTeX", in plain words (UX-PLAN.md § 3). Left out when LaTeX said nothing. */
  function renderNotes(out, body, explained) {
    const notes = utils().latexNotes(body.warnings, (body.validation || {}).status, explained);
    if (notes.none) return;
    const children = [];
    notes.lookAt.forEach(function (group) {
      children.push(ctx.el("p", { text: group.lead }));
      const ul = ctx.el("ul", { class: "latex-pdf-note-lines" });
      group.lines.forEach(function (line) {
        ul.appendChild(ctx.el("li", { text: line }));
      });
      children.push(ul);
    });
    if (notes.packages) {
      children.push(ctx.el("p", { text: notes.packages.lead }));
      const ul = ctx.el("ul", { class: "latex-pdf-note-lines" });
      if (notes.packages.partly.length) ul.appendChild(ctx.el("li", { text: "partly tested: " + notes.packages.partly.join(", ") }));
      if (notes.packages.unrated.length) ul.appendChild(ctx.el("li", { text: "not yet rated: " + notes.packages.unrated.join(", ") }));
      notes.packages.other.forEach(function (line) {
        ul.appendChild(ctx.el("li", { text: line }));
      });
      children.push(ul);
    }
    out.appendChild(fold("latex-pdf-notes", notes.label, notes.open, children));
  }

  /** Fills "Your PDF". The caller decodes the PDF first and announces afterwards. */
  function renderResult(body) {
    const U = utils();
    const out = ctx.clear(ctx.IDS.RESULT_BODY);
    ctx.show(ctx.IDS.RESULT, true);
    ctx.renderAltCopy();
    const v = body.validation || {};

    // The outcome and the downloads come first; the failed checks sit straight under the outcome box.
    const summary = renderOutcome(body);
    const failed = ctx.clear(ctx.IDS.FAILED);
    renderPictureFonts(failed, body.pictureFonts);
    const explained = renderFailedRules(failed, v, summary.untagged) === true;
    const bib = ctx.bib();
    if (bib) bib.renderResult(body); // what BibTeX did: a failed step is still a built PDF that passed (5.4a, Finding 3)
    renderChecks(out, body);
    renderContents(out, body);
    renderNotes(out, body, explained);

    const pdf = body.pdf || {};
    const label = ctx.byId(ctx.IDS.DOWNLOAD_LABEL);
    if (label) label.textContent = "Download " + U.downloadName(ctx.state.tex.name) + " (" + U.formatBytes(pdf.bytes || 0) + ")";
    // The projector PDF would be built with tags, so it is not offered beside a PDF built without them.
    if (ctx.state.builtUntagged) ctx.show(ctx.IDS.PROJECTOR, false);
    else ctx.renderProjectorOffer(body);
    ctx.updateStale();
  }

  // ── The stopped build ─────────────────────────────────────────────────────
  /** The line of a person's file (the main one, or an added one). "" when not known. */
  function personLineText(file, line) {
    if (!line) return "";
    if (file) return (ctx.files() && ctx.files().lineOf(file, line)) || "";
    return ctx.texLine(line) || "";
  }

  /**
   * What the stop is, in the person's own terms.
   *
   * @param {object} err - the service's `latex-error`
   * @param {string} sentText - the copy that was built
   * @returns {{count:boolean, persons:boolean, file:string, line:number|null, added:boolean, picture:string|null}}
   *   file is "" for the main file, else an added file's path. line is the person's line.
   */
  function describeStop(err, sentText) {
    const U = utils();
    const sent = ctx.sentPaths();
    const count = U.isCountStop(err.latexMessage);
    const persons = U.isPersonsFile(err.file, sent);
    let file = "";
    if (persons && err.file && err.file !== "your file") {
      file = sent.filter(function (p) {
        return U.lastPart(p) === err.file;
      })[0];
    }
    let line = null;
    let added = false;
    if (persons && err.line && !file) {
      const at = U.mapCopyLine(ctx.state.tex.text, sentText, err.line);
      if (at && at.line) line = at.line;
      else if (at && at.added) added = true;
    } else if (persons && err.line) line = err.line;
    return { count: count, persons: persons, file: file, line: line, added: added, picture: U.missingPictureFile(err.latexMessage) };
  }

  /** The file's name in the person's words: theirs for the main one, the path for an added one. */
  function nameOf(stop) {
    return stop.file || ctx.state.tex.name;
  }

  function whereWords(stop) {
    return stop.line ? "line " + stop.line + " of " + nameOf(stop) : "";
  }

  /** The box's first line. */
  function stopSentence(err, sentText) {
    const stop = describeStop(err, sentText);
    if (stop.picture) return "The build needs one more picture: " + stop.picture + (stop.line ? ", " + whereWords(stop) : "") + ".";
    if (stop.count) return "LaTeX could not finish your file.";
    if (!stop.persons) return ctx.state.sentTagged ? NOT_YOURS_TAGGING : NOT_YOURS_PLAIN;
    if (stop.added) return "LaTeX stopped at a line the page added to the copy it builds from.";
    if (stop.line) return "LaTeX stopped at " + whereWords(stop) + ".";
    return "LaTeX stopped in " + nameOf(stop) + ".";
  }

  /** The error toast: the same words, except where the box's first line starts with "This". */
  function toastSentence(err, sentText) {
    const words = stopSentence(err, sentText);
    if (words === NOT_YOURS_TAGGING) return "The build stopped inside LaTeX's own tagging code, not in your file.";
    if (words === NOT_YOURS_PLAIN) return "The build stopped inside LaTeX's own code, not in your file.";
    return words;
  }

  /** The check's findings that can still be offered: not fixed in the copy, not on a picture's card, on a line still there. */
  function openFindings() {
    const applied = ctx.appliedFixKeys();
    return (ctx.state.check.findings || []).filter(function (f) {
      if (f.edit && window.LatexPdfFixes && applied.indexOf(window.LatexPdfFixes.editKey(f.edit)) !== -1) return false;
      if (f.titleAdded) return false; // 2.19: the typed title is in the copy
      if (f.line && !f.file && ctx.texLine(f.line) === undefined) return false;
      return !(f.rule === 12 && !f.file && ctx.describableLines().indexOf(f.line) !== -1);
    });
  }

  /** The card that says a finding (the rule card, or the file card), or null when none is drawn. */
  function cardFor(finding, matched) {
    const need = utils().cardNeedFor(finding, ctx.state.check, ctx.state.beamer);
    const heading = need ? ctx.fileCardHeading(need) : cardHeading(finding);
    if (!heading) return null;
    return { title: heading.textContent, heading: heading, matched: matched, line: finding.line, file: finding.file || "" };
  }

  /** The names of the card to offer for a stop, and how to reach it. */
  function stopCard(stop, err) {
    if (!ctx.state.check) return null;
    const picked = utils().pickStopCard(openFindings(), { line: stop.line, file: stop.file, context: err.context }, function (f) {
      return personLineText(f.file || "", f.line);
    });
    return picked ? cardFor(picked.finding, picked.matched) : null;
  }

  /** The card the last stopped build offered, worked out again from what is on the page now (2.17). */
  function lastStopCard() {
    const last = ctx.state.lastStop;
    if (!last || !ctx.state.tex) return null;
    return stopCard(describeStop(last.err, last.sentText), last.err);
  }

  /** Opens whatever hides a card, and moves focus and the view to its heading. */
  function goToCard(card) {
    // A card's heading is not a tab stop; it takes focus only when a button or link sends it there.
    if (!card.heading.hasAttribute("tabindex")) card.heading.setAttribute("tabindex", "-1");
    // 2.12: the card may sit in the closed Suggestions fold, or its line may be one of the hidden ones.
    if (window.LatexPdfSummaryUI) window.LatexPdfSummaryUI.reveal(card.heading, card.line, card.file);
    card.heading.focus();
    card.heading.scrollIntoView({ block: "start" });
  }

  function cardButton(card, id) {
    const go = ctx.el("button", { type: "button", id: id, class: "latex-pdf-small", text: "Go to that card" });
    go.addEventListener("click", function () {
      goToCard(card);
    });
    return go;
  }

  /** 2.13: one rule can give two cards, so the card is the one holding this finding's line, not the first of its rule. */
  function cardHeading(finding) {
    const line = String(finding.line);
    const file = finding.file || "";
    const cards = Array.prototype.slice.call(document.querySelectorAll("#latex-pdf-findings .latex-pdf-rule[data-rule='" + Number(finding.rule) + "']"));
    const holds = cards.filter(function (card) {
      return Array.prototype.some.call(card.querySelectorAll(".latex-pdf-finding"), function (item) {
        return item.getAttribute("data-line") === line && item.getAttribute("data-file") === file && card.querySelector("h3").textContent === finding.title;
      });
    })[0];
    return holds ? holds.querySelector("h3") : null;
  }

  /** The box for a picture LaTeX did not find: name it, and send it if the person has already added it. */
  function renderMissingPicture(box, err, sentText) {
    const stop = describeStop(err, sentText);
    const found = ctx.addedPicture(stop.picture);
    box.appendChild(ctx.el("p", { text: stopSentence(err, sentText) }));
    if (found) {
      box.appendChild(ctx.el("p", { text: "You have already added " + found + "." }));
      const again = ctx.el("button", { type: "button", id: "latex-pdf-again-btn", class: "latex-pdf-primary", text: "Build again with it" });
      again.addEventListener("click", function () {
        ctx.buildAgain();
      });
      box.appendChild(ctx.el("p", { class: "latex-pdf-actions" }, [again]));
    } else {
      box.appendChild(ctx.el("p", { text: "Add it under Add pictures, then press " + ctx.buildName() + "." }));
    }
    renderLatexSaid(box, err, stop, sentText);
  }

  /** LaTeX's own words, closed. A count stop's line and excerpt are only where LaTeX noticed, so they are left out. */
  function renderLatexSaid(box, err, stop) {
    const children = [ctx.el("p", { text: err.latexMessage || "No message." })];
    if (!stop.count && err.context && err.context.length) {
      children.push(ctx.el("h4", { text: "What LaTeX was reading" }));
      children.push(utils().latexBox(Array.isArray(err.context) ? err.context.join("\n") : err.context));
    }
    box.appendChild(fold("latex-pdf-latex-said", "What LaTeX said", false, children));
  }

  /**
   * The body of the stopped-build box.
   *
   * @param {Element} box - the box to fill
   * @param {object} err - the service's `latex-error`
   * @param {string} sentText - the copy that was built
   */
  function renderLatexError(box, err, sentText) {
    const U = utils();
    ctx.state.lastStop = { err: err, sentText: sentText }; // 2.17: the "Next" line after "Build without tags" reads this
    const stop = describeStop(err, sentText);
    if (stop.picture) {
      renderMissingPicture(box, err, sentText);
      return;
    }

    box.appendChild(ctx.el("p", { text: stopSentence(err, sentText) }));

    // The service's cause usually repeats LaTeX's sentence, and its fix names the copy's file and line.
    const rows = [];
    if (err.cause && err.cause !== err.latexMessage) rows.push(["Why", err.cause]);
    let fix = err.fix || "";
    if (stop.count) fix = U.mapCountSentence(fix, ctx.state.tex.text, sentText);
    else if (/^Correct .* at line /.test(fix)) fix = stop.persons && stop.line ? "Correct line " + stop.line + " of " + nameOf(stop) + " and build again." : "";
    else if (!stop.persons) fix = U.withoutNotYours(fix); // 2.14: the box's first line has said it (the toast keeps it)
    // 2.15: the service's sentence is written for the command line, where the log is above; here LaTeX's words are below.
    fix = fix.replace(LOG_ABOVE, LOG_BELOW);
    if (fix) rows.push(["What to try", fix]);
    if (rows.length) box.appendChild(dl(rows));

    if (stop.persons && stop.line && !stop.count) {
      const text = personLineText(stop.file, stop.line);
      if (text) {
        box.appendChild(ctx.el("h4", { text: "Line " + stop.line + " of " + nameOf(stop) }));
        box.appendChild(U.latexBox(text));
      }
    }

    const card = stopCard(stop, err);
    if (card) {
      box.appendChild(ctx.el("p", { class: "latex-pdf-stop-card" }, [card.matched ? "The check warned about this: " : "The check found something that can stop a build: ", ctx.el("strong", { text: card.title }), "."]));
      box.appendChild(ctx.el("p", { class: "latex-pdf-actions" }, [cardButton(card, "latex-pdf-goto-card-btn")]));
    }

    // 2.20: where step 4 has a title box for this file, a stop for want of a title offers it.
    const title = window.LatexPdfTitleUI;
    const noTitle = [err.latexMessage, err.cause].some(function (words) {
      return NO_TITLE_PATTERN.test(words || "");
    });
    if (noTitle && title && title.isOffered()) {
      box.appendChild(ctx.el("p", { class: "latex-pdf-actions" }, [title.button(STOP_TITLE_BUTTON_ID)]));
    }

    // Only where tagging is on, and so switching it off changes what is built (measured, research/2-11-build-results).
    if (U.sourceWithoutTags(sentText) !== null) {
      const note = ctx.el("p", { id: UNTAGGED_NOTE_ID, class: "latex-pdf-help", text: "You get a PDF to look at. It will not be accessible." });
      const untagged = ctx.el("button", { type: "button", id: "latex-pdf-untagged-btn", "aria-describedby": UNTAGGED_NOTE_ID, text: "Build without tags" });
      untagged.addEventListener("click", function () {
        ctx.buildWithoutTags();
      });
      box.appendChild(note); // 2.17: the caution is read before the button, and stays its description
      box.appendChild(ctx.el("p", { class: "latex-pdf-actions" }, [untagged]));
    }

    renderLatexSaid(box, err, stop);
  }

  // ── Messages that close when they stop being true (2.17) ──────────────────
  // A warning or error toast has no time limit, so its id is kept and it is closed, silently, when it is out of date.
  const heldToasts = {};

  /** A press inside the toast system's duplicate window gives no id, so the one still on screen is kept. */
  function holdToast(key, id) {
    heldToasts[key] = id || heldToasts[key] || null;
  }

  function closeToast(key) {
    if (!heldToasts[key]) return;
    if (typeof window.dismissNotification === "function") window.dismissNotification(heldToasts[key]);
    heldToasts[key] = null;
  }

  logDebug("Result UI loaded");

  return {
    init: init,
    holdToast: holdToast,
    closeToast: closeToast,
    lastStopCard: lastStopCard,
    goToCard: goToCard,
    dl: dl,
    fold: fold,
    renderResult: renderResult,
    summaryOf: summaryOf,
    stopSentence: stopSentence,
    toastSentence: toastSentence,
    describeStop: describeStop,
    renderLatexError: renderLatexError,
  };
})();
