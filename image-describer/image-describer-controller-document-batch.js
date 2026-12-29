/**
 * ═══════════════════════════════════════════════════════════════
 * IMAGE DESCRIBER CONTROLLER — DESCRIBE ALL (OA-22vb)
 * ═══════════════════════════════════════════════════════════════
 *
 * "Describe all" in Part 2 of the Word and PowerPoint document panel. One picture
 * at a time, in list order, from the list view, through the silent request core
 * (_describeRequest, createBatchEmbed, buildUserPromptFrom: OA-22v0b and OA-22v0c).
 * It never calls generate(), describeDocumentPicture(), handleFileSelect() or
 * handleTextChoice(), so the picture view, its focus, its toasts and its speech
 * are not touched. Text detection and colour analysis are skipped (analysis: null);
 * no layout fix and no verification run, so the price is requests times the page's
 * own estimate and nothing else.
 *
 * Each reply is stored through _docStoreDescription with { checked: false }, so the
 * card reads "Described, not checked yet". A picture that repeats an earlier one is
 * copied, not sent.
 *
 * While the run goes, a window (OA-22y) shows how far it is: a count of PICTURES
 * done, a Stop button and one row per picture, each with an icon and a status word.
 * It closes by itself when the run ends, and focus goes to the finish line.
 *
 * Speech is two things only: the window's own title when it opens, and the finish
 * line, which is read because focus moves to it. Nothing in the window is a live
 * region and no line is announced. Per-picture progress is seen, not spoken.
 *
 * Mixed into window.ImageDescriberController via Object.assign.
 * Must load AFTER image-describer-controller-document-save.js.
 *
 * VERSION: 1.1.0
 * DATE: 22 December 2026
 * PHASE: OA-22y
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
      console.error(`[IDC-DescribeAll] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[IDC-DescribeAll] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[IDC-DescribeAll] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[IDC-DescribeAll] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const ID = Object.freeze({
    BLOCK: "imgdesc-batch-block",
    SUMMARY: "imgdesc-batch-summary",
    BUTTON: "imgdesc-batch-button",
    INCLUDE: "imgdesc-batch-include-existing",
    FINISH: "imgdesc-batch-finish",
  });

  /** The entry sources that mean a picture already has work from this session. */
  const SESSION_SOURCES = Object.freeze(["ai", "hand"]);
  const SOURCE_AI = "ai";
  const ROUTE_CLOUD = "cloud";
  const CONFIRM_TITLE = "Describe all";
  const STOP_LABEL = Object.freeze({ IDLE: "Stop describing", STOPPING: "Stopping…" });
  /** The status word of one picture's row. */
  const ROW_WORDS = Object.freeze({
    WAITING: "Waiting",
    DESCRIBING: "Describing",
    DESCRIBED: "Described",
    COPIED: "Copied from picture",
    FAILED: "Could not be described",
    NOT_SENT: "Not sent",
  });
  const ROW_STATE = Object.freeze({
    WAITING: "waiting",
    DESCRIBING: "describing",
    DESCRIBED: "described",
    COPIED: "copied",
    FAILED: "failed",
    NOT_SENT: "not-sent",
  });
  /** A decorative icon beside the status word; never the only sign of the state. */
  const ROW_ICONS = Object.freeze({
    waiting: "hourglass",
    describing: "refresh",
    described: "checkCircle",
    copied: "duplicate",
    failed: "error",
    "not-sent": "minusCircle",
  });
  /** The longest the run waits for the window to say it has closed (the close animation is 200 ms). */
  const WINDOW_CLOSE_LIMIT_MS = 1000;
  /** The error classes that stop the run at once: a key or credit problem repeats for every picture. */
  const STOP_CLASSES = Object.freeze(["AUTH", "QUOTA"]);
  /** Failures in a row that stop the run by itself. */
  const MAX_FAILURES_IN_ROW = 3;
  /**
   * How long the run waits after the confirm box answers before it speaks and starts. The box's close and the focus
   * restore take about this long (the same figure as setup-tool.js MODAL_CLOSE_ANNOUNCE_DELAY_MS and the document
   * controller's MODAL_CLOSE_FOCUS_DELAY_MS), and a write inside that window is swallowed.
   */
  const MODAL_CLOSE_SETTLE_MS = 350;
  /** How a run ended. */
  const ENDING = Object.freeze({ DONE: "done", STOPPED: "stopped", FAILED_IN_A_ROW: "failed-in-a-row", KEY_OR_CREDIT: "key-or-credit", CLOSED: "closed" });
  const WORDS = Object.freeze({
    LOCAL: "Describe all needs a cloud model. Choose one with Change model, then try again.",
    SKIPPED: "Text detection and colour analysis are skipped.",
    NOT_CHECKED: "Each description is marked not checked yet.",
    CHECK_BEFORE_SAVE: "They are marked not checked yet. Check each one before you save.",
    CHECK_BEFORE_SAVE_ONE: "It is marked not checked yet. Check it before you save.",
  });
  /**
   * The two lines the shared OpenRouter client says through the shared announcer on every NON-streaming request, which is
   * the only form under reduced motion. They would add a spoken line per picture to a run that is ruled to say two things,
   * so they are dropped, by exact text, while a Describe all run is going and never otherwise. The single-picture journey
   * says them as it always has. Measured 21 December 2026, reduced-motion suite: two "Sending request to API..." lines in
   * a two-request run, and "Retrieved response from cache" when the same pictures were described again.
   */
  const SHARED_CLIENT_LINES = Object.freeze(["Sending request to API...", "Retrieved response from cache"]);
  const MIN_SHOWN_COST = 0.01;
  const COST_DECIMALS = 2;

  const byId = (id) => document.getElementById(id);
  const plural = (n, one, many) => (n === 1 ? one : many);
  const pictures = (n) => `${n} ${plural(n, "picture", "pictures")}`;

  function notify(kind, message, options) {
    const fn = window[kind];
    if (typeof fn === "function") return fn(message, options);
    logWarn(`${kind} is not available; message not shown:`, message);
    return undefined;
  }

  function formatMoney(usd) {
    if (usd < MIN_SHOWN_COST) return "less than $0.01";
    return `$${usd.toFixed(COST_DECIMALS)}`;
  }

  /** "5", "5 and 7", "5, 7 and 9". */
  function joinNumbers(numbers) {
    if (numbers.length < 2) return numbers.join("");
    return `${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function make(tag, attrs, text) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** The card's own heading names the picture; "Picture N" when there is no card. */
  function rowLabel(pic) {
    const card = document.querySelector(`#imgdesc-doc-cards > li[data-key="${CSS.escape(pic.key)}"] [data-role="heading"]`);
    const name = card && card.textContent.trim();
    return name || `Picture ${pic.number}`;
  }

  /** One row, "Waiting". The hidden comma keeps the label and the status apart when read. */
  function makeRow(pic) {
    const row = make("li", { class: "imgdesc-batch-row", "data-status": ROW_STATE.WAITING, "data-key": pic.key });
    row.appendChild(make("span", { class: "imgdesc-batch-icon", "aria-hidden": "true", "data-icon": ROW_ICONS.waiting }));
    const words = make("span", { class: "imgdesc-batch-words" });
    words.appendChild(make("span", { class: "imgdesc-batch-label" }, rowLabel(pic)));
    words.appendChild(make("span", { class: "visually-hidden" }, ", "));
    words.appendChild(make("span", { class: "imgdesc-batch-status" }, ROW_WORDS.WAITING));
    row.appendChild(words);
    return row;
  }

  /** Keeps a row in view inside the list, without moving focus and without any animated scroll. */
  function keepInView(box, row) {
    const outer = box.getBoundingClientRect();
    const inner = row.getBoundingClientRect();
    if (inner.top < outer.top) box.scrollTop += inner.top - outer.top;
    else if (inner.bottom > outer.bottom) box.scrollTop += inner.bottom - outer.bottom;
  }

  /**
   * Builds the window's body. Nothing in it is a live region and no description points at text that changes.
   * @returns {{ body: HTMLElement, count: HTMLElement, stop: HTMLElement, list: HTMLElement, rows: Map<string, HTMLElement> }}
   */
  function buildWindowBody(plan, onStop) {
    const body = make("div", { class: "imgdesc-batch-window" });
    const count = make("p", { class: "imgdesc-batch-count" });
    const stop = make("button", { type: "button", class: "secondary-button imgdesc-batch-stop" }, STOP_LABEL.IDLE);
    stop.addEventListener("click", onStop);
    // A named, focusable box so a keyboard can scroll a long list.
    const box = make("div", { class: "imgdesc-batch-scroll", role: "region", "aria-label": "Pictures", tabindex: "0" });
    const list = make("ol", { class: "imgdesc-batch-list" });
    const rows = new Map();
    for (const item of plan.items) {
      const row = makeRow(item.pic);
      rows.set(item.pic.key, row);
      list.appendChild(row);
    }
    box.appendChild(list);
    body.appendChild(count);
    body.appendChild(stop);
    body.appendChild(box);
    // Tab wraps between the window's two stops here, because the shared trap takes the modal's hidden dismiss button for
    // the last control: Tab from the list left the window, and Shift+Tab from Stop did nothing.
    body.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const next = event.shiftKey && event.target === stop ? box : !event.shiftKey && event.target === box ? stop : null;
      if (!next) return;
      event.preventDefault();
      event.stopPropagation();
      next.focus();
    });
    return { body, count, stop, box, rows };
  }

  // ============================================================================
  // METHODS
  // ============================================================================

  const methods = {
    /**
     * The earlier picture this one repeats, found the way "Use picture N's description" finds it, but without asking
     * whether that picture has a description yet (it may be about to get one in this run).
     * @returns {Object|null} The earlier picture, or null
     */
    _docBatchTwin(pic) {
      const d = this._doc;
      let other = pic.sameMediaAs ? d.byKey.get(pic.sameMediaAs) : null;
      if (!other && d.contentSame.has(pic.key)) other = d.pictures[d.contentSame.get(pic.key) - 1];
      if (!other || other.key === pic.key || other.number >= pic.number) return null;
      return other;
    },

    /**
     * Which pictures the run covers, and which of them are copied. Pure: reads the open document and the tick box.
     * @returns {{ items: Array<{pic: Object, copyFrom: (string|null)}>, requests: number, copies: number }}
     */
    _docBatchPlan() {
      const d = this._doc;
      const include = !!(byId(ID.INCLUDE) && byId(ID.INCLUDE).checked);
      const wanted = d.pictures.filter((pic) => {
        const e = d.entries.get(pic.key);
        if (!pic.canDescribe || !e || e.decorative) return false;
        if (SESSION_SOURCES.includes(e.source)) return false;
        if (!pic.alt) return true;
        return include && !e.kept;
      });
      const inRun = new Set(wanted.map((pic) => pic.key));
      const items = wanted.map((pic) => {
        const twin = this._docBatchTwin(pic);
        let copyFrom = null;
        if (twin) {
          const from = d.entries.get(twin.key);
          const describedAlready = !!from && from.source === SOURCE_AI && !!from.rawMarkdown;
          if (inRun.has(twin.key) || describedAlready) copyFrom = twin.key;
        }
        return { pic, copyFrom };
      });
      const copies = items.filter((item) => item.copyFrom).length;
      return { items, requests: items.length - copies, copies };
    },

    /** The page's own estimate for the selected model, times the requests. Null when the page has no estimate. */
    _docBatchPrice(requests) {
      const breakdown = typeof this.getCostBreakdown === "function" ? this.getCostBreakdown() : null;
      if (!breakdown || breakdown.error || !breakdown.calculatedCosts) return null;
      const details = typeof this.getSelectedModelDetails === "function" ? this.getSelectedModelDetails() : null;
      const full = (details && details.name) || (breakdown.model && breakdown.model.name) || "";
      const paren = full.lastIndexOf(" (");
      const name = paren > 0 ? full.substring(0, paren).trim() : full.trim();
      return { usd: breakdown.calculatedCosts.totalCostUSD * requests, model: name };
    },

    _docBatchSummaryText(plan) {
      const n = plan.items.length;
      const include = !!(byId(ID.INCLUDE) && byId(ID.INCLUDE).checked);
      const lead = include ? `${pictures(n)} will be described.` : `${pictures(n)} ${plural(n, "has", "have")} no alt text.`;
      const copies = plan.copies
        ? ` (${plan.copies} ${plural(plan.copies, "repeats", "repeat")} an earlier picture and ${plural(plan.copies, "is", "are")} copied)`
        : "";
      const them = plural(n, "it", "them");
      if (plan.requests === 0) return `${lead} Describing ${them} sends no requests${copies}.`;
      const price = this._docBatchPrice(plan.requests);
      const cost = price ? `, about ${formatMoney(price.usd)}${price.model ? ` with ${price.model}` : ""}` : "";
      return `${lead} Describing ${them} sends ${plan.requests} ${plural(plan.requests, "request", "requests")}${copies}${cost}.`;
    },

    _docBatchConfirmText(plan) {
      const n = plan.items.length;
      const copies = plan.copies
        ? ` (${plan.copies} ${plural(plan.copies, "repeats", "repeat")} an earlier picture and ${plural(plan.copies, "is", "are")} copied)`
        : "";
      const price = plan.requests ? this._docBatchPrice(plan.requests) : null;
      const cost = price ? `, about ${formatMoney(price.usd)}${price.model ? ` with ${price.model}` : ""}` : "";
      const sends = plan.requests === 0 ? "This sends no requests" : `This sends ${plan.requests} ${plural(plan.requests, "request", "requests")}`;
      return `Describe ${pictures(n)}? ${sends}${copies}${cost}. ${WORDS.SKIPPED} ${WORDS.NOT_CHECKED}`;
    },

    /** Binds the block's own controls once. Safe to call again. */
    _docBatchBind() {
      const button = byId(ID.BUTTON);
      if (button && !button._docBatchBound) {
        button._docBatchBound = true;
        button.addEventListener("click", () => {
          if (!this._docBatch) this.describeAll();
        });
      }
      const include = byId(ID.INCLUDE);
      if (include && !include._docBatchBound) {
        include._docBatchBound = true;
        include.addEventListener("change", () => this._docBatchRefresh());
      }
      const selector = this.elements && this.elements.modelSelector;
      if (selector && !selector._docBatchBound) {
        selector._docBatchBound = true;
        selector.addEventListener("change", () => this._docBatchRefresh());
      }
    },

    /**
     * Shows the block with its summary when the run has at least one picture, and hides all of it otherwise. Called
     * whenever a card's state changes. While a run is going it leaves the block alone.
     * A later refresh (the person changed something) also puts the last run's finish line away.
     */
    _docBatchRefresh() {
      const block = byId(ID.BLOCK);
      if (!block) return;
      this._docBatchBind();
      const d = this._doc;
      const finish = byId(ID.FINISH);
      if (!d) {
        this._docBatchSetRunning(false);
        block.hidden = true;
        if (finish) {
          finish.hidden = true;
          finish.textContent = "";
        }
        return;
      }
      if (this._docBatch || this._docBatchStarting) return;
      if (this._docBatchFinishing) return;
      if (finish && !finish.hidden) {
        finish.hidden = true;
        finish.textContent = "";
      }
      const plan = this._docBatchPlan();
      block.hidden = plan.items.length === 0;
      if (plan.items.length === 0) return;
      const summary = byId(ID.SUMMARY);
      const text = this._docBatchSummaryText(plan);
      if (summary && summary.textContent !== text) summary.textContent = text;
    },

    /** The shared form values of the page, with this one picture's own document notes and no analysis. */
    async _docBatchInputsFor(key) {
      const inputs = this._userPromptInputsFromPage();
      inputs.documentPictureNotes = await this._docBatchNotesFor(key);
      inputs.analysis = null;
      inputs.hasCorrections = false;
      inputs.correctedAnalysis = null;
      inputs.ranBeforeOcr = false;
      return inputs;
    },

    /**
     * The document notes this picture sends, worked out the way the picture view works them out (_docNotesFill and
     * _docNotesSync) but without writing the box or the slot. Null while the notes are not sent to the model.
     */
    async _docBatchNotesFor(key) {
      const d = this._doc;
      const OF = window.OfficeFiles;
      const job = window.ImageDescriberDocumentJob;
      if (!d || !job || !this._docNotesSentToModel()) return null;
      let block = "";
      if (d.notesEdits.has(key)) {
        block = d.notesEdits.get(key);
      } else {
        try {
          const entries = await this._docNotesEntries();
          const entry = entries && entries.get(key);
          if (entry && OF) block = OF.pictureContextBlock(entry);
        } catch (e) {
          logWarn("What the file says about this picture could not be read:", e && e.message);
        }
      }
      return job.buildSection({ kind: d.kind, notes: block }) || null;
    },

    /** The press of "Describe all": checks, the confirm box, then the run. */
    async describeAll() {
      const d = this._doc;
      if (!d || this._docBatch || this._docBatchStarting) return false;
      const button = byId(ID.BUTTON);
      const plan = this._docBatchPlan();
      if (plan.items.length === 0) return false;

      this._docBatchStarting = true;
      try {
        const route = await this._docContextRoute();
        if (this._doc !== d) return false;
        if (route.route !== ROUTE_CLOUD) {
          notify("notifyWarning", WORDS.LOCAL, { duration: 0 });
          return false;
        }

        const ok = await window.safeConfirm(this._docBatchConfirmText(plan), CONFIRM_TITLE, { returnFocusTo: () => button });
        if (!ok) {
          // The box puts focus back on the button; this is the backstop for a box that does not.
          setTimeout(() => {
            if (button && this._doc === d && document.activeElement !== button) button.focus();
          }, MODAL_CLOSE_SETTLE_MS);
          return false;
        }
        if (this._doc !== d) return false;
      } finally {
        this._docBatchStarting = false;
      }

      return this._docBatchRun(d, plan);
    },

    /** Stops the run: the one in flight is dropped, everything already stored stays. */
    _docBatchStop() {
      const run = this._docBatch;
      if (!run || run.stopRequested) return;
      run.stopRequested = true;
      this._docBatchShowStopping(run);
      run.abort.abort();
      const embed = run.embed;
      try {
        if (embed && embed.isStreaming && typeof embed.cancelStreaming === "function") embed.cancelStreaming("User cancelled");
        else if (embed && typeof embed.getAbortController === "function") {
          const controller = embed.getAbortController();
          if (controller) controller.abort();
        }
      } catch (e) {
        logWarn("The request in flight could not be cancelled:", e && e.message);
      }
    },

    /** Called when the document goes: the run stops and nothing more is written to the page. */
    _docBatchAbandon() {
      const run = this._docBatch;
      if (run) {
        run.closed = true;
        this._docBatchStop();
        this._docBatchCloseWindow(run);
      }
      this._docBatchStarting = false;
    },

    _docBatchSetRunning(running) {
      const button = byId(ID.BUTTON);
      if (!button) return;
      if (running) button.setAttribute("aria-busy", "true");
      else button.removeAttribute("aria-busy");
    },

    /** Opens the progress window over the page. Returns nothing; the window is kept on the run. */
    _docBatchOpenWindow(run, plan) {
      const view = buildWindowBody(plan, () => this._docBatchStop());
      let closed;
      view.closed = new Promise((resolve) => {
        closed = resolve;
      });
      view.total = plan.items.length;
      const modal = new window.UniversalModal.Modal({
        title: `Describing ${pictures(plan.items.length)}`,
        content: view.body,
        className: "imgdesc-batch-modal",
        closeOnOverlayClick: false,
        returnFocusTo: () => byId(ID.FINISH),
        onClose: () => closed(),
      });
      view.modal = modal;
      run.view = view;
      this._docBatchShowCount(run);
      modal.open();
      window.IconLibrary?.populateIcons?.(view.body);
    },

    /** "N of M pictures done", counting pictures: stored, copied and failed all count. */
    _docBatchShowCount(run) {
      if (!run.view) return;
      const done = run.sent + run.copied + run.failed.length;
      const text = `${done} of ${run.view.total} ${plural(run.view.total, "picture", "pictures")} done`;
      if (run.view.count.textContent !== text) run.view.count.textContent = text;
    },

    /** One row's status word, its data-status and its icon; a changed icon is repopulated. */
    _docBatchSetRow(run, key, state, words) {
      const row = run.view && run.view.rows.get(key);
      if (!row) return;
      row.dataset.status = state;
      const status = row.querySelector(".imgdesc-batch-status");
      if (status.textContent !== words) status.textContent = words;
      const icon = row.querySelector(".imgdesc-batch-icon");
      if (icon.getAttribute("data-icon") !== ROW_ICONS[state]) {
        icon.setAttribute("data-icon", ROW_ICONS[state]);
        window.IconLibrary?.populateIcons?.(icon);
      }
      if (state === ROW_STATE.DESCRIBING) keepInView(run.view.box, row);
    },

    /** The rows that never ran. A row already being described keeps its word: that picture was sent. */
    _docBatchMarkNotSent(run) {
      if (!run.view) return;
      for (const [key, row] of run.view.rows) {
        if (row.dataset.status === ROW_STATE.WAITING) this._docBatchSetRow(run, key, ROW_STATE.NOT_SENT, ROW_WORDS.NOT_SENT);
      }
    },

    /** Stop pressed: the button says so and stays focusable, and what will not run says so. */
    _docBatchShowStopping(run) {
      if (!run.view) return;
      run.view.stop.textContent = STOP_LABEL.STOPPING;
      run.view.stop.setAttribute("aria-disabled", "true");
      this._docBatchMarkNotSent(run);
    },

    /** Closes the window through its own instance. Resolves when it has gone. Safe to call more than once. */
    _docBatchCloseWindow(run) {
      const view = run.view;
      if (!view) return Promise.resolve();
      if (!view.closing) {
        view.closing = true;
        view.modal.close();
      }
      return Promise.race([view.closed, sleep(WINDOW_CLOSE_LIMIT_MS)]);
    },

    /** Stores a repeat from the picture it repeats. Returns false when that picture was never stored. */
    _docBatchCopy(item) {
      const d = this._doc;
      const from = d.entries.get(item.copyFrom);
      if (!from || from.source !== SOURCE_AI || !from.rawMarkdown) return false;
      this._docStoreDescription(item.pic.key, from.rawMarkdown, { path: ROUTE_CLOUD, cutOff: from.cutOff }, { checked: false });
      return true;
    },

    /** The run itself. Resolves true once it has ended and said so. */
    async _docBatchRun(d, plan) {
      const run = {
        stopRequested: false,
        closed: false,
        abort: new AbortController(),
        embed: null,
        sent: 0,
        copied: 0,
        failed: [],
        failuresInRow: 0,
        ending: ENDING.DONE,
      };
      this._docBatch = run;
      this._docBatchSetRunning(true);

      try {
        // The box has closed and focus is back on the button after about this long; open the window then, and start.
        // Opening the window is what tells the person the run has begun: nothing is announced.
        await sleep(MODAL_CLOSE_SETTLE_MS);
        const button = byId(ID.BUTTON);
        if (button && this._doc === d && document.activeElement !== button) button.focus();
        if (this._doc === d && !run.closed) this._docBatchOpenWindow(run, plan);
        await this._docBatchRunItems(d, plan, run);

        if (run.closed || this._doc !== d) return false;
        if (run.stopRequested && run.ending === ENDING.DONE) run.ending = ENDING.STOPPED;
        await this._docBatchFinish(d, plan, run);
        return true;
      } finally {
        // Every ending leaves no window behind, whatever threw.
        await this._docBatchCloseWindow(run);
        this._docBatchSetRunning(false);
        if (this._docBatch === run) this._docBatch = null;
      }
    },

    /** Works through the plan, updating the window as it goes. A thrown error ends the run, never the window. */
    async _docBatchRunItems(d, plan, run) {
      try {
        run.embed = this.createBatchEmbed();
        const systemPrompt = this.buildSystemPrompt();
        const handled = new Set();
        const copied = (item) => {
          const from = d.byKey.get(item.copyFrom);
          this._docBatchSetRow(run, item.pic.key, ROW_STATE.COPIED, `${ROW_WORDS.COPIED} ${from.number}`);
        };
        const failed = (item) => {
          run.failed.push(item.pic.number);
          this._docBatchSetRow(run, item.pic.key, ROW_STATE.FAILED, ROW_WORDS.FAILED);
        };

        // A repeat is copied straight after the picture it repeats is stored, and so is a repeat of that repeat.
        const copyDependents = (sourceKey) => {
          for (const dependent of plan.items) {
            if (dependent.copyFrom !== sourceKey || handled.has(dependent.pic.key)) continue;
            const entry = d.entries.get(dependent.pic.key);
            if (!entry || SESSION_SOURCES.includes(entry.source)) continue;
            if (!this._docBatchCopy(dependent)) continue;
            handled.add(dependent.pic.key);
            run.copied += 1;
            copied(dependent);
            this._docBatchShowCount(run);
            this._docUpdateCard(dependent.pic.key);
            copyDependents(dependent.pic.key);
          }
        };

        for (const item of plan.items) {
          if (run.stopRequested || this._doc !== d) break;
          const key = item.pic.key;
          if (handled.has(key)) continue;
          const e = d.entries.get(key);
          // The person described or edited this picture while the run was going: their work is not overwritten.
          if (!e || SESSION_SOURCES.includes(e.source)) continue;

          if (item.copyFrom) {
            // Reached only when its source was never stored in this run (a failure), or was described before it began.
            if (this._docBatchCopy(item)) {
              handled.add(key);
              run.copied += 1;
              copied(item);
              this._docBatchShowCount(run);
              this._docUpdateCard(key);
              copyDependents(key);
            } else {
              failed(item);
              this._docBatchShowCount(run);
            }
            continue;
          }

          this._docBatchSetRow(run, key, ROW_STATE.DESCRIBING, ROW_WORDS.DESCRIBING);
          const outcome = await this._docBatchSendOne(d, run, item, systemPrompt);
          if (this._doc !== d || run.closed) break;
          if (outcome === "stored") {
            run.sent += 1;
            run.failuresInRow = 0;
            handled.add(key);
            this._docBatchSetRow(run, key, ROW_STATE.DESCRIBED, ROW_WORDS.DESCRIBED);
            this._docBatchShowCount(run);
            this._docUpdateCard(key);
            copyDependents(key);
          } else if (outcome === "cancelled") {
            break;
          } else if (outcome === "skipped") {
            continue;
          } else {
            failed(item);
            this._docBatchShowCount(run);
            run.failuresInRow += 1;
            if (outcome === "key-or-credit") {
              run.ending = ENDING.KEY_OR_CREDIT;
              break;
            }
            if (run.failuresInRow >= MAX_FAILURES_IN_ROW) {
              run.ending = ENDING.FAILED_IN_A_ROW;
              break;
            }
          }
        }
      } catch (error) {
        logError("Describe all stopped:", error);
        run.ending = ENDING.FAILED_IN_A_ROW;
      }
      this._docBatchMarkNotSent(run);
    },

    /**
     * Sends one picture through the request core and stores the reply. Returns "stored", "cancelled", "skipped", "failed" or
     * "key-or-credit". Nothing here touches the picture view.
     */
    async _docBatchSendOne(d, run, item, systemPrompt) {
      const key = item.pic.key;
      let file;
      try {
        file = await this._docPictureFile(item.pic);
      } catch (e) {
        logWarn("Picture could not be read:", key, e && e.message);
        return "failed";
      }
      if (this._doc !== d || run.stopRequested) return "cancelled";

      let userPrompt;
      try {
        userPrompt = this.buildUserPromptFrom(await this._docBatchInputsFor(key)).prompt;
      } catch (e) {
        logWarn("The prompt could not be built:", key, e && e.message);
        return "failed";
      }
      if (this._doc !== d || run.stopRequested) return "cancelled";

      let result;
      try {
        result = await this._describeRequest({
          embed: run.embed,
          file,
          systemPrompt,
          userPrompt,
          streaming: false,
          signal: run.abort.signal,
        });
      } catch (error) {
        if (run.stopRequested) return "cancelled";
        // A picture that fails is skipped and named, so the reason is kept in the console for whoever looks.
        logWarn("Describe all: a picture could not be described:", item.pic.number, error && error.name, error && error.message);
        return this._docBatchClassify(error);
      }
      if (this._doc !== d) return "cancelled";
      if (result.cancelled || run.stopRequested) return "cancelled";
      if (result.failure) return "failed";

      const e = d.entries.get(key);
      if (!e || SESSION_SOURCES.includes(e.source)) return "skipped";
      this._docStoreDescription(key, result.text, { path: ROUTE_CLOUD, cutOff: result.cutOff }, { checked: false });
      return "stored";
    },

    /** A thrown error is classified before it is handled. A key or credit problem would repeat for every picture. */
    _docBatchClassify(error) {
      try {
        const classifier = window.errorClassification;
        const classification = classifier && typeof classifier.classifyError === "function" ? classifier.classifyError(error, { feature: "describe-all" }) : null;
        if (classification && STOP_CLASSES.includes(classification.category)) return "key-or-credit";
      } catch (e) {
        logWarn("The error could not be classified:", e && e.message);
      }
      return "failed";
    },

    _docBatchFinishText(plan, run) {
      const stored = run.sent + run.copied;
      const parts = [];
      if (stored === 0) {
        parts.push("No pictures were described.");
      } else {
        const how = run.copied ? `: ${run.sent} sent, ${run.copied} copied` : "";
        parts.push(`Described ${pictures(stored)}${how}.`);
        parts.push(stored === 1 ? WORDS.CHECK_BEFORE_SAVE_ONE : WORDS.CHECK_BEFORE_SAVE);
      }
      if (run.failed.length) {
        const label = run.failed.length === 1 ? "Picture" : "Pictures";
        parts.push(`${label} ${joinNumbers(run.failed)} could not be described.`);
      }
      if (run.ending === ENDING.STOPPED) parts.push(`Stopped after ${stored} of ${plan.items.length}.`);
      if (run.ending === ENDING.FAILED_IN_A_ROW) parts.push(`Stopped because ${MAX_FAILURES_IN_ROW} pictures in a row failed.`);
      if (run.ending === ENDING.KEY_OR_CREDIT) parts.push("Stopped: there is a problem with your sign-in, your key or your credit, so no more were sent.");
      return parts.join(" ");
    },

    /**
     * Puts the block away, shows the finish line and closes the window. The window's close returns focus to the finish
     * line, and that focus move is what reads it: no announcement. The line is filled and shown BEFORE the close, because
     * a hidden element cannot take focus and under reduced motion the close happens at once.
     */
    async _docBatchFinish(d, plan, run) {
      this._docBatchFinishing = true;
      try {
        const finish = byId(ID.FINISH);
        const block = byId(ID.BLOCK);
        this._docBatchSetRunning(false);
        if (finish) {
          finish.textContent = this._docBatchFinishText(plan, run);
          finish.hidden = false;
        }
        if (block) block.hidden = true;
        const summary = byId(ID.SUMMARY);
        if (summary) summary.textContent = "";
        await this._docBatchCloseWindow(run);
        logInfo("Describe all ended:", run.ending, { sent: run.sent, copied: run.copied, failed: run.failed });
      } finally {
        this._docBatchFinishing = false;
      }
    },

    /** A plain snapshot for the tests and the listen sheet. */
    getDescribeAllState() {
      const block = byId(ID.BLOCK);
      const finish = byId(ID.FINISH);
      const plan = this._doc ? this._docBatchPlan() : null;
      return {
        shown: !!block && !block.hidden,
        summary: byId(ID.SUMMARY) ? byId(ID.SUMMARY).textContent : "",
        button: byId(ID.BUTTON) ? byId(ID.BUTTON).textContent : "",
        running: !!this._docBatch,
        finishShown: !!finish && !finish.hidden,
        finish: finish ? finish.textContent : "",
        pictures: plan ? plan.items.map((item) => item.pic.number) : [],
        copies: plan ? plan.items.filter((item) => item.copyFrom).map((item) => item.pic.number) : [],
        requests: plan ? plan.requests : 0,
      };
    },
  };

  // ============================================================================
  // MIX INTO CONTROLLER
  // ============================================================================

  const controller = window.ImageDescriberController;
  if (controller) {
    // The block follows the cards: every save-line refresh (which every card change and view change already makes) also
    // refreshes it, and a closing document stops a run and puts the block away. Neither original is changed.
    const plainRefreshSave = controller._docRefreshSave;
    if (typeof plainRefreshSave === "function") {
      methods._docRefreshSave = function _docRefreshSave(...args) {
        const out = plainRefreshSave.apply(this, args);
        this._docBatchRefresh();
        return out;
      };
    } else {
      logWarn("_docRefreshSave not found; the Describe all block will not follow the cards");
    }
    const plainTearDown = controller._docTearDown;
    if (typeof plainTearDown === "function") {
      methods._docTearDown = function _docTearDown(...args) {
        this._docBatchAbandon();
        const out = plainTearDown.apply(this, args);
        this._docBatch = null;
        // The tick box belongs to the document: the next one opens with it unticked.
        const include = byId(ID.INCLUDE);
        if (include) include.checked = false;
        this._docBatchRefresh();
        return out;
      };
    }
    // While a run is going, the shared client's own per-request lines are not spoken (see SHARED_CLIENT_LINES). Resolved at call time.
    const helpers = window.accessibilityHelpers;
    if (helpers && typeof helpers.announce === "function") {
      const plainAnnounce = helpers.announce;
      helpers.announce = function announce(message, ...rest) {
        if (controller._docBatch && SHARED_CLIENT_LINES.includes(message)) return undefined;
        return plainAnnounce.call(this, message, ...rest);
      };
    } else {
      logWarn("The shared announcer is not available yet; the per-request lines are not filtered");
    }
    Object.assign(controller, methods);
    logInfo("Describe all methods loaded");
  } else {
    logError("ImageDescriberController not found — Describe all methods not loaded");
  }
})();
