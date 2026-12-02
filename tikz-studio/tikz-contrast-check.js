/**
 * @file tikz-contrast-check.js
 * @description The TikZ contrast checker as a browser module (FI-36a). It reads one drawing's SVG against one background and says
 * which strokes, shape fills and text colours miss the WCAG bars; suggests a passing colour of the same hue for one that fails; and
 * finds, and swaps, where a drawing's TikZ source sets its colours. PURE LOGIC: it reads and writes no DOM, makes no network call,
 * calls no model and is called by nothing yet. The page side that shows a person the result is a later parcel (FI-36b).
 *
 * The SVG reader is a port of FI-34's checker (.claude/measurements/fi-34-tikz-contrast-check/check-contrast.mjs): the same rules, the
 * same numbers, with DOMParser in place of FI-34's regex reader. Where the checker cannot tell, it says so: text on a coloured fill is
 * judged against the page, not the fill; a fill the colour of the page reads as 1:1; large and small text are both reported; "touching"
 * is a bounding-box approximation; url() paints, clip paths, masks, filters, CSS in <style> and z-order are not modelled.
 *
 * PUBLIC API (window.TikzContrastCheck, frozen)
 *   BAR                                         { TEXT: 4.5, LARGE_TEXT: 3, GRAPHIC: 3 }
 *   checkSvg(svgText, backgroundHex)            the FI-34 result object, or { readable: false, error, pass: false, ... }
 *   suggestColour(hex, backgroundHex, bar)      { hex, ratio } | null
 *   findColourDefinitions(tikzSource)           { definitions, uses, inline }
 *   swapColourDefinition(tikzSource, name, hex) the source with that one definition's value replaced | null
 *
 * @module TikzContrastCheck
 */
