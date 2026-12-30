/**
 * Chart description builder for point charts: scatter and bubble charts.
 *
 * A bubble chart is a points shape with `bubble: true`, each point also
 * carrying `size`, the third value its bubble shows.
 *
 * buildPointsModel describes a chart whose points each sit at two numbers, an
 * x value and a y value. It states facts only: how many points and series
 * there are, what each axis shows and how it is drawn, the lowest and highest
 * x and y values, which points share a spot, and every point in a table. It
 * never says how the two measures relate. Words such as "rises", "falls" or
 * "correlation" are a verdict a reader cannot check, so this builder has none.
 *
 * The builder takes a chart in the points shape:
 *
 *   {
 *     title: string|null,
 *     xAxis: { title: string|null, logarithmic: boolean, reversed: boolean },
 *     yAxis: { title: string|null, logarithmic: boolean, reversed: boolean },
 *     series: [{ name: string|null, joined: boolean, points: [{ x: number, y: number }] }],
 *   }
 *
 * An axis title is null when the picture draws none. `joined` is true when the
 * picture draws a line through the series' points in the order they are
 * listed. A series is spoken by its name whether or not a legend draws it,
 * and no sentence says a legend names it.
 * Every x and y is a finite number; the adapter refuses anything else.
 *
 * It reads window.ChartDescribeModel and window.ChartDescribeChartsShared when
 * a function runs, never when the file loads. In Node each one falls back to
 * require. The file exports itself as window.ChartDescribePoints. The front
 * door, charts.js, offers it as buildPointsModel.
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
      console.error(`[Chart Describe Points] ERROR: ${message}`, ...args);
    }
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Chart Describe Points] WARN: ${message}`, ...args);
    }
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Chart Describe Points] INFO: ${message}`, ...args);
    }
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Chart Describe Points] DEBUG: ${message}`, ...args);
    }
  }

  // ---------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------

  // How many shared spots the Key Facts list names before it gives a count of the rest.
  const MAX_LISTED_SPOTS = 5;
  // The drawn-chart call's one sentence when over half of a chart's points share spots.
  const MANY_SHARED_SPOTS = "Many points are drawn on top of each other.";

  // What a bubble's size is, said once, after the chart's opening sentences.
  const SIZE_MEANING = "The size of each bubble shows a third value, which the chart does not name. A bigger bubble means a bigger value.";

  // A title or name that is empty, or only white space or invisible characters, reads as none.
  const BLANK_TEXT = /^[\s­​-‏⁠﻿]*$/u;

  const SIZE_HEADER = "Bubble size";

  const AXIS_WORDS = Object.freeze({
    x: Object.freeze({ letter: "x", reversedClause: "its lowest values are on the right" }),
    y: Object.freeze({ letter: "y", reversedClause: "its lowest values are at the top" }),
  });

  // ---------------------------------------------------------------------
  // The shared files, resolved AT CALL TIME and never cached
  // ---------------------------------------------------------------------

  /**
   * ChartDescribeModel (model.js): the global, otherwise (Node only) require.
   * @returns {Object} ChartDescribeModel
   */
  function modelCore() {
    if (root.ChartDescribeModel) return root.ChartDescribeModel;
    if (typeof require === "function") return require("./model.js");
    throw new Error("ChartDescribeModel is not loaded");
  }

  /**
   * ChartDescribeChartsShared (charts-shared.js): the global, otherwise (Node only) require.
   * @returns {Object} ChartDescribeChartsShared
   */
  function shared() {
    if (root.ChartDescribeChartsShared) return root.ChartDescribeChartsShared;
    if (typeof require === "function") return require("./charts-shared.js");
    throw new Error("ChartDescribeChartsShared is not loaded");
  }

  // ---------------------------------------------------------------------
  // Numbers and names
  // ---------------------------------------------------------------------

  /**
   * A number in digits, as the author wrote it: exponent form is written out, because a screen reader says
   * "2e-7" as letters and symbols. Nothing is rounded. The same digit form as `numberDigits` in charts-xychart.js.
   * @param {number} value - A finite number
   * @returns {string} Its digits
   */
  function numberDigits(value) {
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

  /** What the chart calls one of its marks: a bubble chart draws bubbles, a scatter chart points. */
  const markWord = (chart, count = 1) => `${chart.bubble ? "bubble" : "point"}${count === 1 ? "" : "s"}`;

  /** "one point", "two points", "30 bubbles". */
  function pointCount(chart, count) {
    return `${shared().countWord(count)} ${markWord(chart, count)}`;
  }

  /** A row with both numbers: the only kind that is a point. A row with `null` or `undefined` for either is a gap. */
  const isPoint = (p) => p.x !== null && p.x !== undefined && p.y !== null && p.y !== undefined;

  /**
   * The sentence for a series' rows that are not points: how many, which value each has not got, and that they are not points.
   * With one series it follows the chart's count ("One more row has no y value, so it is not a point."); with several it names the series.
   * No runs when every row is a point.
   * @param {Object} one - A prepared series
   * @param {boolean} several - Whether the chart has more than one series
   * @returns {Array} The sentence, as runs
   */
  function gapRuns(chart, one, several) {
    const { text } = modelCore();
    const gaps = one.rows.filter((p) => !isPoint(p));
    if (gaps.length === 0) return [];
    const absent = (v) => v === null || v === undefined;
    const noX = gaps.map((p) => absent(p.x));
    const noY = gaps.map((p) => absent(p.y));
    let missing;
    if (noX.every((v, i) => v && noY[i])) missing = "no x value and no y value";
    else if (noX.every((v) => !v)) missing = "no y value";
    else if (noY.every((v) => !v)) missing = "no x value";
    else missing = "no x value or no y value";
    const one1 = gaps.length === 1;
    const count = shared().capitalise(shared().countWord(gaps.length));
    const rows = one1 ? "row" : "rows";
    const has = one1 ? "has" : "have";
    const tail = one1 ? `so it is not a ${markWord(chart)}.` : `so they are not ${markWord(chart, 2)}.`;
    if (!several) return [text(` ${count} more ${rows} ${has} ${missing}, ${tail}`)];
    const label = [text(" "), ...capitaliseRuns(one.label)];
    if (one.points.length === 0) {
      return [...label, text(` has ${shared().countWord(gaps.length)} ${rows} with ${missing}, so it has no ${markWord(chart, 2)}.`)];
    }
    return [...label, text(` has ${shared().countWord(gaps.length)} more ${rows} with ${missing}, ${tail}`)];
  }

  /** A title or name that the picture draws as text, or null. */
  const drawnText = (value) => (typeof value === "string" && !BLANK_TEXT.test(value) ? value : null);

  /**
   * The chart with blank text taken out, and each series given the words it is spoken by. A series whose name is
   * blank is "unlabelled series N". A name that two series share gets its series number, so a reader can tell them apart.
   * @param {Object} chart - The points shape
   * @returns {Object} A copy, with `series[i].label` (runs for prose) and `series[i].cell` (runs for a table cell)
   */
  function prepare(chart) {
    const { text, author } = modelCore();
    // The author's name for each series is spoken whether or not a legend draws it, as bar and line charts do.
    const names = chart.series.map((one) => drawnText(one.name));
    const unnamed = "unlabelled series";
    const repeated = (name) => name !== null && names.filter((other) => other === name).length > 1;
    return {
      // Given only by the Chart.js drawn-chart call: which points the drawn chart puts within half a pixel of each other (sharedSpots).
      ...(Array.isArray(chart.drawnSpots) ? { drawnSpots: chart.drawnSpots } : {}),
      bubble: !!chart.bubble,
      title: drawnText(chart.title),
      xAxis: { ...chart.xAxis, title: drawnText(chart.xAxis.title) },
      yAxis: { ...chart.yAxis, title: drawnText(chart.yAxis.title) },
      series: chart.series.map((one, index) => {
        const name = names[index];
        const number = index + 1;
        const label =
          name === null
            ? [text(`${unnamed} ${number}`)]
            : repeated(name)
              ? [text('"'), author(name), text(`" (series ${number})`)]
              : [text('"'), author(name), text('"')];
        const cell =
          name === null
            ? [text(`${shared().capitalise(unnamed)} ${number}`)]
            : repeated(name)
              ? [author(name), text(` (series ${number})`)]
              : [author(name)];
        // `rows` is every row in the author's order; `points` only those Chart.js draws, which every figure uses.
        return { ...one, name, label, cell, rows: one.points, points: one.points.filter(isPoint) };
      }),
    };
  }

  /** The lowest and highest of a list of numbers. */
  function extent(values) {
    let low = values[0];
    let high = values[0];
    for (const value of values) {
      if (value < low) low = value;
      if (value > high) high = value;
    }
    return { low, high };
  }

  // ---------------------------------------------------------------------
  // The short tier
  // ---------------------------------------------------------------------

  /** The quoted axis title as runs. */
  function quoted(title) {
    const { text, author } = modelCore();
    return [text('"'), author(title), text('"')];
  }

  /**
   * What the chart plots, from the axis titles the picture draws: ` plotting "Y" against "X"`, or one axis alone.
   * No runs when neither axis has a title.
   */
  function plottingRuns(chart) {
    const { text } = modelCore();
    const { xAxis, yAxis } = chart;
    if (xAxis.title && yAxis.title) return [text(" plotting "), ...quoted(yAxis.title), text(" against "), ...quoted(xAxis.title)];
    if (yAxis.title) return [text(" with "), ...quoted(yAxis.title), text(" on the y-axis")];
    if (xAxis.title) return [text(" with "), ...quoted(xAxis.title), text(" on the x-axis")];
    return [];
  }

  /** "30 points", or "12 points in two series". */
  function countPhrase(chart) {
    const total = chart.series.reduce((sum, one) => sum + one.points.length, 0);
    const series = chart.series.length;
    return series === 1 ? pointCount(chart, total) : `${pointCount(chart, total)} in ${shared().countWord(series)} series`;
  }

  /**
   * The sentence that says an axis is not drawn the plain way, for the short tier: "The y-axis is logarithmic."
   * Each axis that is logarithmic or reversed gets one clause; none gives no runs.
   */
  function axisStyleSentences(chart) {
    const { text } = modelCore();
    const runs = [];
    for (const key of ["x", "y"]) {
      const axis = key === "x" ? chart.xAxis : chart.yAxis;
      const styles = [];
      if (axis.logarithmic) styles.push("logarithmic");
      if (axis.reversed) styles.push("reversed");
      if (styles.length) runs.push(text(` The ${key}-axis is ${styles.join(" and ")}.`));
    }
    return runs;
  }

  const chartOpening = (chart) => (chart.bubble ? "A bubble chart" : "A scatter chart");

  function buildShortRuns(chart) {
    const { text, author } = modelCore();
    const titled = chart.title ? [text(' titled "'), author(chart.title), text('"')] : [];
    const plotting = plottingRuns(chart);
    const comma = plotting.length ? "," : "";
    return [text(chartOpening(chart)), ...titled, ...plotting, text(`${comma} with ${countPhrase(chart)}.`), ...axisStyleSentences(chart)];
  }

  // ---------------------------------------------------------------------
  // Chart Construction
  // ---------------------------------------------------------------------

  /** One axis's item: what it shows, then how it is drawn when that is not the plain way. */
  function axisItem(chart, key) {
    const { text, item } = modelCore();
    const axis = key === "x" ? chart.xAxis : chart.yAxis;
    const words = AXIS_WORDS[key];
    const where = key === "x" ? "horizontal" : "vertical";
    const runs = axis.title
      ? [text(`The ${where} ${words.letter}-axis shows `), ...quoted(axis.title), text(".")]
      : [text(`The ${where} ${words.letter}-axis has no title.`)];
    if (axis.logarithmic) runs.push(text(" It uses a logarithmic scale."));
    if (axis.reversed) runs.push(text(` It is reversed: ${words.reversedClause}.`));
    return item(runs);
  }

  /** The series sentence: the one series' name, or each series with its point count. */
  function seriesRuns(chart) {
    const { text } = modelCore();
    const { joinRuns } = shared();
    if (chart.series.length === 1) {
      const one = chart.series[0];
      return drawnText(one.name) ? [text("It has one series, "), ...one.label, text(".")] : [];
    }
    const entries = chart.series.map((one) => [...one.label, text(one.points.length === 0 ? ` with no ${markWord(chart, 2)}` : ` with ${pointCount(chart, one.points.length)}`)]);
    return [text(`It has ${shared().countWord(chart.series.length)} series: `), ...joinRuns(entries), text(".")];
  }

  /**
   * Which series are drawn with a line through their points, in the order listed. A series of one point has nothing
   * to join, so it is never named here.
   */
  function joinedRuns(chart) {
    const { text } = modelCore();
    const { joinRuns } = shared();
    const joined = chart.series.filter((one) => one.joined && one.points.length > 1);
    if (joined.length === 0) return [];
    const broken = joined.some((one) => one.broken);
    if (chart.series.length === 1) {
      const where = broken ? ", with a break at each row that has no point" : "";
      return [text(`The points are joined by a line, in the order they are listed in the data table${where}.`)];
    }
    const names = capitaliseRuns(joinRuns(joined.map((one) => one.label)));
    const has = joined.length === 1 ? "has its" : "each have their";
    const where = broken ? " A line breaks at each row that has no point." : "";
    return [...names, text(` ${has} points joined by a line, in the order they are listed in the data table.${where}`)];
  }

  function buildConstructionBlocks(chart) {
    const { text, author, paragraph, list } = modelCore();
    const titled = chart.title ? [text(' titled "'), author(chart.title), text('"')] : [];
    const total = chart.series.reduce((sum, one) => sum + one.points.length, 0);
    const placed = total === 1 ? `The ${markWord(chart)} is` : `Each ${markWord(chart)} is`;
    const opening = [
      text(chartOpening(chart)),
      ...titled,
      text(` with ${countPhrase(chart)}. ${placed} placed by two numbers: its x value on the horizontal axis and its y value on the vertical axis.`),
    ];
    const series = seriesRuns(chart);
    const joined = joinedRuns(chart);
    const gaps = chart.series.flatMap((one) => gapRuns(chart, one, chart.series.length > 1));
    const blocks = [paragraph([...opening, ...(series.length ? [text(" "), ...series] : []), ...gaps])];
    if (chart.bubble) blocks.push(paragraph([text(SIZE_MEANING)]));
    blocks.push(list([axisItem(chart, "x"), axisItem(chart, "y")]));
    if (joined.length) blocks.push(paragraph(joined));
    return blocks;
  }

  // ---------------------------------------------------------------------
  // Key Facts
  // ---------------------------------------------------------------------

  /** "The x values ("Height (cm)") run from 155 to 195." or "Every point has the x value 7." */
  function rangeItem(chart, key) {
    const { text, item } = modelCore();
    const axis = key === "x" ? chart.xAxis : chart.yAxis;
    const values = chart.series.flatMap((one) => one.points.map((p) => p[key]));
    const { low, high } = extent(values);
    const named = axis.title ? [text(" ("), ...quoted(axis.title), text(")")] : [];
    if (low === high) {
      const every = values.length === 1 ? `The ${markWord(chart)} has` : values.length === 2 ? `Both ${markWord(chart, 2)} have` : `Every ${markWord(chart)} has`;
      return item([text(`${every} the ${key} value ${numberDigits(low)}`), ...named, text(".")]);
    }
    return item([text(`The ${key} values`), ...named, text(` run from ${numberDigits(low)} to ${numberDigits(high)}.`)]);
  }

  /** One item per series when there are several: its count and the span of its x and y values. */
  function seriesItems(chart) {
    const { text, item } = modelCore();
    if (chart.series.length < 2) return [];
    return chart.series.map((one) => {
      const label = capitaliseRuns(one.label);
      if (one.points.length === 0) return item([...label, text(`: no ${markWord(chart, 2)}.`)]);
      if (one.points.length === 1) {
        const [only] = one.points;
        const size = chart.bubble ? `, with size ${numberDigits(only.size)}` : "";
        return item([...label, text(`: one ${markWord(chart)}, at x ${numberDigits(only.x)}, y ${numberDigits(only.y)}${size}.`)]);
      }
      const all = one.points.length === 2 ? "both" : "all";
      const span = (key) => {
        const { low, high } = extent(one.points.map((p) => p[key]));
        return low === high ? `${all} with the ${key} value ${numberDigits(low)}` : `${key} from ${numberDigits(low)} to ${numberDigits(high)}`;
      };
      const sizeSpan = () => {
        const { low, high } = extent(one.points.map((p) => p.size));
        return low === high ? `, ${all} with size ${numberDigits(low)}` : `, sizes from ${numberDigits(low)} to ${numberDigits(high)}`;
      };
      return item([...label, text(`: ${pointCount(chart, one.points.length)}, ${span("x")}, ${span("y")}${chart.bubble ? sizeSpan() : ""}.`)]);
    });
  }

  /**
   * Where one bubble is: ` at "Spend" 20, "Sales" 190`, with its series first when there are several. An axis with no title, or two axes
   * titled alike, are called x and y.
   */
  function placeRuns(chart, one, p) {
    const { text } = modelCore();
    const titles = [chart.xAxis.title, chart.yAxis.title];
    const alike = titles[0] !== null && titles[1] !== null && spokenKey(titles[0]) === spokenKey(titles[1]);
    const axis = (key, title) => (title === null || alike ? [text(`${key} ${numberDigits(p[key])}`)] : [...quoted(title), text(` ${numberDigits(p[key])}`)]);
    const series = chart.series.length > 1 ? [text(" in "), ...one.label, text(",")] : [];
    return [...series, text(" at "), ...axis("x", titles[0]), text(", "), ...axis("y", titles[1])];
  }

  /** The largest and the smallest bubble: where each is and its size, or how many share that size. */
  function sizeItem(chart) {
    const { text, item } = modelCore();
    if (!chart.bubble) return [];
    const all = chart.series.flatMap((one) => one.points.map((p) => ({ one, p })));
    const { low, high } = extent(all.map(({ p }) => p.size));
    if (all.length === 1) return [item([text(`The bubble has size ${numberDigits(low)}.`)])];
    if (low === high) return [item([text(`Every bubble has the same size, ${numberDigits(low)}.`)])];
    const extreme = (size, word, opening) => {
      const found = all.filter(({ p }) => p.size === size);
      if (found.length > 1) return [text(`${shared().capitalise(shared().countWord(found.length))} bubbles share the ${word} size, ${numberDigits(size)}.`)];
      const [{ one, p }] = found;
      return [text(`${opening} is`), ...placeRuns(chart, one, p), text(`, with size ${numberDigits(size)}.`)];
    };
    return [item([...extreme(high, "largest", "The largest bubble"), text(" "), ...extreme(low, "smallest", "The smallest")])];
  }

  /** Raise the first letter of the describer's own words at the start of a run list; author text is never re-cased. */
  function capitaliseRuns(runs) {
    const { text } = modelCore();
    if (runs.length && runs[0].type === "text") return [text(shared().capitalise(runs[0].value)), ...runs.slice(1)];
    return runs;
  }

  /**
   * The spots that hold more than one point, across every series. Two points share a spot when their x values are
   * the same number and their y values are the same number; the picture then draws one over the other. When the
   * chart carries `drawnSpots` (one key per point, by series: given only by the Chart.js drawn-chart call), two
   * points share a spot when they have one key: the drawn chart put them within half a pixel of each other.
   * Such a spot can hold points of different values: `exact` is false for it.
   * @returns {Array<{x: number, y: number, count: number, exact: boolean}>} In the order each spot first appears
   */
  function sharedSpots(chart) {
    const spots = new Map();
    chart.series.forEach((one, seriesIndex) => {
      one.rows.forEach((p, pointIndex) => {
        // The index is the row's own, which `drawnSpots` is keyed by.
        if (!isPoint(p)) return;
        // Object.is would split 0 from -0, which Chart.js draws at one spot, so the key uses the digits.
        const digits = `${numberDigits(p.x)}|${numberDigits(p.y)}`;
        const drawnKey = Array.isArray(chart.drawnSpots) && Array.isArray(chart.drawnSpots[seriesIndex]) ? chart.drawnSpots[seriesIndex][pointIndex] : undefined;
        const key = typeof drawnKey === "string" ? drawnKey : digits;
        const spot = spots.get(key);
        if (spot) {
          spot.count += 1;
          if (spot.digits !== digits) spot.exact = false;
        } else spots.set(key, { x: p.x, y: p.y, count: 1, exact: true, digits });
      });
    });
    return [...spots.values()].filter((spot) => spot.count > 1);
  }

  /** "Some points share a spot, so they are drawn on top of each other: two at x 1, y 1." */
  function sharedSpotItem(chart) {
    const { text, item } = modelCore();
    const spots = sharedSpots(chart);
    if (spots.length === 0) return [];
    // The drawn-chart call only: when over half of the chart's points are in shared spots, one sentence in place of the list
    // (otherwise 3,000 points of a curve were listed as four spots of 651).
    if (Array.isArray(chart.drawnSpots)) {
      const total = chart.series.reduce((sum, one) => sum + one.points.length, 0);
      const inSpots = spots.reduce((sum, s) => sum + s.count, 0);
      // Only above MAX_LISTED_SPOTS spots: at five or fewer the list below names every spot.
      if (inSpots * 2 > total && spots.length > MAX_LISTED_SPOTS) return [item([text(chart.bubble ? MANY_SHARED_SPOTS.replace("points", "bubbles") : MANY_SHARED_SPOTS)])];
    }
    // A drawn spot that holds different values is named by its first point: "three at or within half a pixel of x 1, y 1".
    const at = (s) => (s.exact ? "at" : "at or within half a pixel of");
    const listed = spots.slice(0, MAX_LISTED_SPOTS).map((s) => `${shared().countWord(s.count)} ${at(s)} x ${numberDigits(s.x)}, y ${numberDigits(s.y)}`);
    const rest = spots.length - listed.length;
    if (rest > 0) listed.push(`${shared().countWord(rest)} more shared ${rest === 1 ? "spot" : "spots"}`);
    const joined = listed.length === 1 ? listed[0] : listed.length === 2 ? listed.join(" and ") : `${listed.slice(0, -1).join("; ")}; and ${listed[listed.length - 1]}`;
    return [item([text(`Some ${markWord(chart, 2)} share a spot, so they are drawn on top of each other: ${joined}.`)])];
  }

  function buildFactsBlocks(chart) {
    const { list } = modelCore();
    return [list([rangeItem(chart, "x"), rangeItem(chart, "y"), ...sizeItem(chart), ...seriesItems(chart), ...sharedSpotItem(chart)])];
  }

  // ---------------------------------------------------------------------
  // Data Table
  // ---------------------------------------------------------------------

  /** A header's words as a screen reader says them: case and the white space round them do not tell two apart. */
  const spokenKey = (words) => words.trim().toLowerCase();

  /**
   * The x and y column headers. Each is the axis title the picture draws, otherwise "X value" or "Y value". When an
   * axis header would read the same as another column's header ("Score" and "Score", or an x-axis titled "Point"),
   * it gains " (x-axis)" or " (y-axis)", so a reader moving across the table can tell the columns apart. The picture
   * tells them apart by place; a table read aloud has only the words.
   * @returns {Array<Array>} The x header runs, then the y header runs
   */
  function axisHeaders(chart, fixedHeaders) {
    const { text, author } = modelCore();
    const words = { x: chart.xAxis.title || "X value", y: chart.yAxis.title || "Y value" };
    const others = (key) => [...fixedHeaders, words[key === "x" ? "y" : "x"]].map(spokenKey);
    return ["x", "y"].map((key) => {
      const axis = key === "x" ? chart.xAxis : chart.yAxis;
      const runs = axis.title ? [author(axis.title)] : [text(words[key])];
      return others(key).includes(spokenKey(words[key])) ? [...runs, text(` (${key}-axis)`)] : runs;
    });
  }

  /**
   * Every row, in the order listed, numbered from 1 across the whole chart. The number column is headed "Point", or "Row" where a row
   * has no point, and such a row says "no value" in its empty cell.
   */
  function buildTableModel(chart) {
    const { text, table } = modelCore();
    const several = chart.series.length > 1;
    const gapped = chart.series.some((one) => one.rows.length !== one.points.length);
    const fixedHeaders = [gapped ? "Row" : "Point", ...(several ? ["Series"] : [])];
    const sizeHeader = chart.bubble ? [SIZE_HEADER] : [];
    const figure = (value) => text(value === null || value === undefined ? "no value" : numberDigits(value));
    // An axis titled like the size column is told apart from it too.
    const [xHeader, yHeader] = axisHeaders(chart, [...fixedHeaders, ...sizeHeader]);
    const columns = [...fixedHeaders.map((words) => [text(words)]), xHeader, yHeader, ...sizeHeader.map((words) => [text(words)])];
    const rows = [];
    let number = 0;
    for (const one of chart.series) {
      for (const p of one.rows) {
        number += 1;
        rows.push({
          header: [text(String(number))],
          cells: [...(several ? [one.cell] : []), [figure(p.x)], [figure(p.y)], ...(chart.bubble ? [[figure(p.size)]] : [])],
        });
      }
    }
    const caption = chart.title ? [text("Data table for: "), modelCore().author(chart.title)] : [text("Data table")];
    return table({ caption, columns, rows });
  }

  // ---------------------------------------------------------------------
  // The model
  // ---------------------------------------------------------------------

  /**
   * A scatter chart's description as a model. The short sentence says what the chart plots and how many points and
   * series it has, and names an axis that is logarithmic or reversed. The detailed tier has three sections, in this
   * order: Chart Construction, Key Facts and Data Table. No sentence says how the x and y values relate.
   * @param {Object} givenChart - The points shape (see the file comment)
   * @returns {Object} A DescriptionModel (see model.js)
   */
  function buildPointsModel(givenChart) {
    const { text, section, description } = modelCore();
    const chart = prepare(givenChart);
    logDebug("buildPointsModel", chart.series.length, "series");
    return description(buildShortRuns(chart), [
      section(buildConstructionBlocks(chart), { heading: [text("Chart Construction")] }),
      section(buildFactsBlocks(chart), { heading: [text("Key Facts")] }),
      section([buildTableModel(chart)], { heading: [text("Data Table")] }),
    ]);
  }

  logInfo("Points builder initialised successfully");

  const api = {
    buildPointsModel,
    setLogLevel: function (level) {
      if (typeof level === "number" && level >= 0 && level <= 3) {
        currentLogLevel = level;
        logInfo(`Logging level changed to ${level}`);
      } else {
        logWarn("Invalid log level", level);
      }
    },
  };

  root.ChartDescribePoints = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
