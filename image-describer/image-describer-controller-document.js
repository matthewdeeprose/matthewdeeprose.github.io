/**
 * ═══════════════════════════════════════════════════════════════
 * IMAGE DESCRIBER CONTROLLER — DOCUMENT SUB-MODULE (OA-2)
 * ═══════════════════════════════════════════════════════════════
 *
 * The document panel: open a Word or PowerPoint file, list its pictures as
 * cards, describe one at a time through the ordinary journey, keep the
 * result, write alt text by hand, or mark a picture decorative. Everything
 * is held in memory until it is saved (image-describer-controller-document-save.js).
 *
 * Mixed into window.ImageDescriberController via Object.assign.
 * Must load AFTER image-describer-controller.js (core) and
 * image-describer-description-parts.js.
 *
 * It edits none of the existing view functions. One class on the Image
 * Describer root (imgdesc-doc-mode) and one attribute (data-doc-view) let
 * CSS hide what the document views do not want, and the controller's own
 * onDescriptionReady slot (OA-1b) says when a description is ready.
 *
 * With no document loaded: no office-files/ script is fetched, the hook is
 * null, and every element this file owns is hidden.
 *
 * VERSION: 1.0.0
 * DATE: 6 December 2026
 * PHASE: OA-2
 * ═══════════════════════════════════════════════════════════════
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
      console.error(`[IDC-Document] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[IDC-Document] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[IDC-Document] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[IDC-Document] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  /** The three views (design section 1). */
  const VIEW = Object.freeze({ LIST: "LIST", PICTURE: "PICTURE", RESULT: "RESULT" });

  const ROOT_ID = "image-describe-app";
  const ROOT_CLASS = "imgdesc-doc-mode";
  const VIEW_ATTRIBUTE = "data-doc-view";
  const OUTPUT_MODE_CLASS = "imgdesc-output-mode";
  // OA-22s: the checks section's h2 inside the document panel. The panel's own default stays "Accessibility checks".
  const PART_ONE_HEADING = "Part 1: Fix the document";

  /** What the status line of a card can say (design section 2). */
  const STATUS = Object.freeze({
    NONE: "No alt text",
    HAS: "Has alt text",
    DESCRIBED: "Described",
    UNCHECKED: "Described, not checked yet",
    EDITED: "Edited",
    DECORATIVE: "Decorative",
  });

  /** IDUX-5: the state a card shows in its badge (data-status on the card), and the icon that goes with it. */
  const CARD_STATE = Object.freeze({ DONE: "done", TODO: "todo", DECORATIVE: "decorative" });
  const CARD_STATE_ICON = Object.freeze({ done: "check", todo: "warning", decorative: "eyeOff" });

  // OA-47: "describe" is a picture with no alt text; "check" has alt text nobody has checked or kept. With "done" they add up to "all".
  // OA-51: "one" is not a group. It shows the one card whose key is d.oneKey.
  const FILTER = Object.freeze({ ALL: "all", DESCRIBE: "describe", CHECK: "check", DONE: "done", ONE: "one" });
  const STEP = Object.freeze({ PREVIOUS: "previous", NEXT_TO_DO: "next-to-do" });
  /** OA-51: the widest rendition fetched for the one card shown. A narrower picture is never enlarged. */
  const ONE_PICTURE_MAX_WIDTH_PX = 640;
  const ONE_LINE = Object.freeze({
    PLACE: (number, total) => `Picture ${number} of ${total}.`,
    TO_DO: (todo) => `${todo} to do.`,
    LAST: "This is the last one to do.",
    ALL_DONE: (total) => `All ${total} are done.`,
    ONLY_DONE: "It is done.",
  });

  /**
   * OA-53: remarks on alt text that came with the file. The rule is image-describer-alt-remarks.js; the words are here, keyed by
   * its reasons and listed in its order. Nothing here changes alt text.
   */
  const REMARK_LINE = Object.freeze({
    "file-name": "This looks like a file name.",
    "office-name": "This is the name Office gave the picture.",
    program: "This was written by Office, not by a person.",
    search: "This came from an image search.",
    "cut-off": "This stops part way through.",
    short: "This is very short.",
  });
  const REMARK_ITEM = Object.freeze({
    "file-name": (n) => `${n} ${n === 1 ? "looks" : "look"} like a file name.`,
    "office-name": (n) => (n === 1 ? "1 is the name Office gave the picture." : `${n} are names Office gave the pictures.`),
    program: (n) => `${n} ${n === 1 ? "was" : "were"} written by Office, not by a person.`,
    search: (n) => `${n} came from an image search.`,
    "cut-off": (n) => `${n} ${n === 1 ? "stops" : "stop"} part way through.`,
    short: (n) => `${n} ${n === 1 ? "is" : "are"} very short.`,
  });
  const REMARK_WORDS = Object.freeze({
    HEAD_ALL: (n) => `${n} ${n === 1 ? "picture" : "pictures"} came with alt text.`,
    HEAD_LEFT: (n) => (n === 1 ? "1 picture that came with alt text is not checked yet." : `${n} pictures that came with alt text are not checked yet.`),
    CHECK: (n) => (n === 1 ? "Check that one." : `Check those ${n}.`),
    KEEP_OTHER: (n) => `Keep the other ${n}`,
    KEEP_ALL: (n) => (n === 1 ? "Keep this 1" : `Keep all ${n}`),
    DONE: (n) => `Kept the alt text on ${n} ${n === 1 ? "picture" : "pictures"}.`,
  });

  /** The files loaded the first time a document is chosen, in this order. */
  const OFFICE_LOAD_ORDER = Object.freeze([
    { src: "office-files/office-package.js", ready: () => !!(window.OfficeFiles && typeof window.OfficeFiles.open === "function") },
    { src: "office-files/office-pictures.js", ready: () => !!(window.OfficeFiles && typeof window.OfficeFiles.pictures === "function") },
    // OA-7c: what the file says about each picture. Optional: if it fails, the document still opens and the notes box stays empty.
    { src: "office-files/office-context.js", ready: () => !!(window.OfficeFiles && typeof window.OfficeFiles.pictureContext === "function"), optional: true },
    // OA-4d: save and reload. office-write.js before the appendix and the record, which both use it.
    { src: "office-files/office-write.js", ready: () => !!(window.OfficeFiles && typeof window.OfficeFiles.write === "function") },
    // OA-14: the accessibility checks and the empty-heading fix (which needs the checks). Optional: if either is missing the checks screen says so or omits the tick box, and the rest works.
    { src: "office-files/office-checks.js", ready: () => !!(window.OfficeFiles && typeof window.OfficeFiles.checks === "function"), optional: true },
    { src: "office-files/office-fixes.js", ready: () => !!(window.OfficeFiles && window.OfficeFiles.fixes), optional: true },
    // OA-48: the answers a person can give, the title first. After the fixes. Optional: without it the problem stays one to fix in Word or PowerPoint.
    { src: "office-files/office-answer-fixes.js", ready: () => !!(window.OfficeFiles && window.OfficeFiles.answerFixes), optional: true },
    // OA-11: MathML to a Word equation, before the Word appendix that uses it. Optional: if it fails, maths stays the text the model wrote.
    { src: "office-files/office-omml.js", ready: () => !!(window.OfficeFiles && window.OfficeFiles.omml), optional: true },
    { src: "office-files/office-appendix-docx.js", ready: () => !!(window.OfficeFiles && window.OfficeFiles.appendixDocx) },
    // OA-5c: the deck appendix, after the Word module it takes its reader from. Optional: if it fails, Word still opens and a deck save is refused.
    { src: "office-files/office-appendix-pptx.js", ready: () => !!(window.OfficeFiles && window.OfficeFiles.appendixPptx), optional: true },
    { src: "office-files/office-registry.js", ready: () => !!(window.OfficeFiles && window.OfficeFiles.registry) },
  ]);

  /** The line the existing analysis speaks after "Image loaded". Document mode silences it (ruling 32). */
  const ANALYSIS_COMPLETE_LINE = "Analysis complete. The image buttons are now available.";
  /** Characters per token used to fit the cloud text to a model's own context (OA-3b measured 3). */
  const CHARS_PER_TOKEN = 3;

  const DOCUMENT_EXTENSION = /\.(docx|pptx)$/i;
  const PPTX_EXTENSION = /\.pptx$/i;

  /** The picture types the existing journey accepts as they are; anything else goes through a canvas as PNG. */
  const PASS_THROUGH_MIMES = Object.freeze(["image/jpeg", "image/png", "image/webp"]);
  const EXTENSION_BY_MIME = Object.freeze({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" });
  const PNG_MIME = "image/png";
  const GIF_MIME = "image/gif";

  // OA-3b: context from the document.
  const CONTEXT_ROUTE = Object.freeze({ CLOUD: "cloud", LOCAL: "local", NONE: "none" });
  /** The six Image Describer context fields, in page order. */
  const CONTEXT_FIELD_IDS = Object.freeze([
    "imgdesc-subject",
    "imgdesc-topic",
    "imgdesc-objective",
    "imgdesc-module",
    "imgdesc-audience",
    "imgdesc-context",
  ]);
  /** Cloud input cut-off in characters (ruling 21; measured against the model's context in report.md). */
  const CONTEXT_CLOUD_CHARS = 60000;
  /** Local starting cut-off in characters; shortened to fit the model's own token count (ruling 21). */
  const CONTEXT_LOCAL_CHARS = 9000;
  const CONTEXT_MIN_CHARS = 1000;
  const CONTEXT_SHRINK = 0.85;
  const CONTEXT_FIT_ROUNDS = 12;
  const CONTEXT_REPLY_TOKENS = 512;
  /** OA-46: how writing the context may speak. The button speaks and shows its toast; Describe all's run does neither. */
  const CONTEXT_SPEECH = Object.freeze({ SPOKEN: "spoken", SILENT: "silent" });
  /** OA-46: how writing the context ended. */
  const CONTEXT_OUTCOME = Object.freeze({ WRITTEN: "written", NOTHING: "nothing", UNREADABLE: "unreadable", NO_MODEL: "no-model", FAILED: "failed", STOPPED: "stopped", GONE: "gone" });
  /** OA-46: the parts of the open package that hold its words, for the character count the price uses. */
  const TEXT_PARTS = Object.freeze({
    docx: /^word\/(document|footnotes|endnotes)\.xml$/,
    pptx: /^ppt\/(slides|notesSlides)\/[^/]+\.xml$/,
  });
  const TOKENS_PER_PRICE_UNIT = 1000000;
  const FOUNDRY_MODEL_PREFIX = /^azure-(openai|responses)\//;

  const THUMBNAIL_MAX_WIDTH_PX = 160;
  const THUMBNAIL_ROOT_MARGIN = "200px";
  const MODAL_CLOSE_FOCUS_DELAY_MS = 350;

  /** Words for a place (design section 2). */
  const PLACE_WORDS = Object.freeze({
    body: "Page body",
    header: "Header",
    footer: "Footer",
    footnote: "Footnote",
    endnote: "Endnote",
    design: "Slide design",
  });

  /** Words for the items counted but not listed as pictures (rulings 4 and 5). */
  const OTHER_WORDS = Object.freeze({
    chart: { one: "chart", many: "charts" },
    smartart: { one: "SmartArt graphic", many: "SmartArt graphics" },
    "drawn-shape": { one: "drawn shape", many: "drawn shapes" },
    fill: { one: "picture used as a shape fill", many: "pictures used as a shape fill" },
    legacy: { one: "older-style picture", many: "older-style pictures" },
    "slide-design": { one: "picture on a slide design", many: "pictures on a slide design" },
    "embedded-object": { one: "embedded object", many: "embedded objects" },
  });

  const WORDS = Object.freeze({
    NOT_SHOWN: "This kind of picture cannot be shown here",
    NOT_DESCRIBABLE: "This picture cannot be described here",
    GROUP: "Inside a group",
    ANIMATED: "Animated: only the first frame is described",
    CUT_OFF: "The description was cut off",
    NO_ALT_SECTION:
      "This model did not write a separate alt text. Write one here, or describe the picture again with a cloud model.",
    CLOSE_CONFIRM: "Close this document? Your changes have not been saved to a file.",
    READ_FAILED: "This picture could not be read from the file.",
    OPEN_FAILED: "This file could not be opened. Choose a Word (.docx) or PowerPoint (.pptx) file and try again.",
    NOT_A_DOCUMENT: "Choose a Word (.docx) or PowerPoint (.pptx) file.",
    LOAD_FAILED: "The document tools could not be loaded. Nothing has changed.",
    EMPTY_ALT: "Write some alt text, or mark the picture decorative.",
    CONTEXT_WRITING: "Writing the context from the document.",
    CONTEXT_BUSY_LINE: "Reading the document and writing the context…",
    CONTEXT_DONE: "Context written from the document. Check it before you describe a picture.",
    CONTEXT_UNDONE: "The context is back as it was.",
    CONTEXT_NOTHING: "No context could be found in this document. The fields have not changed.",
    CONTEXT_FAILED: "The context could not be written from this document. The fields have not changed.",
    CONTEXT_READ_FAILED: "The text of this document could not be read. The fields have not changed.",
    CONTEXT_NO_MODEL: "No model is ready. Set up a cloud key, or download a local text model, then try again.",
    CONTEXT_LOCAL_PICTURE: "The context only helps the cloud description route. Local picture models do not use it.",
    CHANGED_IN_WORD: "Changed in Word since you last saved here",
    CHANGED_IN_POWERPOINT: "Changed in PowerPoint since you last saved here",
  });

  // OA-7c: "What the file says about this picture" (docs/office-files/office-picture-job-design.md § 5 and § 7).
  const NOTES_ID = Object.freeze({
    PANEL: "imgdesc-doc-notes",
    BOX: "imgdesc-doc-notes-text",
    LINE: "imgdesc-doc-notes-line",
    RESET: "imgdesc-doc-notes-reset",
  });
  const NOTES_WORDS = Object.freeze({
    NOTHING: "Nothing from the document is sent with this picture.",
    LOCAL: "Local picture models do not use these notes. Nothing is sent.",
    PUT_BACK: "The notes are back as the file has them.",
    NOT_SENT: "These notes are for you to read. They are not sent with the picture.",
  });
  // Ruling 47 (11 December 2026), on OA-7e4 and OA-7e5: readers preferred descriptions written without the notes. false = the notes are never sent.
  const NOTES_SENT_TO_MODEL = false;
  const NUMBER_LOCALE = "en-GB";

  // OA-7d (docs/office-files/office-picture-job-design.md § 4): "This may be decorative" and "Use picture N's description".
  // The thresholds are ASSUMED from one built file each. The tool never marks a picture decorative and never copies a description
  // by itself: the line is plain text on the card and the copy is a button the person presses.
  const HINT_RULE = Object.freeze({
    USES: 3, // the same picture used this many times or more
    CORNER_SLIDES: 2, // on this many slides or more, in the same corner...
    CORNER_MAX_AREA: 0.02, // ...each under this share of the slide
    BAND_RATIO: 8, // at least this many times wider than tall, or this many times taller than wide
  });
  const HINT_PREFIX = "This may be decorative: ";
  const HINT_BY = Object.freeze({
    HEADER_FOOTER: (kind) => `${HINT_PREFIX}it is in the ${kind}.`,
    USES: (count) => `${HINT_PREFIX}the same picture is used ${count} times.`,
    CORNER: (slides) => `${HINT_PREFIX}it sits in the same corner of ${slides} slides.`,
    BAND: `${HINT_PREFIX}it is a thin band.`,
  });
  const HEADER_FOOTER_KINDS = Object.freeze(["header", "footer"]);
  const COPY_ACT = "copy";
  const COPY_LABEL = (number) => `Use picture ${number}'s description`;
  const COPY_DONE = (from, to, done, total) => `Description copied from picture ${from} to picture ${to}. ${done} of ${total} done.`;
  const COPY_REPLACE_CONFIRM = (number) => `Replace the alt text you edited for picture ${number}?`;
  const COPY_SOURCES = Object.freeze(["ai", "hand"]);

  /** Words shown for each refusal (design section 9). */
  const REFUSAL_WORDS = Object.freeze({
    LEGACY_FILE:
      "This file cannot be opened here. It is an older Word or PowerPoint file, or it has a password. Open it in Word or PowerPoint, remove any password, save it as .docx or .pptx, and try again.",
    NOT_A_ZIP: "This is not a Word (.docx) or PowerPoint (.pptx) file.",
    NOT_OFFICE: "This is not a Word (.docx) or PowerPoint (.pptx) file.",
    TOO_LARGE: "This file is too large to open here. The limit is 100 MB.",
    DAMAGED_ZIP:
      "This file is damaged and cannot be opened here. Open it in Word or PowerPoint, save a new copy, and try again.",
    NOT_WELL_FORMED:
      "This file is damaged and cannot be opened here. Open it in Word or PowerPoint, save a new copy, and try again.",
    UNSAFE_XML:
      "This file is damaged and cannot be opened here. Open it in Word or PowerPoint, save a new copy, and try again.",
  });
  const UNSUPPORTED_WORDS = Object.freeze({
    spreadsheet: "Excel files are not supported. Choose a Word (.docx) or PowerPoint (.pptx) file.",
    macro: "Files with macros and templates are not supported. Save a copy as .docx or .pptx and try again.",
    template: "Files with macros and templates are not supported. Save a copy as .docx or .pptx and try again.",
    strict:
      "This file is saved as Strict Open XML, which is not supported. In Word or PowerPoint choose Save As and pick the ordinary .docx or .pptx type.",
  });

  // ============================================================================
  // SMALL HELPERS
  // ============================================================================

  const byId = (id) => document.getElementById(id);

  function notify(kind, message, options) {
    const fn = window[kind];
    if (typeof fn === "function") return fn(message, options);
    logWarn(`${kind} is not available; message not shown:`, message);
    return undefined;
  }

  function setBusy(button, busy) {
    if (!button) return;
    if (busy) button.setAttribute("aria-busy", "true");
    else button.removeAttribute("aria-busy");
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = src;
      el.onload = () => resolve();
      el.onerror = () => reject(new Error(`${src} did not load`));
      document.head.appendChild(el);
    });
  }

  let officeLoading = null;

  /** Loads, in order, whichever of the two Office files are not already present. Rejects if either fails. */
  function loadOfficeFiles() {
    if (officeLoading) return officeLoading;
    officeLoading = (async () => {
      for (const file of OFFICE_LOAD_ORDER) {
        if (file.ready()) continue;
        try {
          await loadScript(file.src);
          if (!file.ready()) throw new Error(`${file.src} loaded but did not publish what was expected`);
        } catch (e) {
          if (!file.optional) throw e;
          logWarn("An optional Office file is missing; carrying on without it:", e && e.message);
        }
      }
    })();
    officeLoading.catch(() => {
      officeLoading = null;
    });
    return officeLoading;
  }

  function refusalWords(error) {
    const code = error && error.code;
    if (code === "UNSUPPORTED_KIND") return UNSUPPORTED_WORDS[error.reason] || REFUSAL_WORDS.NOT_OFFICE;
    return REFUSAL_WORDS[code] || WORDS.OPEN_FAILED;
  }

  function placeWords(place) {
    if (!place) return "";
    if (place.kind === "slide") return `Slide ${place.slideNumber}${place.hidden ? " (hidden slide)" : ""}`;
    return PLACE_WORDS[place.kind] || "";
  }

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === false || v === null || v === undefined) continue;
        if (k === "class") node.className = v;
        else node.setAttribute(k, v === true ? "" : String(v));
      }
    }
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** After a full stop, hyphen, underscore or slash a line may break (a <wbr> adds no text), so a long file name wraps between its parts. */
  function setBreakableText(node, text) {
    node.textContent = "";
    String(text)
      .split(/(?<=[.\-_/])/)
      .forEach((part, i) => {
        if (i > 0) node.appendChild(document.createElement("wbr"));
        node.appendChild(document.createTextNode(part));
      });
  }

  /** Which quarter of the slide a picture's centre is in. position is the reader's share of the slide (x, y, w, h). */
  function slideQuarter(position) {
    const horizontal = position.x + position.w / 2 < 0.5 ? "left" : "right";
    const vertical = position.y + position.h / 2 < 0.5 ? "top" : "bottom";
    return `${horizontal}-${vertical}`;
  }

  /**
   * The one "This may be decorative" line for a picture, or "". Worked out from what the reader returns about the file (no model).
   * The first rule that holds wins, in the order of the design's table. Smallness alone is never a reason.
   * @param {object} entry   one entry of OfficeFiles.pictureContext
   * @param {Map<number, object>} byNumber  every entry of that read, by picture number
   */
  function decorativeHintFor(entry, byNumber) {
    if (HEADER_FOOTER_KINDS.includes(entry.place.kind)) return HINT_BY.HEADER_FOOTER(entry.place.kind);

    const sameNumbers = [...entry.sameStoredFileAs, ...entry.sameContentAs];
    const group = [entry, ...sameNumbers.map((n) => byNumber.get(n)).filter(Boolean)];
    if (group.length >= HINT_RULE.USES) return HINT_BY.USES(group.length);

    const small = (e) => e.place.kind === "slide" && e.position && e.size.areaShare !== null && e.size.areaShare < HINT_RULE.CORNER_MAX_AREA;
    if (small(entry)) {
      const corner = slideQuarter(entry.position);
      const slides = new Set(group.filter((e) => small(e) && slideQuarter(e.position) === corner).map((e) => e.place.slideNumber));
      if (slides.size >= HINT_RULE.CORNER_SLIDES) return HINT_BY.CORNER(slides.size);
    }

    const ratio = entry.size.widthOverHeight;
    if (ratio !== null && (ratio >= HINT_RULE.BAND_RATIO || ratio <= 1 / HINT_RULE.BAND_RATIO)) return HINT_BY.BAND;
    return "";
  }

  /** A button whose accessible name carries the picture number, so a list of buttons is not a list of identical names. */
  function actionButton(act, label, number, extra) {
    const b = el("button", { type: "button", "data-act": act, ...(extra || {}) });
    b.appendChild(document.createTextNode(label));
    b.appendChild(el("span", { class: "visually-hidden" }, `, picture ${number}`));
    return b;
  }

  // ============================================================================
  // METHODS MIXED INTO THE CONTROLLER
  // ============================================================================

  const methods = {
    _doc: null,
    _docEntryEnabled: false,
    _docBound: false,

    // ------------------------------------------------------------------------
    // Switching the entry on, and binding
    // ------------------------------------------------------------------------

    /**
     * Shows the "Choose a Word or PowerPoint file" entry. It is off on a
     * plain page load, so the tool looks and behaves as it did before this
     * parcel until the feature is switched on (OA-4d decides when).
     */
    enableDocumentEntry() {
      this._docEntryEnabled = true;
      this._docBind();
      this._docSyncEntry();
      return true;
    },

    /**
     * IDUX-7: the entry belongs to the empty start screen. It shows only while the entry is switched on, no
     * document is open and no picture is loaded; once a picture is chosen (configure or result view) it is hidden,
     * and it returns when the tool is empty again. Called wherever the picture is set or cleared.
     */
    _docSyncEntry() {
      const entry = byId("imgdesc-doc-entry");
      if (!entry) return;
      entry.hidden = !(this._docEntryEnabled && !this._doc && !this.currentFile);
    },

    _docBind() {
      if (this._docBound) return;
      this._docBound = true;

      const choose = byId("imgdesc-doc-choose");
      const input = byId("imgdesc-doc-file-input");
      if (choose && input) choose.addEventListener("click", () => input.click());
      if (input) {
        input.addEventListener("change", () => {
          const file = input.files && input.files[0];
          input.value = "";
          if (!file) return;
          // openDocument turns away anything that is not a Word or PowerPoint file, with one error toast.
          this.openDocument(file);
        });
      }

      // A document dropped on the picture drop zone goes the document way; an image goes on as before.
      const drop = byId("imgdesc-upload-area");
      if (drop) {
        drop.addEventListener(
          "drop",
          (e) => {
            const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
            if (!this._docEntryEnabled || !file || !DOCUMENT_EXTENSION.test(file.name)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            drop.classList.remove("imgdesc-drag-over");
            this.openDocument(file);
          },
          true,
        );
      }

      const back = byId("imgdesc-doc-back");
      if (back) back.addEventListener("click", () => this.backToPictureList());
      const discard = byId("imgdesc-doc-discard");
      if (discard) discard.addEventListener("click", () => this.backToPictureList());
      const close = byId("imgdesc-doc-close");
      if (close) close.addEventListener("click", () => this.closeDocument());
      const save = byId("imgdesc-doc-save");
      if (save) save.addEventListener("click", () => this.saveDocumentFile());
      const use = byId("imgdesc-doc-use");
      if (use) use.addEventListener("click", () => this.useForThisPicture());
      const writeContext = byId("imgdesc-doc-context-write");
      if (writeContext) writeContext.addEventListener("click", () => this.writeContextFromDocument());
      const undoContext = byId("imgdesc-doc-context-undo");
      if (undoContext) undoContext.addEventListener("click", () => this.undoContextFromDocument());
      const notesBox = byId(NOTES_ID.BOX);
      if (notesBox) notesBox.addEventListener("input", () => this._docNotesEdited());
      const notesReset = byId(NOTES_ID.RESET);
      if (notesReset) notesReset.addEventListener("click", () => this.putBackDocumentNotes());

      const filter = byId("imgdesc-doc-filter");
      if (filter) {
        filter.addEventListener("click", (e) => {
          const button = e.target.closest("button[data-doc-filter]");
          if (button) this._docSetFilter(button.getAttribute("data-doc-filter"));
        });
      }

      const keepRest = byId("imgdesc-alt-remarks-keep");
      if (keepRest) keepRest.addEventListener("click", () => this._docKeepUnremarked());

      const previous = byId("imgdesc-doc-prev");
      if (previous) previous.addEventListener("click", () => this._docStep(STEP.PREVIOUS));
      const nextToDo = byId("imgdesc-doc-next");
      if (nextToDo) nextToDo.addEventListener("click", () => this._docStep(STEP.NEXT_TO_DO));

      const cards = byId("imgdesc-doc-cards");
      if (cards) {
        cards.addEventListener("click", (e) => this._docCardClick(e));
        cards.addEventListener("keydown", (e) => {
          if (e.key !== "Escape") return;
          const editor = e.target.closest("[data-role='editor']");
          if (!editor) return;
          e.preventDefault();
          this._docCloseEditor(editor.closest("li").getAttribute("data-key"), { save: false });
        });
      }

      // Hide "Use for this picture" the moment another run starts; the hook shows it again when that run is ready.
      for (const id of ["imgdesc-generate", "imgdesc-generate-local", "imgdesc-regenerate", "imgdesc-redescribe"]) {
        const b = byId(id);
        if (b) b.addEventListener("click", () => this._docHideUse());
      }
    },

    // ------------------------------------------------------------------------
    // Opening
    // ------------------------------------------------------------------------

    /** Opens a Word or PowerPoint file and shows its picture list. Refusals are one error toast; nothing else changes. */
    async openDocument(file) {
      if (this._doc || !file) return false;
      if (!DOCUMENT_EXTENSION.test(file.name || "")) {
        notify("notifyError", WORDS.NOT_A_DOCUMENT);
        return false;
      }

      const choose = byId("imgdesc-doc-choose");
      const chooseText = byId("imgdesc-doc-choose-text");
      const previousText = chooseText ? chooseText.textContent : "";
      setBusy(choose, true);
      if (chooseText) chooseText.textContent = "Opening the file…";

      try {
        try {
          await loadOfficeFiles();
        } catch (e) {
          logError("Office files did not load:", e);
          notify("notifyError", WORDS.LOAD_FAILED);
          return false;
        }

        let pkg;
        let listing;
        let record = null;
        try {
          const bytes = await file.arrayBuffer();
          pkg = await window.OfficeFiles.open(bytes);
          listing = await window.OfficeFiles.pictures(pkg);
        } catch (e) {
          logWarn("The file was refused:", e && e.code, e && e.message);
          notify("notifyError", refusalWords(e));
          return false;
        }
        // The earlier work, if this tool saved any. A record that cannot be read never stops the file opening.
        try {
          record = await window.OfficeFiles.registry.read(pkg);
        } catch (e) {
          logWarn("The earlier work could not be read:", e && e.message);
          record = { data: null, reason: "unreadable" };
        }

        // OA-52: worked out once, here, so that the save need not wait for it.
        const copyId = typeof this._docCopyFingerprint === "function" ? await this._docCopyFingerprint(file) : null;

        this._docStart(file, pkg, listing, record, copyId);
        return true;
      } finally {
        setBusy(choose, false);
        if (chooseText) chooseText.textContent = previousText;
      }
    },

    _docStart(file, pkg, listing, record, copyId) {
      const entries = new Map();
      const byKey = new Map();
      listing.pictures.forEach((pic, i) => {
        pic.number = i + 1;
        byKey.set(pic.key, pic);
        entries.set(pic.key, {
          decorative: !!pic.decorative,
          kept: false,
          source: null,
          alt: "",
          title: "",
          longDescription: "",
          textInImage: "",
          model: "",
          cutOff: false,
          incomplete: false,
          // OA-4d: what the file said when it was first opened here, and whether Word changed it since the last save.
          originalDescr: pic.alt || "",
          changedInWord: false,
        });
      });
      const kind = PPTX_EXTENSION.test(file.name) ? "pptx" : "docx";
      const reload = this._docRestore(entries, listing.pictures, record, kind);
      // OA-52: only a file with no record of its own can be the one a copy was saved from. Read once, so a save now adds no line.
      const copyOn = !reload.found && !reload.unreadable && typeof this._docCopyFind === "function" ? this._docCopyFind(copyId) : null;

      this._doc = {
        copyId,
        copyOn,
        fileName: file.name,
        file,
        contextBusy: false,
        contextUndo: null,
        contextRoute: null,
        kind,
        pkg,
        pictures: listing.pictures,
        others: listing.others,
        counts: listing.counts,
        entries,
        byKey,
        view: VIEW.LIST,
        filter: FILTER.ALL,
        // OA-51: the card "One at a time" shows, kept while the document is open; and the bigger picture held for it.
        oneKey: null,
        large: null,
        currentKey: null,
        pendingDetail: null,
        useShown: false,
        unsaved: false,
        saving: false,
        // OA-4d: the record read from the file (carried forward on the next save), what reload found, and the keys ever queued for writing.
        record: reload.found ? record.data : null,
        reload,
        queuedKeys: new Set(),
        // OA-7c: the listing (passed to pictureContext), what the file says (read once, on the first picture opened), each picture's
        // block, and the person's edits. Edits last while the document is open and are never written to the reload record.
        listing,
        notesContext: null,
        notesBlocks: new Map(),
        notesEdits: new Map(),
        // OA-7d: the decorative hint for each key and, for a picture stored twice under two names, the number of its first twin.
        hints: new Map(),
        contentSame: new Map(),
        thumbs: new Map(),
        thumbObserver: null,
        layoutObserver: null,
        unloadHandler: null,
      };

      this.onDescriptionReady = (detail) => this._docOnReady(detail);

      const d = this._doc;
      d.unloadHandler = (e) => {
        if (!d.unsaved) return undefined;
        e.preventDefault();
        e.returnValue = "";
        return "";
      };
      window.addEventListener("beforeunload", d.unloadHandler);

      const layout = document.querySelector(".imgdesc-layout");
      if (layout) {
        d.layoutObserver = new MutationObserver(() => this._docSyncWithLayout());
        d.layoutObserver.observe(layout, { attributes: true, attributeFilter: ["class"] });
      }

      const entry = byId("imgdesc-doc-entry");
      if (entry) entry.hidden = true;

      if (reload.found) this._docRestoreContext(record.data);
      // OA-25b: every open resets the choice of where a deck's long descriptions go, from this file's record alone.
      if (typeof this._docResetPlace === "function") this._docResetPlace(reload.found ? record.data : null);
      this._docRenderAll();
      this._docRenderGone();
      this._docShowReload();
      this.showDocumentView(VIEW.LIST);
      // OA-7d: the hints and the content matches need the reader, so they arrive after the list is shown. Nothing is announced.
      this._docLoadHints();
      // OA-14: the accessibility checks arrive the same way. Nothing is announced.
      this._docShowChecks();

      const heading = byId("imgdesc-doc-bar-heading");
      if (heading) heading.focus();
      // One line, and the restored line replaces the usual one rather than adding to it. OA-52: a saved copy's sentence ends it.
      const copySentence = typeof this._docCopySentence === "function" ? this._docCopySentence() : "";
      this.announceStatus(copySentence ? `${this._docOpenedLine()} ${copySentence}` : this._docOpenedLine());
      logInfo("Document opened:", d.fileName, listing.counts);
    },

    _docOpenedLine() {
      const d = this._doc;
      const total = d.pictures.length;
      if (!total) return `${d.fileName} opened. It has no pictures to describe.`;
      if (d.reload && d.reload.found) {
        const c = this._docCounts();
        // OA-48: the bar's own words, with a part that is 0 left out.
        const counts = [c.done ? `${c.done} done` : "", c.describe ? `${c.describe} to describe` : "", c.check ? `${c.check} to check` : ""].filter(Boolean).join(", ");
        return `${d.fileName} opened. ${total} ${total === 1 ? "picture" : "pictures"}. Your earlier work was restored: ${counts}.`;
      }
      const withAlt = d.pictures.filter((p) => p.alt !== "").length;
      const decorative = d.pictures.filter((p) => p.alt === "" && p.decorative).length;
      const none = total - withAlt - decorative;
      const noun = total === 1 ? "picture" : "pictures";
      const parts = [`${withAlt} ${withAlt === 1 ? "has" : "have"} alt text`, `${none} ${none === 1 ? "has" : "have"} none`];
      if (decorative) parts.push(`${decorative} marked decorative`);
      return `${d.fileName} opened. ${total} ${noun}: ${parts.join(", ")}.`;
    },

    // ------------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------------

    /** Shows one of the three views. Says nothing and moves no focus: the caller decides where focus goes. */
    showDocumentView(view) {
      const d = this._doc;
      if (!d || !VIEW[view]) return false;
      d.view = view;

      const root = byId(ROOT_ID);
      if (root) {
        root.classList.add(ROOT_CLASS);
        root.setAttribute(VIEW_ATTRIBUTE, view);
      }

      const isList = view === VIEW.LIST;
      const bar = byId("imgdesc-doc-bar");
      if (bar) bar.hidden = false;
      const list = byId("imgdesc-doc-list");
      if (list) list.hidden = !isList;
      // OA-22s: Part 3 (Save) is in the page while a document is open; image-describer.css gives it a box in the list view only.
      const part3 = byId("imgdesc-doc-part3");
      if (part3) part3.hidden = false;
      const back = byId("imgdesc-doc-back");
      if (back) back.hidden = isList;

      const heading = byId("imgdesc-doc-bar-heading");
      if (heading && heading.textContent !== d.fileName) setBreakableText(heading, d.fileName);

      const summary = byId("imgdesc-doc-bar-summary");
      if (summary) {
        summary.hidden = !isList;
        this._docWriteSummary(summary);
      }

      const pictureHeading = byId("imgdesc-doc-bar-picture");
      if (pictureHeading) {
        const pic = d.currentKey ? d.byKey.get(d.currentKey) : null;
        pictureHeading.hidden = isList || !pic;
        pictureHeading.textContent = pic ? `Picture ${pic.number} of ${d.pictures.length}. ${placeWords(pic.place)}` : "";
      }

      // OA-7c: the notes panel shows only on the picture view, for the picture open there.
      const notesPanel = byId(NOTES_ID.PANEL);
      if (notesPanel) notesPanel.hidden = view !== VIEW.PICTURE || !d.currentKey;

      const actions = byId("imgdesc-doc-result-actions");
      if (actions) actions.hidden = view !== VIEW.RESULT;
      const use = byId("imgdesc-doc-use");
      if (use) use.hidden = !d.useShown;
      this._docRefreshSave();
      this._docContextRefresh();
      return true;
    },

    /** Called when the layout class changes: the existing journey moving between the options and the result. */
    _docSyncWithLayout() {
      const d = this._doc;
      if (!d || !d.currentKey) return;
      const layout = document.querySelector(".imgdesc-layout");
      const inOutput = !!layout && layout.classList.contains(OUTPUT_MODE_CLASS);
      if (inOutput && d.view === VIEW.PICTURE) this.showDocumentView(VIEW.RESULT);
      else if (!inOutput && d.view === VIEW.RESULT) {
        d.useShown = false;
        this.showDocumentView(VIEW.PICTURE);
      }
    },

    // ------------------------------------------------------------------------
    // State read-outs
    // ------------------------------------------------------------------------

    _docStatusOf(pic, e) {
      if (e.decorative) return STATUS.DECORATIVE;
      if (e.source === "hand") return STATUS.EDITED;
      // OA-22u: a missing `checked` field means checked, so every older entry reads as it always did.
      if (e.source === "ai" && e.checked === false) return STATUS.UNCHECKED;
      if (e.source === "ai") return STATUS.DESCRIBED;
      return pic.alt ? STATUS.HAS : STATUS.NONE;
    },

    _docIsDone(pic, e) {
      const status = this._docStatusOf(pic, e);
      if (status === STATUS.HAS) return e.kept;
      // OA-22u: a description nobody has opened yet is still to do.
      if (status === STATUS.UNCHECKED) return false;
      return status !== STATUS.NONE;
    },

    /** OA-22u: marks an unchecked description as checked. Does nothing for any other entry. */
    _docMarkChecked(e) {
      if (e && e.checked === false) e.checked = true;
    },

    /** OA-47: the one group a picture belongs to besides "All". */
    _docCardGroup(pic, e) {
      if (this._docIsDone(pic, e)) return FILTER.DONE;
      return this._docStatusOf(pic, e) === STATUS.NONE ? FILTER.DESCRIBE : FILTER.CHECK;
    },

    _docCounts() {
      const d = this._doc;
      const total = d.pictures.length;
      const groups = d.pictures.map((p) => this._docCardGroup(p, d.entries.get(p.key)));
      const count = (group) => groups.filter((g) => g === group).length;
      const done = count(FILTER.DONE);
      return { total, done, todo: total - done, describe: count(FILTER.DESCRIBE), check: count(FILTER.CHECK) };
    },

    /** OA-47: the number each filter button shows, as part of its visible words. Not a live region. */
    _docWriteFilterCounts() {
      const c = this._docCounts();
      const numbers = { [FILTER.ALL]: c.total, [FILTER.DESCRIBE]: c.describe, [FILTER.CHECK]: c.check, [FILTER.DONE]: c.done };
      document.querySelectorAll("#imgdesc-doc-filter button").forEach((b) => {
        const node = b.querySelector("[data-count]");
        const text = String(numbers[b.getAttribute("data-doc-filter")]);
        if (node && node.textContent !== text) node.textContent = text;
      });
      // OA-53: the block above the cards counts the same entries, so it is written wherever these numbers are.
      this._docWriteAltRemarks();
    },

    /** OA-53: why this picture's own alt text asks for a look, or null. Only while it is the file's and not yet kept. */
    _docRemarkReason(pic, e) {
      const rule = window.ImageDescriberAltRemarks;
      if (!rule || e.kept || this._docStatusOf(pic, e) !== STATUS.HAS) return null;
      return rule.reasonFor(pic.alt);
    },

    /**
     * OA-53: the one place every number in the block comes from. "open" came with alt text and is not dealt with; "flagged" are
     * those with a remark; "keepable" are the rest. Without the rule nothing is offered, so nothing is ever kept unjudged.
     */
    _docAltRemarkTally() {
      const d = this._doc;
      const tally = { open: [], flagged: [], keepable: [], had: 0 };
      if (!d || !window.ImageDescriberAltRemarks) return tally;
      for (const pic of d.pictures) {
        const e = d.entries.get(pic.key);
        if (pic.alt && !pic.decorative) tally.had += 1;
        if (e.kept || this._docStatusOf(pic, e) !== STATUS.HAS) continue;
        const reason = this._docRemarkReason(pic, e);
        tally.open.push(pic);
        if (reason) tally.flagged.push({ pic, reason });
        else tally.keepable.push(pic);
      }
      return tally;
    },

    /** OA-53: writes the block, or empties and hides it when there is nothing left it could keep. Not a live region. */
    _docWriteAltRemarks() {
      const block = byId("imgdesc-alt-remarks");
      const head = byId("imgdesc-alt-remarks-head");
      const list = byId("imgdesc-alt-remarks-list");
      const check = byId("imgdesc-alt-remarks-check");
      const button = byId("imgdesc-alt-remarks-keep");
      const label = button && button.querySelector("[data-role='label']");
      if (!block || !head || !list || !check || !label) return;

      const tally = this._docAltRemarkTally();
      const shown = tally.keepable.length > 0;
      block.hidden = !shown;
      list.textContent = "";
      const flagged = shown ? tally.flagged.length : 0;
      if (flagged) {
        for (const [reason, words] of Object.entries(REMARK_ITEM)) {
          const n = tally.flagged.filter((f) => f.reason === reason).length;
          if (n) list.appendChild(el("li", null, words(n)));
        }
      }
      list.hidden = !flagged;
      check.hidden = !flagged;
      const write = (node, text) => {
        if (node.textContent !== text) node.textContent = text;
      };
      const total = tally.open.length;
      write(head, !shown ? "" : total === tally.had ? REMARK_WORDS.HEAD_ALL(total) : REMARK_WORDS.HEAD_LEFT(total));
      write(check, flagged ? REMARK_WORDS.CHECK(flagged) : "");
      write(label, !shown ? "" : flagged ? REMARK_WORDS.KEEP_OTHER(tally.keepable.length) : REMARK_WORDS.KEEP_ALL(tally.keepable.length));
    },

    /**
     * OA-53: keeps every picture with no remark, each as "Keep this alt text" does, with one refresh at the end. The button is
     * about to hide, so focus moves first: to the first flagged card's heading if it shows, else to the pressed "Show" button.
     * Speech (AGENTS.md § Announcements, question 1): the toast is the one voice.
     */
    _docKeepUnremarked() {
      const d = this._doc;
      if (!d) return false;
      const { keepable, flagged } = this._docAltRemarkTally();
      if (!keepable.length) return false;

      const first = flagged.length ? this._docCardFor(flagged[0].pic.key) : null;
      const heading = first && !first.hidden ? first.querySelector("[data-role='heading']") : null;
      const target = heading || document.querySelector(`#imgdesc-doc-filter [data-doc-filter='${d.filter}']`);
      if (target) target.focus();

      for (const pic of keepable) d.entries.get(pic.key).kept = true;
      d.unsaved = true;
      this._docRefillCards();
      const summary = byId("imgdesc-doc-bar-summary");
      if (summary) this._docWriteSummary(summary);
      this._docApplyFilter(null);
      this._docRefreshSave();
      // Cards above it may have gone, which moves the focused one.
      if (heading) heading.scrollIntoView({ block: "nearest" });

      notify("notifySuccess", REMARK_WORDS.DONE(keepable.length));
      return true;
    },

    /**
     * OA-22w: Part 2's state in the bar, as [first sentence, rest]. "2 of 5 done." then, OA-47, "2 to describe, 1 to check.",
     * with a 0 part left out; all done keeps only the first. A file with no pictures keeps the words it had before.
     */
    _docSummaryParts() {
      const c = this._docCounts();
      const cut = this._doc.counts && this._doc.counts.cut ? `Only the first ${c.total} are listed` : "";
      if (!c.total) return ["", `0 pictures: 0 done, 0 to do${cut ? `. ${cut}` : ""}`];
      const left = [c.describe ? `${c.describe} to describe` : "", c.check ? `${c.check} to check` : ""].filter(Boolean).join(", ");
      const rest = [left ? `${left}.` : "", cut].filter(Boolean).join(" ");
      return [`${c.done} of ${c.total} done.`, rest];
    },

    _docWriteSummary(node) {
      const [first, rest] = this._docSummaryParts();
      this._docWriteState(node, first, rest);
    },

    /** A plain snapshot for the tests and the listen sheet. */
    getDocumentState() {
      const d = this._doc;
      if (!d) return null;
      return {
        fileName: d.fileName,
        view: d.view,
        filter: d.filter,
        currentKey: d.currentKey,
        unsaved: d.unsaved,
        useShown: d.useShown,
        saving: d.saving,
        reload: { ...d.reload, gone: d.reload.gone.length },
        counts: this._docCounts(),
        pictures: d.pictures.map((p) => {
          const e = d.entries.get(p.key);
          return { key: p.key, number: p.number, status: this._docStatusOf(p, e), done: this._docIsDone(p, e), entry: { ...e } };
        }),
      };
    },

    // ------------------------------------------------------------------------
    // Rendering the list
    // ------------------------------------------------------------------------

    _docRenderAll() {
      const d = this._doc;
      const cards = byId("imgdesc-doc-cards");
      if (!cards) return;
      this._docDisconnectThumbs();
      cards.textContent = "";
      d.pictures.forEach((pic) => cards.appendChild(this._docBuildCard(pic)));
      this._docRenderOthers();
      this._docApplyFilter(null);
      this._docObserveThumbs();
    },

    _docBuildCard(pic) {
      const d = this._doc;
      const n = pic.number;
      const li = el("li", { class: "imgdesc-doc-card", "data-key": pic.key });

      const thumb = el("div", { class: "imgdesc-doc-thumb" });
      if (pic.previewable) thumb.appendChild(el("img", { alt: "", "data-role": "thumb" }));
      li.appendChild(thumb);

      const body = el("div", { class: "imgdesc-doc-body" });
      body.appendChild(el("h3", { tabindex: "-1", "data-role": "heading" }, `Picture ${n}. ${placeWords(pic.place)}`));

      const facts = el("dl", { class: "imgdesc-doc-facts" });
      const addFact = (role, label) => {
        const row = el("div", { "data-fact": role });
        row.appendChild(el("dt", null, label));
        row.appendChild(el("dd", { "data-role": role }));
        facts.appendChild(row);
      };
      addFact("status", "Status");
      addFact("infile", "In the file");
      addFact("newalt", "New alt text");
      addFact("long", "Long description");
      // OA-53: a second value under "In the file", read straight after the alt text.
      const remark = el("dd", { class: "imgdesc-doc-remark", "data-role": "remark", hidden: true });
      remark.appendChild(el("span", { "aria-hidden": "true", "data-icon": "infoCircle" }));
      remark.appendChild(el("span", { "data-role": "remark-text" }));
      facts.querySelector("[data-fact='infile']").appendChild(remark);
      if (window.IconLibrary && window.IconLibrary.populateIcons) window.IconLibrary.populateIcons(remark);
      body.appendChild(facts);

      body.appendChild(el("ul", { class: "imgdesc-doc-notes", "data-role": "notes" }));

      const actions = el("div", { class: "imgdesc-doc-actions", "data-role": "actions" });
      // OA-50: first in the row, and shown by _docFillCard only on a description nobody has checked yet.
      const approve = actionButton("approve", "Approve", n, { hidden: true });
      approve.prepend(el("span", { "aria-hidden": "true", "data-icon": "check" }));
      actions.appendChild(approve);
      if (pic.canDescribe) actions.appendChild(actionButton("describe", "Describe this picture", n));
      actions.appendChild(actionButton("edit", "Edit alt text", n, { "aria-expanded": "false" }));
      actions.appendChild(actionButton("decorative", "Decorative", n, { "aria-pressed": "false" }));
      // OA-7d: shown by _docFillCard only when the picture this one repeats has a description.
      actions.appendChild(actionButton(COPY_ACT, COPY_LABEL(n), n, { hidden: true }));
      actions.appendChild(actionButton("keep", "Keep this alt text", n));
      body.appendChild(actions);
      // Inserted after page load, so the icon is not drawn by the library's own first pass.
      if (window.IconLibrary && window.IconLibrary.populateIcons) window.IconLibrary.populateIcons(approve);

      body.appendChild(el("div", { class: "imgdesc-doc-editor", "data-role": "editor", hidden: true }));
      li.appendChild(body);

      this._docFillCard(li, pic, d.entries.get(pic.key));
      return li;
    },

    /** Updates a card's text, notes and buttons in place, so a focused button keeps focus. */
    _docFillCard(li, pic, e) {
      const d = this._doc;
      const status = this._docStatusOf(pic, e);
      const set = (role, text) => {
        const node = li.querySelector(`[data-role='${role}']`);
        if (node) node.textContent = text;
      };

      // IDUX-5: the card's state for the stylesheet, and one aria-hidden icon before the status words. No word changes.
      // The words are one text node after the icon span, so changing them never removes the span.
      const statusWords = status === STATUS.DECORATIVE ? "Decorative. No alt text will be written." : status;
      const cardState = e.decorative ? CARD_STATE.DECORATIVE : this._docIsDone(pic, e) ? CARD_STATE.DONE : CARD_STATE.TODO;
      if (li.dataset.status !== cardState) li.dataset.status = cardState;
      const statusNode = li.querySelector("[data-role='status']");
      if (statusNode) {
        let icon = statusNode.querySelector(":scope > span[data-status-icon]");
        if (!icon) {
          statusNode.textContent = "";
          icon = document.createElement("span");
          icon.setAttribute("aria-hidden", "true");
          icon.setAttribute("data-status-icon", "");
          statusNode.appendChild(icon);
          statusNode.appendChild(document.createTextNode(statusWords));
        } else if (statusNode.lastChild.nodeType === Node.TEXT_NODE) {
          if (statusNode.lastChild.data !== statusWords) statusNode.lastChild.data = statusWords;
        }
        const iconName = CARD_STATE_ICON[cardState];
        if (icon.getAttribute("data-icon") !== iconName || !icon.firstChild) {
          icon.setAttribute("data-icon", iconName);
          icon.textContent = "";
          if (window.IconLibrary && window.IconLibrary.populateIcons) window.IconLibrary.populateIcons(icon);
        }
      }
      set("infile", pic.decorative ? "Marked decorative" : pic.alt || "none");
      const remark = li.querySelector("[data-role='remark']");
      if (remark) {
        const reason = this._docRemarkReason(pic, e);
        set("remark-text", reason ? REMARK_LINE[reason] : "");
        remark.hidden = !reason;
      }
      set("newalt", e.source && e.alt ? e.alt : "");
      set("long", e.source ? (e.longDescription ? "yes" : "no") : "");
      const newRow = li.querySelector("[data-fact='newalt']");
      // IDUX-F: a card marked decorative hides both rows; unmarking brings them back with the same text.
      if (newRow) newRow.hidden = e.decorative || !(e.source && e.alt);
      const longRow = li.querySelector("[data-fact='long']");
      if (longRow) longRow.hidden = e.decorative || !e.source;

      const notes = li.querySelector("[data-role='notes']");
      if (notes) {
        notes.textContent = "";
        const add = (text) => notes.appendChild(el("li", null, text));
        if (pic.sameMediaAs) {
          const other = d.byKey.get(pic.sameMediaAs);
          if (other) add(`Same picture as picture ${other.number}`);
        }
        // OA-7d: one plain line, never on a card the person has marked decorative. Not a live region: nothing is announced.
        const hint = d.hints.get(pic.key);
        if (hint && !e.decorative) add(hint);
        if (pic.inGroup) add(WORDS.GROUP);
        if (!pic.previewable) add(WORDS.NOT_SHOWN);
        else if (!pic.canDescribe) add(WORDS.NOT_DESCRIBABLE);
        if (pic.media && pic.media.mime === GIF_MIME && pic.canDescribe) add(WORDS.ANIMATED);
        if (e.changedInWord) add(this._doc && this._doc.kind === "pptx" ? WORDS.CHANGED_IN_POWERPOINT : WORDS.CHANGED_IN_WORD);
        if (e.cutOff && e.source === "ai") add(WORDS.CUT_OFF);
        if (e.incomplete && e.source === "ai") add(WORDS.NO_ALT_SECTION);
        notes.hidden = !notes.children.length;
      }

      const describe = li.querySelector("[data-act='describe']");
      if (describe) {
        const label = e.source === "ai" ? "Describe again" : "Describe this picture";
        describe.firstChild.textContent = label;
      }
      const dec = li.querySelector("[data-act='decorative']");
      if (dec) dec.setAttribute("aria-pressed", e.decorative ? "true" : "false");
      const keep = li.querySelector("[data-act='keep']");
      if (keep) keep.hidden = !(status === STATUS.HAS && !e.kept);

      const copy = li.querySelector(`[data-act='${COPY_ACT}']`);
      if (copy) {
        const source = this._docCopySource(pic);
        copy.hidden = !source;
        if (source) copy.firstChild.textContent = COPY_LABEL(source.number);
      }

      const approve = li.querySelector("[data-act='approve']");
      if (approve) approve.hidden = status !== STATUS.UNCHECKED;

      // OA-50: at most one button on a card is the main one. The stylesheet draws it; a button keeps focus either way.
      const mainAct = this._docMainAct(status, e, !!describe);
      li.querySelectorAll("[data-role='actions'] > button").forEach((b) => b.toggleAttribute("data-main", b.getAttribute("data-act") === mainAct));
    },

    /** OA-50: the data-act of the card's one main button, or null when the card asks for nothing. */
    _docMainAct(status, e, canDescribe) {
      if (status === STATUS.UNCHECKED) return "approve";
      if (status === STATUS.NONE || (status === STATUS.HAS && !e.kept)) return canDescribe ? "describe" : "edit";
      return null;
    },

    /** Fills every card again, in place. Used when the hints arrive, which is after the cards are built. */
    _docRefillCards() {
      const d = this._doc;
      const cards = byId("imgdesc-doc-cards");
      if (!d || !cards) return;
      Array.from(cards.children).forEach((li) => {
        const key = li.getAttribute("data-key");
        const pic = d.byKey.get(key);
        if (pic) this._docFillCard(li, pic, d.entries.get(key));
      });
    },

    /** OA-14: fills the checks section for the open file. The panel owns the content; this only hands it the file and follows its tick box. */
    _docShowChecks() {
      const d = this._doc;
      const panel = window.ImageDescriberChecksPanel;
      const root = byId("imgdesc-checks");
      // OA-22s: Part 1's link in the numbered list is there only while the section is.
      const partOneItem = byId("imgdesc-doc-parts-item-1");
      if (partOneItem) partOneItem.hidden = !panel || !root;
      if (!d || !panel || !root) return;
      // The tick box arrives after the list is shown, so the save summary is made again once the section is filled.
      panel
        .render(root, d.pkg, {
          kind: d.kind,
          heading: PART_ONE_HEADING,
          fixAll: true,
          onFixChange: () => this._docRefreshSave(),
          // OA-48: an accepted title, changed or cleared, is work that is not in any file yet.
          onAnswerChange: () => {
            if (this._doc !== d) return;
            d.unsaved = true;
            this._docRefreshSave();
          },
        })
        .then(() => {
          if (this._doc === d) this._docRefreshSave();
        })
        .catch((e) => {
          logWarn("The checks section failed:", e && e.message);
          if (partOneItem && this._doc === d) partOneItem.hidden = true;
        });
    },

    /** Reads the hints once the reader has the file. A failed read leaves the cards as they were: no hint, and the stored-name button still works. */
    async _docLoadHints() {
      const d = this._doc;
      let entries = null;
      try {
        entries = await this._docNotesEntries();
      } catch (e) {
        logWarn("The decorative hints could not be worked out:", e && e.message);
        return;
      }
      if (!entries || this._doc !== d) return;

      const byNumber = new Map([...entries.values()].map((entry) => [entry.number, entry]));
      for (const entry of entries.values()) {
        const hint = decorativeHintFor(entry, byNumber);
        if (hint) d.hints.set(entry.key, hint);
        // Only an earlier picture, as with a stored-name repeat, which names the first use.
        const twin = entry.sameContentAs.filter((n) => n < entry.number).sort((a, b) => a - b)[0];
        if (twin) d.contentSame.set(entry.key, twin);
      }
      this._docRefillCards();
    },

    /**
     * The picture whose description this one may take: the one the card's "Same picture as picture N" line names, or, for a picture
     * stored twice under two names, its first twin. Null unless that picture has a description of its own (alt text, from a model or by hand).
     */
    _docCopySource(pic) {
      const d = this._doc;
      let other = pic.sameMediaAs ? d.byKey.get(pic.sameMediaAs) : null;
      if (!other && d.contentSame.has(pic.key)) other = d.pictures[d.contentSame.get(pic.key) - 1];
      if (!other || other.key === pic.key) return null;
      const from = d.entries.get(other.key);
      if (!from || !COPY_SOURCES.includes(from.source) || !from.alt) return null;
      return { key: other.key, number: other.number };
    },

    /** A picture's card changed, so the cards that offer to copy from it are filled again. */
    _docRefillDependents(key) {
      const d = this._doc;
      const number = d.byKey.get(key).number;
      d.pictures.forEach((p) => {
        if (p.key === key) return;
        if (p.sameMediaAs !== key && d.contentSame.get(p.key) !== number) return;
        const li = this._docCardFor(p.key);
        if (li) this._docFillCard(li, p, d.entries.get(p.key));
      });
    },

    _docUpdateCard(key) {
      const d = this._doc;
      const li = this._docCardFor(key);
      if (!d || !li) return;
      this._docFillCard(li, d.byKey.get(key), d.entries.get(key));
      this._docRefillDependents(key);
      const summary = byId("imgdesc-doc-bar-summary");
      if (summary) this._docWriteSummary(summary);
      this._docWriteFilterCounts();
      this._docWriteStepper();
      this._docRefreshSave();
    },

    _docCardFor(key) {
      const cards = byId("imgdesc-doc-cards");
      if (!cards) return null;
      return Array.from(cards.children).find((li) => li.getAttribute("data-key") === key) || null;
    },

    _docSetFilter(filter) {
      const d = this._doc;
      if (!d || !Object.values(FILTER).includes(filter)) return;
      d.filter = filter;
      // OA-51: the first time in this file, the first picture still to do; after that, the card shown last.
      if (filter === FILTER.ONE && !d.oneKey && d.pictures.length) {
        const first = d.pictures.find((p) => !this._docIsDone(p, d.entries.get(p.key))) || d.pictures[0];
        d.oneKey = first.key;
      }
      this._docApplyFilter(null);
    },

    /**
     * Hides cards the filter excludes. The pinned card (one just worked on) always stays, so focus is never lost to a hidden
     * card. OA-51: in "One at a time" exactly the card d.oneKey shows, and a pinned key never adds a second one.
     */
    _docApplyFilter(pinKey) {
      const d = this._doc;
      const cards = byId("imgdesc-doc-cards");
      if (!d || !cards) return;
      const oneMode = d.filter === FILTER.ONE;
      cards.classList.toggle("imgdesc-doc-one", oneMode);
      let shown = 0;
      Array.from(cards.children).forEach((li) => {
        const key = li.getAttribute("data-key");
        const match = oneMode
          ? key === d.oneKey
          : d.filter === FILTER.ALL || this._docCardGroup(d.byKey.get(key), d.entries.get(key)) === d.filter;
        li.hidden = !(match || (!oneMode && key === pinKey));
        if (!li.hidden) shown++;
      });

      document.querySelectorAll("#imgdesc-doc-filter button").forEach((b) => {
        b.setAttribute("aria-pressed", b.getAttribute("data-doc-filter") === d.filter ? "true" : "false");
      });
      this._docWriteFilterCounts();

      const empty = byId("imgdesc-doc-list-empty");
      if (empty) {
        const none = d.pictures.length === 0;
        empty.hidden = shown > 0;
        empty.textContent = none ? "This file has no pictures to describe." : "No pictures here.";
      }

      this._docWriteStepper();
      this._docSyncLargePicture();
    },

    // ------------------------------------------------------------------------
    // OA-51: "One at a time"
    // ------------------------------------------------------------------------

    /** The next picture still to do after the one shown, going round past the end. Null when no other is left. */
    _docNextToDo() {
      const d = this._doc;
      const total = d.pictures.length;
      const from = d.pictures.findIndex((p) => p.key === d.oneKey);
      for (let step = 1; step < total; step++) {
        const pic = d.pictures[(from + step) % total];
        if (!this._docIsDone(pic, d.entries.get(pic.key))) return pic;
      }
      return null;
    },

    /**
     * The block under the filter: there only in the mode, and only when the file has pictures. The line is a plain paragraph,
     * not a live region. "Next to do" is bold only when the shown card has no bold button of its own.
     */
    _docWriteStepper() {
      const d = this._doc;
      const stepper = byId("imgdesc-doc-stepper");
      if (!d || !stepper) return;
      const pic = d.filter === FILTER.ONE && d.oneKey ? d.byKey.get(d.oneKey) : null;
      stepper.hidden = !pic;
      if (!pic) return;

      const c = this._docCounts();
      const done = this._docIsDone(pic, d.entries.get(pic.key));
      let rest = ONE_LINE.TO_DO(c.todo);
      if (c.total === 1) rest = done ? ONE_LINE.ONLY_DONE : ONE_LINE.LAST;
      else if (!c.todo) rest = ONE_LINE.ALL_DONE(c.total);
      else if (c.todo === 1 && !done) rest = ONE_LINE.LAST;

      const place = byId("imgdesc-doc-where-place");
      const left = byId("imgdesc-doc-where-left");
      const placeText = ONE_LINE.PLACE(pic.number, c.total);
      if (place && place.textContent !== placeText) place.textContent = placeText;
      if (left && left.textContent !== rest) left.textContent = rest;

      const previous = byId("imgdesc-doc-prev");
      if (previous) previous.hidden = pic.number === 1;
      const nextToDo = byId("imgdesc-doc-next");
      if (nextToDo) {
        nextToDo.hidden = !this._docNextToDo();
        const card = this._docCardFor(pic.key);
        const editing = !!card && !!card.querySelector("[data-role='editor']:not([hidden])");
        const cardHasMain = !!card && !!card.querySelector("[data-role='actions'] > [data-main]");
        nextToDo.toggleAttribute("data-main", !cardHasMain && !editing);
      }
    },

    /**
     * Previous or Next to do. Focus goes to the shown card's heading before the pressed button can hide, and the heading is
     * what a screen reader says, so nothing is announced.
     */
    _docStep(direction) {
      const d = this._doc;
      if (!d || d.filter !== FILTER.ONE) return false;
      const from = d.pictures.findIndex((p) => p.key === d.oneKey);
      const pic = direction === STEP.PREVIOUS ? d.pictures[from - 1] : this._docNextToDo();
      if (!pic) return false;

      d.oneKey = pic.key;
      const li = this._docCardFor(pic.key);
      const heading = li && li.querySelector("[data-role='heading']");
      if (li) li.hidden = false;
      if (heading) heading.focus();
      this._docApplyFilter(null);
      if (heading) heading.scrollIntoView({ block: "nearest" });
      return true;
    },

    /** Holds a bigger rendition for the shown card only. Lets it go when the card changes or the mode ends. */
    _docSyncLargePicture() {
      const d = this._doc;
      const wanted = d.filter === FILTER.ONE ? d.oneKey : null;
      if (d.large && d.large.key === wanted) return;
      this._docDropLargePicture();
      const pic = wanted ? d.byKey.get(wanted) : null;
      if (!pic || !pic.previewable || !pic.media) return;
      d.large = { key: wanted, url: null };
      this._docLoadLargePicture(d, d.large);
    },

    /** A rendition that arrives after the card has changed is let go, never shown. A failed one leaves the small picture. */
    async _docLoadLargePicture(d, held) {
      try {
        const pic = d.byKey.get(held.key);
        const bytes = await window.OfficeFiles.mediaBytes(d.pkg, held.key);
        if (this._doc !== d || d.large !== held) return;
        const url = await this._docMakeThumb(bytes, pic.media.mime, ONE_PICTURE_MAX_WIDTH_PX);
        if (this._doc !== d || d.large !== held) {
          URL.revokeObjectURL(url);
          return;
        }
        held.url = url;
        const card = this._docCardFor(held.key);
        const img = card && card.querySelector("img[data-role='thumb']");
        if (img) img.src = url;
      } catch (e) {
        logWarn("The bigger picture failed for", held.key, e && e.message);
      }
    },

    /** Puts the small picture back (or none, for the thumbnail loader to fill) and releases the bigger one's address. */
    _docDropLargePicture() {
      const d = this._doc;
      const held = d && d.large;
      if (!held) return;
      d.large = null;
      if (!held.url) return;
      const card = this._docCardFor(held.key);
      const img = card && card.querySelector("img[data-role='thumb']");
      if (img) {
        const small = d.thumbs.get(d.byKey.get(held.key).media.part);
        if (small) img.src = small;
        else img.removeAttribute("src");
      }
      URL.revokeObjectURL(held.url);
    },

    _docRenderOthers() {
      const d = this._doc;
      const details = byId("imgdesc-doc-others");
      const summary = byId("imgdesc-doc-others-summary");
      const body = byId("imgdesc-doc-others-body");
      if (!details || !summary || !body) return;
      body.textContent = "";
      const total = d.counts ? d.counts.others : 0;
      details.hidden = !total;
      details.open = false;
      if (!total) return;

      summary.textContent = `${total} more ${total === 1 ? "item is" : "items are"} not listed as pictures`;
      // Items of one kind in one place read as one group, even when they sit in several parts (a deck's layout and master).
      const merged = new Map();
      d.others.forEach((group) => {
        const place = placeWords(group.place) || group.part;
        const id = `${place}|${group.kind}`;
        if (!merged.has(id)) merged.set(id, { kind: group.kind, place, count: 0, items: [] });
        const m = merged.get(id);
        m.count += group.count;
        m.items.push(...group.items);
      });

      const list = el("ul", { class: "imgdesc-doc-others-list" });
      merged.forEach((group) => {
        const words = OTHER_WORDS[group.kind] || { one: group.kind, many: group.kind };
        const li = el("li");
        li.appendChild(el("strong", null, `${group.place}: ${group.count} ${group.count === 1 ? words.one : words.many}`));
        const items = el("ul");
        group.items.forEach((item) => {
          const name = item.name || "Unnamed";
          const text = item.decorative ? "Marked decorative." : item.alt ? `Alt text: ${item.alt}` : "No alt text.";
          items.appendChild(el("li", null, `${name}. ${text}`));
        });
        li.appendChild(items);
        list.appendChild(li);
      });
      body.appendChild(list);
    },

    // ------------------------------------------------------------------------
    // Thumbnails, one at a time as each card comes into view
    // ------------------------------------------------------------------------

    _docObserveThumbs() {
      const d = this._doc;
      const cards = byId("imgdesc-doc-cards");
      if (!d || !cards) return;
      const targets = Array.from(cards.querySelectorAll("img[data-role='thumb']"));
      if (typeof IntersectionObserver !== "function") {
        // No observer: load them one after another rather than all at once.
        (async () => {
          for (const img of targets) await this._docLoadThumb(img);
        })();
        return;
      }
      d.thumbObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            d.thumbObserver.unobserve(entry.target);
            this._docLoadThumb(entry.target);
          });
        },
        { rootMargin: THUMBNAIL_ROOT_MARGIN },
      );
      targets.forEach((img) => d.thumbObserver.observe(img));
    },

    _docDisconnectThumbs() {
      const d = this._doc;
      if (d && d.thumbObserver) {
        d.thumbObserver.disconnect();
        d.thumbObserver = null;
      }
    },

    async _docLoadThumb(img) {
      const d = this._doc;
      if (!d) return;
      const key = img.closest("li").getAttribute("data-key");
      const pic = d.byKey.get(key);
      if (!pic || !pic.media) return;
      try {
        let url = d.thumbs.get(pic.media.part);
        if (!url) {
          const bytes = await window.OfficeFiles.mediaBytes(d.pkg, key);
          if (this._doc !== d) return;
          url = await this._docMakeThumb(bytes, pic.media.mime);
          if (this._doc !== d) {
            URL.revokeObjectURL(url);
            return;
          }
          d.thumbs.set(pic.media.part, url);
        }
        // OA-51: a small picture that arrives late never replaces the bigger one already shown.
        if (d.large && d.large.key === key && d.large.url) return;
        img.src = url;
      } catch (e) {
        logWarn("Thumbnail failed for", key, e && e.message);
      }
    },

    /** Draws the picture to a small canvas and returns a blob URL. The full bytes are let go on return. */
    async _docMakeThumb(bytes, mime, maxWidth = THUMBNAIL_MAX_WIDTH_PX) {
      const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }));
      const scale = Math.min(1, maxWidth / bitmap.width);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      if (typeof bitmap.close === "function") bitmap.close();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, PNG_MIME));
      return URL.createObjectURL(blob);
    },

    // ------------------------------------------------------------------------
    // Card buttons
    // ------------------------------------------------------------------------

    _docCardClick(e) {
      const button = e.target.closest("button[data-act]");
      if (!button) return;
      const li = button.closest("li");
      const key = li.getAttribute("data-key");
      switch (button.getAttribute("data-act")) {
        case "approve":
          this._docApprove(key);
          break;
        case "describe":
          this.describeDocumentPicture(key);
          break;
        case "edit":
          this._docToggleEditor(key);
          break;
        case "decorative":
          this._docToggleDecorative(key);
          break;
        case "keep":
          this._docKeep(key);
          break;
        case COPY_ACT:
          this._docCopyDescription(key);
          break;
        case "save":
          this._docCloseEditor(key, { save: true });
          break;
        case "cancel":
          this._docCloseEditor(key, { save: false });
          break;
        default:
          break;
      }
    },

    /** Decorative: one pressed button, no toast, no announcement. A stored description is kept. */
    _docToggleDecorative(key) {
      const d = this._doc;
      const e = d.entries.get(key);
      e.decorative = !e.decorative;
      d.unsaved = true;
      this._docUpdateCard(key);
      this._docApplyFilter(key);
    },

    _docKeep(key) {
      const d = this._doc;
      d.entries.get(key).kept = true;
      this._docSettleCard(key);
    },

    /** OA-50: "Approve" says the description is right. It is the check and nothing else, and nothing is announced. */
    _docApprove(key) {
      this._docMarkChecked(this._doc.entries.get(key));
      this._docSettleCard(key);
    },

    /** After a press that hides the button pressed: the card is drawn again, stays in view, and its heading takes focus. */
    _docSettleCard(key) {
      this._doc.unsaved = true;
      this._docUpdateCard(key);
      const li = this._docCardFor(key);
      this._docApplyFilter(key);
      const heading = li && li.querySelector("[data-role='heading']");
      if (heading) heading.focus();
    },

    /**
     * "Use picture N's description": copies the other picture's description to this one, as "Use for this picture" does with a result.
     * Speech (AGENTS.md § Announcements, question 1): a toast already fires, so the toast is the one voice and nothing else is added.
     * After a "Yes" to the replace question the toast waits past the modal close and the focus restore (question 3).
     * Focus: the button stays shown (the other picture still has its description), so focus stays on it.
     */
    async _docCopyDescription(key) {
      const d = this._doc;
      const pic = d && d.byKey.get(key);
      const source = pic && this._docCopySource(pic);
      if (!source) return false;
      const e = d.entries.get(key);
      const li = this._docCardFor(key);
      const button = li && li.querySelector(`[data-act='${COPY_ACT}']`);

      let asked = false;
      if (e.source === "hand") {
        asked = true;
        const ok = await window.safeConfirm(COPY_REPLACE_CONFIRM(pic.number), "Replace alt text", { returnFocusTo: () => button });
        if (!ok) {
          // The box puts focus back on the button; this is the backstop for a box that does not.
          setTimeout(() => {
            if (button && this._doc === d && document.activeElement !== button) button.focus();
          }, MODAL_CLOSE_FOCUS_DELAY_MS);
          return false;
        }
        if (this._doc !== d) return false;
      }

      // The other picture may have changed while the box was open.
      const from = d.entries.get(source.key);
      if (!COPY_SOURCES.includes(from.source) || !from.alt) return false;

      e.source = from.source;
      e.alt = from.alt;
      e.title = from.title;
      e.longDescription = from.longDescription;
      e.textInImage = from.textInImage;
      e.model = from.model;
      e.cutOff = from.cutOff;
      e.incomplete = from.incomplete;
      e.rawMarkdown = from.rawMarkdown || "";
      delete e.checked; // OA-22u: a copy is a deliberate choice, so it never inherits "not checked yet"
      e.decorative = false;
      e.kept = false;
      e.changedInWord = false;
      d.unsaved = true;

      this._docUpdateCard(key);
      this._docApplyFilter(key);

      const counts = this._docCounts();
      const message = COPY_DONE(source.number, pic.number, counts.done, counts.total);
      if (!asked) notify("notifySuccess", message);
      else {
        setTimeout(() => {
          if (this._doc === d) notify("notifySuccess", message);
        }, MODAL_CLOSE_FOCUS_DELAY_MS);
      }

      if (button && document.activeElement !== button && !asked) button.focus();
      return true;
    },

    // ------------------------------------------------------------------------
    // Edit alt text
    // ------------------------------------------------------------------------

    _docToggleEditor(key) {
      const li = this._docCardFor(key);
      const editor = li && li.querySelector("[data-role='editor']");
      if (!editor) return;
      if (!editor.hidden) this._docCloseEditor(key, { save: false });
      else this._docOpenEditor(key);
    },

    _docOpenEditor(key, options) {
      const d = this._doc;
      const li = this._docCardFor(key);
      const pic = d.byKey.get(key);
      const e = d.entries.get(key);
      const editor = li.querySelector("[data-role='editor']");
      const n = pic.number;
      editor.textContent = "";

      // OA-22u: opening an unchecked description to read it is the check. The card is refreshed
      // and the filter pinned so it stays visible while it is open.
      if (e.checked === false) {
        this._docMarkChecked(e);
        d.unsaved = true;
        this._docUpdateCard(key);
        this._docApplyFilter(key);
      }

      const altId = `imgdesc-doc-alt-${n}`;
      const altHint = `imgdesc-doc-alt-hint-${n}`;
      const longId = `imgdesc-doc-long-${n}`;
      const longHint = `imgdesc-doc-long-hint-${n}`;
      const startAlt = e.source ? e.alt : pic.alt;

      const altField = el("div", { class: "imgdesc-field" });
      altField.appendChild(el("label", { for: altId }, `Alt text for picture ${n}`));
      const altBox = el("textarea", { id: altId, rows: "3", spellcheck: "true", "aria-describedby": altHint, "data-role": "alt-box" });
      altBox.value = startAlt || "";
      altField.appendChild(altBox);
      const hintText = options && options.noAltSection ? `${WORDS.NO_ALT_SECTION} Two sentences at most.` : "Two sentences at most.";
      altField.appendChild(el("p", { id: altHint, class: "imgdesc-hint-text" }, hintText));
      editor.appendChild(altField);

      const longField = el("div", { class: "imgdesc-field" });
      longField.appendChild(el("label", { for: longId }, `Long description for picture ${n} (optional)`));
      const longBox = el("textarea", { id: longId, rows: "4", spellcheck: "true", "aria-describedby": longHint, "data-role": "long-box" });
      longBox.value = e.source ? e.longDescription : "";
      longField.appendChild(longBox);
      longField.appendChild(
        el("p", { id: longHint, class: "imgdesc-hint-text" }, 'Goes in a "Long descriptions" section at the end of the file.'),
      );
      editor.appendChild(longField);

      const row = el("div", { class: "imgdesc-button-group" });
      row.appendChild(actionButton("save", "Save", n));
      row.appendChild(actionButton("cancel", "Cancel", n));
      editor.appendChild(row);

      editor.hidden = false;
      const edit = li.querySelector("[data-act='edit']");
      if (edit) edit.setAttribute("aria-expanded", "true");
      this._docWriteStepper();
      altBox.focus();
    },

    _docCloseEditor(key, { save }) {
      const d = this._doc;
      const li = this._docCardFor(key);
      if (!d || !li) return;
      const editor = li.querySelector("[data-role='editor']");
      const edit = li.querySelector("[data-act='edit']");
      const pic = d.byKey.get(key);

      if (save) {
        const alt = editor.querySelector("[data-role='alt-box']").value.trim();
        const long = editor.querySelector("[data-role='long-box']").value.trim();
        if (!alt) {
          notify("notifyError", WORDS.EMPTY_ALT);
          editor.querySelector("[data-role='alt-box']").focus();
          return;
        }
        const e = d.entries.get(key);
        e.alt = alt;
        e.longDescription = long;
        e.source = "hand";
        this._docMarkChecked(e); // OA-22u: editing it is the check
        e.decorative = false;
        e.incomplete = false;
        e.kept = false;
        e.changedInWord = false;
        d.unsaved = true;
      }

      editor.hidden = true;
      editor.textContent = "";
      if (edit) {
        edit.setAttribute("aria-expanded", "false");
        edit.focus();
      }
      this._docUpdateCard(key);
      this._docApplyFilter(key);
      if (save) notify("notifySuccess", `Alt text saved for picture ${pic.number}.`);
    },

    // ------------------------------------------------------------------------
    // Hand-off in: describe one picture through the ordinary journey
    // ------------------------------------------------------------------------

    /** Wraps one picture's bytes as a File the existing journey accepts. GIF and BMP go through a canvas as PNG. */
    async _docPictureFile(pic) {
      const d = this._doc;
      const bytes = await window.OfficeFiles.mediaBytes(d.pkg, pic.key);
      const mime = pic.media.mime;
      let blob = new Blob([bytes], { type: mime });
      let type = mime;
      if (!PASS_THROUGH_MIMES.includes(mime)) {
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext("2d").drawImage(bitmap, 0, 0);
        if (typeof bitmap.close === "function") bitmap.close();
        blob = await new Promise((resolve) => canvas.toBlob(resolve, PNG_MIME));
        type = PNG_MIME;
      }
      // Ruling 31: the name has no picture extension, so the "Image loaded" line reads "from word-basic.docx", not "word-basic.docx.png".
      // The journey checks the type, never the extension.
      const name = `Picture ${pic.number} of ${d.pictures.length} from ${d.fileName}`;
      return new File([blob], name, { type });
    },

    async describeDocumentPicture(key) {
      const d = this._doc;
      const pic = d && d.byKey.get(key);
      if (!pic || !pic.canDescribe || d.view !== VIEW.LIST) return false;

      const li = this._docCardFor(key);
      const button = li && li.querySelector("[data-act='describe']");
      setBusy(button, true);
      let file;
      try {
        file = await this._docPictureFile(pic);
      } catch (e) {
        logWarn("Picture could not be read:", key, e && e.message);
        setBusy(button, false);
        notify("notifyError", WORDS.READ_FAILED);
        return false;
      }
      setBusy(button, false);
      if (this._doc !== d) return false;

      d.currentKey = key;
      d.pendingDetail = null;
      d.useShown = false;
      // OA-7c: the box is filled before the view shows and before focus lands, and says nothing.
      await this._docNotesFill(key);
      if (this._doc !== d || d.currentKey !== key) return false;
      this.showConfigurationUI();
      this.showDocumentView(VIEW.PICTURE);
      await this.handleFileSelect(file);

      if (!this.currentFile) {
        // The existing journey refused the picture and said why; go back to the list.
        this._docLeavePicture();
        const again = li && li.querySelector("[data-act='describe']");
        if (again) again.focus();
        return false;
      }
      const heading = byId("imgdesc-doc-bar-picture");
      if (heading) heading.focus();
      return true;
    },

    // ------------------------------------------------------------------------
    // Hand-off back
    // ------------------------------------------------------------------------

    /** The slot the controller calls when a description is finished. Shows "Use for this picture"; says nothing and moves no focus. */
    _docOnReady(detail) {
      const d = this._doc;
      if (!d || !d.currentKey) return;
      d.pendingDetail = detail || null;
      d.useShown = true;
      const use = byId("imgdesc-doc-use");
      if (use) use.hidden = false;
    },

    _docHideUse() {
      const d = this._doc;
      if (!d) return;
      d.useShown = false;
      const use = byId("imgdesc-doc-use");
      if (use) use.hidden = true;
    },

    /** Clears the picture state through the existing reset and shows the list. Cancels a run still in progress first. */
    _docLeavePicture() {
      const d = this._doc;
      if (this.isGenerating && typeof this.cancelGeneration === "function") this.cancelGeneration();
      // OA-51: coming back from a picture shows that picture's card.
      if (d.filter === FILTER.ONE && d.currentKey) {
        d.oneKey = d.currentKey;
        this._docApplyFilter(null);
      }
      d.currentKey = null;
      d.pendingDetail = null;
      d.useShown = false;
      this._docNotesClear();
      this.resetForNewImage();
      this.showDocumentView(VIEW.LIST);
    },

    /** "Back to picture list" and "Back to picture list without using it": the result is let go, nothing said. */
    backToPictureList() {
      const d = this._doc;
      if (!d || d.view === VIEW.LIST) return false;
      const key = d.currentKey;
      this._docLeavePicture();
      this._docApplyFilter(key);
      const li = key ? this._docCardFor(key) : null;
      const target = li && (li.querySelector("[data-act='describe']") || li.querySelector("[data-role='heading']"));
      if (target) target.focus();
      return true;
    },

    /**
     * OA-22u: the one route that stores a model's reply on a picture's entry. "Use for this picture" calls it with
     * { checked: true }; Describe all (OA-22v) will call it with { checked: false }. It says nothing and moves no
     * focus: the caller refreshes the card, applies the filter and notifies. A checked entry carries no `checked`
     * field, so an entry stored this way is byte-for-byte what it was before.
     * @returns {boolean} true when the reply had no alt text (the entry is marked incomplete)
     */
    _docStoreDescription(key, raw, detail, { checked }) {
      const d = this._doc;
      const e = d.entries.get(key);
      const parts = window.ImageDescriberDescriptionParts.split(raw);
      const incomplete = !parts.alt;

      e.source = "ai";
      e.alt = parts.alt;
      e.title = parts.title;
      e.longDescription = incomplete ? parts.longDescription || raw.trim() : parts.longDescription;
      e.textInImage = parts.textInImage;
      e.model = detail.path === "cloud" ? this.getSelectedModel() : detail.path || "";
      e.cutOff = !!detail.cutOff;
      e.incomplete = incomplete;
      e.rawMarkdown = raw;
      if (checked) delete e.checked;
      else e.checked = false;
      e.decorative = false;
      e.kept = false;
      e.changedInWord = false;
      d.unsaved = true;
      return incomplete;
    },

    async useForThisPicture() {
      const d = this._doc;
      if (!d || d.view !== VIEW.RESULT || !d.currentKey || !d.useShown) return false;
      const key = d.currentKey;
      const pic = d.byKey.get(key);
      const e = d.entries.get(key);

      if (e.source === "hand") {
        const ok = await window.safeConfirm(`Replace the alt text you edited for picture ${pic.number}?`, "Replace alt text");
        if (!ok) {
          const use = byId("imgdesc-doc-use");
          if (use) use.focus();
          return false;
        }
        if (this._doc !== d) return false;
      }

      const raw = typeof this.lastRawOutput === "string" ? this.lastRawOutput : "";
      const detail = d.pendingDetail || {};
      const incomplete = this._docStoreDescription(key, raw, detail, { checked: true });

      this._docLeavePicture();
      this._docUpdateCard(key);
      this._docApplyFilter(key);

      const counts = this._docCounts();
      notify("notifySuccess", `Description saved for picture ${pic.number}. ${counts.done} of ${counts.total} done.`);

      if (incomplete) {
        this._docOpenEditor(key, { noAltSection: true });
      } else {
        const li = this._docCardFor(key);
        const heading = li && li.querySelector("[data-role='heading']");
        if (heading) heading.focus();
      }
      return true;
    },

    // ------------------------------------------------------------------------
    // What the file says about this picture (OA-7c)
    // ------------------------------------------------------------------------

    /** What the file says about every listed picture, read once per document and kept with it. Resolves to a Map by key, or null. */
    _docNotesEntries() {
      const d = this._doc;
      const OF = window.OfficeFiles;
      if (!d || !OF || typeof OF.pictureContext !== "function") return Promise.resolve(null);
      if (!d.notesContext) {
        d.notesContext = OF.pictureContext(d.pkg, { listing: d.listing }).then((r) => new Map(r.entries.map((e) => [e.key, e])));
        // A failed read is tried again on the next picture rather than kept.
        d.notesContext.catch(() => {
          if (this._doc === d) d.notesContext = null;
        });
      }
      return d.notesContext;
    },

    /** Puts the picture's notes in the box (the person's edit if there is one) and sets the slot. Says nothing and moves no focus. */
    async _docNotesFill(key) {
      const d = this._doc;
      let block = "";
      try {
        const entries = await this._docNotesEntries();
        const entry = entries && entries.get(key);
        if (entry) block = window.OfficeFiles.pictureContextBlock(entry);
      } catch (e) {
        logWarn("What the file says about this picture could not be read:", e && e.message);
      }
      if (this._doc !== d || d.currentKey !== key) return;
      d.notesBlocks.set(key, block);
      const box = byId(NOTES_ID.BOX);
      if (box) box.value = d.notesEdits.has(key) ? d.notesEdits.get(key) : block;
      this._docNotesSync();
    },

    /** The notes as they will be sent: the box's text as it is now. */
    _docNotesText() {
      const box = byId(NOTES_ID.BOX);
      return box ? box.value : "";
    },

    /** Sets the slot the cloud request reads from the box, and the line under the box. */
    _docNotesSync() {
      const d = this._doc;
      const job = window.ImageDescriberDocumentJob;
      const section = d && d.currentKey && job ? job.buildSection({ kind: d.kind, notes: this._docNotesText() }) : "";
      this.documentPictureNotes = NOTES_SENT_TO_MODEL ? section || null : null;
      this._docNotesLine();
    },

    /** Test hook: whether the notes are sent to the model (read-only). */
    _docNotesSentToModel() {
      return NOTES_SENT_TO_MODEL;
    },

    /** The plain line under the box (design § 5). Not a live region, and written only when it changes. */
    _docNotesLine() {
      const line = byId(NOTES_ID.LINE);
      if (!line) return;
      const d = this._doc;
      let text = "";
      if (d && d.currentKey && !NOTES_SENT_TO_MODEL) {
        text = NOTES_WORDS.NOT_SENT;
      } else if (d && d.currentKey) {
        const notes = this._docNotesText().trim();
        const r = d.contextRoute;
        if (!r || r.route !== CONTEXT_ROUTE.CLOUD) text = NOTES_WORDS.LOCAL;
        else if (!notes) text = NOTES_WORDS.NOTHING;
        else text = `Sent with this picture to ${r.modelName}: the notes in this box (${notes.length.toLocaleString(NUMBER_LOCALE)} characters).`;
      }
      if (line.textContent !== text) line.textContent = text;
    },

    /** The person typed in the box: the change lasts while the document is open, for this picture only. */
    _docNotesEdited() {
      const d = this._doc;
      const box = byId(NOTES_ID.BOX);
      if (!d || !d.currentKey || !box) return;
      d.notesEdits.set(d.currentKey, box.value);
      this._docNotesSync();
    },

    /** "Put back what the file says": the file's notes again, one toast, and focus stays on the button, which stays enabled. */
    putBackDocumentNotes() {
      const d = this._doc;
      if (!d || !d.currentKey) return false;
      const key = d.currentKey;
      d.notesEdits.delete(key);
      const box = byId(NOTES_ID.BOX);
      if (box) box.value = d.notesBlocks.get(key) || "";
      this._docNotesSync();
      notify("notifySuccess", NOTES_WORDS.PUT_BACK);
      return true;
    },

    /** Empties the box and the line and sets the slot back to null. */
    _docNotesClear() {
      this.documentPictureNotes = null;
      const box = byId(NOTES_ID.BOX);
      if (box) box.value = "";
      const line = byId(NOTES_ID.LINE);
      if (line) line.textContent = "";
    },

    // ------------------------------------------------------------------------
    // Context from the document (OA-3b)
    // ------------------------------------------------------------------------

    /**
     * Which route the press would take, and the model it names. Cloud when a cloud key or
     * Foundry model is set up (the description model already chosen, never a fallback);
     * otherwise Local when a local text model is already on this computer; otherwise none.
     * @returns {Promise<{route: string, modelId: string, modelName: string}>}
     */
    async _docContextRoute() {
      const cloudModel = typeof this.getSelectedModel === "function" ? this.getSelectedModel() : "";
      const hasKey = !!(window.CONFIG && window.CONFIG.HAS_API_KEY);
      const isFoundry = FOUNDRY_MODEL_PREFIX.test(cloudModel || "");
      if (cloudModel && (hasKey || isFoundry)) {
        const details = typeof this.getSelectedModelDetails === "function" ? this.getSelectedModelDetails() : null;
        return { route: CONTEXT_ROUTE.CLOUD, modelId: cloudModel, modelName: (details && details.name) || cloudModel };
      }
      const gateway = window.LocalTextModelGateway;
      if (gateway && typeof gateway.getAvailableModels === "function") {
        const models = gateway.getAvailableModels() || [];
        let cached = null;
        for (const m of models) {
          if (gateway.getModelStatus(m.key) === "loaded") return { route: CONTEXT_ROUTE.LOCAL, modelId: m.key, modelName: m.name || m.key };
          if (!cached && typeof gateway.isModelCached === "function" && (await gateway.isModelCached(m.key))) cached = m;
        }
        if (cached) return { route: CONTEXT_ROUTE.LOCAL, modelId: cached.key, modelName: cached.name || cached.key };
      }
      return { route: CONTEXT_ROUTE.NONE, modelId: "", modelName: "" };
    },

    /** Shows or hides the context block and writes the plain lines under the button. Says nothing. */
    async _docContextRefresh() {
      const d = this._doc;
      const block = byId("imgdesc-doc-context");
      if (!block) return;
      block.hidden = !d || d.view === VIEW.RESULT;
      if (!d) return;
      const r = await this._docContextRoute();
      if (this._doc !== d) return;
      d.contextRoute = r;
      // OA-46: once a document, count its characters for the price of the extra request, then let the rows take the number.
      if (d.textChars === undefined) {
        d.textChars = null;
        this._docContextCountText(d).then((n) => {
          d.textChars = n;
          if (this._doc === d && typeof this._docBatchRefresh === "function") this._docBatchRefresh();
        });
      }
      const route = byId("imgdesc-doc-context-route");
      if (route) {
        if (r.route === CONTEXT_ROUTE.CLOUD) route.textContent = `Sends the document's text to ${r.modelName}.`;
        else if (r.route === CONTEXT_ROUTE.LOCAL) route.textContent = `Runs on this computer with ${r.modelName}. Nothing is sent.`;
        else route.textContent = WORDS.CONTEXT_NO_MODEL;
      }
      // The local picture models ignore the context fields, so only the cloud route uses what is written.
      const local = byId("imgdesc-doc-context-local");
      if (local) {
        local.hidden = r.route === CONTEXT_ROUTE.CLOUD;
        local.textContent = r.route === CONTEXT_ROUTE.CLOUD ? "" : WORDS.CONTEXT_LOCAL_PICTURE;
      }
      // OA-7c: the notes line names the same route.
      this._docNotesLine();
    },

    /** Cuts the text at the last paragraph break at or before maxChars. */
    _docCutAtParagraph(text, maxChars) {
      if (text.length <= maxChars) return text;
      const head = text.slice(0, maxChars);
      const at = Math.max(head.lastIndexOf("\n\n"), head.lastIndexOf("\n"));
      return (at > maxChars * 0.5 ? head.slice(0, at) : head).trim();
    },

    /**
     * OA-46: how many characters of words the open file holds, counted from the package already in memory (the file is not
     * read again). Only the number is kept, nothing is sent. Null when it cannot be counted; the price then uses the limit.
     * @returns {Promise<number|null>}
     */
    async _docContextCountText(d) {
      try {
        const internals = window.OfficeFiles && window.OfficeFiles.internals;
        const pattern = internals && d.pkg && TEXT_PARTS[d.pkg.kind];
        if (!pattern) return null;
        const state = internals.stateOf(d.pkg);
        const reader = internals.createReader(state);
        let total = 0;
        for (const entry of state.zip.file(pattern)) {
          const xml = await reader.xml(entry.name);
          for (const node of xml.getElementsByTagName("*")) {
            if (node.localName === "t") total += node.textContent.length;
            else if (node.localName === "p") total += 1;
          }
        }
        return total;
      } catch (e) {
        logWarn("The characters of the document could not be counted:", e && e.message);
        return null;
      }
    },

    /**
     * OA-46: what the one extra request for the context would cost, on the model chosen: its characters at CHARS_PER_TOKEN
     * plus the reply allowance. Never above the limit the press would use. upTo is true when the characters were not counted
     * and the limit stands in. Null when the page has no price.
     * @returns {{ usd: number, upTo: boolean }|null}
     */
    _docContextPrice() {
      const breakdown = typeof this.getCostBreakdown === "function" ? this.getCostBreakdown() : null;
      const ai = window.MathPixContextAI;
      const manager = window.MathPixContextManager;
      if (!breakdown || breakdown.error || !breakdown.pricing || !ai || !manager) return null;
      const schema = manager.getSchema();
      const modelId = typeof this.getSelectedModel === "function" ? this.getSelectedModel() : "";
      const limit = this._docContextCloudLimit({ modelId, modelName: "" }, schema).chars;
      const empty = ai.buildPrompt("", schema, { sourceKind: "office" });
      const overhead = `${empty.systemPrompt}\n${empty.userPrompt}`.length;
      const counted = this._doc ? this._doc.textChars : null;
      const known = typeof counted === "number";
      const tokens = ((known ? Math.min(counted, limit) : limit) + overhead) / CHARS_PER_TOKEN;
      const usd =
        (tokens * breakdown.pricing.inputCostPer1M_USD + CONTEXT_REPLY_TOKENS * breakdown.pricing.outputCostPer1M_USD) /
        TOKENS_PER_PRICE_UNIT;
      return { usd, upTo: !known };
    },

    /** The document's text, read only on the press. */
    async _docContextReadText(file) {
      const reader = window.EmbedDocumentReader;
      if (!reader || typeof reader.read !== "function") throw new Error("EmbedDocumentReader is not available");
      const result = await reader.read(file);
      return String((result && result.text) || "").trim();
    },

    /** One text-only cloud call, on the model already chosen. Returns the reply text. A signal, if given, cancels it. */
    async _docContextCloudCall(systemPrompt, userPrompt, modelId, { signal } = {}) {
      const embed = this.getOrCreateLayoutFixEmbed({ mainEmbed: { max_tokens: CONTEXT_REPLY_TOKENS }, modelId });
      const cancel = () => {
        try {
          if (embed.isStreaming && typeof embed.cancelStreaming === "function") embed.cancelStreaming("User cancelled");
          else if (typeof embed.getAbortController === "function") embed.getAbortController()?.abort();
        } catch (e) {
          logWarn("The context request could not be cancelled:", e && e.message);
        }
      };
      if (signal) signal.addEventListener("abort", cancel, { once: true });
      try {
        embed.systemPrompt = systemPrompt;
        const reply = await embed.sendRequest(userPrompt);
        return reply && typeof reply.text === "string" ? reply.text : typeof reply === "string" ? reply : "";
      } finally {
        if (signal) signal.removeEventListener("abort", cancel);
        if (this.layoutFixEmbedInstance === embed) this.layoutFixEmbedInstance = null;
      }
    },

    /** One local call. Returns the reply text. */
    async _docContextLocalCall(systemPrompt, userPrompt, modelId) {
      const out = await window.LocalTextModelGateway.generate(modelId, userPrompt, {
        systemPrompt,
        maxTokens: CONTEXT_REPLY_TOKENS,
        temperature: 0,
      });
      if (!out || out.status === "error") throw new Error((out && out.error) || "The local model did not answer");
      return out.text || "";
    },

    /**
     * The text sent for the route, cut at a paragraph break. Cloud: CONTEXT_CLOUD_CHARS.
     * Local: shortened until the prompt fits the model's own context, counted with its tokeniser.
     */
    async _docContextFit(text, schema, r) {
      const ai = window.MathPixContextAI;
      if (r.route !== CONTEXT_ROUTE.LOCAL) {
        const limit = this._docContextCloudLimit(r, schema);
        const cut = this._docCutAtParagraph(text, limit.chars);
        return { text: cut, prompt: ai.buildPrompt(cut, schema, { sourceKind: "office" }), limit };
      }
      let cap = CONTEXT_LOCAL_CHARS;
      let tokeniser = null;
      let budget = 0;
      try {
        const gateway = window.LocalTextModelGateway;
        tokeniser = (await gateway.ensureModel(r.modelId)).tokeniser;
        budget = gateway.getMaxContext(r.modelId) - CONTEXT_REPLY_TOKENS;
      } catch (e) {
        logWarn("The local tokeniser was not available; using the fixed cut-off:", e && e.message);
      }
      for (let i = 0; i < CONTEXT_FIT_ROUNDS; i += 1) {
        const cut = this._docCutAtParagraph(text, cap);
        const prompt = ai.buildPrompt(cut, schema, { sourceKind: "office" });
        if (!tokeniser || !budget) return { text: cut, prompt };
        const tokens = this._docCountTokens(tokeniser, `${prompt.systemPrompt}\n${prompt.userPrompt}`);
        if (tokens <= budget || cut.length < CONTEXT_MIN_CHARS) return { text: cut, prompt };
        cap = Math.floor(cut.length * CONTEXT_SHRINK);
      }
      const cut = this._docCutAtParagraph(text, CONTEXT_MIN_CHARS);
      return { text: cut, prompt: ai.buildPrompt(cut, schema, { sourceKind: "office" }) };
    },

    /**
     * OA-4d (carried from OA-3b): the cloud cut-off fitted to the chosen model's own context length. The text, the prompt and a
     * reply allowance must fit, at CHARS_PER_TOKEN characters a token, and it is never above CONTEXT_CLOUD_CHARS. A model whose
     * context length is not known keeps the ordinary figure.
     * @returns {{ chars: number, limited: boolean, modelName: string }}
     */
    _docContextCloudLimit(r, schema) {
      const registry = window.modelRegistry;
      let model = null;
      try {
        // getModel throws for an id the registry does not hold; that model keeps the ordinary figure.
        model = registry && typeof registry.getModel === "function" ? registry.getModel(r.modelId) : null;
      } catch (e) {
        logDebug("No registry entry for", r.modelId);
      }
      const maxContext = model ? Number(model.maxContext) : 0;
      if (!maxContext || !Number.isFinite(maxContext)) return { chars: CONTEXT_CLOUD_CHARS, limited: false, modelName: r.modelName };
      const empty = window.MathPixContextAI.buildPrompt("", schema, { sourceKind: "office" });
      const overhead = `${empty.systemPrompt}\n${empty.userPrompt}`.length;
      const room = Math.floor((maxContext - CONTEXT_REPLY_TOKENS) * CHARS_PER_TOKEN) - overhead;
      const chars = Math.max(CONTEXT_MIN_CHARS, Math.min(CONTEXT_CLOUD_CHARS, room));
      return { chars, limited: chars < CONTEXT_CLOUD_CHARS, modelName: r.modelName };
    },

    _docCountTokens(tokeniser, text) {
      if (typeof tokeniser.encode === "function") return tokeniser.encode(text).length;
      const ids = tokeniser(text).input_ids;
      return ids && ids.size !== undefined ? ids.size : ids.length;
    },

    /** The six fields as they are now. */
    _docContextSnapshot() {
      const snap = {};
      for (const id of CONTEXT_FIELD_IDS) {
        const node = byId(id);
        snap[id] = node ? node.value : "";
      }
      return snap;
    },

    _docContextSet(node, value) {
      node.value = value;
      node.dispatchEvent(new Event("input", { bubbles: true }));
      node.dispatchEvent(new Event("change", { bubbles: true }));
    },

    /**
     * Applies the parsed MathPix fields to the six; a field left empty is left as it was. Returns how many changed.
     * keepFilled (Describe all's run): a text field that holds words is not overwritten, and nor is an audience other than
     * the list's first one, which is the value nobody chose.
     */
    _docContextApply(parsed, schema, { keepFilled = false } = {}) {
      const field = schema.find((s) => s && s.key === "documentType");
      const typeOption =
        parsed.documentType && field && Array.isArray(field.options)
          ? field.options.find((o) => String(o.value) === String(parsed.documentType))
          : null;
      const docType = parsed.documentType ? `Document type: ${typeOption ? typeOption.label : parsed.documentType}.` : "";
      const wanted = {
        "imgdesc-subject": parsed.subjectArea,
        "imgdesc-topic": parsed.specificTopic,
        "imgdesc-objective": parsed.learningObjective,
        "imgdesc-module": [parsed.moduleCode, parsed.moduleName].filter(Boolean).join(": "),
        "imgdesc-audience": parsed.audienceLevel,
        "imgdesc-context": [docType, parsed.extraInformation].filter(Boolean).join(" "),
      };
      let changed = 0;
      for (const [id, value] of Object.entries(wanted)) {
        const node = byId(id);
        if (!node || !value) continue;
        if (node.tagName === "SELECT" && !Array.from(node.options).some((o) => o.value === value)) continue;
        if (keepFilled && (node.tagName === "SELECT" ? node.selectedIndex > 0 : node.value.trim() !== "")) continue;
        this._docContextSet(node, value);
        changed += 1;
      }
      return changed;
    },

    /** "Write context from the document". One announcement on the press, one toast at the end. */
    async writeContextFromDocument() {
      const d = this._doc;
      if (!d || d.contextBusy || d.view === VIEW.RESULT) return false;
      // OA-47: kept while it runs, so a Describe all started meanwhile waits for this writing and does not ask twice.
      const pending = this._docContextWrite(d, { speech: CONTEXT_SPEECH.SPOKEN });
      d.contextPending = pending;
      const result = await pending;
      if (d.contextPending === pending) d.contextPending = null;
      return result.outcome === CONTEXT_OUTCOME.WRITTEN;
    },

    /**
     * OA-46: the writing itself, shared by the button and by Describe all's run. speech says whether it announces and shows
     * toasts; keepFilled leaves filled fields alone; a signal cancels the request. Never throws.
     * @returns {Promise<{ outcome: string, error?: Error }>}
     */
    async _docContextWrite(d, { speech = CONTEXT_SPEECH.SILENT, signal, keepFilled = false } = {}) {
      const spoken = speech === CONTEXT_SPEECH.SPOKEN;
      const stopped = () => !!(signal && signal.aborted);
      const button = byId("imgdesc-doc-context-write");
      d.contextBusy = true;
      setBusy(button, true);
      if (spoken) {
        this.announceStatus(WORDS.CONTEXT_WRITING);
      }
      // A plain, non-live line so sighted people see that something is running; _docContextRefresh puts the route line back.
      const routeLine = byId("imgdesc-doc-context-route");
      if (routeLine) routeLine.textContent = WORDS.CONTEXT_BUSY_LINE;
      try {
        const r = await this._docContextRoute();
        if (r.route === CONTEXT_ROUTE.NONE) {
          if (spoken) notify("notifyError", WORDS.CONTEXT_NO_MODEL);
          return { outcome: CONTEXT_OUTCOME.NO_MODEL };
        }
        const schema = window.MathPixContextManager.getSchema();

        let full;
        try {
          full = await this._docContextReadText(d.file);
        } catch (e) {
          logWarn("The document text could not be read:", e && e.message);
          if (spoken) notify("notifyError", WORDS.CONTEXT_READ_FAILED);
          return { outcome: CONTEXT_OUTCOME.UNREADABLE };
        }
        if (this._doc !== d) return { outcome: CONTEXT_OUTCOME.GONE };
        if (stopped()) return { outcome: CONTEXT_OUTCOME.STOPPED };
        if (!full) {
          if (spoken) notify("notifyError", WORDS.CONTEXT_NOTHING);
          return { outcome: CONTEXT_OUTCOME.NOTHING };
        }

        const fit = await this._docContextFit(full, schema, r);
        if (this._doc !== d) return { outcome: CONTEXT_OUTCOME.GONE };
        if (stopped()) return { outcome: CONTEXT_OUTCOME.STOPPED };
        const reply =
          r.route === CONTEXT_ROUTE.CLOUD
            ? await this._docContextCloudCall(fit.prompt.systemPrompt, fit.prompt.userPrompt, r.modelId, { signal })
            : await this._docContextLocalCall(fit.prompt.systemPrompt, fit.prompt.userPrompt, r.modelId);
        if (this._doc !== d) return { outcome: CONTEXT_OUTCOME.GONE };
        if (stopped()) return { outcome: CONTEXT_OUTCOME.STOPPED };

        const ai = window.MathPixContextAI;
        const parsed = ai.coerceSelects(ai.parseResponse(reply, schema), schema);
        const before = this._docContextSnapshot();
        if (!this._docContextApply(parsed, schema, { keepFilled })) {
          if (spoken) notify("notifyError", WORDS.CONTEXT_NOTHING);
          return { outcome: CONTEXT_OUTCOME.NOTHING };
        }

        d.contextUndo = before;
        const undo = byId("imgdesc-doc-context-undo");
        if (undo) undo.hidden = false;
        const cutLine = byId("imgdesc-doc-context-cut");
        if (cutLine) {
          const wasCut = fit.text.length < full.length;
          cutLine.hidden = !wasCut;
          const own = wasCut && fit.limit && fit.limit.limited ? ` ${fit.limit.modelName} can read about ${fit.limit.chars.toLocaleString("en-GB")} characters.` : "";
          cutLine.textContent = wasCut
            ? `Only the first part of the document was read (${fit.text.length.toLocaleString("en-GB")} of ${full.length.toLocaleString("en-GB")} characters).${own}`
            : "";
        }
        if (spoken) {
          notify("notifySuccess", WORDS.CONTEXT_DONE);
        }
        return { outcome: CONTEXT_OUTCOME.WRITTEN };
      } catch (e) {
        if (stopped()) return { outcome: CONTEXT_OUTCOME.STOPPED };
        logWarn("Context from the document failed:", e && e.message);
        if (spoken) notify("notifyError", WORDS.CONTEXT_FAILED);
        return { outcome: CONTEXT_OUTCOME.FAILED, error: e };
      } finally {
        d.contextBusy = false;
        setBusy(button, false);
        if (this._doc === d) this._docContextRefresh();
      }
    },

    /** Puts all six fields back as they were before the last write. Focus goes to the write button, not the hidden Undo. */
    undoContextFromDocument() {
      const d = this._doc;
      if (!d || !d.contextUndo) return false;
      for (const id of CONTEXT_FIELD_IDS) {
        const node = byId(id);
        if (node && id in d.contextUndo) this._docContextSet(node, d.contextUndo[id]);
      }
      d.contextUndo = null;
      const undo = byId("imgdesc-doc-context-undo");
      if (undo) undo.hidden = true;
      const cutLine = byId("imgdesc-doc-context-cut");
      if (cutLine) {
        cutLine.hidden = true;
        cutLine.textContent = "";
      }
      const write = byId("imgdesc-doc-context-write");
      if (write) write.focus();
      notify("notifySuccess", WORDS.CONTEXT_UNDONE);
      return true;
    },

    _docContextReset() {
      for (const id of ["imgdesc-doc-context", "imgdesc-doc-context-undo", "imgdesc-doc-context-local", "imgdesc-doc-context-cut"]) {
        const node = byId(id);
        if (node) node.hidden = true;
      }
      for (const id of ["imgdesc-doc-context-route", "imgdesc-doc-context-local", "imgdesc-doc-context-cut"]) {
        const node = byId(id);
        if (node) node.textContent = "";
      }
      setBusy(byId("imgdesc-doc-context-write"), false);
    },

    // ------------------------------------------------------------------------
    // Leaving
    // ------------------------------------------------------------------------

    /** "Close document". With unsaved work it asks first; nothing is announced afterwards. */
    async closeDocument() {
      const d = this._doc;
      if (!d) return false;
      if (d.unsaved) {
        // OA-6i: after Yes, focus goes from the box straight to the image file input, with no stop on the way.
        // Measured before this change: with animations on, focus went Yes -> main#main -> file input (the hidden
        // Close document button was refused as the return target); with them off, Yes -> Close document -> file input.
        // Two halves, both needed, because safeConfirm resolves AFTER the box's focus restore when animations are off
        // and BEFORE it when they are on:
        // 1. The return target is resolved when the box closes: Close document while the document is still open
        //    (the "No" answer), the file input once it has gone.
        // 2. The Yes press itself closes the document (a capture-phase listener runs before the box's own Yes
        //    handler), so the document has gone, and the file input is showing, by the time the box restores focus
        //    in either setting. The file input has no layout box while the document view shows, so it cannot be
        //    focused any earlier. If the Yes button is not found by its class, the .then below closes the document
        //    as before.
        let closedOnYes = false;
        const ok = await window.safeConfirm(WORDS.CLOSE_CONFIRM, "Close document", {
          onOpen: (modalInstance) => {
            modalInstance.modal.addEventListener(
              "click",
              (event) => {
                if (!event.target.closest(".universal-confirm-yes")) return;
                if (this._doc !== d) return;
                closedOnYes = true;
                this._docTearDown();
              },
              true,
            );
          },
          returnFocusTo: () => (this._doc === d ? byId("imgdesc-doc-close") : this.elements && this.elements.fileInput),
        });
        if (!ok) {
          setTimeout(() => {
            const close = byId("imgdesc-doc-close");
            if (close) close.focus();
          }, MODAL_CLOSE_FOCUS_DELAY_MS);
          return false;
        }
        if (!closedOnYes) {
          if (this._doc !== d) return false;
          this._docTearDown();
        }
        // Backstop only: a second focus() on the element that already has focus is skipped, so nothing is re-read.
        setTimeout(() => {
          const input = this.elements && this.elements.fileInput;
          if (input && document.activeElement !== input) input.focus();
        }, MODAL_CLOSE_FOCUS_DELAY_MS);
        return true;
      }
      this._docTearDown();
      return true;
    },

    _docTearDown() {
      const d = this._doc;
      if (!d) return;
      if (this.isGenerating && typeof this.cancelGeneration === "function") this.cancelGeneration();

      this.onDescriptionReady = null;
      if (d.layoutObserver) d.layoutObserver.disconnect();
      if (d.unloadHandler) window.removeEventListener("beforeunload", d.unloadHandler);
      this._docDisconnectThumbs();
      this._docDropLargePicture();
      d.thumbs.forEach((url) => URL.revokeObjectURL(url));
      this._doc = null;
      this._docWriteAltRemarks(); // OA-53: with no document, the block is emptied and hidden
      // OA-14: the checks section goes with the document, and drops any answer still on its way.
      if (window.ImageDescriberChecksPanel) window.ImageDescriberChecksPanel.clear(byId("imgdesc-checks"));

      const root = byId(ROOT_ID);
      if (root) {
        root.classList.remove(ROOT_CLASS);
        root.removeAttribute(VIEW_ATTRIBUTE);
      }
      for (const id of ["imgdesc-doc-bar", "imgdesc-doc-list", "imgdesc-doc-part3", "imgdesc-doc-result-actions", "imgdesc-doc-others", "imgdesc-doc-gone", "imgdesc-doc-reload", "imgdesc-doc-save", "imgdesc-doc-save-area", "imgdesc-doc-again"]) {
        const node = byId(id);
        if (node) node.hidden = true;
      }
      if (typeof this._docClearSaveSummary === "function") this._docClearSaveSummary(); // OA-47: the lists, keeping their containers
      for (const id of ["imgdesc-doc-reload-line", "imgdesc-doc-gone-body"]) {
        const node = byId(id);
        if (node) node.textContent = "";
      }
      if (typeof this._docClearCopyLine === "function") this._docClearCopyLine(); // OA-52
      // OA-6g: the save-warning line goes with the document.
      if (typeof this._docClearSaveWarning === "function") this._docClearSaveWarning();
      setBusy(byId("imgdesc-doc-save"), false);
      const cards = byId("imgdesc-doc-cards");
      if (cards) cards.textContent = "";
      this._docContextReset();
      // OA-7c: the notes go with the document, and the panel is closed again for the next one.
      this._docNotesClear();
      const notesPanel = byId(NOTES_ID.PANEL);
      if (notesPanel) {
        notesPanel.hidden = true;
        notesPanel.open = false;
      }
      this._docSyncEntry();

      // resetForNewImage clears the picture and puts focus on the image file input.
      this.resetForNewImage();
      logInfo("Document closed");
    },
  };

  // ============================================================================
  // MIX INTO CONTROLLER
  // ============================================================================

  if (window.ImageDescriberController) {
    // Ruling 32: with a document open, the existing "Analysis complete. The image buttons..." line is not spoken for each
    // picture. The plain journey (no document) passes straight through to the original method, unchanged.
    const plainAnnounceStatus = window.ImageDescriberController.announceStatus;
    if (typeof plainAnnounceStatus === "function") {
      methods.announceStatus = function announceStatus(message, ...rest) {
        if (this._doc && message === ANALYSIS_COMPLETE_LINE) return undefined;
        return plainAnnounceStatus.call(this, message, ...rest);
      };
    }
    Object.assign(window.ImageDescriberController, methods);
    window.ImageDescriberController.DOCUMENT_VIEW = VIEW;
    // OA-4d (ruling 33): the "Choose a Word file" entry is on from the start. It fetches nothing until a file is chosen.
    window.ImageDescriberController.enableDocumentEntry();
    logInfo("Document panel methods loaded");
  } else {
    logError("ImageDescriberController not found — document methods not loaded");
  }
})();
