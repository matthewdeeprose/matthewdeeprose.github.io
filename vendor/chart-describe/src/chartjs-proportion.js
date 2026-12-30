/**
 * The pie and doughnut rules and describer for the Chart.js adapter.
 *
 * This file holds what only a pie or doughnut chart needs: the rules that
 * refuse a cutout the words cannot trust, a part circle, an option that hides
 * or cuts a segment and the other pies the shared builder cannot describe; the
 * word for the chart ("pie" for a whole disc, "doughnut" for a ring), whatever
 * the config's type says; and composePie, which builds the pie describer's
 * three tiers under PIE_PROFILE. The class names in PIE_PROFILE are part of
 * the output, so change them only on purpose.
 *
 * readDrawing reads every option the rules need from the config ONCE, at every
 * place Chart.js reads it, without running an accessor. Everything else (the
 * refusals and the word for the chart) is worked out from that snapshot.
 *
 * The winning value of each option, a segment's colours, the opacity floor
 * and the padding limit come from the shared reader (chartjs-read.js), so they
 * are read as they are for every other type.
 *
 * It reads window.ChartDescribeChartJsRead, ChartDescribeCharts,
 * ChartDescribeModel and ChartDescribeRender when a function runs, never when
 * the file loads. In Node each one falls back to require. The front door,
 * chartjs.js, calls readDrawing, classify, pieOptionsFor and composePie from
 * here.
 *
 * The file exports itself as window.ChartDescribeChartJsProportion. In Node it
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
      console.error(`[Chart Describe ChartJs Proportion] ERROR: ${message}`, ...args);
    }
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Chart Describe ChartJs Proportion] WARN: ${message}`, ...args);
    }
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Chart Describe ChartJs Proportion] INFO: ${message}`, ...args);
    }
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Chart Describe ChartJs Proportion] DEBUG: ${message}`, ...args);
    }
  }

  // ---------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------

  /** The word the description uses for the chart: the picture's, not the config's type. Passed to buildPieModel. */
  const CHART_WORDS = Object.freeze({ PIE: "pie", DOUGHNUT: "doughnut" });

  /**
   * The cutout Chart.js 4.5.1 uses when none is set: a pie draws a whole disc, a doughnut a ring with a hole half the radius.
   * Measured: a doughnut with no cutout drew an inner radius of 74.5 against an outer of 149.
   */
  const DEFAULT_CUTOUT = Object.freeze({ pie: 0, doughnut: "50%", polarArea: 0 });

  /** What a cutout draws, as far as the words may rely on it. */
  const CUTOUT = Object.freeze({
    WHOLE: "whole", // no hole: a pie
    RING: "ring", // a hole of a known share of the radius: a doughnut
    UNTRUSTED: "untrusted", // the words cannot know what is drawn
  });

  // A percentage as Chart.js reads it: the text ends in "%" and parseFloat reads a number from the start. Spaces before the
  // number and before the "%" were drawn as the same ring; a space AFTER the "%" drew nothing (measured), so it is not matched.
  const PERCENT_SPELLING = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*%$/;
  // A plain decimal number written as text, which Chart.js reads as pixels.
  const NUMBER_SPELLING = /^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)\s*$/;
  // The only spelling a radius may take: a plain percentage with no sign and no spaces.
  const RADIUS_SPELLING = /^(\d+(?:\.\d+)?)%$/;

  /**
   * The limits only a pie or doughnut has. Each was measured in Chart.js 4.5.1 on a 300 px
   * canvas, and each is a judgement, because a config does not hold the canvas size.
   * The opacity floor and the padding limit every type shares are not here: they are chartjs-read.js's
   * FLOORS.OPACITY and LIMITS.PADDING, read by name.
   * - a hole above 0 and below CUTOUT_MIN_PERCENT is a dot that looks like a pie; above CUTOUT_MAX_PERCENT and below
   *   WHOLE_PERCENT the ring is too thin to hold a segment colour;
   * - a ring (radius share times ring share) thinner than RING_MIN_PERCENT of the chart's radius has no visible segment;
   * - a radius under RADIUS_MIN_PERCENT is a few pixels across;
   * - rotation, spacing, offset and border width are in pixels or degrees, and beyond these limits a segment is cut,
   *   drawn as an outline or pushed off the canvas.
   */
  const RING_LIMITS = Object.freeze({
    WHOLE_PERCENT: 100,
    CUTOUT_MIN_PERCENT: 5,
    CUTOUT_MAX_PERCENT: 95,
    RADIUS_MIN_PERCENT: 10,
    RING_MIN_PERCENT: 5,
    ROTATION_MAX_DEGREES: 1000000,
    SPACING_MAX: 20,
    OFFSET_MAX: 20,
    BORDER_WIDTH_MAX: 4,
  });

  /** Where an option was found: not at all, as a plain value, or as an accessor (a getter or setter) that is never run. */
  const STATE = Object.freeze({ ABSENT: "absent", ACCESSOR: "accessor", VALUE: "value" });
  const ABSENT = Object.freeze({ state: STATE.ABSENT });
  const ACCESSOR = Object.freeze({ state: STATE.ACCESSOR });

  /**
   * The places Chart.js 4.5.1 reads an arc option from, named by where they sit in the config (measured).
   * The dataset's own `datasets.<type>` entry sits between the dataset and `options.datasets.<type>`.
   */
  const PLACE = Object.freeze({
    OWN: "own",
    DATASET_NESTED: "datasetNested",
    DATASET_NESTED_ELEMENT: "datasetNestedElement",
    DATASET_ELEMENT: "datasetElement",
    OPTIONS_DATASET: "optionsDataset",
    OPTIONS_DATASET_ELEMENT: "optionsDatasetElement",
    OPTIONS: "options",
    OPTIONS_ELEMENT: "optionsElement",
  });

  // The four places a controller option (cutout, circumference, rotation, radius, clip) is read, in the order Chart.js
  // takes them: the first one that holds anything but `undefined` wins, and `null` wins too (measured).
  const CONTROLLER_PLACES = Object.freeze([PLACE.OWN, PLACE.DATASET_NESTED, PLACE.OPTIONS_DATASET, PLACE.OPTIONS]);
  const EVERY_PLACE = Object.freeze(Object.values(PLACE));

  /** Which places each option is read from. Every place named here is checked, not only the one that wins. */
  const OPTION_PLACES = Object.freeze({
    cutout: CONTROLLER_PLACES,
    circumference: CONTROLLER_PLACES,
    rotation: CONTROLLER_PLACES,
    radius: CONTROLLER_PLACES,
    clip: CONTROLLER_PLACES,
    weight: Object.freeze([PLACE.OWN]),
    spacing: EVERY_PLACE,
    offset: EVERY_PLACE,
    borderWidth: EVERY_PLACE,
    circular: EVERY_PLACE,
    // Read by the shared reader (readOption) at every element place; listed here only so an accessor at any of them is
    // refused before the shared reader would run it. Their values are read by ringFillState and segmentsNotSeen.
    backgroundColor: EVERY_PLACE,
    borderColor: EVERY_PLACE,
  });

  // The options whose winning value the words use. Each is read through the shared readOption, which takes it from the
  // place Chart.js takes it, but only when no place on the path holds an accessor (which readOption would run).
  const WINNER_NAMES = Object.freeze(["cutout", "circumference", "radius"]);

  // ---------------------------------------------------------------------
  // The shared builders, resolved AT CALL TIME and never cached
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
   * A dataset with no `type` takes the chart's own type, so only an explicit other type fails. A pie's dataset must be a
   * pie and a doughnut's a doughnut: Chart.js draws a doughnut dataset in a pie chart as a ring, and a pie dataset in a
   * doughnut chart as a whole disc (measured).
   */
  const isOwnTypeDataset = (ds, type) => ds.type === undefined || ds.type === type;

  /** The sweep, in degrees, of a whole pie. Chart.js draws this when `circumference` is not set. */
  const FULL_CIRCLE_DEGREES = 360;

  // ---------------------------------------------------------------------
  // Reading the config: once, and never through an accessor
  // ---------------------------------------------------------------------

  const isObjectLike = (value) => value !== null && (typeof value === "object" || typeof value === "function");
  const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
  const withinNumber = (value, min, max) => isFiniteNumber(value) && value >= min && value <= max;

  /**
   * Read `key` from a holder once, without running an accessor. A holder is { state, value }: a `value` that is an
   * object can be read; an absent holder stays absent and an accessor stays an accessor, so one accessor anywhere on the
   * path to an option marks that option as unreadable. `undefined` counts as absent, as it does in Chart.js, and `null`
   * counts as a value.
   * @param {{state: string, value?: *}} holder
   * @param {string} key
   * @returns {{state: string, value?: *}}
   */
  function look(holder, key) {
    if (holder.state !== STATE.VALUE) return holder;
    if (!isObjectLike(holder.value)) return ABSENT;
    for (let object = holder.value; object !== null; object = Object.getPrototypeOf(object)) {
      const descriptor = Object.getOwnPropertyDescriptor(object, key);
      if (descriptor === undefined) continue;
      if (descriptor.get !== undefined || descriptor.set !== undefined) return ACCESSOR;
      return descriptor.value === undefined ? ABSENT : { state: STATE.VALUE, value: descriptor.value };
    }
    return ABSENT;
  }

  const walk = (holder, keys) => keys.reduce((at, key) => look(at, key), holder);

  /**
   * The eight places an arc option can sit in a config, each as a holder. Chart.js reads some options from four of them
   * and some from all eight (measured); the rules below name which.
   * @param {Object} config - A Chart.js config of type pie or doughnut that has a first dataset
   * @returns {Object} A holder for each PLACE
   */
  function placeHolders(config) {
    const type = config.type;
    const dataset = { state: STATE.VALUE, value: config.data.datasets[0] || {} };
    const options = look({ state: STATE.VALUE, value: config }, "options");
    return {
      [PLACE.OWN]: dataset,
      [PLACE.DATASET_NESTED]: walk(dataset, ["datasets", type]),
      [PLACE.DATASET_NESTED_ELEMENT]: walk(dataset, ["datasets", type, "elements", "arc"]),
      [PLACE.DATASET_ELEMENT]: walk(dataset, ["elements", "arc"]),
      [PLACE.OPTIONS_DATASET]: walk(options, ["datasets", type]),
      [PLACE.OPTIONS_DATASET_ELEMENT]: walk(options, ["datasets", type, "elements", "arc"]),
      [PLACE.OPTIONS]: options,
      [PLACE.OPTIONS_ELEMENT]: walk(options, ["elements", "arc"]),
    };
  }

  /**
   * Every place in `places` that holds `name`, in the order given. Each entry is { place, accessor } with the value
   * when it is not an accessor.
   */
  function collect(holders, places, name) {
    const found = [];
    for (const place of places) {
      const at = look(holders[place], name);
      if (at.state === STATE.ABSENT) continue;
      found.push(at.state === STATE.ACCESSOR ? { place, accessor: true } : { place, accessor: false, value: at.value });
    }
    return found;
  }

  /**
   * Read every option the pie and doughnut rules need, once. The rules, and the word for the chart, are then worked out
   * from this snapshot and never read the config again (an accessor that answers differently each time it is
   * read gave a ring and a disc from one config). Accessors are not run: they are recorded, and the rules refuse them.
   * @param {Object} config - A Chart.js config of type pie or doughnut that has a first dataset
   * @returns {Object} A frozen snapshot: `chartType`, and for each option a list of { place, accessor, value }
   */
  function readDrawing(config) {
    const holders = placeHolders(config);
    const drawn = { chartType: config.type };
    for (const name of Object.keys(OPTION_PLACES)) drawn[name] = collect(holders, OPTION_PLACES[name], name);
    const layout = walk(holders[PLACE.OPTIONS], ["layout"]);
    drawn.padding = collect({ layout }, ["layout"], "padding");
    // The winning values, through the shared reader. Skipped where an accessor was found: the rules refuse that option.
    const notRead = Object.freeze({ found: false, value: undefined });
    drawn.winner = {};
    for (const name of WINNER_NAMES) {
      const guarded = drawn[name].some((entry) => entry.accessor);
      const option = guarded ? notRead : readCore().readOption(config, 0, name);
      drawn.winner[name] = Object.freeze({ found: option.found, value: option.value });
    }
    Object.freeze(drawn.winner);
    return Object.freeze(drawn);
  }

  // ---------------------------------------------------------------------
  // What each option draws, and the refusals that follow
  // ---------------------------------------------------------------------

  /**
   * Does Chart.js draw less (or more) than a whole circle? It takes the first of the dataset's own `circumference`, the
   * dataset's own `datasets.<type>` entry, `options.datasets.<type>` and `options`. A value that is not set, or is exactly 360,
   * is a whole pie. `null` stops the search and draws no arc (measured); anything else is a gauge or worse; an
   * accessor anywhere cannot be trusted.
   * @param {Object} drawn - from readDrawing
   * @returns {boolean} True when the picture is not a whole circle
   */
  function drawsPartialCircle(drawn) {
    if (drawn.circumference.some((entry) => entry.accessor)) return true;
    const winner = drawn.winner.circumference;
    if (!winner.found) return false;
    return winner.value !== FULL_CIRCLE_DEGREES;
  }

  /**
   * What a cutout draws, from the measured Chart.js 4.5.1 behaviour:
   * - `null`, zero or below, in a number, a number as text or a percentage: no hole, a whole pie.
   * - A percentage from CUTOUT_MIN_PERCENT to CUTOUT_MAX_PERCENT: a ring whose hole is that share of the radius, a doughnut.
   * - A percentage above 0 and below the minimum (a dot of a hole, drawn as a pie at 300 px) or above the maximum and
   *   below 100 (a ring too thin to hold a segment colour): untrusted. Never called a pie.
   * - A percentage of 100 or more: the segments have no width and only their borders are drawn. Untrusted.
   * - Any number of pixels above zero: a ring, a dot of a hole or no fill at all, depending on the canvas size,
   *   which a config does not hold. Untrusted.
   * - Anything else (`false`, `true`, `""`, a list, an object, a function, `NaN`, "50px", "1e2"): untrusted. Some
   *   draw nothing at all ("50px", "abc", `NaN`), and an object throws in Chart.js.
   * @param {*} value - The cutout, as written
   * @returns {{kind: string, percent: (number|null)}} A CUTOUT kind, and the hole's percentage when it is a ring
   */
  function readCutout(value) {
    const whole = { kind: CUTOUT.WHOLE, percent: null };
    const untrusted = { kind: CUTOUT.UNTRUSTED, percent: null };
    if (value === null) return whole;
    if (typeof value === "number") {
      if (!Number.isFinite(value)) return untrusted;
      return value <= 0 ? whole : untrusted;
    }
    if (typeof value !== "string") return untrusted;
    const percent = PERCENT_SPELLING.exec(value);
    if (percent) {
      const share = Number.parseFloat(percent[1]);
      if (share <= 0) return whole;
      const isRing = share >= RING_LIMITS.CUTOUT_MIN_PERCENT && share <= RING_LIMITS.CUTOUT_MAX_PERCENT;
      return isRing ? { kind: CUTOUT.RING, percent: share } : untrusted;
    }
    if (NUMBER_SPELLING.test(value)) {
      return Number(value) <= 0 ? whole : untrusted;
    }
    return untrusted;
  }

  /**
   * The radius as a percentage, from the first place that sets it (the order Chart.js takes); 100 when none does or
   * when it is not a spelling the rules accept, which they refuse separately.
   */
  function radiusPercent(drawn) {
    const winner = drawn.winner.radius;
    const spelled = winner.found && typeof winner.value === "string" ? RADIUS_SPELLING.exec(winner.value) : null;
    return spelled ? Number.parseFloat(spelled[1]) : RING_LIMITS.WHOLE_PERCENT;
  }

  /**
   * What the cutout, taken as Chart.js takes it, draws: the dataset's own `cutout`, then its own `datasets.<type>` entry, then
   * `options.datasets.<type>`, then `options.cutout`, then the type's default. Only `undefined` passes to the next place;
   * `null` stops there. `options.elements.arc.cutout` and the other type's `options.datasets` entry are not read by Chart.js
   * (measured), so they are not read here. A ring whose width, from the radius and the hole together, is under
   * RING_MIN_PERCENT of the chart's radius is untrusted too: no segment colour is drawn in it (measured).
   * @param {Object} drawn - from readDrawing
   * @returns {string} A CUTOUT kind
   */
  function cutoutKind(drawn) {
    if (drawn.cutout.some((entry) => entry.accessor)) return CUTOUT.UNTRUSTED;
    const winner = drawn.winner.cutout;
    const value = winner.found ? winner.value : DEFAULT_CUTOUT[drawn.chartType];
    const read = readCutout(value);
    if (read.kind !== CUTOUT.RING) return read.kind;
    const ringWidth = (radiusPercent(drawn) * (RING_LIMITS.WHOLE_PERCENT - read.percent)) / RING_LIMITS.WHOLE_PERCENT;
    return ringWidth < RING_LIMITS.RING_MIN_PERCENT ? CUTOUT.UNTRUSTED : CUTOUT.RING;
  }

  /**
   * The word for the chart, from what Chart.js draws: "doughnut" for a ring, "pie" for a whole disc. A pie with a cutout
   * is a doughnut, and a doughnut with a cutout of zero is a pie. Call only on a config classify has accepted.
   * @param {Object} drawn - from readDrawing
   * @returns {string} A CHART_WORDS value
   */
  function chartWordOf(drawn) {
    return cutoutKind(drawn) === CUTOUT.RING ? CHART_WORDS.DOUGHNUT : CHART_WORDS.PIE;
  }

  /**
   * The options composePie passes to buildPieModel: none for a pie, so a pie is built exactly as it always was,
   * and `{ chartWord: "doughnut" }` for a ring. Pass the snapshot classify used, so the config is read once.
   * @param {Object} config - A Chart.js config classify has accepted
   * @param {Object} [drawn] - from readDrawing; read from `config` when left out
   * @returns {Object|undefined}
   */
  function pieOptionsFor(config, drawn) {
    const word = chartWordOf(drawn || readDrawing(config));
    return word === CHART_WORDS.PIE ? undefined : { chartWord: word };
  }

  // ---- Options that change what is drawn, and the values the words can trust --------------------------------------

  /** A number, or a non-empty list of numbers (Chart.js takes a list for one value per segment), each passing `test`. */
  const everyOne = (value, test) => (Array.isArray(value) ? value.length > 0 && value.every(test) : test(value));

  /** A plain object whose keys are all in `allowed` and whose values are numbers from `min` to `max`. */
  function edgesWithin(value, allowed, min, max) {
    if (!isObjectLike(value) || Array.isArray(value) || typeof value === "function") return false;
    return Object.keys(value).every((key) => {
      if (!allowed.includes(key)) return false;
      const edge = look({ state: STATE.VALUE, value }, key);
      return edge.state === STATE.VALUE && withinNumber(edge.value, min, max);
    });
  }

  const CLIP_EDGES = Object.freeze(["left", "top", "right", "bottom"]);

  /**
   * For each option that can hide or cut a segment, the values that leave the picture the words describe (each measured
   * in Chart.js 4.5.1). Anything else, an accessor or a function included, is refused.
   * - rotation: only turns the start; a huge angle loses float precision.
   * - radius: a percentage; pixels depend on the canvas, over 100% cuts the circle, a few percent is a dot.
   * - weight: a number above zero; zero, null, negative draw nothing, and text gives an inner radius of NaN.
   * - spacing, offset: a small pixel gap; a large one leaves one ring or pushes segments off the canvas.
   * - borderWidth: a large border covers the ring or fills the hole.
   * - circular: `false` draws flat wedges and drops a segment.
   * - clip: a negative clip cuts the picture away.
   * - padding: a large padding leaves no room for the chart. The limit is the shared LIMITS.PADDING.
   * A segment's fill and border colours, and the opacity floor, are not here: segmentsNotSeen reads them through the
   * shared reader, from the place Chart.js takes each one, the colours plugin's palette included.
   */
  const SAFE_VALUE = Object.freeze({
    rotation: (value) => withinNumber(value, -RING_LIMITS.ROTATION_MAX_DEGREES, RING_LIMITS.ROTATION_MAX_DEGREES),
    radius: (value) => {
      const spelled = typeof value === "string" ? RADIUS_SPELLING.exec(value) : null;
      return spelled !== null && withinNumber(Number.parseFloat(spelled[1]), RING_LIMITS.RADIUS_MIN_PERCENT, RING_LIMITS.WHOLE_PERCENT);
    },
    weight: (value) => isFiniteNumber(value) && value > 0,
    spacing: (value) => everyOne(value, (n) => withinNumber(n, 0, RING_LIMITS.SPACING_MAX)),
    offset: (value) => everyOne(value, (n) => withinNumber(n, 0, RING_LIMITS.OFFSET_MAX)),
    borderWidth: (value) => everyOne(value, (n) => withinNumber(n, 0, RING_LIMITS.BORDER_WIDTH_MAX)),
    circular: (value) => value === true,
    // A clip edge past MAX_CLIP_PIXELS draws nothing (1e40 did).
    clip: (value) =>
      value === false || value === null || (isFiniteNumber(value) && value >= 0 && value <= readCore().MAX_CLIP_PIXELS) || edgesWithin(value, CLIP_EDGES, 0, readCore().MAX_CLIP_PIXELS),
    // Read as every type reads it (readPadding: null is 0, unknown sides are ignored). The limit itself is tested for every
    // type in chartjs.js, before this file runs; a negative padding is a pie or doughnut's own refusal and stays.
    padding: (value) => {
      const widest = readCore().readPadding(value);
      return widest !== null && widest >= 0 && !(isFiniteNumber(value) && value < 0);
    },
  });

  // ---- Which untrusted options only change what is SEEN ------------------------------------------------------------

  /** The note for one option's out-of-range value that only changes what the picture shows, or null where the words cannot trust the value. */
  const PICTURE_EFFECT = Object.freeze({
    // Nothing is drawn for a weight of zero, null or below, and text gives an inner radius of NaN (measured).
    weight: (value) => (value === null || typeof value === "string" || (isFiniteNumber(value) && value <= 0) ? { kind: "series-not-seen", series: 0, all: true } : null),
    spacing: (value) => oversizedNote(value, RING_LIMITS.SPACING_MAX),
    offset: (value) => oversizedNote(value, RING_LIMITS.OFFSET_MAX),
    borderWidth: (value) => oversizedNote(value, RING_LIMITS.BORDER_WIDTH_MAX),
    // `circular: false` draws flat wedges with straight edges (the drawn call's `segments-straight`); any other value that is not `true` is not known.
    circular: (value) => (value === false ? { kind: "segments-straight" } : null),
    clip: (value) => clipNote(value),
  });

  // Say "hidden" only where it surely is. A value the words can trust, that the picture only draws differently and that no
  // setting surely hides, is described with NO note. It is not null: null means the words cannot trust the value, which refuses the chart.
  const DESCRIBED_WITHOUT_NOTE = Object.freeze({ quiet: true });
  const PLAIN_CUT_CLIP = -5;

  /** For a number, or a list of numbers, none negative or not a number: DESCRIBED_WITHOUT_NOTE where some is over the limit (looked at: a plain pie), else null. */
  function oversizedNote(value, limit) {
    const list = Array.isArray(value) ? value : [value];
    if (list.length === 0 || !list.every((n) => isFiniteNumber(n) && n >= 0)) return null;
    return list.some((n) => n > limit) ? DESCRIBED_WITHOUT_NOTE : null;
  }

  /**
   * A clip past what a canvas can draw (nothing: `series-not-seen`, which surely hides the pie), or a negative edge (DESCRIBED_WITHOUT_NOTE: how much it
   * cuts depends on the canvas, and -1 was looked at, a plain pie; the drawn call counts what is cut). Else null.
   */
  function clipNote(value) {
    const edges = isFiniteNumber(value) ? [value] : isObjectLike(value) && !Array.isArray(value) && typeof value !== "function" ? Object.values(value) : null;
    if (edges === null || edges.length === 0 || !edges.every(isFiniteNumber)) return null;
    if (edges.some((edge) => edge > readCore().MAX_CLIP_PIXELS)) return { kind: "series-not-seen", series: 0, all: true };
    // A cut edge is plain to the eye from -5 (looked at -1 to -20 on a pie and a doughnut).
    if (edges.some((edge) => edge <= PLAIN_CUT_CLIP)) return { kind: "marks-outside", series: 0 };
    return edges.some((edge) => edge < 0) ? DESCRIBED_WITHOUT_NOTE : null;
  }

  /**
   * What the untrusted options do. An option whose value the words cannot trust (an accessor, a rotation or radius
   * the words cannot place, a padding, a value with no known effect) still refuses. An option whose out-of-range value only changes what the
   * picture SHOWS (`weight`, `spacing`, `offset`, `borderWidth`, `circular`, `clip`) is described with a note, when the value that wins in
   * Chart.js's order is one of those. A value that is out of range in a place that does not win changes nothing and is described with no note.
   * @param {Object} drawn - from readDrawing
   * @param {Object} config - A Chart.js config
   * @returns {{refused: boolean, notes: Object[]}}
   */
  function readOptionEffects(drawn, config) {
    const names = Object.keys(OPTION_PLACES).concat("padding");
    const refused = names.some((name) =>
      drawn[name].some((entry) => {
        if (entry.accessor) return true;
        if (SAFE_VALUE[name] === undefined || SAFE_VALUE[name](entry.value)) return false;
        return PICTURE_EFFECT[name] === undefined || PICTURE_EFFECT[name](entry.value) === null;
      }),
    );
    if (refused) return { refused: true, notes: [] };
    const notes = [];
    for (const name of Object.keys(PICTURE_EFFECT)) {
      if (!drawn[name].some((entry) => !SAFE_VALUE[name](entry.value))) continue;
      const option = name === "weight" ? { found: true, value: drawn.weight[0].value } : readCore().readOption(config, 0, name, name === "clip" ? {} : { element: "arc" });
      if (!option.found || SAFE_VALUE[name](option.value)) continue;
      const note = PICTURE_EFFECT[name](option.value);
      // A winner the scan above did not see is not known: refuse, as before.
      if (note === null) return { refused: true, notes: [] };
      if (note === DESCRIBED_WITHOUT_NOTE) continue;
      notes.push(note);
    }
    return { refused: false, notes };
  }

  /** What the config says of a ring's fills: all at or above the opacity floor, all under it, or neither (some seen, or one that cannot be read). */
  const RING_FILLS = Object.freeze({ SEEN: "seen", OUTLINES: "outlines", MIXED: "mixed" });

  /**
   * What are the fills of a ring (a doughnut's opacity limit is 0.2, whatever its border)? The fill is read by the shared
   * reader, from the place Chart.js takes it, the colours plugin's palette included; with none set, Chart.js's own 10 per cent black applies
   * and is under the floor. A list is read in full, entries past the data included. OUTLINES only when every entry is a colour the reader
   * reads and every one is under the floor, so the warning "outlines only" is never said of a ring any of whose fills might show. A function,
   * an empty list or a colour the shared reader cannot read is MIXED: nothing is known, so no warning is made from it.
   * @param {Object} config - A Chart.js config classify has accepted so far
   * @returns {string} A RING_FILLS value
   */
  function ringFillState(config) {
    const { readOption, readColourAlpha, markIsBelowFloor } = readCore();
    const option = readOption(config, 0, "backgroundColor", { element: "arc" });
    const value = option.found ? option.value : ARC_DEFAULTS.backgroundColor;
    const fills = Array.isArray(value) ? value : [value];
    if (fills.length === 0) return RING_FILLS.MIXED;
    const alphas = fills.map((fill) => readColourAlpha(fill));
    if (alphas.some((alpha) => alpha === null)) return RING_FILLS.MIXED;
    if (alphas.every((alpha) => markIsBelowFloor(alpha))) return RING_FILLS.OUTLINES;
    return alphas.some((alpha) => markIsBelowFloor(alpha)) ? RING_FILLS.MIXED : RING_FILLS.SEEN;
  }

  /**
   * The rules that only a pie meets, in the order the front door has always applied them. This runs after the checks every family
   * shares (chartjs.js classify), so a config that gets here has a title, series, labels and finite values.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config
   * @param {Object} REASONS - the front door's frozen reasons
   * @param {Object} [drawn] - from readDrawing, so the config is read once per describe; read here when left out
   * @param {Object[]} [notes] - receives one note for each thing the picture shows less of than the words say (the front door turns them into warnings)
   * @returns {string|null} The refusal reason, or null when the family has no objection
   */
  function classify(model, config, REASONS, drawn, notes = []) {
    const read = drawn || readDrawing(config);
    if (model.series.length > 1) return REASONS.MULTI_DATASET_PIE;
    if (model.series[0].values.length !== model.domainAxis.labels.length) {
      return REASONS.PIE_LENGTH_MISMATCH;
    }
    // A cutout whose picture the words cannot know (pixels, a very small or large hole, 100% or more, a ring too thin, an
    // accessor, or not a number) keeps the doughnut refusal.
    if (cutoutKind(read) === CUTOUT.UNTRUSTED) return REASONS.UNSUPPORTED_TYPE_DOUGHNUT;
    // Finite values can still sum past the largest number, and every share
    // of an infinite total reads as zero.
    if (!Number.isFinite(model.series[0].values.reduce((sum, v) => sum + v, 0))) {
      return REASONS.NON_FINITE_TOTAL;
    }
    // A dataset `type` overrides the chart type, so the dataset must be the
    // chart's own type too, or the picture is not the one the text would name.
    if (!isOwnTypeDataset(config.data.datasets[0], config.type)) {
      return REASONS.UNSUPPORTED_SERIES_TYPE;
    }
    // A half-circle or other arc is a gauge, not a whole pie.
    if (drawsPartialCircle(read)) return REASONS.PARTIAL_CIRCLE;
    // An option the words cannot trust (an accessor, a rotation, a radius, a padding, a value with no known effect) is refused. An option that only
    // hides, cuts or covers segments in the picture is described, with a note for the warning.
    const effects = readOptionEffects(read, config);
    if (effects.refused) return REASONS.UNSUPPORTED_PIE_OPTION;
    // A ring whose every fill is under the opacity floor draws its segments as outlines. It is still described from its data, with
    // a note for the warning; a ring with some fills seen and some not, or one whose colours cannot be read, is
    // left to the segment reading below, which notes each segment it knows is not seen.
    const ringIsOutlines = config.type !== "polarArea" && cutoutKind(read) === CUTOUT.RING && ringFillState(config) === RING_FILLS.OUTLINES;
    if (ringIsOutlines) notes.push({ kind: "ring-fills-not-seen" });
    // Chart.js draws nothing for a pie whose values are all zero (measured in 4.5.1), and the words would give each a share.
    // A pie with no values at all is the empty pie it always was, and is not refused here.
    const values = model.series[0].values;
    const present = values.filter((value) => value !== null);
    if (values.length > 0 && present.length === 0) return REASONS.NO_DATA;
    if (values.length > 0 && present.every((value) => value === 0)) return REASONS.INVALID_CONFIG;
    // A segment drawn with nothing a reader could see is described as if it were in the picture, with a note for each. One
    // flat disc, and a segment whose colour cannot be read, are described with no note: nothing is known about those. A segment
    // with no value draws nothing, which the words say, so it is not noted.
    const unseen = segmentsNotSeen(config, model.series[0].values.length).filter((item) => values[item] !== null);
    if (!ringIsOutlines) unseen.forEach((item) => notes.push({ kind: "segment-not-seen", item }));
    notes.push(...effects.notes);
    // Segments drawn in one colour, wherever they are; a segment the picture does not show is not told by its colour.
    // A segment of value 0 has nothing drawn to compare.
    const noArc = values.map((value, item) => (value > 0 ? -1 : item)).filter((item) => item >= 0);
    if (!ringIsOutlines) notes.push(...segmentsInOneColour(config, values.length, new Set([...unseen, ...noArc])));
    // A ring with an inner border (`borderAlign: "inner"`): Chart.js draws it at twice its width inside each segment, which can close the coloured
    // band, and how wide the band is depends on the canvas (a 95% hole with an inner border of 4 drew no colour).
    // The settings cannot say whether it did, and a wide ring with an inner border of 1, 2 or 4 shows four plain colours, so NO note
    // comes from them. The drawn call counts the ring's own pixels (`ring-thin`) and finds the ring that is closed.
    return null;
  }

  // Chart.js's own values for a pie's segments where a config sets none (Chart.defaults.elements.arc in 4.5.1): 10 per cent black, with a
  // white border two pixels wide.
  const ARC_DEFAULTS = Object.freeze({ backgroundColor: "rgba(0,0,0,0.1)", borderColor: "#fff", borderWidth: 2 });

  /**
   * The segments drawn in one colour, neighbours or not. A fill from a function, or one the reader cannot read, names nothing.
   * @param {Object} config - A Chart.js config
   * @param {number} count - How many segments the pie has
   * @param {Set<number>} skip - the segments the picture does not show, which are not told by their colour
   * @returns {Object[]} `same-colour` notes, one for each group of two or more segments, each with the group's indexes in `members`
   */
  function segmentsInOneColour(config, count, skip) {
    const { readPlainOption, readColourRGBA, groupsInOneColour } = readCore();
    const members = [];
    // A segment's fill, and its border where one is drawn; null when either cannot be read.
    const coloursOf = (index) => {
      const read = (name) => {
        const option = readPlainOption(config, 0, name, "arc", index);
        return option.cannotRead ? undefined : option.found ? option.value : ARC_DEFAULTS[name];
      };
      const fill = readColourRGBA(read("backgroundColor"));
      const width = read("borderWidth");
      if (fill === null || typeof width !== "number") return null;
      if (!(width > 0)) return { fill };
      const border = readColourRGBA(read("borderColor"));
      if (border === null) return null;
      return border[3] > 0 ? { fill, border } : { fill };
    };
    for (let index = 0; index < count; index += 1) {
      const colours = skip.has(index) ? null : coloursOf(index);
      members.push(colours === null ? null : { index, kind: "segment", colours });
    }
    return groupsInOneColour(members).map((group) => ({ kind: "same-colour", item: group[0], members: group }));
  }

  /**
   * Which segments does Chart.js 4.5.1 not draw where a reader can see them? Each fill is read through
   * readPlainOption, so it comes from the place Chart.js takes it, and a fill comes from the colours plugin's palette where the plugin writes
   * one. A segment is named when its fill is below the opacity floor, whatever its border (an outline alone
   * cannot be matched to its name by colour). A fill from a function, and a colour the reader does not read, name
   * nothing: nothing is known about that segment. Two or more segments of one flat colour are not named here (the data is described whatever
   * the colours are).
   * @param {Object} config - A Chart.js config
   * @param {number} count - How many segments the pie has
   * @returns {number[]} The indexes of the segments whose fill a reader cannot see, in order
   */
  function segmentsNotSeen(config, count) {
    const { readPlainOption, readColourAlpha, markIsBelowFloor } = readCore();
    const unseen = [];
    for (let index = 0; index < count; index += 1) {
      const option = readPlainOption(config, 0, "backgroundColor", "arc", index);
      if (option.cannotRead) continue;
      const fillAlpha = readColourAlpha(option.found ? option.value : ARC_DEFAULTS.backgroundColor);
      if (fillAlpha !== null && markIsBelowFloor(fillAlpha)) unseen.push(index);
    }
    return unseen;
  }

  // ---------------------------------------------------------------------
  // Polar area: the pie's rules, then the ones its value scale adds
  // ---------------------------------------------------------------------

  // Chart.js 4.5.1's linear radial scale is `radialLinear` (a polar area chart's own, when `type` is left out). `linear` is a
  // cartesian scale, and Chart.js throws on it here.
  const POLAR_SCALE_TYPE = "radialLinear";
  // What a pie note can say of a polar area chart without speaking of "the pie" or of a segment's share.
  const POLAR_NOTE_KINDS = Object.freeze(["segment-not-seen", "same-colour", "segments-straight"]);

  // A colour with all three channels at or above this is taken for white, which does not show on a plain page.
  const NEAR_WHITE = 250;

  /** Is a segment outlined in a colour a reader sees: a border with a width, neither see-through nor white? */
  function outlineShows(width, colour) {
    const { readColourRGBA, markIsBelowFloor } = readCore();
    const read = width > 0 ? readColourRGBA(colour) : null;
    return read !== null && !markIsBelowFloor(read[3]) && !read.slice(0, 3).every((channel) => channel >= NEAR_WHITE);
  }

  /** The same, read from a config for one segment of a polar area chart. */
  function segmentOutlineShows(config, item) {
    const read = (name) => {
      const option = readCore().readPlainOption(config, 0, name, "arc", item);
      return option.cannotRead ? undefined : option.found ? option.value : ARC_DEFAULTS[name];
    };
    return outlineShows(read("borderWidth"), read("borderColor"));
  }

  /** Does any place Chart.js reads an arc option from set `angle`? Segments then need not have the same angle. */
  const setsAngle = (config) => collect(placeHolders(config), EVERY_PLACE, "angle").length > 0;

  /**
   * Is the `r` scale one whose radius grows with the value and keeps every value on the plot: linear, not reversed, and with no set end
   * that cuts a value off?
   * @param {Object} scale - `options.scales.r`, or an empty object
   * @param {number[]} values - The chart's values, every one a number
   * @returns {boolean}
   */
  function radiusFollowsValue(scale, values) {
    if (scale.reverse) return false;
    if (scale.type !== undefined && scale.type !== POLAR_SCALE_TYPE) return false;
    const isSet = (end) => end !== undefined && end !== null;
    if (isSet(scale.min) && !(isFiniteNumber(scale.min) && values.every((value) => value >= scale.min))) return false;
    return !isSet(scale.max) || (isFiniteNumber(scale.max) && values.every((value) => value <= scale.max));
  }

  /**
   * The rules for a polar area chart. It meets the pie's rules first, so a fault a pie has too keeps the pie's reason, and then needs
   * two or more categories, no value missing or below 0, one angle for every segment, and an `r` scale whose radius follows the value.
   * A pie note whose sentence would name the pie, or a ring, refuses the chart; a value of 0 has no segment and gets no note.
   * @param {Object} model - from toModel(config)
   * @param {Object} config - the same Chart.js config, of type polarArea
   * @param {Object} REASONS - the front door's frozen reasons
   * @param {Object} drawn - from readDrawing
   * @param {Object[]} notes - receives the notes a polar area chart can be told with
   * @returns {string|null} The refusal reason, or null
   */
  function classifyPolar(model, config, REASONS, drawn, notes) {
    const found = [];
    const reason = classify(model, config, REASONS, drawn, found);
    if (reason !== null) return reason;
    const values = model.series[0].values;
    const options = isObjectLike(config.options) ? config.options : {};
    const { readScales } = readCore();
    // A scale other than `r` is drawn over the segments, as any scale on a pie is.
    if (isObjectLike(options.scales) && Object.keys(options.scales).some((id) => id !== "r")) return REASONS.INVALID_CONFIG;
    const scale = readScales(options).r || {};
    const start = scale.startAngle;
    if (start !== undefined && !SAFE_VALUE.rotation(start)) return REASONS.UNSUPPORTED_PIE_OPTION;
    const notDescribed = values.length < 2 || values.some((value) => value === null || value < 0) || setsAngle(config) || !radiusFollowsValue(scale, values);
    if (notDescribed) return REASONS.UNSUPPORTED_TYPE_POLAR_AREA;
    if (found.some((note) => !POLAR_NOTE_KINDS.includes(note.kind))) return REASONS.UNSUPPORTED_PIE_OPTION;
    // With a scale that starts below 0, a value of 0 does have a segment.
    const zeroDrawn = [scale.min, scale.suggestedMin].some((end) => isFiniteNumber(end) && end < 0);
    const told = (note) => note.kind !== "segment-not-seen" || !((values[note.item] === 0 && !zeroDrawn) || segmentOutlineShows(config, note.item));
    notes.push(...found.filter(told));
    return null;
  }

  // ---------------------------------------------------------------------
  // Composition
  // ---------------------------------------------------------------------

  // The pie presentation: the section roles, the term classes and the profile
  // that gives the pie HTML its class names. The class names are part of the
  // output, so change them only on purpose.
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

  const PIE_TERM_CLASS = Object.freeze({
    label: "diagram-segment",
    percentage: "diagram-percentage",
    proportion: "diagram-proportion",
    value: "diagram-value",
    count: "diagram-count",
    title: "diagram-title",
  });

  const PIE_PROFILE = Object.freeze({
    name: "sections",
    layout: "sections",
    sectionClass: (role) => `mermaid-section chart-${role}`,
    headingClass: "mermaid-details-heading",
    sectionLayout: Object.freeze({
      default: Object.freeze({ indent: 10, afterHeading: true }),
      [PIE_ROLES.INSIGHTS]: Object.freeze({ indent: 10, afterHeading: false }),
      [PIE_ROLES.PATTERNS]: Object.freeze({ indent: 6, afterHeading: true }),
    }),
    listClass: Object.freeze({
      [PIE_ROLES.CATEGORIES]: "diagram-segment-list",
      [PIE_ROLES.INSIGHTS]: "diagram-insights-list",
      [PIE_ROLES.DATA]: "diagram-data-list",
    }),
    itemClass: Object.freeze({
      [PIE_ROLES.PRIMARY]: "diagram-insight diagram-insight-primary",
      [PIE_ROLES.TOTAL]: "diagram-insight diagram-insight-total",
      [PIE_ROLES.LARGEST]: "diagram-insight diagram-insight-largest",
      [PIE_ROLES.SMALLEST]: "diagram-insight diagram-insight-smallest",
      [PIE_ROLES.DATA]: "diagram-data-item",
    }),
    termClass: (role) => PIE_TERM_CLASS[role],
  });

  /**
   * The pie describer's three tiers: buildPieModel rendered under PIE_PROFILE.
   * @param {string} title - "" when there is none
   * @param {Array<{name: string, value: number}>} segments
   * @param {Object} [options] - `{ chartWord: "doughnut" }` for a ring. Left out for a pie, which is then built with two arguments, as always
   * @returns {{short: string, shortHTML: string, detailed: string}}
   */
  function composePie(title, segments, options) {
    const charts = chartsCore();
    const model = options === undefined ? charts.buildPieModel(title, segments) : charts.buildPieModel(title, segments, options);
    const rendered = renderCore().renderHtml(model, PIE_PROFILE);
    // The plain short is the runs joined into text. It is never escaped,
    // because it is not HTML.
    return {
      short: modelCore().flatten(model.short),
      shortHTML: rendered.shortHTML,
      detailed: rendered.detailed,
    };
  }

  /** ChartDescribePie (charts-pie.js): the global, otherwise (Node only) require. */
  function pieBuilder() {
    if (root.ChartDescribePie) return root.ChartDescribePie;
    if (typeof require === "function") return require("./charts-pie.js");
    throw new Error("ChartDescribePie is not loaded");
  }

  /**
   * The polar area describer's three tiers: buildPolarModel under the headed layout the bar and line charts use.
   * @param {string} title - "" when there is none
   * @param {Array<{name: string, value: number}>} segments - in the chart's own order
   * @returns {{short: string, shortHTML: string, detailed: string}}
   */
  function composePolar(title, segments) {
    const model = pieBuilder().buildPolarModel(title, segments);
    const rendered = renderCore().renderHtml(model, renderCore().PROFILES.lines);
    return {
      short: modelCore().flatten(model.short),
      shortHTML: rendered.shortHTML,
      detailed: rendered.detailed,
    };
  }

  logDebug("Chart.js pie adapter initialised");

  const api = {
    classify,
    classifyPolar,
    composePolar,
    outlineShows,
    composePie,
    pieOptionsFor,
    readDrawing,
    CHART_WORDS,
    setLogLevel: function (level) {
      if (typeof level === "number" && level >= 0 && level <= 3) {
        currentLogLevel = level;
        logInfo(`Logging level changed to ${level}`);
      } else {
        logWarn("Invalid log level", level);
      }
    },
  };

  root.ChartDescribeChartJsProportion = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
