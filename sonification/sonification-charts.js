/**
 * @file sonification-charts.js
 * @description Chart sound wrapper. Puts the vendored Chart2Music plugin behind a
 * per-person switch (off until turned on), routes every spoken value through the
 * shared announcer, and puts each chart back as it was when sound goes off.
 *
 * Adopted by tools.html at SON-6. Load order: Chart.js, then this file. The two vendored
 * files (sonification/vendor/VENDORED.json) are fetched by this file only when sound is
 * first turned on, or at page load when the remembered setting is on.
 *
 * Public API: window.ChartSonification = { isEnabled, enable, disable, createSwitch }.
 * enable() returns a Promise of true/false; disable() returns true;
 * createSwitch() returns the "Chart sound" checkbox element for a chart toolbar.
 *
 * @module ChartSonification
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
    if (shouldLog(LOG_LEVELS.ERROR))
      console.error("[ChartSonification]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn("[ChartSonification]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log("[ChartSonification]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log("[ChartSonification]", message, ...args);
  }

  // =========================================================================
  // Configuration
  // =========================================================================

  const CONFIG = Object.freeze({
    STORAGE_KEY: "chart-sound-enabled",
    STORAGE_ON: "true",
    ATTR_STATE: "data-sonification",
    ATTR_PREV: "data-sonification-prev",
    STATE: Object.freeze({ ON: "on", OFF: "off", UNSUPPORTED: "unsupported" }),
    // Charts inside these containers never take sound (owner ruling 15, 14 December 2026:
    // "leave Ally charts out of sound"). Ally's CSS hides their toolbar (ally-main.css
    // `.ally-chart-wrapper .chart-view-controls` and `.ally-cr-chart-area .chart-view-controls`),
    // so nobody could see or turn off a Chart sound box that would have made them sound charts.
    // SON-11 adds the Trends chart (`.ally-trends-chart-wrapper`): it has no toolbar at all, so it too
    // would have become a sound chart with no Chart sound box to turn off.
    EXCLUDED_CONTAINERS: Object.freeze([".ally-chart-wrapper", ".ally-cr-chart-area", ".ally-trends-chart-wrapper"]),
    PLUGIN_ID: "chartjs2music",
    GUARD_ID: "chartSonificationGuard",
    LANGUAGE: "en",
    UPDATE_MODE: "none",
    CANVAS_ROLE: "application",
    CANVAS_TABINDEX: "0",
    REGION_ROLE: "status",
    REGION_LIVE: "assertive",
    ANNOUNCE_POLITENESS: "polite",
    HINT_TEXT:
      "Sound chart. Use the arrow keys to hear the values. Press H for help. Press Tab to leave.",
    HINT_ID_SUFFIX: "-sound-hint",
    HINT_ID_FALLBACK_PREFIX: "chart-sound-",
    HINT_CLASS: "visually-hidden",
    VALUE_SEPARATOR: ", ",
    RANGE_SEPARATOR: " to ",
    KEY_NEXT: "ArrowRight",
    KEY_FIRST: "Home",
    KEY_LAST: "End",
    // SON-10: Page Up and Page Down move to another series and speak but play nothing, so the
    // library's documented "Replay current point" key (Space; chart2music-1.20.0.js:7821, help text
    // "key-replay" :5570) is replayed after them. Alt+Page Up and Alt+Page Down (first and last
    // series) already play on their own (first_category and last_category call _playAndSpeak,
    // :7242-7252), so they are left alone.
    KEY_PAGE_NEXT: "PageDown",
    KEY_PAGE_PREV: "PageUp",
    KEY_REPLAY: " ",
    PAGE_REPLAY_DELAY_MS: 0,
    // SON-10: Chart.js type the plugin refuses; such a chart gets no Chart sound box and no plugin.
    UNSUPPORTED_TYPE: "bubble",
    // SON-13 (owner ruling, register 25): a mouse resting on a point plays its tone; a click or tap
    // plays it and speaks the value. "The point" is what Chart.js's own tooltip lookup finds.
    POINTER_REST_MS: 150,
    POINTER_LOOKUP_MODE: "nearest",
    POINTER_LOOKUP_OPTIONS: Object.freeze({ intersect: true }),
    POINTER_TOUCH: "touch",
    POINTER_EVENT_MOVE: "pointermove",
    POINTER_EVENT_LEAVE: "pointerleave",
    POINTER_EVENT_CLICK: "click",
    // Chart2Music's "stack" mode puts an "All" group first, so a dataset's group index is one higher.
    STACK_GROUP_NAME: "All",
    // The wrapper wraps window.c2mChart between the two vendored loads to keep each canvas's instance.
    FACTORY_GLOBAL: "c2mChart",
    FACTORY_WRAPPED_FLAG: "__chartSonificationCapture",
    SWITCH_PRUNE_PLUGIN_ID: "chartSonificationSwitchPrune",
    // The vendored files, loaded only when sound is first turned on (load order matters).
    VENDOR_DIR: "vendor/",
    VENDOR_DIR_FALLBACK: "sonification/vendor/",
    VENDOR_FILES: Object.freeze(["chart2music-1.20.0.js", "chartjs-plugin-chart2music-0.7.0.js"]),
    // The "Chart sound" checkbox on each chart toolbar.
    SWITCH_ATTR: "data-chart-sound-switch",
    SWITCH_CLASS: "chart-sound-switch",
    SWITCH_ID_PREFIX: "chart-sound-switch-",
    SWITCH_DESC_SUFFIX: "-description",
    SWITCH_LABEL: "Chart sound",
    SWITCH_DESCRIPTION:
      "Plays the chart's values as tones. Tab to the chart, then use the arrow keys.",
    LOAD_ERROR_TEXT: "Chart sound could not be loaded, so it stays off.",
    // When every value is equal Chart2Music's axis has no width and the tone index is NaN:
    // a range this far either side of the value puts the one tone in the middle of the table.
    EQUAL_RANGE_HALF_WIDTH: 1,
    EQUAL_RANGE_LOG_FACTOR: 10,
  });

  /**
   * Chart tones, in hertz: MIDI notes 60 to 97 (middle C, 261.626 Hz, up to C#7), each
   * 440 * 2 ** ((note - 69) / 12) rounded to 3 decimals. Chart2Music's own table starts at
   * 55 Hz, which small laptop and phone speakers cannot play, so the lowest values were
   * inaudible. The chart's smallest value plays the first entry and its largest plays the
   * second-last: Chart2Music never plays the final entry of a table passed as `hertzes`,
   * so the last one (C#7) is a pad. Played range: 261.626 Hz to 2,093.005 Hz (C7), 37 tones.
   */
  const TONE_HERTZ = Object.freeze([
    261.626, 277.183, 293.665, 311.127, 329.628, 349.228, 369.994, 391.995,
    415.305, 440, 466.164, 493.883, 523.251, 554.365, 587.33, 622.254,
    659.255, 698.456, 739.989, 783.991, 830.609, 880, 932.328, 987.767,
    1046.502, 1108.731, 1174.659, 1244.508, 1318.51, 1396.913, 1479.978,
    1567.982, 1661.219, 1760, 1864.655, 1975.533, 2093.005, 2217.461,
  ]);

  // =========================================================================
  // Private state
  // =========================================================================

  /** Plugin status region per canvas (found once, after the plugin attached). */
  const regions = new WeakMap();
  /** Charts already warned about (one warning per chart). */
  const warned = new WeakSet();
  /** Canvases that already carry the focus-tracking listeners. */
  const listened = new WeakSet();
  /** The chart being created or updated right now (errorCallback has no chart argument). */
  let initChart = null;
  /** The canvas whose focus event is being handled right now. */
  let focusingCanvas = null;
  /** True while this wrapper replays a key on a canvas, so its own listener ignores it. */
  let replaying = false;
  /** The first-value key listener on each canvas that has one (added by mark, removed by restore). */
  const keyListeners = new WeakMap();
  /** Canvases where a value has been played since the canvas last gained focus. */
  const playedSinceFocus = new WeakSet();
  /** SON-10: the Page Up / Page Down listener on each canvas that has one. */
  const pageListeners = new WeakMap();
  /** SON-10: how many values the library has reported (a Page key that moves reports one). */
  let reportCount = 0;
  /** SON-10: true while the replay key is being sent, so its repeat of the value is not spoken. */
  let suppressAnnounce = false;
  /** SON-10: charts the plugin was switched off for because they are bubble charts. */
  const bubbleOff = new WeakSet();
  /** SON-10: every "Chart sound" box made, with where it sat, so a bubble chart's can be taken out and put back. */
  const switchRecords = new Set();
  /** The point index of the last value played on each canvas (absent: none played since sound came on). */
  const lastPlayedIndex = new WeakMap();
  /** SON-13: the Chart2Music instance behind each canvas (kept by the wrapped factory, see captureInstances). */
  const instances = new WeakMap();
  /** SON-13: the mouse and touch listeners on each canvas that has them, with its rest timer and resting point. */
  const pointerRoutes = new WeakMap();
  /** SON-13: set while a pointer play is under way: { canvas, speak }. The library's report of it is handled apart from the keyboard's. */
  let pointerPlay = null;
  let hintCounter = 0;
  let switchCounter = 0;
  let loadHandled = false;
  /** Where the vendored files are fetched from (this file's own folder, else the page's). */
  const vendorBase = (function () {
    const own = document.currentScript && document.currentScript.src;
    return own
      ? new URL(CONFIG.VENDOR_DIR, own).href
      : new URL(CONFIG.VENDOR_DIR_FALLBACK, document.baseURI).href;
  })();
  /** The one load of the vendored files (null until sound is first turned on). */
  let vendorPromise = null;

  // =========================================================================
  // Storage
  // =========================================================================

  /** Absent means off. */
  function isEnabled() {
    try {
      return window.localStorage.getItem(CONFIG.STORAGE_KEY) === CONFIG.STORAGE_ON;
    } catch (e) {
      return false;
    }
  }

  function storeEnabled(on) {
    try {
      if (on) window.localStorage.setItem(CONFIG.STORAGE_KEY, CONFIG.STORAGE_ON);
      else window.localStorage.removeItem(CONFIG.STORAGE_KEY);
    } catch (e) {
      logWarn("Could not write the chart sound setting", e);
    }
  }

  // =========================================================================
  // Canvas bookkeeping
  // =========================================================================

  function readPrev(canvas) {
    const raw = canvas.getAttribute(CONFIG.ATTR_PREV);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function writePrev(canvas, prev) {
    canvas.setAttribute(CONFIG.ATTR_PREV, JSON.stringify(prev));
  }

  /** Record role, tabindex and aria-describedby BEFORE the plugin or this wrapper touches them. */
  function snapshot(canvas) {
    if (readPrev(canvas)) return;
    writePrev(canvas, {
      role: canvas.getAttribute("role"),
      tabindex: canvas.getAttribute("tabindex"),
      describedby: canvas.getAttribute("aria-describedby"),
      label: canvas.getAttribute("aria-label"),
      pluginLabel: null,
      hintId: null,
      dropped: [],
    });
  }

  /**
   * The plugin gives a canvas that has no name its own ("Chart bar, Sonified chart").
   * Note it, so that turning sound off removes that one label and never an app-set one.
   */
  function noteAddedLabel(canvas) {
    const prev = readPrev(canvas);
    const label = canvas.getAttribute("aria-label");
    if (!prev || prev.label !== null || label === null || prev.pluginLabel === label) return;
    prev.pluginLabel = label;
    writePrev(canvas, prev);
  }

  function setOrRemove(el, name, value) {
    if (value === null || value === undefined) el.removeAttribute(name);
    else el.setAttribute(name, value);
  }

  /**
   * The plugin's status region: the element straight after the canvas with
   * role=status and aria-live=assertive. Returns null when there is none, and
   * { ambiguous: true } when a second one follows it.
   */
  function findRegion(canvas) {
    const cached = regions.get(canvas);
    if (cached && cached.isConnected) return cached;
    const isRegion = (el) =>
      !!el &&
      el.getAttribute("role") === CONFIG.REGION_ROLE &&
      el.getAttribute("aria-live") === CONFIG.REGION_LIVE;
    const first = canvas.nextElementSibling;
    if (!isRegion(first)) return null;
    if (isRegion(first.nextElementSibling)) return { ambiguous: true };
    regions.set(canvas, first);
    return first;
  }

  function splitIds(value) {
    return (value || "").split(/\s+/).filter(Boolean);
  }

  /** Trim and collapse whitespace, so two texts that read the same compare equal. */
  function collapse(text) {
    return (text || "").replace(/\s+/g, " ").trim();
  }

  function removeHint(canvas, prev) {
    const hintId = prev && prev.hintId;
    if (!hintId) return;
    const hint = document.getElementById(hintId);
    if (hint) hint.remove();
    const ids = splitIds(canvas.getAttribute("aria-describedby")).filter((id) => id !== hintId);
    if (ids.length > 0) canvas.setAttribute("aria-describedby", ids.join(" "));
    else canvas.removeAttribute("aria-describedby");
  }

  /** Put back the described-by ids mark() dropped, in their original order; anything the app added since stays after them. */
  function restoreDropped(canvas, prev) {
    const dropped = (prev && prev.dropped) || [];
    if (dropped.length === 0) return;
    const current = splitIds(canvas.getAttribute("aria-describedby"));
    const merged = splitIds(prev.describedby).filter((id) => current.includes(id) || dropped.includes(id));
    current.forEach((id) => {
      if (!merged.includes(id)) merged.push(id);
    });
    canvas.setAttribute("aria-describedby", merged.join(" "));
  }

  /**
   * Chart2Music starts at point 0 and moves BEFORE it plays, so the first Right Arrow plays
   * point 1 and the first value is never reached going forwards. On the first Right Arrow
   * after the canvas gains focus, while the position is point 0, play point 0 instead
   * (a replayed Home key, the library's own "first point" key). If nothing plays, the
   * Right Arrow is replayed unchanged.
   *
   * SON-6: the first-value rule applies only while NO value has been played on this canvas
   * since sound came on (not since focus), so tabbing back in on the first value moves on.
   * Tabbing back in once a value has been played, the first Right Arrow is replayed and,
   * when the library plays nothing (it is on the last value), an End key replays the last value.
   */
  function addFirstValueKey(canvas) {
    if (keyListeners.has(canvas)) return;
    const press = (key) =>
      canvas.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    const listener = function sonificationFirstValueKey(event) {
      if (replaying || event.key !== CONFIG.KEY_NEXT) return;
      if (event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
      if (playedSinceFocus.has(canvas)) return;
      const hasPlayed = lastPlayedIndex.has(canvas);
      event.stopImmediatePropagation();
      event.preventDefault();
      replaying = true;
      try {
        if (!hasPlayed) {
          press(CONFIG.KEY_FIRST);
          if (!playedSinceFocus.has(canvas)) press(CONFIG.KEY_NEXT);
        } else {
          press(CONFIG.KEY_NEXT);
          if (!playedSinceFocus.has(canvas)) press(CONFIG.KEY_LAST);
        }
      } finally {
        replaying = false;
      }
    };
    keyListeners.set(canvas, listener);
    canvas.addEventListener("keydown", listener, true);
  }

  function removeFirstValueKey(canvas) {
    const listener = keyListeners.get(canvas);
    if (!listener) return;
    canvas.removeEventListener("keydown", listener, true);
    keyListeners.delete(canvas);
  }

  /**
   * SON-10: after a Page Up or Page Down that moved to another series (the library reported a
   * value), replay its "Replay current point" key so the value lands with its tone. The repeat of
   * the value that replay reports is not spoken: the person hears the one utterance and one note.
   * Runs after the library has handled the key (a timer), so listener order does not matter.
   */
  function addSeriesToneKey(canvas) {
    if (pageListeners.has(canvas)) return;
    const listener = function sonificationSeriesToneKey(event) {
      if (replaying) return;
      if (event.key !== CONFIG.KEY_PAGE_NEXT && event.key !== CONFIG.KEY_PAGE_PREV) return;
      if (event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
      const before = reportCount;
      setTimeout(() => {
        if (reportCount === before) return; // nothing moved (first or last series)
        if (canvas.getAttribute(CONFIG.ATTR_STATE) !== CONFIG.STATE.ON) return;
        replaying = true;
        suppressAnnounce = true;
        try {
          canvas.dispatchEvent(
            new KeyboardEvent("keydown", { key: CONFIG.KEY_REPLAY, bubbles: true, cancelable: true }),
          );
        } finally {
          suppressAnnounce = false;
          replaying = false;
        }
      }, CONFIG.PAGE_REPLAY_DELAY_MS);
    };
    pageListeners.set(canvas, listener);
    canvas.addEventListener("keydown", listener, true);
  }

  function removeSeriesToneKey(canvas) {
    const listener = pageListeners.get(canvas);
    if (!listener) return;
    canvas.removeEventListener("keydown", listener, true);
    pageListeners.delete(canvas);
  }

  /**
   * SON-13: keep each canvas's Chart2Music instance. The plugin hides it in a closure, and it is the
   * only thing that can play one chosen point. The plugin file reads window.c2mChart when it runs, so
   * this must happen after the library loads and before the plugin does (no vendored file is edited).
   */
  function captureInstances() {
    const original = window[CONFIG.FACTORY_GLOBAL];
    if (typeof original !== "function" || original[CONFIG.FACTORY_WRAPPED_FLAG]) return;
    const wrapped = function (input) {
      const result = original.apply(this, arguments);
      if (result && result.data && input && input.element) instances.set(input.element, result.data);
      return result;
    };
    Object.assign(wrapped, original);
    wrapped[CONFIG.FACTORY_WRAPPED_FLAG] = true;
    window[CONFIG.FACTORY_GLOBAL] = wrapped;
  }

  /**
   * SON-13: where the library keeps the point Chart.js found: { visible, point } or null.
   * Reads the same private fields the plugin itself reads (_groups, _visible_group_indices).
   */
  function locatePoint(instance, element) {
    const groups = instance._groups;
    const visibleGroups = instance._visible_group_indices;
    if (!Array.isArray(groups) || !Array.isArray(visibleGroups) || !Array.isArray(instance._data)) return null;
    const stacked = !!(instance._options && instance._options.stack) && groups[0] === CONFIG.STACK_GROUP_NAME;
    const groupIndex = stacked ? element.datasetIndex + 1 : element.datasetIndex;
    const visible = visibleGroups.indexOf(groupIndex);
    const row = instance._data[groupIndex];
    if (visible < 0 || !Array.isArray(row)) return null;
    let point = row.findIndex((p) => p && p.custom && p.custom.index === element.index);
    if (point < 0 && element.index < row.length) point = element.index;
    return point < 0 ? null : { visible, point };
  }

  /**
   * SON-13: play the tone of the point Chart.js found, and speak it when asked. The library plays whatever
   * its position is on, so the position is set, played once, and put back: the keyboard stays where it was.
   * Returns true when something played.
   */
  function playPointer(chart, element, speak) {
    const canvas = chart.canvas;
    if (canvas.getAttribute(CONFIG.ATTR_STATE) !== CONFIG.STATE.ON) return false;
    const instance = instances.get(canvas);
    if (!instance || typeof instance._playCurrent !== "function") return false;
    const target = locatePoint(instance, element);
    if (!target) return false;
    const saved = { visible: instance._visibleGroupIndex, point: instance._pointIndex };
    instance._visibleGroupIndex = target.visible;
    instance._pointIndex = target.point;
    pointerPlay = { canvas, speak };
    try {
      instance._playCurrent();
    } finally {
      pointerPlay = null;
      instance._visibleGroupIndex = saved.visible;
      instance._pointIndex = saved.point;
    }
    return true;
  }

  /** The Chart.js element under the pointer, by the lookup its own tooltip uses (or null). */
  function elementAt(chart, event) {
    const found = chart.getElementsAtEventForMode(
      event,
      CONFIG.POINTER_LOOKUP_MODE,
      CONFIG.POINTER_LOOKUP_OPTIONS,
      false,
    );
    return found && found.length > 0 ? found[0] : null;
  }

  function pointKey(element) {
    return element ? element.datasetIndex + ":" + element.index : null;
  }

  /**
   * SON-13: hover plays a point's tone after the pointer has rested on it for POINTER_REST_MS, and says
   * nothing; a click or tap plays it and speaks it once. Touch has no hover. Added by mark(), removed by restore().
   */
  function addPointerRoute(canvas) {
    if (pointerRoutes.has(canvas) || !instances.has(canvas)) return;
    const route = { timer: null, restKey: null, onMove: null, onLeave: null, onClick: null };
    const chartOf = () => window.Chart && window.Chart.getChart(canvas);
    const stop = () => {
      clearTimeout(route.timer);
      route.timer = null;
    };
    route.onMove = function sonificationPointerMove(event) {
      if (event.pointerType === CONFIG.POINTER_TOUCH) return;
      const chart = chartOf();
      if (!chart) return;
      const element = elementAt(chart, event);
      const key = pointKey(element);
      if (key === route.restKey) return; // still on the same point (or still on none): nothing new to play
      stop();
      route.restKey = key;
      if (!element) return;
      route.timer = setTimeout(() => {
        route.timer = null;
        const live = chartOf();
        if (live) playPointer(live, element, false);
      }, CONFIG.POINTER_REST_MS);
    };
    route.onLeave = function sonificationPointerLeave() {
      stop();
      route.restKey = null;
    };
    route.onClick = function sonificationPointerClick(event) {
      const chart = chartOf();
      if (!chart) return;
      const element = elementAt(chart, event);
      if (!element) return;
      stop();
      route.restKey = pointKey(element); // the hover must not play this point again
      playPointer(chart, element, true);
    };
    canvas.addEventListener(CONFIG.POINTER_EVENT_MOVE, route.onMove);
    canvas.addEventListener(CONFIG.POINTER_EVENT_LEAVE, route.onLeave);
    canvas.addEventListener(CONFIG.POINTER_EVENT_CLICK, route.onClick);
    pointerRoutes.set(canvas, route);
  }

  function removePointerRoute(canvas) {
    const route = pointerRoutes.get(canvas);
    if (!route) return;
    clearTimeout(route.timer);
    canvas.removeEventListener(CONFIG.POINTER_EVENT_MOVE, route.onMove);
    canvas.removeEventListener(CONFIG.POINTER_EVENT_LEAVE, route.onLeave);
    canvas.removeEventListener(CONFIG.POINTER_EVENT_CLICK, route.onClick);
    pointerRoutes.delete(canvas);
  }

  /** Put the canvas back as it was before sound, and record the new state. */
  function restore(canvas, state) {
    removeFirstValueKey(canvas);
    removeSeriesToneKey(canvas);
    removePointerRoute(canvas);
    playedSinceFocus.delete(canvas);
    lastPlayedIndex.delete(canvas);
    const prev = readPrev(canvas);
    if (prev) {
      setOrRemove(canvas, "role", prev.role);
      setOrRemove(canvas, "tabindex", prev.tabindex);
      removeHint(canvas, prev);
      restoreDropped(canvas, prev);
      if (prev.pluginLabel && canvas.getAttribute("aria-label") === prev.pluginLabel) {
        canvas.removeAttribute("aria-label");
      }
      canvas.removeAttribute(CONFIG.ATTR_PREV);
    }
    const region = regions.get(canvas) || findRegion(canvas);
    if (region && region.nodeType === 1) region.hidden = true;
    canvas.setAttribute(CONFIG.ATTR_STATE, state);
  }

  function ensureFocusTracking(canvas) {
    if (listened.has(canvas)) return;
    listened.add(canvas);
    // Capture runs before Chart2Music's own focus listener, the later bubble
    // listener runs after it: the flag is raised for exactly that handler.
    canvas.addEventListener(
      "focus",
      () => {
        focusingCanvas = canvas;
        playedSinceFocus.delete(canvas);
      },
      true,
    );
    canvas.addEventListener("focus", () => {
      focusingCanvas = null;
    });
  }

  function hintIdFor(canvas) {
    if (canvas.id) return canvas.id + CONFIG.HINT_ID_SUFFIX;
    hintCounter += 1;
    return CONFIG.HINT_ID_FALLBACK_PREFIX + hintCounter + CONFIG.HINT_ID_SUFFIX;
  }

  /**
   * True when the canvas sits inside a container that never takes sound (see
   * CONFIG.EXCLUDED_CONTAINERS). Such a chart is left exactly as it was: no tabindex, role,
   * hint or plugin state, and data-sonification stays unset.
   */
  function isExcluded(canvas) {
    return CONFIG.EXCLUDED_CONTAINERS.some((selector) => !!canvas.closest(selector));
  }

  /**
   * SON-10 (owner ruling 18): a chart the plugin refuses, a bubble chart: its own type, or every
   * dataset's. Such a chart takes no sound and shows no Chart sound box.
   */
  function isUnsupportedType(chart) {
    if (!chart) return false;
    if (chart.config && chart.config.type === CONFIG.UNSUPPORTED_TYPE) return true;
    const datasets = (chart.data && chart.data.datasets) || [];
    return datasets.length > 0 && datasets.every((d) => d && d.type === CONFIG.UNSUPPORTED_TYPE);
  }

  /** Keep the plugin off an excluded chart, so it adds nothing of its own. */
  function keepPluginOff(chart) {
    chart.config.options = chart.config.options || {};
    chart.config.options.plugins = chart.config.options.plugins || {};
    chart.config.options.plugins[CONFIG.PLUGIN_ID] = false;
    // Chart.js resolves each plugin's options once and caches them for the hooks that follow, so
    // a chart still being created would otherwise keep the plugin until its next update.
    if (chart._plugins && typeof chart._plugins.invalidate === "function") chart._plugins.invalidate();
  }

  /** Mark a chart as sound-on (ruling 2.3: role application). */
  function mark(chart) {
    const canvas = chart.canvas;
    snapshot(canvas);
    noteAddedLabel(canvas);
    const region = findRegion(canvas);
    if (!region || region.ambiguous) {
      if (region) logError("More than one status region follows the canvas", canvas.id);
      markUnsupported(chart, region ? "ambiguous status region" : "no status region");
      return;
    }
    const prev = readPrev(canvas);

    canvas.setAttribute("role", CONFIG.CANVAS_ROLE);
    canvas.setAttribute("tabindex", CONFIG.CANVAS_TABINDEX);
    region.hidden = true;

    if (!prev.hintId || !document.getElementById(prev.hintId)) {
      const hint = document.createElement("span");
      hint.id = hintIdFor(canvas);
      hint.className = CONFIG.HINT_CLASS;
      hint.textContent = CONFIG.HINT_TEXT;
      region.insertAdjacentElement("afterend", hint);
      prev.hintId = hint.id;
      writePrev(canvas, prev);
    }
    // A described-by element that repeats the canvas name is read twice on focus:
    // drop it while sound is on (restore() puts it back) and keep every other id in order.
    const label = collapse(canvas.getAttribute("aria-label"));
    const dropped = prev.dropped || [];
    const ids = splitIds(canvas.getAttribute("aria-describedby")).filter((id) => {
      if (id === prev.hintId) return true;
      const el = document.getElementById(id);
      const repeats = !!label && !!el && collapse(el.textContent) === label;
      if (repeats && !dropped.includes(id)) dropped.push(id);
      return !repeats;
    });
    if (!ids.includes(prev.hintId)) ids.push(prev.hintId);
    canvas.setAttribute("aria-describedby", ids.join(" "));
    prev.dropped = dropped;
    writePrev(canvas, prev);

    ensureFocusTracking(canvas);
    addFirstValueKey(canvas);
    addSeriesToneKey(canvas);
    addPointerRoute(canvas);
    canvas.setAttribute(CONFIG.ATTR_STATE, CONFIG.STATE.ON);
  }

  /** The plugin refused this chart (or attached nothing): undo, mark, warn once. */
  function markUnsupported(chart, reason) {
    noteAddedLabel(chart.canvas);
    restore(chart.canvas, CONFIG.STATE.UNSUPPORTED);
    // The plugin throws on every later mode update of a chart it refused
    // (chartjs-plugin-chart2music@0.7.0 plugin.js:525), so switch it off for this chart.
    chart.config.options = chart.config.options || {};
    chart.config.options.plugins = chart.config.options.plugins || {};
    chart.config.options.plugins[CONFIG.PLUGIN_ID] = false;
    if (warned.has(chart)) return;
    warned.add(chart);
    logWarn("Chart sound is not available for this chart:", reason);
  }

  // =========================================================================
  // Speaking (ruling 2.1): the shared announcer, resolved at call time
  // =========================================================================

  function announce(text) {
    const announcer = window.accessibilityHelpers;
    if (!announcer || typeof announcer.announce !== "function") return;
    announcer.announce(text, CONFIG.ANNOUNCE_POLITENESS);
  }

  function visibleDatasetCount(chart) {
    return chart.data.datasets.filter((_, i) => chart.isDatasetVisible(i)).length;
  }

  /** "<series>, <x>, <y>" (series only when more than one dataset is visible). */
  function describePoint(chart, info) {
    const point = (info && info.point) || {};
    const custom = point.custom || {};
    const index = custom.index !== undefined ? custom.index : info && info.index;
    const group = custom.group !== undefined ? custom.group : 0;
    const raw = chart.data.datasets[group] && chart.data.datasets[group].data[index];

    const labels = chart.data.labels;
    let x = point.x;
    if (Array.isArray(labels) && labels.length > 0 && labels[index] !== undefined) {
      x = labels[index];
    } else if (raw && typeof raw === "object" && !Array.isArray(raw) && raw.x !== undefined) {
      x = raw.x;
    }

    let y = point.y;
    if (y === undefined) {
      y = Array.isArray(raw) ? raw.join(CONFIG.RANGE_SEPARATOR) : raw;
    }

    const parts = [];
    if (visibleDatasetCount(chart) > 1 && info && info.slice) parts.push(info.slice);
    parts.push(String(x), String(y));
    return parts.join(CONFIG.VALUE_SEPARATOR);
  }

  /**
   * Chart2Music calls this on focus (chart2music@1.20.0 dist/index.js:8074) and on
   * each played point (:8411, :8416), with { slice, index, point } (:8527 to :8531).
   * The focus call is skipped: the screen reader already reads the canvas name and hint.
   */
  function onFocusCallback(info) {
    // SON-13: a mouse or touch play. It is not a keyboard move, so none of the keyboard bookkeeping
    // below changes; it speaks only when a click or tap asked for the value, in the keyboard's words.
    if (pointerPlay) {
      const pointed = window.Chart && window.Chart.getChart(pointerPlay.canvas);
      if (pointerPlay.speak && pointed) announce(describePoint(pointed, info));
      return;
    }
    const canvas = document.activeElement;
    if (!(canvas instanceof HTMLCanvasElement)) return;
    if (focusingCanvas === canvas) return;
    const chart = window.Chart && window.Chart.getChart(canvas);
    if (!chart) return;
    const custom = (info && info.point && info.point.custom) || {};
    const index = custom.index !== undefined ? custom.index : info && info.index;
    playedSinceFocus.add(canvas);
    lastPlayedIndex.set(canvas, typeof index === "number" ? index : 0);
    reportCount += 1;
    if (suppressAnnounce) return;
    announce(describePoint(chart, info));
  }

  /**
   * The y range to give Chart2Music when every value is equal and the chart sets no y range
   * of its own (the library divides by max - min, so an equal-values chart throws on every
   * key press). Any other chart gets undefined, so nothing changes for it. It is read through
   * a getter on the plugin's `axes` default (see applyPluginOptions): Chart.js builds a
   * plugin's hook options before any hook runs and never evaluates function values, so
   * neither a function-valued default nor a write into the chart's own options is seen.
   */
  function equalValueAxes(chart) {
    if (!chart || !chart.data || !Array.isArray(chart.data.datasets)) return undefined;
    const y = chart.options && chart.options.scales && chart.options.scales.y;
    if (y && (y.min !== undefined || y.max !== undefined)) return undefined;
    const values = [];
    chart.data.datasets.forEach((dataset) => {
      (dataset.data || []).forEach((raw) => {
        const v = raw && typeof raw === "object" && !Array.isArray(raw) ? raw.y : raw;
        if (typeof v === "number" && Number.isFinite(v)) values.push(v);
      });
    });
    if (values.length === 0 || values.some((v) => v !== values[0])) return undefined;
    const v = values[0];
    const log = y && y.type === "logarithmic" && v > 0;
    return {
      y: {
        minimum: log ? v / CONFIG.EQUAL_RANGE_LOG_FACTOR : v - CONFIG.EQUAL_RANGE_HALF_WIDTH,
        maximum: log ? v * CONFIG.EQUAL_RANGE_LOG_FACTOR : v + CONFIG.EQUAL_RANGE_HALF_WIDTH,
      },
    };
  }

  function onPluginError(message) {
    const chart = initChart;
    if (chart) {
      if (warned.has(chart)) return;
      warned.add(chart);
    }
    logWarn("Chart sound is not available for this chart:", message);
  }

  // =========================================================================
  // Guard plugin: runs after chartjs2music on every new chart
  // =========================================================================

  const guardPlugin = {
    id: CONFIG.GUARD_ID,
    beforeInit(chart) {
      if (isExcluded(chart.canvas)) {
        keepPluginOff(chart);
        return;
      }
      if (isUnsupportedType(chart)) {
        bubbleOff.add(chart);
        keepPluginOff(chart);
        return;
      }
      initChart = chart;
      // A canvas reused for a new chart goes back to its true original first.
      if (readPrev(chart.canvas)) restore(chart.canvas, CONFIG.STATE.OFF);
      snapshot(chart.canvas);
    },
    // A chart whose type changes on update() loses or gains sound to match (and its box, below).
    beforeUpdate(chart) {
      if (isExcluded(chart.canvas)) return;
      if (isUnsupportedType(chart)) {
        if (bubbleOff.has(chart)) return;
        bubbleOff.add(chart);
        if (chart.canvas.getAttribute(CONFIG.ATTR_STATE) === CONFIG.STATE.ON) {
          restore(chart.canvas, CONFIG.STATE.OFF);
        }
        keepPluginOff(chart);
        return;
      }
      if (!bubbleOff.has(chart)) return;
      bubbleOff.delete(chart);
      const plugins = chart.config.options && chart.config.options.plugins;
      if (plugins && plugins[CONFIG.PLUGIN_ID] === false) delete plugins[CONFIG.PLUGIN_ID];
      if (chart._plugins && typeof chart._plugins.invalidate === "function") chart._plugins.invalidate();
      // Attach after this update has finished, not inside it.
      setTimeout(() => {
        if (isEnabled() && !isUnsupportedType(chart)) attachChart(chart);
      }, CONFIG.PAGE_REPLAY_DELAY_MS);
    },
    afterInit(chart) {
      if (isExcluded(chart.canvas) || bubbleOff.has(chart)) return;
      if (isEnabled()) {
        mark(chart);
      } else {
        noteAddedLabel(chart.canvas);
        restore(chart.canvas, CONFIG.STATE.OFF);
      }
      initChart = null;
    },
    // SON-14: Chart.js sets chart.canvas to null BEFORE it notifies afterDestroy, so the work is done here, while the canvas is still there.
    // Nothing of ours outlives the chart: the pointer listeners, the hint span and the Chart2Music instance all go.
    beforeDestroy(chart) {
      const canvas = chart.canvas;
      if (!canvas) return;
      removePointerRoute(canvas);
      instances.delete(canvas);
      const prev = readPrev(canvas);
      if (prev) removeHint(canvas, prev);
    },
  };

  // =========================================================================
  // Public API
  // =========================================================================

  function applyPluginOptions(Chart) {
    const plugins = Chart.defaults.plugins;
    plugins[CONFIG.PLUGIN_ID] = Object.assign(plugins[CONFIG.PLUGIN_ID] || {}, {
      options: { enableSpeech: false, onFocusCallback, hertzes: TONE_HERTZ },
      errorCallback: onPluginError,
      lang: CONFIG.LANGUAGE,
    });
    // The equal-values range, read for the chart being created or updated right now.
    Object.defineProperty(plugins[CONFIG.PLUGIN_ID], "axes", {
      get: () => equalValueAxes(initChart),
      // Chart.register merges the plugin's own defaults into this object and must not throw.
      set: () => {},
      enumerable: true,
      configurable: true,
    });
  }

  function liveCharts() {
    const Chart = window.Chart;
    return Array.from(document.querySelectorAll("canvas"))
      .map((canvas) => Chart.getChart(canvas))
      .filter(Boolean);
  }

  // =========================================================================
  // Lazy load of the vendored files (SON-6: only when sound is first turned on)
  // =========================================================================

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = src;
      el.async = false;
      el.onload = () => resolve();
      el.onerror = () => reject(new Error("Could not load " + src));
      document.head.appendChild(el);
    });
  }

  /** Resolves when the plugin global exists. Already there (a page that loads it itself): no request. */
  function ensureVendored() {
    if (window.chartjs2music) return Promise.resolve();
    if (vendorPromise) return vendorPromise;
    // SON-13: after the library (first file) and before the plugin (second), keep each canvas's instance.
    vendorPromise = CONFIG.VENDOR_FILES.reduce(
      (chain, file) => chain.then(() => loadScript(vendorBase + file)).then(captureInstances),
      Promise.resolve(),
    ).catch((e) => {
      vendorPromise = null;
      throw e;
    });
    return vendorPromise;
  }

  // =========================================================================
  // The "Chart sound" checkbox (SON-6): one setting for the page, shown on every chart toolbar
  // =========================================================================

  function allSwitches() {
    return Array.from(document.querySelectorAll("input[" + CONFIG.SWITCH_ATTR + "]"));
  }

  /** Set every box to match. Setting .checked from script speaks nothing and fires no change event. */
  function syncSwitches(on) {
    allSwitches().forEach((box) => {
      if (box.checked !== on) box.checked = on;
    });
  }

  function onSwitchChange(event) {
    const on = event.target.checked;
    syncSwitches(on);
    if (on) enable();
    else disable();
  }

  /**
   * Build the checkbox, its label and its hidden description for a chart toolbar.
   * Starts ticked only when the remembered setting is on. No announcement: the screen
   * reader already speaks "checked" or "not checked".
   */
  function createSwitch() {
    switchCounter += 1;
    const id = CONFIG.SWITCH_ID_PREFIX + switchCounter;
    const descId = id + CONFIG.SWITCH_DESC_SUFFIX;

    const wrap = document.createElement("span");
    wrap.className = CONFIG.SWITCH_CLASS; // styled by main.css (.chart-sound-switch)

    const box = document.createElement("input");
    box.type = "checkbox";
    box.id = id;
    box.setAttribute(CONFIG.SWITCH_ATTR, "");
    box.setAttribute("aria-describedby", descId);
    box.checked = isEnabled();
    box.addEventListener("change", onSwitchChange);

    const label = document.createElement("label");
    label.setAttribute("for", id);
    label.textContent = CONFIG.SWITCH_LABEL;

    const description = document.createElement("span");
    description.id = descId;
    description.className = CONFIG.HINT_CLASS;
    description.textContent = CONFIG.SWITCH_DESCRIPTION;

    wrap.append(box, label, description);
    switchRecords.add({ wrap, parent: null, next: null });
    return wrap;
  }

  /**
   * SON-10: the chart a toolbar's Chart sound box belongs to: the first ancestor of the toolbar
   * that holds a drawn chart's canvas (toolbar and canvas share one chart container).
   */
  function chartForToolbar(host) {
    for (let el = host; el && el !== document.body; el = el.parentElement) {
      const canvases = el.querySelectorAll ? el.querySelectorAll("canvas") : [];
      for (const canvas of canvases) {
        const chart = window.Chart && window.Chart.getChart(canvas);
        if (chart) return chart;
      }
    }
    return null;
  }

  /**
   * SON-10 (owner ruling 18, B): leave the Chart sound box out of a bubble chart's toolbar, and
   * put it back if the chart stops being a bubble chart. Boxes whose toolbar is gone are forgotten.
   */
  function syncSwitchPlacement() {
    switchRecords.forEach((rec) => {
      const host = rec.wrap.isConnected ? rec.wrap.parentElement : rec.parent;
      if (!host || !host.isConnected) {
        if (!rec.wrap.isConnected && rec.parent) switchRecords.delete(rec);
        return;
      }
      const chart = chartForToolbar(host);
      if (!chart) return;
      if (isUnsupportedType(chart)) {
        if (!rec.wrap.isConnected) return;
        rec.parent = host;
        rec.next = rec.wrap.nextSibling;
        rec.wrap.remove();
        return;
      }
      if (rec.wrap.isConnected) return;
      host.insertBefore(rec.wrap, rec.next && rec.next.parentNode === host ? rec.next : null);
      const box = rec.wrap.querySelector("input[" + CONFIG.SWITCH_ATTR + "]");
      if (box && box.checked !== isEnabled()) box.checked = isEnabled();
    });
  }

  /** Runs on every chart, sound on or off, so the box is right before anyone turns sound on. */
  const switchPlacementPlugin = {
    id: CONFIG.SWITCH_PRUNE_PLUGIN_ID,
    afterInit: syncSwitchPlacement,
    afterUpdate: syncSwitchPlacement,
  };

  function watchToolbars() {
    const Chart = window.Chart;
    if (Chart && !Chart.registry.plugins.get(CONFIG.SWITCH_PRUNE_PLUGIN_ID)) {
      Chart.register(switchPlacementPlugin);
    }
    // A toolbar is built just before it is inserted, sometimes after its chart is drawn.
    let pending = false;
    new MutationObserver(() => {
      if (pending || switchRecords.size === 0) return;
      pending = true;
      setTimeout(() => {
        pending = false;
        syncSwitchPlacement();
      }, CONFIG.PAGE_REPLAY_DELAY_MS);
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  /** Sound could not be turned on: put the setting and every box back, and tell the person once. */
  function failEnable(reason) {
    logError("Chart sound could not be turned on", reason);
    storeEnabled(false);
    syncSwitches(false);
    if (typeof window.notifyError === "function") window.notifyError(CONFIG.LOAD_ERROR_TEXT);
    return false;
  }

  /** Turn sound on for the page. Resolves true once every chart drawn so far is attached. */
  function enable() {
    const Chart = window.Chart;
    if (!Chart) return Promise.resolve(failEnable("Chart.js is not loaded"));
    storeEnabled(true);
    syncSwitches(true);
    return ensureVendored().then(
      () => (isEnabled() ? attach(Chart) : false),
      (e) => failEnable(e),
    );
  }

  function attach(Chart) {
    const plugin = window.chartjs2music;
    if (!plugin) return failEnable("the chart2music plugin did not define chartjs2music");

    applyPluginOptions(Chart);
    if (!Chart.registry.plugins.get(CONFIG.PLUGIN_ID)) Chart.register(plugin);
    // Registering can reset plugin defaults, so apply them again afterwards.
    applyPluginOptions(Chart);
    if (!Chart.registry.plugins.get(CONFIG.GUARD_ID)) Chart.register(guardPlugin);

    liveCharts().forEach(attachChart);
    logInfo("Chart sound is on");
    return true;
  }

  /** Attach sound to one chart already drawn (an excluded or bubble chart is only kept clear of the plugin). */
  function attachChart(chart) {
    const canvas = chart.canvas;
    if (isExcluded(canvas)) {
      keepPluginOff(chart);
      return;
    }
    if (isUnsupportedType(chart)) {
      bubbleOff.add(chart);
      keepPluginOff(chart);
      return;
    }
    if (canvas.getAttribute(CONFIG.ATTR_STATE) === CONFIG.STATE.ON) return;
    snapshot(canvas);
    initChart = chart;
    try {
      // The plugin attaches in afterDatasetUpdate when the update carries a mode.
      chart.update(CONFIG.UPDATE_MODE);
    } catch (e) {
      logDebug("Chart update threw while attaching sound", e);
    }
    mark(chart);
    initChart = null;
  }

  function disable() {
    storeEnabled(false);
    syncSwitches(false);
    document
      .querySelectorAll("canvas[" + CONFIG.ATTR_STATE + '="' + CONFIG.STATE.ON + '"]')
      .forEach((canvas) => restore(canvas, CONFIG.STATE.OFF));
    logInfo("Chart sound is off");
    return true;
  }

  function onLoad() {
    if (loadHandled) return;
    loadHandled = true;
    if (isEnabled()) enable();
  }

  watchToolbars();

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", onLoad);
  } else {
    onLoad();
  }

  window.ChartSonification = Object.freeze({ isEnabled, enable, disable, createSwitch });
})();
