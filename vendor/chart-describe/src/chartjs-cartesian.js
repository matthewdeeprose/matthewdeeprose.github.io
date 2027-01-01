/**
 * The bar and line rules and describer for the Chart.js adapter.
 *
 * This file holds what only a bar or line chart (and a mixed chart of both,
 * and a horizontal one) needs: the rules that refuse the ones the shared
 * builders cannot describe (stacked, two value axes, a window on the
 * categories and so on), the question of whether the legend names the series,
 * and composeXychart, which builds the xychart describer's three tiers.
 *
 * It reads window.ChartDescribeChartJsRead, ChartDescribeCharts,
 * ChartDescribeModel and ChartDescribeRender when a function runs, never when
 * the file loads. In Node each one falls back to require. The front door,
 * chartjs.js, calls classify and composeXychart from here.
 *
 * The file exports itself as window.ChartDescribeChartJsCartesian. In Node it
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
      console.error(`[Chart Describe ChartJs Cartesian] ERROR: ${message}`, ...args);
    }
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Chart Describe ChartJs Cartesian] WARN: ${message}`, ...args);
    }
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Chart Describe ChartJs Cartesian] INFO: ${message}`, ...args);
    }
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Chart Describe ChartJs Cartesian] DEBUG: ${message}`, ...args);
    }
  }

  // ---------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------

  const ORIENTATION_HORIZONTAL = "horizontal";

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
  // Rules
  // ---------------------------------------------------------------------

  /**
   * Does an entry of `options.scales` that has no `type` get a different kind of scale in Chart.js from the one this text takes it for? Chart.js types such an entry
   * from the CHART's index axis alone (`options.datasets[<chart type>].indexAxis`, then `options.indexAxis`, then "x"), never from a dataset's own `indexAxis`: the entry on
   * that axis becomes a category scale and the entry on the other axis a linear one. This text takes the entry on the index axis it resolved for the category scale and the
   * other for the value scale, so the two disagree for a typeless entry whenever a dataset's own `indexAxis` moves the index axis away from the chart's. An entry with a `type`
   * is not read here (text names on a number scale are a known issue of their own).
   * @param {Object} config - A Chart.js config
   * @param {Object} options - `config.options`, or an empty object
   * @param {Object} scales - The scale objects by id, from readScales
   * @param {string} indexAxis - The index axis this text resolved, "x" or "y"
   * @returns {boolean} True when an entry with no type is a different kind of scale in Chart.js
   */
  function hasMistypedScale(config, options, scales, indexAxis) {
    const perType = Object(options.datasets || {});
    const chartAxis = (perType[config.type] && perType[config.type].indexAxis) || options.indexAxis || "x";
    return ["x", "y"].some((id) => !!scales[id] && !scales[id].type && (id === indexAxis) !== (id === chartAxis));
  }

  /**
   * Does one end of a category window leave the first (or last) category shown? Chart.js rounds a number and holds it inside the list, and
   * reads a name as its place. A name that is not in the list, or is in it twice, is not read as showing it.
   * @param {*} value - The scale's `min` or `max`
   * @param {boolean} isStart - True for `min`
   * @param {Array} labels - The category names
   * @returns {boolean}
   */
  function endShows(value, isStart, labels) {
    if (value === undefined || value === null) return true;
    if (typeof value === "number") return isStart ? value < 0.5 : value >= labels.length - 1.5;
    if (typeof value !== "string") return false;
    const at = labels.indexOf(value);
    return at === labels.lastIndexOf(value) && at === (isStart ? 0 : labels.length - 1);
  }

  /**
   * True when a category index scale carries a window that leaves a category out. Chart.js then shows only some of the categories, and the
   * shared builders would describe all of them. A window that shows every category names the same categories as no window. A scale of
   * another type is not read for this (a text list on a number scale is a separate known issue).
   * @param {Object|undefined} scale - The index axis's scale object, when it has one
   * @param {Array} labels - The category names
   * @returns {boolean} True when a window leaves a category out
   */
  function hasCategoryWindow(scale, labels) {
    if (!scale || (scale.type && scale.type !== "category")) return false;
    return !(endShows(scale.min, true, labels) && endShows(scale.max, false, labels));
  }

  /**
   * Does a window keep a stack from being described? Any start or end on `options.scale`, which Chart.js reads where the axis leaves one
   * unset; any on an index scale of another type; or one on a category scale that leaves a category out.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @param {Object|undefined} index - The index axis's scale object, when it has one
   * @returns {boolean}
   */
  function windowBlocksStack(model, config, index) {
    const hasEnd = (set) => !!set && (set.min != null || set.max != null);
    if (hasEnd(config.options.scale)) return true;
    return hasEnd(index) && ((!!index.type && index.type !== "category") || hasCategoryWindow(index, model.domainAxis.labels));
  }

  /**
   * Does `options.scale` carry a list of names? Chart.js 4.5.1 describes `options.scales` with a fallback to `scale`, so a property that a scale entry leaves unset
   * is read from `options.scale`, and a category scale takes its names from `labels` there before `data.xLabels`, `data.yLabels` and `data.labels` (it reads them with `||`).
   * The names this text reads from the data are then not the ones Chart.js draws, or Chart.js draws none. `labels` is tested for being set as Chart.js tests it (`||`), so a falsy
   * value falls through to the data's own list. Chart.js reads `labels` off whatever `options.scale` is, so an array or a function that carries one is read too, and a null or a
   * string, which has none, changes nothing. A bar or line is refused for it whichever of its scales is the category scale.
   * @param {Object} options - `config.options`, or an empty object
   * @returns {boolean} True when `options.scale` names the categories
   */
  function hasOptionsScaleLabels(options) {
    return !!(options.scale && options.scale.labels);
  }

  /** Distinct value-axis ids used by the datasets, plus extra scales. */
  function hasMultipleValueAxes(config, horizontal) {
    const { readScales } = readCore();
    const idKey = horizontal ? "xAxisID" : "yAxisID";
    const valueKey = horizontal ? "x" : "y";
    const domainKey = horizontal ? "y" : "x";
    const ids = new Set(
      (config.data.datasets || []).map((ds) =>
        ds[idKey] === undefined ? valueKey : ds[idKey],
      ),
    );
    if (ids.size > 1) return true;
    const scaleKeys = Object.keys(readScales(config.options || {}));
    return scaleKeys.some((k) => k !== valueKey && k !== domainKey);
  }

  // What a value scale of a two-axis chart may not set: each moves an end, or piles the scale with another.
  const TWO_AXES_REFUSED_SETTINGS = Object.freeze(["min", "max", "suggestedMin", "suggestedMax", "stack", "stackWeight"]);
  // Nor may options.scale set any of these, which Chart.js reads where a scale leaves one unset.
  const TWO_AXES_REFUSED_SHARED = Object.freeze([...TWO_AXES_REFUSED_SETTINGS, "position", "axis", "display", "reverse", "stacked", "type"]);
  const TWO_AXES_SIDES = Object.freeze(["left", "right"]);
  const TWO_AXES_MAX_SERIES = 4;
  // A scale id that starts with one of these, with no `position` or `axis`, is not taken by Chart.js as a y axis.
  const NOT_A_Y_ID = /^[xr]/i;

  // Which side a plain linear value scale draws on, or null where it is not one. Unset is the left: measured in Chart.js 4.5.1.
  function plainValueScaleSide(id, scale) {
    if (scale.type !== undefined && scale.type !== "linear") return null;
    // A `stacked` of true is refused before this, as a stacked chart.
    if (TWO_AXES_REFUSED_SETTINGS.some((key) => isSet(scale[key])) || scale.reverse) return null;
    if (scale.display !== undefined && !scale.display) return null;
    if (scale.axis !== undefined && scale.axis !== "y") return null;
    if (scale.position === undefined) return scale.axis === "y" || !NOT_A_Y_ID.test(id) ? "left" : null;
    return TWO_AXES_SIDES.includes(scale.position) ? scale.position : null;
  }

  // An axis title the words can quote: displayed, seen, and one line of text.
  function quotableTitle(scale, id, placeholder) {
    const text = readCore().readAxisTitle(scale, id).text;
    if (!scale.title || scale.title.display !== true || typeof text !== "string") return null;
    return text.trim() !== "" && !/[\r\n]/.test(text) && text !== placeholder ? text : null;
  }

  /**
   * The two value axes of a chart this text describes, one drawn on the left and one on the right, or null. It is an upright chart of
   * two to four series with names of their own, with no window on or reversal of the category axis, whose series use exactly two
   * plain linear value scales and whose options hold no other scale but `x`. It reads the window and the reversal from the model, so
   * it is asked after both are set. classify refuses a stacked chart, and any series that is not a bar or a line, whatever this says.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @param {string} placeholderTitle - an axis title that is treated as none
   * @returns {{ids: string[], left: {id: string, series: number[], title: string|null}, right: {id: string, series: number[], title: string|null}}|null}
   */
  function twoValueAxesOf(model, config, placeholderTitle) {
    const { readScales, namesHeardAlike } = readCore();
    if (model.orientation === ORIENTATION_HORIZONTAL || !model.domainAxis || !model.domainAxis.labels) return null;
    const count = model.series.length;
    if (count < 2 || count > TWO_AXES_MAX_SERIES) return null;
    const names = model.series.map((series) => series.name);
    if (!names.every((name) => typeof name === "string" && name.trim() !== "") || namesHeardAlike(names) !== null) return null;
    if (model.categoryWindow || model.categoryAxisReversed) return null;

    const options = config.options || {};
    const scales = readScales(options);
    const datasets = config.data.datasets;
    if (datasets.some((ds) => ds.stack !== undefined || (ds.xAxisID !== undefined && ds.xAxisID !== "x"))) return null;
    const used = datasets.map((ds) => (ds.yAxisID === undefined ? "y" : ds.yAxisID));
    const ids = [...new Set(used)];
    if (ids.length !== 2 || !ids.every((id) => typeof id === "string" && id !== "x" && id !== "r" && scales[id])) return null;
    if (Object.keys(scales).some((key) => key !== "x" && !ids.includes(key))) return null;
    if (TWO_AXES_REFUSED_SHARED.some((key) => isSet(Object(options.scale)[key]))) return null;

    const axes = {};
    for (const id of ids) {
      const side = plainValueScaleSide(id, scales[id]);
      if (side === null || axes[side]) return null;
      axes[side] = { id, series: used.flatMap((own, index) => (own === id ? [index] : [])), title: quotableTitle(scales[id], id, placeholderTitle) };
    }
    return { ids, left: axes.left, right: axes.right };
  }

  // Are two series read against the same value axis? Values on different axes cannot be compared from the config.
  const onOneValueAxis = (model, a, b) => !model.twoValueAxes || model.twoValueAxes.left.series.includes(a) === model.twoValueAxes.left.series.includes(b);

  // The scale types besides "category" that lay an upright chart's categories out from the left.
  const UPRIGHT_NUMBER_SCALES = Object.freeze(["linear", "logarithmic", "timeseries"]);

  /**
   * With `reverse: true`, does the category scale draw the categories in the opposite order to the one the words tell? A category
   * scale does. A number scale on a horizontal chart is drawn from the bottom up, so reversing it gives the usual top-to-bottom
   * order. On an upright chart a number scale places each category at the number its name gives, so it follows the order told only
   * where the names are numbers that rise.
   * @param {string|undefined} type - The category scale's `type`
   * @param {boolean} horizontal - True when the index axis is y
   * @param {Array|null} labels - The category names, in the order the words take them
   * @returns {boolean}
   */
  function reverseTurnsTheOrder(type, horizontal, labels) {
    if (!type || type === "category") return true;
    if (horizontal || !UPRIGHT_NUMBER_SCALES.includes(type)) return false;
    // Dates on a timeseries axis that are out of order are refused before this is read.
    if (type === "timeseries") return true;
    const numbers = (labels || []).map((label) => (typeof label === "string" && label.trim() !== "" ? Number(label) : NaN));
    return numbers.every((n, i) => Number.isFinite(n) && (i === 0 || n > numbers[i - 1]));
  }

  /**
   * Is the category scale written to run backwards, and does the picture then run against the order the words tell? It is the scale
   * Chart.js holds the categories on: `x`, or `y` on a horizontal chart. Only `reverse: true` counts. A dataset moved to another
   * category scale is not drawn on the reversed one, so the chart says nothing.
   * @param {Object} config - A Chart.js config
   * @param {boolean} horizontal - True when the index axis is y
   * @param {Array|null} labels - The category names, in the order the words take them
   * @returns {boolean}
   */
  function categoryAxisReversed(config, horizontal, labels) {
    const domainKey = horizontal ? "y" : "x";
    const idKey = horizontal ? "yAxisID" : "xAxisID";
    const scale = readCore().readScales(config.options || {})[domainKey];
    if (!scale || scale.reverse !== true) return false;
    if (!reverseTurnsTheOrder(scale.type, horizontal, labels)) return false;
    return (config.data.datasets || []).every((ds) => ds[idKey] === undefined || ds[idKey] === domainKey);
  }

  // What can widen an end of a number scale that the config does not set, past the last name on that side.
  const WIDENS_AN_UNSET_END = Object.freeze(["beginAtZero"]);
  const WIDENING_TICKS = Object.freeze(["stepSize", "count", "maxTicksLimit", "precision"]);
  // What options.scale can put on a scale whose own entry is silent about it.
  const SHARED_SCALE_SETTINGS = Object.freeze(["min", "max", "offset", "suggestedMin", "suggestedMax", "grace", "beginAtZero", "ticks"]);
  // A left-out name nearer the window than this part of its width can show at the edge of the plot.
  const WINDOW_EDGE_SHARE = 1 / 20;
  // The largest point, radius and border together in pixels, that the share above covers.
  const LARGEST_POINT_REACH = 12;

  const numberIn = (value) => (typeof value === "number" || (typeof value === "string" && value.trim() !== "") ? Number(value) : NaN);
  const isSet = (value) => value !== undefined && value !== null;

  // How far in pixels any point of the chart paints from its centre: Infinity where that cannot be read.
  function largestPointReach(config, count) {
    let reach = 0;
    try {
      (config.data.datasets || []).forEach((ds, d) => {
        for (let i = 0; i < count; i += 1) {
          if (optionOf(config, d, "pointStyle", "point", i, undefined) === false) continue;
          const radius = optionOf(config, d, "radius", "point", i, DEFAULTS.point.radius);
          const border = optionOf(config, d, "borderWidth", "point", i, DEFAULTS.point.borderWidth);
          if (!Number.isFinite(radius) || !Number.isFinite(border)) throw CANNOT_READ;
          if (radius > 0) reach = Math.max(reach, radius + border);
        }
      });
    } catch (problem) {
      if (problem === CANNOT_READ) return Infinity;
      throw problem;
    }
    return reach;
  }

  // Does every dataset put a mark at every name? A logarithmic value scale draws none for 0 or less.
  function everyNameHasAValue(datasets, count, logarithmic) {
    return datasets.every((ds) => {
      const data = ds.data;
      if (!data || data.length !== count) return false;
      for (let i = 0; i < count; i += 1) {
        const value = numberIn(data[i]);
        if (!Number.isFinite(value) || (logarithmic && value <= 0)) return false;
      }
      return true;
    });
  }

  // The place a category scale's `min` or `max` names, as Chart.js 4.5.1 reads it, or null where it is not a name or a position.
  // The names are all different where this is read.
  function categoryPlace(value, labels) {
    if (typeof value === "string") {
      const at = labels.indexOf(value);
      return at >= 0 ? at : null;
    }
    return Number.isInteger(value) && value >= 0 && value < labels.length ? value : null;
  }

  // Are the bars no wider than their own category, so none left out of the window reaches into the picture?
  function barsKeepToTheirCategory(config) {
    const { isPlainNumber } = readCore();
    const within = (index, name, fallback) => {
      const share = optionOf(config, index, name, undefined, index, fallback);
      return isPlainNumber(share) && share <= 1;
    };
    try {
      return config.data.datasets.every((ds, i) => {
        const thickness = optionOf(config, i, "barThickness", undefined, i, undefined);
        if (thickness !== undefined && thickness !== null) return false;
        return within(i, "categoryPercentage", DEFAULT_CATEGORY_PERCENTAGE) && within(i, "barPercentage", DEFAULT_BAR_PERCENTAGE);
      });
    } catch (problem) {
      if (problem === CANNOT_READ) return false;
      throw problem;
    }
  }

  /**
   * categoryWindow for a category scale: every series lines, or every series bars, drawn so that the marks in the picture are those
   * of the categories from the start to the end. A chart this answers null for, with a category left out, is refused.
   * @returns {{from: number, to: number}|null}
   */
  function namedCategoryWindow(config, horizontal, labels, scale) {
    const { readScales, readOption, KIND_BY_TYPE } = readCore();
    const domainKey = horizontal ? "y" : "x";
    const idKey = horizontal ? "yAxisID" : "xAxisID";
    const options = config.options || {};
    const scales = readScales(options);
    const datasets = config.data.datasets || [];
    if (!labels || !datasets.length || scale.labels || new Set(labels).size !== labels.length) return null;
    if (!isSet(scale.min) && !isSet(scale.max)) return null;

    const from = isSet(scale.min) ? categoryPlace(scale.min, labels) : 0;
    const to = isSet(scale.max) ? categoryPlace(scale.max, labels) : labels.length - 1;
    if (from === null || to === null || from > to || (from === 0 && to === labels.length - 1)) return null;

    if (SHARED_SCALE_SETTINGS.concat("type", "stacked").some((key) => isSet(Object(options.scale)[key]))) return null;
    if (Object.keys(scales).some((key) => scales[key] && scales[key].stacked)) return null;
    if (datasets.some((ds) => ds[idKey] !== undefined && ds[idKey] !== domainKey)) return null;
    if (!everyNameHasAValue(datasets, labels.length, Object(scales[horizontal ? "x" : "y"]).type === "logarithmic")) return null;

    // With the clip changed, marks of left-out categories can be painted outside the plot.
    if (options.clip !== undefined || datasets.some((ds, i) => readOption(config, i, "clip").value !== undefined)) return null;

    const kinds = new Set(datasets.map((ds) => KIND_BY_TYPE[ds.type || config.type]));
    if (kinds.size !== 1) return null;
    // Unset, a chart of bars, or with a bar in it, is padded by half a category at each end, and any other is not.
    const offset = scale.offset !== undefined ? !!scale.offset : config.type === "bar" || kinds.has("bar");
    if (kinds.has("bar")) return offset && barsKeepToTheirCategory(config) ? { from, to } : null;
    if (!kinds.has("line") || offset) return null;

    // Part of a point just outside can show at the edge, by the same measure as on a number scale.
    const reach = largestPointReach(config, labels.length);
    if (reach > LARGEST_POINT_REACH || (reach > 0 && (to - from) * WINDOW_EDGE_SHARE > 1)) return null;
    // With one name shown there is no line to draw, so a series with no point there shows nothing.
    if (from === to && !datasets.every((ds, d) => hasPointAt(config, d, from))) return null;
    return { from, to };
  }

  // Is a point drawn for this dataset at this place? One that cannot be read is not taken as drawn.
  function hasPointAt(config, datasetIndex, item) {
    try {
      if (optionOf(config, datasetIndex, "pointStyle", "point", item, undefined) === false) return false;
      return optionOf(config, datasetIndex, "radius", "point", item, DEFAULTS.point.radius) > 0;
    } catch (problem) {
      if (problem === CANNOT_READ) return false;
      throw problem;
    }
  }

  /**
   * Which of the categories a window on the category axis leaves in the picture, where that can be told from the config
   * alone. A category scale is answered by namedCategoryWindow. On a number scale it answers only for a picture whose marks are exactly those: points and lines on an unpadded scale, every dataset with
   * a value at every name, and no left-out name close enough to the window to show at the edge of the plot. Anywhere else it is
   * null and the chart says nothing about the window.
   * @param {Object} config - A Chart.js config
   * @param {boolean} horizontal - True when the index axis is y
   * @param {Array|null} labels - The category names, in the order the words take them
   * @returns {{from: number, to: number}|null} The first and last category shown, as indexes into labels
   */
  function categoryWindow(config, horizontal, labels) {
    const domainKey = horizontal ? "y" : "x";
    const idKey = horizontal ? "yAxisID" : "xAxisID";
    const options = config.options || {};
    const scales = readCore().readScales(options);
    const scale = scales[domainKey];
    if (scale && (!scale.type || scale.type === "category")) return namedCategoryWindow(config, horizontal, labels, scale);
    if (!scale || scale.type !== "linear") return null;

    const datasets = config.data.datasets || [];
    if (config.type === "bar" || datasets.some((ds) => ds.type === "bar") || scale.offset || scale.grace) return null;
    if (datasets.some((ds) => ds[idKey] !== undefined && ds[idKey] !== domainKey)) return null;
    if (SHARED_SCALE_SETTINGS.some((key) => isSet(Object(options.scale)[key]))) return null;

    const hasMin = isSet(scale.min);
    const hasMax = isSet(scale.max);
    const min = hasMin ? numberIn(scale.min) : -Infinity;
    const max = hasMax ? numberIn(scale.max) : Infinity;
    if (!(hasMin || hasMax) || (hasMin && !Number.isFinite(min)) || (hasMax && !Number.isFinite(max)) || !(min < max)) return null;

    // An end the config leaves unset is taken to stop at the last name, so nothing may push it further.
    if (!(hasMin && hasMax)) {
      if (isSet(hasMin ? scale.suggestedMax : scale.suggestedMin)) return null;
      if (WIDENS_AN_UNSET_END.some((key) => scale[key])) return null;
      if (WIDENING_TICKS.some((key) => isSet(Object(scale.ticks)[key]))) return null;
    }

    const numbers = (labels || []).map((label) => (typeof label === "string" ? numberIn(label) : NaN));
    if (!numbers.length || !numbers.every(Number.isFinite)) return null;
    const inside = numbers.map((n) => n >= min && n <= max);
    const from = inside.indexOf(true);
    const to = inside.lastIndexOf(true);
    const shown = inside.filter(Boolean).length;
    if (!shown || shown === numbers.length || shown !== to - from + 1) return null;
    // With an end set on the only name shown, how wide Chart.js draws the axis cannot be told from the names.
    if (shown === 1 && (numbers[from] === min || numbers[from] === max)) return null;

    if (!everyNameHasAValue(datasets, numbers.length, Object(scales[horizontal ? "x" : "y"]).type === "logarithmic")) return null;

    if (largestPointReach(config, numbers.length) > LARGEST_POINT_REACH) return null;
    const low = hasMin ? min : Math.min(...numbers);
    const high = hasMax ? max : Math.max(...numbers);
    const least = (high - low) * WINDOW_EDGE_SHARE;
    const close = numbers.some((n, i) => !inside[i] && (n < min ? min - n : n - max) < least);
    return close ? null : { from, to };
  }

  // What options.scale can put on a value scale that would move its ends, turn it round or change how values are placed.
  const SHARED_VALUE_SETTINGS = Object.freeze(["min", "max", "reverse", "type", "offset", "stacked"]);

  /**
   * Which of the ends the author set on the value axis leave values out of the picture, where the chart is described from its data
   * all the same. The words say the picture does not show the values under the start, or over the end, so it answers only where
   * that is so: a chart that is not stacked, a linear value scale that runs the usual way with no padding, no `clip`, every dataset
   * on that scale, something still drawn, and no bar left with no length by the very end it starts from. It runs before the values
   * are checked, so it reads only finite numbers.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @returns {{start: boolean, end: boolean}|null} Null where no value is past a set end, or the chart is to be refused as it was
   */
  function valueAxisCut(model, config) {
    const axis = model.valueAxis;
    if (model.family !== "cartesian" || !axis || (axis.min === null && axis.max === null)) return null;
    const labels = model.domainAxis && model.domainAxis.labels;
    if (!labels || !model.series.every((r) => Array.isArray(r.values)) || stackIsAsked(model, config)) return null;

    // The value scale itself.
    const { readScales, readOption } = readCore();
    const options = config.options || {};
    const horizontal = model.orientation === ORIENTATION_HORIZONTAL;
    const [valueKey, domainKey] = horizontal ? ["x", "y"] : ["y", "x"];
    const scales = readScales(options);
    const value = scales[valueKey];
    if ((value.type !== undefined && value.type !== "linear") || value.reverse || value.offset) return null;
    if (SHARED_VALUE_SETTINGS.some((key) => isSet(Object(options.scale)[key]))) return null;
    // An end written as anything but a number (text) moves the picture and is not read, so it cannot be spoken for.
    if (["min", "max"].some((key) => isSet(value[key]) && !Number.isFinite(value[key]))) return null;
    const low = isSet(value.min) ? value.min : -Infinity;
    const high = isSet(value.max) ? value.max : Infinity;
    if (!(low < high)) return null;

    // With the clip changed, values past an end can be painted outside the plot.
    const datasets = config.data.datasets;
    if (options.clip !== undefined || datasets.some((ds, i) => readOption(config, i, "clip").value !== undefined)) return null;
    const idKey = `${valueKey}AxisID`;
    if (datasets.some((ds) => ds[idKey] !== undefined && ds[idKey] !== valueKey)) return null;

    // A window on a number category axis takes values out of the picture too, so they are not counted as drawn. One on a
    // category scale is not described together with a cut.
    const index = scales[domainKey];
    if (hasCategoryWindow(index, labels)) return null;
    let inWindow = () => true;
    if (index && index.type && index.type !== "category" && (isSet(index.min) || isSet(index.max))) {
      if (index.type !== "linear") return null;
      const from = isSet(index.min) ? numberIn(index.min) : -Infinity;
      const to = isSet(index.max) ? numberIn(index.max) : Infinity;
      inWindow = (item) => numberIn(labels[item]) >= from && numberIn(labels[item]) <= to;
    }

    // A bar starts from 0, or from the set end nearest 0 where 0 is outside the ends.
    const base = low > 0 ? low : high < 0 ? high : 0;
    let start = false;
    let end = false;
    let drawn = false;
    for (let i = 0; i < model.series.length; i += 1) {
      const bar = model.series[i].kind === "bar";
      // A `base` of the author's own starts the bar somewhere this does not work out.
      if (bar && readOption(config, i, "base").value !== undefined) return null;
      const values = model.series[i].values;
      for (let item = 0; item < values.length; item += 1) {
        const v = values[item];
        if (!Number.isFinite(v)) continue;
        if (v < low) start = true;
        else if (v > high) end = true;
        else if (bar && v === base) {
          // No length. Where the bar starts from a set end, the value is inside the ends and yet not seen.
          if (base !== 0) return null;
        } else if (item < labels.length && inWindow(item)) drawn = true;
      }
    }
    return (start || end) && drawn ? { start, end } : null;
  }

  /** True when the config asks Chart.js to stack: the value axis (model.stacked) or any scale entry. */
  function stackIsAsked(model, config) {
    const scales = readCore().readScales(config.options || {});
    return model.stacked || Object.keys(scales).some((k) => scales[k] && scales[k].stacked);
  }

  /**
   * True where a value axis of bars can start above 0, which draws the first part of each bar shorter than its value: a `min` above 0,
   * or `beginAtZero` turned off with no `min` or `suggestedMin` of 0 or less to hold the start down. `suggestedMin` alone never
   * moves the start up. A `min` on options.scale is not read here: stackedBarsOf refuses any.
   * @param {Object} value - the value axis's settings
   * @returns {boolean}
   */
  function startsAboveZero(value) {
    const zeroOrLess = (end) => end !== undefined && end !== null && Number(end) <= 0;
    if (Number(value.min) > 0) return true;
    return "beginAtZero" in value && !value.beginAtZero && !zeroOrLess(value.min) && !zeroOrLess(value.suggestedMin);
  }

  /**
   * How a stacked bar chart of several series is piled, or null where it is not one this text describes. It is one of bars only,
   * stacked on the category axis and the value axis, with one value axis, no named group, and a value of 0 or more at every place.
   * The value axis is not logarithmic and does not start above 0, and no window on the category axis leaves a category out.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @returns {{order: number[], firstAt: string}|null} The series in the order Chart.js piles them, and the end the first is drawn at
   */
  function stackedBarsOf(model, config) {
    if (model.family !== "cartesian" || model.series.length < 2 || !model.domainAxis || !model.domainAxis.labels) return null;
    if (!model.series.every((r) => r.kind === "bar" && Array.isArray(r.values))) return null;
    const datasets = config.data.datasets;
    if (datasets.some((ds) => ds.stack !== undefined)) return null;
    const horizontal = model.orientation === ORIENTATION_HORIZONTAL;
    const scales = readCore().readScales(config.options || {});
    const [index, value] = horizontal ? [scales.y, scales.x] : [scales.x, scales.y];
    if (!(index && index.stacked && value && value.stacked)) return null;
    // On a logarithmic axis the parts of a bar are not in proportion to their values.
    if (value.type === "logarithmic") return null;
    if (startsAboveZero(value)) return null;
    // A window that leaves a category out can leave a total naming a bar that is not drawn.
    if (windowBlocksStack(model, config, index)) return null;
    if (hasMultipleValueAxes(config, horizontal)) return null;
    const places = model.domainAxis.labels.length;
    const whole = (r) => r.values.length >= places && r.values.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
    if (!model.series.every(whole) || !stackTotals(model).every(Number.isFinite)) return null;
    const order = pileOrder(datasets);
    const reversed = !!value.reverse;
    const firstAt = horizontal ? (reversed ? "right" : "left") : reversed ? "top" : "bottom";
    return { order, firstAt };
  }

  /** The height of each whole stacked bar, or of the top line of a stack of lines, one for each named category. */
  function stackTotals(model) {
    return model.domainAxis.labels.map((_, item) => model.series.reduce((sum, r) => sum + r.values[item], 0));
  }

  /** The series in the order Chart.js piles them: by `order` (not set is 0), then by position. */
  const pileOrder = (datasets) =>
    datasets.map((_, i) => i).sort((a, b) => (Number(datasets[a].order) || 0) - (Number(datasets[b].order) || 0) || a - b);

  /** The height each series of a stack of lines is drawn at, one list for each series: its own value on top of those piled before it. */
  function runningTotals(model) {
    const { order } = model.stackedLines;
    const sums = model.domainAxis.labels.map(() => 0);
    const tops = [];
    for (const index of order) tops[index] = sums.map((_, item) => (sums[item] += model.series[index].values[item]));
    return tops;
  }

  // The `fill` values that fill from a series down to the axis, or (stack) to the series below. "-1" is read apart.
  const STACKED_AREA_FILLS = Object.freeze([true, "origin", "start", "stack"]);
  const FILL_PREVIOUS = "-1";

  /**
   * Whether the series of a stack of lines are all filled ("areas"), or none is ("lines"). Null for a mix, for any other fill, and for
   * an area a reader cannot see. "-1" fills down to the dataset before this one, so it is read only where that dataset is the one below.
   * @param {Object} config - A Chart.js config
   * @param {Object} model - from toModel(config)
   * @param {number[]} order - the series in pile order
   * @returns {string|null}
   * @throws {Object} CANNOT_READ for a value from a function or a colour that cannot be read
   */
  function stackedMarks(config, model, order) {
    let filled = 0;
    for (let index = 0; index < model.series.length; index += 1) {
      const fill = optionOf(config, index, "fill", "line", index, false);
      if (fill === false || fill === undefined || fill === null) continue;
      const below = order[order.indexOf(index) - 1];
      const known = STACKED_AREA_FILLS.includes(fill) || (fill === FILL_PREVIOUS && index > 0 && below === index - 1);
      if (!known || !areaIsVisible(config, index, model.series[index].values.length)) return null;
      filled += 1;
    }
    if (filled === 0) return "lines";
    return filled === model.series.length ? "areas" : null;
  }

  /** Are the areas filled as Chart.js fills them by default: the filler plugin on, drawing each fill before its own dataset? */
  function fillerIsDefault(config) {
    const plugins = (config.options || {}).plugins;
    const filler = plugins ? plugins.filler : undefined;
    if (filler === false) return false;
    return !filler || filler.drawTime === undefined || filler.drawTime === FILL_PER_DATASET;
  }

  /**
   * How a stacked line chart or stacked area chart of several series is piled, or null where it is not one this text describes. It is one
   * of lines only, upright, stacked on the value axis, with one value axis, no named group, and a value of 0 or more at every place. No
   * series is stepped, spans gaps or draws without a line. The value axis is not logarithmic, and no window on the category axis leaves a category out.
   * Every series is filled, or none is. A stack of areas has no reversed value axis: its sentence names the top edge of each area.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @returns {{order: number[], firstAt: string, marks: string}|null}
   */
  function stackedLinesOf(model, config) {
    if (model.family !== "cartesian" || model.series.length < 2 || !model.domainAxis || !model.domainAxis.labels) return null;
    if (model.orientation === ORIENTATION_HORIZONTAL) return null;
    if (!model.series.every((r) => r.kind === "line" && Array.isArray(r.values))) return null;
    const datasets = config.data.datasets;
    if (datasets.some((ds) => ds.stack !== undefined)) return null;
    const scales = readCore().readScales(config.options || {});
    const [index, value] = [scales.x, scales.y];
    if (!(value && value.stacked) || value.type === "logarithmic") return null;
    if (windowBlocksStack(model, config, index)) return null;
    if (hasMultipleValueAxes(config, false)) return null;
    const places = model.domainAxis.labels.length;
    const whole = (r) => r.values.length >= places && r.values.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
    if (!model.series.every(whole) || !stackTotals(model).every(Number.isFinite)) return null;
    const order = pileOrder(datasets);
    try {
      const unjoined = datasets.some(
        (_, i) =>
          !optionOf(config, i, "showLine", undefined, i, true) ||
          !!optionOf(config, i, "stepped", "line", i, false) ||
          !!optionOf(config, i, "spanGaps", undefined, i, false),
      );
      if (unjoined) return null;
      const marks = stackedMarks(config, model, order);
      if (marks === null || (marks === "areas" && (value.reverse || !fillerIsDefault(config)))) return null;
      return { order, firstAt: value.reverse ? "top" : "bottom", marks };
    } catch (problem) {
      if (problem === CANNOT_READ) return null;
      throw problem;
    }
  }

  // A floating bar chart's words name no end of the value axis, so it may set none of these, on the scale or on options.scale.
  const FLOATING_REFUSED_ENDS = Object.freeze(["min", "max", "suggestedMin", "suggestedMax"]);
  const FLOATING_REFUSED_SHARED = Object.freeze([...FLOATING_REFUSED_ENDS, "reverse", "stacked", "type"]);
  const FLOATING_MAX_SERIES = 4;
  // A name with nothing in it that a reader sees or hears.
  const BLANK_NAME = /^[\s\p{Default_Ignorable_Code_Point}\p{Cc}]*$/u;

  /**
   * May a floating bar chart be described? Its words are those of the chart of the higher numbers, so it needs one to four series with
   * names of their own, one linear value scale that sets no end and runs the usual way, no stacking, its categories in order.
   * A series of another kind, names heard alike, a window on the categories and anything else that refuses the chart of the higher
   * numbers are left to the checks that follow.
   * @param {Object} model - from toModel(config), with `floatingBars`
   * @param {Object} config - the same Chart.js config
   * @returns {boolean}
   */
  function floatingBarsAllowed(model, config) {
    const { readScales } = readCore();
    // Floating bars stay refused on two value axes.
    if (model.twoValueAxes) return false;
    if (model.series.length > FLOATING_MAX_SERIES) return false;
    const names = model.series.map((series) => series.name);
    if (names.some((name) => name === null || BLANK_NAME.test(String(name)))) return false;
    if (new Set(names.map(String)).size !== names.length) return false;
    if (stackIsAsked(model, config) || model.categoryAxisReversed) return false;

    const options = config.options || {};
    const valueKey = model.orientation === ORIENTATION_HORIZONTAL ? "x" : "y";
    const value = readScales(options)[valueKey] || {};
    if (value.type !== undefined && value.type !== "linear") return false;
    if (FLOATING_REFUSED_ENDS.some((key) => isSet(value[key])) || value.reverse || value.stacked) return false;
    if (FLOATING_REFUSED_SHARED.some((key) => isSet(Object(options.scale)[key]))) return false;
    // The lower numbers must add up to a number too, as the higher ones are checked to.
    return model.series.every((series) => Number.isFinite(series.low.reduce((sum, v) => sum + v, 0)));
  }

  /**
   * The rules that only a bar or line chart meets, in the order the front door has always applied them. This runs after the
   * checks every family shares (chartjs.js classify), so a config that gets here has a title, series, labels and finite values.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @param {Object} REASONS - the front door's frozen reasons
   * @param {Object[]} [notes] - receives one note for each thing the picture shows less of than the words say (the front door turns them into warnings)
   * @returns {string|null} The refusal reason, or null when the family has no objection
   */
  function classify(model, config, REASONS, notes = []) {
    const { readScales, indexAxesOf, XYCHART_KINDS } = readCore();

    // A series with no values has no highest, lowest or average to state.
    if (model.series.some((r) => r.values.length === 0)) return REASONS.NO_DATA;
    // Chart.js reads the category names by index, so a list with none gives every value no place: it draws no bar or point. The shared builders
    // would say the values are drawn, so a bar or line with values and an empty list of names is refused.
    if (model.domainAxis.labels.length === 0) return REASONS.MISSING_LABELS;
    // Gaps in every place of every series leave nothing to describe.
    if (model.series.every((r) => !hasValues(r))) return REASONS.NO_DATA;

    // Finite values can still sum past the largest number, and the average of an infinite total is not a number
    // a reader can be told.
    if (model.series.some((r) => !Number.isFinite(r.values.reduce((sum, v) => sum + v, 0)))) {
      return REASONS.NON_FINITE_TOTAL;
    }

    // A chart of one series has nothing to sit on, so stacking changes nothing in it. Of the charts with more, only the stacks
    // stackedBarsOf and stackedLinesOf read are described. A stacked chart refused below for any reason is refused as stacked, as it was before.
    const asked = stackIsAsked(model, config);
    if (asked && model.series.length > 1 && !model.stackedBars && !model.stackedLines) return REASONS.STACKED;
    const reason = classifyDrawing(model, config, REASONS, notes);
    if (asked && reason !== null) return REASONS.STACKED;
    // A two-axis chart that anything else would refuse keeps the answer it has for its two axes.
    return model.twoValueAxes && reason !== null ? REASONS.MULTIPLE_VALUE_AXES : reason;
  }

  /** classify, after the checks on the values and on stacking. */
  function classifyDrawing(model, config, REASONS, notes) {
    const { readScales, indexAxesOf, XYCHART_KINDS } = readCore();
    const options = config.options || {};
    const scales = readScales(options);
    if (config.data.datasets.some((ds) => ds.stack !== undefined)) {
      return REASONS.NAMED_STACK_GROUPS;
    }
    if (!model.twoValueAxes && hasMultipleValueAxes(config, model.orientation === ORIENTATION_HORIZONTAL)) {
      return REASONS.MULTIPLE_VALUE_AXES;
    }
    if (model.series.some((r) => !XYCHART_KINDS.includes(r.kind))) {
      return REASONS.UNSUPPORTED_SERIES_TYPE;
    }
    // Chart.js indexes each dataset on its own axis, so datasets that disagree are not one chart this text can describe.
    if (indexAxesOf(config, options).size > 1) return REASONS.INVALID_CONFIG;
    // Chart.js types a scale entry that has no type from the chart's own index axis, not from a dataset's own, so the text would describe the wrong kind of scale.
    if (hasMistypedScale(config, options, scales, model.orientation === ORIENTATION_HORIZONTAL ? "y" : "x")) return REASONS.INVALID_CONFIG;
    // Chart.js reads a list of names from options.scale before the data's own lists, so the names read here would not be the ones it draws.
    if (hasOptionsScaleLabels(options)) return REASONS.INVALID_CONFIG;
    // Chart.js shows only the categories between the index scale's min and max, and the shared builders describe every one, so the
    // chart is described only where the words can say which the picture shows (categoryWindow).
    if (!model.categoryWindow && hasCategoryWindow(scales[model.orientation === ORIENTATION_HORIZONTAL ? "y" : "x"], model.domainAxis.labels)) return REASONS.INVALID_CONFIG;
    // With `parsing: false` Chart.js takes each plain number as an already parsed row with no x or y, and draws nothing for it.
    if (hasParsingOff(config)) return REASONS.INVALID_CONFIG;
    // Chart.js draws a series label that is a list on several lines of the legend, one per item, and the words would join them with a comma.
    if (config.data.datasets.some((dataset) => Array.isArray(dataset.label))) return REASONS.INVALID_CONFIG;
    // The words state the value axis's ends when the author set one, and a function or format on its tick labels can make the picture show others.
    if (model.valueAxis !== null && (model.valueAxis.min !== null || model.valueAxis.max !== null)) {
      if (rewritesTickLabels(scales[model.orientation === ORIENTATION_HORIZONTAL ? "x" : "y"])) return REASONS.INVALID_CONFIG;
    }
    // The words name every category, so a tick-label function on the category axis can draw other names.
    if (categoryTicksAreRewritten(scales, model.orientation === ORIENTATION_HORIZONTAL ? "y" : "x")) return REASONS.INVALID_CONFIG;
    // A series Chart.js draws with nothing a reader could see, or draws another series on top of, is still described from its data, with a
    // note for the warning that tells the reader the picture shows less (the data is always described). What cannot
    // be read from the config (a colour from a function, a size over the limit) is described with no note, because nothing is known about the picture.
    const states = config.data.datasets.map((dataset, index) => seriesDrawnState(config, index, model.series[index]));
    states.forEach((state, index) => {
      if (state === SERIES_STATE.NOT_DRAWN) notes.push({ kind: "series-not-seen", series: index });
      else if (state === SERIES_STATE.PARTLY) notes.push({ kind: "marks-not-seen", series: index, mark: model.series[index].kind === "bar" ? "bar" : "point" });
    });
    // In a stacked chart a bar stands on the bars before it, not on zero, so the two readings of one bar over another do not apply.
    if (!model.stackedBars) notes.push(...barsBehindOthers(config, model));
    // What a config shows of the drawn call's findings. Two stay refusals, because the words would be wrong: a bar
    // painted away from its value or cut by its clip, and a value past a set end where the words cannot say that the
    // picture leaves it out (valueAxisCut). Two are only what the picture shows and are described with a note: bars
    // that overlap, and a series under another's fill or under full-width bars.
    try {
      if (barsAreMovedOrCut(config)) return REASONS.INVALID_CONFIG;
      if (valuesPastSetEnds(model) && !model.valueCut) return REASONS.INVALID_CONFIG;
    } catch (problem) {
      if (problem === CANNOT_READ) return REASONS.INVALID_CONFIG;
      throw problem;
    }
    notes.push(...barsOverlapNotes(config, model));
    // A stack of lines is drawn at its running totals, so what lies under what is read there. It reads bars from zero, so floating bars,
    // which have no line to fill, are left to barsBehindOthers and to the drawn call.
    if (!model.stackedBars && !model.floatingBars) notes.push(...seriesUnderOthers(config, model.stackedLines ? asDrawn(model) : model));
    dropPartsOfHidden(notes);
    // Series the config draws in exactly one colour, told last. A series the picture is not known to show, or shows none of, is
    // told as that and not by its colour.
    const notShown = new Set(states.map((state, index) => (state === SERIES_STATE.DRAWN || state === SERIES_STATE.PARTLY ? -1 : index)));
    for (const note of notes) if (note.kind === "series-not-seen" || note.kind === "series-same-place") notShown.add(note.series);
    notes.push(...seriesInOneColour(config, model, notShown));
    return null;
  }

  /** The values a series holds: a gap (null) is not one. */
  const presentValues = (series) => series.values.filter((value) => value !== null);

  /** False for a series that is gaps in every place: it has no mark to hide, to cover or to colour. */
  const hasValues = (series) => series.values.some((value) => value !== null);

  // How far a bar may be painted from its value, in pixels (the drawn call's BAR_END_PIXELS): Chart.js's own inflateAmount "auto" is a third.
  const BAR_END_PIXELS = 1;

  /** The bar datasets' indexes. */
  function barIndexes(config) {
    const { KIND_BY_TYPE } = readCore();
    return config.data.datasets.map((_, index) => index).filter((index) => KIND_BY_TYPE[config.data.datasets[index].type || config.type] === "bar");
  }

  /**
   * Is a bar painted away from its value, or cut away by its own clip? A `minBarLength` over a pixel paints a
   * small value as a longer bar (`minBarLength: 100` draws 100 px for a 0); an `inflateAmount` over a pixel either way paints every bar past its value
   * (as `inflateAmount: 60` does); a negative clip cuts into the plot (-284, and a left edge of -400, cut the bars away). Each is read from the place Chart.js
   * takes it; a function cannot be read.
   * @throws {Object} CANNOT_READ for a value from a function
   */
  function barsAreMovedOrCut(config) {
    const { isPlainNumber, readOption, isOptionObject } = readCore();
    return barIndexes(config).some((index) => {
      // A dataset option, not one of the bar element's (Chart.defaults.elements.bar has no minBarLength).
      const least = optionOf(config, index, "minBarLength", undefined, index, undefined);
      if (least !== undefined && least !== null && (!isPlainNumber(least) || least > BAR_END_PIXELS)) return true;
      const inflate = optionOf(config, index, "inflateAmount", "bar", index, undefined);
      if (isPlainNumber(inflate) && Math.abs(inflate) > BAR_END_PIXELS) return true;
      const clip = readOption(config, index, "clip").value;
      if (typeof clip === "function") throw CANNOT_READ;
      if (isPlainNumber(clip)) return clip < 0;
      return isOptionObject(clip) && ["left", "top", "right", "bottom"].some((side) => isPlainNumber(clip[side]) && clip[side] < 0);
    });
  }

  /**
   * Do grouped bars reach into the next category (`barPercentage: 20` drew one block, so no day could be told from the next)?
   * Read in shares of a category from barPlace: a bar wider than its category's half each side. Two bars of one category that overlap are
   * not refused here: what shows of the one behind is for seriesUnderOthers to judge (at `barPercentage:
   * 3` the blue still shows). A thickness in pixels depends on the canvas and is left to the drawn call.
   * @throws {Object} CANNOT_READ for a value from a function
   */
  function barsOverlap(config, model) {
    if (model.domainAxis.labels.length < 2) return false;
    const bars = barIndexes(config);
    const grouped = bars.filter((index) => optionOf(config, index, "grouped", undefined, index, true));
    // Stacked bars share one place in each category: each is placed as if it were the only one.
    const shared = model.stackedBars ? [] : grouped;
    const places = (model.stackedBars ? bars : grouped).map((index) => barPlace(config, index, shared)).filter((place) => place !== null && !place.inPixels);
    return places.some((place) => Math.abs(place.centre) + place.width / 2 > HALF_CATEGORY + EPSILON);
  }

  /**
   * barsOverlap as a note: the chart is described, and the drawn call's own sentence tells the reader that the bars of
   * neighbouring categories are drawn over each other. It names the first two categories, as every neighbouring pair is drawn so. A value from a
   * function (a thickness the config cannot answer for) is described with no note, because nothing is known about the picture.
   * @returns {Object[]} One `bars-overlap` note, or none
   */
  function barsOverlapNotes(config, model) {
    try {
      return barsOverlap(config, model) ? [{ kind: "bars-overlap", item: 0, other: 1 }] : [];
    } catch (problem) {
      if (problem === CANNOT_READ) return [];
      throw problem;
    }
  }
  const HALF_CATEGORY = 0.5;
  const EPSILON = 1e-9;

  /** Is a value past an end the author set (`max: 4` under a value of 5 cuts its bar off; a point past an end is not drawn)? */
  function valuesPastSetEnds(model) {
    const axis = model.valueAxis;
    if (!axis || (axis.min === null && axis.max === null)) return false;
    // A whole stacked bar ends at its total. The allowance is for a sum of decimals a hair over the number typed.
    const hair = (total) => total * Number.EPSILON * model.series.length;
    if (model.stackedBars && axis.max !== null && stackTotals(model).some((total) => total - axis.max > hair(total))) return true;
    // Every point of a stack of lines is drawn at its running total, not at its own value.
    if (model.stackedLines) {
      return runningTotals(model).some((tops) => tops.some((t) => (axis.min !== null && axis.min - t > hair(t)) || (axis.max !== null && t - axis.max > hair(t))));
    }
    return model.series.some((series) => presentValues(series).some((v) => (axis.min !== null && v < axis.min) || (axis.max !== null && v > axis.max)));
  }

  /** The model with each series of a stack of lines holding the heights its points are drawn at. */
  const asDrawn = (model) => {
    const tops = runningTotals(model);
    return { ...model, series: model.series.map((series, index) => ({ ...series, values: tops[index] })) };
  };

  // The fill targets Chart.js 4.5.1's filler reads (its own list), and the fill a dataset of each type has where none is set.
  const FILL_TARGETS = Object.freeze(["origin", "start", "end", "stack", "shape"]);

  /**
   * The fill Chart.js's filler decodes from a dataset's options, as it decodes it (read from chart.umd.js 4.5.1): `false`; a level ("origin",
   * "start", "end", or `{ value }`); another dataset's index; or "stack" or "shape". With no `fill` set and no target in a `fill` object, a
   * dataset with any background colour is filled to "origin". Null when it cannot be read.
   * @param {*} fill - The `fill` option, as read
   * @param {*} background - The line's background colour, as read
   * @param {number} datasetIndex - The dataset's index
   * @param {number} count - How many datasets there are
   * @returns {*} The decoded fill, or null
   */
  function decodeFill(fill, background, datasetIndex, count) {
    const { isOptionObject } = readCore();
    let target = isOptionObject(fill) && fill.target !== undefined ? fill.target : fill;
    if (isOptionObject(target) && !("value" in target)) target = undefined;
    if (target === undefined) target = !!background;
    if (target === false || target === null) return false;
    if (target === true) return "origin";
    if (isOptionObject(target)) return Number.isFinite(Number(target.value)) ? { value: Number(target.value) } : false;
    const number = Number.parseFloat(target);
    if (Number.isInteger(number)) {
      const text = String(target);
      const at = text[0] === "-" || text[0] === "+" ? datasetIndex + number : number;
      return at === datasetIndex || at < 0 || at >= count ? false : at;
    }
    return FILL_TARGETS.includes(target) ? target : null;
  }

  /**
   * Is a series drawn wholly under what is drawn after it, at COVER_OPACITY or more, as far as a config shows it?
   * Read in the config's own units, so no canvas is needed: each category is one step along, and each value where it is.
   * The covers read are another line's fill (to a level, or to another dataset, in its `above` or `below` colour as Chart.js's filler paints
   * it) and bars that leave no gap between categories. Several covers over one place add up. A series is
   * sampled at each value and along each stretch between neighbours (lines), or at the corners and middle of each bar, inside the plot. Marks
   * whose size is in pixels (points, line widths) depend on the canvas and are left to the drawn call.
   * It does not refuse: each series found wholly under another is given a note, and a series the config cannot
   * answer for (a value from a function, a colour that cannot be read) is described with no note, because nothing is known about the picture.
   * @returns {Object[]} One note for each series found under another, in draw order: `series-same-place` or `bars-behind` where a bar series sits
   *   behind a bar series that alone covers it, and `series-not-seen` for anything else (a line or area under a fill, a bar under a fill)
   */
  function seriesUnderOthers(config, model) {
    try {
      return seriesUnderOthersRead(config, model);
    } catch (problem) {
      if (problem === CANNOT_READ) return [];
      throw problem;
    }
  }

  // Curved and stepped lines do not run straight between values, so samples read along a straight stretch would not be where the picture puts
  // them. The radar asks the same (chartjs-radial.js).
  function isCurvedLine(config, index) {
    const read = (name) => optionOf(config, index, name, "line", index, undefined);
    const mode = read("cubicInterpolationMode");
    return !!read("stepped") || Number(read("tension")) > 0 || (mode !== undefined && mode !== null && mode !== "default");
  }

  // How far, in pixels, a line series paints beyond its value: its point's radius at a value, half its line's width anywhere.
  function linePixelReach(config, index, atValue) {
    const width = optionOf(config, index, "borderWidth", "line", index, DEFAULTS.line.borderWidth);
    const half = optionOf(config, index, "showLine", undefined, index, true) && readCore().isPlainNumber(width) && width > 0 ? width / 2 : 0;
    if (!atValue) return half;
    const radius = optionOf(config, index, "radius", "point", index, DEFAULTS.point.radius);
    const style = optionOf(config, index, "pointStyle", "point", index, undefined);
    return Math.max(half, style !== false && readCore().isPlainNumber(radius) && radius > 0 ? radius : 0);
  }

  // How many of a value axis's units one pixel is, where the axis holding `values` is `pixels` long, by the ends the scale's settings give.
  function unitsForPixel(values, scale, pixels) {
    const all = scale.beginAtZero ? [...values, 0] : [...values];
    const set = (name) => (typeof scale[name] === "number" && Number.isFinite(scale[name]) ? scale[name] : null);
    for (const name of ["suggestedMin", "suggestedMax"]) if (set(name) !== null) all.push(set(name));
    const low = set("min") ?? Math.min(...all);
    const high = set("max") ?? Math.max(...all);
    return (high - low || Math.abs(high) || 1) / pixels;
  }

  function seriesUnderOthersRead(config, model) {
    const { isOptionObject, readScales, readColourAlpha } = readCore();
    const datasets = config.data.datasets;
    const count = datasets.length;
    if (count < 2) return [];
    const options = config.options || {};
    const plugins = isOptionObject(options.plugins) ? options.plugins : {};
    const filler = isOptionObject(plugins.filler) ? plugins.filler : {};
    const fillsPerDataset = filler.drawTime === undefined || filler.drawTime === FILL_PER_DATASET;
    const horizontal = model.orientation === "horizontal";
    const valueScale = readScales(options)[horizontal ? "x" : "y"] || {};
    const reversed = !!valueScale.reverse;
    const domainScale = readScales(options)[horizontal ? "y" : "x"] || {};
    const bars = barIndexes(config);
    const grouped = bars.filter((index) => optionOf(config, index, "grouped", undefined, index, true));
    // The category axis has half a category of room at each end when a bar dataset is drawn (Chart.js's bar override), unless the author says.
    const offset = domainScale.offset !== undefined ? !!domainScale.offset : bars.length > 0;
    const length = model.domainAxis.labels.length;
    const plot = offset ? [-HALF_CATEGORY, length - 1 + HALF_CATEGORY] : [0, length - 1];
    const alpha = (colour) => {
      const value = readColourAlpha(colour);
      if (value === null) throw CANNOT_READ;
      return value;
    };
    // Chart.js draws the first of its sorted list last, on top: sorted by `order`, then by index.
    const drawOrder = datasets.map((_, index) => index).sort((a, b) => (Number(datasets[a].order) || 0) - (Number(datasets[b].order) || 0) || a - b);
    // Null where the place falls in a gap, so that nothing is taken to be drawn there.
    const at = (values, x) => {
      const i = Math.max(0, Math.min(values.length - 2, Math.floor(x)));
      if (values.length === 1) return values[0];
      if (x === i) return values[i];
      if (x === i + 1) return values[i + 1];
      if (values[i] === null || values[i + 1] === null) return null;
      return values[i] + (values[i + 1] - values[i]) * (x - i);
    };
    // Is there a stretch of fill at x? A value with gaps on both sides has no area under it.
    const hasStretch = (values, i) => values[i] !== null && values[i] !== undefined && values[i + 1] !== null && values[i + 1] !== undefined;
    const isFilledAt = (values, x) => {
      if (!values.includes(null)) return true;
      const i = Math.floor(x);
      return hasStretch(values, i) || (x === i && hasStretch(values, i - 1));
    };

    const isCurved = (index) => !bars.includes(index) && isCurvedLine(config, index);
    const pixelReach = (index, atValue) => (bars.includes(index) ? 0 : linePixelReach(config, index, atValue));

    // A pixel reach in the value axis's units. A config names no canvas, so the axis is taken to be NOMINAL_PLOT_PIXELS high: a small plot,
    // which makes the reach large and errs towards saying nothing. Null where the axis is not a linear one.
    // With two value axes each has units of its own, so they are worked out from the series on the asked series' axis.
    const unitsPerPixel = (index) => {
      const own = model.twoValueAxes ? readScales(options)[datasets[index].yAxisID ?? "y"] : valueScale;
      if (own.type !== undefined && own.type !== "linear") return null;
      const onAxis = model.series.filter((_, other) => onOneValueAxis(model, index, other));
      return unitsForPixel([...onAxis.flatMap(presentValues), ...(bars.length > 0 ? [0] : [])], own, NOMINAL_PLOT_PIXELS);
    };
    const reachInUnits = (index, atValue) => {
      const pixels = pixelReach(index, atValue);
      if (pixels === 0) return 0;
      const units = unitsPerPixel(index);
      if (units === null) throw CANNOT_READ;
      return pixels * units;
    };

    // What each dataset paints over the ones drawn before it: [{ x: [from, to], contains(x, v) → alpha or 0 }].
    const coversOf = (index) => {
      const series = model.series[index];
      const covers = [];
      if (bars.includes(index)) {
        const place = barPlace(config, index, grouped);
        if (place === null || place.inPixels) return covers;
        series.values.forEach((v, i) => {
          if (v === null) return;
          const fillAlpha = alpha(optionOf(config, index, "backgroundColor", "bar", i, DEFAULTS.bar.backgroundColor));
          const [from, to] = [i + place.centre - place.width / 2, i + place.centre + place.width / 2];
          covers.push({ contains: (x, value) => (x >= from - EPSILON && x <= to + EPSILON && value >= Math.min(0, v) - EPSILON && value <= Math.max(0, v) + EPSILON ? fillAlpha : 0) });
        });
        return covers;
      }
      // A curved or stepped front area is not the shape read here.
      if (!fillsPerDataset || series.values.length < 2 || isCurved(index)) return covers;
      const fillOption = optionOf(config, index, "fill", "line", index, false);
      const background = optionOf(config, index, "backgroundColor", "line", index, DEFAULT_COLOUR);
      let fill = decodeFill(fillOption, background, index, count);
      if (fill === null) throw CANNOT_READ;
      // "stack" fills down to the line datasets before it, else to the scale's bottom: with none before it, it is a fill to "start".
      if (fill === "stack") fill = datasets.slice(0, index).some((_, i) => !bars.includes(i)) ? false : "start";
      if (fill === false || fill === "stack" || fill === "shape") return covers;
      let target;
      if (typeof fill === "number") {
        const other = model.series[fill];
        if (!other || other.values.length !== series.values.length) return covers;
        target = (x) => at(other.values, x);
      } else if (fill === "origin") target = () => 0;
      else if (fill === "start" || fill === "end") {
        if (horizontal) return covers;
        const low = (fill === "start") !== reversed;
        target = () => (low ? -Infinity : Infinity);
      } else target = () => fill.value;
      const above = alpha(isOptionObject(fillOption) && fillOption.above !== undefined ? fillOption.above : background);
      const below = alpha(isOptionObject(fillOption) && fillOption.below !== undefined ? fillOption.below : background);
      covers.push({
        contains: (x, value) => {
          if (x < -EPSILON || x > series.values.length - 1 + EPSILON || !isFilledAt(series.values, x)) return 0;
          const [line, level] = [at(series.values, x), target(x)];
          if (line === null || level === null) return 0;
          // The front's own line and points paint past its value on the line's side of the area.
          const past = reachInUnits(index, Number.isInteger(x));
          const [from, to] = [Math.min(line, level), Math.max(line, level)];
          if (value < from - (line <= level ? past : 0) - EPSILON || value > to + (line >= level ? past : 0) + EPSILON) return 0;
          return line > level !== reversed ? above : below;
        },
      });
      return covers;
    };

    // Where each dataset's marks are, as samples: each value and points along each stretch (a line), or each bar's corners and middle.
    const samplesOf = (index) => {
      const values = model.series[index].values;
      const out = [];
      if (bars.includes(index)) {
        const place = barPlace(config, index, grouped);
        if (place === null || place.inPixels) return null;
        values.forEach((v, i) => {
          if (v === null) return;
          // Across the part of the bar inside the plot, edges included, so a sliver the plot shows is sampled.
          const from = Math.max(i + place.centre - place.width / 2, plot[0]);
          const to = Math.min(i + place.centre + place.width / 2, plot[1]);
          if (!(to >= from)) return;
          for (let s = 0; s <= LINE_SAMPLES; s += 1) {
            const x = from + ((to - from) * s) / LINE_SAMPLES;
            for (const value of [0, v / 2, v]) out.push({ x, value });
          }
        });
      } else {
        // A stretch is sampled from each value to the next. One that crosses a gap is drawn only where the line spans gaps.
        const spans = !!optionOf(config, index, "spanGaps", undefined, index, false);
        const places = values.map((_, i) => i).filter((i) => values[i] !== null);
        places.forEach((i, n) => {
          out.push({ x: i, value: values[i] });
          const next = places[n + 1];
          if (next === undefined || (next > i + 1 && !spans)) return;
          const steps = LINE_SAMPLES * (next - i);
          for (let s = 1; s < steps; s += 1) out.push({ x: i + s / LINE_SAMPLES, value: values[i] + ((values[next] - values[i]) * s) / steps });
        });
      }
      // Only what lies inside the plot can be seen (clipped to the plot).
      return out.filter((sample) => sample.x >= plot[0] - EPSILON && sample.x <= plot[1] + EPSILON);
    };

    // Each sample must be covered at its value and, where the back series paints past it, above and below as well.
    const isCovered = (samples, covers, behind) =>
      samples.every(({ x, value }) => {
        const reach = behind === undefined ? 0 : reachInUnits(behind, Number.isInteger(x));
        const heights = reach === 0 ? [value] : [value - reach, value, value + reach];
        return heights.every((height) => 1 - covers.reduce((through, cover) => through * (1 - cover.contains(x, height)), 1) >= COVER_OPACITY - EPSILON);
      });
    const notes = [];
    drawOrder.forEach((behind, position) => {
      // A series on the other value axis is left to the drawn call, which sees where each axis puts it.
      const tops = drawOrder.slice(0, position).filter((top) => onOneValueAxis(model, behind, top));
      if (tops.length === 0) return;
      try {
        if (isCurved(behind)) return;
        const samples = samplesOf(behind);
        if (samples === null || samples.length === 0) return;
        const covers = tops.flatMap(coversOf);
        if (covers.length === 0 || !isCovered(samples, covers, behind)) return;
        // A bar series that one bar series drawn after it covers on its own is told as that bar series' (the same place, or behind it); anything
        // else, covers adding up included, is a series the picture does not show.
        const front = bars.includes(behind) ? tops.find((top) => bars.includes(top) && isCovered(samples, coversOf(top))) : undefined;
        const note = front === undefined ? coveredNote(behind) : barNote(config, model, grouped, behind, front);
        if (note !== null) notes.push(note);
      } catch (problem) {
        // A series the config cannot answer for is described with no note; the others are still read.
        if (problem !== CANNOT_READ) throw problem;
      }
    });
    return notes;
  }

  /**
   * What a bar or line series is compared by: a bar's fill and border, or the colours of the parts a line series draws. Null where it is not
   * compared (a colour or width from a list, an object or a function, or one that cannot be read).
   */
  function colourMember(config, index, series) {
    const { readOption, readColourRGBA, drawnColoursOf, isPlainNumber, lineIsBelowFloor } = readCore();
    const barColour = (name) => {
      const option = readOption(config, index, name, { element: "bar" });
      const value = option.found ? option.value : DEFAULT_COLOUR;
      return typeof value === "string" ? readColourRGBA(value) : null;
    };
    if (series.kind === "bar") {
      const fill = barColour("backgroundColor");
      if (fill === null) return null;
      const colours = { fill };
      // A border is drawn where its width is not 0. A width given per side, as a list or by a function leaves the series uncompared.
      const width = readOption(config, index, "borderWidth", { element: "bar" });
      if (width.found && !isPlainNumber(width.value)) return null;
      if (width.found && !lineIsBelowFloor(width.value)) {
        const border = barColour("borderColor");
        if (border === null) return null;
        if (border[3] > 0) colours.border = border;
      }
      return { index, kind: "bar", colours };
    }
    try {
      const colours = drawnColoursOf(config, index, { lineShows: lineIsVisible(config, index, presentValues(series).length), count: series.values.length });
      return colours === null ? null : { index, kind: "line", colours };
    } catch (problem) {
      if (problem === CANNOT_READ) return null;
      throw problem;
    }
  }

  /**
   * The bar series, and the line series, drawn in the same colour. One note for each group of two or more, naming every series in it.
   * @param {Object} config - A Chart.js config
   * @param {Object} model - from toModel(config)
   * @param {Set<number>} skip - the series the picture is not known to show, which are not told by their colour
   * @returns {Object[]} `same-colour` notes, each with the group's series indexes in `members`
   */
  function seriesInOneColour(config, model, skip) {
    const members = model.series.map((series, index) => (skip.has(index) || !hasValues(series) || (series.kind !== "bar" && series.kind !== "line") ? null : colourMember(config, index, series)));
    return readCore()
      .groupsInOneColour(members)
      .map((group) => ({ kind: "same-colour", series: group[0], members: group }));
  }

  /**
   * The note for one bar series drawn behind another: `series-same-place` when its bars share the other's centre and width and no value of it
   * reaches past the other's (so no part of it shows), otherwise `bars-behind`.
   */
  function barNote(config, model, grouped, behind, top) {
    const [front, back] = [barPlace(config, top, grouped), barPlace(config, behind, grouped)];
    if (front === null || back === null) return { kind: "bars-behind", series: behind, other: top };
    const same = front.centre === back.centre && front.width === back.width;
    const { low: backLow, values: backHigh } = model.series[behind];
    const { low: frontLow, values: frontHigh } = model.series[top];
    // Floating bars that nowhere reach over each other are not drawn behind one another, whatever their places across the category.
    if (backLow && backHigh.every((high, item) => Math.max(backLow[item], frontLow[item]) >= Math.min(high, frontHigh[item]))) return null;
    const hidden = backLow
      ? backHigh.every((high, item) => backLow[item] >= frontLow[item] && high <= frontHigh[item])
      : backHigh.every((value, item) => {
          const over = frontHigh[item];
          return over !== undefined && Math.sign(value) * Math.sign(over) >= 0 && Math.abs(value) <= Math.abs(over);
        });
    // Equal values on two value axes are not equal heights, so nothing is called hidden across them.
    if (!(same && hidden && onOneValueAxis(model, behind, top))) return { kind: "bars-behind", series: behind, other: top };
    // "hides ... behind" only where every front bar is solid (fill opacity 1). Bars behind a see-through front show
    // through as a mix of the two colours (looked at, at 0.5), so a front that is not solid, or whose colour cannot be read, gets NO warning.
    return frontBarsAreSolid(config, model, top) ? { kind: "series-same-place", series: behind, other: top } : null;
  }

  /** Is every bar of a bar series filled at full opacity? False where a fill cannot be read: nothing is known then. */
  function frontBarsAreSolid(config, model, index) {
    try {
      return model.series[index].values.every((value, item) => value === null || alphaOf(config, index, "backgroundColor", "bar", item) >= 1 - EPSILON);
    } catch (problem) {
      if (problem === CANNOT_READ) return false;
      throw problem;
    }
  }

  // When Chart.js's filler draws a fill by default: just before its own dataset, so it lies over the datasets drawn before that one.
  const FILL_PER_DATASET = "beforeDatasetDraw";
  // A fill or mark at or above this opacity hides what lies under it (covers add up).
  // It hides only where fully solid. A dark line with its points showed through a fill of 0.8, fainter at 0.9.
  const COVER_OPACITY = 1;
  // Samples along each stretch of a line between two values.
  const LINE_SAMPLES = 8;
  // The height a value axis is taken to have, in pixels, where a config names no canvas (see seriesUnderOthersRead).
  const NOMINAL_PLOT_PIXELS = 150;

  /**
   * The note for a series found wholly under what is drawn over it. `covered` marks it as a finding about what lies on top, which the drawn
   * call can check against the picture; a series the settings draw nothing of carries no mark.
   */
  function coveredNote(series) {
    return Object.defineProperty({ kind: "series-not-seen", series }, "covered", { value: true });
  }

  /**
   * Does a scale rewrite its tick labels? A `ticks.callback` returns its own text for each tick, and `ticks.format` changes how the number is
   * written. Either is refused only beside a `min` or `max` the author set, because only then do the words state the axis's ends.
   * @param {Object|undefined} scale - The value axis's scale object, when it has one
   * @returns {boolean} True when the scale has a tick callback or format
   */
  function rewritesTickLabels(scale) {
    const { isOptionObject } = readCore();
    return isOptionObject(scale) && isOptionObject(scale.ticks) && (scale.ticks.callback !== undefined || scale.ticks.format !== undefined);
  }

  /**
   * Does a scale on the category axis set a `ticks.callback`? Chart.js gives a scale to an axis by its `axis` key, else by the first letter of its
   * id, so every scale entry on that axis is asked (refused by describe(config); describeChart compares the drawn
   * names instead).
   * @param {Object} scales - `options.scales` as readScales gives it
   * @param {string} indexAxis - "x" or "y"
   * @returns {boolean}
   */
  function categoryTicksAreRewritten(scales, indexAxis) {
    const { isOptionObject } = readCore();
    return Object.entries(scales).some(([id, scale]) => {
      if (!isOptionObject(scale) || !isOptionObject(scale.ticks) || scale.ticks.callback === undefined) return false;
      const axis = typeof scale.axis === "string" ? scale.axis : id.charAt(0).toLowerCase();
      return axis === indexAxis;
    });
  }

  // ---------------------------------------------------------------------
  // Is each series in the picture?
  // ---------------------------------------------------------------------

  // Chart.js's own values where a config sets none (Chart.defaults in 4.5.1). The colours are its 10 per cent black, which is below the opacity
  // floor: a dataset reaches it only when the colours plugin is off or another dataset sets a colour and this one does not.
  const DEFAULT_COLOUR = "rgba(0,0,0,0.1)";
  const DEFAULTS = Object.freeze({
    bar: Object.freeze({ backgroundColor: DEFAULT_COLOUR, borderColor: DEFAULT_COLOUR, borderWidth: 0 }),
    line: Object.freeze({ borderColor: DEFAULT_COLOUR, borderWidth: 3 }),
    point: Object.freeze({ backgroundColor: DEFAULT_COLOUR, borderColor: DEFAULT_COLOUR, borderWidth: 1, radius: 3 }),
  });
  const DEFAULT_SHOW_LINE = true;
  const DEFAULT_BAR_PERCENTAGE = 0.9;
  const DEFAULT_CATEGORY_PERCENTAGE = 0.8;
  const BAR_THICKNESS_FLEX = "flex";

  /** Thrown inside a series reading when an option cannot be read from the config, so the chart is refused and nothing is guessed. */
  const CANNOT_READ = Object.freeze({ cannotRead: true });

  /**
   * One option of one dataset or of one of its elements, as a plain value, with Chart.js's own default where no place sets it.
   * @throws {Object} CANNOT_READ when the value comes from a function
   */
  function optionOf(config, datasetIndex, name, element, index, fallback) {
    const read = readCore().readPlainOption(config, datasetIndex, name, element, index);
    if (read.cannotRead) throw CANNOT_READ;
    return read.found ? read.value : fallback;
  }

  /**
   * The opacity of one element's colour.
   * @throws {Object} CANNOT_READ when the colour is one the reader does not read (refused, never trusted)
   */
  function alphaOf(config, datasetIndex, name, element, index) {
    const alpha = readCore().readColourAlpha(optionOf(config, datasetIndex, name, element, index, DEFAULTS[element][name]));
    if (alpha === null) throw CANNOT_READ;
    return alpha;
  }

  /**
   * Is a shape (a bar or a point) drawn where a reader can see it? It is when its fill is at or above the opacity floor, or when its border is
   * at least a pixel wide in a colour at or above that floor. The border's colour is read only when the fill does not settle it.
   */
  function shapeIsVisible(config, datasetIndex, element, index) {
    const { markIsBelowFloor, isPlainNumber, lineIsBelowFloor } = readCore();
    // A stroked point style (a cross, a star, a dash, a line) is drawn as lines only: its fill draws nothing.
    const stroked = element === "point" && STROKED_STYLES.includes(optionOf(config, datasetIndex, "pointStyle", "point", index, undefined));
    if (!stroked && !markIsBelowFloor(alphaOf(config, datasetIndex, "backgroundColor", element, index))) return true;
    // `borderSkipped: true` leaves out every side of a bar's border, so a clear bar with it draws no outline.
    if (element === "bar" && optionOf(config, datasetIndex, "borderSkipped", "bar", index, undefined) === true) return false;
    const width = optionOf(config, datasetIndex, "borderWidth", element, index, DEFAULTS[element].borderWidth);
    if (!isPlainNumber(width) || lineIsBelowFloor(width)) return false;
    return !markIsBelowFloor(alphaOf(config, datasetIndex, "borderColor", element, index));
  }

  // Point styles Chart.js draws as lines only: with no border they draw nothing, whatever their fill.
  const STROKED_STYLES = Object.freeze(["cross", "crossRot", "dash", "line", "star"]);

  /**
   * Does Chart.js give this bar dataset a width a reader can see? Refused: a `barThickness` or `maxBarThickness` below a pixel, and a
   * `barPercentage` or `categoryPercentage` that is not above zero (each measured in 4.5.1 as drawing no bar at 0). A value that is not a number
   * cannot be read, except the thickness "flex".
   */
  function barHasWidth(config, datasetIndex) {
    const { isPlainNumber, lineIsBelowFloor } = readCore();
    const thickness = optionOf(config, datasetIndex, "barThickness", undefined, datasetIndex, undefined);
    if (thickness !== undefined && thickness !== null && thickness !== BAR_THICKNESS_FLEX && (!isPlainNumber(thickness) || lineIsBelowFloor(thickness))) return false;
    const most = optionOf(config, datasetIndex, "maxBarThickness", undefined, datasetIndex, undefined);
    if (most !== undefined && most !== null && (!isPlainNumber(most) || lineIsBelowFloor(most))) return false;
    return ["barPercentage", "categoryPercentage"].every((name) => {
      const share = optionOf(config, datasetIndex, name, undefined, datasetIndex, 1);
      return isPlainNumber(share) && share > 0;
    });
  }

  /**
   * Is a line dataset's line drawn where a reader can see it? It needs two values to join, `showLine` on, a width of at least a pixel and a
   * colour at or above the opacity floor. A width over the limit is refused (it can cover the other series).
   * @throws {Object} CANNOT_READ for a width over the limit or a colour that cannot be read
   */
  function lineIsVisible(config, datasetIndex, valueCount) {
    const { isPlainNumber, lineIsBelowFloor, lineIsOverLimit, markIsBelowFloor, readDashPattern, dashIsSeen, readOption } = readCore();
    if (!optionOf(config, datasetIndex, "showLine", undefined, datasetIndex, DEFAULT_SHOW_LINE)) return false;
    const width = optionOf(config, datasetIndex, "borderWidth", "line", datasetIndex, DEFAULTS.line.borderWidth);
    if (isPlainNumber(width) && lineIsOverLimit(width)) throw CANNOT_READ;
    if (valueCount < 2 || !isPlainNumber(width) || lineIsBelowFloor(width)) return false;
    if (markIsBelowFloor(alphaOf(config, datasetIndex, "borderColor", "line", datasetIndex))) return false;
    // A dash that draws under a pixel, or under 1 pixel in every 20 of the line, draws no line a reader can see.
    // A round or square cap draws each dash a line width longer.
    const cap = optionOf(config, datasetIndex, "borderCapStyle", "line", datasetIndex, "butt");
    const pattern = readDashPattern(optionOf(config, datasetIndex, "borderDash", "line", datasetIndex, undefined), cap === "round" || cap === "square" ? width : 0);
    if (!dashIsSeen(pattern)) return false;
    // A `segment` style is a function per piece of line, which the config cannot answer for (it can draw a segment clear).
    const segment = readOption(config, datasetIndex, "segment").value;
    if (segment !== undefined && segment !== null && SEGMENT_STYLES.some((name) => typeof segment === "function" || (typeof segment === "object" && segment[name] !== undefined))) {
      throw CANNOT_READ;
    }
    return true;
  }

  /**
   * The reads lineIsVisible makes for a line it finds drawn, made here for a series whose points carry it: a width over the
   * limit and a colour the reader cannot read refuse the chart whatever the points.
   * @throws {Object} CANNOT_READ for a width over the limit or a colour that cannot be read
   */
  function lineIsReadable(config, datasetIndex, valueCount) {
    const { isPlainNumber, lineIsBelowFloor, lineIsOverLimit } = readCore();
    if (!optionOf(config, datasetIndex, "showLine", undefined, datasetIndex, DEFAULT_SHOW_LINE)) return;
    const width = optionOf(config, datasetIndex, "borderWidth", "line", datasetIndex, DEFAULTS.line.borderWidth);
    if (isPlainNumber(width) && lineIsOverLimit(width)) throw CANNOT_READ;
    if (valueCount < 2 || !isPlainNumber(width) || lineIsBelowFloor(width)) return;
    alphaOf(config, datasetIndex, "borderColor", "line", datasetIndex);
  }

  /**
   * Does a line dataset paint a filled area a reader can see? It needs two values, a `fill` that Chart.js's filler decodes to
   * something (not false), and a fill colour at or above the opacity floor: the line's background colour, or the `above` or `below` colour of a `fill`
   * object. The area does not need the line.
   * @throws {Object} CANNOT_READ for a value from a function, a fill the reader cannot decode or a colour that cannot be read
   */
  function areaIsVisible(config, datasetIndex, valueCount) {
    const { isOptionObject, markIsBelowFloor } = readCore();
    if (valueCount < 2) return false;
    const fillOption = optionOf(config, datasetIndex, "fill", "line", datasetIndex, false);
    const background = optionOf(config, datasetIndex, "backgroundColor", "line", datasetIndex, DEFAULT_COLOUR);
    const fill = decodeFill(fillOption, background, datasetIndex, config.data.datasets.length);
    if (fill === null) throw CANNOT_READ;
    if (fill === false) return false;
    const colours = [background];
    if (isOptionObject(fillOption)) for (const side of ["above", "below"]) if (fillOption[side] !== undefined) colours.push(fillOption[side]);
    // Where the object names `above` or `below`, those are the colours painted; the background paints the side it does not name.
    return colours.some((colour) => {
      const alpha = readCore().readColourAlpha(colour);
      if (alpha === null) throw CANNOT_READ;
      return !markIsBelowFloor(alpha);
    });
  }

  // The parts of a line's look that a `segment` option can change piece by piece (Chart.js 4.5.1).
  const SEGMENT_STYLES = Object.freeze(["borderColor", "borderWidth", "borderDash", "borderDashOffset", "borderCapStyle", "borderJoinStyle"]);

  /**
   * Is one point of a line dataset drawn where a reader can see it? It needs a radius of at least a pixel, a `pointStyle` that is not false
   * (Chart.js draws no point for false), and a visible fill or border. A radius over the limit is refused.
   * @throws {Object} CANNOT_READ for a radius over the limit or a colour that cannot be read
   */
  function pointIsVisible(config, datasetIndex, index) {
    const { isPlainNumber, pointIsBelowFloor, pointIsOverLimit } = readCore();
    const radius = optionOf(config, datasetIndex, "radius", "point", index, DEFAULTS.point.radius);
    if (isPlainNumber(radius) && pointIsOverLimit(radius)) throw CANNOT_READ;
    if (!isPlainNumber(radius) || pointIsBelowFloor(radius)) return false;
    if (optionOf(config, datasetIndex, "pointStyle", "point", index, undefined) === false) return false;
    if (!shapeIsVisible(config, datasetIndex, "point", index)) return false;
    // A point under 2 pixels needs a fill or border at least half opaque.
    if (radius >= readCore().SMALL_POINT.RADIUS) return true;
    const { smallPointIsFaint, lineIsBelowFloor } = readCore();
    const width = optionOf(config, datasetIndex, "borderWidth", "point", index, DEFAULTS.point.borderWidth);
    const borderAlpha = isPlainNumber(width) && !lineIsBelowFloor(width) ? alphaOf(config, datasetIndex, "borderColor", "point", index) : null;
    const stroked = STROKED_STYLES.includes(optionOf(config, datasetIndex, "pointStyle", "point", index, undefined));
    return !smallPointIsFaint(radius, stroked ? null : alphaOf(config, datasetIndex, "backgroundColor", "point", index), borderAlpha);
  }

  /**
   * Does Chart.js 4.5.1 draw this series where a reader can see it? A bar series is drawn when it has a width and every
   * bar has a visible fill or border. A line series is drawn when its line is visible, or when every one of its points is. Every option is read
   * through readOption, so it comes from the place Chart.js takes it, and a colour comes from the colours plugin's palette where the plugin
   * writes one. A value from a function, and a colour the reader does not read, refuse the chart: nothing is guessed.
   * @param {Object} config - A Chart.js config
   * @param {number} datasetIndex - The dataset's index
   * @param {Object} series - The model's series for that dataset
   * @returns {boolean} True when the series is in the picture
   */
  function seriesIsDrawn(config, datasetIndex, series) {
    return seriesDrawnState(config, datasetIndex, series) === SERIES_STATE.DRAWN;
  }

  /** What the config says of one series in the picture: drawn where a reader can see it, not, or not answerable from the config. */
  const SERIES_STATE = Object.freeze({ DRAWN: "drawn", PARTLY: "partly", NOT_DRAWN: "not-drawn", UNREADABLE: "unreadable" });

  /** A series told that the picture does not show it, or hides it, is not also told that some of its bars or points are missing. */
  function dropPartsOfHidden(notes) {
    const whole = new Set(notes.filter((note) => note.kind === "series-not-seen" || note.kind === "series-same-place").map((note) => note.series));
    for (let i = notes.length - 1; i >= 0; i -= 1) if (notes[i].kind === "marks-not-seen" && whole.has(notes[i].series)) notes.splice(i, 1);
  }

  /**
   * seriesIsDrawn's reading, with the answer "the config cannot say" (a value from a function, a colour the reader does not read) kept apart
   * from "the picture does not show it": the first is described with no warning, the second with one.
   */
  function seriesDrawnState(config, datasetIndex, series) {
    const items = series.values.map((_, index) => index);
    // The marks that can be hidden: a missing value has none, and a bar of value 0 draws no bar, so neither is a hidden mark. A series with no
    // such mark at all is judged on every item.
    // A floating bar has no length where its two numbers are equal.
    const noLength = (index) => (series.low ? series.low[index] === series.values[index] : series.values[index] === 0);
    const valued = items.filter((index) => Number.isFinite(series.values[index]) && !(series.kind === "bar" && noLength(index)));
    const marks = valued.length > 0 ? valued : items;
    // A series that is all gaps has no mark, so none is hidden.
    if (items.length > 0 && !hasValues(series)) return SERIES_STATE.DRAWN;
    // How many values the line joins and the area lies under.
    const held = presentValues(series).length;
    // Every mark seen, none seen, or some of each.
    const ofMarks = (seen) => (seen === marks.length ? SERIES_STATE.DRAWN : seen === 0 ? SERIES_STATE.NOT_DRAWN : SERIES_STATE.PARTLY);
    try {
      if (series.kind === "bar") {
        if (!barHasWidth(config, datasetIndex)) return SERIES_STATE.NOT_DRAWN;
        return ofMarks(marks.filter((index) => shapeIsVisible(config, datasetIndex, "bar", index)).length);
      }
      // Every point's radius is read even when the line is drawn, because a radius over the limit is unreadable either way. A series whose every
      // point is seen does not lean on its line, so a line the config cannot answer for (a `segment` style) leaves unread only a series that needs it.
      const points = items.map((index) => pointIsVisible(config, datasetIndex, index));
      const seen = marks.filter((index) => points[index]).length;
      if (seen === marks.length) {
        lineIsReadable(config, datasetIndex, held);
        return SERIES_STATE.DRAWN;
      }
      // A filled area at or over the opacity floor shows the series, line or no line (a large blue area, whose
      // outline is clear, is plain to see). A line that is seen settles it first, so a fill is read only for a series the line does not show.
      // A series whose line or area shows says nothing of its points.
      if (lineIsVisible(config, datasetIndex, held) || areaIsVisible(config, datasetIndex, held)) return SERIES_STATE.DRAWN;
      return ofMarks(seen);
    } catch (problem) {
      if (problem === CANNOT_READ) return SERIES_STATE.UNREADABLE;
      throw problem;
    }
  }

  /**
   * Where Chart.js 4.5.1 puts one bar dataset's bars across a category, as a centre and a width, in pixels when `barThickness` is a number and
   * otherwise in shares of the category's width. A grouped dataset takes one of the slots the grouped datasets share; a dataset whose `grouped`
   * is falsy is centred on the category at its own width. Null when the place cannot be read (a thickness of "flex", a `maxBarThickness`).
   */
  function barPlace(config, datasetIndex, groupedIndexes) {
    const { isPlainNumber } = readCore();
    const thickness = optionOf(config, datasetIndex, "barThickness", undefined, datasetIndex, undefined);
    const most = optionOf(config, datasetIndex, "maxBarThickness", undefined, datasetIndex, undefined);
    if ((thickness !== undefined && thickness !== null && !isPlainNumber(thickness)) || (most !== undefined && most !== null)) return null;
    const inPixels = isPlainNumber(thickness);
    const category = optionOf(config, datasetIndex, "categoryPercentage", undefined, datasetIndex, DEFAULT_CATEGORY_PERCENTAGE);
    const bar = optionOf(config, datasetIndex, "barPercentage", undefined, datasetIndex, DEFAULT_BAR_PERCENTAGE);
    const slot = groupedIndexes.indexOf(datasetIndex);
    if (slot === -1) return { inPixels, centre: 0, width: inPixels ? thickness : category * bar };
    const slots = groupedIndexes.length;
    const span = inPixels ? thickness * slots : category;
    const chunk = span / slots;
    return { inPixels, centre: -span / 2 + chunk * (slot + 0.5), width: inPixels ? chunk : chunk * bar };
  }

  /**
   * Is a bar series drawn completely behind another? With `grouped: false` Chart.js centres a dataset's bars on the category,
   * so they sit on top of the others'. It draws the datasets from the last to the first (a lower `order` is drawn later), so the first is on
   * top. A series is behind another when one drawn on top of it reaches at least as far to each side: it is then as wide or wider, and the one
   * behind shows only where its bars are taller.
   * It does not refuse: each series known to sit behind another is given a note, and two series whose places cannot be
   * compared (one in pixels and one in shares, a width that cannot be read) are described with no note, because nothing is known about the picture.
   * A series sits "in the same place" only when its bars share the other's centre and width and no value of it reaches past the other's,
   * so no part of it shows; otherwise it is "behind" and shows where its bars are taller.
   * @param {Object} config - A Chart.js config
   * @param {Object} model - from toModel(config)
   * @returns {Object[]} One note for each bar series behind another, in series order: `series-same-place` or `bars-behind`, naming the series and the one in front
   */
  function barsBehindOthers(config, model) {
    const { KIND_BY_TYPE } = readCore();
    const datasets = config.data.datasets;
    const bars = datasets.map((dataset, index) => index).filter((index) => KIND_BY_TYPE[datasets[index].type || config.type] === "bar");
    if (bars.length < 2) return [];
    try {
      const grouped = bars.filter((index) => optionOf(config, index, "grouped", undefined, index, true));
      if (grouped.length === bars.length) return [];
      const places = new Map(bars.map((index) => [index, barPlace(config, index, grouped)]));
      // Chart.js sorts by `order` (not set is 0) and then by index, and draws from the end of that list, so the first in it is on top.
      const drawOrder = bars.slice().sort((a, b) => (datasets[a].order || 0) - (datasets[b].order || 0) || a - b);
      const inFront = new Map();
      drawOrder.forEach((top, position) =>
        drawOrder.slice(position + 1).forEach((behind) => {
          if (grouped.includes(top) && grouped.includes(behind)) return;
          if (!hasValues(model.series[top]) || !hasValues(model.series[behind])) return;
          const front = places.get(top);
          const back = places.get(behind);
          if (front === null || back === null || front.inPixels !== back.inPixels) return;
          const covers = front.centre - front.width / 2 <= back.centre - back.width / 2 && front.centre + front.width / 2 >= back.centre + back.width / 2;
          if (covers && !inFront.has(behind)) inFront.set(behind, top);
        }),
      );
      return [...inFront.keys()]
        .sort((a, b) => a - b)
        .map((behind) => barNote(config, model, grouped, behind, inFront.get(behind)))
        .filter((note) => note !== null);
    } catch (problem) {
      if (problem === CANNOT_READ) return [];
      throw problem;
    }
  }

  // ---------------------------------------------------------------------
  // Composition
  // ---------------------------------------------------------------------

  /**
   * Does Chart.js draw the series name? It does, in its legend, by default. The xychart builder needs to know, because it names the series in
   * place of an untitled y-axis only when the picture does. The legend is read in chartjs-read.js (readLegend), which answers true only for a
   * legend that Chart.js 4.5.1 was measured to draw with the series name where a reader can see it.
   * @param {Object} config - A Chart.js config
   * @returns {boolean} True when the legend is drawn with the series name in it
   */
  function legendIsDrawn(config) {
    return readCore().readLegend(config).drawsName;
  }

  /**
   * Does Chart.js take a bar or line dataset's rows as already parsed? It reads `parsing` from the dataset, the dataset's own
   * `datasets.<type>`, `options.datasets.<type>` and `options`, and the first that is not undefined wins (readOption). When that is `false`, a
   * plain number has no x and no y, and Chart.js 4.5.1 draws no bar and no line (measured: dataset ink 0), so the words would describe values
   * that are not drawn. A function is called by Chart.js and cannot be read here, so it is refused too.
   * @param {Object} config - A Chart.js config
   * @returns {boolean} True when any dataset's rows are, or may be, taken as already parsed
   */
  function hasParsingOff(config) {
    const { readOption } = readCore();
    return config.data.datasets.some((dataset, index) => {
      const parsing = readOption(config, index, "parsing").value;
      return parsing === false || typeof parsing === "function";
    });
  }

  /**
   * The xychart describer's three tiers for a normalised xychart shape:
   * buildXychartModel rendered under PROFILES.lines.
   * @param {Object} chart - the xychart shape
   * @param {Object} [options] - `{ drawsSeriesName: boolean }`, passed to the
   *   shared builders. It is on when omitted. A Chart.js chart always says where
   *   its series have the same value (`saysSameValues`); Mermaid's do not ask.
   * @returns {{short: string, shortHTML: string, detailed: string}}
   */
  function composeXychart(chart, options) {
    const model = chartsCore().buildXychartModel(chart, { ...options, saysSameValues: true });
    const rendered = renderCore().renderHtml(model, renderCore().PROFILES.lines);
    // The plain short is the runs joined into text. It is never escaped,
    // because it is not HTML.
    return {
      short: modelCore().flatten(model.short),
      shortHTML: rendered.shortHTML,
      detailed: rendered.detailed,
    };
  }

  logDebug("Chart.js bar and line adapter initialised");

  const api = {
    classify,
    stackIsAsked,
    stackedBarsOf,
    stackedLinesOf,
    categoryAxisReversed,
    categoryWindow,
    valueAxisCut,
    floatingBarsAllowed,
    twoValueAxesOf,
    legendIsDrawn,
    // A line dataset and a radar dataset are both a line with points: chartjs-radial.js asks this one question in the same way.
    seriesIsDrawn,
    // The radar asks the same question and keeps "the picture does not show it" apart from "the config cannot say".
    seriesDrawnState,
    SERIES_STATE,
    // The radar tells its series of one colour by what each draws, a line among them.
    lineIsVisible,
    // A scatter chart asks whether its filled area is seen in the same way (chartjs-points.js), and what this file throws where it cannot say.
    areaIsVisible,
    CANNOT_READ,
    // The scatter and radar files mark their own cover findings in the same way (see coveredNote).
    coveredNote,
    dropPartsOfHidden,
    // The radar's under-fill rule gives a series the same reach and curve test as a line's (chartjs-radial.js).
    isCurvedLine,
    linePixelReach,
    unitsForPixel,
    composeXychart,
    setLogLevel: function (level) {
      if (typeof level === "number" && level >= 0 && level <= 3) {
        currentLogLevel = level;
        logInfo(`Logging level changed to ${level}`);
      } else {
        logWarn("Invalid log level", level);
      }
    },
  };

  root.ChartDescribeChartJsCartesian = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
