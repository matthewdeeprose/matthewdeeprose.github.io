/**
 * Image Maker - state and engine calls (FI-6). NO DOM, no spoken line.
 *
 * Everything a person sees or hears is in image-maker-ui.js. This file holds the list of
 * models on offer, what each one can do, the images made this session, and the one call to
 * OpenRouterEmbedImage.generate(), which never rejects: it is branched on `ok`.
 *
 * Every global is resolved at call time, never cached at load.
 *
 * @version 1.0.0 (FI-6)
 * @date 20 November 2026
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
      console.error(`[ImageMaker ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[ImageMaker WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[ImageMaker INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[ImageMaker DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const PROVIDER = Object.freeze({
    OPENROUTER: "openrouter",
    FOUNDRY: "azure-openai",
  });

  const PROVIDER_NAME = Object.freeze({
    [PROVIDER.OPENROUTER]: "OpenRouter",
    [PROVIDER.FOUNDRY]: "Microsoft Foundry",
  });

  // How a make attempt ended. The caller branches on this, never on the error text.
  const OUTCOME = Object.freeze({
    MADE: "made",
    FAILED: "failed",
    CANCELLED: "cancelled",
  });

  // A model whose measured price is at or above this is confirmed before any request.
  const PRICE_CHECK_USD = 0.1;

  // Only one picture to imitate in this parcel, whatever the model could take.
  const REFERENCE_LIMIT = 1;

  const SQUARE_SHAPE_ID = "square";
  const FOUNDRY_CREDIT_TEXT = "Foundry credit";
  const COST_NOT_REPORTED_TEXT = "cost not reported";

  // FI-21, ruled by the owner on 24 November 2026: the model each provider opens on. A person's
  // own earlier choice still wins (fillModels keeps it while it is still offered).
  // FI-46, ruled by the owner on 15 December 2026: nano-banana-3 (measured at FI-44).
  const DEFAULT_MODEL_ID = Object.freeze({
    [PROVIDER.OPENROUTER]: "google/gemini-nano-banana-3",
    [PROVIDER.FOUNDRY]: "FLUX.2-pro",
  });

  // Measured at FI-20 (24 November 2026, 9 of 9 square asks each) and FI-M1: these models
  // return a wide picture (about 16:9) whatever shape is asked for, so "square" is not promised.
  // FI-45: gemini-3.1-flash-image-preview removed (hidden, expires 2026-12-28).
  const ALWAYS_WIDE_MODEL_IDS = Object.freeze([
    "google/gemini-3.1-flash-lite-image",
    "google/gemini-nano-banana-2.1",
    "google/gemini-3.1-flash-image",
    "google/gemini-3-pro-image",
  ]);

  const SHAPE_NOTE = Object.freeze({
    FREE: "",
    SQUARE_ONLY: "This model makes square pictures only.",
    ALWAYS_WIDE: "This model makes wide pictures (about 16:9), whatever shape you choose.",
  });

  const IMAGE_FILE_NAME_PREFIX = "image-";

  // FI-7: the options a description's headless embed is built with, on top of the ones the
  // image module forces itself. All three keep the embed silent: the tool owns every spoken line.
  const QUIET_EMBED_OPTIONS = Object.freeze({
    showNotifications: false,
    showStreamingProgress: false,
    announceContainer: false,
  });
  const DESCRIPTION_COST_PREFIX = "description";

  // ============================================================================
  // STATE
  // ============================================================================

  // Newest first. FI-8: each card is also kept in image-maker-store.js (the newest 20).
  const images = [];
  let nextNumber = 1;
  let controller = null; // the AbortController of the request in flight, or null
  let describeController = null; // the same, for a description in flight (FI-7)
  let storeFailing = false; // FI-8: set once the browser would not keep an image

  // ============================================================================
  // HELPERS
  // ============================================================================

  function embedImage() {
    return window.OpenRouterEmbedImage || null;
  }

  function activeProvider() {
    const switcher = window.ProviderSwitcher;
    if (!switcher || typeof switcher.getActive !== "function") return null;
    return switcher.getActive();
  }

  function formatPrice(usd) {
    return `$${usd.toFixed(2)}`;
  }

  function formatCost(usd) {
    return `$${usd.toFixed(3)}`;
  }

  /**
   * The models offered under the active provider.
   * OpenRouter: only the models with a MEASURED price, because the plan promises "about $X
   * per image (measured)" before Make and an unmeasured model has none.
   * Foundry: every FLUX model. The provider default (DEFAULT_MODEL_ID) is listed first.
   */
  function listModels() {
    const embed = embedImage();
    if (!embed || typeof embed.listModels !== "function") return [];
    const provider = activeProvider();
    let models = embed.listModels();
    if (provider === PROVIDER.OPENROUTER) {
      models = models.filter((m) => m.estimate && typeof m.estimate.usdPerImage === "number");
    }
    const options = models.map((m) => {
      const usd = m.estimate ? m.estimate.usdPerImage : null;
      return {
        id: m.id,
        displayName: m.displayName,
        provider: m.provider,
        usdPerImage: usd,
        label:
          usd === null
            ? m.displayName
            : `${m.displayName}, about ${formatPrice(usd)} per image`,
        costLine:
          usd === null
            ? FOUNDRY_CREDIT_TEXT
            : `About ${formatPrice(usd)} per image (measured)`,
        acceptsReference: m.acceptsReference === true,
        referenceLimit: Math.min(m.referenceLimit || 0, REFERENCE_LIMIT),
        shapes: m.shapes.slice(),
        shapeNote: shapeNoteFor(m),
        needsPriceCheck: usd !== null && usd >= PRICE_CHECK_USD,
      };
    });
    // The provider's default goes first, so both tools open on it. Absent: the list is unchanged.
    const defaultId = DEFAULT_MODEL_ID[provider];
    options.sort((a, b) => {
      if (a.id === defaultId) return -1;
      if (b.id === defaultId) return 1;
      return 0;
    });
    return options;
  }

  function shapeNoteFor(model) {
    if (ALWAYS_WIDE_MODEL_IDS.includes(model.id)) return SHAPE_NOTE.ALWAYS_WIDE;
    const squareOnly = model.shapes.length === 1 && model.shapes[0] === SQUARE_SHAPE_ID;
    return squareOnly ? SHAPE_NOTE.SQUARE_ONLY : SHAPE_NOTE.FREE;
  }

  function providerName() {
    return PROVIDER_NAME[activeProvider()] || "";
  }

  /** The pixel size a picture really has, read from its data URL. Resolves null on failure. */
  function measurePicture(url) {
    return new Promise((resolve) => {
      const probe = new window.Image();
      probe.onload = () => resolve({ width: probe.naturalWidth, height: probe.naturalHeight });
      probe.onerror = () => resolve(null);
      probe.src = url;
    });
  }

  function dataUrlOf(image) {
    return image && image.image_url && image.image_url.url;
  }

  // ============================================================================
  // THE STORE (FI-8)
  // ============================================================================

  const DATA_URL_PATTERN = /^data:([^;,]*)(;base64)?,(.*)$/s;
  const DEFAULT_MIME_TYPE = "image/png";

  function store() {
    return window.ImageMakerStore || null;
  }

  /** A data URL as a Blob. Null when it is not one. */
  function blobOfDataUrl(url) {
    const match = typeof url === "string" ? DATA_URL_PATTERN.exec(url) : null;
    if (!match) return null;
    const mimeType = match[1] || DEFAULT_MIME_TYPE;
    const text = match[2] ? window.atob(match[3]) : decodeURIComponent(match[3]);
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    return new Blob([bytes], { type: mimeType });
  }

  /** A Blob as a data URL. Resolves null on failure. */
  function dataUrlOfBlob(blob) {
    return new Promise((resolve) => {
      const reader = new window.FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  }

  function recordOf(card) {
    return {
      id: card.id,
      number: card.number,
      createdAt: card.createdAt,
      blob: card.blob,
      mimeType: card.blob.type,
      width: card.width,
      height: card.height,
      provider: card.provider,
      model: card.modelId,
      modelName: card.modelName,
      prompt: card.prompt,
      styleId: card.styleId,
      shapeId: card.shapeId,
      alt: card.alt,
      altIsPlaceholder: card.altIsPlaceholder,
      cost: card.costText,
      descriptionCost: card.descriptionCostText,
    };
  }

  function cardOfRecord(record, url) {
    return {
      id: record.id,
      number: record.number,
      createdAt: record.createdAt,
      blob: record.blob,
      image: { type: "image_url", image_url: { url } },
      url,
      prompt: record.prompt,
      modelName: record.modelName || record.model,
      modelId: record.model,
      width: record.width,
      height: record.height,
      costText: record.cost,
      descriptionCostText: record.descriptionCost || "",
      alt: typeof record.alt === "string" ? record.alt : null,
      altIsPlaceholder: record.altIsPlaceholder !== false,
      provider: record.provider,
      styleId: record.styleId,
      shapeId: record.shapeId,
    };
  }

  /** Keep one card. A failure is remembered, never thrown. */
  async function keep(card) {
    const kept = store();
    if (!kept || !card.blob) {
      storeFailing = true;
      return;
    }
    const result = await kept.put(recordOf(card));
    if (!result.ok) storeFailing = true;
  }

  /** Patch the stored copy of a card. A failure is remembered, never thrown. */
  async function patch(card, fields) {
    const kept = store();
    if (!kept) {
      storeFailing = true;
      return;
    }
    const result = await kept.update(card.id, fields);
    if (!result.ok) storeFailing = true;
  }

  /**
   * Bring back the cards kept by an earlier visit. Never rejects, and never touches the page:
   * the caller draws the cards. Older than anything made since this page loaded.
   *
   * @returns {Promise<{ok: boolean, cards: Object[]}>}
   */
  async function restore() {
    const kept = store();
    if (!kept || !(await kept.available())) {
      storeFailing = true;
      return { ok: false, cards: [] };
    }
    const result = await kept.list();
    if (!result.ok) {
      storeFailing = true;
      return { ok: false, cards: [] };
    }
    const cards = [];
    for (const record of result.records) {
      if (images.some((c) => c.number === record.number)) continue;
      const url = record.blob ? await dataUrlOfBlob(record.blob) : null;
      if (!url) continue;
      cards.push(cardOfRecord(record, url));
    }
    cards.forEach((card) => {
      images.push(card);
      nextNumber = Math.max(nextNumber, card.number + 1);
    });
    return { ok: true, cards };
  }

  /** Save what the person has written in a card's alt box. */
  function saveAlt(number, alt, isPlaceholder) {
    const card = images.find((c) => c.number === number);
    if (!card) return Promise.resolve();
    card.alt = alt;
    card.altIsPlaceholder = isPlaceholder;
    return patch(card, { alt, altIsPlaceholder: isPlaceholder });
  }

  /** Save a description that has just replaced a card's alt text. */
  function saveDescription(number, text, descriptionCostText) {
    const card = images.find((c) => c.number === number);
    if (!card) return Promise.resolve();
    card.alt = text;
    card.altIsPlaceholder = false;
    card.descriptionCostText = descriptionCostText;
    return patch(card, { alt: text, altIsPlaceholder: false, descriptionCost: descriptionCostText });
  }

  /** Delete every card, here and in the store. Never rejects. */
  async function clearAll() {
    cancelDescribe();
    images.length = 0;
    const kept = store();
    if (!kept) return { ok: false };
    const result = await kept.clear();
    if (!result.ok) storeFailing = true;
    return result;
  }

  /** True once the browser would not keep an image, so the tool must say so. */
  function isStoreFailing() {
    return storeFailing;
  }

  // ============================================================================
  // MAKE
  // ============================================================================

  /**
   * Make one set of images. Never rejects.
   *
   * @param {{prompt: string, styleId: string, shapeId: string, modelId: string,
   *          reference?: File|Blob|string|null}} request
   * @returns {Promise<{outcome: string, error: string, cards: Object[]}>}
   */
  async function make(request) {
    const req = request || {};
    const embed = embedImage();
    if (!embed) {
      return { outcome: OUTCOME.FAILED, error: "The image module did not load.", cards: [] };
    }
    if (controller) {
      return { outcome: OUTCOME.FAILED, error: "An image is already being made.", cards: [] };
    }

    const own = new AbortController();
    controller = own;
    try {
      const model = listModels().find((m) => m.id === req.modelId) || null;
      const useReference = !!(model && model.acceptsReference && req.reference);
      const result = await embed.generate({
        prompt: req.prompt,
        styleId: req.styleId,
        shapeId: req.shapeId,
        model: req.modelId,
        reference: useReference ? req.reference : undefined,
        signal: own.signal,
      });

      if (own.signal.aborted) return { outcome: OUTCOME.CANCELLED, error: "", cards: [] };
      if (!result.ok) return { outcome: OUTCOME.FAILED, error: result.error, cards: [] };

      const cards = [];
      for (const image of result.images) {
        const url = dataUrlOf(image);
        const size = url ? await measurePicture(url) : null;
        cards.push({
          number: nextNumber,
          id: `img-${nextNumber}-${Date.now()}`,
          createdAt: Date.now(),
          blob: blobOfDataUrl(url),
          alt: null,
          altIsPlaceholder: true,
          descriptionCostText: "",
          provider: activeProvider(),
          styleId: req.styleId,
          shapeId: req.shapeId,
          image,
          url,
          prompt: req.prompt,
          modelName: model ? model.displayName : result.model,
          modelId: result.model,
          width: size ? size.width : null,
          height: size ? size.height : null,
          // The Foundry road reports its provider as "foundry-flux", not as the switch's
          // id, so test for the one road that carries a cost rather than for Foundry.
          costText:
            result.provider !== PROVIDER.OPENROUTER
              ? FOUNDRY_CREDIT_TEXT
              : typeof result.cost === "number"
                ? formatCost(result.cost)
                : COST_NOT_REPORTED_TEXT,
        });
        nextNumber += 1;
      }
      // Newest first: the first image of this reply ends up first.
      for (let i = cards.length - 1; i >= 0; i--) images.unshift(cards[i]);
      for (const card of cards) await keep(card);
      return { outcome: OUTCOME.MADE, error: "", cards };
    } catch (error) {
      logWarn("make failed:", error);
      if (own.signal.aborted) return { outcome: OUTCOME.CANCELLED, error: "", cards: [] };
      return { outcome: OUTCOME.FAILED, error: (error && error.message) || String(error), cards: [] };
    } finally {
      if (controller === own) controller = null;
    }
  }

  /** Abort the request in flight, if any. Returns true when there was one. */
  function cancel() {
    if (!controller) return false;
    controller.abort();
    return true;
  }

  function isBusy() {
    return controller !== null;
  }

  /** Remove one card by its number. Returns the removed card, or null. */
  function remove(number) {
    const at = images.findIndex((card) => card.number === number);
    if (at === -1) return null;
    const removed = images.splice(at, 1)[0];
    // FI-8: the stored copy goes too. Never rejects; a failure is remembered, not thrown.
    const kept = store();
    if (kept && removed.id) {
      kept.remove(removed.id).then((result) => {
        if (!result.ok) storeFailing = true;
      });
    }
    return removed;
  }

  /** A File for one card, named image-N.<ext>. */
  function fileFor(card) {
    const embed = embedImage();
    if (!embed || typeof embed.toFile !== "function") return null;
    const file = embed.toFile(card.image);
    const extension = file.name.split(".").pop();
    return new File([file], `${IMAGE_FILE_NAME_PREFIX}${card.number}.${extension}`, {
      type: file.type,
    });
  }

  // ============================================================================
  // DESCRIBE (FI-7)
  // ============================================================================

  /**
   * Describe one card's picture on the ACTIVE provider. Never rejects.
   *
   * @param {{number: number, containerId: string}} request - the card, and the sink element
   * @returns {Promise<{outcome: string, error: string, text: string, costText: string}>}
   */
  async function describe(request) {
    const req = request || {};
    const embed = embedImage();
    const failed = (error) => ({ outcome: OUTCOME.FAILED, error, text: "", costText: "" });
    if (!embed || typeof embed.describe !== "function") return failed("The image module did not load.");
    if (describeController) return failed("A description is already being made.");
    const card = images.find((c) => c.number === req.number);
    if (!card) return failed("That picture is no longer here.");

    const own = new AbortController();
    describeController = own;
    try {
      const result = await embed.describe({
        image: card.image,
        containerId: req.containerId,
        embedOptions: QUIET_EMBED_OPTIONS,
        signal: own.signal,
      });
      if (own.signal.aborted || result.cancelled) {
        return { outcome: OUTCOME.CANCELLED, error: "", text: "", costText: "" };
      }
      if (!result.ok) return failed(result.error);
      // Foundry carries no per-call cost; OpenRouter carries one when the reply reports it.
      const costText =
        result.provider !== PROVIDER.OPENROUTER
          ? `${DESCRIPTION_COST_PREFIX}: ${FOUNDRY_CREDIT_TEXT}`
          : typeof result.cost === "number"
            ? `${DESCRIPTION_COST_PREFIX} ${formatCost(result.cost)}`
            : `${DESCRIPTION_COST_PREFIX}: ${COST_NOT_REPORTED_TEXT}`;
      return { outcome: OUTCOME.MADE, error: "", text: result.text, costText };
    } catch (error) {
      logWarn("describe failed:", error);
      if (own.signal.aborted) return { outcome: OUTCOME.CANCELLED, error: "", text: "", costText: "" };
      return failed((error && error.message) || String(error));
    } finally {
      if (describeController === own) describeController = null;
    }
  }

  /** Abort the description in flight, if any. Returns true when there was one. */
  function cancelDescribe() {
    if (!describeController) return false;
    describeController.abort();
    return true;
  }

  function isDescribing() {
    return describeController !== null;
  }

  const api = Object.freeze({
    describe,
    cancelDescribe,
    isDescribing,
    restore,
    saveAlt,
    saveDescription,
    clearAll,
    isStoreFailing,
    PROVIDER,
    OUTCOME,
    PRICE_CHECK_USD,
    listModels,
    providerName,
    make,
    cancel,
    isBusy,
    remove,
    fileFor,
    getImages: () => images.slice(),
    formatPrice,
  });

  window.ImageMaker = api;
  logInfo("ImageMaker ready");
})();
