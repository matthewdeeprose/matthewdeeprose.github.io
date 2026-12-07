/**
 * ═══════════════════════════════════════════════════════════════
 * IMAGE DESCRIBER CONTROLLER — DOCUMENT SUB-MODULE (OA-2)
 * ═══════════════════════════════════════════════════════════════
 *
 * The document panel: open a Word or PowerPoint file, list its pictures as
 * cards, describe one at a time through the ordinary journey, keep the
 * result, write alt text by hand, or mark a picture decorative. Everything
 * is held in memory; nothing is saved to a file here (export is OA-4d).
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

  /** What the status line of a card can say (design section 2). */
  const STATUS = Object.freeze({
    NONE: "No alt text",
    HAS: "Has alt text",
    DESCRIBED: "Described",
    EDITED: "Edited",
    DECORATIVE: "Decorative",
  });

  const FILTER = Object.freeze({ ALL: "all", TODO: "todo", DONE: "done" });

  /** The files loaded the first time a document is chosen, in this order. */
  const OFFICE_LOAD_ORDER = Object.freeze([
    { src: "office-files/office-package.js", ready: () => !!(window.OfficeFiles && typeof window.OfficeFiles.open === "function") },
    { src: "office-files/office-pictures.js", ready: () => !!(window.OfficeFiles && typeof window.OfficeFiles.pictures === "function") },
  ]);

  const DOCUMENT_EXTENSION = /\.(docx|pptx)$/i;
  const PPTX_EXTENSION = /\.pptx$/i;

  /** The picture types the existing journey accepts as they are; anything else goes through a canvas as PNG. */
  const PASS_THROUGH_MIMES = Object.freeze(["image/jpeg", "image/png", "image/webp"]);
  const EXTENSION_BY_MIME = Object.freeze({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" });
  const PNG_MIME = "image/png";
  const GIF_MIME = "image/gif";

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
  });

  const WORDS = Object.freeze({
    NOT_SHOWN: "This kind of picture cannot be shown here",
    NOT_DESCRIBABLE: "This picture cannot be described here",
    GROUP: "Inside a group",
    ANIMATED: "Animated: only the first frame is described",
    CUT_OFF: "The description was cut off",
    NO_ALT_SECTION:
      "This model did not write a separate alt text. Write one here, or describe the picture again with a cloud model.",
    CLOSE_CONFIRM: "Close this document? Your descriptions have not been saved to a file.",
    READ_FAILED: "This picture could not be read from the file.",
    OPEN_FAILED: "This file could not be opened. Choose a Word (.docx) or PowerPoint (.pptx) file and try again.",
    NOT_A_DOCUMENT: "Choose a Word (.docx) or PowerPoint (.pptx) file.",
    LOAD_FAILED: "The document tools could not be loaded. Nothing has changed.",
    EMPTY_ALT: "Write some alt text, or mark the picture decorative.",
  });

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
        await loadScript(file.src);
        if (!file.ready()) throw new Error(`${file.src} loaded but did not publish what was expected`);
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
      const entry = byId("imgdesc-doc-entry");
      if (entry && !this._doc) entry.hidden = false;
      return true;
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
          if (file) this.openDocument(file);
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
      const use = byId("imgdesc-doc-use");
      if (use) use.addEventListener("click", () => this.useForThisPicture());

      const filter = byId("imgdesc-doc-filter");
      if (filter) {
        filter.addEventListener("click", (e) => {
          const button = e.target.closest("button[data-doc-filter]");
          if (button) this._docSetFilter(button.getAttribute("data-doc-filter"));
        });
      }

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
      for (const id of ["imgdesc-generate", "imgdesc-regenerate", "imgdesc-redescribe"]) {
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
        try {
          const bytes = await file.arrayBuffer();
          pkg = await window.OfficeFiles.open(bytes);
          listing = await window.OfficeFiles.pictures(pkg);
        } catch (e) {
          logWarn("The file was refused:", e && e.code, e && e.message);
          notify("notifyError", refusalWords(e));
          return false;
        }

        this._docStart(file, pkg, listing);
        return true;
      } finally {
        setBusy(choose, false);
        if (chooseText) chooseText.textContent = previousText;
      }
    },

    _docStart(file, pkg, listing) {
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
        });
      });

      this._doc = {
        fileName: file.name,
        kind: PPTX_EXTENSION.test(file.name) ? "pptx" : "docx",
        pkg,
        pictures: listing.pictures,
        others: listing.others,
        counts: listing.counts,
        entries,
        byKey,
        view: VIEW.LIST,
        filter: FILTER.ALL,
        currentKey: null,
        pendingDetail: null,
        useShown: false,
        unsaved: false,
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

      this._docRenderAll();
      this.showDocumentView(VIEW.LIST);

      const heading = byId("imgdesc-doc-bar-heading");
      if (heading) heading.focus();
      this.announceStatus(this._docOpenedLine());
      logInfo("Document opened:", d.fileName, listing.counts);
    },

    _docOpenedLine() {
      const d = this._doc;
      const total = d.pictures.length;
      if (!total) return `${d.fileName} opened. It has no pictures to describe.`;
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
      const back = byId("imgdesc-doc-back");
      if (back) back.hidden = isList;

      const heading = byId("imgdesc-doc-bar-heading");
      if (heading) heading.textContent = d.fileName;

      const summary = byId("imgdesc-doc-bar-summary");
      if (summary) {
        summary.hidden = !isList;
        summary.textContent = this._docSummaryText();
      }

      const pictureHeading = byId("imgdesc-doc-bar-picture");
      if (pictureHeading) {
        const pic = d.currentKey ? d.byKey.get(d.currentKey) : null;
        pictureHeading.hidden = isList || !pic;
        pictureHeading.textContent = pic ? `Picture ${pic.number} of ${d.pictures.length}. ${placeWords(pic.place)}` : "";
      }

      const actions = byId("imgdesc-doc-result-actions");
      if (actions) actions.hidden = view !== VIEW.RESULT;
      const use = byId("imgdesc-doc-use");
      if (use) use.hidden = !d.useShown;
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
      if (e.source === "ai") return STATUS.DESCRIBED;
      return pic.alt ? STATUS.HAS : STATUS.NONE;
    },

    _docIsDone(pic, e) {
      const status = this._docStatusOf(pic, e);
      if (status === STATUS.HAS) return e.kept;
      return status !== STATUS.NONE;
    },

    _docCounts() {
      const d = this._doc;
      const total = d.pictures.length;
      const done = d.pictures.filter((p) => this._docIsDone(p, d.entries.get(p.key))).length;
      return { total, done, todo: total - done };
    },

    _docSummaryText() {
      const c = this._docCounts();
      const base = `${c.total} ${c.total === 1 ? "picture" : "pictures"}: ${c.done} done, ${c.todo} to do`;
      const cut = this._doc.counts && this._doc.counts.cut ? `. Only the first ${c.total} are listed` : "";
      return base + cut;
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
      body.appendChild(facts);

      body.appendChild(el("ul", { class: "imgdesc-doc-notes", "data-role": "notes" }));

      const actions = el("div", { class: "imgdesc-doc-actions", "data-role": "actions" });
      if (pic.canDescribe) actions.appendChild(actionButton("describe", "Describe this picture", n));
      actions.appendChild(actionButton("edit", "Edit by hand", n, { "aria-expanded": "false" }));
      actions.appendChild(actionButton("decorative", "Decorative", n, { "aria-pressed": "false" }));
      actions.appendChild(actionButton("keep", "Keep this alt text", n));
      body.appendChild(actions);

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

      set("status", status === STATUS.DECORATIVE ? "Decorative. No alt text will be written." : status);
      set("infile", pic.decorative ? "Marked decorative" : pic.alt || "none");
      set("newalt", e.source && e.alt ? e.alt : "");
      set("long", e.source ? (e.longDescription ? "yes" : "no") : "");
      const newRow = li.querySelector("[data-fact='newalt']");
      if (newRow) newRow.hidden = !(e.source && e.alt);
      const longRow = li.querySelector("[data-fact='long']");
      if (longRow) longRow.hidden = !e.source;

      const notes = li.querySelector("[data-role='notes']");
      if (notes) {
        notes.textContent = "";
        const add = (text) => notes.appendChild(el("li", null, text));
        if (pic.sameMediaAs) {
          const other = d.byKey.get(pic.sameMediaAs);
          if (other) add(`Same picture as picture ${other.number}`);
        }
        if (pic.inGroup) add(WORDS.GROUP);
        if (!pic.previewable) add(WORDS.NOT_SHOWN);
        else if (!pic.canDescribe) add(WORDS.NOT_DESCRIBABLE);
        if (pic.media && pic.media.mime === GIF_MIME && pic.canDescribe) add(WORDS.ANIMATED);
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
    },

    _docUpdateCard(key) {
      const d = this._doc;
      const li = this._docCardFor(key);
      if (!d || !li) return;
      this._docFillCard(li, d.byKey.get(key), d.entries.get(key));
      const summary = byId("imgdesc-doc-bar-summary");
      if (summary) summary.textContent = this._docSummaryText();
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
      this._docApplyFilter(null);
    },

    /** Hides cards the filter excludes. The pinned card (one just worked on) always stays, so focus is never lost to a hidden card. */
    _docApplyFilter(pinKey) {
      const d = this._doc;
      const cards = byId("imgdesc-doc-cards");
      if (!d || !cards) return;
      let shown = 0;
      Array.from(cards.children).forEach((li) => {
        const key = li.getAttribute("data-key");
        const done = this._docIsDone(d.byKey.get(key), d.entries.get(key));
        const match = d.filter === FILTER.ALL || (d.filter === FILTER.DONE ? done : !done);
        li.hidden = !(match || key === pinKey);
        if (!li.hidden) shown++;
      });

      document.querySelectorAll("#imgdesc-doc-filter button").forEach((b) => {
        b.setAttribute("aria-pressed", b.getAttribute("data-doc-filter") === d.filter ? "true" : "false");
      });

      const empty = byId("imgdesc-doc-list-empty");
      if (empty) {
        const none = d.pictures.length === 0;
        empty.hidden = shown > 0;
        empty.textContent = none ? "This file has no pictures to describe." : "No pictures here.";
      }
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
        img.src = url;
      } catch (e) {
        logWarn("Thumbnail failed for", key, e && e.message);
      }
    },

    /** Draws the picture to a small canvas and returns a blob URL. The full bytes are let go on return. */
    async _docMakeThumb(bytes, mime) {
      const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }));
      const scale = Math.min(1, THUMBNAIL_MAX_WIDTH_PX / bitmap.width);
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
      d.unsaved = true;
      this._docUpdateCard(key);
      // The button just pressed is now hidden, so focus goes to the card's heading.
      const li = this._docCardFor(key);
      this._docApplyFilter(key);
      const heading = li && li.querySelector("[data-role='heading']");
      if (heading) heading.focus();
    },

    // ------------------------------------------------------------------------
    // Edit by hand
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
        e.decorative = false;
        e.incomplete = false;
        e.kept = false;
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
      const name = `Picture ${pic.number} of ${d.pictures.length} from ${d.fileName}.${EXTENSION_BY_MIME[type]}`;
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
      d.currentKey = null;
      d.pendingDetail = null;
      d.useShown = false;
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
      e.decorative = false;
      e.kept = false;
      d.unsaved = true;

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
    // Leaving
    // ------------------------------------------------------------------------

    /** "Close document". With unsaved work it asks first; nothing is announced afterwards. */
    async closeDocument() {
      const d = this._doc;
      if (!d) return false;
      if (d.unsaved) {
        const ok = await window.safeConfirm(WORDS.CLOSE_CONFIRM, "Close document");
        if (!ok) {
          setTimeout(() => {
            const close = byId("imgdesc-doc-close");
            if (close) close.focus();
          }, MODAL_CLOSE_FOCUS_DELAY_MS);
          return false;
        }
        if (this._doc !== d) return false;
        this._docTearDown();
        setTimeout(() => {
          if (this.elements && this.elements.fileInput) this.elements.fileInput.focus();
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
      d.thumbs.forEach((url) => URL.revokeObjectURL(url));
      this._doc = null;

      const root = byId(ROOT_ID);
      if (root) {
        root.classList.remove(ROOT_CLASS);
        root.removeAttribute(VIEW_ATTRIBUTE);
      }
      for (const id of ["imgdesc-doc-bar", "imgdesc-doc-list", "imgdesc-doc-result-actions", "imgdesc-doc-others"]) {
        const node = byId(id);
        if (node) node.hidden = true;
      }
      const cards = byId("imgdesc-doc-cards");
      if (cards) cards.textContent = "";
      const entry = byId("imgdesc-doc-entry");
      if (entry) entry.hidden = !this._docEntryEnabled;

      // resetForNewImage clears the picture and puts focus on the image file input.
      this.resetForNewImage();
      logInfo("Document closed");
    },
  };

  // ============================================================================
  // MIX INTO CONTROLLER
  // ============================================================================

  if (window.ImageDescriberController) {
    Object.assign(window.ImageDescriberController, methods);
    window.ImageDescriberController.DOCUMENT_VIEW = VIEW;
    logInfo("Document panel methods loaded");
  } else {
    logError("ImageDescriberController not found — document methods not loaded");
  }
})();
