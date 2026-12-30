/**
 * Chart description builders: the pie family.
 *
 * This file exports buildPieModel and keeps everything that function needs.
 * It serves pie, doughnut and polar-area charts. It exports itself as
 * window.ChartDescribePie. In Node it also sets module.exports.
 *
 * It reads the helpers in charts-shared.js when a function runs, never when
 * the file loads. It needs text.js, model.js and charts-shared.js to load
 * before it. charts.js is the front door that callers use.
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
      console.error(`[Chart Describe Pie] ERROR: ${message}`, ...args);
    }
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Chart Describe Pie] WARN: ${message}`, ...args);
    }
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Chart Describe Pie] INFO: ${message}`, ...args);
    }
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Chart Describe Pie] DEBUG: ${message}`, ...args);
    }
  }

  // ---------------------------------------------------------------------
  // The shared helpers, resolved AT CALL TIME and never cached
  // ---------------------------------------------------------------------
  //
  // A module-scope capture would read undefined permanently if this file ran
  // before charts-shared.js. Resolving at call time costs one property read and cannot
  // go stale, so load order between the chart-describe files cannot matter.

  /**
   * ChartDescribeChartsShared: from the global when present, otherwise (Node only) from
   * ./charts-shared.js. Throws if neither exists, so a missing file fails loudly rather
   * than returning wrong text.
   * @returns {Object} ChartDescribeChartsShared
   */
  function shared() {
    if (root.ChartDescribeChartsShared) return root.ChartDescribeChartsShared;
    if (typeof require === "function") return require("./charts-shared.js");
    throw new Error("ChartDescribeChartsShared is not loaded");
  }

  /** The shared `countWord` (charts-shared.js), resolved at call time. */
  function countWord(value) {
    return shared().countWord(value);
  }

  /** The shared `modelCore` (charts-shared.js), resolved at call time. */
  function modelCore() {
    return shared().modelCore();
  }

  /** The shared `joinRuns` (charts-shared.js), resolved at call time. */
  function joinRuns(entries) {
    return shared().joinRuns(entries);
  }

  // ---------------------------------------------------------------------
  // Pie chart builders
  // ---------------------------------------------------------------------
  //
  // These builders describe pie, doughnut and polar-area charts, so every
  // adapter speaks about them with one voice. escapeHtml and formatList come
  // from ChartDescribeText through textCore(). Change a sentence only on
  // purpose, because the goldens in test/ pin the wording.
  //
  // The chart they describe is a list of { name, value } segments.

  /**
   * Render a segment value or total at the precision the author wrote it
   *
   * An integer renders bare, so a count of 142 is not read out as "142.0";
   * a value the author wrote with decimals renders exactly as the number
   * holds it. This is the single choke point for VALUE rendering, so no call
   * site can impose a fixed precision on its own.
   *
   * PERCENTAGES do not come through here. They are computed rather than
   * authored, and one decimal place is the right precision for them, so they
   * keep their own toFixed(1).
   *
   * @param {number} value - The segment value or total
   * @returns {string} The value as text, with no imposed precision
   */
  function formatValue(value) {
    const written = String(value);
    // JavaScript switches to exponent form at 1e21 and above, and at 1e-7 and below.
    const parts = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(written);
    if (!parts) return written;
    const [, sign, whole, fraction = "", exponent] = parts;
    const digits = whole + fraction;
    const point = whole.length + Number(exponent);
    if (point <= 0) return `${sign}0.${"0".repeat(-point)}${digits}`;
    if (point >= digits.length) return sign + digits + "0".repeat(point - digits.length);
    return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
  }

  // A share this close to a simple fraction IS that fraction: the sum of
  // authored decimals carries floating-point noise (1/3 of 0.3 is not 0.1).
  const FRACTION_TOLERANCE = 1e-12;
  const SIGNIFICANT_DIGITS = 12;
  // A total with a whole part this long needs more digits to keep its fraction.
  // Float noise from adding values sits beyond the fifteenth digit.
  const LARGE_TOTAL_WHOLE_DIGITS = 12;
  const LARGE_TOTAL_DIGITS = 15;
  // A share that prints as 0.0% but is above zero reads as this instead.
  const BELOW_ONE_TENTH = "less than 0.1%";
  // A share below the whole that prints as 100.0% reads as this instead.
  const ABOVE_99_9 = "more than 99.9%";

  // One emptiness test for every name AND every title (shared across the three files): white space,
  // Unicode format characters, every character Unicode marks Default_Ignorable_Code_Point (combining grapheme
  // joiner, Hangul fillers, Khmer vowel inherents, Mongolian selectors, variation selectors, tag characters),
  // and the Braille blank (which draws as nothing but is not default-ignorable). The C0 and C1 controls and U+180F are NOT in the
  // set: Chromium draws or advances them, so a name made of them is something a sighted reader sees.
  const INVISIBLE_CHARS = "[\\s\\p{Cf}\\p{Default_Ignorable_Code_Point}\\u2800\\u001D\\u007F]";
  // Characters in the invisible set that Chromium nonetheless draws as ink: U+180F (Mongolian free variation
  // selector four) and the 37 that leave a mark when drawn alone (the Arabic and Syriac number signs, the Ogham space mark, the
  // interlinear annotation anchors, the Kaithi number signs, the Egyptian and shorthand format controls). They are excluded where the
  // class is used, so a name made of one is a name. The 28 members that only advance the line stay in the set.
  const DRAWN_MARKS = String.raw`[\u180F\u{600}-\u{605}\u{6DD}\u{70F}\u{890}-\u{891}\u{8E2}\u{1680}\u{FFF9}-\u{FFFB}\u{110BD}\u{110CD}\u{13430}-\u{1343F}\u{1BCA0}-\u{1BCA3}]`;
  const INVISIBLE_ONE = `(?:(?!${DRAWN_MARKS})${INVISIBLE_CHARS})`;
  const BLANK_TEXT = new RegExp(`^${INVISIBLE_ONE}*$`, "u");
  const BLANK_EDGES = new RegExp(`^${INVISIBLE_ONE}+|${INVISIBLE_ONE}+$`, "gu");

  /** The noun for a count: "category" for one, "categories" otherwise. */
  /** True when the author gave a title: not undefined, null, empty or only spaces. A title of 0 counts. */
  function hasTitle(title) {
    return title !== undefined && title !== null && !BLANK_TEXT.test(String(title));
  }

  function categoryNoun(count) {
    return count === 1 ? "category" : "categories";
  }

  /**
   * A total with float noise removed: twelve significant digits, unless it is
   * a whole number, which is written as it is. A total with twelve or
   * more whole digits keeps fifteen, so its fraction survives. A rounding that
   * would overflow (a finite sum near the largest number) keeps the unrounded total.
   */
  function cleanTotal(total, places = 0) {
    // A whole-number total needs no rounding: formatValue prints every digit, and from 2^53 every
    // double is a whole number, so there is no fraction or noise to remove. A total that reaches the
    // next line is below 2^53, so its whole part never prints in exponent form.
    if (Number.isInteger(total)) {
      return total;
    }
    const wholeDigits = String(Math.trunc(Math.abs(total))).length;
    // The finest decimal place any value carries is exact in the sum while the whole part and those places
    // fit in fifteen digits, so the total is written to that place and no noise digit survives.
    if (wholeDigits + places <= LARGE_TOTAL_DIGITS) {
      return Number(total.toFixed(places));
    }
    const digits =
      wholeDigits >= LARGE_TOTAL_WHOLE_DIGITS
        ? LARGE_TOTAL_DIGITS
        : SIGNIFICANT_DIGITS;
    const rounded = Number(total.toPrecision(digits));
    return Number.isFinite(rounded) ? rounded : total;
  }

  // The most digits a PRINTED exact decimal total may carry. A double holds fifteen digits for certain and a sixteenth in many
  // cases, so a total of sixteen digits or fewer is written exactly; a longer one keeps the rounding above. Only the printed
  // total is capped: a share is tested against the whole sum, however many digits it has.
  const EXACT_TOTAL_MAX_DIGITS = 16;
  // A whole-number total prints exactly up to the longest whole number JavaScript writes in plain digits (below 1e21, 21 digits).
  // The limits, recorded here beside the sixteen-digit one: from 1e21 up, in a value or in the sum, the total keeps the nearest-double
  // print above; and each value is read as the double it is (a typed 9007199254740993 is already 9007199254740992), so the sum is of the
  // values as they print, not of every digit a person typed.
  const WHOLE_TOTAL_MAX_DIGITS = 21;

  /**
   * The sum of the values exactly as they are written, with no limit on its length, so a share can be tested against it.
   * Each value is read from its own text (formatValue) and added as a whole number of its finest place.
   * Returns null when a value is not plain digits (not finite).
   * @param {Array<{value: number}>} segments - The segments
   * @returns {{text: string, places: number}|null} The sum as text and the finest decimal place any value carries, or null
   */
  function exactSum(segments) {
    const parts = [];
    let places = 0;
    for (const segment of segments) {
      const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(formatValue(segment.value));
      if (!match) return null;
      const [, sign, whole, fraction = ""] = match;
      parts.push({ sign, whole, fraction });
      places = Math.max(places, fraction.length);
    }
    const sum = parts.reduce((running, { sign, whole, fraction }) => {
      const scaled = BigInt(whole + fraction.padEnd(places, "0"));
      return sign ? running - scaled : running + scaled;
    }, 0n);
    if (places === 0) return { text: sum.toString(), places };
    const digits = (sum < 0n ? -sum : sum).toString().padStart(places + 1, "0");
    const written = `${digits.slice(0, -places)}.${digits.slice(-places)}`.replace(/\.?0+$/, "");
    return { text: sum < 0n ? `-${written}` : written, places };
  }

  /**
   * The exact sum, whole or decimal, as text, for testing a share.
   * @param {Array<{value: number}>} segments - The segments
   * @returns {string|null} The sum as text, or null when a value is not plain digits
   */
  function exactDecimalSum(segments) {
    const sum = exactSum(segments);
    return sum === null ? null : sum.text;
  }

  /**
   * The total as the exact sum when it is short enough to print: it is never smaller than one of its own parts and carries
   * no float noise. A pie of whole numbers prints the sum of the values as they are written, up to 21 digits, because above 2^53
   * the nearest double is not that sum. Returns null when there is no exact sum, a whole-number value or sum is 1e21 or more
   * (more than 21 digits: the total keeps the nearest-double print), or a decimal sum needs more than sixteen digits.
   * @param {Array<{value: number}>} segments - The segments
   * @returns {string|null} The total as text, or null
   */
  function exactDecimalTotal(segments) {
    const sum = exactSum(segments);
    if (sum === null) return null;
    if (sum.places === 0) {
      const fits = (digits) => digits.replace(/^-/, "").length <= WHOLE_TOTAL_MAX_DIGITS;
      return fits(sum.text) && segments.every((segment) => fits(formatValue(segment.value))) ? sum.text : null;
    }
    const written = sum.text;
    // Count the digits that matter: not the sign, not the leading zeros, not the point.
    if (written.replace(/^-/, "").replace(/^0?\.?0*/, "").replace(".", "").length > EXACT_TOTAL_MAX_DIGITS) return null;
    return written;
  }

  // A total that falls back to the nearest-double print can differ from the sum of the values as written, at any size: a double above
  // 2^53 cannot hold a sum that has a fraction, and below it the rounding of cleanTotal drops the digits a longer sum has. It then reads
  // "about", as a share that is not exact does.

  /**
   * The text of the total: the exact sum when it is short enough to print, otherwise the nearest-double print, led by "about" when that
   * print is not the sum of the values as written.
   * @param {Array<{value: number}>} segments - The segments
   * @param {number} total - The sum of the values as a double
   * @returns {string} The total as text
   */
  function totalText(segments, total) {
    const exact = exactDecimalTotal(segments);
    if (exact !== null) return exact;
    const printed = formatValue(cleanTotal(total, finestDecimalPlaces(segments)));
    const written = exactDecimalSum(segments);
    return written !== null && written !== printed ? "about " + printed : printed;
  }

  /**
   * A value as a BigInt when the digits it prints as are a whole number, so a share of it can be worked out exactly. A double above
   * 2^53 prints as the shortest digits that read back as it, and those digits are the value the reader sees; a value of 1e21 or more
   * prints in full (formatValue). Returns null when the value has a fraction or is not finite. A BigInt passes through.
   * @param {number|bigint} value - The value
   * @returns {bigint|null} The value as a whole number, or null
   */
  function wholeValue(value) {
    if (typeof value === "bigint") return value;
    const match = /^-?\d+$/.exec(formatValue(value));
    return match ? BigInt(match[0]) : null;
  }

  /**
   * The sum of the values as a BigInt when every value prints as a whole number, so a share can be worked out exactly at any total:
   * above 2^53 the sum of doubles is not the sum, and a value above 2^53 is the digits it prints as. Returns null when any value has
   * a fraction or is not finite.
   * @param {Array<{value: number}>} segments - The segments
   * @returns {bigint|null} The exact sum, or null
   */
  function exactWholeSum(segments) {
    let running = 0n;
    for (const segment of segments) {
      const whole = wholeValue(segment.value);
      if (whole === null) return null;
      running += whole;
    }
    return running;
  }

  /** The shared `compensatedSum` (charts-shared.js), resolved at call time. */
  function compensatedSum(values) {
    return shared().compensatedSum(values);
  }

  /** The most decimal places any segment value is written with. */
  function finestDecimalPlaces(segments) {
    return segments.reduce((finest, segment) => {
      const text = formatValue(segment.value);
      const point = text.indexOf(".");
      return point < 0 ? finest : Math.max(finest, text.length - point - 1);
    }, 0);
  }

  /** True when any segment is below zero, so its share of a pie has no meaning. */
  function hasNegativeValue(segments) {
    return segments.some((segment) => segment.value < 0);
  }

  /** True when shares can be stated: no negative value, and a total above zero. */
  function sharesAreStated(segments, total) {
    return total > 0 && !hasNegativeValue(segments);
  }

  // How close twice a scaled share must sit to an odd whole number to count as a half, in steps between neighbouring doubles
  // at that number. A share is one division and a few multiplications from its two sums, so it is off by a few steps at most;
  // an absolute tolerance would take a share that really sits beside a boundary (20.04999999999%) for the boundary.
  const HALF_STEPS = 4;

  /**
   * A number rounded to a count of decimal places, halves away from zero (the radar's helper).
   * @param {number} number - The number to round
   * @param {number} places - Decimal places to keep
   * @returns {number} The rounded number
   */
  function roundHalfAwayFromZero(number, places) {
    const scale = 10 ** places;
    const magnitude = Math.abs(number) * scale;
    const twice = magnitude * 2;
    const nearestTwice = Math.round(twice);
    const isHalf =
      Math.abs(twice - nearestTwice) <= HALF_STEPS * Number.EPSILON * twice && nearestTwice % 2 === 1;
    const roundedMagnitude = isHalf ? (nearestTwice + 1) / 2 : Math.round(magnitude);
    const rounded = (Math.sign(number) * roundedMagnitude) / scale;
    return rounded === 0 ? 0 : rounded;
  }

  /**
   * A value's share of the total, as a percentage to one decimal place, halves away from zero. A value that prints as a whole
   * number (or a BigInt sum of such values) over a whole total has an exact share, so it is worked out exactly: the total
   * is wholeTotal when the caller has the exact sum (exactWholeSum). A pie with a decimal value is worked out the same way from the
   * digits every value prints as, scaled to the finest place any of them carries (exactTotal, from exactDecimalSum): the share is
   * a division of two whole numbers, never of two doubles. Only a pie with no exact sum (a value that is not finite) keeps the
   * double total, when that is a safe integer, and the tolerance above.
   * @param {number|bigint|string} value - The value, an exact whole sum of values, or an exact decimal sum as text
   * @param {number} total - The total as a number
   * @param {bigint|null} [wholeTotal] - The exact whole sum, or null
   * @param {string|null} [exactTotal] - The exact decimal sum as text (exactDecimalSum), or null
   * @returns {number} The share in percent, to one decimal place
   */
  function roundedShare(value, total, wholeTotal = null, exactTotal = null) {
    const decimal = wholeTotal === null ? scaledAgainstTotal(value, exactTotal) : null;
    if (decimal !== null && decimal.all > 0n) {
      return Number((decimal.one * 2000n + decimal.all) / (2n * decimal.all)) / 10;
    }
    const whole = wholeTotal ?? (Number.isSafeInteger(total) ? BigInt(total) : null);
    const exact = wholeValue(value);
    if (whole !== null && exact !== null && whole > 0n && exact >= 0n) {
      return Number((exact * 2000n + whole) / (2n * whole)) / 10;
    }
    return roundHalfAwayFromZero((Number(value) / total) * 100, 1);
  }

  /**
   * A percentage as narration: one decimal place, except that a non-zero share
   * which would print as 0.0% reads "less than 0.1%".
   */
  function formatPercentage(value, total, wholeTotal = null, exactTotal = null) {
    // Halves round away from zero, as the radar's averages do: 86.1 of 168 is 51.25% and reads 51.3%.
    const text = roundedShare(value, total, wholeTotal, exactTotal).toFixed(1);
    if (value > 0 && text === "0.0") return BELOW_ONE_TENTH;
    // With the exact sum the value is compared as the digits it prints as, so a value above 2^53 is not read as its double.
    if (text !== "100.0") return text + "%";
    // A part below the whole never reads 100.0%. The comparison uses the sum of the digits the values print as when there is one,
    // because the double total can have lost a small second value (1e15 and 0.01).
    const belowExactly = wholeTotal === null ? decimalIsBelowTotal(value, exactTotal) : null;
    const belowWhole = belowExactly ?? (wholeTotal === null ? value < total : wholeValue(value) < wholeTotal);
    return belowWhole ? ABOVE_99_9 : text + "%";
  }

  /**
   * A value and the exact decimal total as whole numbers of the finest place either carries, or null when either is not plain digits.
   * @param {number|string} value - The segment value, or an exact sum of values as text (the bottom half)
   * @param {string|null} exactTotal - The sum from exactDecimalSum, or null
   * @returns {{one: bigint, all: bigint}|null} The two scaled numbers, or null
   */
  function scaledAgainstTotal(value, exactTotal) {
    if (exactTotal === null) return null;
    const one = /^(\d+)(?:\.(\d+))?$/.exec(typeof value === "string" ? value : formatValue(value));
    const all = /^(\d+)(?:\.(\d+))?$/.exec(exactTotal);
    if (!one || !all) return null;
    const places = Math.max((one[2] || "").length, (all[2] || "").length);
    const scaled = (match) => BigInt(match[1] + (match[2] || "").padEnd(places, "0"));
    return { one: scaled(one), all: scaled(all) };
  }

  /**
   * True when a decimal value is exactly one part in `denominator` of the exact decimal total, both worked out from their
   * written digits as whole numbers of the finest place. Null when either is not plain digits, so the caller keeps the tolerance.
   * @param {number} value - The segment value
   * @param {string|null} exactTotal - The sum from exactDecimalSum, or null
   * @param {number} denominator - 2, 3 or 4
   * @returns {boolean|null} The exact answer, or null when there is none
   */
  function decimalShareIs(value, exactTotal, denominator) {
    const pair = scaledAgainstTotal(value, exactTotal);
    return pair === null ? null : pair.one * BigInt(denominator) === pair.all;
  }

  /**
   * True when a value is below the exact decimal total, both worked out from their written digits. Null when either is not plain digits
   * (or there is no exact total), so the caller keeps the double comparison.
   * @param {number} value - The segment value
   * @param {string|null} exactTotal - The sum from exactDecimalSum, or null
   * @returns {boolean|null} The exact answer, or null when there is none
   */
  function decimalIsBelowTotal(value, exactTotal) {
    const pair = scaledAgainstTotal(value, exactTotal);
    return pair === null ? null : pair.one < pair.all;
  }

  /**
   * The phrase for the largest share, tested on the UNROUNDED fraction.
   * "exactly" when the share is that fraction, "over" only above it. A pie whose values print as plain digits is tested on its
   * exact sum, whole or decimal, whatever the length of the sum; any other pie keeps the tolerance.
   * @param {number} value - The largest segment's value
   * @param {number} total - The total as a number
   * @param {string|null} [exactTotal] - The sum as exact text (exactDecimalSum), or null
   * @param {bigint|null} [wholeTotal] - The exact whole sum (exactWholeSum), or null
   */
  function proportionPhrase(value, total, exactTotal = null, wholeTotal = null) {
    const fraction = value / total;
    const near = (target) => {
      const denominator = Math.round(1 / target);
      const decimal = decimalShareIs(value, exactTotal, denominator);
      return decimal === null ? Math.abs(fraction - target) <= FRACTION_TOLERANCE : decimal;
    };
    // The share as the reader hears it: the one the row prints, rounded the same way (halves away from zero). One that prints as a
    // simple fraction without being it reads "about", so "50.0%" never sits beside "over half", nor "25.0%" beside nothing.
    const printed = roundedShare(value, total, wholeTotal, exactTotal).toFixed(1);
    const printsAs = (target) => printed === (target * 100).toFixed(1);
    if (near(1 / 2)) return "exactly half";
    if (printsAs(1 / 2)) return "about half";
    if (fraction > 1 / 2) return "over half";
    if (near(1 / 3)) return "exactly a third";
    if (printsAs(1 / 3)) return "about a third";
    if (fraction > 1 / 3) return "over a third";
    if (near(1 / 4)) return "exactly a quarter";
    if (printsAs(1 / 4)) return "about a quarter";
    if (fraction > 1 / 4) return "over a quarter";
    return "";
  }

  /**
   * The ties at the top and bottom of a descending-sorted list, and whether
   * every slice is equal. A single slice is neither tied nor "all equal".
   */
  function readTies(segments) {
    const first = segments[0].value;
    const last = segments[segments.length - 1].value;
    const tiedWith = (anchor) => (segment) =>
      segment.value === anchor ||
      Math.abs(segment.value - anchor) <=
        FRACTION_TOLERANCE * Math.max(Math.abs(segment.value), Math.abs(anchor));
    const largest = segments.filter(tiedWith(first));
    const allEqual = segments.length > 1 && largest.length === segments.length;
    // The tolerance is not transitive: a middle value can sit within it of both ends while the ends are not
    // tied with each other. The largest group keeps such a value, and the smallest group does not repeat it.
    const smallest = segments
      .filter(tiedWith(last))
      .filter((segment) => allEqual || !largest.includes(segment));
    return {
      largest,
      smallest,
      allEqual,
      largestSame: valuesAreSame(largest),
      smallestSame: valuesAreSame(smallest),
    };
  }

  /**
   * True when two values are one value, so "each" and "equal" are true of them: they print as the same digits. Two doubles print as
   * the same digits only when they are the same double, so a pair that differs at all, as 499999999999999.9 and 500000000000000.1 do,
   * reads "about equal" and is listed value by value.
   */
  function sameValue(a, b) {
    return formatValue(a) === formatValue(b);
  }

  /** True when the segments' values are one value, so "each" and "equal" are true. */
  function valuesAreSame(group) {
    return group.every((segment) => sameValue(segment.value, group[0].value));
  }

  /** "All four segments are equal" (two slices read "Both"); "about equal" when the values differ. */
  function allEqualLead(count, same = true) {
    const equal = same ? "equal" : "about equal";
    return count === 2
      ? `Both segments are ${equal}`
      : `All ${countWord(count)} segments are ${equal}`;
  }

  // The kinds of section and list entry the pie model names. The adapter that
  // renders a pie chart supplies a profile that maps each kind to its own
  // class names.
  const PIE_ROLES = Object.freeze({
    CONSTRUCTION: "construction",
    INSIGHTS: "insights",
    DATA: "data",
    PATTERNS: "patterns",
    CATEGORIES: "categories",
    PRIMARY: "primary",
    TOTAL: "total",
    LARGEST: "largest",
    SMALLEST: "smallest",
  });

  const UNLABELLED_SEGMENT = "unlabelled segment";

  // A name is blank when it holds only white space and Unicode format characters
  // (zero-width space, zero-width joiner, word joiner, soft hyphen).
  const BLANK_NAME = BLANK_TEXT;
  // White space and format characters at either end of a name do not change how it sounds or looks.
  const NAME_EDGES = BLANK_EDGES;

  // What buildPieModel learned about each segment BEFORE it sorted them:
  // declaration position (over ALL segments), whether the name is blank,
  // whether the name repeats.
  const SEGMENT_NAMES = new WeakMap();

  // The two strings the shared repeat key builds its patterns from. The builder keeps them, because it uses them for more than the key.
  const REPEAT_KEY_PARTS = Object.freeze({ invisibleOne: INVISIBLE_ONE, drawnMarks: DRAWN_MARKS });

  /** The shared `repeatKey` (charts-shared.js), resolved at call time. */
  function repeatKey(name) {
    return shared().repeatKey(name, REPEAT_KEY_PARTS);
  }

  function registerSegmentNames(segments) {
    const counts = new Map();
    segments.forEach((segment) => {
      const name = String(segment.name);
      if (BLANK_NAME.test(name)) return;
      const key = repeatKey(name);
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    segments.forEach((segment, index) => {
      const name = String(segment.name);
      const unlabelled = BLANK_NAME.test(name);
      SEGMENT_NAMES.set(segment, {
        position: index + 1,
        unlabelled,
        // A blank name is never "repeated": it already reads "unlabelled segment N".
        repeated: !unlabelled && counts.get(repeatKey(name)) > 1,
      });
    });
  }

  /**
   * A segment's name as the chart author wrote it, a label term over one author
   * run. A blank name is the describer's own phrase, "unlabelled segment N".
   * A name the chart uses more than once carries its declaration position,
   * "North (segment 2)", in every place it appears. Author text is never changed.
   * @param {Object} segment - A segment
   * @param {Object} [options] - { opening: true } where the name opens a
   *   sentence or a list item
   */
  function segmentLabel(segment, options = {}) {
    const { text, term, author } = modelCore();
    const name = String(segment.name);
    const facts = SEGMENT_NAMES.get(segment);
    if (facts && facts.unlabelled) {
      const phrase = `${UNLABELLED_SEGMENT} ${facts.position}`;
      return term("label", [
        text(options.opening ? phrase.charAt(0).toUpperCase() + phrase.slice(1) : phrase),
      ]);
    }
    if (facts && facts.repeated) {
      return term("label", [author(name), text(` (segment ${facts.position})`)]);
    }
    return term("label", [author(name)]);
  }

  /**
   * The percentage runs of a group: one percentage (with " each" for a tie) when every member's
   * share prints the same; otherwise each member's own share, in the order the group lists them,
   * so no share is given that the member's own data row does not print.
   */
  function groupPercentages(group, total, each, wholeTotal = null, exactTotal = null) {
    const { text, term } = modelCore();
    const shares = group.map((segment) => formatPercentage(segment.value, total, wholeTotal, exactTotal));
    if (shares.every((share) => share === shares[0])) {
      return [term("percentage", [text(shares[0])]), ...each];
    }
    return joinRuns(shares.map((share) => [term("percentage", [text(share)])]));
  }

  /**
   * The percentage runs of a tie sentence ("at 6.3% each"): the one share every member's own row prints, or, where the
   * rows differ, the lowest and the highest printed share ("6.2% to 6.3%"), so the sentence never gives a share that
   * no member's row carries. The group is ordered by the share as rounded, which is what each row prints.
   */
  function sharedShareRuns(group, total, wholeTotal = null, exactTotal = null) {
    const { text, term } = modelCore();
    const shareOf = (segment) => roundedShare(segment.value, total, wholeTotal, exactTotal);
    const lowest = group.reduce((one, other) => (shareOf(other) < shareOf(one) ? other : one));
    const highest = group.reduce((one, other) => (shareOf(other) > shareOf(one) ? other : one));
    const low = formatPercentage(lowest.value, total, wholeTotal, exactTotal);
    const high = formatPercentage(highest.value, total, wholeTotal, exactTotal);
    if (low === high) return [term("percentage", [text(low)])];
    return [term("percentage", [text(low)]), text(" to "), term("percentage", [text(high)])];
  }

  /**
   * The share runs, full stop included, of a tie sentence that names its members. Where every member's row prints the same share,
   * "6.3% each." Where the rows differ, each member's printed share in the order of the names, with no "each" ("48.9% and 48.8%."),
   * the same runs the Key Insights line builds (`groupPercentages`). A tie too long to name every member (the names are cut to
   * TIE_NAMES_KEPT and a count) keeps `sharedShareRuns`' range, since a share for every member of it would not read as a sentence.
   */
  function namedTieShareRuns(group, total, wholeTotal = null, exactTotal = null) {
    const { text } = modelCore();
    if (group.length > TIE_NAMES_CAP) {
      return [...sharedShareRuns(group, total, wholeTotal, exactTotal), text(" each.")];
    }
    return [...groupPercentages(group, total, [text(" each")], wholeTotal, exactTotal), text(".")];
  }

  /**
   * One Key Insights entry for the largest or the smallest group. A group of
   * one reads "Largest segment: X (v, p)"; a tie reads "Largest segments: X and
   * Y (v each, p each)".
   * @returns {Object} A list entry (model item)
   */
  function extremeItem(kind, label, group, total, same = true, wholeTotal = null, exactTotal = null) {
    const { text, term, item } = modelCore();
    const tied = group.length > 1;
    const each = tied ? [text(" each")] : [];
    // A tie whose values differ lists each value, so "each" is never said of values that are not one value. A tie whose values are one
    // value but are written differently (0.30000000000000004 and 0.3) lists each as well, so no member reads a value its own row does not print.
    const written = group.map((segment) => formatValue(segment.value));
    const values = tied && !(same && written.every((one) => one === written[0]))
      ? joinRuns(written.map((one) => [term("value", [text(one)])]))
      : [term("value", [text(written[0])]), ...each];

    return item(
      [
        text(`${label} segment${tied ? "s" : ""}: `),
        ...joinRuns(group.map((segment) => [segmentLabel(segment)])),
        text(" ("),
        ...values,
        text(", "),
        ...groupPercentages(group, total, each, wholeTotal, exactTotal),
        text(")"),
      ],
      { role: kind }
    );
  }

  const PIE_TOTAL_OVERFLOW = "The pie values add up to more than a number can hold.";

  // A tie of more names than the cap is cut to the first few and a count, so the short description does
  // not grow with the size of a tie. The Largest segments line in Key Insights still names them all.
  const TIE_NAMES_CAP = 5;
  const TIE_NAMES_KEPT = 5;

  function tiedNames(group) {
    const { text } = modelCore();
    const label = (segment, index) => [segmentLabel(segment, { opening: index === 0 })];
    if (group.length <= TIE_NAMES_CAP) return joinRuns(group.map(label));
    const runs = [];
    group.slice(0, TIE_NAMES_KEPT).forEach((segment, index) => {
      if (index > 0) runs.push(text(", "));
      runs.push(...label(segment, index));
    });
    runs.push(text(` and ${countWord(group.length - TIE_NAMES_KEPT)} more`));
    return runs;
  }

  const ZERO_SENTENCE =
    "Every value is zero, so no segment is larger than another.";

  const NEGATIVE_SENTENCE =
    "Some values are negative, so shares are not given.";

  // The most segments with no value that the sentence names; a longer list is counted.
  const GAP_NAMES_CAP = 4;

  /**
   * The sentence that says which categories have no value, so each share is of the others: "Car has no value, so each share is a share of
   * the other three." Up to four are named; more, or any whose name is blank or repeated, are counted. Where no share is given (a negative
   * value), only the first half is said.
   * @param {Array} gaps - The segments with no value, in the order written
   * @param {number} others - How many segments have a value
   * @param {boolean} statesShares - Whether the chart states shares
   * @returns {Array} The sentence, as runs
   */
  function gapSentence(gaps, others, statesShares) {
    const { text } = modelCore();
    const count = gaps.length;
    const named = count <= GAP_NAMES_CAP && gaps.every((segment) => {
      const facts = SEGMENT_NAMES.get(segment);
      return facts && !facts.unlabelled && !facts.repeated;
    });
    const total = count + others;
    const subject = named
      ? joinRuns(gaps.map((segment, index) => [segmentLabel(segment, { opening: index === 0 })]))
      : [text(`${shared().capitalise(countWord(count))} of the ${countWord(total)} ${categoryNoun(total)}`)];
    const verb = count === 1 ? " has no value" : " have no value";
    // One value left: "a share of the other one" reads badly, so it says what the one share is of.
    const rest = others === 1 ? "the share is of the one value there is" : `each share is a share of the other ${countWord(others)}`;
    const share = statesShares ? `, so ${rest}.` : ".";
    return [...subject, text(verb + share)];
  }

  /**
   * The sentence that names the largest segment(s), as runs. This is the one
   * place the short description and the Key Insights read from, so they
   * cannot drift apart.
   * @param {Array} segments - The segments that have a value, largest first
   * @param {number} total - Their total
   * @param {Object} [facts] - `{ gapped: true }` when the chart also has segments with no value
   * @returns {Array} The runs of the sentence
   */
  function largestSentence(segments, total, { gapped = false } = {}) {
    const { text, term } = modelCore();
    if (hasNegativeValue(segments)) return [text(NEGATIVE_SENTENCE)];
    if (total === 0 && segments.length === 1) {
      return [segmentLabel(segments[0], { opening: true }), text(" is the only segment, and its value is zero.")];
    }
    if (total === 0) return [text(ZERO_SENTENCE)];

    const ties = readTies(segments);
    const largest = segments[0];
    const wholeTotal = exactWholeSum(segments);
    const exactTotal = exactDecimalSum(segments);
    const percentage = term("percentage", [
      text(formatPercentage(largest.value, total, wholeTotal, exactTotal)),
    ]);

    // One segment is the whole pie, not the largest of several.
    if (segments.length === 1) {
      return [
        segmentLabel(largest, { opening: true }),
        text(" is the only segment, at "),
        percentage,
        text(" of the total."),
      ];
    }

    if (ties.allEqual) {
      return [
        // "All three segments are equal" would be untrue beside a fourth with no value.
        text(`${allEqualLead(segments.length, ties.largestSame).replace("segments", gapped ? "segments with a value" : "segments")}, at `),
        ...sharedShareRuns(segments, total, wholeTotal, exactTotal),
        text(" each."),
      ];
    }

    if (ties.largest.length > 1) {
      return [
        ...tiedNames(ties.largest),
        // Two values that differ are not one value, so they are not "joint": the same "about equal" the all-equal sentence uses.
        text(ties.largestSame ? " are the joint largest segments, at " : " are the largest segments, about equal, at "),
        ...namedTieShareRuns(ties.largest, total, wholeTotal, exactTotal),
      ];
    }

    const proportion = proportionPhrase(largest.value, total, exactTotal, wholeTotal);
    return [
      segmentLabel(largest, { opening: true }),
      text(" is the largest segment at "),
      percentage,
      ...(proportion
        ? [
            text(", representing "),
            term("proportion", [text(proportion)]),
            text(" of the total"),
          ]
        : []),
      text("."),
    ];
  }

  /** The words a caller may name the chart with. "pie" when none is given, so a caller that passes two arguments is unchanged. */
  const CHART_WORDS = Object.freeze({ PIE: "pie", DOUGHNUT: "doughnut" });

  /**
   * The chart word from buildPieModel's options. Only a word in CHART_WORDS is accepted, so the builder's own text
   * never carries a caller's free text.
   * @param {Object} [options] - `{ chartWord }`
   * @returns {string} A CHART_WORDS value
   * @throws {TypeError} For a word that is not in CHART_WORDS
   */
  function chartWordFrom(options) {
    const word = options === undefined || options === null ? undefined : options.chartWord;
    if (word === undefined) return CHART_WORDS.PIE;
    if (Object.values(CHART_WORDS).includes(word)) return word;
    throw new TypeError("buildPieModel: chartWord must be one of " + Object.values(CHART_WORDS).join(", "));
  }

  /**
   * The pie chart's description as a model: the short sentence as runs and
   * four sections (construction, insights, data, patterns). Author text
   * (the title and the segment names) enters only as author runs, raw; the
   * renderer escapes it once. Sorts `segments` in place, highest value first.
   * @param {string} title - The chart title, or an empty string
   * @param {Array<{name: string, value: number}>} segments - The segments
   * @param {Object} [options] - `{ chartWord: "doughnut" }` names a ring ("A doughnut chart", "This doughnut chart"). Left out, the chart is a pie
   * @returns {Object} A DescriptionModel (see model.js)
   */
  function buildPieModel(title, segments, options) {
    const { text, author, term, strong, paragraph, list, item, section } =
      modelCore();
    const chartWord = chartWordFrom(options);

    registerSegmentNames(segments);

    // Sort segments by value (descending), with any that have no value last, in the order written.
    const hasValue = (segment) => segment.value !== null && segment.value !== undefined;
    segments.sort((a, b) => (hasValue(a) && hasValue(b) ? b.value - a.value : Number(hasValue(b)) - Number(hasValue(a))));

    logDebug("Processed " + segments.length + " segments");

    // Every total, share, largest and smallest uses only the segments that have a value.
    const present = segments.filter(hasValue);
    const gaps = segments.filter((segment) => !hasValue(segment));
    const total = compensatedSum(present.map((segment) => segment.value));

    // Finite values whose float sum overflows would give every segment a share of 0%. Refuse, as a thrown
    // error with a stable message, rather than describe a chart wrongly. (NaN and Infinity inputs are not this case.)
    if (!Number.isFinite(total) && present.every((segment) => Number.isFinite(segment.value))) {
      throw new RangeError(PIE_TOTAL_OVERFLOW);
    }

    logDebug("Total value across all segments: " + total);

    // The exact sum when every value prints as a whole number, so a share is worked out exactly above 2^53 too.
    const wholeTotal = exactWholeSum(present);
    // The sum of the digits the values print as, whole or decimal, so "the whole" is decided on what is written.
    const exactTotal = exactDecimalSum(present);
    const largestRuns = () => largestSentence(present, total, { gapped: gaps.length > 0 });

    const titleRuns = hasTitle(title)
      ? [text(' titled "'), term("title", [author(String(title))]), text('"')]
      : [];

    // 1. The short description. An untitled chart has no "titled" clause.
    const countClause = segments.length
      ? ` showing the distribution of ${countWord(segments.length)} ${categoryNoun(segments.length)}.`
      : " with no categories.";
    const short = [text(`A ${chartWord} chart`), ...titleRuns, text(countClause)];
    if (segments.length > 0) {
      short.push(text(" "), ...largestRuns());
    }

    // 2. Chart Construction
    const constructionBlocks = [
      paragraph([
        text(`This ${chartWord} chart`),
        ...titleRuns,
        text(segments.length ? " shows the distribution of categories." : " has no categories."),
      ]),
    ];
    if (segments.length > 0) {
      constructionBlocks.push(
        paragraph([
          text("The chart shows "),
          term("count", [text(countWord(segments.length))]),
          text(` ${categoryNoun(segments.length)}:`),
        ]),
        // The author's name, as written. Every section spells a category the
        // same way.
        list(
          segments.map((segment) => item([segmentLabel(segment, { opening: true })])),
          { role: PIE_ROLES.CATEGORIES }
        )
      );
    }

    // 3. Key Insights
    const insightItems = [];
    if (segments.length > 0) {
      insightItems.push(
        item([strong(largestRuns())], {
          role: PIE_ROLES.PRIMARY,
        })
      );
    }
    if (gaps.length > 0) insightItems.push(item(gapSentence(gaps, present.length, sharesAreStated(present, total))));

    // The total, with float noise removed
    insightItems.push(
      item(
        [
          text("Total: "),
          term("value", [text(totalText(present, total))]),
        ],
        { role: PIE_ROLES.TOTAL }
      )
    );

    // Largest and smallest segments. When every value is zero there are no
    // percentages to narrate; when every slice is equal the primary insight
    // has said so, and a largest and a smallest line would contradict it.
    if (present.length > 0 && sharesAreStated(present, total)) {
      const ties = readTies(present);
      if (!ties.allEqual && present.length > 1) {
        insightItems.push(
          extremeItem(PIE_ROLES.LARGEST, "Largest", ties.largest, total, ties.largestSame, wholeTotal, exactTotal),
          extremeItem(PIE_ROLES.SMALLEST, "Smallest", ties.smallest, total, ties.smallestSame, wholeTotal, exactTotal)
        );
      }
    }

    // 4. Complete Data Points: every segment with its value, and its
    // percentage unless every value is zero (there is no share to state).
    const statesShares = sharesAreStated(present, total);
    const dataItems = segments.map((segment) =>
      item(
        [
          segmentLabel(segment, { opening: true }),
          text(": "),
          term("value", [text(hasValue(segment) ? formatValue(segment.value) : "no value")]),
          ...(statesShares && hasValue(segment)
            ? [
                text(" ("),
                term("percentage", [
                  text(formatPercentage(segment.value, total, wholeTotal, exactTotal)),
                ]),
                text(")"),
              ]
            : []),
        ],
        { role: PIE_ROLES.DATA }
      )
    );

    const sections = [
      section(constructionBlocks, {
        role: PIE_ROLES.CONSTRUCTION,
        heading: [text("Chart Construction")],
      }),
      section([list(insightItems, { role: PIE_ROLES.INSIGHTS })], {
        role: PIE_ROLES.INSIGHTS,
        heading: [text("Key Insights")],
      }),
      // An empty pie has no data points to list.
      ...(segments.length
        ? [
            section([list(dataItems, { role: PIE_ROLES.DATA })], {
              role: PIE_ROLES.DATA,
              heading: [text("Complete Data Points")],
            }),
          ]
        : []),
    ];

    // The pattern section needs enough segments to identify patterns, and a
    // total to state them against
    if (present.length >= 3 && statesShares) {
      logDebug(
        "Generating pattern analysis for " + present.length + " segments"
      );
      const pattern = generatePatternSection(present, total, wholeTotal, exactTotal);
      if (pattern) sections.push(pattern);
    }

    return modelCore().description(short, sections);
  }

  /**
   * The section that describes patterns in the pie chart data
   * @param {Array} segments - Array of segment objects
   * @param {number} total - Total value of all segments
   * @param {bigint|null} [wholeTotal] - The exact whole sum (exactWholeSum), or null
   * @param {string|null} [exactTotal] - The exact decimal sum as text (exactDecimalSum), or null
   * @returns {Object} The patterns section (model section)
   */
  function generatePatternSection(segments, total, wholeTotal = null, exactTotal = null) {
    const { text, term, paragraph, section } = modelCore();

    logDebug("Analysing distribution patterns");

    // This section makes no skewed or balanced judgement: the percentages
    // above carry the facts, and an average segment size would only restate
    // 100 divided by the count. The section is left out when it has nothing to say.
    const runs = [];

    // Add group information if there are more than 4 segments
    if (segments.length > 4 && !readTies(segments).allEqual) {
      // Calculate the combined percentage of the smallest segments (bottom half)
      const bottomHalfCount = Math.floor(segments.length / 2);
      const bottomHalf = segments.slice(segments.length - bottomHalfCount);
      const bottomHalfTotal = compensatedSum(bottomHalf.map((segment) => segment.value));
      // With an exact whole total every value prints as a whole number, so the bottom half has an exact sum too; with a decimal
      // value it has an exact decimal sum, as text.
      const bottomHalfExact =
        wholeTotal === null
          ? (exactTotal === null ? null : exactDecimalSum(bottomHalf)) ?? bottomHalfTotal
          : bottomHalf.reduce((running, segment) => running + wholeValue(segment.value), 0n);
      const bottomHalfPercentage = formatPercentage(bottomHalfExact, total, wholeTotal, exactTotal);

      logDebug(
        "Bottom " +
          bottomHalf.length +
          " segments represent " +
          bottomHalfPercentage +
          "% of total"
      );

      // One space sits between the words. Keep it a plain string: a template
      // literal here would carry its line break and indentation into the text.
      runs.push(
        text("The bottom "),
        term("count", [text(countWord(bottomHalf.length))]),
        text(" segments collectively represent "),
        term("percentage", [text(bottomHalfPercentage)]),
        text(" of the total.")
      );
    }

    if (runs.length === 0) return null;

    return section([paragraph(runs)], {
      role: PIE_ROLES.PATTERNS,
      heading: [text("Distribution Pattern")],
    });
  }

  // ---------------------------------------------------------------------
  // Polar area chart builder
  // ---------------------------------------------------------------------
  //
  // A polar area chart draws no whole: every segment has one angle and its value sets how far it reaches. So these words state no total,
  // no share and no distribution, and keep the chart's own order.

  /** One category as a sentence names it: the author's name in quotes, or the describer's own phrase for a blank one. */
  function polarName(segment, opening) {
    const { text } = modelCore();
    const label = segmentLabel(segment, { opening });
    return SEGMENT_NAMES.get(segment).unlabelled ? [label] : [text('"'), label, text('"')];
  }

  /** "A", "A" and "B", or "A", "B" and "C". The first name opens the sentence. */
  function polarNames(group) {
    const { text } = modelCore();
    const runs = [];
    group.forEach((segment, index) => {
      if (index > 0) runs.push(text(index === group.length - 1 ? " and " : ", "));
      runs.push(...polarName(segment, index === 0));
    });
    return runs;
  }

  /** The sentences naming the largest and smallest values, or the one saying every value is the same. */
  function polarExtremes(segments) {
    const { text } = modelCore();
    const values = segments.map((segment) => segment.value);
    const largest = values.reduce((most, value) => Math.max(most, value));
    const smallest = values.reduce((least, value) => Math.min(least, value));
    if (largest === smallest) return [text(`Every category has the same value, ${formatValue(largest)}.`)];
    const sentence = (value, words) => {
      const group = segments.filter((segment) => segment.value === value);
      return [...polarNames(group), text(` ${group.length === 1 ? "has" : "have"} the ${words}, ${formatValue(value)}.`)];
    };
    return [...sentence(largest, "largest value"), text(" "), ...sentence(smallest, "smallest")];
  }

  /**
   * The polar area chart's description as a model: the short sentence as runs, then Chart Construction, Key Insights and Data Table.
   * @param {string} title - The chart title, or an empty string
   * @param {Array<{name: string, value: number}>} segments - Two or more, each with a number, in the chart's own order
   * @returns {Object} A DescriptionModel (see model.js)
   */
  function buildPolarModel(title, segments) {
    const { text, author, term, strong, paragraph, list, item, section, table } = modelCore();

    registerSegmentNames(segments);
    const titled = hasTitle(title);
    const opening = [
      text("A polar area chart"),
      ...(titled ? [text(' titled "'), term("title", [author(String(title))]), text('"')] : []),
      text(` with ${countWord(segments.length)} ${categoryNoun(segments.length)}.`),
    ];
    const extremes = polarExtremes(segments);

    return modelCore().description(
      [...opening, text(" "), ...extremes],
      [
        section(
          [paragraph(opening), paragraph([text("Every segment has the same angle. A segment reaches further from the centre when its value is larger.")])],
          { heading: [text("Chart Construction")] }
        ),
        section([list([item([strong(extremes)])])], { heading: [text("Key Insights")] }),
        section(
          [
            table({
              caption: titled ? [text("Data table for: "), author(String(title))] : [text("Data table")],
              columns: [[text("Category")], [text("Value")]],
              rows: segments.map((segment) => ({
                header: [segmentLabel(segment, { opening: true })],
                cells: [[text(formatValue(segment.value))]],
              })),
            }),
          ],
          { heading: [text("Data Table")] }
        ),
      ]
    );
  }

  logInfo("Pie builder initialised successfully");

  const api = {
    buildPieModel,
    buildPolarModel,
    PIE_TOTAL_OVERFLOW,
    CHART_WORDS,
  };

  root.ChartDescribePie = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
