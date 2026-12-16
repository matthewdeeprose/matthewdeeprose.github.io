/**
 * ═══════════════════════════════════════════════════════════════
 * IMAGE DESCRIBER — ACCESSIBILITY CHECKS PANEL (OA-14)
 * ═══════════════════════════════════════════════════════════════
 *
 * Shows what OfficeFiles.checks(pkg) found in a Word or PowerPoint file,
 * and offers the one fix the page can make for the person on save: removing
 * the heading style from empty headings (W06, Word only).
 *
 * The panel reads no Image Describer state and calls no controller method.
 * The controller calls it and owns the save; everything the panel needs is
 * passed in. That is the route-B seam: a separate "Office accessibility"
 * entry on the mode list can open this same panel, never a copy.
 *
 *   ImageDescriberChecksPanel.render(root, pkg, { kind, onFixChange })
 *       -> Promise<{ problems, passed, fixOffered, couldNotRun }>
 *   ImageDescriberChecksPanel.fixWanted(root)   true when the tick box is shown and ticked
 *   ImageDescriberChecksPanel.fixCount(root)    the empty headings the tick box covers, 0 when not wanted
 *   ImageDescriberChecksPanel.clear(root)
 *
 * Nothing here speaks. The section is plain text reachable by heading, and
 * "Checking the file…" is not a live region.
 *
 * IIFE, window global, no ES module.
 *
 * VERSION: 1.0.0
 * DATE: 15 December 2026
 * PHASE: OA-14
 * ═══════════════════════════════════════════════════════════════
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
      console.error(`[IDChecksPanel] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[IDChecksPanel] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[IDChecksPanel] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[IDChecksPanel] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const KIND = Object.freeze({ DOCX: "docx", PPTX: "pptx" });

  /** The empty-heading check: the only one the page can fix, and only in a Word file. */
  const EMPTY_HEADING_ID = "W06";

  /** These describe the whole file, so no "Where" line is shown for them. */
  const WHOLE_FILE_IDS = Object.freeze(["W01", "P01", "W02", "P02", "W04"]);

  /** One sentence per check id (OA-14 brief). W06 has none: it has the tick box. */
  const HOW_TO_FIX = Object.freeze({
    W01: "In Word, choose File, then Info, and type a title in the Title box under Properties.",
    P01: "In PowerPoint, choose File, then Info, and type a title in the Title box under Properties.",
    W02: "In Word, choose Review, then Language, then Set Proofing Language, pick the language and choose Set As Default.",
    P02: "In PowerPoint, select the text, then choose Review, then Language, then Set Proofing Language, and pick the language.",
    W04: "Use Word's heading styles (Home tab, Styles: Heading 1, Heading 2) for the titles of the sections.",
    W05: "Change each heading listed so it is one level below the heading before it (Home tab, Styles).",
    W09: "Click in the table's first row, then on the Table Layout tab choose Repeat Header Rows.",
    P10: "Click in the table, then on the Table Design tab tick Header Row.",
    P03: "Give each slide listed a title. If the slide's layout has no title box, choose Home, then Layout, and pick one that has.",
    P04: "Make each slide title different, for example by adding \"(continued)\" to a repeated one.",
  });

  const SCOPE = Object.freeze({
    [KIND.DOCX]: "These checks cover the title, language, headings and tables. Word's own Check Accessibility finds more.",
    [KIND.PPTX]: "These checks cover the title, language, slide titles and tables. PowerPoint's own Check Accessibility finds more.",
  });

  const WORDS = Object.freeze({
    HEADING: "Accessibility checks",
    RUNNING: "Checking the file…",
    COULD_NOT_RUN: "The checks could not run on this file.",
    NO_PROBLEMS: "No problems found by these checks.",
    FIX_LABEL: "Fix when I save: remove the heading style from these empty headings",
    WHERE: "Where: ",
    HOW: "How to fix: ",
  });

  const CLASS = Object.freeze({
    HEADING: "imgdesc-checks-heading",
    SUMMARY: "imgdesc-checks-summary",
    PROBLEM: "imgdesc-checks-problem",
    FIX: "imgdesc-checks-fix",
    PASSED: "imgdesc-checks-passed",
  });

  /** One state record per root element: the render it belongs to, and what the tick box covers. */
  const states = new WeakMap();

  // ============================================================================
  // HELPERS
  // ============================================================================

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  function make(tag, text, className) {
    const el = document.createElement(tag);
    if (text !== undefined && text !== null) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  function stateFor(root) {
    let state = states.get(root);
    if (!state) {
      state = { seq: 0, box: null, count: 0 };
      states.set(root, state);
    }
    return state;
  }

  function empty(root) {
    while (root.firstChild) root.removeChild(root.firstChild);
  }

  function fixesAvailable(kind) {
    const OF = window.OfficeFiles;
    return kind === KIND.DOCX && !!(OF && OF.fixes && typeof OF.fixes.emptyHeadings === "function");
  }

  // ============================================================================
  // BUILDING THE SECTION
  // ============================================================================

  function buildProblem(root, state, problem, kind, onFixChange) {
    const block = make("div", null, CLASS.PROBLEM);
    block.setAttribute("data-rule", problem.ruleId);
    block.appendChild(make("h3", problem.title));
    block.appendChild(make("p", problem.found));

    const where = Array.isArray(problem.where) ? problem.where : [];
    if (where.length && !WHOLE_FILE_IDS.includes(problem.ruleId)) {
      block.appendChild(make("p", WORDS.WHERE + where.join(", ")));
    }

    if (problem.ruleId === EMPTY_HEADING_ID) {
      if (!fixesAvailable(kind)) return { block, fixOffered: false };
      const row = make("p", null, CLASS.FIX);
      const box = document.createElement("input");
      box.type = "checkbox";
      box.id = `${root.id || "imgdesc-checks"}-fix-empty-headings`;
      box.checked = true;
      const label = make("label", WORDS.FIX_LABEL);
      label.htmlFor = box.id;
      row.appendChild(box);
      row.appendChild(label);
      block.appendChild(row);
      state.box = box;
      state.count = problem.count;
      box.addEventListener("change", () => {
        if (typeof onFixChange === "function") onFixChange(box.checked);
      });
      return { block, fixOffered: true };
    }

    const how = HOW_TO_FIX[problem.ruleId];
    if (how) block.appendChild(make("p", WORDS.HOW + how));
    return { block, fixOffered: false };
  }

  function buildPassed(passedTitles) {
    const details = make("details", null, CLASS.PASSED);
    details.appendChild(make("summary", `Passed (${passedTitles.length})`));
    const list = document.createElement("ul");
    passedTitles.forEach((title) => list.appendChild(make("li", title)));
    details.appendChild(list);
    return details;
  }

  /** The check list for this kind of file, or null when the module does not publish it. */
  function checksOfKind(kind) {
    const OF = window.OfficeFiles;
    if (!OF || !Array.isArray(OF.CHECKS)) return null;
    return OF.CHECKS.filter((c) => c.format === kind);
  }

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  /**
   * Runs the checks and fills `root`. Everything inside `root` is replaced, the heading included.
   * @param {HTMLElement} root the section to fill
   * @param {object} pkg a package returned by OfficeFiles.open
   * @param {{ kind: string, onFixChange?: function(boolean) }} options
   * @returns {Promise<{ problems: string[], passed: string[], fixOffered: boolean, couldNotRun: boolean }>} what was shown
   */
  async function render(root, pkg, options) {
    const opts = options || {};
    const kind = opts.kind;
    const state = stateFor(root);
    const seq = ++state.seq;
    state.box = null;
    state.count = 0;

    const shown = { problems: [], passed: [], fixOffered: false, couldNotRun: false };
    const headingId = `${root.id || "imgdesc-checks"}-heading`;

    empty(root);
    root.hidden = false;
    const heading = make("h2", WORDS.HEADING, CLASS.HEADING);
    heading.id = headingId;
    root.appendChild(heading);
    root.appendChild(make("p", WORDS.RUNNING));

    const dropRunning = () => {
      while (root.children.length > 1) root.removeChild(root.lastChild);
    };

    let result;
    try {
      const OF = window.OfficeFiles;
      if (!OF || typeof OF.checks !== "function") throw new Error("OfficeFiles.checks is not loaded");
      result = await OF.checks(pkg);
      if (!result || !Array.isArray(result.problems)) throw new Error("the checks returned no list of problems");
    } catch (e) {
      if (state.seq !== seq) return shown;
      logWarn("The checks could not run:", e && e.message);
      dropRunning();
      root.appendChild(make("p", WORDS.COULD_NOT_RUN));
      shown.couldNotRun = true;
      return shown;
    }
    // A clear, or a newer render, has happened while the checks ran: this answer belongs to a file no longer shown.
    if (state.seq !== seq) return shown;

    try {
      dropRunning();
      const problems = result.problems;
      const summary = problems.length
        ? `${plural(problems.length, "problem", "problems")} found by these checks.`
        : WORDS.NO_PROBLEMS;
      root.appendChild(make("p", summary, CLASS.SUMMARY));
      root.appendChild(make("p", SCOPE[kind] || SCOPE[KIND.DOCX]));

      for (const problem of problems) {
        const built = buildProblem(root, state, problem, kind, opts.onFixChange);
        root.appendChild(built.block);
        shown.problems.push(problem.ruleId);
        if (built.fixOffered) shown.fixOffered = true;
      }

      const raised = new Set(problems.map((p) => p.ruleId));
      const ofKind = checksOfKind(kind);
      if (ofKind) {
        const passed = ofKind.filter((c) => !raised.has(c.id));
        shown.passed = passed.map((c) => c.id);
        root.appendChild(buildPassed(passed.map((c) => c.title)));
      }
      logInfo("Checks shown:", shown);
    } catch (e) {
      logWarn("The checks could not be shown:", e && e.message);
      state.box = null;
      state.count = 0;
      empty(root);
      root.appendChild(make("h2", WORDS.HEADING, CLASS.HEADING));
      root.appendChild(make("p", WORDS.COULD_NOT_RUN));
      return { problems: [], passed: [], fixOffered: false, couldNotRun: true };
    }
    return shown;
  }

  /** True when the tick box is shown and ticked. */
  function fixWanted(root) {
    const state = states.get(root);
    return !!(state && state.box && state.box.isConnected && state.box.checked);
  }

  /** How many empty headings the ticked box covers; 0 when it is not shown or not ticked. */
  function fixCount(root) {
    return fixWanted(root) ? states.get(root).count : 0;
  }

  /** Empties and hides the section, and drops any render still waiting on its checks. */
  function clear(root) {
    if (!root) return;
    const state = stateFor(root);
    state.seq += 1;
    state.box = null;
    state.count = 0;
    empty(root);
    root.hidden = true;
  }

  if (window.ImageDescriberChecksPanel) {
    logWarn("ImageDescriberChecksPanel is already published; keeping the first one");
  } else {
    window.ImageDescriberChecksPanel = Object.freeze({ render, fixWanted, fixCount, clear });
    logDebug("Checks panel loaded");
  }
})();
