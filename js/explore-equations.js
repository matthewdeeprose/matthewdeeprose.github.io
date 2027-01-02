/**
 * "Explore equations": the remembered switch for MathJax's own equation exploring.
 *
 * Also: a hidden hint, just before each area that shows equations, telling a
 * screen-reader user how to explore them. It is not a live region.
 *
 * MathJax 3 cannot switch exploring while the page runs without emptying it, so
 * the choice is saved where MathJax's menu keeps it and the page reloads.
 * Both the Set Up checkbox and MathJax's own menu ask first.
 *
 * Also: the words Chat puts in place of each equation while a reply arrives.
 */
(function () {
  "use strict";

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
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn("[ExploreEquations]", message, ...args);
  }

  const SETTINGS_KEY = "MathJax-Menu-Settings";
  const FOCUS_FLAG = "explore-equations-focus";
  const CHECKBOX_ID = "setup-explore-equations";
  const QUESTION = Object.freeze({
    title: "Reload the page?",
    message:
      "Changing this reloads the page. Anything you have not saved may be lost. An open MathPix session will close.",
    options: Object.freeze({ confirmText: "Reload", cancelText: "Cancel" }),
  });
  // How long after load to wait for Set Up to be on screen again.
  const FOCUS_WAIT_MS = 10000;
  const FOCUS_POLL_MS = 200;
  const MENU_CLOSE_MS = 100;

  // Blocked storage or broken text counts as nothing stored.
  function readSettings() {
    try {
      const stored = JSON.parse(window.localStorage.getItem(SETTINGS_KEY));
      return stored && typeof stored === "object" ? stored : {};
    } catch (error) {
      logWarn("Could not read the equation settings", error);
      return {};
    }
  }

  function isOn() {
    return readSettings().explorer === true;
  }

  // Only the explorer value changes; MathJax's other menu choices stay.
  function store(on) {
    try {
      const settings = readSettings();
      settings.explorer = on;
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (error) {
      logWarn("Could not save the equation setting", error);
    }
  }

  function ask(returnFocusTo) {
    if (typeof window.safeConfirm !== "function") {
      return Promise.resolve(window.confirm(QUESTION.message));
    }
    return window.safeConfirm(QUESTION.message, QUESTION.title, {
      ...QUESTION.options,
      returnFocusTo: returnFocusTo || null,
    });
  }

  async function handleChange(event) {
    const checkbox = event.target;
    const wanted = checkbox.checked;

    if (!(await ask(checkbox))) {
      checkbox.checked = !wanted;
      return;
    }

    store(wanted);
    try {
      window.sessionStorage.setItem(FOCUS_FLAG, "true");
    } catch (error) {
      logWarn("Could not remember where focus was", error);
    }
    window.location.reload();
  }

  /**
   * MathJax's menu has changed its setting and saves it straight after this
   * call, so a "Cancel" puts the old value back and saves again.
   * @param {Object} menu MathJax's menu
   * @param {boolean} wanted the value the person chose
   */
  async function askFromMenu(menu, wanted) {
    // Let the menu close and give focus back to the equation first, so that is
    // where a "Cancel" returns.
    await new Promise((resolve) => window.setTimeout(resolve, MENU_CLOSE_MS));
    if (await ask(document.activeElement)) {
      window.location.reload();
      return;
    }
    menu.settings.explorer = !wanted;
    menu.saveUserSettings();
  }

  function focusAfterReload(checkbox) {
    try {
      if (window.sessionStorage.getItem(FOCUS_FLAG) !== "true") return;
      window.sessionStorage.removeItem(FOCUS_FLAG);
    } catch (error) {
      return;
    }

    const deadline = Date.now() + FOCUS_WAIT_MS;
    const tryFocus = () => {
      if (checkbox.getClientRects().length) checkbox.focus();
      if (document.activeElement !== checkbox && Date.now() < deadline) {
        window.setTimeout(tryFocus, FOCUS_POLL_MS);
      }
    };
    tryFocus();
  }

  // ---- The hint -----------------------------------------------------------

  const HINT_AREAS = Object.freeze([
    "output",
    "chat-messages",
    "resume-mmd-preview-content",
    "mmd-preview-content",
    "convert-preview-rendered-content",
    "mathpix-rendered-output",
    "imgdesc-output",
  ]);
  const START = "This section has equations. ";
  const ENTER_KEYS =
    "With NVDA or JAWS, press Enter on an equation to explore it, use the arrow keys to move, and press Escape to leave.";
  const HINT = Object.freeze({
    pageOff: START + ENTER_KEYS + " If that does not work, turn on Explore equations in Set Up.",
    pageOn: START + "Press Tab to reach an equation, then Enter to explore it. Use the arrow keys to move, and press Escape to leave.",
    // MathJax's own exploring does not reach equations the MathPix library draws.
    library: START + ENTER_KEYS,
  });
  const HINT_DELAY_MS = 400;

  // Copies of a drawn equation inside its own hidden source are not equations.
  const DRAWN = "mjx-container:not(mathml mjx-container):not(mjx-assistive-mml mjx-container)";

  let exploringAtLoad = false;
  let timer = null;

  function hintText(area) {
    const equations = [...area.querySelectorAll(DRAWN)];
    if (!equations.length || !area.getClientRects().length) return "";
    // The page draws CHTML; the MathPix library draws SVG.
    if (!equations.some((box) => box.getAttribute("jax") === "CHTML")) return HINT.library;
    return exploringAtLoad ? HINT.pageOn : HINT.pageOff;
  }

  /**
   * Bring every hint up to date, writing only what has changed.
   * @param {boolean} mayRemove false on the first pass after a change, so a
   *   redraw that empties an area for a moment does not take its hint away.
   */
  function updateHints(mayRemove) {
    let waiting = false;
    for (const id of HINT_AREAS) {
      const hint = document.querySelector(`[data-equation-hint="${id}"]`);
      const area = document.getElementById(id);
      if (!hint || !area) continue;
      const text = hintText(area);
      if (!text && !hint.hidden && !mayRemove) {
        waiting = true;
        continue;
      }
      if (text && hint.textContent !== text) hint.textContent = text;
      if (hint.hidden !== !text) hint.hidden = !text;
    }
    return waiting;
  }

  function scheduleHints() {
    if (timer !== null) return;
    timer = window.setTimeout(() => {
      timer = null;
      if (!updateHints(false)) return;
      timer = window.setTimeout(() => {
        timer = null;
        updateHints(true);
      }, HINT_DELAY_MS);
    }, HINT_DELAY_MS);
  }

  function watchForEquations() {
    exploringAtLoad = isOn();
    new MutationObserver(scheduleHints).observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden", "style", "class"],
    });
    scheduleHints();
  }

  function init() {
    watchForEquations();
    const checkbox = document.getElementById(CHECKBOX_ID);
    if (!checkbox) return;
    checkbox.checked = isOn();
    checkbox.addEventListener("change", handleChange);
    focusAfterReload(checkbox);
  }

  // ---- Words for an arriving reply (M4-4b) --------------------------------
  //
  // NVDA builds a live region's announcement from plain characters, so a
  // fraction read as "a+b 2". For the moment a reply arrives, each equation is
  // swapped for its words; then the real maths comes back, in silence.

  // A reply with none of these holds no maths, so the engine is not loaded.
  const MATHS_MARKS = Object.freeze(["\\(", "\\[", "$"]);
  const ENGINE_WAIT_MS = 2000;
  const WORDS_HOLD_MS = 1500;
  const RELIVE_WAIT_MS = 300;
  const WORDS_CLASS = "maths-arrival-words";

  /**
   * Call before the reply is drawn. Never throws and never waits longer than
   * ENGINE_WAIT_MS.
   * @param {string} text the reply's markdown
   * @returns {Promise<{sre: Object|null, domain: string}|null>} null when the
   *   reply holds no maths, or exploring was on at load (the words would not
   *   be used, so the engine is not loaded or waited for)
   */
  async function prepareArrivalWords(text) {
    if (exploringAtLoad) return null;
    if (!MATHS_MARKS.some((mark) => String(text || "").includes(mark))) return null;
    const ready = { sre: null, domain: undefined };
    let timer = null;
    try {
      ready.domain = window.TTSSreLoader.getDomain();
      ready.sre = await Promise.race([
        window.TTSSreLoader.loadSRE(ready.domain),
        new Promise((resolve) => {
          timer = window.setTimeout(resolve, ENGINE_WAIT_MS, null);
        }),
      ]);
    } catch (error) {
      logWarn("Speech engine not ready for an arriving reply", error);
    }
    window.clearTimeout(timer);
    return ready;
  }

  function wordsFor(box, ready) {
    try {
      return (
        window.TTSRewriters?.sreSpeechFor(box, ready.sre, ready.domain) ||
        window.latexToSpeech?.(box.getAttribute("data-maths-source") || "") ||
        ""
      );
    } catch (error) {
      logWarn("Could not put an equation into words", error);
      return "";
    }
  }

  // Only where the hidden MathML is readable; with "Explore equations" on it is
  // not, and the equation's label is used as before.
  function swapInWords(bubble, ready) {
    const swapped = [];
    for (const box of bubble.querySelectorAll(DRAWN)) {
      const mathml = box.querySelector(":scope > mjx-assistive-mml");
      if (!mathml || mathml.getAttribute("aria-hidden") === "true") continue;
      if (box.getAttribute("aria-hidden") === "true") continue;
      const words = wordsFor(box, ready);
      if (!words) continue;
      const span = document.createElement("span");
      span.className = "visually-hidden " + WORDS_CLASS;
      span.textContent = " " + words + " ";
      box.before(span);
      box.setAttribute("aria-hidden", "true");
      // A hidden element must not be focusable: a wide equation has a tabindex.
      const tabindex = box.getAttribute("tabindex");
      box.removeAttribute("tabindex");
      swapped.push({ box, span, tabindex });
    }
    return swapped;
  }

  /**
   * Call synchronously after the reply is drawn, in the task that makes its
   * list live. The words come out again after WORDS_HOLD_MS, or at once on a
   * click or on focus arriving in the bubble, so that no button in it ever
   * reads them.
   * @param {HTMLElement} bubble the finished reply
   * @param {Object|null} ready what prepareArrivalWords gave
   * @param {Object} options
   * @param {HTMLElement} options.list the live region holding the bubble
   * @param {Function} options.setListLive sets the list's aria-live value
   * @param {Function} options.isBusy true while that list must stay silent
   */
  function putArrivalWords(bubble, ready, { list, setListLive, isBusy }) {
    if (!ready) return;
    const swapped = swapInWords(bubble, ready);
    if (!swapped.length) return;

    let done = false;
    let timer = null;
    const takeOut = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      bubble.removeEventListener("click", takeOut, true);
      bubble.removeEventListener("focusin", takeOut, true);
      // Silence the list for the swap, so the maths does not arrive as news.
      const silence = bubble.isConnected && list.getAttribute("aria-live") === "polite";
      if (silence) setListLive("off");
      for (const { box, span, tabindex } of swapped) {
        span.remove();
        box.removeAttribute("aria-hidden");
        if (tabindex !== null) box.setAttribute("tabindex", tabindex);
      }
      if (!silence) return;
      window.setTimeout(() => {
        if (!isBusy()) setListLive("polite");
      }, RELIVE_WAIT_MS);
    };
    bubble.addEventListener("click", takeOut, true);
    bubble.addEventListener("focusin", takeOut, true);
    timer = window.setTimeout(takeOut, WORDS_HOLD_MS);
  }

  window.ExploreEquations = Object.freeze({
    isOn,
    askFromMenu,
    prepareArrivalWords,
    putArrivalWords,
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