(function () {
  "use strict";

  // Logging configuration
  const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }
  function logError(message, ...args) {
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[TikzContrastCheck]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[TikzContrastCheck]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[TikzContrastCheck]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[TikzContrastCheck]", message, ...args);
  }

  /** WCAG bars: text 4.5 (SC 1.4.3), large text and graphics 3 (SC 1.4.3, 1.4.11). */
  const BAR = Object.freeze({ TEXT: 4.5, LARGE_TEXT: 3, GRAPHIC: 3 });

  const DEFAULT_BACKGROUND = "#FFFFFF";
  const BYTE_MAX = 255;
  const RATIO_DECIMALS = 100; // ratios are rounded to two decimals, as FI-34's are
  const BOX_TOLERANCE = 0.01;
  const SVG_MIME = "image/svg+xml";
  const SKIPPED_TAGS = new Set(["defs", "symbol", "clippath", "mask", "marker", "pattern", "lineargradient", "radialgradient", "style", "title", "desc", "metadata"]);
  const SHAPE_TAGS = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
  const INHERITED_PAINT_KEYS = ["fill", "stroke", "stroke-width", "fill-opacity", "stroke-opacity", "color"];

  // The 148 CSS colour names and their hex values, as pairs.
  const NAMES = "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32".split(" ");
  const NAMED = new Map();
  for (let i = 0; i < NAMES.length; i += 2) NAMED.set(NAMES[i], NAMES[i + 1]);

  const hex2 = (n) => Math.max(0, Math.min(BYTE_MAX, Math.round(n))).toString(16).padStart(2, "0");
  const toHex = (rgb) => "#" + rgb.map(hex2).join("").toUpperCase();
  const round2 = (x) => Math.round(x * RATIO_DECIMALS) / RATIO_DECIMALS;

  /** Parse a CSS colour into { rgb: [r,g,b] (0-255), alpha } or null if it is not a plain colour. */
  function parseColour(text) {
    const s = String(text || "").trim().toLowerCase();
    if (!s) return null;
    let m = /^#([0-9a-f]{3})$/.exec(s);
    if (m) return { rgb: [...m[1]].map((c) => parseInt(c + c, 16)), alpha: 1 };
    m = /^#([0-9a-f]{6})$/.exec(s);
    if (m) return { rgb: [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)), alpha: 1 };
    m = /^#([0-9a-f]{8})$/.exec(s);
    if (m) return { rgb: [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)), alpha: parseInt(m[1].slice(6, 8), 16) / BYTE_MAX };
    m = /^rgba?\(([^)]+)\)$/.exec(s);
    if (m) {
      const parts = m[1].split(/[\s,\/]+/).filter(Boolean);
      if (parts.length < 3) return null;
      const ch = (p) => (p.endsWith("%") ? (parseFloat(p) / 100) * BYTE_MAX : parseFloat(p));
      const rgb = parts.slice(0, 3).map(ch);
      if (rgb.some(Number.isNaN)) return null;
      let alpha = 1;
      if (parts[3] !== undefined) alpha = parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
      return { rgb, alpha: Number.isNaN(alpha) ? 1 : alpha };
    }
    if (NAMED.has(s)) return parseColour("#" + NAMED.get(s));
    return null;
  }

  // WCAG 2.x relative luminance and contrast ratio.
  const lin = (c) => { const v = c / BYTE_MAX; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const luminance = (rgb) => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  const ratio = (a, b) => { const la = luminance(a), lb = luminance(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
  const blend = (rgb, alpha, bg) => rgb.map((c, i) => c * alpha + bg[i] * (1 - alpha));

  // ---- the SVG reader: DOMParser into the plain node shape FI-34's walk reads ----

  /** Copy a DOM element and its element children into { tag, attrs, children }; the tag is lower-cased. */
  function domToNode(el) {
    const attrs = {};
    for (const a of el.attributes) attrs[a.name] = a.value;
    const node = { tag: el.localName.toLowerCase(), attrs, children: [] };
    for (const child of el.children) node.children.push(domToNode(child));
    return node;
  }

  /** Parse SVG text. Returns { root } or { error }. Strict XML: a drawing that is not well-formed is reported, not guessed at. */
  function readTree(svgText) {
    if (typeof DOMParser === "undefined") return { error: "DOMParser is not available here" };
    const doc = new DOMParser().parseFromString(String(svgText), SVG_MIME);
    const problem = doc.querySelector("parsererror");
    if (problem) return { error: "The drawing is not well-formed SVG: " + String(problem.textContent || "").trim().split("\n")[0].slice(0, 200) };
    if (!doc.documentElement || doc.documentElement.localName.toLowerCase() !== "svg") return { error: "The drawing has no <svg> root element" };
    return { root: { tag: "#root", attrs: {}, children: [domToNode(doc.documentElement)] } };
  }

  /** Style="a:b;c:d" overrides presentation attributes. */
  function props(node) {
    const p = { ...node.attrs };
    if (node.attrs.style) for (const d of node.attrs.style.split(";")) { const i = d.indexOf(":"); if (i > 0) p[d.slice(0, i).trim()] = d.slice(i + 1).trim(); }
    return p;
  }

  // ---- transforms and boxes ----
  const IDENT = [1, 0, 0, 1, 0, 0];
  const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  function parseTransform(t) {
    let M = IDENT;
    for (const m of String(t || "").matchAll(/(matrix|translate|scale|rotate)\s*\(([^)]*)\)/g)) {
      const n = m[2].split(/[\s,]+/).filter(Boolean).map(Number);
      let T = IDENT;
      if (m[1] === "matrix" && n.length === 6) T = n;
      else if (m[1] === "translate") T = [1, 0, 0, 1, n[0] || 0, n[1] || 0];
      else if (m[1] === "scale") T = [n[0], 0, 0, n[1] === undefined ? n[0] : n[1], 0, 0];
      else if (m[1] === "rotate") { const a = ((n[0] || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); T = [c, s, -s, c, 0, 0]; if (n.length === 3) T = mul(mul([1, 0, 0, 1, n[1], n[2]], T), [1, 0, 0, 1, -n[1], -n[2]]); }
      M = mul(M, T);
    }
    return M;
  }
  const apply = (M, x, y) => [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]];

  function pathPoints(d) {
    const pts = [];
    let cx = 0, cy = 0, sx = 0, sy = 0;
    for (const seg of String(d).matchAll(/([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g)) {
      const cmd = seg[1], n = (seg[2].match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || []).map(Number), rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
      const put = (x, y) => { const px = rel ? cx + x : x, py = rel ? cy + y : y; pts.push([px, py]); return [px, py]; };
      if (C === "Z") { cx = sx; cy = sy; continue; }
      const step = { M: 2, L: 2, T: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7 }[C];
      for (let i = 0; i + step <= n.length; i += step) {
        if (C === "H") { cx = rel ? cx + n[i] : n[i]; pts.push([cx, cy]); }
        else if (C === "V") { cy = rel ? cy + n[i] : n[i]; pts.push([cx, cy]); }
        else if (C === "A") { [cx, cy] = put(n[i + 5], n[i + 6]); }
        else { for (let j = 0; j + 1 < step; j += 2) { const p = put(n[i + j], n[i + j + 1]); if (j === step - 2) { cx = p[0]; cy = p[1]; } } }
        if (C === "M" && i === 0) { sx = cx; sy = cy; }
      }
    }
    return pts;
  }
  function boxOf(node, M) {
    const p = props(node), f = (k) => parseFloat(p[k]);
    let pts = [];
    if (node.tag === "path") pts = pathPoints(p.d || "");
    else if (node.tag === "rect") pts = [[f("x") || 0, f("y") || 0], [(f("x") || 0) + f("width"), (f("y") || 0) + f("height")]];
    else if (node.tag === "circle") pts = [[f("cx") - f("r"), f("cy") - f("r")], [f("cx") + f("r"), f("cy") + f("r")]];
    else if (node.tag === "ellipse") pts = [[f("cx") - f("rx"), f("cy") - f("ry")], [f("cx") + f("rx"), f("cy") + f("ry")]];
    else if (node.tag === "polygon" || node.tag === "polyline") { const n = (p.points || "").match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || []; for (let i = 0; i + 1 < n.length; i += 2) pts.push([+n[i], +n[i + 1]]); }
    pts = pts.filter((q) => q.every(Number.isFinite)).map((q) => apply(M, q[0], q[1]));
    if (!pts.length) return null;
    return [Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1]))];
  }
  const boxesTouch = (a, b, tol = BOX_TOLERANCE) => a[0] <= b[2] + tol && b[0] <= a[2] + tol && a[1] <= b[3] + tol && b[1] <= a[3] + tol;

  /** The result for a drawing that could not be read: the same fields as a normal result, empty, plus the reason. */
  function unreadable(backgroundHex, error) {
    logWarn("checkSvg could not read the drawing:", error);
    return {
      readable: false, error, background: String(backgroundHex).toUpperCase(),
      strokes: [], fills: [], text: [], fillPairs: [], failingPairsNotTouchingApprox: 0,
      unresolved: { paints: [], use: 0, image: 0 },
      pass: false, problems: [error], verdict: "UNREADABLE: " + error,
    };
  }

  /**
   * Measure one SVG drawing against a background colour.
   *
   * Reads every stroke, shape fill and text colour (through inherited paint, `currentColor`, `style=""` and opacity, blended over the
   * background) and reports each distinct colour's WCAG ratio, every pair of fill colours, and a verdict: strokes and fills need 3:1
   * against the background, text 4.5:1 (3:1 if large; both are reported), touching fills 3:1 against each other.
   *
   * @param {string} svgText   the drawing's SVG source
   * @param {string} [backgroundHex="#FFFFFF"]  a plain colour (hex, rgb() or CSS name)
   * @returns {{background: string, strokes: Object[], fills: Object[], text: Object[], fillPairs: Object[], failingPairsNotTouchingApprox: number,
   *   unresolved: {paints: string[], use: number, image: number}, pass: boolean, problems: string[], verdict: string}
   *   | {readable: false, error: string, pass: false}}  The first shape is FI-34's result exactly. The second comes back, never thrown,
   *   when the SVG is not well-formed XML, DOMParser is missing, or the background is not a colour.
   */
  function checkSvg(svgText, backgroundHex = DEFAULT_BACKGROUND) {
    const bgColour = parseColour(backgroundHex);
    if (!bgColour) return unreadable(backgroundHex, "The background is not a colour: " + backgroundHex);
    const bg = bgColour.rgb;
    const read = readTree(svgText);
    if (read.error) return unreadable(backgroundHex, read.error);
    const tree = read.root;
    const bgHex = String(backgroundHex);
    const strokes = new Map(), fills = new Map(), texts = new Map(); // key = blended hex
    const unresolved = { paints: [], use: 0, image: 0 };
    const note = (map, hex, extra) => { const e = map.get(hex) || { hex, count: 0, source: new Set(), boxes: [] }; e.count++; if (extra.source) e.source.add(extra.source); if (extra.box) e.boxes.push(extra.box); map.set(hex, e); };

    function paintOf(value, inherited, alpha) {
      // returns {rgb} blended, "none", or null (unresolved)
      const v = String(value).trim();
      if (v === "none") return "none";
      if (v === "currentcolor" || v === "currentColor") return resolve(inherited.color, inherited, alpha, true);
      return resolve(v, inherited, alpha, false);
    }
    function resolve(v, inherited, alpha, viaCurrent) {
      const c = parseColour(v);
      if (!c) return viaCurrent ? null : { unresolved: v };
      return { rgb: blend(c.rgb, alpha * c.alpha, bg), source: viaCurrent ? "currentColor" : v.toLowerCase() };
    }

    function walk(node, inh, M) {
      if (SKIPPED_TAGS.has(node.tag)) return;
      const p = props(node);
      const here = { ...inh };
      for (const k of INHERITED_PAINT_KEYS) if (p[k] !== undefined && p[k] !== "inherit") here[k] = p[k];
      here.opacity = inh.opacity * (p.opacity !== undefined ? Math.max(0, Math.min(1, parseFloat(p.opacity))) : 1);
      const T = node.attrs.transform ? mul(M, parseTransform(node.attrs.transform)) : M;
      if (node.tag === "use") unresolved.use++;
      if (node.tag === "image") unresolved.image++;
      const hasColour = (s) => s !== "none" && s !== undefined;
      if (node.tag === "text") {
        const fo = parseFloat(here["fill-opacity"]);
        const r = paintOf(here.fill, here, here.opacity * (Number.isNaN(fo) ? 1 : fo));
        if (r && r !== "none") { if (r.unresolved) unresolved.paints.push("text fill " + r.unresolved); else note(texts, toHex(r.rgb), { source: r.source }); }
        else if (r === null) unresolved.paints.push("text currentColor");
        return; // a text element's tspans share its paint here; glyph shapes are not separate marks
      }
      if (SHAPE_TAGS.has(node.tag)) {
        const sw = parseFloat(here["stroke-width"]);
        const so = parseFloat(here["stroke-opacity"]), fo = parseFloat(here["fill-opacity"]);
        const hasLine = node.tag === "line" || node.tag === "polyline"; // fill on an open line is invisible in practice
        const box = boxOf(node, T);
        if (hasColour(here.stroke) && !(sw === 0)) {
          const r = paintOf(here.stroke, here, here.opacity * (Number.isNaN(so) ? 1 : so));
          if (r && r !== "none") { if (r.unresolved) unresolved.paints.push("stroke " + r.unresolved); else note(strokes, toHex(r.rgb), { source: r.source }); }
          else if (r === null) unresolved.paints.push("stroke currentColor");
        }
        if (!hasLine && hasColour(here.fill)) {
          const r = paintOf(here.fill, here, here.opacity * (Number.isNaN(fo) ? 1 : fo));
          if (r && r !== "none") { if (r.unresolved) unresolved.paints.push("fill " + r.unresolved); else note(fills, toHex(r.rgb), { source: r.source, box }); }
          else if (r === null) unresolved.paints.push("fill currentColor");
        }
        return;
      }
      for (const ch of node.children) walk(ch, here, T);
    }
    const rootInherit = { fill: "#000", stroke: "none", "stroke-width": "1", "fill-opacity": "1", "stroke-opacity": "1", color: "#000", opacity: 1 };
    walk(tree, rootInherit, IDENT);

    const against = (map, bar, extra) => [...map.values()].map((e) => {
      const rgb = parseColour(e.hex).rgb, r = ratio(rgb, bg);
      return { hex: e.hex, count: e.count, sources: [...e.source], ratio: round2(r), ...extra(r, bar) };
    }).sort((a, b) => a.ratio - b.ratio);
    const strokeRows = against(strokes, BAR.GRAPHIC, (r, b) => ({ pass3: r >= b }));
    const fillRows = against(fills, BAR.GRAPHIC, (r, b) => ({ pass3: r >= b }));
    const textRows = against(texts, BAR.TEXT, (r) => ({ pass45: r >= BAR.TEXT, passLarge3: r >= BAR.LARGE_TEXT }));

    const pairs = [];
    const fl = [...fills.values()];
    for (let i = 0; i < fl.length; i++) for (let j = i + 1; j < fl.length; j++) {
      const r = ratio(parseColour(fl[i].hex).rgb, parseColour(fl[j].hex).rgb);
      let touches = false;
      for (const a of fl[i].boxes) { for (const b of fl[j].boxes) if (a && b && boxesTouch(a, b)) { touches = true; break; } if (touches) break; }
      pairs.push({ a: fl[i].hex, b: fl[j].hex, ratio: round2(r), pass3: r >= BAR.GRAPHIC, touchesApprox: touches });
    }
    pairs.sort((x, y) => x.ratio - y.ratio);

    // Verdict: strokes and fills against the background at 3:1, text at 4.5 (and 3 if large), touching fill pairs at 3:1.
    const problems = [];
    for (const s of strokeRows) if (!s.pass3) problems.push(`line ${s.hex} is ${s.ratio}:1 on ${bgHex.toUpperCase()} (needs 3, short by ${(3 - s.ratio).toFixed(2)})`);
    for (const s of fillRows) if (!s.pass3) problems.push(`fill ${s.hex} is ${s.ratio}:1 on ${bgHex.toUpperCase()} (needs 3, short by ${(3 - s.ratio).toFixed(2)})`);
    for (const s of textRows) if (!s.pass45) problems.push(`text ${s.hex} is ${s.ratio}:1 on ${bgHex.toUpperCase()} (needs 4.5, or 3 if large; short by ${(4.5 - s.ratio).toFixed(2)})`);
    for (const q of pairs) if (!q.pass3 && q.touchesApprox) problems.push(`touching fills ${q.a} and ${q.b} are ${q.ratio}:1 (needs 3, short by ${(3 - q.ratio).toFixed(2)})`);
    const nonTouching = pairs.filter((q) => !q.pass3 && !q.touchesApprox).length;
    const verdict = problems.length ? "FAIL: " + problems.join("; ") : "PASS";
    return {
      background: bgHex.toUpperCase(),
      strokes: strokeRows, fills: fillRows.map(({ ...r }) => r), text: textRows,
      fillPairs: pairs, failingPairsNotTouchingApprox: nonTouching,
      unresolved: { paints: [...new Set(unresolved.paints)], use: unresolved.use, image: unresolved.image },
      pass: problems.length === 0, problems, verdict,
    };
  }

  // ---- suggesting a colour that passes ----

  // OKLCH search settings. A gamut-edge colour can sit a hair outside [0, 1] from rounding in the matrices, so allow that much.
  const GAMUT_EPSILON = 1e-6;
  const SEARCH_ITERATIONS = 48;
  const NEUTRAL_CHROMA = 1e-4; // below this a colour is a grey and its hue means nothing
  const OKLCH_LIGHTNESS = { BLACK: 0, WHITE: 1 };
  const MIN_BAR = 1; // a contrast ratio is never below 1

  function gammaEncode(v) {
    const c = Math.max(0, Math.min(1, v));
    return BYTE_MAX * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  }

  /** sRGB bytes to OKLCH (Ottosson's OKLab matrices). */
  function rgbToOklch(rgb) {
    const [r, g, b] = rgb.map(lin);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    const C = Math.hypot(a, bb);
    return { L, C: C < NEUTRAL_CHROMA ? 0 : C, h: Math.atan2(bb, a) };
  }

  /** OKLCH to linear sRGB (may fall outside [0, 1]). */
  function oklchToLinear(L, C, h) {
    const a = C * Math.cos(h), b = C * Math.sin(h);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  }
  const inGamut = (linear) => linear.every((v) => v >= -GAMUT_EPSILON && v <= 1 + GAMUT_EPSILON);

  /** The sRGB bytes for an OKLCH colour; chroma is reduced, hue and lightness held, until it fits the gamut. */
  function oklchToRgb(L, C, h) {
    let linear = oklchToLinear(L, C, h);
    if (!inGamut(linear)) {
      let lo = 0, hi = C;
      for (let i = 0; i < SEARCH_ITERATIONS; i++) {
        const mid = (lo + hi) / 2;
        if (inGamut(oklchToLinear(L, mid, h))) lo = mid; else hi = mid;
      }
      linear = oklchToLinear(L, lo, h);
    }
    return linear.map((v) => Math.round(gammaEncode(v)));
  }

  /**
   * Walk lightness from `from` toward `target` (0 black, 1 white) for the smallest move whose hex meets `bar` against `bg`.
   * Returns the colour and how far lightness moved, or null if even `target` misses the bar.
   */
  function searchLightness(start, bg, bar, target) {
    const endRgb = oklchToRgb(target, start.C, start.h);
    if (ratio(endRgb, bg) < bar) return null;
    let fail = start.L, pass = target;
    for (let i = 0; i < SEARCH_ITERATIONS; i++) {
      const mid = (fail + pass) / 2;
      if (ratio(oklchToRgb(mid, start.C, start.h), bg) >= bar) pass = mid; else fail = mid;
    }
    return { rgb: oklchToRgb(pass, start.C, start.h), moved: Math.abs(pass - start.L) };
  }

  /**
   * The nearest colour of the same hue that meets `bar` against a background.
   *
   * COLOUR SPACE: OKLCH. Lightness is close to perceptual and hue holds still as lightness changes, where HSL lightness drifts the hue
   * (a darkened HSL yellow turns brown-green early) and does not track how bright a colour looks. The colour keeps its OKLCH hue and
   * chroma and only lightness moves, in whichever direction (darker, or lighter) needs the smaller move; on a white page that is darker
   * and on a dark page lighter. Where the chroma does not fit sRGB at the new lightness it is reduced, hue held. The search runs on
   * rounded hex values, so the colour returned meets the bar as a hex and not only as a float.
   *
   * @param {string} hex            the colour that fails (hex, rgb() or CSS name)
   * @param {string} backgroundHex  the page colour it sits on
   * @param {number} bar            the ratio wanted (4.5 for small text, 3 for lines, shapes and large text)
   * @returns {{hex: string, ratio: number} | null}  the colour as upper-case #RRGGBB and its ratio to two decimals. A colour that already
   *   meets the bar comes back as itself. null when the inputs are not colours or no colour of that hue can reach the bar.
   */
  function suggestColour(hex, backgroundHex, bar) {
    const colour = parseColour(hex), background = parseColour(backgroundHex);
    if (!colour || !background || !Number.isFinite(bar) || bar < MIN_BAR) return null;
    const rgb = colour.rgb.map(Math.round), bg = background.rgb;
    if (ratio(rgb, bg) >= bar) return { hex: toHex(rgb), ratio: round2(ratio(rgb, bg)) };
    const start = rgbToOklch(rgb);
    const candidates = [OKLCH_LIGHTNESS.BLACK, OKLCH_LIGHTNESS.WHITE].map((target) => searchLightness(start, bg, bar, target)).filter(Boolean);
    if (!candidates.length) {
      logDebug("suggestColour found no colour of that hue that reaches", bar, "on", backgroundHex);
      return null;
    }
    const best = candidates.reduce((a, b) => (b.moved < a.moved ? b : a));
    return { hex: toHex(best.rgb), ratio: round2(ratio(best.rgb, bg)) };
  }

  // ---- finding and swapping where the TikZ source sets its colours ----

  // xcolor's base colours (the ones always available), as bytes.
  const XCOLOR_BASE = Object.freeze({
    red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255], cyan: [0, 255, 255], magenta: [255, 0, 255], yellow: [255, 255, 0],
    black: [0, 0, 0], white: [255, 255, 255], gray: [128, 128, 128], darkgray: [64, 64, 64], lightgray: [191, 191, 191],
    brown: [191, 128, 64], lime: [191, 255, 0], olive: [128, 128, 0], orange: [255, 128, 0], pink: [255, 191, 191],
    purple: [191, 0, 64], teal: [0, 128, 128], violet: [128, 0, 128],
  });
  const MODEL = Object.freeze({ RGB: "RGB", RGB_FRACTION: "rgb", HTML: "HTML", GRAY: "gray" });
  const FRACTION_DECIMALS = 4; // n/255 to four decimals rounds back to n, so a fractional model round-trips exactly
  const PERCENT_MAX = 100;
  const COLOUR_EXPRESSION = /^([A-Za-z][A-Za-z0-9]*)((?:![0-9.]+(?:![A-Za-z][A-Za-z0-9]*)?)*)$/;
  const RGB_FORM = /^\{?\s*rgb(?:,\s*\d+)?\s*:/;
  const STYLE_KEY = /\.(?:append |prefix )?style$/;
  const DEFINITION_COMMAND = Object.freeze({ DEFINE: "definecolor", LET: "colorlet" });
  const DEFINECOLOR_PATTERN = /\\definecolor\s*\{([^{}]*)\}\s*\{([^{}]*)\}\s*\{([^{}]*)\}/dg;
  const COLORLET_PATTERN = /\\colorlet\s*\{([^{}]*)\}\s*(?:\[[^\]]*\]\s*)?\{([^{}]*)\}/dg;
  const COLOUR_COMMAND_PATTERN = /\\(?:text|page|node|)color\s*\{([^{}]*)\}/g;

  /** Blank every `%` comment, keeping offsets and line breaks, so the scans below never read a commented-out colour. */
  function blankComments(source) {
    return source.replace(/[^\r\n]*/g, (line) => {
      for (let i = 0; i < line.length; i++) {
        if (line[i] !== "%") continue;
        let slashes = 0;
        for (let j = i - 1; j >= 0 && line[j] === "\\"; j--) slashes++;
        if (slashes % 2 === 0) return line.slice(0, i) + " ".repeat(line.length - i);
      }
      return line;
    });
  }
  const lineAt = (source, offset) => source.slice(0, offset).split("\n").length;

  /** A byte triple from a fraction triple, or null. */
  const fromFractions = (parts, scale) => {
    if (parts.length !== 3) return null;
    const nums = parts.map((p) => (/^\s*\d*\.?\d+\s*$/.test(p) ? parseFloat(p) : NaN));
    if (nums.some((n) => Number.isNaN(n) || n < 0 || n > scale)) return null;
    return nums.map((n) => Math.round((n / scale) * BYTE_MAX));
  };

  /** The bytes a \definecolor model and value give, or null for a model this module does not read. */
  function resolveDefinition(model, value) {
    const text = value.trim();
    if (model === MODEL.RGB) return fromFractions(text.split(","), BYTE_MAX);
    if (model === MODEL.RGB_FRACTION) return fromFractions(text.split(","), 1);
    if (model === MODEL.HTML) return /^[0-9a-fA-F]{6}$/.test(text) ? [0, 2, 4].map((i) => parseInt(text.slice(i, i + 2), 16)) : null;
    if (model === MODEL.GRAY) return fromFractions([text, text, text], 1);
    return null;
  }

  /** The bytes an xcolor expression such as `blue!70!black` gives, using known names; null when any term is unknown. */
  function resolveExpression(expression, known) {
    const m = COLOUR_EXPRESSION.exec(expression.trim());
    if (!m) return null;
    const lookup = (name) => known.get(name) || XCOLOR_BASE[name] || null;
    let current = lookup(m[1]);
    if (!current) return null;
    const rest = m[2] ? m[2].slice(1).split("!") : [];
    for (let i = 0; i < rest.length; i += 2) {
      const percent = parseFloat(rest[i]);
      const hasOther = i + 1 < rest.length;
      const other = hasOther ? lookup(rest[i + 1]) : XCOLOR_BASE.white;
      if (!other || Number.isNaN(percent) || percent < 0 || percent > PERCENT_MAX) return null;
      current = current.map((c, k) => Math.round((c * percent + other[k] * (PERCENT_MAX - percent)) / PERCENT_MAX));
    }
    return current;
  }

  /** Every definition in the source, in order, with the spans a swap needs. Internal. */
  function scanDefinitions(source) {
    const code = blankComments(source);
    const found = [];
    for (const m of code.matchAll(DEFINECOLOR_PATTERN)) {
      found.push({ command: DEFINITION_COMMAND.DEFINE, name: m[1].trim(), model: m[2].trim(), value: m[3].trim(), start: m.index, end: m.index + m[0].length, modelSpan: m.indices[2], valueSpan: m.indices[3] });
    }
    for (const m of code.matchAll(COLORLET_PATTERN)) {
      found.push({ command: DEFINITION_COMMAND.LET, name: m[1].trim(), model: null, value: m[2].trim(), start: m.index, end: m.index + m[0].length, modelSpan: null, valueSpan: m.indices[2] });
    }
    found.sort((a, b) => a.start - b.start);
    const known = new Map();
    for (const d of found) {
      const bytes = d.command === DEFINITION_COMMAND.DEFINE ? resolveDefinition(d.model, d.value) : resolveExpression(d.value, known);
      d.bytes = bytes;
      d.hex = bytes ? toHex(bytes) : null;
      if (bytes) known.set(d.name, bytes);
    }
    return { code, definitions: found, known };
  }

  /** Split on top-level commas, ignoring any inside {} or []. */
  function splitTopLevel(text) {
    const parts = [];
    let depth = 0, from = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === "\\") { i++; continue; }
      if (c === "{" || c === "[") depth++;
      else if (c === "}" || c === "]") depth--;
      else if (c === "," && depth === 0) { parts.push(text.slice(from, i)); from = i + 1; }
    }
    parts.push(text.slice(from));
    return parts.map((p) => p.trim()).filter(Boolean);
  }

  /** Index of the `]` matching the `[` at `open`, ignoring any inside {}; -1 if none. */
  function closingBracket(code, open) {
    let square = 0, curly = 0;
    for (let i = open; i < code.length; i++) {
      const c = code[i];
      if (c === "\\") { i++; continue; }
      if (c === "{") curly++;
      else if (c === "}") curly--;
      else if (curly === 0 && c === "[") square++;
      else if (curly === 0 && c === "]") { square--; if (square === 0) return i; }
    }
    return -1;
  }

  /** One pass over the option lists, `\color`-style commands and `.style` bodies; counts uses of defined names and inline expressions. */
  function scanUses(code, definedNames) {
    const uses = new Map();
    const inline = new Map(); // expression as written -> { kind, count }
    const addInline = (expression, kind) => {
      const e = inline.get(expression) || { expression, kind, count: 0 };
      e.count++;
      inline.set(expression, e);
    };

    function considerValue(raw) {
      let text = raw.trim();
      if (RGB_FORM.test(text)) { addInline(text, "rgb"); return; }
      if (text.startsWith("{") && text.endsWith("}")) text = text.slice(1, -1).trim();
      const m = COLOUR_EXPRESSION.exec(text);
      if (!m) return;
      const terms = text.split("!").filter((t) => /^[A-Za-z]/.test(t));
      const known = terms.filter((t) => definedNames.has(t) || XCOLOR_BASE[t]);
      for (const t of terms) if (definedNames.has(t)) uses.set(t, (uses.get(t) || 0) + 1);
      const isMix = text.includes("!");
      if (isMix && known.length) { addInline(text, "mix"); return; }
      if (!isMix && !definedNames.has(text) && XCOLOR_BASE[text]) addInline(text, "named");
    }

    function scanOptions(text) {
      for (const item of splitTopLevel(text)) {
        const eq = item.indexOf("=");
        if (eq < 0) { considerValue(item); continue; }
        const key = item.slice(0, eq).trim(), value = item.slice(eq + 1).trim();
        if (STYLE_KEY.test(key)) { scanOptions(value.startsWith("{") && value.endsWith("}") ? value.slice(1, -1) : value); continue; }
        considerValue(value);
      }
    }

    for (let i = code.indexOf("["); i >= 0; i = code.indexOf("[", i + 1)) {
      const close = closingBracket(code, i);
      if (close > i) scanOptions(code.slice(i + 1, close));
    }
    for (const m of code.matchAll(COLOUR_COMMAND_PATTERN)) considerValue(m[1]);
    return { uses, inline };
  }

  /**
   * Find where a TikZ source sets its colours.
   *
   * Reads every `\definecolor{name}{model}{value}` and `\colorlet{name}{expression}` outside `%` comments. The hex is given for the models
   * RGB (0-255), rgb (0-1), HTML and gray (0-1); any other model is reported unresolved, with a null hex. A `\colorlet` is resolved when
   * its expression uses xcolor's base colours (`blue!70!black`), earlier definitions or both. It also counts, in option lists, `\color`
   * commands and `.style` bodies, how often each defined name is used and how many colours are written inline (an xcolor base colour name,
   * a mix such as `blue!70!black`, or an `{rgb,255:...}` form), so a caller can tell a colour set in one place from one written out
   * wherever it is used. A read of the text; it does not run TeX, so a colour set by a macro or a `\foreach` is not seen.
   *
   * @param {string} tikzSource
   * @returns {{definitions: {command: string, name: string, line: number, model: (string|null), value: string, hex: (string|null),
   *   resolved: boolean, timesDefined: number, uses: number}[], inline: {total: number, expressions: {expression: string, kind: string, count: number}[]}}}
   */
  function findColourDefinitions(tikzSource) {
    const source = String(tikzSource || "");
    const { code, definitions } = scanDefinitions(source);
    const names = new Set(definitions.map((d) => d.name));
    const times = new Map();
    for (const d of definitions) times.set(d.name, (times.get(d.name) || 0) + 1);
    const { uses, inline } = scanUses(code, names);
    const expressions = [...inline.values()].sort((a, b) => b.count - a.count || a.expression.localeCompare(b.expression));
    return {
      definitions: definitions.map((d) => ({
        command: d.command, name: d.name, line: lineAt(source, d.start), model: d.model, value: d.value,
        hex: d.hex, resolved: d.hex !== null, timesDefined: times.get(d.name), uses: uses.get(d.name) || 0,
      })),
      inline: { total: expressions.reduce((n, e) => n + e.count, 0), expressions },
    };
  }

  const trimFraction = (n) => String(parseFloat(n.toFixed(FRACTION_DECIMALS)));

  /** The new value text for a definition in its own model, or null when the colour cannot be written in it. */
  function valueInModel(model, oldValue, bytes) {
    const separator = /,\s*/.exec(oldValue)?.[0] ?? ", ";
    if (model === MODEL.RGB) return bytes.join(separator);
    if (model === MODEL.RGB_FRACTION) return bytes.map((b) => trimFraction(b / BYTE_MAX)).join(separator);
    if (model === MODEL.HTML) return toHex(bytes).slice(1);
    if (model === MODEL.GRAY && bytes[0] === bytes[1] && bytes[1] === bytes[2]) return trimFraction(bytes[0] / BYTE_MAX);
    return null;
  }

  /**
   * Replace the colour one definition gives, and change nothing else.
   *
   * Only the value text between the braces moves, written back in the same model where it can be (RGB, rgb, HTML, and gray for a grey)
   * and otherwise as HTML. A `\colorlet` becomes a `\definecolor{name}{HTML}{RRGGBB}` on its own line. Every use of the name stays as it
   * was, so the whole drawing takes the new colour from the one place it is set.
   *
   * @param {string} tikzSource
   * @param {string} name      a colour defined exactly once in the source
   * @param {string} newHex    the replacement, a plain colour with no transparency
   * @returns {string|null}    the new source; null when the name is defined zero times or more than once, or newHex is not a colour
   */
  function swapColourDefinition(tikzSource, name, newHex) {
    const source = String(tikzSource || "");
    const colour = parseColour(newHex);
    if (!colour || colour.alpha !== 1) return null;
    const bytes = colour.rgb.map(Math.round);
    const matches = scanDefinitions(source).definitions.filter((d) => d.name === name);
    if (matches.length !== 1) {
      logDebug("swapColourDefinition: ", name, "is defined", matches.length, "times");
      return null;
    }
    const d = matches[0];
    if (d.command === DEFINITION_COMMAND.LET) {
      return source.slice(0, d.start) + `\\definecolor{${d.name}}{HTML}{${toHex(bytes).slice(1)}}` + source.slice(d.end);
    }
    const inModel = valueInModel(d.model, d.value, bytes);
    const [valueStart, valueEnd] = d.valueSpan;
    // Keep any space just inside the braces, so only the value itself changes.
    const raw = source.slice(valueStart, valueEnd);
    const lead = /^\s*/.exec(raw)[0], trail = /\s*$/.exec(raw)[0];
    const written = (text) => source.slice(0, valueStart) + lead + text + trail + source.slice(valueEnd);
    if (inModel !== null) return written(inModel);
    const [modelStart, modelEnd] = d.modelSpan;
    const withNewModel = source.slice(0, modelStart) + MODEL.HTML + source.slice(modelEnd, valueStart) + lead + toHex(bytes).slice(1) + trail + source.slice(valueEnd);
    return withNewModel;
  }

  window.TikzContrastCheck = Object.freeze({ BAR, checkSvg, suggestColour, findColourDefinitions, swapColourDefinition });
  logInfo("TikzContrastCheck ready");
})();
