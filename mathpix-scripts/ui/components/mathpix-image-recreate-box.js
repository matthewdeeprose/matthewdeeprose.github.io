/**
 * MathPix Image Recreate, "Draw a box round it" (FI-32c2): the person draws a box round maths the
 * picture's text list missed, MathPix types it (one paid read per box), the person checks and may edit
 * the typed text, and it joins the "Maths in this picture" tick list, ticked.
 *
 * The panel opens in place under the tick list (never a second modal). The box is drawn by dragging on
 * the picture or by typing Left, Top, Width and Height as percentages of the picture.
 *
 * This file loads before mathpix-image-recreate.js, which attaches to it once, at load, with a context
 * (the shape of mathpix-image-recreate-drawing.js, FI-37). Every global is resolved at call time.
 *
 * @version 1.0.0 (FI-32c2)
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
      console.error(`[ImageRecreateBox ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[ImageRecreateBox WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[ImageRecreateBox INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[ImageRecreateBox DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const BOX_ID_PREFIX = "box-";

  // FI-32c1 (1 December 2026), the owner's constants: no white padding round the crop, and a crop whose
  // shorter side is under BOX_MIN_SHORT_SIDE_PX is scaled up by the whole number that reaches it, never
  // more than BOX_MAX_SCALE. A 22 by 27 px box read wrongly at 1 times and rightly at 2 times.
  const BOX_PAD_PX = 0;
  const BOX_MIN_SHORT_SIDE_PX = 40;
  const BOX_MAX_SCALE = 2;
  const BOX_MIN_SCALE = 1;

  // A transparent picture is put on white before it is read; opaque pixels are untouched. Not padding.
  const CROP_BACKGROUND = "#ffffff";
  const CROP_MIME = "image/png";
  const CROP_FILE_NAME = "maths-box.png";

  // Below this MathPix confidence (0 to 1) the typed text carries a warning. FI-32c1 measured right reads
  // at 0.975 or more and wrong ones at 0.525 and 0.063.
  const CONFIDENCE_WARN_BELOW = 0.9;

  // The box when the panel opens, as percentages of the picture, and the least a side may be.
  const START_BOX = Object.freeze({ left: 30, top: 40, width: 40, height: 20 });
  const PERCENT_MAX = 100;
  const MIN_SIDE_PERCENT = 0.1;
  const PERCENT_DECIMALS = 10; // fields hold one decimal place (a pointer drag rounds to it)

  // The same length as the post-focus waits elsewhere in Recreate: a polite write that lands in the
  // moment of a focus move is dropped, so the one spoken line waits.
  const ANNOUNCE_AFTER_FOCUS_DELAY_MS = 350;
  const PREVIEW_DEBOUNCE_MS = 250;

  const TEXT = Object.freeze({
    OFFER: "Maths the list missed?",
    OPEN: "Draw a box round it",
    HEADING: "Draw a box round the maths",
    HELP: "Drag on the picture, or type where the box goes. Numbers are percentages of the picture, from its top left corner.",
    LEFT: "Left",
    TOP: "Top",
    WIDTH: "Width",
    HEIGHT: "Height",
    READ: "Read this box with MathPix",
    COST: "One MathPix read, about $0.002.",
    CANCEL: "Cancel",
    CHECK_HEADING: "Check what MathPix typed",
    TYPED_LABEL: "Typed maths (you can change it)",
    PREVIEW_LABEL: "Preview",
    NOT_SURE: "MathPix was not sure about this. Check it against the picture before you add it.",
    NOTHING_FOUND: "No maths found in that box. Try a bigger box round the maths.",
    TYPE_FIRST: "Type the maths first, or draw the box again.",
    ADD: "Add to the list",
    AGAIN: "Draw again",
    ADDED: "Added to the list, ticked.",
    READ_FAILED: "MathPix could not read the box. Nothing was added.",
    NO_PREVIEW: "No preview available.",
  });

  // MathPix's own delimiters become the list's "$...$"; a reply with none is wrapped, because the person
  // boxed it as maths (FI-32c1: a single letter can come back with no delimiters at all).
  const PAREN_MATHS = /\\\(([\s\S]*?)\\\)/g;
  const BRACKET_MATHS = /\\\[([\s\S]*?)\\\]/g;
  const HAS_DOLLAR_MATHS = /\$[\s\S]*\$/;
  const CHEMISTRY_TAG = /<smiles[\s>]/i;

  // ============================================================================
  // PURE HELPERS
  // ============================================================================

  function clamp(value, low, high) {
    return Math.min(high, Math.max(low, value));
  }

  function roundPercent(value) {
    return Math.round(value * PERCENT_DECIMALS) / PERCENT_DECIMALS;
  }

  /** The whole-number scale for a crop whose shorter side is `shortSidePx` pixels. */
  function boxScale(shortSidePx) {
    if (!(shortSidePx > 0)) return BOX_MAX_SCALE;
    return Math.min(BOX_MAX_SCALE, Math.max(BOX_MIN_SCALE, Math.ceil(BOX_MIN_SHORT_SIDE_PX / shortSidePx)));
  }

  /** MathPix's text as one list line: its delimiters changed to "$", one line, trimmed. */
  function typedLineFrom(latex) {
    const text = String(latex == null ? "" : latex).trim();
    if (!text) return "";
    const oneLine = text.replace(/\s*\r?\n\s*/g, " ");
    if (CHEMISTRY_TAG.test(oneLine)) return oneLine;
    const converted = oneLine.replace(PAREN_MATHS, (all, inner) => `$${inner.trim()}$`).replace(BRACKET_MATHS, (all, inner) => `$${inner.trim()}$`);
    return HAS_DOLLAR_MATHS.test(converted) ? converted : `$${converted}$`;
  }

  function canvasToBlob(canvas) {
    return new Promise((resolve) => canvas.toBlob(resolve, CROP_MIME));
  }

  function loadImage(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const probe = new window.Image();
      probe.onload = () => {
        URL.revokeObjectURL(url);
        resolve(probe);
      };
      probe.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("The picture could not be decoded."));
      };
      probe.src = url;
    });
  }

  /**
   * The box (percentages) cut from the picture's own full-size pixels, scaled by boxScale, as a PNG
   * File. Returns the file and the sizes (the crop in source pixels, and the scale used).
   */
  async function cropBox(blob, box) {
    const picture = await loadImage(blob);
    const naturalWidth = picture.naturalWidth;
    const naturalHeight = picture.naturalHeight;
    const sourceX = clamp(Math.round((box.left / PERCENT_MAX) * naturalWidth) - BOX_PAD_PX, 0, naturalWidth - 1);
    const sourceY = clamp(Math.round((box.top / PERCENT_MAX) * naturalHeight) - BOX_PAD_PX, 0, naturalHeight - 1);
    const sourceWidth = clamp(Math.round((box.width / PERCENT_MAX) * naturalWidth) + 2 * BOX_PAD_PX, 1, naturalWidth - sourceX);
    const sourceHeight = clamp(Math.round((box.height / PERCENT_MAX) * naturalHeight) + 2 * BOX_PAD_PX, 1, naturalHeight - sourceY);
    const scale = boxScale(Math.min(sourceWidth, sourceHeight));

    const canvas = document.createElement("canvas");
    canvas.width = sourceWidth * scale;
    canvas.height = sourceHeight * scale;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("A canvas is not available.");
    context.fillStyle = CROP_BACKGROUND;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(picture, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height);

    const png = await canvasToBlob(canvas);
    if (!png) throw new Error("The crop could not be encoded.");
    const file = new File([png], CROP_FILE_NAME, { type: CROP_MIME });
    return { file, cropWidth: sourceWidth, cropHeight: sourceHeight, scale };
  }

  // ============================================================================
  // ATTACH
  // ============================================================================

  /**
   * Attach the box panel to the Recreate dialog. `ctx` carries what the main file owns:
   * byId, say, getSession, currentBlob, getPictureSrc, addMathsLine, ID_PREFIX.
   */
  function attach(ctx) {
    const { say, getSession, currentBlob, getPictureSrc, addMathsLine, ID_PREFIX } = ctx;

    function boxEl(suffix) {
      return document.getElementById(`${ID_PREFIX}${BOX_ID_PREFIX}${suffix}`);
    }

    function boxId(suffix) {
      return `${ID_PREFIX}${BOX_ID_PREFIX}${suffix}`;
    }

    // The open panel's state. Replaced by wire() on every open of the dialog.
    let state = null;

    /** The offer: a sentence and the button, placed inside the "Maths in this picture" group. */
    function offerHTML() {
      return `
            <p id="${boxId("offer")}" class="image-recreate-box-offer">${TEXT.OFFER}
              <button type="button" id="${boxId("open")}" class="image-manager-btn" aria-expanded="false" aria-controls="${boxId("panel")}">${TEXT.OPEN}</button>
            </p>`;
    }

    /** The panel, closed, to sit under the "Maths in this picture" group. */
    function panelHTML() {
      const field = (name, label) => `
            <div class="image-recreate-field image-recreate-box-field">
              <label for="${boxId(name)}">${label}</label>
              <input type="number" id="${boxId(name)}" min="0" max="${PERCENT_MAX}" step="0.1" inputmode="decimal" />
            </div>`;
      return `
          <div id="${boxId("panel")}" class="image-recreate-box-panel image-recreate-offer" role="group" aria-labelledby="${boxId("heading")}" hidden>
            <h2 id="${boxId("heading")}" tabindex="-1">${TEXT.HEADING}</h2>
            <div id="${boxId("step-draw")}">
              <p id="${boxId("help")}" class="image-recreate-hint">${TEXT.HELP}</p>
              <div id="${boxId("stage")}" class="image-recreate-box-stage">
                <img id="${boxId("img")}" alt="" draggable="false" />
                <div id="${boxId("rect")}" class="image-recreate-box-rect"></div>
              </div>
              <div class="image-recreate-box-fields">${field("left", TEXT.LEFT)}${field("top", TEXT.TOP)}${field("width", TEXT.WIDTH)}${field("height", TEXT.HEIGHT)}
              </div>
              <div class="image-recreate-actions">
                <button type="button" id="${boxId("read")}" class="image-manager-btn" aria-describedby="${boxId("cost")}">${TEXT.READ}</button>
                <button type="button" id="${boxId("cancel")}" class="image-manager-btn">${TEXT.CANCEL}</button>
              </div>
              <p id="${boxId("cost")}" class="image-recreate-hint">${TEXT.COST}</p>
            </div>
            <div id="${boxId("step-check")}" hidden>
              <h3 id="${boxId("check-heading")}">${TEXT.CHECK_HEADING}</h3>
              <p id="${boxId("not-sure")}" class="image-recreate-box-warn" hidden>${TEXT.NOT_SURE}</p>
              <p id="${boxId("nothing")}" class="image-recreate-box-warn" tabindex="-1" hidden>${TEXT.NOTHING_FOUND}</p>
              <div id="${boxId("typed-block")}">
                <div class="image-recreate-field">
                  <label for="${boxId("typed")}">${TEXT.TYPED_LABEL}</label>
                  <textarea id="${boxId("typed")}" rows="2" spellcheck="false"></textarea>
                  <p id="${boxId("problem")}" class="image-recreate-hint" hidden>${TEXT.TYPE_FIRST}</p>
                </div>
                <div id="${boxId("preview-block")}" class="image-recreate-field" hidden>
                  <p class="image-recreate-box-preview-label">${TEXT.PREVIEW_LABEL}</p>
                  <div id="${boxId("preview")}" class="image-recreate-box-preview"></div>
                </div>
              </div>
              <div class="image-recreate-actions">
                <button type="button" id="${boxId("add")}" class="image-manager-btn">${TEXT.ADD}</button>
                <button type="button" id="${boxId("again")}" class="image-manager-btn">${TEXT.AGAIN}</button>
                <button type="button" id="${boxId("cancel-check")}" class="image-manager-btn">${TEXT.CANCEL}</button>
              </div>
            </div>
          </div>`;
    }

    // ------------------------------------------------------------------------
    // The box: fields, drawn rectangle, pointer drag
    // ------------------------------------------------------------------------

    /** The box from the four fields, kept inside the picture. */
    function readBox() {
      const number = (name, fallback) => {
        const value = parseFloat(boxEl(name).value);
        return Number.isFinite(value) ? value : fallback;
      };
      const left = clamp(number("left", START_BOX.left), 0, PERCENT_MAX - MIN_SIDE_PERCENT);
      const top = clamp(number("top", START_BOX.top), 0, PERCENT_MAX - MIN_SIDE_PERCENT);
      const width = clamp(number("width", START_BOX.width), MIN_SIDE_PERCENT, PERCENT_MAX - left);
      const height = clamp(number("height", START_BOX.height), MIN_SIDE_PERCENT, PERCENT_MAX - top);
      return { left, top, width, height };
    }

    function writeFields(box) {
      boxEl("left").value = String(roundPercent(box.left));
      boxEl("top").value = String(roundPercent(box.top));
      boxEl("width").value = String(roundPercent(box.width));
      boxEl("height").value = String(roundPercent(box.height));
    }

    function drawRect() {
      const box = readBox();
      const rect = boxEl("rect");
      rect.style.left = `${box.left}%`;
      rect.style.top = `${box.top}%`;
      rect.style.width = `${box.width}%`;
      rect.style.height = `${box.height}%`;
    }

    /** Typing moves the box as it goes; leaving a field puts the kept-inside values back in the fields. */
    function onFieldInput() {
      drawRect();
    }

    function onFieldChange() {
      writeFields(readBox());
      drawRect();
    }

    function pointerPercent(event) {
      const bounds = boxEl("stage").getBoundingClientRect();
      return {
        x: clamp(((event.clientX - bounds.left) / bounds.width) * PERCENT_MAX, 0, PERCENT_MAX),
        y: clamp(((event.clientY - bounds.top) / bounds.height) * PERCENT_MAX, 0, PERCENT_MAX),
      };
    }

    function onStageDown(event) {
      if (event.button !== undefined && event.button > 0) return;
      state.dragStart = pointerPercent(event);
      boxEl("stage").setPointerCapture(event.pointerId);
      event.preventDefault();
    }

    function onStageMove(event) {
      if (!state || !state.dragStart) return;
      const here = pointerPercent(event);
      const start = state.dragStart;
      writeFields({
        left: Math.min(start.x, here.x),
        top: Math.min(start.y, here.y),
        width: Math.max(MIN_SIDE_PERCENT, Math.abs(here.x - start.x)),
        height: Math.max(MIN_SIDE_PERCENT, Math.abs(here.y - start.y)),
      });
      drawRect();
    }

    function onStageUp() {
      if (state) state.dragStart = null;
    }

    // ------------------------------------------------------------------------
    // Opening, closing, the two steps
    // ------------------------------------------------------------------------

    function showStep(name) {
      boxEl("step-draw").hidden = name !== "draw";
      boxEl("step-check").hidden = name !== "check";
    }

    function openPanel() {
      if (!state) return;
      boxEl("panel").hidden = false;
      boxEl("open").setAttribute("aria-expanded", "true");
      state.readSeq += 1; // a read still running from an earlier open is dropped
      showStep("draw");
      boxEl("heading").focus();
    }

    /** Close the panel. `focusOpen` puts focus back on "Draw a box round it" (Cancel); Add sends it elsewhere. */
    function closePanel(options) {
      if (!state) return;
      state.readSeq += 1;
      window.clearTimeout(state.previewTimer);
      boxEl("panel").hidden = true;
      boxEl("open").setAttribute("aria-expanded", "false");
      showStep("draw");
      setBusy(false);
      if (options && options.focusOpen) boxEl("open").focus();
    }

    function setBusy(busy) {
      if (!state) return;
      state.reading = busy;
      const read = boxEl("read");
      if (busy) read.setAttribute("aria-busy", "true");
      else read.removeAttribute("aria-busy");
    }

    // ------------------------------------------------------------------------
    // The read
    // ------------------------------------------------------------------------

    function apiClient() {
      const getController = window.getMathPixController;
      const controller = typeof getController === "function" ? getController() : null;
      return controller && controller.apiClient && typeof controller.apiClient.processImage === "function" ? controller.apiClient : null;
    }

    function readFailed(error) {
      logError("The box could not be read:", error);
      say("notifyError", TEXT.READ_FAILED, { duration: 0 });
      if (state && boxEl("read")) boxEl("read").focus();
    }

    async function onRead() {
      const s = getSession();
      if (!state || !s || state.reading) return;
      const seq = state.readSeq;
      const thisState = state;
      setBusy(true);
      const stillHere = () => state === thisState && state.readSeq === seq && getSession() === s && !!boxEl("panel");

      let result;
      try {
        const blob = await currentBlob(s.entry);
        if (!blob) throw new Error("The picture's own pixels are not available.");
        const crop = await cropBox(blob, readBox());
        logInfo("Reading one box:", { cropWidth: crop.cropWidth, cropHeight: crop.cropHeight, scale: crop.scale });
        const client = apiClient();
        if (!client) throw new Error("The MathPix client is not available.");
        result = await client.processImage(crop.file);
      } catch (error) {
        if (!stillHere()) return;
        setBusy(false);
        readFailed(error);
        return;
      }

      if (!stillHere()) return;
      setBusy(false);
      showCheck(result);
    }

    // ------------------------------------------------------------------------
    // The check step
    // ------------------------------------------------------------------------

    function typesetPreview() {
      const preview = boxEl("preview");
      const block = boxEl("preview-block");
      const line = boxEl("typed").value.trim();
      const mathJax = window.MathJax;
      if (!line || !mathJax || typeof mathJax.typesetPromise !== "function") {
        block.hidden = true;
        return;
      }
      block.hidden = false;
      preview.textContent = line.replace(/\s*\r?\n\s*/g, " ");
      const thisState = state;
      Promise.resolve(mathJax.typesetPromise([preview])).catch((error) => {
        if (state === thisState && boxEl("preview-block")) boxEl("preview-block").hidden = true;
        logWarn("The preview could not be typeset:", error);
      });
    }

    function onTypedInput() {
      boxEl("problem").hidden = true;
      boxEl("typed").removeAttribute("aria-describedby");
      window.clearTimeout(state.previewTimer);
      state.previewTimer = window.setTimeout(typesetPreview, PREVIEW_DEBOUNCE_MS);
    }

    function showCheck(result) {
      const latex = result && typeof result.latex === "string" ? result.latex : "";
      const line = typedLineFrom(latex);
      showStep("check");
      boxEl("problem").hidden = true;

      if (!line) {
        boxEl("nothing").hidden = false;
        boxEl("not-sure").hidden = true;
        boxEl("typed-block").hidden = true;
        boxEl("add").hidden = true;
        boxEl("typed").value = "";
        boxEl("nothing").focus();
        return;
      }

      const confidence = result ? result.confidence : undefined;
      boxEl("nothing").hidden = true;
      boxEl("typed-block").hidden = false;
      boxEl("add").hidden = false;
      boxEl("not-sure").hidden = confidence >= CONFIDENCE_WARN_BELOW;
      boxEl("typed").value = line;
      typesetPreview();
      boxEl("typed").focus();
    }

    function onAdd() {
      const s = getSession();
      if (!state || !s) return;
      const line = boxEl("typed").value.replace(/\s*\r?\n\s*/g, " ").trim();
      if (!line) {
        boxEl("problem").hidden = false;
        boxEl("typed").setAttribute("aria-describedby", boxId("problem"));
        boxEl("typed").focus();
        return;
      }
      const tick = addMathsLine(line);
      if (!tick) {
        readFailed(new Error("The line could not be added to the list."));
        return;
      }
      closePanel({ focusOpen: false });
      tick.focus();
      // One spoken line, after focus has settled.
      window.setTimeout(() => {
        if (getSession() !== s) return;
        say("notifyInfo", TEXT.ADDED);
      }, ANNOUNCE_AFTER_FOCUS_DELAY_MS);
    }

    function onDrawAgain() {
      if (!state) return;
      state.readSeq += 1;
      boxEl("typed").value = "";
      boxEl("preview-block").hidden = true;
      showStep("draw");
      boxEl("heading").focus();
    }

    // ------------------------------------------------------------------------
    // Wiring
    // ------------------------------------------------------------------------

    /** Called from the dialog's onOpen. Does nothing when this picture has no "Maths in this picture" section. */
    function wire() {
      if (!boxEl("open")) return;
      state = { readSeq: 0, reading: false, dragStart: null, previewTimer: null };

      const src = getPictureSrc();
      const img = boxEl("img");
      if (src) img.src = src;
      else boxEl("stage").hidden = true;
      writeFields(START_BOX);
      drawRect();

      ["left", "top", "width", "height"].forEach((name) => {
        boxEl(name).addEventListener("input", onFieldInput);
        boxEl(name).addEventListener("change", onFieldChange);
      });
      const stage = boxEl("stage");
      stage.addEventListener("pointerdown", onStageDown);
      stage.addEventListener("pointermove", onStageMove);
      stage.addEventListener("pointerup", onStageUp);
      stage.addEventListener("pointercancel", onStageUp);

      boxEl("open").addEventListener("click", openPanel);
      boxEl("read").addEventListener("click", onRead);
      boxEl("cancel").addEventListener("click", () => closePanel({ focusOpen: true }));
      boxEl("cancel-check").addEventListener("click", () => closePanel({ focusOpen: true }));
      boxEl("add").addEventListener("click", onAdd);
      boxEl("again").addEventListener("click", onDrawAgain);
      boxEl("typed").addEventListener("input", onTypedInput);
    }

    /** Called when the dialog closes: a read still running is dropped, and the preview timer stopped. */
    function reset() {
      if (!state) return;
      state.readSeq += 1;
      window.clearTimeout(state.previewTimer);
      state = null;
    }

    return Object.freeze({ offerHTML, panelHTML, wire, reset });
  }

  window.ImageRecreateBox = Object.freeze({ attach });
  logDebug("MathPix Image Recreate (Box) ready");
  logInfo("MathPix Image Recreate (Box) loaded");
})();
