/**
 * Image Describer Overlay System — Remove several detected texts at once (IDQ H-216)
 * A chooser inside the review list panel, one removal, and a one-step "put them back".
 * Mixes into window.ImageDescriberOverlay (created by the core module, extended by the review module).
 *
 * The markup is in tools.html (#imgdesc-bulk-*). Nothing here announces: each press moves focus to a
 * control whose name and description carry the news, because the shared announcer is silent in full screen.
 *
 * @version 1.0.0
 */
(function () {
  "use strict";

  // ── Logging ──────────────────────────────────────────────────────────
  const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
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
      console.error("[OverlayBulkRemove]", message, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[OverlayBulkRemove]", message, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[OverlayBulkRemove]", message, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[OverlayBulkRemove]", message, ...args);
  }

  const MINIMUM_TO_OFFER = 2;
  const EMPTY_PRESS_MESSAGE = "Tick at least one item first.";
  const KIND = Object.freeze({ DETECTED: "detected", ADDED: "added" });
  const LABELLED_STATUSES = Object.freeze(["corrected", "confirmed", "restored"]);

  function byId(id) {
    return document.getElementById(id);
  }

  function setHidden(id, hidden) {
    const el = byId(id);
    if (el) el.hidden = hidden;
  }

  function itemWord(count) {
    return count === 1 ? "item" : "items";
  }

  function removeButtonWords(count) {
    if (count === 0) return "Remove items";
    return "Remove " + count + " " + itemWord(count);
  }

  function putBackWords(count) {
    return count === 1 ? "Put the item back" : "Put the " + count + " items back";
  }

  const methods = {

    /** True while the chooser is on screen. */
    _isBulkChooserOpen() {
      const chooser = byId("imgdesc-bulk-chooser");
      return !!chooser && !chooser.hidden;
    },

    /**
     * The items that would go to the model now, in list order.
     * Suppressed items are left out (unless restored) because they never reach it.
     * @returns {Array<{kind: string, index: number, text: string, detail: string}>}
     * @private
     */
    _bulkOfferedItems() {
      const offered = [];
      const edits = this._userEdits;
      const corrections = (edits && edits.corrections) || {};
      const sorted = this._sortedItems || [];

      for (let i = 0; i < sorted.length; i++) {
        const entry = sorted[i];
        const correction = corrections[i];
        const status = correction && correction.status;
        if (status === "removed") continue;
        if (entry.suppressed && status !== "restored") continue;

        const item = entry.item;
        const details = [];
        if (item.confidence !== null && item.confidence !== undefined) {
          details.push(Math.round(item.confidence * 100) + "% sure");
        }
        if (LABELLED_STATUSES.includes(status)) details.push(status);
        offered.push({
          kind: KIND.DETECTED,
          index: i,
          text: (correction && correction.correctedText) || item.text || "",
          detail: details.join(", "),
        });
      }

      const additions = (edits && edits.additions) || [];
      for (let ai = 0; ai < additions.length; ai++) {
        if (additions[ai].status === "removed") continue;
        offered.push({
          kind: KIND.ADDED,
          index: ai,
          text: additions[ai].text || "",
          detail: "added by you",
        });
      }

      return offered;
    },

    /** Bind the chooser's own listeners, once. @private */
    _bindBulkChooser() {
      const chooser = byId("imgdesc-bulk-chooser");
      if (!chooser || chooser.dataset.bound === "true") return;
      chooser.dataset.bound = "true";

      const self = this;
      chooser.addEventListener("change", function (e) {
        if (e.target.id === "imgdesc-bulk-all") {
          chooser
            .querySelectorAll("#imgdesc-bulk-items input[type='checkbox']")
            .forEach(function (box) {
              box.checked = e.target.checked;
            });
        }
        self._updateBulkControls();
      });
      chooser.addEventListener("keydown", function (e) {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        self.cancelBulkRemove();
      });
    },

    /** Keep "Select all", the remove button's words and the empty-press line in step. @private */
    _updateBulkControls() {
      const all = byId("imgdesc-bulk-all");
      const boxes = Array.from(
        document.querySelectorAll("#imgdesc-bulk-items input[type='checkbox']"),
      );
      const ticked = boxes.filter((box) => box.checked).length;

      if (all) {
        all.checked = boxes.length > 0 && ticked === boxes.length;
        all.indeterminate = ticked > 0 && ticked < boxes.length;
      }

      const words = byId("imgdesc-bulk-remove-words");
      if (words) words.textContent = removeButtonWords(ticked);

      if (ticked > 0) this._clearBulkError();
    },

    /** @private */
    _clearBulkError() {
      const error = byId("imgdesc-bulk-error");
      if (error) {
        error.hidden = true;
        error.textContent = "";
      }
      const all = byId("imgdesc-bulk-all");
      if (all) all.removeAttribute("aria-describedby");
    },

    /** The line shown after putting items back, and the description that points at it. @private */
    _clearBulkBackLine() {
      const line = byId("imgdesc-bulk-back-line");
      if (line) {
        line.hidden = true;
        line.textContent = "";
      }
      const open = byId("imgdesc-bulk-open");
      if (open) open.removeAttribute("aria-describedby");
    },

    /** Open the chooser with nothing ticked. */
    openBulkRemove() {
      if (!this._inReviewMode) return;
      const offered = this._bulkOfferedItems();
      const chooser = byId("imgdesc-bulk-chooser");
      const list = byId("imgdesc-bulk-items");
      const all = byId("imgdesc-bulk-all");
      if (!chooser || !list || !all || offered.length < MINIMUM_TO_OFFER) return;

      this._clearBulkBackLine();
      this._clearBulkError();
      this._bindBulkChooser();
      if (this._inDrawMode) this.stopDrawMode();

      list.textContent = "";
      offered.forEach(function (item) {
        const label = document.createElement("label");
        label.className = "imgdesc-bulk-row";

        const box = document.createElement("input");
        box.type = "checkbox";
        box.setAttribute("data-kind", item.kind);
        box.setAttribute("data-item-index", String(item.index));

        const words = document.createElement("span");
        words.className = "imgdesc-bulk-words";

        const text = document.createElement("span");
        text.className = "imgdesc-bulk-text";
        text.textContent = '"' + item.text + '"';
        words.appendChild(text);

        if (item.detail) {
          const detail = document.createElement("span");
          detail.className = "imgdesc-bulk-detail";
          detail.textContent = item.detail;
          words.appendChild(document.createTextNode(", "));
          words.appendChild(detail);
        }

        label.appendChild(box);
        label.appendChild(words);
        list.appendChild(label);
      });

      const allWords = byId("imgdesc-bulk-all-words");
      if (allWords) allWords.textContent = "Select all " + offered.length + " items";
      all.checked = false;
      this._updateBulkControls();

      chooser.hidden = false;
      setHidden("imgdesc-bulk-after", true);
      setHidden("imgdesc-bulk-open-wrap", true);
      setHidden("imgdesc-review-list", true);
      setHidden("imgdesc-add-item-controls", true);
      all.focus();
    },

    /**
     * Close the chooser and bring the list back. Moves no focus.
     * Also called by _doDeselect, so picking an item on the picture or leaving review closes it.
     * @private
     */
    _closeBulkChooser() {
      if (!this._isBulkChooserOpen()) return;
      setHidden("imgdesc-bulk-chooser", true);
      this._clearBulkError();
      setHidden("imgdesc-review-list", false);
      setHidden("imgdesc-add-item-controls", !this._inReviewMode);
      this._syncBulkRemove();
    },

    /** Cancel button and Escape. */
    cancelBulkRemove() {
      if (!this._isBulkChooserOpen()) return;
      this._closeBulkChooser();
      this._focusAfterBulk();
    },

    /**
     * Focus "Remove several", or, when it is not offered, the list's first row,
     * or the Review OCR button when there are no rows. Never leaves focus on body.
     * @private
     */
    _focusAfterBulk() {
      const wrap = byId("imgdesc-bulk-open-wrap");
      const open = byId("imgdesc-bulk-open");
      if (wrap && !wrap.hidden && open && open.offsetParent !== null) {
        open.focus();
        return;
      }
      const row = document.querySelector("#imgdesc-review-list .imgdesc-review-list-item");
      if (row) {
        row.focus();
        return;
      }
      const review = byId("imgdesc-overlay-review-btn");
      if (review) review.focus();
    },

    /** Remove every ticked item: one removal, one save, one redraw. */
    confirmBulkRemove() {
      if (!this._isBulkChooserOpen()) return;
      const picked = Array.from(
        document.querySelectorAll("#imgdesc-bulk-items input[type='checkbox']:checked"),
      );

      if (picked.length === 0) {
        const error = byId("imgdesc-bulk-error");
        const all = byId("imgdesc-bulk-all");
        if (!error || !all) return;
        error.textContent = EMPTY_PRESS_MESSAGE;
        error.hidden = false;
        all.setAttribute("aria-describedby", "imgdesc-bulk-error");
        all.focus();
        return;
      }

      this._ensureEditsStore();
      const records = [];
      picked.forEach((box) => {
        const index = Number(box.getAttribute("data-item-index"));
        const record =
          box.getAttribute("data-kind") === KIND.ADDED
            ? this._bulkRemoveAdded(index)
            : this._bulkRemoveDetected(index);
        if (record) records.push(record);
      });
      if (records.length === 0) return;

      this._userEdits.editCount += records.length;
      this._userEdits.lastEditTime = Date.now();
      this._bulkUndo = { edits: this._userEdits, records: records };
      this._persistUserEdits();

      this._closeBulkChooser();
      this._refreshReviewList();

      logInfo("Removed " + records.length + " items together");
      const undo = byId("imgdesc-bulk-undo");
      if (undo) undo.focus();
    },

    /** @private */
    _bulkOcrBox(attribute, index) {
      return this._layers.ocr
        ? this._layers.ocr.querySelector("[" + attribute + '="' + index + '"]')
        : null;
    },

    /** The same store and box changes as removeSelectedItem, remembering the old correction. @private */
    _bulkRemoveDetected(index) {
      const corrections = this._userEdits.corrections;
      const had = Object.prototype.hasOwnProperty.call(corrections, index);
      const record = {
        kind: KIND.DETECTED,
        index: index,
        had: had,
        before: had ? corrections[index] : null,
        after: { status: "removed" },
      };
      corrections[index] = record.after;

      const box = this._bulkOcrBox("data-index", index);
      if (box) {
        box.setAttribute("data-status", "removed");
        this._syncRestoredBoxName(box, true);
      }
      return record;
    },

    /** @private */
    _bulkRemoveAdded(index) {
      const addition = this._userEdits.additions[index];
      if (!addition) return null;
      const box = this._bulkOcrBox("data-addition-index", index);
      const record = {
        kind: KIND.ADDED,
        index: index,
        target: addition,
        status: addition.status,
        boxName: box ? box.getAttribute("aria-label") : null,
      };
      addition.status = "removed";
      if (box && box.parentNode) box.parentNode.removeChild(box);
      return record;
    },

    /**
     * The records of the last group removal that nobody has changed since.
     * Forgets the whole undo once the edits store belongs to another picture.
     * @private
     */
    _bulkUndoRecords() {
      if (!this._bulkUndo) return [];
      if (this._bulkUndo.edits !== this._userEdits) {
        this._bulkUndo = null;
        return [];
      }
      const edits = this._userEdits;
      return this._bulkUndo.records.filter(function (record) {
        if (record.kind === KIND.ADDED) {
          return edits.additions[record.index] === record.target && record.target.status === "removed";
        }
        return edits.corrections[record.index] === record.after;
      });
    },

    /** Put back the items of the last group removal. */
    undoBulkRemove() {
      const records = this._bulkUndoRecords();
      if (records.length === 0) return;

      records.forEach((record) => {
        if (record.kind === KIND.ADDED) this._bulkPutBackAdded(record);
        else this._bulkPutBackDetected(record);
      });

      this._userEdits.editCount += records.length;
      this._userEdits.lastEditTime = Date.now();
      this._bulkUndo = null;
      this._persistUserEdits();
      this._refreshReviewList();

      const line = byId("imgdesc-bulk-back-line");
      const open = byId("imgdesc-bulk-open");
      if (line && open) {
        line.textContent = records.length + " " + itemWord(records.length) + " put back.";
        line.hidden = false;
        open.setAttribute("aria-describedby", "imgdesc-bulk-back-line");
      }

      logInfo("Put back " + records.length + " items");
      this._focusAfterBulk();
    },

    /** @private */
    _bulkPutBackDetected(record) {
      const corrections = this._userEdits.corrections;
      if (record.had) corrections[record.index] = record.before;
      else delete corrections[record.index];

      const box = this._bulkOcrBox("data-index", record.index);
      if (!box) return;

      const status = record.had && record.before.status;
      if (status) box.setAttribute("data-status", status);
      else box.removeAttribute("data-status");
      this._syncRestoredBoxName(box, true);

      const entry = this._sortedItems[record.index];
      const label = box.querySelector(".imgdesc-overlay-box-label");
      if (label && entry) {
        label.textContent = (record.had && record.before.correctedText) || entry.item.text || "";
      }
    },

    /** @private */
    _bulkPutBackAdded(record) {
      record.target.status = record.status;
      if (!this._layers.ocr) return;
      this._createAddedBox(record.target, record.index);
      const box = this._bulkOcrBox("data-addition-index", record.index);
      if (box && record.boxName) box.setAttribute("aria-label", record.boxName);
    },

    /**
     * Show or hide "Remove several" and the "removed / put back" block. Called each time the list is drawn.
     * @private
     */
    _syncBulkRemove() {
      if (!byId("imgdesc-bulk-chooser")) return;
      // A redraw while the chooser is open would leave its rows out of date
      if (this._isBulkChooserOpen()) {
        this._closeBulkChooser();
        return;
      }
      this._clearBulkBackLine();
      setHidden("imgdesc-review-list", false);
      setHidden("imgdesc-bulk-open-wrap", this._bulkOfferedItems().length < MINIMUM_TO_OFFER);

      const count = this._bulkUndoRecords().length;
      const line = byId("imgdesc-bulk-removed-line");
      const words = byId("imgdesc-bulk-undo-words");
      if (count > 0 && line && words) {
        line.textContent = count + " " + itemWord(count) + " removed.";
        words.textContent = putBackWords(count);
      }
      setHidden("imgdesc-bulk-after", count === 0);
    },
  };

  // Mix bulk-remove methods into the core overlay object
  if (window.ImageDescriberOverlay) {
    window.ImageDescriberOverlay._bulkUndo = null;
    Object.assign(window.ImageDescriberOverlay, methods);
    logDebug("Bulk remove methods mixed in (" + Object.keys(methods).length + " methods)");
  } else {
    logError("ImageDescriberOverlay not found — image-describer-overlay.js must load first");
  }
})();
