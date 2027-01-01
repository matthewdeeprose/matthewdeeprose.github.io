/**
 * Config reading for the Chart.js adapter.
 *
 * This file reads the parts of a Chart.js config that every other adapter file
 * needs, the way Chart.js reads them: the scales, the index axis, the category
 * names, and a dataset's data as a list. It holds no rule about which charts
 * can be described. Those rules are in chartjs-cartesian.js and
 * chartjs-proportion.js, and the front door is chartjs.js.
 *
 * It needs nothing else to load. The files that use it read
 * window.ChartDescribeChartJsRead when a function runs, never when they load.
 * The file exports itself as window.ChartDescribeChartJsRead. In Node it also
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
      console.error(`[Chart Describe ChartJs Read] ERROR: ${message}`, ...args);
    }
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Chart Describe ChartJs Read] WARN: ${message}`, ...args);
    }
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Chart Describe ChartJs Read] INFO: ${message}`, ...args);
    }
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Chart Describe ChartJs Read] DEBUG: ${message}`, ...args);
    }
  }

  // ---------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------

  const KIND_BY_TYPE = Object.freeze({
    bar: "bar",
    line: "line",
    scatter: "point",
    bubble: "bubble",
    pie: "slice",
    doughnut: "slice",
    polarArea: "polarSlice",
    radar: "polygon",
  });

  const XYCHART_KINDS = Object.freeze(["bar", "line"]);

  // ---------------------------------------------------------------------
  // Reading a config
  // ---------------------------------------------------------------------

  /**
   * The axes the bar and line datasets of a chart are indexed on, each taken as Chart.js takes it: the dataset's own `indexAxis`, then
   * `options.datasets.<type>.indexAxis`, then `options.indexAxis`, then "x". Each is tested with `||`, so a falsy value falls through. Only "y" is
   * horizontal here, as before. A dataset of another kind is refused for its kind and a pie has no index axis, so neither is counted.
   * @param {Object} config - A Chart.js config
   * @param {Object} options - `config.options`, or an empty object
   * @returns {Set<string>} "x" and/or "y": one entry when every dataset agrees, two when they do not
   */
  function indexAxesOf(config, options) {
    const perType = Object(options.datasets || {});
    const listed = config.data && Array.isArray(config.data.datasets) ? config.data.datasets : [];
    const axes = new Set();
    for (const dataset of listed.length ? listed : [{}]) {
      const type = (dataset && dataset.type) || config.type;
      if (!XYCHART_KINDS.includes(KIND_BY_TYPE[type])) continue;
      const own = (dataset && dataset.indexAxis) || (perType[type] && perType[type].indexAxis) || options.indexAxis;
      axes.add(own === "y" ? "y" : "x");
    }
    return axes;
  }

  /**
   * The scales Chart.js reads from `options.scales`: it takes the keys of whatever is there and keeps each entry that is an object, so a
   * string or number there, and an entry that is a string, are ignored (a string logs "Invalid scale configuration").
   * @param {Object} options - The config's options
   * @returns {Object} The scale objects by id
   */
  function readScales(options) {
    const scales = {};
    for (const [id, scale] of Object.entries(Object(options.scales || {}))) {
      if (Object.prototype.toString.call(scale) === "[object Object]") scales[id] = scale;
    }
    return scales;
  }

  /**
   * The list that names the categories of a bar or line chart, taken in the order Chart.js's own category scale takes it: the index scale's `labels`
   * option, then `data.xLabels` (`data.yLabels` when the index axis is y), then `data.labels`. Chart.js tests each with `||`, so the first one that
   * is not falsy wins, and an empty list is not falsy: it wins, and names no category. Any other chart type names its categories from `data.labels` alone,
   * as a pie does, and a type that is refused for its type is refused for that whatever its lists hold.
   * @param {string} type - The chart's type
   * @param {Object} data - `config.data`
   * @param {Object|undefined} domainScale - The index axis's scale object, when it has one
   * @param {boolean} horizontal - True when the index axis is y
   * @returns {*} The list as written (undefined when there is none), for readLabels
   */
  function categoryNames(type, data, domainScale, horizontal) {
    if (!XYCHART_KINDS.includes(type)) return data.labels;
    return (domainScale && domainScale.labels) || (horizontal ? data.yLabels : data.xLabels) || data.labels;
  }

  /**
   * The category labels as a new list, read as Chart.js reads them: element 0, 1, 2 and so on up to the array's `length`, by index. The array's own
   * `slice` is never called, so a replaced one (own, on a subclass, or answered by a Proxy) cannot rename the categories. A hole reads as the
   * `undefined` that an explicit `undefined` reads as, and Chart.js draws the two the same way, so both are refused as a label that is not a string.
   * @param {*} labels - `data.labels` of a Chart.js config
   * @returns {Array} A new list
   * @throws {TypeError} When `labels` is neither an array nor a typed array, so the config is refused as malformed
   */
  function readLabels(labels) {
    if (!Array.isArray(labels) && !ArrayBuffer.isView(labels)) throw new TypeError("labels is not a list");
    return Array.from({ length: labels.length }, (_, index) => labels[index]);
  }

  /**
   * A dataset's data as a list: an array, or a typed array, which Chart.js draws as the list of numbers it holds. Null for anything else.
   * @param {Object} dataset - A Chart.js dataset
   * @returns {Array|null} The rows, or null when `data` is not a list
   */
  function dataList(dataset) {
    const data = dataset ? dataset.data : undefined;
    if (readsAsKeyed(data)) return null;
    // Chart.js reads element 0, 1, 2 and so on up to the array's length, and never calls the array's iterator or its methods. A list made here,
    // element by element, is read the same way by everything below, so a replaced iterator, find or filter cannot change what is described.
    if (Array.isArray(data)) return readByIndex(data, undefined);
    if (!ArrayBuffer.isView(data)) return null;
    // The kind comes from the array's own internal slot, so it holds for an array made in another realm (an iframe) and for a subclass.
    // A DataView has no kind and no length, so Chart.js reads no element from it: it is read like any array-like, and is an empty list.
    const store = NARROW_FLOAT_STORES.get(typedArrayName(data));
    return readByIndex(data, store);
  }

  /**
   * The elements of an array or typed array, read as Chart.js reads them: index 0 up to its `length`, by index, with a narrow float array's numbers
   * brought back to the decimals the author wrote.
   * @param {Object} data - An array or typed array
   * @param {Function|undefined} store - Rounds a double to what the same kind of narrow float array stores, or undefined for any other kind
   * @returns {Array} A new list
   */
  function readByIndex(data, store) {
    const length = data.length;
    assertDrawableLength(length);
    if (!store) return Array.from({ length }, (_, index) => data[index]);
    return Array.from({ length }, (_, index) => shortestStored(data[index], store));
  }

  // Chart.js makes one parsed row per element with `new Array(count)`, which throws "Invalid array length" for a count with a fraction, so it draws nothing
  // for a `length` of 0.5 or 2.5. A length that is not a number, or is below zero, parses as an empty list, and a numeric string reads as its number.
  // The first case is refused here as it is there, so a chart that cannot be drawn is not described as the first `floor(length)` values.
  const MAX_ARRAY_LENGTH = 2 ** 32 - 1; // the largest length a JavaScript array can have
  function assertDrawableLength(length) {
    const count = +length; // a BigInt throws here, as it does in Chart.js
    if (count > 0 && (!Number.isInteger(count) || count > MAX_ARRAY_LENGTH)) throw new RangeError("Invalid array length");
  }

  // Chart.js reads `data` as keyed values, one per key and each drawn at a new category, whenever Object.prototype.toString calls it "[object Object]".
  // A typed array whose tag was set to "Object", or whose prototype was moved off TypedArray.prototype, reads that way, so it is keyed data here too.
  const KEYED_TAG = "[object Object]";
  const readsAsKeyed = (data) => Object.prototype.toString.call(data) === KEYED_TAG;

  // The built-in getter behind every typed array's Symbol.toStringTag: it reads the internal slot, so a subclass or another realm cannot change the answer,
  // and it returns undefined for anything that is not a typed array (a DataView).
  const TYPED_ARRAY_TAG_GETTER = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Int8Array.prototype), Symbol.toStringTag).get;
  const typedArrayName = (value) => TYPED_ARRAY_TAG_GETTER.call(value);

  // Typed arrays that store each number with fewer digits than a double, each with the function that rounds a double to what the array would store.
  // Rounding by function means no array is built from the value's own constructor. Float16Array is left out where the runtime has none.
  const NARROW_FLOAT_STORES = new Map(
    [
      ["Float32Array", Math.fround],
      ["Float16Array", typeof Math.f16round === "function" ? Math.f16round : typeof Float16Array === "function" ? storeInFloat16 : null],
    ].filter(([, store]) => store),
  );

  /** Round a double to the nearest half-precision number, for a runtime that has Float16Array but not Math.f16round. */
  function storeInFloat16(value) {
    FLOAT16_SCRATCH[0] = value;
    return FLOAT16_SCRATCH[0];
  }
  const FLOAT16_SCRATCH = typeof Float16Array === "function" ? new Float16Array(1) : null;

  // A double reads back exactly from 17 significant digits, so the search below always ends by then.
  const MAX_SIGNIFICANT_DIGITS = 17;

  /**
   * A short decimal that a narrow float array stores as this same element. A Float32Array holds 0.095 as
   * 0.0949999988079071; read whole, that widened figure would be spoken digit by digit. This rounds the element to
   * 1, 2, 3 ... significant digits and returns the first rounding that the same kind of array stores as the same
   * element: 0.095, the number the author put in, whenever it fits the array's precision. Zero (either sign), NaN
   * and the infinities come back unchanged.
   * @param {number} value - One element, as the typed array returns it
   * @param {Function} store - Rounds a double to the number the same kind of array stores (Math.fround for a Float32Array)
   * @returns {number} The first rounding, by significant digits, that the same kind of array stores as `value`
   */
  function shortestStored(value, store) {
    if (value === 0 || !Number.isFinite(value)) return value;
    // A whole number the array holds is already exact; a shorter decimal would be another whole number (4112 would read 4110).
    if (Number.isInteger(value)) return value;
    for (let digits = 1; digits < MAX_SIGNIFICANT_DIGITS; digits++) {
      const candidate = Number(value.toPrecision(digits));
      if (store(candidate) === value) return candidate;
    }
    return value;
  }

  /** True when a dataset's `data` is an object that is not a list: values keyed by name. */
  function hasKeyedData(dataset) {
    return !!dataset && dataset.data !== null && typeof dataset.data === "object" && dataList(dataset) === null;
  }

  /** True when a dataset's first row is a pair of numbers, the shape of a floating bar. */
  function hasRangeRows(dataset) {
    const rows = dataList(dataset) ?? [];
    return Array.isArray(rows.find((row) => row !== null));
  }

  /** True when a dataset's `data` is present and is neither a list nor an object (a string, a number, a boolean). */
  function hasMalformedData(dataset) {
    const data = dataset ? dataset.data : undefined;
    return data !== undefined && data !== null && typeof data !== "object";
  }

  // ---------------------------------------------------------------------
  // One option, read from every place Chart.js 4.5.1 reads it
  // ---------------------------------------------------------------------

  // The option names Chart.js resolves for each element: Object.keys(Chart.defaults.elements[element]) in 4.5.1, read off the
  // live library. An element resolves these names and no others, so a name not listed is never read for it.
  const ELEMENT_OPTION_NAMES = Object.freeze({
    point: Object.freeze(["borderWidth", "hitRadius", "hoverBorderWidth", "hoverRadius", "pointStyle", "radius", "rotation", "backgroundColor", "borderColor"]),
    line: Object.freeze([
      "borderCapStyle",
      "borderDash",
      "borderDashOffset",
      "borderJoinStyle",
      "borderWidth",
      "capBezierPoints",
      "cubicInterpolationMode",
      "fill",
      "spanGaps",
      "stepped",
      "tension",
      "backgroundColor",
      "borderColor",
    ]),
    bar: Object.freeze(["borderSkipped", "borderWidth", "borderRadius", "inflateAmount", "pointStyle", "backgroundColor", "borderColor"]),
    arc: Object.freeze([
      "borderAlign",
      "borderColor",
      "borderDash",
      "borderDashOffset",
      "borderJoinStyle",
      "borderRadius",
      "borderWidth",
      "offset",
      "spacing",
      "angle",
      "circular",
      "selfJoin",
      "backgroundColor",
    ]),
  });

  // Chart.js reads `hidden` from the dataset alone (Chart.isDatasetVisible), never through the option scopes.
  const DATASET_ONLY_NAMES = Object.freeze(["hidden"]);

  // The types whose controller is Chart.js's DoughnutController (a pie's controller extends it). Its descriptors make `spacing`
  // neither scriptable nor indexable, for the dataset's options and for its arcs alike.
  const DOUGHNUT_FAMILY = Object.freeze(["pie", "doughnut"]);
  const POLAR_AREA = "polarArea";

  // The colours plugin's palette (Chart.js 4.5.1, plugin.colors): border colours, and the same at half opacity for fills.
  const PALETTE_BORDER = Object.freeze(["rgb(54, 162, 235)", "rgb(255, 99, 132)", "rgb(255, 159, 64)", "rgb(255, 205, 86)", "rgb(75, 192, 192)", "rgb(153, 102, 255)", "rgb(201, 203, 207)"]);
  const PALETTE_FILL = Object.freeze(PALETTE_BORDER.map((colour) => colour.replace("rgb(", "rgba(").replace(")", ", 0.5)")));
  const PLUGIN_COLOUR_NAMES = Object.freeze(["backgroundColor", "borderColor"]);
  const PLUGIN_PLACE = "colors plugin";

  /**
   * The value Chart.js 4.5.1 uses for one option of one dataset, read from a plain config the way Chart.js reads it. Nothing in
   * this library calls it yet; it is here so every rule can ask one question in one way.
   *
   * The places, in the order Chart.js tries them (Config.getOptionScopes with datasetScopeKeys or datasetElementScopeKeys), where T
   * is the dataset's own type (`dataset.type`, else `config.type`) and E the element:
   *   a dataset option:  the dataset, dataset.datasets.T, options.datasets.T, options
   *   an element option: the dataset, dataset.datasets.T.elements.E, dataset.datasets.T, dataset.elements.E,
   *                      options.datasets.T.elements.E, options.datasets.T, options.elements.E, options
   * The dataset itself is read BEFORE its own `datasets.T` entry. An element option is tried first under the element's prefixed
   * name (pointRadius for a point's radius) in EVERY place, and only then under its plain name in every place. A place that is
   * not an object (absent, null, 0, a string) holds nothing; the same object reached twice counts once, at its first place.
   * Chart.js's own defaults come after all of these; they are not read here, so no place found means Chart.js's default applies.
   *
   * What a value does, as Chart.js does it (measured):
   *   undefined - holds nothing: the next place is tried.
   *   null      - is a value: it is used, and no later place is tried.
   *   function  - for an option Chart.js treats as scriptable, it is called with `settings.context` and its result is used, even
   *               when the result is undefined (no later place is tried). Without a context it is returned uncalled, `resolved: false`.
   *   list      - for an option Chart.js treats as indexable, a list (or typed array) that is not empty gives its element at
   *               `context.index % length`. Without a context the whole list is returned, `resolved: false`.
   * `hidden` is read from the dataset alone, and returned as written: Chart.js hides the series when it is truthy.
   * The colours plugin's palette is read where the plugin would write it into the dataset (`place: "colors plugin"`).
   *
   * @param {Object} config - A Chart.js config
   * @param {number} datasetIndex - The dataset's index in `config.data.datasets`
   * @param {string} name - The option's plain name (`radius`, not `pointRadius`)
   * @param {Object} [settings] - `element`: "point", "line", "bar" or "arc" for an element's option, absent for the dataset's own;
   *   `context`: what Chart.js would pass a function (its `index` is the item's for a data element, else the dataset's)
   * @returns {{found: boolean, value: *, place: (string|null), key: (string|null), resolved: boolean, notRead: boolean}}
   *   `place` names where the value came from and `key` the name it was found under; `notRead` is true when the element has no
   *   such option, so Chart.js never reads it
   */
  function readOption(config, datasetIndex, name, settings = {}) {
    const { element, context } = settings;
    const datasets = config && config.data && config.data.datasets;
    const dataset = datasets ? datasets[datasetIndex] : undefined;
    // Chart.js replaces a missing or falsy `options` with a new object, so it holds nothing.
    const options = (config && config.options) || {};
    const type = (dataset && dataset.type) || (config && config.type);

    if (DATASET_ONLY_NAMES.includes(name)) {
      const own = dataset ? dataset.hidden : undefined;
      return answer(own !== undefined, own, own !== undefined ? "dataset" : null, own !== undefined ? name : null, true);
    }
    if (element && !(ELEMENT_OPTION_NAMES[element] || []).includes(name)) return { ...answer(false, undefined, null, null, true), notRead: true };

    const places = optionPlaces(dataset, options, type, element);
    const written = PLUGIN_COLOUR_NAMES.includes(name) ? pluginColour(config, options, datasetIndex, name) : undefined;
    // Chart.js tries each prefix in every place before the next prefix: [element, ""] for an element, [""] for the dataset.
    const keys = element ? [element + name.charAt(0).toUpperCase() + name.slice(1), name] : [name];
    for (const key of keys) {
      for (const { scope, place } of places) {
        if (!scope) continue;
        // The colours plugin writes its palette into the dataset itself, under the plain name, over whatever was there.
        const fromPlugin = scope === dataset && key === name && written !== undefined;
        const raw = fromPlugin ? written : scope[key];
        if (raw === undefined) continue;
        return finish(raw, fromPlugin ? PLUGIN_PLACE : place, key, name, type, element, context);
      }
    }
    return answer(false, undefined, null, null, true);
  }

  function answer(found, value, place, key, resolved) {
    return { found, value, place, key, resolved, notRead: false };
  }

  /**
   * The places Chart.js reads, in its order, each with the object found there (or the non-object, which holds nothing).
   * @returns {Array<{scope: *, place: string}>}
   */
  function optionPlaces(dataset, options, type, element) {
    const paths = element ? [`datasets.${type}.elements.${element}`, `datasets.${type}`, `elements.${element}`, ""] : [`datasets.${type}`, ""];
    const places = [];
    const seen = new Set();
    const add = (owner, ownerName, path) => {
      const scope = path ? readPath(owner, path) : owner;
      if (scope === undefined || seen.has(scope)) return;
      seen.add(scope);
      places.push({ scope, place: path ? `${ownerName}.${path}` : ownerName });
    };
    if (dataset) {
      add(dataset, "dataset", "");
      for (const path of paths) add(dataset, "dataset", path);
    }
    for (const path of paths) add(options, "options", path);
    return places;
  }

  // A dotted path read as Chart.js's resolveObjectKey reads it: each step is `value && value[part]`, so a falsy step stops there.
  function readPath(owner, path) {
    let value = owner;
    for (const part of path.split(".")) value = value && value[part];
    return value;
  }

  /** A found value, after Chart.js's two context steps: call a scriptable function, then index an indexable list. */
  function finish(raw, place, key, name, type, element, context) {
    let value = raw;
    if (typeof value === "function" && isScriptable(name, type, element)) {
      if (!context) return answer(true, value, place, key, false);
      value = value(context);
    }
    if (isListLike(value) && value.length && isIndexable(name, type, element)) {
      if (!context || context.index === undefined) return answer(true, value, place, key, false);
      value = value[context.index % value.length];
    }
    return answer(true, value, place, key, true);
  }

  // Chart.js's isArray: an array, or anything whose tag ends "Array]" (every typed array).
  function isListLike(value) {
    if (Array.isArray(value)) return true;
    const tag = Object.prototype.toString.call(value);
    return tag.slice(0, 7) === "[object" && tag.slice(-6) === "Array]";
  }

  // Chart.js's descriptors: the controller's (pie, doughnut) come before the element's (line, arc), and both before the defaults'.
  function isScriptable(name, type, element) {
    if (DOUGHNUT_FAMILY.includes(type)) return name !== "spacing";
    if (element === "line" || element === "arc") return true;
    return !name.startsWith("on");
  }

  function isIndexable(name, type, element) {
    if (DOUGHNUT_FAMILY.includes(type)) return name !== "spacing" && !name.startsWith("borderDash") && !name.startsWith("hoverBorderDash");
    if (element === "line") return name !== "borderDash" && name !== "fill";
    if (element === "arc") return name !== "borderDash";
    return name !== "events";
  }

  /**
   * The colour the colours plugin writes into this dataset under `name`, or undefined when it writes none. The plugin runs unless
   * every plugin is off (`options.plugins: false`), it is off by name (`plugins.colors` false or null), or its `enabled` is falsy;
   * it then writes nothing when a colour is set where it looks (a truthy borderColor or backgroundColor on any dataset, on
   * `options`, or on any `options.elements` entry) unless `forceOverride` is truthy. It reads neither option through a function.
   * Each dataset takes the next palette colour; a pie or doughnut takes one fill per item, a polar area one half-opacity fill per item.
   */
  function pluginColour(config, options, datasetIndex, name) {
    const plugins = options.plugins === undefined ? {} : options.plugins;
    if (plugins === false || plugins === null) return undefined;
    const own = plugins.colors;
    if (own === false || own === null) return undefined;
    const enabled = own && own.enabled !== undefined ? own.enabled : true;
    const force = own && own.forceOverride !== undefined ? own.forceOverride : false;
    if (!enabled) return undefined;
    const datasets = (config.data && config.data.datasets) || [];
    const colourSet = (list) => {
      for (const key in list) if (list[key] && (list[key].borderColor || list[key].backgroundColor)) return true;
      return false;
    };
    const seen = colourSet(datasets) || !!(options.borderColor || options.backgroundColor) || (!!options.elements && colourSet(options.elements));
    if (seen && !force) return undefined;

    let next = 0;
    let found;
    datasets.forEach((dataset, index) => {
      if (!dataset) return;
      const type = dataset.type || config.type;
      const writes = {};
      if (DOUGHNUT_FAMILY.includes(type) || type === POLAR_AREA) {
        // One colour per item, in order. (Chart.js maps over the data list itself; a hole or a typed array is not followed here.)
        const palette = type === POLAR_AREA ? PALETTE_FILL : PALETTE_BORDER;
        const count = isListLike(dataset.data) ? dataset.data.length : 0;
        writes.backgroundColor = Array.from({ length: count }, () => palette[next++ % palette.length]);
      } else {
        writes.borderColor = PALETTE_BORDER[next % PALETTE_BORDER.length];
        writes.backgroundColor = PALETTE_FILL[next % PALETTE_FILL.length];
        next += 1;
      }
      if (index === datasetIndex) found = writes[name];
    });
    return found;
  }

  /**
   * One option as a plain value, for a rule to test. It is `readOption`, with a list resolved at `index` as Chart.js resolves it, and with a
   * function NEVER called: a function's answer depends on a context only Chart.js has, so it is reported as `cannotRead` and the rule refuses.
   * @param {Object} config - A Chart.js config
   * @param {number} datasetIndex - The dataset's index
   * @param {string} name - The option's plain name
   * @param {string} [element] - "point", "line", "bar" or "arc" for an element's option
   * @param {number} [index] - The item's index for a point, bar or arc; the dataset's index for a line or a dataset option
   * @returns {{found: boolean, value: *, cannotRead: boolean}} `found: false` means no place sets it and Chart.js's own default applies
   */
  function readPlainOption(config, datasetIndex, name, element, index) {
    const first = readOption(config, datasetIndex, name, { element });
    if (!first.found) return { found: false, value: undefined, cannotRead: false };
    if (typeof first.value === "function") return { found: true, value: undefined, cannotRead: true };
    if (first.resolved) return { found: true, value: first.value, cannotRead: false };
    const value = readOption(config, datasetIndex, name, { element, context: { index } }).value;
    return typeof value === "function" ? { found: true, value: undefined, cannotRead: true } : { found: true, value, cannotRead: false };
  }

  // ---------------------------------------------------------------------
  // Floors and limits, with one function per test
  // ---------------------------------------------------------------------

  /**
   * The least a mark or a piece of text may be and still count as drawn. Text below a floor counts as not shown; a series below a floor is refused.
   * `PIXEL_RATIO` is the least `devicePixelRatio` whose picture still has a shape.
   */
  const FLOORS = Object.freeze({
    TEXT_SIZE: 6, // pixels
    POINT_RADIUS: 1, // pixels
    LINE_WIDTH: 1, // pixels: the shortest dash that counts (a line's, a border's and a bar's WIDTH is absent only at 0: lineIsBelowFloor)
    OPACITY: 0.2, // a text colour's alpha, 0 to 1
    MARK_OPACITY: 0.05, // a mark's alpha (a bar, a line, a point, an area, a segment): a pale mark still shows
    PIXEL_RATIO: 0.3, // the picture is blurred past reading its text under this, and a plain chart is a little soft at 0.49
  });

  /**
   * The most an option may take before the chart is refused, because past it Chart.js can leave no room for the plot, the names or the legend.
   * Each was checked on a 300 by 300 and a 600 by 400 canvas. `LEGEND_LABEL_PADDING` is 50, not 100: at 100 a
   * 300 pixel pie loses its legend names. `PADDING` and `TITLE_TEXT_SIZE` are set tight enough that a 300 by 150
   * canvas, Chart.js's own shape for a 300 pixel width, keeps a plot at each: 25 pixels high at the padding limits, 34 at a title of 30.
   */
  const LIMITS = Object.freeze({
    PADDING: 25, // pixels: layout, title and subtitle (a 300 by 150 chart keeps a plot)
    TEXT_SIZE: 100, // pixels: legend, axis title and tick text
    TITLE_TEXT_SIZE: 30, // pixels: the chart title and subtitle only
    LEGEND_BOX_WIDTH: 100, // pixels
    LEGEND_LABEL_PADDING: 50, // pixels
    POINT_RADIUS: 20, // pixels
    LINE_WIDTH: 20, // pixels
    GRID_LINE_WIDTH: 20, // pixels
    ANIMATION_MS: 10000, // an animation's delay or duration
    TICK_COUNT: 1000, // `ticks.count`: Chart.js 4.5.1 takes about 10 seconds to draw a million
  });

  /** True for a number that is not NaN or infinite: the only kind of value a floor or limit is tested on. */
  const isPlainNumber = (value) => typeof value === "number" && Number.isFinite(value);

  const textIsBelowFloor = (size) => size < FLOORS.TEXT_SIZE;
  const pointIsBelowFloor = (radius) => radius < FLOORS.POINT_RADIUS;
  // Say "hidden" only where it surely is: a line, a border or a bar's thickness is absent only at a width of 0 or less. One
  // under a pixel is drawn, thin (0.99 and 0.5 were looked at). A dash's own length keeps the one-pixel floor: that is a length, not a width.
  const lineIsBelowFloor = (width) => width <= 0;
  const dashLengthIsBelowFloor = (length) => length < FLOORS.LINE_WIDTH;
  const opacityIsBelowFloor = (alpha) => alpha < FLOORS.OPACITY;
  const markIsBelowFloor = (alpha) => alpha < FLOORS.MARK_OPACITY;
  const pixelRatioIsBelowFloor = (ratio) => ratio < FLOORS.PIXEL_RATIO;
  const paddingIsOverLimit = (padding) => padding > LIMITS.PADDING;
  const textIsOverLimit = (size) => size > LIMITS.TEXT_SIZE;
  const titleTextIsOverLimit = (size) => size > LIMITS.TITLE_TEXT_SIZE;
  const legendBoxIsOverLimit = (width) => width > LIMITS.LEGEND_BOX_WIDTH;
  const legendLabelPaddingIsOverLimit = (padding) => padding > LIMITS.LEGEND_LABEL_PADDING;
  const pointIsOverLimit = (radius) => radius > LIMITS.POINT_RADIUS;
  const lineIsOverLimit = (width) => width > LIMITS.LINE_WIDTH;
  // At this width or over, one line of two or more covers the other's points or the legend's text (looked at by picture).
  const lineCoversPlot = (width) => width >= LIMITS.LINE_WIDTH;
  const gridLineIsOverLimit = (width) => width > LIMITS.GRID_LINE_WIDTH;
  const animationIsOverLimit = (milliseconds) => milliseconds > LIMITS.ANIMATION_MS;
  const tickCountIsOverLimit = (count) => count > LIMITS.TICK_COUNT;

  /**
   * A point under SMALL_POINT.RADIUS pixels counts as seen only when its fill, or a border it draws, is at least SMALL_POINT.OPACITY opaque
   * (the radius floor and the opacity floor met together left 4 faint pixels across three marks).
   */
  const SMALL_POINT = Object.freeze({ RADIUS: 2, OPACITY: 0.5 });

  /**
   * Is a point too small and too faint to see? True for a radius under SMALL_POINT.RADIUS whose fill alpha and border alpha are both under
   * SMALL_POINT.OPACITY. `borderAlpha` is null (or 0) when no border is drawn.
   * @param {number} radius - The point's radius in pixels
   * @param {number|null} fillAlpha - Its fill's alpha, or null when the fill does not count (a stroked style)
   * @param {number|null} borderAlpha - Its border's alpha, or null when it draws no border
   * @returns {boolean}
   */
  function smallPointIsFaint(radius, fillAlpha, borderAlpha) {
    if (!(radius < SMALL_POINT.RADIUS)) return false;
    const strong = (alpha) => typeof alpha === "number" && alpha >= SMALL_POINT.OPACITY;
    return !strong(fillAlpha) && !strong(borderAlpha);
  }

  // ---------------------------------------------------------------------
  // A colour's opacity
  // ---------------------------------------------------------------------

  // The CSS named colours, every one opaque. `transparent` is read apart from these.
  const NAMED_COLOURS = Object.freeze(
    (
      "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral " +
      "cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange " +
      "darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey " +
      "dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo " +
      "ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink " +
      "lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine " +
      "mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose " +
      "moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru " +
      "pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue " +
      "slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen"
    ).split(" "),
  );
  const TRANSPARENT = "transparent";

  // The parts of a colour function this reader takes: a number, a percentage, and (for a hue) a number with an angle unit.
  const NUMBER = "[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?";
  const PERCENT = `${NUMBER}%`;
  const HUE = `${NUMBER}(?:deg|grad|rad|turn)?`;
  const ALPHA = `(${NUMBER}%?)`;
  // Each of the three colour parts, by function: all numbers or all percentages for rgb; a hue and two percentages for hsl.
  const COLOUR_PARTS = Object.freeze({
    rgb: [`${NUMBER}`, `${PERCENT}`].map((part) => [part, part, part]),
    hsl: [[HUE, PERCENT, PERCENT]],
  });
  // The two ways the parts are joined: commas with a fourth part for the alpha, or spaces with the alpha after a slash.
  const COLOUR_FUNCTIONS = Object.freeze(
    Object.entries(COLOUR_PARTS).flatMap(([name, lists]) =>
      lists.flatMap((parts) => [
        new RegExp(`^${name}a?\\(\\s*${parts.join("\\s*,\\s*")}\\s*(?:,\\s*${ALPHA}\\s*)?\\)$`),
        new RegExp(`^${name}a?\\(\\s*${parts.join("\\s+")}\\s*(?:/\\s*${ALPHA}\\s*)?\\)$`),
      ]),
    ),
  );
  const HEX_COLOUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/;
  const HEX_SHORT_WITH_ALPHA = 5; // "#rgba"
  const HEX_LONG_WITH_ALPHA = 9; // "#rrggbbaa"
  const HEX_SHORT_MAX = 15;
  const HEX_LONG_MAX = 255;

  /**
   * The opacity (alpha, 0 to 1) a canvas draws a colour string with, or null when this reader cannot read the string. Null means "cannot read",
   * never "opaque": a rule that gets null must refuse the chart, because a canvas may still draw the colour, and may draw it clear.
   *
   * It reads `rgb()` and `rgba()` with commas or with spaces and a slash, in numbers or in percentages; `hsl()` and `hsla()` the same way, with
   * the saturation and lightness as percentages; `#rgb`, `#rgba`, `#rrggbb` and `#rrggbbaa`; the CSS colour names; and `transparent`. Letter
   * case and outer spaces do not matter. An alpha is a number or a percentage, and is held between 0 and 1 as a canvas holds it.
   *
   * It does not read `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()`, `color()`, `color-mix()`, `calc()`, `none`, a relative colour, a comment,
   * `currentcolor`, a system colour, or a value that is not a string (a gradient, a pattern, a function). Chart.js 4.5.1 draws most of those
   * (measured), which is why they are refused and not taken as opaque.
   * @param {*} colour - A colour as written in a config
   * @returns {number|null} The alpha, or null when the colour cannot be read
   */
  function readColourAlpha(colour) {
    if (typeof colour !== "string") return null;
    const text = colour.trim().toLowerCase();
    if (text === TRANSPARENT) return 0;
    if (NAMED_COLOURS.includes(text)) return 1;
    if (HEX_COLOUR.test(text)) {
      if (text.length === HEX_SHORT_WITH_ALPHA) return Number.parseInt(text.slice(-1), 16) / HEX_SHORT_MAX;
      if (text.length === HEX_LONG_WITH_ALPHA) return Number.parseInt(text.slice(-2), 16) / HEX_LONG_MAX;
      return 1;
    }
    for (const pattern of COLOUR_FUNCTIONS) {
      const match = pattern.exec(text);
      if (!match) continue;
      if (match[1] === undefined) return 1;
      const alpha = match[1].endsWith("%") ? Number.parseFloat(match[1]) / 100 : Number.parseFloat(match[1]);
      return Math.min(1, Math.max(0, alpha));
    }
    return null;
  }

  /** Two colour strings written the same way, letter case and spaces aside. It does not know that "red" and "#f00" are one colour. */
  const sameColourText = (a, b) => typeof a === "string" && typeof b === "string" && a.replace(/\s+/g, "").toLowerCase() === b.replace(/\s+/g, "").toLowerCase();

  // ---------------------------------------------------------------------
  // A colour as a canvas draws it: red, green, blue and alpha
  // ---------------------------------------------------------------------

  // The CSS named colours with their values (CSS Color 4), so one colour in two spellings ("red", "#f00", "rgb(255,0,0)") reads as one colour
  // without a canvas. Checked against a canvas's own reading of every name.
  const NAMED_VALUES = Object.freeze(
    Object.fromEntries(
      (
        "aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 black:000000 blanchedalmond:ffebcd " +
        "blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 chocolate:d2691e coral:ff7f50 " +
        "cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 " +
        "darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 " +
        "darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 " +
        "deeppink:ff1493 deepskyblue:00bfff dimgray:696969 dimgrey:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 " +
        "fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080 green:008000 greenyellow:adff2f grey:808080 " +
        "honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00 " +
        "lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 " +
        "lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 " +
        "lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa " +
        "mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee mediumspringgreen:00fa9a " +
        "mediumturquoise:48d1cc mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead " +
        "navy:000080 oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa palegreen:98fb98 " +
        "paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6 " +
        "purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 " +
        "seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 snow:fffafa " +
        "springgreen:00ff7f steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3 " +
        "white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32"
      )
        .split(" ")
        .map((pair) => pair.split(":")),
    ),
  );
  const CHANNEL_MAX = 255;
  const PERCENT_WHOLE = 100;
  const HUE_TURN_DEGREES = 360;
  const HUE_UNITS = Object.freeze({ deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 });

  /** A hex string of 3, 4, 6 or 8 digits as [r, g, b, a], each channel 0 to 255 and the alpha 0 to 1. */
  function hexToRGBA(text) {
    const digits = text.slice(1);
    const long = digits.length > 4 ? digits : digits.replace(/./g, (d) => d + d);
    const channel = (i) => Number.parseInt(long.slice(i * 2, i * 2 + 2), 16);
    return [channel(0), channel(1), channel(2), long.length === 8 ? channel(3) / CHANNEL_MAX : 1];
  }

  /** A hue, a saturation and a lightness (0 to 1 each, hue in degrees) as red, green and blue, 0 to 255 (the CSS formula). */
  function hslToRGB(hue, saturation, lightness) {
    const h = (((hue % HUE_TURN_DEGREES) + HUE_TURN_DEGREES) % HUE_TURN_DEGREES) / 30;
    const a = saturation * Math.min(lightness, 1 - lightness);
    const f = (n) => {
      const k = (n + h) % 12;
      return (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * CHANNEL_MAX;
    };
    return [f(0), f(8), f(4)];
  }

  /**
   * A colour string as a canvas draws it: [red, green, blue, alpha], each colour 0 to 255 and rounded as a canvas holds it, the alpha 0 to 1.
   * It reads what readColourAlpha reads, and null for the same strings (one it cannot read).
   * @param {*} colour - A colour as written in a config
   * @returns {Array<number>|null}
   */
  function readColourRGBA(colour) {
    const alpha = readColourAlpha(colour);
    if (alpha === null) return null;
    const text = colour.trim().toLowerCase();
    const clamp = (v) => Math.round(Math.min(CHANNEL_MAX, Math.max(0, v)));
    if (text === TRANSPARENT) return [0, 0, 0, 0];
    if (NAMED_VALUES[text]) return [...hexToRGBA(`#${NAMED_VALUES[text]}`).slice(0, 3), 1];
    if (HEX_COLOUR.test(text)) return hexToRGBA(text).map((v, i) => (i < 3 ? clamp(v) : v));
    const parts = /^(rgb|hsl)a?\(\s*([^)]*)\)$/.exec(text);
    if (!parts) return null;
    const values = parts[2].split(/\s*[,/]\s*|\s+/).filter(Boolean).slice(0, 3);
    const number = (part) => Number.parseFloat(part);
    if (parts[1] === "rgb") return [...values.map((part) => clamp(part.endsWith("%") ? (number(part) * CHANNEL_MAX) / PERCENT_WHOLE : number(part))), alpha];
    const unit = /[a-z]+$/.exec(values[0]);
    const hue = number(values[0]) * (unit ? HUE_UNITS[unit[0]] : 1);
    return [...hslToRGB(hue, number(values[1]) / PERCENT_WHOLE, number(values[2]) / PERCENT_WHOLE).map(clamp), alpha];
  }

  /** The 8-bit alpha a canvas keeps for an alpha of 0 to 1. */
  const alphaByte = (alpha) => Math.round(alpha * CHANNEL_MAX);

  /** Two colours a canvas draws the same: the same red, green and blue, and the same alpha to the canvas's 8 bits; both fully clear are one. */
  function sameDrawnColour(a, b) {
    const [x, y] = [readColourRGBA(a), readColourRGBA(b)];
    if (x === null || y === null) return false;
    if (alphaByte(x[3]) === 0 && alphaByte(y[3]) === 0) return true;
    return x[0] === y[0] && x[1] === y[1] && x[2] === y[2] && alphaByte(x[3]) === alphaByte(y[3]);
  }

  // The most a red, green or blue channel may differ for two colours to be told as one. Measured on 36 pictures: a move of 5 can be told
  // apart in neighbouring pie segments with no border, so the step is 2.
  const SAME_COLOUR_STEP = 2;

  /** Two canvas colours [r, g, b, a] a reader cannot tell apart: one opacity, and no channel more than SAME_COLOUR_STEP away. */
  const coloursClose = (a, b) => alphaByte(a[3]) === alphaByte(b[3]) && [0, 1, 2].every((i) => Math.abs(a[i] - b[i]) <= SAME_COLOUR_STEP);

  /**
   * The things drawn in one colour. Each member carries its index, its kind (bar with bar only, and so on) and the colours of what it draws, by
   * part: `{ fill, border }` for a bar, `{ line, points, pointBorders, area }` for a line, scatter or radar series, `{ fill }` for a pie segment. In config order, a member joins the first group in which it is close to every member already there,
   * else it starts a new one, so there are no chains. Two members match when they are of one kind, draw the same parts and each part is close.
   * A member with no part to compare is left out.
   * @param {Array<{index: number, kind: string, colours: Object}|null>} members - in config order; null is a member that is not compared
   * @returns {number[][]} the indexes of each group of two or more
   */
  function groupsInOneColour(members) {
    const parts = (member) => Object.keys(member.colours).sort().join();
    const matches = (a, b) => a.kind === b.kind && parts(a) === parts(b) && Object.keys(a.colours).every((part) => coloursClose(a.colours[part], b.colours[part]));
    const groups = [];
    for (const member of members) {
      if (member === null || Object.keys(member.colours).length === 0) continue;
      const group = groups.find((found) => found.every((other) => matches(other, member)));
      if (group) group.push(member);
      else groups.push([member]);
    }
    return groups.filter((group) => group.length > 1).map((group) => group.map((member) => member.index));
  }

  // Point styles that draw with their border alone, so their fill is not seen.
  const BORDER_ONLY_STYLES = Object.freeze(["cross", "crossRot", "dash", "line", "star"]);
  const UNSET_COLOUR = "rgba(0,0,0,0.1)";
  const UNSET_POINT = Object.freeze({ radius: 3, borderWidth: 1 });

  /**
   * The colours of what a series with a line and points draws, by part, each only where it is drawn: `line` where the caller says a line a reader
   * can see is drawn; `points` (the fill) and `pointBorders` where a point of 1 pixel radius or more is drawn and that part shows; `area` where the
   * series fills under or around its line, at any opacity above 0. Null where a colour or width of a part is a list or a function, or cannot be
   * read, or where `fill` is an object (it can hold two colours): the series is then not compared.
   * @param {Object} config - A Chart.js config
   * @param {number} datasetIndex - The dataset's index
   * @param {{lineShows: boolean, count: number, fillDefault: *}} drawn - whether the line shows, how many points the series has, and the fill a
   *   series of this type has where none is set (radar fills by default; line and scatter do not)
   * @returns {Object|null}
   */
  function drawnColoursOf(config, datasetIndex, { lineShows, count, fillDefault = false }) {
    // A border width written as anything but one number (a list, a function) leaves the series uncompared.
    const widthIsUnread = (element) => {
      const option = readOption(config, datasetIndex, "borderWidth", { element });
      return option.found && !isPlainNumber(option.value);
    };
    const colourOf = (name, element) => {
      const option = readOption(config, datasetIndex, name, { element });
      const value = option.found ? option.value : UNSET_COLOUR;
      return typeof value === "string" ? readColourRGBA(value) : null;
    };
    const plain = (name, index) => {
      const option = readPlainOption(config, datasetIndex, name, "point", index);
      return option.cannotRead ? null : { value: option.found ? option.value : UNSET_POINT[name] };
    };
    const colours = {};
    if (lineShows) {
      colours.line = colourOf("borderColor", "line");
      if (colours.line === null || widthIsUnread("line")) return null;
    }
    const fillOption = readPlainOption(config, datasetIndex, "fill", "line", datasetIndex);
    if (fillOption.cannotRead) return null;
    const area = fillOption.found ? fillOption.value : fillDefault;
    const plugins = config.options && config.options.plugins;
    const fillerIsOff = !!plugins && plugins.filler === false;
    if (!fillerIsOff && count > 1 && area !== false && area !== null && area !== undefined) {
      if (typeof area === "object") return null;
      const colour = colourOf("backgroundColor", "line");
      if (colour === null) return null;
      if (colour[3] > 0) colours.area = colour;
    }
    let point = null;
    for (let index = 0; index < count && point === null; index += 1) {
      const [radius, style] = [plain("radius", index), plain("pointStyle", index)];
      if (radius === null || style === null) return null;
      if (isPlainNumber(radius.value) && !pointIsBelowFloor(radius.value) && style.value !== false) point = { index, style: style.value };
    }
    if (point === null) return colours;
    const [fill, border, width] = [colourOf("backgroundColor", "point"), colourOf("borderColor", "point"), plain("borderWidth", point.index)];
    if (fill === null || border === null || width === null || widthIsUnread("point")) return null;
    if (!BORDER_ONLY_STYLES.includes(point.style) && !markIsBelowFloor(fill[3])) colours.points = fill;
    if (isPlainNumber(width.value) && !lineIsBelowFloor(width.value) && !markIsBelowFloor(border[3])) colours.pointBorders = border;
    return colours;
  }

  /**
   * The colour a canvas shows where `top` is drawn over `under` (source-over), as [r, g, b, a]; null when either cannot be read. Used to
   * compare a border with the fill it is drawn over (a red border at half opacity over a red fill is red).
   */
  function colourOver(top, under) {
    const [t, u] = [readColourRGBA(top), readColourRGBA(under)];
    if (t === null || u === null) return null;
    const alpha = t[3] + u[3] * (1 - t[3]);
    if (alpha === 0) return [0, 0, 0, 0];
    const mix = (i) => Math.round((t[i] * t[3] + u[i] * u[3] * (1 - t[3])) / alpha);
    return [mix(0), mix(1), mix(2), alpha];
  }

  /** Is a border drawn over a fill a colour a reader can tell from the fill: the two as drawn differ? False when either cannot be read. */
  function borderStandsOut(borderColour, fillColour) {
    const over = colourOver(borderColour, fillColour);
    const fill = readColourRGBA(fillColour);
    if (over === null || fill === null) return false;
    return !(over[0] === fill[0] && over[1] === fill[1] && over[2] === fill[2] && alphaByte(over[3]) === alphaByte(fill[3]));
  }

  // ---------------------------------------------------------------------
  // A dash pattern, as a canvas uses it
  // ---------------------------------------------------------------------

  /**
   * How much of a dashed line or border must be drawn for a reader to see it: at least 1 pixel in every 20 of
   * its length (`SEEN`); a dash drawn for 95% or more of its length counts as a solid line where it covers another mark (`SOLID`).
   */
  const DASH_SHARE = Object.freeze({ SEEN: 1 / 20, SOLID: 0.95 });

  /**
   * The dash pattern a canvas strokes with, or null for a solid line. A canvas ignores a list holding a value that is not a finite number of 0
   * or more (the line stays solid); it repeats an odd-length list to make it even; a pattern whose values add to 0 is solid. A round or
   * square cap (`capWidth`, the line's width) adds half the width to each end of every dash, so a dash of 0 draws a dot (a dotted
   * line `[0, 8]` with round caps drew 1,094 pixels).
   * @param {*} dash - A `borderDash` option
   * @param {number} [capWidth] - The line's width when its cap is round or square; 0 for a butt cap
   * @returns {Array<number>|null}
   */
  function readDashPattern(dash, capWidth = 0) {
    if (!Array.isArray(dash) || dash.length === 0) return null;
    if (!dash.every((v) => isPlainNumber(v) && v >= 0)) return null;
    const even = dash.length % 2 === 1 ? [...dash, ...dash] : dash.slice();
    if (even.reduce((sum, v) => sum + v, 0) <= 0) return null;
    if (!(capWidth > 0)) return even;
    // Each dash grows by the cap at both ends, taken from the gaps beside it.
    return even.map((v, i) => (i % 2 === 0 ? v + capWidth : Math.max(0, v - capWidth)));
  }

  /** The share of its length a dash pattern draws: 1 for a solid line. */
  function dashShare(pattern) {
    if (pattern === null) return 1;
    const period = pattern.reduce((sum, v) => sum + v, 0);
    return pattern.reduce((sum, v, i) => sum + (i % 2 === 0 ? v : 0), 0) / period;
  }

  /**
   * Does a dash pattern draw a line a reader can see, read from the pattern alone: its longest dash at least the line floor long, and at least
   * DASH_SHARE.SEEN of its length drawn. A solid line does.
   */
  const dashIsSeen = (pattern) => pattern === null || (pattern.some((v, i) => i % 2 === 0 && !dashLengthIsBelowFloor(v)) && dashShare(pattern) >= DASH_SHARE.SEEN);

  /** Does a dash pattern count as a solid line where it covers another mark? */
  const dashCountsAsSolid = (pattern) => dashShare(pattern) >= DASH_SHARE.SOLID;

  // ---------------------------------------------------------------------
  // Names a reader cannot tell apart
  // ---------------------------------------------------------------------

  // Characters a page draws as nothing or as a space: soft hyphen, joiners and marks of no width, direction marks, the byte order mark.
  const INVISIBLE_CHARACTERS = /[­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ]/g;

  /**
   * A name as a reader hears or reads it: letter case folded, invisible characters taken out, every run of spaces (a no-break space included)
   * one space, the spaces round it gone. Null for a name that is not text or a number, or that is heard as nothing (the builders word a
   * blank name as unlabelled themselves).
   */
  function spokenName(name) {
    if (typeof name !== "string" && typeof name !== "number") return null;
    const heard = String(name).normalize("NFKC").replace(INVISIBLE_CHARACTERS, "").replace(/\s+/g, " ").trim().toLowerCase();
    return heard === "" ? null : heard;
  }

  /**
   * The first two names a reader cannot tell apart: written differently, heard alike (letter case, spaces, invisible characters). Two names
   * written the same are not here: the words tell those apart themselves ("Sales" (series 1)).
   * @param {Array} names - The names, in order
   * @returns {Array<number>|null} [first, second] indexes, or null
   */
  function namesHeardAlike(names) {
    const heard = names.map(spokenName);
    for (let j = 0; j < names.length; j += 1) {
      if (heard[j] === null) continue;
      for (let i = 0; i < j; i += 1) {
        if (heard[i] === heard[j] && String(names[i]) !== String(names[j])) return [i, j];
      }
    }
    return null;
  }

  // The largest clip edge, in pixels, a canvas still draws with (1e35 drew a doughnut whole and 1e40 drew nothing; 2e35
  // and 1e36 drew whole). Measured between: a doughnut, a bar and a line drew whole at 1e37 and 1e38 and drew nothing at 3e38 and above
  // (Chromium 148), so the line is the largest value measured to draw.
  const MAX_CLIP_PIXELS = 1e38;

  /**
   * The smallest side of a padding, read as readPadding reads it: one number, or the object's sides. 0 when not set; null when it cannot be read.
   * A negative side pushes a title or the plot off the canvas. A title or axis title
   * with one is not refused; readTitleBlock and readAxisTitle give it `unseen`, and the front door tells it as a title-not-seen warning.
   */
  function readLeastPadding(padding) {
    if (padding === undefined || padding === null) return 0;
    if (isPlainNumber(padding)) return padding;
    if (typeof padding !== "object" || Array.isArray(padding)) return null;
    let least = 0;
    for (const side of ["top", "right", "bottom", "left", "x", "y"]) {
      const value = padding[side];
      if (value === undefined || value === null) continue;
      if (!isPlainNumber(value)) return null;
      least = Math.min(least, value);
    }
    return least;
  }

  // The four edges a title or an axis can sit on.
  const TITLE_SIDES = Object.freeze(["top", "right", "bottom", "left"]);

  /**
   * The padding on one side, as Chart.js's toPadding reads it: the side's own value, else the `x` or `y` beside it; 0 when none is set; null when
   * the value cannot be read.
   * @param {*} padding - A `padding` option
   * @param {string} side - "top", "right", "bottom" or "left"
   * @returns {number|null}
   */
  function readPaddingSide(padding, side) {
    if (padding === undefined || padding === null) return 0;
    if (isPlainNumber(padding)) return padding;
    if (typeof padding !== "object" || Array.isArray(padding)) return null;
    const pair = side === "top" || side === "bottom" ? "y" : "x";
    const own = padding[side] !== undefined ? padding[side] : padding[pair];
    if (own === undefined || own === null) return 0;
    return isPlainNumber(own) ? own : null;
  }

  /**
   * Does a negative padding move a title's text off the canvas by at least the text's own size? Only the side that moves
   * the text counts. Chart.js 4.5.1 draws the title's middle half a line plus the box's own `padding.top` in from the edge it is laid against,
   * and from the bottom edge by `padding.bottom` for a title or an axis at the bottom (the drawn call's drawnAxisTitle reads it the same way), so
   * a padding on the other side only resizes the box. A padding that cannot be read, or a size that cannot, says nothing.
   * @param {*} padding - The title's `padding` option
   * @param {string} position - Where the title or axis sits: "top", "right", "bottom" or "left"
   * @param {number|null} size - The text's size in pixels, from readFontSize
   * @returns {boolean}
   */
  function paddingMovesTextOff(padding, position, size) {
    if (size === null || !isPlainNumber(size)) return false;
    const moved = readPaddingSide(padding, position === "bottom" ? "bottom" : "top");
    return moved !== null && moved <= -size;
  }

  // ---------------------------------------------------------------------
  // Text Chart.js draws: its size, its colour, and whether a reader can see it
  // ---------------------------------------------------------------------

  // Chart.js's own font size (Chart.defaults.font.size). A chart's `options.font` does not change the size of a title, a legend entry or an axis
  // title (measured in 4.5.1: each stays 12px), so it is not read.
  const DEFAULT_FONT_SIZE = 12;
  const AXIS_TITLE_PADDING_SHARE = 0.5;

  /** What a reading of some text says: it is drawn and can be seen, it is not shown, or the config cannot be trusted to say. */
  const TEXT = Object.freeze({ SHOWN: "shown", NOT_SHOWN: "not-shown", REFUSED: "refused" });

  /** True for an object or an array: something whose properties Chart.js reads as options. */
  const isOptionObject = (value) => value !== null && typeof value === "object";

  /**
   * The size in pixels Chart.js 4.5.1 draws text at, from that text's `font` option, or null when it cannot be read from the config. A font that
   * is not set, or is null, takes Chart.js's own 12 pixels; so does a size that is not set. A string size is read with parseInt, as Chart.js
   * reads it. A font or a size from a function, and a size that is not a number, cannot be read.
   * @param {*} font - A `font` option
   * @returns {number|null} The size, or null
   */
  function readFontSize(font) {
    if (font === undefined || font === null) return DEFAULT_FONT_SIZE;
    if (typeof font !== "object") return null;
    const size = font.size;
    if (size === undefined || size === null) return DEFAULT_FONT_SIZE;
    const read = typeof size === "string" ? Number.parseInt(size, 10) : size;
    return isPlainNumber(read) && read >= 0 ? read : null;
  }

  /**
   * Can a reader see text drawn with this font and colour? REFUSED when the size or the colour cannot be read, or the size is over the limit
   * (text that large can push the plot off the canvas); NOT_SHOWN when the size or the colour's opacity is below its floor; otherwise SHOWN.
   * @param {*} font - The text's `font` option
   * @param {*} colour - The text's colour as written, or undefined when none is set and Chart.js's own opaque grey applies
   * @param {function(number): boolean} [isOverLimit] - The size limit to hold the text to: the general text limit, unless the caller (the chart title) has its own
   * @returns {string} One of TEXT
   */
  function readTextVisibility(font, colour, isOverLimit = textIsOverLimit) {
    const size = readFontSize(font);
    if (size === null || isOverLimit(size)) return TEXT.REFUSED;
    const alpha = colour === undefined ? 1 : readColourAlpha(colour);
    if (alpha === null) return TEXT.REFUSED;
    return textIsBelowFloor(size) || opacityIsBelowFloor(alpha) ? TEXT.NOT_SHOWN : TEXT.SHOWN;
  }

  /**
   * The widest side of a padding, in pixels, as Chart.js reads it: one number for every side, or an object with `top`, `right`, `bottom`,
   * `left`, `x` and `y`. Not set, or null, is 0. Null when it cannot be read (a function, a string, a side that is not a number).
   * @param {*} padding - A `padding` option
   * @returns {number|null} The widest side, or null
   */
  function readPadding(padding) {
    if (padding === undefined || padding === null) return 0;
    if (isPlainNumber(padding)) return padding;
    if (typeof padding !== "object" || Array.isArray(padding)) return null;
    let widest = 0;
    for (const side of ["top", "right", "bottom", "left", "x", "y"]) {
      const value = padding[side];
      if (value === undefined || value === null) continue;
      if (!isPlainNumber(value)) return null;
      widest = Math.max(widest, value);
    }
    return widest;
  }

  /**
   * The chart's title or subtitle, as Chart.js 4.5.1 draws it. `text` is the title's text when a reader can see it, and undefined when it is
   * not drawn, is drawn below a floor, or its `display` comes from a function (Chart.js resolves that; the config cannot say). `refused` is true
   * when the block may be drawn and its padding or text size is over a limit, or its size or colour cannot be read. A title's colour is its own
   * `color` or Chart.js's grey: `options.color` does not reach it (measured). `unseen` is present (true) only for a title drawn with a negative
   * padding side, which lays it off the canvas: its text is kept, and the picture may not show it.
   * @param {Object} options - `config.options`, or an empty object
   * @param {string} key - "title" or "subtitle"
   * @returns {{text: *, refused: boolean, unseen?: boolean}}
   */
  function readTitleBlock(options, key) {
    const absent = { text: undefined, refused: false };
    const block = isOptionObject(options.plugins) ? options.plugins[key] : undefined;
    if (!isOptionObject(block) || !block.display) return absent;
    const padding = readPadding(block.padding);
    // A padding or a text size over its limit does not refuse; it is listed in `oversized` and the front door tells it as a warning.
    // A padding, a size or a colour that cannot be read still refuses.
    if (padding === null) return { text: undefined, refused: true };
    const oversized = [];
    if (paddingIsOverLimit(padding)) oversized.push(key === "title" ? OVERSIZE.TITLE_PADDING : OVERSIZE.SUBTITLE_PADDING);
    const size = readFontSize(block.font);
    if (size !== null && titleTextIsOverLimit(size)) oversized.push(key === "title" ? OVERSIZE.TITLE_TEXT : OVERSIZE.SUBTITLE_TEXT);
    const visibility = readTextVisibility(block.font, block.color, NO_SIZE_LIMIT);
    if (visibility === TEXT.REFUSED) return { text: undefined, refused: true };
    // Text from a function is called by Chart.js; the config holds only its source code, which the words would quote.
    // Refused.
    if (typeof block.text === "function") return { text: undefined, refused: true };
    // A position Chart.js does not lay out ("nowhere", "", null, "TOP", "center", a function) draws no title (measured): not shown.
    const placed = block.position === undefined || TITLE_POSITIONS.includes(block.position);
    const shown = visibility === TEXT.SHOWN && typeof block.display !== "function" && placed;
    // A negative side lays the title out off the canvas. It does not
    // refuse the chart; the title stays in the words and `unseen` says the picture may not show it. A title that is not drawn anyway is not unseen.
    // It is unseen only where the padding on the side that moves the text is negative by at least the text's own size. A title moved by
    // one pixel is still plain to read (-1, -3 and -10 were looked at on the other side), so it is not said to be hidden.
    const unseen = shown && paddingMovesTextOff(block.padding, block.position, size);
    const reading = unseen ? { text: block.text, refused: false, unseen } : { text: shown ? block.text : undefined, refused: false };
    return oversized.length > 0 ? { ...reading, oversized } : reading;
  }

  // Where Chart.js 4.5.1 lays out a chart title or subtitle. Any other `position` draws none ("nowhere", "", null, 0, "center",
  // "chartArea" and "TOP" each drew the chart with no title, pixel for pixel).
  const TITLE_POSITIONS = Object.freeze(["top", "bottom", "left", "right"]);

  /**
   * An axis title, as Chart.js 4.5.1 draws it. It is drawn only when the title's own `display` is truthy (its default is false) and the axis
   * itself is shown (`display` not set, or truthy). `text` is undefined when it is not drawn, is below a floor, or either `display` comes from
   * a function. `refused` is true when the title may be drawn and its text size is over the limit, or its size or colour cannot be read.
   * `unseen` is present (true) only for a title drawn with a negative padding side that can be read, as for readTitleBlock.
   * @param {Object|undefined} scale - One entry of `options.scales`
   * @returns {{text: *, refused: boolean, unseen?: boolean}}
   */
  function readAxisTitle(scale, id) {
    const absent = { text: undefined, refused: false };
    if (!isOptionObject(scale) || !isOptionObject(scale.title)) return absent;
    const title = scale.title;
    const axisShown = scale.display === undefined || !!scale.display;
    if (!title.display || !axisShown) return absent;
    // A text size over its limit does not refuse; it is listed in `oversized`. A size or a colour that cannot be read still refuses.
    const oversized = [];
    const size = readFontSize(title.font);
    if (size !== null && textIsOverLimit(size)) oversized.push(OVERSIZE.AXIS_TITLE_TEXT);
    const visibility = readTextVisibility(title.font, title.color, NO_SIZE_LIMIT);
    if (visibility === TEXT.REFUSED) return { text: undefined, refused: true };
    // Text from a function: the config holds only its source code. Refused.
    if (typeof title.text === "function") return { text: undefined, refused: true };
    const fromFunction = typeof title.display === "function" || typeof scale.display === "function";
    const shown = visibility === TEXT.SHOWN && !fromFunction;
    // A negative side lays the axis title out off the canvas. It does not
    // refuse the chart; the title stays in the words and `unseen` says the picture may not show it. A padding that cannot be read says nothing.
    // As for readTitleBlock, only a padding on the side that moves the text, negative by at least its size.
    const position = TITLE_SIDES.includes(scale.position) ? scale.position : id === "x" ? "bottom" : id === "y" ? "left" : undefined;
    // An axis title is under half seen from half its font size of negative padding (measured by picture: a chart
    // title keeps the whole size).
    // Only `top` and `bottom` move an axis title: Chart.js's scale defaults give its title padding `{ top: 4, bottom: 4 }`, and toPadding reads
    // `y` only for a side that is undefined, which neither then is (drawn: a `y` moves no pixel). A chart title's default is one number, so its `y` counts.
    const sides = isOptionObject(title.padding) ? { top: title.padding.top, bottom: title.padding.bottom } : title.padding;
    const unseen = shown && position !== undefined && paddingMovesTextOff(sides, position, size === null ? null : size * AXIS_TITLE_PADDING_SHARE);
    const reading = unseen ? { text: title.text, refused: false, unseen } : { text: shown ? title.text : undefined, refused: false };
    return oversized.length > 0 ? { ...reading, oversized } : reading;
  }

  /** What a reading's `oversized` list can hold: a part of the chart given more room than its limit allows (the front door names each in a warning). */
  const OVERSIZE = Object.freeze({
    TITLE_TEXT: "title-text",
    TITLE_PADDING: "title-padding",
    SUBTITLE_TEXT: "subtitle-text",
    SUBTITLE_PADDING: "subtitle-padding",
    LEGEND_TEXT: "legend-text",
    LEGEND_BOX: "legend-box",
    LEGEND_PADDING: "legend-padding",
    LAYOUT_PADDING: "layout-padding",
    TICK_TEXT: "tick-text",
    TICK_COUNT: "tick-count",
    GRID_LINES: "grid-lines",
    AXIS_TITLE_TEXT: "axis-title-text",
  });
  /** A size limit that nothing is over: the readers ask readTextVisibility whether a text can be seen, and tell a size over its limit apart. */
  const NO_SIZE_LIMIT = () => false;

  // Where Chart.js 4.5.1 draws a legend. Any other `position` (a word it does not know, "", null, 0) draws no legend text (measured).
  const LEGEND_POSITIONS = Object.freeze(["top", "bottom", "left", "right", "chartArea"]);
  const DEFAULT_LEGEND_BOX_WIDTH = 40;
  const DEFAULT_LEGEND_LABEL_PADDING = 10;

  /**
   * The legend, as Chart.js 4.5.1 draws it. `drawsName` is true only for a legend measured to draw each entry's name where a reader can see
   * it, and false for every other form, because saying less is never false. `refused` is true when the legend may be drawn and an entry's
   * text size, box width or padding, or its colour, cannot be read. `oversized` is present only when the legend may be drawn and a text size, box
   * width or padding is over its limit: the keys of OVERSIZE it names, which the front door tells as warnings.
   *
   * Measured as drawing no legend, or no name: `legend` false or null and `plugins` false (the legend plugin does not run); `display` 0, null,
   * "", NaN or a function; a `position` Chart.js does not know; a `labels.filter` or `labels.generateLabels`; a `maxHeight` or `maxWidth` that
   * is set (a small one cuts the names off, and how small depends on the canvas); text below 6 pixels; and a text colour below the opacity
   * floor. The text colour is `labels.color`, then `options.color`, then Chart.js's grey.
   * @param {Object} config - A Chart.js config
   * @returns {{drawsName: boolean, refused: boolean, oversized?: string[]}}
   */
  function readLegend(config) {
    const NOT_DRAWN = { drawsName: false, refused: false };
    const REFUSED = { drawsName: false, refused: true };
    const options = isOptionObject(config.options) ? config.options : {};
    const plugins = options.plugins === undefined ? {} : options.plugins;
    if (!isOptionObject(plugins)) return NOT_DRAWN;
    const legend = plugins.legend === undefined || plugins.legend === true ? {} : plugins.legend;
    if (!isOptionObject(legend)) return NOT_DRAWN;
    // Chart.js draws the legend when `display` is truthy, and its default is true. A function is resolved by Chart.js and cannot be read here,
    // so the name is not counted, but the legend may still take room: its limits are tested below.
    const display = legend.display;
    if (display !== undefined && !display) return NOT_DRAWN;
    const labels = legend.labels === undefined ? {} : legend.labels;
    if (!isOptionObject(labels)) return NOT_DRAWN;

    const boxWidth = labels.boxWidth === undefined ? DEFAULT_LEGEND_BOX_WIDTH : labels.boxWidth;
    const padding = labels.padding === undefined ? DEFAULT_LEGEND_LABEL_PADDING : labels.padding;
    // A size over a limit does not refuse; it is listed in `oversized` and the front door tells it as a warning. A size that cannot be
    // read still refuses.
    const oversized = [];
    if (!isPlainNumber(boxWidth)) return REFUSED;
    if (legendBoxIsOverLimit(boxWidth)) oversized.push(OVERSIZE.LEGEND_BOX);
    if (!isPlainNumber(padding)) return REFUSED;
    if (legendLabelPaddingIsOverLimit(padding)) oversized.push(OVERSIZE.LEGEND_PADDING);
    const colour = labels.color !== undefined ? labels.color : options.color;
    const textSize = readFontSize(labels.font);
    if (textSize !== null && textIsOverLimit(textSize)) oversized.push(OVERSIZE.LEGEND_TEXT);
    const visibility = readTextVisibility(labels.font, colour, NO_SIZE_LIMIT);
    if (visibility === TEXT.REFUSED) return REFUSED;
    const told = (reading) => (oversized.length > 0 ? { ...reading, oversized } : reading);

    if (typeof display === "function") return told(NOT_DRAWN);
    if (legend.position !== undefined && !LEGEND_POSITIONS.includes(legend.position)) return told(NOT_DRAWN);
    if (legend.maxHeight || legend.maxWidth) return told(NOT_DRAWN);
    if (labels.filter !== undefined || labels.generateLabels !== undefined) return told(NOT_DRAWN);
    return told({ drawsName: visibility === TEXT.SHOWN, refused: false });
  }

  logDebug("Chart.js config reader initialised");

  const api = {
    KIND_BY_TYPE,
    XYCHART_KINDS,
    indexAxesOf,
    readScales,
    categoryNames,
    readLabels,
    dataList,
    readByIndex,
    hasKeyedData,
    hasRangeRows,
    hasMalformedData,
    ELEMENT_OPTION_NAMES,
    readOption,
    readPlainOption,
    FLOORS,
    LIMITS,
    isPlainNumber,
    textIsBelowFloor,
    pointIsBelowFloor,
    lineIsBelowFloor,
    dashLengthIsBelowFloor,
    opacityIsBelowFloor,
    markIsBelowFloor,
    pixelRatioIsBelowFloor,
    paddingIsOverLimit,
    textIsOverLimit,
    titleTextIsOverLimit,
    legendBoxIsOverLimit,
    legendLabelPaddingIsOverLimit,
    pointIsOverLimit,
    lineIsOverLimit,
    lineCoversPlot,
    gridLineIsOverLimit,
    animationIsOverLimit,
    tickCountIsOverLimit,
    SMALL_POINT,
    smallPointIsFaint,
    TITLE_POSITIONS,
    NAMED_COLOURS,
    readColourAlpha,
    sameColourText,
    readColourRGBA,
    sameDrawnColour,
    coloursClose,
    groupsInOneColour,
    drawnColoursOf,
    colourOver,
    borderStandsOut,
    DASH_SHARE,
    readDashPattern,
    dashShare,
    dashIsSeen,
    dashCountsAsSolid,
    spokenName,
    namesHeardAlike,
    MAX_CLIP_PIXELS,
    readLeastPadding,
    readPaddingSide,
    paddingMovesTextOff,
    TEXT,
    isOptionObject,
    readFontSize,
    readTextVisibility,
    readPadding,
    readTitleBlock,
    readAxisTitle,
    readLegend,
    OVERSIZE,
    setLogLevel: function (level) {
      if (typeof level === "number" && level >= 0 && level <= 3) {
        currentLogLevel = level;
        logInfo(`Logging level changed to ${level}`);
      } else {
        logWarn("Invalid log level", level);
      }
    },
  };

  root.ChartDescribeChartJsRead = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
