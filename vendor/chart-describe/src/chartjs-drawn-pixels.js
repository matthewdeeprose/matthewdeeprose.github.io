/**
 * The pixel check for the drawn-chart call (chartjs-drawn.js): can each series, pie or doughnut segment, legend entry and radar axis name
 * be seen on the canvas?
 *
 * describeChart(chart) checks the words against the settings Chart.js laid out. This file answers the one question those settings cannot:
 * what the canvas actually shows. It redraws the chart (chart.draw()) with ONE thing left out at a time and counts the pixels that move;
 * a thing that moves too few is not seen. This covers every painter at once, including ones nobody has listed and anything a plugin paints.
 *
 * - A series (bar, line, scatter, radar) is left out by `meta.visible = false`, which removes it and its own fill from one redraw
 *   (dist/types/index.d.ts:448). A pie or doughnut segment is left out by taking it out of `meta.data` for one redraw. A legend entry's text
 *   a radar axis name's and a title's are left out by shadowing fillText and strokeText on the 2D context for one redraw.
 * - Each thing is also drawn ALONE: every other series and segment, the legend, the titles and the scales left out (each
 *   box's draw and a scale's draw methods shadowed; chart.boxes), or, for a piece of text, every other piece of text and every fill, stroke,
 *   rectangle and image silenced. What it moves alone is what its count on the chart is held against.
 * - Seen means at least SEEN_SHOWN_PIXELS shown square pixels move by SEEN_STEP of 255 or more in a channel, laid over white and over black,
 *   against both the canvas as the page holds it and a plain redraw; for a series or segment, at least SEEN_SHARE_ALONE (10%) of what it
 *   moves alone, a series with a fill held to its line and points with the fill left out; for a name, legend
 *   entry or title at least NAME_SHARE_ALONE (half) of it and of its height. A series whose every pixel that shows lies within one shown
 *   pixel of a series drawn over it is a sliver and is not seen. The floor in backing pixels is SEEN_SHOWN_PIXELS times the larger of
 *   the backing pixels per shown pixel (across and down), squared, so the device pixel ratio and the size the page shows the canvas both move
 *   it. Series and segments are counted over the plot area, legend entries, names and titles over their own box.
 * - A chart still animating, a canvas the page painted on, and a canvas tainted by a cross-origin image are refused. The canvas's pixels
 *   come back exactly, whatever happens (putImageData of the snapshot, in a `finally`).
 * - Every plugin's draw hooks run again for each redraw, and Chromium logs its "willReadFrequently" warning once the canvas has been read
 *   back repeatedly: both are visible to a page.
 *
 * It needs a canvas Chart.js has drawn on. It exports itself as window.ChartDescribeChartJsDrawnPixels; chartjs-drawn.js reads it when a
 * call runs, never when the file loads (in Node it falls back to require).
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
      console.error(`[Chart Describe ChartJs Drawn Pixels] ERROR: ${message}`, ...args);
    }
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Chart Describe ChartJs Drawn Pixels] WARN: ${message}`, ...args);
    }
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Chart Describe ChartJs Drawn Pixels] INFO: ${message}`, ...args);
    }
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Chart Describe ChartJs Drawn Pixels] DEBUG: ${message}`, ...args);
    }
  }

  // ---------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------

  // Seen means at least SEEN_SHOWN_PIXELS shown square pixels move by SEEN_STEP of 255 or more in a channel.
  // 51 of 255 is the 0.2 opacity floor and the distance at which two colours are told apart; 3.7 is a measured segment area (3.66 drew none of
  // its colour, 3.73 drew one), measured again against 300 sound charts (none refused by count).
  const SEEN_STEP = 51;
  // A series or segment drawn under the text opacity floor moves few levels, so for it, and for it alone, this many is a moved pixel.
  const PALE_STEP = 12;
  let movedStep = SEEN_STEP;
  const SEEN_SHOWN_PIXELS = 3.7;
  // How much of what a thing moves drawn ALONE it must still move on the chart. A series, bar, line, scatter or radar
  // series, or a pie or doughnut segment, keeps at least 10%; a legend entry's text, a
  // radar axis name and a title keep at least half, and half of their height. A series with a fill is held to what
  // its LINE AND POINTS move, the fill left out on both sides: plainly seen filled series measured
  // 0.30% to 2.98% of their line and fill, and the same series 56.85% to 97.35% of their line, while specks and single tips read 2.30% to
  // 6.40%.
  const SEEN_SHARE_ALONE = 0.1;
  const NAME_SHARE_ALONE = 0.5;
  // A series is told it cannot be seen only when not one of its marks (a point, a bar, the line between two neighbouring values, its filled
  // area) keeps at least this share of the pixels that mark moves drawn alone. A share of the whole series
  // could not say this: one whole dot of sixty is under a tenth of the series, and a crescent on every dot is over it.
  const MARK_SHOWN_SHARE = 0.25;
  // A series every pixel of which that shows lies within this many shown pixels of the EDGE of another series' own line and points, drawn
  // over it, is a sliver of that series and is refused (a line a quarter or half a
  // pixel from another, and two lines at exactly equal values, each counted whole by its fringe). A pixel that shows well INSIDE the other
  // series' marks is seen through them. A line parting from another at one value is handled by the tip rule below,
  // not by a share here. Held in whole backing pixels, rounded up (at ratios 1.25 and 1.5 a
  // reach of 1.25 or 1.5 held against whole pixels was in effect 1).
  const SLIVER_SHOWN_PIXELS = 1;
  // The tip rule: a line or radar series must show a mark at at least MARKED_SHARE of its values, a mark
  // being a pixel of it that shows within its point as Chart.js draws it (its radius plus half its border, at least DEFAULT_POINT_RADIUS,
  // Chart.js's own PointElement.defaults.radius) plus its line's width of the value's place, and nearer that place than
  // any other. A single tip above another series' fill, or specks in the gaps of a dash or between bars, can pass the 10%
  // share; they show at one value, or at none.
  const MARKED_SHARE = 0.5;
  // A series' fill covers the area of one drawn beneath it only where it moves at least this share of the pixels that area moves alone.
  const AREA_COVER_SHARE = 0.5;
  // A value is put back by a series drawn over it that moves at most this many of its own pixels, where its point is no wider than
  // NARROW_POINT_SHOWN_PIXELS shown pixels: a point that narrow cannot touch another without sharing a pixel or two.
  const TOUCH_OVERLAP_PIXELS = 1;
  const NARROW_POINT_SHOWN_PIXELS = 2;
  // A value wholly under a see-through point is judged by how strong that cover is: seen (put back) under this opacity, hidden at or over it.
  const SEE_THROUGH_COVER_ALPHA = 0.5;
  // A value is hidden by covers of half strength or more where at least this share of its drawn circle's area lies inside a cover's drawn
  // circle: a cover moved half a pixel, or a hair smaller, is nearly the same cover. Covers that are faint
  // (their joined strength under SEE_THROUGH_COVER_ALPHA) never hide a value and never make it a thin edge, however little of it they cover.
  const NEARLY_UNDER_SHARE = 0.9;
  // A cover's strokes (pointStyle cross, crossRot, line, dash) hide a value only where they cover at least this share of its drawn circle; the
  // share is read on a grid of this many midpoints across the value's diameter. A round cover hides a value where its parts of
  // strength SEE_THROUGH_COVER_ALPHA or more cover at least this share of the value, read on the same grid.
  const HALF_SHARE = 0.5;
  const STROKE_GRID_STEPS = 64;
  const STROKE_STYLES = Object.freeze(["cross", "crossRot", "line", "dash"]);
  const HALF_TURN_DEGREES = 180;
  // A line shows between the dots drawn over its values where its own colour shows on the segment just outside the covers' drawn circles: this
  // many CSS pixels past the cover's drawn radius.
  const LINE_BAND_PIXELS = 3;
  // An area is one colour where fewer than this share of its pixels differ from its main colour: the row of half-covered pixels along an
  // edge is no second colour.
  const ONE_COLOUR_STRAY_SHARE = 0.01;
  // A shown pixel whose centre lies this many backing pixels past a value's reach is still that value's own: the half-covered rim of its dot
  // (a dot's antialiased pixels lie up to a pixel beyond the reach, and left out they made a covered value count as a thin edge).
  const VALUE_RIM_PIXELS = 1;
  const DEFAULT_POINT_RADIUS = 3;
  // How far, in shown pixels, a bar's own mark pixels must run (their longest side) for the bar to show:
  // Chart.js's default point radius, the floor the point reach uses.
  const BAR_REACH_POINTS = DEFAULT_POINT_RADIUS;
  // A dash clipped by the plot's edge, or drawn a pixel short at a ratio that is not whole, is one backing pixel under its own dash: its
  // group may be this much shorter and still be a mark.
  const OWN_DASH_SLACK_PIXELS = 1;
  // The far-edge rule: how far, in shown pixels, the far edge of a line must lie beyond the edge of a line
  // drawn over it for its values to be read before the cut made for that line's edge. The bar is set by two measured cases:
  // a blue line whose far edge lies 1.29 beyond a red one at every value is refused, and
  // one whose far edge lies 1.31 or more beyond it at four of its seven values is described. Whole pixels
  // cannot tell those two strips apart at any ratio, so the distance is taken from Chart.js's own places, as the one-colour distance is.
  const FAR_EDGE_SHOWN_PIXELS = 1.3;
  // A pixel counts as a mark only for the value place nearest it, among those whose reach holds it (the
  // f-ticks-big case: two slivers within reach of four crowded values stood in for all four). Places within this many backing pixels of the
  // nearest count as equally near and share the pixel, so values Chart.js draws at one spot (radar values of 0 at the centre) keep it.
  const NEAREST_TIE_PIXELS = 0.1;
  // Chart.js 4.5.1 draws no point whose radius is under this (PointElement.draw: `radius < .1`), so such a point has no border to count.
  const POINT_DRAWN_MIN_RADIUS = 0.1;
  // The types the tip rule and the one-colour distance read by their values' places (PointElement x and y, published).
  const LINE_TYPES = Object.freeze(["line", "radar"]);
  // The types the tip rule holds to the half rule: a mark of the series must show at half of its values. A scatter series draws no line,
  // so its reach is its point's.
  const MARKED_TYPES = Object.freeze(["line", "radar", "scatter"]);
  // Slack for a distance computed from Chart.js's own floating-point places, so a pair laid out exactly at the needed distance counts as
  // reaching it (two lines 4 px apart computed as 3.9999999).
  const FLOAT_SLACK = 1e-6;
  // The 2D context's painting methods other than text, silenced while one piece of text is drawn alone, and the Scale methods Chart.js 4.5.1
  // calls from its layers (dist/types/index.d.ts declares drawTitle, drawLabels and drawGrid; drawBackground and drawBorder are listed in
  // UNPUBLISHED_READINGS in chartjs-drawn.js), silenced while one series or segment is drawn alone.
  const PAINT_METHODS = Object.freeze(["fill", "stroke", "fillRect", "strokeRect", "drawImage"]);
  const SCALE_DRAW_METHODS = Object.freeze(["drawBackground", "drawGrid", "drawBorder", "drawTitle", "drawLabels"]);
  // How far, in layout pixels, a drawn piece of text may sit outside its entry's box and still be that entry's (anchor and baseline slack).
  const TEXT_SLACK = 2;
  // The types whose segments are left out one at a time, taken out of meta.data for a redraw.
  const ARC_TYPES = Object.freeze(["pie", "doughnut", "polarArea"]);
  // Why a chart the pixels cannot settle is refused (each is the `differences` text the call gives).
  const PAGE_PAINT_WORDS = "the canvas holds paint Chart.js did not draw (the page painted on it, or Chart.js's first frame differs from its later ones)";
  const ANIMATING_WORDS = "the chart is still animating (call describeChart once the animation has finished, or with animation off)";
  const TAINTED_WORDS = "the canvas is tainted by a cross-origin image, so its pixels cannot be read";

  const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);

  /**
   * One thing the picture shows that the words do not match: its plain sentence, and, when the picture only shows LESS than the words say,
   * the kind of warning it is and what it names (`series`, `other`, `item`). No kind is a refusal. The same shape as chartjs-drawn.js's own,
   * which reads `kind` to decide between a warning and a refusal.
   */
  function difference(sentence, kind, fields) {
    return kind === undefined ? { sentence } : { sentence, kind, ...fields };
  }

  /** True for a pie or doughnut segment the page switched off (`chart.getDataVisibility(item)` says off): it has no drawn arc to leave out, and chartjs-drawn.js already says it is switched off. */
  function itemSwitchedOff(chart, item) {
    return typeof chart.getDataVisibility === "function" && !chart.getDataVisibility(item);
  }

  // ---------------------------------------------------------------------
  // Reading pixels
  // ---------------------------------------------------------------------

  /** Read a rectangle of the backing store. A rectangle with no area (a name box wholly off the canvas) holds no pixel and reads as empty. */
  const readRect = (ctx, rect) => (rect.w > 0 && rect.h > 0 ? ctx.getImageData(rect.x, rect.y, rect.w, rect.h) : { data: new Uint8ClampedArray(0), width: 0, height: 0 });

  /** A rectangle clipped to the canvas, in whole backing pixels. */
  function clampRect(rect, width, height) {
    const [x0, y0] = [Math.max(0, Math.floor(rect.x)), Math.max(0, Math.floor(rect.y))];
    const [x1, y1] = [Math.min(width, Math.ceil(rect.x + rect.w)), Math.min(height, Math.ceil(rect.y + rect.h))];
    return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  }

  /** Are two images of one size byte for byte the same (any of the four bytes of any pixel)? */
  function sameImage(a, b) {
    if (a.width !== b.width || a.height !== b.height) return false;
    const [left, right] = [new Uint32Array(a.data.buffer, a.data.byteOffset, a.data.length >> 2), new Uint32Array(b.data.buffer, b.data.byteOffset, b.data.length >> 2)];
    for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return false;
    return true;
  }

  /**
   * How many pixels of `other` (read over `rect`) moved against the same pixels of `base` (the whole canvas, `width` wide), counted over the
   * part of `rect` inside `area`. A pixel moved when its colour, laid over white and over black, differs by SEEN_STEP or more in a channel in
   * either.
   */
  function movedPixels(base, width, other, rect, area) {
    return countOf(movedMask(base, width, other, rect, area));
  }

  /** Does the pixel at byte `i` of `b` and byte `j` of `o` differ by SEEN_STEP or more in a channel, laid over white or over black? */
  function movedAt(b, i, o, j) {
    if (b[i] === o[j] && b[i + 1] === o[j + 1] && b[i + 2] === o[j + 2] && b[i + 3] === o[j + 3]) return false;
    const ab = b[i + 3];
    const ao = o[j + 3];
    for (let c = 0; c < 3; c += 1) {
      // Over black a colour is its premultiplied value; over white it is that plus what its alpha leaves of white.
      const cb = (b[i + c] * ab) / 255;
      const co = (o[j + c] * ao) / 255;
      if (Math.abs(cb - co) >= movedStep || Math.abs(cb + (255 - ab) - (co + (255 - ao))) >= movedStep) return true;
    }
    return false;
  }

  /** Which pixels of `other` (read over `rect`) moved against `base` (`width` wide), inside `area`: one byte per pixel of `rect`, 1 where it moved. */
  function movedMask(base, width, other, rect, area) {
    const mask = new Uint8Array(rect.w * rect.h);
    const [b, o] = [base.data, other.data];
    for (let y = 0; y < rect.h; y += 1) {
      const gy = rect.y + y;
      if (gy < area.y || gy >= area.y + area.h) continue;
      for (let x = 0; x < rect.w; x += 1) {
        const gx = rect.x + x;
        if (gx < area.x || gx >= area.x + area.w) continue;
        if (movedAt(b, (gy * width + gx) * 4, o, (y * rect.w + x) * 4)) mask[y * rect.w + x] = 1;
      }
    }
    return mask;
  }

  /** How many pixels a mask holds; with `and`, how many it shares with that mask. */
  function countOf(mask, and) {
    let count = 0;
    for (let k = 0; k < mask.length; k += 1) if (mask[k] && (!and || and[k])) count += 1;
    return count;
  }

  /** The pixels two masks share, as a mask. */
  function bothOf(a, b) {
    const out = new Uint8Array(a.length);
    for (let k = 0; k < a.length; k += 1) if (a[k] && b[k]) out[k] = 1;
    return out;
  }

  /**
   * The colour most of a mask's pixels hold in an image of the same rectangle: a series' own colour where it is drawn whole, which its
   * smoothed edges are not. Four bytes, or null for an empty mask.
   */
  function coreColour(image, mask) {
    const words = new Uint32Array(image.data.buffer, image.data.byteOffset, image.data.length >> 2);
    const seen = new Map();
    let [best, most] = [null, 0];
    for (let k = 0; k < mask.length; k += 1) {
      if (!mask[k]) continue;
      const n = (seen.get(words[k]) || 0) + 1;
      seen.set(words[k], n);
      if (n > most) [best, most] = [k, n];
    }
    return best === null ? null : image.data.slice(best * 4, best * 4 + 4);
  }

  /**
   * Does the mask hold the colour of four bytes `colour` all but a small share of its pixels (fewer than ONE_COLOUR_STRAY_SHARE of them
   * have a channel SEEN_STEP apart from it, over white or over black)? An area of stripes, a gradient or a two-tone fill does not;
   * the single row of half-covered pixels along an edge of a plain area is no second colour.
   */
  function isOneColour(image, mask, colour) {
    let [total, strays] = [0, 0];
    for (let k = 0; k < mask.length; k += 1) {
      if (!mask[k]) continue;
      total += 1;
      if (movedAt(image.data, k * 4, colour, 0)) strays += 1;
    }
    return strays === 0 || strays < ONE_COLOUR_STRAY_SHARE * total;
  }

  /** Two colours of four bytes a reader cannot tell apart: no channel SEEN_STEP apart, laid over white or over black. */
  const sameColour = (a, b) => a !== null && b !== null && !movedAt(a, 0, b, 0);

  /**
   * How far each pixel of a rectangle `w` wide and `h` high lies from the nearest pixel of `from`, in pixels counted each way (a pixel's eight
   * neighbours are 1 away); w + h + 1 where `from` holds none. A two-pass distance transform: a large plot costs two sweeps, made once per
   * series and kept, not once per pair of series.
   */
  function distanceFrom(from, w, h) {
    const far = w + h + 1;
    const d = new Uint32Array(w * h);
    for (let k = 0; k < d.length; k += 1) d[k] = from[k] ? 0 : far;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const k = y * w + x;
        if (!d[k]) continue;
        let best = d[k];
        if (x > 0) best = Math.min(best, d[k - 1] + 1);
        if (y > 0) best = Math.min(best, d[k - w] + 1, x > 0 ? d[k - w - 1] + 1 : far, x + 1 < w ? d[k - w + 1] + 1 : far);
        d[k] = best;
      }
    }
    for (let y = h - 1; y >= 0; y -= 1) {
      for (let x = w - 1; x >= 0; x -= 1) {
        const k = y * w + x;
        let best = d[k];
        if (x + 1 < w) best = Math.min(best, d[k + 1] + 1);
        if (y + 1 < h) best = Math.min(best, d[k + w] + 1, x + 1 < w ? d[k + w + 1] + 1 : far, x > 0 ? d[k + w - 1] + 1 : far);
        d[k] = best;
      }
    }
    return d;
  }

  /**
   * How far, in layout pixels, Chart.js lets any of `metas` draw past the chart area on one side (`meta._clip`, the margin it clips each
   * series to, UNPUBLISHED_READINGS). `false` on a side, or a series Chart.js does not clip at all, is as far as the canvas goes: Infinity.
   * A series with no clip to read lets nothing out.
   */
  function clipGrowth(metas, side) {
    let most = 0;
    for (const meta of metas) {
      const clip = meta._clip;
      if (!clip || typeof clip !== "object") continue;
      if (clip[side] === false) return Infinity;
      if (isFiniteNumber(clip[side]) && clip[side] > most) most = clip[side];
    }
    return most;
  }

  /** The indexes of a mask's pixels, so a series that shows a few pixels is read at those few, not over the whole plot. */
  function pixelsOf(mask) {
    const out = [];
    for (let k = 0; k < mask.length; k += 1) if (mask[k]) out.push(k);
    return out;
  }

  /** The pixels any of `masks` holds, as a mask `length` long. */
  function unionOf(masks, length) {
    const out = new Uint8Array(length);
    for (const mask of masks) for (let k = 0; k < length; k += 1) if (mask[k]) out[k] = 1;
    return out;
  }

  /** The pixels `mask` holds that `other` does not, as a mask: a series' area is what it moves beyond its line and points. */
  function beyondOf(mask, other) {
    const out = new Uint8Array(mask.length);
    for (let k = 0; k < mask.length; k += 1) if (mask[k] && !other[k]) out[k] = 1;
    return out;
  }

  /** The pixels a mask does NOT hold, as a mask: what a distance to the outside of a series' marks is made from. */
  function outsideOf(mask) {
    const out = new Uint8Array(mask.length);
    for (let k = 0; k < mask.length; k += 1) if (!mask[k]) out[k] = 1;
    return out;
  }

  /**
   * How many of `pixels` lie further than `reach` from the EDGE of a series' marks: a pixel outside them by its distance
   * to their nearest pixel (`distances`), a pixel inside by its distance to the nearest pixel outside, less one (`inward`), so a pixel on their
   * border is 0 from the edge and one seen well inside them, through them, is far from it. `inward` may be null when no pixel lies inside.
   * With `clear` (one byte per pixel of `pixels`), each pixel within the reach is marked 0 there: what is left is clear of every edge read.
   */
  function beyondEdge(pixels, mask, distances, inward, reach, clear) {
    let count = 0;
    pixels.forEach((k, n) => {
      const edge = mask[k] ? inward[k] - 1 : distances[k];
      if (edge > reach) count += 1;
      else if (clear) clear[n] = 0;
    });
    return count;
  }

  /**
   * How far beyond its radius Chart.js strokes a point's border, in layout pixels: half the border width, since drawPoint strokes the
   * point's path (`borderWidth > 0 && stroke()`) and a stroke is centred on its path. 0 where nothing is stroked: no
   * border, a point too small to draw, a picture (drawn with drawImage) or `pointStyle: false` (an empty path). PointElement.options
   * borderWidth, radius and pointStyle: published.
   */
  function borderBeyond(options) {
    if (!options || !isFiniteNumber(options.borderWidth) || options.borderWidth <= 0) return 0;
    if (!isFiniteNumber(options.radius) || options.radius < POINT_DRAWN_MIN_RADIUS) return 0;
    const style = options.pointStyle;
    if (style === false || (style && typeof style === "object")) return 0;
    return options.borderWidth / 2;
  }

  /**
   * A series' values as Chart.js placed them, in layout pixels: each { index, x, y, radius, drawn }, `drawn` being the radius plus the
   * border Chart.js strokes beyond it (PointElement x, y, skip, options.radius, options.borderWidth, options.pointStyle: published).
   */
  function placesOf(meta) {
    const out = [];
    (Array.isArray(meta.data) ? meta.data : []).forEach((point, index) => {
      if (!point || point.skip || !isFiniteNumber(point.x) || !isFiniteNumber(point.y)) return;
      const radius = point.options && isFiniteNumber(point.options.radius) ? point.options.radius : DEFAULT_POINT_RADIUS;
      out.push({ index, x: point.x, y: point.y, radius, drawn: radius + borderBeyond(point.options) });
    });
    return out;
  }

  /** Does Chart.js draw this series' line? (its controller's resolved `showLine`, DatasetController.options in UNPUBLISHED_READINGS) */
  const drawsLine = (meta) => !!(meta.dataset && meta.controller && meta.controller.options && meta.controller.options.showLine);

  /**
   * How far a value's place lies from a line drawn over it, along the value axis, in layout pixels: on a radar, from
   * that series' point on the same axis; on a cartesian chart, from the over line's value-axis position at the value's index-axis position,
   * taken straight between its points (exact at shared categories). null where the over line has no place there.
   */
  function valueGap(place, over, radial, valueAxisIsX) {
    if (radial) {
      const same = over.places.find((q) => q.index === place.index);
      return same ? Math.hypot(same.x - place.x, same.y - place.y) : null;
    }
    const [along, across] = valueAxisIsX ? ["y", "x"] : ["x", "y"];
    const sorted = over.places.slice().sort((a, b) => a[along] - b[along]);
    let best = null;
    for (let i = 0; i < sorted.length; i += 1) {
      const [a, b] = [sorted[i], sorted[i + 1] || sorted[i]];
      if (place[along] < a[along] || place[along] > b[along]) continue;
      const span = b[along] - a[along];
      const at = span > 0 ? a[across] + ((b[across] - a[across]) * (place[along] - a[along])) / span : a[across];
      const gap = Math.abs(place[across] - at);
      if (best === null || gap < best) best = gap;
    }
    return best;
  }

  /**
   * The vertical tilt of a line drawn over a value, as the cosine that turns an upright distance into the distance across the line:
   * the smallest cosine of the over line's segments that hold the value's position along the index axis (one inside a span,
   * two at a vertex, one at an end), in screen pixels, `1 / sqrt(1 + slope squared)`. 1 for a radar, or where no tilted segment holds it.
   */
  function crossFactor(place, over, radial, valueAxisIsX) {
    if (radial) return 1;
    const [along, across] = valueAxisIsX ? ["y", "x"] : ["x", "y"];
    const sorted = over.places.slice().sort((a, b) => a[along] - b[along]);
    let factor = 1;
    for (let i = 0; i + 1 < sorted.length; i += 1) {
      const [a, b] = [sorted[i], sorted[i + 1]];
      const span = b[along] - a[along];
      if (!(span > 0) || place[along] < a[along] || place[along] > b[along]) continue;
      const slope = (b[across] - a[across]) / span;
      factor = Math.min(factor, 1 / Math.sqrt(1 + slope * slope));
    }
    return factor;
  }

  /**
   * The 8-connected groups of the pixels `mask` holds inside `box` ({ x0, y0, x1, y1 }, the end exclusive; the mask is `w` pixels wide):
   * each group's longest bounding side in pixels. `label` is 0 where no group, else an index into `sides`.
   */
  function groupSides(mask, w, box) {
    const [bw, bh] = [box.x1 - box.x0, box.y1 - box.y0];
    const label = new Int32Array(Math.max(0, bw * bh));
    const sides = [0];
    for (let sy = 0; sy < bh; sy += 1) {
      for (let sx = 0; sx < bw; sx += 1) {
        if (label[sy * bw + sx] || !mask[(box.y0 + sy) * w + box.x0 + sx]) continue;
        const id = sides.length;
        const stack = [sy * bw + sx];
        label[sy * bw + sx] = id;
        let [minX, maxX, minY, maxY] = [sx, sx, sy, sy];
        while (stack.length > 0) {
          const at = stack.pop();
          const [x, y] = [at % bw, Math.floor(at / bw)];
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
          for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
              const [nx, ny] = [x + dx, y + dy];
              if (nx < 0 || ny < 0 || nx >= bw || ny >= bh || label[ny * bw + nx] || !mask[(box.y0 + ny) * w + box.x0 + nx]) continue;
              label[ny * bw + nx] = id;
              stack.push(ny * bw + nx);
            }
          }
        }
        sides.push(Math.max(maxX - minX + 1, maxY - minY + 1));
      }
    }
    return { label, sides, width: bw };
  }

  /**
   * For each of `places` (layout pixels), the longest side of the longest group of `mask` pixels (over `rect`, in backing pixels) that has a
   * pixel whose centre lies within `reaches[i]` of it; 0 where none does. Given a series' own footprint (drawn alone, cut to the
   * plot), this is how long a mark that place can make inside the plot: a dot centred on the plot's corner makes only a quarter of itself.
   */
  function ownGroupSides(mask, rect, places, reaches, ratio) {
    const groups = groupSides(mask, rect.w, { x0: 0, y0: 0, x1: rect.w, y1: rect.h });
    return places.map((place, i) => {
      const radius = reaches[i];
      const [cx, cy] = [place.x * ratio - rect.x, place.y * ratio - rect.y];
      const [x0, x1] = [Math.max(0, Math.floor(cx - radius)), Math.min(rect.w - 1, Math.ceil(cx + radius))];
      const [y0, y1] = [Math.max(0, Math.floor(cy - radius)), Math.min(rect.h - 1, Math.ceil(cy + radius))];
      let longest = 0;
      for (let py = y0; py <= y1; py += 1) {
        for (let px = x0; px <= x1; px += 1) {
          const k = py * rect.w + px;
          if (!mask[k]) continue;
          const [dx, dy] = [px + 0.5 - cx, py + 0.5 - cy];
          if (dx * dx + dy * dy > radius * radius) continue;
          longest = Math.max(longest, groups.sides[groups.label[k]]);
        }
      }
      return longest;
    });
  }

  /**
   * The shortest on-length of a dash pattern, in layout pixels: the even-index entries of `dash` over 0. Infinity when the series has no
   * dash: a speck of a dashed series is a mark once it is as long as one of its own dashes, so a plain dashed line is seen.
   */
  function ownDashLength(dash) {
    const ons = Array.isArray(dash) ? dash.filter((v, n) => n % 2 === 0 && isFiniteNumber(v) && v > 0) : [];
    return ons.length > 0 ? Math.min(...ons) : Infinity;
  }

  /**
   * How many of `places` (layout pixels) show a mark: a pixel of `mask` (over `rect`, in backing pixels) whose centre lies within that
   * place's reach (`reaches[i]`, backing pixels) and no further from it than from any other place whose reach holds the pixel, a tie being
   * within NEAREST_TIE_PIXELS. Two passes over each place's reach: the nearest distance of each pixel, then the count.
   * A pixel is a mark for a place only when the group of mask pixels it belongs to measures at least that place's speck length across its
   * longest side: a speck shorter than that is no mark. `specks[i]` is the place's reach, or the series' own
   * shortest dash where it has one and that is shorter; it defaults to the reaches.
   * `uncut` is { mask, at } (the far-edge rule): a place whose `at` is true is read on `uncut.mask` and its groups, the series'
   * shown pixels before the cut made for the edges of the lines drawn over it, in place of `mask`.
   */
  function markedPlaces(mask, rect, places, reaches, ratio, specks = reaches, uncut = null) {
    return markedFlags(mask, rect, places, reaches, ratio, specks, uncut).filter(Boolean).length;
  }

  /**
   * How many pixels of `mask` (over `rect`, in backing pixels) have their centre within `reach` of `place` (layout pixels): the pixels
   * a value's mark or its series' own mark has in its reach.
   */
  function pixelsBetween(mask, rect, place, inner, outer, ratio) {
    const [cx, cy] = [place.x * ratio - rect.x, place.y * ratio - rect.y];
    const [x0, x1] = [Math.max(0, Math.floor(cx - outer)), Math.min(rect.w - 1, Math.ceil(cx + outer))];
    const [y0, y1] = [Math.max(0, Math.floor(cy - outer)), Math.min(rect.h - 1, Math.ceil(cy + outer))];
    let between = 0;
    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        if (!mask[py * rect.w + px]) continue;
        const [dx, dy] = [px + 0.5 - cx, py + 0.5 - cy];
        const apart = dx * dx + dy * dy;
        if (apart > inner * inner && apart <= outer * outer) between += 1;
      }
    }
    return between;
  }

  /** The number of pixels of `mask` whose centres lie within `reach` of `place` (pixelsNear; pixelsBetween is the ring from `inner` to `outer`). */
  function pixelsNear(mask, rect, place, reach, ratio) {
    const [cx, cy] = [place.x * ratio - rect.x, place.y * ratio - rect.y];
    const [x0, x1] = [Math.max(0, Math.floor(cx - reach)), Math.min(rect.w - 1, Math.ceil(cx + reach))];
    const [y0, y1] = [Math.max(0, Math.floor(cy - reach)), Math.min(rect.h - 1, Math.ceil(cy + reach))];
    let near = 0;
    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        if (!mask[py * rect.w + px]) continue;
        const [dx, dy] = [px + 0.5 - cx, py + 0.5 - cy];
        if (dx * dx + dy * dy <= reach * reach) near += 1;
      }
    }
    return near;
  }

  // The length of a hex colour spelt #rgb, #rgba, #rrggbb and #rrggbbaa (digits after the #).
  const HEX_SHORT = 3;
  const HEX_SHORT_ALPHA = 4;
  const HEX_LONG = 6;
  const HEX_LONG_ALPHA = 8;
  const HEX_BYTE_MAX = 255;
  const PERCENT = 100;

  /**
   * The opacity a colour string is drawn with, 0 to 1, read from the string itself (hex, rgb, rgba, hsl, hsla in the comma or the slash form,
   * a name, `transparent`); null where it cannot be read (a gradient, a pattern, a function, a spelling not listed).
   */
  function alphaOfColour(colour) {
    if (typeof colour !== "string") return null;
    const text = colour.trim().toLowerCase();
    if (text === "transparent") return 0;
    const hex = /^#([0-9a-f]+)$/.exec(text);
    if (hex) {
      const digits = hex[1];
      if (digits.length === HEX_SHORT || digits.length === HEX_LONG) return 1;
      if (digits.length === HEX_SHORT_ALPHA) return parseInt(digits[3] + digits[3], 16) / HEX_BYTE_MAX;
      if (digits.length === HEX_LONG_ALPHA) return parseInt(digits.slice(HEX_LONG), 16) / HEX_BYTE_MAX;
      return null;
    }
    const functional = /^(?:rgb|hsl)a?\((.*)\)$/.exec(text);
    if (functional) {
      const parts = functional[1].split(/[\s,/]+/).filter(Boolean);
      if (parts.length === 3) return 1;
      if (parts.length !== 4) return null;
      const raw = parts[3];
      const value = raw.endsWith("%") ? parseFloat(raw) / PERCENT : parseFloat(raw);
      return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null;
    }
    return /^[a-z]+$/.test(text) && text !== "currentcolor" ? 1 : null;
  }

  /**
   * The area where two circles of radii `r` and `R`, `apart` between their centres, overlap, exactly (the two circular segments either side
   * of the shared chord).
   */
  function circleOverlapArea(r, R, apart) {
    if (apart >= r + R) return 0;
    if (apart <= Math.abs(R - r)) return Math.PI * Math.min(r, R) ** 2;
    const segment = (a, b) => a * a * Math.acos(Math.min(1, Math.max(-1, (apart * apart + a * a - b * b) / (2 * apart * a))));
    const kite = 0.5 * Math.sqrt(Math.max(0, (-apart + r + R) * (apart + r - R) * (apart - r + R) * (apart + r + R)));
    return segment(r, R) + segment(R, r) - kite;
  }

  /**
   * What share of a value's drawn circle (radius `valueRadius`) lies inside a cover's drawn circle (radius `coverRadius`), their centres
   * `apart` apart, in layout pixels. 1 where the cover's circle holds the whole of it; a value with no drawn radius is held where its centre
   * lies inside the cover.
   */
  function shareUnder(valueRadius, coverRadius, apart) {
    if (apart + valueRadius <= coverRadius + FLOAT_SLACK) return 1;
    if (!(valueRadius > 0)) return 0;
    return circleOverlapArea(valueRadius, coverRadius, apart) / (Math.PI * valueRadius * valueRadius);
  }

  /**
   * What share of a value's drawn circle (radius `valueRadius`, centred on `place`) the strokes of a point drawn as lines cover. The
   * strokes are as Chart.js 4.5.1's drawPoint draws them: `cross` two lines through the point's centre at right angles, `crossRot` the same
   * turned by 45 degrees, `line` one line through it and `dash` one line from its centre outwards, each as long as the point's `radius` out
   * from the centre and as wide as its `borderWidth`, turned by its `rotation` (degrees). The share is read on a grid of STROKE_GRID_STEPS
   * midpoints across the value's diameter, not exactly.
   */
  function strokeShare(valueRadius, place, q, options) {
    if (!(valueRadius > 0) || !isFiniteNumber(options.borderWidth) || !(options.borderWidth > 0) || !(q.radius > 0)) return 0;
    const turn = ((isFiniteNumber(options.rotation) ? options.rotation : 0) * Math.PI) / HALF_TURN_DEGREES + (options.pointStyle === "crossRot" ? Math.PI / 4 : 0);
    const [ux, uy] = [Math.cos(turn), Math.sin(turn)];
    const along = options.pointStyle === "dash" ? [{ ux, uy, mid: q.radius / 2, half: q.radius / 2 }] : [{ ux, uy, mid: 0, half: q.radius }];
    if (options.pointStyle === "cross" || options.pointStyle === "crossRot") along.push({ ux: uy, uy: -ux, mid: 0, half: q.radius });
    const wide = options.borderWidth / 2;
    let [inside, covered] = [0, 0];
    for (let i = 0; i < STROKE_GRID_STEPS; i += 1) {
      for (let j = 0; j < STROKE_GRID_STEPS; j += 1) {
        const [dx, dy] = [(((i + 0.5) / STROKE_GRID_STEPS) * 2 - 1) * valueRadius, (((j + 0.5) / STROKE_GRID_STEPS) * 2 - 1) * valueRadius];
        if (dx * dx + dy * dy > valueRadius * valueRadius) continue;
        inside += 1;
        const [fx, fy] = [place.x + dx - q.x, place.y + dy - q.y];
        if (along.some((s) => Math.abs(fx * s.ux + fy * s.uy - s.mid) <= s.half && Math.abs(-fx * s.uy + fy * s.ux) <= wide)) covered += 1;
      }
    }
    return inside > 0 ? covered / inside : 0;
  }

  /**
   * How strong a round point is over a value, read part by part, with the ring drawn where Chrome draws it.
   * Chart.js 4.5.1's drawPoint fills a circle of the point's `radius` and strokes its border centred on that circle's edge, so
   * the fill covers the disc inside `radius` and the border covers the ring from |`radius` minus half the border| to `radius` plus half the
   * border. The value therefore lies in up to three parts: where the fill alone paints (the fill's opacity), where the fill and the border both
   * paint (the two joined, 1 minus what each lets through) and where the border alone paints (the border's opacity). Where half the
   * border is wider than the radius the disc between the fill and the ring is bare (opacity 0), as Chrome draws it. Each part's area within the value's drawn circle is read
   * on a grid of STROKE_GRID_STEPS midpoints across the value's diameter. The strength returned is the highest opacity that parts of at least that
   * opacity reach over at least half of a base: the whole value where `byValue` (so the value is hidden where parts of SEE_THROUGH_COVER_ALPHA
   * or more cover at least half of it), or the area the point holds where it is not (a point that holds under nine tenths). 0 where the parts
   * never reach half of the base; null where a colour that matters cannot be read.
   */
  function roundCoverStrength(place, q, options, apart, byValue) {
    const fill = alphaOfColour(options.backgroundColor);
    if (fill === null) return null;
    const bordered = isFiniteNumber(options.borderWidth) && options.borderWidth > 0;
    const border = bordered ? alphaOfColour(options.borderColor) : 0;
    if (border === null) return null;
    // `drawn` is the radius plus half the border Chart.js strokes beyond it (placesOf), so this is half the border, or 0 where none is drawn.
    // The ring the border paints begins at |radius - half|: inside it the fill alone paints, or, where the ring begins beyond the radius (the
    // border is wider than twice the radius), a bare disc is left between the fill and the ring.
    const half = q.drawn - q.radius;
    const ringInner = Math.abs(q.radius - half);
    const joined = 1 - (1 - fill) * (1 - border);
    const BARE = 0;
    const zones =
      ringInner <= q.radius
        ? [
            { edge: ringInner, alpha: fill },
            { edge: q.radius, alpha: joined },
            { edge: q.drawn, alpha: border },
          ]
        : [
            { edge: q.radius, alpha: fill },
            { edge: ringInner, alpha: BARE },
            { edge: q.drawn, alpha: border },
          ];
    const counts = [0, 0, 0];
    let inside = 0;
    if (apart + place.drawn <= zones[0].edge + FLOAT_SLACK) {
      [counts[0], inside] = [1, 1];
    } else {
      for (let i = 0; i < STROKE_GRID_STEPS; i += 1) {
        for (let j = 0; j < STROKE_GRID_STEPS; j += 1) {
          const [dx, dy] = [(((i + 0.5) / STROKE_GRID_STEPS) * 2 - 1) * place.drawn, (((j + 0.5) / STROKE_GRID_STEPS) * 2 - 1) * place.drawn];
          if (dx * dx + dy * dy > place.drawn * place.drawn) continue;
          inside += 1;
          const [fx, fy] = [place.x + dx - q.x, place.y + dy - q.y];
          const reach = fx * fx + fy * fy;
          const part = zones.findIndex((zone) => reach <= zone.edge * zone.edge);
          if (part >= 0) counts[part] += 1;
        }
      }
    }
    const held = counts[0] + counts[1] + counts[2];
    if (inside === 0 || held === 0) return 0;
    const need = (byValue ? inside : held) * HALF_SHARE - FLOAT_SLACK;
    let reached = 0;
    for (const index of [0, 1, 2].sort((a, b) => zones[b].alpha - zones[a].alpha)) {
      reached += counts[index];
      if (reached >= need) return zones[index].alpha;
    }
    return 0;
  }

  /**
   * The parts of a series' point that cover a value: each with the opacity it is drawn at and the share of the
   * value's drawn circle it holds. A point drawn as a circle is ONE cover: it holds the value by its whole drawn circle, and its opacity is its
   * strength read part by part over the value (roundCoverStrength). A point drawn as lines is its strokes, at its border's opacity, holding the
   * share its strokes cover. Any other style is its drawn circle at its fill's opacity. null where a colour that matters cannot be read.
   */
  function partsOf(place, q, options) {
    const apart = Math.hypot(q.x - place.x, q.y - place.y);
    const style = options.pointStyle;
    const bordered = isFiniteNumber(options.borderWidth) && options.borderWidth > 0;
    if (style !== undefined && style !== null && style !== "circle") {
      if (!STROKE_STYLES.includes(style)) {
        const fill = alphaOfColour(options.backgroundColor);
        return fill === null ? null : [{ alpha: fill, share: shareUnder(place.drawn, q.drawn, apart), kind: "other" }];
      }
      const stroke = bordered ? alphaOfColour(options.borderColor) : 0;
      return stroke === null ? null : [{ alpha: stroke, share: strokeShare(place.drawn, place, q, options), kind: "stroke" }];
    }
    const share = shareUnder(place.drawn, q.drawn, apart);
    const alpha = roundCoverStrength(place, q, options, apart, share >= NEARLY_UNDER_SHARE - FLOAT_SLACK);
    return alpha === null ? null : [{ alpha, share, kind: "circle" }];
  }

  /**
   * How strong the series drawn over a value are, joined. Every point of a series drawn over the value whose drawn circle overlaps the value's drawn circle is a cover of it
   * (a series the call has said does not show is one too, where it paints at all: `paints`), and its parts (partsOf) are read FIRST, whatever its
   * `pointStyle`. A part under SEE_THROUGH_COVER_ALPHA never hides a value and never makes it a thin edge, alone or joined with others: where
   * every part is that faint the answer is 0, and otherwise the faint ones are left out. Of the rest, those that hold enough of the value's
   * circle (a round point NEARLY_UNDER_SHARE by its whole drawn circle, strokes half) join, 1 minus the product of what each lets through.
   * A point counts only where Chart.js draws it (a radius of at least POINT_DRAWN_MIN_RADIUS). null, leaving the pixels to decide, where no
   * point overlaps the value, where a colour that matters cannot be read, where none of the rest holds that much of it, or where a point of any
   * other style than a circle or strokes is among the rest (it covers a part of its circle, so its strength says nothing about what shows).
   */
  function coverStrength(covers, place, trace) {
    const parts = [];
    for (const over of covers) {
      if (!Array.isArray(over.places) || !over.meta || !Array.isArray(over.meta.data)) continue;
      if (typeof over.paints === "function" && !over.paints()) continue;
      for (const q of over.places) {
        if (q.drawn < POINT_DRAWN_MIN_RADIUS) continue;
        if (!(shareUnder(place.drawn, q.drawn, Math.hypot(q.x - place.x, q.y - place.y)) > 0)) continue;
        const options = over.meta.data[q.index] && over.meta.data[q.index].options;
        if (!options) continue;
        const own = partsOf(place, q, options);
        if (own === null) return null;
        // `trace.strokes` tells the caller that strokes are among the covers: they cut the value into pieces that its marks must not be asked
        // to span.
        if (trace && own.some((part) => part.kind === "stroke" && part.share > 0)) trace.strokes = true;
        parts.push(...own.filter((part) => part.share > 0));
      }
    }
    if (parts.length === 0) return null;
    // A part under half strength never hides a value, alone or joined with others: with none stronger, the value is seen.
    if (parts.every((part) => part.alpha < SEE_THROUGH_COVER_ALPHA)) return 0;
    let strongLets = 1;
    let strong = false;
    for (const part of parts) {
      if (part.alpha < SEE_THROUGH_COVER_ALPHA) continue;
      if (part.kind === "other") return null;
      if (part.share < (part.kind === "stroke" ? HALF_SHARE : NEARLY_UNDER_SHARE) - FLOAT_SLACK) continue;
      strongLets *= 1 - part.alpha;
      strong = true;
    }
    return strong ? 1 - strongLets : null;
  }

  /**
   * How far each of a series' values reaches, in backing pixels: Chart.js's point as drawn (at least its default radius) plus the line's width
   * of the value's place (a series with fewer than two drawn values draws no line segment, so its line's width adds nothing). The
   * tip rule reads each value's marks within this reach, and the clear-out of a hidden value reads the pixels within it.
   */
  function reachesOf(meta, mine, ratio) {
    const width = mine.line && meta.dataset && meta.dataset.options && isFiniteNumber(meta.dataset.options.borderWidth) ? meta.dataset.options.borderWidth : 0;
    const segmentWidth = placesOf(meta).length >= 2 ? width : 0;
    return mine.places.map((place) => (Math.max(place.drawn, DEFAULT_POINT_RADIUS) + segmentWidth) * ratio);
  }

  /**
   * Set in `target` every pixel of `mask` (over `rect`, in backing pixels) whose centre lies within `reach` of `place` (layout pixels): the
   * pixels pixelsNear counts.
   */
  function markNear(target, mask, rect, place, reach, ratio) {
    const [cx, cy] = [place.x * ratio - rect.x, place.y * ratio - rect.y];
    const [x0, x1] = [Math.max(0, Math.floor(cx - reach)), Math.min(rect.w - 1, Math.ceil(cx + reach))];
    const [y0, y1] = [Math.max(0, Math.floor(cy - reach)), Math.min(rect.h - 1, Math.ceil(cy + reach))];
    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        const k = py * rect.w + px;
        if (!mask[k]) continue;
        const [dx, dy] = [px + 0.5 - cx, py + 0.5 - cy];
        if (dx * dx + dy * dy <= reach * reach) target[k] = 1;
      }
    }
  }

  /**
   * Clear in `target` every pixel (over `rect`, in backing pixels) whose centre lies within `reach` of `place` (layout pixels): the pixels
   * markNear sets, without asking what shows (a value a strong cover hides keeps no mark).
   */
  function clearNear(target, rect, place, reach, ratio) {
    const [cx, cy] = [place.x * ratio - rect.x, place.y * ratio - rect.y];
    const [x0, x1] = [Math.max(0, Math.floor(cx - reach)), Math.min(rect.w - 1, Math.ceil(cx + reach))];
    const [y0, y1] = [Math.max(0, Math.floor(cy - reach)), Math.min(rect.h - 1, Math.ceil(cy + reach))];
    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        const [dx, dy] = [px + 0.5 - cx, py + 0.5 - cy];
        if (dx * dx + dy * dy <= reach * reach) target[py * rect.w + px] = 0;
      }
    }
  }

  /**
   * Does any one mark of this series keep at least MARK_SHOWN_SHARE of its own pixels on the chart? `footprint`
   * is what its line and points (a bar series: its bars) move drawn alone and `shown` the ones of those that move on the chart, both masks
   * over `rect` in backing pixels. No further drawing is made: each pixel of the footprint is given to one mark, by Chart.js's own places.
   * A bar: the rectangle it is in, else the nearest. A point: the point whose drawn circle (and one pixel) holds it. The line between two
   * neighbouring values: any other pixel of a series that draws a line, to the nearest straight piece between two values (a radar's last
   * value joins its first; a curve or a step is given to the piece it runs nearest). A series with no line: the nearest point.
   */
  function anyMarkShows(meta, footprint, shown, rect, ratio, line) {
    const pixels = pixelsOf(footprint);
    if (pixels.length === 0) return false;
    const owner = new Int32Array(rect.w * rect.h).fill(-1);
    const best = new Float64Array(rect.w * rect.h).fill(Infinity);
    const offer = (k, mark, distance) => {
      if (distance < best[k]) {
        best[k] = distance;
        owner[k] = mark;
      }
    };
    // Offer to each footprint pixel in a box (backing pixels, over `rect`) the distance `measure` gives its centre, where not over `limit`.
    const stamp = (x0, y0, x1, y1, mark, measure, limit) => {
      for (let py = Math.max(0, Math.floor(y0)); py <= Math.min(rect.h - 1, Math.ceil(y1)); py += 1) {
        for (let px = Math.max(0, Math.floor(x0)); px <= Math.min(rect.w - 1, Math.ceil(x1)); px += 1) {
          const k = py * rect.w + px;
          if (!footprint[k]) continue;
          const distance = measure(px + 0.5, py + 0.5);
          if (distance <= limit) offer(k, mark, distance);
        }
      }
    };
    const local = (x, y) => [x * ratio - rect.x, y * ratio - rect.y];
    let marks = 0;
    // Pixels no box reached are given to the nearest mark of all, measured one by one.
    const fallbacks = [];
    if (meta.type === "bar") {
      for (const bar of Array.isArray(meta.data) ? meta.data : []) {
        if (!bar || bar.skip || ![bar.x, bar.y, bar.base, bar.width, bar.height].every(isFiniteNumber)) continue;
        const upright = !(meta.vScale && meta.vScale.axis === "x");
        const [left, top] = local(upright ? bar.x - bar.width / 2 : Math.min(bar.x, bar.base), upright ? Math.min(bar.y, bar.base) : bar.y - bar.height / 2);
        const [right, bottom] = local(upright ? bar.x + bar.width / 2 : Math.max(bar.x, bar.base), upright ? Math.max(bar.y, bar.base) : bar.y + bar.height / 2);
        const measure = (x, y) => Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));
        stamp(left - 1, top - 1, right + 1, bottom + 1, marks, measure, 1);
        fallbacks.push({ mark: marks, measure });
        marks += 1;
      }
    } else {
      const places = placesOf(meta);
      for (const place of places) {
        if (place.drawn < POINT_DRAWN_MIN_RADIUS) continue;
        const [cx, cy] = local(place.x, place.y);
        const reach = place.drawn * ratio + 1;
        const measure = (x, y) => Math.hypot(x - cx, y - cy);
        stamp(cx - reach, cy - reach, cx + reach, cy + reach, marks, measure, reach);
        if (!line) fallbacks.push({ mark: marks, measure });
        marks += 1;
      }
      if (line && places.length >= 2) {
        // The points' pixels are settled: a piece of line is offered only the pixels no point holds.
        const held = owner.map((mark) => (mark >= 0 ? 1 : 0));
        const widest = meta.dataset && meta.dataset.options && isFiniteNumber(meta.dataset.options.borderWidth) ? meta.dataset.options.borderWidth : 0;
        const pad = (widest * ratio) / 2 + 2;
        const pairs = places.slice(1).map((place, i) => [places[i], place]);
        if (meta.type === "radar" && places.length > 2) pairs.push([places[places.length - 1], places[0]]);
        for (const [from, to] of pairs) {
          const [ax, ay] = local(from.x, from.y);
          const [bx, by] = local(to.x, to.y);
          const [dx, dy] = [bx - ax, by - ay];
          const length = dx * dx + dy * dy;
          const measure = (x, y) => {
            const t = length > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
            return Math.hypot(x - ax - t * dx, y - ay - t * dy);
          };
          const mark = marks;
          const steps = Math.max(1, Math.ceil(Math.sqrt(length) / pad));
          for (let step = 0; step < steps; step += 1) {
            const [sx, sy] = [ax + (dx * step) / steps, ay + (dy * step) / steps];
            const [ex, ey] = [ax + (dx * (step + 1)) / steps, ay + (dy * (step + 1)) / steps];
            for (let py = Math.max(0, Math.floor(Math.min(sy, ey) - pad)); py <= Math.min(rect.h - 1, Math.ceil(Math.max(sy, ey) + pad)); py += 1) {
              for (let px = Math.max(0, Math.floor(Math.min(sx, ex) - pad)); px <= Math.min(rect.w - 1, Math.ceil(Math.max(sx, ex) + pad)); px += 1) {
                const k = py * rect.w + px;
                if (!footprint[k] || held[k]) continue;
                const distance = measure(px + 0.5, py + 0.5);
                if (distance <= pad) offer(k, mark, distance);
              }
            }
          }
          fallbacks.push({ mark, measure });
          marks += 1;
        }
      }
    }
    const alone = new Array(marks).fill(0);
    const seen = new Array(marks).fill(0);
    for (const k of pixels) {
      if (owner[k] < 0) {
        const [x, y] = [(k % rect.w) + 0.5, Math.floor(k / rect.w) + 0.5];
        for (const { mark, measure } of fallbacks) offer(k, mark, measure(x, y));
      }
      if (owner[k] < 0) continue;
      alone[owner[k]] += 1;
      if (shown[k]) seen[owner[k]] += 1;
    }
    // A series whose pixels belong to no mark (nothing placed) is not called hidden on that account.
    if (!alone.some((count) => count > 0)) return true;
    return alone.some((count, mark) => count > 0 && seen[mark] >= MARK_SHOWN_SHARE * count - FLOAT_SLACK);
  }

  /** markedPlaces, one true or false for each of `places` (the place shows a mark), in the order of `places`. */
  function markedFlags(mask, rect, places, reaches, ratio, specks = reaches, uncut = null) {
    const nearest = new Map();
    const groups = groupSides(mask, rect.w, { x0: 0, y0: 0, x1: rect.w, y1: rect.h });
    // The far-edge rule: `uncut` is { mask, at }; a place whose `at` is true is read on `uncut.mask` and its groups, not on `mask`.
    const whole = uncut && uncut.at.some(Boolean) ? groupSides(uncut.mask, rect.w, { x0: 0, y0: 0, x1: rect.w, y1: rect.h }) : null;
    const within = places.map((place, i) => {
      const radius = reaches[i];
      const [cx, cy] = [place.x * ratio - rect.x, place.y * ratio - rect.y];
      const [x0, x1] = [Math.max(0, Math.floor(cx - radius)), Math.min(rect.w - 1, Math.ceil(cx + radius))];
      const [y0, y1] = [Math.max(0, Math.floor(cy - radius)), Math.min(rect.h - 1, Math.ceil(cy + radius))];
      const hits = [];
      for (let py = y0; py <= y1; py += 1) {
        for (let px = x0; px <= x1; px += 1) {
          const k = py * rect.w + px;
          const [from, sized] = whole && uncut.at[i] ? [uncut.mask, whole] : [mask, groups];
          if (!from[k] || sized.sides[sized.label[k]] < specks[i] - FLOAT_SLACK) continue;
          const [dx, dy] = [px + 0.5 - cx, py + 0.5 - cy];
          if (dx * dx + dy * dy > radius * radius) continue;
          const d = Math.sqrt(dx * dx + dy * dy);
          hits.push([k, d]);
          if (!nearest.has(k) || d < nearest.get(k)) nearest.set(k, d);
        }
      }
      return hits;
    });
    return within.map((hits) => hits.some(([k, d]) => d <= nearest.get(k) + NEAREST_TIE_PIXELS));
  }

  /** How far the farthest of `pixels` lies from what `distances` (distanceFrom) was made from; Infinity when it was made from nothing. */
  function farthestFrom(pixels, distances, w, h) {
    let most = 0;
    for (const k of pixels) {
      if (distances[k] >= w + h + 1) return Infinity;
      if (distances[k] > most) most = distances[k];
    }
    return most;
  }

  /**
   * How much of a piece of text's height shows: of the rows of pixels the text moves alone (`alone`, over a
   * rectangle `w` wide), the share in which at least half of what it moves alone still moves on the chart (`seen`). A word whose top half is
   * painted over keeps under half of its rows by this count, even where its lower half holds over half of its pixels.
   */
  function rowShareSeen(seen, alone, w) {
    let [rows, kept] = [0, 0];
    for (let y = 0; y * w < alone.length; y += 1) {
      let [own, still] = [0, 0];
      for (let x = 0; x < w; x += 1) {
        const k = y * w + x;
        if (!alone[k]) continue;
        own += 1;
        if (seen[k]) still += 1;
      }
      if (own === 0) continue;
      rows += 1;
      if (still >= NAME_SHARE_ALONE * own) kept += 1;
    }
    return rows === 0 ? 0 : kept / rows;
  }

  /** Is an animation still running on any element of any visible series? (element.$animations, UNPUBLISHED_READINGS in chartjs-drawn.js) */
  function animationRunning(chart) {
    for (const meta of chart.getSortedVisibleDatasetMetas()) {
      for (const element of [...(meta.data || []), ...(meta.dataset ? [meta.dataset] : [])]) {
        for (const list of [element.$animations, element.options && element.options.$animations].filter(Boolean)) {
          if (Object.values(list).some((animation) => animation && typeof animation.active === "function" && animation.active())) return true;
        }
      }
    }
    return false;
  }

  /** Put an own property on `target` and note how to take it off again. `list` is what unshadow reads. */
  function shadowed(list, target, name, value) {
    list.push({ target, name, had: Object.prototype.hasOwnProperty.call(target, name), prev: target[name] });
    target[name] = value;
  }

  /** Take every shadow off, last first: the own property comes back as it was, or goes. */
  function unshadow(list) {
    for (const { target, name, had, prev } of list.reverse()) {
      if (had) target[name] = prev;
      else delete target[name];
    }
  }

  /**
   * Run `redraw` with the text of one legend entry, axis name or title treated by shadowing fillText and strokeText on the context for its
   * length (the published canvas API; nothing of Chart.js's is touched). Only text equal to a line of the thing's own is meant, and where
   * `positional` is true only if drawn inside its box (TEXT_SLACK either way; a rotated axis title has no place to test, so it is matched by
   * its words). The place is where the text lands on the canvas: fillText's point taken through the context's transform (getTransform, in
   * backing pixels) and divided by `ratio`, backing pixels per layout pixel. Chart.js draws a title at (0, 0) after moving the context to
   * the title's place (tested raw, a title anywhere but the canvas's top-left corner was never met). The shadow comes
   * off whatever happens.
   * - `only` false: that text is LEFT OUT and everything else is drawn (what it moves on the chart).
   * - `only` true: that text is the ONLY thing drawn (every other piece of text, and every fill, stroke, rectangle and image, is silenced),
   *   which is what it moves ALONE.
   * @returns {number} How many pieces of the thing's text were met
   */
  function withText(ctx, { box, lines, positional, only, ratio = 1 }, redraw) {
    const proto = Object.getPrototypeOf(ctx);
    const shadows = [];
    const wanted = new Set(lines.map(String));
    let met = 0;
    const inside = (x, y) => x >= box.left - TEXT_SLACK && x <= box.right + TEXT_SLACK && y >= box.top - TEXT_SLACK && y <= box.bottom + TEXT_SLACK;
    // Where a point given to fillText lands, in layout pixels. A context with no getTransform is taken as drawing where it is told.
    const landsAt = (context, x, y) => {
      if (typeof context.getTransform !== "function") return [x, y];
      const m = context.getTransform();
      return [(m.a * x + m.c * y + m.e) / ratio, (m.b * x + m.d * y + m.f) / ratio];
    };
    const shadow = (name) =>
      function (text, x, y, ...rest) {
        const target = wanted.has(String(text)) && (!positional || inside(...landsAt(this, x, y)));
        if (target) met += 1;
        if (only ? !target : target) return undefined;
        return proto[name].call(this, text, x, y, ...rest);
      };
    shadowed(shadows, ctx, "fillText", shadow("fillText"));
    shadowed(shadows, ctx, "strokeText", shadow("strokeText"));
    if (only) {
      for (const name of PAINT_METHODS) if (typeof ctx[name] === "function") shadowed(shadows, ctx, name, () => undefined);
    }
    try {
      redraw();
    } finally {
      unshadow(shadows);
    }
    return met;
  }

  /** Does Chart.js fill under this series' line? Its Filler plugin keeps what it resolved at the last update on meta.$filler (UNPUBLISHED_READINGS). */
  const hasFill = (meta) => !!meta.$filler && meta.$filler.fill !== false && meta.$filler.fill !== undefined && meta.$filler.fill !== null;

  /**
   * Run `redraw` with every dataset in `all` left out except `keep` ({ meta, item, lineOnly, noPoints }: a series, or one segment of a pie or
   * doughnut by its index; null keeps none), and with the legend, the titles and every scale left out too (chart.boxes, published: each box's
   * draw is shadowed, and a scale's own draw methods, which its layers call). This is "drawn alone". With `lineOnly` the
   * series' own fill is left out as well: Chart.js's Filler plugin draws a fill only for a series whose meta.$filler it finds, so that is set to
   * null for the redraw (a series is held to what its line and points move). With `noPoints` its points' own draw is
   * shadowed too, which leaves its line alone. Everything goes back in a `finally`: meta.visible, meta.data, meta.$filler and
   * each own property.
   */
  function withDatasetsAlone(chart, all, keep, redraw) {
    const shadows = [];
    const put = [];
    for (const meta of all) {
      if (keep && meta === keep.meta) {
        if (keep.item !== undefined) {
          put.push([meta, "data", meta.data]);
          meta.data = [meta.data[keep.item]];
        }
        if (keep.lineOnly) {
          put.push([meta, "$filler", meta.$filler]);
          meta.$filler = null;
        }
        continue;
      }
      put.push([meta, "visible", meta.visible]);
      meta.visible = false;
    }
    try {
      for (const box of Array.isArray(chart.boxes) ? chart.boxes : []) {
        if (!box || typeof box.draw !== "function") continue;
        shadowed(shadows, box, "draw", () => undefined);
        for (const name of SCALE_DRAW_METHODS) if (typeof box[name] === "function") shadowed(shadows, box, name, () => undefined);
      }
      if (keep && keep.noPoints) for (const element of Array.isArray(keep.meta.data) ? keep.meta.data : []) if (element && typeof element.draw === "function") shadowed(shadows, element, "draw", () => undefined);
      redraw();
    } finally {
      unshadow(shadows);
      for (const [meta, name, value] of put) meta[name] = value;
    }
  }

  /** Two numbers that name an image's bytes, so two series that draw the same pixels can be told without keeping the images. */
  function hashImage(image) {
    const words = new Uint32Array(image.data.buffer, image.data.byteOffset, image.data.length >> 2);
    let [a, b] = [0x811c9dc5, 0x01000193];
    for (let i = 0; i < words.length; i += 1) {
      a = Math.imul(a ^ words[i], 0x01000193) >>> 0;
      b = Math.imul(b + words[i] + i, 0x85ebca6b) >>> 0;
    }
    return `${a}.${b}.${words.length}`;
  }

  /** How many pixels of an image drawn on a clear canvas move against that clear canvas: what a thing moves ALONE. */
  function movedFromClear(image) {
    const clear = { data: new Uint8ClampedArray(image.data.length) };
    const whole = { x: 0, y: 0, w: image.width, h: image.height };
    return movedPixels(clear, image.width, image, whole, whole);
  }

  // ---------------------------------------------------------------------
  // The check
  // ---------------------------------------------------------------------

  /**
   * Redraw the chart with ONE thing left out at a time and count the pixels that move (the picture decides "can
   * this be seen", the model everything else). In order, with the canvas put back exactly whatever happens:
   *   1. the animation test (element.$animations): a chart still animating is refused, before a pixel is read;
   *   2. the snapshot of the whole backing store (a canvas tainted by a cross-origin image refuses the read: nothing has been drawn yet);
   *   3. one plain chart.draw(): the canvas holds paint Chart.js did not draw when at least the floor of pixels move by SEEN_STEP against the
   *      snapshot. Not "any pixel": Chart.js's own first frame omits an axis border that every later frame draws (measured: the
   *      border is drawn at z 0 before the grid layer, at z 1, works out where it goes), at most 49 of 255 apart, where a seen paint is
   *      51 or more. A baseline taken after one plain draw would let that draw wipe a page's watermark and compare clean, so the snapshot is
   *      what the plain draw is compared with;
   *   4. each visible series left out by meta.visible = false (a series and its own fill), counted over the plot area; each pie or doughnut
   *      segment left out by taking it out of meta.data for one draw;
   *      and, when it passes the floor, drawn alone (withDatasetsAlone) and held to SEEN_SHARE_ALONE of what that moves; two series whose
   *      alone images are byte for byte the same are one picture;
   *   5. where the words name a legend or a radar's axis names: each legend entry's text, and each axis name's, left out by withText,
   *      counted over its own box, and held to NAME_SHARE_ALONE of what it moves alone (withText, `only`); then each title the words
   *      name (claims.titles), the same way;
   *   6. putImageData(snapshot), in a `finally`.
   * A series, segment or axis name moving fewer pixels than the floor, or too small a share of what it moves alone, is refused, by name. An
   * unseen legend entry is reported apart: the words leave the legend sentence out (bar and line) or the chart is refused (radar), it does
   * not refuse here. An unseen title is listed in `titlesUnseen` and left out of the words.
   * @param {Object} chart - A Chart.js chart that has been laid out and drawn
   * @param {Object} claims - claimsOf(config) from chartjs-drawn.js: the family, whether the words name a legend, and `titles`: the titles
   *   the words name and the drawn chart shows, each { key, text, box, positional }
   * @returns {{differences: string[], found: Object[], legendUnseen: boolean, titlesUnseen: string[]}} `found` is each difference with its
   *   kind (see difference()); `differences` is the same sentences alone
   */
  function checkSeen(chart, claims) {
    movedStep = SEEN_STEP;
    const pale = claims.pale || { series: new Set(), items: new Set() };
    const found = [];
    const differences = [];
    const note = (item) => {
      found.push(item);
      differences.push(item.sentence);
    };
    // shownClear: of claims.covered, the series with at least the seen floor of pixels clear of the edges of what is drawn over them.
    const result = { differences, found, legendUnseen: false, titlesUnseen: [], shownClear: new Set() };
    const [canvas, ctx] = [chart.canvas, chart.ctx];
    if (!canvas || !ctx || typeof ctx.getImageData !== "function" || typeof ctx.putImageData !== "function" || typeof chart.draw !== "function") {
      note(difference("the canvas cannot be read, so what it shows cannot be checked", "picture-not-checked", {}));
      return result;
    }
    if (animationRunning(chart)) {
      note(difference(ANIMATING_WORDS));
      return result;
    }
    const [W, H] = [canvas.width, canvas.height];
    let snapshot;
    try {
      snapshot = ctx.getImageData(0, 0, W, H);
    } catch (err) {
      note(difference(err && err.name === "SecurityError" ? TAINTED_WORDS : `the canvas cannot be read (${err && err.name})`, "picture-not-checked", {}));
      return result;
    }
    // The floor, in backing pixels: SEEN_SHOWN_PIXELS shown square pixels, scaled by the larger of the backing pixels per shown pixel each way
    // so device pixel ratio and the size the page shows the canvas both move it.
    const ratio = W / (chart.width > 0 ? chart.width : W);
    const box = typeof canvas.getBoundingClientRect === "function" ? canvas.getBoundingClientRect() : null;
    const factor = Math.max(box && box.width > 0 ? W / box.width : ratio, box && box.height > 0 ? H / box.height : ratio);
    const floor = SEEN_SHOWN_PIXELS * factor * factor;
    const area = chart.chartArea;
    const plot = clampRect({ x: area.left * ratio, y: area.top * ratio, w: (area.right - area.left) * ratio, h: (area.bottom - area.top) * ratio }, W, H);
    const whole = { x: 0, y: 0, w: W, h: H };
    const describeCount = (count) => `leaving it out moves ${count} pixels, under the ${Math.ceil(floor)} that show as ${SEEN_SHOWN_PIXELS} shown square pixels`;
    const describeShare = (count, alone, least, what = "") => `moves ${count} pixels${what}, under ${Math.round(least * 100)}% of the ${alone} it moves drawn alone`;
    // A name or title is seen when it moves the floor and at least NAME_SHARE_ALONE of what it moves alone, and
    // at least NAME_SHARE_ALONE of its rows keep half their pixels.
    const nameSeen = (count, alone, rows) => count >= floor && count >= NAME_SHARE_ALONE * alone && rows >= NAME_SHARE_ALONE;
    // How far, in whole backing pixels, a sliver may lie from the edge of the series it hugs: one shown pixel, rounded up
    // (distances are whole backing pixels, so the reach is held in them too).
    const sliverReach = Math.ceil(SLIVER_SHOWN_PIXELS * factor - FLOAT_SLACK);
    // Which way a cartesian chart's values run, for the one-colour distance (ChartMeta.vScale, published).
    const valueAxisIsX = (meta) => !!(meta.vScale && meta.vScale.axis === "x");
    try {
      chart.draw();
      const base = readRect(ctx, whole);
      if (!sameImage(snapshot, base) && movedPixels(snapshot, W, base, whole, whole) >= floor) {
        note(difference(PAGE_PAINT_WORDS, "page-paint", {}));
        return result;
      }
      // What each thing moves on the chart is counted where a pixel moves against BOTH the canvas as the PAGE holds it (`snapshot`) and this
      // call's own plain redraw (`base`). Against the page's canvas alone, a faint wash the page lays over the chart (under the 51 step the
      // paint test above refuses at) adds its own levels to a faint series' and counts a series nobody can see; against the
      // redraw alone, a faint veil the page paints over a faint series counts a series the page has all but hidden. Both, and
      // neither is counted.
      const movedOnChart = (other, rect) => {
        const mask = new Uint8Array(rect.w * rect.h);
        const [s, b, o] = [snapshot.data, base.data, other.data];
        for (let y = 0; y < rect.h; y += 1) {
          for (let x = 0; x < rect.w; x += 1) {
            const j = (y * rect.w + x) * 4;
            const i = ((rect.y + y) * W + rect.x + x) * 4;
            if (movedAt(s, i, o, j) && movedAt(b, i, o, j)) mask[y * rect.w + x] = 1;
          }
        }
        return mask;
      };
      const all = chart.getSortedVisibleDatasetMetas();
      // The rectangle a SERIES is read over: the chart area grown on each side by the most any visible series'
      // clip lets it out on that side, to the edge of the canvas where Chart.js does not clip that side. Chart.js draws a dot on an auto
      // scale's edge whole, across the axis line, so a series read over the plot alone is judged by the part of its dot inside it. Segments of
      // a pie or doughnut, text and names keep their own boxes (the plot, and their own).
      const reachOf = Object.fromEntries(["left", "top", "right", "bottom"].map((side) => [side, clipGrowth(all, side)]));
      const edge = {
        left: reachOf.left === Infinity ? 0 : Math.max(0, area.left - reachOf.left),
        top: reachOf.top === Infinity ? 0 : Math.max(0, area.top - reachOf.top),
        right: reachOf.right === Infinity ? W / ratio : Math.min(W / ratio, area.right + reachOf.right),
        bottom: reachOf.bottom === Infinity ? H / ratio : Math.min(H / ratio, area.bottom + reachOf.bottom),
      };
      const drawArea = clampRect({ x: edge.left * ratio, y: edge.top * ratio, w: (edge.right - edge.left) * ratio, h: (edge.bottom - edge.top) * ratio }, W, H);
      // Which pixels of drawArea lie inside the chart area; null where the two are one rectangle. A series' PIXELS are read over drawArea, so
      // a dot on the plot's edge is judged whole. How far a pixel inside the chart area lies from the edge of another series is still measured
      // on the chart area alone, with that series cut to it, as it was before a series was read past the chart area: there the plot's edge is
      // where the picture of the plot ends, not an edge of that series, so a line that runs out through the plot's edge has no edge there.
      // A pixel outside the chart area is measured against the whole of the other series.
      const insidePlot = drawArea.x === plot.x && drawArea.y === plot.y && drawArea.w === plot.w && drawArea.h === plot.h ? null : new Uint8Array(drawArea.w * drawArea.h);
      if (insidePlot) {
        for (let y = Math.max(0, plot.y - drawArea.y); y < Math.min(drawArea.h, plot.y - drawArea.y + plot.h); y += 1) {
          insidePlot.fill(1, y * drawArea.w + Math.max(0, plot.x - drawArea.x), y * drawArea.w + Math.min(drawArea.w, plot.x - drawArea.x + plot.w));
        }
      }
      const edgeDistances = (from) => {
        const whole = distanceFrom(from, drawArea.w, drawArea.h);
        if (!insidePlot) return whole;
        const cut = new Uint8Array(from.length);
        for (let k = 0; k < from.length; k += 1) if (from[k] && insidePlot[k]) cut[k] = 1;
        const within = distanceFrom(cut, drawArea.w, drawArea.h);
        for (let k = 0; k < whole.length; k += 1) if (insidePlot[k]) whole[k] = within[k];
        return whole;
      };
      // The canvas with every dataset, the legend, the titles and the scales left out: what "alone" is counted against.
      let clear;
      withDatasetsAlone(chart, all, null, () => {
        chart.draw();
        clear = readRect(ctx, whole);
      });
      const drawnAlone = (keep, rect = plot) => {
        let solo;
        withDatasetsAlone(chart, all, keep, () => {
          chart.draw();
          solo = readRect(ctx, rect);
        });
        return solo;
      };
      const alikes = new Map();
      // Each series' own line and points, as a mask over the plot (what it moves drawn alone, its fill left out), in the order drawn over the
      // ones after it: getSortedVisibleDatasetMetas lists the series Chart.js draws last first, so each one is drawn over every one after it.
      const footprints = [];
      // Every series drawn over the next one, in the same order, whether the call has said it shows or not: what covers a value.
      const coverList = [];
      // Its values' places inside the plot, for the one-colour distance and the tip rule. A value on the plot's
      // edge is inside it; its dot is read whole, over drawArea.
      const inPlot = (p) => p.x >= area.left - TEXT_SLACK && p.x <= area.right + TEXT_SLACK && p.y >= area.top - TEXT_SLACK && p.y <= area.bottom + TEXT_SLACK;
      for (const meta of all) {
        movedStep = pale.series.has(meta.index) ? PALE_STEP : SEEN_STEP;
        if (ARC_TYPES.includes(meta.type)) {
          const arcs = meta.data;
          for (let item = 0; item < arcs.length; item += 1) {
            if (itemSwitchedOff(chart, item)) continue;
            movedStep = pale.items.has(item) ? PALE_STEP : SEEN_STEP;
            let other;
            meta.data = arcs.filter((_, k) => k !== item);
            try {
              chart.draw();
              other = readRect(ctx, plot);
            } finally {
              meta.data = arcs;
            }
            const count = countOf(movedOnChart(other, plot));
            if (count < floor) {
              note(difference(`segment ${item} of series ${meta.index} cannot be seen: ${describeCount(count)}`, "segment-not-seen", { item }));
              continue;
            }
            const alone = movedPixels(clear, W, drawnAlone({ meta, item }), plot, plot);
            if (count < SEEN_SHARE_ALONE * alone) note(difference(`segment ${item} of series ${meta.index} cannot be seen: leaving it out ${describeShare(count, alone, SEEN_SHARE_ALONE)}`, "segment-not-seen", { item }));
          }
          continue;
        }
        // A gradient or a pattern has no opacity to read, so how faint it is is asked of the picture: where the series drawn alone moves too
        // few pixels to register, its faint pixels are counted. Where it registers it is held to the ordinary step, covered or not.
        if (pale.paints && pale.paints.has(meta.index) && movedPixels(clear, W, drawnAlone({ meta }, drawArea), drawArea, drawArea) < floor) movedStep = PALE_STEP;
        const was = meta.visible;
        let other;
        meta.visible = false;
        try {
          chart.draw();
          other = readRect(ctx, drawArea);
        } finally {
          meta.visible = was;
        }
        const onChart = movedOnChart(other, drawArea);
        const count = countOf(onChart);
        if (count < floor) {
          note(difference(`series ${meta.index} cannot be seen: ${describeCount(count)}`, "series-not-seen", { series: meta.index }));
          // A series the call says does not show still paints over the values under it, where it paints at all (drawn alone it moves at least the
          // seen floor of pixels), so it is a cover of them. Whether it paints is read only if a value asks.
          let paintsAlone = null;
          const paints = () => {
            if (paintsAlone === null) paintsAlone = movedPixels(clear, W, drawnAlone({ meta }, drawArea), drawArea, drawArea) >= floor;
            return paintsAlone;
          };
          if (!ARC_TYPES.includes(meta.type)) coverList.push({ index: meta.index, meta, places: placesOf(meta).filter(inPlot), paints });
          continue;
        }
        // What it moves alone, and its line and points: one more redraw where Chart.js fills under its line.
        const solo = drawnAlone({ meta }, drawArea);
        const filled = hasFill(meta);
        const lineAlone = filled ? drawnAlone({ meta, lineOnly: true }, drawArea) : solo;
        const footprint = movedMask(clear, W, lineAlone, drawArea, drawArea);
        const own = countOf(footprint);
        // A series whose line and points move nothing alone (a fill with no line Chart.js draws) is held to its fill.
        const [kept, alone, what] = own > 0 ? [countOf(onChart, footprint), own, filled ? " of its line and points" : ""] : [count, movedPixels(clear, W, solo, drawArea, drawArea), ""];
        // Its line's width in backing pixels (LineElement options, published), for the one-colour sliver test below; 0 for a series with no line.
        const lineWidth = meta.dataset && meta.dataset.options && isFiniteNumber(meta.dataset.options.borderWidth) ? meta.dataset.options.borderWidth * ratio : 0;
        // Its filled area: the pixels it moves alone beyond its line and points. Its fill's own colour is the main colour of those pixels, as the
        // canvas drew it, whatever the option says (a `fill` with `above` or `below`, a gradient or a pattern draw another colour than
        // `backgroundColor`); null where it has no area. It is read for the fill sentence's test of whether a series drawn over it
        // covers its area.
        const soloMask = filled ? movedMask(clear, W, solo, drawArea, drawArea) : null;
        const areaMask = filled ? beyondOf(soloMask, footprint) : null;
        const areaCount = filled ? countOf(areaMask) : 0;
        const fillColour = areaCount > 0 ? coreColour(solo, areaMask) : null;
        // Is its area one colour, drawn alone? A fill drawn over an area of stripes, a gradient or two tones hides nobody's area, since none of
        // the plain colours it could be is the whole of it.
        const areaOneColour = fillColour !== null && isOneColour(solo, areaMask, fillColour);
        // Does it draw a line that a pixel shows? Its line, drawn alone with its points left out, moves at least one pixel (a line
        // drawn in a clear colour moves none). One more redraw, made only where a sentence needs it.
        let lineMoves = null;
        const lineDrawn = () => {
          if (lineMoves === null) lineMoves = drawsLine(meta) && movedPixels(clear, W, drawnAlone({ meta, lineOnly: true, noPoints: true }, drawArea), drawArea, drawArea) > 0;
          return lineMoves;
        };
        footprints.push({ index: meta.index, mask: footprint, colour: coreColour(lineAlone, footprint), lineWidth, filled, fillColour, areaMask, meta });
        Object.assign(footprints[footprints.length - 1], { type: meta.type, places: placesOf(meta).filter(inPlot), line: drawsLine(meta), axisX: valueAxisIsX(meta) });
        coverList.push(footprints[footprints.length - 1]);
        // Does the picture show its filled area? A series
        // with a fill and a line or points of its own shows its area where the AREA, what the series moves on the chart beyond its line and
        // points, keeps at least the same share of what it moves alone beyond them; unless a series drawn over it has a fill in the same colour,
        // which covers its area in its own colour so that nobody can say whose it is. The area is asked by itself: a fill
        // Chart.js resolves and draws clear moves nothing beyond the line, so it has no area to show, however much of the line shows.
        const current = footprints[footprints.length - 1];
        const wholeAlone = filled && own > 0 ? movedPixels(clear, W, solo, drawArea, drawArea) : 0;
        const [areaAlone, areaShown] = [wholeAlone - own, count - kept];
        // A series drawn over it covers its area where its fill is drawn in the same colour as this one's AND lies on this area: it moves at
        // least AREA_COVER_SHARE of the pixels this area moves alone (a fill of the same colour somewhere else, or
        // above a line the other lies below, covers none of it). Both colours are the ones the canvas drew; a series with no area has none.
        const coversArea = (earlier) => earlier.filled && areaOneColour && current.fillColour !== null && earlier.fillColour !== null && sameColour(current.fillColour, earlier.fillColour) && countOf(areaMask, earlier.areaMask) >= AREA_COVER_SHARE * areaCount;
        const fillShows = filled && own > 0 && areaAlone > 0 && areaShown >= SEEN_SHARE_ALONE * areaAlone && !footprints.slice(0, -1).some(coversArea);
        // How many of its line and points' pixels that show lie clear of the edge of every series drawn over it: a pixel
        // within one shown pixel of such an edge is a fringe, and it is not counted. The distances are kept on each series, as the sliver test
        // below keeps them.
        // It counts its line and points unless a list of other pixels is given (nothingClear below gives its filled area's).
        const clearShown = (given) => {
          const pixels = given || pixelsOf(own > 0 ? bothOf(onChart, footprint) : onChart);
          const clearOfAll = new Uint8Array(pixels.length).fill(1);
          for (const earlier of footprints.slice(0, -1)) {
            earlier.distances = earlier.distances || edgeDistances(earlier.mask);
            if (!earlier.inward && pixels.some((k) => earlier.mask[k])) earlier.inward = edgeDistances(outsideOf(earlier.mask));
            beyondEdge(pixels, earlier.mask, earlier.distances, earlier.inward, sliverReach, clearOfAll);
          }
          return countOf(clearOfAll);
        };
        // Does any one mark of it show? Its line, points or bars by anyMarkShows; its filled area is a mark too,
        // held to the same share of what it moves alone, unless a series over it covers it in its own colour (coversArea above).
        // Where a fill of its own colour covers it, only the part of its area outside every such cover can be told apart, so only that part counts.
        const covers = filled ? footprints.slice(0, -1).filter(coversArea) : [];
        const clearArea = () => areaMask.reduce((sum, on, k) => (on && !covers.some((cover) => cover.areaMask[k]) ? sum + 1 : sum), 0);
        const areaIsMark = filled && (covers.length > 0 ? areaCount > 0 && clearArea() >= MARK_SHOWN_SHARE * areaCount - FLOAT_SLACK : own > 0 ? areaAlone > 0 && areaShown >= MARK_SHOWN_SHARE * areaAlone - FLOAT_SLACK : count >= MARK_SHOWN_SHARE * alone - FLOAT_SLACK);
        const marksShow = () => areaIsMark || (own > 0 && anyMarkShows(meta, footprint, bothOf(onChart, footprint), drawArea, ratio, drawsLine(meta)));
        // Does no more than a hairline of it show? Fewer than the seen floor of its pixels, its filled area included (outside every cover of its
        // own colour), lie clear of the edge of every series drawn over it. A strip, a crescent, a tip or a band is plain to see and is not
        // "does not show", however small a share of its mark it is.
        const areaShowing = () => (filled && own > 0 ? pixelsOf(onChart).filter((k) => areaMask[k] && !covers.some((cover) => cover.areaMask[k])) : []);
        const nothingClear = () => clearShown() + clearShown(areaShowing()) < floor;
        // The picture overrules a settings warning only where what is clear is also a tenth of the series' own line and points: a scrap of a
        // few pixels at an axis corner does not show a series.
        if (claims.covered && claims.covered.has(meta.index) && !nothingClear() && clearShown() + clearShown(areaShowing()) >= SEEN_SHARE_ALONE * own) result.shownClear.add(meta.index);
        const notSeen = () => difference(`series ${meta.index} cannot be seen: no one of its marks keeps ${Math.round(MARK_SHOWN_SHARE * 100)}% of the pixels it moves drawn alone, and nothing of it shows past a hairline`, "series-not-seen", { series: meta.index });
        if (kept < SEEN_SHARE_ALONE * alone) {
          // A filled series whose line and points fail the share while its fill shows: the picture hides its line and
          // not its area. `drawsLine` is whether it draws a line at all: with none (`showLine: false`, a line 0 wide, or a line drawn in a
          // colour that moves no pixel) what the picture hides is its points. `someShown` is whether its line and
          // points show at least the seen floor of pixels clear of the edge of every series drawn over it: the picture hides
          // them where they do not, and shows only part of them where they do.
          if (fillShows) {
            note(difference(`series ${meta.index} cannot be seen as a line: leaving it out ${describeShare(kept, alone, SEEN_SHARE_ALONE, what)}, but the whole series keeps ${count} of the ${wholeAlone} it moves drawn alone`, "series-fill-only", { series: meta.index, drawsLine: lineWidth > 0 && lineDrawn(), someShown: clearShown() >= floor }));
            continue;
          }
          // Under a tenth of the whole series shows, but that is "does not show" only where no one mark does AND nothing of it shows past a
          // hairline. One mark that shows leaves only small parts, which the call drops and says nothing of; where only the
          // second fails nothing is said.
          if (marksShow()) note(difference(`series ${meta.index} cannot be seen: leaving it out ${describeShare(kept, alone, SEEN_SHARE_ALONE, what)}`, "series-only-parts", { series: meta.index }));
          else if (nothingClear()) note(notSeen());
          continue;
        }
        // Two series that draw the very same pixels are one picture (two identical red lines, each "seen" only through the
        // doubled edge of the other): the later one is refused as one.
        const key = hashImage(solo);
        if (alikes.has(key)) {
          note(difference(`series ${meta.index} draws the same pixels as series ${alikes.get(key)}, so a reader sees one`, "series-same-place", { series: meta.index, other: alikes.get(key) }));
          continue;
        }
        alikes.set(key, meta.index);
        // Over a tenth of the series shows with no one mark keeping a quarter of itself: it does not show only if nothing of it lies past a
        // hairline. A crescent or a strip that does is plain to see, and the checks below go on.
        if (!marksShow() && nothingClear()) {
          note(notSeen());
          continue;
        }
        // A sliver: every pixel this series shows on the chart, of its line and points, lies within one shown
        // pixel of the EDGE of the line and points of a series drawn over it. A fringe a fraction of a pixel wide counts whole by the share,
        // and a reader sees one line; a line seen through another series' translucent marks, well inside them, is seen. What is left
        // clear of every such edge is what the tip rule below counts as a mark.
        const seenOwn = own > 0 ? bothOf(onChart, footprint) : onChart;
        const shown = pixelsOf(seenOwn);
        const mine = footprints[footprints.length - 1];
        const clearOfEdges = new Uint8Array(shown.length).fill(1);
        // The same, but cut only for the series drawn over it that are not cartesian lines (the far-edge rule below).
        const clearOfOthers = new Uint8Array(shown.length).fill(1);
        const overLines = [];
        let refused = false;
        // The value of each place that lies under a series drawn over it, as how strong those covers are:
        // `strengths[i]` is the covers' joined opacity where points of a series drawn over it overlap the value's drawn circle and every one of them
        // has a colour that can be read (a matter of where the two are and how big, not of which pixels a faint cover moves),
        // and null for any other value, which keeps the tests that do not read strength. Read once, and only
        // where a test below asks.
        let strengths = null;
        // `underStrokes[i]`: strokes (a cross, a line, a dash) are among the covers of value i.
        const underStrokes = mine.places.map(() => false);
        const strengthsOf = () => {
          if (strengths) return strengths;
          const covers = coverList.slice(0, -1);
          const reach = reachesOf(meta, mine, ratio);
          strengths = mine.places.map((place, i) => {
            if (pixelsNear(mine.mask, drawArea, place, reach[i], ratio) === 0) return null;
            const trace = { strokes: false };
            const strength = coverStrength(covers, place, trace);
            underStrokes[i] = trace.strokes;
            return strength;
          });
          return strengths;
        };
        // Does every pixel of this series that shows lie by a value that is judged by its cover's strength? Those values do not count as a thin
        // edge along that cover: they are put back or not by the put-back below.
        const shownOnlyByCoveredValues = () => {
          const reach = reachesOf(meta, mine, ratio);
          const judged = strengthsOf();
          return shown.every((k) => {
            const [px, py] = [k % drawArea.w, Math.floor(k / drawArea.w)];
            return mine.places.some((place, i) => {
              if (judged[i] === null) return false;
              const [dx, dy] = [px + 0.5 - (place.x * ratio - drawArea.x), py + 0.5 - (place.y * ratio - drawArea.y)];
              return dx * dx + dy * dy <= (reach[i] + VALUE_RIM_PIXELS) * (reach[i] + VALUE_RIM_PIXELS);
            });
          });
        };
        for (const earlier of footprints.slice(0, -1)) {
          earlier.distances = earlier.distances || edgeDistances(earlier.mask);
          if (!earlier.inward && shown.some((k) => earlier.mask[k])) earlier.inward = edgeDistances(outsideOf(earlier.mask));
          if (mine.type === "line" && earlier.type === "line" && earlier.line && earlier.places.length > 0) overLines.push(earlier);
          else beyondEdge(shown, earlier.mask, earlier.distances, earlier.inward, sliverReach, clearOfOthers);
          if (beyondEdge(shown, earlier.mask, earlier.distances, earlier.inward, sliverReach, clearOfEdges) === 0 && !shownOnlyByCoveredValues()) {
            // Its line and points are all a sliver beside the other series'; where its filled area shows, that is what the picture shows
            // of it.
            if (fillShows) note(difference(`series ${meta.index} cannot be seen as a line apart from series ${earlier.index}: every pixel of it that shows lies within ${SLIVER_SHOWN_PIXELS} shown pixel of the edge of series ${earlier.index}'s line and points, but its filled area shows`, "series-fill-only", { series: meta.index, drawsLine: lineWidth > 0 && lineDrawn() }));
            else note(difference(`series ${meta.index} cannot be seen apart from series ${earlier.index}: every pixel of it that shows lies within ${SLIVER_SHOWN_PIXELS} shown pixel of the edge of series ${earlier.index}'s line and points`, "series-thin-edge", { series: meta.index, other: earlier.index }));
            refused = true;
            break;
          }
          if (!(earlier.lineWidth > 0) || !sameColour(mine.colour, earlier.colour)) continue;
          // In the colour of a line drawn over it, the two draw one band with no gap until they lie that line's width plus one shown pixel
          // apart (two red 3 px lines 3.2 px apart are one band). A line or radar series is held
          // to that at each value, by Chart.js's own places, which a whole-pixel distance cannot tell apart (it read 4 at 3.2, 3.5 and 4.0
          // px apart alike); it is refused when fewer than half of its values are told apart.
          const need = Math.ceil(earlier.lineWidth + factor - FLOAT_SLACK);
          if (LINE_TYPES.includes(mine.type) && LINE_TYPES.includes(earlier.type) && earlier.line && earlier.places.length > 0 && mine.places.length > 0) {
            const radial = mine.type === "radar";
            const apart = mine.places.filter((place) => {
              // Across the line, not upright: a steep line is closer than the upright gap says.
              const gap = valueGap(place, earlier, radial, mine.axisX);
              return gap === null || gap * crossFactor(place, earlier, radial, mine.axisX) * ratio >= need - FLOAT_SLACK;
            }).length;
            if (apart < MARKED_SHARE * mine.places.length) {
              note(difference(`series ${meta.index} cannot be seen apart from series ${earlier.index}: drawn in its colour, ${apart} of its ${mine.places.length} values lie at least the width of series ${earlier.index}'s line and one shown pixel from it, under half`, "series-one-band", { series: meta.index, other: earlier.index }));
              refused = true;
              break;
            }
            continue;
          }
          // Any other series under a line of its colour: its farthest pixel that shows, against that line's width in whole backing pixels.
          if (farthestFrom(shown, earlier.distances, drawArea.w, drawArea.h) <= Math.ceil(earlier.lineWidth - FLOAT_SLACK)) {
            note(difference(`series ${meta.index} cannot be seen apart from series ${earlier.index}: drawn in its colour, every pixel of it that shows lies within the width of series ${earlier.index}'s line`, "series-one-band", { series: meta.index, other: earlier.index }));
            refused = true;
            break;
          }
        }
        if (refused) continue;
        // The bar rule: a bar series is refused when fewer than half of its counted bars show. A bar is counted when its
        // rectangle (BarElement x, y, base, width, height: published) is at least one shown pixel along its value axis, so a bar of 0 or a
        // null is not counted. A bar shows when a group of its own mark pixels (shown, clear of the edges of every series drawn over it) lies
        // inside its rectangle and measures at least BAR_REACH_POINTS shown pixels across its longest side (Chart.js's default
        // point radius, the floor the point reach uses); a bar seen whole shows, a speck or sliver of one does not.
        if (mine.type === "bar") {
          const barMarks = new Uint8Array(drawArea.w * drawArea.h);
          shown.forEach((k, n) => {
            if (clearOfEdges[n]) barMarks[k] = 1;
          });
          const barReach = BAR_REACH_POINTS * ratio;
          const counted = [];
          for (const bar of Array.isArray(meta.data) ? meta.data : []) {
            if (!bar || bar.skip || ![bar.x, bar.y, bar.base, bar.width, bar.height].every(isFiniteNumber)) continue;
            const [vertical, along] = [!mine.axisX, mine.axisX ? [bar.x, bar.base] : [bar.y, bar.base]];
            const length = Math.abs(along[0] - along[1]) * ratio;
            if (length < factor - FLOAT_SLACK) continue;
            // The bar's rectangle in backing pixels over the area it is read over, cut to it.
            const [x0, x1] = vertical ? [bar.x - bar.width / 2, bar.x + bar.width / 2] : [Math.min(bar.x, bar.base), Math.max(bar.x, bar.base)];
            const [y0, y1] = vertical ? [Math.min(bar.y, bar.base), Math.max(bar.y, bar.base)] : [bar.y - bar.height / 2, bar.y + bar.height / 2];
            const box = {
              x0: Math.max(0, Math.floor(x0 * ratio - drawArea.x)),
              y0: Math.max(0, Math.floor(y0 * ratio - drawArea.y)),
              x1: Math.min(drawArea.w, Math.ceil(x1 * ratio - drawArea.x)),
              y1: Math.min(drawArea.h, Math.ceil(y1 * ratio - drawArea.y)),
            };
            counted.push(box.x1 > box.x0 && box.y1 > box.y0 ? groupSides(barMarks, drawArea.w, box).sides.some((side) => side >= barReach - FLOAT_SLACK) : false);
          }
          const showing = counted.filter(Boolean).length;
          if (counted.length > 0 && showing < MARKED_SHARE * counted.length) note(difference(`series ${meta.index} cannot be seen: ${showing} of its ${counted.length} bars show, under half`, "series-only-parts", { series: meta.index }));
          continue;
        }
        if (!MARKED_TYPES.includes(mine.type) || mine.places.length === 0) continue;
        // The tip rule: a mark of it shows at under half of its values. A mark is a pixel of it that shows, clear of the
        // edges of the series drawn over it (so a fringe on another line is no mark, and a line that parts from another at one value shows
        // at that value only), within its point as Chart.js draws it (radius plus half its border, at least Chart.js's default
        // radius of 3) plus its line's width of the value's place. A ring drawn by a wide border round a small radius is a mark.
        // A speck in a dash's or a bar's gap that falls that close to a value's place counts as a mark there. A pixel within reach of several
        // values counts only for the one nearest it, or for each one equally near: crowded values cannot share one sliver.
        const marks = new Uint8Array(drawArea.w * drawArea.h);
        shown.forEach((k, n) => {
          if (clearOfEdges[n]) marks[k] = 1;
        });
        const width = mine.line && meta.dataset && meta.dataset.options && isFiniteNumber(meta.dataset.options.borderWidth) ? meta.dataset.options.borderWidth : 0;
        // A speck must be as long as the reach, or as the series' own shortest dash where it has one and that is shorter.
        // A series with fewer than two drawn values draws no line segment, so its line's width adds nothing to the reach of its one value.
        const reaches = reachesOf(meta, mine, ratio);
        const ownDash = ownDashLength(meta.dataset && meta.dataset.options ? meta.dataset.options.borderDash : null) * ratio;
        // The far-edge rule: a thin line that runs beside a line drawn over it is cut into pieces by that
        // line's edge cut, and no piece is as long as the reach. At a value where this line's far edge lies at least FAR_EDGE_SHOWN_PIXELS
        // beyond the edge of every cartesian line drawn over it (the distance across, valueGap times crossFactor, plus half the difference
        // of the two widths), its marks and their group lengths are read before the cut made for those lines' edges; the cut made for any
        // other series' edge stands. Specks in a dash's gaps lie on the over line (a far edge of 0 or less), so they are still cut, and a
        // radar series is never read this way (its values crowd at the centre, and crossFactor has no distance across for it).
        const uncutMarks = new Uint8Array(drawArea.w * drawArea.h);
        shown.forEach((k, n) => {
          if (clearOfOthers[n]) uncutMarks[k] = 1;
        });
        const beside = mine.places.map((place) => {
          let met = false;
          for (const over of overLines) {
            const gap = width > 0 ? valueGap(place, over, false, mine.axisX) : null;
            if (gap === null) continue;
            const farEdge = (gap * crossFactor(place, over, false, mine.axisX) + (width - over.lineWidth / ratio) / 2) * ratio;
            if (farEdge < FAR_EDGE_SHOWN_PIXELS * factor - FLOAT_SLACK) return false;
            met = true;
          }
          return met;
        });
        // A value's speck is no longer than the series' own mark there, drawn alone (at every value). That holds
        // where the series' own mark at the value IS its point: a series with no line, or with fewer than two drawn values (so no line
        // segment). A dot or dash the series draws shorter than the reach (a point 2 pixels across, a dash) can then make a mark, and so can
        // a dot the edge of the area it is read over cuts. Where the series makes no mark there, the reach stands. The series' own mark is
        // read alone with one threshold and on the chart with another, so a whole dot can read one backing pixel shorter on the chart than
        // alone: the cap allows that pixel, as the dash cap does.
        const ownSides = ownGroupSides(mine.mask, drawArea, mine.places, reaches, ratio);
        const markIsPoint = !mine.line || placesOf(meta).length < 2;
        const specks = reaches.map((reach, i) => Math.min(reach, ownDash - OWN_DASH_SLACK_PIXELS, markIsPoint && ownSides[i] > 0 ? ownSides[i] - OWN_DASH_SLACK_PIXELS : Infinity));
        // The dot's own shown pixels (every pixel of it that shows), for the cut-dot test below and for the edge cut's exception just here.
        const shownMask = new Uint8Array(drawArea.w * drawArea.h);
        shown.forEach((k) => {
          shownMask[k] = 1;
        });
        // A value that the series drawn over it leaves most of keeps the pixels of it that show as marks: nothing of it is hidden, and the edge
        // cut would take a whole small dot that only touches a dot beside it. `overlap` is how many of the value's own pixels near
        // its place a series drawn over it also moves, drawn alone. It is put back where every own pixel near it shows and the cover does not
        // move them all (a dot wholly under a cover of its own size shows through it and is hidden), or where the cover moves none
        // of them, or at most TOUCH_OVERLAP_PIXELS of a point no wider than NARROW_POINT_SHOWN_PIXELS shown pixels (two dots that touch share
        // a pixel or two, and a value is not hidden by that).
        // Where a value lies wholly or almost wholly under points of the series drawn over it, the covers' strength
        // decides alone: it is put back where the covers' joined strength is under SEE_THROUGH_COVER_ALPHA, so that faint covers of any size
        // show the value through them. At or over it the value is hidden whatever the sizes and the zoom: it is not put back, and the marks it
        // already holds within its own drawn circle (pixels clear of every cover's edge, seen well inside a cover of its own size or larger) are
        // cleared, so that nothing of it counts as shown. Only its own circle is cleared, never its whole reach: a line through the value and
        // the values beside it keep their marks.
        const judged = coverList.length > 1 ? strengthsOf() : [];
        const coveredOwn = bothOf(mine.mask, unionOf(footprints.slice(0, -1).map((over) => over.mask), mine.mask.length));
        // A line shows between the dots drawn over its values where its own colour shows on the segment just outside the covers' drawn circles
        // (LINE_BAND_PIXELS past each one's drawn radius, on either side): the value's point is still hidden, but the line is marked there.
        const lineShowsPast = (place) => {
          if (!mine.line || placesOf(meta).length < 2) return false;
          let count = 0;
          for (const over of coverList.slice(0, -1)) {
            if (!Array.isArray(over.places) || (typeof over.paints === "function" && !over.paints())) continue;
            for (const q of over.places) {
              if (q.drawn < POINT_DRAWN_MIN_RADIUS || !(shareUnder(place.drawn, q.drawn, Math.hypot(q.x - place.x, q.y - place.y)) > 0)) continue;
              count += pixelsBetween(shownMask, drawArea, q, q.drawn * ratio, (q.drawn + LINE_BAND_PIXELS) * ratio, ratio);
            }
          }
          return count >= floor;
        };
        // Values marked by a rule of their own and not by a group of marks: the line outside the covers and the pieces strokes leave.
        const lineMarked = new Array(mine.places.length).fill(false);
        mine.places.forEach((place, i) => {
          const ownNear = pixelsNear(mine.mask, drawArea, place, reaches[i], ratio);
          if (ownNear === 0) return;
          if (judged[i] !== null && judged[i] !== undefined) {
            if (judged[i] < SEE_THROUGH_COVER_ALPHA) {
              markNear(marks, shownMask, drawArea, place, reaches[i], ratio);
              // Strokes cut a value they leave seen into pieces none of which need be as long as its reach: it is marked where at least the seen
              // floor of its own pixels show within its drawn circle.
              if (underStrokes[i] && pixelsNear(shownMask, drawArea, place, place.drawn * ratio, ratio) >= floor) lineMarked[i] = true;
            } else {
              clearNear(marks, drawArea, place, place.drawn * ratio, ratio);
              lineMarked[i] = lineShowsPast(place);
            }
            return;
          }
          const overlap = pixelsNear(coveredOwn, drawArea, place, reaches[i], ratio);
          const allShow = pixelsNear(shownMask, drawArea, place, reaches[i], ratio) >= ownNear;
          const narrow = 2 * place.drawn * ratio <= NARROW_POINT_SHOWN_PIXELS * factor + FLOAT_SLACK;
          if (!((allShow && overlap < ownNear) || overlap === 0 || (overlap <= TOUCH_OVERLAP_PIXELS && narrow))) return;
          markNear(marks, shownMask, drawArea, place, reaches[i], ratio);
        });
        const flags = markedFlags(marks, drawArea, mine.places, reaches, ratio, specks, { mask: uncutMarks, at: beside });
        lineMarked.forEach((marked, i) => {
          if (marked) flags[i] = true;
        });
        // A dot the edge of the area cuts is a mark only if the mark pixels within its reach are at least MARKED_SHARE of the series' own pixels
        // there: a strip a pixel wide along the edge has the length of the dot's quarter and not its area. The numerator is the
        // dot's own shown pixels, not the mark pixels: marks also drops each shown pixel within one shown pixel of the edge of a series drawn
        // over it, which takes far more than a shallow bite.
        const cutByArea = (place, reach) => place.x * ratio - drawArea.x - reach < 0 || place.y * ratio - drawArea.y - reach < 0 || place.x * ratio - drawArea.x + reach > drawArea.w || place.y * ratio - drawArea.y + reach > drawArea.h;
        mine.places.forEach((place, i) => {
          if (!flags[i] || !markIsPoint || !cutByArea(place, reaches[i])) return;
          if (pixelsNear(shownMask, drawArea, place, reaches[i], ratio) < MARKED_SHARE * pixelsNear(mine.mask, drawArea, place, reaches[i], ratio)) flags[i] = false;
        });
        const marked = flags.filter(Boolean).length;
        if (marked <MARKED_SHARE * mine.places.length) {
          // Its filled area shows where the whole series passes the share: that is what the picture shows of it, and
          // `someShown` says whether the marks of it that show clear of the edge of every series drawn over it are at least the seen floor of
          // pixels. A series that draws no line (`showLine` false, a line 0 wide, or a line that moves no pixel)
          // is a series of points, and the picture shows fewer than half of them; one point has no half, so a series
          // of one point is told only parts of it show.
          const widthOption = meta.dataset && meta.dataset.options ? meta.dataset.options.borderWidth : undefined;
          const drawsALine = mine.line && !(isFiniteNumber(widthOption) && widthOption <= 0) && lineDrawn();
          if (fillShows) note(difference(`series ${meta.index} cannot be seen as a line: a mark of it shows at ${marked} of its ${mine.places.length} values, under half, but its filled area shows`, "series-fill-only", { series: meta.index, drawsLine: lineWidth > 0 && lineDrawn(), someShown: countOf(marks) >= floor, rule: "half" }));
          else if (drawsALine || mine.places.length === 1) note(difference(`series ${meta.index} cannot be seen: a mark of it shows at ${marked} of its ${mine.places.length} values, under half`, "series-only-parts", { series: meta.index }));
          else note(difference(`series ${meta.index} cannot be seen: a mark of it shows at ${marked} of its ${mine.places.length} points, under half`, "series-few-points", { series: meta.index }));
        }
      }
      // Text, and everything after the series, is counted at the usual step.
      movedStep = SEEN_STEP;
      // What a piece of text moves alone and on the chart, counted over its own box.
      const textSeen = (edges, lines, positional) => {
        const rect = clampRect({ x: (edges.left - TEXT_SLACK) * ratio, y: (edges.top - TEXT_SLACK) * ratio, w: (edges.right - edges.left + 2 * TEXT_SLACK) * ratio, h: (edges.bottom - edges.top + 2 * TEXT_SLACK) * ratio }, W, H);
        let [without, only] = [null, null];
        withText(ctx, { box: edges, lines, positional, only: false, ratio }, () => {
          chart.draw();
          without = readRect(ctx, rect);
        });
        const onChart = movedOnChart(without, rect);
        const count = countOf(onChart);
        if (count < floor) return { seen: false, count, alone: null, rows: null };
        withText(ctx, { box: edges, lines, positional, only: true, ratio }, () => {
          chart.draw();
          only = readRect(ctx, rect);
        });
        const aloneMask = movedMask({ data: new Uint8ClampedArray(only.data.length) }, rect.w, only, { x: 0, y: 0, w: rect.w, h: rect.h }, { x: 0, y: 0, w: rect.w, h: rect.h });
        const alone = countOf(aloneMask);
        const rows = rowShareSeen(onChart, aloneMask, rect.w);
        return { seen: nameSeen(count, alone, rows), count, alone, rows };
      };
      // Each legend entry's own text, where the words say a legend names the series.
      const legend = chart.legend;
      const wantsLegend = (claims.family === "cartesian" && claims.namesSeriesByLegend) || (claims.family === "radial" && claims.legendNamesSeries);
      if (wantsLegend && legend && legend.options && legend.options.display && Array.isArray(legend.legendItems) && Array.isArray(legend.legendHitBoxes) && legend.legendItems.length === legend.legendHitBoxes.length) {
        for (let index = 0; index < legend.legendItems.length && !result.legendUnseen; index += 1) {
          const [item, hit] = [legend.legendItems[index], legend.legendHitBoxes[index]];
          if (!hit || ![hit.left, hit.top, hit.width, hit.height].every(isFiniteNumber)) {
            result.legendUnseen = true;
            break;
          }
          const edges = { left: hit.left, top: hit.top, right: hit.left + hit.width, bottom: hit.top + hit.height };
          if (!textSeen(edges, Array.isArray(item.text) ? item.text : [item.text], true).seen) result.legendUnseen = true;
        }
      }
      // Each radar axis name's own text.
      const scale = chart.scales ? chart.scales.r : undefined;
      if (claims.family === "radial" && scale && Array.isArray(scale._pointLabels) && typeof scale.getPointLabelPosition === "function" && scale.options && scale.options.display !== false && scale.options.pointLabels && scale.options.pointLabels.display !== false) {
        scale._pointLabels.forEach((label, index) => {
          const position = scale.getPointLabelPosition(index);
          if (!position || ![position.left, position.top, position.right, position.bottom].every(isFiniteNumber)) {
            note(difference(`the name of axis ${index} cannot be seen: it has no place on the canvas`, "axis-name-not-seen", { item: index }));
            return;
          }
          const read = textSeen(position, Array.isArray(label) ? label : [label], true);
          if (read.seen) return;
          const why = read.alone === null ? describeCount(read.count) : read.count < NAME_SHARE_ALONE * read.alone ? `leaving it out ${describeShare(read.count, read.alone, NAME_SHARE_ALONE)}` : `${Math.round(read.rows * 100)}% of its rows show, under half its height`;
          note(difference(`the name of axis ${index} cannot be seen: ${why}`, "axis-name-not-seen", { item: index }));
        });
      }
      // The titles the words name: the chart title and each axis title, as a legend entry is counted. An unseen one is
      // left out of the words, not refused. chartjs-drawn.js says which to look at and where each one is.
      for (const title of Array.isArray(claims.titles) ? claims.titles : []) {
        const edges = title.box;
        if (!edges || ![edges.left, edges.top, edges.right, edges.bottom].every(isFiniteNumber)) {
          result.titlesUnseen.push(title.key);
          continue;
        }
        const lines = Array.isArray(title.text) ? title.text : [title.text];
        if (!textSeen(edges, lines, title.positional).seen) result.titlesUnseen.push(title.key);
      }
    } catch (err) {
      logWarn("the chart could not be drawn again", err);
      note(difference(`the chart could not be drawn again to check what can be seen (${err && err.name})`, "picture-not-checked", {}));
    } finally {
      // The page's own pixels come back exactly, whatever happened above.
      try {
        ctx.putImageData(snapshot, 0, 0);
      } catch (err) {
        logError("the canvas could not be put back", err);
      }
    }
    return result;
  }

  logDebug("Chart.js drawn-chart pixel check initialised");

  const api = {
    checkSeen,
    SEEN_STEP,
    SEEN_SHOWN_PIXELS,
    SEEN_SHARE_ALONE,
    NAME_SHARE_ALONE,
    setLogLevel: function (level) {
      if (typeof level === "number" && level >= 0 && level <= 3) {
        currentLogLevel = level;
        logInfo(`Logging level changed to ${level}`);
      } else {
        logWarn("Invalid log level", level);
      }
    },
  };

  root.ChartDescribeChartJsDrawnPixels = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
