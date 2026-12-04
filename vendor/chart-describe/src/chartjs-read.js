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
