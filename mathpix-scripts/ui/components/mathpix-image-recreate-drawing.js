/**
 * MathPix Image Recreate, the Drawing route (FI-37): the code that asks a text model for a TikZ
 * drawing and turns it into a picture, split out of mathpix-image-recreate.js with no change in
 * behaviour (that file passed 2,000 lines).
 *
 * One global, `window.ImageRecreateDrawing = { attach }`. The main file calls attach(ctx) once, at
 * load, passing the helpers both routes share and a getSession() for the open dialog's state, and
 * gets back the Drawing route's handlers and functions. Loads before mathpix-image-recreate.js.
 *
 * Every global is resolved at call time, never cached at load.
 *
 * @version 1.0.0 (FI-37)
 * @date 1 December 2026
 */


(function () {
  "use strict";

  // ============================================================================
  // LOGGING CONFIGURATION
  // ============================================================================

  const LOG_LEVELS = {
    ERROR: 0,
    WARN: 1,
    INFO: 2,
    DEBUG: 3,
  };

  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }

  function logError(message, ...args) {
    if (shouldLog(LOG_LEVELS.ERROR))
      console.error(`[ImageRecreateDrawing ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[ImageRecreateDrawing WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[ImageRecreateDrawing INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[ImageRecreateDrawing DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS (moved with the Drawing route; nothing else in the page uses them)
  // ============================================================================

  // The drawing's PNG is scaled so its longer side is near this many pixels (a TikZ drawing has no
  // pixel size of its own), within these limits.
  const DRAW_PNG_LONG_SIDE_PX = 1600;
  const DRAW_PNG_MIN_SCALE = 1;
  const DRAW_PNG_MAX_SCALE = 8;

  // The cost estimate for one Drawing press (OpenRouter). The adapter's output cap is not exposed,
  // so it is restated here: MAX_OUTPUT_TOKENS in tikz-studio/tikz-studio-llm.js. The sends cap is
  // read from the adapter, with this as the figure when it cannot be.
  const DRAW_OUTPUT_TOKENS_PER_SEND = 6000;
  const DRAW_SENDS_FALLBACK = 3;
  // Input allowances, in tokens: the first send carries the prompt file, the words and the
  // picture; each later send also carries the reply before it (up to the output cap) and TeX's
  // problems with it.
  const DRAW_FIRST_INPUT_TOKENS = 4000;
  const DRAW_RETRY_EXTRA_INPUT_TOKENS = 1500;
  const TOKENS_PER_MILLION = 1000000; // the registry's prices are US dollars per million tokens
  // What one Drawing press usually costs on OpenRouter, in US dollars, review round included (FI-12).
  // MEASURED by FI-11 on 22 November 2026 on google/gemini-4-argon: the median first drawing of six
  // pictures was $0.0156 (range $0.0075 to $0.0336) and the median review round of twelve was
  // $0.0100 (range $0.0052 to $0.0198), so $0.0156 + $0.0100. FI-10's two earlier presses, with no
  // review, cost $0.0172 and $0.0201. The ceiling above is the three-sends worst case; this is the
  // usual. The review's input allowance is covered: the second send is allowed 11,500 input tokens
  // and the largest review FI-11 measured used 9,302.
  const DRAW_FIRST_DRAWING_USUAL_USD = 0.0156;
  const DRAW_REVIEW_USUAL_USD = 0.01;
  const DRAW_USUAL_USD = DRAW_FIRST_DRAWING_USUAL_USD + DRAW_REVIEW_USUAL_USD;

  // FI-36b: added to every Drawing Make request, after the diagram-only sentence. The Picture route and a change press do not
  // carry it (a change press keeps the colours the code already has). It is also told to the person, in drawExplainText.
  const COLOUR_SENTENCE =
    "Use dark lines and text, with at most one other colour, and make every colour strong enough to read against that off-white background: text at least 4.5 to 1 and lines and shapes at least 3 to 1.";
  const COLOUR_EXPLAIN = "It also asks for dark lines and text and colours that are easy to read.";

  // FI-36b: a suggested colour is asked for this far past the bar, so it never lands at 4.51 against 4.5 (FI-36a's green did).
  const COLOUR_SUGGESTION_MARGIN = 0.1;
  // FI-36b: the box's first sentence is raised once, this long after focus has moved to "New picture". Same length as the
  // other after-focus waits in this file (a polite write inside the focus change's window can be dropped; only a listen settles it).
  const COLOUR_ALERT_DELAY_MS = 350;
  // The bars, restated for when the checker module has not loaded (it publishes the same figures as TikzContrastCheck.BAR).
  const COLOUR_BAR_FALLBACK = Object.freeze({ TEXT: 4.5, GRAPHIC: 3 });
  const COLOUR_ROLE = Object.freeze({ TEXT: "text", LINE: "line", FILL: "fill" });
  // FI-36d: a fill this close to the page colour (under 1.1 to 1) IS the page, not a colour. The prompt asks the model for a plain
  // off-white background (REENCODE_BACKGROUND), so it often paints with that colour (a backdrop, the inside of an open circle).
  // Measuring it against itself reads 1 to 1, and the suggested grey would turn an open circle into a filled one.
  const COLOUR_PAGE_FILL_RATIO = 1.1;
  // Colour words: hue bands in degrees, and the lightness and saturation limits that change a word.
  const COLOUR_GREY_SPREAD = 0.08;
  const COLOUR_BLACK_LIGHTNESS = 0.15;
  const COLOUR_WHITE_LIGHTNESS = 0.9;
  const COLOUR_DARK_LIGHTNESS = 0.4;
  const COLOUR_LIGHT_LIGHTNESS = 0.8;
  const COLOUR_HUE_BANDS = Object.freeze([
    { upTo: 15, word: "red" },
    { upTo: 45, word: "orange" },
    { upTo: 70, word: "yellow" },
    { upTo: 165, word: "green" },
    { upTo: 200, word: "teal" },
    { upTo: 260, word: "blue" },
    { upTo: 290, word: "purple" },
    { upTo: 345, word: "pink" },
  ]);

  // ============================================================================
  // ATTACH
  // ============================================================================

  /**
   * The Drawing route's own code. The main file passes the helpers it shares with the Picture
   * route in `ctx`; this returns the handlers and functions the main file calls. Nothing here is
   * a global except ImageRecreateDrawing.attach.
   */
  function attach(ctx) {
    const {
      byId,
      say,
      getSession,
      TEXT,
      ID_PREFIX,
      PROVIDER,
      FOUNDRY_CREDIT_TEXT,
      COST_NOT_REPORTED_TEXT,
      REENCODE_BACKGROUND,
      DIAGRAM_ONLY_EXPLAIN,
      formatPrice,
      formatCost,
      priceCheckUsd,
      imageSize,
      blobToDataUrl,
      manager,
      confirmGone,
      setRunning,
      clearMaking,
      showResult,
      refreshRoute,
      mathsSuffix,
      diagramOnlySuffix,
      CHANGE_WORDS_BEFORE_CODE,
      CHANGE_WORDS_BEFORE_CHANGE,
    } = ctx;

    // Which press the shared Drawing path is running. Each has its own button, wording and figures.
    const DRAW_PRESS = Object.freeze({
      MAKE: Object.freeze({ id: "make", busy: TEXT.DRAWING, line: TEXT.DRAWING, review: true }),
      CHANGE: Object.freeze({ id: "change", busy: TEXT.CHANGING, line: TEXT.CHANGING, review: false }),
    });

    // --------------------------------------------------------------------------
    // The Drawing route (FI-10)
    // --------------------------------------------------------------------------

    /** The TikZ tool's adapter and controller, or null when either has not loaded. */
    function drawTools() {
      const llm = window.TikzStudioLLM;
      const controller = window.TikzStudioController;
      if (!llm || typeof llm.generate !== "function") return null;
      if (!controller || typeof controller.initKit !== "function" || typeof controller.trialRender !== "function") return null;
      return { llm, controller };
    }

    /** How many sends one press may make: the adapter's own cap. */
    function drawSendsCap() {
      const llm = window.TikzStudioLLM;
      return llm && typeof llm.MAX_SENDS_PER_PRESS === "number" ? llm.MAX_SENDS_PER_PRESS : DRAW_SENDS_FALLBACK;
    }

    /**
     * The most one Drawing press should cost on OpenRouter, in US dollars, or null when it cannot be
     * worked out. Built from the registry's prices for the adapter's two drawing models and the
     * adapter's caps: every send is taken to use the whole output cap; the first send goes to the
     * first model and each later one is priced at the dearer of the two.
     */
    function drawEstimateUsd() {
      const llm = window.TikzStudioLLM;
      const registry = window.modelRegistry;
      const pair = llm && llm.DRAW_MODEL_BY_PROVIDER && llm.DRAW_MODEL_BY_PROVIDER[PROVIDER.OPENROUTER];
      if (!pair || !registry || typeof registry.getModel !== "function") return null;

      const prices = [pair.first, pair.better].filter(Boolean).map((id) => {
        const model = registry.getModel(id);
        const costs = model && model.costs;
        return costs && typeof costs.input === "number" && typeof costs.output === "number" ? costs : null;
      });
      if (prices.length === 0 || prices.includes(null)) return null;

      const dearestInput = Math.max(...prices.map((p) => p.input));
      const dearestOutput = Math.max(...prices.map((p) => p.output));
      let usd = 0;
      for (let send = 1; send <= drawSendsCap(); send += 1) {
        const inputTokens = DRAW_FIRST_INPUT_TOKENS + (send - 1) * (DRAW_OUTPUT_TOKENS_PER_SEND + DRAW_RETRY_EXTRA_INPUT_TOKENS);
        const inputPrice = send === 1 ? prices[0].input : dearestInput;
        const outputPrice = send === 1 ? prices[0].output : dearestOutput;
        usd += (inputTokens * inputPrice + DRAW_OUTPUT_TOKENS_PER_SEND * outputPrice) / TOKENS_PER_MILLION;
      }
      return usd;
    }

    /** The Drawing route's cost line for a provider. */
    function drawCostText(provider) {
      if (provider !== PROVIDER.OPENROUTER) return FOUNDRY_CREDIT_TEXT;
      const usd = drawEstimateUsd();
      if (usd === null) return TEXT.DRAW_COST_UNKNOWN;
      if (!usualBelow(usd)) return `Up to about ${formatPrice(usd)} for one press (estimated, up to ${drawSendsCap()} tries)`;
      return `Usually about ${formatPrice(DRAW_USUAL_USD)} for one press. Up to about ${formatPrice(usd)} if it takes ${drawSendsCap()} tries. (estimated)`;
    }

    /** True when the usual figure is below the ceiling, so it can be shown beside it. */
    function usualBelow(ceilingUsd, usualUsd = DRAW_USUAL_USD) {
      return usualUsd < ceilingUsd;
    }

    /** The Drawing result line's cost, for a ceiling. */
    function drawResultCostText(usd, usualUsd = DRAW_USUAL_USD) {
      if (!usualBelow(usd, usualUsd)) return `up to about ${formatPrice(usd)} (estimated)`;
      return `usually about ${formatPrice(usualUsd)}, up to about ${formatPrice(usd)} (estimated)`;
    }

    /** FI-16: the change box's cost line. A change press has no review round, so its usual figure is the first drawing's. */
    function changeCostText(provider) {
      if (provider !== PROVIDER.OPENROUTER) return FOUNDRY_CREDIT_TEXT;
      const usd = drawEstimateUsd();
      if (usd === null) return TEXT.DRAW_COST_UNKNOWN;
      if (!usualBelow(usd, DRAW_FIRST_DRAWING_USUAL_USD)) return `Up to about ${formatPrice(usd)} for one press. (estimated)`;
      return `Usually about ${formatPrice(DRAW_FIRST_DRAWING_USUAL_USD)} for one press. Up to about ${formatPrice(usd)} if it takes ${drawSendsCap()} tries. (estimated)`;
    }

    /** What the Drawing route sends, in plain words. */
    function drawExplainText(hasPicture) {
      const sent = hasPicture
        ? "It is sent your prompt and the current picture."
        : "It is sent your prompt only, because the current picture could not be read.";
      // With a picture the model also checks its drawing once against it (FI-12); with words only no review runs.
      const checks = hasPicture ? ", checks it once against the current picture," : "";
      return `A text model writes the drawing as TikZ${checks} and it is turned into a picture. ${sent} ${DIAGRAM_ONLY_EXPLAIN} ${COLOUR_EXPLAIN} Up to ${drawSendsCap()} tries.`;
    }

    /** The price question for a drawing, or for a change to one. Resolves false on No. */
    function confirmDrawing(usd, press = DRAW_PRESS.MAKE) {
      const confirm = window.safeConfirm;
      if (typeof confirm !== "function") return Promise.resolve(true);
      const changing = press === DRAW_PRESS.CHANGE;
      const usual = changing ? DRAW_FIRST_DRAWING_USUAL_USD : DRAW_USUAL_USD;
      const noun = changing ? "Changing a drawing" : "A drawing";
      const ask = changing ? "Change this drawing?" : "Make this drawing?";
      const question = usualBelow(usd, usual)
        ? `${noun} usually costs about ${formatPrice(usual)}, and up to about ${formatPrice(usd)} if it takes ${drawSendsCap()} tries. ${ask}`
        : `${noun} costs up to about ${formatPrice(usd)} for one press. ${ask}`;
      return confirm(question, changing ? TEXT.CHANGE_CONFIRM_TITLE : TEXT.DRAW_CONFIRM_TITLE, {
        returnFocusTo: () => byId(press.id),
      });
    }

    /**
     * The drawing as a PNG in the shape the Picture route's result has, so Use this picture runs one
     * path for both. The background is white and said outright: a TikZ drawing is lines on nothing,
     * which cannot be seen on a dark page and turns black as a JPEG.
     */
    async function drawingToImage(svg) {
      const png = window.TikzKitPng;
      let scale = DRAW_PNG_MIN_SCALE;
      try {
        const size = png.svgSize(svg);
        const wanted = DRAW_PNG_LONG_SIDE_PX / Math.max(size.w, size.h);
        scale = Math.min(DRAW_PNG_MAX_SCALE, Math.max(DRAW_PNG_MIN_SCALE, wanted));
      } catch (error) {
        logWarn("The drawing's size could not be read; using the smallest scale:", error);
      }
      const blob = await png.toPng(svg, { scale, background: REENCODE_BACKGROUND });
      const url = await blobToDataUrl(blob);
      return url ? { image_url: { url } } : null;
    }

    /** FI-15: keep (or drop) the TikZ code of the shown result; the Copy button is there only while there is code. */
    function setDrawSource(s, source) {
      s.drawSource = typeof source === "string" && source.trim() ? source : null;
      const button = byId("copy-tikz");
      if (button) button.hidden = !s.drawSource;
      // FI-36b: a result with no code has no drawing to check, so "Colours to check" goes with it.
      if (!s.drawSource) clearColourBox(s);
      // FI-16: the change box and the code box are there only while there is code, and the code box
      // always holds the code of the drawing on screen.
      const edit = byId("edit-controls");
      if (!edit) return;
      edit.hidden = !s.drawSource;
      byId("code").value = s.drawSource || "";
      if (s.drawSource) {
        byId("change-cost-line").textContent = changeCostText(s.provider);
        return;
      }
      byId("change-words").value = "";
      clearProblems();
    }

    /** FI-16: empty the code box's list of TeX's problems. */
    function clearProblems() {
      const list = byId("code-problems");
      if (!list) return;
      list.textContent = "";
      list.hidden = true;
    }

    /** FI-16: show TeX's problems with the typed code as plain text, with the line number where there is one. */
    function showProblems(messages) {
      const list = byId("code-problems");
      list.textContent = "";
      for (const message of messages) {
        const item = document.createElement("li");
        item.textContent = message;
        list.appendChild(item);
      }
      list.hidden = messages.length === 0;
    }

    /** FI-15: copy the shown drawing's TikZ code. One toast line says what happened; nothing else speaks. */
    async function onCopyTikz() {
      const s = getSession();
      if (!s || !s.drawSource) return;
      let copied = false;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(s.drawSource);
          copied = true;
        }
      } catch (error) {
        logWarn("The TikZ code could not be copied:", error);
      }
      if (copied) say("notifySuccess", TEXT.TIKZ_COPIED);
      else say("notifyError", TEXT.TIKZ_COPY_FAILED, { duration: 0 });
    }

    // ==========================================================================
    // FI-36b: COLOURS TO CHECK
    // ==========================================================================

    function hexToRgb(hex) {
      const match = /^#?([0-9a-f]{6})$/i.exec(String(hex));
      if (!match) return null;
      const n = parseInt(match[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }

    function luminanceOf(rgb) {
      const [r, g, b] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }

    /** WCAG contrast of two #RRGGBB colours, or null when either is not one. */
    function contrastBetween(hexA, hexB) {
      const a = hexToRgb(hexA);
      const b = hexToRgb(hexB);
      if (!a || !b) return null;
      const la = luminanceOf(a);
      const lb = luminanceOf(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    }

    /** A ratio as a person reads it: two decimals at most, no trailing zero ("4.4", "5.71", "3"). */
    function formatRatio(ratio) {
      return String(parseFloat(Number(ratio).toFixed(2)));
    }

    /** A plain colour word for a #RRGGBB colour ("green", "dark yellow" is "olive"), or "" when it is not one. */
    function colourWord(hex) {
      const rgb = hexToRgb(hex);
      if (!rgb) return "";
      const [r, g, b] = rgb.map((v) => v / 255);
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const lightness = (max + min) / 2;
      const spread = max - min;
      if (spread < COLOUR_GREY_SPREAD) {
        if (lightness < COLOUR_BLACK_LIGHTNESS) return "black";
        return lightness > COLOUR_WHITE_LIGHTNESS ? "white" : "grey";
      }
      let hue;
      if (max === r) hue = ((g - b) / spread) % 6;
      else if (max === g) hue = (b - r) / spread + 2;
      else hue = (r - g) / spread + 4;
      hue = (hue * 60 + 360) % 360;
      const band = COLOUR_HUE_BANDS.find((entry) => hue < entry.upTo);
      const word = band ? band.word : "red";
      if (word === "orange" && lightness < COLOUR_DARK_LIGHTNESS) return "brown";
      if (word === "yellow" && lightness < COLOUR_DARK_LIGHTNESS) return "olive";
      if (word === "red" && lightness > COLOUR_LIGHT_LIGHTNESS) return "pink";
      return word;
    }

    const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);

    /**
     * The colours of one drawing that may be hard to read, as items the box shows. Null when they could not be
     * checked (module missing, or an SVG it cannot read): the box then shows nothing and a warning is logged.
     * Each item has: kind ("colour" or "pair"), the colours, roles, bar, ratio, a suggestion or null, and `swap`
     * ({ name, hex }) only when the colour is defined exactly once, by name, in the code.
     */
    function colourItemsOf(svg, source) {
      const check = window.TikzContrastCheck;
      if (!check || typeof check.checkSvg !== "function") {
        logWarn("TikzContrastCheck is not loaded, so the drawing's colours were not checked.");
        return null;
      }
      let result;
      try {
        result = check.checkSvg(svg, REENCODE_BACKGROUND);
      } catch (error) {
        logWarn("The drawing's colours could not be checked:", error);
        return null;
      }
      if (!result || result.readable === false) {
        logWarn("The drawing's colours could not be checked:", result && result.error);
        return null;
      }

      const bar = check.BAR || COLOUR_BAR_FALLBACK;
      const graphicBar = bar.GRAPHIC;
      const suggest = (hex, against, needed) => {
        if (typeof check.suggestColour !== "function") return null;
        try {
          return check.suggestColour(hex, against, needed + COLOUR_SUGGESTION_MARGIN);
        } catch (error) {
          logWarn("A colour could not be suggested:", error);
          return null;
        }
      };
      let definitions = [];
      if (typeof check.findColourDefinitions === "function") {
        try {
          definitions = check.findColourDefinitions(source || "").definitions || [];
        } catch (error) {
          logWarn("The drawing's colour definitions could not be read:", error);
        }
      }
      // The one definition a colour can be swapped in: exactly one, by name, defined once. Otherwise it is written inline,
      // set more than once, or blended (opacity) so no definition's hex matches: the person changes it by hand.
      const swapFor = (hex) => {
        const matches = definitions.filter((d) => d.hex && d.hex.toUpperCase() === hex);
        return { name: matches.length === 1 ? matches[0].name : "", swappable: matches.length === 1 && matches[0].timesDefined === 1 };
      };

      const singles = new Map();
      const note = (row, role, needed) => {
        const hex = row.hex.toUpperCase();
        const entry = singles.get(hex) || { kind: "colour", hex, roles: [], bar: 0, ratio: row.ratio };
        if (!entry.roles.includes(role)) entry.roles.push(role);
        entry.bar = Math.max(entry.bar, needed);
        singles.set(hex, entry);
      };
      result.text.filter((row) => !row.pass45).forEach((row) => note(row, COLOUR_ROLE.TEXT, bar.TEXT));
      result.strokes.filter((row) => !row.pass3).forEach((row) => note(row, COLOUR_ROLE.LINE, graphicBar));
      // FI-36d: a page-coloured fill is left out here and in the touching pairs below. Its shape is still checked by its outline (a stroke row).
      const isPageColour = (hex) => {
        const against = contrastBetween(hex, REENCODE_BACKGROUND);
        return against !== null && against < COLOUR_PAGE_FILL_RATIO;
      };
      result.fills.filter((row) => !row.pass3 && !isPageColour(row.hex)).forEach((row) => note(row, COLOUR_ROLE.FILL, graphicBar));

      const items = [];
      for (const entry of singles.values()) {
        const suggestion = suggest(entry.hex, REENCODE_BACKGROUND, entry.bar);
        const where = swapFor(entry.hex);
        items.push({
          ...entry,
          word: colourWord(entry.hex),
          name: where.name,
          suggestion: suggestion || null,
          swap: suggestion && where.swappable ? { name: where.name, hex: suggestion.hex } : null,
        });
      }

      // Two fills that touch and are too alike: a suggestion must also still pass against the page.
      for (const pair of result.fillPairs.filter((p) => !p.pass3 && p.touchesApprox && !isPageColour(p.a) && !isPageColour(p.b))) {
        const colours = [pair.a.toUpperCase(), pair.b.toUpperCase()];
        let target = null;
        let suggestion = null;
        for (const candidate of colours) {
          const other = colours.find((c) => c !== candidate) || colours[0];
          const tried = suggest(candidate, other, graphicBar);
          const againstPage = tried && contrastBetween(tried.hex, REENCODE_BACKGROUND);
          if (tried && againstPage !== null && againstPage >= graphicBar) {
            target = candidate;
            suggestion = tried;
            break;
          }
        }
        const where = target ? swapFor(target) : { name: "", swappable: false };
        items.push({
          kind: "pair",
          hex: target || colours[0],
          colours,
          roles: [COLOUR_ROLE.FILL],
          bar: graphicBar,
          ratio: pair.ratio,
          word: colourWord(target || colours[0]),
          name: where.name,
          suggestion,
          swap: suggestion && where.swappable ? { name: where.name, hex: suggestion.hex } : null,
        });
      }
      return items;
    }

    /** How many colours the items name, and the box's first sentence. */
    function colourSummary(items) {
      const hexes = new Set();
      items.forEach((item) => (item.kind === "pair" ? item.colours : [item.hex]).forEach((hex) => hexes.add(hex)));
      const count = hexes.size;
      return `${count} ${count === 1 ? "colour" : "colours"} in this drawing may be hard to read.`;
    }

    function colourElement(tag, text, className) {
      const element = document.createElement(tag);
      if (text) element.textContent = text;
      if (className) element.className = className;
      return element;
    }

    /** What one item says, as the lines under its first sentence. */
    function colourItemLines(item, bar) {
      const lines = [];
      if (item.kind === "pair") {
        lines.push(`Fills that touch need ${formatRatio(item.bar)} to 1.`);
      } else {
        if (item.roles.includes(COLOUR_ROLE.TEXT)) lines.push(`Text needs ${formatRatio(bar.TEXT)} to 1.`);
        const graphic = item.roles.filter((role) => role !== COLOUR_ROLE.TEXT).map((role) => `${role}s`);
        if (graphic.length > 0) lines.push(`${capitalise(graphic.join(" and "))} need ${formatRatio(bar.GRAPHIC)} to 1.`);
      }
      if (item.suggestion) {
        lines.push(`Suggested: ${item.suggestion.hex} (${formatRatio(item.suggestion.ratio)} to 1).`);
      } else {
        lines.push(TEXT.COLOURS_NO_SUGGESTION);
      }
      return lines.join(" ");
    }

    function colourItemHead(item) {
      if (item.kind === "pair") {
        return `Two fills that touch (${item.colours.join(", ")}): ${formatRatio(item.ratio)} to 1 against each other.`;
      }
      const role = item.roles.join(" and ");
      const subject = capitalise(item.word ? `${item.word} ${role}` : role);
      const named = item.name ? `${item.name}, ${item.hex}` : item.hex;
      return `${subject} (${named}): ${formatRatio(item.ratio)} to 1 against the page.`;
    }

    function clearColourBox(s) {
      if (s) {
        s.colourItems = null;
        s.colourSeq = (s.colourSeq || 0) + 1;
      }
      const box = byId("colours");
      if (!box) return;
      box.textContent = "";
      box.hidden = true;
    }

    /**
     * Check the drawing on screen and show, or take down, its "Colours to check" box. Returns null when nothing
     * was checked (no SVG, or the check could not run) and otherwise { count, sentence } (count 0: all pass).
     * Nothing is spoken here and focus is not moved.
     */
    function refreshColourBox(s, svg) {
      clearColourBox(s);
      s.drawSvg = typeof svg === "string" && svg.trim() ? svg : null;
      if (!s.drawSvg || !s.drawSource) return null;
      const items = colourItemsOf(s.drawSvg, s.drawSource);
      if (items === null) return null;
      if (items.length === 0) return { count: 0, sentence: "" };

      const bar = (window.TikzContrastCheck && window.TikzContrastCheck.BAR) || COLOUR_BAR_FALLBACK;
      const box = byId("colours");
      if (!box) return null;
      s.colourItems = items;
      const sentence = colourSummary(items);

      // An h3: the box sits inside the "New picture" section, whose heading is an h2, so this one is a level below it.
      // main.css sizes it with `.image-recreate-colours h3`, smaller than the h2 above it.
      const heading = colourElement("h3", TEXT.COLOURS_HEADING);
      heading.id = `${ID_PREFIX}colours-heading`;
      heading.tabIndex = -1;
      box.appendChild(heading);
      box.appendChild(colourElement("p", sentence));

      const list = colourElement("ul", "", "image-recreate-problems");
      items.forEach((item, index) => {
        const row = document.createElement("li");
        const text = colourElement("p", `${colourItemHead(item)} ${colourItemLines(item, bar)}`);
        text.id = `${ID_PREFIX}colours-item-${index}`;
        row.appendChild(text);
        if (item.swap) {
          const hintId = `${ID_PREFIX}colours-hint-${index}`;
          const button = colourElement("button", `Use the suggested ${item.word || "colour"}`, "image-manager-btn");
          button.type = "button";
          button.dataset.colourIndex = String(index);
          button.setAttribute("aria-describedby", `${text.id} ${hintId}`);
          row.appendChild(button);
          const hint = colourElement("p", TEXT.COLOURS_SWAP_HINT, "image-recreate-hint");
          hint.id = hintId;
          row.appendChild(hint);
        } else {
          row.appendChild(colourElement("p", TEXT.COLOURS_BY_HAND));
        }
        list.appendChild(row);
      });
      box.appendChild(list);
      box.hidden = false;
      return { count: items.length, sentence };
    }

    /** The box's first sentence, once, after focus has moved. A later write of the box (new press, redraw) cancels it. */
    function speakColourAlert(s, sentence) {
      const seq = s.colourSeq;
      window.setTimeout(() => {
        if (getSession() !== s || s.colourSeq !== seq) return;
        say("notifyWarning", sentence, { duration: 0 });
      }, COLOUR_ALERT_DELAY_MS);
    }

    /** A press on one of the box's "Use the suggested ..." buttons: change one line of the code, then redraw (no model). */
    async function onColoursClick(event) {
      const button = event.target && event.target.closest ? event.target.closest("button[data-colour-index]") : null;
      const s = getSession();
      if (!button || !s || s.running || s.using || !s.drawSource || !s.colourItems) return;
      const item = s.colourItems[Number(button.dataset.colourIndex)];
      const check = window.TikzContrastCheck;
      if (!item || !item.swap || !check || typeof check.swapColourDefinition !== "function") return;
      const swapped = check.swapColourDefinition(byId("code").value, item.swap.name, item.swap.hex);
      if (swapped === null) {
        say("notifyWarning", TEXT.COLOURS_SWAP_GONE, { duration: 0 });
        return;
      }
      byId("code").value = swapped;
      await redrawCode({ afterSwap: true });
    }

    /**
     * FI-10: one press of Make on the Drawing route. The TikZ tool's adapter writes the drawing (up
     * to its own cap of sends, each one trial-rendered), and the drawing becomes an off-white-backed PNG
     * in the same shape the Picture route's result has. One line is spoken for the whole press.
     */
    async function onMakeDrawing() {
      await runDrawingPress(DRAW_PRESS.MAKE, byId("prompt").value + diagramOnlySuffix(byId("prompt").value) + colourSuffix() + mathsSuffix());
    }

    /** FI-36b: the colour sentence, on its own line after the diagram-only sentence. Drawing Make presses only. */
    function colourSuffix() {
      return "\n\n" + COLOUR_SENTENCE;
    }

    /**
     * FI-16 arm A: one press of "Change it". The model is given its own code for the drawing on screen
     * and one change to make, through the same path as Make. The drawing on screen stays until a new
     * one has been made, so a failure or a cancel loses nothing.
     */
    async function onChangeDrawing() {
      const s = getSession();
      if (!s || s.running || s.using || !s.drawSource) return;
      const sentence = byId("change-words").value.trim();
      if (!sentence) {
        byId("change-words").focus();
        say("notifyWarning", TEXT.CHANGE_EMPTY, { duration: 0 });
        return;
      }
      await runDrawingPress(DRAW_PRESS.CHANGE, CHANGE_WORDS_BEFORE_CODE + s.drawSource + CHANGE_WORDS_BEFORE_CHANGE + sentence);
    }

    /**
     * FI-10 / FI-16: the Drawing route's press, for Make and for Change it. `press` says which button
     * was pressed, how it is worded and whether the adapter checks the drawing against the original;
     * `words` is what is sent beside the picture.
     */
    async function runDrawingPress(press, words) {
      const s = getSession();
      const changing = press === DRAW_PRESS.CHANGE;
      const tools = drawTools();
      if (!tools) {
        say("notifyError", TEXT.DRAW_NOT_AVAILABLE, { duration: 0 });
        return;
      }

      // The flag stops a second press while the engine starts and the price question is open.
      s.running = true;
      let kit = null;
      try {
        kit = await tools.controller.initKit();
      } catch (error) {
        logError("initKit rejected:", error);
      }
      if (getSession() !== s || !byId("make")) return;
      const png = window.TikzKitPng;
      if (!kit || !png || typeof png.toPng !== "function") {
        s.running = false;
        say("notifyError", TEXT.DRAW_NOT_AVAILABLE, { duration: 0 });
        return;
      }

      // The price question, by the Picture route's own rule: asked at or above the same figure.
      const estimate = s.provider === PROVIDER.OPENROUTER ? drawEstimateUsd() : null;
      const asked = estimate !== null && estimate >= priceCheckUsd() && typeof window.safeConfirm === "function";
      const agreed = asked ? await confirmDrawing(estimate, press) : true;
      if (asked && agreed) await confirmGone();
      const picture = await s.pictureDataUrl;
      if (getSession() !== s || !byId("make")) return;
      s.running = false;
      if (!agreed) return;

      s.controller = new AbortController();
      s.drawTries = 0;
      byId("busy").textContent = press.busy;
      setRunning(true, press.id);
      // A change press leaves the drawing on screen: only a new one replaces it.
      if (!changing) {
        byId("result").hidden = true;
        setDrawSource(s, null);
      }
      // FI-35: the status bar follows the press's steps, each spoken once: this line, then (Make only)
      // the checking line, and the drawing-again line the first time a try fails. At most three lines
      // per press. No auto-hide; clearMaking takes whichever is showing down when the press ends.
      say("notifyInfo", press.line, { duration: 0 });

      // Each reply is trial-rendered through this. A drawing that does not compile shows the busy line
      // (plain text, silent) and, the FIRST time in this press only, raises the same line in the status
      // bar so it is spoken. Later failed tries change nothing spoken.
      let againSpoken = false;
      const trialRender = async (source, signal) => {
        s.drawTries += 1;
        const trial = await tools.controller.trialRender(source, signal);
        const failed = !(trial && trial.ok && trial.svg);
        // A failed trial during the review is not "the first drawing did not work": the first drawing stands.
        if (failed && !reviewing && getSession() === s && s.running && byId("busy")) {
          byId("busy").textContent = TEXT.DRAWING_AGAIN;
          if (!againSpoken) {
            againSpoken = true;
            say("notifyInfo", TEXT.DRAWING_AGAIN, { duration: 0 });
          }
        }
        return trial;
      };

      // FI-12 / FI-35: the adapter checks the first drawing once against the original. The busy line
      // shows it silently and the status bar raises it, spoken once.
      let reviewing = false;
      const onReview = () => {
        reviewing = true;
        if (getSession() === s && s.running && byId("busy")) {
          byId("busy").textContent = TEXT.DRAWING_CHECKING;
          say("notifyInfo", TEXT.DRAWING_CHECKING, { duration: 0 });
        }
      };

      let outcome;
      try {
        outcome = await tools.llm.generate({
          words,
          pictureDataUrl: picture || undefined,
          trialRender,
          // A change press is not reviewed: the review compares with the original and could undo the change asked for.
          review: press.review,
          onReview,
          signal: s.controller.signal,
        });
      } catch (error) {
        // generate() never rejects; a rejection here is a defect worth a line.
        logError("TikZ generate rejected:", error);
        outcome = { ok: false, message: (error && error.message) || String(error) };
      }

      // The dialog was closed or replaced while this ran: touch nothing.
      if (getSession() !== s || !byId("make")) return;
      const cancelled = s.controller.signal.aborted;
      s.controller = null;
      setRunning(false, press.id);
      clearMaking(s);

      if (cancelled) {
        byId("busy").hidden = false;
        byId("busy").textContent = TEXT.CANCELLED;
        byId(press.id).focus();
        return;
      }

      let image = null;
      if (outcome && outcome.ok && outcome.svg) {
        try {
          image = await drawingToImage(outcome.svg);
        } catch (error) {
          logError("The drawing could not be turned into a picture:", error);
        }
        if (getSession() !== s || !byId("make")) return;
      }
      if (!image) {
        const failedWell = outcome && !outcome.ok && outcome.message;
        say("notifyError", failedWell ? outcome.message : changing ? TEXT.CHANGE_FAILED : TEXT.DRAW_FAILED, { duration: 0 });
        byId(press.id).focus();
        return;
      }

      const usual = changing ? DRAW_FIRST_DRAWING_USUAL_USD : DRAW_USUAL_USD;
      // FI-18: on OpenRouter, what the press really cost (the adapter's usage, every send summed) replaces the estimate. Foundry has no
      // money figure, and a press whose sends did not all report a cost keeps the estimate, exactly as before.
      const reportedUsd = s.provider === PROVIDER.OPENROUTER && outcome.usage && typeof outcome.usage.cost === "number" ? outcome.usage.cost : null;
      const costText = reportedUsd !== null ? formatCost(reportedUsd) : estimate === null ? (s.provider === PROVIDER.OPENROUTER ? COST_NOT_REPORTED_TEXT : FOUNDRY_CREDIT_TEXT) : drawResultCostText(estimate, usual);
      await showResult(s, { ok: true, images: [image] }, costText, outcome.source, outcome.svg);
      // The sentence has been acted on: the box starts empty for the next change.
      if (changing && getSession() === s && byId("change-words")) byId("change-words").value = "";
    }

    /**
     * FI-16 arm B: compile the code box's text with no model and no request. If it compiles, the
     * drawing on screen is replaced by it; if not, nothing changes and TeX's problems are listed.
     * Focus stays on Redraw either way.
     */
    function onRedraw() {
      return redrawCode({ afterSwap: false });
    }

    /**
     * The Redraw path. FI-36b: `afterSwap` is true when the colour box's button changed the code. Then focus goes to the
     * box's heading (or "New picture" when the box has gone), and the one outcome line, which also says whether the
     * colours now pass, waits until after that focus move. A plain Redraw keeps focus where it was.
     */
    async function redrawCode({ afterSwap }) {
      const s = getSession();
      if (!s || s.running || s.using || !s.drawSource) return;
      const tools = drawTools();
      if (!tools) {
        say("notifyError", TEXT.DRAW_NOT_AVAILABLE, { duration: 0 });
        return;
      }

      // The flag stops a second press, and a Make or a change, while this compiles.
      s.running = true;
      const redraw = byId("redraw");
      redraw.setAttribute("aria-busy", "true");
      const finish = () => {
        s.running = false;
        const button = byId("redraw");
        if (button) button.removeAttribute("aria-busy");
      };

      const typed = byId("code").value;
      let trial = null;
      let image = null;
      if (typed.trim()) {
        try {
          await tools.controller.initKit();
          trial = await tools.controller.trialRender(typed);
          if (trial && trial.ok && trial.svg) image = await drawingToImage(trial.svg);
        } catch (error) {
          logError("Redraw failed:", error);
        }
      }
      if (getSession() !== s || !byId("make")) return;

      if (!image) {
        finish();
        showProblems(!typed.trim() ? [TEXT.REDRAW_EMPTY] : problemLines(trial));
        say("notifyError", TEXT.REDRAW_FAILED, { duration: 0 });
        return;
      }

      const size = await imageSize(image);
      if (getSession() !== s || !byId("make")) return;
      clearProblems();
      s.result = { ok: true, images: [image] };
      s.drawSource = typed;
      const hadColourBox = !!byId("colours") && !byId("colours").hidden;
      // FI-19b: after "Edit this drawing", Use waits for code that differs from the stored code.
      if (s.editBaseline !== null && typed !== s.editBaseline) {
        s.editBaseline = null;
        byId("use").hidden = false;
      }
      byId("result-img").src = image.image_url.url;
      byId("result-meta").textContent = `${size ? `${size.width} × ${size.height} pixels` : "size not known"}. Cost: ${TEXT.REDRAW_COST}.`;
      finish();

      // FI-36b: the new drawing's colours are checked, and the ONE outcome line says how they stand.
      const colours = refreshColourBox(s, trial.svg);
      let extra = "";
      if (colours && colours.count > 0) extra = colours.sentence;
      else if (colours && hadColourBox) extra = TEXT.COLOURS_NOW_PASS;
      const line = extra ? `${TEXT.REDRAWN} ${extra}` : TEXT.REDRAWN;
      if (!afterSwap) {
        say("notifySuccess", line);
        return;
      }
      // The pressed button has just left the page, so focus is put on something that stays.
      const heading = colours && colours.count > 0 ? byId("colours-heading") : byId("result-heading");
      if (heading) heading.focus();
      const seq = s.colourSeq;
      window.setTimeout(() => {
        if (getSession() !== s || s.colourSeq !== seq) return;
        say("notifySuccess", line);
      }, COLOUR_ALERT_DELAY_MS);
    }

    /** TeX's problems with a trial, one plain line each, with the line number where there is one. */
    function problemLines(trial) {
      const errors = trial && Array.isArray(trial.errors) ? trial.errors : [];
      const lines = errors.map((e) => {
        const message = String((e && e.message) || e);
        return e && e.line ? `Line ${e.line}: ${message}` : message;
      });
      return lines.length > 0 ? lines : [TEXT.DRAW_FAILED];
    }

    /**
     * FI-19a: after a successful Use on the Drawing route, store the drawing's TikZ code on the picture's
     * entry, tied to the bytes the entry holds NOW (digest taken after the swap, never of the made picture
     * before it, because the swap may have re-encoded it). The Picture route has no code, so nothing is set
     * and any code the entry already held goes stale by its digest.
     * @returns {Promise<string>} the over-cap sentence, or "" when the code was kept or there was none
     */
    async function keepDrawingCode(mgr, s) {
      if (!s.drawSource) return "";
      const restorer = mgr.restorer;
      const registry = restorer && restorer.imageRegistry;
      if (!registry || typeof registry.setTikzSource !== "function" || typeof restorer._digestBlob !== "function") {
        return "";
      }
      try {
        const entry = registry.getImage(s.imageId);
        const digest = entry && entry.blob instanceof Blob ? await restorer._digestBlob(entry.blob) : null;
        if (!digest) return "";
        const kept = registry.setTikzSource(s.imageId, s.drawSource, digest);
        if (typeof restorer.scheduleAutoSave === "function" && restorer.restoredSession) {
          restorer.scheduleAutoSave(restorer.restoredSession.currentMMD);
        }
        return kept.reason === "over-cap" ? TEXT.CODE_TOO_LONG : "";
      } catch (error) {
        logWarn("keepDrawingCode failed; the picture is swapped and no code was kept:", error);
        return "";
      }
    }

    /**
     * FI-19b: show the "Edit this drawing" block only when the entry's stored code is FRESH, meaning the
     * digest of the entry's own bytes equals the digest stored with the code. Decided once, after the
     * dialog opens: the block appears once or never. Nothing is spoken (the block is not a live region).
     */
    async function offerEditDrawing(s) {
      const entry = s.entry;
      if (!entry || typeof entry.tikzSource !== "string" || !entry.tikzSource.trim()) return;
      if (typeof entry.tikzSourceFor !== "string" || !(entry.blob instanceof Blob)) return;
      const restorer = manager() && manager().restorer;
      if (!restorer || typeof restorer._digestBlob !== "function") return;
      let fresh = false;
      try {
        fresh = (await restorer._digestBlob(entry.blob)) === entry.tikzSourceFor;
      } catch (error) {
        logWarn("The stored TikZ code could not be checked, so no edit is offered:", error);
      }
      if (!fresh || getSession() !== s || !byId("offer")) return;
      s.storedCode = entry.tikzSource;
      byId("offer").hidden = false;
    }

    /**
     * FI-19b: "Edit this drawing". Chooses the Drawing route and shows the CURRENT picture as the
     * drawing, with the stored code in the code box. Nothing is sent. Use waits for a new drawing.
     * The code is untrusted text: it reaches the page through textarea.value only (setDrawSource).
     */
    async function onEditDrawing() {
      const s = getSession();
      if (!s || s.running || s.using || typeof s.storedCode !== "string") return;
      const picture = await s.pictureDataUrl;
      if (getSession() !== s || !byId("make")) return;
      if (!picture) {
        say("notifyError", TEXT.OFFER_NO_PICTURE, { duration: 0 });
        return;
      }

      byId("route-drawing").checked = true;
      refreshRoute();
      await showResult(s, { ok: true, images: [{ image_url: { url: picture } }] }, TEXT.OFFER_COST, s.storedCode);
      if (getSession() !== s || !byId("make")) return;

      // The picture on screen IS the stored one, so there is nothing to swap until the code changes.
      s.editBaseline = s.drawSource;
      byId("use").hidden = true;
      // Focus has already moved to the result heading, so the block can leave; a second press could not
      // otherwise be told from a request to throw away a Change it drawing.
      byId("offer").hidden = true;
      const codeDetails = byId("code").closest("details");
      if (codeDetails) codeDetails.open = true;
      say("notifySuccess", TEXT.OFFER_READY);
    }

    return Object.freeze({
      drawTools,
      drawCostText,
      drawExplainText,
      setDrawSource,
      refreshColourBox,
      speakColourAlert,
      onMakeDrawing,
      onCopyTikz,
      onChangeDrawing,
      onRedraw,
      onColoursClick,
      onEditDrawing,
      offerEditDrawing,
      keepDrawingCode,
    });
  }

  window.ImageRecreateDrawing = Object.freeze({ attach });
  logInfo("MathPix Image Recreate (Drawing) ready");
})();
