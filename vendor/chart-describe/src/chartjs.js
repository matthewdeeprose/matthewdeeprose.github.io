/**
 * Chart.js adapter for the shared chart describer: the front door.
 *
 * This file turns a Chart.js chart config into three forms of description:
 * short, shortHTML and detailed. The adapter works in two steps. First it
 * reads the config into a ChartModel (version 0), a neutral description of the
 * chart that holds nothing specific to Chart.js. Then it hands the chart's
 * facts to the shared builders in charts.js.
 *
 * Where the shared builders have no wording for a chart's shape, describe()
 * says so with { supported: false, reason }. The caller can then describe the
 * chart another way.
 *
 * Version 0.1 supports bar and line charts (including mixed bar and line, and
 * horizontal bars) that use data.labels, pie and doughnut charts, radar charts
 * and scatter charts. Every other chart returns one of the REASONS values.
 *
 * The adapter is seven files. This one holds the public names, the model
 * reading (toModel), the checks every chart family shares (classify) and
 * describe(). chartjs-read.js reads the config, chartjs-cartesian.js holds the
 * bar and line rules and composeXychart, chartjs-proportion.js holds the
 * pie and doughnut rules and composePie, chartjs-radial.js holds the radar
 * rules, and chartjs-points.js holds the scatter rules and composePoints. A
 * page that describes no scatter chart need not load chartjs-points.js.
 *
 * This file exports REASONS, toModel, classify, describe, describeChart (for
 * a chart a page has drawn: chartjs-drawn.js), composeXychart, composePie and
 * more. It exports itself as window.ChartDescribeChartJs.
 *
 * It reads window.ChartDescribeChartJsRead, ChartDescribeChartJsCartesian,
 * ChartDescribeChartJsProportion and ChartDescribeChartJsRadial when a function
 * runs, never when the file loads. In Node each one falls back to
 * require("./chartjs-read.js"), "./chartjs-cartesian.js",
 * "./chartjs-proportion.js" or "./chartjs-radial.js" when the global is missing.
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
      console.error(`[Chart Describe ChartJs] ERROR: ${message}`, ...args);
    }
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Chart Describe ChartJs] WARN: ${message}`, ...args);
    }
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Chart Describe ChartJs] INFO: ${message}`, ...args);
    }
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Chart Describe ChartJs] DEBUG: ${message}`, ...args);
    }
  }

  // ---------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------

  /** Why a chart is not described by the shared core. A frozen enum. */
  const REASONS = Object.freeze({
    NO_CONFIG: "no-config",
    NO_DATA: "no-data",
    UNSUPPORTED_TYPE_DOUGHNUT: "unsupported-type-doughnut",
    UNSUPPORTED_TYPE_POLAR_AREA: "unsupported-type-polarArea",
    UNSUPPORTED_TYPE_SCATTER: "unsupported-type-scatter",
    UNSUPPORTED_TYPE_BUBBLE: "unsupported-type-bubble",
    UNSUPPORTED_TYPE_RADAR: "unsupported-type-radar",
    UNSUPPORTED_TYPE_OTHER: "unsupported-type",
    UNSUPPORTED_SERIES_TYPE: "unsupported-series-type",
    MULTI_LINE_TITLE: "multi-line-title",
    HIDDEN_SERIES: "hidden-series",
    STACKED: "stacked",
    MULTIPLE_VALUE_AXES: "multiple-value-axes",
    NAMED_STACK_GROUPS: "named-stack-groups",
    TIME_SCALE: "time-scale",
    POINT_DATA: "point-data",
    RANGE_DATA: "range-data",
    OBJECT_DATA: "object-data",
    MISSING_LABELS: "missing-labels",
    NON_STRING_LABEL: "non-string-label",
    NULL_VALUES: "null-values",
    NON_NUMERIC_VALUES: "non-numeric-values",
    MULTI_DATASET_PIE: "multi-dataset-pie",
    PIE_LENGTH_MISMATCH: "pie-length-mismatch",
    PARTIAL_CIRCLE: "partial-circle",
    UNSUPPORTED_PIE_OPTION: "unsupported-pie-option",
    NON_FINITE_TOTAL: "non-finite-total",
    INVALID_CONFIG: "invalid-config",
    BUILDER_ERROR: "builder-error",
  });

  // The words the shared builders' overflow refusals share ("... add up to more than a number can hold.").
  const OVERFLOW_MESSAGE = /add up to more than a number can hold/;

  const UNSUPPORTED_BY_TYPE = Object.freeze({});

  const FAMILY_BY_TYPE = Object.freeze({
    bar: "cartesian",
    line: "cartesian",
    scatter: "cartesian",
    bubble: "cartesian",
    pie: "proportion",
    doughnut: "proportion",
    polarArea: "proportion",
    radar: "radial",
  });

  const TYPE_SCATTER = "scatter";
  const TYPE_BUBBLE = "bubble";
  // The types whose points each sit at two numbers, which chartjs-points.js reads and words.
  const isPointsType = (type) => type === TYPE_SCATTER || type === TYPE_BUBBLE;

  const AXIS_KIND_BAND = "band";
  const AXIS_KIND_TIME = "time";
  const AXIS_KIND_RANGE = "range";
  const ORIENTATION_HORIZONTAL = "horizontal";
  const ORIENTATION_VERTICAL = "vertical";

  /**
   * The default axis titles that the host chart builder (a tool called Graph
   * Builder) writes, and the column-type markers that it sets on each dataset
   * in advanced mode. A placeholder is not an author title.
   */
  const GB_DECLARED = Object.freeze({
    PLACEHOLDER_VALUE_TITLE: "Y Axis",
    PLACEHOLDER_DOMAIN_TITLE: "X Axis",
    TYPE_CURRENCY: "currency",
    TYPE_PERCENTAGE: "percentage",
    PERCENT_SUFFIX: "%",
  });

  // ---------------------------------------------------------------------
  // The adapter's other files, resolved AT CALL TIME and never cached
  // ---------------------------------------------------------------------

  /**
   * ChartDescribeChartJsRead: from the global when present, otherwise (Node only)
   * from ./chartjs-read.js. Throws if neither exists, so describe() reports a
   * builder-error instead of returning wrong text.
   * @returns {Object} ChartDescribeChartJsRead
   */
  function readCore() {
    if (root.ChartDescribeChartJsRead) return root.ChartDescribeChartJsRead;
    if (typeof require === "function") return require("./chartjs-read.js");
    throw new Error("ChartDescribeChartJsRead is not loaded");
  }

  /**
   * ChartDescribeChartJsCartesian: the global, otherwise (Node only) require.
   * @returns {Object} ChartDescribeChartJsCartesian
   */
  function cartesianCore() {
    if (root.ChartDescribeChartJsCartesian) return root.ChartDescribeChartJsCartesian;
    if (typeof require === "function") return require("./chartjs-cartesian.js");
    throw new Error("ChartDescribeChartJsCartesian is not loaded");
  }

  /**
   * ChartDescribeChartJsProportion: the global, otherwise (Node only) require.
   * @returns {Object} ChartDescribeChartJsProportion
   */
  function proportionCore() {
    if (root.ChartDescribeChartJsProportion) return root.ChartDescribeChartJsProportion;
    if (typeof require === "function") return require("./chartjs-proportion.js");
    throw new Error("ChartDescribeChartJsProportion is not loaded");
  }

  /**
   * ChartDescribeChartJsRadial: the global, otherwise (Node only) require.
   * @returns {Object} ChartDescribeChartJsRadial
   */
  function radialCore() {
    if (root.ChartDescribeChartJsRadial) return root.ChartDescribeChartJsRadial;
    if (typeof require === "function") return require("./chartjs-radial.js");
    throw new Error("ChartDescribeChartJsRadial is not loaded");
  }

  /** True when radialCore() can be resolved: the global is present, or (Node only) the file can be required. */
  function radialIsLoaded() {
    try {
      radialCore();
      return true;
    } catch (err) {
      logWarn("chartjs-radial.js is not loaded, so a radar cannot be described", err);
      return false;
    }
  }

  /**
   * ChartDescribeChartJsPoints (the scatter rules): the global, otherwise (Node only) require.
   * @returns {Object} ChartDescribeChartJsPoints
   */
  function pointsCore() {
    if (root.ChartDescribeChartJsPoints) return root.ChartDescribeChartJsPoints;
    if (typeof require === "function") return require("./chartjs-points.js");
    throw new Error("ChartDescribeChartJsPoints is not loaded");
  }

  // ---------------------------------------------------------------------
  // Config -> ChartModel v0
  // ---------------------------------------------------------------------

  /** In a ChartModel, an empty string from the author means "nothing given". */
  const orNull = (s) => (s === "" || s === undefined || s === null ? null : s);

  /**
   * A title on several lines (a list of strings, or a string with line breaks) as its lines joined by a space, which is how the words tell
   * it. Anything else is returned as it is, a list holding something that is not a string, or nothing to read, among them.
   * @param {*} text - The title's text
   * @returns {*}
   */
  function oneLineTitle(text) {
    let lines = null;
    if (Array.isArray(text)) lines = text.every((line) => typeof line === "string") ? text : null;
    else if (typeof text === "string" && /[\r\n]/.test(text)) lines = text.split(/[\r\n]+/);
    const joined = lines === null ? "" : lines.map((line) => line.trim()).filter(Boolean).join(" ");
    return joined === "" ? text : joined;
  }

  const emptyPresentation = () => ({
    legend: null,
    gridDivisions: null,
    gridShape: null,
  });

  // An axis title is used only when Chart.js draws it where a reader can see it (chartjs-read.js readAxisTitle).
  // An exact match on the host's placeholder is treated as no title (case-sensitive).
  const axisTitle = (scale, placeholder) => {
    const text = readCore().readAxisTitle(scale).text;
    return text !== undefined && text !== placeholder ? text : null;
  };

  /**
   * valueAxis.format from what the person DECLARED, never from a title, label
   * or callback. Every visible series must be currency with one shared
   * symbol, or every one a percentage; anything else (basic mode, numbers,
   * mixed types, mixed symbols) is null.
   * @param {Array<Object>} datasets - `config.data.datasets`
   * @param {Array<Object>} series - The model's series, one per dataset, whose `shown` was read once from `hidden`
   */
  function declaredFormat(datasets, series) {
    const visible = datasets.filter((ds, i) => series[i].shown);
    if (visible.length === 0) return null;

    if (visible.every((ds) => ds._columnType === GB_DECLARED.TYPE_PERCENTAGE)) {
      return {
        prefix: null,
        suffix: GB_DECLARED.PERCENT_SUFFIX,
        locale: null,
        intlOptions: null,
      };
    }

    const symbol = visible[0]._columnSymbol;
    const sameCurrency =
      typeof symbol === "string" &&
      symbol !== "" &&
      visible.every(
        (ds) =>
          ds._columnType === GB_DECLARED.TYPE_CURRENCY &&
          ds._columnSymbol === symbol,
      );
    return sameCurrency
      ? { prefix: symbol, suffix: null, locale: null, intlOptions: null }
      : null;
  }

  const authorBound = (scale, key) =>
    scale && typeof scale[key] === "number" ? scale[key] : null;

  /**
   * The lower and higher numbers of a chart of floating bars, or null. It is one where every dataset is a bar series and every row, one
   * for each label, is a pair of two finite numbers, in either order.
   * @param {Object} config - A Chart.js config
   * @param {Array<Object>} datasets - `config.data.datasets`
   * @param {Array|undefined} labels - The category names
   * @param {Function} dataList - chartjs-read.js dataList
   * @returns {Array<{low: number[], high: number[]}>|null} One entry for each dataset
   */
  function floatingRows(config, datasets, labels, dataList) {
    if (!labels || !labels.length || !datasets.length) return null;
    const pairs = [];
    for (const dataset of datasets) {
      if (!dataset || (dataset.type || config.type) !== "bar") return null;
      const rows = Array.from(dataList(dataset) ?? []);
      if (rows.length !== labels.length) return null;
      if (!rows.every((row) => Array.isArray(row) && row.length === 2 && row.every((v) => typeof v === "number" && Number.isFinite(v)))) return null;
      pairs.push({ low: rows.map(([a, b]) => Math.min(a, b)), high: rows.map(([a, b]) => Math.max(a, b)) });
    }
    return pairs;
  }

  /**
   * Read a Chart.js config into a ChartModel. Two rules matter here.
   * valueAxis.min and valueAxis.max hold ONLY numeric bounds that the author
   * set (scales.<value>.min and .max, never suggestedMin or beginAtZero). And
   * a value axis exists when it has a title or an author bound.
   * @param {Object} config - A Chart.js config
   * @returns {Object} A ChartModel v0
   */
  function toModel(config) {
    const { readScales, indexAxesOf, categoryNames, dataList, readLabels, readOption, readTitleBlock, KIND_BY_TYPE } = readCore();
    const family = FAMILY_BY_TYPE[config.type];
    const options = config.options || {};
    const scales = readScales(options);
    const axes = family === "cartesian" ? indexAxesOf(config, options) : new Set();
    const horizontal = axes.size === 1 && axes.has("y");
    const domainScale = scales[horizontal ? "y" : "x"];
    const valueScale = scales[horizontal ? "x" : "y"];
    const data = config.data || {};
    const labels = categoryNames(config.type, data, domainScale, horizontal);
    const datasets = data.datasets || [];
    // Floating bars: every bar's row is a pair of numbers. Then each series holds the higher number, and the lower one beside it.
    const floating = floatingRows(config, datasets, labels, dataList);

    const series = datasets.map((ds, datasetIndex) => {
      const rows = dataList(ds) ?? [];
      const first = rows.find((d) => d !== null);
      const isPoints = floating === null && first !== undefined && typeof first === "object";
      return {
        key: null,
        name: orNull(ds.label),
        kind: KIND_BY_TYPE[ds.type || config.type] || null,
        // Chart.js hides a dataset whose own `hidden` is truthy (isDatasetVisible reads `!dataset.hidden`), so `1` or "yes" hides it as
        // `true` does: measured in 4.5.1, 0 pixels differ. It is read once here, and everything after uses `shown`.
        shown: !readOption(config, datasetIndex, "hidden").value,
        // Array.from visits holes (`[1,,3]`), where map skips them, so a hole
        // reads as the null that an explicit `undefined` already reads as.
        values: isPoints
          ? null
          : floating !== null
            ? floating[datasetIndex].high
            : Array.from(rows, (d) => (d === undefined ? null : d)),
        ...(floating !== null ? { low: floating[datasetIndex].low } : {}),
        points: isPoints
          ? rows.filter((p) => p !== null && p !== undefined).map((p) => ({
              x: p.x,
              y: p.y === undefined ? null : p.y,
              r: p.r === undefined ? null : p.r,
            }))
          : null,
      };
    });
    const anyPoints = series.some((r) => r.points !== null);
    const timeScale = !!(domainScale && domainScale.type === "time");

    const domainAxis =
      labels !== undefined || anyPoints
        ? {
            kind: timeScale
              ? AXIS_KIND_TIME
              : labels !== undefined
                ? AXIS_KIND_BAND
                : AXIS_KIND_RANGE,
            title: axisTitle(domainScale, GB_DECLARED.PLACEHOLDER_DOMAIN_TITLE),
            labels: labels !== undefined ? readLabels(labels) : null,
            keys: null,
            min: null,
            max: null,
          }
        : null;

    const valueTitle = axisTitle(valueScale, GB_DECLARED.PLACEHOLDER_VALUE_TITLE);
    const min = authorBound(valueScale, "min");
    const max = authorBound(valueScale, "max");
    // The proportion family has no value axis, so a pie never carries a format.
    const format = family !== "proportion" ? declaredFormat(datasets, series) : null;
    const hasValueAxis =
      family !== "proportion" &&
      (valueTitle !== null || min !== null || max !== null || format !== null);
    // Chart.js draws a title only when `display` is truthy (its default is false),
    // so a title with no `display` key is not in the picture. Nor is one drawn too
    // small or too faint to see (chartjs-read.js readTitleBlock).
    const titleText = readTitleBlock(options, "title").text;

    const model = {
      modelVersion: 0,
      family,
      title: orNull(oneLineTitle(titleText)),
      accessibleTitle: null,
      accessibleDescription: null,
      orientation:
        family === "cartesian"
          ? horizontal
            ? ORIENTATION_HORIZONTAL
            : ORIENTATION_VERTICAL
          : null,
      stacked:
        family === "cartesian" && !!(valueScale && valueScale.stacked),
      domainAxis,
      valueAxis: hasValueAxis
        ? {
            title: valueTitle,
            min,
            max,
            scaleMax: null,
            scaleMaxSource: null,
            format, // Declared by the person only, never guessed
          }
        : null,
      series,
      presentation: emptyPresentation(),
    };
    // Set only for floating bar charts, for the same reason.
    if (floating !== null) model.floatingBars = true;
    // Set only for the stacked charts that are described, so every other model is as it was.
    const piled = family === "cartesian" ? cartesianCore().stackedBarsOf(model, config) : null;
    if (piled !== null) model.stackedBars = piled;
    const lines = family === "cartesian" ? cartesianCore().stackedLinesOf(model, config) : null;
    if (lines !== null) model.stackedLines = lines;
    // Set only where the category scale runs backwards, for the same reason.
    if (family === "cartesian" && cartesianCore().categoryAxisReversed(config, horizontal, domainAxis && domainAxis.labels)) model.categoryAxisReversed = true;
    // Set only where a window on the category axis hides categories, and the picture shows exactly the rest.
    const windowed = family === "cartesian" ? cartesianCore().categoryWindow(config, horizontal, domainAxis && domainAxis.labels) : null;
    if (windowed !== null) model.categoryWindow = windowed;
    // Set only for the two-axis charts that are described. The words then speak for neither axis's title or ends, as for a chart with
    // one untitled value axis.
    const twoAxes = family === "cartesian" ? cartesianCore().twoValueAxesOf(model, config, GB_DECLARED.PLACEHOLDER_VALUE_TITLE) : null;
    if (twoAxes !== null) {
      model.twoValueAxes = twoAxes;
      model.valueAxis = format === null ? null : { title: null, min: null, max: null, scaleMax: null, scaleMaxSource: null, format };
    }
    // Set only where a set end of the value axis leaves values out of the picture and the words can say so.
    const cut = family === "cartesian" ? cartesianCore().valueAxisCut(model, config) : null;
    if (cut !== null) model.valueCut = cut;
    return model;
  }

  // ---------------------------------------------------------------------
  // Model -> the shapes the shared builders read
  // ---------------------------------------------------------------------

  /** ChartModel -> the normalised xychart shape that the xychart builder reads. */
  function toXychartShape(model) {
    const d = model.domainAxis;
    return {
      type: "xychart",
      title: model.title ?? "",
      accTitle: model.accessibleTitle ?? "",
      accDescr: model.accessibleDescription ?? "",
      orientation: model.orientation,
      ...(model.stackedBars ? { stacked: model.stackedBars } : {}),
      ...(model.stackedLines ? { stacked: model.stackedLines } : {}),
      ...(model.twoValueAxes ? { twoValueAxes: model.twoValueAxes } : {}),
      xAxis: { kind: AXIS_KIND_BAND, title: d.title, categories: d.labels, ...(model.categoryAxisReversed ? { reversed: true } : {}), ...(model.categoryWindow ? { shown: model.categoryWindow } : {}) },
      yAxis:
        model.valueAxis === null
          ? null
          : {
              title: model.valueAxis.title,
              min: model.valueAxis.min,
              max: model.valueAxis.max,
              ...(model.valueCut ? { cut: model.valueCut } : {}),
            },
      series: model.series.map((r) => ({
        kind: r.kind,
        name: r.name ?? "",
        values: r.values,
        ...(r.low ? { low: r.low } : {}),
      })),
    };
  }

  /** ChartModel -> the list of { name, value } segments that the pie builder reads. */
  const toPieSegmentsShape = (model) =>
    model.domainAxis.labels.map((label, i) => ({
      name: label,
      value: model.series[0].values[i],
    }));

  // ---------------------------------------------------------------------
  // Classification
  // ---------------------------------------------------------------------

  const unsupported = (reason) => ({ supported: false, reason });
  const SUPPORTED = Object.freeze({ supported: true });
  const isFiniteNumber = (v) => typeof v === "number" && Number.isFinite(v);

  /** `config.options` when it is an object Chart.js reads options from, otherwise an empty object. */
  const optionsOf = (config) => (config.options !== null && typeof config.options === "object" ? config.options : {});

  // The elements Chart.js's colours plugin reads on every chart, whatever its type.
  const ELEMENT_NAMES = Object.freeze(["bar", "line", "point", "arc"]);
  // The parts of a scale that Chart.js reads a property of without testing that the part is there.
  const SCALE_PARTS = Object.freeze(["title", "ticks", "grid", "border"]);

  /**
   * Does Chart.js 4.5.1 throw while it builds this chart, because an option it reads a property of is null (or, for the legend, a list)?
   * Measured on bar, line and pie, and the same on each: `options.plugins` null; `options.layout` null; `options.elements.bar`, `.line`,
   * `.point` or `.arc` null; `options.plugins.legend` a list; the legend's `labels` or `title` null while the legend is drawn; and a scale's
   * `title`, `ticks`, `grid` or `border` null. Nothing is drawn, so nothing can be described.
   * @param {Object} config - A Chart.js config
   * @returns {boolean} True when Chart.js would throw
   */
  function drawingThrows(config) {
    const { readScales, isOptionObject } = readCore();
    const options = optionsOf(config);
    if (options.plugins === null || options.layout === null) return true;
    if (isOptionObject(options.elements) && ELEMENT_NAMES.some((name) => options.elements[name] === null)) return true;
    const legend = isOptionObject(options.plugins) ? options.plugins.legend : undefined;
    if (Array.isArray(legend)) return true;
    if (isOptionObject(legend) && (legend.display === undefined || legend.display) && (legend.labels === null || legend.title === null)) return true;
    return Object.values(readScales(options)).some((scale) => SCALE_PARTS.some((part) => scale[part] === null));
  }

  /**
   * Is a delay or duration one that cannot be read? Not set is Chart.js's own. A finite number is read, however long; a function, a string
   * or Infinity is not.
   */
  const timingIsRefused = (value) => value !== undefined && !readCore().isPlainNumber(value);

  /**
   * Does this object set a looping animation? A truthy `loop` on its `animation`, or on any entry of its `animations`, is one: Chart.js
   * restarts the animation each time it ends, so the chart never settles (measured). Which entry loops depends on what moves, so
   * every entry is tested, including `x` and `colors`, which settled on a static draw.
   * @param {*} holder - A place Chart.js reads animation options from
   * @returns {boolean} True when a truthy `loop` is set
   */
  function loopIsSet(holder) {
    const { isOptionObject } = readCore();
    if (!isOptionObject(holder)) return false;
    if (isOptionObject(holder.animation) && holder.animation.loop) return true;
    return isOptionObject(holder.animations) && Object.values(holder.animations).some((entry) => isOptionObject(entry) && entry.loop);
  }

  /**
   * Does the chart's animation leave a picture the words do not describe? Chart.js reads `animation` and `animations` from the dataset, the
   * dataset's own `datasets.<type>`, `options.datasets.<type>` and `options`, and joins what it finds, so every place is tested and any one
   * refuses. Refused: a `delay` or `duration` that is not a finite number; and an entry of `animations` with a
   * `to`, an end value, which makes Chart.js finish on a picture that is not the data's (measured: a `to` of 0 leaves no bar, line or segment).
   * Refused: a truthy `loop`, in each of those places and in the same place's `transitions.default`, which Chart.js
   * also reads for the first draw.
   * @param {Object} config - A Chart.js config
   * @returns {boolean} True when the animation is refused
   */
  function animationIsRefused(config) {
    const { isOptionObject } = readCore();
    const options = optionsOf(config);
    const places = [options];
    for (const dataset of config.data.datasets) {
      if (!isOptionObject(dataset)) continue;
      const type = dataset.type || config.type;
      places.push(dataset, isOptionObject(dataset.datasets) ? dataset.datasets[type] : undefined, isOptionObject(options.datasets) ? options.datasets[type] : undefined);
    }
    // Each place's `transitions.default` holds `animation` and `animations` too, which Chart.js reads for the first draw (a 1e9 duration or a
    // `to` of 0 there). It is tested the same way. The other modes run only on a hover, a resize, a show or a hide (measured: the first draw
    // settles with a loop in each), so they are not.
    const holders = places.filter(isOptionObject).flatMap((place) => [place, isOptionObject(place.transitions) ? place.transitions.default : undefined]);
    const timing = (holder) => ["delay", "duration"].some((name) => timingIsRefused(holder[name]));
    return holders.some((holder) => {
      if (!isOptionObject(holder)) return typeof holder === "function";
      const { animation, animations } = holder;
      if (typeof animation === "function" || typeof animations === "function") return true;
      if (loopIsSet(holder)) return true;
      if (isOptionObject(animation) && timing(animation)) return true;
      if (!isOptionObject(animations)) return false;
      return Object.values(animations).some((entry) => {
        if (typeof entry === "function") return true;
        return isOptionObject(entry) && (entry.to !== undefined || timing(entry));
      });
    });
  }

  /**
   * Is `options.devicePixelRatio` one the config cannot be read through? Chart.js uses it when it is truthy (otherwise the screen's own), so 0 and
   * "" are not set. A function is called by Chart.js and cannot be read, and a string is used as its number, which must be 0 or more. Refused.
   * (A ratio below the floor is not refused any more: see pixelRatioIsBelowFloor.)
   */
  function pixelRatioIsRefused(options) {
    const ratio = options.devicePixelRatio;
    if (!ratio) return false;
    if (typeof ratio === "function") return true;
    return !(Number(ratio) >= 0);
  }

  /**
   * Is `options.devicePixelRatio` below the floor? Below 0.3 the picture is too blurred to read its text (looked at
   * 0.49, a plain chart a little soft, and at 0.25, where the text cannot be read; a few blurred pixels at 0.01 on a 600 by 400 canvas).
   * This does not refuse the chart; it is told as a warning, `chart-too-small`, with `blurred: true`. Asked only of a ratio pixelRatioIsRefused passed.
   */
  function pixelRatioIsBelowFloor(options) {
    const ratio = options.devicePixelRatio;
    return !!ratio && readCore().pixelRatioIsBelowFloor(Number(ratio));
  }

  // The functions Chart.js calls while it fits a scale. Each can move the scale's ends or its ticks after the config was read.
  const SCALE_HOOKS = Object.freeze([
    "beforeUpdate",
    "beforeSetDimensions",
    "afterSetDimensions",
    "beforeDataLimits",
    "afterDataLimits",
    "beforeBuildTicks",
    "afterBuildTicks",
    "beforeTickToLabelConversion",
    "afterTickToLabelConversion",
    "beforeCalculateLabelRotation",
    "afterCalculateLabelRotation",
    "beforeFit",
    "afterFit",
    "afterUpdate",
  ]);

  /**
   * Does one scale set something the words cannot stand beside? Refused: a hook function; a `ticks.count` over the limit or not a number
   * (Chart.js 4.5.1 takes about 10 seconds to draw a million ticks); tick text over the size limit; a grid line over the width limit; and an
   * axis title that may be drawn with a size over the limit, or a size or colour that cannot be read.
   * @param {Object} scale - One entry of `options.scales`
   * @returns {boolean} True when the scale is refused
   */
  function scaleIsRefused(scale) {
    const { isOptionObject, isPlainNumber, readFontSize, readAxisTitle } = readCore();
    if (SCALE_HOOKS.some((hook) => typeof scale[hook] === "function")) return true;
    // A tick count, a tick text size or a grid line width over its limit does not refuse, and nothing is said of it
    // (looked at: a plain chart). One that cannot be read refuses.
    if (isOptionObject(scale.ticks)) {
      const { count, font } = scale.ticks;
      if (count !== undefined && !isPlainNumber(count)) return true;
      if (readFontSize(font) === null) return true;
    }
    if (isOptionObject(scale.grid) && scale.grid.lineWidth !== undefined) {
      const widths = Array.isArray(scale.grid.lineWidth) ? scale.grid.lineWidth : [scale.grid.lineWidth];
      if (widths.some((width) => !isPlainNumber(width))) return true;
    }
    return readAxisTitle(scale).refused;
  }

  /**
   * The checks every chart type shares that are about the picture, not the data. True when the
   * config sets something that makes Chart.js throw, leaves no room for the chart, never settles on the data's picture, or cannot be read.
   * These are chart-level options, which Chart.js reads from `options` alone, so they are read there directly. Chart.js calls a function it
   * finds at any of them; a function cannot be read from a config, so it is refused.
   * What only changes what is SEEN does not refuse; it is told through `notes`, one note for the warning each. A
   * negative padding that lays a title or an axis title off the canvas (the layout's, the title's, the axis title's), a pixel ratio under the
   * floor, and a clip too large for a canvas. Say "hidden" only where it surely is: a padding moves a title off only at the
   * text's own size, a pixel ratio warns only under 0.3, and a size over its limit (a padding, a text size, a legend box or label padding, a tick
   * count, a tick text, a grid line, an axis title) is described with NO warning. Every other condition below
   * refuses.
   * @param {Object} config - A Chart.js config
   * @param {Object[]} [notes] - receives one note for each thing the picture shows less of than the words say (the front door turns them into warnings)
   * @returns {boolean} True when the config is refused
   */
  function pictureIsRefused(config, notes = []) {
    const { readScales, readPadding, readTitleBlock, readLegend, isOptionObject } = readCore();
    if (drawingThrows(config)) return true;
    const options = optionsOf(config);
    const layoutPadding = isOptionObject(options.layout) ? options.layout.padding : undefined;
    const padding = readPadding(layoutPadding);
    // A layout padding over its limit does not refuse and is not told; one that cannot be read refuses.
    if (padding === null) return true;
    const title = readTitleBlock(options, "title");
    const subtitle = readTitleBlock(options, "subtitle");
    if (title.refused || subtitle.refused) return true;
    const legend = readLegend(config);
    if (legend.refused) return true;
    if (legendRenamesEntries(options)) return true;
    if (animationIsRefused(config) || pixelRatioIsRefused(options)) return true;
    const scales = readScales(options);
    if (config.type === "radar" && Object.values(scales).some(drawOrderIsUnread)) return true;
    if (Object.values(scales).some(scaleIsRefused)) return true;
    // Nothing above refused: what is left only changes what the picture shows, and is told with a note each.
    // A pie or doughnut refuses a negative layout padding already, with its own reason (chartjs-proportion.js), which stays.
    const isPie = PROPORTION_TYPES.includes(config.type);
    // A negative layout padding warns of a title only where it is at least the title's own size (looked at -1, -5 and
    // -10: the title is whole). Nothing is said of an over-limit size, padding, count or width: twelve were looked at and each was a plain chart.
    const cutByLayout = (side, size) => !isPie && layoutPaddingCutsAt(layoutPadding, side, size);
    const { readFontSize } = readCore();
    const chartTitleBlock = isOptionObject(options.plugins) ? options.plugins.title : undefined;
    const chartTitleSize = isOptionObject(chartTitleBlock) ? readFontSize(chartTitleBlock.font) : readFontSize(undefined);
    if (title.unseen || (title.text !== undefined && cutByLayout(titleSideOf(options), chartTitleSize))) notes.push({ kind: "title-not-seen", title: "chart" });
    for (const id of AXIS_TITLE_IDS) {
      const scale = scales[id];
      if (!isOptionObject(scale)) continue;
      if (axisTitleIsLaidOff(scale, id, isPie ? undefined : layoutPadding)) notes.push({ kind: "title-not-seen", title: id });
    }
    if (pixelRatioIsBelowFloor(options)) notes.push({ kind: "chart-too-small", blurred: true });
    if (!isPie) for (const index of datasetsWithClipTooLarge(config)) notes.push({ kind: "series-not-seen", series: index });
    if (!isPie) for (const index of datasetsWithWideLines(config)) notes.push({ kind: "oversized", series: index, thing: "the line of" });
    return false;
  }

  // The scales whose titles a title-not-seen warning can name (a cartesian or scatter chart's two axes).
  const AXIS_TITLE_IDS = Object.freeze(["x", "y"]);
  const PADDING_SIDES = Object.freeze(["top", "right", "bottom", "left"]);

  /** The edge the chart title is laid out on: `position`, or Chart.js's own "top" where it is not one of the four. */
  function titleSideOf(options) {
    const block = readCore().isOptionObject(options.plugins) ? options.plugins.title : undefined;
    return readCore().isOptionObject(block) && PADDING_SIDES.includes(block.position) ? block.position : "top";
  }

  /** The edge an axis is laid out on: its `position`, or Chart.js's own (the x axis at the bottom, the y axis at the left). */
  function axisSideOf(scale, id) {
    return PADDING_SIDES.includes(scale.position) ? scale.position : id === "x" ? "bottom" : "left";
  }

  /** Is an axis title laid off the canvas, by its own negative padding or by the layout's? */
  function axisTitleIsLaidOff(scale, id, layoutPadding) {
    const { readAxisTitle, readFontSize, isOptionObject } = readCore();
    const title = readAxisTitle(scale, id);
    const size = isOptionObject(scale.title) ? readFontSize(scale.title.font) : readFontSize(undefined);
    return !!(title.unseen || (title.text !== undefined && layoutPaddingCutsAt(layoutPadding, axisSideOf(scale, id), size)));
  }

  /**
   * The sides of a two-axis chart whose quoted value axis title is laid off the canvas. describe(config) asks this of the scale ids `x` and
   * `y` only, so the drawn call asks it of each side here.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @returns {string[]} "left", "right", both or neither
   */
  function sidesWithTitleLaidOff(model, config) {
    const axes = model.twoValueAxes;
    if (!axes) return [];
    const options = optionsOf(config);
    const layoutPadding = readCore().isOptionObject(options.layout) ? options.layout.padding : undefined;
    const scales = readCore().readScales(options);
    // A scale with no `position` of its own is the left one.
    return VALUE_AXIS_SIDES.filter((side) => axes[side].title !== null && axisTitleIsLaidOff({ ...scales[axes[side].id], position: side }, axes[side].id, layoutPadding));
  }

  const VALUE_AXIS_SIDES = Object.freeze(["left", "right"]);

  /** Which side of a two-axis chart the value axis with this scale id is on: "left", "right", or null. */
  function valueAxisSideOf(claims, id) {
    const axes = claims.model && claims.model.twoValueAxes;
    return (axes && VALUE_AXIS_SIDES.find((side) => axes[side].id === id)) || null;
  }

  /**
   * Does the layout's padding cut a title's side by at least the title's own size? A number is every side; an object's `top`, `right`,
   * `bottom` and `left` each take its own value, or the `y` (top and bottom) or `x` (left and right) beside it. A value that is not a plain number,
   * or a size that cannot be read, says nothing here.
   */
  function layoutPaddingCutsAt(layoutPadding, side, size) {
    const { isPlainNumber, isOptionObject } = readCore();
    if (!isPlainNumber(size)) return false;
    if (isPlainNumber(layoutPadding)) return layoutPadding <= -size;
    if (!isOptionObject(layoutPadding) || Array.isArray(layoutPadding)) return false;
    const own = layoutPadding[side];
    const value = own !== undefined && own !== null ? own : layoutPadding[side === "top" || side === "bottom" ? "y" : "x"];
    return isPlainNumber(value) && value <= -size;
  }

  // The types that draw segments of a circle (the proportion family), which read their own clip and padding rules (chartjs-proportion.js).
  const PROPORTION_TYPES = Object.freeze(["pie", "doughnut", "polarArea"]);

  /**
   * Does a legend that may be drawn name its entries with a `generateLabels` of its own? Its entries are then whatever the function returns, not
   * the names the words use (for example "Apples" and "Pears" for "North" and "South"). A legend Chart.js does
   * not draw (`display` set and falsy, `legend` false or null, `plugins` false) is not asked.
   * @param {Object} options - `config.options`, or an empty object
   * @returns {boolean}
   */
  function legendRenamesEntries(options) {
    const { isOptionObject } = readCore();
    if (options.plugins === false || !isOptionObject(options.plugins)) return false;
    const legend = options.plugins.legend;
    if (legend === false || legend === null || !isOptionObject(legend)) return false;
    if (legend.display !== undefined && typeof legend.display !== "function" && !legend.display) return false;
    return isOptionObject(legend.labels) && legend.labels.generateLabels !== undefined;
  }

  /**
   * Which datasets set a clip edge too large for a canvas to draw with (a clip of 1e40 drew nothing)?
   * Read from the place Chart.js takes it. A number, or an object's edges (`false` leaves an edge unclipped). The chart is not
   * refused for it; each such series is told as not seen.
   * @param {Object} config - A Chart.js config
   * @returns {number[]} The indexes of the datasets, in order
   */
  function datasetsWithClipTooLarge(config) {
    const { readOption, isOptionObject, MAX_CLIP_PIXELS } = readCore();
    const tooLarge = (edge) => typeof edge === "number" && !(Math.abs(edge) <= MAX_CLIP_PIXELS);
    const found = [];
    config.data.datasets.forEach((dataset, index) => {
      const clip = readOption(config, index, "clip").value;
      const over = isOptionObject(clip) ? ["left", "top", "right", "bottom"].some((side) => tooLarge(clip[side])) : tooLarge(clip);
      if (over) found.push(index);
    });
    return found;
  }

  /**
   * The line series of a chart with two or more that are wide enough to cover each other or the legend's text, by the
   * width the config sets. A hidden line, or one with `showLine: false`, draws none; a width that cannot be read says nothing.
   */
  function datasetsWithWideLines(config) {
    const { readOption, readPlainOption, isPlainNumber, lineCoversPlot } = readCore();
    const lines = [];
    config.data.datasets.forEach((dataset, index) => {
      if (!dataset || (dataset.type || config.type) !== "line") return;
      if (readOption(config, index, "hidden").value || readOption(config, index, "showLine").value === false) return;
      const read = readPlainOption(config, index, "borderWidth", "line", index);
      lines.push({ index, width: read.cannotRead ? undefined : read.found ? read.value : undefined });
    });
    return lines.length < 2 ? [] : lines.filter(({ width }) => isPlainNumber(width) && lineCoversPlot(width)).map(({ index }) => index);
  }

  /**
   * The names a reader must tell apart: each series' name, or a pie's segment names. Two written differently and heard alike (letter case,
   * spaces, invisible characters) cannot be told apart in the words. This is so for
   * every type.
   * @param {Object} model - from toModel(config)
   * @returns {boolean}
   */
  function namesCannotBeToldApart(model) {
    const names = model.family === "proportion" ? (model.domainAxis && model.domainAxis.labels) || [] : model.series.map((series) => series.name);
    return readCore().namesHeardAlike(names) !== null;
  }

  /**
   * Is a radar scale's drawing order one that cannot be read? A `z` on `grid` or `ticks` says whether that part is drawn over the series. A
   * number is described, and the drawn call's pixel checks say what the part hides. A function or a value that is
   * not a number is refused.
   * @param {Object} scale - One entry of `options.scales`
   * @returns {boolean}
   */
  function drawOrderIsUnread(scale) {
    const { isOptionObject, isPlainNumber } = readCore();
    if (!isOptionObject(scale)) return false;
    return ["grid", "ticks"].some((part) => {
      const z = isOptionObject(scale[part]) ? scale[part].z : undefined;
      return z !== undefined && !isPlainNumber(z);
    });
  }

  /**
   * Does a pie or doughnut config set any scale? A pie has no axis, and Chart.js draws one anyway, with grid lines that can cover the segments
   * Refused. An empty `scales` object sets none.
   * @param {Object} options - `config.options`, or an empty object
   * @returns {boolean}
   */
  function pieSetsScales(options) {
    const { isOptionObject } = readCore();
    return isOptionObject(options.scales) && Object.keys(options.scales).length > 0;
  }

  /** A title written with a line break is drawn on several lines, like an array title. */
  const hasLineBreak = (title) => typeof title === "string" && /[\r\n]/.test(title);


  /**
   * Can the shared core describe this config? The public classify, which gives the verdict alone.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @returns {{supported: boolean, reason?: string}}
   */
  function classify(model, config) {
    return classifyModel(model, config).verdict;
  }

  /**
   * classify, and for a pie or doughnut the snapshot of drawing options it read the config into, so that describe can
   * word the chart from the same reading and never read the config a second time.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @returns {{verdict: {supported: boolean, reason?: string}, drawn: (Object|undefined)}}
   */
  function classifyModel(model, config) {
    const read = { notes: [] };
    let verdict = classifyChecks(model, config, read);
    // A floating bar chart that anything below the floating bar rules refuses keeps the answer it has for its pairs.
    if (read.floating && !verdict.supported) verdict = unsupported(REASONS.RANGE_DATA);
    return { verdict, drawn: read.drawn, notes: read.notes };
  }

  /**
   * The checks classify applies. For a pie or doughnut it stores the snapshot it read in `read.drawn`.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @param {{drawn?: Object, notes: Object[]}} read - receives the snapshot for the proportion family, and the notes (what the picture shows less of than the words say) for a bar, line or pie
   * @returns {{supported: boolean, reason?: string}}
   */
  function classifyChecks(model, config, read) {
    const { hasKeyedData, hasMalformedData, hasRangeRows } = readCore();
    // The notes for what the shared picture options show less of (pictureIsRefused); added to read.notes only once nothing refuses.
    const pictureNotes = [];
    if (!config || typeof config !== "object" || !config.data) {
      return unsupported(REASONS.NO_CONFIG);
    }
    const type = config.type;
    if (UNSUPPORTED_BY_TYPE[type]) return unsupported(UNSUPPORTED_BY_TYPE[type]);
    if (type !== "bar" && type !== "line" && !PROPORTION_TYPES.includes(type) && type !== "radar" && !isPointsType(type)) {
      return unsupported(REASONS.UNSUPPORTED_TYPE_OTHER);
    }
    // A page that describes no scatter chart need not load chartjs-points.js; a bubble chart there stays refused by its type.
    if (type === TYPE_BUBBLE && !root.ChartDescribeChartJsPoints && typeof require !== "function") return unsupported(REASONS.UNSUPPORTED_TYPE_BUBBLE);
    if (Array.isArray(model.title) || hasLineBreak(model.title)) {
      return unsupported(REASONS.MULTI_LINE_TITLE);
    }
    if (!model.series.length) return unsupported(REASONS.NO_DATA);
    if (model.series.some((r) => !r.shown)) {
      return unsupported(REASONS.HIDDEN_SERIES);
    }
    // A dataset's data given as an object (keyed values) is read by Chart.js and is not a list of numbers here.
    if (config.data.datasets.some(hasKeyedData)) return unsupported(REASONS.OBJECT_DATA);
    // Data that is a string, number or boolean is not a list. Chart.js reads a string as its characters and draws nothing for a number.
    if (config.data.datasets.some(hasMalformedData)) return unsupported(REASONS.INVALID_CONFIG);
    // A scatter or bubble chart's points are its data, so their own rules (chartjs-points.js) take it from here, after the picture checks
    // every type shares.
    if (isPointsType(type)) {
      if (pictureIsRefused(config, pictureNotes)) return unsupported(REASONS.INVALID_CONFIG);
      const pointsReason = pointsCore().classify(model, config, REASONS, read.notes);
      if (pointsReason !== null) return unsupported(pointsReason);
      if (namesCannotBeToldApart(model)) return unsupported(REASONS.INVALID_CONFIG);
      read.notes.push(...pictureNotes);
      return SUPPORTED;
    }
    if (model.series.some((r) => r.points !== null)) {
      if (model.domainAxis && model.domainAxis.kind === AXIS_KIND_TIME) {
        return unsupported(REASONS.TIME_SCALE);
      }
      // Floating bars give each row a pair [low, high]; every other object row is a point.
      return config.data.datasets.some(hasRangeRows)
        ? unsupported(REASONS.RANGE_DATA)
        : unsupported(REASONS.POINT_DATA);
    }
    if (model.domainAxis && model.domainAxis.kind === AXIS_KIND_TIME) {
      return unsupported(REASONS.TIME_SCALE);
    }
    // Floating bars are described only where the words can say all of what the picture shows of them.
    if (model.floatingBars) {
      if (!cartesianCore().floatingBarsAllowed(model, config)) return unsupported(REASONS.RANGE_DATA);
      read.floating = true;
    }
    if (!model.domainAxis || model.domainAxis.labels === null) {
      return unsupported(REASONS.MISSING_LABELS);
    }
    // A timeseries axis places its points by date, so dates out of order or repeated are refused as a time scale is.
    const indexScale = readCore().readScales(config.options || {})[model.orientation === ORIENTATION_HORIZONTAL ? "y" : "x"];
    if (model.family === "cartesian" && indexScale && indexScale.type === "timeseries" && datesOutOfOrder(model.domainAxis.labels)) {
      return unsupported(REASONS.TIME_SCALE);
    }
    // An empty label is a string Chart.js draws as nothing, the same as a label of spaces, so it
    // reaches the builder and reads as unlabelled there ("Unlabelled segment 2"), as in Mermaid.
    if (model.domainAxis.labels.some((l) => typeof l !== "string")) {
      return unsupported(REASONS.NON_STRING_LABEL);
    }
    // A gap (a null at a place that has a label, or on a radar an axis name) is described: the words say there is no value there.
    // A null past the last one is refused. A pie's, a doughnut's or a radar's list shorter or longer than its places is refused too,
    // as it was; a bar's or a line's shorter list is described.
    const gapPlaces = (series) => {
      if (type === "bar" || type === "line") return model.domainAxis.labels.length;
      // A radar's places are its axis names, which need not be `data.labels`. A page without chartjs-radial.js is told so below.
      if (model.family === "radial" && !radialIsLoaded()) return 0;
      const places = model.family === "radial" ? radialCore().axisCount(model, config) : model.domainAxis.labels.length;
      return series.values.length === places ? places : 0;
    };
    if (model.series.some((r) => r.values.includes(null) && r.values.some((v, i) => v === null && i >= gapPlaces(r)))) {
      return unsupported(REASONS.NULL_VALUES);
    }
    if (model.series.some((r) => r.values.some((v) => v !== null && !isFiniteNumber(v)))) {
      return unsupported(REASONS.NON_NUMERIC_VALUES);
    }

    // A radar needs chartjs-radial.js. A page that has not loaded it is a fault in the page, not in the config, so it is not called invalid-config
    // (whatever the legend, so it comes before the shared checks below).
    if (model.family === "radial" && !radialIsLoaded()) return unsupported(REASONS.BUILDER_ERROR);

    // Chart.js 4.5.1 throws while it builds a chart whose `options.plugins` is null (its colours plugin reads a property of it), so nothing is drawn.
    // The same refusal covers every other option that stops the picture being the data's: see pictureIsRefused.
    if (pictureIsRefused(config, pictureNotes)) return unsupported(REASONS.INVALID_CONFIG);

    // What is left depends on the family. Each family's own classifier gives a reason or null, in the order it has always applied them.
    let reason;
    if (model.family === "proportion") {
      // Read the drawing options once; the word for the chart is worked out from the same reading.
      read.drawn = proportionCore().readDrawing(config);
      // A polar area chart draws its values along a scale, so it has its own rules on top of the pie's (its `r` scale among them).
      const polar = type === "polarArea";
      reason = polar
        ? proportionCore().classifyPolar(model, config, REASONS, read.drawn, read.notes)
        : proportionCore().classify(model, config, REASONS, read.drawn, read.notes);
      // Any scale on a pie or doughnut, after the pie's own reasons, so a config they already refuse keeps its reason.
      if (reason === null && !polar && pieSetsScales(optionsOf(config))) reason = REASONS.INVALID_CONFIG;
    } else if (model.family === "radial") {
      reason = radialCore().classify(model, config, REASONS, read.notes);
    } else {
      reason = cartesianCore().classify(model, config, REASONS, read.notes);
    }
    // Names a reader cannot tell apart, after each family's own reasons so a config they refuse keeps its reason (every type).
    if (reason === null && namesCannotBeToldApart(model)) {
      reason = model.family === "cartesian" && cartesianCore().stackIsAsked(model, config) ? REASONS.STACKED : REASONS.INVALID_CONFIG;
    }
    // What the picture shows less of for the shared options (a title laid off the canvas, a ratio under the floor, a clip too large) comes after
    // the family's own notes.
    if (reason === null) read.notes.push(...pictureNotes);
    // A value axis title laid off the canvas is named by its scale id, which tells a reader nothing where there are two, so it is refused.
    const axes = model.twoValueAxes;
    if (reason === null && axes && read.notes.some((note) => note.kind === "title-not-seen" && axes.ids.includes(note.title))) reason = REASONS.MULTIPLE_VALUE_AXES;
    return reason === null ? SUPPORTED : unsupported(reason);
  }

  // ---------------------------------------------------------------------
  // Composition: the public names, which call the family files
  // ---------------------------------------------------------------------

  /**
   * The xychart describer's three tiers for a normalised xychart shape (chartjs-cartesian.js).
   * @param {Object} chart - the xychart shape
   * @param {Object} [options] - `{ drawsSeriesName: boolean }`, passed to the shared builders. It is on when omitted
   * @returns {{short: string, shortHTML: string, detailed: string}}
   */
  function composeXychart(chart, options) {
    return cartesianCore().composeXychart(chart, options);
  }

  /**
   * The pie describer's three tiers (chartjs-proportion.js).
   * @param {string} title - "" when there is none
   * @param {Array<{name: string, value: number}>} segments
   * @param {Object} [options] - `{ chartWord: "doughnut" }` for a ring; left out for a pie
   * @returns {{short: string, shortHTML: string, detailed: string}}
   */
  function composePie(title, segments, options) {
    return proportionCore().composePie(title, segments, options);
  }

  // ---------------------------------------------------------------------
  // Warnings: where the picture shows less than the words
  // ---------------------------------------------------------------------
  //
  // The data is always described. Where the words are true of the data and the picture only hides, blurs, cuts off or shrinks part of it, the
  // description is given with a sentence saying so. describe(config) says what the config shows (a series not drawn, bars behind other bars, a
  // ring of outlines), and describeChart (chartjs-drawn.js) adds what the drawn chart shows; both build the verdict here, so there is one copy.

  /** ChartDescribeText: the global, otherwise (Node only) require. */
  function textCore() {
    if (root.ChartDescribeText) return root.ChartDescribeText;
    if (typeof require === "function") return require("./text.js");
    throw new Error("ChartDescribeText is not loaded");
  }

  /** The most warnings whose own sentences the short description gives; from one more it gives a count. */
  const SHORT_WARNING_SENTENCES = 3;

  const COUNT_WORDS = Object.freeze(["", "", "two", "three", "four", "five", "six", "seven", "eight", "nine"]);

  /** Warning kinds the call no longer tells a reader: each judged how much of a picture shows, in a way a picture can show more than it says. */
  const REMOVED_WARNING_KINDS = Object.freeze(["series-only-parts", "series-few-points", "series-fill-only", "series-thin-edge", "series-one-band", "segments-one-colour"]);

  /** The text of the title a `title-not-seen` warning names, as the words state it. */
  function titleWordsOf(claims, id) {
    if (id === "chart") return claims.title;
    if (claims.family === "scatter") return (id === "x" ? claims.shape.xAxis : claims.shape.yAxis).title;
    const side = valueAxisSideOf(claims, id);
    if (side !== null) return claims.model.twoValueAxes[side].title;
    const horizontal = claims.model.orientation === "horizontal";
    return (id === "x") === horizontal ? claims.valueTitle : claims.domainTitle;
  }

  /** One plain sentence for a warning, naming each series, segment, category or axis by its own name. */
  function warningSentence(warning, claims) {
    const quoted = (name, fallback) => (name === null || name === undefined || name === "" ? fallback : `"${String(name)}"`);
    const pie = claims.family === "proportion";
    // A pie or doughnut's words never speak of a series, so its one dataset is the chart itself.
    const series = (i) => (pie ? (claims.ring ? "the doughnut" : "the pie") : quoted((claims.seriesNames || [])[i], `series ${i + 1}`));
    const segment = (i) => quoted((claims.segmentNames || [])[i], `segment ${i + 1}`);
    const category = (i) => quoted((claims.categoryNames || [])[i], `category ${i + 1}`);
    const axis = (i) => quoted((claims.axisNames || [])[i], `axis ${i + 1}`);
    const item = (i) => (pie ? `the ${segment(i)} segment` : claims.family === "cartesian" ? category(i) : claims.family === "radial" ? `the ${axis(i)} axis` : `point ${i + 1} of each series`);
    switch (warning.kind) {
      case "series-switched-off":
        return `The picture does not show ${series(warning.series)}, because it is switched off.`;
      case "item-switched-off":
        return `The picture does not show ${item(warning.item)}, because it is switched off.`;
      case "series-not-seen":
        return `The picture does not show ${series(warning.series)}.`;
      case "series-same-place":
        return `The picture hides ${series(warning.series)} behind ${series(warning.other)}: it draws both in the same place.`;
      case "bars-behind":
        return `The picture draws the bars of ${series(warning.series)} behind the bars of ${series(warning.other)}.`;
      case "marks-not-seen":
        if (pie) return `The picture does not show the ${segment(warning.item)} segment while it is highlighted.`;
        if (warning.mark === "active") return `The picture does not show the highlighted part of ${series(warning.series)}.`;
        // A bubble chart's point marks are bubbles.
        return `The picture does not show some ${warning.mark === "point" && claims.shape && claims.shape.bubble ? "bubble" : warning.mark}s of ${series(warning.series)}.`;
      case "line-not-seen":
        return `The picture does not show the line that joins the points of ${series(warning.series)}.`;
      case "line-filled":
        // `line: false`: the area shows and no line does.
        if (warning.line === false) return `The picture fills an area for ${series(warning.series)} and draws no line, which the description does not mention.`;
        return `The picture fills the area under the line of ${series(warning.series)}, which the description does not mention.`;
      case "marks-outside":
        return `The picture cuts off part of ${series(warning.series)} at the edge of the plot.`;
      case "bars-overlap":
        return `The picture draws the bars for ${category(warning.item)} and ${category(warning.other)} over each other.`;
      case "segment-not-seen":
        return `The picture does not show the ${segment(warning.item)} segment.`;
      case "segments-straight":
        return "The picture draws the segments with straight edges, so their sizes are hard to judge.";
      case "hole-not-seen":
        return "The picture does not show the hole in the middle of the doughnut.";
      case "ring-thin":
        return "The picture draws the ring too thin to show its colours.";
      case "ring-fills-not-seen":
        return "The picture draws the doughnut's segments as outlines only.";
      case "same-colour": {
        // One sentence for a group of things drawn in exactly one colour: every segment of a pie in one colour is said as that.
        if (pie && warning.members.length === (claims.segmentNames || []).length) return "The picture draws every segment in the same colour.";
        const names = warning.members.map((member) => (pie ? segment(member) : series(member)));
        return `The picture draws ${names.length === 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`} in the same colour.`;
      }
      case "chart-too-small":
        // A device pixel ratio under 0.3 blurs the text past reading, which is not "too small".
        return warning.blurred ? "The picture is drawn too blurred to read its text." : "The picture is too small to read.";
      case "oversized":
        return `The picture gives so much room to ${warning.thing}${warning.series === undefined ? "" : ` ${series(warning.series)}`} that it may cover part of the chart.`;
      case "axis-names-not-seen":
        return "The picture does not show the names of the axes.";
      case "axis-name-not-seen":
        return `The picture does not show the axis name ${axis(warning.item)}.`;
      case "axis-names-overlap":
        return `The picture draws the axis names ${axis(warning.item)} and ${axis(warning.other)} over each other.`;
      case "legend-not-seen":
        return "The picture does not show the legend.";
      case "legend-keys-alike":
        return "The picture's legend gives the series keys that look the same, so it does not show which is which.";
      case "title-not-seen": {
        if (warning.title === "chart") return `The picture does not show the title "${String(titleWordsOf(claims, "chart"))}" clearly.`;
        // Where there are two value axes, a scale id tells a reader nothing, so the axis is named by its side.
        const side = valueAxisSideOf(claims, warning.title);
        const named = side === null ? `${warning.title}-axis` : `${side}-hand axis`;
        return `The picture does not show the ${named} title "${String(titleWordsOf(claims, warning.title))}" clearly.`;
      }
      case "title-part-seen":
        return `The picture shows less than half of the ${warning.axis}-axis title.`;
      case "page-paint":
        return "Something other than the chart is painted on the picture, so it may hide part of the chart.";
      default:
        return "The picture could not be checked, so it may hide part of the chart.";
    }
  }

  /** The thing a warning is about, so one thing gets one sentence: the first check to speak of it. */
  function warningSubject(warning, claims) {
    if (warning.kind === "oversized") return `oversized ${warning.thing} ${warning.series}`;
    // A group of things drawn in one colour is one subject, whichever of its members the config names first.
    if (warning.kind === "same-colour") return `same-colour ${warning.members.join(",")}`;
    if (warning.kind === "item-switched-off" || warning.kind === "segment-not-seen" || (warning.kind === "marks-not-seen" && claims.family === "proportion")) return `item ${warning.item}`;
    if (warning.kind === "axis-name-not-seen" || warning.kind === "axis-names-overlap") return `${warning.kind} ${warning.item}`;
    // The bars of neighbouring categories drawn over each other is one fact about the chart, told once whichever pair the config or the picture names.
    if (warning.kind === "bars-overlap") return warning.kind;
    if (warning.kind === "title-not-seen") return `title-not-seen ${warning.title}`;
    // A scatter chart's two axis titles are two things, each with its own sentence.
    if (warning.kind === "title-part-seen") return `title-part-seen ${warning.axis}`;
    if (warning.series !== undefined) return `series ${warning.series}`;
    return warning.kind;
  }

  /**
   * The verdict for a chart described with warnings: the data words, with the warning text added to `short`, `shortHTML` and `detailed`
   * so that a page reading only those never loses it; the warnings one by one; and the data words alone (`dataOnly`). `differences` are
   * what the checks found, each with its kind (chartjs-drawn.js difference()); every one must be a warning.
   * @param {{short: string, shortHTML: string, detailed: string}} words - the data words
   * @param {Object[]} differences - each with a `kind` and what it names; a `sentence` is ignored (the sentence is made here)
   * @param {Object} claims - the names the sentences use (`family`, `ring`, `seriesNames`, `segmentNames`, `categoryNames`, `axisNames`, and for a title warning `title`, `model`, `domainTitle`, `valueTitle`, `shape`)
   * @returns {Object} a supported verdict
   */
  function withWarnings(words, differences, claims) {
    const escapeHtml = textCore().escapeHtml;
    const warnings = [];
    const told = new Set();
    // One thing gets one sentence: a warning about the whole is not told again part by part. The names of the axes, as a whole,
    // cover each name; a ring too thin to show its colours, or drawn as outlines, covers each of its segments.
    const has = (kind) => differences.some((d) => d.kind === kind);
    const covered = (d) =>
      (d.kind === "axis-name-not-seen" && has("axis-names-not-seen")) ||
      // A pie or doughnut the config draws nothing of (`all: true`, from describe(config)) covers each of its segments the same way.
      (d.kind === "segment-not-seen" && (has("ring-thin") || has("ring-fills-not-seen") || differences.some((other) => other.kind === "series-not-seen" && other.all === true)));
    for (const found of differences.filter((d) => !covered(d))) {
      // A difference that carries a kind is a warning: the kind and what it names are the warning, the sentence is the check's own.
      const warning = { ...found };
      delete warning.sentence;
      // A finding about what lies on top keeps its mark, which the drawn call reads (not listed, so the warning itself looks as before).
      if (found.covered) Object.defineProperty(warning, "covered", { value: true });
      const subject = warningSubject(warning, claims);
      if (told.has(subject)) continue;
      told.add(subject);
      // A removed kind is dropped HERE, after `told` and the `covered` filter have shaped the list, so every kept warning reads as it did.
      if (REMOVED_WARNING_KINDS.includes(warning.kind)) continue;
      const sentence = warningSentence(warning, claims);
      const entry = { ...warning, sentence, sentenceHTML: escapeHtml(sentence) };
      // The spread above leaves the hidden mark behind, so it is put back.
      if (warning.covered) Object.defineProperty(entry, "covered", { value: true });
      warnings.push(entry);
    }
    // Nothing left to say: the same verdict a chart with no warning gets (describeChart's own no-warning shape), not an empty list with a stray space.
    if (warnings.length === 0) return { supported: true, ...words, warnings: [], warningsHTML: "" };
    // The short description: up to three warnings, each sentence in the list's order; from four, a count that sends the reader to the list.
    const said = warnings.length <= SHORT_WARNING_SENTENCES ? warnings.map((w) => w.sentence).join(" ") : `The picture has ${COUNT_WORDS[warnings.length] || warnings.length} things that may be hard to see or tell apart. The detailed description lists them.`;
    const warningsHTML = `<section class="chart-describe-warnings">\n<h4>Hard to see in the picture</h4>\n<ul>\n${warnings.map((w) => `<li>${w.sentenceHTML}</li>`).join("\n")}\n</ul>\n</section>`;
    return {
      supported: true,
      short: `${words.short} ${said}`,
      shortHTML: `${words.shortHTML} ${escapeHtml(said)}`,
      detailed: `${warningsHTML}\n${words.detailed}`,
      warnings,
      warningsHTML,
      dataOnly: { short: words.short, shortHTML: words.shortHTML, detailed: words.detailed },
    };
  }

  // ---------------------------------------------------------------------
  // Dates on a timeseries axis
  // ---------------------------------------------------------------------

  // "2026-01", "2026-01-31", or either with a time of day. Nothing else is read as a written date: the library has no date adapter.
  const ISO_DATE = /^(\d{4})-(\d{2})(?:-(\d{2}))?(T\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?Z?)?$/;

  /** An ISO date or date-time string as a time, or NaN for anything else. */
  function isoTime(label) {
    const p = typeof label === "string" ? ISO_DATE.exec(label) : null;
    if (!p) return NaN;
    const clock = (p[4] || "T00:00").slice(1).split(/[:.Z]/).filter(Boolean).map(Number);
    const time = Date.UTC(+p[1], +p[2] - 1, p[3] === undefined ? 1 : +p[3], ...clock);
    // A day that does not exist rolls over into the next month.
    return new Date(time).getUTCMonth() === +p[2] - 1 ? time : NaN;
  }

  /**
   * Do the labels read as dates that are not strictly rising in the order written? Chart.js places the points of a timeseries axis by
   * date, so the words, which tell them in written order, would not be the picture's. Labels are read as dates when every one is an
   * ISO string, every one a finite number, or every one a Date; any other list is not judged here.
   * @param {Array} labels - The category labels as read
   * @returns {boolean}
   */
  function datesOutOfOrder(labels) {
    const isDate = (l) => Object.prototype.toString.call(l) === "[object Date]";
    let times;
    if (labels.every(isDate)) times = labels.map((l) => l.getTime());
    else if (labels.every(isFiniteNumber)) times = labels;
    else {
      times = labels.map(isoTime);
      if (times.some(Number.isNaN)) return false;
    }
    return times.some((t, i) => i > 0 && !(t > times[i - 1]));
  }

  // ---------------------------------------------------------------------
  // A series the settings start switched off
  // ---------------------------------------------------------------------

  const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value) && !ArrayBuffer.isView(value);

  /**
   * The config with every dataset's own `hidden` taken out, or null where no dataset has one to take out. Only what describe reads is
   * carried over, and a dataset is copied with its getters kept as getters, as the drawn call does (chartjs-drawn.js dataWithoutHidden).
   */
  function withEverySeriesOn(config) {
    const data = config.data;
    const hasHidden = (dataset) => isPlainObject(dataset) && Object.prototype.hasOwnProperty.call(dataset, "hidden");
    if (!isPlainObject(data) || !Array.isArray(data.datasets) || !data.datasets.some(hasHidden)) return null;
    const datasets = data.datasets.map((dataset) => {
      if (!hasHidden(dataset)) return dataset;
      // The prototype is kept: a dataset made from a class may hold its label or data there.
      const own = Object.getOwnPropertyDescriptors(dataset);
      delete own.hidden;
      return Object.create(Object.getPrototypeOf(dataset), own);
    });
    return { type: config.type, data: { ...data, datasets }, options: config.options, plugins: config.plugins };
  }

  /** Would a series show anything if it were on? A series of gaps would not, nor would a bar series of zeros, which draws no bar. */
  function hasSomethingToShow(series) {
    const given = (v) => v !== null && v !== undefined;
    if (series.points !== null) return series.points.some((p) => given(p.x) && given(p.y));
    const values = series.values.filter(given);
    return values.length > 0 && !(series.kind === "bar" && values.every((v) => v === 0));
  }

  /**
   * Does a point of a switched-off series lie on another point? The words would then say that the picture draws one on top of the
   * other, and it draws only one. Points share a spot when their x and y are the same numbers, as charts-points.js keys them.
   * @param {Object} shape - the points shape of the chart with every series on
   * @param {number[]} off - the indexes of the switched-off series
   * @returns {boolean}
   */
  function sharedSpotHoldsAnOffPoint(shape, off) {
    const spots = new Map();
    shape.series.forEach((series, index) => {
      for (const { x, y } of series.points) {
        if (x === null || x === undefined || y === null || y === undefined) continue;
        const key = `${x}|${y}`;
        const spot = spots.get(key) ?? { count: 0, off: false };
        spots.set(key, { count: spot.count + 1, off: spot.off || off.includes(index) });
      }
    });
    return [...spots.values()].some((spot) => spot.count > 1 && spot.off);
  }

  // The warnings whose `other` is a second series. In the rest, `other` is a category or an axis.
  const PAIRED_SERIES_WARNINGS = Object.freeze(["series-same-place", "bars-behind"]);

  /** Does a warning speak of any of these series, alone, in a pair or in a group of one colour? */
  function warningSpeaksOf(warning, indexes) {
    const named = [warning.series];
    if (PAIRED_SERIES_WARNINGS.includes(warning.kind)) named.push(warning.other);
    // A group of series in one colour lists them all; a pie's group lists segments and has no `series`.
    if (warning.kind === "same-colour" && warning.series !== undefined) named.push(...warning.members);
    return named.some((index) => indexes.includes(index));
  }

  /** The config holding only the series that show: every switched-off dataset taken out. */
  function withShownSeriesOnly(config, off) {
    const datasets = config.data.datasets.filter((_, index) => !off.includes(index));
    return { type: config.type, data: { ...config.data, datasets }, options: config.options, plugins: config.plugins };
  }

  /**
   * Is the chart holding only the series that show described, with exactly these warning sentences (order not counted)? A switched-off
   * series can cause a warning about a series that shows, by covering it, or take one away.
   * @param {Object} config - the config as written
   * @param {number[]} off - the indexes of the switched-off series
   * @param {Object[]} warnings - the warnings of the chart with every series on
   * @returns {boolean}
   */
  function shownSeriesWarnTheSame(config, off, warnings) {
    const shown = describe(withShownSeriesOnly(config, off));
    if (!shown.supported) return false;
    const theirs = new Set((shown.warnings ?? []).map((warning) => warning.sentence));
    const ours = new Set(warnings.map((warning) => warning.sentence));
    return ours.size === theirs.size && [...ours].every((sentence) => theirs.has(sentence));
  }

  /**
   * How a config that starts some of its series switched off is read: as the chart with every series on, and a warning for each that is off.
   * A chart refused with every series on keeps that refusal. Null where the chart stays refused as `hidden-series`: every series off, a
   * stacked chart (its sentences speak of the whole bar, which the picture no longer shows), or a `hidden` that cannot be taken out.
   * describe() also keeps it refused where the words with every series on would be untrue of the picture: a shared spot holds a
   * switched-off point, a warning speaks of a switched-off series, or the warnings are not those of the series that show on their own.
   * @param {Object} config - A Chart.js config
   * @param {Object} model - from toModel(config)
   * @returns {Object|null}
   */
  function readSwitchedOff(config, model) {
    if (!model.series.some((series) => series.shown)) return null;
    const on = withEverySeriesOn(config);
    if (on === null) return null;
    const onModel = toModel(on);
    if (onModel.series.some((series) => !series.shown)) return null;
    const classified = classifyModel(onModel, on);
    if (classified.verdict.supported && onModel.family === "cartesian" && cartesianCore().stackIsAsked(onModel, on)) return null;
    const off = model.series.flatMap((series, i) => (series.shown ? [] : [i]));
    const switchedOff = off.filter((i) => hasSomethingToShow(onModel.series[i])).map((i) => ({ kind: "series-switched-off", series: i }));
    return { config: on, model: onModel, off, switchedOff, ...classified };
  }

  // ---------------------------------------------------------------------
  // Public describe()
  // ---------------------------------------------------------------------

  /**
   * Describe a Chart.js config with the shared core. Never throws.
   * @param {Object} config - A Chart.js config
   * @returns {{supported: true, short: string, shortHTML: string, detailed: string} | {supported: false, reason: string}}
   */
  function describe(config) {
    // Until the config has been read and classified, a thrown error means the config is malformed.
    let readingConfig = true;
    try {
      if (!config || typeof config !== "object" || !config.data) {
        return unsupported(REASONS.NO_CONFIG);
      }
      const written = toModel(config);
      let reading = { config, model: written, off: [], switchedOff: [], ...classifyModel(written, config) };
      if (reading.verdict.reason === REASONS.HIDDEN_SERIES) reading = readSwitchedOff(config, written) ?? reading;
      // From here `described` is the config the words are made from: the one given, or it with every series on.
      const { config: described, model, verdict, drawn, notes, off, switchedOff } = reading;
      if (!verdict.supported) return verdict;
      readingConfig = false;
      // A polar area chart is never a ring: Chart.js draws it no hole for a `cutout`.
      const polar = described.type === "polarArea";
      const pieOptions = model.family === "proportion" && described.type !== TYPE_SCATTER && !polar ? proportionCore().pieOptionsFor(described, drawn) : undefined;
      const pointsShape = isPointsType(described.type) ? pointsCore().toPointsShape(model, described) : null;
      if (pointsShape !== null && off.length && sharedSpotHoldsAnOffPoint(pointsShape, off)) return unsupported(REASONS.HIDDEN_SERIES);
      const tiers =
        pointsShape !== null
          ? pointsCore().composePoints(pointsShape)
          : polar
            ? proportionCore().composePolar(model.title ?? "", toPieSegmentsShape(model))
          : model.family === "proportion"
            ? composePie(model.title ?? "", toPieSegmentsShape(model), pieOptions)
            : model.family === "radial"
              ? radialCore().composeRadar(model, described)
              : composeXychart(toXychartShape(model), {
                  drawsSeriesName: readCore().readLegend(described).drawsName,
                });
      // What the picture shows less of, then each series switched off: the order the drawn call gives them in.
      const warnings = [...notes, ...switchedOff];
      // A chart with nothing the picture shows less of keeps the result it always had, byte for byte.
      if (warnings.length === 0 && off.length === 0) return { supported: true, ...tiers };
      const claims = {
        family: model.family,
        ring: !!(pieOptions && pieOptions.chartWord === "doughnut"),
        seriesNames: model.series.map((series) => series.name),
        segmentNames: model.domainAxis ? model.domainAxis.labels : [],
        categoryNames: model.domainAxis ? model.domainAxis.labels : [],
        // What a title-not-seen sentence quotes: the title and the axis titles as the words state them.
        model,
        title: typeof model.title === "string" ? model.title : null,
        domainTitle: model.domainAxis ? model.domainAxis.title : null,
        valueTitle: model.valueAxis ? model.valueAxis.title : null,
      };
      // A scatter chart's axis titles come from its own shape, as the drawn call reads them (titleWordsOf).
      if (pointsShape !== null) Object.assign(claims, { family: "scatter", shape: pointsShape });
      if (off.length) {
        // What the chart with every series on is warned of: none of it may speak of a series the picture does not draw, and it must
        // be what the series that show are warned of on their own.
        const twinWarnings = withWarnings(tiers, notes, claims).warnings;
        if (twinWarnings.some((warning) => warningSpeaksOf(warning, off))) return unsupported(REASONS.HIDDEN_SERIES);
        if (!shownSeriesWarnTheSame(config, off, twinWarnings)) return unsupported(REASONS.HIDDEN_SERIES);
        if (warnings.length === 0) return { supported: true, ...tiers };
      }
      return withWarnings(tiers, warnings, claims);
    } catch (err) {
      logWarn("describe failed", err);
      // A builder that sums in its own order can overflow where the adapter's check, in the order
      // given, did not: [1e308, -1e308, 1e308] is finite, but sorted high to low it passes the
      // largest number. The builders refuse it with a RangeError whose message says so; that is the
      // same refusal as the adapter's own, not a fault in the builder.
      if (err instanceof RangeError && OVERFLOW_MESSAGE.test(err.message)) {
        return unsupported(REASONS.NON_FINITE_TOTAL);
      }
      // The message is logged above; the reason names the cause without carrying a raw JavaScript message.
      return unsupported(readingConfig ? REASONS.INVALID_CONFIG : REASONS.BUILDER_ERROR);
    }
  }

  /**
   * Describe a chart a page has DRAWN with Chart.js (chartjs-drawn.js), beside describe(config): the same words, checked against what
   * Chart.js laid out. Never throws. A page that has not loaded chartjs-drawn.js gets builder-error, as a radar does without its file.
   * @param {Object} chart - A Chart.js chart
   * @returns {{supported: true, short: string, shortHTML: string, detailed: string} | {supported: false, reason: string}}
   */
  function describeChart(chart) {
    try {
      const drawn = root.ChartDescribeChartJsDrawn || (typeof require === "function" ? require("./chartjs-drawn.js") : null);
      if (!drawn) throw new Error("ChartDescribeChartJsDrawn is not loaded");
      return drawn.describeChart(chart);
    } catch (err) {
      logWarn("chartjs-drawn.js is not loaded, so a drawn chart cannot be described", err);
      return unsupported(REASONS.BUILDER_ERROR);
    }
  }

  const api = {
    REASONS,
    toModel,
    classify,
    describe,
    describeChart,
    // Shared with describeChart (chartjs-drawn.js), so a drawn title is joined as the words' title is.
    oneLineTitle,
    // The verdict for a chart described with warnings, shared with describeChart (chartjs-drawn.js) so there is one copy.
    withWarnings,
    warningSentence,
    composeXychart,
    composePie,
    toXychartShape,
    toPieSegmentsShape,
    sidesWithTitleLaidOff,
    setLogLevel: function (level) {
      if (typeof level === "number" && level >= 0 && level <= 3) {
        currentLogLevel = level;
        logInfo(`Logging level changed to ${level}`);
      } else {
        logWarn("Invalid log level", level);
      }
    },
  };

  logDebug("Chart.js adapter initialised");

  root.ChartDescribeChartJs = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
