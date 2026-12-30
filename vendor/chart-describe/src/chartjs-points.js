/**
 * The scatter and bubble rules and describer for the Chart.js adapter. A
 * bubble chart is read as the scatter chart of its points, with each bubble's
 * size (see asDrawn and readSizes).
 *
 * This file holds what only a scatter chart needs: the rules that refuse a
 * scatter chart whose picture the words could not match, the reading of a
 * scatter config into the points shape (toPointsShape), and composePoints,
 * which builds the points describer's three tiers.
 *
 * Every rule here was measured on Chart.js 4.5.1: what it draws for
 * points given as { x, y } objects and as [x, y] pairs, for numbers with no
 * x, for `showLine` at each level, for logarithmic and reversed axes, for
 * author bounds that leave a point out, and for a stacked axis. Also
 * measured: marks, lines and titles that draw
 * nothing, a fill, a truthy `hidden`, bounds that meet, typed-array pairs,
 * and each option at every level Chart.js reads it. The config is read once
 * per describe (readChart), and the rules and the words share that reading.
 *
 * It reads window.ChartDescribeChartJsRead, ChartDescribeCharts,
 * ChartDescribeModel and ChartDescribeRender when a function runs, never when
 * the file loads. In Node each one falls back to require. The front door,
 * chartjs.js, calls classify, toPointsShape and composePoints from here.
 *
 * The file exports itself as window.ChartDescribeChartJsPoints. In Node it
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
      console.error(`[Chart Describe ChartJs Points] ERROR: ${message}`, ...args);
    }
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Chart Describe ChartJs Points] WARN: ${message}`, ...args);
    }
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Chart Describe ChartJs Points] INFO: ${message}`, ...args);
    }
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Chart Describe ChartJs Points] DEBUG: ${message}`, ...args);
    }
  }

  // ---------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------

  const TYPE_SCATTER = "scatter";
  const TYPE_LINE = "line";
  const TYPE_BUBBLE = "bubble";
  const AXIS_IDS = Object.freeze(["x", "y"]);

  // The scale types a scatter axis may have. Chart.js gives a scatter chart linear axes when none is set.
  const SCALE_LINEAR = "linear";
  const SCALE_LOGARITHMIC = "logarithmic";
  const TIME_SCALES = Object.freeze(["time", "timeseries"]);

  // How a dataset gives its points: as { x, y } objects or as [x, y] pairs.
  const ROW_SHAPES = Object.freeze({ OBJECT: "object", PAIR: "pair", OTHER: "other", EMPTY: "empty" });

  // ---------------------------------------------------------------------
  // The files this one uses, resolved AT CALL TIME and never cached
  // ---------------------------------------------------------------------

  /**
   * ChartDescribeChartJsRead: from the global when present, otherwise (Node only) from ./chartjs-read.js.
   * @returns {Object} ChartDescribeChartJsRead
   */
  function readCore() {
    if (root.ChartDescribeChartJsRead) return root.ChartDescribeChartJsRead;
    if (typeof require === "function") return require("./chartjs-read.js");
    throw new Error("ChartDescribeChartJsRead is not loaded");
  }

  /**
   * ChartDescribeChartJsCartesian: the global, otherwise (Node only) require. Its areaIsVisible answers whether a filled area is seen.
   * @returns {Object} ChartDescribeChartJsCartesian
   */
  function cartesianCore() {
    if (root.ChartDescribeChartJsCartesian) return root.ChartDescribeChartJsCartesian;
    if (typeof require === "function") return require("./chartjs-cartesian.js");
    throw new Error("ChartDescribeChartJsCartesian is not loaded");
  }

  /**
   * ChartDescribeCharts: from the global when present, otherwise (Node only) from ./charts.js.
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
  // What a point and a line need to be drawn
  // ---------------------------------------------------------------------

  // Point styles Chart.js draws. The filled ones show with either their fill or their border; the stroked ones are
  // lines only, so with no border they draw nothing (measured: "cross" with border width 0). `false` draws no point
  // (measured), and `null` draws the default circle (measured).
  const FILLED_STYLES = Object.freeze(["circle", "triangle", "rect", "rectRounded", "rectRot"]);
  const STROKED_STYLES = Object.freeze(["cross", "crossRot", "dash", "line", "star"]);

  // Chart.js's own values for a point and a line where a config sets none (Chart.defaults in 4.5.1). The colours are its 10 per cent black,
  // under the shared opacity floor: a dataset reaches it only when the colours plugin is off or another dataset sets a colour.
  const DEFAULT_COLOUR = "rgba(0,0,0,0.1)";
  const POINT_DEFAULTS = Object.freeze({ radius: 3, borderWidth: 1, backgroundColor: DEFAULT_COLOUR, borderColor: DEFAULT_COLOUR });
  const LINE_DEFAULTS = Object.freeze({ borderWidth: 3, borderColor: DEFAULT_COLOUR });

  /** Thrown inside a reading when an option cannot be read from the config (a function, a colour the shared reader cannot read). */
  const CANNOT_READ = Object.freeze({ cannotRead: true });

  /**
   * One option of one dataset or element, through the shared reader (chartjs-read.js readPlainOption): from the place Chart.js takes it, the
   * colours plugin's palette included, a list resolved at the item's index, and Chart.js's own default where no place sets it.
   * @throws {Object} CANNOT_READ for a value from a function
   */
  function optionOf(config, datasetIndex, name, element, index, fallback) {
    const read = readCore().readPlainOption(config, datasetIndex, name, element, index);
    if (read.cannotRead) throw CANNOT_READ;
    return read.found ? read.value : fallback;
  }

  /** A colour's alpha through the shared reader. @throws {Object} CANNOT_READ when the reader cannot read it. */
  function alphaOf(colour) {
    const alpha = readCore().readColourAlpha(colour);
    if (alpha === null) throw CANNOT_READ;
    return alpha;
  }

  /**
   * True when one point of a series is drawn as a mark a reader can see, read through the shared reader and held to the
   * shared floors and limits: a radius of at least FLOORS.POINT_RADIUS (over LIMITS.POINT_RADIUS refuses), a style
   * Chart.js draws (`false` draws nothing), and a fill at or above FLOORS.OPACITY or a border at least FLOORS.LINE_WIDTH wide in such a colour;
   * a stroked style shows by its border alone. Measured: a radius of 0, `pointStyle: false`, a clear fill and border, and a
   * stroked style with no border each drew no mark.
   * @throws {Object} CANNOT_READ for a value from a function, a colour the reader cannot read, or a radius over the limit
   */
  function pointIsDrawn(config, datasetIndex, index) {
    const { isPlainNumber, pointIsBelowFloor, pointIsOverLimit, lineIsBelowFloor, markIsBelowFloor } = readCore();
    const option = (name) => optionOf(config, datasetIndex, name, "point", index, POINT_DEFAULTS[name]);
    const radius = option("radius");
    if (isPlainNumber(radius) && pointIsOverLimit(radius)) throw CANNOT_READ;
    if (!isPlainNumber(radius) || pointIsBelowFloor(radius)) return false;
    const style = optionOf(config, datasetIndex, "pointStyle", "point", index, undefined);
    if (style !== undefined && style !== null && !FILLED_STYLES.includes(style) && !STROKED_STYLES.includes(style)) return false;
    const width = option("borderWidth");
    const borderShows = isPlainNumber(width) && !lineIsBelowFloor(width) && !markIsBelowFloor(alphaOf(option("borderColor")));
    const stroked = STROKED_STYLES.includes(style);
    if (stroked ? !borderShows : !borderShows && markIsBelowFloor(alphaOf(option("backgroundColor")))) return false;
    // A point under 2 pixels needs a fill or border at least half opaque; a stroked style's fill draws nothing.
    if (radius >= readCore().SMALL_POINT.RADIUS) return true;
    const borderAlpha = borderShows ? alphaOf(option("borderColor")) : null;
    return !readCore().smallPointIsFaint(radius, stroked ? null : alphaOf(option("backgroundColor")), borderAlpha);
  }

  /**
   * True when a dash pattern still draws some of the line: empty, or with a dash (not a gap) longer than 0.
   * @throws {Object} CANNOT_READ for a pattern that is not a list of lengths a canvas takes (what a canvas does with one is not known here)
   */
  function dashDraws(pattern) {
    if (pattern === undefined) return true;
    if (!Array.isArray(pattern)) throw CANNOT_READ;
    const list = readCore().readByIndex(pattern, undefined);
    if (!list.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)) throw CANNOT_READ;
    // A canvas repeats an odd-length pattern to make it even; the even places are dashes, the odd places gaps.
    const even = list.length % 2 === 1 ? [...list, ...list] : list;
    return even.length === 0 || even.some((v, index) => index % 2 === 0 && v > 0);
  }

  /** What a joined series' line is, as the config draws it: it shows, or it does not. */
  const LINE_STATE = Object.freeze({ SHOWN: "shown", NOT_SEEN: "not-seen" });

  /**
   * Does a joined series paint a filled area a reader can see? The same question as a line chart's (a `fill` that Chart.js's filler decodes to
   * something, a fill colour at or above the opacity floor, two or more points), and none is painted with the filler plugin switched off. A fill
   * does not need the line. An area the config cannot answer for is not told.
   */
  function fillShows(config, datasetIndex, pointCount) {
    const plugins = config.options && config.options.plugins;
    if (plugins && plugins.filler === false) return false;
    try {
      return cartesianCore().areaIsVisible(config, datasetIndex, pointCount);
    } catch (problem) {
      // The other file's "cannot read" is its own object; either way nothing is known about the area.
      if (problem !== cartesianCore().CANNOT_READ) throw problem;
      return false;
    }
  }

  /**
   * Is a series shown by its joined line or its filled area, whatever its points do? It needs two or more points and a line Chart.js draws. A
   * line or an area the config cannot answer for counts as shown, because nothing is then known and nothing is said.
   */
  function shownByLineOrArea(config, datasetIndex, ds) {
    if (!ds.joined || ds.series.points.length < 2) return false;
    try {
      if (lineState(config, datasetIndex) !== LINE_STATE.NOT_SEEN) return true;
    } catch (problem) {
      if (problem !== CANNOT_READ) throw problem;
      return true;
    }
    const plugins = config.options && config.options.plugins;
    if (plugins && plugins.filler === false) return false;
    try {
      return cartesianCore().areaIsVisible(config, datasetIndex, ds.series.points.length);
    } catch (problem) {
      if (problem !== cartesianCore().CANNOT_READ) throw problem;
      return true;
    }
  }

  /**
   * What the line Chart.js draws through a joined series is, read through the shared reader: NOT_SEEN when its width is under FLOORS.LINE_WIDTH,
   * its colour under FLOORS.OPACITY, or its dash draws nothing a reader can see; otherwise SHOWN. A filled area is asked by fillShows.
   * @throws {Object} CANNOT_READ for a value from a function, a colour or a dash the reader cannot read, a width over the limit or one that is
   *   not a number, or a `segment` style (a function per piece of line, which the config cannot answer for): nothing is then known about the line
   */
  function lineState(config, datasetIndex) {
    const { isPlainNumber, lineIsBelowFloor, lineIsOverLimit, markIsBelowFloor, readOption } = readCore();
    if (readOption(config, datasetIndex, "segment").found) throw CANNOT_READ;
    const width = optionOf(config, datasetIndex, "borderWidth", "line", datasetIndex, LINE_DEFAULTS.borderWidth);
    if (!isPlainNumber(width) || lineIsOverLimit(width)) throw CANNOT_READ;
    if (lineIsBelowFloor(width)) return LINE_STATE.NOT_SEEN;
    if (markIsBelowFloor(alphaOf(optionOf(config, datasetIndex, "borderColor", "line", datasetIndex, LINE_DEFAULTS.borderColor)))) return LINE_STATE.NOT_SEEN;
    if (!dashDraws(optionOf(config, datasetIndex, "borderDash", "line", datasetIndex, undefined))) return LINE_STATE.NOT_SEEN;
    // A dash that draws under a pixel, or under 1 pixel in every 20 of the line, draws no line a reader can see.
    // A round or square cap draws each dash a line width longer.
    const { readDashPattern, dashIsSeen } = readCore();
    const cap = optionOf(config, datasetIndex, "borderCapStyle", "line", datasetIndex, "butt");
    const dash = optionOf(config, datasetIndex, "borderDash", "line", datasetIndex, undefined);
    if (!dashIsSeen(readDashPattern(dash, cap === "round" || cap === "square" ? width : 0))) return LINE_STATE.NOT_SEEN;
    return LINE_STATE.SHOWN;
  }

  /**
   * Does Chart.js draw a line through this dataset? `showLine`, read through the shared reader from the place Chart.js takes it; a scatter's own
   * default is false (Chart.js's scatter overrides) and a line series' is true, and any truthy value draws the line (a string drew one, measured).
   * @throws {Object} CANNOT_READ for a value from a function
   */
  function drawsLineAt(config, datasetIndex) {
    const fallback = config.data.datasets[datasetIndex].type === TYPE_LINE;
    return !!optionOf(config, datasetIndex, "showLine", undefined, datasetIndex, fallback);
  }

  /**
   * True when a `line` series is drawn as the same series of a scatter chart with `showLine: true` (measured, CD-192). Not when:
   * its line is off (its legend key then differs); the first series is a line and the options give no x scale (Chart.js then makes the
   * x axis a category axis); or a setting is made for one series type only (`datasets.line`, `datasets.scatter`).
   */
  function isScatterLine(config, datasetIndex, drawsLine) {
    const list = config.data.datasets;
    const options = config.options || {};
    if (list[datasetIndex].type !== TYPE_LINE || !drawsLine) return false;
    if (list[0].type === TYPE_LINE && !(options.scales && options.scales.x)) return false;
    const perType = options.datasets;
    return !(perType && (perType.line !== undefined || perType.scatter !== undefined)) && list[datasetIndex].datasets === undefined;
  }

  // ---------------------------------------------------------------------
  // Reading the config, ONCE per describe
  // ---------------------------------------------------------------------

  // classify reads the config into one plain reading and keeps it here, keyed by the config, so toPointsShape uses the
  // very values classify judged. An option behind a getter is read once, so it cannot answer one way to the rules and
  // another way to the words.
  const READINGS = new WeakMap();

  /** A value at a key, read once, or undefined when the holder is not an object. */
  const valueAt = (holder, key) => (holder !== null && typeof holder === "object" ? holder[key] : undefined);

  /** Chart.js's own test for a row read as an [x, y] pair: an array, or anything whose tag ends "Array]" (a typed array). */
  function isPairRow(row) {
    if (Array.isArray(row)) return true;
    const tag = Object.prototype.toString.call(row);
    return tag.slice(0, 7) === "[object" && tag.slice(-6) === "Array]";
  }

  const isPlainRow = (row) => row !== null && typeof row === "object" && !isPairRow(row);

  /**
   * How a dataset gives its points. Chart.js picks one way of reading for the whole dataset from its first row: a
   * pair (an array, or a typed array, measured drawn the same) is read as [x, y], an object as { x, y }, and a number
   * has no x at all, so it is not drawn (measured). A dataset that mixes the two shapes is OTHER, because its later
   * rows would be read the wrong way (measured: an object after a pair is not drawn).
   * @param {Array} rows - The dataset's rows, from dataList
   * @returns {string} One of ROW_SHAPES
   */
  function rowShape(rows) {
    if (rows.length === 0) return ROW_SHAPES.EMPTY;
    if (rows.every(isPairRow)) return ROW_SHAPES.PAIR;
    if (rows.every(isPlainRow)) return ROW_SHAPES.OBJECT;
    return ROW_SHAPES.OTHER;
  }

  /**
   * One row's x and y, as Chart.js reads them for the dataset's shape, each read once. A typed-array pair is read
   * through dataList, so a Float32Array gives back the decimals the author wrote (0.1, not 0.10000000149011612).
   */
  function readPoint(row, shape) {
    if (shape !== ROW_SHAPES.PAIR) return { x: row.x, y: row.y };
    if (!Array.isArray(row) && ArrayBuffer.isView(row)) {
      const pair = readCore().dataList({ data: row }) ?? [];
      return { x: pair[0], y: pair[1] };
    }
    return { x: row[0], y: row[1] };
  }

  /** A series' rows read into points, or a mark that the rows hold a missing row. */
  function readSeries(rows) {
    if (rows.some((row) => row === null || row === undefined)) return { rows, shape: null, nullRow: true, points: [] };
    const shape = rowShape(rows);
    const points = shape === ROW_SHAPES.OTHER ? [] : rows.map((row) => readPoint(row, shape));
    return { rows, shape, nullRow: false, points };
  }

  /**
   * One scale's options, each read once. Its title is read by the shared reader (chartjs-read.js readAxisTitle): drawn only when its own
   * `display` is truthy and the axis is shown, left out when under the text or opacity floor, refused when over the text limit or unreadable.
   */
  function readScale(scale) {
    return {
      type: scale.type,
      axis: scale.axis,
      stacked: scale.stacked,
      min: scale.min,
      max: scale.max,
      reverse: scale.reverse,
      title: readCore().readAxisTitle(scale),
    };
  }

  // ---------------------------------------------------------------------
  // Bubble charts: the scatter reading, with each point's own radius
  // ---------------------------------------------------------------------

  /**
   * The config as Chart.js draws it, for the scatter rules to read. Any other chart is returned as it is. A bubble chart is drawn with each
   * point's own `r` as its radius, whatever a radius setting says, and draws no line, whatever `showLine` says (both measured, CD-220), so
   * its datasets carry those two facts in the places the shared option reader looks first.
   * @param {Object} config - A Chart.js config
   * @returns {Object} The config, or a shallow copy of it
   */
  function asDrawn(config) {
    if (config.type !== TYPE_BUBBLE) return config;
    const { dataList } = readCore();
    const datasets = config.data.datasets.map((ds) => ({
      ...ds,
      showLine: false,
      pointRadius: (dataList(ds) ?? []).map((row) => valueAt(row, "r")),
    }));
    return { ...config, data: { ...config.data, datasets } };
  }

  const isSize = (v) => isFiniteNumber(v) && v > 0;

  /**
   * The size each bubble tells, and its drawn radius, read once from each row. Where every point has its own `_rRaw` (a tool that draws a
   * typed value rescaled into pixels keeps the typed one there) the size is `_rRaw`; where none has, it is `r`. Null, so the chart is not
   * described, when a point has no size or radius that is a finite number above 0, when only some points have `_rRaw`, or when the radii
   * do not follow the `_rRaw` sizes (a larger size drawn smaller, or equal sizes drawn differently).
   * @param {Object[]} datasets - Readings whose `series.rows` are the data rows
   * @returns {Array<Array<{size: (number|null), r: *}>>|null} One list per dataset, one entry per row
   */
  function readSizes(datasets) {
    const read = datasets.map((ds) =>
      ds.series.rows.map((row, index) => {
        const has = isPlainRow(row) && Object.prototype.hasOwnProperty.call(row, "_rRaw");
        const point = ds.series.points[index];
        return { has, raw: has ? row._rRaw : undefined, r: valueAt(row, "r"), drawn: !!point && isPoint(point) };
      }),
    );
    const points = read.flat().filter((one) => one.drawn);
    const typed = points.filter((one) => one.has).length;
    // Where only some points have `_rRaw`, the others have no size here, so the next line refuses them.
    const sizeOf = (one) => (typed > 0 ? one.raw : one.r);
    if (!points.every((one) => isSize(sizeOf(one)) && isSize(one.r))) return null;
    if (typed > 0) {
      const bySize = [...points].sort((a, b) => a.raw - b.raw || a.r - b.r);
      const follows = bySize.every((one, i) => i === 0 || (one.raw === bySize[i - 1].raw ? one.r === bySize[i - 1].r : one.r >= bySize[i - 1].r));
      if (!follows) return null;
    }
    // A row that is not a point is in the table with its size, where it gives one.
    return read.map((rows) => rows.map((one) => ({ size: isSize(sizeOf(one)) ? sizeOf(one) : null, r: one.r })));
  }

  /**
   * The config read once into a plain reading: everything the words use, and the values the rules judge. `parsing` and `showLine` are read
   * through the shared readOption, from every place Chart.js takes them (the dataset, its own `datasets.scatter`, `options.datasets.scatter`,
   * `options`). Whether each series' points and line are drawn is asked of the config by the rules, through the same reader.
   * @param {Object} config - A Chart.js config that has passed the shared checks
   * @returns {Object} The reading
   */
  function readChart(config) {
    const { readScales, dataList, readOption } = readCore();
    const options = config.options || {};

    const list = config.data.datasets;
    const datasets = [];
    for (let index = 0; index < list.length; index += 1) {
      const ds = list[index];
      const series = readSeries(dataList(ds) ?? []);
      let drawsLine = false;
      let showLineUnread = false;
      try {
        drawsLine = drawsLineAt(config, index);
      } catch (problem) {
        if (problem !== CANNOT_READ) throw problem;
        showLineUnread = true;
      }
      // String(-0) is "0", and Chart.js draws 0 and -0 at one spot. A line through points that all share one spot has no length.
      // Chart.js breaks the line at a row with no point unless `spanGaps` is set, so then only neighbouring points are joined.
      const spanning = !!readOption(config, index, "spanGaps").value;
      const spotOf = (p) => (isPoint(p) ? `${String(p.x)}|${String(p.y)}` : null);
      const spots = series.points.map(spotOf);
      const drawn = spots.filter((spot) => spot !== null);
      const hasLength = spanning ? new Set(drawn).size > 1 : spots.some((spot, i) => spot !== null && spots[i + 1] !== undefined && spots[i + 1] !== null && spots[i + 1] !== spot);
      const first = spots.findIndex((spot) => spot !== null);
      const broken = !spanning && first >= 0 && spots.slice(first, spots.length - [...spots].reverse().findIndex((spot) => spot !== null)).includes(null);
      datasets.push({
        type: ds.type,
        scatterLine: isScatterLine(config, index, drawsLine),
        parsingSet: readOption(config, index, "parsing").found,
        hidden: ds.hidden,
        label: ds.label,
        xAxisID: ds.xAxisID,
        yAxisID: ds.yAxisID,
        series,
        showLineUnread,
        joined: drawsLine && hasLength,
        broken: drawsLine && hasLength && broken,
      });
    }

    const scales = {};
    for (const [id, scale] of Object.entries(readScales(options))) scales[id] = readScale(scale);

    const bubble = config.type === TYPE_BUBBLE;

    return {
      bubble,
      sizes: bubble ? readSizes(datasets) : null,
      scale: valueAt(options, "scale"),
      scales,
      datasets,
    };
  }

  const isFiniteNumber = (v) => typeof v === "number" && Number.isFinite(v);
  const isMissing = (v) => v === null || v === undefined;
  /** A row with both numbers, so Chart.js draws a point for it. */
  const isPoint = (p) => !isMissing(p.x) && !isMissing(p.y);

  // ---------------------------------------------------------------------
  // Reading the axes and the line
  // ---------------------------------------------------------------------

  /**
   * The axis title the picture draws where a reader can see it, or null, from the shared reading (readAxisTitle): Chart.js draws a scale
   * title only when the scale is drawn and the title's `display` is truthy (its default is false), and a title under the text or opacity
   * floor counts as not shown. The words then say the axis has no title, which is what a reader sees.
   * @param {Object|undefined} scale - The scale's reading
   * @returns {*} The title text as written, or null when none is drawn
   */
  function drawnAxisTitle(scale) {
    if (!scale) return null;
    const text = scale.title.text;
    return text === undefined || text === null ? null : text;
  }

  /** The scale's author bound, or undefined when none is set. */
  const boundOf = (scale, key) => (scale ? scale[key] : undefined);

  // ---------------------------------------------------------------------
  // Rules
  // ---------------------------------------------------------------------

  /**
   * The rules that only a scatter chart meets. This runs after the checks every family shares (chartjs.js classify),
   * so a config that gets here has a one-line title, at least one series, no series with `hidden: true`, and data that
   * is a list. The rules run in a fixed order, so a config an earlier rule refuses keeps that reason.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @param {Object} REASONS - the front door's frozen reasons
   * @param {Object[]} [notes] - receives one note for each series the picture shows less of than the words say (the front door turns them into warnings)
   * @returns {string|null} The refusal reason, or null when the family has no objection
   */
  function classify(model, config, REASONS, notes = []) {
    const drawn = asDrawn(config);
    const chart = readChart(drawn);
    READINGS.set(config, chart);
    return rules(chart, REASONS, drawn, notes);
  }

  function rules(chart, REASONS, config, notes) {
    const { datasets, scales } = chart;

    // A series with no points has nothing to state.
    if (datasets.some((ds) => ds.series.rows.length === 0)) return REASONS.NO_DATA;
    // A dataset of another type (a line, a bubble) is drawn its own way.
    // A line series that Chart.js draws as a scatter series with a line is read as one.
    // A bubble chart is described only when every series is a bubble series.
    if (chart.bubble && datasets.some((ds) => ds.type !== undefined && ds.type !== TYPE_BUBBLE)) return REASONS.UNSUPPORTED_TYPE_BUBBLE;
    if (!chart.bubble && datasets.some((ds) => ds.type !== undefined && ds.type !== TYPE_SCATTER && !ds.scatterLine)) return REASONS.UNSUPPORTED_SERIES_TYPE;
    // `parsing` changes which keys hold x and y, so the points read here would not be the ones drawn. Read through the shared readOption,
    // at every place Chart.js takes it (measured: the per-type one swapped x and y; the dataset's own datasets.scatter counts too).
    if (datasets.some((ds) => ds.parsingSet)) return REASONS.INVALID_CONFIG;

    for (const { series } of datasets) {
      // A row that is missing, or null, is not drawn.
      if (series.nullRow) return REASONS.NULL_VALUES;
      // Plain numbers have no x and are not drawn (measured), and mixed shapes are read the wrong way.
      if (series.shape === ROW_SHAPES.OTHER) return REASONS.INVALID_CONFIG;
      // Chart.js skips a point whose x or y is missing or null (measured): that is a gap, which the words say.
      // Chart.js reads a numeric string as its number; the words say only numbers they were given as numbers.
      if (series.points.some((p) => [p.x, p.y].some((v) => !isMissing(v) && !isFiniteNumber(v)))) return REASONS.NON_NUMERIC_VALUES;
    }
    // No row has both numbers, so there is no point to describe.
    if (datasets.every((ds) => ds.series.points.every((p) => !isPoint(p)))) return REASONS.NO_DATA;

    // Chart.js stacks scatter points on a stacked axis (measured), so the drawn y is not the value given.
    if (Object.keys(scales).some((id) => scales[id].stacked)) return REASONS.STACKED;
    // A scale other than x and y draws a second axis, and Chart.js then moved every dataset onto it (measured).
    if (Object.keys(scales).some((id) => !AXIS_IDS.includes(id))) return REASONS.MULTIPLE_VALUE_AXES;
    if (datasets.some((ds) => (ds.xAxisID !== undefined && ds.xAxisID !== "x") || (ds.yAxisID !== undefined && ds.yAxisID !== "y"))) {
      return REASONS.MULTIPLE_VALUE_AXES;
    }
    // `options.scale` fills in what a scale leaves unset, and moved the x-axis start (measured).
    if (chart.scale !== undefined) return REASONS.INVALID_CONFIG;

    for (const id of AXIS_IDS) {
      const scale = scales[id];
      const type = scale ? scale.type : undefined;
      if (TIME_SCALES.includes(type)) return REASONS.TIME_SCALE;
      // A category axis put every point at its start (measured); any other type is not one the words describe.
      if (type !== undefined && type !== SCALE_LINEAR && type !== SCALE_LOGARITHMIC) return REASONS.INVALID_CONFIG;
      if (scale && scale.axis !== undefined && scale.axis !== id) return REASONS.INVALID_CONFIG;

      const title = drawnAxisTitle(scale);
      if (Array.isArray(title) || (typeof title === "string" && /[\r\n]/.test(title))) return REASONS.MULTI_LINE_TITLE;
      if (title !== null && typeof title !== "string") return REASONS.INVALID_CONFIG;

      const values = datasets.flatMap((ds) => ds.series.points.filter(isPoint).map((p) => p[id]));
      // A logarithmic axis does not draw zero or a negative value (measured).
      if (type === SCALE_LOGARITHMIC && values.some((v) => v <= 0)) return REASONS.INVALID_CONFIG;

      // A point outside an author's bound is clipped out of the picture (measured). A bound that is set and is not a
      // number cannot be checked here, so it is refused too.
      for (const key of ["min", "max"]) {
        const bound = boundOf(scale, key);
        if (bound === undefined || bound === null) continue;
        if (!isFiniteNumber(bound)) return REASONS.INVALID_CONFIG;
        if (values.some((v) => (key === "min" ? v < bound : v > bound))) return REASONS.INVALID_CONFIG;
      }
    }

    // A series name is drawn in the legend as text; one that is not text is not a name the words can quote.
    if (datasets.some((ds) => ds.label !== undefined && ds.label !== null && typeof ds.label !== "string")) return REASONS.INVALID_CONFIG;

    // ---- More rules, after every rule above.

    // Chart.js hides a dataset whose `hidden` is truthy, not only `true` (measured: 1 and "yes" hide it; 0 and "" do not).
    if (datasets.some((ds) => ds.hidden)) return REASONS.HIDDEN_SERIES;

    for (const id of AXIS_IDS) {
      const scale = scales[id];
      // Bounds that meet or cross leave no room: a min equal to the max drew no point (measured).
      const [min, max] = [boundOf(scale, "min"), boundOf(scale, "max")];
      if (isFiniteNumber(min) && isFiniteNumber(max) && min >= max) return REASONS.INVALID_CONFIG;
      // A title over the text limit, or one whose size or colour the shared reader cannot read, is refused.
      if (scale && scale.title.refused) return REASONS.INVALID_CONFIG;
    }

    // A bubble chart whose sizes cannot all be told is not described.
    if (chart.bubble && chart.sizes === null) return REASONS.UNSUPPORTED_TYPE_BUBBLE;

    for (let index = 0; index < datasets.length; index += 1) {
      const ds = datasets[index];
      if (ds.showLineUnread) return REASONS.INVALID_CONFIG;
      // Every point the words count is drawn as a mark a reader can see. A series with none, or with only some, is still described,
      // with a note for the warning; a value the config cannot answer for (a function, a colour the reader cannot
      // read) is described with no note.
      try {
        const count = ds.series.points.filter(isPoint).length;
        const hidden = ds.series.points.filter((p, point) => isPoint(p) && !pointIsDrawn(config, index, point)).length;
        // A series whose joined line or filled area shows is in the picture, whether or not its points are (a line of best fit has none).
        if (hidden > 0 && !shownByLineOrArea(config, index, ds)) notes.push(hidden === count ? { kind: "series-not-seen", series: index } : { kind: "marks-not-seen", series: index, mark: "point" });
      } catch (problem) {
        if (problem !== CANNOT_READ) throw problem;
      }
      // A line the words say joins the points that does not show, or has an area filled for it, is still described, with a note
      // for the warning; a line the config cannot answer for is described with no note. An area that shows is told
      // whether or not the line does, and then in place of the missing line.
      if (ds.joined) {
        const area = fillShows(config, index, ds.series.points.filter(isPoint).length);
        try {
          const unseen = lineState(config, index) === LINE_STATE.NOT_SEEN;
          if (area) notes.push({ kind: "line-filled", series: index, ...(unseen ? { line: false } : {}) });
          else if (unseen) notes.push({ kind: "line-not-seen", series: index });
        } catch (problem) {
          if (problem !== CANNOT_READ) throw problem;
        }
      }
    }
    // A series whose every point sits at the very value of a point drawn after it, wholly inside that point's fill and border at COVER_OPACITY
    // or more is told as not seen. Points apart from each other depend on the
    // canvas, and are left to the drawn call. A series the config cannot answer for is described with no note.
    const told = new Set(notes.filter((note) => note.kind !== "marks-not-seen").map((note) => note.series));
    for (const index of pointsUnderOthers(config, datasets)) if (!told.has(index)) notes.push(cartesianCore().coveredNote(index));
    cartesianCore().dropPartsOfHidden(notes);
    notes.push(...seriesInOneColour(config, datasets, new Set(notes.filter((note) => note.kind === "series-not-seen").map((note) => note.series))));
    return null;
  }

  /**
   * The scatter series drawn in the same colour: each compared by the line and the points it draws. A series the picture is not known to show,
   * or whose line or colours cannot be read, is left out.
   * @returns {Object[]} `same-colour` notes, each with the group's series indexes in `members`
   */
  function seriesInOneColour(config, datasets, skip) {
    const { drawnColoursOf, groupsInOneColour } = readCore();
    const members = datasets.map((ds, index) => {
      // A series with no point draws nothing to be alike.
      if (skip.has(index) || !ds.series.points.some(isPoint)) return null;
      try {
        const lineShows = ds.joined && lineState(config, index) !== LINE_STATE.NOT_SEEN;
        const colours = drawnColoursOf(config, index, { lineShows, count: ds.series.points.length });
        return colours === null ? null : { index, kind: "scatter", colours };
      } catch (problem) {
        if (problem !== CANNOT_READ) throw problem;
        return null;
      }
    });
    return groupsInOneColour(members).map((group) => ({ kind: "same-colour", series: group[0], members: group }));
  }

  // A mark at or above this opacity hides what lies under it; several add up.
  const COVER_OPACITY = 0.8;
  // A cover under this opacity is see-through enough for what lies under it to show, however many of them there are.
  const WEAK_COVER = 0.5;
  // A filled style that is not a circle (a square, a triangle) is counted as covering only the circle it surely holds, half its radius.
  const OTHER_STYLE_SHARE = 0.5;

  /**
   * One point as it covers what lies under it: for a distance from its centre, the alpha it paints there (its fill inside its radius, its
   * border across a band its width wide on the radius). A stroked style paints its border along lines through the centre, so only a disc of
   * half the border width (no wider than the radius) is surely covered; a `dash` reaches one way and covers nothing surely.
   * @throws {Object} CANNOT_READ for a value from a function, or a colour that cannot be read
   */
  function pointCover(config, datasetIndex, index) {
    const { isPlainNumber, lineIsBelowFloor } = readCore();
    const option = (name) => optionOf(config, datasetIndex, name, "point", index, POINT_DEFAULTS[name]);
    const radius = option("radius");
    const style = optionOf(config, datasetIndex, "pointStyle", "point", index, undefined);
    if (!isPlainNumber(radius) || radius <= 0 || style === false) return () => 0;
    const width = option("borderWidth");
    const border = isPlainNumber(width) && !lineIsBelowFloor(width) ? alphaOf(option("borderColor")) : 0;
    const half = isPlainNumber(width) ? width / 2 : 0;
    if (STROKED_STYLES.includes(style)) {
      const reach = style === "dash" ? 0 : Math.min(half, radius);
      return (d) => (d <= reach ? border : 0);
    }
    const fill = alphaOf(option("backgroundColor"));
    const circle = style === undefined || style === null || style === "circle";
    const r = circle ? radius : radius * OTHER_STYLE_SHARE;
    return (d) => {
      // A border wider than twice the radius strokes from |r - half| outwards, not from the centre (measured in Chromium 148).
      const inBorder = circle && d >= Math.abs(r - half) && d <= r + half ? border : 0;
      const inFill = d <= r ? fill : 0;
      return 1 - (1 - inBorder) * (1 - inFill);
    };
  }

  /**
   * Does any series lie wholly under points drawn after it at the same values (see rules)? Each point of the series is sampled at its centre,
   * half way out and at its edge (its radius and half its border). A series the config cannot answer for (a value from a function, a colour that
   * cannot be read) is left out: nothing is known about it.
   * @returns {number[]} The indexes of the series found wholly under others' points, in draw order
   */
  function pointsUnderOthers(config, datasets) {
    const { isPlainNumber, lineIsBelowFloor } = readCore();
    if (datasets.length < 2) return [];
    const order = (index) => Number(config.data.datasets[index] && config.data.datasets[index].order) || 0;
    const drawOrder = datasets.map((_, index) => index).sort((a, b) => order(a) - order(b) || a - b);
    const key = (p) => `${p.x}|${p.y}`;
    const found = [];
    drawOrder.forEach((behind, position) => {
      const tops = drawOrder.slice(0, position);
      if (tops.length === 0) return;
      try {
        // A series whose joined line is drawn (a width over 0 in a colour at or over the opacity floor) is shown,
        // whatever covers its points: the line runs from dot to dot. A line that cannot be read leaves the series out, as any unread option does.
        if (datasets[behind].series.points.length >= 2 && drawsLineAt(config, behind) && lineState(config, behind) !== LINE_STATE.NOT_SEEN) return;
        // So is one whose filled area shows.
        if (shownByLineOrArea(config, behind, datasets[behind])) return;
        // Every point drawn after this series, by place.
        const byPlace = new Map();
        for (const top of tops) {
          datasets[top].series.points.forEach((p, index) => {
            if (!isPoint(p)) return;
            const list = byPlace.get(key(p)) || [];
            list.push(pointCover(config, top, index));
            byPlace.set(key(p), list);
          });
        }
        const points = datasets[behind].series.points;
        const covered =
          points.some(isPoint) &&
          points.every((p, index) => {
            if (!isPoint(p)) return true;
            const covers = byPlace.get(key(p));
            if (!covers) return false;
            const option = (name) => optionOf(config, behind, name, "point", index, POINT_DEFAULTS[name]);
            const radius = option("radius");
            const width = option("borderWidth");
            const edge = (isPlainNumber(radius) ? radius : 0) + (isPlainNumber(width) && !lineIsBelowFloor(width) ? width / 2 : 0);
            // A cover under half strength never hides a point, alone or joined with others.
            const strength = (cover, d) => (cover(d) >= WEAK_COVER ? cover(d) : 0);
            return [0, edge / 2, edge].every((d) => 1 - covers.reduce((through, cover) => through * (1 - strength(cover, d)), 1) >= COVER_OPACITY);
          });
        if (covered) found.push(behind);
      } catch (problem) {
        if (problem !== CANNOT_READ) throw problem;
      }
    });
    return found;
  }

  // ---------------------------------------------------------------------
  // Model -> the points shape
  // ---------------------------------------------------------------------

  /**
   * A classified scatter config, read into the shape buildPointsModel takes. It uses the reading classify made for
   * this config, so the words come from the very values the rules judged; called on its own, it reads the config once.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config, which classify accepted
   * @returns {Object} The points shape (see charts-points.js)
   */
  function toPointsShape(model, config) {
    const chart = READINGS.get(config) || readChart(asDrawn(config));
    READINGS.delete(config);
    const axis = (id) => {
      const scale = chart.scales[id];
      return {
        title: drawnAxisTitle(scale),
        logarithmic: !!scale && scale.type === SCALE_LOGARITHMIC,
        reversed: !!scale && !!scale.reverse,
      };
    };
    return {
      title: model.title,
      xAxis: axis("x"),
      yAxis: axis("y"),
      ...(chart.bubble ? { bubble: true } : {}),
      series: chart.datasets.map((ds, series) => ({
        name: typeof ds.label === "string" ? ds.label : null,
        joined: ds.joined,
        ...(ds.broken ? { broken: true } : {}),
        // A bubble also carries the size it tells and the radius it is drawn with.
        points: chart.sizes ? ds.series.points.map((p, index) => ({ ...p, ...chart.sizes[series][index] })) : ds.series.points,
      })),
    };
  }

  // ---------------------------------------------------------------------
  // Composition
  // ---------------------------------------------------------------------

  /**
   * The points describer's three tiers: buildPointsModel rendered under PROFILES.lines.
   * @param {Object} chart - the points shape
   * @returns {{short: string, shortHTML: string, detailed: string}}
   */
  function composePoints(chart) {
    const model = chartsCore().buildPointsModel(chart);
    const rendered = renderCore().renderHtml(model, renderCore().PROFILES.lines);
    // The plain short is the runs joined into text. It is never escaped, because it is not HTML.
    return {
      short: modelCore().flatten(model.short),
      shortHTML: rendered.shortHTML,
      detailed: rendered.detailed,
    };
  }

  logDebug("Chart.js scatter adapter initialised");

  const api = {
    classify,
    toPointsShape,
    composePoints,
    setLogLevel: function (level) {
      if (typeof level === "number" && level >= 0 && level <= 3) {
        currentLogLevel = level;
        logInfo(`Logging level changed to ${level}`);
      } else {
        logWarn("Invalid log level", level);
      }
    },
  };

  root.ChartDescribeChartJsPoints = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
