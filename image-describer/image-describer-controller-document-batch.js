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
 * Speech is two things only: one polite line after the confirm box has closed and
 * focus is back on the button, and the finish line, which is read because focus
 * moves to it. No live region is added.
 *
 * Mixed into window.ImageDescriberController via Object.assign.
 * Must load AFTER image-describer-controller-document-save.js.
 *
 * VERSION: 1.0.0
 * DATE: 21 December 2026
 * PHASE: OA-22vb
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
  const BUTTON_LABEL = Object.freeze({ IDLE: "Describe all", RUNNING: "Stop describing" });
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
    LOCAL: "Describe all needs a cloud model. Choose one under Model, then try again.",
    SKIPPED: "Text detection and colour analysis are skipped.",
    NOT_CHECKED: "Each description is marked not checked yet.",
    CHECK_BEFORE_SAVE: "They are marked not checked yet. Check each one before you save.",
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

  /** One polite line through the shared announcer, resolved at call time and never cached. */
  function announce(message) {
    const helpers = window.accessibilityHelpers;
    if (helpers && typeof helpers.announce === "function") helpers.announce(message);
    else logWarn("The shared announcer is not available; nothing said:", message);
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
          if (this._docBatch) this._docBatchStop();
          else this.describeAll();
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
     * whenever a card's state changes. While a run is going it leaves the block alone: the run owns the summary line.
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
      }
      this._docBatchStarting = false;
    },

    _docBatchSetRunning(running) {
      const button = byId(ID.BUTTON);
      if (!button) return;
      const text = running ? BUTTON_LABEL.RUNNING : BUTTON_LABEL.IDLE;
      if (button.textContent !== text) button.textContent = text;
      if (running) button.setAttribute("aria-busy", "true");
      else button.removeAttribute("aria-busy");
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

      // The box has closed and focus is back on the button after about this long; speak then, once, and start.
      await sleep(MODAL_CLOSE_SETTLE_MS);
      const button = byId(ID.BUTTON);
      if (button && this._doc === d && document.activeElement !== button) button.focus();
      if (this._doc === d && !run.stopRequested) {
        announce(`Describing ${pictures(plan.items.length)}. Press ${BUTTON_LABEL.RUNNING} to stop.`);
      }

      const summary = byId(ID.SUMMARY);
      try {
        run.embed = this.createBatchEmbed();
        const systemPrompt = this.buildSystemPrompt();
        let sendIndex = 0;
        const handled = new Set();

        // A repeat is copied straight after the picture it repeats is stored, and so is a repeat of that repeat.
        const copyDependents = (sourceKey) => {
          for (const dependent of plan.items) {
            if (dependent.copyFrom !== sourceKey || handled.has(dependent.pic.key)) continue;
            const entry = d.entries.get(dependent.pic.key);
            if (!entry || SESSION_SOURCES.includes(entry.source)) continue;
            if (!this._docBatchCopy(dependent)) continue;
            handled.add(dependent.pic.key);
            run.copied += 1;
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
              this._docUpdateCard(key);
              copyDependents(key);
            } else {
              run.failed.push(item.pic.number);
            }
            continue;
          }

          sendIndex += 1;
          if (summary) summary.textContent = `Describing picture ${sendIndex} of ${plan.requests}…`;

          const outcome = await this._docBatchSendOne(d, run, item, systemPrompt);
          if (this._doc !== d || run.closed) break;
          if (outcome === "stored") {
            run.sent += 1;
            run.failuresInRow = 0;
            handled.add(key);
            this._docUpdateCard(key);
            copyDependents(key);
          } else if (outcome === "cancelled") {
            break;
          } else if (outcome === "skipped") {
            continue;
          } else {
            run.failed.push(item.pic.number);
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

      if (run.closed || this._doc !== d) {
        this._docBatch = null;
        return false;
      }
      if (run.stopRequested && run.ending === ENDING.DONE) run.ending = ENDING.STOPPED;
      this._docBatchFinish(d, plan, run);
      return true;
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
        parts.push(WORDS.CHECK_BEFORE_SAVE);
      }
      if (run.failed.length) {
        const label = run.failed.length === 1 ? "Picture" : "Pictures";
        parts.push(`${label} ${joinNumbers(run.failed)} could not be described.`);
      }
      if (run.ending === ENDING.STOPPED) parts.push(`Stopped after ${stored} of ${plan.items.length}.`);
      if (run.ending === ENDING.FAILED_IN_A_ROW) parts.push(`Stopped because ${MAX_FAILURES_IN_ROW} pictures in a row failed.`);
      if (run.ending === ENDING.KEY_OR_CREDIT) parts.push("Stopped: there is a problem with your key or your credit, so no more were sent.");
      return parts.join(" ");
    },

    /** Puts the block away, shows the finish line and moves focus to it. The focus move is what reads it: no announcement. */
    _docBatchFinish(d, plan, run) {
      this._docBatchFinishing = true;
      try {
        const finish = byId(ID.FINISH);
        const block = byId(ID.BLOCK);
        this._docBatchSetRunning(false);
        if (finish) {
          finish.textContent = this._docBatchFinishText(plan, run);
          finish.hidden = false;
          finish.focus();
        }
        if (block) block.hidden = true;
        const summary = byId(ID.SUMMARY);
        if (summary) summary.textContent = "";
        logInfo("Describe all ended:", run.ending, { sent: run.sent, copied: run.copied, failed: run.failed });
      } finally {
        this._docBatch = null;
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
