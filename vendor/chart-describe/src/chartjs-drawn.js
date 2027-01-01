/**
 * The drawn-chart call for the Chart.js adapter: describeChart(chart).
 *
 * describe(config) reads a config and never sees the picture, so it can only
 * trust the options it knows how to read. describeChart takes a chart that a
 * page has drawn with Chart.js 4.5.1 and checks the words describe(config)
 * would give against what Chart.js laid out at its last update: the resolved
 * options of every element, the values Chart.js parsed, where each element
 * ends up and where its scale puts its value, the scales' real ends, ticks,
 * direction and type, the legend's entries, the title it laid out, and the
 * room the plot has. It then checks the picture (chartjs-drawn-pixels.js): it
 * draws the chart again with one series, segment, legend entry or axis name
 * left out at a time, counts the pixels that move, and puts the canvas back
 * exactly. It writes no sentence of its own: the words come from the same
 * builders describe(config) uses.
 *
 * - Where the drawn chart agrees with the config, the words are describe(config)'s,
 *   to the character.
 * - Where the words name a chart title, an axis title or (bar and line) the
 *   series by their legend, and the drawn chart shows none a reader can see,
 *   the drawn chart wins: the same builders are run without it, as they are for
 *   a chart that never set one.
 * - Any other disagreement refuses the chart with `drawn-differs`. That covers
 *   a config the page changed after the last `chart.update()` (the words would
 *   describe the new config, the canvas still shows the old one), an
 *   animation the page stopped part way (`chart.stop()`), a chart still
 *   animating, a canvas the page painted on or a cross-origin image tainted,
 *   and a series, segment or axis name the picture does not show.
 * - A chart that is not laid out yet (no chart area, no size, not attached to a
 *   page, no elements) is refused with `not-drawn`; anything that is not a
 *   Chart.js chart with `not-a-chart`. A refusal describe(config) gives stands.
 *
 * Page-wide Chart.js defaults are read as the page drew them:
 * a default that hides text leaves it out of the words, and a
 * default that changes what the words state (a reversed or logarithmic axis, a
 * joined line, radar axis names) refuses the chart.
 *
 * It needs a browser: a chart Chart.js has laid out on a canvas. In Node it
 * loads, and refuses what it is given. Node users keep describe(config).
 *
 * It reads ChartDescribeChartJs (chartjs.js), ChartDescribeChartJsRead,
 * ChartDescribeChartJsDrawnPixels (chartjs-drawn-pixels.js),
 * ChartDescribeChartJsDrawnKeys (chartjs-drawn-keys.js: the title and legend
 * checks) and the family files when a function runs, never when the
 * file loads. In Node each one
 * falls back to require. It exports itself as window.ChartDescribeChartJsDrawn,
 * and chartjs.js offers describeChart beside describe.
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
      console.error(`[Chart Describe ChartJs Drawn] ERROR: ${message}`, ...args);
    }
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Chart Describe ChartJs Drawn] WARN: ${message}`, ...args);
    }
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Chart Describe ChartJs Drawn] INFO: ${message}`, ...args);
    }
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Chart Describe ChartJs Drawn] DEBUG: ${message}`, ...args);
    }
  }

  // ---------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------

  /** The reasons only this call gives. Every other refusal is one of describe(config)'s REASONS. */
  const DRAWN_REASONS = Object.freeze({
    NOT_A_CHART: "not-a-chart", // the input is not a Chart.js chart
    NOT_DRAWN: "not-drawn", // the chart is not laid out yet: no chart area, no size, not attached, or no elements
    DRAWN_DIFFERS: "drawn-differs", // the drawn chart shows something the words would get wrong
    ALREADY_CHECKING: "already-checking", // another call is redrawing this chart now (a page that calls from a draw hook)
  });

  // describe(config)'s reason (chartjs.js REASONS.BUILDER_ERROR) for a library file the page did not load; not one of DRAWN_REASONS, which
  // are the reasons only this call gives.
  const LIBRARY_FILE_MISSING = "builder-error";

  /** The Chart.js release this call was proven on. Another may lay a chart out differently: test/drawn/run-drawn.mjs checks this one only. */
  const PROVEN_CHART_JS = "4.5.1";

  /**
   * Readings this call takes that Chart.js 4.5.1 does not publish in dist/types/index.d.ts, or publishes only as an underscored or dollar
   * member. Each could change in a later release without notice, so this is the one place to re-check them.
   * - legend.legendHitBoxes: each legend entry's box (declared only in dist/plugins/plugin.legend.d.ts).
   * - chart.titleBlock: the title Chart.js laid out at its last update, with the options it drew (the config may have changed since).
   * - scale._pointLabels: the radar axis names Chart.js laid out, after any name callback (the config's labels may have changed since).
   * - element.$animations, Animation._to, ._start, ._duration, ._loop: an animation still running, and when it ends (dist/core and
   *   dist/types/animation.d.ts; `_to` is declared there, read-only).
   * - LineElement.segments[].style: the style Chart.js resolved for each piece of a line from its `segment` option.
   * - BarElement.inflateAmount: the amount Chart.js resolved at its last update and keeps on each bar (BarProps declares `base`, `horizontal`,
   *   `width` and `height`).
   * - DatasetController.options: the resolved options of a dataset's controller (`showLine`, `clip`); the class declares no `options`.
   * - Scale.drawBackground, Scale.drawBorder: shadowed on a scale instance for one redraw so a series can be drawn alone (chartjs-drawn-pixels.js
   *   withDatasetsAlone). `drawTitle`, `drawLabels`, `drawGrid` and `chart.boxes` are published (dist/types/index.d.ts).
   * - meta.$filler: what Chart.js's Filler plugin resolved at the last update for a series' fill. Read to know whether a series is filled, and
   *   set to null for one redraw so a series' line and points can be drawn alone without its fill (chartjs-drawn-pixels.js). The Filler
   *   plugin draws no fill for a series whose meta.$filler it does not find (chart.js 4.5.1, `beforeDatasetDraw`).
   * `chart._layers` is not read: the pixel check needs no model of what covers what.
   * The pixel check reads only published members besides the ones above: `meta.visible` (dist/types/index.d.ts:448) and `meta.data` (a
   * pie's arcs are left out by taking one out of `meta.data` for one redraw), `chart.draw()`, `scale.getPointLabelPosition`,
   * `legend.legendItems` and the 2D context.
   * - meta._clip: the margins Chart.js clips each series to beyond the chart area, resolved at its last update (a number each side, or `false`
   *   where it does not clip that side). The pixel check reads a series over the chart area grown by these,
   *   because Chart.js draws a dot on an auto scale's edge whole across the axis line.
   * One other reading (scale._pointLabelItems) is not used: scale.getPointLabelPosition gives the same answers and is published.
   */
  const UNPUBLISHED_READINGS = Object.freeze([
    "legend.legendHitBoxes",
    "chart.titleBlock",
    "scale._pointLabels",
    "element.$animations",
    "Animation._to",
    "Animation._start",
    "Animation._duration",
    "Animation._loop",
    "LineElement.segments[].style",
    "BarElement.inflateAmount",
    "DatasetController.options",
    "Scale.drawBackground",
    "Scale.drawBorder",
    "meta.$filler",
    "meta._clip",
  ]);

  // The charts this call is redrawing now, so a call made from inside a redraw (a plugin's draw hook calling describeChart) is refused rather
  // than recursing. A WeakSet, so nothing is written to the page's chart.
  const checking = new WeakSet();

  // How close two pixel readings must be to count as one place. Half a pixel: closer than that, a canvas draws them on one pixel.
  const SAME_PIXEL = 0.5;
  // The least a doughnut's hole, and the coloured ring left once the border is drawn, may be in pixels and still read as a ring
  // (closed at 1.49 px, open at 2.98 px; the line between them is a judgement).
  const MIN_RING_PIXELS = 2;
  // The least a plot (each way), a pie's radius or a radar's radius may be in pixels
  // (a pie of radius 1.5 px and a radar of 2 px were described in full).
  const MIN_DRAWN_PIXELS = 10;
  // The least a pie or doughnut segment may be along its rim, less its border and spacing, in pixels
  // (values of 1000, 1, 1 drew no blue or yellow pixel).
  const MIN_RIM_PIXELS = 1;
  // The least shown scale a canvas is read at (a canvas shown at no height or width is read at this, not at 0).
  const SHOWN_SCALE_LEAST = 0.001;
  // The most shared spots a scatter's words list; over that, and over half the points sharing, the words give one sentence.
  const MAX_LISTED_SPOTS = 5;
  // How far a bar may be painted from where its value is, in pixels (minBarLength and inflateAmount). Chart.js's own
  // inflateAmount "auto" is a third of a pixel.
  const BAR_END_PIXELS = 1;
  // The largest clip edge a canvas still draws with: chartjs-read.js MAX_CLIP_PIXELS, shared with describe(config).
  const maxClip = () => readCore().MAX_CLIP_PIXELS;
  // The least a doughnut's hole may be once a border drawn over its edge has taken half its width. The measured line
  // (closed at 1.49 px, open at 2.98 px) was taken with Chart.js's own 2 px border, so 0.49 and 1.98 px less half of it: 1 px sits between.
  const MIN_HOLE_PAST_BORDER = 1;
  // How far apart two angles may be, in degrees, and still count as one bearing (radar axes). A judgement: charts
  // whose first axis sat 0.02, 0.1 and 0.28 degrees off the top are sound, and the
  // charts that are wrong are tens of degrees off (for example 346.71 degrees).
  const SAME_BEARING_DEGREES = 1;
  // How far a later radar axis may be from its even place, as a share of one step (see checkRadar).
  const STEP_SHARE = 0.1;
  const FULL_TURN_DEGREES = 360;
  const EPSILON = 1e-6;
  // Points across a pie segment's sweep and radius at which its share still on the canvas is sampled (checkActive).
  const BOX_SAMPLES = 9;
  // Chart.js's own inflateAmount "auto" (BarController, 4.5.1): a third of a pixel each side.
  const AUTO_INFLATE = 0.33;
  // The least area a pie or doughnut segment may have as Chart.js paths it, once spacing and border are taken, in square pixels
  // (5% wedges spaced 20 on a 50 px pie were 1.1 px wide at the rim and drew no pixel of their colour). Measured on the 128 segments of 132 that pass the rim test
  // (pies and doughnuts, 24 to 56 px, spaced and not, a strict colour test, each segment its own colour): every segment of 3.66 or less
  // drew no pixel of its colour, every one of 3.73 or more drew at least one. The line is set between them.
  const MIN_SEGMENT_AREA = 3.7;
  // How far a name's drawn box may be from the size its present font gives, in pixels, before it is taken as drawn at another size.
  const NAME_SIZE_PIXELS = 1;

  const POINT_PROPS = Object.freeze(["x", "y"]);
  const BAR_PROPS = Object.freeze(["x", "y", "base", "width", "height"]);
  const ARC_PROPS = Object.freeze(["x", "y", "startAngle", "endAngle", "innerRadius", "outerRadius", "circumference"]);
  // A polar area chart's arc has no `circumference`.
  const POLAR_ARC_PROPS = Object.freeze(ARC_PROPS.filter((name) => name !== "circumference"));
  // Point styles Chart.js draws as lines only: with no border they draw nothing, whatever their fill.
  const STROKED_STYLES = Object.freeze(["cross", "crossRot", "dash", "line", "star"]);
  // The element options whose drawn value must equal what Chart.js resolves for them once no animation runs (checkStopped).
  const SETTLED_OPTIONS = Object.freeze(["backgroundColor", "borderColor", "borderWidth", "radius"]);

  // ---------------------------------------------------------------------
  // The files this one uses, resolved AT CALL TIME and never cached
  // ---------------------------------------------------------------------

  function load(globalName, file) {
    if (root[globalName]) return root[globalName];
    if (typeof require === "function") return require(file);
    throw new Error(`${globalName} is not loaded`);
  }
  const frontCore = () => load("ChartDescribeChartJs", "./chartjs.js");
  const readCore = () => load("ChartDescribeChartJsRead", "./chartjs-read.js");
  const proportionCore = () => load("ChartDescribeChartJsProportion", "./chartjs-proportion.js");
  const radialCore = () => load("ChartDescribeChartJsRadial", "./chartjs-radial.js");
  const pointsCore = () => load("ChartDescribeChartJsPoints", "./chartjs-points.js");
  const pixelsCore = () => load("ChartDescribeChartJsDrawnPixels", "./chartjs-drawn-pixels.js");
  const keysCore = () => load("ChartDescribeChartJsDrawnKeys", "./chartjs-drawn-keys.js");

  // The title and legend checks and the text and colour readers they share (chartjs-drawn-keys.js), at the size the page shows the
  // canvas for the call under way (shownScale).
  const textShows = (chart, font, colour) => keysCore().textShows(chart, shownScale, font, colour);
  const fontSizeOf = (chart, font) => keysCore().fontSizeOf(chart, font);
  const lineHeightOf = (chart, font) => keysCore().lineHeightOf(chart, font);
  const onCanvas = (chart, box) => keysCore().onCanvas(chart, box);
  // Under TITLE_CHECK_LEAST_RATIO the drawn title check does not run on the ratio's account: a title's size is read as the page
  // shows it, not in the few canvas pixels the ratio gives it (`shownScale` holds the ratio, so dividing it out leaves what the page shows).
  const titleScale = (chart) => {
    const ratio = chart.currentDevicePixelRatio;
    return ratio > 0 && ratio < keysCore().TITLE_CHECK_LEAST_RATIO ? shownScale / ratio : shownScale;
  };
  const drawnTitle = (chart) => keysCore().drawnTitle(chart, titleScale(chart));
  const drawnAxisTitle = (chart, id) => keysCore().drawnAxisTitle(chart, titleScale(chart), id);
  const legendShowsNames = (chart) => keysCore().legendShowsNames(chart, shownScale);
  const legendEntriesTold = (chart) => keysCore().legendEntriesTold(chart, shownScale);

  // ---------------------------------------------------------------------
  // Small readers of the live chart
  // ---------------------------------------------------------------------

  const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
  const refuse = (reason) => ({ supported: false, reason });
  const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value) && !ArrayBuffer.isView(value);
  const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  // ---------------------------------------------------------------------
  // The size the page shows
  // ---------------------------------------------------------------------

  // How many shown pixels one layout pixel is, for the call under way: the smaller of the width the page shows the canvas at over the width
  // Chart.js laid it out at and the height shown over the height laid out (a canvas squeezed one way only is
  // read at the squeezed size), times the device pixel ratio where that is under 1 (a canvas drawn at half its pixels
  // and stretched shows half the detail). Set once per call by explainChart. A canvas the page hides (no shown size) is left at 1: the README
  // says so.
  let shownScale = 1;

  /** The shown pixels per layout pixel for this chart (see shownScale). One getBoundingClientRect() a call. */
  function pixelScale(chart) {
    const ratio = isFiniteNumber(chart.currentDevicePixelRatio) && chart.currentDevicePixelRatio > 0 ? Math.min(1, chart.currentDevicePixelRatio) : 1;
    let shown = 1;
    const canvas = chart.canvas;
    if (canvas && typeof canvas.getBoundingClientRect === "function" && chart.width > 0 && chart.height > 0) {
      const box = canvas.getBoundingClientRect();
      // A canvas the page shows nothing of at all (display: none) is left at 1. One shown on one side only is read at that squeeze, and a side
      // shown at no size at all is read at the least scale rather than at 0, so no size test divides by nothing.
      const reads = box && isFiniteNumber(box.width) && isFiniteNumber(box.height) && (box.width > 0 || box.height > 0);
      if (reads) shown = Math.max(Math.min(box.width / chart.width, box.height / chart.height), SHOWN_SCALE_LEAST);
    }
    return ratio * shown;
  }

  /** A size of `n` shown pixels, in layout pixels: every pixel floor and size test of this call reads what the page shows. */
  const shownPixels = (n) => n / shownScale;
  // Say "hidden" only where it surely is: a line, a border or a bar's thickness is absent only at a width of 0 or less; one under a
  // pixel is drawn, thin. A LENGTH (a dash, the line drawn between two points) keeps the floor of one shown pixel.
  const lineBelowFloor = (width) => width <= 0;
  const lengthBelowFloor = (length) => length < shownPixels(readCore().FLOORS.LINE_WIDTH);
  const pointBelowFloor = (radius) => radius < shownPixels(readCore().FLOORS.POINT_RADIUS);
  const smallAndFaint = (radius, fill, border) => readCore().smallPointIsFaint(radius * shownScale, fill, border);

  /** An element's values at the END of any animation it is in (getProps with `final`), or its values now when it has none. */
  function endOf(element, names) {
    return typeof element.getProps === "function" ? element.getProps(names, true) : element;
  }

  /**
   * The options Chart.js resolves for one element of a dataset (its `index`), or for the dataset's own line element (`index` undefined):
   * controller.getStyle(index, active), published in 4.5.1. An element's own `options` object is animated in place while Chart.js's default
   * animation runs (its radius and colours start from nothing), so it is not read: getStyle gives the options the element is heading to,
   * resolved with Chart.js's own context, a function's answer included (measured: straight after the constructor every scatter
   * point read as unseen through the element's own options). `active` gives the options of an element the page keeps highlighted.
   */
  function optionsOf(meta, index, active = false) {
    const key = `${index === undefined ? "line" : index}|${active ? 1 : 0}`;
    let seen = styleCache.get(meta);
    if (!seen) styleCache.set(meta, (seen = new Map()));
    if (seen.has(key)) return seen.get(key);
    const controller = meta.controller;
    const options = (controller && typeof controller.getStyle === "function" && controller.getStyle(index, active)) || {};
    seen.set(key, options);
    return options;
  }

  // The options read during one call, by meta, so a chart of many points is not resolved again for each check. Emptied by explainChart.
  let styleCache = new WeakMap();

  /** A colour's opacity through the shared reader, or null when it cannot be read (a gradient, a pattern, a spelling it does not read). */
  const alphaOf = (colour) => {
    const read = readCore().readColourAlpha(colour);
    return read !== null ? read : canvasAlphaOf(colour);
  };

  /** A spelling the shared reader cannot read (oklch(), color-mix(), currentColor) that a canvas does: the opacity of one painted pixel of it. */
  function canvasAlphaOf(colour) {
    if (colourKey(colour) === null) return null;
    colourProbe.clearRect(0, 0, 1, 1);
    colourProbe.fillStyle = colour;
    colourProbe.fillRect(0, 0, 1, 1);
    return colourProbe.getImageData(0, 0, 1, 1).data[3] / 255;
  }

  /** A string neither the shared reader nor a canvas reads: the canvas keeps whatever colour it had, so the mark may well be drawn. */
  const isUnread = (colour) => typeof colour === "string" && typeof document !== "undefined" && readCore().readColourAlpha(colour) === null && colourKey(colour) === null;

  /** A gradient, a pattern or an unread string: a canvas paints something, and no opacity can be read from it. */
  const isPaint = (colour) => isUnread(colour) || (colour !== null && typeof colour === "object" && (typeof colour.addColorStop === "function" || typeof colour.setTransform === "function"));

  /**
   * The opacity to ask "is this drawn?" with. A gradient, a pattern or an unread string counts as drawn, so no series is called hidden for
   * having one: the pixel check looks at what it paints.
   */
  const drawnAlphaOf = (colour) => (isPaint(colour) ? 1 : alphaOf(colour));

  // A 2D context used only to read a colour string as a canvas reads it, so one colour in two spellings ("red", "#f00", "rgb(255,0,0)") is
  // one colour. canvasAlphaOf also paints one pixel on it to read an opacity; it is never in the page, and no chart is drawn on it.
  let colourProbe = null;
  /** The colour a canvas draws for this string, as one canonical string, or null when a canvas does not read it. */
  function colourKey(colour) {
    if (typeof colour !== "string" || typeof document === "undefined") return null;
    colourProbe = colourProbe || document.createElement("canvas").getContext("2d");
    if (!colourProbe) return null;
    // A string a canvas cannot read leaves fillStyle as it was; two different starting values tell that apart from a real reading.
    const read = (start) => {
      colourProbe.fillStyle = start;
      colourProbe.fillStyle = colour;
      return colourProbe.fillStyle;
    };
    const first = read("#000001");
    return first === read("#000002") ? first : null;
  }
  /** Two colours a canvas draws the same. */
  const sameColour = (a, b) => {
    const key = colourKey(a);
    return key !== null && key === colourKey(b);
  };

  /** The widest side of a border width that may be a number or an object of sides. Null when it cannot be read. */
  function borderWidthOf(width) {
    if (isFiniteNumber(width)) return width;
    if (width !== null && typeof width === "object") {
      const sides = Object.values(width).filter(isFiniteNumber);
      return sides.length > 0 ? Math.max(...sides) : 0;
    }
    return width === undefined || width === null ? 0 : null;
  }

  // ---------------------------------------------------------------------
  // A dash pattern, as a canvas uses it
  // ---------------------------------------------------------------------

  /**
   * The dash pattern a canvas strokes with, or null for a solid line (chartjs-read.js readDashPattern): a list with a value that is not a
   * finite number of 0 or more is ignored, an odd-length list is repeated, a pattern adding to 0 is solid, and a round or square cap draws
   * each dash a line width longer (a dotted line `[0, 8]` with round caps draws 1,094 pixels).
   */
  function dashPattern(dash, cap, width) {
    const capWidth = (cap === "round" || cap === "square") && isFiniteNumber(width) ? width : 0;
    return readCore().readDashPattern(dash, capWidth);
  }

  /** Does a dash pattern draw enough to be seen: its longest dash a shown pixel, 1 pixel in every 20 drawn? */
  function dashSeen(pattern) {
    if (pattern === null) return true;
    return pattern.some((v, i) => i % 2 === 0 && !lengthBelowFloor(v)) && readCore().dashShare(pattern) >= readCore().DASH_SHARE.SEEN;
  }

  /** How much of [0, t) the pattern draws, from its start, for any t (the pattern repeats both ways). */
  function drawnUpTo(pattern, t) {
    const period = pattern.reduce((sum, v) => sum + v, 0);
    const onPerPeriod = pattern.reduce((sum, v, i) => sum + (i % 2 === 0 ? v : 0), 0);
    const turns = Math.floor(t / period);
    let rest = t - turns * period;
    let drawn = turns * onPerPeriod;
    for (let i = 0; i < pattern.length && rest > 0; i += 1) {
      const step = Math.min(rest, pattern[i]);
      if (i % 2 === 0) drawn += step;
      rest -= step;
    }
    return drawn;
  }

  /** How much of the stretch from `a` to `b` along a stroke (in pixels from its start) the pattern draws, with the canvas's dash offset. */
  function drawnBetween(pattern, offset, a, b) {
    if (!(b > a)) return 0;
    if (pattern === null) return b - a;
    return drawnUpTo(pattern, b + offset) - drawnUpTo(pattern, a + offset);
  }

  /**
   * Is a border drawn where a reader can see it: at least the line floor wide (in shown pixels), in a colour at or above the opacity floor, a
   * dash that draws a shown pixel and at least 1 pixel in every 20 of its length (so not [0.001, 100000]
   * or [1, 100000])?
   */
  function borderShows(options) {
    const { markIsBelowFloor } = readCore();
    const width = borderWidthOf(options.borderWidth);
    if (width === null || lineBelowFloor(width)) return false;
    const alpha = drawnAlphaOf(options.borderColor);
    if (alpha === null || markIsBelowFloor(alpha)) return false;
    return dashSeen(dashPattern(options.borderDash, options.borderCapStyle, width));
  }

  /** The visible datasets' metas, with their indexes. */
  function visibleMetas(chart) {
    return chart.config.data.datasets.map((_, index) => ({ index, meta: chart.getDatasetMeta(index) })).filter(({ index }) => chart.isDatasetVisible(index));
  }

  /**
   * Is every bar of this series under one shown pixel long because of its value? The bar as drawn is that short, and the value's own place on
   * the value scale is within one shown pixel of the scale's base, so a value the scale cuts off does not count. A series with no value at all
   * is not one.
   */
  function drawsOnlyNoLengthBars(chart, datasetIndex, claims) {
    const meta = chart.getDatasetMeta(datasetIndex);
    if (meta.type !== "bar") return false;
    const horizontal = claims.model.orientation === "horizontal";
    const scale = meta.vScale;
    if (!scale) return false;
    const base = scale.getPixelForValue(scale.getBaseValue());
    const short = (length) => Math.abs(length) < shownPixels(1);
    let values = 0;
    const all = meta.data.every((element, item) => {
      const parsed = meta.controller.getParsed(item);
      const value = parsed && parsed[scale.axis];
      if (!isFiniteNumber(value)) return true;
      values += 1;
      const end = endOf(element, BAR_PROPS);
      if (!short((horizontal ? end.x : end.y) - end.base)) return false;
      // A floating bar has no length where its two numbers are equal, wherever they lie.
      const series = claims.model.series[datasetIndex];
      return series.low ? series.low[item] === series.values[item] : short(scale.getPixelForValue(value) - base);
    });
    return all && values > 0;
  }

  /**
   * The series, and the pie or doughnut segments, whose every drawn colour is under the text opacity floor: the pixel check counts their
   * faint pixels. A colour that cannot be read is not counted as pale. A segment is judged by its fill.
   */
  function paleMarks(chart) {
    const { opacityIsBelowFloor } = readCore();
    const faint = (colours) => colours.length > 0 && colours.every((colour) => {
      const alpha = alphaOf(colour);
      return alpha !== null && opacityIsBelowFloor(alpha);
    });
    const pale = { series: new Set(), items: new Set(), paints: new Set() };
    for (const { index, meta } of visibleMetas(chart)) {
      if (meta.type === "pie" || meta.type === "doughnut" || meta.type === "polarArea") {
        meta.data.forEach((element, item) => {
          if (element.options && faint([element.options.backgroundColor])) pale.items.add(item);
        });
        continue;
      }
      const colours = [];
      for (const element of meta.data) {
        const options = element.options;
        if (!options) continue;
        if (meta.type === "bar") {
          colours.push(options.backgroundColor);
          if (options.borderWidth) colours.push(options.borderColor);
        } else if (options.radius > 0) {
          colours.push(options.backgroundColor);
          if (options.borderWidth > 0) colours.push(options.borderColor);
        }
      }
      const line = meta.dataset && meta.dataset.options;
      if (meta.type !== "bar" && line) {
        const shows = meta.controller.options && meta.controller.options.showLine;
        if (shows && line.borderWidth > 0) colours.push(line.borderColor);
        if (line.fill !== false && line.fill !== undefined && line.fill !== null) colours.push(line.backgroundColor);
      }
      if (faint(colours)) pale.series.add(index);
      else if (colours.some(isPaint)) pale.paints.add(index);
    }
    return pale;
  }

  // ---------------------------------------------------------------------
  // Is this a chart, and is it laid out?
  // ---------------------------------------------------------------------

  /** True for an object shaped like a Chart.js chart: a config with data, and the methods this call reads. */
  function isChart(chart) {
    if (chart === null || typeof chart !== "object") return false;
    const config = chart.config;
    if (config === null || typeof config !== "object" || config.data === null || typeof config.data !== "object") return false;
    return typeof chart.getDatasetMeta === "function" && typeof chart.isDatasetVisible === "function";
  }

  /**
   * Why the chart is not laid out yet, or null when it is. Measured: a chart in a hidden container or on a canvas of size
   * 0 reads as 0 by 0; a chart on a canvas that is not in the page has `attached` false and no chart area; a constructor that threw leaves a
   * chart with no chart area and no element positions.
   */
  function notDrawnBecause(chart) {
    if (chart.attached === false) return "the chart is not attached to a page";
    const area = chart.chartArea;
    if (!area || !isFiniteNumber(area.left) || !isFiniteNumber(area.right)) return "the chart has no chart area yet";
    if (!(chart.width > 0) || !(chart.height > 0)) return "the chart has no size";
    for (const { index, meta } of visibleMetas(chart)) {
      const values = chart.config.data.datasets[index].data;
      const count = values && typeof values.length === "number" ? values.length : 0;
      if (count > 0 && (!meta || !Array.isArray(meta.data) || meta.data.length === 0)) return `dataset ${index} has no elements yet`;
    }
    return null;
  }

  /**
   * One merged scale with Chart.js's own defaults taken out: every leaf identical to the value at the same path in one of `sources` (a
   * function by identity, a list of plain values by its items) is dropped, and an object left with nothing in it goes too. What remains is
   * what the author wrote, or a value the author wrote over a default. `axis` and `id`, which Chart.js writes itself, are dropped at the top.
   */
  function withoutDefaults(value, sources, top) {
    const out = {};
    for (const key of Object.keys(value)) {
      if (top && (key === "axis" || key === "id")) continue;
      const own = value[key];
      const theirs = sources.map((source) => (isPlainObject(source) ? source[key] : undefined)).filter((v) => v !== undefined);
      if (isPlainObject(own) && typeof own !== "function") {
        const inner = withoutDefaults(own, theirs, false);
        if (Object.keys(inner).length > 0) out[key] = inner;
        continue;
      }
      if (theirs.some((v) => v === own || sameList(v, own))) continue;
      out[key] = own;
    }
    return out;
  }

  /**
   * The author's scales, as near as the chart still holds them. Chart.js 4.5.1 replaces `options.scales` in the author's own config with
   * merged objects (its mergeScaleConfig): the author's scale, then the chart type's and each dataset type's scale overrides for that axis
   * (`Chart.overrides`), then `Chart.defaults.scales[type]` and `Chart.defaults.scale`. Read off the live chart's constructor (both are
   * published statics), and taken out again, so describe(config) reads what the author wrote: a default such as the radar's own
   * pointLabels callback would otherwise read as one the author set (measured: every plain radar chart was refused). An author's value
   * equal to a page-wide default goes with it; what that default draws is then checked against the words (checkScaleWords).
   */
  function authorScales(chart, scales) {
    const Chart = chart.constructor;
    if (!isPlainObject(scales) || !Chart || !Chart.defaults || !Chart.overrides) return scales;
    const types = new Set([chart.config.type, ...chart.config.data.datasets.map((d) => d && d.type).filter(Boolean)]);
    const indexAxis = chart.options && chart.options.indexAxis === "y" ? "y" : "x";
    const out = {};
    for (const [id, scale] of Object.entries(scales)) {
      if (!isPlainObject(scale)) {
        out[id] = scale;
        continue;
      }
      const overrides = [...types].flatMap((type) => {
        const scalesFor = (Chart.overrides[type] && Chart.overrides[type].scales) || {};
        return [scalesFor[scale.axis], scalesFor[scale.axis === indexAxis ? "_index_" : "_value_"]];
      });
      const sources = [...overrides, Chart.defaults.scales ? Chart.defaults.scales[scale.type] : undefined, Chart.defaults.scale].filter(Boolean);
      out[id] = withoutDefaults(scale, sources, true);
      // `beginAtZero: false` is also Chart.js's general default, but where a chart type starts its axis at 0 it is the author's and moves the axis.
      if (scale.beginAtZero === false && overrides.some((set) => set && set.beginAtZero === true)) out[id] = { ...out[id], beginAtZero: false };
      // The same for `offset: false` where a chart type pads its axis: without it a window reads as padded and is not.
      if (scale.offset === false && overrides.some((set) => set && set.offset === true)) out[id] = { ...out[id], offset: false };
    }
    return out;
  }

  /**
   * The chart's data with every dataset's own `hidden` taken out. describe(config) refuses a series the config starts
   * switched off (`hidden-series`), but this call sees the chart: Chart.js says whether each series shows (`isDatasetVisible`), and
   * checkElementsPlaced warns of each one that is off. A dataset is copied only where it has its own `hidden`, with its getters kept as getters,
   * so nothing else about the data is read or changed.
   */
  function dataWithoutHidden(data) {
    const hasHidden = (dataset) => isPlainObject(dataset) && Object.prototype.hasOwnProperty.call(dataset, "hidden");
    if (!isPlainObject(data) || !Array.isArray(data.datasets) || !data.datasets.some(hasHidden)) return data;
    const datasets = data.datasets.map((dataset) => {
      if (!hasHidden(dataset)) return dataset;
      const copy = Object.defineProperties({}, Object.getOwnPropertyDescriptors(dataset));
      delete copy.hidden;
      return copy;
    });
    return { ...data, datasets };
  }

  /** The config as the chart holds it, in the shape describe(config) reads, with Chart.js's own scale defaults taken out and no dataset's `hidden`. */
  function configOf(chart) {
    const held = chart.config;
    const options = isPlainObject(held.options) ? { ...held.options, scales: authorScales(chart, held.options.scales) } : held.options;
    return { type: held.type, data: dataWithoutHidden(held.data), options, plugins: held.plugins };
  }

  /** A title text given by a function is replaced by the text Chart.js drew. */
  function withDrawnTitle(chart, config) {
    const title = config.options && config.options.plugins && config.options.plugins.title;
    const text = chart.titleBlock && chart.titleBlock.options && chart.titleBlock.options.text;
    if (!title || typeof title.text !== "function" || typeof text !== "string") return config;
    return { ...config, options: { ...config.options, plugins: { ...config.options.plugins, title: { ...title, text } } } };
  }

  /** True where the config names its legend entries with a function of its own (a page-wide default is not in the config). */
  function hasLegendLabelFunction(options) {
    const legend = isPlainObject(options) && isPlainObject(options.plugins) ? options.plugins.legend : undefined;
    return isPlainObject(legend) && isPlainObject(legend.labels) && typeof legend.labels.generateLabels === "function";
  }

  /** The id of the category axis every visible series is plotted along: the one axis whose drawn names checkCategoryNames compares. Else null. */
  function comparedCategoryAxis(chart) {
    const metas = visibleMetas(chart);
    const scale = metas.length > 0 ? metas[0].meta.iScale : undefined;
    return scale && scale.type === "category" && metas.every(({ meta }) => meta.iScale === scale) ? scale.id : null;
  }

  /** Two legend entry values that draw alike: the very same value, or two lists of the very same items (a line's dashes). */
  const sameEntryValue = (a, b) => Object.is(a, b) || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

  /**
   * True where the legend is not drawn, or each drawn entry is, in everything but its text, the entry Chart.js's own function gives now for
   * the same series or segment, with no series listed twice. The checks read an entry's colours, key and state as that function sets them: an entry with no text colour,
   * say, is drawn in whatever colour was set last and read as not shown. The text is left to checkLegendEntries, as is an entry that stands
   * for nothing Chart.js's own function lists.
   */
  function legendEntriesAsChartsOwn(chart) {
    if (!hasLegendLabelFunction(chart.config.options)) return true;
    const legend = chart.legend;
    if (!legend || !legend.options || !legend.options.display) return true;
    try {
      const Chart = chart.constructor;
      const byType = Chart.overrides && Chart.overrides[chart.config.type];
      const generate = (byType && byType.plugins && byType.plugins.legend && byType.plugins.legend.labels && byType.plugins.legend.labels.generateLabels) || Chart.defaults.plugins.legend.labels.generateLabels;
      const own = generate(chart);
      const id = own.some((entry) => Number.isInteger(entry.index)) ? "index" : "datasetIndex";
      const items = legend.legendItems || [];
      const entered = new Set(items.map((item) => item[id]));
      // A series listed twice shows two keys that look alike. The function stays, unless a named series is left out as well, which
      // checkLegendEntries tells.
      if (entered.size < items.length && !own.some((entry) => !entered.has(entry[id]) && !entry.hidden && entry.text)) return false;
      return items.every((item) => {
        const twin = own.find((entry) => entry[id] === item[id]);
        if (!twin) return true;
        const keys = new Set([...Object.keys(twin), ...Object.keys(item)]);
        keys.delete("text");
        return [...keys].every((key) => sameEntryValue(item[key], twin[key]));
      });
    } catch (err) {
      logDebug("Chart.js's own legend entries could not be read", err);
      return false;
    }
  }

  /**
   * A copy of configOf's answer for the words describeChart reads, without the two label functions whose work the drawn chart shows: the
   * legend's (checkLegendEntries compares the entries drawn) and the tick function on the compared category axis (checkCategoryNames compares
   * the names drawn). describe(config) has no drawing to compare, and still refuses both. A tick function on any other index axis stays, and
   * so does a legend function whose entries are not drawn as Chart.js's own are.
   */
  function withoutLabelFunctions(config, axisId, liftLegend) {
    if (!isPlainObject(config.options)) return config;
    const options = { ...config.options };
    if (liftLegend && hasLegendLabelFunction(options)) {
      const { legend } = options.plugins;
      const { generateLabels, ...labels } = legend.labels;
      options.plugins = { ...options.plugins, legend: { ...legend, labels } };
    }
    const scale = axisId !== null && isPlainObject(options.scales) ? options.scales[axisId] : undefined;
    if (isPlainObject(scale) && isPlainObject(scale.ticks) && typeof scale.ticks.callback === "function") {
      const { callback, ...ticks } = scale.ticks;
      options.scales = { ...options.scales, [axisId]: { ...scale, ticks } };
    }
    return { ...config, options };
  }

  // ---------------------------------------------------------------------
  // What the words would say, read from the same config by the same files
  // ---------------------------------------------------------------------

  /**
   * The facts the words state that a drawing can contradict, read by the same files describe(config) uses. Everything here comes from the
   * config; the live chart is not read.
   */
  function claimsOf(config) {
    const front = frontCore();
    const model = front.toModel(config);
    // A bubble chart is checked as the scatter chart of its points is.
    const points = config.type === "scatter" || config.type === "bubble";
    const claims = { model, family: points ? "scatter" : model.family, title: typeof model.title === "string" ? model.title : null };
    if (claims.family === "cartesian") {
      claims.namesSeriesByLegend = readCore().readLegend(config).drawsName;
      claims.domainTitle = model.domainAxis ? model.domainAxis.title : null;
      claims.valueTitle = model.valueAxis ? model.valueAxis.title : null;
      claims.valueMin = model.valueAxis ? model.valueAxis.min : null;
      claims.valueMax = model.valueAxis ? model.valueAxis.max : null;
      claims.seriesNames = model.series.map((series) => series.name);
      claims.categoryNames = model.domainAxis ? model.domainAxis.labels : [];
    } else if (claims.family === "radial") {
      const facts = radialCore().toRadarFacts(model, config);
      claims.legendNamesSeries = facts.legend;
      claims.configForm = facts.configForm;
      claims.axisNames = facts.axes.map((axis) => axis.label);
      claims.seriesNames = model.series.map((series) => series.name);
    } else if (claims.family === "scatter") {
      claims.shape = pointsCore().toPointsShape(model, config);
      claims.seriesNames = claims.shape.series.map((series) => series.name);
    } else if (claims.family === "proportion") {
      claims.polar = config.type === "polarArea";
      const options = claims.polar ? undefined : proportionCore().pieOptionsFor(config);
      claims.ring = !!(options && options.chartWord === "doughnut");
      claims.segmentNames = model.domainAxis ? model.domainAxis.labels : [];
    }
    return claims;
  }

  /** Two rectangles share more than half a pixel each way. */
  const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > SAME_PIXEL && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > SAME_PIXEL;

  // ---------------------------------------------------------------------
  // Marks the drawn chart shows
  // ---------------------------------------------------------------------

  /**
   * Is one point drawn where a reader can see it? A radius at or above the floor, a style that is not false, and a visible fill or border; a
   * stroked style (a cross, a star, a dash, a line) shows by its border alone. A point under 2 px needs a fill or border at least
   * half opaque. An image for a style is drawn as the image.
   */
  function pointShows(meta, item, active = false) {
    const { markIsBelowFloor } = readCore();
    const options = optionsOf(meta, item, active);
    if (!isFiniteNumber(options.radius) || pointBelowFloor(options.radius) || options.pointStyle === false) return false;
    if (options.pointStyle !== null && typeof options.pointStyle === "object") return true;
    const stroked = STROKED_STYLES.includes(options.pointStyle);
    const border = borderShows(options);
    const fill = stroked ? null : drawnAlphaOf(options.backgroundColor);
    if (!((fill !== null && !markIsBelowFloor(fill)) || border)) return false;
    return !smallAndFaint(options.radius, fill, border ? drawnAlphaOf(options.borderColor) : null);
  }

  /**
   * A dataset's line, stretch by stretch, as a reader can see it: along every piece Chart.js strokes (its `segments`, each with the style it
   * resolved from the `segment` option: UNPUBLISHED_READINGS), in a width and colour at or above the floors, through its dash pattern, and
   * outside the visible points at each end (a line between points 2 px apart lies under them). Each stretch gives its length
   * outside its points (`outside`) and how much of that is drawn (`drawn`); a piece whose width, colour or dash cannot be seen draws 0. Null
   * when no line is drawn at all.
   */
  function lineStretches(meta) {
    if (stretchCache.has(meta)) return stretchCache.get(meta);
    const stretches = readLineStretches(meta);
    stretchCache.set(meta, stretches);
    return stretches;
  }
  // The stretches read during one call, by meta. Emptied by explainChart.
  let stretchCache = new WeakMap();

  function readLineStretches(meta) {
    const { markIsBelowFloor } = readCore();
    const line = meta.dataset;
    if (!line || !meta.controller || !meta.controller.options || !meta.controller.options.showLine) return null;
    const base = optionsOf(meta, undefined);
    const points = meta.data.map((element) => endOf(element, POINT_PROPS));
    const count = points.length;
    if (count < 2) return null;
    const seen = meta.data.map((_, item) => pointShows(meta, item));
    const radii = seen.map((shows, item) => (shows ? optionsOf(meta, item).radius : 0));
    const segments = Array.isArray(line.segments) && line.segments.length > 0 ? line.segments : [{ start: 0, end: count - 1, loop: false }];
    const stretches = [];
    for (const segment of segments) {
      const own = segment.style || {};
      const style = (name) => (own[name] !== undefined ? own[name] : base[name]);
      const width = borderWidthOf(style("borderWidth"));
      const alpha = drawnAlphaOf(style("borderColor"));
      const pattern = dashPattern(style("borderDash"), style("borderCapStyle"), width);
      const visible = !(width === null || lineBelowFloor(width) || alpha === null || markIsBelowFloor(alpha)) && dashSeen(pattern);
      const offset = isFiniteNumber(style("borderDashOffset")) ? style("borderDashOffset") : 0;
      const edges = [];
      // With `spanGaps` a segment runs across points Chart.js skips, and its line joins the points on each side of them.
      const joinedPoints = [];
      // A closed line broken by a gap can run past the last point and round to the first, and its end is then before its start.
      const last = segment.end < segment.start ? segment.end + count : segment.end;
      for (let i = segment.start; i <= last; i += 1) if (!meta.data[i % count].skip) joinedPoints.push(i % count);
      for (let i = 1; i < joinedPoints.length; i += 1) edges.push([joinedPoints[i - 1], joinedPoints[i]]);
      if (segment.loop && joinedPoints.length > 1) edges.push([joinedPoints[joinedPoints.length - 1], joinedPoints[0]]);
      let walked = 0;
      for (const [a, b] of edges) {
        const length = distance(points[a], points[b]);
        if (!isFiniteNumber(length)) continue;
        const outside = Math.max(0, length - radii[a] - radii[b]);
        const drawn = visible ? drawnBetween(pattern, offset, walked + radii[a], walked + length - radii[b]) : 0;
        stretches.push({ a, b, outside, drawn, bothSeen: seen[a] && seen[b] });
        walked += length;
      }
    }
    return stretches.length > 0 ? stretches : null;
  }

  /**
   * Is a dataset's line drawn where a reader can see it? At least a shown pixel of it in all; at least 1 pixel in every 20 of its length drawn
   * (lines that drew 1 pixel of 560, or 9 of 4,130, are not seen); and every stretch between two neighbouring points
   * showing a pixel of line outside its points, or all of it where it is shorter, unless both of its points are seen
   * (so a line whose first stretch is clear does not show).
   */
  function lineShows(meta) {
    const stretches = lineStretches(meta);
    if (stretches === null) return false;
    const drawn = stretches.reduce((sum, s) => sum + s.drawn, 0);
    const outside = stretches.reduce((sum, s) => sum + s.outside, 0);
    if (lengthBelowFloor(drawn) || drawn < readCore().DASH_SHARE.SEEN * outside - EPSILON) return false;
    return stretches.every((s) => s.bothSeen || s.drawn >= Math.min(shownPixels(readCore().FLOORS.LINE_WIDTH), s.outside) - EPSILON);
  }

  /**
   * How thick a bar is painted across: its thickness, grown by its inflateAmount on each side (Chart.js 4.5.1; "auto" is a third of a pixel).
   * 250 bars 1.67 px wide with `inflateAmount: -1` drew no bar.
   */
  function paintedThickness(meta, item, horizontal, active = false) {
    const element = meta.data[item];
    const end = endOf(element, BAR_PROPS);
    const thickness = Math.abs(horizontal ? end.height : end.width);
    // Chart.js keeps the amount it resolved at its last update on the bar itself ("auto" becomes a third of a pixel at a ratio of 1, else 0).
    const own = element.inflateAmount;
    const option = optionsOf(meta, item, active).inflateAmount;
    const inflate = isFiniteNumber(own) ? own : isFiniteNumber(option) ? option : option === "auto" ? AUTO_INFLATE : 0;
    return thickness + 2 * inflate;
  }

  /** Is a bar drawn where a reader can see it: at least the line floor thick across, as painted, and a visible fill or a border it draws? */
  function barShows(meta, item, horizontal, active = false) {
    const { markIsBelowFloor } = readCore();
    const thickness = paintedThickness(meta, item, horizontal, active);
    if (!isFiniteNumber(thickness) || lineBelowFloor(thickness)) return false;
    const options = optionsOf(meta, item, active);
    const fill = drawnAlphaOf(options.backgroundColor);
    if (fill !== null && !markIsBelowFloor(fill)) return true;
    // borderSkipped true leaves out every side (Chart.js 4.5.1), so a clear bar with it draws no outline at all.
    return options.borderSkipped !== true && borderShows(options);
  }

  // ---------------------------------------------------------------------
  // The checks: each returns a list of what the drawn chart shows that the words would get wrong
  // ---------------------------------------------------------------------

  /** The plot has room: a chart area at least MIN_DRAWN_PIXELS each way, as shown. A pie's and a radar's own size are their families'. */
  function checkRoom(chart, claims) {
    if (claims.family === "proportion" || claims.family === "radial") return [];
    const area = chart.chartArea;
    const least = shownPixels(MIN_DRAWN_PIXELS);
    return area.right - area.left < least || area.bottom - area.top < least ? [difference(`the plot is under ${MIN_DRAWN_PIXELS} px`, "chart-too-small", {})] : [];
  }

  /** True when the words give no value at this place: a null in the config, or for a scatter chart a row without both numbers. */
  function saidMissing(claims, index, item) {
    if (claims.family === "scatter") {
      const point = claims.shape.series[index] && claims.shape.series[index].points[item];
      return !!point && (point.x === null || point.x === undefined || point.y === null || point.y === undefined);
    }
    const series = claims.model.series[index];
    return !!series && series.values[item] === null;
  }

  /**
   * A place with no value: the words say there is none, and Chart.js parsed none, so there is no mark to be anywhere. A pie or doughnut
   * parses a null as 0 and draws the segment with no sweep. Where only one of the two has no value, the checks go on and report it.
   */
  function isGapItem(claims, meta, index, item) {
    if (!saidMissing(claims, index, item)) return false;
    const parsed = meta.controller.getParsed(item);
    if (claims.family === "proportion") return !isFiniteNumber(parsed) || parsed === 0;
    if (claims.family === "radial") return !isFiniteNumber(parsed && parsed.r);
    if (claims.family === "scatter") return !(parsed && isFiniteNumber(parsed.x) && isFiniteNumber(parsed.y));
    return !isFiniteNumber(parsed && parsed[meta.vScale ? meta.vScale.axis : "y"]);
  }

  /** Every series the words describe is shown, and every element ends at a position Chart.js could draw. */
  function checkElementsPlaced(chart, claims) {
    const { family } = claims;
    const found = [];
    for (const [index, dataset] of chart.config.data.datasets.entries()) {
      if (!chart.isDatasetVisible(index)) {
        found.push(difference(`series ${index} is hidden`, "series-switched-off", { series: index }));
        continue;
      }
      const meta = chart.getDatasetMeta(index);
      const kind = family === "proportion" ? (claims.polar ? POLAR_ARC_PROPS : ARC_PROPS) : meta.type === "bar" ? BAR_PROPS : POINT_PROPS;
      meta.data.forEach((element, item) => {
        if (isGapItem(claims, meta, index, item)) return;
        const end = endOf(element, kind);
        if (!kind.every((name) => isFiniteNumber(end[name]))) found.push(difference(`series ${index} item ${item} has no position`));
      });
      if (meta.data.length !== (dataset.data ? dataset.data.length : 0)) found.push(difference(`series ${index} draws ${meta.data.length} of ${dataset.data.length} items`));
    }
    // An item the page hid (toggleDataVisibility, a legend click): noted for a pie or doughnut segment only. Chart.js ignores the switch on a
    // line or scatter chart, so the picture is unchanged there; a bar category or radar axis switched off is refused by the
    // geometry checks instead.
    const items = Math.max(0, ...chart.config.data.datasets.map((dataset) => (dataset && dataset.data ? dataset.data.length : 0)));
    for (let item = 0; item < items; item += 1) {
      if (family === "proportion" && itemSwitchedOff(chart, item)) found.push(difference(`${family === "proportion" ? "segment" : "item"} ${item} is hidden`, "item-switched-off", { item }));
    }
    return found;
  }

  /**
   * True for a pie or doughnut segment (or item) the page switched off, which `chart.getDataVisibility(item)` reports as off. Chart.js draws it
   * with no sweep, so every check that reads its drawn arc (its sweep, its rim, its area, its being seen when left out) is skipped for it, and
   * the only difference it gives is `item-switched-off`.
   */
  function itemSwitchedOff(chart, item) {
    return typeof chart.getDataVisibility === "function" && !chart.getDataVisibility(item);
  }

  /** True where a polar area chart's values differ and a segment with the largest or smallest of them is switched off. */
  function extremeSwitchedOff(chart) {
    const values = chart.getDatasetMeta(0).data.map((_, item) => chart.getDatasetMeta(0).controller.getParsed(item).r);
    const [largest, smallest] = [Math.max(...values), Math.min(...values)];
    return largest !== smallest && values.some((value, item) => (value === largest || value === smallest) && itemSwitchedOff(chart, item));
  }

  /** The values Chart.js parsed are the values the words state. */
  function checkValues(chart, claims) {
    const found = [];
    const { model } = claims;
    for (const { index, meta } of visibleMetas(chart)) {
      const series = model.series[index];
      if (!series) continue;
      for (let item = 0; item < meta.data.length; item += 1) {
        if (isGapItem(claims, meta, index, item)) continue;
        const parsed = meta.controller.getParsed(item);
        let drawn;
        let stated;
        // A polar area chart's parsed value is held as `r`.
        if (claims.family === "proportion") [drawn, stated] = [claims.polar ? parsed && parsed.r : parsed, series.values[item]];
        else if (claims.family === "radial") [drawn, stated] = [parsed && parsed.r, series.values[item]];
        else if (claims.family === "scatter") {
          const point = claims.shape.series[index].points[item];
          // A bubble's size is told from the config, so it must also be drawn with the radius the config gives.
          const sized = !claims.shape.bubble || optionsOf(meta, item).radius === point.r;
          const same = sized && parsed && Math.fround(parsed.x) === Math.fround(point.x) && Math.fround(parsed.y) === Math.fround(point.y);
          if (!same) found.push(difference(`series ${index} point ${item} is parsed as another value`));
          continue;
        } else {
          const axis = meta.vScale ? meta.vScale.axis : "y";
          // Of a floating bar's two numbers, Chart.js puts the one further from 0 on the value axis (the higher where they are as far).
          const [low, high] = [series.low && series.low[item], series.values[item]];
          [drawn, stated] = [parsed && parsed[axis], series.low && Math.abs(low) > Math.abs(high) ? low : high];
        }
        if (drawn !== stated) found.push(difference(`series ${index} item ${item} is parsed as ${String(drawn)}, not ${String(stated)}`));
      }
    }
    return found;
  }

  /**
   * The chart Chart.js laid out at its last update is the config the words are read from (not
   * a config the page changed and did not `update()`). Compared: the series drawn and their types, the legend's entries, the category names
   * the axis drew, the radar's axis names, and each scale's type and direction. The title is compared in compare().
   */
  function checkChangedAfterDrawing(chart, claims) {
    const found = [];
    const datasets = chart.config.data.datasets;
    const shown = datasets.map((_, index) => index).filter((index) => chart.isDatasetVisible(index));
    const drawn = typeof chart.getSortedVisibleDatasetMetas === "function" ? chart.getSortedVisibleDatasetMetas().map((meta) => meta.index) : shown;
    if (!sameList([...drawn].sort((a, b) => a - b), shown)) found.push(difference(`Chart.js drew series ${drawn.join(", ") || "none"}, and the config holds ${shown.join(", ") || "none"}`));
    for (const index of shown) {
      const type = (datasets[index] && datasets[index].type) || chart.config.type;
      const meta = chart.getDatasetMeta(index);
      // A pie and a doughnut share one controller; any other type drawn as another is a change Chart.js has not drawn.
      const same = meta.type === type || (["pie", "doughnut"].includes(meta.type) && ["pie", "doughnut"].includes(type));
      if (!same) found.push(difference(`series ${index} is drawn as a ${meta.type}, and the config says ${type}`));
    }
    found.push(...checkLegendEntries(chart, claims));
    if (claims.family === "cartesian") found.push(...checkCategoryNames(chart, claims));
    // Each scale's type and direction as Chart.js laid it out, against the config it holds now.
    const held = chart.config.options && isPlainObject(chart.config.options.scales) ? chart.config.options.scales : {};
    for (const [id, scale] of Object.entries(chart.scales || {})) {
      const written = held[id];
      if (!isPlainObject(written) || !scale.options) continue;
      if (written.type !== undefined && written.type !== scale.type) found.push(difference(`the ${id} scale is drawn as ${scale.type}, and the config says ${String(written.type)}`));
      if (!!written.reverse !== !!scale.options.reverse) found.push(difference(`the ${id} scale is drawn ${scale.options.reverse ? "reversed" : "not reversed"}, and the config says otherwise`));
    }
    return found;
  }

  /**
   * The legend's entries say what the words say (catching a generateLabels that renames them, a label
   * changed with no update, and a label that is a list, drawn on two lines). Read only when Chart.js draws the legend. Each entry is
   * matched by the dataset (or, for a pie, the segment) it stands for. Where the config has a legend label function of its own, each named
   * series (segment) that is switched on must have an entry too: the function can leave one out.
   */
  function checkLegendEntries(chart, claims) {
    const legend = chart.legend;
    if (!legend || !legend.options || !legend.options.display) return [];
    const found = [];
    const pie = claims.family === "proportion";
    const names = pie ? claims.segmentNames : claims.seriesNames;
    const items = legend.legendItems || [];
    // A missing entry is read as one with no text, so it is told as a renamed entry is.
    const missing = [];
    if (hasLegendLabelFunction(chart.config.options)) {
      const entered = new Set(items.map((item) => (pie ? item.index : item.datasetIndex)));
      names.forEach((name, at) => {
        if (name === null || name === undefined || name === "" || entered.has(at)) return;
        if (pie ? itemSwitchedOff(chart, at) : !chart.isDatasetVisible(at)) return;
        missing.push(pie ? { index: at, text: "" } : { datasetIndex: at, text: "" });
      });
    }
    for (const item of [...items, ...missing]) {
      const at = pie ? item.index : item.datasetIndex;
      if (!Number.isInteger(at) || at < 0 || at >= names.length) {
        found.push(difference("a legend entry stands for no series the words name"));
        continue;
      }
      const name = names[at];
      const text = item.text;
      const unnamed = name === null || name === undefined;
      // Text as Chart.js draws it: a string, or a number written as its digits. A list is drawn on several lines and never matches.
      const drawnText = typeof text === "string" || typeof text === "number" ? String(text) : null;
      const sameText = unnamed ? text === undefined || text === null || text === "" : drawnText !== null && drawnText === String(name);
      if (!sameText) found.push(difference(`the legend reads ${JSON.stringify(text)} for ${pie ? "segment" : "series"} ${at}, and the words name ${JSON.stringify(name)}`));
    }
    return found;
  }

  /**
   * Bar and line: the category names the axis drew are the names the words use (catching a tick callback on the category
   * axis, a page-wide one included, and a label changed with no update). Read only where Chart.js draws the tick labels: names that are not
   * drawn keep being named. A tick the axis skipped for room is not asked.
   */
  function checkCategoryNames(chart, claims) {
    const metas = visibleMetas(chart);
    const scale = metas.length > 0 ? metas[0].meta.iScale : undefined;
    if (!scale || scale.type !== "category" || !scale.options || scale.options.display === false) return [];
    const found = [];
    // How many categories the axis laid out at its last update, against how many the words name: a name pushed with no update is not drawn
    // Asked whether or not the names are drawn: the slots are.
    // Where the words say the picture shows only some of the names (categoryWindow), the axis lays out exactly those.
    const shown = claims.model && claims.model.categoryWindow;
    const asSaid = shown && scale.min === shown.from && scale.max === shown.to;
    if (!asSaid && isFiniteNumber(scale.min) && isFiniteNumber(scale.max) && scale.max - scale.min + 1 !== claims.categoryNames.length) {
      found.push(difference(`the axis has ${scale.max - scale.min + 1} categories, and the words name ${claims.categoryNames.length}`));
    }
    if (scale.options.ticks && scale.options.ticks.display === false) return found;
    for (const tick of scale.ticks || []) {
      const name = claims.categoryNames[tick.value];
      const label = tick.label;
      const same = !Array.isArray(label) && (typeof label === "string" ? label === name : String(label) === name);
      if (!same) {
        found.push(difference(`category ${tick.value} is drawn as ${JSON.stringify(label)}, and the words name ${JSON.stringify(name)}`));
        break;
      }
    }
    return found;
  }

  /**
   * What the words state about a scale's direction and type, against the scale Chart.js drew (which a page-wide
   * default the words do not know can change). Scatter states each axis reversed and logarithmic; a radar states its
   * scale reversed.
   */
  function checkScaleWords(chart, claims) {
    const found = [];
    if (claims.family === "scatter") {
      for (const id of ["x", "y"]) {
        const scale = chart.scales ? chart.scales[id] : undefined;
        const said = claims.shape[`${id}Axis`];
        if (!scale || !said || !scale.options) continue;
        if (!!scale.options.reverse !== !!said.reversed) found.push(difference(`the ${id}-axis is drawn ${scale.options.reverse ? "reversed" : "not reversed"}, and the words say otherwise`));
        if ((scale.type === "logarithmic") !== !!said.logarithmic) found.push(difference(`the ${id}-axis is drawn as ${scale.type}, and the words say otherwise`));
      }
    }
    // A polar area chart's words say a larger value reaches further, so its scale is never drawn reversed.
    if (claims.family === "radial" || claims.polar) {
      const scale = chart.scales ? chart.scales.r : undefined;
      if (scale && scale.options && !!scale.options.reverse !== !!(claims.configForm && claims.configForm.reverse)) found.push(difference(`the ${claims.polar ? "polar area" : "radar"} scale is drawn ${scale.options.reverse ? "reversed" : "not reversed"}, and the words say otherwise`));
    }
    return found;
  }

  /**
   * An animation the page stopped part way, or one that loops, so never settles. A long animation is not
   * told here: a chart still moving is refused as still animating, whatever the length. A mark that no animation is moving must be where its
   * resolved options and its scale put it: checkPositions reads where, this reads its colours, width and radius.
   */
  function checkAnimations(chart) {
    const found = [];
    for (const { index, meta } of visibleMetas(chart)) {
      const elements = [...meta.data.map((element, item) => ({ element, item })), ...(meta.dataset ? [{ element: meta.dataset, item: undefined }] : [])];
      let stopped = false;
      let loops = false;
      for (const { element, item } of elements) {
        const running = [element.$animations, element.options && element.options.$animations]
          .filter(Boolean)
          .flatMap((animations) => Object.values(animations))
          .filter((animation) => animation && typeof animation.active === "function" && animation.active());
        if (running.some((animation) => animation._loop)) loops = true;
        // The line element is left out here: Chart.js sets its own border width to 0 when `showLine` is off, so it never equals what it
        // resolves (measured). Its points carry the test.
        if (running.length > 0 || element.active || !element.options || item === undefined) continue;
        // Settled: what it is drawn with must be what Chart.js resolves for it. A stopped animation leaves it part way.
        const target = optionsOf(meta, item);
        for (const name of SETTLED_OPTIONS) {
          const [now_, then] = [element.options[name], target[name]];
          if (now_ === undefined || then === undefined || typeof then === "function" || typeof then === "object") continue;
          const differs = isFiniteNumber(then) ? !(Math.abs(now_ - then) <= EPSILON) : typeof then === "string" ? !sameColour(now_, then) && now_ !== then : false;
          if (differs) stopped = true;
        }
      }
      if (stopped) found.push(difference(`series ${index} stopped part way through an animation`));
      if (loops) found.push(difference(`series ${index} is in a looping animation`));
    }
    return found;
  }

  /** The height a stacked bar starts at, or a stacked line's point sits above, from the values the words state; 0 where the words give the chart no stack. */
  function valueBelow(claims, index, item) {
    const piled = claims.model && (claims.model.stackedBars || claims.model.stackedLines);
    if (!piled) return 0;
    return piled.order.slice(0, piled.order.indexOf(index)).reduce((sum, other) => sum + claims.model.series[other].values[item], 0);
  }

  /** The words say each category has one whole bar, so its parts are drawn in one place across the chart. */
  function checkStackedColumns(chart, claims) {
    if (!claims.model || !claims.model.stackedBars) return [];
    const across = claims.model.orientation === "horizontal" ? "y" : "x";
    const first = [];
    for (const { index, meta } of visibleMetas(chart)) {
      for (let item = 0; item < meta.data.length; item += 1) {
        const centre = endOf(meta.data[item], BAR_PROPS)[across];
        if (first[item] === undefined) first[item] = centre;
        else if (!(Math.abs(centre - first[item]) <= SAME_PIXEL)) return [difference(`series ${index} bar ${item} is not drawn on the bar it is said to be stacked on`)];
      }
    }
    return [];
  }

  /** How far, in pixels, the ends of a floating bar are drawn from the places of its lower and higher numbers. */
  function floatingEndsOff(end, scale, series, item) {
    const drawn = [scale.axis === "x" ? end.x : end.y, end.base].sort((a, b) => a - b);
    const said = [series.low[item], series.values[item]].map((value) => scale.getPixelForValue(value)).sort((a, b) => a - b);
    return Math.max(Math.abs(drawn[0] - said[0]), Math.abs(drawn[1] - said[1]));
  }

  /**
   * Every mark is where its scale puts its value (a stopped animation, a minBarLength or an inflated bar moves it).
   * Points along both axes; a bar along its value axis only (Chart.js places it across its category by slot); radar points by their axis.
   */
  function checkPositions(chart, claims) {
    const found = [];
    for (const { index, meta } of visibleMetas(chart)) {
      for (let item = 0; item < meta.data.length; item += 1) {
        const parsed = meta.controller.getParsed(item);
        if (!parsed || isGapItem(claims, meta, index, item)) continue;
        let off = 0;
        if (claims.family === "radial") {
          const scale = chart.scales.r;
          const at = scale.getPointPositionForValue(item, parsed.r);
          off = distance(endOf(meta.data[item], POINT_PROPS), at);
        } else if (meta.type === "bar") {
          const scale = meta.vScale;
          const end = endOf(meta.data[item], BAR_PROPS);
          // A stacked bar ends at its own value on top of the values piled before it, and starts where those end.
          const below = valueBelow(claims, index, item);
          off = Math.abs((scale.axis === "x" ? end.x : end.y) - scale.getPixelForValue(below + parsed[scale.axis]));
          if (below > 0) off = Math.max(off, Math.abs(end.base - scale.getPixelForValue(below)));
          // A floating bar's two ends are where the scale puts its two numbers.
          if (claims.model && claims.model.floatingBars) off = Math.max(off, floatingEndsOff(end, scale, claims.model.series[index], item));
          const inflate = optionsOf(meta, item).inflateAmount;
          if (isFiniteNumber(inflate)) off = Math.max(off, Math.abs(inflate));
          if (off > BAR_END_PIXELS) found.push(difference(`series ${index} bar ${item} is painted ${off.toFixed(2)} px from where its value is`));
          continue;
        } else if (claims.polar) {
          // A segment reaches where the scale puts its value, and neither past the plot nor short of its centre.
          if (itemSwitchedOff(chart, item)) continue;
          const { outerRadius } = endOf(meta.data[item], POLAR_ARC_PROPS);
          const scale = chart.scales.r;
          off = Math.max(Math.abs(outerRadius - scale.getDistanceFromCenterForValue(parsed.r)), outerRadius - scale.drawingArea, -outerRadius);
        } else if (claims.family !== "proportion") {
          const end = endOf(meta.data[item], POINT_PROPS);
          const x = meta.xScale.getPixelForValue(parsed[meta.xScale.axis]);
          // A point of a stacked line is drawn on top of the values piled before it.
          const y = meta.yScale.getPixelForValue(valueBelow(claims, index, item) + parsed[meta.yScale.axis]);
          off = Math.max(Math.abs(end.x - x), Math.abs(end.y - y));
        }
        if (!(off <= SAME_PIXEL)) {
          found.push(difference(`series ${index} item ${item} is drawn ${isFiniteNumber(off) ? off.toFixed(2) : String(off)} px from where its value is`));
          break;
        }
      }
    }
    return found;
  }

  /**
   * Does a line or radar series paint a filled area a reader can see (for example a large blue area with a clear outline)? Its
   * resolved `fill` must be set and its fill colour (the background, or a `fill` object's `above` or `below`) at or above the opacity floor, over two
   * or more elements. A fill the page leaves unreadable shows nothing here.
   */
  function areaShows(meta, opacityOf = alphaOf) {
    const options = optionsOf(meta, undefined);
    if (!options.fill || !meta.data || meta.data.length < 2) return false;
    const colours = [options.backgroundColor];
    if (isPlainObject(options.fill)) for (const side of ["above", "below"]) if (options.fill[side] !== undefined) colours.push(options.fill[side]);
    return colours.some((colour) => {
      const alpha = opacityOf(colour);
      return alpha !== null && !readCore().markIsBelowFloor(alpha);
    });
  }

  /** Every series is drawn with marks a reader can see (bars, a line, points), as the words count them. A pie's arcs are checkArcs's. */
  function checkMarks(chart, claims) {
    const found = [];
    if (claims.family === "proportion") return found;
    const horizontal = claims.model.orientation === "horizontal";
    for (const { index, meta } of visibleMetas(chart)) {
      // The marks that can be hidden: a missing value has none, and a bar of value 0 draws no bar, nor does a floating bar of no length.
      const series = claims.model && claims.model.floatingBars ? claims.model.series[index] : undefined;
      const axis = meta.vScale ? meta.vScale.axis : "r";
      const items = meta.data
        .map((_, item) => item)
        .filter((item) => {
          const parsed = meta.controller.getParsed(item);
          // A scatter row with no x still has a parsed y, so the gap test is asked too.
          const noLength = series ? series.low[item] === series.values[item] : meta.type === "bar" && !!parsed && parsed[axis] === 0;
          return !!parsed && isFiniteNumber(parsed[axis]) && !noLength && !isGapItem(claims, meta, index, item);
        });
      // Some marks hidden and some shown is told as some bars or points (`some`); none shown is told as the series.
      const missing = (shows, some) => {
        const shown = items.filter(shows).length;
        if (shown === items.length) return;
        found.push(shown > 0 ? some() : difference(`series ${index} draws nothing a reader can see`, "series-not-seen", { series: index }));
      };
      const somePoints = () => difference(`series ${index} has a point a reader cannot see`, "marks-not-seen", { series: index, mark: "point" });
      if (meta.type === "bar") {
        missing((item) => barShows(meta, item, horizontal), () => difference(`series ${index} has a bar a reader cannot see`, "marks-not-seen", { series: index, mark: "bar" }));
        continue;
      }
      const line = lineShows(meta);
      if (claims.family === "scatter") {
        const joined = claims.shape.series[index].joined;
        // A filled area that shows is told whether or not the line does, and then in place of the missing line (as describe(config) tells it).
        const area = joined && (chart.options.plugins || {}).filler !== false && areaShows(meta);
        // A series whose joined line or filled area shows has nothing missing to tell, with some or all of its points hidden (a line of best
        // fit has no points by design).
        if (!(joined && (line || area || areaShows(meta, drawnAlphaOf)))) missing((item) => pointShows(meta, item), somePoints);
        // `line: false` only where no line shows, as describe(config) gives it.
        const filled = line ? { series: index } : { series: index, line: false };
        if (area) found.push(difference(`series ${index} has a filled area the words do not describe`, "line-filled", filled));
        else if (joined && !line) found.push(difference(`series ${index} is said to be joined, and no line is seen`, "line-not-seen", { series: index }));
        // A line the words do not mention: a page-wide showLine, or one the page switched off with no update.
        if (!joined && line) found.push(difference(`series ${index} draws a line the words do not mention`));
        continue;
      }
      // The words name the top edge of each area, so a series of stacked areas must paint one.
      if (claims.model.stackedLines && claims.model.stackedLines.marks === "areas" && !areaShows(meta, drawnAlphaOf)) {
        found.push(difference(`series ${index} is said to fill an area, and none is drawn`));
      }
      // A line or a radar series is seen when its line is, or when every one of its points is, or when it paints a filled area.
      if (!line && !areaShows(meta, drawnAlphaOf)) missing((item) => pointShows(meta, item), somePoints);
    }
    return found;
  }

  /**
   * A mark lies where its clip lets it be drawn: a point (line, radar, scatter) with its own size; a bar's centre and its value end, inside
   * the plot too. A clip with an edge that is not a number, or one too large for a canvas, draws nothing.
   */
  function checkClip(chart, claims) {
    const { family } = claims;
    const found = [];
    const area = chart.chartArea;
    for (const { index, meta } of visibleMetas(chart)) {
      const clip = meta.controller && meta.controller.options ? meta.controller.options.clip : undefined;
      if (clip !== null && typeof clip === "object") {
        const edges = ["left", "top", "right", "bottom"].map((side) => clip[side]).filter((edge) => edge !== false);
        if (!edges.every(isFiniteNumber)) found.push(difference(`series ${index} has a clip edge that is not a number`, "series-not-seen", { series: index }));
        else if (!edges.every((edge) => Math.abs(edge) <= maxClip())) found.push(difference(`series ${index} has a clip edge too large for a canvas`, "series-not-seen", { series: index }));
      } else if (typeof clip === "number" && !(Math.abs(clip) <= maxClip())) found.push(difference(`series ${index} has a clip too large for a canvas`, "series-not-seen", { series: index }));
      if (family === "proportion") continue;
      const margin = (side) => {
        if (clip === false) return Infinity;
        if (isFiniteNumber(clip)) return clip;
        if (clip !== null && typeof clip === "object") return clip[side] === false ? Infinity : clip[side];
        return null; // Chart.js's own clip: the chart area, grown by the point's own size
      };
      const bar = meta.type === "bar";
      const horizontal = bar && meta.vScale && meta.vScale.axis === "x";
      meta.data.forEach((element, item) => {
        // A radar or scatter gap has no point to lie anywhere.
        if (family !== "cartesian" && isGapItem(claims, meta, index, item)) return;
        // The words already say the picture leaves this name out, so its mark lying outside the plot is not a second thing to tell.
        const shownOnly = claims.model && claims.model.categoryWindow;
        if (shownOnly && (item < shownOnly.from || item > shownOnly.to)) return;
        const end = endOf(element, bar ? BAR_PROPS : POINT_PROPS);
        const options = optionsOf(meta, item);
        const own = bar ? 0 : (isFiniteNumber(options.radius) ? options.radius : 0) + (isFiniteNumber(options.borderWidth) ? options.borderWidth : 0);
        const grow = (side) => {
          const value = margin(side);
          return value === null ? own : value;
        };
        // The clip rectangle as the canvas takes it: a negative clip larger than the plot turns it inside out, and a canvas still clips to
        // the region between its edges (a clip of -1000 drew all three points).
        const [left, right] = [area.left - grow("left"), area.right + grow("right")].sort((a, b) => a - b);
        const [top, bottom] = [area.top - grow("top"), area.bottom + grow("bottom")].sort((a, b) => a - b);
        const inClip = (x, y) => x >= left - SAME_PIXEL && x <= right + SAME_PIXEL && y >= top - SAME_PIXEL && y <= bottom + SAME_PIXEL;
        if (!bar) {
          if (!inClip(end.x, end.y)) found.push(difference(`series ${index} point ${item} lies outside the plot`, "marks-outside", { series: index }));
          return;
        }
        // A bar's value end, at the middle of its thickness, inside the clip and inside the plot (a value past a set end is cut off, and a
        // clip can cut a bar away). Its base may lie outside, as it does with `beginAtZero: false` or a `min` above zero.
        const inPlot = (x, y) => x >= area.left - SAME_PIXEL && x <= area.right + SAME_PIXEL && y >= area.top - SAME_PIXEL && y <= area.bottom + SAME_PIXEL;
        if (!inClip(end.x, end.y) || !inPlot(end.x, end.y)) found.push(difference(`series ${index} bar ${item} lies outside the plot`, "marks-outside", { series: index }));
      });
    }
    return found;
  }

  /** Scatter: two points the words count as one place are drawn on one pixel, and a series said to be joined has a line with length. */
  function checkScatterSpots(chart, claims) {
    const found = [];
    // One map for every series: the words say where points share a spot across series too.
    const spots = new Map();
    for (const { index, meta } of visibleMetas(chart)) {
      const shape = claims.shape.series[index];
      meta.data.forEach((element, item) => {
        if (isGapItem(claims, meta, index, item)) return;
        const point = shape.points[item];
        const key = `${String(point.x)}|${String(point.y)}`;
        const end = endOf(element, POINT_PROPS);
        const first = spots.get(key);
        if (!first) spots.set(key, end);
        else if (Math.abs(first.x - end.x) >= SAME_PIXEL || Math.abs(first.y - end.y) >= SAME_PIXEL) found.push(difference(`series ${index} draws one value at two places`));
      });
    }
    return found;
  }

  /**
   * The first two names a reader cannot tell apart: written differently, heard alike (letter case, runs of spaces, invisible characters), or
   * one a number and the other its text (1 and "1": the words number only names written the same, and compare a number with its text as
   * different). The same pairs as chartjs-read.js namesHeardAlike for names heard alike, found in one pass so a thousand category names cost
   * a thousand reads, not half a million comparisons.
   * @returns {Array<number>|null} [first, second] indexes, or null
   */
  function firstNamesAlike(names) {
    const { spokenName } = readCore();
    const readable = (name) => typeof name === "string" || typeof name === "number";
    const heardFirst = new Map();
    const textFirst = new Map();
    for (let j = 0; j < names.length; j += 1) {
      const name = names[j];
      const heard = spokenName(name);
      if (heard !== null) {
        const first = heardFirst.get(heard);
        if (first === undefined) heardFirst.set(heard, j);
        else if (String(names[first]) !== String(name)) return [first, j];
      }
      if (!readable(name)) continue;
      const earlier = textFirst.get(String(name));
      if (earlier === undefined) textFirst.set(String(name), j);
      else if (names[earlier] !== name) return [earlier, j];
    }
    return null;
  }

  /**
   * Two names a reader cannot tell apart, on every type: series names, a pie's segment names, a bar or line chart's category names and a
   * radar's axis names (the test is asked of every list of names the words read out, and a number is compared with its text as text).
   */
  function checkNames(chart, claims) {
    const found = [];
    const ask = (names, noun) => {
      const pair = firstNamesAlike(names || []);
      if (pair !== null) found.push(difference(`${noun} ${pair[1]} is named so like ${pair[0]} that a reader cannot tell them apart`));
    };
    ask(claims.family === "proportion" ? claims.segmentNames : claims.seriesNames, claims.family === "proportion" ? "segment" : "series");
    if (claims.family === "cartesian") ask(claims.categoryNames, "category");
    if (claims.family === "radial") ask(claims.axisNames, "axis");
    return found;
  }

  /**
   * Scatter: which points the drawn chart puts within half a pixel of one another. A
   * spot is the points within half a pixel, each way, of its FIRST point, never a chain: points are taken in order, and each one not yet in a
   * spot starts one (chaining made a diagonal of 2,000 points 0.4 px apart one "spot"). One key per point, by series; points with one key are
   * said to share a spot (charts-points.js). Built only by this call; describe(config) keys by value.
   */
  function drawnSpots(chart, claims) {
    const all = [];
    for (const { index, meta } of visibleMetas(chart)) {
      meta.data.forEach((element, item) => {
        // A gap is at no spot.
        if (!isGapItem(claims, meta, index, item)) all.push({ index, item, at: endOf(element, POINT_PROPS) });
      });
    }
    // Points sorted along x, so each spot's first point only looks at the points within half a pixel of it across.
    const order = all.map((_, i) => i).sort((a, b) => all[a].at.x - all[b].at.x || a - b);
    const spotOf = new Array(all.length).fill(-1);
    const byFirst = all.map((_, i) => i);
    for (const first of all.map((_, i) => i)) {
      if (spotOf[first] !== -1) continue;
      spotOf[first] = first;
      const at = all[first].at;
      // The points after this one in the chart's own order, within half a pixel of it each way, that no earlier spot has taken.
      let lo = 0;
      let hi = order.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (all[order[mid]].at.x <= at.x - SAME_PIXEL) lo = mid + 1;
        else hi = mid;
      }
      for (let k = lo; k < order.length && all[order[k]].at.x < at.x + SAME_PIXEL; k += 1) {
        const other = order[k];
        if (other > first && spotOf[other] === -1 && Math.abs(all[other].at.y - at.y) < SAME_PIXEL && Math.abs(all[other].at.x - at.x) < SAME_PIXEL) spotOf[other] = byFirst[first];
      }
    }
    const keys = claims.shape.series.map((series) => series.points.map(() => null));
    all.forEach((point, i) => {
      keys[point.index][point.item] = `spot ${spotOf[i]}`;
    });
    return keys;
  }

  /**
   * What the words are given to say about shared spots (list the spots when five or fewer share, the one
   * sentence only above five and over half the points). The words' own reading keys a spot by value. Where the drawn spots are the
   * same groups of points as the value spots, nothing is passed and the words are describe(config)'s, to the character, list included.
   * Where they are not (two values within half a pixel; one value at two places is refused already), the drawn keys are passed. The
   * sentence "Many points are drawn on top of each other." is said by charts-points.js only above five shared spots, so
   * at five or fewer the list of drawn spots is said and nothing is refused.
   * @returns {{keys: (Array|null), refusal: (string|null)}}
   */
  function spotWords(chart, claims) {
    const keys = drawnSpots(chart, claims);
    const byDrawn = new Map();
    const pairs = new Set();
    const values = new Set();
    let total = 0;
    claims.shape.series.forEach((series, s) => {
      series.points.forEach((point, p) => {
        if (saidMissing(claims, s, p)) return;
        const value = `${point.x === 0 ? 0 : String(point.x)}|${point.y === 0 ? 0 : String(point.y)}`;
        byDrawn.set(keys[s][p], (byDrawn.get(keys[s][p]) || 0) + 1);
        pairs.add(`${keys[s][p]}#${value}`);
        values.add(value);
        total += 1;
      });
    });
    const shared = [...byDrawn.values()].filter((count) => count > 1);
    const inSpots = shared.reduce((sum, count) => sum + count, 0);
    const overHalf = inSpots * 2 > total;
    const sentence = overHalf && shared.length > MAX_LISTED_SPOTS;
    const sameGroups = pairs.size === byDrawn.size && pairs.size === values.size;
    if (sentence) return { keys, refusal: null };
    if (sameGroups) return { keys: null, refusal: null };
    // Five or fewer spots by the picture, grouped differently from the values: the drawn keys are passed and the words list the drawn spots
    // (charts-points.js says the sentence only above five spots, so this does not refuse).
    return { keys, refusal: null };
  }

  /** Bar and line: an axis end the words state is the scale's real end. */
  function checkCartesianEnds(chart, claims) {
    const id = claims.model.orientation === "horizontal" ? "x" : "y";
    const scale = chart.scales ? chart.scales[id] : undefined;
    const found = [];
    if (claims.valueMin !== null && (!scale || scale.min !== claims.valueMin)) found.push(difference(`the ${id}-axis starts at ${scale && scale.min}, not ${claims.valueMin}`));
    if (claims.valueMax !== null && (!scale || scale.max !== claims.valueMax)) found.push(difference(`the ${id}-axis ends at ${scale && scale.max}, not ${claims.valueMax}`));
    return found;
  }

  /**
   * Bar: no two bars of different categories overlap, so each day can be told from the next (a barThickness of 900 makes them overlap). A series
   * under another is the pixel check's (checkSeen), for every type.
   */
  function checkCoveredBars(chart, claims) {
    const horizontal = claims.model.orientation === "horizontal";
    const bars = chart.getSortedVisibleDatasetMetas().filter((meta) => meta.type === "bar");
    const rectOf = (element) => {
      const end = endOf(element, BAR_PROPS);
      if (horizontal) return { low: end.y - end.height / 2, high: end.y + end.height / 2, from: Math.min(end.x, end.base), to: Math.max(end.x, end.base) };
      return { low: end.x - end.width / 2, high: end.x + end.width / 2, from: Math.min(end.y, end.base), to: Math.max(end.y, end.base) };
    };
    const found = [];
    const all = bars.flatMap((meta) => meta.data.map((element, item) => ({ item, rect: rectOf(element) })));
    for (let i = 0; i < all.length; i += 1) {
      for (let j = i + 1; j < all.length; j += 1) {
        const [a, b] = [all[i], all[j]];
        if (a.item === b.item) continue;
        const across = Math.min(a.rect.high, b.rect.high) - Math.max(a.rect.low, b.rect.low);
        const along = Math.min(a.rect.to, b.rect.to) - Math.max(a.rect.from, b.rect.from);
        if (across > SAME_PIXEL && along > 0) {
          found.push(difference(`the bars of categories ${a.item} and ${b.item} overlap`, "bars-overlap", { item: a.item, other: b.item }));
          return found;
        }
      }
    }
    return found;
  }

  /**
   * How long a segment's outer edge is, in pixels, as Chart.js 4.5.1 paths it (ArcElement.draw and its path function, read from chart.umd.js): the radius grows by half the spacing and by the offset's share, and the sweep narrows by the spacing in proportion to the
   * ring's middle radius and by the offset. Measured against the drawn ink: 1% segments with a spacing of 20 at 300 px are drawn (rim 8.5 px),
   * 5% segments of a 14 px doughnut with the same spacing are not (rim 2.6 px, less a 2 px border).
   */
  function drawnRim(end, options) {
    const sweep = Math.abs(end.endAngle - end.startAngle);
    const half = (Number(options.spacing) || 0) / 2;
    const shift = ((Number(options.offset) || 0) / 4) * (1 - Math.sin(Math.min(Math.PI, sweep)));
    const margin = options.borderAlign === "inner" ? 0.33 : 0;
    const outer = Math.max(end.outerRadius + half + shift - margin, 0);
    if (!(outer > 0)) return 0;
    let narrowed = 0;
    if (half) {
      const middle = ((end.innerRadius > 0 ? end.innerRadius - half : 0) + (outer > 0 ? outer - half : 0)) / 2;
      narrowed = (sweep - (middle !== 0 ? (sweep * middle) / (middle + half) : sweep)) / 2;
    }
    const offsetNarrowed = (sweep - Math.max(0.001, sweep * outer - shift / Math.PI) / outer) / 2;
    return outer * Math.max(0, sweep - 2 * offsetNarrowed - 2 * narrowed);
  }

  /**
   * A segment's area as drawn, in square pixels: at each radius from its hole to its rim, the width across it is its sweep at that radius less
   * the spacing (Chart.js paths each edge half the spacing in), less its border; summed in steps of a pixel.
   */
  function drawnArea(end, options, borderLoss) {
    // The sector drawnRim reads from Chart.js's arc path: its outer radius, and its sweep once spacing and offset have narrowed it.
    const rim = drawnRim(end, options);
    const half = (Number(options.spacing) || 0) / 2;
    const shift = ((Number(options.offset) || 0) / 4) * (1 - Math.sin(Math.min(Math.PI, Math.abs(end.endAngle - end.startAngle))));
    const margin = options.borderAlign === "inner" ? 0.33 : 0;
    const outer = Math.max(end.outerRadius + half + shift - margin, 0);
    if (!(outer > 0) || !(rim > 0)) return 0;
    const angle = Math.min(rim / outer, 2 * Math.PI);
    const inner = Math.max(0, end.innerRadius > 0 ? end.innerRadius + half : 0) + borderLoss / 2;
    const top = outer - borderLoss / 2;
    if (!(top > inner)) return 0;
    // Across the sector at a radius: its sweep there less the border on its two straight edges.
    const steps = Math.max(1, Math.ceil(top - inner));
    const step = (top - inner) / steps;
    let area = 0;
    for (let i = 0; i < steps; i += 1) area += Math.max(0, angle * (inner + step * (i + 0.5)) - borderLoss) * step;
    return area;
  }

  /**
   * Pie and doughnut: the ring or disc the words name, every segment seen and told apart, and each arc where the layout puts it. A segment's
   * fill must be seen whatever its border; its radius at least MIN_DRAWN_PIXELS and its rim, less its border
   * and spacing, at least MIN_RIM_PIXELS; an inner border is drawn at twice its width inside the arc;
   * a border shown over the hole takes half its width from it; colours are compared as a canvas draws them.
   */
  function checkArcs(chart, claims) {
    const { markIsBelowFloor } = readCore();
    const found = [];
    for (const { index, meta } of visibleMetas(chart)) {
      const controller = meta.controller;
      // A polar area chart gives every segment that is switched on the same share of the circle. Its hole, its sweep and its size are
      // judged as such below; a short segment is meant to be short, so its rim and area are left to the pixel check.
      const equalTurn = (2 * Math.PI) / meta.data.filter((_, item) => !itemSwitchedOff(chart, item)).length;
      meta.data.forEach((element, item) => {
        // A segment the page switched off is told as that and nothing else (itemSwitchedOff).
        if (itemSwitchedOff(chart, item)) return;
        // A segment with no value draws nothing, and the words say it has none.
        if (isGapItem(claims, meta, index, item)) return;
        const end = endOf(element, claims.polar ? POLAR_ARC_PROPS : ARC_PROPS);
        const options = optionsOf(meta, item);
        // A spacing or offset Chart.js could not use as a number (a list, which a doughnut does not index for spacing) draws no segment
        // Chart.js does arithmetic on it, so a list of one number is that number (measured).
        for (const name of ["spacing", "offset"]) {
          if (options[name] !== undefined && !Number.isFinite(Number(options[name]))) found.push(difference(`segment ${item} has a ${name} that is not a number`, "segment-not-seen", { item }));
        }
        // `circular: false` draws each segment with straight edges, a half or more of the circle as no area at all (as
        // a page-wide default, it left red undrawn). describe(config) refuses the config form; this reads the resolved one.
        if (options.circular === false) found.push(difference(`segment ${item} is drawn with straight edges (circular is false)`, "segments-straight", {}));
        const border = borderWidthOf(options.borderWidth) || 0;
        const inner = options.borderAlign === "inner";
        const shows = borderShows(options) && !isPaint(options.borderColor);
        const ringLoss = inner ? 2 * border : border;
        const holeLoss = shows && !inner ? border / 2 : 0;
        // The ring the words name, in shown pixels: a hole and a coloured band a reader can see.
        if (claims.ring && end.innerRadius < shownPixels(MIN_RING_PIXELS)) found.push(difference(`segment ${item} has a hole under ${MIN_RING_PIXELS} px`, "hole-not-seen", {}));
        else if (claims.ring && end.innerRadius - holeLoss < shownPixels(MIN_HOLE_PAST_BORDER)) found.push(difference(`segment ${item} has a hole its border closes`, "hole-not-seen", {}));
        if (claims.ring && end.outerRadius - end.innerRadius - ringLoss < shownPixels(MIN_RING_PIXELS)) found.push(difference(`segment ${item} has a coloured ring under ${MIN_RING_PIXELS} px`, "ring-thin", {}));
        if (!claims.ring && end.innerRadius >= shownPixels(MIN_RING_PIXELS)) found.push(difference(`segment ${item} is drawn as a ring, and the words name a pie`));
        // A polar area chart is too small to read where its whole plot is, never because one value is small.
        const reach = claims.polar ? chart.scales.r.drawingArea : end.outerRadius;
        if (!(reach >= shownPixels(MIN_DRAWN_PIXELS))) found.push(difference(`segment ${item} has a radius under ${MIN_DRAWN_PIXELS} px`, "chart-too-small", {}));
        // Its length along the rim, as Chart.js paths it (spacing and offset narrow the sweep), less what its border takes.
        const rim = claims.polar ? Infinity : drawnRim(end, options) - ringLoss;
        if (!(rim >= shownPixels(MIN_RIM_PIXELS))) found.push(difference(`segment ${item} is under ${MIN_RIM_PIXELS} px along its rim`, "segment-not-seen", { item }));
        // Its area as drawn: a spaced wedge is widest at its rim and narrows to nothing towards the centre.
        else if (!claims.polar) {
          const area = drawnArea(end, options, ringLoss);
          if (!(area >= shownPixels(1) ** 2 * MIN_SEGMENT_AREA)) found.push(difference(`segment ${item} is drawn on ${area.toFixed(2)} square px, under ${MIN_SEGMENT_AREA}`, "segment-not-seen", { item }));
        }
        // Each arc ends where the layout puts it (an animation with its own end values, or one stopped part way, can leave it elsewhere).
        const holed = claims.polar ? end.innerRadius > SAME_PIXEL : isFiniteNumber(controller.innerRadius) && Math.abs(end.innerRadius - controller.innerRadius) > SAME_PIXEL;
        if (holed) found.push(difference(`segment ${item} ends with another hole`));
        const sweep = claims.polar ? equalTurn : controller.calculateCircumference(controller.getParsed(item));
        if (isFiniteNumber(sweep) && Math.abs(end.endAngle - end.startAngle - sweep) > EPSILON) found.push(difference(`segment ${item} ends with another sweep`));
        // A polar area segment with no length has no colour to see.
        if (claims.polar && !(end.outerRadius > SAME_PIXEL)) return;
        // Its colour: a list inside a list cannot be read; a fill under the floor is an outline at most.
        if (Array.isArray(options.backgroundColor)) {
          found.push(difference(`segment ${item} has a list for a fill`));
          return;
        }
        const fill = alphaOf(options.backgroundColor);
        if (fill === null) found.push(difference(`segment ${item} has a fill that cannot be read`));
        // A polar area segment's coloured outline still shows how far it reaches, so it is not told as not shown.
        else if (markIsBelowFloor(fill) && !(claims.polar && proportionCore().outlineShows(options.borderWidth, options.borderColor))) found.push(difference(`segment ${item} has a fill a reader cannot see`, "segment-not-seen", { item }));
        // The resolved offset, spacing and border width are not held to a fixed limit here (a pie border of 5 is a
        // plain pie). A segment pushed off the canvas, or covered by its own border, is found by the area and rim counts above.
      });
    }
    return found;
  }

  /**
   * Radar: big enough to read; the first axis where the words put it, even steps; the axis names the words use, drawn on the canvas where a
   * reader can see them, apart from each other, the legend and anything painted over them; the stated ends and ring numbers real.
   */
  function checkRadar(chart, claims) {
    const scale = chart.scales ? chart.scales.r : undefined;
    if (!scale) return [difference("the radar has no scale")];
    const found = [];
    if (!(scale.drawingArea >= shownPixels(MIN_DRAWN_PIXELS))) found.push(difference(`the radar is under ${MIN_DRAWN_PIXELS} px in radius`, "chart-too-small", {}));
    const count = claims.model.series[0] ? claims.model.series[0].values.length : 0;
    const bearing = (i) => {
      const at = scale.getPointPosition(i, scale.drawingArea);
      return ((Math.atan2(at.x - scale.xCenter, scale.yCenter - at.y) * 180) / Math.PI + FULL_TURN_DEGREES) % FULL_TURN_DEGREES;
    };
    // The words name the axes "clockwise from the top", in order. The first axis must be at the top, and each later one within a tenth of a
    // step of its place (a judgement, set between a sound start angle of 3.6e16, up to 3.28 degrees off with seven axes,
    // and a false one of 7.2e16, 6.07 degrees off). Two axes on one bearing fail it.
    const first = bearing(0);
    if (claims.configForm.firstAxisAtTop && Math.min(first, FULL_TURN_DEGREES - first) > SAME_BEARING_DEGREES) found.push(difference(`the first axis is at ${first.toFixed(2)} degrees, not at the top`));
    const stepDegrees = FULL_TURN_DEGREES / Math.max(count, 1);
    for (let i = 1; i < count; i += 1) {
      const off = (bearing(i) - first - i * stepDegrees + 2 * FULL_TURN_DEGREES) % FULL_TURN_DEGREES;
      if (Math.min(off, FULL_TURN_DEGREES - off) > stepDegrees * STEP_SHARE) {
        found.push(difference(`axis ${i} is ${Math.min(off, FULL_TURN_DEGREES - off).toFixed(2)} degrees from its place`));
        break;
      }
    }
    found.push(...checkRadarNames(chart, claims, scale, count));
    const { min, max } = claims.configForm;
    if (min !== null && scale.min !== min) found.push(difference(`the scale starts at ${scale.min}, not ${min}`));
    if (max !== null && scale.max !== max) found.push(difference(`the scale ends at ${scale.max}, not ${max}`));
    if (min !== null || max !== null) {
      // A ring's label must state its value: the number it starts with (a unit after it, "0 kg", is allowed), thousands commas aside, to
      // the label's own rounding (Chart.js shows 4.0404... as "4.04": measured).
      for (const tick of scale.ticks || []) {
        const shown = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(String(tick.label).replace(/,/g, "").trim());
        const places = shown && !shown[2] ? (shown[1].split(".")[1] || "").length : 0;
        const roundedAway = shown ? Math.abs(Number(shown[0]) - tick.value) > 0.5 * 10 ** -places + EPSILON : true;
        if (roundedAway) {
          found.push(difference(`a ring is labelled ${String(tick.label)} for the value ${tick.value}`));
          break;
        }
      }
    }
    return found;
  }

  /**
   * The radar's axis names: the ones Chart.js laid out (scale._pointLabels, UNPUBLISHED_READINGS; after any name callback, a page-wide one
   * included) are the words' names; they are drawn in text a reader can see; each is on
   * the canvas, clear of every other name, of the legend, of another name's opaque backdrop and of an opaque angle line
   * drawn over it, and not in its own backdrop's colour.
   */
  function checkRadarNames(chart, claims, scale, count) {
    const found = [];
    const drawn = Array.isArray(scale._pointLabels) ? scale._pointLabels : [];
    const names = claims.axisNames;
    if (drawn.length !== names.length || !drawn.every((label, i) => (typeof label === "string" || typeof label === "number") && String(label) === String(names[i]))) {
      found.push(difference("the axis names drawn are not the names the words use"));
    }
    const options = scale.options || {};
    const labels = options.pointLabels || {};
    if (options.display === false || labels.display === false) return [...found, difference("the axis names are not drawn", "axis-names-not-seen", {})];
    if (!textShows(chart, labels.font, labels.color)) found.push(difference("the axis names cannot be seen", "axis-names-not-seen", {}));
    // Names drawn half a step round from their axes (as by a page-wide centerPointLabels), read from the option and from where each
    // name is: its box's middle on the bearing of its own axis.
    if (labels.centerPointLabels) found.push(difference("the axis names are drawn between the axes"));
    // Names laid out at another size than the font the chart now holds: a size changed with no update (read off the drawn
    // boxes, which Chart.js measures at its last update).
    const lineHeight = lineHeightOf(chart, labels.font);
    if (lineHeight !== null) {
      for (let i = 0; i < count; i += 1) {
        const box = scale.getPointLabelPosition(i);
        const lines = Array.isArray(drawn[i]) ? drawn[i].length : 1;
        if (box && isFiniteNumber(box.top) && isFiniteNumber(box.bottom) && Math.abs(box.bottom - box.top - lineHeight * lines) > NAME_SIZE_PIXELS) {
          found.push(difference(`the name of axis ${i} is drawn at another size than the chart now gives`));
          break;
        }
      }
    }
    if (labels.backdropColor !== undefined && typeof labels.backdropColor === "string" && alphaOf(labels.backdropColor) > 0 && sameColour(labels.color, labels.backdropColor)) found.push(difference("the axis names are drawn in their backdrop's colour", "axis-names-not-seen", {}));
    const boxes = [];
    for (let i = 0; i < count; i += 1) {
      const box = scale.getPointLabelPosition(i);
      const onCanvas = box && box.left >= -SAME_PIXEL && box.top >= -SAME_PIXEL && box.right <= chart.width + SAME_PIXEL && box.bottom <= chart.height + SAME_PIXEL;
      if (!onCanvas) found.push(difference(`the name of axis ${i} is off the canvas`, "axis-name-not-seen", { item: i }));
      boxes.push(box);
    }
    const placed = boxes.filter(Boolean);
    for (let i = 0; i < placed.length; i += 1) {
      for (let j = i + 1; j < placed.length; j += 1) {
        if (overlaps(placed[i], placed[j])) {
          found.push(difference(`the names of axes ${i} and ${j} are drawn over each other`, "axis-names-overlap", { item: i, other: j }));
          i = placed.length;
          break;
        }
      }
    }
    return found;
  }

  // The drawn call does not check describe(config)'s fixed size limits (a line's width, a point's radius, the title's, the
  // subtitle's, the legend's, the layout's, each scale's text, tick count, grid line, border and title). Those limits said "the picture gives so much room to X
  // that it may cover part of the chart" of twelve plain charts. Where a size does cover or cut something, the pixel checks find it:
  // a series, a title, a legend or an axis name the picture does not show, and a mark outside the plot.

  /** An element the page keeps active (a hover it set, `setActiveElements`) is drawn with its hover options, which must still be seen. */
  function checkActive(chart, claims) {
    if (typeof chart.getActiveElements !== "function") return [];
    const { markIsBelowFloor } = readCore();
    const found = [];
    for (const { datasetIndex, index } of chart.getActiveElements() || []) {
      const meta = chart.getDatasetMeta(datasetIndex);
      if (!meta || !chart.isDatasetVisible(datasetIndex)) continue;
      let seen;
      if (claims.family === "proportion") {
        const options = optionsOf(meta, index, true);
        const fill = alphaOf(options.backgroundColor);
        seen = fill !== null && !markIsBelowFloor(fill);
        // Its hover border and offset too: a border wider than the segment leaves no colour,
        // and an offset can push it off the canvas.
        const element = meta.data[index];
        if (seen && element && !claims.polar) { // a short polar area segment is meant to be short
          const end = endOf(element, ARC_PROPS);
          const border = borderWidthOf(options.borderWidth) || 0;
          const loss = options.borderAlign === "inner" ? 2 * border : border;
          const area = drawnArea(end, options, loss);
          if (!(drawnRim(end, options) - loss >= shownPixels(MIN_RIM_PIXELS)) || !(area >= shownPixels(1) ** 2 * MIN_SEGMENT_AREA)) seen = false;
          // The share of the segment still on the canvas once its offset moves it out along its middle, sampled across it.
          const middle = (end.startAngle + end.endAngle) / 2;
          const offset = Number(options.offset) || 0;
          const centre = { x: end.x + Math.cos(middle) * offset, y: end.y + Math.sin(middle) * offset };
          let on = 0;
          let all = 0;
          for (let a = 0; a < BOX_SAMPLES; a += 1) {
            for (let r = 0; r < BOX_SAMPLES; r += 1) {
              const angle = end.startAngle + ((end.endAngle - end.startAngle) * (a + 0.5)) / BOX_SAMPLES;
              const radius = end.innerRadius + ((end.outerRadius - end.innerRadius) * (r + 0.5)) / BOX_SAMPLES;
              const p = { x: centre.x + Math.cos(angle) * radius, y: centre.y + Math.sin(angle) * radius };
              all += 1;
              if (onCanvas(chart, { left: p.x, right: p.x, top: p.y, bottom: p.y })) on += 1;
            }
          }
          if (!((area * on) / all >= shownPixels(1) ** 2 * MIN_SEGMENT_AREA)) seen = false;
        }
      } else if (meta.type === "bar") seen = barShows(meta, index, claims.model.orientation === "horizontal", true);
      else seen = pointShows(meta, index, true) || (claims.family !== "scatter" && lineShows(meta));
      if (!seen) found.push(difference(`series ${datasetIndex} item ${index}, which the page keeps active, cannot be seen`, "marks-not-seen", { series: datasetIndex, item: index, mark: "active" }));
    }
    return found;
  }

  /**
   * The words describe(config) gives, checked against the drawn chart. `differences` are what the drawn chart shows that the words do not match, each with its kind where the picture only shows less (see difference()); `overrides` are what the drawn chart wins.
   * @param {Object} chart - A Chart.js chart that has been laid out
   * @param {Object} config - configOf(chart)
   * @returns {{differences: Object[], overrides: {title: boolean, domainTitle: boolean, valueTitle: boolean, legendNames: boolean, xTitle: boolean, yTitle: boolean}, claims: Object}}
   */
  function compare(chart, config) {
    // The widths as Chart.js resolved them, page-wide defaults included, which the config alone does not hold.
    const wideLines = (claims) => {
      if (claims.family !== "cartesian") return [];
      const lines = visibleMetas(chart).filter(({ meta }) => meta.type === "line" && meta.dataset && meta.controller && meta.controller.options && meta.controller.options.showLine);
      if (lines.length < 2) return [];
      return lines.flatMap(({ index, meta }) => {
        const width = borderWidthOf(optionsOf(meta, undefined).borderWidth);
        return width !== null && readCore().lineCoversPlot(width) ? [difference(`series ${index} has a line wide enough to cover the plot`, "oversized", { series: index, thing: "the line of" })] : [];
      });
    };
    const claims = claimsOf(config);
    const differences = [...checkRoom(chart, claims), ...checkElementsPlaced(chart, claims),...checkValues(chart, claims)];
    differences.push(...checkChangedAfterDrawing(chart, claims), ...checkScaleWords(chart, claims), ...checkAnimations(chart), ...checkPositions(chart, claims));
    differences.push(...checkMarks(chart, claims), ...checkClip(chart, claims), ...checkActive(chart, claims));
    differences.push(...checkNames(chart, claims), ...wideLines(claims));
    if (claims.family === "scatter") differences.push(...checkScatterSpots(chart, claims));
    if (claims.family === "cartesian") differences.push(...checkCartesianEnds(chart, claims), ...checkCoveredBars(chart, claims), ...checkStackedColumns(chart, claims));
    if (claims.family === "proportion") differences.push(...checkArcs(chart, claims));
    if (claims.family === "radial") {
      differences.push(...checkRadar(chart, claims));
      if (claims.legendNamesSeries && !legendShowsNames(chart)) differences.push(difference("the words say a legend names the series, and none is seen", "legend-not-seen", {}));
      // The radar's words cannot leave "A legend names the series." out, so a legend that gives no key to tell its entries apart refuses.
      else if (claims.legendNamesSeries && !legendEntriesTold(chart)) differences.push(difference("the words say a legend names the series, and its entries cannot be told apart", "legend-keys-alike", {}));
      // The radar's words say "There is no legend." for a legend turned off; one still drawn (turned off with no update) contradicts them.
      if (!claims.legendNamesSeries && chart.legend && chart.legend.options && chart.legend.options.display) differences.push(difference("the words say there is no legend, and one is drawn"));
    }

    // The title Chart.js drew. Another text than the words' is a change it has not drawn; none a reader
    // can see keeps the title in the words and gives a title-not-seen warning.
    const overrides = { title: false, domainTitle: false, valueTitle: false, legendNames: false, xTitle: false, yTitle: false };
    const title = drawnTitle(chart);
    if (claims.title !== null) {
      // A title drawn on several lines is compared joined, as the words join it.
      if (title.text !== undefined && String(frontCore().oneLineTitle(title.text)) !== claims.title) differences.push(difference("the title drawn is not the title the words name"));
      else if (!title.shown) differences.push(difference("the title the words name is drawn where it cannot be read", "title-not-seen", { title: "chart" }));
    }
    // An axis title: another text than the words' refuses; none seen is kept and warned of. A scatter's words say an axis with none "has no title", so
    // a title drawn there refuses too.
    const axisTitle = (id, said, key, laidOff = false) => {
      const drawnAxis = drawnAxisTitle(chart, id);
      if (said === null || said === undefined) {
        if (claims.family === "scatter" && drawnAxis.shown) differences.push(difference(`the ${id}-axis title drawn is not in the words`));
        return;
      }
      if (drawnAxis.text !== undefined && String(drawnAxis.text) !== String(said)) differences.push(difference(`the ${id}-axis title drawn is not the title the words name`));
      else if (!drawnAxis.shown || laidOff) differences.push(difference(`the ${id}-axis title the words name is drawn where it cannot be read`, "title-not-seen", { title: id }));
    };
    if (claims.family === "cartesian") {
      const [domainId, valueId] = claims.model.orientation === "horizontal" ? ["y", "x"] : ["x", "y"];
      axisTitle(domainId, claims.domainTitle, "domainTitle");
      axisTitle(valueId, claims.valueTitle, "valueTitle");
      // Two value axes: the words quote each side's title, so each is checked as a single value axis's is.
      const axes = claims.model.twoValueAxes;
      if (axes) {
        const laidOff = frontCore().sidesWithTitleLaidOff(claims.model, config);
        for (const [key, side] of Object.entries(SIDE_TITLE_KEYS)) axisTitle(axes[side].id, axes[side].title, key, laidOff.includes(side));
      }
      if (claims.namesSeriesByLegend && (!legendShowsNames(chart) || !legendEntriesTold(chart))) overrides.legendNames = true;
    }
    if (claims.family === "scatter") {
      axisTitle("x", claims.shape.xAxis.title, "xTitle");
      axisTitle("y", claims.shape.yAxis.title, "yTitle");
      const spots = spotWords(chart, claims);
      if (spots.refusal !== null) differences.push(difference(spots.refusal));
      else if (spots.keys !== null) claims.shape.drawnSpots = spots.keys;
    }
    return { differences, overrides, claims };
  }

  /**
   * The warnings that say HOW something is drawn, so are untrue of a series Chart.js is not drawing. `series-not-seen` and `segment-not-seen`
   * say it is not shown, which stays true of one.
   */
  const SAYS_HOW_DRAWN = Object.freeze(["bars-behind", "series-same-place", "same-colour", "marks-not-seen", "line-not-seen", "line-filled", "marks-outside", "oversized", "segments-straight", "ring-fills-not-seen"]);

  /**
   * describe(config)'s warnings without those that say how a switched-off series is drawn. It is given the data with every `hidden` taken out,
   * so it reads each series as drawn. A pie's or doughnut's one dataset is the chart itself. A group of series in one colour is left to
   * oneColourOfWhatShows, which keeps the members that show.
   */
  function withoutUndrawnSeries(chart, warnings, claims) {
    const pie = claims.family === "proportion";
    const off = (index) => Number.isInteger(index) && !chart.isDatasetVisible(index);
    return warnings.filter((w) => {
      if (!SAYS_HOW_DRAWN.includes(w.kind)) return true;
      if (pie) return !off(0);
      return w.kind === "same-colour" || !(off(w.series) || off(w.other));
    });
  }

  /**
   * The `same-colour` groups without the members the checks say the picture does not show or that are switched off (a group of fewer than two
   * is dropped), and, for a radar, no `legend-keys-alike` where every pair of keys that look alike is in one of those groups: one fact gets
   * one sentence. A switched-off member still counts for that last test, as the legend's keys were always told by its group.
   */
  function oneColourOfWhatShows(chart, found, claims) {
    const pie = claims.family === "proportion";
    const hiddenSeries = new Set();
    const hiddenItems = new Set();
    let nothingDrawn = false;
    for (const d of found) {
      if (d.kind === "series-not-seen" && d.all === true) nothingDrawn = true;
      else if (d.kind === "series-not-seen" || d.kind === "series-same-place") hiddenSeries.add(d.series);
      else if (d.kind === "segment-not-seen") hiddenItems.add(d.item);
    }
    const groups = [];
    const kept = found.flatMap((d) => {
      if (d.kind !== "same-colour") return [d];
      const seen = nothingDrawn ? [] : d.members.filter((member) => !(pie ? hiddenItems : hiddenSeries).has(member));
      if (seen.length < 2) return [];
      groups.push(seen);
      const members = pie ? seen : seen.filter((member) => chart.isDatasetVisible(member));
      if (members.length < 2) return [];
      if (members.length === d.members.length) return [d];
      const note = { kind: "same-colour", [pie ? "item" : "series"]: members[0], members };
      return [{ ...note, sentence: frontCore().warningSentence(note, claims) }];
    });
    if (claims.family !== "radial") return kept;
    const pairs = keysCore().legendKeysAlikePairs(chart, shownScale);
    const toldByGroup = pairs !== null && pairs.length > 0 && pairs.every(([a, b]) => groups.some((group) => group.includes(a) && group.includes(b)));
    return toldByGroup ? kept.filter((d) => d.kind !== "legend-keys-alike") : kept;
  }

  /** The same builders describe(config) uses, run on the model with the text the drawn chart does not show left out. */
  function composeWithout(config, claims, overrides) {
    const front = frontCore();
    const { model } = claims;
    if (overrides.title) model.title = null;
    if (claims.family === "cartesian") {
      if (overrides.domainTitle) model.domainAxis.title = null;
      if (overrides.valueTitle && model.valueAxis) {
        model.valueAxis.title = null;
        // A value axis exists in the model when it has a title, an author bound or a format (chartjs.js toModel).
        if (model.valueAxis.min === null && model.valueAxis.max === null && model.valueAxis.format === null) model.valueAxis = null;
      }
      return front.composeXychart(front.toXychartShape(model), { drawsSeriesName: claims.namesSeriesByLegend && !overrides.legendNames });
    }
    if (claims.family === "scatter") {
      const shape = claims.shape;
      if (overrides.title) shape.title = null;
      if (overrides.xTitle) shape.xAxis.title = null;
      if (overrides.yTitle) shape.yAxis.title = null;
      return pointsCore().composePoints(shape);
    }
    if (claims.family === "radial") return radialCore().composeRadar(model, config);
    if (claims.polar) return proportionCore().composePolar(model.title ?? "", front.toPieSegmentsShape(model));
    return front.composePie(model.title ?? "", front.toPieSegmentsShape(model), proportionCore().pieOptionsFor(config));
  }

  // ---------------------------------------------------------------------
  // Warnings: where the picture shows less than the words
  // ---------------------------------------------------------------------

  // The full description is always given where the words are true of the data and the picture only hides, blurs, cuts off or shrinks part
  // of it; the call then adds a sentence saying so. Off, every difference refuses.
  const WARN_WHERE_THE_PICTURE_SHOWS_LESS = true;

  /**
   * One thing a check found that the picture does not match: its plain sentence (what `explainChart` lists), and, when the picture only
   * shows LESS than the words say, the kind of warning it is and what it names (`series`, `other`, `item`, `mark`, `axis`, `thing`). A
   * difference with no kind is a refusal. Each check says which it is where it finds the difference.
   */
  function difference(sentence, kind, fields) {
    return kind === undefined ? { sentence } : { sentence, kind, ...fields };
  }

  /** The pixel check's keys for the two value axis titles of a two-axis chart, left first. */
  const SIDE_TITLE_KEYS = Object.freeze({ leftTitle: "left", rightTitle: "right" });

  /** The value axis titles of a two-axis chart for the pixel check, each as titlesToCheck gives a single value axis's. */
  function sideTitlesToCheck(chart, claims) {
    const axes = claims.model && claims.model.twoValueAxes;
    if (!axes) return [];
    return Object.entries(SIDE_TITLE_KEYS).flatMap(([key, side]) => {
      const { id, title } = axes[side];
      const drawn = drawnAxisTitle(chart, id);
      if (title === null || !drawn.shown) return [];
      const { left, top, width, height } = chart.scales[id];
      return [{ key, text: drawn.text, box: { left, top, right: left + width, bottom: top + height }, positional: false }];
    });
  }

  /** Puts the left-hand axis title's finding before the right-hand one's, whichever check found each. */
  function leftTitleFirst(found, claims) {
    const axes = claims.model && claims.model.twoValueAxes;
    if (!axes) return;
    const at = (side) => found.findIndex((item) => item.kind === "title-not-seen" && item.title === axes[side].id);
    const left = at("left");
    const right = at("right");
    if (right >= 0 && left > right) found.splice(right, 0, ...found.splice(left, 1));
  }

  /** Which title an override key (`title`, `domainTitle`, `valueTitle`, `xTitle`, `yTitle`) names, as a warning's `title` field: `chart`, `x` or `y`. */
  function titleIdOf(claims, key) {
    if (key === "title") return "chart";
    if (key === "xTitle") return "x";
    if (key === "yTitle") return "y";
    if (SIDE_TITLE_KEYS[key]) return claims.model.twoValueAxes[SIDE_TITLE_KEYS[key]].id;
    const horizontal = claims.model && claims.model.orientation === "horizontal";
    return (key === "domainTitle") === horizontal ? "y" : "x";
  }

  /** Does this difference say the picture only shows LESS than the words (it carries a kind), rather than something else (a refusal)? */
  const isWarning = (found) => typeof found.kind === "string";

  /**
   * The verdict for a chart described with warnings: the data words with the warning text added, the warnings one by one, and the data words
   * alone. describe(config) builds the same verdict for what the config shows, so the builder, the sentences and the one-sentence-per-subject
   * rule live in chartjs.js and this is that one copy.
   */
  const withWarnings = (words, differences, claims) => frontCore().withWarnings(words, differences, claims);

  // ---------------------------------------------------------------------
  // Public
  // ---------------------------------------------------------------------

  /**
   * What describeChart decides, with the reasons: for the drawn tests (test/drawn/run-drawn.mjs). `verdict` is what describeChart returns.
   * @param {Object} chart - A Chart.js chart
   * @returns {{verdict: Object, notDrawn: (string|null), differences: string[], overrides: Object}}
   */
  function explainChart(chart) {
    const none = { notDrawn: null, differences: [], overrides: {} };
    if (!isChart(chart)) return { ...none, verdict: refuse(DRAWN_REASONS.NOT_A_CHART) };
    // A page that loaded this file and not chartjs-drawn-pixels.js or chartjs-drawn-keys.js gets describe(config)'s own reason for a file it
    // needs and lacks.
    try {
      pixelsCore();
      keysCore();
    } catch (err) {
      logWarn("chartjs-drawn-pixels.js or chartjs-drawn-keys.js is not loaded", err);
      return { ...none, verdict: refuse(LIBRARY_FILE_MISSING) };
    }
    // A call made while another call is redrawing this very chart (a plugin's draw hook that calls describeChart) would redraw inside the
    // redraw and never end; it is refused with its own reason and the first call goes on.
    if (checking.has(chart)) return { ...none, verdict: refuse(DRAWN_REASONS.ALREADY_CHECKING) };
    styleCache = new WeakMap();
    stretchCache = new WeakMap();
    checking.add(chart);
    try {
      shownScale = pixelScale(chart);
      const notDrawn = notDrawnBecause(chart);
      if (notDrawn !== null) return { ...none, notDrawn, verdict: refuse(DRAWN_REASONS.NOT_DRAWN) };
      const config = withoutLabelFunctions(withDrawnTitle(chart, configOf(chart)), comparedCategoryAxis(chart), legendEntriesAsChartsOwn(chart));
      const words = frontCore().describe(config);
      if (!words.supported) return { ...none, verdict: words };
      // A polar area chart with its one dataset switched off shows nothing the words could be true of (configOf took its `hidden` out).
      if (config.type === "polarArea" && !chart.isDatasetVisible(0)) return { ...none, verdict: refuse(frontCore().REASONS.HIDDEN_SERIES) };
      // Nor, with the largest or smallest segment switched off, are the words that name it: another is then the longest or shortest drawn.
      if (config.type === "polarArea" && extremeSwitchedOff(chart)) return { ...none, differences: ["the largest or smallest segment is switched off"], verdict: refuse(DRAWN_REASONS.DRAWN_DIFFERS) };
      // `found` holds each difference with its kind; `differences`, as explainChart reports it, is their sentences.
      const { differences: found, overrides, claims } = compare(chart, config);
      // The paragraph on a window over the categories says what the picture shows, and with every series off it shows none.
      if (claims.model.categoryWindow && !chart.config.data.datasets.some((_, index) => chart.isDatasetVisible(index))) delete claims.model.categoryWindow;
      // What describe(config) already says the picture shows less of (a series or segment the config draws with nothing to see, bars behind
      // bars) comes first; the checks' own findings follow, and a series named by both is told once, by withWarnings.
      found.unshift(...withoutUndrawnSeries(chart, Array.isArray(words.warnings) ? words.warnings : [], claims));
      const sentences = () => found.map((item) => item.sentence);
      // The picture, only for a chart the model has not already refused: redrawn with one thing left out at a time (checkSeen). A chart
      // whose every difference so far is a warning is not refused, so the picture is checked for it too.
      const warns = (list) => WARN_WHERE_THE_PICTURE_SHOWS_LESS && list.every(isWarning);
      if (found.length === 0 || warns(found)) {
        // The series describe(config) calls not seen because something lies over them: the picture's own count decides those.
        const covered = new Set(found.filter((item) => item.covered).map((item) => item.series));
        const seen = pixelsCore().checkSeen(chart, { ...claims, covered, pale: paleMarks(chart), titles: [...keysCore().titlesToCheck(chart, shownScale, claims, overrides), ...sideTitlesToCheck(chart, claims)] });
        const overruled = found.filter((item) => !(item.covered && seen.shownClear.has(item.series)));
        found.splice(0, found.length, ...overruled, ...seen.found);
        // A series told that the picture does not show or hides it, by any check, is not also told that some of its bars or points are missing.
        const whole = new Set(found.filter((item) => item.kind === "series-not-seen" || item.kind === "series-same-place").map((item) => item.series));
        found.splice(0, found.length, ...found.filter((item) => !(item.kind === "marks-not-seen" && item.mark !== "active" && whole.has(item.series))));
        // A title nobody can see stays in the words, with a title-not-seen warning. A
        // scatter chart's words say an axis with no title "has no title", so an axis title drawn and under half seen refuses it.
        for (const key of seen.titlesUnseen) {
          if (claims.family === "scatter" && (key === "xTitle" || key === "yTitle")) found.push(difference(`the ${key[0]}-axis title is drawn, and under half of it can be seen`, "title-part-seen", { axis: key[0] }));
          else {
            const id = titleIdOf(claims, key);
            found.push(difference(`the ${id} title the words name is drawn, and under half of it can be seen`, "title-not-seen", { title: id }));
          }
        }
        // An unseen legend entry leaves the legend sentence out of a bar or line chart's words, as a legend with text a reader cannot see does
        // (legendShowsNames); a radar's words cannot leave it out, so it is refused as a legend nobody can see is.
        if (seen.legendUnseen && claims.family === "cartesian") overrides.legendNames = true;
        if (seen.legendUnseen && claims.family === "radial") found.push(difference("the words say a legend names the series, and none is seen", "legend-not-seen", {}));
      }
      leftTitleFirst(found, claims);
      // A series with no value at any place has no mark, so nothing about it can be hidden in the picture. Nor has a segment with none.
      const hasNoValues = (index) => {
        if (claims.family === "scatter") {
          const series = claims.shape.series[index];
          return !!series && series.points.every((_, item) => saidMissing(claims, index, item));
        }
        const series = claims.model.series[index];
        return !!series && series.values.every((value) => value === null);
      };
      const gapSegment = (item) => claims.family === "proportion" && saidMissing(claims, 0, item);
      // A polar area chart's value of 0 has no segment (unless the scale starts below 0), and the table says 0: no warning names it.
      const noSegment = (item) => claims.polar === true && claims.model.series[0].values[item] === 0 && !(chart.getDatasetMeta(0).data[item].outerRadius > SAME_PIXEL);
      found.splice(0, found.length, ...found.filter((item) => !(isWarning(item) && ((Number.isInteger(item.series) && hasNoValues(item.series)) || (Number.isInteger(item.item) && (gapSegment(item.item) || noSegment(item.item)))))));
      // Where the picture only shows less than the words, the words are given with a sentence for each thing it hides.
      found.splice(0, found.length, ...oneColourOfWhatShows(chart, found, claims));
      // A bar chart shows 0 by drawing no bar, so a series of such bars is no warning.
      found.splice(0, found.length, ...found.filter((item) => !(isWarning(item) && Number.isInteger(item.series) && drawsOnlyNoLengthBars(chart, item.series, claims))));
      if (found.length > 0 && warns(found)) {
        const verdict = withWarnings(composeWithout(config, claims, overrides), found, claims);
        return { notDrawn: null, differences: sentences(), overrides, words, warnings: verdict.warnings, verdict };
      }
      if (found.length > 0) return { notDrawn: null, differences: sentences(), overrides, verdict: refuse(DRAWN_REASONS.DRAWN_DIFFERS) };
      if (WARN_WHERE_THE_PICTURE_SHOWS_LESS) return { notDrawn: null, differences: sentences(), overrides, words, warnings: [], verdict: { supported: true, ...composeWithout(config, claims, overrides), warnings: [], warningsHTML: "" } };
      // The words are composed from the very model the checks compared with the drawing, by the builders describe(config) uses, so a value
      // that reads differently each time (a getter) cannot pass the checks with one reading and be worded with another (a doughnut
      // whose data getter alternates was worded "Red" by describe(config) and drawn with Yellow largest). For a plain config this is
      // describe(config)'s words to the character.
      return { notDrawn: null, differences: sentences(), overrides, verdict: { supported: true, ...composeWithout(config, claims, overrides) } };
    } catch (err) {
      logWarn("describeChart failed", err);
      return { ...none, differences: [`reading failed: ${err && err.message}`], verdict: refuse(DRAWN_REASONS.DRAWN_DIFFERS) };
    } finally {
      checking.delete(chart);
    }
  }

  /**
   * Describe a chart a page has drawn with Chart.js. Never throws. Returns what describe(config) returns, with a warning for each thing the picture hides, blurs, cuts off or shrinks (see `warnings`), or a refusal.
   * Call it after Chart.js has laid the chart out, and after `chart.update()` whenever the page changes the config, once any animation has
   * finished (or with animation off): a chart still animating is refused. It redraws the chart several times to check each series, segment,
   * legend entry and axis name can be seen, and puts the canvas's pixels back exactly (see checkSeen).
   * @param {Object} chart - A Chart.js chart, such as the one `new Chart(...)` returns or `Chart.getChart(canvas)` finds
   * @returns {{supported: true, short: string, shortHTML: string, detailed: string, warnings: Object[], warningsHTML: string, dataOnly: (Object|undefined)} | {supported: false, reason: string}}
   */
  function describeChart(chart) {
    return explainChart(chart).verdict;
  }

  logDebug("Chart.js drawn-chart call initialised");

  const api = {
    describeChart,
    explainChart,
    // For tests: the verdict built from the data words and the differences the checks found, each with its kind.
    withWarnings,
    difference,
    // For tests: whether a segment is one the page switched off.
    itemSwitchedOff,
    // For tests: whether a legend label function's entries are drawn as Chart.js's own are.
    legendEntriesAsChartsOwn,
    // For tests: which title an override key names.
    titleIdOf,
    leftTitleFirst,
    // For tests: the config describe(config) is given for a drawn chart, with no dataset's own `hidden`.
    configOf,
    DRAWN_REASONS,
    PROVEN_CHART_JS,
    UNPUBLISHED_READINGS,
    setLogLevel: function (level) {
      if (typeof level === "number" && level >= 0 && level <= 3) {
        currentLogLevel = level;
        logInfo(`Logging level changed to ${level}`);
      } else {
        logWarn("Invalid log level", level);
      }
    },
  };

  root.ChartDescribeChartJsDrawn = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
