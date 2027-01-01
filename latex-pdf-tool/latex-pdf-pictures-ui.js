/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LaTeX PDF tool: the pictures step (roadmaps 2.4b, 2.4d, 2.4f; D-60, D-65)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Step 2 of the page: one card for each picture the check found, the file chooser and drop on each
 * card, Add pictures (files and ZIPs), the matching of files to pictures by name, and the "Describe this
 * picture" box for a picture with no alt text. Moved out of latex-pdf-ui.js unchanged (roadmap 4.12);
 * latex-pdf-ui.js keeps the wiring and the check, build and result.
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

window.LatexPdfPicturesUI = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfPicturesUI]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfPicturesUI]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfPicturesUI]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfPicturesUI]", message, ...args);
  }

  // ── What latex-pdf-ui.js gives this file (init) ─────────────────────────────
  let ctx = null;
  let state = null;
  let IDS = null;
  let PHASE = null;
  let PICTURE_MIME = null;
  let DRAG_OVER_CLASS = null;

  function byId(id) {
    return ctx.byId(id);
  }
  function el(tag, attrs, children) {
    return ctx.el(tag, attrs, children);
  }
  function on(target, type, fn) {
    return ctx.on(target, type, fn);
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
  function show(id, visible) {
    return ctx.show(id, visible);
  }
  function setText(id, text) {
    return ctx.setText(id, text);
  }
  function clear(id) {
    return ctx.clear(id);
  }
  function plural(n, one, many) {
    return ctx.plural(n, one, many);
  }
  function utils() {
    return ctx.utils();
  }
  function bib() {
    return ctx.bib();
  }
  function currentLimits() {
    return ctx.currentLimits();
  }
  function draftContext() {
    return ctx.draftContext();
  }
  function describableLines() {
    return ctx.describableLines();
  }
  function updateLimitsAndBuild() {
    return ctx.updateLimitsAndBuild();
  }
  function iconSpan(name) {
    return ctx.iconSpan(name);
  }

  /** Called once by latex-pdf-ui.js as it loads. */
  function init(context) {
    ctx = context;
    state = context.state;
    IDS = context.IDS;
    PHASE = context.PHASE;
    PICTURE_MIME = context.PICTURE_MIME;
    DRAG_OVER_CLASS = context.DRAG_OVER_CLASS;
    logDebug("Given the page's state and helpers");
  }

  // ── Images (roadmap 2.4b) ─────────────────────────────────────────────────
  function refKey(ref) {
    return (ref.file ? ref.file + ":" : "") + ref.line + ":" + ref.target;
  }

  /** Where a picture is used, in the person's words: "line 6", or "line 6 of sections/method.tex" for one in an added file (B2c). */
  function whereText(ref) {
    return "line " + ref.line + (ref.file ? " of " + ref.file : "");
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
    // 2.11: a picture LaTeX asked for by name (the check could not list it) is sent when the person has added that file.
    (state.lateNeeded || []).forEach(function (late) {
      const upload = addedPicture(late.target);
      if (!upload) return;
      const path = U.latePicturePath(late.target, upload.name);
      byPath[path] = byPath[path] || { refIndex: -1, upload: upload, path: path };
      const at = unusedPool.indexOf(state.pool.indexOf(upload));
      if (at !== -1) unusedPool.splice(at, 1);
    });
    return { items: items, byPath: byPath, ambiguous: ambiguous, wanting: wanting, unusedPool: unusedPool, clashes: clashes };
  }

  /** The added picture whose file name is the one LaTeX asked for (with or without its extension), else null. */
  function addedPicture(target) {
    const wanted = utils().lastPart(String(target || "")).toLowerCase();
    if (!wanted) return null;
    const all = state.pool.concat(
      Object.keys(state.direct).map(function (key) {
        return state.direct[key];
      }),
    );
    return (
      all.filter(function (upload) {
        const name = String(upload.name).toLowerCase();
        return name === wanted || name.replace(/\.[^.]*$/, "") === wanted;
      })[0] || null
    );
  }

  function filesForLimits(assign) {
    const files = Object.keys(assign.byPath).map(function (path) {
      return { path: path, bytes: assign.byPath[path].upload.bytes.length };
    });
    return files.concat(bibFiles(assign).map(function (f) {
      return { path: f.path, bytes: f.bytes.length };
    }));
  }

  /**
   * The other files a build would send besides the pictures matched to the paper: [{ path, bytes }]. The bibliography
   * files (5.4b), the paper's other source files (B2c), then THE ONE MERGE POINT (B2c2): the files of the paper's ZIP
   * whose path nothing above is already sending. A file the person added in a panel wins over the ZIP's copy. The build,
   * the limits and (for the text files) the re-check all read this, so they cannot disagree. `assign` is the matching the
   * caller already has; without it the matching is worked out here.
   */
  function bibFiles(assign) {
    const filesPanel = window.LatexPdfFilesUI;
    const other = filesPanel ? filesPanel.sendFiles() : [];
    const panels = (bib() ? bib().sendFiles() : []).concat(other);
    const project = window.LatexPdfProjectUI;
    if (!project) return panels;
    // 6.18b: a converted (ltx-talk) deck has its other .tex files folded in, and the service refuses one sent beside it, so
    // none goes, from a panel or from the ZIP. Everything else (pictures, .bib, .bbl, other text types) still does.
    const forThisSource = function (files) {
      return project.forDeck(files, state && state.tex ? state.tex.text : "");
    };
    if (!project.hasZip()) return forThisSource(panels);
    const matched = Object.keys((assign || computeAssignments()).byPath);
    const claimed = matched.concat(
      panels.map(function (f) {
        return f.path;
      }),
    );
    // The ZIP's text files go only to a service that can read a paper in several files (its /check carried `loads`).
    return forThisSource(panels.concat(project.remainder(claimed, Boolean(filesPanel && filesPanel.isSupported()))));
  }

  // ── Describe every picture (roadmap 2.4d, D-60) ───────────────────────────
  /** A picture with no alt text and not marked as decoration: the ones a person is asked to describe. */
  function isDescribable(ref) {
    // A picture in an added .tex file is asked for, but its alt text is not offered: this page writes alt text into the main file only (B2c).
    return Boolean(ref) && !ref.hasAlt && !ref.isArtifact && !ref.file;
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
    if (!drafts || !state.tex) return withTagging({ source: original, applied: [], refused: [], altCount: 0, fixes: { applied: [], refused: [] } });
    const alt = drafts.applyConfirmedAlts(original, confirmationList());
    // Roadmap 4.28: the fixes a person switched on, made on top of the alt text, bottom-up. A fix whose
    // line the alt text changed is refused. `applied` is everything the copy holds (so a copy with only
    // fixes is still sent and offered); `refused` stays the alt text this page could not place.
    const fixes = fixesFor(alt.source);
    return withTagging({
      source: fixes.source,
      applied: alt.applied.concat(fixes.applied),
      refused: alt.refused,
      altCount: alt.applied.length,
      fixes: { applied: fixes.applied, refused: fixes.refused },
    });
  }

  /**
   * 2.13: the tagging line goes in LAST, joined to the first line, so the fixes above are made on the person's own lines.
   * `added` says the copy holds it. A converted deck or a file that has the line is left as it is.
   */
  function withTagging(copy) {
    // 2.19: a typed title goes in first, so "Build without tags" (`plain`) has it too.
    if (window.LatexPdfTitleUI) copy = window.LatexPdfTitleUI.apply(copy);
    const tagging = window.LatexPdfTaggingUI;
    if (!tagging || !state.tex || state.beamer) return Object.assign(copy, { added: false });
    const line = tagging.addLine(copy.source, state.lang);
    // `plain` is the copy with no line at all, which is what "Build without tags" sends: many papers stop as soon as
    // there is a \DocumentMetadata line of any kind, tagging=off included (measured, 2.13). A file with its own line
    // goes through sourceWithoutTags, which takes it out for the same reason (2.14).
    return Object.assign(copy, { source: line.source, added: line.added, plain: copy.source });
  }

  /** The fixes switched on in the findings list, applied to a source (the alt-text copy). Nothing switched on: no change. */
  function fixesFor(source) {
    const fixesUi = window.LatexPdfFixesUI;
    const fixes = window.LatexPdfFixes;
    const edits = fixesUi && fixes ? fixesUi.switchedOn() : [];
    return edits.length > 0 ? fixes.applyEdits(source, edits) : { source: source, applied: [], refused: [] };
  }

  /** The source with confirmed alt text and nothing else: what the fixes are applied to. */
  function altOnlySource() {
    const original = state.tex ? state.tex.text : "";
    const drafts = window.LatexPdfDrafts;
    return drafts && state.tex ? drafts.applyConfirmedAlts(original, confirmationList()).source : original;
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
    // 2.17: "Add ... more pictures" is untrue once none is wanted; closing it says nothing.
    if (placed.wanting.length === 0 && window.LatexPdfResultUI) window.LatexPdfResultUI.closeToast("pictures");
    updateStale();
  }

  /**
   * Draws step 4's readiness list again and nothing else (4.18b). The bibliography panel calls this when a
   * file is added, and the check calls it once the bibliography is known: renderImages would rebuild the
   * picture cards, and focus may be in the bibliography panel. Reads the same figures renderImages does.
   */
  function renderReadinessOnly() {
    const placed = computeAssignments();
    const added = state.refs.filter(function (ref, refIndex) {
      return placed.items.some(function (item) {
        return item.refIndex === refIndex;
      });
    }).length;
    renderReadiness(added, altStats());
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
    // 4.18b: the bibliography counts, read from the panel (a .bbl makes the missing count 0).
    const bibState = bib() ? bib().getState() : null;
    const lines = utils().readinessLines({
      convert: state.beamer,
      pictures: state.refs.length,
      added: added,
      noAlt: stats.total - stats.done,
      groups: window.LatexPdfSummaryUI.needsCounts(body).groups, // 2.18: the same counts as "What your file needs"
      bibTotal: bibState ? bibState.entries.length : 0,
      bibMissing: bib() ? bib().missingCount() : 0,
      biber: bib() ? bib().needsBiber() : false,
      filesTotal: window.LatexPdfFilesUI ? window.LatexPdfFilesUI.totalCount() : 0, // B2c: the paper's other files
      filesMissing: window.LatexPdfFilesUI ? window.LatexPdfFilesUI.missingCount() : 0,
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
    const text = copy.applied.length > 0 || copy.added ? copy.source : state.tex ? state.tex.text : "";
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
    } else {
      const now = currentBuildInputs();
      note.hidden = utils().buildSignature(now.text, now.files) === state.builtSig;
    }
    ctx.refreshNeeds(); // 2.12: a picture, an alt text, a fix or a build changes what to do next
  }

  /**
   * What to say when the page cannot place alt text itself. `written` is true when the line shown holds the person's
   * words (2.17), so "Copy this line" is only said over such a line.
   */
  function describeMessageFor(reason, line, written) {
    if (reason === "empty") return "Describe the picture first, then press Use this alt text.";
    const unplaced = "This page could not add that to line " + line + " without a risk of changing your wording or maths. ";
    if (written) return unplaced + "Copy this line into your file yourself.";
    if (reason === "more-than-one-picture") {
      return "Line " + line + " of your file has more than one picture, so this page cannot place the alt text for you. The line is shown as it is now. Add your words to the right picture yourself, as alt={...}.";
    }
    return unplaced + "The line is shown as it is now. Add your words to its picture yourself, as alt={...}.";
  }

  const GRAPHICX_NOTE = "This line needs \\usepackage{graphicx} before \\begin{document}.";

  /** What to show for a line the page could not write into: the line with the person's words, when it can be made. */
  function lineToCopy(reason, lineText, altText) {
    const drafts = window.LatexPdfDrafts;
    const made = reason === "no-picture" ? drafts.oldPictureLine(lineText, altText) : null;
    if (!made) return { written: false, line: lineText, note: "" };
    return { written: true, line: made.line, note: made.needsGraphicx ? GRAPHICX_NOTE : "" };
  }

  function paintDescribeMessage(refIndex) {
    const node = byId("latex-pdf-describe-" + refIndex + "-msg");
    if (!node) return;
    node.replaceChildren();
    const entry = altEntry(refIndex);
    if (!entry.msg) return;
    node.appendChild(el("p", { class: "latex-pdf-describe-msg", text: entry.msg }));
    if (entry.msgLine) node.appendChild(window.LatexPdfUtils.latexBox(entry.msgLine));
    if (entry.msgNote) node.appendChild(el("p", { class: "latex-pdf-help", text: entry.msgNote }));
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
      box.dispatchEvent(new Event("input", { bubbles: true })); // 2.18: the Use button fills with it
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
      const copy = draft.reason === "empty" ? { written: false, line: "", note: "" } : lineToCopy(draft.reason, lineText || "", entry.text);
      entry.msg = describeMessageFor(draft.reason, ref.line, copy.written);
      entry.msgLine = copy.line;
      entry.msgNote = copy.note;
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
    const use = el("button", { type: "button", id: base + "-use", class: "latex-pdf-small", "aria-describedby": headId, text: "Use this alt text" });
    use.addEventListener("click", function () {
      onUseAlt(refIndex);
    });
    actions.appendChild(use);
    // 2.18: filled only while its box holds words not yet used.
    const words = box.querySelector("textarea");
    const paintUse = function () {
      use.classList.toggle("latex-pdf-primary", Boolean(words) && words.value.trim() !== "");
    };
    if (words) words.addEventListener("input", paintUse);
    paintUse();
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
    fs.appendChild(el("legend", { text: "Which file is " + ref.target + " (" + whereText(ref) + ")?" }));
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
      if (needsAltInItsFile(ref)) col.appendChild(el("p", { text: altInItsFileSentence(ref) }));
      return col;
    }
    if (ref.isArtifact) col.appendChild(el("p", { text: "Your file marks this picture as decoration, so it needs no alt text." }));
    else if (ref.hasAlt) col.appendChild(el("p", { text: "Your file already gives this picture alt text." }));
    else if (needsAltInItsFile(ref)) col.appendChild(el("p", { text: altInItsFileSentence(ref) }));
    return col;
  }

  /** A picture in an added .tex with no alt text: this page cannot write it (B2c), so the card says where to. */
  function needsAltInItsFile(ref) {
    return Boolean(ref.file) && !ref.hasAlt && !ref.isArtifact;
  }

  function altInItsFileSentence(ref) {
    return "This picture is in " + ref.file + " and has no alt text. Add it there: this page writes alt text into your main file only.";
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
    head.appendChild(el("h3", { class: "latex-pdf-card-title", id: "latex-pdf-ref-head-" + refIndex }, [ref.target + " ", el("span", { class: "latex-pdf-help", text: whereText(ref) })]));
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
    // 2.11: a picture LaTeX asked for when building needs the Add pictures area, even when the check listed none.
    const late = (state.lateNeeded || []).length > 0;
    if (late) show(IDS.IMAGES_NONE, false);
    show(IDS.IMAGES_TOOLS, state.refs.length > 0 || late);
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
        ul.appendChild(el("li", { text: "Line " + r.line + (r.file ? " of " + r.file : "") + ": " + (r.target || "(no name)") + ". " + unresolvedReason(r.reason) }));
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
    if (missing === 0) return "All the pictures the page found are added.";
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

  return {
    init: init,
    computeAssignments: computeAssignments,
    filesForLimits: filesForLimits,
    bibFiles: bibFiles,
    isDescribable: isDescribable,
    altEntry: altEntry,
    effectiveCopy: effectiveCopy,
    altOnlySource: altOnlySource,
    texLine: texLine,
    revokeDescribeUrls: revokeDescribeUrls,
    currentBuildInputs: currentBuildInputs,
    updateStale: updateStale,
    wireDrop: wireDrop,
    renderImages: renderImages,
    renderReadinessOnly: renderReadinessOnly,
    unresolvedReason: unresolvedReason,
    onBatchChosen: onBatchChosen,
    addPictureFiles: addPictureFiles,
    addedPicture: addedPicture,
  };
})();
