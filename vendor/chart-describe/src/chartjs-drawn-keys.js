/**
 * The title and legend checks of the drawn-chart call (chartjs-drawn.js): which titles the drawn chart shows and where, whether its legend
 * shows every series name, and whether a reader can tell the legend's keys apart.
 *
 * They read what Chart.js 4.5.1 laid out at its last update (chart.titleBlock, the scales' resolved title options, chart.legend), never the
 * pixels: the pixel check (chartjs-drawn-pixels.js) then counts how much of each title and legend entry these name can be seen. Kept apart
 * from chartjs-drawn.js so that file stays under 2,000 lines. A legend key's fill is
 * read only where its point style draws one, and every legend entry must differ from every other.
 *
 * The size the page shows a canvas at is the drawn-chart call's, set once per call: each function that tests a size takes it as `scale`,
 * shown pixels per layout pixel.
 *
 * It reads ChartDescribeChartJsRead (chartjs-read.js) and ChartDescribeChartJsDrawnPixels (chartjs-drawn-pixels.js) when a function runs,
 * never when the file loads (in Node it falls back to require). It exports itself as window.ChartDescribeChartJsDrawnKeys. Load it after
 * chartjs-drawn-pixels.js and before chartjs-drawn.js.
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
      console.error(`[Chart Describe ChartJs Drawn Keys] ERROR: ${message}`, ...args);
    }
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Chart Describe ChartJs Drawn Keys] WARN: ${message}`, ...args);
    }
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Chart Describe ChartJs Drawn Keys] INFO: ${message}`, ...args);
    }
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Chart Describe ChartJs Drawn Keys] DEBUG: ${message}`, ...args);
    }
  }

  // ---------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------

  // How close two pixel readings must be to count as one place. Half a pixel: closer than that, a canvas draws them on one pixel.
  const SAME_PIXEL = 0.5;
  // Chart.js's own line height for text (toFont: 1.2 times the size).
  const LINE_HEIGHT = 1.2;
  // The least share of its natural width a line of text may be squeezed to and still be read (Chart.js narrows a title to fit;
  // 120 characters on a 300 px canvas could still be read, 200 could not). A judgement between those two measurements.
  const MIN_TEXT_SQUEEZE = 0.3;
  // Point styles Chart.js draws as lines only: with no border they draw nothing, whatever their fill. A legend key
  // drawn in one of them has no fill to tell it from another.
  const STROKED_STYLES = Object.freeze(["cross", "crossRot", "dash", "line", "star"]);
  // The fill read for a legend key drawn as a picture (an image or canvas point style): every such key reads as this one value, so two of
  // them are alike, and one differs from any coloured key (two keys drawn as one green tile read as red and blue).
  const PICTURE_KEY = Object.freeze({ picture: true });
  // The sides of the canvas a scale's title can sit on.
  const SIDES = Object.freeze(["top", "bottom", "left", "right"]);

  // ---------------------------------------------------------------------
  // The files this one uses, resolved AT CALL TIME and never cached
  // ---------------------------------------------------------------------

  function load(globalName, file) {
    if (root[globalName]) return root[globalName];
    if (typeof require === "function") return require(file);
    throw new Error(`${globalName} is not loaded`);
  }
  const readCore = () => load("ChartDescribeChartJsRead", "./chartjs-read.js");
  const pixelsCore = () => load("ChartDescribeChartJsDrawnPixels", "./chartjs-drawn-pixels.js");

  const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
  const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value) && !ArrayBuffer.isView(value);

  /** The visible datasets' metas, with their indexes. */
  function visibleMetas(chart) {
    return chart.config.data.datasets.map((_, index) => ({ index, meta: chart.getDatasetMeta(index) })).filter(({ index }) => chart.isDatasetVisible(index));
  }

  // ---------------------------------------------------------------------
  // Colours as a canvas draws them
  // ---------------------------------------------------------------------

  /**
   * How far apart two colours read as a canvas draws them (two colours differ only when one channel differs by
   * SEEN_STEP of 255 or more, compared as drawn): the largest difference in any channel, laid over white and over black. `null` when either
   * cannot be read (a gradient, a pattern, a spelling the shared reader does not know).
   */
  function colourStep(a, b) {
    const [x, y] = [readCore().readColourRGBA(a), readCore().readColourRGBA(b)];
    if (x === null || y === null) return null;
    let most = 0;
    for (const ground of [0, 255]) {
      for (let c = 0; c < 3; c += 1) {
        const [px, py] = [x[c] * x[3] + ground * (1 - x[3]), y[c] * y[3] + ground * (1 - y[3])];
        most = Math.max(most, Math.abs(px - py));
      }
    }
    return most;
  }

  /** Two colours a canvas draws as one: no channel differs by SEEN_STEP of 255. Unreadable colours are not the same. */
  const sameDrawn = (a, b) => {
    const step = colourStep(a, b);
    return step !== null && step < pixelsCore().SEEN_STEP;
  };

  // ---------------------------------------------------------------------
  // Text the drawn chart shows
  // ---------------------------------------------------------------------

  /** The size a resolved font is drawn at: its own, else Chart.js's default (Chart.defaults.font, a published static), else null. */
  function fontSizeOf(chart, font) {
    const Chart = chart.constructor;
    const defaultSize = Chart && Chart.defaults && Chart.defaults.font ? Chart.defaults.font.size : null;
    if (font && isFiniteNumber(font.size)) return font.size;
    return isFiniteNumber(defaultSize) ? defaultSize : null;
  }

  /**
   * Can a reader see text drawn with this resolved font and colour: at or above the text floor (in shown pixels: `scale` is shown pixels per
   * layout pixel), in a colour at or above the opacity floor? A font that sets no size is drawn at Chart.js's own default size. Not the
   * chart's `options.font`: it does not reach a title, a legend entry or an axis title (measured: a radar with
   * `options.font.size` 1 drew its legend text as the plain chart does). A font or colour that is still a function could not be read, and
   * does not count as seen.
   */
  function textShows(chart, scale, font, colour) {
    const { opacityIsBelowFloor, FLOORS, readColourAlpha } = readCore();
    if (typeof font === "function" || typeof colour === "function") return false;
    const size = fontSizeOf(chart, font);
    if (size === null || size < FLOORS.TEXT_SIZE / scale) return false;
    const alpha = readColourAlpha(colour);
    return alpha !== null && !opacityIsBelowFloor(alpha);
  }

  /** A padding option as Chart.js reads it (toPadding): one number for every side, or an object of sides (`x` and `y` for two). */
  function paddingSides(padding) {
    if (isFiniteNumber(padding)) return { top: padding, right: padding, bottom: padding, left: padding };
    const p = isPlainObject(padding) ? padding : {};
    const side = (name, pair) => (isFiniteNumber(p[name]) ? p[name] : isFiniteNumber(p[pair]) ? p[pair] : 0);
    return { top: side("top", "y"), right: side("right", "x"), bottom: side("bottom", "y"), left: side("left", "x") };
  }

  /** The height of one line of text in a resolved font: its size times its line height (Chart.js's toFont; 1.2 when it sets none). */
  function lineHeightOf(chart, font) {
    const size = fontSizeOf(chart, font);
    const own = isPlainObject(font) ? font.lineHeight : undefined;
    if (size === null) return null;
    if (isFiniteNumber(own)) return size * own;
    const read = typeof own === "string" ? /^([0-9.]+)(px|%)?$/.exec(own.trim()) : null;
    if (read) return read[2] === "px" ? Number(read[1]) : read[2] === "%" ? (size * Number(read[1])) / 100 : size * Number(read[1]);
    return size * LINE_HEIGHT;
  }

  /** Is a box wholly on the canvas (half a pixel either way)? */
  const onCanvas = (chart, box) => box.left >= -SAME_PIXEL && box.top >= -SAME_PIXEL && box.right <= chart.width + SAME_PIXEL && box.bottom <= chart.height + SAME_PIXEL;

  /**
   * How far Chart.js squeezes a line of text to fit `room` pixels: the room over the text's natural width, 1 when it fits. Chart.js passes a
   * maxWidth to the canvas, which narrows the letters. Measured on the chart's own context, which is saved and restored.
   */
  function squeezeOf(chart, font, text, room) {
    const ctx = chart.ctx;
    if (!ctx || typeof ctx.measureText !== "function" || !isFiniteNumber(room)) return 1;
    const Chart = chart.constructor;
    const base = (Chart && Chart.defaults && Chart.defaults.font) || {};
    const f = { ...base, ...(isPlainObject(font) ? font : {}) };
    const size = fontSizeOf(chart, f);
    ctx.save();
    try {
      ctx.font = `${f.style || "normal"} ${f.weight || "normal"} ${size}px ${f.family || "sans-serif"}`;
      const lines = Array.isArray(text) ? text : [text];
      const widest = Math.max(...lines.map((line) => ctx.measureText(String(line)).width));
      return widest > room ? room / widest : 1;
    } finally {
      ctx.restore();
    }
  }

  /**
   * The chart title as Chart.js laid it out at its last update (chart.titleBlock, UNPUBLISHED_READINGS in chartjs-drawn.js): `shown` when it
   * is displayed at a position Chart.js lays out, in a box with room, in text a reader can see and not squeezed past reading; `text` is what
   * it drew.
   */
  function drawnTitle(chart, scale) {
    const block = chart.titleBlock;
    const none = { shown: false, text: undefined };
    if (!block || !block.options || !block.options.display) return none;
    const options = block.options;
    const box = [block.left, block.top, block.width, block.height];
    if (!readCore().TITLE_POSITIONS.includes(options.position) || !box.every(isFiniteNumber) || !(block.width > 0) || !(block.height > 0)) return none;
    // The title's LAYOUT BOX need not sit on the canvas. A negative padding lays that box out above, below or left
    // of it, but the text is drawn in from the box's edge by the padding (a box one pixel out still showed the whole title).
    // The pixel check counts how much of the text the picture shows (titlesToCheck, `titlesUnseen`: under half), so it decides, with no fixed limit.
    if (!textShows(chart, scale, options.font, options.color)) return { shown: false, text: options.text };
    const room = options.position === "left" || options.position === "right" ? block.height : block.width;
    if (squeezeOf(chart, options.font, options.text, room) < MIN_TEXT_SQUEEZE) return { shown: false, text: options.text };
    return { shown: true, text: options.text };
  }

  /**
   * An axis title as Chart.js laid it out (the scale's resolved options, read at its last update): `shown` when the axis and its title are
   * displayed in text a reader can see, not squeezed past reading; `text` is what it drew.
   */
  function drawnAxisTitle(chart, scale, id) {
    const axis = chart.scales ? chart.scales[id] : undefined;
    const none = { shown: false, text: undefined };
    if (!axis || !axis.options || axis.options.display === false) return none;
    const title = axis.options.title;
    if (!title || !title.display) return none;
    if (!textShows(chart, scale, title.font, title.color)) return { shown: false, text: title.text };
    // The title's line need not sit wholly on the canvas by a fixed half-pixel test. Chart.js (Scale.drawTitle)
    // puts its middle half a line plus its padding in from the scale's outer edge (seen: the y title at -17.8 px, the x title below the canvas),
    // but with a padding of -1 and -4 the title was whole. The pixel check counts how much of it shows (`titlesUnseen`: under half).
    const horizontal = !!(axis.isHorizontal && axis.isHorizontal());
    const room = horizontal ? axis.width : axis.height;
    if (squeezeOf(chart, title.font, title.text, room) < MIN_TEXT_SQUEEZE) return { shown: false, text: title.text };
    return { shown: true, text: title.text };
  }

  // ---------------------------------------------------------------------
  // The legend the drawn chart shows
  // ---------------------------------------------------------------------

  /**
   * Does the drawn chart's legend show every series name where a reader can see it? Its resolved `display`; its box placed; each entry's
   * resolved text colour; the resolved label font; and each entry's own box (legendHitBoxes, UNPUBLISHED_READINGS in chartjs-drawn.js)
   * wholly inside the legend's box, which Chart.js clips the legend to, and on the canvas.
   */
  function legendShowsNames(chart, scale) {
    const legend = chart.legend;
    if (!legend || !legend.options || !legend.options.display) return false;
    const box = { left: legend.left, top: legend.top, right: legend.left + legend.width, bottom: legend.top + legend.height };
    if (![box.left, box.top, box.right, box.bottom].every(isFiniteNumber)) return false;
    const labels = legend.options.labels || {};
    const items = legend.legendItems || [];
    const hits = legend.legendHitBoxes || [];
    if (items.length === 0 || hits.length !== items.length) return false;
    // Every series the words name needs its own entry: a filter or generateLabels, a page-wide one included, can drop one.
    const entered = new Set(items.map((item) => item.datasetIndex));
    if (!visibleMetas(chart).every(({ index }) => entered.has(index))) return false;
    return items.every((item, index) => {
      if (!textShows(chart, scale, labels.font, item.fontColor)) return false;
      const hit = hits[index];
      const edges = [hit.left, hit.top, hit.left + hit.width, hit.top + hit.height];
      if (!edges.every(isFiniteNumber)) return false;
      const inLegend = edges[0] >= box.left - SAME_PIXEL && edges[1] >= box.top - SAME_PIXEL && edges[2] <= box.right + SAME_PIXEL && edges[3] <= box.bottom + SAME_PIXEL;
      const inCanvas = edges[0] >= -SAME_PIXEL && edges[1] >= -SAME_PIXEL && edges[2] <= chart.width + SAME_PIXEL && edges[3] <= chart.height + SAME_PIXEL;
      return inLegend && inCanvas;
    });
  }

  /** Two key colours a reader cannot tell apart: two strings a canvas draws within SEEN_STEP, or the very same value (null for none). */
  const sameKey = (a, b) => (typeof a === "string" && typeof b === "string" ? sameDrawn(a, b) : a === b);

  /**
   * One legend entry's key as drawn: { fill, border }, each a colour or null where none is drawn.
   *
   * Read from `chart.legend.legendItems` (published: LegendElement.legendItems, dist/types/index.d.ts:2372; LegendItem's fillStyle, lineWidth,
   * strokeStyle and pointStyle, :2306, :2346, :2351) as Chart.js 4.5.1's legend draws it: the box filled in `fillStyle`, then, unless
   * `lineWidth` is 0, stroked in `strokeStyle` (an unset colour is Chart.defaults.color, an unset width 1). With `usePointStyle` the key is the
   * entry's point style, and a stroked style (a cross, a star, a dash, a line) draws no fill at all, so its fill is not read (two
   * grey crosses with red and blue fills look alike). A border counts only where it is drawn, and only where it differs from its own fill by
   * SEEN_STEP (a border in its fill's colour adds nothing a reader can use); a stroked style's stroke is all of its key. A picture point style
   * is one picture key, a point style of false no key, and a plain box (`box`, its laid-out size) stroked at least as wide as its smaller
   * side is its border alone, and so is a round key stroked as wide as its diameter.
   */
  function legendKeyOf(chart, item, usePointStyle, box) {
    const Chart = chart.constructor;
    const unset = Chart && Chart.defaults ? Chart.defaults.color : undefined;
    // A point style that is a picture is drawn with drawImage, neither filled nor stroked: one picture key, whatever its
    // colours. A point style of false is drawn as an empty path (Chart.js 4.5.1 drawPoint, `case false`): no key at all.
    if (usePointStyle && item.pointStyle === false) return { fill: null, border: null };
    if (usePointStyle && isPicture(item.pointStyle)) return { fill: PICTURE_KEY, border: null };
    const strokedOnly = !!usePointStyle && STROKED_STYLES.includes(item.pointStyle);
    const fill = strokedOnly ? null : item.fillStyle === undefined ? unset : item.fillStyle;
    const width = item.lineWidth === undefined ? 1 : item.lineWidth;
    // Chart.js strokes whenever the width is not 0; a width the canvas cannot take leaves its earlier width in force, so it still strokes.
    const stroked = isFiniteNumber(width) ? width > 0 : true;
    const stroke = item.strokeStyle === undefined ? unset : item.strokeStyle;
    // A plain box is filled, then stroked centred on its edge, so a stroke as wide as the box's smaller side covers the whole fill
    // and the border is the whole key.
    // A round key is drawn at radius `boxHeight * SQRT2 / 2` (Chart.js 4.5.1's legend: drawOptions.radius), so a stroke as wide as its
    // diameter covers the whole fill too. Any fill left, however thin, is part of the key.
    if (!usePointStyle && stroked && box && isFiniteNumber(width) && width >= Math.min(box.width, box.height)) return { fill: null, border: stroke };
    if (usePointStyle && item.pointStyle === "circle" && stroked && box && isFiniteNumber(width) && width >= box.height * Math.SQRT2) return { fill: null, border: stroke };
    return { fill, border: stroked && (fill === null || !sameKey(stroke, fill)) ? stroke : null };
  }

  /** A point style Chart.js draws as a picture (drawImage): an image or a canvas (Chart.js 4.5.1 drawPoint tests their toString). */
  function isPicture(style) {
    if (!style || typeof style !== "object") return false;
    const kind = Object.prototype.toString.call(style);
    return kind === "[object HTMLImageElement]" || kind === "[object HTMLCanvasElement]";
  }

  /**
   * The size of a plain legend box as Chart.js 4.5.1 lays it out (Legend's box size: `boxWidth`, and `boxHeight` or the label font's size
   * where unset), or null where it cannot be read.
   */
  function legendBoxOf(chart, labels) {
    const size = fontSizeOf(chart, labels.font);
    const width = isFiniteNumber(labels.boxWidth) ? labels.boxWidth : size;
    const height = isFiniteNumber(labels.boxHeight) ? labels.boxHeight : size;
    return isFiniteNumber(width) && isFiniteNumber(height) ? { width, height } : null;
  }

  /**
   * Can a reader tell the legend's entries apart? A legend with two or more entries names the
   * series, but gives nobody a key to match a name with a line unless each entry has its own colour beside it: a box of no width or height
   * (`boxWidth: 0`) draws none, and boxes drawn alike say nothing. A legend of one entry has nothing to tell apart. Two keys differ when their
   * fills differ by SEEN_STEP, or their borders do (a border drawn on one and not on the other is a difference); a width alone does not tell
   * two keys apart. EVERY entry must differ from every other (three entries of
   * which two are alike would pass if only the first were asked).
   */
  function legendEntriesTold(chart, scale = 1) {
    const pairs = legendKeysAlikePairs(chart, scale);
    return pairs !== null && pairs.length === 0;
  }

  /**
   * The pairs of entries, by dataset index, whose keys look alike. Null when the legend gives no keys to compare them by (no box, or a key with
   * nothing drawn).
   * @returns {number[][]|null}
   */
  function legendKeysAlikePairs(chart, scale = 1) {
    const legend = chart.legend;
    const items = legend && Array.isArray(legend.legendItems) ? legend.legendItems : [];
    if (items.length < 2) return [];
    const labels = (legend.options && legend.options.labels) || {};
    // A point style draws the entry's mark at the box's width; a plain box needs both its width and its height.
    if (!labels.usePointStyle && (labels.boxWidth === 0 || labels.boxHeight === 0)) return null;
    if (labels.usePointStyle && labels.boxWidth === 0) return null;
    const box = legendBoxOf(chart, labels);
    const keys = items.map((item) => legendKeyOf(chart, item, labels.usePointStyle, box));
    // A key with nothing drawn (a stroked point style with no stroke) is no key.
    if (keys.some((key) => key.fill === null && key.border === null)) return null;
    const sameBorder = (a, b) => (a === null || b === null ? a === b : sameKey(a, b));
    // Two fills of one opacity are compared by their own colours, as `same-colour` compares them: a faint red and a faint blue are two keys,
    // though each lies close to the page behind it.
    const sameFill = (a, b) => {
      const { readColourRGBA, coloursClose } = readCore();
      const [x, y] = [readColourRGBA(a), readColourRGBA(b)];
      const opacity = (colour) => Math.round(colour[3] * 255);
      if (x !== null && y !== null && opacity(x) === opacity(y)) return opacity(x) === 0 || coloursClose(x, y);
      return sameKey(a, b);
    };
    const alike = (a, b) => sameFill(a.fill, b.fill) && sameBorder(a.border, b.border);
    const pairs = [];
    for (let i = 0; i < keys.length; i += 1) {
      for (let j = i + 1; j < keys.length; j += 1) if (alike(keys[i], keys[j])) pairs.push([items[i].datasetIndex, items[j].datasetIndex]);
    }
    return pairs;
  }

  // ---------------------------------------------------------------------
  // The titles the pixel check counts
  // ---------------------------------------------------------------------

  /**
   * The titles the words name and the drawn chart shows (so the model has not already left them out), each with where Chart.js drew it, for
   * the pixel check to count against its picture: the chart title (chart.titleBlock) and each axis title (its scale's
   * box). A subtitle is checked by no one: the words never mention one. `claims` and `overrides` are chartjs-drawn.js's.
   * @returns {Array<{key: string, text: (string|string[]), box: Object, positional: boolean}>}
   */
  const TITLE_CHECK_LEAST_RATIO = 0.5;
  function titlesToCheck(chart, scale, claims, overrides) {
    // Under half a canvas pixel per page pixel the picture is soft but readable and a count of its text's pixels says
    // nothing, so no title is checked; under 0.3 the settings already say it is drawn too blurred to read.
    if (chart.currentDevicePixelRatio < TITLE_CHECK_LEAST_RATIO) return [];
    // Chart.js (Title.draw) puts a title's text `padding.top` plus half a line in from its box's top edge (a left title from the left edge, a
    // right one from the right edge), whatever the bottom padding is. With a negative bottom padding the box is shorter than that, so the text
    // is drawn past it and a check of the box alone found none of it (a title at top 10, bottom -10 was plain to see).
    // The box checked is widened to hold the line or lines where they are drawn.
    const found = [];
    const boxOf = (block) => ({ left: block.left, top: block.top, right: block.left + block.width, bottom: block.top + block.height });
    const titleBoxOf = (of, box) => {
      const options = of.titleBlock.options;
      const base = (of.constructor && of.constructor.defaults && of.constructor.defaults.font) || {};
      const font = { ...base, ...(isPlainObject(options.font) ? options.font : {}) };
      const pad = options.padding;
      const top = isPlainObject(pad) ? (pad.top !== undefined ? pad.top : pad.y) : pad;
      const from = top === undefined || top === null ? 0 : Number(top);
      const lines = Array.isArray(options.text) ? options.text.length : 1;
      const height = lineHeightOf(of, font);
      const to = height === null ? NaN : from + lines * height;
      if (!isFiniteNumber(from) || !isFiniteNumber(to)) return box;
      if (options.position === "left") return { ...box, left: Math.min(box.left, box.left + from), right: Math.max(box.right, box.left + to) };
      if (options.position === "right") return { ...box, left: Math.min(box.left, box.right - to), right: Math.max(box.right, box.right - from) };
      return { ...box, top: Math.min(box.top, box.top + from), bottom: Math.max(box.bottom, box.top + to) };
    };
    if (claims.title !== null && !overrides.title) {
      const title = drawnTitle(chart, scale);
      if (title.shown) found.push({ key: "title", text: title.text, box: titleBoxOf(chart, boxOf(chart.titleBlock)), positional: true });
    }
    // An axis's box can miss its title: a negative padding shrinks the box (to less than nothing) while the text stays where Chart.js
    // draws it (Scale.drawTitle), its first line half a line plus `padding.top` in from the axis's outer edge, or for a bottom axis half a line
    // plus `padding.bottom` and the lines after the first. So the box checked is the axis's box widened to hold the line or lines there.
    const axisBoxOf = (of) => {
      const box = { left: Math.min(of.left, of.right), top: Math.min(of.top, of.bottom), right: Math.max(of.left, of.right), bottom: Math.max(of.top, of.bottom) };
      const { position, options } = of;
      if (!SIDES.includes(position)) return box;
      const title = options.title;
      const base = (chart.constructor && chart.constructor.defaults && chart.constructor.defaults.font) || {};
      const height = lineHeightOf(chart, { ...base, ...(isPlainObject(title.font) ? title.font : {}) });
      if (height === null) return box;
      const side = position === "bottom" ? "bottom" : "top";
      const pad = title.padding;
      const value = isPlainObject(pad) ? (pad[side] !== undefined ? pad[side] : pad.y) : pad;
      const from = Number(value) || 0;
      const lines = Array.isArray(title.text) ? title.text.length : 1;
      const after = (lines - 1) * height;
      const inwards = height / 2 + from + (position === "bottom" ? after : 0);
      // The first line's middle, then the last's: the lines after the first run down, or leftwards on a right axis.
      const outer = position === "left" || position === "top" ? 1 : -1;
      const first = of[position] + outer * inwards;
      const last = first + (position === "right" ? -after : after);
      const [low, high] = [Math.min(first, last) - height / 2, Math.max(first, last) + height / 2];
      if (position === "left" || position === "right") return { ...box, left: Math.min(box.left, low), right: Math.max(box.right, high) };
      return { ...box, top: Math.min(box.top, low), bottom: Math.max(box.bottom, high) };
    };
    // An axis title is drawn rotated on a side axis, so the position of its text on the canvas is not tested: it is matched by its words.
    const axis = (id, said, key) => {
      if (said === null || said === undefined || overrides[key]) return;
      const drawn = drawnAxisTitle(chart, scale, id);
      if (drawn.shown) found.push({ key, text: drawn.text, box: axisBoxOf(chart.scales[id]), positional: false });
    };
    if (claims.family === "cartesian") {
      const [domainId, valueId] = claims.model.orientation === "horizontal" ? ["y", "x"] : ["x", "y"];
      axis(domainId, claims.domainTitle, "domainTitle");
      axis(valueId, claims.valueTitle, "valueTitle");
    }
    if (claims.family === "scatter") {
      axis("x", claims.shape.xAxis.title, "xTitle");
      axis("y", claims.shape.yAxis.title, "yTitle");
    }
    return found;
  }

  logDebug("Chart.js drawn-chart title and legend checks initialised");

  const api = {
    colourStep,
    sameDrawn,
    fontSizeOf,
    textShows,
    paddingSides,
    lineHeightOf,
    onCanvas,
    squeezeOf,
    drawnTitle,
    drawnAxisTitle,
    legendShowsNames,
    legendKeyOf,
    legendEntriesTold,
    legendKeysAlikePairs,
    titlesToCheck,
    TITLE_CHECK_LEAST_RATIO,
    STROKED_STYLES,
    setLogLevel: function (level) {
      if (typeof level === "number" && level >= 0 && level <= 3) {
        currentLogLevel = level;
        logInfo(`Logging level changed to ${level}`);
      } else {
        logWarn("Invalid log level", level);
      }
    },
  };

  root.ChartDescribeChartJsDrawnKeys = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
