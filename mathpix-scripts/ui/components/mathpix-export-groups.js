/**
 * @file mathpix-export-groups.js
 * @description MS-4: the parts the two Export screens (Resume Session and Convert mode) share: the counts on
 * "Tick all" and "More formats", the signed-out state of the Accessible tagged PDF, and the message for a
 * MathPix format asked for with no account details. Silent: nothing here writes to a live region.
 *
 * Plain script with a window global (no import or export). Format NAMES are not held here: the one table is
 * MATHPIX_CONFIG.CONVERT.FORMATS.
 *
 * @module MathPixExportGroups
 */
window.MathPixExportGroups = (function () {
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

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[ExportGroups]", message, ...args);
  }

  /** The sentence for a MathPix format asked for with no working account details. */
  const ACCOUNT_SENTENCE =
    "These formats need your MathPix account details. Add them in Set Up.";

  /** The error code the convert client gives for missing or refused account details. */
  const ACCOUNT_ERROR_CODE = "AUTH_ERROR";

  const GROUPS_SELECTOR = "[data-export-groups]";
  const SIGNED_OUT_SELECTOR = "[data-signed-out]";
  const SIGN_IN_SELECTOR = ".mathpix-export-signin";
  const TAGGED_FACT_SELECTOR = "[data-export-tagged-fact]";

  /** Is this format box one a person could tick? (Not disabled, and not the switched-off tagged PDF.) */
  function isUsable(box) {
    return !box.disabled && !box.closest("[id$='accessible-pdf-option'][hidden]");
  }

  /** Rewrite the counts on every Export screen on the page. */
  function refresh() {
    document.querySelectorAll(GROUPS_SELECTOR).forEach((root) => {
      const boxes = Array.from(
        root.querySelectorAll('.mathpix-format-checkbox input[name]'),
      ).filter(isUsable);
      const more = boxes.filter((box) => box.closest("details"));
      const ticked = more.filter((box) => box.checked).length;

      const write = (selector, text) => {
        const el = root.querySelector(selector);
        if (el && el.textContent !== text) el.textContent = text;
      };
      write("[data-export-all-count]", String(boxes.length));
      write("[data-export-more-count]", String(more.length));
      write("[data-export-more-ticked]", ticked > 0 ? `, ${ticked} ticked` : "");
    });
  }

  /**
   * The Accessible tagged PDF: wholly hidden with the switch off; shown, but not tickable, when signed out.
   * @param {HTMLElement} wrapper - the option's wrapper
   * @param {HTMLInputElement} box - its tick box
   * @param {{switchOn:boolean, signedIn:boolean}} state
   * @returns {boolean} true when whether the box can be used changed
   */
  function setTaggedState(wrapper, box, { switchOn, signedIn }) {
    const usable = switchOn && signedIn;
    const wasUsable = !wrapper.hidden && !box.disabled;

    // A box that is not usable, or has only just become usable, is never ticked.
    if (!usable || !wasUsable) box.checked = false;
    wrapper.hidden = !switchOn;
    box.disabled = !usable;

    // MS-4b: the "sent to the University's PDF service" line goes with the switch, not the sign-in.
    const fact = wrapper.closest(GROUPS_SELECTOR)?.querySelector(TAGGED_FACT_SELECTOR);
    if (fact) fact.hidden = !switchOn;

    const words = wrapper.querySelector(SIGNED_OUT_SELECTOR);
    if (words) {
      if (!words.dataset.signedIn) words.dataset.signedIn = words.textContent.trim();
      words.textContent = usable ? words.dataset.signedIn : words.dataset.signedOut;
    }
    const signIn = wrapper.querySelector(SIGN_IN_SELECTOR);
    if (signIn) signIn.hidden = usable;

    return usable !== wasUsable;
  }

  /** @returns {boolean} true when this error means the account details are missing or refused */
  function isAccountError(error) {
    return error?.code === ACCOUNT_ERROR_CODE;
  }

  /**
   * Show or hide the "Add them in Set Up" button beside an Export screen's errors.
   * @param {string} errorsId - the errors box's id
   * @param {boolean} show
   */
  function setAccountHelp(errorsId, show) {
    const help = document.querySelector(`#${errorsId} .mathpix-export-account`);
    if (!help) {
      if (show) logWarn("No account help in", errorsId);
      return;
    }
    help.hidden = !show;
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", refresh);
  } else {
    refresh();
  }

  return Object.freeze({
    ACCOUNT_SENTENCE,
    refresh,
    setTaggedState,
    isAccountError,
    setAccountHelp,
  });
})();
