/**
 * @file tool-registry.js
 * @description Single place to control WHICH tools appear in the tool picker,
 * in WHAT ORDER, and whether each carries an "Alpha" or "Beta" maturity badge.
 *
 * Edit the TOOLS array below and reload the page. Nothing else needs touching.
 *
 * Loaded by a <script> tag placed immediately after the tool picker's closing
 * </nav> in tools.html, so the reorder and hide apply before the rest of the
 * page is parsed — there is no flash of the wrong order.
 *
 * @module ToolRegistry
 * @author Matthew Deeprose
 */
window.ToolRegistry = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR))
      console.error("[ToolRegistry]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn("[ToolRegistry]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log("[ToolRegistry]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log("[ToolRegistry]", message, ...args);
  }

  // =========================================================================
  // === TOOL REGISTRY — THIS IS THE BIT YOU EDIT ============================
  // =========================================================================
  //
  //   ORDER   The order of the lines below is the order the tools appear on
  //           screen, left to right (and top to bottom on a narrow screen).
  //           Move a line to move a tool. That is the whole mechanism.
  //           EXCEPT Set Up, which is pinned to first place — see
  //           PINNED_FIRST below. Everything after it is yours to arrange.
  //
  //   status  null      no badge — the tool is ready for general use
  //           "alpha"   adds a visible "Alpha" badge
  //           "beta"    adds a visible "Beta" badge
  //
  //   hidden  false     the tool appears in the picker
  //           true      the tool is removed from the picker. It still WORKS —
  //                     you can open it from the console with its showXxx()
  //                     function (e.g. showOpenRouter()) — it is just not
  //                     offered to visitors. Set back to false to restore it.
  //
  //   linkOnly  Optional. true  the tool is left out of the picker, the
  //                     "N of M" count and the Quick Start guide, exactly like
  //                     `hidden`, but a link still opens it
  //                     (tools.html?tool=<alias or name>). Leave it out, or
  //                     set false, for an ordinary tool.
  //                     Added 27 November 2026 (parcel V6) so a tool can be
  //                     tried by chosen testers before it is offered to
  //                     everyone; the SMILES viewer is its first intended
  //                     user. No tool carries it yet. If a row has both
  //                     `hidden: true` and `linkOnly: true`, `hidden` wins and
  //                     the tool does NOT resolve: withdrawn means withdrawn.
  //
  //   alias   Optional short form for a link such as tools.html?tool=tikz.
  //           The tool's own name always works too, ignoring case, spaces and
  //           hyphens ("image-describer"). See resolveTool() below.
  //
  //   value   MUST match the radio's `value` attribute in tools.html exactly.
  //           Do not invent or change these: other parts of the app read them.
  //           A typo here is reported as a console warning on page load.
  //
  // The badge text becomes part of what a screen reader announces for the
  // option ("Image Describer Beta, radio button"), which is deliberate — see
  // the notes above .tool-flag in main.css.
  //
  const TOOLS = [
    // Always first — pinned, not merely listed first. See PINNED_FIRST.
    { value: "Set Up", status: null, hidden: false },

    { value: "Ally Reporting", status: "beta", hidden: false, alias: "ally" },
    { value: "Image Describer", status: "beta", hidden: false },
    { value: "MathPix", status: "beta", hidden: false },

    // Alpha (TikZ programme). Built hidden at P3, unhidden on 12 October 2026
    // (P4u), and moved to sit directly after MathPix at P5a (12 October 2026,
    // at the owner's request). It is fifth of the ten visible tools (Local
    // Chat is hidden), so a screen reader says "N of 10" for every tool.
    { value: "TikZ Studio", status: "alpha", hidden: false, alias: "tikz" },

    // Make an image (FI-6, 20 November 2026): placed directly after TikZ Studio.
    // The value must match the radio in tools.html exactly.
    { value: "Image Maker", status: "alpha", hidden: false, alias: "image" },

    // Hidden 20 October 2026 because Chat replaced it. Kept in the page and
    // loaded because Chat depends on local-chat-state.js (createChatState)
    // and local-chat.css.
    { value: "Local Chat", status: null, hidden: true },
    { value: "Markdown Editor", status: null, hidden: false, alias: "markdown" },
    { value: "Chat", status: "beta", hidden: false },
    { value: "Graph Builder", status: "alpha", hidden: false, alias: "graph" },

    // Transcribe was placed after Graph Builder deliberately, which is where
    // the fallback had already left it: until this entry existed the registry
    // warned on every load that "Transcribe" was in tools.html but not in
    // TOOLS, and parked it at the end. It was ninth of nine when the NVDA
    // sitting of 2 September 2026 heard it as "9 of 9". Tools added since have
    // changed both the group size and, with the Studio before it, its place
    // (now tenth of eleven); the sitting's figures describe that day only.
    { value: "Transcribe", status: "alpha", hidden: false },

    // Placed immediately after Transcribe deliberately: the two are a pair,
    // Transcribe produces the subtitle file this tool corrects, and Release 2
    // adds a hand-off from one to the other.
    { value: "Captions Fixer", status: "alpha", hidden: false, alias: "captions" },

    // Word forms: placed after Captions Fixer. The value is load-bearing once
    // shipped (the radio, TOOL_CONFIG and the remembered tool all key on it).
    { value: "Word Forms", status: "alpha", hidden: false },

    // SMILES (Phase 17, V5b, 29 November 2026): draws a molecule from a pasted SMILES
    // code and writes three descriptions of it. In the picker from the start, marked
    // Alpha, at the owner's ruling. Placed after Word Forms, the newest alpha tool.
    // The value must match the radio in tools.html exactly.
    { value: "SMILES", status: "alpha", hidden: false, alias: "smiles" },

    // LaTeX PDF (phase 2A, 2 December 2026): turns a .tex file into a tagged
    // PDF/UA-2 through the Azure service in tools/latex-pdf/. Placed after
    // SMILES, the newest tool. The value must match the radio in tools.html
    // exactly. Only Matthew's account can call the service until roadmap 2.9.
    { value: "LaTeX PDF", status: "alpha", hidden: false, alias: "latex" },

    { value: "OpenRouter", status: null, hidden: true },
  ];

  // =========================================================================
  // Below here is the machinery. You should not need to change it.
  // =========================================================================

  /**
   * Visible badge text per status. Frozen so an unrecognised status is caught
   * as a warning rather than silently rendering an empty pill.
   */
  const FLAG_LABELS = Object.freeze({
    alpha: "Alpha",
    beta: "Beta",
  });

  /**
   * Tool pinned to first position regardless of where it sits in TOOLS.
   * Set Up is the landing page and the one place every credential is
   * configured, so its position is fixed rather than a convention that a
   * future reorder could quietly undo. Moving it in the array is reported and
   * corrected, not obeyed. Set to null to unpin.
   */
  const PINNED_FIRST = "Set Up";

  /**
   * True when the tool is kept out of the picker, the count and the Quick Start
   * guide: withdrawn (`hidden`) or reachable only by link (`linkOnly`).
   *
   * @param {Object} tool - a TOOLS row
   * @returns {boolean}
   */
  function isOffPicker(tool) {
    return Boolean(tool.hidden || tool.linkOnly);
  }

  /**
   * True when a ?tool= link may open the tool. Only `hidden` blocks it, so a
   * `linkOnly` tool resolves and a withdrawn one does not, even if both are set.
   *
   * @param {Object} tool - a TOOLS row
   * @returns {boolean}
   */
  function resolvesFromLink(tool) {
    return !tool.hidden;
  }

  const FIELDSET_ID = "toolSelection";
  const WRAPPER_SELECTOR = ".tool-option-wrapper";
  const FLAG_CLASS = "tool-flag";

  /**
   * Text character placed after a tool's name when it carries a badge.
   * The label is a flex row, so the name and the badge are separate flex items
   * with only a CSS gap between them, and NVDA's browse mode read them as one
   * word ("MathPixBeta"). Listen of 8 November 2026 (Chrome): a no-break space
   * after the name was read "Ally Reporting Beta"; a visually hidden space
   * span between them was NOT enough. Harmless to code that reads the name,
   * because trim() strips it.
   */
  const NAME_FLAG_SEPARATOR = " ";
  const QUICK_START_SELECTOR = ".setup-quick-start-list";
  const TOOL_COUNT_SELECTOR = "[data-tool-count]";

  /**
   * Spelled numbers, so the Quick Start intro keeps reading as prose rather
   * than switching to a numeral. Anything past the end falls back to digits.
   */
  const NUMBER_WORDS = Object.freeze([
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
  ]);

  /**
   * Build the badge element for a status, or null if the tool has none.
   *
   * @param {string|null} status - "alpha", "beta", or null
   * @param {string} toolValue - only used to name the tool in a warning
   * @returns {HTMLElement|null}
   */
  function buildFlag(status, toolValue) {
    if (!status) return null;

    const text = FLAG_LABELS[status];
    if (!text) {
      logWarn(
        `"${toolValue}" has status "${status}", which is not recognised. ` +
          `Use ${Object.keys(FLAG_LABELS).join(", ")}, or null for no badge.`,
      );
      return null;
    }

    const span = document.createElement("span");
    span.className = FLAG_CLASS;
    span.setAttribute("data-flag", status);
    span.textContent = text;
    return span;
  }

  /**
   * Remove any badge already present, so applying twice cannot double up.
   *
   * @param {HTMLElement} container
   */
  function clearExistingFlag(container) {
    container
      .querySelectorAll(`.${FLAG_CLASS}`)
      .forEach((existing) => existing.remove());
  }

  /**
   * Put the separator after the tool's name when it has a badge, and remove it
   * when it has none. Idempotent, so applying twice cannot stack separators.
   *
   * @param {HTMLElement} wrapper
   * @param {{hasFlag: boolean}} options
   */
  function separateNameFromFlag(wrapper, { hasFlag }) {
    const nameSpan = wrapper.querySelector(".radio");
    if (!nameSpan) return;

    const name = nameSpan.textContent.trim();
    const wanted = hasFlag ? name + NAME_FLAG_SEPARATOR : name;
    if (nameSpan.textContent !== wanted) nameSpan.textContent = wanted;
  }

  /**
   * Find the picker label (the pill) for a given radio value.
   *
   * @param {HTMLElement} fieldset
   * @param {string} value
   * @returns {HTMLElement|null}
   */
  function findWrapper(fieldset, value) {
    const radio = fieldset.querySelector(
      `input[name="presentation"][value="${CSS.escape(value)}"]`,
    );
    return radio ? radio.closest(WRAPPER_SELECTOR) : null;
  }

  /**
   * Read a tool's visible name from its own label, rather than storing it a
   * second time in the array. Keeps the picker and the Quick Start list from
   * drifting apart.
   *
   * @param {HTMLElement} wrapper
   * @returns {string}
   */
  function readVisibleName(wrapper) {
    const nameSpan = wrapper.querySelector(".radio");
    return nameSpan ? nameSpan.textContent.trim() : "";
  }

  /**
   * Apply hiding, badges and ordering to the tool picker.
   * Runs synchronously at script load, while the rest of the page is still
   * being parsed.
   */
  function applyToPicker() {
    const fieldset = document.getElementById(FIELDSET_ID);
    if (!fieldset) {
      logError(
        `#${FIELDSET_ID} not found. The <script> tag for this file must sit ` +
          `AFTER the tool picker markup in tools.html.`,
      );
      return;
    }

    const allWrappers = Array.from(
      fieldset.querySelectorAll(WRAPPER_SELECTOR),
    );
    const ordered = [];

    // Honour the pin before anything else, so the rest of the array can be
    // rearranged freely without the landing tool drifting out of first place.
    const entries = TOOLS.slice();
    if (PINNED_FIRST) {
      const at = entries.findIndex((tool) => tool.value === PINNED_FIRST);
      if (at > 0) {
        entries.unshift(entries.splice(at, 1)[0]);
        logWarn(
          `"${PINNED_FIRST}" is pinned to first position and has been moved ` +
            `back there. Reorder the other tools freely, or change ` +
            `PINNED_FIRST in js/tool-registry.js if you mean to unpin it.`,
        );
      }
    }

    entries.forEach((tool) => {
      const wrapper = findWrapper(fieldset, tool.value);

      if (!wrapper) {
        logWarn(
          `No tool found with value "${tool.value}". Check the spelling ` +
            `against the radio's value attribute in tools.html — it is ` +
            `case- and space-sensitive. This entry has been ignored.`,
        );
        return;
      }

      // Hidden (or link-only): one attribute removes it from layout, from the
      // tab order, and from the accessibility tree.
      if (isOffPicker(tool)) {
        wrapper.hidden = true;
      } else {
        wrapper.hidden = false;
      }

      clearExistingFlag(wrapper);
      const flag = buildFlag(tool.status, tool.value);
      if (flag) wrapper.appendChild(flag);
      separateNameFromFlag(wrapper, { hasFlag: Boolean(flag) });

      ordered.push(wrapper);
    });

    // Anything in the markup but missing from the array keeps its place at the
    // end rather than disappearing — a newly added tool must never vanish
    // silently just because nobody remembered to list it here.
    allWrappers.forEach((wrapper) => {
      if (ordered.includes(wrapper)) return;
      logWarn(
        `"${readVisibleName(wrapper)}" is in tools.html but not in the TOOLS ` +
          `array, so it has been left at the end of the picker. Add it to ` +
          `js/tool-registry.js to control its position.`,
      );
      ordered.push(wrapper);
    });

    // Re-parenting an existing node moves it; the radios keep their identity,
    // their onclick, and their checked state.
    ordered.forEach((wrapper) => fieldset.appendChild(wrapper));

    ensureVisibleSelection(fieldset, ordered);

    logInfo(
      `Picker applied: ${ordered.filter((w) => !w.hidden).length} visible, ` +
        `${ordered.filter((w) => w.hidden).length} hidden.`,
    );
  }

  /**
   * Guard against the selected tool being a hidden one, which would land a
   * visitor on a tool with no corresponding option on screen.
   *
   * @param {HTMLElement} fieldset
   * @param {HTMLElement[]} ordered
   */
  function ensureVisibleSelection(fieldset, ordered) {
    const checked = fieldset.querySelector(
      'input[name="presentation"]:checked',
    );
    const checkedWrapper = checked ? checked.closest(WRAPPER_SELECTOR) : null;

    if (checkedWrapper && !checkedWrapper.hidden) return;

    // A link-only tool opened by its link has a checked radio inside a hidden
    // wrapper on purpose. Leave it selected; no visible radio shows as checked.
    const checkedTool = checked
      ? TOOLS.find((tool) => tool.value === checked.value)
      : null;
    if (checkedTool && checkedTool.linkOnly && !checkedTool.hidden) return;

    const firstVisible = ordered.find((wrapper) => !wrapper.hidden);
    if (!firstVisible) {
      logError("Every tool is hidden. At least one must stay visible.");
      return;
    }

    const radio = firstVisible.querySelector('input[type="radio"]');
    if (!radio) return;

    radio.checked = true;
    logWarn(
      `The selected tool is hidden, so "${readVisibleName(firstVisible)}" ` +
        `has been selected instead.`,
    );
  }

  /**
   * Bring the Quick Start guide on the Set Up page into line with the picker:
   * same order, same badges, hidden tools' entries hidden, and the tool count
   * in the intro rewritten.
   *
   * Called from an inline script directly beneath the </dl> in tools.html —
   * the earliest point at which the list exists — with a DOMContentLoaded
   * listener as the fallback. It cannot run at this file's own load, because
   * the list is further down the document and has not been parsed yet.
   *
   * Terms with no matching tool — "Microsoft Foundry", which is a credential
   * provider rather than a tool — keep their relative order and fall to the
   * end of the list rather than interrupting the tool sequence.
   */
  function applyToQuickStart() {
    const list = document.querySelector(QUICK_START_SELECTOR);
    if (!list) {
      logDebug("No Quick Start list on this page — nothing to do.");
      return;
    }

    const fieldset = document.getElementById(FIELDSET_ID);
    if (!fieldset) return;

    // A <dt> owns every <dd> up to the next <dt>, so the pair must move as one
    // unit. Reordering the terms alone would leave each description stranded
    // under the wrong term — a silent, and very confusing, corruption.
    const groups = [];
    Array.from(list.children).forEach((node) => {
      if (node.tagName === "DT") {
        groups.push({ term: node, details: [] });
      } else if (node.tagName === "DD" && groups.length) {
        groups[groups.length - 1].details.push(node);
      }
    });

    const ordered = [];

    TOOLS.forEach((tool) => {
      const wrapper = findWrapper(fieldset, tool.value);
      if (!wrapper) return;

      const name = readVisibleName(wrapper);
      const group = groups.find(
        (candidate) =>
          !ordered.includes(candidate) && readTermName(candidate.term) === name,
      );

      if (!group) {
        // A VISIBLE tool with no entry is a real gap — the Set Up guide is
        // offering a visitor a tool it never describes. Captions Fixer joined
        // TOOLS at 95ae4c5 (8 September 2026) with no Quick Start entry, and
        // the omission survived every commit up to this one precisely because
        // this line reported at DEBUG, below the default WARN level, so it
        // never announced itself. A person found it, not the code.
        // A HIDDEN tool with no entry is unremarkable, so it stays at DEBUG.
        const report = isOffPicker(tool) ? logDebug : logWarn;
        report(
          `No Quick Start entry for "${name}" — add a <dt>${name}</dt> and ` +
            `its <dd> to .setup-quick-start-list in tools.html.`,
        );
        return;
      }

      group.term.hidden = isOffPicker(tool);
      group.details.forEach((dd) => {
        dd.hidden = isOffPicker(tool);
      });

      clearExistingFlag(group.term);
      const flag = buildFlag(tool.status, tool.value);
      if (flag) {
        group.term.appendChild(document.createTextNode(" "));
        group.term.appendChild(flag);
      }

      ordered.push(group);
    });

    // An entry describing something that is not a tool — Microsoft Foundry is
    // a credential provider — keeps its relative order and falls to the end,
    // rather than interrupting the tool sequence partway down.
    groups.forEach((group) => {
      if (!ordered.includes(group)) ordered.push(group);
    });

    ordered.forEach((group) => {
      list.appendChild(group.term);
      group.details.forEach((dd) => list.appendChild(dd));
    });

    updateToolCount();

    logDebug(`Quick Start guide updated: ${ordered.length} entries.`);
  }

  /**
   * Read a term's own text, excluding any badge previously appended to it, so
   * matching still works when the guide is re-applied.
   *
   * @param {HTMLElement} term
   * @returns {string}
   */
  function readTermName(term) {
    const copy = term.cloneNode(true);
    copy.querySelectorAll(`.${FLAG_CLASS}`).forEach((flag) => flag.remove());
    return copy.textContent.trim();
  }

  /**
   * Write the number of visible tools into any [data-tool-count] element, so
   * the Quick Start intro cannot contradict the picker after a tool is hidden
   * or added.
   *
   * Counts the options a visitor can actually choose, Set Up included.
   * Writes only on a change — rewriting identical text is wasted work, and a
   * live region would speak it again.
   */
  function updateToolCount() {
    const targets = document.querySelectorAll(TOOL_COUNT_SELECTOR);
    if (!targets.length) return;

    const fieldset = document.getElementById(FIELDSET_ID);
    if (!fieldset) return;

    const visible = Array.from(
      fieldset.querySelectorAll(WRAPPER_SELECTOR),
    ).filter((wrapper) => !wrapper.hidden).length;

    const text = NUMBER_WORDS[visible] || String(visible);
    targets.forEach((target) => {
      if (target.textContent !== text) target.textContent = text;
    });
  }

  /**
   * Re-apply everything. Exposed mainly so the effect of an edit can be tried
   * from the console without a reload.
   */
  function apply() {
    applyToPicker();
    applyToQuickStart();
  }

  /**
   * @param {string} value - a tool's radio value
   * @returns {string|null|undefined} its status, or undefined if not listed
   */
  function getStatus(value) {
    const tool = TOOLS.find((entry) => entry.value === value);
    return tool ? tool.status : undefined;
  }

  /**
   * Lowercase and keep only a-z and 0-9, so "Image-Describer", "image describer"
   * and "imagedescriber" compare equal.
   *
   * @param {string} text
   * @returns {string}
   */
  function normalise(text) {
    return String(text).toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  /**
   * Turn text from a link (tools.html?tool=mathpix) into a radio value.
   * Hidden tools are deliberately not reachable this way. A link-only tool is
   * left out of the picker but does resolve (see resolvesFromLink).
   *
   * @param {string|null} text
   * @returns {string|null} the radio value, or null if nothing resolvable matches
   */
  function resolveTool(text) {
    const wanted = normalise(text == null ? "" : text);
    if (!wanted) return null;

    const match = TOOLS.find(
      (tool) =>
        resolvesFromLink(tool) &&
        (normalise(tool.value) === wanted ||
          (tool.alias && normalise(tool.alias) === wanted)),
    );
    return match ? match.value : null;
  }

  /**
   * @returns {Array<Object>} a copy of the registry, for inspection
   */
  function list() {
    return TOOLS.map((tool) => ({ ...tool }));
  }

  // Apply to the picker straight away — the markup above this script tag has
  // been parsed, but nothing has painted yet.
  applyToPicker();

  // The Quick Start list is further down the document and does not exist yet,
  // so it cannot be done here. tools.html calls applyQuickStart() from a
  // two-line inline script directly beneath the </dl>, which is the earliest
  // possible moment and avoids the list visibly rearranging itself: on this
  // page DOMContentLoaded is SECONDS after first paint, so waiting for it
  // would show the old order and then jump.
  // This listener stays as the fallback for a page that carries the list
  // without that call. Both paths are idempotent, so running twice is safe.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", applyToQuickStart);
  } else {
    applyToQuickStart();
  }

  return {
    apply,
    applyQuickStart: applyToQuickStart,
    getStatus,
    list,
    resolveTool,
  };
})();
