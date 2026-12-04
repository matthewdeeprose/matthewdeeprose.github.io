/**
 * Helpers that every chart family shares.
 *
 * This file exports six small functions: countWord, capitalise, modelCore,
 * joinRuns, compensatedSum and repeatKey. The xychart, pie and radar builders
 * all call them.
 *
 * It reads window.ChartDescribeText and window.ChartDescribeModel when a
 * function runs, never when the file loads. So the order of loading is:
 * text.js, model.js, this file, the three family files (charts-xychart.js,
 * charts-pie.js, charts-radar.js), then charts.js.
 *
 * The file exports itself as window.ChartDescribeChartsShared. In Node it also
 * sets module.exports.
 */
(function (root) {
  // Logging configuration (inside module scope)
  const LOG_LEVELS = {
    ERROR: 0,
    WARN: 1,
    INFO: 2,
    DEBUG: 3,
  };

  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  // Current logging level - can be modified at runtime
  let currentLogLevel = DEFAULT_LOG_LEVEL;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= currentLogLevel;
  }

  function logError(message, ...args) {
    if (shouldLog(LOG_LEVELS.ERROR)) {
      console.error(`[Chart Describe Charts Shared] ERROR: ${message}`, ...args);
    }
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Chart Describe Charts Shared] WARN: ${message}`, ...args);
    }
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Chart Describe Charts Shared] INFO: ${message}`, ...args);
    }
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Chart Describe Charts Shared] DEBUG: ${message}`, ...args);
    }
  }

  // ---------------------------------------------------------------------
  // The shared text helpers, resolved AT CALL TIME and never cached
  // ---------------------------------------------------------------------
  //
  // A capture of window.ChartDescribeText at load time would stay undefined
  // for good if this file ever ran before text.js. Looking it up on each call
  // costs one property read and cannot go stale. If text.js is missing, the
  // first call throws a TypeError. It never returns wrong text.

  /**
   * The shared text helpers (formatList, capitalize, narrationNumber,
   * escapeHtml), resolved at call time.
   * @returns {Object} ChartDescribeText
   */
  function textCore() {
    return root.ChartDescribeText;
  }

  /**
   * Narration count: words for zero to nine, digits from 10 upwards.
   * @param {number} value - The count
   * @returns {string} The count as it is spoken
   */
  function countWord(value) {
    return textCore().narrationNumber(value);
  }

  /**
   * Capitalise the first character and leave the rest alone. Text that the
   * chart's author wrote is never re-cased. Chart.js lowercases aggressively,
   * and this code deliberately does not.
   * @param {string} text - The sentence opening
   * @returns {string} The capitalised sentence opening
   */
  function capitalise(text) {
    return textCore().capitalize(text);
  }

  /**
   * The model helpers (the run, block and description builders), looked up on each
   * call for the same reason as textCore(): a load-time capture would stay
   * undefined if this file ever ran before model.js.
   * @returns {Object} ChartDescribeModel
   */
  function modelCore() {
    return root.ChartDescribeModel;
  }

  /**
   * Join lists of runs into one list, the way textCore().formatList joins
   * strings. Each entry is a list of runs. The words between entries are
   * ordinary text runs. Zero entries give no runs. One entry gives itself.
   * Two entries are joined by " and ". Three or more are joined by commas with
   * an Oxford comma. The function joins runs, not HTML strings, so the
   * renderer can escape the author's text once, in one place.
   * @param {Array<Array>} entries - One list of runs for each item
   * @returns {Array} The joined runs
   */
  function joinRuns(entries) {
    const { text } = modelCore();
    if (entries.length === 0) return [];
    if (entries.length === 1) return entries[0];
    if (entries.length === 2) return [...entries[0], text(" and "), ...entries[1]];

    const runs = [];
    entries.slice(0, -1).forEach((entry, index) => {
      if (index > 0) runs.push(text(", "));
      runs.push(...entry);
    });
    runs.push(text(", and "), ...entries[entries.length - 1]);
    return runs;
  }

  // ---------------------------------------------------------------------
  // Sums and repeat keys
  // ---------------------------------------------------------------------
  //
  // Both were copied, byte for byte, into the xychart, pie and radar builders and
  // kept equal by a hash check. They live here once. A builder calls them through
  // its own one-line wrapper, so each still resolves this file at call time.

  /**
   * The sum of a list of numbers, with Neumaier's compensation: the low part that each addition
   * drops is kept and added back at the end, so a small value beside a huge one is not lost
   * (1e16 + 1 + 1 gives 10000000000000002, not 1e16). A sum that is not finite is returned exactly
   * as a plain sum gives it, so an overflow is still seen as one.
   * @param {number[]} values - The numbers to add
   * @returns {number} The sum
   */
  function compensatedSum(values) {
    let sum = 0;
    let compensation = 0;
    for (const value of values) {
      const next = sum + value;
      // The low-order part that this addition rounded away, from whichever operand is larger.
      compensation +=
        Math.abs(sum) >= Math.abs(value) ? sum - next + value : value - next + sum;
      sum = next;
    }
    return Number.isFinite(sum) ? sum + compensation : sum;
  }

  // Two invisible characters that change what a name draws, so the repeat key keeps them where they do: a zero-width joiner between two
  // pictographs (a family of three is not three people side by side) and the tag characters after a pictograph (the flags of England,
  // Scotland and Wales are tags after a black flag). One at the edge of a name, or beside a letter, is junk and is removed.
  const KEY_PICTOGRAPH = String.raw`\p{Extended_Pictographic}`;
  const KEY_TAGS = String.raw`[\u{E0020}-\u{E007F}]`;
  const KEY_KEPT = String.raw`(?:(?<=${KEY_PICTOGRAPH}️?)‍(?=${KEY_PICTOGRAPH})|(?<=${KEY_PICTOGRAPH}${KEY_TAGS}*)${KEY_TAGS})`;

  // One set of patterns for each builder's own pair of strings: the characters that draw as nothing (invisibleOne) and the ones among
  // them that Chromium draws as ink (drawnMarks). Each builder keeps those two strings, because it uses them for more than this key.
  const REPEAT_KEY_PATTERNS = new WeakMap();

  /**
   * The patterns that repeatKey uses for one pair of strings, made once and kept.
   * @param {{invisibleOne: string, drawnMarks: string}} parts - The builder's INVISIBLE_ONE and DRAWN_MARKS
   * @returns {{invisible: RegExp, edges: RegExp, run: RegExp}} The three patterns
   */
  function repeatKeyPatterns(parts) {
    let patterns = REPEAT_KEY_PATTERNS.get(parts);
    if (patterns) return patterns;
    // The repeat key removes every invisible character, at the ends and inside, before the name is composed (NFC), except white space
    // (a gap a reader sees) and the characters kept above. U+FEFF is white space to JavaScript and draws as nothing, so it goes too.
    const invisible = new RegExp(`\\uFEFF|(?!\\s)(?!${KEY_KEPT})${parts.invisibleOne}`, "gu");
    // White space the picture does not draw as ink (U+1680, the Ogham space mark, is drawn and so stays a character).
    const space = String.raw`(?:(?!${parts.drawnMarks})\s)+`;
    patterns = {
      invisible,
      edges: new RegExp(`^${space}|${space}$`, "gu"),
      run: new RegExp(space, "gu"),
    };
    REPEAT_KEY_PATTERNS.set(parts, patterns);
    return patterns;
  }

  /**
   * The key two names repeat on, so that names which look and sound the same are a repeat: the invisible characters are removed (bar the
   * kept ones above), the name is composed one way (NFC), white space at its ends is dropped, and every run of white space inside it
   * (no-break, thin, em or ideographic space, tab, line break, two spaces) reads as one space, so "New York" and "New  York" are one
   * name and "New York" and "NewYork" stay two. Case and lookalike letters are kept, so "North" and "NORTH" stay two names.
   * @param {string} name - A segment, axis or series name
   * @param {{invisibleOne: string, drawnMarks: string}} parts - The calling builder's INVISIBLE_ONE and DRAWN_MARKS, one object for good
   * @returns {string} The key
   */
  function repeatKey(name, parts) {
    const { invisible, edges, run } = repeatKeyPatterns(parts);
    return String(name).replace(invisible, "").normalize("NFC").replace(edges, "").replace(run, " ");
  }

  logInfo("Shared chart helpers initialised successfully");

  const api = {
    countWord,
    capitalise,
    modelCore,
    joinRuns,
    compensatedSum,
    repeatKey,
  };

  root.ChartDescribeChartsShared = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
