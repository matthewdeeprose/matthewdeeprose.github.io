/**
 * Image Maker - every DOM write and every spoken line (FI-6).
 *
 * The markup is written in tools.html (#image-maker-app). This file fills the model list
 * and the cards, and listens. State and the engine call live in image-maker.js.
 *
 * NO LIVE REGION IS CREATED HERE. Every spoken line is a notify*() call, which already
 * announces through the shared announcer, so nothing here calls announce() as well
 * (AGENTS.md § Announcements, question 1). The status line is a plain paragraph.
 *
 * Every global (ImageMaker, BusyControl, ProviderSwitcher, notify*, safeConfirm,
 * IconLibrary) is resolved at call time, never cached at load.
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
      console.error(`[ImageMakerUI ERROR] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[ImageMakerUI WARN] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[ImageMakerUI INFO] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[ImageMakerUI DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const PROVIDER_CHANGED_EVENT = "provider:changed";

  const TEXT = Object.freeze({
    MAKING: "Making the image…",
    CANCELLED: "Cancelled.",
    IMAGE_READY: "Image ready.",
    ALT_COPIED: "Alt text copied.",
    ALT_COPY_FAILED: "The alt text could not be copied.",
    IMAGE_DELETED: "Image deleted.",
    REFERENCE_SET: "Picture set to imitate.",
    CONFIRM_TITLE: "Make this image?",
    IMAGE_HEADING: "Image",
    DESCRIPTION_READY: "Description ready.",
    REPLACE_QUESTION: "Replace your alt text with a description of the picture?",
    REPLACE_TITLE: "Replace your alt text?",
    ALL_DELETED: "All images deleted.",
    CLEAR_TITLE: "Clear all images",
    DESCRIBER_HAS_DOCUMENT:
      "The Image Describer has a document open. Close the document there, then try again.",
    DESCRIBER_HAS_RESULT:
      "The Image Describer is showing a description. Choose Describe New Image there, then try again.",
    DESCRIBER_NOT_READY:
      "The image could not be opened in the Image Describer. Download it and choose it there.",
  });

  // The hand-off to the Image Describer (the shape of chat-attach.js openMathPix).
  const DESCRIBER = Object.freeze({
    RADIO_ID: "ImageDescTool",
    ARTICLE_ID: "image-describe-app",
    INPUT_ID: "imgdesc-file-input",
    DOCUMENT_ATTRIBUTE: "data-doc-view",
    RESULT_SELECTOR: ".imgdesc-layout.imgdesc-output-mode",
    POLL_MS: 100,
    READY_TIMEOUT_MS: 8000,
    // The tool switch focuses its radio 200 ms + 250 ms after the click; wait past that.
    SWITCH_FOCUS_MS: 700,
    // A line written within milliseconds of a focus move is dropped by screen readers.
    AFTER_FOCUS_MS: 300,
  });

  // FI-8: an alt edit is saved this long after the person stops typing.
  const ALT_SAVE_DELAY_MS = 500;

  // FI-7: safeConfirm resolves before its modal is gone (the close animation is 200 ms in
  // js/universal-modal.js), and a toast raised in that window is lost on one motion path.
  // Whoever changes that 200 ms should delete this. The shape is setup-tool.js
  // announceAfterModalClose.
  const MODAL_CLOSE_NOTIFY_DELAY_MS = 350;

  const SPEC = Object.freeze({
    ARIA_DISABLED: "aria-disabled",
    TRUE: "true",
    IMAGE_TYPE_PREFIX: "image/",
  });

  // ============================================================================
  // STATE
  // ============================================================================

  let elements = null;
  let bound = false;
  let runId = 0; // bumped by cleanup() so a request that outlives the tool stays silent
  let reference = null; // { source: File|string, previewUrl: string, revoke: boolean } or null
  let restoreStarted = false; // FI-8: the kept cards are brought back once per page load
  const altTimers = new Map(); // FI-8: card number -> the pending debounced alt save

  // ============================================================================
  // HELPERS
  // ============================================================================

  function maker() {
    return window.ImageMaker || null;
  }

  function say(kind, message, options) {
    const fn = window[kind];
    if (typeof fn === "function") fn(message, options);
    else logWarn(`${kind} is not available; "${message}" was not shown`);
  }

  function byId(id) {
    return document.getElementById(id);
  }

  function lookUp() {
    const found = {
      article: byId("image-maker-app"),
      providerName: byId("image-maker-provider-name"),
      prompt: byId("image-maker-prompt"),
      model: byId("image-maker-model"),
      shapeNote: byId("image-maker-shape-note"),
      referenceSection: byId("image-maker-reference"),
      dropZone: byId("image-maker-drop-zone"),
      referenceFile: byId("image-maker-reference-file"),
      referencePreview: byId("image-maker-reference-preview"),
      referenceImg: byId("image-maker-reference-img"),
      referenceRemove: byId("image-maker-reference-remove"),
      cost: byId("image-maker-cost"),
      make: byId("image-maker-make"),
      cancel: byId("image-maker-cancel"),
      status: byId("image-maker-status"),
      resultsHeading: byId("image-maker-results-heading"),
      clearAll: byId("image-maker-clear-all"),
      notKept: byId("image-maker-not-kept"),
      count: byId("image-maker-count"),
      empty: byId("image-maker-empty"),
      results: byId("image-maker-results"),
      template: byId("image-maker-card-template"),
      embedSink: byId("image-maker-embed-sink"),
    };
    const missing = Object.keys(found).filter((key) => !found[key]);
    if (missing.length > 0) {
      logError("markup missing from tools.html:", missing.join(", "));
      return null;
    }
    return found;
  }

  function selectedModel() {
    const api = maker();
    if (!api || !elements) return null;
    return api.listModels().find((m) => m.id === elements.model.value) || null;
  }

  function checkedValue(name) {
    const input = elements.article.querySelector(`input[name="${name}"]:checked`);
    return input ? input.value : undefined;
  }

  function refreshIconsIn(scope) {
    const library = window.IconLibrary;
    if (library && typeof library.populateIcons === "function") library.populateIcons(scope);
    else if (typeof window.refreshIcons === "function") window.refreshIcons(scope);
  }

  // ============================================================================
  // THE FORM
  // ============================================================================

  /** Fill the model list for the active provider, keeping the choice if it is still offered. */
  function fillModels() {
    const api = maker();
    const models = api ? api.listModels() : [];
    const previous = elements.model.value;
    elements.model.textContent = "";
    models.forEach((model) => {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = model.label;
      elements.model.appendChild(option);
    });
    if (models.some((m) => m.id === previous)) elements.model.value = previous;
  }

  /** Show only what the chosen model can do: its shapes, the picture to imitate, the cost. */
  function refreshModelControls() {
    const model = selectedModel();

    const shapes = model ? model.shapes : [];
    const shapeLabels = elements.article.querySelectorAll("label[data-shape]");
    shapeLabels.forEach((label) => {
      label.hidden = !shapes.includes(label.dataset.shape);
    });
    // If the checked shape is no longer offered, fall back to the first one that is.
    const checked = elements.article.querySelector('input[name="image-maker-shape"]:checked');
    if (!checked || checked.closest("label").hidden) {
      const first = elements.article.querySelector(
        'label[data-shape]:not([hidden]) input[name="image-maker-shape"]'
      );
      if (first) first.checked = true;
    }

    const note = model ? model.shapeNote : "";
    elements.shapeNote.textContent = note;
    elements.shapeNote.hidden = note === "";

    const acceptsReference = !!(model && model.acceptsReference);
    elements.referenceSection.hidden = !acceptsReference;
    elements.article
      .querySelectorAll(".image-maker-imitate")
      .forEach((button) => (button.hidden = !acceptsReference));

    elements.cost.textContent = model ? model.costLine : "";
  }

  function refreshProvider() {
    const api = maker();
    if (api) elements.providerName.textContent = api.providerName();
    fillModels();
    refreshModelControls();
  }

  // ============================================================================
  // THE PICTURE TO IMITATE
  // ============================================================================

  function clearReference() {
    if (reference && reference.revoke) URL.revokeObjectURL(reference.previewUrl);
    reference = null;
    elements.referenceImg.removeAttribute("src");
    elements.referencePreview.hidden = true;
    elements.referenceFile.value = "";
  }

  function setReference(source, previewUrl, revoke) {
    clearReference();
    reference = { source, previewUrl, revoke };
    elements.referenceImg.src = previewUrl;
    elements.referencePreview.hidden = false;
  }

  function takePictureFile(file) {
    if (!file || !file.type || !file.type.startsWith(SPEC.IMAGE_TYPE_PREFIX)) return;
    if (elements.referenceSection.hidden) return;
    setReference(file, URL.createObjectURL(file), true);
  }

  // ============================================================================
  // CARDS
  // ============================================================================

  function updateCount() {
    const count = elements.results.children.length;
    elements.count.textContent = String(count);
    elements.empty.hidden = count > 0;
    elements.clearAll.hidden = count === 0;
  }

  /** FI-8: the plain "not kept" line is shown once the browser would not keep an image. Silent. */
  function refreshKeepLine() {
    const api = maker();
    elements.notKept.hidden = !(api && api.isStoreFailing());
  }

  function metaLine(card) {
    const parts = [card.modelName];
    if (card.width && card.height) parts.push(`${card.width}×${card.height}`);
    parts.push(card.costText);
    return parts.join(" · ");
  }

  function buildCard(card) {
    const fragment = elements.template.content.cloneNode(true);
    const item = fragment.querySelector("li");
    item.dataset.number = String(card.number);

    const heading = item.querySelector("h3");
    heading.textContent = `${TEXT.IMAGE_HEADING} ${card.number}`;

    const altId = `image-maker-alt-${card.number}`;
    const noteId = `image-maker-alt-note-${card.number}`;
    const alt = item.querySelector("textarea");
    alt.id = altId;
    // FI-8: a restored card brings back the person's own alt text and its placeholder state.
    alt.value = typeof card.alt === "string" ? card.alt : card.prompt;
    const label = item.querySelector("label");
    label.setAttribute("for", altId);
    const note = item.querySelector(".image-maker-placeholder-note");
    note.id = noteId;
    alt.setAttribute("aria-describedby", noteId);

    const picture = item.querySelector("img");
    picture.src = card.url;
    picture.alt = alt.value;
    note.hidden = card.altIsPlaceholder === false;

    alt.addEventListener("input", () => {
      picture.alt = alt.value;
      note.hidden = alt.value !== card.prompt;
      scheduleAltSave(card.number);
    });

    const described = card.descriptionCostText ? ` · ${card.descriptionCostText}` : "";
    item.querySelector(".image-maker-meta").textContent = `${metaLine(card)}${described}`;
    item.querySelector(".image-maker-imitate").hidden = elements.referenceSection.hidden;
    return item;
  }

  function addCard(card) {
    const item = buildCard(card);
    elements.results.insertBefore(item, elements.results.firstChild);
    refreshIconsIn(item);
    updateCount();
    return item;
  }

  /** FI-8: a card brought back from the store goes at the END (it is older). Speaks nothing. */
  function appendCard(card) {
    const item = buildCard(card);
    elements.results.appendChild(item);
    refreshIconsIn(item);
    updateCount();
    return item;
  }

  function itemForNumber(number) {
    return elements.results.querySelector(`li[data-number="${number}"]`);
  }

  function dropAltTimer(number) {
    window.clearTimeout(altTimers.get(number));
    altTimers.delete(number);
  }

  /** Save a card's alt box now, if its card is still here. */
  function saveAltNow(number) {
    dropAltTimer(number);
    const api = maker();
    const item = elements ? itemForNumber(number) : null;
    const card = item ? pictureFor(item) : null;
    if (!api || !card) return;
    const value = item.querySelector("textarea").value;
    api.saveAlt(number, value, value === card.prompt).then(refreshKeepLine);
  }

  function scheduleAltSave(number) {
    dropAltTimer(number);
    altTimers.set(number, window.setTimeout(() => saveAltNow(number), ALT_SAVE_DELAY_MS));
  }

  function flushAltSaves() {
    Array.from(altTimers.keys()).forEach(saveAltNow);
  }

  /** Bring back the kept cards once per page load. Nothing is spoken: the set was not changed. */
  async function restoreCards() {
    if (restoreStarted) return;
    restoreStarted = true;
    const api = maker();
    const result = await api.restore();
    result.cards.forEach((card) => {
      if (!itemForNumber(card.number)) appendCard(card);
    });
    refreshKeepLine();
  }

  function cardOf(target) {
    return target.closest("li.image-maker-card");
  }

  function numberOf(item) {
    return Number(item.dataset.number);
  }

  function pictureFor(item) {
    const api = maker();
    return api.getImages().find((c) => c.number === numberOf(item)) || null;
  }

  function copyAlt(item) {
    const text = item.querySelector("textarea").value;
    const done = () => say("notifySuccess", TEXT.ALT_COPIED);
    const failed = () => say("notifyError", TEXT.ALT_COPY_FAILED);
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
      failed();
      return;
    }
    navigator.clipboard.writeText(text).then(done, failed);
  }

  function download(item) {
    const api = maker();
    const card = pictureFor(item);
    if (!card) return;
    const file = api.fileFor(card);
    if (!file) return;
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function useAsReference(item) {
    const card = pictureFor(item);
    if (!card) return;
    setReference(card.url, card.url, false);
    say("notifyInfo", TEXT.REFERENCE_SET);
    elements.referenceRemove.focus();
  }

  function wait(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  /** Why the Image Describer cannot take a picture now, or "" when it can. Read from the page. */
  function describerRefusal() {
    const article = byId(DESCRIBER.ARTICLE_ID);
    if (!article) return TEXT.DESCRIBER_NOT_READY;
    if (article.hasAttribute(DESCRIBER.DOCUMENT_ATTRIBUTE)) return TEXT.DESCRIBER_HAS_DOCUMENT;
    // A finished or running description: a normal upload is not on offer there either.
    if (article.querySelector(DESCRIBER.RESULT_SELECTOR)) return TEXT.DESCRIBER_HAS_RESULT;
    return "";
  }

  async function waitForDescriber() {
    const until = Date.now() + DESCRIBER.READY_TIMEOUT_MS;
    while (Date.now() < until) {
      const controller = window.ImageDescriberController;
      if (controller && controller._initialized) return true;
      await wait(DESCRIBER.POLL_MS);
    }
    return false;
  }

  let openingDescriber = false; // a second press while the hand-off is under way does nothing

  /**
   * Switch to the Image Describer and give it this picture through its own file input, so
   * everything after that is what a normal upload does. Nothing is sent to a model.
   */
  async function openInDescriber(item) {
    if (openingDescriber) return;
    const card = pictureFor(item);
    const radio = byId(DESCRIBER.RADIO_ID);
    if (!card || !radio) return;
    const refusal = describerRefusal();
    if (refusal) {
      say("notifyWarning", refusal, { duration: 0 });
      return;
    }
    const file = maker().fileFor(card);
    if (!file) {
      say("notifyError", TEXT.DESCRIBER_NOT_READY);
      return;
    }

    openingDescriber = true;
    try {
      radio.click(); // the existing mode switcher
      radio.focus(); // straight away, so focus does not rest on <body>
      const ready = await waitForDescriber();
      if (ready) await wait(DESCRIBER.SWITCH_FOCUS_MS);
      if (!radio.checked) return; // the person has moved to another tool
      const input = byId(DESCRIBER.INPUT_ID);
      const heading = document.querySelector(`#${DESCRIBER.ARTICLE_ID} h1`);
      if (!ready || !input || !heading) {
        say("notifyError", TEXT.DESCRIBER_NOT_READY);
        return;
      }
      heading.setAttribute("tabindex", "-1");
      heading.focus();
      await wait(DESCRIBER.AFTER_FOCUS_MS);
      if (!radio.checked) return;
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    } finally {
      openingDescriber = false;
    }
  }

  function deleteCard(item) {
    const api = maker();
    const next = item.nextElementSibling;
    dropAltTimer(numberOf(item));
    api.remove(numberOf(item));
    item.remove();
    updateCount();
    say("notifySuccess", TEXT.IMAGE_DELETED);
    const target = next ? next.querySelector("h3") : elements.resultsHeading;
    target.focus();
  }

  /** Resolve once a confirmation modal answered at `confirmedAt` has finished tearing down. */
  function afterModalClose(confirmedAt) {
    if (confirmedAt === null) return Promise.resolve();
    const wait = Math.max(0, MODAL_CLOSE_NOTIFY_DELAY_MS - (Date.now() - confirmedAt));
    return new Promise((resolve) => window.setTimeout(resolve, wait));
  }

  /** Put a description in place of the alt text, and say what it cost. */
  function applyDescription(item, card, outcome) {
    const textarea = item.querySelector("textarea");
    textarea.value = outcome.text;
    item.querySelector("img").alt = outcome.text;
    item.querySelector(".image-maker-placeholder-note").hidden = true;
    item.querySelector(".image-maker-meta").textContent = `${metaLine(card)} · ${outcome.costText}`;
    // FI-8: the description and its cost are kept. The pending alt save would only repeat it.
    dropAltTimer(card.number);
    maker().saveDescription(card.number, outcome.text, outcome.costText).then(refreshKeepLine);
  }

  async function describeCard(item, button) {
    const api = maker();
    if (!api || api.isDescribing()) return;
    const card = pictureFor(item);
    if (!card) return;

    // Edited alt text is the person's own: ask before replacing it. Declining sends nothing.
    let confirmedAt = null;
    if (item.querySelector("textarea").value !== card.prompt && typeof window.safeConfirm === "function") {
      const myRunAsked = runId;
      const yes = await window.safeConfirm(TEXT.REPLACE_QUESTION, TEXT.REPLACE_TITLE);
      if (myRunAsked !== runId) return;
      confirmedAt = Date.now();
      if (!yes) {
        await afterModalClose(confirmedAt);
        button.focus();
        return;
      }
    }

    const myRun = runId;
    const busy = window.BusyControl ? window.BusyControl.hold(button) : null;
    // FI-8 (P4): the alt box is held read-only until the description has landed or been given up,
    // so words typed meanwhile are refused, not overwritten. Native readOnly keeps focus.
    const altBusy = window.BusyControl ? window.BusyControl.hold(item.querySelector("textarea")) : null;
    const releaseAlt = () => {
      if (altBusy) altBusy.release();
    };
    let outcome;
    try {
      outcome = await api.describe({ number: card.number, containerId: elements.embedSink.id });
    } catch (error) {
      releaseAlt();
      throw error;
    } finally {
      if (busy) busy.release();
    }

    // The tool was left while this ran, or the card went: stay silent, leave focus alone.
    if (myRun !== runId || !item.isConnected) {
      releaseAlt();
      return;
    }

    // After a confirmation the toast waits for the modal's close and focus restore.
    await afterModalClose(confirmedAt);
    if (myRun !== runId || !item.isConnected) {
      releaseAlt();
      return;
    }

    if (outcome.outcome === api.OUTCOME.MADE) {
      applyDescription(item, card, outcome);
      say("notifySuccess", TEXT.DESCRIPTION_READY);
    } else if (outcome.outcome === api.OUTCOME.FAILED) {
      // An error stays on screen until dismissed.
      say("notifyError", outcome.error);
    }
    releaseAlt();
    button.focus();
  }

  /** FI-8: Clear all images. Asks first. Yes empties the tool and the store; No changes nothing. */
  async function onClearAll() {
    const api = maker();
    const count = elements.results.children.length;
    if (!api || count === 0 || typeof window.safeConfirm !== "function") return;

    const myRun = runId;
    // FI-7c: the Clear all button is hidden once the tool is empty, so on Yes the modal's own
    // focus restore must go to the heading, not to a button that is about to disappear.
    // Resolved by the modal at close. Under reduced motion the close (and its focus restore) runs
    // inside the click, before safeConfirm's promise continues, so the answer is read from the click.
    let deleting = false;
    const noteAnswer = (event) => {
      deleting = Boolean(event.target.closest && event.target.closest(".universal-confirm-yes"));
    };
    document.addEventListener("click", noteAnswer, true);
    let yes;
    try {
      yes = await window.safeConfirm(
        `Delete all ${count} ${count === 1 ? "image" : "images"}? This cannot be undone.`,
        TEXT.CLEAR_TITLE,
        { returnFocusTo: () => (deleting ? elements.resultsHeading : elements.clearAll) }
      );
    } finally {
      document.removeEventListener("click", noteAnswer, true);
    }
    if (myRun !== runId) return;
    const confirmedAt = Date.now();

    if (!yes) {
      await afterModalClose(confirmedAt);
      elements.clearAll.focus();
      return;
    }

    Array.from(altTimers.keys()).forEach(dropAltTimer);
    await api.clearAll();
    elements.results.textContent = "";
    updateCount();
    refreshKeepLine();

    // The toast waits for the modal's close and focus restore, then focus goes to the heading.
    await afterModalClose(confirmedAt);
    if (myRun !== runId) return;
    say("notifySuccess", TEXT.ALL_DELETED);
    elements.resultsHeading.focus();
  }

  function onResultsClick(event) {
    const button = event.target.closest("button");
    if (!button) return;
    const item = cardOf(button);
    if (!item) return;
    if (button.classList.contains("image-maker-describe")) describeCard(item, button);
    else if (button.classList.contains("image-maker-open-describer")) openInDescriber(item);
    else if (button.classList.contains("image-maker-copy")) copyAlt(item);
    else if (button.classList.contains("image-maker-download")) download(item);
    else if (button.classList.contains("image-maker-imitate")) useAsReference(item);
    else if (button.classList.contains("image-maker-delete")) deleteCard(item);
  }

  // ============================================================================
  // MAKE AND CANCEL
  // ============================================================================

  function showBusy(text) {
    elements.status.textContent = text;
    elements.status.hidden = false;
  }

  function showIdle() {
    elements.cancel.setAttribute(SPEC.ARIA_DISABLED, SPEC.TRUE);
  }

  async function confirmPrice(model) {
    if (!model.needsPriceCheck) return true;
    const confirm = window.safeConfirm;
    if (typeof confirm !== "function") return true;
    const price = maker().formatPrice(model.usdPerImage);
    return confirm(
      `${model.displayName} costs about ${price} for each image. Make this image?`,
      TEXT.CONFIRM_TITLE
    );
  }

  async function onMake() {
    const api = maker();
    if (!api || api.isBusy()) return;
    const model = selectedModel();

    // The price question comes first: declining it sends nothing.
    if (model && !(await confirmPrice(model))) return;

    const myRun = runId;
    const busy = window.BusyControl ? window.BusyControl.hold(elements.make) : null;
    elements.cancel.removeAttribute(SPEC.ARIA_DISABLED);
    showBusy(TEXT.MAKING);

    let outcome;
    try {
      outcome = await api.make({
        prompt: elements.prompt.value,
        styleId: checkedValue("image-maker-style"),
        shapeId: checkedValue("image-maker-shape"),
        modelId: elements.model.value,
        reference: reference ? reference.source : null,
      });
    } finally {
      showIdle();
      if (busy) busy.release();
    }

    // The tool was left while this ran: stay silent and leave focus alone.
    if (myRun !== runId) {
      elements.status.hidden = true;
      return;
    }

    if (outcome.outcome === api.OUTCOME.MADE) {
      elements.status.hidden = true;
      const items = outcome.cards.map((card) => addCard(card));
      say("notifySuccess", TEXT.IMAGE_READY);
      items[0].querySelector("h3").focus();
      return;
    }

    if (outcome.outcome === api.OUTCOME.CANCELLED) {
      showBusy(TEXT.CANCELLED);
      say("notifyInfo", TEXT.CANCELLED);
      elements.make.focus();
      return;
    }

    // Failed or refused. An error stays on screen until dismissed; focus stays on Make.
    elements.status.hidden = true;
    say("notifyError", outcome.error);
  }

  function onCancel() {
    const api = maker();
    if (!api || !api.isBusy()) return;
    api.cancel();
  }

  // ============================================================================
  // LISTENERS (bound once)
  // ============================================================================

  function bind() {
    if (bound) return;
    bound = true;

    elements.make.addEventListener("click", onMake);
    elements.cancel.addEventListener("click", onCancel);
    elements.model.addEventListener("change", refreshModelControls);
    elements.results.addEventListener("click", onResultsClick);
    elements.clearAll.addEventListener("click", onClearAll);
    // FI-8: an alt edit still waiting for its 500 ms is saved as the page goes.
    window.addEventListener("pagehide", flushAltSaves);

    elements.referenceFile.addEventListener("change", () => {
      takePictureFile(elements.referenceFile.files && elements.referenceFile.files[0]);
    });
    elements.referenceRemove.addEventListener("click", () => {
      clearReference();
      elements.referenceFile.focus();
    });

    elements.dropZone.addEventListener("dragover", (event) => event.preventDefault());
    elements.dropZone.addEventListener("drop", (event) => {
      event.preventDefault();
      const files = event.dataTransfer && event.dataTransfer.files;
      takePictureFile(files && files[0]);
    });
    elements.article.addEventListener("paste", (event) => {
      const files = event.clipboardData && event.clipboardData.files;
      if (!files || files.length === 0) return;
      takePictureFile(files[0]);
    });

    // A switch made on Set Up refills the model list and the cost line. Cards stay.
    // Silent: the person is not on this tool when it happens.
    window.addEventListener(PROVIDER_CHANGED_EVENT, () => {
      if (elements) refreshProvider();
    });
  }

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  function init() {
    if (!maker()) {
      logError("image-maker/image-maker.js did not load");
      return false;
    }
    elements = elements || lookUp();
    if (!elements) return false;
    bind();
    refreshProvider();
    updateCount();
    restoreCards();
    logInfo("ImageMakerUI ready");
    return true;
  }

  /** Abort a request in flight and keep it silent, so nothing outlives the tool. */
  function cleanup() {
    flushAltSaves(); // FI-8: an edit still waiting for its 500 ms is saved as the tool is left
    runId += 1;
    const api = maker();
    if (api) {
      api.cancel();
      api.cancelDescribe();
    }
  }

  window.ImageMakerUI = Object.freeze({ init, cleanup });
})();
