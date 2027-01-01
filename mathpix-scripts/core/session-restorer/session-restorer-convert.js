// ─── MathPixSessionRestorer Convert Mixin ────────────────────────────────────
// Format conversion UI, progress, and downloads.
// Depends on: session-restorer-core.js
// ─────────────────────────────────────────────────────────────────────────────

(function () {
  "use strict";

  if (!window._SRShared) {
    console.error(
      "[SessionRestorer] session-restorer-core.js must load before session-restorer-convert.js",
    );
    return;
  }

  const { logError, logWarn, logInfo, logDebug, getIcon, RESTORER_CONFIG } =
    window._SRShared;
  const proto = MathPixSessionRestorer.prototype;

  // =========================================================================
  // ACCESSIBLE TAGGED PDF OPTION (AP-B2): the switch, the box, and keeping it out of the way
  // =========================================================================

  /** AP-B2: the tick box's value. Not a Convert API format: it is built from the API's tex.zip. */
  const ACCESSIBLE_PDF_FORMAT = "accessible.pdf";

  /**
   * AP-B2: is this tick box the Accessible tagged PDF one, sitting in a hidden wrapper? A hidden box
   * must never count: not as a selection, not as a "ticked" Select All member, not as a sender.
   * @param {HTMLInputElement} checkbox
   * @returns {boolean}
   * @private
   */
  proto._isHiddenAccessiblePdfBox = function (checkbox) {
    if (!checkbox || checkbox.value !== ACCESSIBLE_PDF_FORMAT) return false;
    // The wrapper only, never any hidden ancestor: the whole convert section is hidden before a restore.
    const wrapper = checkbox.closest("#resume-accessible-pdf-option");
    return !wrapper || wrapper.hidden || checkbox.disabled;
  };

  /**
   * AP-B2, MS-4: with the switch on the box is shown, and can be ticked only when the person is signed
   * in. Whenever it cannot be used, or has just become usable, it is unticked, so it (or a Tick all that
   * reached it) can never send. Silent: nothing here writes to a live region. Never calls
   * EntraAuth.init(). With the switch off this does nothing but keep the wrapper hidden.
   * @returns {boolean} true when whether it can be used changed
   * @private
   */
  proto._syncAccessiblePdfOption = function () {
    const box = this.elements?.accessiblePdfBox;
    const wrapper = box?.closest("#resume-accessible-pdf-option");
    if (!box || !wrapper) return false;

    const switchOn =
      window.MATHPIX_CONFIG?.MMD_PREVIEW?.isAccessiblePdfOn?.() === true;
    const module = window.MathPixAccessiblePdf;
    const signedIn = switchOn && module?.isAvailable?.() === true;

    // One listener for the page's life, added only once the switch is on.
    if (switchOn && !this._accessiblePdfUnsubscribe && module?.onAvailabilityChange) {
      this._accessiblePdfUnsubscribe = module.onAvailabilityChange(() => {
        this._syncAccessiblePdfOption();
        this._refreshConvertSizeIndicator?.({ silent: true });
      });
    }

    const changed = window.MathPixExportGroups.setTaggedState(wrapper, box, { switchOn, signedIn });
    window.MathPixExportGroups.refresh();
    if (!changed) return false;

    this.updateSelectAllState?.();
    this.updateConvertButtonState?.();
    return true;
  };

  /**
   * AP-B2: a Markdown picture. The alt may hold a lone square bracket, so it runs lazily up to the first
   * "](" that is followed by an address (data, blob, web or relative). Groups: 1 alt, 2 address, 3 optional title.
   */
  const PICTURE_PATTERN =
    /!\[([^\n]*?)\]\(((?:data:|blob:|https?:|\.{0,2}\/)[^)\s]*)((?:\s+"[^"]*")?)\)/g;

  /**
   * AP-B2: a LaTeX picture as the appendix copies are written (AP-2): \includegraphics[alt={...},...]{address}.
   * Groups: 1 alt, 2 address. The alt's own braces are not nested.
   */
  const LATEX_PICTURE_PATTERN =
    /\\includegraphics\[[^\n]*?alt=\{([^}\n]*)\}[^\n]*?\]\{((?:data:|blob:|https?:)[^}\s]*)\}/g;

  /**
   * AP-B2: the safe alt applied to every picture in a payload. Used on the accessible group's own copy only.
   * AP-B2e: one copy, not two. This returns the module's safeAlt of the whole text (the bracket pairing, the
   * entity decode and the appendix copies' rewrite into Markdown pictures), as Convert mode does. The per-alt
   * helper _accessiblePdfSafeAlt and the \includegraphics alt pattern went with Resume's own copy.
   * @param {string} mmd
   * @returns {string}
   * @private
   */
  proto._accessiblePdfSafeAlts = function (mmd) {
    return window.MathPixAccessiblePdf.safeAlt(mmd);
  };

  /**
   * AP-B2: how many distinct pictures in some MMD have no short description. A picture used twice (an appendix
   * copy) counts once, and counts as described if any use carries an alt.
   * @param {string} mmd
   * @returns {number}
   * @private
   */
  proto._countAccessiblePdfUndescribed = function (mmd) {
    const described = new Map();
    const note = (address, alt) =>
      described.set(address, Boolean(described.get(address)) || alt.trim() !== "");
    for (const found of String(mmd).matchAll(PICTURE_PATTERN)) note(found[2], found[1]);
    // An appendix copy is a LaTeX picture; it counts under the same address as its body picture.
    for (const found of String(mmd).matchAll(LATEX_PICTURE_PATTERN)) note(found[2], found[1]);
    let count = 0;
    described.forEach((hasAlt) => {
      if (!hasAlt) count += 1;
    });
    return count;
  };

  /**
   * AP-B2: the sentence for a count of undescribed pictures ("" for none), from the module's own words.
   * @param {number} count
   * @returns {string}
   * @private
   */
  proto._accessiblePdfUndescribedLine = function (count) {
    const words = window.MathPixAccessiblePdf?.WORDS;
    if (!words || !(count > 0)) return "";
    if (count === 1) return words.undescribedOne;
    return words.undescribedMany.replace("{count}", String(count));
  };

  /**
   * AP-B2 (AP-1 § 4, row 2): while the box is ticked, the silent note says how many pictures have no
   * description. Hidden for none, or when the box is unticked or hidden. Spoken once, through the existing
   * size region, on the tick that changes its text, and never on a silent refresh (a registry write).
   * @param {{silent?:boolean}} [options]
   * @private
   */
  proto._refreshAccessiblePdfNote = function ({ silent = false } = {}) {
    const note = this.elements?.accessiblePdfNote;
    if (!note) return;
    const box = this.elements?.accessiblePdfBox;

    let text = "";
    if (box && box.checked && !this._isHiddenAccessiblePdfBox(box)) {
      const mmd = proto._stripAiNotes.call(
        this,
        proto._stripPageMarkers.call(this, this.getCurrentMMDContent()),
      );
      text = mmd ? this._accessiblePdfUndescribedLine(this._countAccessiblePdfUndescribed(mmd)) : "";
    }

    const previous = this._accessiblePdfNoteText || "";
    this._accessiblePdfNoteText = text;
    note.textContent = text;
    note.hidden = text === "";
    if (text !== "" && text !== previous && !silent) this._announceConvertSize(text);
  };

  /**
   * AP-B2: the closing line of a run. A warning that a person has to read stays until dismissed
   * ({ duration: 0 }, AGENTS.md § Notifications); it replaces showNotification for this one line, never
   * adds to it. Everything else goes the way it always did.
   * @param {string} message
   * @param {"success"|"error"|"warning"|"info"} type
   * @private
   */
  proto._showRunLine = function (message, type) {
    if (type === "warning" && typeof window.notifyWarning === "function") {
      window.notifyWarning(message, { duration: 0 });
      return;
    }
    this.showNotification(message, type);
  };

  // =========================================================================
  // CONVERT FUNCTIONALITY
  // =========================================================================

  /**
   * Update convert button enabled state based on checkbox selection
   * @private
   */
  proto.updateConvertButtonState = function () {
    window.MathPixExportGroups?.refresh();
    if (!this.elements.convertBtn) return;

    // AP-B2: Select All can tick a box that is hidden; it is put right here, before it counts.
    Array.from(this.elements.convertFormatCheckboxes || []).forEach((cb) => {
      if (this._isHiddenAccessiblePdfBox(cb)) cb.checked = false;
    });
    const hasSelection = Array.from(
      this.elements.convertFormatCheckboxes || [],
    ).some((cb) => cb.checked);
    const hasContent = !!this.restoredSession?.currentMMD;

    this.elements.convertBtn.disabled = !hasSelection || !hasContent;
  };

  /**
   * Get selected conversion formats
   * @returns {string[]} Array of format values
   * @private
   */
  proto.getSelectedConvertFormats = function () {
    return Array.from(this.elements.convertFormatCheckboxes || [])
      .filter((cb) => cb.checked && !this._isHiddenAccessiblePdfBox(cb))
      .map((cb) => cb.value);
  };

  /**
   * Read the convert size limit using the same three-tier fallback the gate
   * has always used, so the gate and the convert-size indicator read one
   * limit. EMBEDDING override → CONVERT default → hard-coded 10 MB.
   * @returns {number} the limit in bytes
   * @private
   */
  proto._getConvertSizeLimit = function () {
    return (
      window.MATHPIX_CONFIG?.CONVERT?.EMBEDDING?.MAX_EMBEDDED_MMD_SIZE_BYTES ??
      window.MATHPIX_CONFIG?.CONVERT?.MAX_MMD_SIZE_BYTES ??
      10 * 1024 * 1024
    );
  };

  /**
   * Build the over-limit alert prose (the P8b wording) so the gate and the
   * convert-size indicator speak with one voice. Pure: depends only on the two
   * byte counts. Keeps the gate's existing fmtSize format (two-decimal MB)
   * verbatim — do not switch this to _formatBytes.
   * @param {number} embeddedSize - measured embedded MMD size in bytes
   * @param {number} maxBytes - the limit in bytes
   * @returns {string} the over-limit message
   * @private
   */
  proto._buildOverLimitMessage = function (embeddedSize, maxBytes) {
    const limitMB = (maxBytes / (1024 * 1024)).toFixed(0);
    const fmtSize = (bytes) => {
      if (bytes >= 1024 * 1024)
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
      if (bytes >= 1024) return `${Math.ceil(bytes / 1024)} KB`;
      return `${bytes} bytes`;
    };
    const overBy = fmtSize(embeddedSize - maxBytes);
    const totalSize = fmtSize(embeddedSize);
    return `This document is too large to convert via the API after embedding image data — about ${overBy} over the ${limitMB} MB limit (${totalSize} total). Try converting fewer formats at once, or contact support if this is a persistent issue with this document.`;
  };

  /**
   * Compose the visible readout text from a size breakdown and band. Pure.
   * The "over" detail reuses the P8b wording so the indicator and the gate
   * speak with one voice; the "close" detail surfaces the actionable image
   * breakdown; "under" shows the size alone. An unavailable estimate (a
   * chemistry image that could not be measured) overrides the band.
   * @param {{total:number, imageBytes:number, textBytes:number}} breakdown
   * @param {"under"|"close"|"over"} band
   * @param {number} limit - limit in bytes
   * @param {boolean} unavailable - true when an image could not be measured
   * @returns {{readout:string, detail:string}}
   */
  proto._composeConvertSizeReadout = function (breakdown, band, limit, unavailable) {
    if (unavailable) {
      return {
        readout: "Projected size: unavailable",
        detail:
          "An image could not be measured. Check your connection and try again.",
      };
    }
    const total = this._formatBytes(breakdown.total);
    const limitMB = (limit / (1024 * 1024)).toFixed(0);
    if (band === "over") {
      return {
        readout: `Projected size: ${total} — over the ${limitMB} MB limit`,
        detail: this._buildOverLimitMessage(breakdown.total, limit),
      };
    }
    if (band === "close") {
      return {
        readout: `Projected size: ${total} — close to the ${limitMB} MB limit`,
        detail: `Images ${this._formatBytes(breakdown.imageBytes)}, text ${this._formatBytes(breakdown.textBytes)}. Remove or shrink images to stay under the limit.`,
      };
    }
    return { readout: `Projected size: ${total}`, detail: "" };
  };

  /**
   * PM-1 (PM-D1c): page markers are page furniture, never part of what the
   * converter receives. Applied at each converter call site and to the
   * convert-size readout's input, and never inside getMMDForAPI (its second
   * caller writes the result back to currentMMD and would delete the markers).
   * Returns the text unchanged when the module is absent or the input is not
   * a string.
   * @param {string} text
   * @returns {string}
   * @private
   */
  proto._stripPageMarkers = function (text) {
    const markers = window.MathPixPageMarkers;
    if (typeof text !== "string" || typeof markers?.stripMarkers !== "function") {
      return text;
    }
    try {
      return markers.stripMarkers(text);
    } catch (error) {
      logWarn("stripMarkers threw; text left as it was", error);
      return text;
    }
  };

  /**
   * PF-2: the correction's own "%% AI:" notes are for the person checking, never
   * for a reader or the converter. Removes them from a COPY of the text; the
   * stored text, the editor and the saved session keep a note as it is. The rule
   * is the enhancer's own (extractUncertaintyMetadata in mathpix-ai-enhancer.js),
   * case for case: a note on its own line goes with its line; a note at the end
   * of a line goes from the first unescaped "%% AI:" to the end of the line and
   * the text before it stays, with no trailing space. (One deliberate
   * difference: a page marker at the very end of that line is kept.) A backslash before the
   * "%%" (a LaTeX-escaped percent), "%% AI" with no colon, and "%% AI:" with
   * nothing after it are left alone. Returns the same string when it holds no
   * note, and a non-string unchanged.
   * @param {string} text
   * @returns {string}
   * @private
   */
  proto._stripAiNotes = function (text) {
    if (typeof text !== "string") return text;

    const ownLineNote = /^%%\s*AI:\s*(.+)$/;
    const lineEndNote = /(?<!\\)%%\s*AI:\s*\S/;

    const lines = text.split("\n");
    const cleanedLines = [];
    let found = false;

    for (let i = 0; i < lines.length; i++) {
      if (ownLineNote.test(lines[i])) {
        found = true;
        const ownMarker = lines[i].match(/ <!-- page: \d+ -->(\r?)$/);
        if (ownMarker) cleanedLines.push(ownMarker[0].trimStart());
        continue;
      }

      const endAt = lines[i].search(lineEndNote);
      if (endAt < 0) {
        cleanedLines.push(lines[i]);
        continue;
      }

      // Every note on the line goes; the text before the first one stays. A
      // note after only whitespace is an own-line note that was indented, so
      // its whole line goes.
      found = true;
      const kept = lines[i].slice(0, endAt).trimEnd();

      // The one deliberate difference from the enhancer: a page marker sits at
      // the very end of its host line, so a note ahead of it would take the
      // marker with it and the page number would be lost. Keep the marker.
      const markerAtEnd = lines[i].slice(endAt).match(/(?: |^)<!-- page: \d+ -->(\r?)$/);
      if (markerAtEnd) {
        const marker = markerAtEnd[0].trimStart();
        cleanedLines.push(kept.length > 0 ? `${kept} ${marker}` : marker);
        continue;
      }

      if (kept.length > 0) cleanedLines.push(kept);
    }

    return found ? cleanedLines.join("\n") : text;
  };

  /**
   * Decide the band-transition announcement. Pure. Returns null on the first
   * compute (previousBand null) and when the band is unchanged, so a freshly
   * loaded document never startles and steady editing stays silent. Otherwise
   * it speaks for the band just entered.
   * @param {?("under"|"close"|"over")} previousBand
   * @param {"under"|"close"|"over"} nextBand
   * @returns {?string} the announcement, or null for no announcement
   */
  proto._convertSizeTransition = function (previousBand, nextBand) {
    if (previousBand == null || previousBand === nextBand) return null;
    if (nextBand === "over") return "Projected convert size is over the limit.";
    if (nextBand === "close")
      return "Projected convert size is close to the limit.";
    return "Projected convert size is back under the limit.";
  };

  /**
   * Infer whether the estimate is incomplete because a chemistry embed failed
   * (offline). A failed embed shows as a chemistry CDN URL that is present in
   * the MMD with a blobUrl in the live map, yet absent from the manifest the
   * estimator built. Pure aside from reading the live preview map. Returns
   * false when there is no chemistry, or every expected embed is present.
   * @param {string} mmdContent
   * @param {Array<{url:string, replacement:string}>} manifest
   * @returns {boolean}
   */
  proto._convertSizeUnavailable = function (mmdContent, manifest) {
    if (!mmdContent) return false;
    const chemMap =
      typeof window.getMathPixMMDPreview === "function"
        ? window.getMathPixMMDPreview()?.chemistryBlobUrlMap
        : null;
    if (!chemMap || chemMap.size === 0) return false;
    const embedded = new Set(manifest.map((entry) => entry.url));
    for (const [cdnUrl, chemEntry] of chemMap.entries()) {
      if (!chemEntry?.blobUrl) continue;
      if (!mmdContent.includes(cdnUrl)) continue;
      if (!embedded.has(cdnUrl)) return true;
    }
    return false;
  };

  /**
   * Write a band-transition message to the dedicated polite announce region.
   * Mirrors announceToScreenReader's set-then-clear, but on the convert-size
   * region (#resume-convert-size-announce), which is cleanly polite — unlike
   * the shared app announcer, which also carries role="alert". No-ops when the
   * region is absent (the indicator is an enhancement).
   * @param {string} message
   * @private
   */
  proto._announceConvertSize = function (message) {
    const region = this.elements?.convertSizeAnnounce;
    if (!region || !message) return;
    region.textContent = message;
    clearTimeout(this._convertSizeAnnounceTimer);
    this._convertSizeAnnounceTimer = setTimeout(() => {
      region.textContent = "";
    }, 3000);
  };

  /**
   * Refresh the convert-size indicator: read the same MMD and formats the gate
   * uses, project the embedded size and breakdown, write the readout silently,
   * and announce only on a genuine band transition. Fire-and-forget safe — it
   * catches its own errors and no-ops when the markup is absent, so it never
   * breaks the auto-save it hangs off. Matches the gate exactly via
   * getCurrentMMDContent + getSelectedConvertFormats, so the readout and the
   * gate never disagree on the boundary.
   * @private
   */
  proto._refreshConvertSizeIndicator = async function ({ silent = false } = {}) {
    // PF-12: the "Label the questions and answers" option follows the same triggers (a session
    // opening, an edit), so it is refreshed here, before any early return below. Silent.
    this._refreshAnswerLabelsOption?.();
    // AP-B2: the Accessible tagged PDF box follows the switch and the sign-in on the same triggers. Silent.
    this._syncAccessiblePdfOption?.();
    this._refreshAccessiblePdfNote?.({ silent });
    // B2-1 (ledger entry 88): a ticket taken before any await. The size work
    // below is async, so an older refresh can finish after a newer one; the
    // write is dropped unless this refresh is still the newest.
    this._convertSizeRefreshSeq = (this._convertSizeRefreshSeq || 0) + 1;
    const ticket = this._convertSizeRefreshSeq;
    try {
      const readoutEl = this.elements?.convertSizeReadout;
      if (!readoutEl) return; // enhancement absent — nothing to update
      const detailEl = this.elements?.convertSizeDetail;

      // PM-1 (PM-D1c): the readout sizes what the converter will receive.
      // PF-2: and no "%% AI:" note either.
      const mmd = proto._stripAiNotes.call(
        this,
        proto._stripPageMarkers.call(this, this.getCurrentMMDContent()),
      );
      if (!mmd) {
        readoutEl.hidden = true;
        readoutEl.textContent = "";
        readoutEl.removeAttribute("data-band");
        if (detailEl) {
          detailEl.hidden = true;
          detailEl.textContent = "";
        }
        this._lastConvertSizeBand = null;
        return;
      }

      // API formats only. Two reasons, both load-bearing:
      //   1. pickEncoders does `selectedFormats.every(f => safeList.includes(f))`,
      //      so an unrecognised browser-only value makes `allSafe` false and
      //      silently drops WebP from the candidate encoders for the WHOLE
      //      convert — a size regression, not a crash, and therefore easy to miss.
      //   2. The readout is about the Convert API's 10 MB body limit, which the
      //      browser-only formats are not subject to at all.
      const allSelected = this.getSelectedConvertFormats();
      // AP-B2: accessible.pdf is neither an API format nor a browser-only one (it is built from the API's
      // tex.zip by its own request). _isBrowserOnlyFormat lives in the SCORM export mixin and says false for
      // it, so it is taken out here by name, for the same pickEncoders reason as above.
      const selectedFormats = allSelected.filter(
        (f) => !this._isBrowserOnlyFormat?.(f) && f !== ACCESSIBLE_PDF_FORMAT,
      );

      // Nothing API-shaped selected: hide the readout rather than leave a stale
      // "close to the 10 MB limit" on screen. #resume-convert-btn is
      // aria-describedby this element, so a stale value would be announced as
      // the button's description.
      if (selectedFormats.length === 0) {
        readoutEl.hidden = true;
        readoutEl.textContent = "";
        readoutEl.removeAttribute("data-band");
        if (detailEl) {
          detailEl.hidden = true;
          detailEl.textContent = "";
        }
        // Null, not the previous band: _convertSizeTransition returns null on a
        // null previous band, so re-ticking an API format later does not fire a
        // spurious "back under the limit" announcement.
        this._lastConvertSizeBand = null;
        return;
      }

      // One manifest build for the offline check; the breakdown rebuilds it,
      // but P3's encode cache makes the second build cheap.
      const manifest = await this.buildManifest(mmd, selectedFormats);
      const unavailable = this._convertSizeUnavailable(mmd, manifest);
      // SR-1: size what the conversion will actually send, so the readout and
      // the guard share one decision about the appendix image copies.
      const projection = await this._projectConvertPayload(mmd, selectedFormats);
      const breakdown = await this._estimateConvertSizeBreakdown(
        projection.sourceMMD,
        selectedFormats,
      );
      const limit = this._getConvertSizeLimit();

      if (ticket !== this._convertSizeRefreshSeq) {
        logDebug("Convert-size refresh dropped: a newer refresh started", {
          ticket,
          newest: this._convertSizeRefreshSeq,
        });
        return;
      }

      let band = null;
      let readout;
      let detail;
      if (unavailable) {
        ({ readout, detail } = this._composeConvertSizeReadout(
          breakdown,
          "under",
          limit,
          true,
        ));
      } else {
        band = this._convertSizeBand(breakdown.total, limit);
        ({ readout, detail } = this._composeConvertSizeReadout(
          breakdown,
          band,
          limit,
          false,
        ));
      }

      readoutEl.hidden = false;
      readoutEl.textContent = readout;
      readoutEl.dataset.band = unavailable ? "unavailable" : band;
      if (detailEl) {
        detailEl.hidden = detail === "";
        detailEl.textContent = detail;
      }

      // Announce only on a real band change; stay silent while unavailable so
      // a transient offline blip does not speak, and keep the last known band.
      if (!unavailable) {
        const speech = this._convertSizeTransition(
          this._lastConvertSizeBand,
          band,
        );
        // A silent refresh (a registry write) updates the figure and the
        // remembered band but never speaks: the save has its own voice.
        if (speech && !silent) this._announceConvertSize(speech);
        this._lastConvertSizeBand = band;
      }
    } catch (err) {
      logError("_refreshConvertSizeIndicator failed", err);
    }
  };

  /**
   * Convert-path describe-at-load host and reusable seam. Runs the chemistry
   * registry writer to generate accessible descriptions into the registry,
   * then propagates that prose into the working MMD via writeMMDFromRegistry —
   * so a convert taken without ever opening the Image Manager ships prose
   * rather than raw <smiles>. Mirrors the manager-open host in
   * MathPixImageManagerUI._reconcileOnOpen, adapted to run on the restorer.
   *
   * A non-chemistry convert pays nothing: with no chemistry data the method
   * returns early, before touching the registry or the MMD.
   *
   * Future work: a progress step will wrap this method's call site in
   * handleConvert, and an "already current" skip check — avoiding regeneration
   * when the working MMD already carries the prose — belongs at the top of
   * this method.
   *
   * @param {Object} [options] - optional behaviour overrides
   * @param {Function} [options.shouldPush] - predicate evaluated exactly once,
   *   only when the chemistry writer wrote at least one field, immediately
   *   before the editor push. Returning false suppresses only the push
   *   (writeMMDFromRegistry): the chemistry writer still runs and the registry
   *   update is retained for the next propagation. When omitted the push always
   *   proceeds, preserving the convert host's existing behaviour.
   * @returns {Promise<{ ran: boolean, total: number, wrote: number, graphOnly: number, pushed: boolean }>}
   *   ran is false when the writer, registry, or chemistry data is absent.
   *   graphOnly is the count of structures written without PubChem data, which
   *   a later re-describe could upgrade once PubChem resolves.
   *   pushed is true only when writeMMDFromRegistry was called.
   */
  proto.describeChemistryIntoWorkingMMD = async function (options = {}) {
    const shouldPush = options.shouldPush;

    const chemWriter = window.MathPixChemistryRegistryWriter;
    if (
      !chemWriter ||
      typeof chemWriter.writeChemistryDescriptions !== "function"
    ) {
      return { ran: false, total: 0, wrote: 0, graphOnly: 0, pushed: false };
    }

    const registry = this.imageRegistry;
    if (!registry) {
      return { ran: false, total: 0, wrote: 0, graphOnly: 0, pushed: false };
    }

    const chemistryData =
      window.getMathPixController?.()?.resultRenderer?._chemistryData || [];
    if (chemistryData.length === 0) {
      // Nothing to describe — a non-chemistry convert pays nothing.
      return { ran: false, total: 0, wrote: 0, graphOnly: 0, pushed: false };
    }

    const workingMMD = this.getCurrentMMDContent() || "";
    // CDN-form so the writer's alt-slot keys match img.originalUrl on
    // recovered sessions (matches the manager-open host's cdnMMD).
    const cdnMMD =
      typeof this._translateBlobUrlsToCdnForMMD === "function"
        ? this._translateBlobUrlsToCdnForMMD(workingMMD)
        : workingMMD;
    const pristineMmd =
      this.restoredSession?.results?.mmd ||
      this.restoredSession?.currentMMD ||
      "";

    // Chemistry phase 2, item A: capture any OCR figure caption into an empty
    // registry title (stamped "original") before the chemistry writer runs, so
    // a real caption present in the MMD seeds the title ahead of any
    // synthesised one. CDN-form MMD, to match the writer's alt-slot keying.
    if (
      window.MathPixAltTextMMDSerialiser &&
      typeof window.MathPixAltTextMMDSerialiser.captureCaptionsIntoEmptyTitles ===
        "function"
    ) {
      window.MathPixAltTextMMDSerialiser.captureCaptionsIntoEmptyTitles(
        cdnMMD,
        registry,
      );
    }

    const chemResult = await chemWriter.writeChemistryDescriptions({
      registry,
      pristineMmd,
      workingMmd: cdnMMD,
      chemistryData,
    });
    const chemWrote = Array.isArray(chemResult?.results)
      ? chemResult.results.filter(
          (r) => r.altWritten || r.longWritten || r.textWritten,
        ).length
      : 0;
    const graphOnly = Array.isArray(chemResult?.results)
      ? chemResult.results.filter((r) => r.graphOnly).length
      : 0;

    let pushed = false;
    if (chemWrote > 0) {
      // Evaluate the caller's predicate exactly once, only now that there is
      // something to push, so an expensive check never runs for nothing.
      const mayPush = typeof shouldPush !== "function" || shouldPush();
      if (mayPush) {
        // Propagate registry prose into the working MMD.
        this.writeMMDFromRegistry(registry);
        pushed = true;
      } else {
        logInfo(
          "describeChemistryIntoWorkingMMD: editor push skipped because the editor changed during describe; registry prose retained for the next propagation",
        );
      }
    }

    logInfo(
      `describeChemistryIntoWorkingMMD: generated for ${chemResult?.total ?? 0} image(s), ${chemWrote} wrote a field`,
    );
    return {
      ran: true,
      total: chemResult?.total ?? 0,
      wrote: chemWrote,
      graphOnly,
      pushed,
    };
  };

  /**
   * Handle convert button click
   * Follows the pattern from mathpix-convert-ui.js
   * @private
   */
  proto.handleConvert = async function () {
    if (this.isConverting) {
      logWarn("Conversion already in progress");
      return;
    }

    const selectedFormats = this.getSelectedConvertFormats();
    if (selectedFormats.length === 0) {
      this.showNotification(
        "Please select at least one format to convert to.",
        "warning",
      );
      return;
    }

    // Partition BEFORE any API-shaped work. The browser-only targets (SCORM,
    // standalone HTML) are built in-page with no Convert API call and no credit,
    // so every API guard below — the embedding pass, the 10 MB size gate, the
    // client lookup, validateMMD — has to sit inside the API branch. Each of
    // those used to `return` outright, which would silently abort a browser-only
    // run for reasons that do not apply to it.
    const browserFormats = selectedFormats.filter((f) =>
      this._isBrowserOnlyFormat?.(f),
    );
    // AP-B2: a third group. The Accessible tagged PDF runs after the others, from its own tex.zip request.
    const accessiblePdfSelected = selectedFormats.includes(ACCESSIBLE_PDF_FORMAT);
    const apiFormats = selectedFormats.filter(
      (f) => !this._isBrowserOnlyFormat?.(f) && f !== ACCESSIBLE_PDF_FORMAT,
    );

    // Item 1 / PF4 path 5: describe chemistry into the working MMD before the
    // read, so a convert taken without opening the Image Manager ships prose,
    // not raw <smiles>. Wrapped so a chemistry failure degrades to today's
    // behaviour (convert proceeds with existing content) rather than blocking.
    // Parcel T-10a: the person can restore another session while the describe
    // is awaited. isConverting is still false here, so nothing abandons the
    // press; compare the session object instead (every restore assigns a new
    // one). A replaced session drops the press, and the describe is told not
    // to push the old registry's prose into the new session's MMD.
    const pressSession = this.restoredSession;
    const isSameSession = () => this.restoredSession === pressSession;
    if (typeof this.describeChemistryIntoWorkingMMD === "function") {
      try {
        await this.describeChemistryIntoWorkingMMD({
          shouldPush: isSameSession,
        });
      } catch (chemErr) {
        logError(
          "Item 1 describe-at-load failed; converting with existing content",
          chemErr,
        );
      }
    }
    if (!isSameSession()) {
      logInfo("Convert press dropped: its session was replaced"); // T-10a
      return;
    }

    // Canonical read, shared by both branches. No longer reassigned here — the
    // API branch does its own image embedding on a local copy.
    // PM-1 (PM-D1c): the converter, and the docx heading map that reads the
    // same text, never see a page marker.
    // PF-2: nor a "%% AI:" note.
    const mmdContent = proto._stripAiNotes.call(
      this,
      proto._stripPageMarkers.call(this, this.getCurrentMMDContent()),
    );
    if (!mmdContent) {
      this.showNotification(
        "No MMD content available for conversion.",
        "error",
      );
      return;
    }

    this.isConverting = true;
    this.conversionResults = new Map();
    this._appendixCopiesDropped = false;
    this._docxHeadingsFailed = false; // HW-1b
    this._docxAltFailed = false; // UT-7
    this._htmlAltFailed = false; // UT-8
    this._pptxAltFailed = false; // PW-2
    this._pptxAltPartial = false; // OF-1
    this._pptxTitlesFailed = false; // OF-1
    this._docxDetailsFailed = false; // OF-1
    this._accessiblePdfOutcome = null; // AP-B2
    this._accessiblePdfBuildSent = false; // AP-B2
    // Parcel O-04: this run's token; an abandoned run finds it out of date.
    this._runToken = (this._runToken || 0) + 1;
    const runToken = this._runToken;
    const isCurrentRun = () => this._runToken === runToken;

    // Update UI. Cancel aborts the API job only, so it is meaningless — and
    // misleading — on a browser-only run.
    this.updateConvertButtonState();
    if (this.elements.convertCancelBtn)
      this.elements.convertCancelBtn.hidden =
        apiFormats.length === 0 && !accessiblePdfSelected;
    this.hideConvertErrors();
    window.MathPixExportGroups?.setAccountHelp("resume-convert-errors", false); // MS-4
    this.hideConvertDownloads();
    this.showConvertProgress(selectedFormats);
    // AP-B2 (1d.7): one line at the start, only when the box is ticked.
    if (accessiblePdfSelected) {
      this.showNotification(
        window.MathPixAccessiblePdf?.WORDS?.runStart || "Building the Accessible tagged PDF.",
        "info",
      );
    }

    // One sink for both branches, rendered once after the finally so the
    // role="alert" list announces a single time rather than twice.
    const errorMessages = [];

    try {
      // Sequential, not Promise.all: the browser build does synchronous DOM
      // parsing and N base64 encodes on the main thread, which would stall the
      // API client's polling timers if run alongside them.
      if (apiFormats.length > 0) {
        await this._runApiConvertFormats(apiFormats, mmdContent, errorMessages);
      }
      // Parcel O-04: an abandoned run builds nothing further.
      if (browserFormats.length > 0 && isCurrentRun()) {
        if (typeof this._runBrowserConvertFormats === "function") {
          await this._runBrowserConvertFormats(browserFormats, errorMessages);
        } else {
          // The export mixin failed to load. Say so per format rather than
          // leaving the rows spinning.
          for (const format of browserFormats) {
            this.updateConvertProgressItem(
              format,
              "error",
              "Browser export is unavailable",
            );
            errorMessages.push(
              `${this.getFormatInfo(format).label}: the browser export module is not loaded.`,
            );
          }
        }
      }
      // AP-B2: last, and only if the run is still current (O-04).
      if (accessiblePdfSelected && isCurrentRun()) {
        await this._runAccessiblePdfFormat(mmdContent, errorMessages);
      }
    } catch (error) {
      // Both runners contain their own failures; this is a last resort only.
      logError("Conversion failed:", error);
      errorMessages.push(error.message);
      // Parcel O-03: no toast here; the tail speaks this message once, with the rest.
    } finally {
      // Parcel O-04: an abandoned run leaves the page as the abandon left it,
      // and must not reset a newer run's state.
      if (isCurrentRun()) {
        this.isConverting = false;
        this.activeConversionId = null;
        const cancelBtn = this.elements.convertCancelBtn;
        const cancelHadFocus = cancelBtn && document.activeElement === cancelBtn;
        this.updateConvertButtonState();
        // Parcel T-69c: hand focus to Convert BEFORE hiding the focused
        // Cancel, so it never rests on <body> (as T-69b did for Convert mode).
        if (cancelHadFocus && this.elements.convertBtn)
          this.elements.convertBtn.focus();
        if (cancelBtn) cancelBtn.hidden = true;
        this.hideConvertProgress();
      }
    }

    // Parcel O-04: an abandoned run shows and says nothing.
    if (!isCurrentRun()) return;

    if (errorMessages.length > 0) {
      this.showConvertErrors(errorMessages);
    }
    window.MathPixExportGroups?.setAccountHelp("resume-convert-errors", Boolean(errorMessages.needsAccount));
    // MS-4: the account message goes once an export succeeds.
    if (this.conversionResults.size > 0 && !errorMessages.needsAccount && this._accountToastId) {
      window.dismissNotification?.(this._accountToastId);
      this._accountToastId = null;
    }

    if (this.conversionResults.size > 0) {
      this.showConvertDownloads();
    }

    // Parcel O-03: one spoken line per run. API failures speak as
    // "<label> failed: <reason>."; any other message in the sink speaks as itself.
    const apiFailures = errorMessages.apiFailures || [];
    // AP-B2: the Accessible tagged PDF's details sit in the results list but are never spoken.
    const apiBoxTexts = new Set([
      ...apiFailures.map((f) => f.boxText),
      ...(errorMessages.silentTexts || []),
    ]);
    const failureLines = [
      ...apiFailures.map((f) => f.spoken),
      ...errorMessages
        .filter((m) => !apiBoxTexts.has(m))
        .map((m) => (/[.!?]$/.test(m) ? m : `${m}.`)),
    ].join(" ");

    // "ready to download", not "downloaded": nothing has been saved yet. The
    // user's click on a download button is what writes the file, and that
    // click is also what keeps the browser from discarding it.
    // AP-2: when the appendix image copies were dropped to fit the size limit
    // the clause joins THIS line (rule C10: one polite line, never a second).
    const copiesClause = this._appendixCopiesDropped
      ? " The appendix image copies were left out to stay under the size limit."
      : "";
    // HW-1b (HW-D1): the same line carries one clause when the docx heading map
    // did not align and the original docx was kept (rule C10, never a second line).
    const headingsClause = this._docxHeadingsFailed
      ? " Word headings could not be set."
      : "";
    // OF-1: and one when the Word title and author could not be set.
    const detailsClause = this._docxDetailsFailed
      ? " Word file details could not be set."
      : "";
    // UT-7 (UT-D2): the same line carries one more clause when the Word alt text
    // could not be set from the registry and the file was kept as received.
    const altClause = this._docxAltFailed
      ? " Word alt text could not be set."
      : "";
    // UT-8 (UT-D3): and one more, after the Word clause, when the converter HTML
    // alt text could not be set. Same line, never a second raise.
    const htmlAltClause = this._htmlAltFailed
      ? " HTML alt text could not be set."
      : "";
    // PW-2: and one for PowerPoint, after the HTML clause, on the same line.
    // OF-1: or that a picture sent as a web address was left, or that only the titles failed.
    let pptxAltClause = "";
    if (this._pptxAltFailed) pptxAltClause = " PowerPoint alt text could not be set.";
    else if (this._pptxAltPartial) pptxAltClause = " Some PowerPoint alt text could not be set.";
    else if (this._pptxTitlesFailed) pptxAltClause = " PowerPoint slide titles could not be set.";
    // UT-9 (UT-D4): a proper singular and plural, never "format(s)", which a
    // screen reader speaks as "format s". Zero takes the plural.
    const readyCount = this.conversionResults.size;
    const readyLine = `${readyCount} ${readyCount === 1 ? "format" : "formats"} ready to download.`;
    // WCX (6 November 2026): a file that lost its headings or alt text is one a
    // reader may be unable to navigate or understand, so the line is an error.
    // An error toast stays until dismissed; a success or plain warning vanishes.
    // The appendix-copies clause alone is information and keeps its type.
    const accessibilityLost = Boolean(
      headingsClause || detailsClause || altClause || htmlAltClause || pptxAltClause,
    );
    // AP-B2: the Accessible tagged PDF adds its clause after the UT-8 clause, on this same line. A build that
    // gave a PDF, including one that failed the PDF/UA-2 check: a refusal or a failed build is in the failure
    // lines, and sets no result.
    const accessibleOutcome = this._accessiblePdfOutcome;
    const accessibleClause = accessibleOutcome?.clause ? ` ${accessibleOutcome.clause}` : "";
    const accessibleWarning = accessibleOutcome?.level === "warning";
    let readyType = "success";
    if (accessibilityLost) readyType = "error";
    else if (accessibleWarning) readyType = "warning";
    if (this.conversionResults.size > 0 && failureLines === "") {
      this._showRunLine(
        `${readyLine}${copiesClause}${headingsClause}${detailsClause}${altClause}${htmlAltClause}${pptxAltClause}${accessibleClause}`,
        readyType,
      );
    } else if (this.conversionResults.size > 0) {
      // T-84b (27 November 2026): some formats are ready and some failed. A
      // person has to read which failed, so this is always an error: it stays
      // until dismissed and is announced straight away, as when all of them fail.
      this.showNotification(
        `${readyLine}${copiesClause}${headingsClause}${detailsClause}${altClause}${htmlAltClause}${pptxAltClause}${accessibleClause} ${failureLines}`,
        "error",
      );
    } else if (errorMessages.needsAccount && failureLines === window.MathPixExportGroups.ACCOUNT_SENTENCE) {
      this._accountToastId = window.notifyError?.(failureLines) || null;
    } else if (failureLines !== "") {
      this.showNotification(`Conversion failed. ${failureLines}`, "error");
    }
  };

  /**
   * AP-2 (AP-D1): add a copy of each body image under its appendix heading, in
   * the conversion copy of the MMD only. Pure with respect to the stored MMD and
   * the registry. Degrades to the input unchanged when the serialiser, the
   * registry or the appendix is absent, or when it throws.
   * @param {string} rawMMD - canonical MMD, before image embedding
   * @returns {{ mmd: string, copies: number }}
   * @private
   */
  proto._withAppendixCopiesForConversion = function (rawMMD) {
    const unchanged = { mmd: rawMMD, copies: 0 };
    const serialiser = window.MathPixAltTextMMDSerialiser;
    if (
      !serialiser ||
      typeof serialiser.withAppendixImageCopies !== "function" ||
      !this.imageRegistry
    ) {
      return unchanged;
    }
    try {
      const result = serialiser.withAppendixImageCopies(
        rawMMD,
        this.imageRegistry,
        this.imageBlobUrlMap,
      );
      logInfo(`Convert: appendix image copies added: ${result.copies}`);
      return result;
    } catch (error) {
      logWarn("Convert: appendix image copies failed; converting without", error);
      return unchanged;
    }
  };

  /**
   * PF-4: the printed marks boxes ("out of 4", "[8]"), which the MMD never holds, go into
   * the conversion copy as a plain-words paragraph "Marks: out of 4" after the block they
   * follow, by the same plan the SCORM and web export uses (planMarksBoxes), so a declined
   * or skipped box adds nothing and a question total its heading already says is left out.
   * Nothing is stored; the stored text, the editor and the saved session are as they were.
   * Degrades to the input unchanged when the module, the line data or the original text is
   * absent, when the plan places nothing, when the text holds a carriage return (the plan
   * works on line feeds only), or when the planner throws.
   * @param {string} text - the conversion copy, before the heading step and the appendix copies
   * @returns {string}
   * @private
   */
  proto._withMarksAsWordsForConversion = function (text) {
    const markers = window.MathPixPageMarkers;
    if (
      typeof text !== "string" ||
      text.includes("\r") ||
      typeof markers?.planMarksBoxes !== "function" ||
      typeof markers?.planToPlainWords !== "function"
    ) {
      return text;
    }
    try {
      const plan = markers.planMarksBoxes({
        linesData: this.restoredSession?.linesData,
        originalMMD: this.restoredSession?.results?.mmd,
        workingMMD: text,
      });
      const words = markers.planToPlainWords(plan);
      return words ? words.text : text;
    } catch (error) {
      logWarn("Convert: marks boxes could not be placed; none sent", error);
      return text;
    }
  };

  /**
   * MB-15e: write the first body heading as `#` in the conversion copy. Degrades
   * to the input unchanged when the serialiser is absent or throws.
   * @param {string} rawMMD
   * @returns {string}
   * @private
   */
  proto._withTopLevelHeadingForConversion = function (rawMMD) {
    const serialiser = window.MathPixAltTextMMDSerialiser;
    if (
      !serialiser ||
      typeof serialiser.withFirstBodyHeadingAsTopLevel !== "function"
    ) {
      return rawMMD;
    }
    try {
      return serialiser.withFirstBodyHeadingAsTopLevel(rawMMD);
    } catch (error) {
      logWarn("Convert: first heading step failed; converting without", error);
      return rawMMD;
    }
  };

  /**
   * SR-1: the one place that decides what the Convert API will be sent. Adds
   * the appendix image copies, embeds, and if the copies alone push the payload
   * over the limit falls back to the document without them. The guard sends
   * `mmd`; the size readout sizes `sourceMMD`, so neither can drift from the
   * other. Pure with respect to the stored MMD and the registry.
   * @param {string} rawMMD - canonical MMD, before image embedding
   * @param {string[]} formats - API formats only
   * @returns {Promise<{mmd:string, sourceMMD:string, bytes:number, copies:number, fellBack:boolean}>}
   *   mmd: embedded payload; sourceMMD: pre-embedding MMD it was built from;
   *   fellBack: true only when dropping the copies brought it under the limit
   * @private
   */
  proto._projectConvertPayload = async function (storedMMD, formats) {
    const maxBytes = this._getConvertSizeLimit();
    // MB-15e: the first body heading goes out as `#` in the conversion copy
    // only; the stored MMD is never touched, and the fall-back keeps it too.
    // PF-4: the marks boxes go in first, on the text as stored (the plan finds each line by
    // its own words, which the heading step would change), so the readout and the send agree.
    const withMarks = this._withMarksAsWordsForConversion(storedMMD);
    const rawMMD = this._withTopLevelHeadingForConversion(withMarks);
    const withCopies = this._withAppendixCopiesForConversion(rawMMD);
    let sourceMMD = withCopies.mmd;
    let mmd = await this.getMMDForAPI(sourceMMD, formats);
    let bytes = new Blob([mmd]).size;
    let fellBack = false;

    // The copies double the bytes of every described image. If they alone
    // push the payload over the limit, convert without them (the encode memo
    // makes the second build cheap).
    if (withCopies.copies > 0 && bytes > maxBytes) {
      const withoutCopies = await this.getMMDForAPI(rawMMD, formats);
      const withoutBytes = new Blob([withoutCopies]).size;
      fellBack = withoutBytes <= maxBytes;
      // Over the limit either way: fall back too, so the guard reports the
      // document's own size exactly as it did before the copies existed.
      sourceMMD = rawMMD;
      mmd = withoutCopies;
      bytes = withoutBytes;
    }
    return { mmd, sourceMMD, bytes, copies: withCopies.copies, fellBack };
  };

  /**
   * Run the MathPix Convert API for the API-shaped formats only.
   *
   * Extracted from `handleConvert` so the browser-only formats can run
   * independently. Every guard that used to `return` out of `handleConvert` now
   * marks the API rows failed, records one message, and returns from HERE — so
   * an API problem (payload too large, no client, invalid MMD) can no longer
   * abort a browser-only export that is subject to none of those limits.
   *
   * Never rethrows.
   *
   * @param {string[]} apiFormats
   * @param {string} rawMMD - canonical MMD, before image embedding
   * @param {string[]} errorMessages - shared sink, rendered by the caller
   * @returns {Promise<void>}
   * @private
   */
  proto._runApiConvertFormats = async function (
    apiFormats,
    rawMMD,
    errorMessages,
  ) {
    // Parcel O-04: the token of the run that called this (read synchronously).
    const runToken = this._runToken;
    const isCurrentRun = () => this._runToken === runToken;

    const failAll = (message) => {
      if (!isCurrentRun()) return; // Parcel O-04
      for (const format of apiFormats) {
        this.updateConvertProgressItem(format, "error", message);
      }
      errorMessages.push(message);
    };

    // F-M Phase 4 (was Phase 8F): bytes-first embedding for the convert API.
    // getMMDForAPI encodes live registry bytes as dataURIs for OCR replacements,
    // chemistry RDKit renders, and user-added uploads; falls back to CDN URLs
    // when no bytes are available. Async because canvas.toBlob() is
    // callback-based. Only the API formats are passed — a browser-only value
    // reaching pickEncoders' `every()` gate would silently drop WebP from the
    // candidate encoders for the whole convert.
    //
    // AP-2 (AP-D1): the appendix image copies are added to this conversion copy
    // BEFORE embedding, so each copy carries the same blob URL as its body image
    // and getMMDForAPI embeds it with the same bytes. The stored MMD and the
    // registry are never touched.
    const maxBytes = this._getConvertSizeLimit();
    let mmdContent;
    let embeddedSize;
    let altSourceMMD; // UT-7: the conversion copy before embedding, for the alt pass
    try {
      const projection = await this._projectConvertPayload(rawMMD, apiFormats);
      mmdContent = projection.mmd;
      altSourceMMD = projection.sourceMMD;
      embeddedSize = projection.bytes;

      // Say so once in the success line when the copies were dropped to fit.
      if (projection.fellBack) {
        logWarn(
          `Convert: appendix image copies dropped (${projection.copies} copies, limit ${maxBytes}); converting without them (${embeddedSize} bytes)`,
        );
        this._appendixCopiesDropped = true;
      }
    } catch (error) {
      logError("Convert: image embedding failed", error);
      failAll(`Images could not be prepared for conversion: ${error.message}`);
      return;
    }

    // Parcel O-04: abandoned while the images were being prepared; send nothing.
    if (!isCurrentRun()) return;

    // F-M Phase 4: pre-flight size guard. Embedding can push MMD size from ~6 KB
    // to multi-MB; the Convert API enforces a 10 MB JSON body limit. Surface an
    // actionable safeAlert rather than letting the API reject with a generic
    // error. This limit is API-only — it must never gate the browser formats.
    logDebug(
      `Site 3 convert: post-embedding MMD size = ${embeddedSize} bytes (limit ${maxBytes})`,
    );
    if (embeddedSize > maxBytes) {
      const message = this._buildOverLimitMessage(embeddedSize, maxBytes);
      logError(
        `Site 3 convert: payload too large after embedding (${embeddedSize} > ${maxBytes})`,
      );
      if (typeof window.safeAlert === "function") {
        await window.safeAlert(message, "Document too large to convert");
      } else {
        this.showNotification(message, "error");
      }
      failAll(message);
      return;
    }

    const client = window.getMathPixConvertClient?.();
    if (!client) {
      failAll("Convert API client not available. Please refresh the page.");
      return;
    }

    const validation = client.validateMMD(mmdContent);
    if (!validation.valid) {
      failAll(validation.error);
      return;
    }

    logInfo("Starting API conversion for formats:", apiFormats);

    try {
      const results = await client.convertAndDownload(mmdContent, apiFormats, {
        documentName: this.restoredSession?.source?.filename, // WX-1
        onStart: (conversionId) => {
          // Parcel O-04: abandoned before its id existed; stop it now.
          if (!isCurrentRun()) {
            client.cancelConversion(conversionId);
            return;
          }
          this.activeConversionId = conversionId;
          logDebug("Conversion started:", conversionId);
        },
        onProgress: (status) => {
          if (!isCurrentRun()) return; // Parcel O-04
          this.updateConvertProgress(status);
        },
        onFormatComplete: (format, blob) => {
          if (!isCurrentRun()) return; // Parcel O-04
          logInfo(`Format complete: ${format} (${blob.size} bytes)`);
          this.updateConvertProgressItem(format, "completed");
          this.conversionResults.set(format, blob);
        },
        onComplete: (completionResult) => {
          if (!isCurrentRun()) return; // Parcel O-04
          logInfo("Conversion workflow complete:", {
            completed: completionResult.completed?.length || 0,
            failed: completionResult.failed?.length || 0,
          });

          // WD-4 (WD-D3): the client restyled the docx against the MMD it sent;
          // only the outcome is read here.
          this._docxHeadingsFailed = Boolean(
            completionResult.docx && completionResult.docx.failed,
          );
          this._docxDetailsFailed = Boolean(completionResult.docx?.detailsFailed); // OF-1

          // Parcel T-01: a failed format's row says so, whatever the poll last
          // reported (a download can fail after MathPix reported it complete).
          // T01-RESUME-ROWS-BEGIN
          (completionResult.failed || []).forEach((format) =>
            this.updateConvertProgressItem(format, "error"),
          );

          // Collect rather than render — the caller renders both branches'
          // errors together, once.
          if (completionResult.failed && completionResult.failed.length > 0) {
            for (const format of completionResult.failed) {
              const formatInfo = this.getFormatInfo(format);
              const error = completionResult.errors?.[format];
              const boxText = `${formatInfo.label}: ${error || "Unknown error"}`;
              errorMessages.push(boxText);
              // Parcel O-03: keep label and reason apart from the box's text so
              // the tail can speak "<label> failed: <reason>."
              (errorMessages.apiFailures ||= []).push({
                boxText,
                // Parcel T-01: the closing stop is added only when the reason has none.
                spoken: `${formatInfo.label} failed: ${
                  /[.!?]$/.test(error || "Unknown error")
                    ? error || "Unknown error"
                    : `${error || "Unknown error"}.`
                }`,
              });
            }
          }
        },
        onError: (error) => {
          logWarn("Format error:", error.message);
        },
      });

      // Parcel O-04: an abandoned run stores nothing.
      if (!isCurrentRun()) return;

      // WD-4: the client delivers the restyled docx on both paths (the callback
      // and this Map), so nothing is restyled here.
      // Store results from the returned Map (backup in case callbacks didn't fire)
      if (results && results.size > 0) {
        results.forEach((blob, format) => {
          if (!this.conversionResults.has(format)) {
            this.conversionResults.set(format, blob);
          }
        });
      }

      // UT-7 (UT-D2 option 1): after the heading map, set every picture's alt
      // text from the registry. An abandoned run was returned from above.
      await this._setConvertedAltText(altSourceMMD, mmdContent);
    } catch (error) {
      logError("API conversion failed:", error);
      // MS-4: no working account details: say what to do, with a way there.
      if (window.MathPixExportGroups?.isAccountError(error) && isCurrentRun()) {
        errorMessages.needsAccount = true;
        failAll(window.MathPixExportGroups.ACCOUNT_SENTENCE);
      } else {
        failAll(error.message);
      }
    }
  };

  /**
   * AP-B2: how many pictures, and how many bytes of main text, a converter's tex.zip holds. The PDF service
   * takes at most so many files and so large a .tex (LatexPdfConfig LIMITS), and is asked before anything is sent.
   * @param {Blob} zipBlob
   * @returns {Promise<{pictureCount:number, texBytes:number}>}
   * @private
   */
  proto._inspectAccessiblePdfZip = async function (zipBlob) {
    const zip = await window.JSZip.loadAsync(zipBlob);
    const extensions = window.LatexPdfConfig?.CONFIG?.IMAGE_EXTENSIONS || [];
    let pictureCount = 0;
    let texBytes = 0;
    for (const name of Object.keys(zip.files)) {
      if (zip.files[name].dir) continue;
      const extension = (/\.([^./\\]+)$/.exec(name) || [])[1]?.toLowerCase() || "";
      if (extensions.includes(extension)) pictureCount += 1;
      if (extension !== "tex") continue;
      const bytes = await zip.files[name].async("uint8array");
      texBytes = Math.max(texBytes, bytes.length);
    }
    return { pictureCount, texBytes };
  };

  /**
   * AP-B2: the Accessible tagged PDF, the third group of a run. Its own converter request for tex.zip (the
   * returned zip is never a download of its own), a check of the PDF service's limits, then the LaTeX PDF
   * tool's build. Resume sends no description map: short descriptions travel in the text (AP-1 section 3).
   * Records its outcome for the run's one closing line; never throws; never speaks (the tail does).
   * @param {string} rawMMD - canonical MMD, before image embedding
   * @param {string[]} errorMessages - shared sink, rendered by the caller
   * @returns {Promise<void>}
   * @private
   */
  proto._runAccessiblePdfFormat = async function (rawMMD, errorMessages) {
    const runToken = this._runToken;
    const isCurrentRun = () => this._runToken === runToken;
    const module = window.MathPixAccessiblePdf;
    const label = module?.WORDS?.label || "Accessible tagged PDF";

    // The progress row's own text: plain, silent, in step with what is happening.
    const setRowText = (text) => {
      const statusEl = this.elements.convertProgressList?.querySelector(
        `.resume-progress-item[data-format="${ACCESSIBLE_PDF_FORMAT}"] .progress-status`,
      );
      if (statusEl) statusEl.textContent = text;
    };
    // A refusal or a failure: the row says so and the sentence joins the failure lines like an API failure.
    const stop = (sentence, details = []) => {
      if (!isCurrentRun()) return;
      this.updateConvertProgressItem(ACCESSIBLE_PDF_FORMAT, "error", sentence);
      errorMessages.push(`${label}: ${sentence}`);
      // Details sit in the results list and are never spoken.
      details.forEach((detail) => {
        errorMessages.push(detail);
        (errorMessages.silentTexts ||= []).push(detail);
      });
    };

    if (!module || !window.LatexPdfTexZip || !window.JSZip) {
      stop(module?.WORDS?.unknownReason || "The PDF could not be built.");
      return;
    }

    try {
      this.updateConvertProgressItem(ACCESSIBLE_PDF_FORMAT, "processing");

      // 1. Its own payload: the same projection as tex.zip, then the bracket-safe alts, on this copy only.
      const maxBytes = this._getConvertSizeLimit();
      const projection = await this._projectConvertPayload(rawMMD, ["tex.zip"]);
      if (!isCurrentRun()) return;
      const sentMMD = this._accessiblePdfSafeAlts(projection.mmd);
      const undescribedCount = this._countAccessiblePdfUndescribed(projection.sourceMMD);
      const sentBytes = new Blob([sentMMD]).size;
      if (sentBytes > maxBytes) {
        stop(this._buildOverLimitMessage(sentBytes, maxBytes));
        return;
      }

      const client = window.getMathPixConvertClient?.();
      if (!client) {
        stop("Convert API client not available. Please refresh the page.");
        return;
      }
      const validation = client.validateMMD(sentMMD);
      if (!validation.valid) {
        stop(validation.error);
        return;
      }

      // 2. Its own converter request for tex.zip, through the same client.
      let ownError = "";
      const results = await client.convertAndDownload(sentMMD, ["tex.zip"], {
        onStart: (conversionId) => {
          if (!isCurrentRun()) {
            client.cancelConversion(conversionId);
            return;
          }
          this.activeConversionId = conversionId;
        },
        onComplete: (completion) => {
          ownError = completion?.errors?.["tex.zip"] || "";
        },
      });
      if (!isCurrentRun()) return;
      const zip = results instanceof Map ? results.get("tex.zip") : null;
      if (!zip) {
        const outcome = module.describeOutcome({ ok: false, reason: "bad-zip" });
        stop(outcome.clause, ownError ? [ownError] : []);
        return;
      }

      // 3. The PDF service's limits, asked before anything is sent to it.
      const refusal = module.preflight(await this._inspectAccessiblePdfZip(zip));
      if (!isCurrentRun()) return;
      if (refusal) {
        stop(refusal.message);
        return;
      }

      // 4. The build. From here a request is on its way to the PDF service, so Cancel must stop it.
      this._accessiblePdfBuildSent = true;
      setRowText("Building...");
      const result = await window.LatexPdfTexZip.buildFromTexZip(zip, {
        title: module.titleFor({
          filename: this.restoredSession?.source?.filename,
          mmd: rawMMD,
        }),
        descriptions: {},
        hooks: {
          shouldStop: () => !isCurrentRun(),
          onBusy: ({ attempt, seconds, maxAttempts }) =>
            setRowText(
              `The PDF service is busy. Trying again in ${seconds} ${seconds === 1 ? "second" : "seconds"} (try ${attempt} of ${maxAttempts}).`,
            ),
        },
      });
      if (!isCurrentRun()) return;

      // 5. Passed or warned: the PDF is a result. Anything else stops here with its sentence.
      const outcome = module.describeOutcome(result, { undescribedCount });
      const pdf = result && result.ok ? result.pdf : null;
      if (outcome.level === "error" || !pdf?.base64) {
        const failed = outcome.level === "error" ? outcome : module.describeOutcome({ ok: false, reason: "build-failed" });
        stop(failed.clause, failed.details);
        return;
      }
      this.conversionResults.set(
        ACCESSIBLE_PDF_FORMAT,
        window.LatexPdfUtils.base64ToBlob(pdf.base64, pdf.mediaType || "application/pdf"),
      );
      this.updateConvertProgressItem(ACCESSIBLE_PDF_FORMAT, "completed");
      this._accessiblePdfOutcome = outcome;
      // AP-B5: a failed check still gives the PDF, so its failed-rule details sit in the results list, never spoken.
      if (result.validation && result.validation.status === "FAILED") {
        (outcome.details || []).forEach((detail) => {
          errorMessages.push(detail);
          (errorMessages.silentTexts ||= []).push(detail);
        });
      }
    } catch (error) {
      logError("Accessible tagged PDF failed", error);
      stop(module.WORDS.unknownReason);
    }
  };

  /**
   * UT-7 (UT-D2 option 1): the converter mangles a lone square bracket in alt
   * text (UT-6), so after conversion the Word file and the converter HTML take
   * their alt text from the registry, all or nothing per file. A Word mismatch
   * sets `_docxAltFailed`, which the convert outcome line turns into one clause
   * (rule C10). UT-8 (UT-D3): an HTML mismatch sets `_htmlAltFailed`, one more
   * clause on the same line, after the Word clause. Never throws.
   * PW-2: the PowerPoint file takes its descriptions (matched by picture bytes),
   * slide titles and file title; `_pptxAltFailed` adds one more clause.
   * @param {string} sourceMMD - the conversion copy of the MMD, before embedding
   * @param {string} [sentMMD] - the text posted to the converter (PowerPoint only)
   * @returns {Promise<void>}
   * @private
   */
  proto._setConvertedAltText = async function (sourceMMD, sentMMD) {
    const runToken = this._runToken;
    const altText = window.MathPixDocxAltText;
    if (!altText || typeof sourceMMD !== "string") return;
    try {
      const expected = altText.expectedAltsFromMMD(
        sourceMMD,
        this.imageRegistry,
        this.imageBlobUrlMap,
      );
      if (!expected) return;

      const docx = this.conversionResults.get("docx");
      if (docx) {
        const result = await altText.setDocxAltText(
          docx,
          expected.alts,
          expected.decorative,
          expected.shapes,
        );
        this.conversionResults.set("docx", result.blob);
        this._docxAltFailed = result.failed;
        logInfo(`Convert: Word alt text ${result.reason} (${result.changed} set)`);
      }

      const html = this.conversionResults.get("html");
      if (html) {
        const result = await altText.setHtmlAltText(html, expected.alts);
        this.conversionResults.set("html", result.blob);
        this._htmlAltFailed = result.failed;
        logInfo(`Convert: HTML alt text ${result.reason} (${result.changed} set)`);
      }

      const pptx = this.conversionResults.get("pptx");
      if (pptx && typeof sentMMD === "string") {
        if (!window.MathPixPptxMend) {
          logWarn("Convert: PowerPoint step not loaded, file delivered as received");
          this._pptxAltFailed = expected.alts.length > 0;
          return;
        }
        const result = await window.MathPixPptxMend.mend(pptx, {
          bodyMmd: sentMMD,
          sourceMmd: sourceMMD,
          expected,
          documentName: this.restoredSession?.source?.filename,
        });
        // The step takes seconds: a run abandoned meanwhile (Parcel O-04) stores nothing.
        if (this._runToken !== runToken) return;
        this.conversionResults.set("pptx", result.blob);
        this._pptxAltFailed = result.failed;
        this._pptxAltPartial = Boolean(result.partial); // OF-1
        this._pptxTitlesFailed = !result.failed && Boolean(result.report.problems?.length); // OF-1
        logInfo(`Convert: PowerPoint ${result.report.delivered}`);
      }
    } catch (error) {
      logError("Convert: alt text pass failed, files delivered as received", error);
      if (this.conversionResults.has("docx")) this._docxAltFailed = true;
      if (this.conversionResults.has("html")) this._htmlAltFailed = true;
      if (this.conversionResults.has("pptx")) this._pptxAltFailed = true;
    }
  };


  /**
   * Parcel O-04: abandon a conversion still running because its session has
   * been replaced. Stops the client polling (as Cancel does), puts the controls
   * back to idle and writes no status or toast; the new session's own restore
   * line is the voice. A late return finds its token out of date. A browser-only
   * build already under way cannot be stopped from here.
   * Parcel T-69b: `handFocusTo` is the element that takes focus if Cancel has
   * it, before Cancel is hidden; a replaced session passes nothing and focus
   * is left alone.
   * Parcel T-69c: returns true if a run was abandoned, so a replaced-session
   * caller logs it; a user Cancel does not.
   * @param {{handFocusTo?: HTMLElement|null}} [options]
   * @returns {boolean}
   * @private
   */
  proto._abandonRun = function ({ handFocusTo = null } = {}) {
    if (!this.isConverting) return false;
    this._runToken = (this._runToken || 0) + 1;

    const client = window.getMathPixConvertClient?.();
    if (client && this.activeConversionId) {
      client.cancelConversion(this.activeConversionId);
    }
    this.activeConversionId = null;
    // AP-B2: a build already sent to the PDF service is stopped here too. Once.
    if (this._accessiblePdfBuildSent) window.LatexPdfApi?.cancelAll?.();
    this.isConverting = false;
    const cancelBtn = this.elements.convertCancelBtn;
    const cancelHadFocus = cancelBtn && document.activeElement === cancelBtn;
    this.updateConvertButtonState();
    if (cancelHadFocus && handFocusTo) handFocusTo.focus();
    if (cancelBtn) cancelBtn.hidden = true;
    this.hideConvertProgress();
    return true;
  };

  /**
   * Cancel ongoing conversion.
   *
   * HW-1c: this used to set a `conversionAborted` flag that nothing read, so
   * Cancel said "Conversion cancelled" and stopped nothing: the run stayed
   * converting and every later Convert press returned at the in-progress guard
   * in silence, until a reload. It now abandons the run as O-04 does (token
   * bumped, client polling stopped, controls back to idle), so a late reply is
   * ignored and Convert works again at once. Focus was on Cancel, which is
   * hidden here, so it moves to Convert rather than being lost to the page.
   * @private
   */
  proto.cancelConversion = function () {
    if (!this.isConverting) return;
    // AP-B2: read before the abandon, which stops the build. One line, one extra clause, only when the build
    // had been sent: the PDF service may still finish it.
    const buildSent = Boolean(this._accessiblePdfBuildSent);
    // Parcel T-69b: the hand-over to Convert happens inside _abandonRun,
    // before it hides the focused Cancel.
    this._abandonRun({ handFocusTo: this.elements.convertBtn });
    const cancelClause = window.MathPixAccessiblePdf?.WORDS?.cancelClause;
    this.showNotification(
      buildSent && cancelClause
        ? `Conversion cancelled. ${cancelClause}`
        : "Conversion cancelled",
      "info",
    );
    logInfo("Conversion cancelled by user");
  };

  /**
   * Show conversion progress UI
   * Mirrors mathpix-convert-ui.js showProgress
   * @param {string[]} formats - Formats being converted
   * @private
   */
  proto.showConvertProgress = function (formats) {
    if (!this.elements.convertProgress || !this.elements.convertProgressList)
      return;

    // Clear existing items
    this.elements.convertProgressList.innerHTML = "";

    // Create progress item for each format
    formats.forEach((format) => {
      const formatInfo = this.getFormatInfo(format);
      const item = document.createElement("div");
      item.className = "resume-progress-item";
      item.dataset.format = format;
      item.dataset.status = "pending";

      item.innerHTML = `
      <span class="progress-icon">${getIcon("hourglass")}</span>
      <span class="progress-format">${formatInfo.label}</span>
      <span class="progress-status">Waiting...</span>
    `;

      this.elements.convertProgressList.appendChild(item);
    });

    this.elements.convertProgress.hidden = false;
    logDebug("Progress UI shown for formats:", formats);
  };

  /**
   * Update a progress item status
   * Mirrors mathpix-convert-ui.js pattern
   * @param {string} format - Format being updated
   * @param {string} status - New status (pending, processing, completed, error)
   * @param {string} [message] - Optional message for errors
   * @private
   */
  proto.updateConvertProgressItem = function (format, status, message) {
    const item = this.elements.convertProgressList?.querySelector(
      `.resume-progress-item[data-format="${format}"]`,
    );
    if (!item) return;

    item.dataset.status = status;

    const icon = item.querySelector(".progress-icon");
    const statusEl = item.querySelector(".progress-status");

    const iconNames = {
      pending: "hourglass",
      processing: "refresh",
      completed: "checkCircle",
      error: "error",
    };

    const statusTexts = {
      pending: "Waiting...",
      processing: "Converting...",
      completed: "Complete!",
      error: message || "Failed",
    };

    if (icon) icon.innerHTML = getIcon(iconNames[status] || "hourglass");
    if (statusEl) statusEl.textContent = statusTexts[status] || status;
  };

  /**
   * Update progress display from API status
   * @param {Object} status - Status object from API client
   * @private
   */
  proto.updateConvertProgress = function (status) {
    if (!status) return;

    // Update individual format items based on formatStatuses
    if (status.formatStatuses) {
      Object.entries(status.formatStatuses).forEach(
        ([format, formatStatus]) => {
          this.updateConvertProgressItem(
            format,
            formatStatus.status || "processing",
          );
        },
      );
    }
  };

  /**
   * Hide conversion progress UI
   * @private
   */
  proto.hideConvertProgress = function () {
    if (this.elements.convertProgress) {
      this.elements.convertProgress.hidden = true;
    }
  };

  /**
   * Show conversion downloads
   * Mirrors mathpix-convert-ui.js showDownloads
   * @private
   */
  proto.showConvertDownloads = function () {
    if (
      !this.elements.convertDownloads ||
      !this.elements.convertDownloadButtons
    )
      return;

    // Clear existing buttons
    this.elements.convertDownloadButtons.innerHTML = "";

    // Get base filename from source
    const baseFilename =
      this.restoredSession?.source?.filename?.replace(/\.[^/.]+$/, "") ||
      "document";

    // Create download button for each result
    this.conversionResults.forEach((blob, format) => {
      const formatInfo = this.getFormatInfo(format);
      const button = document.createElement("button");
      button.type = "button";
      button.className =
        "resume-btn resume-btn-secondary resume-download-format-btn";
      button.innerHTML = `${getIcon("download")} ${formatInfo.label}`;

      // Generate filename
      const filename = `${baseFilename}-converted${formatInfo.extension}`;

      button.addEventListener("click", () => {
        this.triggerDownload(blob, filename);
      });

      this.elements.convertDownloadButtons.appendChild(button);
    });

    this.elements.convertDownloads.hidden = false;
    logDebug("Downloads shown:", this.conversionResults.size);
  };

  /**
   * Trigger download for a blob
   * @param {Blob} blob - File blob
   * @param {string} filename - Suggested filename
   * @private
   */
  proto.triggerDownload = function (blob, filename) {
    try {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.style.display = "none";

      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      // Clean up URL after short delay
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      this.showNotification(`Downloaded ${filename}`, "success");
      logInfo("Download triggered:", filename);
    } catch (error) {
      logError("Download failed:", error);
      this.showNotification(`Download failed: ${error.message}`, "error");
    }
  };

  /**
   * Hide conversion downloads
   * @private
   */
  proto.hideConvertDownloads = function () {
    if (this.elements.convertDownloads) {
      this.elements.convertDownloads.hidden = true;
    }
  };

  /**
   * Clear the previous session's converted files and their on-screen
   * status, keeping the ticked formats (parcel 10c). Takes back from the
   * shared store only the copies this session put there, so Upload's own
   * conversions are left alone.
   * @private
   */
  proto.clearConversionResults = function () {
    // Parcel O-04: a run still going belongs to the session being replaced.
    if (this._abandonRun())
      logInfo("Conversion abandoned: its session was replaced");
    const store = window.getMathPixConvertUI?.()?.completedDownloads;
    if (store && this.conversionResults) {
      this.conversionResults.forEach((blob, format) => {
        if (store.get(format) === blob) store.delete(format);
      });
    }
    this.conversionResults = new Map();
    this.hideConvertProgress();
    this.hideConvertDownloads();
    this.hideConvertErrors();
    logDebug("Previous session's conversions cleared");
  };

  /**
   * Download a converted file
   * @param {string} format - Format type
   * @param {Object} result - Conversion result with blob and filename
   * @private
   */
  proto.downloadConvertedFile = function (format, result) {
    try {
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = result.filename;
      link.click();
      URL.revokeObjectURL(url);
      this.showNotification(`Downloaded ${result.filename}`, "success");
    } catch (error) {
      logError("Download failed:", error);
      this.showNotification(`Download failed: ${error.message}`, "error");
    }
  };

  /**
   * Show conversion error
   * @param {string} message - Error message
   * @private
   */
  proto.showConvertError = function (message) {
    this.showConvertErrors([message]);
  };

  /**
   * Show multiple conversion errors
   * @param {string[]} messages - Error messages
   * @private
   */
  proto.showConvertErrors = function (messages) {
    if (!this.elements.convertErrors || !this.elements.convertErrorList) return;

    // Clear and populate error list
    this.elements.convertErrorList.innerHTML = "";
    messages.forEach((msg) => {
      const li = document.createElement("li");
      li.textContent = msg;
      this.elements.convertErrorList.appendChild(li);
    });

    this.elements.convertErrors.hidden = false;
    logDebug("Errors shown:", messages.length);
  };

  /**
   * Hide conversion errors
   * @private
   */
  proto.hideConvertErrors = function () {
    if (this.elements.convertErrors) {
      this.elements.convertErrors.hidden = true;
    }
  };

  /**
   * Get user-friendly format label
   * @param {string} format - Format value
   * @returns {string} Display label
   * @private
   */
  proto.getFormatLabel = function (format) {
    return this.getFormatInfo(format).label;
  };

  /**
   * Get format info object with label and extension
   * Mirrors mathpix-convert-ui.js getFormatInfo - includes ALL supported formats
   * @param {string} format - Format key
   * @returns {Object} Format info with label and extension
   * @private
   */
  proto.getFormatInfo = function (format) {
    // AP-B2: the Accessible tagged PDF, named from the module's own words.
    if (format === ACCESSIBLE_PDF_FORMAT) {
      return {
        label:
          window.MathPixAccessiblePdf?.WORDS?.label || "Accessible tagged PDF",
        extension: "-accessible.pdf",
      };
    }

    // Browser-only export targets first. Their records deliberately live in the
    // export mixin rather than MATHPIX_CONFIG.CONVERT.FORMATS, because that
    // object doubles as the Convert API's format whitelist. Optional-call so
    // this file still works if the export mixin failed to load.
    const browserInfo = this._getBrowserFormatInfo?.(format);
    if (browserInfo) return browserInfo;

    // Try to get from config first
    if (
      typeof MATHPIX_CONFIG !== "undefined" &&
      MATHPIX_CONFIG.CONVERT?.FORMATS?.[format]
    ) {
      return MATHPIX_CONFIG.CONVERT.FORMATS[format];
    }

    // Complete fallback defaults matching PDF mode
    // FORMAT-REGISTRY-SIBLING: adding/removing a format? grep FORMAT-REGISTRY-SIBLING and visit every hit (plus the tools.html checkbox/tab/panel blocks).
    const defaults = {
      docx: { label: "Word document (.docx)", extension: ".docx" },
      pdf: { label: "PDF, made from the web page", extension: "-html.pdf" }, // Parcel O-01
      "tex.zip": { label: "LaTeX (ZIP)", extension: ".tex.zip" },
      "latex.pdf": { label: "PDF, made from LaTeX", extension: "-latex.pdf" }, // Parcel O-01
      html: { label: "Web page made by MathPix", extension: ".html" },
      md: { label: "Markdown", extension: ".md" },
      pptx: { label: "PowerPoint (PPTX)", extension: ".pptx" },
      "mmd.zip": { label: "MMD Archive (ZIP)", extension: ".mmd.zip" },
      "md.zip": { label: "Markdown Archive (ZIP)", extension: ".md.zip" },
      "html.zip": { label: "HTML Archive (ZIP)", extension: ".html.zip" },
      xlsx: { label: "Excel (XLSX)", extension: ".xlsx" },
    };

    return (
      defaults[format] || {
        label: format.toUpperCase(),
        extension: `.${format}`,
      }
    );
  };

  /**
   * Update Select All checkbox state based on individual checkboxes
   * @private
   */
  proto.updateSelectAllState = function () {
    if (
      !this.elements.convertSelectAll ||
      !this.elements.convertFormatCheckboxes
    ) {
      return;
    }

    // AP-B2: a hidden Accessible tagged PDF box is not a member of "all".
    const checkboxes = Array.from(this.elements.convertFormatCheckboxes).filter(
      (cb) => !this._isHiddenAccessiblePdfBox(cb),
    );
    const allChecked = checkboxes.every((cb) => cb.checked);
    const someChecked = checkboxes.some((cb) => cb.checked);

    this.elements.convertSelectAll.checked = allChecked;
    this.elements.convertSelectAll.indeterminate = someChecked && !allChecked;
  };

  console.log("[SessionRestorer] Convert mixin loaded");
})();
