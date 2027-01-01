/**
 * @file smiles-viewer-controller.js
 * @description The SMILES viewer's own code (Phase 17, parcel V5a). Reads a pasted SMILES code, checks it
 * with SmilesViewerFacts, and draws it with a second instance of the shared chemistry panel
 * (window.MathPixChemistryPanel, idPrefix "viewer-"). It writes no drawing, preset, save or copy code of
 * its own: the panel does all of that.
 *
 * Classic IIFE with a window global, like smiles-viewer-facts.js and mathpix-chemistry-panel.js, so the
 * tool needs one <script> tag and no import graph. The one module it needs, mathpix-config.js, is loaded
 * with a dynamic import() in init().
 *
 * Loaded by no page yet (the lab only). Needs, loaded before it: the chemistry engine files,
 * mathpix-chemistry-panel.js, smiles-viewer-facts.js, and the markup in smiles-viewer-fragment.html.
 *
 * @module SmilesViewer
 */
(function () {
  "use strict";

  // Logging configuration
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[SmilesViewer]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[SmilesViewer]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[SmilesViewer]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[SmilesViewer]", message, ...args);
  }

  /**
   * Every sentence this controller writes or speaks. DRAFTS: the owner rules the wording after he has seen
   * it, so a ruling is a one-line change here. The labels, button names and help text that sit in
   * smiles-viewer-fragment.html are not in this object (HTML first); the viewer's table in the V5a report
   * lists both.
   */
  const WORDS = Object.freeze({
    TOOL_NAME: "SMILES (Alpha)",
    EMPTY: "Type or paste a SMILES code first.",
    INVALID: "That is not a valid SMILES code. Check the brackets and ring numbers, then press Draw.",
    UNAVAILABLE: "The drawing engine could not be loaded. Please try again in a moment.",
    NO_DESCRIPTION: "This molecule is drawn, but no written description is available for it yet.",
    DRAWN: "Drawn.",
    REPORT_COPIED: "Report copied to the clipboard.",
    REPORT_FAILED: "The report could not be copied. Please try again.",
    REPORT_NONE_YET: "(not available)",
  });

  /** The sentence parts of the progress list under "What is this tool?" (figures go in bold). */
  const PROGRESS_WORDS = Object.freeze({
    LABEL_END: ": ",
    OF: " of ",
    NO_FAULT: " molecules with no fault found.",
    LEFT: " Still to fix: ",
    JOIN: ", ",
    STOP: ".",
    INCOMPLETE: " true but incomplete",
    FAULT_ONE: " fault",
    FAULT_MANY: " faults",
    NOT_YET_RULED: " not yet ruled",
    NOT_STARTED: "Not started",
  });

  /** The words of the molecule lists under "What is this tool?". */
  const MOLECULE_WORDS = Object.freeze({
    LABEL_END: ": ",
    COUNT_ONE: " molecule",
    COUNT_MANY: " molecules",
    SHOW: "Show ",
  });

  /** The parts of the "Email a correction" message. */
  const EMAIL_WORDS = Object.freeze({
    SUBJECT_START: "SMILES tool correction: ",
    WHAT: "What should change:",
    MOLECULE: "Molecule: ",
    SMILES: "SMILES: ",
    SHORT: "Short description: ",
    STANDARD: "Standard description: ",
    DETAILED: "Detailed description: ",
    LEFT_OUT: 'left out, too long for an email link. Use "Copy a report for feedback" and paste it.',
    CUT: "\u2026",
  });

  /** The longest mailto link the tool will make: mail programs cut long links. */
  const EMAIL_HREF_MAX = 1900;

  /** A line break in a mailto body is carriage return and line feed (RFC 6068). */
  const EMAIL_LINE_BREAK = "\r\n";

  /** What one call of draw() came to. */
  const DRAW_RESULT = Object.freeze({ DRAWN: "drawn", REFUSED: "refused", SUPERSEDED: "superseded" });

  const SELECTORS = Object.freeze({
    MOLECULE_BUTTON: "button.smiles-viewer-molecule-button",
    LEVEL: "details.smiles-viewer-level",
    RESULT_HEADING: "h3.chemistry-section-heading",
  });

  /** The figures every level in window.SMILES_VIEWER_PROGRESS must carry, as whole numbers. */
  const PROGRESS_FIGURES = Object.freeze(["total", "noFault", "incomplete", "fault", "notYetRuled"]);

  /** The messages a person has to read, by what getSmilesFacts said. */
  const FACT_KINDS = Object.freeze({
    EMPTY: "empty",
    INVALID: "invalid",
    NO_DESCRIPTION_EXPECTED: "no-description-expected",
    OK: "ok",
    UNAVAILABLE: "unavailable",
  });

  /** Politeness values the shared announcer accepts. */
  const POLITENESS = Object.freeze({ POLITE: "polite", ASSERTIVE: "assertive" });

  /** The panel's announcement tags (see mathpix-chemistry-panel.js, ANNOUNCE_TAG). */
  const PANEL_TAG_COUNT = "count";

  /** The panel announces "Compound identified: <name>" when PubChem answers; the draw result replaces it. */
  const PANEL_NAME_PREFIX = "Compound identified";

  /** The panel's own ids, without the prefix, that this controller reads. */
  const PANEL_ID_PREFIX = "viewer-";
  const PANEL_IDS = Object.freeze({
    FIGURE: "chemistry-structure-figure",
    STRUCTURAL_CONTAINER: "chemistry-structural-description",
    STRUCTURAL_TEXT: "chemistry-structural-desc-text",
    COMPREHENSIVE_TEXT: "chemistry-comprehensive-desc-text",
  });

  /** The viewer's own element ids (the fragment). */
  const IDS = Object.freeze({
    APP: "smiles-viewer-app",
    FORM: "smiles-viewer-form",
    INPUT: "smiles-viewer-input",
    CLEAR: "smiles-viewer-clear",
    MESSAGE: "smiles-viewer-message",
    RESULT: "smiles-viewer-result",
    REPORT: "smiles-viewer-report-btn",
    PROGRESS: "smiles-viewer-progress",
    PROGRESS_LIST: "smiles-viewer-progress-list",
    PROGRESS_DATE: "smiles-viewer-progress-date",
    ABOUT: "smiles-viewer-about",
    MOLECULES: "smiles-viewer-molecules",
    MOLECULE_LEVELS: "smiles-viewer-molecule-levels",
    BACK: "smiles-viewer-back",
    EMAIL: "smiles-viewer-email",
  });

  /** How long to wait for the written descriptions (the panel itself waits up to 10 s for PubChem). */
  const DESCRIBE_WAIT_MS = 12000;
  const DESCRIBE_POLL_MS = 100;

  /** Where mathpix-config.js lives, relative to this file (the same URL MathPix mode imports). */
  const CONFIG_RELATIVE_URL = "../mathpix-scripts/core/mathpix-config.js";
  const THIS_SCRIPT_URL = document.currentScript ? document.currentScript.src : "";

  // Controller state (one viewer per page).
  let state = null;

  /**
   * The shared announcer drops a message identical to the last one on the same channel for this long
   * (REPEAT_SUPPRESS_MS in accessibility-announcer.js, say(): `channel.lastText === text`). Keep in step with it.
   */
  const ANNOUNCER_REPEAT_WINDOW_MS = 5000;

  /** The one character added to a repeated message so the announcer's comparison no longer matches. */
  const REPEAT_MARK = "\u200b";

  /** The last message this tool sent, per channel: what was asked, what was sent, and when. */
  const lastSpoken = { polite: null, assertive: null };

  /**
   * Speak a message through the shared announcer, resolved at call time and never cached.
   * KD-78 (owner's ruling, 30 November 2026): in this tool a repeated press is always answered aloud. The
   * announcer would drop an identical message sent again inside ANNOUNCER_REPEAT_WINDOW_MS, so inside that window
   * a repeat goes out with one trailing zero-width space (U+200B), and without it the time after. Outside the
   * window the message is sent unchanged. Only the announcer sees the added character.
   * Heard 30 November 2026 (owner, NVDA and Chrome): a repeat marked with a trailing ordinary space was not
   * spoken, and one marked with U+200B was. Why is not known.
   * @param {string} message
   * @param {string} politeness
   */
  function speak(message, politeness) {
    const announcer = window.accessibilityHelpers;
    if (!announcer || typeof announcer.announce !== "function") {
      logWarn("Shared announcer not available; not spoken", { message });
      return;
    }
    const channel = politeness === POLITENESS.ASSERTIVE ? POLITENESS.ASSERTIVE : POLITENESS.POLITE;
    const now = Date.now();
    const previous = lastSpoken[channel];
    const isRepeat = !!previous && previous.message === message && now - previous.at < ANNOUNCER_REPEAT_WINDOW_MS;
    const toSend = isRepeat && previous.sent === message ? message + REPEAT_MARK : message;
    lastSpoken[channel] = { message, sent: toSend, at: now };
    announcer.announce(toSend, politeness);
  }

  /**
   * The function the panel is given as options.announce. The count line is dropped (one structure) and
   * so is the name line (the draw result carries the name); anything else the panel says (a copy
   * confirmation, a style change) is spoken once, politely.
   * @param {string} message
   * @param {string} tag
   */
  function panelAnnounce(message, tag) {
    if (tag === PANEL_TAG_COUNT) return;
    if (String(message).startsWith(PANEL_NAME_PREFIX)) return;
    speak(message, POLITENESS.POLITE);
  }

  /**
   * Make window.MATHPIX_CONFIG exist, without editing the shared config: import the same module URL
   * MathPix mode imports, and assign the global only if it is unset.
   * @returns {Promise<boolean>}
   */
  async function ensureConfig() {
    if (window.MATHPIX_CONFIG) return true;
    try {
      const url = new URL(CONFIG_RELATIVE_URL, THIS_SCRIPT_URL || document.baseURI).href;
      const module = await import(url);
      if (!window.MATHPIX_CONFIG) window.MATHPIX_CONFIG = module.default;
      return !!window.MATHPIX_CONFIG;
    } catch (err) {
      logError("Could not load mathpix-config.js", { error: err && err.message });
      return false;
    }
  }

  /** Find one of the panel's elements by its unprefixed id. */
  function panelEl(id) {
    return state.result.querySelector("#" + CSS.escape(PANEL_ID_PREFIX + id));
  }

  /** Show a message under the input; it stays until the input changes or Draw is pressed again. */
  function showMessage(text) {
    state.message.textContent = text;
    state.message.hidden = false;
  }

  function hideMessage() {
    state.message.textContent = "";
    state.message.hidden = true;
  }

  /** True once the panel has shown its written (standard) description. */
  function descriptionShown() {
    const container = panelEl(PANEL_IDS.STRUCTURAL_CONTAINER);
    return !!container && container.style.display !== "none";
  }

  /**
   * Wait for the written descriptions, up to DESCRIBE_WAIT_MS.
   * @param {number} sequence - the draw this wait belongs to
   * @returns {Promise<string>} "ready", "timeout" or "superseded"
   */
  function waitForDescription(sequence) {
    return new Promise((resolve) => {
      const started = performance.now();
      const tick = () => {
        state.timerId = null;
        if (sequence !== state.drawSequence) return resolve("superseded");
        if (descriptionShown()) return resolve("ready");
        if (performance.now() - started >= DESCRIBE_WAIT_MS) return resolve("timeout");
        state.timerId = setTimeout(tick, DESCRIBE_POLL_MS);
      };
      tick();
    });
  }

  /**
   * Hand one structure to the panel. The first time the panel's own entry call runs (it wires the
   * buttons and controls once). Later draws re-display through the panel's display method instead,
   * because the entry call adds another set of listeners to the style and advanced controls every time
   * it runs, so a second Draw would make each later control change fire twice (measured in the V5a lab).
   * @param {Object} item - { notation, inchi, inchiKey }
   */
  function drawItem(item) {
    state.result.hidden = false;
    if (!state.populated) {
      state.panel.populateChemistryFormat([item]);
      state.populated = true;
      return;
    }
    state.panel._chemistryData = [item];
    state.panel._displayChemistryStructure(0);
  }

  /** The text the person typed, the molecule's identifiers, ready for the panel. */
  function itemFromFacts(facts) {
    return { notation: facts.input, inchi: facts.inchi || undefined, inchiKey: facts.inchiKey || undefined };
  }

  /** Handle one press of Draw (or Enter in the input). */
  function onDraw(event) {
    event.preventDefault();
    draw();
  }

  /**
   * Draw what is in the input. The one draw path: Draw and every "Show" button go through it.
   * @param {{name: string, smiles: string}} [molecule] - the listed molecule, when a "Show" button asked
   * @returns {Promise<string>} a DRAW_RESULT
   */
  async function draw(molecule) {
    const sequence = ++state.drawSequence;
    if (state.timerId) clearTimeout(state.timerId);
    hideMessage();
    state.back.hidden = true;

    const facts = await window.SmilesViewerFacts.getSmilesFacts(state.input.value);
    if (sequence !== state.drawSequence) return DRAW_RESULT.SUPERSEDED;
    state.lastFacts = facts;

    if (facts.kind === FACT_KINDS.EMPTY) return refuse(WORDS.EMPTY);
    if (facts.kind === FACT_KINDS.INVALID) return refuse(WORDS.INVALID);
    if (facts.kind === FACT_KINDS.UNAVAILABLE) return refuse(WORDS.UNAVAILABLE);

    // Valid. A new draw replaces the old one, so a refused draw leaves nothing stale behind.
    drawItem(itemFromFacts(facts));

    // The facts kind "no-description-expected" predicts silence from the engine. At HEAD the engine speaks for
    // every such input it was tried on (V5a probe), so the kind is only a prediction: wait for the engine like
    // any other input, and say "no description" only if none appears.
    const outcome = await waitForDescription(sequence);
    if (outcome === "superseded") return DRAW_RESULT.SUPERSEDED;
    setEmailLink(facts, molecule);
    if (outcome === "timeout" && facts.kind === FACT_KINDS.NO_DESCRIPTION_EXPECTED) {
      showMessage(WORDS.NO_DESCRIPTION);
      speak(WORDS.NO_DESCRIPTION, POLITENESS.POLITE);
      return DRAW_RESULT.DRAWN;
    }
    const figure = panelEl(PANEL_IDS.FIGURE);
    const label = figure ? figure.getAttribute("aria-label") || "" : "";
    speak(label ? WORDS.DRAWN + " " + label : WORDS.DRAWN, POLITENESS.POLITE);
    return DRAW_RESULT.DRAWN;
  }

  /** A "Show" button: draw its molecule, bring the result into view and move focus to it. */
  async function onShowMolecule(event) {
    const button = event.target.closest(SELECTORS.MOLECULE_BUTTON);
    if (!button) return;
    const molecule = { name: button.dataset.name, smiles: button.dataset.smiles };
    state.input.value = molecule.smiles;
    if ((await draw(molecule)) !== DRAW_RESULT.DRAWN) return;

    state.shownButton = button;
    state.back.hidden = false;
    state.result.scrollIntoView({ block: "start", behavior: "instant" });
    const heading = state.result.querySelector(SELECTORS.RESULT_HEADING);
    if (heading) heading.focus({ preventScroll: true });
  }

  /** "Back to the molecule list": return to the "Show" button that was pressed. */
  function onBack() {
    const button = state.shownButton;
    if (!button) return;
    // The person may have closed the level or the whole section since; a closed one cannot take focus.
    const level = button.closest(SELECTORS.LEVEL);
    if (level) level.open = true;
    const about = document.getElementById(IDS.ABOUT);
    if (about) about.open = true;
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: "center", behavior: "instant" });
  }

  /** An input the viewer cannot draw: hide any old drawing, say why once, keep the message on screen. */
  function refuse(text) {
    state.result.hidden = true;
    resetEmailLink();
    showMessage(text);
    speak(text, POLITENESS.ASSERTIVE);
    return DRAW_RESULT.REFUSED;
  }

  /** Clear: empty the input, the message and the drawing, and put focus back in the input. */
  function onClear() {
    state.drawSequence += 1;
    if (state.timerId) clearTimeout(state.timerId);
    state.input.value = "";
    state.lastFacts = null;
    hideMessage();
    state.result.hidden = true;
    state.back.hidden = true;
    resetEmailLink();
    state.input.focus();
  }

  /** Any change to the input clears the message (it has done its job). */
  function onInput() {
    if (!state.message.hidden) hideMessage();
  }

  /** The text, or the words for "none" when there is none. */
  function orNone(text) {
    return text || WORDS.REPORT_NONE_YET;
  }

  /** The three descriptions as the panel shows them now (the report and the email both read them here). */
  function readDescriptions() {
    const figure = panelEl(PANEL_IDS.FIGURE);
    const read = (id) => {
      const el = panelEl(id);
      return el && el.textContent.replace(/\s+/g, " ").trim();
    };
    return {
      short: orNone(figure && figure.getAttribute("aria-label")),
      standard: orNone(read(PANEL_IDS.STRUCTURAL_TEXT)),
      detailed: orNone(read(PANEL_IDS.COMPREHENSIVE_TEXT)),
    };
  }

  /** The text of the feedback report. */
  function buildReport() {
    const facts = state.lastFacts || {};
    const descriptions = readDescriptions();
    return [
      "Tool: " + WORDS.TOOL_NAME,
      "Typed SMILES: " + orNone(facts.input),
      "Canonical SMILES: " + orNone(facts.canonicalSmiles),
      "Short description: " + descriptions.short,
      "Standard description: " + descriptions.standard,
      "Detailed description: " + descriptions.detailed,
    ].join("\n");
  }

  /**
   * The mailto link for a correction, no longer than EMAIL_HREF_MAX. Too long: leave out the detailed
   * description, then the standard one, then cut the short one.
   * @param {Object} facts - the draw's facts
   * @param {{name: string, smiles: string}} [molecule] - the listed molecule, when a "Show" button drew it
   * @returns {string|null} null when even the shortest form is too long (a very long typed SMILES)
   */
  function correctionHref(facts, molecule) {
    const name = molecule && state.input.value === molecule.smiles ? molecule.name : "";
    const subject = encodeURIComponent(EMAIL_WORDS.SUBJECT_START + (name || facts.input));
    const hrefFor = (short, standard, detailed) => {
      const lines = [
        EMAIL_WORDS.WHAT,
        "",
        "",
        ...(name ? [EMAIL_WORDS.MOLECULE + name] : []),
        EMAIL_WORDS.SMILES + facts.input,
        EMAIL_WORDS.SHORT + short,
        EMAIL_WORDS.STANDARD + standard,
        EMAIL_WORDS.DETAILED + detailed,
      ];
      return state.emailStart + "?subject=" + subject + "&body=" + encodeURIComponent(lines.join(EMAIL_LINE_BREAK));
    };
    const fits = (href) => href.length <= EMAIL_HREF_MAX;
    const { short, standard, detailed } = readDescriptions();

    const full = hrefFor(short, standard, detailed);
    if (fits(full)) return full;
    const noDetailed = hrefFor(short, standard, EMAIL_WORDS.LEFT_OUT);
    if (fits(noDetailed)) return noDetailed;
    const shortOnly = hrefFor(short, EMAIL_WORDS.LEFT_OUT, EMAIL_WORDS.LEFT_OUT);
    if (fits(shortOnly)) return shortOnly;

    const characters = Array.from(short); // whole characters, so a cut never splits one in two
    while (characters.length > 0) {
      characters.pop();
      const cut = hrefFor(characters.join("") + EMAIL_WORDS.CUT, EMAIL_WORDS.LEFT_OUT, EMAIL_WORDS.LEFT_OUT);
      if (fits(cut)) return cut;
    }
    return null;
  }

  function setEmailLink(facts, molecule) {
    const href = correctionHref(facts, molecule);
    if (href === null) logWarn("The correction email could not be filled in: the SMILES code is too long for a link");
    state.email.setAttribute("href", href || state.emailStart);
  }

  function resetEmailLink() {
    state.email.setAttribute("href", state.emailStart);
  }

  /** Copy the feedback report; the toast announces, so nothing else is spoken when it exists. */
  async function onReport() {
    try {
      await navigator.clipboard.writeText(buildReport());
      if (typeof window.notifySuccess === "function") window.notifySuccess(WORDS.REPORT_COPIED);
      else speak(WORDS.REPORT_COPIED, POLITENESS.POLITE);
    } catch (err) {
      logWarn("Report copy failed", { error: err && err.message });
      if (typeof window.notifyError === "function") window.notifyError(WORDS.REPORT_FAILED);
      else speak(WORDS.REPORT_FAILED, POLITENESS.ASSERTIVE);
    }
  }

  /** The result form must never submit (Enter in a slider or checkbox). */
  function onResultSubmit(event) {
    event.preventDefault();
  }

  /** True when the generated progress data has the shape the list is built from. */
  function isProgressData(data) {
    return (
      !!data &&
      typeof data.madeOn === "string" &&
      Array.isArray(data.levels) &&
      data.levels.every(
        (level) => !!level && typeof level.label === "string" && PROGRESS_FIGURES.every((key) => Number.isInteger(level[key])),
      )
    );
  }

  /** A figure, in bold. */
  function boldText(text) {
    const b = document.createElement("b");
    b.textContent = text;
    return b;
  }

  /** One level's line: how many molecules have no fault found, then what is left to fix. */
  function progressItem(level) {
    const item = document.createElement("li");
    item.append(level.label + PROGRESS_WORDS.LABEL_END);
    if (level.total === 0) {
      item.append(boldText(PROGRESS_WORDS.NOT_STARTED), PROGRESS_WORDS.STOP);
      return item;
    }
    item.append(boldText(level.noFault + PROGRESS_WORDS.OF + level.total), PROGRESS_WORDS.NO_FAULT);

    const left = [
      [level.fault, level.fault === 1 ? PROGRESS_WORDS.FAULT_ONE : PROGRESS_WORDS.FAULT_MANY],
      [level.incomplete, PROGRESS_WORDS.INCOMPLETE],
      [level.notYetRuled, PROGRESS_WORDS.NOT_YET_RULED],
    ].filter(([count]) => count > 0);
    if (left.length === 0) return item;

    item.append(PROGRESS_WORDS.LEFT);
    left.forEach(([count, words], index) => {
      if (index > 0) item.append(PROGRESS_WORDS.JOIN);
      item.append(boldText(String(count)), words);
    });
    item.append(PROGRESS_WORDS.STOP);
    return item;
  }

  /**
   * Fill the progress list once from the generated file. Without usable data the block stays hidden and the
   * explainer above it still shows.
   */
  function showProgress() {
    const data = window.SMILES_VIEWER_PROGRESS;
    const block = document.getElementById(IDS.PROGRESS);
    const list = document.getElementById(IDS.PROGRESS_LIST);
    const date = document.getElementById(IDS.PROGRESS_DATE);
    if (!block || !list || !date || !isProgressData(data)) {
      logWarn("Progress figures not shown: the data or the markup is missing or not as expected");
      return;
    }
    list.replaceChildren(...data.levels.map(progressItem));
    date.textContent = data.madeOn;
    block.hidden = false;
  }

  /** True when every level carries its molecules as pairs of non-empty strings. */
  function isMoleculeData(data) {
    const isText = (value) => typeof value === "string" && value !== "";
    return (
      !!data &&
      Array.isArray(data.levels) &&
      data.levels.every(
        (level) =>
          !!level &&
          isText(level.label) &&
          Array.isArray(level.molecules) &&
          level.molecules.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every(isText)),
      )
    );
  }

  /** One "Show <name>" button in its list item. */
  function moleculeItem([name, smiles]) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chemistry-action-btn smiles-viewer-molecule-button";
    button.textContent = MOLECULE_WORDS.SHOW + name;
    button.dataset.name = name;
    button.dataset.smiles = smiles;
    item.append(button);
    return item;
  }

  /** One level: a closed disclosure holding its molecules. */
  function moleculeLevel(level) {
    const details = document.createElement("details");
    details.className = "smiles-viewer-level";
    const summary = document.createElement("summary");
    const count = level.molecules.length;
    summary.textContent =
      level.label + MOLECULE_WORDS.LABEL_END + count + (count === 1 ? MOLECULE_WORDS.COUNT_ONE : MOLECULE_WORDS.COUNT_MANY);
    const list = document.createElement("ul");
    list.className = "smiles-viewer-molecule-list";
    list.append(...level.molecules.map(moleculeItem));
    details.append(summary, list);
    return details;
  }

  /** Fill the molecule lists once from the generated file; without usable data the block stays hidden. */
  function showMolecules() {
    const data = window.SMILES_VIEWER_PROGRESS;
    const block = document.getElementById(IDS.MOLECULES);
    const levels = document.getElementById(IDS.MOLECULE_LEVELS);
    if (!block || !levels || !isMoleculeData(data)) {
      logWarn("Molecule lists not shown: the data or the markup is missing or not as expected");
      return;
    }
    levels.replaceChildren(...data.levels.filter((level) => level.molecules.length > 0).map(moleculeLevel));
    levels.addEventListener("click", onShowMolecule, { signal: state.listeners.signal });
    block.hidden = false;
  }

  /**
   * Start the viewer on the page's markup. Resolves false (and logs why) if anything it needs is missing.
   * @returns {Promise<boolean>}
   */
  async function init() {
    if (state) return true;
    const app = document.getElementById(IDS.APP);
    if (!app) {
      logError("init: #" + IDS.APP + " not found");
      return false;
    }
    showProgress(); // needs nothing from the drawing engine, so it shows even if that fails to load
    if (!window.MathPixChemistryPanel || !window.SmilesViewerFacts) {
      logError("init: the chemistry panel or the facts module is not loaded");
      return false;
    }
    if (!(await ensureConfig())) return false;

    const find = (id) => document.getElementById(id);
    const next = {
      form: find(IDS.FORM),
      input: find(IDS.INPUT),
      clear: find(IDS.CLEAR),
      message: find(IDS.MESSAGE),
      result: find(IDS.RESULT),
      report: find(IDS.REPORT),
      back: find(IDS.BACK),
      email: find(IDS.EMAIL),
      emailStart: "",
      shownButton: null,
      drawSequence: 0,
      timerId: null,
      populated: false,
      lastFacts: null,
      panel: null,
      listeners: new AbortController(),
    };
    const parts = [next.form, next.input, next.clear, next.message, next.result, next.report, next.back, next.email];
    if (parts.some((part) => part === null)) {
      logError("init: part of the viewer's markup is missing");
      return false;
    }
    next.emailStart = next.email.getAttribute("href"); // the address is written once, in the markup
    state = next;
    state.panel = window.MathPixChemistryPanel.create({
      root: state.result,
      idPrefix: PANEL_ID_PREFIX,
      announce: panelAnnounce,
      features: { aiDescribe: false },
    });

    const options = { signal: state.listeners.signal };
    state.form.addEventListener("submit", onDraw, options);
    state.clear.addEventListener("click", onClear, options);
    state.input.addEventListener("input", onInput, options);
    state.report.addEventListener("click", onReport, options);
    state.result.addEventListener("submit", onResultSubmit, options);
    state.back.addEventListener("click", onBack, options);
    showMolecules(); // only now: a "Show" button needs everything above
    logInfo("SmilesViewer ready");
    return true;
  }

  /** Stop the viewer: remove its listeners and cancel any wait. The panel's own listeners stay on its elements. */
  function cleanup() {
    if (!state) return;
    state.drawSequence += 1;
    if (state.timerId) clearTimeout(state.timerId);
    state.listeners.abort();
    resetEmailLink(); // a later init() reads the starting address from the link again
    state = null;
  }

  logDebug("smiles-viewer-controller loaded");
  window.SmilesViewer = Object.freeze({ WORDS, init, cleanup });
})();
