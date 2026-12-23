/**
 * The radar rules and describer for the Chart.js adapter.
 *
 * This file holds what only a radar chart needs: the rules that refuse a
 * radar the words cannot match, and composeRadar, which reads the chart's
 * facts from the config and builds the radar describer's three tiers.
 *
 * Chart.js works out a radar's scale when it draws, so a config alone does
 * not say where the scale starts or ends, or how many rings the grid has.
 * The words therefore give the scale's ends only where the author set them,
 * and never a ring count. describe(config) still needs the config alone.
 *
 * Every rule below was measured in Chart.js 4.5.1.
 * The ones that matter most: an author `min` or `max` is drawn as the scale's
 * end exactly; a value below an author `min` is drawn on the far side of the
 * centre, and one above an author `max` outside the grid, so either is refused;
 * the axis names come from `scales.r.labels`, then `data.yLabels`, then
 * `data.labels`; and `options.scale` sets the radar's scale where `scales.r`
 * leaves a key unset.
 *
 * Chart.js reads a dataset's drawing options from several places: the dataset,
 * the dataset's own `datasets.radar`, `options.datasets.radar`, `options` itself,
 * and for the line and the points `elements.line` and `elements.point` at each
 * of those. A setting that hides a series can sit in any of them, so each is read
 * here in Chart.js's order. The radar's own settings are read once per
 * describe, and the same reading serves the rules and the words.
 *
 * It reads window.ChartDescribeChartJsRead, ChartDescribeCharts,
 * ChartDescribeRadar, ChartDescribeModel and ChartDescribeRender when a
 * function runs, never when the file loads. In Node each one falls back to
 * require. The front door, chartjs.js, calls classify and composeRadar from
 * here.
 *
 * The file exports itself as window.ChartDescribeChartJsRadial. In Node it
 * also sets module.exports.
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
      console.error(`[Chart Describe ChartJs Radial] ERROR: ${message}`, ...args);
    }
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Chart Describe ChartJs Radial] WARN: ${message}`, ...args);
    }
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Chart Describe ChartJs Radial] INFO: ${message}`, ...args);
    }
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Chart Describe ChartJs Radial] DEBUG: ${message}`, ...args);
    }
  }

  // ---------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------

  // The id Chart.js gives a radar's one scale, and the scale type it must be.
  const RADIAL_SCALE_ID = "r";
  const RADIAL_SCALE_TYPE = "radialLinear";

  // The chart type, as Chart.js spells it in `datasets.<type>`.
  const RADAR_TYPE = "radar";

  // The series kind a radar dataset reads as (KIND_BY_TYPE in chartjs-read.js).
  const RADAR_KIND = "polygon";

  // Chart.js draws a lone axis as one dot, and the radar builder's one-axis words
  // say the series is not plotted, so a radar needs at least two axes here.
  const MIN_AXES = 2;

  const FULL_TURN_DEGREES = 360;

  // The largest span, and the largest size of a value or set end, that Chart.js was measured to draw soundly: 0 to 1e308 drew
  // every value in place, a span of 1.7e308 left Chart.js running for more than 20 seconds with nothing drawn, and ends of -1e308 and 1e308
  // drew 1, 2 and 3 on the centre. A config past either is refused.
  const MAX_DRAWN_SPAN = 1e308;

  // The floors for text size, point radius, line width and opacity, and the limits, are not here: they are chartjs-read.js's FLOORS and
  // LIMITS, applied through its readTextVisibility and readLegend and through chartjs-cartesian.js's seriesIsDrawn, so a radar is held to
  // the figures every type is.

  // A scale hook is any option named before... or after... that holds a function: Chart.js calls it while it works the scale out, and it can
  // move the scale's ends (measured: an afterDataLimits that sets max 200 drew 0 to 200 where the config set 100).
  const SCALE_HOOK_NAME = /^(before|after)[A-Z]/;

  // What the legend is: drawn and naming the series, off (or not naming them, which the words treat as off), or refused.
  const LEGEND = Object.freeze({ DRAWN: "drawn", OFF: "off", UNREADABLE: "unreadable" });

  // ---------------------------------------------------------------------
  // The files this one uses, resolved AT CALL TIME and never cached
  // ---------------------------------------------------------------------

  /**
   * ChartDescribeChartJsRead: from the global when present, otherwise (Node only)
   * from ./chartjs-read.js. Throws if neither exists.
   * @returns {Object} ChartDescribeChartJsRead
   */
  function readCore() {
    if (root.ChartDescribeChartJsRead) return root.ChartDescribeChartJsRead;
    if (typeof require === "function") return require("./chartjs-read.js");
    throw new Error("ChartDescribeChartJsRead is not loaded");
  }

  /**
   * ChartDescribeChartJsCartesian: the global, otherwise (Node only) require. Its seriesIsDrawn answers whether a line with points is seen.
   * @returns {Object} ChartDescribeChartJsCartesian
   */
  function cartesianCore() {
    if (root.ChartDescribeChartJsCartesian) return root.ChartDescribeChartJsCartesian;
    if (typeof require === "function") return require("./chartjs-cartesian.js");
    throw new Error("ChartDescribeChartJsCartesian is not loaded");
  }

  /**
   * ChartDescribeCharts: from the global when present, otherwise (Node only)
   * from ./charts.js. Throws if neither exists, so describe() reports a
   * builder-error instead of returning wrong text.
   * @returns {Object} ChartDescribeCharts
   */
  function chartsCore() {
    if (root.ChartDescribeCharts) return root.ChartDescribeCharts;
    if (typeof require === "function") return require("./charts.js");
    throw new Error("ChartDescribeCharts is not loaded");
  }

  /**
   * ChartDescribeRadar (charts-radar.js): the global, otherwise (Node only) require. Used for its test of a name that draws as nothing, so a
   * blank series name is judged here by the same characters the words use.
   * @returns {Object} ChartDescribeRadar
   */
  function radarBuilderCore() {
    if (root.ChartDescribeRadar) return root.ChartDescribeRadar;
    if (typeof require === "function") return require("./charts-radar.js");
    throw new Error("ChartDescribeRadar is not loaded");
  }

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
   * ChartDescribeRender (render.js): the global, otherwise (Node only) require.
   * @returns {Object} ChartDescribeRender
   */
  function renderCore() {
    if (root.ChartDescribeRender) return root.ChartDescribeRender;
    if (typeof require === "function") return require("./render.js");
    throw new Error("ChartDescribeRender is not loaded");
  }

  // ---------------------------------------------------------------------
  // Small readers
  // ---------------------------------------------------------------------

  const isSet = (value) => value !== undefined && value !== null;
  const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
  // An options object as Chart.js walks one: an object that is not a list. A function is not one, because Chart.js calls it instead.
  const isOptionsObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

  /**
   * An options object found by a dotted path, or null when any step is not an options object.
   * @param {*} start - Where to start
   * @param {Array<string>} path - The keys to follow
   * @returns {Object|null} The object at the end of the path
   */
  function optionsAt(start, path) {
    let at = start;
    for (const key of path) {
      if (!isOptionsObject(at)) return null;
      at = at[key];
    }
    return isOptionsObject(at) ? at : null;
  }

  // ---------------------------------------------------------------------
  // What the config draws, read once
  // ---------------------------------------------------------------------

  /** The radar's scale entry, `options.scales.r`, or an empty object when there is none. */
  function radialScale(options) {
    const { readScales } = readCore();
    return readScales(options)[RADIAL_SCALE_ID] || {};
  }

  /**
   * The axis names Chart.js draws, read in its own order: the scale's `labels`, then `data.yLabels`, then `data.labels`, each tested with `||`
   * as Chart.js tests it (measured: each of the first two replaces `data.labels`, and `data.xLabels` does not). The list is read by index.
   * @param {Object} config - A Chart.js radar config
   * @param {*} scaleLabels - The scale's `labels`, as read
   * @returns {Array} A new list of the names
   * @throws {TypeError} When the list that wins is not a list, so the config is refused as malformed
   */
  function axisNames(config, scaleLabels) {
    const { readLabels } = readCore();
    const data = config.data || {};
    return readLabels(scaleLabels || data.yLabels || data.labels);
  }

  /**
   * Is the first axis drawn at the top? Chart.js turns the whole chart clockwise by `startAngle` degrees (measured with 45, 90, -90, 360 and
   * 720), so the first axis is at the top only when the turn is a whole number of turns.
   * @param {*} startAngle - The scale's `startAngle`, as read
   * @returns {boolean} True when the first axis is at the top
   */
  function firstAxisAtTop(startAngle) {
    if (!isSet(startAngle)) return true;
    return ((startAngle % FULL_TURN_DEGREES) + FULL_TURN_DEGREES) % FULL_TURN_DEGREES === 0;
  }

  /** True when `options.scale` (the Chart.js 2 spelling) carries anything. Chart.js reads it where `scales.r` leaves a key unset (measured: its `min` moved the scale). */
  function hasOptionsScale(scale) {
    return !!scale && (typeof scale === "object" || typeof scale === "function") && Reflect.ownKeys(scale).length > 0;
  }

  /**
   * Does Chart.js draw the series names in a legend, and can the words say so? The shared reader answers first (chartjs-read.js readLegend):
   * it refuses a legend whose text size, box or padding is over a limit or cannot be read, and says whether the names are drawn where a reader
   * can see them (not for a position Chart.js does not know, a filter or generateLabels, a set maxHeight or maxWidth, or text under a floor).
   * @param {Object} config - A Chart.js radar config
   * @returns {string} A LEGEND value
   */
  function readLegend(config) {
    const legend = readCore().readLegend(config);
    if (legend.refused) return LEGEND.UNREADABLE;
    if (legend.drawsName) return LEGEND.DRAWN;
    // The radar's words for a legend that is off are "There is no legend.", which is false for a legend Chart.js draws with names nobody can
    // read (its swatches are still there). So only a legend that is truly off is OFF; every other legend that does not name the series is
    // refused (the shared reader alone cannot tell the two apart).
    return legendIsOff(config.options) ? LEGEND.OFF : LEGEND.UNREADABLE;
  }

  /**
   * Is the legend off, so Chart.js draws none of it? Measured in Chart.js 4.5.1: `options.plugins: false`, `legend: false`,
   * `legend: null`, and a `display` that is set and falsy (0, null, "").
   * @param {*} options - `config.options`
   * @returns {boolean} True when no legend is drawn at all
   */
  function legendIsOff(options) {
    if (!isOptionsObject(options)) return false;
    const plugins = options.plugins;
    if (plugins === false) return true;
    if (!isOptionsObject(plugins)) return false;
    const legend = plugins.legend;
    if (legend === false || legend === null) return true;
    return isOptionsObject(legend) && legend.display !== undefined && typeof legend.display !== "function" && !legend.display;
  }

  /**
   * Does Chart.js parse a dataset's values? `parsing: false` makes Chart.js take the plain numbers as already parsed, and it draws none of them
   * (measured at all four places). Read through the shared readOption, from the place Chart.js takes it; a function cannot be read.
   * @param {Object} config - A Chart.js radar config
   * @param {number} datasetIndex - The dataset's index
   * @returns {boolean} True when the values are parsed as numbers
   */
  function parsesValues(config, datasetIndex) {
    const parsing = readCore().readOption(config, datasetIndex, "parsing").value;
    return parsing !== false && typeof parsing !== "function";
  }

  /**
   * Everything this file reads from a radar config for the words, read once. The rules and the words both use this reading, so a setting that
   * answers differently each time it is read cannot pass the rules with one answer and be described with another. Whether each series is drawn
   * is asked of chartjs-cartesian.js's seriesIsDrawn, which reads each option through the shared readOption (the line, every point, the
   * colours plugin's palette, the floors and limits every type has).
   * @param {Object} config - A Chart.js radar config
   * @param {Object} model - from toModel(config)
   * @returns {Object} The reading
   */
  function readRadar(config, model) {
    const options = config.options || {};
    const scale = radialScale(options);
    const datasets = config.data.datasets;
    const optionsDatasets = optionsAt(options, ["datasets", RADAR_TYPE]);
    const reading = {
      otherScaleIds: Object.keys(readCore().readScales(options)).filter((id) => id !== RADIAL_SCALE_ID),
      optionsScale: options.scale,
      optionsIndexAxis: optionsDatasets ? optionsDatasets.indexAxis : undefined,
      datasets: datasets.map((ds, index) => ({
        hidden: ds.hidden,
        rAxisID: ds.rAxisID,
        indexAxis: ds.indexAxis,
        parsed: parsesValues(config, index),
        // What the config says of the series in the picture: drawn, not drawn (described, with a note), or not answerable (described, no note). Null: no series in the model, which is refused.
        drawnState: model.series[index] === undefined ? null : cartesianCore().seriesDrawnState(config, index, model.series[index]),
      })),
      scale: {
        type: scale.type,
        display: scale.display,
        pointLabels: scale.pointLabels,
        reverse: scale.reverse,
        startAngle: scale.startAngle,
        min: scale.min,
        max: scale.max,
        suggestedMin: scale.suggestedMin,
        suggestedMax: scale.suggestedMax,
        beginAtZero: scale.beginAtZero,
        hooks: Object.keys(scale).filter((key) => SCALE_HOOK_NAME.test(key) && typeof scale[key] === "function"),
      },
      legend: readLegend(config),
      scaleLabels: scale.labels,
      names: null,
    };
    return reading;
  }

  /**
   * The axis names, read the first time they are asked for and then kept in the reading. They are read late, because a list that is not a
   * list throws, and a series with no values or of another type is refused for that first.
   * @param {Object} reading - from readRadar(config)
   * @param {Object} config - the same Chart.js config
   * @returns {Array} The names
   */
  function namesOf(reading, config) {
    if (reading.names === null) reading.names = axisNames(config, reading.scaleLabels);
    return reading.names;
  }

  // One reading per model: describe() makes a new model for each call and passes the same one to classify and to composeRadar.
  const READINGS = new WeakMap();

  /**
   * The reading for this describe: made the first time it is asked for, then kept for the same model.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @returns {Object} The reading
   */
  function readingFor(model, config) {
    let reading = READINGS.get(model);
    if (!reading) {
      reading = readRadar(config, model);
      READINGS.set(model, reading);
    }
    return reading;
  }

  /**
   * An author bound as Chart.js draws it: a finite number is the scale's end exactly (measured with 5 and 97). Null when not set.
   * @param {*} bound - The scale's `min` or `max`, as read
   * @returns {number|null} The bound, or null when the author did not set it
   */
  function authorBound(bound) {
    return isFiniteNumber(bound) ? bound : null;
  }

  // ---------------------------------------------------------------------
  // Rules
  // ---------------------------------------------------------------------

  /**
   * Are the axis names drawn, and drawn as written? Each case was measured in Chart.js 4.5.1: a scale `display` set to anything but true or
   * "auto" (null included) draws no names; `pointLabels` that is not an options object (false, 0, true) draws none, and null makes Chart.js
   * throw; a `pointLabels.display` set to anything but true draws none; a `callback`, even null, rewrites them; `centerPointLabels` moves
   * each name half a step clockwise of its axis; text under the shared text floor, or a colour under the opacity floor or one the shared reader cannot read, leaves no readable ink.
   * This answers one of four things, not true or false. DRAWN: the names are drawn as the words give them. NOT_DRAWN: the picture
   * draws no name a reader can see (the scale or its `pointLabels` turned off, or the text under the shared floor), which the front door tells as
   * a warning. UNREAD: what the picture shows is not known (a size or a colour the shared reader cannot read, or text over the limit); the chart is
   * described with no warning. WORDS_WRONG: the names drawn would not be the names the words give (a `callback` rewrites them, `centerPointLabels`
   * moves each half a step round, `pointLabels` null makes Chart.js throw), so the chart stays refused.
   * @param {Object} scale - The reading's scale
   * @returns {string} One of NAMES
   */
  function namesState(scale) {
    const pointLabels = scale.pointLabels;
    // What would make the words wrong, wherever the names are drawn, is judged first.
    if (pointLabels === null) return NAMES.WORDS_WRONG;
    if (isOptionsObject(pointLabels) && (pointLabels.callback !== undefined || pointLabels.centerPointLabels)) return NAMES.WORDS_WRONG;
    if (scale.display !== undefined && scale.display !== true && scale.display !== "auto") return NAMES.NOT_DRAWN;
    if (pointLabels === undefined) return NAMES.DRAWN;
    if (!isOptionsObject(pointLabels)) return NAMES.NOT_DRAWN;
    if (pointLabels.display !== undefined && pointLabels.display !== true) return NAMES.NOT_DRAWN;
    // The text floor, the text limit and the colour reader every type uses (chartjs-read.js readTextVisibility).
    const { readTextVisibility, TEXT } = readCore();
    const visibility = readTextVisibility(pointLabels.font, pointLabels.color);
    if (visibility === TEXT.REFUSED) return NAMES.UNREAD;
    return visibility === TEXT.SHOWN ? NAMES.DRAWN : NAMES.NOT_DRAWN;
  }

  /** What namesState and namesHiddenState answer. */
  const NAMES = Object.freeze({ DRAWN: "drawn", NOT_DRAWN: "not-drawn", UNREAD: "unread", WORDS_WRONG: "words-wrong" });

  /**
   * Would the names the words give not be the names in the picture, or would the picture not be drawn as the words say? Each case was measured in
   * Chart.js 4.5.1. Returns true for: a scale of another type (Chart.js throws), axis names not drawn as written, a bound that is set but not a
   * finite number, bounds that meet or cross, a value outside an author bound, a span Chart.js cannot draw, a scale hook, a `reverse` or
   * `startAngle` that is not a plain setting, `options.scale` with anything in it, a scale other than `r`, a dataset on another scale or index
   * axis, values Chart.js does not parse, a series that draws no ink, and a legend the words cannot follow.
   * @param {Object} model - from toModel(config)
   * @param {Object} reading - from readRadar(config)
   * @returns {boolean} True when the config sets something the words cannot match
   */
  function setsSomethingTheWordsCannotMatch(model, reading) {
    const { scale } = reading;

    // Another scale beside `r` is drawn too (measured: a leftover `y` draws a linear axis), and one a dataset names is a second radar scale.
    if (reading.otherScaleIds.length > 0) return true;
    if (reading.datasets.some((ds) => isSet(ds.rAxisID) && ds.rAxisID !== RADIAL_SCALE_ID)) return true;
    // An index axis other than `r`, on a dataset or in `options.datasets.radar`, makes Chart.js throw (measured; `options.indexAxis` and a
    // dataset's own `datasets.radar.indexAxis` change nothing).
    if (reading.datasets.some((ds) => isSet(ds.indexAxis) && ds.indexAxis !== RADIAL_SCALE_ID)) return true;
    if (isSet(reading.optionsIndexAxis) && reading.optionsIndexAxis !== RADIAL_SCALE_ID) return true;
    if (hasOptionsScale(reading.optionsScale)) return true;
    if (isSet(scale.type) && scale.type !== RADIAL_SCALE_TYPE) return true;

    if (namesState(scale) === NAMES.WORDS_WRONG) return true;
    // A hook can move the scale's ends after the config's are read (measured with afterDataLimits and beforeUpdate).
    if (scale.hooks.length > 0) return true;

    if (isSet(scale.reverse) && typeof scale.reverse !== "boolean") return true;
    if (isSet(scale.startAngle) && !isFiniteNumber(scale.startAngle)) return true;

    // A bound Chart.js would read some other way (a string, NaN), bounds that meet (nothing is drawn) or cross (Chart.js swaps them).
    if ((isSet(scale.min) && !isFiniteNumber(scale.min)) || (isSet(scale.max) && !isFiniteNumber(scale.max))) return true;
    const min = authorBound(scale.min);
    const max = authorBound(scale.max);
    if (min !== null && max !== null && min >= max) return true;
    // A value below the author's minimum is drawn on the far side of the centre, and one above the maximum outside the grid.
    const values = model.series.flatMap((r) => r.values).filter((v) => v !== null);
    if (min !== null && values.some((v) => v < min)) return true;
    if (max !== null && values.some((v) => v > max)) return true;
    // A span past MAX_DRAWN_SPAN, or a value or end past it, is drawn in the wrong place or not at all.
    let low = min ?? Infinity;
    let high = max ?? -Infinity;
    for (const v of values) {
      if (v < low) low = v;
      if (v > high) high = v;
    }
    if (!(high - low <= MAX_DRAWN_SPAN) || Math.max(Math.abs(low), Math.abs(high)) > MAX_DRAWN_SPAN) return true;

    // Values Chart.js does not parse are not drawn, and a series with no line and no points is not seen (measured).
    if (reading.datasets.some((ds) => !ds.parsed)) return true;
    // A series the picture does not show is described with a note, and one the config cannot answer for with none: neither is a refusal. A dataset with no series in the model is.
    if (reading.datasets.some((ds) => ds.drawnState === null)) return true;

    if (reading.legend === LEGEND.UNREADABLE) return true;
    // A legend entry for a series with no label shows the word "undefined" (or "null"), and one with a blank label shows a swatch with no
    // name, so the legend does not name that series (measured).
    if (reading.legend === LEGEND.DRAWN) {
      const { isUnlabelled } = radarBuilderCore();
      if (model.series.some((r) => r.name === null || (typeof r.name === "string" && isUnlabelled(r.name)))) return true;
    }
    return false;
  }

  /**
   * The rules that only a radar meets. This runs after the checks every family shares (chartjs.js classify), so a config that gets here has a
   * title on one line, no series hidden with `hidden: true`, `data.labels` of text, and finite values.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @param {Object} REASONS - the front door's frozen reasons
   * @param {Object[]} [notes] - receives one note for each series the picture shows less of than the words say (the front door turns them into warnings)
   * @returns {string|null} The refusal reason, or null when the family has no objection
   */
  function classify(model, config, REASONS, notes = []) {
    const reading = readingFor(model, config);
    // Chart.js hides a series whose `hidden` is any truthy value (measured: 1 and "false" hide it; 0 and null do not).
    if (reading.datasets.some((ds) => ds.hidden)) return REASONS.HIDDEN_SERIES;
    // A series with no values has no highest, lowest or average to state.
    if (model.series.some((r) => r.values.length === 0)) return REASONS.NO_DATA;
    // A dataset of another type is drawn as that type, not as a polygon.
    if (model.series.some((r) => r.kind !== RADAR_KIND)) return REASONS.UNSUPPORTED_SERIES_TYPE;

    const names = namesOf(reading, config);
    // With no names, Chart.js draws every value on one line from the centre (measured).
    if (names.length === 0) return REASONS.MISSING_LABELS;
    if (names.some((name) => typeof name !== "string")) return REASONS.NON_STRING_LABEL;
    // A series with fewer values than axes leaves axes empty, and one with more wraps round onto the first axes (measured).
    if (model.series.some((r) => r.values.length !== names.length)) return REASONS.INVALID_CONFIG;
    if (names.length < MIN_AXES) return REASONS.INVALID_CONFIG;
    // Every value of every series missing: there is nothing to describe.
    if (model.series.every((r) => r.values.every((v) => v === null))) return REASONS.NO_DATA;

    // Finite values can still sum past the largest number, and the average of an infinite total is not a number a reader can be told.
    if (model.series.some((r) => !Number.isFinite(r.values.reduce((sum, v) => sum + v, 0)))) {
      return REASONS.NON_FINITE_TOTAL;
    }
    if (setsSomethingTheWordsCannotMatch(model, reading)) return REASONS.INVALID_CONFIG;
    // What a config shows of the drawn call's radar findings: a series label that is a list,
    // names hidden by their own backdrop or an angle line, and a series under another's fill.
    if (config.data.datasets.some((dataset) => Array.isArray(dataset.label))) return REASONS.INVALID_CONFIG;
    // Names not drawn, or hidden by what the scale draws round them, are still described, with one note for the warning;
    // names the config cannot answer for are described with no note.
    if (namesState(reading.scale) === NAMES.NOT_DRAWN || namesHiddenState(config) === NAMES.NOT_DRAWN) notes.push({ kind: "axis-names-not-seen" });
    // A series the picture does not show, or draws wholly under another's fill, is still described from its data, with a note for the warning
    // One the config cannot answer for is described with no note.
    const { SERIES_STATE } = cartesianCore();
    const underFill = seriesUnderFills(config, model, reading.scale);
    reading.datasets.forEach((ds, index) => {
      if (ds.drawnState === SERIES_STATE.NOT_DRAWN) notes.push({ kind: "series-not-seen", series: index });
      else if (underFill.has(index)) notes.push(cartesianCore().coveredNote(index));
      else if (ds.drawnState === SERIES_STATE.PARTLY) notes.push({ kind: "marks-not-seen", series: index, mark: "point" });
    });
    notes.push(...seriesInOneColour(config, model, new Set(notes.filter((note) => note.kind === "series-not-seen").map((note) => note.series))));
    return null;
  }

  /**
   * The radar series drawn in the same colour: each compared by the line and the points it draws (its fill is not compared). A series the
   * picture is not known to show, or whose line or colours cannot be read, is left out.
   * @returns {Object[]} `same-colour` notes, each with the group's series indexes in `members`
   */
  function seriesInOneColour(config, model, skip) {
    const { drawnColoursOf, groupsInOneColour } = readCore();
    const { lineIsVisible } = cartesianCore();
    const members = model.series.map((series, index) => {
      // A series with no values draws nothing to be alike.
      const held = series.values.filter((v) => v !== null).length;
      if (skip.has(index) || held === 0) return null;
      try {
        const count = series.values.length;
        const colours = drawnColoursOf(config, index, { lineShows: lineIsVisible(config, index, held), count, fillDefault: RADAR_DEFAULT_FILL });
        return colours === null ? null : { index, kind: RADAR_KIND, colours };
      } catch (problem) {
        // cartesian's own "cannot be read" mark, thrown by lineIsVisible.
        if (!problem || problem.cannotRead !== true) throw problem;
        return null;
      }
    });
    return groupsInOneColour(members).map((group) => ({ kind: "same-colour", series: group[0], members: group }));
  }

  /**
   * Are the axis names hidden by what the scale draws round them? A name drawn in its backdrop's
   * colour, as a canvas draws the two. NOT_DRAWN when a name is covered; UNREAD when a padding or width cannot be read, so nothing
   * is known about it; otherwise DRAWN. A backdrop padded past the shared
   * padding limit and an angle line wider than the grid-line limit are NOT counted: all five names showed on yellow boxes padded 26, 40
   * and 100 and beside spokes 21, 30 and 60 wide, so the settings cannot say a name is hidden (the drawn call counts each name's own pixels).
   * @param {Object} config - A Chart.js radar config
   * @returns {string} NAMES.NOT_DRAWN, NAMES.UNREAD or NAMES.DRAWN
   */
  function namesHiddenState(config) {
    const { readColourAlpha, sameDrawnColour, readPadding, isPlainNumber } = readCore();
    const scale = radialScale(config.options || {});
    const labels = isOptionsObject(scale.pointLabels) ? scale.pointLabels : {};
    const backdrop = labels.backdropColor;
    const backdropShows = typeof backdrop === "string" && (readColourAlpha(backdrop) || 0) > 0;
    if (backdropShows && sameDrawnColour(labels.color === undefined ? DEFAULT_NAME_COLOUR : labels.color, backdrop)) return NAMES.NOT_DRAWN;
    let unread = false;
    if (backdropShows && labels.backdropPadding !== undefined) {
      const padding = readPadding(labels.backdropPadding);
      if (padding === null) unread = true;
    }
    const angle = isOptionsObject(scale.angleLines) ? scale.angleLines : {};
    if (angle.lineWidth !== undefined && angle.display !== false) {
      const widths = Array.isArray(angle.lineWidth) ? angle.lineWidth : [angle.lineWidth];
      if (widths.some((width) => !isPlainNumber(width))) unread = true;
    }
    return unread ? NAMES.UNREAD : NAMES.DRAWN;
  }
  // Chart.js 4.5.1's own text colour (Chart.defaults.color), which the names take when none is set.
  const DEFAULT_NAME_COLOUR = "#666";

  /**
   * Is a series drawn wholly inside another's fill, at COVER_OPACITY or more, as far as a config shows it?
   * Chart.js's filler fills a radar series with no `fill` set to "start" (the radar's own default) in its background colour, so an opaque
   * `backgroundColor` alone fills it. A radar's fill is painted in its `below` colour (or its background colour) wherever it lies: measured,
   * `above` is not used. The fill reaches from the series' outline to a level: the centre for "start", "origin" (0 when the scale
   * holds it), "shape" and `true`; the outer edge for "end"; a `{ value }`; or another series' outline. A series is under it when every value
   * lies between the two on its axis. Several fills over one series add up. As for a line chart, a series whose
   * point radius or half line width reaches past the front's edge is not told, and neither is one where either series sets a tension, a
   * `stepped` or a `cubicInterpolationMode`, because a curved edge is not the straight one read here.
   * @param {Object} config - A Chart.js radar config
   * @param {Object} model - from toModel(config)
   * @param {Object} scale - the radial scale as the one reading of the settings holds it
   * It does not refuse: the front door describes the chart and tells the reader that the picture does not show each series found.
   * @returns {Set<number>} The indexes of the series found wholly under others' fills
   */
  function seriesUnderFills(config, model, scale) {
    const { readPlainOption, readColourAlpha, isOptionObject } = readCore();
    const datasets = config.data.datasets;
    const found = new Set();
    if (datasets.length < 2) return found;
    const options = config.options || {};
    const plugins = isOptionsObject(options.plugins) ? options.plugins : {};
    const filler = isOptionsObject(plugins.filler) ? plugins.filler : {};
    if (filler.drawTime !== undefined && filler.drawTime !== "beforeDatasetDraw") return found;
    const reverse = !!radialScale(options).reverse;
    const read = (index, name, fallback) => {
      const option = readPlainOption(config, index, name, "line", index);
      if (option.cannotRead) return undefined;
      return option.found ? option.value : fallback;
    };
    const drawOrder = datasets.map((_, index) => index).sort((a, b) => (Number(datasets[a].order) || 0) - (Number(datasets[b].order) || 0) || a - b);
    const { isCurvedLine, linePixelReach, unitsForPixel } = cartesianCore();
    const unitsPerPixel = unitsForPixel(model.series.flatMap((series) => series.values).filter((v) => v !== null), scale, NOMINAL_RADIUS_PIXELS);
    // How far a series paints past its value, in the axis's units, and whether its line is curved. Null where the settings cannot say: nothing
    // is then said of a series behind it, or of it.
    const shapeOf = (index) => {
      try {
        return isCurvedLine(config, index) ? null : linePixelReach(config, index, true) * unitsPerPixel;
      } catch (problem) {
        if (!problem || problem.cannotRead !== true) throw problem;
        return null;
      }
    };
    // Each dataset's fill as [low, high] per axis with its alpha, or null for none.
    const fillOf = (index) => {
      const fillOption = read(index, "fill", RADAR_DEFAULT_FILL);
      const background = read(index, "backgroundColor", undefined);
      if (fillOption === undefined) return null;
      let target = isOptionObject(fillOption) && fillOption.target !== undefined ? fillOption.target : fillOption;
      if (target === undefined) target = !!background;
      if (target === false || target === null) return null;
      const colour = isOptionObject(fillOption) && fillOption.below !== undefined ? fillOption.below : background;
      const alpha = readColourAlpha(colour);
      if (alpha === null || alpha < COVER_OPACITY_PART) return null;
      const values = model.series[index].values;
      let level;
      if (target === true || target === "origin") level = values.map(() => 0);
      else if (target === "start" || target === "shape") level = values.map(() => (reverse ? Infinity : -Infinity));
      else if (target === "end") level = values.map(() => (reverse ? -Infinity : Infinity));
      else if (isOptionObject(target) && Number.isFinite(Number(target.value))) level = values.map(() => Number(target.value));
      else if (Number.isInteger(Number.parseFloat(target))) {
        const text = String(target);
        const at = text[0] === "-" || text[0] === "+" ? index + Number.parseFloat(text) : Number.parseFloat(text);
        if (!model.series[at] || at === index) return null;
        level = model.series[at].values;
      } else return null;
      // A gap breaks the outline the fill follows, so what such a fill covers is not known from the config.
      if (values.includes(null) || level.includes(null)) return null;
      // The front's own line and points paint past its value on the line's side of the area.
      const past = shapeOf(index);
      if (past === null) return null;
      return {
        alpha,
        low: values.map((v, i) => Math.min(v, level[i]) - (v <= level[i] ? past : 0)),
        high: values.map((v, i) => Math.max(v, level[i]) + (v >= level[i] ? past : 0)),
      };
    };
    drawOrder.forEach((behind, position) => {
      const fills = drawOrder.slice(0, position).map(fillOf).filter(Boolean);
      if (fills.length === 0) return;
      const reach = shapeOf(behind);
      if (reach === null) return;
      // Each value must be covered at its place and, where the series behind paints past it, above and below as well. A missing
      // value has no mark, and a series with none at all is not under anything.
      const { values: own } = model.series[behind];
      const covered = own.some((v) => v !== null) && own.every((v, axis) =>
        v === null || (reach === 0 ? [v] : [v - reach, v, v + reach]).every((height) => {
          const through = fills.reduce((left, fill) => (height >= fill.low[axis] - COVER_TOLERANCE && height <= fill.high[axis] + COVER_TOLERANCE ? left * (1 - fill.alpha) : left), 1);
          return 1 - through >= COVER_OPACITY - COVER_TOLERANCE;
        }),
      );
      if (covered) found.add(behind);
    });
    return found;
  }
  // The fill a radar series has when none is set (Chart.js 4.5.1's RadarController elements.line.fill), and the cover opacity
  // (covers add up). A fill fainter than the opacity floor cannot add to a cover worth counting.
  const RADAR_DEFAULT_FILL = "start";
  // A fill hides what is under it only when it is fully solid. A dark outline with its points showed plainly through
  // a fill of 0.8, fainter at 0.9, and was gone at 1. The drawn call counts the pixels between.
  const COVER_OPACITY = 1;
  const COVER_TOLERANCE = 1e-9;
  const COVER_OPACITY_PART = 0.2;
  // The radius a radar is taken to have, in pixels, where a config names no canvas: half the plot height a line chart is taken to have.
  const NOMINAL_RADIUS_PIXELS = 75;

  // ---------------------------------------------------------------------
  // Composition
  // ---------------------------------------------------------------------

  /**
   * The radar facts in the form that comes from a config alone: every series is drawn, and `configForm` holds what the author set about the
   * scale (each end, or null) and whether the first axis is at the top. The radar builder reads `configForm` in place of a scale end and a ring
   * count it cannot know.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @returns {Object} The radar facts
   */
  function toRadarFacts(model, config) {
    const reading = readingFor(model, config);
    const axes = namesOf(reading, config).map((label, index) => ({ id: String(index), label }));
    const curves = model.series.map((series, index) => ({
      id: String(index),
      label: series.name ?? "",
      values: series.values.slice(),
      drawn: true,
    }));
    return {
      title: model.title,
      axes,
      curves,
      N: axes.length,
      K: curves.length,
      noRange: false,
      inverted: false,
      maxUnplotted: false,
      legend: reading.legend === LEGEND.DRAWN,
      tabled: curves,
      compared: curves,
      configForm: {
        min: authorBound(reading.scale.min),
        max: authorBound(reading.scale.max),
        reverse: reading.scale.reverse === true,
        firstAxisAtTop: firstAxisAtTop(reading.scale.startAngle),
      },
    };
  }

  /**
   * The radar describer's three tiers for a Chart.js radar: buildRadarModel on the config's facts, rendered under PROFILES.lines.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @returns {{short: string, shortHTML: string, detailed: string}}
   */
  function composeRadar(model, config) {
    const built = chartsCore().buildRadarModel(toRadarFacts(model, config));
    const rendered = renderCore().renderHtml(built, renderCore().PROFILES.lines);
    // The plain short is the runs joined into text. It is never escaped, because it is not HTML.
    return {
      short: modelCore().flatten(built.short),
      shortHTML: rendered.shortHTML,
      detailed: rendered.detailed,
    };
  }

  /**
   * How many axes Chart.js draws for this radar: the number of its axis names, from the reading the rules and words share.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @returns {number} The count
   */
  function axisCount(model, config) {
    return namesOf(readingFor(model, config), config).length;
  }

  logDebug("Chart.js radar adapter initialised");

  const api = {
    axisCount,
    classify,
    toRadarFacts,
    composeRadar,
    setLogLevel: function (level) {
      if (typeof level === "number" && level >= 0 && level <= 3) {
        currentLogLevel = level;
        logInfo(`Logging level changed to ${level}`);
      } else {
        logWarn("Invalid log level", level);
      }
    },
  };

  root.ChartDescribeChartJsRadial = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
