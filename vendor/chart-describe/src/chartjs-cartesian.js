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
   * True when a category index scale carries a window: a `min` or a `max` that is set. Chart.js then shows only some of the categories, and the shared
   * builders would describe all of them. A scale of another type is not read for this (a text list on a number scale is a separate known issue).
   * @param {Object|undefined} scale - The index axis's scale object, when it has one
   * @returns {boolean} True when a window is set
   */
  function hasCategoryWindow(scale) {
    return !!scale && (!scale.type || scale.type === "category") && (scale.min != null || scale.max != null);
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

  /**
   * The rules that only a bar or line chart meets, in the order the front door has always applied them. This runs after the
   * checks every family shares (chartjs.js classify), so a config that gets here has a title, series, labels and finite values.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @param {Object} REASONS - the front door's frozen reasons
   * @returns {string|null} The refusal reason, or null when the family has no objection
   */
  function classify(model, config, REASONS) {
    const { readScales, indexAxesOf, XYCHART_KINDS } = readCore();

    // A series with no values has no highest, lowest or average to state.
    if (model.series.some((r) => r.values.length === 0)) return REASONS.NO_DATA;
    // Chart.js reads the category names by index, so a list with none gives every value no place: it draws no bar or point. The shared builders
    // would say the values are drawn, so a bar or line with values and an empty list of names is refused.
    if (model.domainAxis.labels.length === 0) return REASONS.MISSING_LABELS;

    // Finite values can still sum past the largest number, and the average of an infinite total is not a number
    // a reader can be told.
    if (model.series.some((r) => !Number.isFinite(r.values.reduce((sum, v) => sum + v, 0)))) {
      return REASONS.NON_FINITE_TOTAL;
    }

    const options = config.options || {};
    const scales = readScales(options);
    if (
      model.stacked ||
      Object.keys(scales).some((k) => scales[k] && scales[k].stacked)
    ) {
      return REASONS.STACKED;
    }
    if (config.data.datasets.some((ds) => ds.stack !== undefined)) {
      return REASONS.NAMED_STACK_GROUPS;
    }
    if (hasMultipleValueAxes(config, model.orientation === ORIENTATION_HORIZONTAL)) {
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
    // Chart.js shows only the categories between the index scale's min and max, and the shared builders would describe every one.
    if (hasCategoryWindow(scales[model.orientation === ORIENTATION_HORIZONTAL ? "y" : "x"])) return REASONS.INVALID_CONFIG;
    return null;
  }

  // ---------------------------------------------------------------------
  // Composition
  // ---------------------------------------------------------------------

  /**
   * Does Chart.js draw the series name? It does, in its legend, unless the
   * author sets `options.plugins.legend.display` to false. The xychart
   * builder needs to know, because it names the series only when the picture
   * does.
   * @param {Object} config - A Chart.js config
   * @returns {boolean} True when the legend is drawn
   */
  function legendIsDrawn(config) {
    const plugins = (config.options && config.options.plugins) || {};
    return !(plugins.legend && plugins.legend.display === false);
  }

  /**
   * The xychart describer's three tiers for a normalised xychart shape:
   * buildXychartModel rendered under PROFILES.lines.
   * @param {Object} chart - the xychart shape
   * @param {Object} [options] - `{ drawsSeriesName: boolean }`, passed to the
   *   shared builders. It is on when omitted
   * @returns {{short: string, shortHTML: string, detailed: string}}
   */
  function composeXychart(chart, options) {
    const model = chartsCore().buildXychartModel(chart, options);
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
    legendIsDrawn,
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
