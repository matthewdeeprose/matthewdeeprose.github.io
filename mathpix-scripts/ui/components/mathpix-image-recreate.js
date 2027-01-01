/**
 * MathPix Image Recreate (FI-9): make a new picture with an image model and put it in place of
 * one in the Image Manager, through the manager's own Replace path.
 *
 * Adds a global `recreateImage(id)` for the card's Recreate button. One UniversalModal per open,
 * opened over the manager. Uses window.OpenRouterEmbedImage exactly as the Make an image tool
 * does (generate() never rejects; never the shared OpenRouter client). The existing alt text,
 * title, long description and decorative flag are KEPT by the swap, by design; the card says so.
 *
 * FI-10: a second route, "Drawing". A text model writes the picture as TikZ through the TikZ
 * tool's own adapter (window.TikzStudioLLM.generate with TikzStudioController.trialRender), and
 * the drawing is handed to the same Use this picture path as an off-white-backed PNG.
 *
 * FI-37: the Drawing route's own code is in mathpix-image-recreate-drawing.js, which loads first and
 * is attached to this file once, at load.
 *
 * Every global is resolved at call time, never cached at load.
 *
 * @version 1.2.0 (FI-37)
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
      console.error(`[ImageRecreate ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[ImageRecreate WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[ImageRecreate INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[ImageRecreate DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const PROVIDER = Object.freeze({
    OPENROUTER: "openrouter",
    FOUNDRY: "azure-openai",
  });

  const PROVIDER_CHANGED_EVENT = "provider:changed";
  const DIALOG_CLASS = "image-recreate-dialog";
  const ID_PREFIX = "image-recreate-";
  const RECREATE_BTN_SELECTOR = ".image-manager-recreate-btn";
  const NOTE_CLASS = "image-manager-recreate-note";
  const FOUNDRY_CREDIT_TEXT = "Foundry credit";
  const COST_NOT_REPORTED_TEXT = "cost not reported";
  const SQUARE_SHAPE_ID = "square";
  const NO_PROMPT_FALLBACK = "";
  // Used only when the Make an image tool (window.ImageMaker) has not loaded.
  const PRICE_CHECK_FALLBACK_USD = 0.1;

  // FI-9c: the made file takes the original picture's name and type. The name used when the
  // original's name is not known is the one the file always had.
  const FALLBACK_FILE_BASE = "recreated-image";
  // JPEG quality for a made picture that replaces a JPEG (the canvas default is 0.92 and unstated).
  const REENCODE_QUALITY = 0.9;
  const REENCODE_BACKGROUND = "#fffff9"; // JPEG has no transparency; a clear PNG is flattened on off-white (FI-22b)
  // FI-29w (owner ruling, 28 November 2026, rule D of the FI-29s size measurement): a made picture
  // whose longest side is over this is scaled down, keeping its shape. One at or under it is never scaled.
  const MADE_PICTURE_LONGEST_SIDE_PX = 1600;
  const MIME_BY_EXTENSION = Object.freeze({
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
  });

  // The shape of setup-tool.js `announceAfterModalClose` (350 ms): a polite write that lands in
  // the same moment as the post-close focus move is dropped, so the line waits.
  const ANNOUNCE_AFTER_CLOSE_DELAY_MS = 350;
  const CLOSING_LINE_VISIBLE_MS = 3000; // the manager's own auto-hide for a success line
  // FI-25b: the "no image model" line used to be written inside onOpen, about 10 to 16 ms before the
  // dialog takes focus, and was shown but not heard. It now waits past that focus move, the same
  // length as the after-close wait above. No other after-open precedent exists in the tree.
  const ANNOUNCE_AFTER_OPEN_DELAY_MS = 350;

  // Shape labels, worded as the Make an image tool words them.
  const SHAPE_LABEL = Object.freeze({
    square: "Square",
    "landscape-4-3": "Landscape (4:3)",
    "portrait-3-4": "Portrait (3:4)",
    "wide-16-9": "Wide (16:9)",
  });

  // FI-24: width ÷ height of each shape, so Recreate can start on the one nearest the original.
  const SHAPE_RATIO = Object.freeze({
    square: 1,
    "landscape-4-3": 4 / 3,
    "portrait-3-4": 3 / 4,
    "wide-16-9": 16 / 9,
  });

  /**
   * FI-24: of `shapes`, the id whose ratio is nearest `ratio` by the smallest |ln(ratio ÷ shape)|.
   * The first listed wins a tie. With no usable ratio, or no known shape, the first listed.
   */
  function nearestShapeId(shapes, ratio) {
    if (!shapes.length) return SQUARE_SHAPE_ID;
    if (!(ratio > 0) || !Number.isFinite(ratio)) return shapes[0];
    let best = shapes[0];
    let bestGap = Infinity;
    shapes.forEach((id) => {
      const shapeRatio = SHAPE_RATIO[id];
      if (!shapeRatio) return;
      const gap = Math.abs(Math.log(ratio / shapeRatio));
      if (gap < bestGap) {
        bestGap = gap;
        best = id;
      }
    });
    return best;
  }

  // FI-21b, 24 November 2026: a copy of ALWAYS_WIDE_MODEL_IDS in image-maker/image-maker.js
  // (measured at FI-20, 9 of 9 square asks each, and FI-M1). It is a copy because Recreate must
  // work before Make an image has loaded; once that tool has loaded, listModels() uses its note
  // instead and this list is not consulted. Keep the two lists the same.
  // FI-45: gemini-3.1-flash-image-preview removed (hidden, expires 2026-12-28).
  const ALWAYS_WIDE_MODEL_IDS = Object.freeze([
    "google/gemini-3.1-flash-lite-image",
    "google/gemini-nano-banana-2.1",
    "google/gemini-3.1-flash-image",
    "google/gemini-3-pro-image",
  ]);

  // FI-10: the two ways to make the new picture. PICTURE is the image model (FI-9); DRAWING asks a
  // text model for TikZ through the TikZ tool's own adapter and turns the drawing into a PNG.
  const ROUTE = Object.freeze({ PICTURE: "picture", DRAWING: "drawing" });
  const ROUTE_NAME = `${ID_PREFIX}route`;

  const TEXT = Object.freeze({
    TITLE: "Redraw picture",
    MAKING: "Making the picture…",
    DRAWING: "Drawing the picture…",
    DRAWING_AGAIN: "Drawing the picture… The first drawing did not work, so it is being drawn again.",
    DRAWING_CHECKING: "Drawing the picture… Checking the drawing against the original.",
    ROUTE_LEGEND: "How to make it",
    ROUTE_PICTURE: "Picture, from an image model",
    ROUTE_DRAWING: "Drawing, as TikZ. Best for diagrams.",
    DRAW_NOT_AVAILABLE: "The drawing tool could not start, so nothing was sent.",
    DRAW_FAILED: "The drawing could not be made.",
    DRAW_CONFIRM_TITLE: "Make this drawing?",
    DRAW_COST_UNKNOWN: "The cost of one press is not known.",
    CANCELLED: "Cancelled. Nothing was changed.",
    GUIDE_LABEL: "Use the current picture as a guide",
    GUIDE_REASON: "This model has not been shown to follow a guide picture.",
    NO_MODELS: "No image model is available for this provider.",
    // FI-25: said instead of NO_MODELS when the Drawing route can still be used.
    NO_MODELS_DRAWING: "No image model is available for this provider. Choose Drawing to make a TikZ drawing instead.",
    PROVIDER_CHANGED: "The provider was changed, so this dialog was closed and nothing was sent.",
    NOT_AVAILABLE: "Redraw is not available: the picture tools have not loaded.",
    USE_FAILED: "The new picture could not be put in place. Nothing was changed.",
    KEPT_ALT_NOTE: "The alt text was kept. Check it still matches the new picture.",
    NO_MANAGER: "Redraw is not available: Pictures has not loaded.",
    SWAP_FALLBACK_LINE: "Picture replaced.",
    // FI-19a: appended to the ONE closing line, never spoken as a second line.
    CODE_TOO_LONG: "The drawing's code was too long to keep with the picture.",
    CONFIRM_TITLE: "Make this picture?",
    NO_PREVIEW: "No preview available.",
    TIKZ_COPIED: "TikZ code copied.",
    TIKZ_COPY_FAILED: "The TikZ code could not be copied.",
    // FI-16: change a finished drawing, in words or in code.
    CHANGING: "Changing the drawing…",
    CHANGE_EMPTY: "Say what should change first.",
    CHANGE_CONFIRM_TITLE: "Change this drawing?",
    CHANGE_FAILED: "The drawing could not be changed. The drawing you had is still here.",
    REDRAWN: "Drawing redrawn.",
    // FI-36b: "Colours to check".
    COLOURS_HEADING: "Colours to check",
    COLOURS_NOW_PASS: "The colours now pass.",
    COLOURS_BY_HAND: 'Change it yourself under "Edit the TikZ code", then press Update drawing.',
    COLOURS_NO_SUGGESTION: "No colour of this shade reaches that, so none is suggested.",
    COLOURS_SWAP_HINT: "Changes one line of the code, then redraws. Costs nothing.",
    COLOURS_SWAP_GONE: 'That colour is no longer set in one place in the code, so nothing was changed. Change it yourself under "Edit the TikZ code", then press Update drawing.',
    REDRAW_FAILED: "That code does not compile, so the drawing was not changed.",
    REDRAW_EMPTY: "There is no code to draw.",
    REDRAW_COST: "nothing (redrawn from your code)",
    // FI-19b: the offer on a picture that kept its TikZ code, and what its press says.
    OFFER_HEADING: "This picture was drawn from TikZ code",
    OFFER_SENTENCE: "You can change it without paying for a new drawing.",
    OFFER_BUTTON: "Edit this drawing",
    OFFER_COST: "nothing (the picture's own code)",
    OFFER_READY: "The drawing's code is ready to edit.",
    OFFER_NO_PICTURE: "The picture could not be read, so it cannot be edited here.",
    // FI-32b: "Maths in this picture", the tick list of the picture's own "Text in the image" lines.
    MATHS_LEGEND: "Maths in this picture",
    MATHS_INSTRUCTION: "Tick each line to type into the document after the picture. The drawing is then redrawn without it.",
    MATHS_PREVIEW_LABEL: "Preview of what is typed",
    MATHS_EDITED_NOTE: "You have edited this text, so ticking or unticking a line no longer changes it.",
    MATHS_NOT_TYPED:
      "The picture was replaced, but the maths could not be typed into the document. Your text is still in the dialog to copy.",
  });

  // FI-32b: the one sentence a Drawing press adds when lines are ticked, then the lines.
  const MATHS_PROMPT_SENTENCE =
    "Leave these items out of the drawing, because they will be typed in the document instead:";
  // A trailing "(...)" is taken as position words only when it holds one of these (or a comma).
  const MATHS_POSITION_WORDS =
    /\b(top|bottom|left|right|centre|center|above|below|beside|inside|outside|edge|corner|upper|lower|middle|beneath|along)\b/i;

  // FI-16: the lines clearMaking may take down: the one spoken line of a press, on either route.
  // FI-35: a Drawing press's status bar follows its steps, so the two step lines are taken down too.
  const MAKING_LINES = Object.freeze([
    TEXT.MAKING,
    TEXT.DRAWING,
    TEXT.CHANGING,
    TEXT.DRAWING_CHECKING,
    TEXT.DRAWING_AGAIN,
  ]);

  // FI-16 arm C: added after the person's prompt on a Drawing Make press (not on a change press).
  // It is also told to the person, in drawExplainText.
  const DIAGRAM_ONLY_SENTENCE =
    "Draw the diagram only, on a plain off-white background (#FFFFF9), not bright white. Leave out the paper it was drawn on (its lines, squares and colour) and anything that is cut off at the edge of the picture.";
  const DIAGRAM_ONLY_EXPLAIN = "It also asks for the diagram only: no paper lines and nothing cut off at the edge.";
  // FI-38b: styles whose Picture-route request leaves the diagram-only sentence out. FI-38 measured
  // Photograph coming back as the original photographed on paper (6 of 6) with it; the owner ruled
  // (3 December 2026) to drop it for Photograph only. The Drawing route is not affected.
  // FI-43: the owner ruled (14 December 2026) to drop it for Watercolour too (FI-38 arm D showed its
  // style more strongly), and to warn the person for both styles, because they can add detail.
  const STYLES_WITHOUT_DIAGRAM_SENTENCE = Object.freeze(["photo", "watercolour"]);
  // FI-43: shown beside the Style field while the chosen style is in STYLES_WITHOUT_DIAGRAM_SENTENCE.
  const STYLE_ADDS_THINGS_WARNING = "This style may add things that are not in the original. Check it before you use it.";
  // FI-49: Photograph keeps a past period only when the prompt names it, so the person is told to add it.
  const PERIOD_HINT_STYLE = "photo";
  const STYLE_PERIOD_HINT = 'A photograph shows a past time only when the prompt names it. If this picture is set in the past, add the time to the prompt, for example "Set this in the 1740s".';

  // FI-16 arm A: the words of a change press. The model is given its own code back and one change to make.
  const CHANGE_WORDS_BEFORE_CODE = "This is the TikZ you wrote for this picture:\n\n";
  const CHANGE_WORDS_BEFORE_CHANGE = "\n\nKeep the drawing as it is and change only this:\n";

  // FI-41: the words of a Picture-route change. The made picture goes with them as the reference;
  // no description, no diagram-only sentence and no style sentence are sent (styleId "none").
  const PICTURE_CHANGE_PROMPT = "Keep this picture as it is and change only this:\n";
  const PICTURE_CHANGE_STYLE_ID = "none";
  // FI-41: versions of the Picture route kept on screen while the dialog is open (never saved).
  const MAX_VERSIONS = 6;
  const VERSION_CAPTION_WORDS_MAX = 80;
  const VERSION_TEXT = Object.freeze({
    HEADING: "Earlier versions",
    CAP_LINE: `Only the last ${MAX_VERSIONS} versions are kept.`,
    MADE: "made from the prompt",
    CHANGED: "changed:",
  });

  // FI-9d: the long description shows more of itself. Measured: 8 rows is 154px, shorter than
  // the 200px the shared textarea rules gave before, so 14.
  const PROMPT_ROWS = 14;

  const SHAPE_NOTE = Object.freeze({
    SQUARE_ONLY: "This model makes square pictures only.",
    ALWAYS_WIDE: "This model makes wide pictures (about 16:9), whatever shape you choose.",
  });

  // ============================================================================
  // STATE
  // ============================================================================

  // One dialog at a time. Null when none is open.
  let session = null;

  // ============================================================================
  // HELPERS
  // ============================================================================

  function manager() {
    const api = window.MathPixImageManagerUI;
    return api && typeof api.getInstance === "function" ? api.getInstance() : null;
  }

  function embedImage() {
    return window.OpenRouterEmbedImage || null;
  }

  function activeProvider() {
    const switcher = window.ProviderSwitcher;
    if (!switcher || typeof switcher.getActive !== "function") return null;
    return switcher.getActive();
  }

  function escapeHTML(value) {
    const div = document.createElement("div");
    div.textContent = value == null ? "" : String(value);
    return div.innerHTML;
  }

  function escapeAttr(value) {
    return escapeHTML(value).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function formatPrice(usd) {
    return `$${usd.toFixed(2)}`;
  }

  function formatCost(usd) {
    return `$${usd.toFixed(3)}`;
  }

  function byId(suffix) {
    return document.getElementById(ID_PREFIX + suffix);
  }

  function say(kind, message, options) {
    const fn = window[kind];
    if (typeof fn === "function") fn(message, options);
    else logWarn(`${kind} is not available; this line is not spoken:`, message);
  }

  /** The price at or above which a picture is confirmed: the Make an image tool's own figure. */
  function priceCheckUsd() {
    const maker = window.ImageMaker;
    return maker && typeof maker.PRICE_CHECK_USD === "number" ? maker.PRICE_CHECK_USD : PRICE_CHECK_FALLBACK_USD;
  }

  /** The measured price of a model from either list shape, or null when it has none. */
  function usdOf(m) {
    if (typeof m.usdPerImage === "number") return m.usdPerImage;
    return m.estimate && typeof m.estimate.usdPerImage === "number" ? m.estimate.usdPerImage : null;
  }

  /**
   * The models on offer. Read from the Make an image tool's own list when it has loaded, so the
   * two tools cannot drift apart (that list already drops an OpenRouter model with no measured
   * price). When it has not loaded, this file applies the same rule to the embed module's list.
   */
  function listModels() {
    const maker = window.ImageMaker;
    let source;
    if (maker && typeof maker.listModels === "function") {
      source = maker.listModels();
    } else {
      const embed = embedImage();
      if (!embed || typeof embed.listModels !== "function") return [];
      source = embed.listModels();
      if (activeProvider() === PROVIDER.OPENROUTER) source = source.filter((m) => usdOf(m) !== null);
    }
    return source.map((m) => {
      const usd = usdOf(m);
      return {
        id: m.id,
        displayName: m.displayName,
        usdPerImage: usd,
        // FI-9f: the name only. The price is in the cost line under the select, built from usdPerImage.
        label: m.displayName,
        acceptsReference: m.acceptsReference === true,
        shapes: Array.isArray(m.shapes) && m.shapes.length > 0 ? m.shapes.slice() : [SQUARE_SHAPE_ID],
        // FI-21b: Make an image's own note wins when its list carried one (one source of truth).
        shapeNote: typeof m.shapeNote === "string" ? m.shapeNote : shapeNoteFor(m),
        costIsCredit: usd === null,
        needsPriceCheck: usd !== null && usd >= priceCheckUsd(),
      };
    });
  }

  /** The price question, worded as the Make an image tool words it. Resolves false on No. */
  async function confirmPrice(model) {
    if (!model.needsPriceCheck) return true;
    const confirm = window.safeConfirm;
    if (typeof confirm !== "function") return true;
    const maker = window.ImageMaker;
    const price = maker && typeof maker.formatPrice === "function" ? maker.formatPrice(model.usdPerImage) : formatPrice(model.usdPerImage);
    return confirm(`${model.displayName} costs about ${price} for each picture. Make this picture?`, TEXT.CONFIRM_TITLE, {
      // The confirm opens over this dialog, so focus goes back to its Make button, never <body>.
      returnFocusTo: () => byId("make"),
    });
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  }

  /** The current picture as a data URL for the drawing model, or null when it cannot be read. */
  async function currentDataUrl(entry) {
    if (entry && typeof entry.dataUri === "string" && entry.dataUri.startsWith("data:image/")) return entry.dataUri;
    const blob = await currentBlob(entry);
    return blob ? blobToDataUrl(blob) : null;
  }

  function chosenRoute() {
    const drawing = byId("route-drawing");
    return drawing && drawing.checked ? ROUTE.DRAWING : ROUTE.PICTURE;
  }

  /** Show the chosen route's controls and hide the other's. Nothing is moved and nothing is said. */
  function refreshRoute() {
    if (!session) return;
    const drawing = chosenRoute() === ROUTE.DRAWING;
    byId("picture-controls").hidden = drawing;
    byId("drawing-controls").hidden = !drawing;
    if (drawing) byId("draw-cost-line").textContent = drawCostText(session.provider);
    // FI-25: with no image model listed, Make works on the Drawing route only.
    if (session.models.length === 0) {
      if (drawing) byId("make").removeAttribute("aria-disabled");
      else byId("make").setAttribute("aria-disabled", "true");
    }
    refreshPictureChange();
  }

  function shapeNoteFor(model) {
    if (ALWAYS_WIDE_MODEL_IDS.includes(model.id)) return SHAPE_NOTE.ALWAYS_WIDE;
    const shapes = model.shapes || [];
    return shapes.length === 1 && shapes[0] === SQUARE_SHAPE_ID ? SHAPE_NOTE.SQUARE_ONLY : "";
  }

  /** The card's Recreate button for an image, or a control on that same card, or null. */
  function focusTargetFor(imageId) {
    const escaped = window.CSS && CSS.escape ? CSS.escape(imageId) : imageId;
    const card = document.querySelector(`.image-manager-card[data-image-id="${escaped}"]`);
    if (!card) return null;
    return (
      card.querySelector(RECREATE_BTN_SELECTOR) ||
      card.querySelector(".image-manager-alt-btn") ||
      card.querySelector("button")
    );
  }

  /** The picture to send as a guide: the registry's own bytes. Null when there are none. */
  async function currentBlob(entry) {
    if (entry && entry.blob instanceof Blob) return entry.blob;
    if (entry && typeof entry.dataUri === "string" && entry.dataUri.startsWith("data:")) {
      try {
        const response = await fetch(entry.dataUri);
        return await response.blob();
      } catch (error) {
        logWarn("Could not read the current picture as a blob:", error);
      }
    }
    return null;
  }

  function extensionOf(image) {
    const url = image && image.image_url && image.image_url.url;
    const match = typeof url === "string" ? /^data:image\/([a-z0-9]+)/i.exec(url) : null;
    return match ? match[1].toLowerCase().replace("jpeg", "jpg") : "png";
  }

  /**
   * The original picture's file name (no folder), read from the session's own filename map. The
   * image registry holds no file name, so the map is the only source. Null when it is not known.
   */
  function originalFileName(mgr, imageId) {
    const map = mgr && mgr.restorer && mgr.restorer.imageFilenameMap;
    const named = map && map[imageId] && map[imageId].filename;
    return typeof named === "string" && named ? named.split("/").pop() : null;
  }

  /**
   * Draw a data URL onto a canvas and encode it as `mime`; null if the browser cannot. A picture
   * whose longest side is over MADE_PICTURE_LONGEST_SIDE_PX is drawn scaled down to it (shape
   * kept); a smaller one is drawn at its own size, never enlarged.
   */
  function encodeAs(url, mime) {
    return new Promise((resolve) => {
      const probe = new window.Image();
      probe.onload = () => {
        const canvas = document.createElement("canvas");
        const scale = Math.min(1, MADE_PICTURE_LONGEST_SIDE_PX / Math.max(probe.naturalWidth, probe.naturalHeight));
        canvas.width = Math.max(1, Math.round(probe.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(probe.naturalHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) {
          resolve(null);
          return;
        }
        if (mime === "image/jpeg") {
          context.fillStyle = REENCODE_BACKGROUND;
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(probe, 0, 0, canvas.width, canvas.height);
        const encoded = canvas.toDataURL(mime, REENCODE_QUALITY);
        // toDataURL falls back to PNG for a type it cannot write, so the result is checked.
        resolve(encoded.startsWith(`data:${mime}`) ? encoded : null);
      };
      probe.onerror = () => resolve(null);
      probe.src = url;
    });
  }

  /**
   * The made picture and the name it is handed over under, so that the name, the extension and the
   * bytes agree. A picture already of the original's type keeps its bytes (unless its longest
   * side is over the cap, FI-29w, when it is re-encoded to that type at the capped size);
   * otherwise it is re-encoded to that type, at the capped size. If it cannot be, the made
   * picture is kept whole under the original's base name with its own extension. When the
   * original's type is not known, a picture over the cap is re-encoded to its own type.
   */
  async function keepNameAndType(image, original) {
    const extension = (/\.([a-z0-9]+)$/i.exec(original) || [])[1];
    const wanted = extension ? MIME_BY_EXTENSION[extension.toLowerCase()] : null;
    const base = original.replace(/\.[^.]+$/, "");
    const url = image.image_url.url;
    const have = /^data:(image\/[a-z0-9.+-]+)/i.exec(url);
    const haveType = have ? have[1].toLowerCase() : null;
    const sameType = Boolean(wanted && haveType === wanted);

    // The size is read only where bytes could otherwise be kept whole.
    let overCap = false;
    if (sameType || !wanted) {
      const size = await imageSize(image);
      overCap = Boolean(size && Math.max(size.width, size.height) > MADE_PICTURE_LONGEST_SIDE_PX);
    }
    if (sameType && !overCap) return { image, name: original };
    if (sameType) {
      const capped = await encodeAs(url, wanted);
      return { image: capped ? { image_url: { url: capped } } : image, name: original };
    }

    if (wanted) {
      const encoded = await encodeAs(url, wanted);
      if (encoded) return { image: { image_url: { url: encoded } }, name: original };
      return { image, name: `${base}.${extensionOf(image)}` };
    }

    const capped = overCap && haveType ? await encodeAs(url, haveType) : null;
    const kept = capped ? { image_url: { url: capped } } : image;
    return { image: kept, name: `${base}.${extensionOf(kept)}` };
  }

  function imageSize(image) {
    return new Promise((resolve) => {
      const url = image && image.image_url && image.image_url.url;
      const probe = new window.Image();
      probe.onload = () => resolve({ width: probe.naturalWidth, height: probe.naturalHeight });
      probe.onerror = () => resolve(null);
      probe.src = url;
    });
  }

  // ============================================================================
  // THE DRAWING ROUTE (FI-37: its code is in mathpix-image-recreate-drawing.js)
  // ============================================================================

  // What the Drawing route's code is given: the helpers both routes share, and a read of the open
  // dialog's state (the session is reassigned here, so it is passed as a getter, never a copy).
  // Written as a list so it is plain what the other file can reach.
  const DRAWING_CONTEXT = {
    byId,
    say,
    getSession: () => session,
    TEXT,
    ID_PREFIX,
    PROVIDER,
    FOUNDRY_CREDIT_TEXT,
    COST_NOT_REPORTED_TEXT,
    REENCODE_BACKGROUND,
    DIAGRAM_ONLY_EXPLAIN,
    CHANGE_WORDS_BEFORE_CODE,
    CHANGE_WORDS_BEFORE_CHANGE,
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
  };

  // Used only when the Drawing file has not loaded: the Picture route still works, and choosing
  // Drawing says the drawing tool could not start.
  const DRAWING_UNAVAILABLE = Object.freeze({
    drawTools: () => null,
    drawCostText: () => TEXT.DRAW_NOT_AVAILABLE,
    drawExplainText: () => "",
    setDrawSource: () => {},
    refreshColourBox: () => null,
    speakColourAlert: () => {},
    onMakeDrawing: async () => {
      say("notifyError", TEXT.DRAW_NOT_AVAILABLE, { duration: 0 });
    },
    onCopyTikz: () => {},
    onChangeDrawing: () => {},
    onRedraw: () => {},
    onColoursClick: () => {},
    onEditDrawing: () => {},
    offerEditDrawing: () => {},
    keepDrawingCode: async () => "",
  });

  const drawingFile = window.ImageRecreateDrawing;
  if (!drawingFile || typeof drawingFile.attach !== "function") {
    logError("ImageRecreateDrawing has not loaded, so the Drawing route is unavailable. The Picture route still works.");
  }
  const drawing =
    drawingFile && typeof drawingFile.attach === "function" ? drawingFile.attach(DRAWING_CONTEXT) : DRAWING_UNAVAILABLE;
  const {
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
  } = drawing;

  // FI-32c2: "Draw a box round it" lives in mathpix-image-recreate-box.js, attached once, at load.
  const BOX_CONTEXT = {
    say,
    ID_PREFIX,
    getSession: () => session,
    currentBlob,
    getPictureSrc: () => (session ? currentSrc(session.entry) : null),
    addMathsLine: (line) => addMathsLine(line),
  };

  // Used only when the Box file has not loaded: the tick list works as before, with no button.
  const BOX_UNAVAILABLE = Object.freeze({
    offerHTML: () => "",
    panelHTML: () => "",
    wire: () => {},
    reset: () => {},
  });

  const boxFile = window.ImageRecreateBox;
  if (!boxFile || typeof boxFile.attach !== "function") {
    logError("ImageRecreateBox has not loaded, so \"Draw a box round it\" is unavailable. The tick list still works.");
  }
  const boxPanel = boxFile && typeof boxFile.attach === "function" ? boxFile.attach(BOX_CONTEXT) : BOX_UNAVAILABLE;

  // ============================================================================
  // THE DIALOG
  // ============================================================================

  /** The current picture's address, resolved as the manager's own card resolves it. */
  function currentSrc(entry) {
    const mgr = manager();
    if (mgr && typeof mgr._getImageSrc === "function") return mgr._getImageSrc(entry);
    return entry.dataUri || null;
  }

  /** FI-32b: the "Maths in this picture" section; empty when the picture has no text list. */
  function mathsSectionHTML(entry) {
    const lines = mathsLinesOf(entry);
    if (lines.length === 0) return "";
    // The visible label drops the "$" delimiters so a screen reader does not say "dollar"; the preview keeps them.
    const boxes = lines
      .map(
        (line, index) => `
            <div>
              <input type="checkbox" id="${ID_PREFIX}maths-${index}" class="image-recreate-maths-box" />
              <label for="${ID_PREFIX}maths-${index}">${escapeHTML(line.replace(/\$/g, ""))}</label>
            </div>`,
      )
      .join("");
    return `
          <fieldset id="${ID_PREFIX}maths" class="image-recreate-route" aria-describedby="${ID_PREFIX}maths-instruction">
            <legend>${escapeHTML(TEXT.MATHS_LEGEND)}</legend>
            <p id="${ID_PREFIX}maths-instruction" class="image-recreate-hint">${escapeHTML(TEXT.MATHS_INSTRUCTION)}</p>${boxes}${boxPanel.offerHTML()}
          </fieldset>${boxPanel.panelHTML()}
          <div class="image-recreate-field">
            <label for="${ID_PREFIX}maths-preview">${escapeHTML(TEXT.MATHS_PREVIEW_LABEL)}</label>
            <textarea id="${ID_PREFIX}maths-preview" rows="4"></textarea>
            <p id="${ID_PREFIX}maths-edited-note" class="image-recreate-hint" hidden>${escapeHTML(TEXT.MATHS_EDITED_NOTE)}</p>
          </div>`;
  }

  function buildContent(entry, models, promptStart) {
    const modelOptions = models
      .map((m) => `<option value="${escapeAttr(m.id)}">${escapeHTML(m.label)}</option>`)
      .join("");
    const styles = (embedImage().styles || [])
      .map((s) => `<option value="${escapeAttr(s.id)}">${escapeHTML(s.label)}</option>`)
      .join("");
    // FI-9f: the intro names the file as the card does (FI-9c), and the id only when no name is known.
    const shownName = originalFileName(manager(), entry.id) || entry.id;
    // Alt "" because the current alt text is printed in the form beside it.
    const src = currentSrc(entry);
    const preview = src
      ? `<img id="${ID_PREFIX}current" src="${escapeAttr(src)}" alt="" />`
      : `<p class="image-recreate-hint">${escapeHTML(TEXT.NO_PREVIEW)}</p>`;

    // FI-9d: two children, the form then the pictures. main.css sets them side by side from 48rem
    // up and stacks them below it; the source order is the reading and tab order in both.
    return `
      <div class="image-recreate-body">
       <div class="image-recreate-columns">
        <div class="image-recreate-form">
        <p id="${ID_PREFIX}intro">Redrawing <strong>${escapeHTML(shownName)}</strong>. The alt text, caption and long description stay as they are.</p>
        <div class="image-recreate-current">
          <p><span class="image-recreate-current-label">Current alt text:</span> ${escapeHTML(entry.altText || "none")}</p>
        </div>
        <div id="${ID_PREFIX}offer" class="image-recreate-offer" role="group" aria-labelledby="${ID_PREFIX}offer-heading" hidden>
          <p id="${ID_PREFIX}offer-heading"><strong>${escapeHTML(TEXT.OFFER_HEADING)}</strong></p>
          <p>${escapeHTML(TEXT.OFFER_SENTENCE)}</p>
          <button type="button" id="${ID_PREFIX}offer-edit" class="image-manager-btn">${escapeHTML(TEXT.OFFER_BUTTON)}</button>
        </div>
        <fieldset class="image-recreate-route">
          <legend>${escapeHTML(TEXT.ROUTE_LEGEND)}</legend>
          <div>
            <input type="radio" name="${ROUTE_NAME}" id="${ID_PREFIX}route-picture" value="${ROUTE.PICTURE}" checked />
            <label for="${ID_PREFIX}route-picture">${escapeHTML(TEXT.ROUTE_PICTURE)}</label>
          </div>
          <div>
            <input type="radio" name="${ROUTE_NAME}" id="${ID_PREFIX}route-drawing" value="${ROUTE.DRAWING}" />
            <label for="${ID_PREFIX}route-drawing">${escapeHTML(TEXT.ROUTE_DRAWING)}</label>
          </div>
        </fieldset>
        <div class="image-recreate-field">
          <label for="${ID_PREFIX}prompt">Prompt</label>
          <textarea id="${ID_PREFIX}prompt" rows="${PROMPT_ROWS}">${escapeHTML(promptStart)}</textarea>
        </div>
        <div id="${ID_PREFIX}picture-controls">
        <div class="image-recreate-field">
          <label for="${ID_PREFIX}model">Model</label>
          <select id="${ID_PREFIX}model">${modelOptions}</select>
        </div>
        <div class="image-recreate-field">
          <label for="${ID_PREFIX}style">Style</label>
          <select id="${ID_PREFIX}style">${styles}</select>
          <p id="${ID_PREFIX}style-warning" class="image-recreate-hint" hidden>${escapeHTML(STYLE_ADDS_THINGS_WARNING)}</p>
          <p id="${ID_PREFIX}style-period-hint" class="image-recreate-hint" hidden>${escapeHTML(STYLE_PERIOD_HINT)}</p>
        </div>
        <div class="image-recreate-field">
          <label for="${ID_PREFIX}shape">Shape</label>
          <select id="${ID_PREFIX}shape"></select>
          <p id="${ID_PREFIX}shape-note" class="image-recreate-hint" hidden></p>
        </div>
        <div class="image-recreate-field">
          <label for="${ID_PREFIX}guide">
            <input type="checkbox" id="${ID_PREFIX}guide" aria-describedby="${ID_PREFIX}guide-reason" />
            ${escapeHTML(TEXT.GUIDE_LABEL)}
          </label>
          <p id="${ID_PREFIX}guide-reason" class="image-recreate-hint"></p>
        </div>
        <p id="${ID_PREFIX}cost-line" class="image-recreate-hint"></p>
        <p id="${ID_PREFIX}picture-explain" class="image-recreate-hint">${escapeHTML(DIAGRAM_ONLY_EXPLAIN)}</p>
        </div>
        <div id="${ID_PREFIX}drawing-controls" hidden>
          ${mathsSectionHTML(entry)}
          <p id="${ID_PREFIX}draw-explain" class="image-recreate-hint">${escapeHTML(drawExplainText(true))}</p>
          <p id="${ID_PREFIX}draw-cost-line" class="image-recreate-hint"></p>
        </div>
        <div class="image-recreate-actions">
          <button type="button" id="${ID_PREFIX}make" class="image-manager-btn">Make</button>
          <button type="button" id="${ID_PREFIX}cancel" class="image-manager-btn" aria-disabled="true">Cancel</button>
        </div>
        <p id="${ID_PREFIX}busy" class="image-recreate-hint" hidden>${escapeHTML(TEXT.MAKING)}</p>
        </div>
        <div class="image-recreate-pictures">
        <section class="image-recreate-picture" aria-labelledby="${ID_PREFIX}current-heading">
          <h2 id="${ID_PREFIX}current-heading">Current picture</h2>
          ${preview}
        </section>
        <section id="${ID_PREFIX}result" class="image-recreate-result" hidden aria-labelledby="${ID_PREFIX}result-heading">
          <h2 id="${ID_PREFIX}result-heading" tabindex="-1">New picture</h2>
          <img id="${ID_PREFIX}result-img" alt="The new picture, not yet described" />
          <p id="${ID_PREFIX}result-meta"></p>
          <div id="${ID_PREFIX}colours" class="image-recreate-offer image-recreate-colours" hidden></div>
          <div class="image-recreate-actions">
            <button type="button" id="${ID_PREFIX}use" class="image-manager-btn">Use this picture</button>
            <button type="button" id="${ID_PREFIX}again" class="image-manager-btn">Try again</button>
            <button type="button" id="${ID_PREFIX}copy-tikz" class="image-manager-btn" hidden>Copy TikZ code</button>
          </div>
          <div id="${ID_PREFIX}edit-controls" class="image-recreate-edit" hidden>
            <div class="image-recreate-field">
              <label for="${ID_PREFIX}change-words">What should change?</label>
              <textarea id="${ID_PREFIX}change-words" rows="3"></textarea>
            </div>
            <p id="${ID_PREFIX}change-cost-line" class="image-recreate-hint"></p>
            <div class="image-recreate-actions">
              <button type="button" id="${ID_PREFIX}change" class="image-manager-btn">Change it</button>
            </div>
            <details class="image-recreate-code-edit">
              <summary>Edit the TikZ code</summary>
              <div class="image-recreate-field">
                <label for="${ID_PREFIX}code">TikZ code</label>
                <textarea id="${ID_PREFIX}code" class="image-recreate-code" rows="12" wrap="off" spellcheck="false" aria-describedby="${ID_PREFIX}code-problems"></textarea>
              </div>
              <div class="image-recreate-actions">
                <button type="button" id="${ID_PREFIX}redraw" class="image-manager-btn">Update drawing</button>
              </div>
              <p class="image-recreate-hint">Updating the drawing costs nothing.</p>
              <ul id="${ID_PREFIX}code-problems" class="image-recreate-problems" hidden></ul>
            </details>
          </div>
          <div id="${ID_PREFIX}pic-change-controls" class="image-recreate-edit" hidden>
            <div class="image-recreate-field">
              <label for="${ID_PREFIX}pic-change-words">What should change?</label>
              <textarea id="${ID_PREFIX}pic-change-words" rows="3"></textarea>
            </div>
            <div class="image-recreate-actions">
              <button type="button" id="${ID_PREFIX}pic-change" class="image-manager-btn">Change it</button>
            </div>
          </div>
          <div id="${ID_PREFIX}versions" class="image-recreate-versions" hidden>
            <h3 id="${ID_PREFIX}versions-heading">${escapeHTML(VERSION_TEXT.HEADING)}</h3>
            <div id="${ID_PREFIX}versions-list"></div>
            <p id="${ID_PREFIX}versions-cap" class="image-recreate-hint" hidden>${escapeHTML(VERSION_TEXT.CAP_LINE)}</p>
          </div>
        </section>
        </div>
       </div>
      </div>`;
  }

  /** Show only what the chosen model can do: its shapes, the guide, the cost. */
  function refreshModelControls(models) {
    const select = byId("model");
    const model = models.find((m) => m.id === select.value) || null;

    const shapeSelect = byId("shape");
    const previous = shapeSelect.value;
    const shapes = model ? model.shapes : [SQUARE_SHAPE_ID];
    shapeSelect.innerHTML = shapes
      .map((id) => `<option value="${escapeAttr(id)}">${escapeHTML(SHAPE_LABEL[id] || id)}</option>`)
      .join("");
    // FI-24: the person's own pick is kept if this model offers it; otherwise the list starts on
    // the shape nearest the original (the first listed until the original's size is known).
    const keep = !!session && session.shapePicked && shapes.includes(previous);
    if (session && !keep) session.shapePicked = false;
    shapeSelect.value = keep ? previous : nearestShapeId(shapes, session ? session.originalRatio : null);

    const note = model ? model.shapeNote : "";
    const noteEl = byId("shape-note");
    noteEl.textContent = note;
    noteEl.hidden = note === "";

    const guide = byId("guide");
    const reason = byId("guide-reason");
    const accepts = !!(model && model.acceptsReference);
    guide.disabled = !accepts;
    // FI-22b: ticked whenever the model can take a guide, unless the person unticked it in this open.
    const wantsGuide = !session || session.wantsGuide !== false;
    guide.checked = accepts && wantsGuide;
    reason.textContent = accepts ? "" : TEXT.GUIDE_REASON;
    reason.hidden = accepts;
    refreshPictureChange();

    // FI-9f: built from the price itself, never parsed back out of the option label.
    byId("cost-line").textContent = !model
      ? ""
      : model.costIsCredit
        ? FOUNDRY_CREDIT_TEXT
        : `About ${formatPrice(model.usdPerImage)} per picture (measured)`;
  }

  /** `buttonId` is the button that was pressed (FI-16: Make, or Change it); it carries aria-busy. */
  function setRunning(running, buttonId = "make") {
    if (!session) return;
    const pressed = byId(buttonId);
    const cancel = byId("cancel");
    const busy = byId("busy");
    if (!pressed || !cancel || !busy) return;
    session.running = running;
    // The focused control is never disabled: aria-busy plus the re-entry flag instead.
    if (running) pressed.setAttribute("aria-busy", "true");
    else pressed.removeAttribute("aria-busy");
    if (running) cancel.removeAttribute("aria-disabled");
    else cancel.setAttribute("aria-disabled", "true");
    busy.hidden = !running;
  }

  /**
   * FI-9f: take the "Making the picture…" line out of this dialog's status area when the request
   * ends (result, error or cancel). It is raised with no auto-hide, so it lasts exactly as long as
   * the request. Only that line, and only in this dialog: another message, or a status area that
   * is not the top modal's, is left alone. Hiding empties the text, so nothing new is spoken.
   */
  function clearMaking(s) {
    const modalApi = window.UniversalModal;
    const root = s.instance && s.instance.modal;
    const area = root && root.querySelector(".universal-modal-status");
    const text = area && area.querySelector(".universal-modal-status-text");
    if (!text || !MAKING_LINES.includes(text.textContent.trim())) return;
    if (!modalApi || typeof modalApi.hideStatus !== "function" || typeof modalApi.getCurrentModalId !== "function") return;
    if (area.id !== `${modalApi.getCurrentModalId()}-status`) return;
    modalApi.hideStatus();
  }

  /**
   * FI-10: wait for an answered price question to leave before the press starts. safeConfirm
   * resolves while its dialog is still closing (200 ms with animations on), and for that time a
   * status line is written into the confirm's own status area and goes with it, and the confirm's
   * focus restore lands after a quick result's focus move. Measured on the build before this: the
   * making line was lost that way. Everything a press says or focuses comes after this wait.
   */
  function confirmGone() {
    return new Promise((resolve) => window.setTimeout(resolve, ANNOUNCE_AFTER_CLOSE_DELAY_MS));
  }

  /** Put the outcome of a press on screen and move focus to "New picture" (both routes). */
  async function showResult(s, outcome, costText, drawSource, drawSvg, version) {
    byId("busy").hidden = true;
    s.result = outcome;
    const image = outcome.images[0];
    const size = await imageSize(image);
    if (session !== s || !byId("make")) return;

    // FI-41: a Picture-route result (`version` is given) joins the versions; a Drawing result does not.
    recordVersion(s, image, costText, version);

    const sizeText = size ? `${size.width} × ${size.height} pixels` : "size not known";
    byId("result-img").src = image.image_url.url;
    byId("result-meta").textContent = `${sizeText}. Cost: ${costText}.`;
    setDrawSource(s, drawSource);
    // FI-36b: the drawing's colours are checked from its SVG (a Picture result has none, so it never shows the box).
    const colours = refreshColourBox(s, drawSvg);
    // FI-19b: a made or changed picture is always offered; only the edit press hides Use afterwards.
    s.editBaseline = null;
    byId("use").hidden = false;
    byId("result").hidden = false;
    renderVersions(s);
    refreshPictureChange();
    byId("result-heading").focus();
    // The box's first sentence is spoken once, after focus has settled.
    if (colours && colours.count > 0) speakColourAlert(s, colours.sentence);
  }

  // ==========================================================================
  // FI-41: VERSIONS OF THE PICTURE ROUTE, AND "CHANGE THIS PICTURE"
  // ==========================================================================

  /** The caption words after "Version N: ". `version.words` is cut at VERSION_CAPTION_WORDS_MAX characters. */
  function versionCaptionText(version) {
    if (version.kind !== "changed") return VERSION_TEXT.MADE;
    const flat = version.words.replace(/\s+/g, " ").trim();
    const cut = flat.length > VERSION_CAPTION_WORDS_MAX ? `${flat.slice(0, VERSION_CAPTION_WORDS_MAX)}…` : flat;
    return `${VERSION_TEXT.CHANGED} ${cut}`;
  }

  /** Add a Picture-route result to the open dialog's versions (oldest dropped past the cap); null for a Drawing result. */
  function recordVersion(s, image, costText, version) {
    if (!version) {
      s.shownVersion = null;
      return;
    }
    s.versionCount += 1;
    const entry = { n: s.versionCount, image, costText, captionText: versionCaptionText(version) };
    s.versions.push(entry);
    while (s.versions.length > MAX_VERSIONS) s.versions.shift();
    if (s.versions.length >= MAX_VERSIONS) s.capReached = true;
    s.shownVersion = entry;
  }

  /** The earlier versions: everything kept except the one shown, newest first. Plain DOM, no live region. */
  function renderVersions(s) {
    const wrap = byId("versions");
    const list = byId("versions-list");
    if (!wrap || !list) return;
    const earlier = s.versions.filter((v) => v !== s.shownVersion).reverse();
    list.textContent = "";
    for (const v of earlier) {
      const figure = document.createElement("figure");
      const img = document.createElement("img");
      img.src = v.image.image_url.url;
      img.alt = `Version ${v.n}, not yet described`;
      const caption = document.createElement("figcaption");
      caption.textContent = `Version ${v.n}: ${v.captionText}. Cost: ${v.costText}.`;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "image-manager-btn";
      button.dataset.version = String(v.n);
      button.textContent = `Use version ${v.n}`;
      figure.append(img, caption, button);
      list.append(figure);
    }
    wrap.hidden = earlier.length === 0;
    byId("versions-cap").hidden = !s.capReached;
  }

  /** The change box is there for a Picture result, on the Picture route, with a model that takes a guide picture. */
  function refreshPictureChange() {
    const box = byId("pic-change-controls");
    if (!box || !session) return;
    const model = session.models.find((m) => m.id === byId("model").value);
    box.hidden = !(session.shownVersion && model && model.acceptsReference && chosenRoute() === ROUTE.PICTURE);
  }

  /** A made picture as the reference: a data URL as it is, anything else read into a Blob. */
  async function versionReference(image) {
    const url = image.image_url.url;
    if (typeof url === "string" && url.startsWith("data:")) return url;
    const response = await fetch(url);
    return response.blob();
  }

  /** The send, wait and outcome shared by Make and "Change it" on the Picture route. */
  async function finishPicturePress(s, model, request, buttonId, version) {
    const embed = embedImage();
    s.controller = new AbortController();
    request.signal = s.controller.signal;
    byId("busy").textContent = TEXT.MAKING;
    setRunning(true, buttonId);
    // Spoken once, here. No auto-hide (the info default is 4,000 ms, shorter than a real send):
    // clearMaking takes it down when the request ends. FI-41: the versions stay on screen meanwhile.
    say("notifyInfo", TEXT.MAKING, { duration: 0 });

    let outcome;
    try {
      outcome = await embed.generate(request);
    } catch (error) {
      // generate() never rejects; a rejection here is a defect worth a line.
      logError("generate rejected:", error);
      outcome = { ok: false, error: (error && error.message) || String(error), images: [] };
    }

    // The dialog was closed or replaced while this ran: touch nothing.
    if (session !== s || !byId("make")) return;
    const cancelled = s.controller.signal.aborted;
    s.controller = null;
    setRunning(false, buttonId);
    // Before any branch: an error then replaces it (a new message cancels the hide's delayed clear).
    clearMaking(s);

    if (cancelled) {
      byId("busy").hidden = false;
      byId("busy").textContent = TEXT.CANCELLED;
      byId(buttonId).focus();
      return;
    }

    if (!outcome || !outcome.ok || !outcome.images || outcome.images.length === 0) {
      say("notifyError", (outcome && outcome.error) || "The picture could not be made.", { duration: 0 });
      byId(buttonId).focus();
      return;
    }

    const costText =
      typeof outcome.cost === "number" ? formatCost(outcome.cost) : model.costIsCredit ? FOUNDRY_CREDIT_TEXT : COST_NOT_REPORTED_TEXT;
    await showResult(s, outcome, costText, undefined, undefined, version);
    if (version.kind === "changed" && session === s && byId("pic-change-words")) byId("pic-change-words").value = "";
  }

  /** FI-41: "Change it" under a Picture result: the newest version goes back as the guide, with the person's words. */
  async function onChangePicture() {
    const s = session;
    if (!s || s.running || s.using || !s.shownVersion) return;
    const words = byId("pic-change-words").value.trim();
    if (!words) {
      byId("pic-change-words").focus();
      say("notifyWarning", TEXT.CHANGE_EMPTY, { duration: 0 });
      return;
    }
    const modelId = byId("model").value;
    const model = s.models.find((m) => m.id === modelId);
    if (!model || !model.acceptsReference || !embedImage()) {
      say("notifyError", TEXT.NOT_AVAILABLE, { duration: 0 });
      return;
    }

    // The same price question as Make: No sends nothing. The flag stops a second press meanwhile.
    s.running = true;
    const agreed = await confirmPrice(model);
    if (agreed && model.needsPriceCheck && typeof window.safeConfirm === "function") await confirmGone();
    if (session !== s || !byId("make")) return;
    s.running = false;
    if (!agreed) return;

    const request = {
      prompt: PICTURE_CHANGE_PROMPT + words,
      styleId: PICTURE_CHANGE_STYLE_ID,
      shapeId: byId("shape").value,
      model: modelId,
    };
    try {
      request.reference = await versionReference(s.shownVersion.image);
    } catch (error) {
      logError("The newest version could not be read as a guide:", error);
      say("notifyError", TEXT.NOT_AVAILABLE, { duration: 0 });
      return;
    }
    await finishPicturePress(s, model, request, "pic-change", { kind: "changed", words });
  }

  /** FI-41: "Use version N" takes the same path as "Use this picture", with that version's picture. */
  function onVersionsClick(event) {
    const button = event.target && event.target.closest ? event.target.closest("button[data-version]") : null;
    if (!button || !session) return;
    const found = session.versions.find((v) => String(v.n) === button.dataset.version);
    if (found) onUse(found.image);
  }

  /** FI-16 arm C: the diagram-only sentence, set after the person's prompt (or alone when there is none). */
  function diagramOnlySuffix(prompt) {
    return (prompt.trim() ? "\n\n" : "") + DIAGRAM_ONLY_SENTENCE;
  }

  /** FI-38b: whether the chosen Picture style gets the diagram-only sentence. */
  function pictureAsksDiagramOnly() {
    return !STYLES_WITHOUT_DIAGRAM_SENTENCE.includes(byId("style").value);
  }

  /** FI-38b: the hint about the diagram-only sentence is shown only while the sentence is sent. */
  function refreshPictureExplain() {
    const hint = byId("picture-explain");
    if (hint) hint.hidden = !pictureAsksDiagramOnly();
  }

  /** FI-43: the "may add things" warning is shown for exactly the styles that drop the sentence. */
  function refreshStyleWarning() {
    const warning = byId("style-warning");
    if (warning) warning.hidden = pictureAsksDiagramOnly();
    // FI-49: the period hint shows for Photograph only.
    const periodHint = byId("style-period-hint");
    if (periodHint) periodHint.hidden = byId("style").value !== PERIOD_HINT_STYLE;
  }

  // ==========================================================================
  // FI-32b: MATHS IN THIS PICTURE
  // ==========================================================================

  /** The picture's "Text in the image" list as separate lines (empty when there is none). */
  function mathsLinesOf(entry) {
    const text = entry && typeof entry.textInImage === "string" ? entry.textInImage : "";
    return text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  /** A list line without its leading number ("4. " or "4) "), otherwise as written. */
  function withoutNumber(line) {
    return line.replace(/^\s*\d+[.)]\s*/, "").trim();
  }

  /**
   * What is typed for one line: the number removed, and a final parenthetical of position words
   * removed where it is clearly marked. Anything else is kept as written.
   */
  function mathsTypedLine(line) {
    const bare = withoutNumber(line);
    const match = /\s+\(([^()]*)\)\s*$/.exec(bare);
    if (!match || !(match[1].includes(",") || MATHS_POSITION_WORDS.test(match[1]))) return bare;
    const stripped = bare.slice(0, match.index).trim();
    return stripped || bare;
  }

  /** The list lines whose box is ticked, in list order. */
  function tickedMathsLines() {
    if (!session || !session.mathsLines) return [];
    return session.mathsLines.filter((line, index) => {
      const box = byId(`maths-${index}`);
      return box && box.checked;
    });
  }

  /** The Drawing press's added sentence and the ticked lines, or "" when none is ticked. */
  function mathsSuffix() {
    const ticked = tickedMathsLines();
    if (ticked.length === 0) return "";
    return `\n\n${MATHS_PROMPT_SENTENCE}\n${ticked.map((line) => `- ${withoutNumber(line)}`).join("\n")}`;
  }

  /** Fill the preview from the ticked lines, unless the person has edited it. */
  function refreshMathsPreview() {
    const preview = byId("maths-preview");
    if (!session || !preview || session.mathsEdited) return;
    preview.value = tickedMathsLines().map(mathsTypedLine).join("\n\n");
  }

  /**
   * FI-32d: the picture's list once the ticked lines are typed in the document: the unticked
   * lines, renumbered from 1 ("4. " or "4) " takes its new place; a line with no number is kept
   * as written). Null when nothing is ticked, so nothing is passed and the list stays as it is.
   */
  function keptMathsList() {
    if (!session || !session.mathsLines || tickedMathsLines().length === 0) return null;
    let next = 0;
    return session.mathsLines
      .filter((line, index) => {
        // FI-32c2: a line the person added (past the picture's own list) is never put into that list.
        if (index >= session.mathsOriginalCount) return false;
        const box = byId(`maths-${index}`);
        return !(box && box.checked);
      })
      .map((line) => {
        const numbered = /^(\s*)\d+([.)])(\s*)/.exec(line);
        if (!numbered) return line;
        next += 1;
        return `${numbered[1]}${next}${numbered[2]}${numbered[3]}${line.slice(numbered[0].length)}`;
      })
      .join("\n");
  }

  /** The text Use types in after the picture: the preview's, on the Drawing route only. */
  function typedMathsText() {
    const preview = byId("maths-preview");
    if (!preview || chosenRoute() !== ROUTE.DRAWING) return "";
    return preview.value.trim();
  }

  /**
   * FI-32c2: a line the person boxed and checked joins the tick list, ticked. It goes to the end of the
   * group (before the "Draw a box round it" offer), into session.mathsLines, and into the preview of what
   * is typed (rebuilt, or appended when the person has edited the preview). Returns the new tick box.
   */
  function addMathsLine(line) {
    const group = byId("maths");
    if (!session || !group) return null;
    const index = session.mathsLines.length;
    session.mathsLines.push(line);

    const row = document.createElement("div");
    const tick = document.createElement("input");
    tick.type = "checkbox";
    tick.id = `${ID_PREFIX}maths-${index}`;
    tick.className = "image-recreate-maths-box";
    tick.checked = true;
    const label = document.createElement("label");
    label.htmlFor = tick.id;
    label.textContent = line.replace(/\$/g, "");
    row.append(tick, label);
    const offer = byId("box-offer");
    if (offer) group.insertBefore(row, offer);
    else group.append(row);

    const preview = byId("maths-preview");
    if (preview && session.mathsEdited) {
      const kept = preview.value.replace(/\s+$/, "");
      preview.value = `${kept ? `${kept}\n\n` : ""}${mathsTypedLine(line)}`;
    } else {
      refreshMathsPreview();
    }
    return tick;
  }

  function onMathsEdited() {
    if (!session) return;
    session.mathsEdited = true;
    byId("maths-edited-note").hidden = false;
  }

  async function onMake() {
    if (!session || session.running || session.using) return;
    if (chosenRoute() === ROUTE.DRAWING) {
      await onMakeDrawing();
      return;
    }
    const s = session;
    const models = s.models;
    // FI-25: no image model listed: the Picture route sends nothing and says nothing new (the
    // opening line already said why, and Make is aria-disabled).
    if (models.length === 0) return;
    const modelId = byId("model").value;
    const model = models.find((m) => m.id === modelId);
    const embed = embedImage();
    if (!model || !embed) {
      say("notifyError", TEXT.NOT_AVAILABLE, { duration: 0 });
      return;
    }

    // The price question comes first: No sends nothing. The flag stops a second press meanwhile.
    s.running = true;
    const agreed = await confirmPrice(model);
    // FI-10: only when the question was really asked and answered Yes.
    if (agreed && model.needsPriceCheck && typeof window.safeConfirm === "function") await confirmGone();
    if (session !== s || !byId("make")) return;
    s.running = false;
    if (!agreed) return;

    const request = {
      // FI-22b: the same diagram-only sentence as the Drawing route, added at send time only.
      // FI-38b: not for a style in STYLES_WITHOUT_DIAGRAM_SENTENCE (Photograph; Watercolour since FI-43).
      prompt: byId("prompt").value + (pictureAsksDiagramOnly() ? diagramOnlySuffix(byId("prompt").value) : ""),
      styleId: byId("style").value,
      shapeId: byId("shape").value,
      model: modelId,
    };

    const guide = byId("guide");
    if (guide.checked && !guide.disabled) {
      const blob = await currentBlob(s.entry);
      if (blob) request.reference = blob;
    }

    // FI-41: the result and the versions stay on screen while this runs (they used to be hidden here).
    await finishPicturePress(s, model, request, "make", { kind: "made" });
  }

  function onCancel() {
    if (!session || !session.running || !session.controller) return;
    session.controller.abort();
  }

  /** `versionImage` (FI-41, "Use version N"): an earlier version's picture; with none, the one shown. */
  async function onUse(versionImage) {
    if (!session || session.using || session.running || !session.result) return;
    if (byId("use").hidden) return;
    const s = session;
    const mgr = manager();
    if (!mgr || typeof mgr.swapFromFile !== "function") {
      say("notifyError", TEXT.NO_MANAGER, { duration: 0 });
      return;
    }

    const use = byId("use");
    s.using = true;
    use.setAttribute("aria-busy", "true");

    let file;
    try {
      const image = versionImage || s.result.images[0];
      const fallbackName = `${FALLBACK_FILE_BASE}.${extensionOf(image)}`;
      const original = originalFileName(mgr, s.imageId);
      // FI-29w: with no original name the fallback name goes through the same path, so the cap applies.
      const target = await keepNameAndType(image, original || fallbackName);
      const name = target.name;
      const toSend = target.image;
      file = embedImage().toFile(toSend, name);
    } catch (error) {
      logError("toFile failed:", error);
      s.using = false;
      use.removeAttribute("aria-busy");
      say("notifyError", TEXT.USE_FAILED, { duration: 0 });
      return;
    }

    // The swap writes its own status lines into the top modal, which is THIS dialog, a moment
    // before it leaves (measured by FI-9: 23 to 226 ms before focus moves). Written then, they
    // are either lost to the close or spoken twice beside the line below. So this dialog's status
    // area is silenced (aria-live="off": still visible) while the swap runs, and the manager's
    // own success line is spoken ONCE, after the close and the focus restore.
    const statusEl = s.instance.modal && s.instance.modal.querySelector(".universal-modal-status-text");
    // The old value is kept so a failure puts the area back exactly as it was ("polite").
    const previousLive = statusEl ? statusEl.getAttribute("aria-live") : null;
    if (statusEl) statusEl.setAttribute("aria-live", "off");

    // FI-32b: maths typed in after the picture, in the same undo step. With none, the call is as it was.
    const typed = typedMathsText();
    // FI-32d: with lines ticked, the list that stays is passed too, so the new picture's "Text in the
    // image" drops the lines now typed in (one undo brings them back).
    const keptList = typed ? keptMathsList() : null;
    const swapOptions = typed ? { typesetAfter: typed } : null;
    if (swapOptions && keptList !== null) swapOptions.textInImageAfter = keptList;
    const outcome = swapOptions
      ? await mgr.swapFromFile(s.imageId, file, swapOptions)
      : await mgr.swapFromFile(s.imageId, file);
    if (session !== s) return;

    if (!outcome || !outcome.ok) {
      s.using = false;
      // The reflection property, because null removes the attribute and a value restores it.
      if (statusEl) statusEl.ariaLive = previousLive;
      if (byId("use")) byId("use").removeAttribute("aria-busy");
      say("notifyError", (outcome && outcome.error) || TEXT.USE_FAILED, { duration: 0 });
      return;
    }

    // The manager's own words for this swap, read back from the silenced area.
    const written = statusEl ? statusEl.textContent.trim() : "";
    // FI-19a: keep the drawing's code with its picture. Over the cap, one plain sentence joins the
    // same closing line (the picture is already swapped either way).
    const codeNote = await keepDrawingCode(mgr, s);
    // FI-32b: said in the same one closing line, never as a second announcement.
    const typedCount = typed ? typed.split(/\r?\n/).filter((line) => line.trim()).length : 0;
    const typedNote =
      typed && outcome.typesetOk !== false
        ? `${typedCount} ${typedCount === 1 ? "line" : "lines"} of maths typed in after the picture.`
        : "";
    s.closingLine = [written || TEXT.SWAP_FALLBACK_LINE, typedNote, codeNote].filter(Boolean).join(" ");
    s.used = true;

    // FI-32b: the picture is swapped but the text could not be placed. The dialog stays open with the
    // person's text in it to copy; Use leaves (the swap is done), so focus goes to that text.
    if (typed && outcome.typesetOk === false) {
      s.using = false;
      if (statusEl) statusEl.ariaLive = previousLive;
      byId("use").removeAttribute("aria-busy");
      byId("use").hidden = true;
      byId("maths-preview").focus();
      say("notifyError", TEXT.MATHS_NOT_TYPED, { duration: 0 });
      return;
    }
    s.instance.close();
  }

  /**
   * Speak one line once the dialog has left and focus has been restored. The status area of the
   * manager (now the top modal) is the one place that is exposed and not mid-teardown. Written
   * too soon after the focus move, a polite write is dropped, so it waits.
   */
  function speakAfterClose(line) {
    window.setTimeout(() => {
      const modalApi = window.UniversalModal;
      if (!modalApi || typeof modalApi.showStatus !== "function") {
        logWarn("UniversalModal.showStatus is unavailable; the closing line is not spoken:", line);
        return;
      }
      modalApi.showStatus(line, "success", { duration: CLOSING_LINE_VISIBLE_MS });
    }, ANNOUNCE_AFTER_CLOSE_DELAY_MS);
  }

  /** The note on the card, plain visible text and not a live region. */
  function addKeptNote(imageId) {
    const escaped = window.CSS && CSS.escape ? CSS.escape(imageId) : imageId;
    const card = document.querySelector(`.image-manager-card[data-image-id="${escaped}"]`);
    if (!card || card.querySelector(`.${NOTE_CLASS}`)) return;
    const note = document.createElement("p");
    note.className = NOTE_CLASS;
    note.textContent = TEXT.KEPT_ALT_NOTE;
    // FI-9d: in the card's text flow, straight after its details list (name, size, status). The
    // card's FIRST role="group" is the icon cluster, absolutely placed over the thumbnail, which
    // is where the note used to land.
    const meta = card.querySelector(".image-manager-meta");
    if (meta) meta.after(note);
    else card.appendChild(note);
  }

  function onClosed() {
    const s = session;
    if (!s) return;
    session = null;
    if (s.openLineTimer) window.clearTimeout(s.openLineTimer);
    s.drawSource = null;
    window.removeEventListener(PROVIDER_CHANGED_EVENT, s.onProviderChanged);
    if (s.controller) s.controller.abort();
    boxPanel.reset();
    if (!s.used) return;
    addKeptNote(s.imageId);
    speakAfterClose(s.closingLine);
  }

  // ============================================================================
  // ENTRY POINT
  // ============================================================================

  /**
   * Open the Recreate dialog for one image. A no-op with a logged line when it cannot.
   * @param {string} imageId - Registry image id
   */
  function recreateImage(imageId) {
    if (session) {
      logWarn("recreateImage: a dialog is already open");
      return;
    }
    const mgr = manager();
    const embed = embedImage();
    if (!mgr || !embed || !window.UniversalModal || typeof window.UniversalModal.Modal !== "function") {
      logWarn(TEXT.NOT_AVAILABLE);
      return;
    }
    const registry = mgr.restorer && mgr.restorer.imageRegistry;
    const entry = registry && registry.hasImage(imageId) ? registry.getImage(imageId) : null;
    if (!entry) {
      logWarn(`recreateImage: no image ${imageId}`);
      return;
    }

    // The provider is read once, here. A switch while the dialog is open closes it.
    const provider = activeProvider();
    if (provider !== PROVIDER.OPENROUTER && provider !== PROVIDER.FOUNDRY) {
      logWarn("recreateImage: no usable provider");
      return;
    }
    const models = listModels();
    const promptStart = (entry.longDescription && entry.longDescription.trim()) || (entry.altText && entry.altText.trim()) || NO_PROMPT_FALLBACK;

    const s = {
      imageId,
      entry,
      provider,
      models,
      instance: null,
      controller: null,
      running: false,
      using: false,
      used: false,
      closingLine: "",
      result: null,
      drawSource: null,
      // FI-41: the Picture route's versions (oldest first, at most MAX_VERSIONS), the one shown, a running count.
      versions: [],
      shownVersion: null,
      versionCount: 0,
      capReached: false,
      onProviderChanged: null,
      // FI-10: the tries of a drawing press, and the current picture read once for the Drawing
      // route (null when it cannot be).
      drawTries: 0,
      pictureDataUrl: null,
      // FI-19b: the entry's stored code once it is known fresh, and the code the edit press showed.
      storedCode: null,
      editBaseline: null,
      // FI-22b: the person's own choice for the guide box in this open (fresh each open).
      wantsGuide: true,
      // FI-24: the original's width ÷ height (null until read), and whether the person chose the
      // shape themselves (only their own click sets it; the code's own choice does not).
      originalRatio: null,
      shapePicked: false,
      // FI-32b: the picture's text-list lines (the tick boxes), and whether the person has edited the preview.
      mathsLines: mathsLinesOf(entry),
      mathsEdited: false,
      // FI-32c2: how many lines the picture's own list has; lines past it were added by drawing a box.
      mathsOriginalCount: mathsLinesOf(entry).length,
    };
    session = s;
    s.pictureDataUrl = currentDataUrl(entry).catch((error) => {
      logWarn("The current picture could not be read for the Drawing route:", error);
      return null;
    });

    // FI-25b: say a line once the dialog has had its opening focus move. Nothing is said if the
    // dialog has closed in the meantime (onClosed clears the timer; the session check is the backstop).
    s.openLineTimer = null;
    const sayAfterOpen = (message) => {
      s.openLineTimer = window.setTimeout(() => {
        s.openLineTimer = null;
        if (session !== s) return;
        // A close under way (the 200 ms the dialog stays in the tree) says nothing either.
        const dialog = s.instance && s.instance.modal;
        if (!dialog || !dialog.isConnected || dialog.hasAttribute("closing")) return;
        say("notifyError", message, { duration: 0 });
      }, ANNOUNCE_AFTER_OPEN_DELAY_MS);
    };

    s.onProviderChanged = () => {
      if (session !== s) return;
      if (s.controller) s.controller.abort();
      s.instance.close();
      say("notifyInfo", TEXT.PROVIDER_CHANGED);
    };
    window.addEventListener(PROVIDER_CHANGED_EVENT, s.onProviderChanged);

    s.instance = new window.UniversalModal.Modal({
      title: TEXT.TITLE,
      content: buildContent(entry, models, promptStart),
      // FI-9d: the largest UniversalModal size short of fullscreen (800px; md-scripts/css/modal.css).
      size: "large",
      className: DIALOG_CLASS,
      closeOnOverlayClick: true,
      // Resolved at CLOSE time: the card is rebuilt by a swap, so the button that opened this
      // dialog may be gone by then. Falls to a control on the same card.
      returnFocusTo: () => focusTargetFor(imageId),
      onOpen: (instance) => {
        const root = instance.modal;
        if (root) root.classList.add(DIALOG_CLASS);
        if (models.length === 0) {
          byId("make").setAttribute("aria-disabled", "true");
          // FI-25: Drawing needs only a text model, so with the drawing tools loaded everything is
          // wired and the line points to it. Without them, today's line and today's dead dialog.
          if (!drawTools()) {
            sayAfterOpen(TEXT.NO_MODELS);
            return;
          }
          sayAfterOpen(TEXT.NO_MODELS_DRAWING);
        }
        byId("model").addEventListener("change", () => refreshModelControls(models));
        // FI-38b: the diagram-only hint follows the chosen style.
        // FI-43: so does the "may add things" warning.
        byId("style").addEventListener("change", () => {
          refreshPictureExplain();
          refreshStyleWarning();
        });
        refreshPictureExplain();
        refreshStyleWarning();
        // FI-24: only a person's choice fires this; setting .value in code does not.
        byId("shape").addEventListener("change", () => {
          s.shapePicked = true;
        });
        // FI-24: once the original's size is read, start on the nearest shape unless already picked.
        s.pictureDataUrl
          .then((url) => (url ? imageSize({ image_url: { url } }) : null))
          .then((size) => {
            if (session !== s || !size || !size.width || !size.height) return;
            s.originalRatio = size.width / size.height;
            if (s.shapePicked) return;
            const select = byId("shape");
            const chosen = nearestShapeId([...select.options].map((o) => o.value), s.originalRatio);
            if (select.value !== chosen) select.value = chosen;
          })
          .catch((error) => logWarn("The original's size could not be read:", error));
        // FI-22b: only a person's click fires this; the model's own ticking and unticking does not.
        byId("guide").addEventListener("change", () => {
          s.wantsGuide = byId("guide").checked;
        });
        // FI-10: the route. Picture is checked in the markup, so every open starts there.
        byId("route-picture").addEventListener("change", refreshRoute);
        byId("route-drawing").addEventListener("change", refreshRoute);
        // FI-32b: ticking a line rebuilds the preview (until it is edited); an edit stops that.
        if (byId("maths")) {
          byId("maths").addEventListener("change", (event) => {
            if (event.target && event.target.classList.contains("image-recreate-maths-box")) refreshMathsPreview();
          });
          byId("maths-preview").addEventListener("input", onMathsEdited);
        }
        // FI-32c2: "Draw a box round it" (only where the section exists).
        boxPanel.wire();
        s.pictureDataUrl.then((url) => {
          const explain = session === s ? byId("draw-explain") : null;
          if (explain && !url) explain.textContent = drawExplainText(false);
        });
        byId("make").addEventListener("click", onMake);
        byId("cancel").addEventListener("click", onCancel);
        byId("use").addEventListener("click", () => onUse());
        // FI-41: Change it (Picture route) and Use version N.
        byId("pic-change").addEventListener("click", onChangePicture);
        byId("versions-list").addEventListener("click", onVersionsClick);
        byId("copy-tikz").addEventListener("click", onCopyTikz);
        byId("change").addEventListener("click", onChangeDrawing);
        byId("redraw").addEventListener("click", onRedraw);
        byId("colours").addEventListener("click", onColoursClick);
        byId("offer-edit").addEventListener("click", onEditDrawing);
        offerEditDrawing(s);
        byId("again").addEventListener("click", () => {
          // FI-16: a change press leaves the result on screen, so Try again waits for it to end.
          if (s.running) return;
          // FI-41: a Picture result and its versions stay on screen; only a Drawing result is taken down.
          if (!s.shownVersion) {
            byId("result").hidden = true;
            setDrawSource(s, null);
          }
          byId("prompt").focus();
        });
        // Focus is left where the modal manager puts it: on the dialog, which names the task.
        refreshModelControls(models);
      },
      onClose: onClosed,
    });
    s.instance.open();
  }

  window.recreateImage = recreateImage;
  logInfo("MathPix Image Recreate ready");
})();
