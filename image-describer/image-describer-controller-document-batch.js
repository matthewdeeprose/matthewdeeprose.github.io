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
    COST: "imgdesc-batch-cost",
    COPIES_ROW: "imgdesc-batch-copies-row",
    COPIES: "imgdesc-batch-copies",
    CONTEXT_ROW: "imgdesc-batch-context-row",
    CONTEXT: "imgdesc-batch-context",
    CONTEXT_OPTION: "imgdesc-batch-context-option",
    WRITE_CONTEXT: "imgdesc-batch-write-context",
    HAS_CONTEXT: "imgdesc-batch-has-context",
    CONTEXT_LEAD: "imgdesc-doc-context-lead",
    BUTTON: "imgdesc-batch-button",
    INCLUDE: "imgdesc-batch-include-existing",
    FINISH: "imgdesc-batch-finish",
  });

  /** OA-22w: the one button in the document bar that does both parts. */
  const FIX_ID = Object.freeze({
    BLOCK: "imgdesc-fix-describe",
    PART1: "imgdesc-fix-describe-part1",
    PART2: "imgdesc-fix-describe-part2",
    COST: "imgdesc-fix-describe-cost",
    BUTTON: "imgdesc-fix-describe-button",
    CHECKS: "imgdesc-checks",
  });
  const FIX_CONFIRM_TITLE = "Fix and describe";
  /** OA-46: the five text fields. Words in any of them mean context has been given. The audience list does not count. */
  const CONTEXT_TEXT_IDS = Object.freeze(["imgdesc-subject", "imgdesc-topic", "imgdesc-objective", "imgdesc-module", "imgdesc-context"]);
  /** The context row of the progress window. */
  const CONTEXT_ROW_LABEL = "Document context";
  const CONTEXT_WORDS = Object.freeze({ WAITING: "Waiting", WRITING: "Writing", WRITTEN: "Written", NOTHING: "Nothing found", NOT_WRITTEN: "Not written" });
  const CONTEXT_STATE = Object.freeze({ WAITING: "waiting", WRITING: "writing", WRITTEN: "written", NOTHING: "nothing", NOT_WRITTEN: "not-written" });
  /** How writing the context ended, as the document controller reports it. */
  const CONTEXT_RESULT = Object.freeze({ WRITTEN: "written", NOTHING: "nothing", UNREADABLE: "unreadable", NO_MODEL: "no-model", FAILED: "failed", STOPPED: "stopped" });
  /** The two answers of each question. The words are the button's own name and "Cancel". */
  const ANSWER = Object.freeze({ FIX: "Fix and describe", ALL: "Describe all", CANCEL: "Cancel" });
  /** The two groups under the "Fix and describe" question; the words match the links in the document bar. */
  const GROUP = Object.freeze({
    ONE: Object.freeze({ icon: "wrench", head: "Part 1: Fix the document" }),
    TWO: Object.freeze({ icon: "aiSparkle", head: "Part 2: Describe the pictures" }),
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
    writing: "refresh",
    written: "checkCircle",
    nothing: "minusCircle",
    "not-written": "error",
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
    FIX_LOCAL: "Fix and describe needs a cloud model to describe the pictures. Choose one with Change model, then try again. To fix the document only, use Fix all in Part 1.",
    NO_PRICE: "The price is not known.",
    NOTHING_CHANGES: "Nothing in the document changes until you save.",
    CONTEXT_ROW: "Writes the context from the document first.",
    CONTEXT_FIRST: "The context is written first, and you can undo it.",
    LINK_LEAD: "Describing every picture the same way?",
    LINK_LEAD_WRITING: "Want to add your own context?",
    CONTEXT_WRITTEN: "The context was written from the document.",
    CONTEXT_NOTHING: "No context was found in the document.",
    CONTEXT_FAILED: "The context could not be written, so the pictures were described without it.",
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

  const requestsWords = (n) => (n === 0 ? "no requests" : `${n} ${plural(n, "request", "requests")}`);

  /** Sentence case with a full stop: a Part 1 clause standing on its own row. */
  const sentence = (s) => `${s.charAt(0).toUpperCase()}${s.slice(1)}.`;

  /** Writes text only when it changed, so an unchanged row is not touched. */
  function setText(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }

  /** The bold figure and what follows it in a "Cost:" row. Empty strings clear the row. */
  function writeCost(id, figure, tail) {
    const row = byId(id);
    if (!row) return;
    setText(row.querySelector('[data-role="figure"]'), figure);
    setText(row.querySelector('[data-role="tail"]'), tail);
  }

  /** A plain list of lines under a question. */
  function makeList(lines) {
    const list = make("ul", { class: "imgdesc-confirm-list" });
    for (const line of lines) list.appendChild(make("li", {}, line));
    return list;
  }

  /** One group under the "Fix and describe" question: an icon, its heading and its lines. */
  function makeGroup(group, lines) {
    const item = make("li", {});
    const head = make("span", { class: "imgdesc-confirm-head" });
    head.appendChild(make("span", { "aria-hidden": "true", "data-icon": group.icon }));
    head.appendChild(make("span", {}, group.head));
    item.appendChild(head);
    item.appendChild(makeList(lines));
    return item;
  }

  /** "5", "5 and 7", "5, 7 and 9". */
  function joinNumbers(numbers) {
    if (numbers.length < 2) return numbers.join("");
    return `${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;
  }

  /** "A", "A and B", "A, B, and C". */
  function joinClauses(clauses) {
    if (clauses.length < 3) return clauses.join(" and ");
    return `${clauses.slice(0, -1).join(", ")}, and ${clauses[clauses.length - 1]}`;
  }

  /** Part 1's clauses for what a press would change, in the sentence before it ("chooses …") or in the question ("… will use"). */
  function partOneClauses(fix, inQuestion) {
    const clauses = [];
    const colours = (n) => `${n} ${plural(n, "colour pair", "colour pairs")}`;
    if (fix.pairs > 0) clauses.push(inQuestion ? `${colours(fix.pairs)} will use the nearest passing colour` : `chooses the nearest passing colour for ${colours(fix.pairs)}`);
    if (fix.kept > 0) {
      const chosen = `the ${fix.kept} ${plural(fix.kept, "colour", "colours")} you chose`;
      clauses.push(inQuestion ? `${chosen} ${plural(fix.kept, "is", "are")} kept` : `keeps ${chosen}`);
    }
    if (fix.headings > 0) clauses.push(inQuestion ? "the empty heading fix will be ticked" : "ticks the empty heading fix");
    return clauses;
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
  function makeRow(key, label) {
    const row = make("li", { class: "imgdesc-batch-row", "data-status": ROW_STATE.WAITING, "data-key": key });
    row.appendChild(make("span", { class: "imgdesc-batch-icon", "aria-hidden": "true", "data-icon": ROW_ICONS.waiting }));
    const words = make("span", { class: "imgdesc-batch-words" });
    words.appendChild(make("span", { class: "imgdesc-batch-label" }, label));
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
  function buildWindowBody(plan, onStop, { writeContext = false } = {}) {
    const body = make("div", { class: "imgdesc-batch-window" });
    const count = make("p", { class: "imgdesc-batch-count" });
    const stop = make("button", { type: "button", class: "secondary-button imgdesc-batch-stop" }, STOP_LABEL.IDLE);
    stop.addEventListener("click", onStop);
    // A named, focusable box so a keyboard can scroll a long list.
    const box = make("div", { class: "imgdesc-batch-scroll", role: "region", "aria-label": "Pictures", tabindex: "0" });
    const list = make("ol", { class: "imgdesc-batch-list" });
    const rows = new Map();
    // OA-46: the context comes first, in its own row. It is not a picture, so the count of pictures done leaves it out.
    let contextRow = null;
    if (writeContext) {
      contextRow = makeRow("context", CONTEXT_ROW_LABEL);
      list.appendChild(contextRow);
    }
    for (const item of plan.items) {
      const row = makeRow(item.pic.key, rowLabel(item.pic));
      rows.set(item.pic.key, row);
      list.appendChild(row);
    }
    box.appendChild(list);
    body.appendChild(count);
    body.appendChild(stop);
    body.appendChild(box);
    return { body, count, stop, box, rows, contextRow };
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

    /** OA-46: whether any of the five text fields holds words, so the person, an earlier press or a saved file gave context. */
    _docBatchContextGiven() {
      return CONTEXT_TEXT_IDS.some((id) => {
        const node = byId(id);
        return !!node && node.value.trim() !== "";
      });
    },

    /** OA-46: the context is written first when the box is ticked, no context has been given and something will be sent. */
    _docBatchWillWriteContext(plan) {
      const tickBox = byId(ID.WRITE_CONTEXT);
      return !!tickBox && tickBox.checked && plan.requests > 0 && !this._docBatchContextGiven();
    },

    /**
     * The cost, for both rows and both questions: the bold figure and what follows it.
     * @returns {{ figure: string, tail: string }}
     */
    _docBatchCostParts(plan) {
      if (!plan.requests) return { figure: requestsWords(0), tail: "." };
      const writes = this._docBatchWillWriteContext(plan);
      const figure = requestsWords(plan.requests + (writes ? 1 : 0));
      const price = this._docBatchPrice(plan.requests);
      const context = writes ? this._docContextPrice() : null;
      if (!price || (writes && !context)) return { figure, tail: `. ${WORDS.NO_PRICE}` };
      const usd = price.usd + (context ? context.usd : 0);
      const about = context && context.upTo ? "up to about" : "about";
      return { figure: `${figure}, ${about} ${formatMoney(usd)}`, tail: price.model ? ` with ${price.model}.` : "." };
    },

    /** "2 repeat an earlier picture and are copied.", or "" when nothing repeats. */
    _docBatchCopiesText(plan) {
      if (!plan.copies) return "";
      return `${plan.copies} ${plural(plan.copies, "repeats", "repeat")} an earlier picture and ${plural(plan.copies, "is", "are")} copied.`;
    },

    /** The words beside "Describe all": the first sentence, the cost figure and the copies line. */
    _docBatchSummaryText(plan) {
      const n = plan.items.length;
      const include = !!(byId(ID.INCLUDE) && byId(ID.INCLUDE).checked);
      const lead = include ? `${pictures(n)} will be described.` : `${pictures(n)} ${plural(n, "has", "have")} no alt text.`;
      return { lead, ...this._docBatchCostParts(plan), copies: this._docBatchCopiesText(plan) };
    },

    /** The question itself, short: it is what a screen reader reads when the box opens. */
    _docBatchConfirmText(plan) {
      return `Describe ${pictures(plan.items.length)}? ${this._docBatchSendsText(plan)}`;
    },

    /** "This sends …": shared by both questions. With the context written first it says what is sent. */
    _docBatchSendsText(plan) {
      const cost = this._docBatchCostParts(plan);
      if (!this._docBatchWillWriteContext(plan)) return `This sends ${cost.figure}${cost.tail}`;
      return `This sends the document's text and ${pictures(plan.requests)} in ${cost.figure}${cost.tail}`;
    },

    /** The rest of the "Describe all" question, as a list read by arrowing. */
    _docBatchConfirmDetails(plan) {
      return makeList(this._docBatchDetailLines(plan));
    },

    /** The lines about the pictures, in order, for either question. */
    _docBatchDetailLines(plan) {
      const context = this._docBatchWillWriteContext(plan) ? WORDS.CONTEXT_FIRST : "";
      return [context, this._docBatchCopiesText(plan), WORDS.SKIPPED, WORDS.NOT_CHECKED].filter(Boolean);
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
      const tickBox = byId(ID.WRITE_CONTEXT);
      if (tickBox && !tickBox._docBatchBound) {
        tickBox._docBatchBound = true;
        tickBox.addEventListener("change", () => this._docBatchRefresh());
      }
      for (const id of CONTEXT_TEXT_IDS) {
        const field = byId(id);
        if (!field || field._docBatchBound) continue;
        field._docBatchBound = true;
        field.addEventListener("input", () => this._docBatchContextChanged());
        field.addEventListener("change", () => this._docBatchContextChanged());
      }
      const fixButton = byId(FIX_ID.BUTTON);
      if (fixButton && !fixButton._docBatchBound) {
        fixButton._docBatchBound = true;
        fixButton.addEventListener("click", () => this.fixAndDescribe());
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
      this._docFixDescribeRefresh();
      const d = this._doc;
      const finish = byId(ID.FINISH);
      if (!d) {
        this._docBatchSetRunning(false);
        block.hidden = true;
        this._docBatchWriteContextWords(null);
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
      if (plan.items.length === 0) {
        this._docBatchWriteContextWords(null);
        return;
      }
      this._docBatchWriteRows(plan);
    },

    /** The words beside "Describe all". A hidden copies row is emptied, so nothing hidden describes the button. */
    _docBatchWriteRows(plan) {
      const text = this._docBatchSummaryText(plan);
      setText(byId(ID.SUMMARY), text.lead);
      writeCost(ID.COST, text.figure, text.tail);
      this._docBatchWriteContextWords(plan);
      setText(byId(ID.COPIES), text.copies);
      const copiesRow = byId(ID.COPIES_ROW);
      if (copiesRow) copiesRow.hidden = !text.copies;
    },

    /**
     * OA-46: the context row, the tick box or the line that replaces it, and the words above the block. plan null puts the
     * words above back to the usual ones.
     */
    _docBatchWriteContextWords(plan) {
      const writes = !!plan && this._docBatchWillWriteContext(plan);
      setText(byId(ID.CONTEXT_LEAD), writes ? WORDS.LINK_LEAD_WRITING : WORDS.LINK_LEAD);
      setText(byId(ID.CONTEXT), writes ? WORDS.CONTEXT_ROW : "");
      const row = byId(ID.CONTEXT_ROW);
      if (row) row.hidden = !writes;
      const given = this._docBatchContextGiven();
      const option = byId(ID.CONTEXT_OPTION);
      if (option) option.hidden = given;
      const has = byId(ID.HAS_CONTEXT);
      if (has) has.hidden = !given;
    },

    /** OA-46: a context field changed. The words and prices follow it; the last run's finish line is left alone. */
    _docBatchContextChanged() {
      if (!this._doc || this._docBatch || this._docBatchStarting || this._docBatchFinishing) return;
      this._docFixDescribeRefresh();
      const block = byId(ID.BLOCK);
      if (block && !block.hidden) this._docBatchWriteRows(this._docBatchPlan());
    },

    /** What a press of Fix all would change, from the checks panel. All zeros when the panel has nothing to say. */
    _docFixPlan() {
      const panel = window.ImageDescriberChecksPanel;
      const root = byId(FIX_ID.CHECKS);
      return panel && root && typeof panel.fixPlan === "function" ? panel.fixPlan(root) : { pairs: 0, kept: 0, headings: 0 };
    },

    /** The rows beside "Fix and describe": what each part would do, and what it would cost. */
    _docFixDescribeSentence(plan, fix) {
      return {
        part1: `Part 1: ${joinClauses(partOneClauses(fix, false))}.`,
        part2: `Part 2: ${this._docBatchWillWriteContext(plan) ? "writes the context from the document, then describes" : "describes"} ${pictures(plan.items.length)}.`,
        ...this._docBatchCostParts(plan),
      };
    },

    /** The one question, short: what it chooses and describes, then what it sends. */
    _docFixDescribeQuestion(plan, fix) {
      return `Choose Part 1's fixes and describe ${pictures(plan.items.length)}? ${this._docBatchSendsText(plan)}`;
    },

    /** The rest of the "Fix and describe" question: a list of two groups. */
    _docFixDescribeDetails(plan, fix) {
      const groups = make("ul", { class: "imgdesc-confirm-groups", role: "list" });
      groups.appendChild(makeGroup(GROUP.ONE, [...partOneClauses(fix, true).map(sentence), WORDS.NOTHING_CHANGES]));
      groups.appendChild(makeGroup(GROUP.TWO, this._docBatchDetailLines(plan)));
      window.IconLibrary?.populateIcons?.(groups);
      return groups;
    },

    /**
     * Shows the bar's button only when a press would change something in Part 1 AND Describe all has a picture. While a run is
     * starting, going or finishing it is left alone, so it cannot vanish from under the focus.
     */
    _docFixDescribeRefresh() {
      const block = byId(FIX_ID.BLOCK);
      if (!block) return;
      if (!this._doc) {
        block.hidden = true;
        return;
      }
      if (this._docBatch || this._docBatchStarting || this._docBatchFinishing) return;
      const plan = this._docBatchPlan();
      const fix = this._docFixPlan();
      const show = plan.items.length > 0 && (fix.pairs > 0 || fix.headings > 0);
      block.hidden = !show;
      if (!show) return;
      const text = this._docFixDescribeSentence(plan, fix);
      setText(byId(FIX_ID.PART1), text.part1);
      setText(byId(FIX_ID.PART2), text.part2);
      writeCost(FIX_ID.COST, text.figure, text.tail);
    },

    /** The press of "Fix and describe": the same checks and one question, then Part 1's choices and Describe all's own run. */
    async fixAndDescribe() {
      const d = this._doc;
      if (!d || this._docBatch || this._docBatchStarting) return false;
      const button = byId(FIX_ID.BUTTON);
      const panel = window.ImageDescriberChecksPanel;
      const plan = this._docBatchPlan();
      const fix = this._docFixPlan();
      if (plan.items.length === 0 || !(fix.pairs > 0 || fix.headings > 0)) return false;

      let lead = "";
      this._docBatchStarting = true;
      try {
        const route = await this._docContextRoute();
        if (this._doc !== d) return false;
        if (route.route !== ROUTE_CLOUD) {
          notify("notifyWarning", WORDS.FIX_LOCAL, { duration: 0 });
          return false;
        }

        const ok = await window.safeConfirm(this._docFixDescribeQuestion(plan, fix), FIX_CONFIRM_TITLE, { returnFocusTo: () => button, details: this._docFixDescribeDetails(plan, fix), confirmText: ANSWER.FIX, cancelText: ANSWER.CANCEL });
        if (!ok) {
          setTimeout(() => {
            if (button && this._doc === d && document.activeElement !== button) button.focus();
          }, MODAL_CLOSE_SETTLE_MS);
          return false;
        }
        if (this._doc !== d) return false;
        // Not announced: the finish line says it, once, with what the descriptions did.
        lead = panel.fixAll(byId(FIX_ID.CHECKS), { announce: false });
      } finally {
        this._docBatchStarting = false;
      }

      return this._docBatchRun(d, plan, { lead });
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

        const ok = await window.safeConfirm(this._docBatchConfirmText(plan), CONFIRM_TITLE, { returnFocusTo: () => button, details: this._docBatchConfirmDetails(plan), confirmText: ANSWER.ALL, cancelText: ANSWER.CANCEL });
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
      // OA-22w: a run started from the bar's button marks that button too.
      const fixButton = byId(FIX_ID.BUTTON);
      if (!fixButton) return;
      if (running && this._docBatch && this._docBatch.lead) fixButton.setAttribute("aria-busy", "true");
      else fixButton.removeAttribute("aria-busy");
    },

    /** Opens the progress window over the page. Returns nothing; the window is kept on the run. */
    _docBatchOpenWindow(run, plan) {
      const view = buildWindowBody(plan, () => this._docBatchStop(), { writeContext: run.writeContext });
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
      this._docBatchPaintRow(run, run.view && run.view.rows.get(key), state, words);
    },

    _docBatchPaintRow(run, row, state, words) {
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

    /**
     * OA-46: writes the context before the first picture, silently. A key or credit problem ends the run here; any other
     * failure leaves the pictures to be described without it.
     */
    async _docBatchWriteContext(d, run) {
      // OA-47: the "Write context from document" button's writing, started before or during the run, is waited for; nothing is sent twice.
      const pending = run.buttonWrite || (d.contextBusy ? d.contextPending : null);
      if (d.contextBusy && !pending) return;
      const row = run.view && run.view.contextRow;
      const paint = (state, words) => this._docBatchPaintRow(run, row, state, words);
      paint(CONTEXT_STATE.WRITING, CONTEXT_WORDS.WRITING);
      let result;
      try {
        result = pending ? await this._docBatchAwaitWrite(pending, run.abort.signal) : await this._docContextWrite(d, { signal: run.abort.signal, keepFilled: true });
      } catch (error) {
        logError("The context could not be written:", error);
        result = { outcome: CONTEXT_RESULT.FAILED, error };
      }
      if (this._doc !== d || run.closed) return;
      if (run.stopRequested || result.outcome === CONTEXT_RESULT.STOPPED) {
        paint(CONTEXT_STATE.NOT_WRITTEN, CONTEXT_WORDS.NOT_WRITTEN);
        return;
      }
      run.contextOutcome = result.outcome;
      if (result.outcome === CONTEXT_RESULT.WRITTEN) paint(CONTEXT_STATE.WRITTEN, CONTEXT_WORDS.WRITTEN);
      else if (result.outcome === CONTEXT_RESULT.NOTHING) paint(CONTEXT_STATE.NOTHING, CONTEXT_WORDS.NOTHING);
      else {
        paint(CONTEXT_STATE.NOT_WRITTEN, CONTEXT_WORDS.NOT_WRITTEN);
        if (result.error && this._docBatchClassify(result.error) === "key-or-credit") run.ending = ENDING.KEY_OR_CREDIT;
      }
    },

    /** OA-47: the button's writing, or "stopped" at once when the run is stopped. The writing itself is left to finish. */
    _docBatchAwaitWrite(pending, signal) {
      return new Promise((resolve, reject) => {
        const stopped = () => resolve({ outcome: CONTEXT_RESULT.STOPPED });
        if (signal.aborted) return stopped();
        signal.addEventListener("abort", stopped, { once: true });
        pending.then(resolve, reject).finally(() => signal.removeEventListener("abort", stopped));
      });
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
    async _docBatchRun(d, plan, { lead = "" } = {}) {
      const run = {
        lead, // OA-22w: Part 1's sentence, when the bar's button started the run
        stopRequested: false,
        closed: false,
        abort: new AbortController(),
        embed: null,
        sent: 0,
        copied: 0,
        failed: [],
        failuresInRow: 0,
        ending: ENDING.DONE,
        // OA-46: whether the context is written first, settled here from the fields as they are now, and how it ended.
        writeContext: this._docBatchWillWriteContext(plan),
        contextOutcome: null,
        // OA-47: the button's writing, if it is going now. It may end before the run reaches its own context step.
        buttonWrite: d.contextBusy ? d.contextPending : null,
      };
      this._docBatch = run;
      this._docBatchSetRunning(true);

      try {
        // The box has closed and focus is back on the button after about this long; open the window then, and start.
        // Opening the window is what tells the person the run has begun: nothing is announced.
        await sleep(MODAL_CLOSE_SETTLE_MS);
        const button = byId(run.lead ? FIX_ID.BUTTON : ID.BUTTON);
        if (button && this._doc === d && document.activeElement !== button) button.focus();
        if (this._doc === d && !run.closed) this._docBatchOpenWindow(run, plan);
        if (run.writeContext && this._doc === d && !run.closed) await this._docBatchWriteContext(d, run);
        if (run.ending === ENDING.KEY_OR_CREDIT) this._docBatchMarkNotSent(run);
        else await this._docBatchRunItems(d, plan, run);

        if (run.closed || this._doc !== d) return false;
        if (run.stopRequested && run.ending === ENDING.DONE) run.ending = ENDING.STOPPED;
        await this._docBatchFinish(d, plan, run);
        return true;
      } finally {
        // Every ending leaves no window behind, whatever threw.
        await this._docBatchCloseWindow(run);
        this._docBatchSetRunning(false);
        if (this._docBatch === run) this._docBatch = null;
        this._docFixDescribeRefresh();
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
      // OA-46: how the context went, straight before "Described". A key or credit problem stops before any picture, so
      // "described without it" would not be true, nor when no picture was described at all.
      if (run.contextOutcome === CONTEXT_RESULT.WRITTEN) parts.unshift(WORDS.CONTEXT_WRITTEN);
      else if (run.contextOutcome === CONTEXT_RESULT.NOTHING) parts.unshift(WORDS.CONTEXT_NOTHING);
      else if (run.contextOutcome && run.ending !== ENDING.KEY_OR_CREDIT && stored > 0) parts.unshift(WORDS.CONTEXT_FAILED);
      if (run.lead) parts.unshift(run.lead);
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
        this._docBatchEmptyCost();
        logInfo("Describe all ended:", run.ending, { sent: run.sent, copied: run.copied, failed: run.failed });
      } finally {
        this._docBatchFinishing = false;
      }
    },

    /** No stale cost or copies line is left while the block is hidden after a run. */
    _docBatchEmptyCost() {
      writeCost(ID.COST, "", "");
      writeCost(FIX_ID.COST, "", "");
      this._docBatchWriteContextWords(null);
      setText(byId(ID.COPIES), "");
      const copiesRow = byId(ID.COPIES_ROW);
      if (copiesRow) copiesRow.hidden = true;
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
        // OA-46: the context tick box starts ticked for each document.
        const tickBox = byId(ID.WRITE_CONTEXT);
        if (tickBox) tickBox.checked = true;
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
