// ─── MathPixSessionRestorer Restore Mixin ────────────────────────────────────
// Main restoration orchestrator.
// Depends on: session-restorer-core.js
// ─────────────────────────────────────────────────────────────────────────────

(function () {
  "use strict";

  if (!window._SRShared) {
    console.error(
      "[SessionRestorer] session-restorer-core.js must load before session-restorer-restore.js",
    );
    return;
  }

  const { logError, logWarn, logInfo, logDebug, getIcon, RESTORER_CONFIG } =
    window._SRShared;
  const proto = MathPixSessionRestorer.prototype;

  // ── Resume chemistry copy buttons (MRC-66) ──────────────────────────────
  // The button's text sits in an aria-hidden span (built on the first press
  // from the markup's own text) and only that span and the icon are swapped,
  // so the swap is not spoken. The constant aria-label is the button's name.
  const COPY_LABEL_CLASS = "code-copy-button-label";
  const COPIED_TEXT = "Copied!";
  const COPY_RESET_MS = 2000;
  const COPY_IDENTIFIER_RESET_MS = 1500;
  const ICON_MODE = Object.freeze({ CHECK: "check", HIDE: "hide" });
  const ANNOUNCE_SMILES_COPIED = "SMILES notation copied to clipboard";
  const ANNOUNCE_INCHI_COPIED = "InChI identifier copied to clipboard";

  /**
   * Wrap the button's visible text in an aria-hidden span, once.
   * @param {HTMLElement} button - Copy button element
   * @returns {HTMLElement|null} The label span, or null when the button has no text
   */
  function ensureCopyLabel(button) {
    const existing = button.querySelector(`.${COPY_LABEL_CLASS}`);
    if (existing) return existing;

    const textNodes = Array.from(button.childNodes).filter(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
    );
    const textNode = textNodes[textNodes.length - 1];
    if (!textNode) return null;

    const label = document.createElement("span");
    label.className = COPY_LABEL_CLASS;
    label.setAttribute("aria-hidden", "true");
    label.dataset.copyText = textNode.textContent.trim().replace(/\s+/g, " ");
    label.textContent = label.dataset.copyText;
    textNode.replaceWith(" ", label);
    return label;
  }

  /**
   * Show "Copied!" on a copy button, then restore the configured text and icon.
   * @param {HTMLElement} button - Copy button element
   * @param {{iconMode: string, resetMs: number}} options - Icon swap and delay
   */
  function showCopiedLabel(button, { iconMode, resetMs }) {
    const label = ensureCopyLabel(button);
    if (!label) return;

    const iconEl = button.querySelector("[data-icon]");
    if (iconEl && iconEl._copyOriginalHtml === undefined) {
      iconEl._copyOriginalHtml = iconEl.innerHTML;
    }

    label.textContent = COPIED_TEXT;
    if (iconEl && iconMode === ICON_MODE.CHECK && typeof window.getIcon === "function") {
      iconEl.innerHTML = window.getIcon("check");
    }
    if (iconEl && iconMode === ICON_MODE.HIDE) {
      iconEl.style.display = "none";
    }

    // Restore the configured text, not what was read, so a second press
    // inside the delay cannot leave "Copied!" behind.
    clearTimeout(label._resetTimer);
    label._resetTimer = setTimeout(() => {
      label.textContent = label.dataset.copyText;
      if (iconEl) {
        iconEl.innerHTML = iconEl._copyOriginalHtml;
        iconEl.style.display = "";
      }
    }, resetMs);
  }

  /**
   * Announce once through the shared announcer, resolved at call time.
   * @param {string} message - Text to announce
   */
  function announceCopied(message) {
    window.accessibilityHelpers?.announce(message, "polite");
  }

  // Companion stamp recording which document the restored mirror belongs to.
  // Cross-reference MIRROR_SOURCE_KEY in mathpix-context-manager.js: the manager
  // owns and clears this companion stamp (it is reset alongside the mirror); the
  // restorer writes it here to record the source filename the mirror was
  // restored from. The two IIFEs share no import, so each declares the literal
  // independently. Declared at module scope (not inline at the write site)
  // because the next parcel reads this key at the very top of
  // extractAndRestoreContext and must reference the same declaration without a
  // temporal-dead-zone error.
  const MIRROR_SOURCE_KEY = "mathpix-context-current-source";

  // PM-1 (PM-D1b): the page-marker module may be absent; warn once, then stay quiet.
  let pageMarkersMissingWarned = false;

  /**
   * PM-1 (PM-D1b): the one place every load path writes page markers. Called
   * before original and baseline are taken, from restoreSession, both ZIP
   * version switches and the stored-version return visit, so a restore leaves
   * current equal to original and flags nothing as edited. Idempotent and
   * never throws: on any failure the text comes back unchanged.
   *
   * @param {{ workingMMD: string, originalMMD: string, linesData: Object }} args
   *   originalMMD and workingMMD must be the RAW OCR text and the text to mark
   *   (CDN form: the picture matcher reads top_left_x from the URL).
   * @returns {string} the marked text, or workingMMD unchanged
   */
  proto._applyPageMarkers = function ({ workingMMD, originalMMD, linesData } = {}) {
    if (typeof workingMMD !== "string" || workingMMD === "") return workingMMD;
    const markers = window.MathPixPageMarkers;
    if (!markers || typeof markers.ensurePageMarkers !== "function") {
      if (!pageMarkersMissingWarned) {
        pageMarkersMissingWarned = true;
        logWarn("MathPixPageMarkers is not loaded; page markers are not written");
      }
      return workingMMD;
    }
    try {
      const result = markers.ensurePageMarkers({ workingMMD, originalMMD, linesData });
      logInfo(
        `Page markers: inserted ${result?.inserted?.length ?? 0}, declined ${result?.declined?.length ?? 0}`,
      );
      return typeof result?.text === "string" ? result.text : workingMMD;
    } catch (error) {
      logWarn("ensurePageMarkers threw; text left unmarked", error);
      return workingMMD;
    }
  };

  /**
   * Phase 8C-CT-3e: shared paint helper for the resume panel's comprehensive
   * description. Prefers the cached HTML form, regenerates on miss if the
   * engine is available and `compPubData` was supplied, and falls back to
   * the cached plain text if the HTML engine is missing. Single source of
   * paint for all six generation/populate sites in this module.
   *
   * @param {HTMLElement|null} compEl - The `#…-comprehensive-desc-text` node
   * @param {HTMLElement|null} compContainer - The `#…-comprehensive-description` wrapper
   * @param {Object} item - Chemistry data item (carries _comprehensiveDescription* caches)
   * @param {Object|null} utilsRef - `MathPixChemistryUtils` (either `chemUtils` or `utils` alias)
   * @param {Object|null} compPubData - PubChem data bag (may be null in cache-only callers)
   */
  function _paintResumeComprehensive(compEl, compContainer, item, utilsRef, compPubData) {
    if (!compEl) return;
    let compHtml = item._comprehensiveDescriptionHTML;
    if (!compHtml && utilsRef && utilsRef.generateComprehensiveDescriptionHTML && item && item.notation) {
      try {
        compHtml = utilsRef.generateComprehensiveDescriptionHTML(item.notation, compPubData);
        if (compHtml) item._comprehensiveDescriptionHTML = compHtml;
      } catch (err) {
        logWarn("generateComprehensiveDescriptionHTML threw (non-fatal)", err);
      }
    }
    if (compHtml) {
      compEl.innerHTML = compHtml;
    } else if (item && item._comprehensiveDescription) {
      compEl.textContent = item._comprehensiveDescription;
    }
    if (compContainer) {
      compContainer.style.display = "";
      _applyResumePreviewMode(compContainer);
    }
  }

  /**
   * Phase 13-α: Toggle the .chemistry-preview-mode class on a resume-panel
   * description container based on
   * MATHPIX_CONFIG.CHEMISTRY_DESCRIPTIONS.PREVIEW_MODE. Mirrors
   * _applyChemistryPreviewMode in mathpix-result-renderer.js so that resume
   * mode and post-OCR mode share preview-indicator behaviour.
   *
   * Idempotent — safe to call on every render path.
   *
   * @param {HTMLElement} container - Resume description container element
   */
  function _applyResumePreviewMode(container) {
    if (!container) return;
    const cfg = window.MATHPIX_CONFIG?.CHEMISTRY_DESCRIPTIONS;
    if (!cfg) {
      logWarn("CHEMISTRY_DESCRIPTIONS config missing; preview-mode default = on");
    }
    const previewMode = cfg?.PREVIEW_MODE !== false;
    container.classList.toggle("chemistry-preview-mode", previewMode);
    logDebug("Resume preview-mode class toggled", { container: container.id, on: previewMode });
  }

  // =========================================================================
  // SESSION RESTORATION
  // =========================================================================

  /**
   * Stage 8 (Q3/Q5): restore the document context from the session ZIP.
   *
   * Early, discrete, non-fatal step in restoreSession. Order is locked:
   * manager-presence check (absent → the WHOLE step is skipped, including
   * the reset — nothing exists to clear) → restore-start reset() (every
   * restored document begins blank) → load trichotomy on
   * metadata/context.json, classified at PARSE level, never by outcome:
   * ABSENT → silent blank (pre-Stage-8 ZIPs load gracefully); VALID = any
   * plain object, even one with no usable keys → setContext(parsed),
   * silent (the legitimately empty eight-blank file stays silent);
   * MALFORMED = JSON.parse throws OR the parsed value is not a plain
   * object (null, array, primitive) → blank + WARN + one guarded user
   * notification. A missing ZIP handle is a graceful blank with no reload
   * fallback. The form repopulates reactively via the manager's
   * setContext/reset contract — no render call here.
   *
   * Touches only this.restoredSession plus window-level globals, so tests
   * may drive it via
   * MathPixSessionRestorer.prototype.extractAndRestoreContext.call(
   *   { restoredSession: { zip: constructedZip } })
   * on a bare page. Catches everything internally; never throws.
   *
   * @returns {Promise<{branch: "skipped"|"missing-handle"|"absent"|"valid"|"malformed"}>}
   */
  proto.extractAndRestoreContext = async function () {
    const malformed = (reason) => {
      // Blank is already guaranteed by the restore-start reset above.
      logWarn(
        "metadata/context.json present but malformed — context stays blank:",
        reason,
      );
      if (typeof window.notifyWarning === "function") {
        window.notifyWarning(
          "This session's document context couldn't be read — please check the Context tab before generating alt text.",
          { duration: 0 },
        );
      } else {
        logWarn("notifyWarning unavailable — malformed-context notice logged only");
      }
      // Branch value only — the WARN-toast side effect above is unchanged; the
      // single tail return now owns object construction.
      return "malformed";
    };
    try {
      if (!window.MathPixContextManager) {
        logWarn("Context manager unavailable — context restore skipped");
        return { branch: "skipped", preserved: false };
      }

      // Re-open capture (P3): BEFORE the restore-start reset wipes the mirror,
      // grab any unsaved Context-tab edits belonging to the document being
      // re-opened. The mirror lives under the literal key below — this mirrors
      // the manager's MIRROR_STORAGE_KEY, which the restorer cannot import (the
      // two IIFEs share no module). The companion stamp (module-scope
      // MIRROR_SOURCE_KEY) records which document the mirror belongs to; we only
      // adopt the mirror when its stamp base-name-matches the session being
      // restored, stripping the extension from both the same way
      // checkForMatchingSessions normalises. SILENT throughout — a
      // missing/garbled mirror simply yields no capture: it never calls
      // malformed(), never fires the WARN toast (that belongs only to the ZIP's
      // context.json), and never throws.
      let capturedContext = null;
      try {
        const mirrorRaw = localStorage.getItem("mathpix-context-current");
        const stamp = localStorage.getItem(MIRROR_SOURCE_KEY);
        const incoming = this.restoredSession?.source?.filename;
        if (mirrorRaw && stamp && incoming) {
          const stampBase = stamp.replace(/\.[^/.]+$/, "");
          const incomingBase = incoming.replace(/\.[^/.]+$/, "");
          if (stampBase === incomingBase) {
            // Capture trichotomy (silent): a parse throw or a non-plain-object
            // (null, array, primitive) yields no capture; a valid plain object
            // is held verbatim.
            const parsedMirror = JSON.parse(mirrorRaw);
            if (
              parsedMirror !== null &&
              typeof parsedMirror === "object" &&
              !Array.isArray(parsedMirror)
            ) {
              capturedContext = parsedMirror;
            }
          }
        }
      } catch (captureError) {
        // Silent: any read/parse failure simply means nothing is captured.
        capturedContext = null;
        logDebug(
          "Re-open context capture skipped (non-fatal):",
          captureError?.message,
        );
      }

      // Restore-start reset (Q3): the single definition of blank. This also
      // clears the mirror and its companion stamp (MIRROR_SOURCE_KEY).
      window.MathPixContextManager.reset();

      // Record which document the (now-blank) mirror belongs to. When the
      // restored session carries a source filename, stamp it verbatim — full
      // filename, extension included; when absent, leave the key cleared by the
      // reset above. Never throws: a storage failure is logged and ignored.
      try {
        const sourceFilename = this.restoredSession?.source?.filename;
        if (sourceFilename) {
          localStorage.setItem(MIRROR_SOURCE_KEY, sourceFilename);
        }
      } catch (stampError) {
        logWarn(
          "Could not write the mirror source stamp — continuing without it:",
          stampError,
        );
      }

      // Determine the ZIP-context branch, applying each branch's side effects
      // exactly as before (missing-handle/absent → blank; malformed → blank +
      // WARN toast via malformed(); valid → setContext(parsed) + logInfo).
      // Folded into a single inner function so the method has one tail return.
      const determineBranch = async () => {
        const zip = this.restoredSession?.zip;
        if (!zip) {
          logDebug("No ZIP handle on restored session — context stays blank");
          return "missing-handle";
        }

        // Exact-path lookup; null return means ABSENT (a pre-Stage-8 archive).
        const file = zip.file("metadata/context.json");
        if (!file) {
          logDebug(
            "metadata/context.json absent — pre-Stage-8 archive, context stays blank",
          );
          return "absent";
        }

        let parsed;
        try {
          parsed = JSON.parse(await file.async("text"));
        } catch (readOrParseError) {
          return malformed(readOrParseError.message);
        }
        if (
          parsed === null ||
          typeof parsed !== "object" ||
          Array.isArray(parsed)
        ) {
          return malformed("parsed value is not a plain object");
        }

        window.MathPixContextManager.setContext(parsed);
        logInfo("Document context restored from session ZIP");
        return "valid";
      };

      const branch = await determineBranch();

      // Re-open preservation: if unsaved context was captured for this document,
      // compare it against whatever the ZIP branch left in the manager (the flat
      // eight-key string object). Any differing key means the user's unsaved
      // edit diverges from the session value — restore the captured values over
      // it. A capture that matches on every key (including an all-blank capture
      // over a blank ZIP) leaves the ZIP value untouched and preserved false.
      let preserved = false;
      if (capturedContext) {
        const zipContext = window.MathPixContextManager.getContext();
        const diverged = Object.keys(zipContext).some(
          (key) => (zipContext[key] ?? "") !== (capturedContext[key] ?? ""),
        );
        if (diverged) {
          window.MathPixContextManager.setContext(capturedContext);
          logInfo(
            "Unsaved document context preserved on re-open (overrode session value)",
          );
          preserved = true;
        }
      }

      return { branch, preserved };
    } catch (error) {
      // Paranoia backstop honouring the never-throws contract; unreachable
      // in practice and deliberately silent towards the user.
      logError("Context restore failed unexpectedly (non-fatal):", error);
      return { branch: "malformed", preserved: false };
    }
  };

  // =========================================================================
  // RD-2: FIGURES REFERENCED BUT NOT IN THE ARCHIVE
  // =========================================================================

  /**
   * Same predicate extractAndRestoreImages uses for "the archive carries image
   * files", so the warning and the restore agree on what the archive holds.
   * @param {string} path - a ZIP entry path
   * @returns {boolean}
   */
  const isArchiveImageFile = (path) =>
    path.includes("images/") && !path.endsWith("/");

  /** References that carry their own bytes and so need no file in the archive. */
  const SELF_CONTAINED_REFERENCE = /^(data|blob):/i;

  /** Which single line the restore raised (RD-3; IMAGES added at CS-2). */
  const RESTORE_OUTCOME = Object.freeze({ SUCCESS: "success", MERGED: "merged", IMAGES: "images", DAMAGED: "damaged" });

  /** FI-29m: the count at which the damaged-ZIP line reads "was left out". */
  const SINGLE_UNREADABLE_PICTURE = 1;

  /**
   * FI-29f: the ONE line spoken when the ZIP is damaged: some pictures could
   * not be read (and were left out), or the list of pictures could not be read
   * at all. It REPLACES the success and images lines on that path, so a damaged
   * ZIP is never told "Session restored" alone. Exposed on the class and read
   * at call time, as the other lines are.
   * @param {{unreadableCount?: number, totalTried?: number, registryUnreadable?: boolean}} imageResult
   * @returns {?string} the line, or null when the ZIP is not damaged
   */
  function damagedZipLine(imageResult) {
    if (!imageResult) return null;
    if (imageResult.registryUnreadable === true) {
      return "Session restored, but the ZIP's list of pictures could not be read, so no pictures were restored. The ZIP may be damaged.";
    }
    const unreadable = Number(imageResult.unreadableCount) || 0;
    if (unreadable <= 0) return null;
    const total = Math.max(Number(imageResult.totalTried) || 0, unreadable);
    // FI-29m: one picture "was" left out; two or more "were".
    const leftOutVerb = unreadable === SINGLE_UNREADABLE_PICTURE ? "was" : "were";
    return `Session restored, but ${unreadable} of ${total} pictures in the ZIP could not be read and ${leftOutVerb} left out. The ZIP may be damaged.`;
  }
  MathPixSessionRestorer.damagedZipLine = damagedZipLine;

  /**
   * CS-2: the ONE line spoken when the restore put image files from the
   * archive back into the image registry. It REPLACES the success line on that
   * path: the images toast used to land 4 to 6 ms before the success line, in
   * the same animation frame on the same polite region, and a listen heard only
   * the success line (RD-3 sitting two). Placement contract rule C10.
   * Exposed on the class as MathPixSessionRestorer.imagesRestoredLine and read
   * from there at call time, so a suite row matches the spoken line BY
   * IDENTITY and one patch inverts the product and the rows together.
   * @param {number} count - images restored from the archive, above 0
   * @returns {string}
   */
  function imagesRestoredLine(count) {
    if (count === 1) {
      return "Session restored. 1 image restored from archive.";
    }
    return `Session restored. ${count} images restored from archive.`;
  }
  MathPixSessionRestorer.imagesRestoredLine = imagesRestoredLine;

  /**
   * RD-3: the ONE line spoken when the restored document refers to figures
   * whose image files the archive does not contain. It REPLACES the success
   * line on that path: RD-2 raised a separate warning 3 to 19 ms before the
   * success line, both on the same polite region, and a listen heard only the
   * success line. Every other restore keeps RESTORER_CONFIG.MESSAGES.SUCCESS.
   * Exposed on the class as MathPixSessionRestorer.figuresNotRestoredWarning
   * and read from there at call time, so a suite row matches the spoken line
   * BY IDENTITY rather than retyping it, and one patch inverts the product and
   * the rows together.
   * @param {number} count - figure references in the loaded document, above 0
   * @returns {string}
   */
  function figuresNotRestoredWarning(count) {
    if (count === 1) {
      return "Session restored, but this document refers to 1 figure that the archive does not contain. An AI description cannot be generated for that figure.";
    }
    return `Session restored, but this document refers to ${count} figures that the archive does not contain. AI descriptions cannot be generated for those figures.`;
  }
  MathPixSessionRestorer.figuresNotRestoredWarning = figuresNotRestoredWarning;

  /**
   * RD-2, reshaped at RD-3: decide whether the loaded document refers to
   * figures that never reached the image registry because the archive carries
   * no image files (RD-1). Raises NOTHING — _notifyRestoreOutcome raises the
   * restore's one line from this result, at the point the success line used
   * to be raised. Taken here, straight after the image step, so the count is
   * the archive's document and not a later auto-restored local version.
   *
   * The count uses the registry's own detection on a throwaway instance, the
   * same regexes buildFromMMD applies, which schedules no mirror write.
   *
   * @param {{restored: boolean}} imageResult - extractAndRestoreImages' result
   * @returns {{count: number, imageFiles: number, message: ?string}}
   */
  proto._figuresNotRestoredOutcome = function (imageResult) {
    const outcome = { count: 0, imageFiles: 0, message: null };
    if (!imageResult || imageResult.restored) return outcome;
    if (typeof window.MathPixImageRegistry !== "function") return outcome;

    const zip = this.restoredSession?.zip;
    if (!zip || !zip.files) return outcome;

    // An archive that does carry image files failed for another reason, and
    // "the archive does not contain them" would be false — stay out of it.
    outcome.imageFiles = Object.keys(zip.files).filter(isArchiveImageFile).length;
    if (outcome.imageFiles > 0) return outcome;

    const probe = new window.MathPixImageRegistry();
    probe.buildFromMMD(this.restoredSession.currentMMD || "");
    outcome.count = probe
      .getAllImages()
      .filter((entry) => !SELF_CONTAINED_REFERENCE.test(String(entry.originalUrl || "")))
      .length;
    if (outcome.count === 0) return outcome;

    const archiveName =
      this._rawZIPFile?.name ||
      this.restoredSession?.source?.filename ||
      "(unnamed archive)";
    logWarn(
      `Restored document refers to ${outcome.count} figure(s) but ${archiveName} carries no image files — none reached the image registry; the merged warning replaces the success line`,
    );

    outcome.message = MathPixSessionRestorer.figuresNotRestoredWarning(outcome.count);
    return outcome;
  };

  /**
   * FL-1 (FL-D1): create the image registry for an archive that refers to
   * figures but carries no image files, and register each detected figure as an
   * entry with no bytes. Uses the same detection as _figuresNotRestoredOutcome
   * (buildFromMMD, self-contained links left out). Raises nothing; the restore's
   * one warning line is unchanged. Does nothing when a registry already exists
   * or no figure was detected.
   *
   * @param {?{count: number}} figuresOutcome - _figuresNotRestoredOutcome's result
   * @returns {number} how many figures were registered
   */
  proto._registerDetectedFigures = function (figuresOutcome) {
    if (this.imageRegistry || !figuresOutcome || !(figuresOutcome.count > 0)) return 0;
    if (typeof window.MathPixImageRegistry !== "function") return 0;

    const registry = new window.MathPixImageRegistry();
    registry.buildFromMMD(this.restoredSession?.currentMMD || "");

    // A self-contained link (data or blob) is not a missing figure; take it out
    // so the registry holds exactly what the warning line counted.
    for (const entry of registry.getAllImages()) {
      if (SELF_CONTAINED_REFERENCE.test(String(entry.originalUrl || ""))) {
        registry.removeImage(entry.id);
      }
    }

    const registered = registry.getCount();
    if (registered === 0) return 0;

    this.imageRegistry = registry;
    this.restoredSession.imageRegistry = registry;
    logInfo(`Registered ${registered} detected figure(s) with no image file (FL-1)`);
    return registered;
  };

  /**
   * VS-3d-2: compose the auto-restored version's line (applyRecoveredSession's
   * recoveredVersionLine, deferred to here) into the restore's outcome line, so
   * the upload path speaks ONE line that carries both (rule C10). The plain
   * success line adds nothing a loaded version does not already say, so the
   * version line REPLACES it; the images line and the figures warning carry
   * facts of their own, so the version line is appended. Exposed on the class
   * and read at call time so a suite row matches the spoken line by identity.
   * @param {string} outcomeLine
   * @param {?string} versionLine - null when no version was auto-restored
   * @returns {string}
   */
  function composeRestoreLine(outcomeLine, versionLine) {
    if (!versionLine) return outcomeLine;
    if (outcomeLine === RESTORER_CONFIG.MESSAGES.SUCCESS) return versionLine;
    const stop = /[.!?]$/.test(outcomeLine) ? "" : ".";
    return `${outcomeLine}${stop} ${versionLine}`;
  }
  MathPixSessionRestorer.composeRestoreLine = composeRestoreLine;

  /**
   * RD-3: raise the restore's ONE outcome line. On the figures path that is
   * the merged warning, raised through notifyWarning directly because the
   * restorer's own showNotification renders "warning" as an info toast; on
   * the images path (CS-2) it is the images line, which names the count; on
   * every other path it is the unchanged success line. Never two: two polite
   * lines milliseconds apart on one region is what RD-2's listen and RD-3's
   * sitting two lost (placement contract rule C10). The two outcomes cannot
   * coincide — _figuresNotRestoredOutcome raises no message once images were
   * restored — and if they ever did, the figures warning wins and still only
   * one line is raised. The toast is the voice — no announce() beside it
   * (AGENTS.md § Announcements, question 1).
   *
   * @param {?{message: ?string}} figuresOutcome - _figuresNotRestoredOutcome's result, or null
   * @param {?{restored: boolean, imageCount: number}} imageResult - extractAndRestoreImages' result, or null
   * @returns {string} a RESTORE_OUTCOME value naming the line raised
   */
  proto._notifyRestoreOutcome = function (
    figuresOutcome,
    imageResult,
    { versionLine = null } = {},
  ) {
    // S6-1d: the flag rides on the instance so the call text the reopen-context
    // source rows pin is unchanged.
    const quiet = this._restoreQuiet === true;
    const imagesRestored =
      imageResult && imageResult.restored ? Number(imageResult.imageCount) || 0 : 0;

    // S6-1d: a quiet restore composes the same line and outcome, stores them on
    // lastRestoreOutcome for the caller, and raises nothing.
    const raise = (line, outcome, type) => {
      if (quiet) {
        this.lastRestoreOutcome = { line, outcome, imageCount: imagesRestored };
        return;
      }
      this.showNotification(line, type);
    };

    // FI-29f: a damaged ZIP says so, in the one line, as a warning that stays
    // until dismissed. It wins over the images, success and figures lines.
    const damagedLine = MathPixSessionRestorer.damagedZipLine(imageResult);
    if (damagedLine) {
      const composed = MathPixSessionRestorer.composeRestoreLine(damagedLine, versionLine);
      if (quiet) {
        this.lastRestoreOutcome = { line: composed, outcome: RESTORE_OUTCOME.DAMAGED, imageCount: imagesRestored };
        return RESTORE_OUTCOME.DAMAGED;
      }
      if (typeof window.notifyWarning === "function") {
        window.notifyWarning(composed, { duration: 0 });
      } else {
        logWarn("notifyWarning unavailable — damaged ZIP line sent through showNotification");
        this.showNotification(composed, "warning");
      }
      return RESTORE_OUTCOME.DAMAGED;
    }

    if ((!figuresOutcome || !figuresOutcome.message) && imagesRestored > 0) {
      logInfo(
        `Restore outcome: ${imagesRestored} image(s) restored — the images line replaces the success line`,
      );
      raise(
        MathPixSessionRestorer.composeRestoreLine(
          MathPixSessionRestorer.imagesRestoredLine(imagesRestored),
          versionLine,
        ),
        RESTORE_OUTCOME.IMAGES,
        "success",
      );
      return RESTORE_OUTCOME.IMAGES;
    }
    if (!figuresOutcome || !figuresOutcome.message) {
      raise(
        MathPixSessionRestorer.composeRestoreLine(RESTORER_CONFIG.MESSAGES.SUCCESS, versionLine),
        RESTORE_OUTCOME.SUCCESS,
        "success",
      );
      return RESTORE_OUTCOME.SUCCESS;
    }
    const mergedLine = MathPixSessionRestorer.composeRestoreLine(figuresOutcome.message, versionLine);
    if (quiet) {
      this.lastRestoreOutcome = { line: mergedLine, outcome: RESTORE_OUTCOME.MERGED, imageCount: imagesRestored };
      return RESTORE_OUTCOME.MERGED;
    }
    if (typeof window.notifyWarning === "function") {
      window.notifyWarning(mergedLine, { duration: 0 });
    } else {
      // Never silent: without notifyWarning the merged line still goes out,
      // through the restorer's own route.
      logWarn("notifyWarning unavailable — merged figures line sent through showNotification");
      this.showNotification(mergedLine, "warning");
    }
    return RESTORE_OUTCOME.MERGED;
  };

  /**
   * QZ-11: restore the practice quiz from the session ZIP's data/quiz.json.
   *
   * ABSENT entry → nothing happens (a session without a quiz restores exactly
   * as before). PRESENT → the store runs the full check and holds the quiz
   * only if it passes. Anything else (broken JSON, an unknown format, a quiz
   * the checker refuses) holds nothing and raises ONE warning toast; the toast
   * is the voice, so nothing is announced beside it. A quiet restore raises
   * nothing and leaves the line on this.lastQuizRestoreLine. Never throws.
   *
   * @returns {Promise<{branch: "skipped"|"absent"|"held"|"refused"}>}
   */
  proto.extractAndRestoreQuiz = async function () {
    // QZ-33b: the quiz the ZIP itself carries, as a comparable string ("" when
    // none). The chooser reads it to tell a saved quiz that differs from the
    // archive's, which counts as an edit.
    this._archiveQuizKey = "";
    try {
      const store = window.MathPixQuizStore;
      const zip = this.restoredSession?.zip;
      if (!store || typeof store.restoreSaved !== "function" || !zip) {
        return { branch: "skipped" };
      }

      const file = zip.file(store.SAVED_PATH);
      if (!file) return { branch: "absent" };

      let result;
      try {
        const saved = JSON.parse(await file.async("text"));
        this._archiveQuizKey = MathPixSessionRestorer.prototype._quizKeyOf.call(this, { quiz: saved });
        result = await store.restoreSaved(saved);
      } catch (readError) {
        result = { ok: false, reason: `unreadable (${readError.message})` };
      }
      if (result.ok) return { branch: "held" };

      return MathPixSessionRestorer.prototype._quizRefusedLine.call(this, result);
    } catch (error) {
      logWarn("Saved quiz restore failed (non-fatal):", error);
      return { branch: "skipped" };
    }
  };

  /**
   * QZ-11 / QZ-33b: the one existing warning for a saved quiz that was refused,
   * from the ZIP or from the browser's copy. No new wording and no announce()
   * beside the toast.
   * @param {{reason: string}} result - the store's refusal
   * @returns {{branch: "refused"}}
   * @private
   */
  proto._quizRefusedLine = function (result) {
    const store = window.MathPixQuizStore;
    logWarn(`${store?.SAVED_PATH || "data/quiz.json"} present but not loaded: ${result.reason}`);
    const line = "This session's saved practice quiz could not be loaded, so it has been left out.";
    this.lastQuizRestoreLine = line;
    if (this._restoreQuiet !== true && typeof window.notifyWarning === "function") {
      window.notifyWarning(line, { duration: 0 });
    }
    return { branch: "refused" };
  };

  /**
   * QZ-33b: a quiz wrapper ({ format, savedAt, quiz }) as a comparable string,
   * or "" when it carries none. Only the quiz itself counts, never the time.
   * @param {Object} data - a stored session record, or a { quiz } wrapper holder
   * @returns {string}
   * @private
   */
  proto._quizKeyOf = function (data) {
    try {
      const quiz = data?.quiz?.quiz;
      return quiz && typeof quiz === "object" ? JSON.stringify(quiz) : "";
    } catch (error) {
      return "";
    }
  };

  /**
   * QZ-33b: does a stored session carry a practice quiz that differs from the
   * archive's own? Such a copy is an edit even when its text and pictures match
   * the archive, so the chooser must keep it and the clean-up must not remove it.
   * A copy with no saved quiz is not different: absence is not a deletion here.
   * QZ-33c: a deletion is written down (`quizDeleted: true`), so a copy that
   * carries the mark is an edit when the archive has a quiz, and is not
   * different when it has none.
   * @param {Object} data - stored session data
   * @returns {boolean}
   * @private
   */
  proto._quizEditsDiffer = function (data) {
    const stored = MathPixSessionRestorer.prototype._quizKeyOf.call(this, data);
    if (stored === "" && data?.quizDeleted === true) return (this._archiveQuizKey || "") !== "";
    return stored !== "" && stored !== (this._archiveQuizKey || "");
  };

  /**
   * QZ-33b: the stored session's quiz goes into the store when that session is
   * applied, through the same full check as a ZIP's quiz. The browser's copy
   * wins over the ZIP's, as the chosen edit's text wins over the ZIP's. Absent
   * field: nothing happens. Never throws.
   * @param {Object} data - stored session data
   * @returns {Promise<{branch: "skipped"|"absent"|"held"|"refused"}>}
   * @private
   */
  proto.restoreQuizFromRecord = async function (data) {
    try {
      const store = window.MathPixQuizStore;
      if (!store || typeof store.restoreSaved !== "function") return { branch: "skipped" };
      if (data?.quiz === undefined || data?.quiz === null) {
        // QZ-33c: the person deleted the quiz, so the ZIP's own is not held.
        if (data?.quizDeleted === true && typeof store.discardDeleted === "function") {
          store.discardDeleted();
          return { branch: "deleted" };
        }
        return { branch: "absent" };
      }
      const result = await store.restoreSaved(data.quiz);
      if (result.ok) return { branch: "held" };
      return MathPixSessionRestorer.prototype._quizRefusedLine.call(this, result);
    } catch (error) {
      logWarn("Saved quiz restore from the browser failed (non-fatal):", error);
      return { branch: "skipped" };
    }
  };

  /**
   * NS-1: restore the notes from the session ZIP's metadata/notes.json.
   *
   * ABSENT entry → nothing happens (a session without notes, and every older
   * ZIP, restores exactly as before, with no warning). PRESENT → the store
   * checks each note and holds the ones that pass. A file that is not JSON, or
   * has no notes list, holds nothing and raises ONE warning toast
   * (duration 0, the quiz's own shape); the session still loads. A quiet
   * restore raises nothing and leaves the line on this.lastNotesRestoreLine.
   * Never throws.
   *
   * @returns {Promise<{branch: "skipped"|"absent"|"held"|"refused"}>}
   */
  proto.extractAndRestoreNotes = async function () {
    // The notes the ZIP itself carries, as a comparable string ("" when none).
    // The chooser reads it to tell a stored copy whose notes differ from the
    // archive's, which counts as an edit (the quiz's own QZ-33b rule).
    this._archiveNotesKey = "";
    try {
      const store = window.MathPixNotesStore;
      const zip = this.restoredSession?.zip;
      if (!store || typeof store.restoreSaved !== "function" || !zip) {
        return { branch: "skipped" };
      }

      const file = zip.file(store.SAVED_PATH);
      if (!file) return { branch: "absent" };

      let result;
      try {
        const saved = JSON.parse(await file.async("text"));
        this._archiveNotesKey = MathPixSessionRestorer.prototype._notesKeyOf.call(this, { notes: saved });
        result = store.restoreSaved(saved);
      } catch (readError) {
        result = { ok: false, reason: `unreadable (${readError.message})` };
      }
      if (result.ok) return { branch: "held" };

      return MathPixSessionRestorer.prototype._notesRefusedLine.call(this, result);
    } catch (error) {
      logWarn("Saved notes restore failed (non-fatal):", error);
      return { branch: "skipped" };
    }
  };

  /**
   * TB-4: restore the page-check answers from the session ZIP's metadata/page-checks.json.
   *
   * ABSENT entry → nothing is held and nothing is said (every older ZIP restores as before). PRESENT with
   * the trial switch OFF → the file is kept as raw text, not read, not shown and not warned about, and the
   * total downloader writes it back unchanged. PRESENT with the switch ON → read; a file that cannot be read
   * keeps its raw text too (so a save does not lose it) and raises ONE warning toast (duration 0); the
   * session still loads. Never throws.
   *
   * @returns {Promise<{branch: "skipped"|"absent"|"carried"|"held"|"refused"}>}
   */
  proto.extractAndRestorePageChecks = async function () {
    try {
      const pageCheck = window.MathPixPageCheck;
      const zip = this.restoredSession?.zip;
      if (!pageCheck || typeof pageCheck.restoreSaved !== "function" || !zip) {
        return { branch: "skipped" };
      }

      // Whatever an earlier restore held is gone before this one is read.
      pageCheck.beginRestore(this.restoredSession);
      const file = zip.file(pageCheck.SAVED_PATH);
      if (!file) return { branch: "absent" };

      const raw = await file.async("text");
      // LT-7: the answers belong to the trial's picture questions, so the simple tab carries the file unread.
      if (!pageCheck.isTrialOn()) {
        pageCheck.carryRaw(raw);
        return { branch: "carried" };
      }

      let result;
      try {
        result = pageCheck.restoreSaved(JSON.parse(raw));
      } catch (readError) {
        result = { ok: false, reason: `unreadable (${readError.message})` };
      }
      if (result.ok) return { branch: "held" };

      pageCheck.carryRaw(raw);
      logWarn(`${pageCheck.SAVED_PATH} present but not loaded: ${result.reason}`);
      const line = "This session's saved page-check answers could not be loaded, so they have been left out.";
      this.lastPageChecksRestoreLine = line;
      if (this._restoreQuiet !== true && typeof window.notifyWarning === "function") {
        window.notifyWarning(line, { duration: 0 });
      }
      return { branch: "refused" };
    } catch (error) {
      logWarn("Saved page-check answers restore failed (non-fatal):", error);
      return { branch: "skipped" };
    }
  };

  /**
   * LT-2c-2, LT-7: are line ties wanted (Show on page or the trial)? Read at call time, never cached.
   * @returns {boolean}
   * @private
   */
  proto._lineTiesSwitchOn = function () {
    const cfg = window.MATHPIX_CONFIG && window.MATHPIX_CONFIG.MMD_PREVIEW;
    return !!cfg && typeof cfg.isShowOnPageOn === "function" && cfg.isShowOnPageOn() === true;
  };

  /**
   * LT-2c-2: restore the stored line ties from the session ZIP's metadata/line-ties.json.
   *
   * Whatever an earlier restore held or carried is gone first. ABSENT entry: nothing is held and nothing is said
   * (every older ZIP restores as before). PRESENT with the trial switch OFF: the file is kept as raw text, not
   * read, and the total downloader writes it back unchanged. PRESENT with the switch ON: read; a file that cannot
   * be read keeps its raw text too (so a save does not lose it) and leaves ONE console warning. Nothing is shown
   * or spoken, because nobody can see a tie yet (LT-3). The session still loads. Never throws.
   *
   * @returns {Promise<{branch: "skipped"|"absent"|"carried"|"held"|"refused"}>}
   */
  proto.extractAndRestoreLineTies = async function () {
    try {
      const store = window.MathPixLineTieStore;
      const zip = this.restoredSession?.zip;
      if (!store || typeof store.restoreSaved !== "function" || !zip) {
        return { branch: "skipped" };
      }

      store.discard();
      const file = zip.file(store.SAVED_PATH);
      if (!file) return { branch: "absent" };

      const raw = await file.async("text");
      if (!MathPixSessionRestorer.prototype._lineTiesSwitchOn.call(this)) {
        store.carryRaw(raw);
        return { branch: "carried" };
      }

      const result = store.restoreSaved(raw);
      if (result && result.ok) return { branch: "held" };

      store.carryRaw(raw);
      logWarn(`${store.SAVED_PATH} present but not loaded: ${result ? result.reason : "no result"}`);
      return { branch: "refused" };
    } catch (error) {
      logWarn("Saved line ties restore failed (non-fatal):", error);
      return { branch: "skipped" };
    }
  };

  /**
   * LT-2c-2: a stored version's line ties go into the store when that version is applied, as its notes do. Switch
   * ON: a record with `lineTies` replaces the held list; a record without replaces it with none (an unreadable
   * file the ZIP carried is kept). A record whose field is refused leaves what is held as it was. Switch OFF:
   * nothing happens, so the ZIP's own file (carried unread) stays as it was. Says nothing. Never throws.
   * @param {Object} data - stored session data
   * @returns {Promise<{branch: "skipped"|"off"|"absent"|"held"|"refused"}>}
   * @private
   */
  proto.restoreLineTiesFromRecord = async function (data) {
    try {
      const store = window.MathPixLineTieStore;
      if (!store || typeof store.restoreSaved !== "function") return { branch: "skipped" };
      if (!MathPixSessionRestorer.prototype._lineTiesSwitchOn.call(this)) return { branch: "off" };

      if (data?.lineTies === undefined || data?.lineTies === null) {
        const keep = store.tiesForSession() ? null : store.savedText();
        store.discard();
        if (keep) store.carryRaw(keep);
        return { branch: "absent" };
      }

      const result = store.restoreSaved(data.lineTies);
      if (result && result.ok) return { branch: "held" };
      logWarn(`The version's line ties were not loaded: ${result ? result.reason : "no result"}`);
      return { branch: "refused" };
    } catch (error) {
      logWarn("Saved line ties restore from the browser failed (non-fatal):", error);
      return { branch: "skipped" };
    }
  };

  /**
   * NS-1: the one warning for saved notes that were refused, from the ZIP or
   * from the browser's copy. A warning a person has to read stays until
   * dismissed (duration 0); the toast announces once, so nothing is announced
   * beside it.
   * @param {{reason: string}} result - the store's refusal
   * @returns {{branch: "refused"}}
   * @private
   */
  proto._notesRefusedLine = function (result) {
    const store = window.MathPixNotesStore;
    logWarn(`${store?.SAVED_PATH || "metadata/notes.json"} present but not loaded: ${result.reason}`);
    const line = "This session's saved notes could not be loaded, so they have been left out.";
    this.lastNotesRestoreLine = line;
    if (this._restoreQuiet !== true && typeof window.notifyWarning === "function") {
      window.notifyWarning(line, { duration: 0 });
    }
    return { branch: "refused" };
  };

  /**
   * NS-1: a notes wrapper ({ format, savedAt, notes }) as a comparable string,
   * or "" when it carries no notes. Only the fields a person can change count
   * (id, kind, quote, words, state), sorted by id, never the time.
   * @param {Object} data - a stored session record, or a { notes } wrapper holder
   * @returns {string}
   * @private
   */
  proto._notesKeyOf = function (data) {
    try {
      const list = data?.notes?.notes;
      if (!Array.isArray(list) || list.length === 0) return "";
      const slim = list
        .filter((n) => n && typeof n === "object")
        .map((n) => ({ id: n.id, kind: n.kind, quote: n.quote, words: n.words, state: n.state }))
        .sort((a, b) => String(a.id).localeCompare(String(b.id)));
      return JSON.stringify(slim);
    } catch (error) {
      return "";
    }
  };

  /**
   * NS-1: does a stored session carry notes that differ from the archive's own?
   * Such a copy is an edit even when its text and pictures match the archive
   * (a dismissed note is work), so the chooser must keep it and the clean-up
   * must not remove it. A copy with no `notes` field is not different: absence
   * is not a deletion here. A copy whose list is empty is different only when
   * the archive has notes (they were all replaced).
   * @param {Object} data - stored session data
   * @returns {boolean}
   * @private
   */
  proto._notesEditsDiffer = function (data) {
    if (data?.notes === undefined || data?.notes === null) return false;
    const stored = MathPixSessionRestorer.prototype._notesKeyOf.call(this, data);
    return stored !== (this._archiveNotesKey || "");
  };

  /**
   * NS-1: the stored session's notes go into the store when that session is
   * applied. The browser's copy wins over the ZIP's, as the chosen edit's text
   * does. A record with `notes` replaces the held list (an empty list too: the
   * notes were all replaced). A record with no `notes` but an older
   * `aiEnhanced.uncertaintyAnnotations` is read once as AI notes, only when
   * nothing is held yet. Neither: nothing happens. Never throws.
   * @param {Object} data - stored session data
   * @returns {Promise<{branch: "skipped"|"absent"|"held"|"refused"|"legacy"}>}
   * @private
   */
  proto.restoreNotesFromRecord = async function (data) {
    try {
      const store = window.MathPixNotesStore;
      if (!store || typeof store.restoreSaved !== "function") return { branch: "skipped" };
      if (data?.notes !== undefined && data?.notes !== null) {
        const result = store.restoreSaved(data.notes);
        if (result.ok) return { branch: "held" };
        return MathPixSessionRestorer.prototype._notesRefusedLine.call(this, result);
      }
      const legacy = data?.aiEnhanced?.uncertaintyAnnotations;
      if (Array.isArray(legacy) && legacy.length > 0 && typeof store.readLegacy === "function") {
        const kindOf = (comment) =>
          window.MathPixAIEnhancer?.noteKindOf?.(comment) || store.KINDS.aiNote;
        const result = store.readLegacy(legacy, kindOf, data.current);
        return { branch: result.ok ? "legacy" : "absent" };
      }
      return { branch: "absent" };
    } catch (error) {
      logWarn("Saved notes restore from the browser failed (non-fatal):", error);
      return { branch: "skipped" };
    }
  };

  /**
   * Restore session from parse result
   * @param {Object} parseResult - Parsed ZIP data
   * @param {Object|null} selectedEdit - User's edit selection (or null for original)
   */
  proto.restoreSession = async function (parseResult, selectedEdit, { quiet = false } = {}) {
    logInfo("Restoring session from ZIP archive");
    // S6-1d: a quiet restore leaves its outcome here instead of speaking it.
    this.lastRestoreOutcome = null;
    // UT-10: the figures this archive points to but does not carry, kept for the
    // image manager's empty state. lastRestoreOutcome is null on the default
    // path, so the count has its own field. A new restore starts from 0.
    this.missingFigureCount = 0;
    this._restoreQuiet = quiet === true;

    // QZ-33a: typing still waiting on the autosave delay goes to the document
    // that is open now, before this restore replaces it. Every route that opens
    // a ZIP (drop, file input, the Upload hand-over, the edit chooser) ends here.
    // Guarded: some harnesses call restoreSession on a stub `this` without the helper.
    this.flushPendingAutoSave?.();

    try {
      // Parcel 10c: a new session must not offer, or zip up, the previous
      // session's converted files.
      this.clearConversionResults();

      // VS-3d-2: nothing held from a previous archive can leak into this one.
      this._archiveSnapshotKey = null;
      this._pendingVersionLine = null;

      // Determine the content to load (edit takes priority over original)
      // PM-1 (PM-D1b): page markers on the OCR text and on the chosen edit,
      // before original and baseline are taken. The archive bytes are untouched.
      const markedOriginal = MathPixSessionRestorer.prototype._applyPageMarkers.call(this, {
        workingMMD: parseResult.results.mmd,
        originalMMD: parseResult.results.mmd,
        linesData: parseResult.linesData,
      });
      const loadedContent = selectedEdit?.content
        ? MathPixSessionRestorer.prototype._applyPageMarkers.call(this, {
            workingMMD: selectedEdit.content,
            originalMMD: parseResult.results.mmd,
            linesData: parseResult.linesData,
          })
        : markedOriginal;

      // Store session data
      this.restoredSession = {
        source: parseResult.source,
        results: parseResult.results,
        // Phase 7C-6: keep the JSZip handle so _detectRestoredChemistry can
        // read data/chemistry-settings.json without reparsing the archive.
        zip: parseResult.zip || null,
        originalMMD: markedOriginal,
        baselineMMD: loadedContent, // Content at session start (for tracking user edits)
        currentMMD: loadedContent,
        selectedEdit: selectedEdit,
        metadata: parseResult.metadata,
        linesData: parseResult.linesData,
        isPDF: parseResult.source.isPDF,
        // Phase H.2: Page range tracking for partial PDF processing
        pageRange: parseResult.metadata?.processing?.pageRange || "all",
        totalPdfPages: parseResult.metadata?.processing?.totalPdfPages || null,
        pagesProcessed:
          parseResult.metadata?.processing?.pagesProcessed || null,
      };

      // Store original MMD lines for edit tracking (Phase 8.3.5)
      // This enables confidence display to show pencil icon for edited lines
      this.setOriginalMmdContent(markedOriginal);

      // Stage 8 (Q3): restore the document context — early, discrete,
      // non-fatal; every restored document starts from a blank context.
      // P3: capture the result so a preserved re-open capture can raise the
      // dirty signal after the recovery gates below have settled.
      const ctxResult = await this.extractAndRestoreContext();

      // QZ-11: the practice quiz saved with the session, if any. Non-fatal.
      this.lastQuizRestoreLine = null;
      // Called through the prototype, as the page-marker step is, so a restorer-shaped
      // object that lacks the method (the hydrate suite's fakes) still restores.
      await MathPixSessionRestorer.prototype.extractAndRestoreQuiz.call(this);

      // NS-1: the notes saved with the session, if any. Non-fatal. Through the
      // prototype for the same reason as the quiz step above.
      this.lastNotesRestoreLine = null;
      await MathPixSessionRestorer.prototype.extractAndRestoreNotes.call(this);

      // TB-4: the page-check answers saved with the session, if any. Non-fatal. Through the prototype
      // for the same reason as the steps above.
      this.lastPageChecksRestoreLine = null;
      await MathPixSessionRestorer.prototype.extractAndRestorePageChecks.call(this);

      // LT-2c-2: the stored line ties saved with the session, if any. Non-fatal, nothing shown or spoken. Through
      // the prototype for the same reason as the steps above.
      await MathPixSessionRestorer.prototype.extractAndRestoreLineTies.call(this);

      // RD-3: set by the image step, read by the one outcome line at the end.
      let figuresOutcome = null;
      // CS-2: the image step's result when it restored images, likewise.
      let restoredImages = null;

      // Phase 8F: Extract images from ZIP and restore registry
      // Must happen before loadMMDContent so blob URLs are in place for preview
      try {
        const imageResult = await this.extractAndRestoreImages();

        if (imageResult.restored) {
          logInfo(`Restored ${imageResult.imageCount} images from ZIP`);

          // Phase 8H.3: Rewrite relative image paths (images/filename.jpg) to blob URLs
          this.restoredSession.currentMMD = this.rewriteRelativePathsToBlobUrls(
            this.restoredSession.currentMMD,
          );
          // Also apply standard CDN→blob rewriting (for any CDN URLs in the content)
          this.restoredSession.currentMMD = this.rewriteMMDWithBlobUrls(
            this.restoredSession.currentMMD,
          );

          // Also rewrite originalMMD so preview shows images
          this.restoredSession.originalMMD =
            this.rewriteRelativePathsToBlobUrls(
              this.restoredSession.originalMMD,
            );
          this.restoredSession.originalMMD = this.rewriteMMDWithBlobUrls(
            this.restoredSession.originalMMD,
          );

          // Phase 4a.5: sync registry's mmdReference fields to blob-URL form
          // so substring-matching consumers (e.g. the alt-text serialiser's
          // findImage) can bridge registry entries to the live MMD.
          this.syncRegistryReferencesToBlobUrls();

          // Store registry on session for external access (AI enhancer, etc.)
          this.restoredSession.imageRegistry = this.imageRegistry;

          // CS-2: the count is SPOKEN once at the end, in place of the success line.
          restoredImages = imageResult;
        }

        // FI-29f: a damaged ZIP (pictures or picture list unreadable) is told in
        // the one closing line, even when no picture was restored at all.
        if (MathPixSessionRestorer.damagedZipLine(imageResult)) {
          restoredImages = imageResult;
        }

        if (imageResult.errors.length > 0) {
          logWarn("Image restore had errors:", imageResult.errors);
        }

        // RD-2: an archive whose document refers to figures but carries no
        // image files restores silently with zero images; say so instead.
        // RD-3: decided here, SPOKEN once at the end in place of the success line.
        figuresOutcome = this._figuresNotRestoredOutcome(imageResult);
        this.missingFigureCount = figuresOutcome.count || 0;

        // FL-1 (FL-D1): the detected figures become entries with no bytes, the
        // same shape _reconcileOnOpen Phase B makes, in a registry made with the
        // constructor Add image uses (UT-D6). The manager then lists them as
        // "Picture file missing" cards, and Phase B finds them on open (same URL).
        this._registerDetectedFigures(figuresOutcome);
      } catch (imageError) {
        // Non-fatal: images failing should not block session restore
        logWarn("Image restore failed (non-fatal):", imageError);
      }

      // VS-3d-2: hold the registry as the ARCHIVE just built it. The chooser's
      // checkForMatchingSessions and the filter below compare a stored version's
      // snapshot with this, never with the live registry a re-show may change.
      this._archiveSnapshotKey =
        this._registrySnapshotKey?.({
          registrySnapshot: this._registrySnapshot?.(),
        }) ?? null;

      // Configure UI based on source type
      this.configureUIForSourceType(parseResult.source.isPDF);

      // Update session header
      this.updateSessionHeader(parseResult.source.filename);

      // Phase 8G: Initialise display layer for image collapse
      this.initialiseDisplayLayer(this.restoredSession.currentMMD);

      // RL-2: the display layer has just revealed the Manage images button, but
      // applyRecoveredSession (below) has not yet read the registry mirror. Opening
      // the manager in that window runs _reconcileOnOpen against the pre-recovery
      // registry, whose setters schedule a mirror write that overwrites the mirror
      // before the hydrate reads it. Keep the button disabled until the restore
      // settles; the finally at the end of this method lifts it on every path.
      this._setManageImagesBusy({ busy: true });

      // Load MMD content into editor
      // If display layer is active, this will show collapsed content
      this.loadMMDContent(
        this.restoredSession.currentMMD,
        this.restoredSession.originalMMD,
      );

      // Integrate with MMDEditorPersistence module
      this.integratePersistenceModule(parseResult.source.filename);

      // Load source PDF if applicable
      if (parseResult.source.isPDF && parseResult.source.blob) {
        await this.loadSourcePDF(parseResult.source.blob);
      }

      // Load confidence visualiser if PDF with lines data
      if (
        parseResult.source.isPDF &&
        parseResult.linesData &&
        parseResult.source.blob
      ) {
        await this.loadConfidenceVisualiser(
          parseResult.linesData,
          parseResult.source.blob,
        );

        // Phase 8.3.4: Show confidence toggle for MMD view
        this.showConfidenceToggle();
      }

      // Phase 6B: Detect and display chemistry from restored MMD content
      await this._detectRestoredChemistry();

      // Check for PRE-EXISTING localStorage sessions BEFORE creating new one
      // This must happen before startPersistenceSession() to avoid finding
      // the session we're about to create
      const preExistingSessions = this.checkForMatchingSessions(
        parseResult.source.filename,
      );

      // Defer persistence session start — if auto-restore will run,
      // we reuse the recovered session's key instead of creating a new one.
      // Only create a new persistence session if no auto-restore occurs.
      let persistenceSessionStarted = false;

      // Update AI Enhancement button state (Phase 7.1)
      this.updateAIEnhanceButton();

      // Hide upload section, show working area
      if (this.elements.uploadSection) {
        this.elements.uploadSection.hidden = true;
      }
      if (this.elements.workingArea) {
        this.elements.workingArea.hidden = false;
      }

      // T-82: the hidden upload section (or edit-selection dialog) held focus, so
      // hand it to the working area's heading. A person who moved focus elsewhere
      // during the async restore keeps it where they put it. With the EX-34 flag on
      // this call is skipped, because the view button below takes the focus instead
      // (moving to the heading first would speak it, then the button).
      const sourceFirst =
        window.MATHPIX_CONFIG?.MMD_PREVIEW?.isSourceFirstViewOn?.() === true;
      if (!sourceFirst) {
        this.focusIfLost?.(document.getElementById("resume-working-heading"), [
          this.elements.uploadSection,
          this.elements.editSelection,
        ]);
      }

      // EX-34 (flag on): a restored PDF session opens in Compare (source, preview and
      // PDF), and focus goes to the pressed view button instead of the heading.
      if (sourceFirst) {
        if (parseResult.source.isPDF) {
          this.switchMmdView("pdf_split");
        }
        const pressedViewButton = [
          this.elements.mmdViewCodeBtn,
          this.elements.mmdViewPreviewBtn,
          this.elements.mmdViewSplitBtn,
          this.elements.mmdViewPdfSplitBtn,
        ].find((btn) => btn?.getAttribute("aria-pressed") === "true");
        this.focusIfLost?.(
          pressedViewButton || document.getElementById("resume-working-heading"),
          [this.elements.uploadSection, this.elements.editSelection],
        );
      }

      // Show convert section and update button state
      if (this.elements.convertSection) {
        this.elements.convertSection.hidden = false;
        logDebug("Convert section shown");
      }
      this.updateConvertButtonState();
      // Populate the convert-size indicator as soon as the convert UI appears.
      this._refreshConvertSizeIndicator?.();

      // Check if there are multiple versions to switch between
      const zipEdits = parseResult.edits?.files || [];
      const hasMultipleZipVersions = zipEdits.length > 0; // Has at least one edit besides original
      const hasLocalStorageSessions = preExistingSessions.length > 0;

      // Calculate initial session index based on what was loaded
      // (do this BEFORE showing banner so we can pass it)
      let initialSessionIndex = null;
      if (selectedEdit) {
        // Find which ZIP edit index this corresponds to
        const editIndex = zipEdits.findIndex(
          (e) => e.content === selectedEdit.content,
        );
        initialSessionIndex = editIndex >= 0 ? -2 - editIndex : -2;
      } else {
        // Loaded original
        initialSessionIndex = -1;
      }
      this._currentSessionIndex = initialSessionIndex;

      // Handle localStorage session recovery with auto-restore
      if (hasLocalStorageSessions) {
        // Filter to only sessions newer than the ZIP edit
        // AND with genuinely different content (not just URL format differences)
        const zipEditTime = selectedEdit?.timestamp?.getTime() || 0;

        // Normalise content by replacing all image URL variants with a placeholder
        // so blob URLs, CDN URLs, and data URIs all compare as equal
        const normaliseForComparison = (text) => {
          if (!text) return "";
          // MX-2: MathPix image URLs match the registry's host pattern, so an
          // eu-cdn document normalises as a cdn one does. Resolved at call
          // time, because the registry script loads after this mixin.
          const cdnUrlRegex =
            window.MathPixImageRegistry?.createCdnUrlRegex?.() || null;
          const withoutBlobs = text.replace(/blob:http[^\s)}"\\]+/g, "IMG_URL");
          const withoutCdn = cdnUrlRegex
            ? withoutBlobs.replace(cdnUrlRegex, "IMG_URL")
            : withoutBlobs;
          return withoutCdn.replace(/data:image\/[^\s)}"\\]+/g, "IMG_URL");
        };

        const normalisedZipContent = normaliseForComparison(
          this.restoredSession.currentMMD,
        );

        // VS-3d: a version whose text matches the archive but whose registry
        // differs in authored fields (S6-1f) is a different version; the archive's
        // own registry is the held _archiveSnapshotKey.

        const newerSessions = preExistingSessions.filter((s) => {
          if (s.lastModified <= zipEditTime) return false;
          // Skip sessions whose content only differs by image URL format
          const normalisedStored = normaliseForComparison(
            s.data?.current || "",
          );
          if (normalisedStored !== normalisedZipContent) return true;
          // QZ-33b: a saved quiz that differs from the archive's is an edit
          if (this._quizEditsDiffer?.(s.data) === true) return true;
          // NS-1: and so is a saved list of notes that differs from the archive's
          if (this._notesEditsDiffer?.(s.data) === true) return true;
          // S6-1f (B-D1a): a registry difference is a version only when authored
          return this._registryEditsDiffer(s.data) === true;
        });

        if (newerSessions.length > 0) {
          // Auto-restore the most recent localStorage session
          // Sessions are already sorted by lastModified (newest first)
          const mostRecentSession = newerSessions[0];

          logInfo("Auto-restoring most recent localStorage session:", {
            key: mostRecentSession.key,
            lastModified: new Date(
              mostRecentSession.lastModified,
            ).toISOString(),
            sessionCount: newerSessions.length,
          });

          // Store sessions reference for version switching
          this._recoverySessions = newerSessions;

          // Reuse the recovered session's storage key instead of creating a new one
          // This prevents version proliferation when reloading the same ZIP
          const recoveredKey = mostRecentSession.key;
          const recoveredStorageKey =
            mostRecentSession.data?.storageKey ||
            `mathpix-resume-session-${recoveredKey}`;
          this.restoredSession.sessionKey = recoveredKey;
          this.restoredSession.storageKey = recoveredStorageKey;
          persistenceSessionStarted = true;
          logDebug("Reusing recovered session key:", recoveredStorageKey);

          // Apply the most recent session
          // VS-3d-2: deferNotification hands the "Loaded version" line to the
          // ONE outcome line raised at the end (rule C10).
          await this.applyRecoveredSession({
            key: mostRecentSession.key,
            data: mostRecentSession.data,
            deferNotification: true,
            // VS-5: the banner's sentence rides in the one line.
            bannerSentence: MathPixSessionRestorer.autoRestoredBannerSentence(
              mostRecentSession.lastModified,
            ),
          });

          // Update the current session index to reflect the auto-restored session
          this._currentSessionIndex = 0; // First localStorage session

          // Show informational banner instead of selection banner
          this.showAutoRestoredBanner(mostRecentSession);
        } else {
          // All localStorage sessions are older, clean them up
          this.clearMatchingSessions(preExistingSessions);
        }
      }

      // P3: deferred dirty raise. If extractAndRestoreContext preserved an
      // unsaved re-open capture over the session value, signal it as a Context
      // edit now — AFTER the recovery block, so it fires whether or not
      // applyRecoveredSession ran (and after that path's hasContextEdits = false
      // reset). Dispatched exactly as the manager's updateField dirty signal so
      // the Stage 9 resume-gated listener owns hasContextEdits +
      // updateDownloadButtonVisibility; we deliberately do neither here.
      if (ctxResult?.preserved) {
        document.dispatchEvent(new CustomEvent("mathpix:context-edited"));
      }

      // Start persistence session only if auto-restore didn't reuse an existing key
      if (!persistenceSessionStarted) {
        this.startPersistenceSession(parseResult.source.filename);
      }

      // Describe-on-load: fire the chemistry describe in the background now the
      // registry and chemistry data have settled, so the working MMD carries
      // prose from load rather than raw <smiles>. shouldPush reads
      // hasUnsavedChanges, so a person editing during the describe is never
      // overwritten — the push is skipped and the registry prose is left for
      // the next propagation. The method persists its own push, so no autosave
      // is needed here. Fire-and-forget: never awaited, and the .catch swallows
      // any background failure so it cannot break restore.
      //
      // Delayed, chemistry-gated announcement: a screen reader only hears about
      // the describe when it runs long enough to notice. When chemistry is
      // present we arm a timer; if the describe is still running after the delay
      // we politely announce that generation has started, and on settle we
      // announce it is ready. A describe that finishes before the delay elapses
      // stays silent — the timer is cleared and nothing was announced. The ready
      // announcement is further gated on a real push (result.pushed), so the skip
      // path — the person is editing and shouldPush returned false — stays silent
      // because the document they are reading did not change. The visible status
      // pill follows the same delayed schedule as the announcement — it is shown
      // only if the describe is still running after the delay — and hides on
      // settle either way, since it only ever claimed "generating".
      if (typeof this.describeChemistryIntoWorkingMMD === "function") {
        const DESCRIBE_ANNOUNCE_DELAY_MS = 700;
        const hasChemistry =
          (window.getMathPixController?.()?.resultRenderer?._chemistryData || [])
            .length > 0;
        let announcedStart = false;
        let announceTimer = null;
        if (hasChemistry) {
          announceTimer = setTimeout(() => {
            announcedStart = true;
            this._announceChemistryDescribe("Generating chemistry descriptions");
            this._setChemistryDescribeStatusVisible(true);
          }, DESCRIBE_ANNOUNCE_DELAY_MS);
        }
        this.describeChemistryIntoWorkingMMD({
          shouldPush: () => this.hasUnsavedChanges === false,
        })
          .then((result) => {
            if (announceTimer) clearTimeout(announceTimer);
            this._setChemistryDescribeStatusVisible(false);
            if (announcedStart && result && result.pushed)
              this._announceChemistryDescribe("Chemistry descriptions ready");
            if (result && result.graphOnly > 0) this._schedulePubChemUpgrade();
          })
          .catch((chemErr) => {
            if (announceTimer) clearTimeout(announceTimer);
            this._setChemistryDescribeStatusVisible(false);
            logError("describe-on-load failed", chemErr);
          });
      }

      // Show Switch Version button if there are multiple versions available
      // (even without localStorage sessions, user may want to switch between ZIP versions)
      if (hasMultipleZipVersions || hasLocalStorageSessions) {
        this.showSwitchVersionButton();
      }

      // Show notification — ONE outcome line (RD-3, CS-2): the merged figures
      // warning on the figures path, the images line on the images path, the
      // unchanged success line otherwise.
      const versionLine = this._pendingVersionLine || null;
      this._pendingVersionLine = null;
      this._notifyRestoreOutcome(figuresOutcome, restoredImages, { versionLine });

      logInfo("Session restored successfully", {
        sourceFile: parseResult.source.filename,
        isPDF: parseResult.source.isPDF,
        hasLinesData: !!parseResult.linesData,
        mmdLength: this.restoredSession.currentMMD?.length || 0,
        convertSectionVisible: !this.elements.convertSection?.hidden,
      });
    } catch (error) {
      logError("Failed to restore session:", error);
      const failureLine = `Failed to restore session: ${error.message}`;
      if (quiet) {
        this.lastRestoreOutcome = { line: failureLine, outcome: "error", imageCount: 0 };
      } else {
        this.showNotification(failureLine, "error");
      }
    } finally {
      // RL-2: settled, or failed: either way the button must not stay disabled.
      this._setManageImagesBusy({ busy: false });
      this._restoreQuiet = false;
    }
  };

  /**
   * RL-2: disable or re-enable the Manage images toolbar button while a restore
   * is still reading the registry mirror. Only the disabled state changes: the
   * label, aria-label and visibility are the display layer's to own. A disabled
   * native button is dimmed and skipped by Tab, which is an honest account of a
   * control that cannot be used yet; hiding it would not be.
   * @param {{busy: boolean}} options - busy true to disable, false to enable
   * @private
   */
  proto._setManageImagesBusy = function ({ busy }) {
    const btn = this.elements && this.elements.manageImagesBtn;
    if (!btn) return;
    btn.disabled = busy;
  };

  /**
   * Write a message to the dedicated chemistry describe-on-load polite announce
   * region. A set-then-clear, enhancement-safe announcer: it resolves the region
   * by id (no elements entry needed), no-ops when the region is absent so it can
   * never break restore, and clears itself after a short delay so the region does
   * not linger with stale prose. Mirrors _announceConvertSize's shape.
   * @param {string} message - the polite announcement to voice, in British English
   * @private
   */
  proto._announceChemistryDescribe = function (message) {
    const region = document.getElementById("resume-chemistry-describe-announce");
    if (!region || !message) return;
    region.textContent = message;
    clearTimeout(this._chemistryDescribeAnnounceTimer);
    this._chemistryDescribeAnnounceTimer = setTimeout(() => {
      region.textContent = "";
    }, 3000);
  };

  /**
   * Toggle the visible describe-on-load status pill. Enhancement-safe: it
   * resolves the element by id and no-ops when it is absent, so it can never
   * break restore. This is the visible hint only — the screen-reader path is
   * the separate sr-only announce region driven by _announceChemistryDescribe.
   * @param {boolean} visible - true to show the pill, false to hide it
   * @private
   */
  proto._setChemistryDescribeStatusVisible = function (visible) {
    const el = document.getElementById("resume-chemistry-describe-status");
    if (!el) return;
    el.hidden = !visible;
  };

  /**
   * After a graph-only first describe, poll _chemistryData for PubChem settling
   * and re-describe once if new resolved names arrived. The first describe on
   * load can land before PubChem resolves, producing a graph-only description;
   * this waits (bounded by the try cap) for the identifiers to settle, then
   * re-describes a single time so the working MMD picks up the resolved names.
   * The re-describe's push is guarded by the same shouldPush predicate as the
   * first describe, so it never overwrites an unsaved edit.
   * @private
   */
  proto._schedulePubChemUpgrade = function () {
    const dataOf = () =>
      window.getMathPixController?.()?.resultRenderer?._chemistryData || [];
    const namesResolved = () =>
      dataOf().filter((i) => i && i._resolvedName).length;
    const startNames = namesResolved();
    const POLL_INTERVAL_MS = 1500;
    const POLL_MAX_TRIES = 10;
    let tries = 0;
    clearInterval(this._pubchemUpgradePoll);
    this._pubchemUpgradePoll = setInterval(() => {
      tries += 1;
      const data = dataOf();
      const allSettled =
        data.length > 0 && data.every((i) => i && i._pubchemResolved);
      if (!allSettled && tries < POLL_MAX_TRIES) return;
      clearInterval(this._pubchemUpgradePoll);
      if (namesResolved() > startNames) {
        this.describeChemistryIntoWorkingMMD({
          shouldPush: () => this.hasUnsavedChanges === false,
        }).catch((err) =>
          logError("describe-on-load PubChem upgrade failed", err),
        );
      }
    }, POLL_INTERVAL_MS);
  };

  /**
   * Phase 6B / 7A-5d: Detect chemistry in restored MMD content and display
   * in the resume chemistry tab. Extracts SMILES from MMD, populates the
   * canonical panel (for renderer state / 7C-6), then independently populates
   * the resume panel's own DOM elements (no element moving).
   * @private
   */
  proto._detectRestoredChemistry = async function () {
    // Always wipe any previous resume chemistry tab/panel state before
    // inspecting the new session. Without this, loading a non-chemistry
    // ZIP after a chemistry ZIP (no refresh) leaves the chemistry tab
    // button visible and the previous panel content rendered, because
    // the early-return paths below would otherwise skip every cleanup.
    this._resetResumeChemistryUI();

    const chemUtils = window.MathPixChemistryUtils;
    if (!chemUtils || typeof chemUtils.extractChemistryFromResponse !== "function") {
      logDebug("MathPixChemistryUtils not available — skipping resume chemistry detection");
      return;
    }

    // C-P2c (F22): re-derive chemistry from the pristine results.mmd, which is
    // never blob-rewritten, so the SMILES survives after C-P3 turns the working
    // slot to pure prose. currentMMD is the fallback for a partial/injected session.
    const mmdContent =
      this.restoredSession?.results?.mmd ||
      this.restoredSession?.currentMMD ||
      "";
    if (!mmdContent) return;

    const chemData = chemUtils.extractChemistryFromResponse({ text: mmdContent });
    if (!chemData || chemData.length === 0) {
      logDebug("No chemistry detected in restored MMD content");
      return;
    }

    logInfo("Chemistry detected in restored session", {
      structureCount: chemData.length,
      notations: chemData.map((s) => s.notation),
    });

    // Use the result renderer to populate the chemistry panel (sets up data + rendering)
    // Note: this.controller may be null in restore context; use getMathPixController() instead
    const controller = this.controller || window.getMathPixController?.();
    const resultRenderer = controller?.resultRenderer;
    if (!resultRenderer) {
      logWarn("Result renderer not available for resume chemistry display");
      return;
    }

    resultRenderer.populateChemistryFormat(chemData);

    // Phase 7C-6: after _chemistryData is populated, read the chemistry
    // settings manifest from the ZIP (if present) and restore per-image
    // overrides + global preset. Wrapped in try/catch — restore failures
    // here must never break the overall session-restore flow.
    try {
      const zip = this.restoredSession?.zip;
      if (zip && typeof chemUtils.readChemistrySettingsFromZip === "function") {
        const manifest = await chemUtils.readChemistrySettingsFromZip(zip);
        if (manifest && typeof resultRenderer.restoreChemistryFromManifest === "function") {
          // Phase 7C-7: flag the restore so the chemistry-settings-changed
          // listener in session-restorer-init doesn't flash the Download
          // Updated button just because restore fired the event.
          this._restoringChemistrySettings = true;
          try {
            resultRenderer.restoreChemistryFromManifest(manifest);
          } finally {
            this._restoringChemistrySettings = false;
          }
          logInfo("Phase 7C-6: chemistry settings manifest applied during resume");
        }
      }
    } catch (restoreError) {
      logWarn("Phase 7C-6: chemistry settings restore failed (non-fatal)", {
        error: restoreError.message,
      });
    }

    // Phase 7A-5d: Populate the resume panel's own DOM elements directly.
    // No element moving — each panel owns its own chemistry DOM.
    this._populateResumeChemistryPanel(chemData);

    // Show the chemistry tab button
    const chemTab = this.elements.tabChemistry;
    if (chemTab) {
      chemTab.style.display = "";
    }

    logInfo("Chemistry tab added to resume tabs", {
      structures: chemData.length,
    });
  };

  // =========================================================================
  // Phase 7A-5d: Resume chemistry panel — own DOM, no element moving
  // =========================================================================

  /**
   * Reset the resume chemistry tab + panel back to their initial empty
   * state. Called at the top of _detectRestoredChemistry on every restore
   * so a fresh ZIP without chemistry can't inherit the previous ZIP's tab
   * button, active panel, or rendered structure content.
   *
   * If the chemistry tab was the active tab when the new ZIP loaded, falls
   * back to the MMD tab so the resume container always has a visible panel.
   * @private
   */
  proto._resetResumeChemistryUI = function () {
    const chemTab =
      this.elements.tabChemistry ||
      document.getElementById("resume-tab-chemistry");
    const chemPanel =
      this.elements.panelChemistry ||
      document.getElementById("resume-panel-chemistry");

    const wasActive =
      !!chemPanel?.classList.contains("active") ||
      this._lastResumeTab === "chemistry";

    if (chemTab) {
      chemTab.style.display = "none";
      chemTab.classList.remove("active");
      chemTab.setAttribute("aria-selected", "false");
      chemTab.setAttribute("tabindex", "-1");
    }
    if (chemPanel) {
      chemPanel.classList.remove("active");
      chemPanel.hidden = true;
    }

    // If chemistry was the active tab, fall back to MMD so the resume
    // container has a visible tabpanel after the reset.
    if (wasActive && typeof this.switchTab === "function") {
      this.switchTab("mmd");
    }

    this._resumeChemistryData = null;
    this._resumeChemistryIndex = 0;

    const compoundNameEl = document.getElementById("resume-chemistry-compound-name");
    if (compoundNameEl) {
      compoundNameEl.textContent = "";
      compoundNameEl.style.display = "none";
    }

    const canvas = document.getElementById("resume-chemistry-structure-canvas");
    if (canvas) {
      const ctx = canvas.getContext?.("2d");
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    const figure = document.getElementById("resume-chemistry-structure-figure");
    if (figure) figure.setAttribute("aria-label", "Chemical structure diagram");

    ["formula", "name", "weight", "smiles", "inchi", "inchikey"].forEach((key) => {
      const node = document.getElementById(`resume-chemistry-${key}-display`);
      if (node) {
        node.textContent = "";
        node.classList.remove("chemistry-loading");
      }
    });

    const structDescText = document.getElementById("resume-chemistry-structural-desc-text");
    if (structDescText) structDescText.textContent = "";
    const structDescContainer = document.getElementById("resume-chemistry-structural-description");
    if (structDescContainer) structDescContainer.style.display = "none";

    const compDescText = document.getElementById("resume-chemistry-comprehensive-desc-text");
    if (compDescText) compDescText.innerHTML = "";
    const compDescContainer = document.getElementById("resume-chemistry-comprehensive-description");
    if (compDescContainer) compDescContainer.style.display = "none";

    const descArea = document.getElementById("resume-chemistry-description-area");
    if (descArea) descArea.style.display = "none";

    const perImageBadge = document.getElementById("resume-chemistry-per-image-badge");
    if (perImageBadge) perImageBadge.hidden = true;
    const presetSelector = document.getElementById("resume-chemistry-preset-selector");
    if (presetSelector) presetSelector.style.display = "none";
    const advancedControls = document.getElementById("resume-chemistry-advanced-controls");
    if (advancedControls) advancedControls.style.display = "none";

    const selector = document.getElementById("resume-chemistry-structure-selector");
    if (selector) selector.style.display = "none";

    const copyDescBtn = document.getElementById("resume-chemistry-copy-description-btn");
    if (copyDescBtn) copyDescBtn.style.display = "none";

    logDebug("Resume chemistry UI reset");
  };

  /**
   * Populate the resume panel's own chemistry DOM elements.
   * Stores data for navigation and displays the first structure.
   * @param {Array} chemData - Array of chemistry items from extractChemistryFromResponse
   * @private
   */
  proto._populateResumeChemistryPanel = function (chemData) {
    const self = this;
    this._resumeChemistryData = chemData;
    this._resumeChemistryIndex = 0;

    // Display first structure
    this._displayResumeChemistryStructure(0);

    // Show/hide navigation
    const selector = document.getElementById("resume-chemistry-structure-selector");
    if (selector) {
      selector.style.display = chemData.length > 1 ? "" : "none";
    }

    // Set up navigation button handlers
    const prevBtn = document.getElementById("resume-chemistry-prev-structure");
    const nextBtn = document.getElementById("resume-chemistry-next-structure");
    if (prevBtn) {
      prevBtn.onclick = () => {
        if (this._resumeChemistryIndex > 0) {
          this._displayResumeChemistryStructure(this._resumeChemistryIndex - 1);
        }
      };
    }
    if (nextBtn) {
      nextBtn.onclick = () => {
        if (this._resumeChemistryIndex < this._resumeChemistryData.length - 1) {
          this._displayResumeChemistryStructure(this._resumeChemistryIndex + 1);
        }
      };
    }

    // Set up action button handlers
    const copySmilesBtn = document.getElementById("resume-chemistry-copy-smiles-btn");
    if (copySmilesBtn) {
      copySmilesBtn.onclick = () => {
        const item = this._resumeChemistryData?.[this._resumeChemistryIndex];
        if (item?.notation) {
          navigator.clipboard.writeText(item.notation).then(() => {
            showCopiedLabel(copySmilesBtn, {
              iconMode: ICON_MODE.HIDE,
              resetMs: COPY_IDENTIFIER_RESET_MS,
            });
            announceCopied(ANNOUNCE_SMILES_COPIED);
          });
        }
      };
    }

    const copyInchiBtn = document.getElementById("resume-chemistry-copy-inchi-btn");
    if (copyInchiBtn) {
      copyInchiBtn.onclick = () => {
        const item = this._resumeChemistryData?.[this._resumeChemistryIndex];
        if (item?.inchi) {
          navigator.clipboard.writeText(item.inchi).then(() => {
            showCopiedLabel(copyInchiBtn, {
              iconMode: ICON_MODE.HIDE,
              resetMs: COPY_IDENTIFIER_RESET_MS,
            });
            announceCopied(ANNOUNCE_INCHI_COPIED);
          });
        }
      };
    }

    const lookupBtn = document.getElementById("resume-chemistry-lookup-btn");
    if (lookupBtn) {
      lookupBtn.onclick = () => {
        const url = lookupBtn.dataset.url;
        if (url) window.open(url, "_blank", "noopener,noreferrer");
      };
    }

    const describeBtn = document.getElementById("resume-chemistry-describe-btn");
    if (describeBtn) {
      describeBtn.disabled = false;
      describeBtn.onclick = async () => {
        const item = this._resumeChemistryData?.[this._resumeChemistryIndex];
        if (!item?.notation) return;
        const chemUtils = window.MathPixChemistryUtils;
        if (!chemUtils) return;

        // Already have a description? Just show it.
        if (item._description) {
          this._applyResumeFromCache(item);
          return;
        }

        // Call the AI description service
        const service = chemUtils.getDescriptionService?.();
        if (!service || typeof service.describe !== "function") {
          logWarn("AI description service not available for resume panel");
          return;
        }

        describeBtn.disabled = true;
        describeBtn.textContent = "Generating…";
        try {
          // Phase 17-F84 (KD-84): the Common names line carries the table's name or nothing, never PubChem's synonyms;
          // the IUPAC slot keeps PubChem's systematic IUPAC name.
          const tableName = chemUtils.tableNameFor?.(item.notation) || null;
          const desc = await service.describe({
            notation: item.notation,
            iupacName: item.iupacName,
            commonNames: tableName ? [tableName] : [],
            formula: item.inchi ? chemUtils.parseInChIFormula(item.inchi)?.raw : null,
          });
          if (desc) {
            item._description = desc;
            item._descriptionProvenance = "AI-generated description";
            this._applyResumeFromCache(item);
            // Phase 8A-5: Show copy description button
            const copyDescBtn = document.getElementById("resume-chemistry-copy-description-btn");
            if (copyDescBtn) copyDescBtn.style.display = "";
          }
        } catch (err) {
          logWarn("Resume AI description failed", { error: err.message });
        } finally {
          describeBtn.disabled = false;
          describeBtn.innerHTML = '<span aria-hidden="true" data-icon="aiSparkle"></span> Describe Structure';
        }
      };
    }

    // Phase 8B: Save structure image
    const saveImageBtn = document.getElementById("resume-chemistry-save-image-btn");
    if (saveImageBtn) {
      saveImageBtn.disabled = false;
      saveImageBtn.onclick = async function () {
        // Resolve state at click time via singleton — the arrow-function `this`
        // closure was unreliable (clicks produced no observable output). The
        // singleton always holds the current chemistry data.
        const restorer = window.getMathPixSessionRestorer?.() || self;
        const data = restorer?._resumeChemistryData;
        const index = restorer?._resumeChemistryIndex ?? 0;

        logWarn("Phase 8B: resume save click", {
          hasRestorer: !!restorer,
          hasData: Array.isArray(data),
          dataLength: Array.isArray(data) ? data.length : 0,
          index: index,
        });

        const item = data?.[index];
        if (!item?.notation) {
          logWarn("Phase 8B: resume save aborted — no notation", {
            hasItem: !!item,
          });
          return;
        }

        const utils = window.MathPixChemistryUtils;
        if (!utils?.renderStructureToBlob) {
          logWarn("Phase 8B: resume save aborted — renderStructureToBlob unavailable");
          return;
        }

        saveImageBtn.disabled = true;
        const originalHTML = saveImageBtn.innerHTML;
        const hourglassHtml = typeof window.getIcon === "function"
          ? window.getIcon("hourglass")
          : '<span aria-hidden="true" data-icon="hourglass"></span>';
        saveImageBtn.innerHTML = hourglassHtml + " Saving…";

        try {
          // Phase 7C-7: retry once on a null return. SmilesDrawer has an
          // intermittent "canvas appears blank" race — a short async gap
          // is enough for the next call to succeed.
          const renderOpts = {
            width: 800,
            height: 600,
            background: "#ffffff",
            forExport: true,
            perImageOptions: item.renderOptions || null,
          };
          let blob = await utils.renderStructureToBlob(item.notation, renderOpts);
          if (!blob) {
            logWarn("Phase 8B: first resume render returned null — retrying", {
              notation: item.notation,
            });
            await new Promise((resolve) => setTimeout(resolve, 50));
            blob = await utils.renderStructureToBlob(item.notation, renderOpts);
          }

          if (!blob) {
            const liveRegion = document.getElementById("resume-chemistry-live-region");
            if (liveRegion) liveRegion.textContent = "Failed to generate image";
            if (typeof restorer?.showNotification === "function") {
              restorer.showNotification("Failed to generate structure image", "error");
            }
            return;
          }

          const name = item._resolvedName || item.commonNames?.[0] || item.iupacName;
          const filename = name
            ? name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-+$/, "") + ".png"
            : "structure-" + (index + 1) + ".png";

          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          a.style.display = "none";
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          // Revoke after a delay — the browser reads the blob asynchronously
          // once a.click() triggers the download, so revoking synchronously
          // can race the download and produce a silent no-op save.
          setTimeout(() => URL.revokeObjectURL(url), 1000);

          const liveRegion = document.getElementById("resume-chemistry-live-region");
          if (liveRegion) liveRegion.textContent = "Structure image saved as " + filename;
          if (typeof restorer?.showNotification === "function") {
            restorer.showNotification("Saved " + filename, "success");
          }
        } catch (err) {
          logWarn("Phase 8B: Resume save image failed", { error: err.message });
          const liveRegion = document.getElementById("resume-chemistry-live-region");
          if (liveRegion) liveRegion.textContent = "Failed to save image";
          if (typeof restorer?.showNotification === "function") {
            restorer.showNotification("Failed to save structure image", "error");
          }
        } finally {
          saveImageBtn.disabled = false;
          saveImageBtn.innerHTML = originalHTML;
        }
      };
    }

    // Phase 12-1d: Save as SVG — resume mirror. Reads from the resume-mode
    // SVG cache, keyed by "resume-chemistry-structure-canvas".
    const saveAsSvgBtn = document.getElementById("resume-chemistry-save-as-svg-btn");
    if (saveAsSvgBtn) {
      saveAsSvgBtn.disabled = false;
      saveAsSvgBtn.onclick = function () {
        const restorer = window.getMathPixSessionRestorer?.() || self;
        const data = restorer?._resumeChemistryData;
        const index = restorer?._resumeChemistryIndex ?? 0;
        const item = data?.[index];
        if (!item?.notation) return;

        const utils = window.MathPixChemistryUtils;
        const svgString = utils?.getLastRenderedSvgString?.(
          "resume-chemistry-structure-canvas"
        );
        if (!svgString) {
          if (typeof window.notifyWarning === "function") {
            window.notifyWarning(
              "No SVG to download yet — render the structure first"
            );
          }
          return;
        }

        const name = item._resolvedName || item.commonNames?.[0] || item.iupacName;
        const filename = name
          ? name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-+$/, "") + ".svg"
          : "structure-" + (index + 1) + ".svg";

        const blob = new Blob([svgString], {
          type: "image/svg+xml;charset=utf-8",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);

        const liveRegion = document.getElementById("resume-chemistry-live-region");
        if (liveRegion) liveRegion.textContent = "Structure SVG saved as " + filename;
        if (typeof restorer?.showNotification === "function") {
          restorer.showNotification("Saved " + filename, "success");
        }
      };
    }

    // Phase 8A: Set up rendering controls
    this._setupResumePresetSelector();
    this._setupResumeAdvancedControls();

    // Phase 8A-5: Copy description button
    const copyDescBtn = document.getElementById("resume-chemistry-copy-description-btn");
    if (copyDescBtn) {
      copyDescBtn.onclick = async () => {
        const descText = document.getElementById("resume-chemistry-description-text");
        if (!descText?.textContent) return;
        try {
          await navigator.clipboard.writeText(descText.textContent);
          showCopiedLabel(copyDescBtn, {
            iconMode: ICON_MODE.CHECK,
            resetMs: COPY_RESET_MS,
          });
          const lr = document.getElementById("resume-chemistry-live-region");
          if (lr) lr.textContent = "Description copied to clipboard";
        } catch (err) {
          logWarn("Resume clipboard write failed", { error: err.message });
        }
      };
    }

    // Announce to screen readers
    const liveRegion = document.getElementById("resume-chemistry-live-region");
    if (liveRegion) {
      const count = chemData.length;
      liveRegion.textContent = count === 1
        ? "One chemical structure detected"
        : `${count} chemical structures detected`;
    }

    logInfo("Phase 7A-5d: resume chemistry panel populated", {
      structureCount: chemData.length,
    });
  };

  /**
   * Display a specific chemistry structure in the resume panel.
   * Renders the canvas, populates identifiers, and does a PubChem lookup.
   * @param {number} index - Index into this._resumeChemistryData
   * @private
   */
  proto._displayResumeChemistryStructure = function (index) {
    const data = this._resumeChemistryData;
    if (!data || index < 0 || index >= data.length) return;

    const item = data[index];
    this._resumeChemistryIndex = index;
    const chemUtils = window.MathPixChemistryUtils;
    const el = (id) => document.getElementById("resume-chemistry-" + id);

    // Phase 8A: Update compound name heading (Phase 17-F84: the table's name or none, never PubChem's)
    const compoundNameEl = el("compound-name");
    if (compoundNameEl) {
      const name = chemUtils?.tableNameFor?.(item.notation) || null;
      if (name) {
        compoundNameEl.textContent = name.charAt(0).toUpperCase() + name.slice(1);
        compoundNameEl.style.display = "";
      } else {
        compoundNameEl.textContent = "";
        compoundNameEl.style.display = "none";
      }
    }

    // Phase 8A-5: Hide copy description button until description is available for this structure
    const copyDescBtn = document.getElementById("resume-chemistry-copy-description-btn");
    if (copyDescBtn) copyDescBtn.style.display = item._description ? "" : "none";

    // 1. Render structure on the resume canvas (with onGraphReady for structural description)
    const canvas = el("structure-canvas");
    if (canvas && chemUtils?.renderStructure) {
      chemUtils.renderStructure(item.notation, canvas, {
        onGraphReady: () => {
          // Generate structural description once the molecular graph is cached
          if (chemUtils.generateStructuralDescription && !item._structuralDescription) {
            const pubData = chemUtils._buildPubchemDataFromItem(item);
            const desc = chemUtils.generateStructuralDescription(item.notation, pubData);
            if (desc) {
              item._structuralDescription = desc;
              // Phase 10-0: mirror the short-tier cache write
              item._shortDescription =
                chemUtils.generateShortDescription?.(item.notation, pubData) || null;
              // Only update DOM if this structure is still displayed
              if (this._resumeChemistryIndex === index) {
                const descEl = el("structural-desc-text");
                const container = el("structural-description");
                if (descEl) descEl.textContent = desc;
                if (container) container.style.display = "";
                // Phase 8A-4 + Phase 10-0: aria-label prefers cached short tier
                const figure = el("structure-figure");
                if (figure) {
                  const live =
                    chemUtils.generateShortDescriptionForAria?.(item.notation, pubData) || "";
                  figure.setAttribute("aria-label", item._shortDescription || live || desc);
                }
              }
            }
          }

          // Phase 8C-CT: Comprehensive description on initial resume.
          // Phase 8C-CT-3e: also cache + paint the HTML form (plain text
          // retained for ZIP / alt-text / ARIA consumers).
          if (chemUtils.generateComprehensiveDescription && !item._comprehensiveDescription) {
            const compPubData = chemUtils._buildPubchemDataFromItem(item);
            const compDesc = chemUtils.generateComprehensiveDescription(item.notation, compPubData);
            if (compDesc) {
              item._comprehensiveDescription = compDesc;
              if (chemUtils.generateComprehensiveDescriptionHTML) {
                const compHtml = chemUtils.generateComprehensiveDescriptionHTML(item.notation, compPubData);
                if (compHtml) item._comprehensiveDescriptionHTML = compHtml;
              }
              if (this._resumeChemistryIndex === index) {
                _paintResumeComprehensive(
                  el("comprehensive-desc-text"),
                  el("comprehensive-description"),
                  item, chemUtils, compPubData,
                );
              }
            }
          }
        },
        perImageOptions: item.renderOptions || null,
      });
    }

    // Phase 8A: Show rendering controls
    const presetSelector = document.getElementById("resume-chemistry-preset-selector");
    if (presetSelector) presetSelector.style.display = "";
    const advancedControls = document.getElementById("resume-chemistry-advanced-controls");
    if (advancedControls) advancedControls.style.display = "";

    // Phase 8A-3: Sync per-image state for this structure
    this._syncResumePerImageState(index);

    // 2. Populate identifiers (sync — may be partially empty until PubChem resolves)
    this._syncResumeIdentifiers(item);

    // 3. Hide description areas until data arrives
    const descArea = el("description-area");
    if (descArea) descArea.style.display = "none";
    const structDesc = el("structural-description");
    if (structDesc) structDesc.style.display = "none";
    // Phase 8C-CT: hide comprehensive container between structures
    const compDesc = el("comprehensive-description");
    if (compDesc) compDesc.style.display = "none";

    // 4. Show cached descriptions if pre-fetch already resolved (item is shared
    //    with resultRenderer._chemistryData, which _prefetchAllChemistryData populates).
    if (item._pubchemResolved) {
      this._applyResumeFromCache(item);
    } else {
      // Async PubChem lookup — back-populate ALL fields on resolve
      const nameEl = el("name-display");
      if (nameEl) { nameEl.textContent = "Looking up…"; nameEl.classList.add("chemistry-loading"); }

      if (chemUtils) {
        const lookupPromise = item.inchiKey
          ? chemUtils.lookupPubChem(item.inchiKey)
          : chemUtils.lookupPubChemBySmiles(item.notation);

        lookupPromise.then((result) => {
          if (this._resumeChemistryIndex !== index) return;
          if (nameEl) nameEl.classList.remove("chemistry-loading");
          if (!result?.found) { if (nameEl) nameEl.textContent = "—"; return; }

          // Back-populate the shared item object
          if (result.inchi && !item.inchi) item.inchi = result.inchi;
          if (result.inchiKey && !item.inchiKey) item.inchiKey = result.inchiKey;
          if (result.commonNames?.length) item.commonNames = result.commonNames;
          if (result.iupacName) item.iupacName = result.iupacName;
          if (result.molecularWeight) item.molecularWeight = result.molecularWeight;
          if (result.pubchemCid) item.pubchemCid = result.pubchemCid;
          if (result.pubchemUrl) item.pubchemUrl = result.pubchemUrl;
          item._resolvedName = result.commonNames?.[0] || result.iupacName;

          // Re-sync all identifier fields with the now-populated item
          this._syncResumeIdentifiers(item);

          // Phase 8A: Update compound name heading (Phase 17-F84: the table's name or none, never PubChem's)
          const compoundNameEl = el("compound-name");
          const headingName = chemUtils.tableNameFor?.(item.notation) || null;
          if (compoundNameEl && headingName) {
            compoundNameEl.textContent = headingName.charAt(0).toUpperCase() + headingName.slice(1);
            compoundNameEl.style.display = "";
          }

          // Re-generate structural description with PubChem names (if graph is cached)
          if (chemUtils.generateStructuralDescription) {
            const pubData = chemUtils._buildPubchemDataFromItem(item);
            const desc = chemUtils.generateStructuralDescription(item.notation, pubData);
            if (desc) {
              item._structuralDescription = desc;
              // Phase 10-0: refresh short-tier cache alongside structural description
              item._shortDescription =
                chemUtils.generateShortDescription?.(item.notation, pubData) || null;
              const descEl = el("structural-desc-text");
              const container = el("structural-description");
              if (descEl) descEl.textContent = desc;
              if (container) container.style.display = "";
              // Phase 8A-4 + Phase 10-0: aria-label prefers cached short tier
              const figure = el("structure-figure");
              if (figure) {
                const live =
                  chemUtils.generateShortDescriptionForAria?.(item.notation, pubData) || "";
                figure.setAttribute("aria-label", item._shortDescription || live || desc);
              }
            }
          }

          // Phase 8C-CT: Re-generate comprehensive description with PubChem names.
          // Phase 8C-CT-3e: cache HTML form alongside plain text.
          if (chemUtils.generateComprehensiveDescription) {
            const compPubData = chemUtils._buildPubchemDataFromItem(item);
            const compDesc = chemUtils.generateComprehensiveDescription(item.notation, compPubData);
            if (compDesc) {
              item._comprehensiveDescription = compDesc;
              // Clear stale HTML so the helper regenerates against the
              // PubChem-enriched pubData rather than reusing the initial cache.
              item._comprehensiveDescriptionHTML = null;
              if (chemUtils.generateComprehensiveDescriptionHTML) {
                const compHtml = chemUtils.generateComprehensiveDescriptionHTML(item.notation, compPubData);
                if (compHtml) item._comprehensiveDescriptionHTML = compHtml;
              }
              _paintResumeComprehensive(
                el("comprehensive-desc-text"),
                el("comprehensive-description"),
                item, chemUtils, compPubData,
              );
            }
          }

          // Apply any cached descriptions (AI description from prefetch)
          if (item._description || item._pubchemResolved) {
            this._applyResumeFromCache(item);
          }

          // Enable action buttons
          this._enableResumeActions(item);
        }).catch((err) => {
          if (nameEl) { nameEl.classList.remove("chemistry-loading"); nameEl.textContent = "—"; }
          logDebug("Resume PubChem lookup failed (non-fatal)", { error: err.message });
        });
      }
    }

    // 5. Enable Copy SMILES immediately (always available)
    const copySmilesBtn = el("copy-smiles-btn");
    if (copySmilesBtn) copySmilesBtn.disabled = !item.notation;

    // Phase 8B: Save image button enabled when SMILES is available
    const saveImageBtn = document.getElementById("resume-chemistry-save-image-btn");
    if (saveImageBtn) saveImageBtn.disabled = !item.notation;
    // Phase 12-1d: Save-as-SVG sibling enabled on the same condition.
    const saveSvgBtn = document.getElementById("resume-chemistry-save-as-svg-btn");
    if (saveSvgBtn) saveSvgBtn.disabled = !item.notation;

    // 6. Update navigation counter + buttons
    const counter = el("structure-counter");
    if (counter) counter.textContent = `Structure ${index + 1} of ${data.length}`;
    const prevBtn = el("prev-structure");
    const nextBtn = el("next-structure");
    if (prevBtn) prevBtn.disabled = index === 0;
    if (nextBtn) nextBtn.disabled = index === data.length - 1;

    // 7. Update caption. Phase 17-F84: the function takes ONE object; it was called with two strings and returned "",
    // so the caption was always empty. The name in it is the table's or none, never PubChem's.
    const caption = el("structure-caption");
    if (caption) {
      const basic = chemUtils?.generateBasicAccessibleDescription
        ? chemUtils.generateBasicAccessibleDescription({
            notation: item.notation,
            formula: item.inchi ? chemUtils.parseInChIFormula?.(item.inchi) || null : null,
            iupacName: chemUtils.tableNameFor?.(item.notation) || null,
          })
        : "";
      caption.textContent = basic || "2D structural diagram";
    }
  };

  /**
   * Sync resume panel identifier fields from the item's current state.
   * @param {Object} item - Chemistry data item
   * @private
   */
  proto._syncResumeIdentifiers = function (item) {
    const chemUtils = window.MathPixChemistryUtils;
    const el = (id) => document.getElementById("resume-chemistry-" + id);

    const smilesEl = el("smiles-display");
    if (smilesEl) smilesEl.textContent = item.notation || "—";

    const inchiEl = el("inchi-display");
    if (inchiEl) inchiEl.textContent = item.inchi || "—";

    const inchikeyEl = el("inchikey-display");
    if (inchikeyEl) inchikeyEl.textContent = item.inchiKey || "—";

    const formulaEl = el("formula-display");
    if (formulaEl && chemUtils) {
      const parsed = item.inchi ? chemUtils.parseInChIFormula(item.inchi) : null;
      if (parsed?.raw) {
        formulaEl.innerHTML = chemUtils.formatFormulaAsHTML(parsed.raw);
        formulaEl.setAttribute("aria-label",
          "Molecular formula: " + chemUtils.formatFormulaForScreenReader(parsed.raw));
      } else {
        formulaEl.textContent = "—";
        formulaEl.setAttribute("aria-label", "");
      }
    }

    const nameEl = el("name-display");
    if (nameEl) {
      const name = item._resolvedName || item.commonNames?.[0] || item.iupacName;
      if (name) {
        nameEl.classList.remove("chemistry-loading", "chemistry-not-found");
        nameEl.textContent = name;
      }
    }

    const weightEl = el("weight-display");
    if (weightEl) {
      weightEl.textContent = item.molecularWeight
        ? item.molecularWeight.toFixed(2) + " g/mol"
        : "—";
    }
  };

  /**
   * Apply cached descriptions and enable actions for a pre-fetched item.
   * @param {Object} item - Chemistry data item with _pubchemResolved === true
   * @private
   */
  proto._applyResumeFromCache = function (item) {
    const el = (id) => document.getElementById("resume-chemistry-" + id);
    const chemUtils = window.MathPixChemistryUtils;

    // Structural description
    if (item._structuralDescription) {
      const descEl = el("structural-desc-text");
      const container = el("structural-description");
      if (descEl) descEl.textContent = item._structuralDescription;
      if (container) container.style.display = "";
    }

    // Phase 10-0: aria-label on the resume figure. Cache-hit path previously
    // left the aria-label untouched, which meant the placeholder
    // generateBasicAccessibleDescription value (set pre-PubChem) persisted
    // forever. Prefer the cached short tier; fall back to a live short-tier
    // call; then to the structural description. Only runs when the resume
    // figure is the active presentation (not overridden by AI description).
    if (item.notation) {
      const figure = el("structure-figure");
      if (figure && !figure.dataset.aiDescribed) {
        const pubData = chemUtils._buildPubchemDataFromItem(item);
        if (!item._shortDescription && chemUtils?.generateShortDescription) {
          item._shortDescription =
            chemUtils.generateShortDescription(item.notation, pubData) || null;
        }
        const live = chemUtils?.generateShortDescriptionForAria
          ? chemUtils.generateShortDescriptionForAria(item.notation, pubData) || ""
          : "";
        const fallback = item._structuralDescription || "";
        const ariaLabel = item._shortDescription || live || fallback;
        if (ariaLabel) figure.setAttribute("aria-label", ariaLabel);
      }
    }

    // Phase 8C-CT: Comprehensive description — generate lazily if not cached.
    // Phase 8C-CT-3e: build compPubData once so the paint helper can
    // regenerate the HTML form if the cache is empty (defensive — HTML is
    // normally cached at every upstream generation site).
    const compPubData = chemUtils._buildPubchemDataFromItem(item);
    if (!item._comprehensiveDescription && chemUtils?.generateComprehensiveDescription && item.notation) {
      const compDesc = chemUtils.generateComprehensiveDescription(item.notation, compPubData);
      if (compDesc) item._comprehensiveDescription = compDesc;
      if (chemUtils.generateComprehensiveDescriptionHTML && item.notation) {
        const compHtml = chemUtils.generateComprehensiveDescriptionHTML(item.notation, compPubData);
        if (compHtml) item._comprehensiveDescriptionHTML = compHtml;
      }
    }
    if (item._comprehensiveDescription) {
      _paintResumeComprehensive(
        el("comprehensive-desc-text"),
        el("comprehensive-description"),
        item, chemUtils, compPubData,
      );
    }

    // AI / PubChem description
    if (item._description) {
      const textEl = el("description-text");
      const provEl = el("description-provenance");
      const area = el("description-area");
      if (textEl) textEl.textContent = item._description;
      if (provEl) provEl.textContent = item._descriptionProvenance || "";
      if (area) area.style.display = "";

      // Phase 8A-5: Show copy description button when description is available
      const copyDescBtn = document.getElementById("resume-chemistry-copy-description-btn");
      if (copyDescBtn) copyDescBtn.style.display = "";
    }

    this._enableResumeActions(item);
  };

  /**
   * Enable resume panel action buttons based on available data.
   * @param {Object} item - Chemistry data item
   * @private
   */
  proto._enableResumeActions = function (item) {
    const el = (id) => document.getElementById("resume-chemistry-" + id);
    const copyInchiBtn = el("copy-inchi-btn");
    if (copyInchiBtn) copyInchiBtn.disabled = !item.inchi;

    const lookupBtn = el("lookup-btn");
    if (lookupBtn) {
      const url = item.pubchemUrl ||
        (item.pubchemCid ? `https://pubchem.ncbi.nlm.nih.gov/compound/${item.pubchemCid}` : null);
      lookupBtn.disabled = !url;
      lookupBtn.dataset.url = url || "";
    }
  };

  // =========================================================================
  // Phase 8A: Resume chemistry rendering controls
  // =========================================================================

  /**
   * Collect current values from all resume-panel advanced controls.
   * Mirrors _collectAdvancedControlValues() from mathpix-result-renderer.js.
   * @returns {Object} Options object with all rendering control values
   * @private
   */
  proto._collectResumeAdvancedControlValues = function () {
    const el = (id) => document.getElementById(id);
    const safeFloat = (node, fallback) => {
      const v = node ? parseFloat(node.value) : NaN;
      return Number.isFinite(v) ? v : fallback;
    };
    // Phase 12-1d: orientation toggle defaults to CoordGen (true) when the
    // checkbox is missing.
    const orientationCheckbox = el("resume-chem-coordgen-orientation");
    const useCoordGen = orientationCheckbox
      ? !!orientationCheckbox.checked
      : true;
    return {
      bondThickness: safeFloat(el("resume-chem-bond-thickness"), 2),
      fontSizeLarge: safeFloat(el("resume-chem-font-size-large"), 18),
      fontSizeSmall: safeFloat(el("resume-chem-font-size-small"), 13),
      explicitHydrogens: !!el("resume-chem-explicit-hydrogens")?.checked,
      colourScheme: el("resume-chem-colour-scheme")?.value || "element",
      useCoordGen,
    };
  };

  /**
   * Populate resume-panel advanced controls from a named preset.
   * Mirrors _populateAdvancedControlsFromPreset() from mathpix-result-renderer.js.
   * @param {string} presetName - Preset name (skeletal, textbook, etc.)
   * @private
   */
  proto._populateResumeAdvancedControlsFromPreset = function (presetName) {
    const config = window.MATHPIX_CONFIG?.CHEMISTRY_RENDERING;
    if (!config) return;
    const utils = window.MathPixChemistryUtils;

    let values;
    if (presetName === "custom" && utils?.getCustomOptions) {
      const baseRdkit = config.PRESETS[config.DEFAULT_PRESET] || {};
      const baseUI = utils.presetToUIShape
        ? utils.presetToUIShape(baseRdkit)
        : {};
      values = { ...baseUI, ...utils.getCustomOptions() };
    } else {
      const presetRdkit =
        config.PRESETS[presetName] ||
        config.PRESETS[config.DEFAULT_PRESET] ||
        {};
      values = utils?.presetToUIShape
        ? utils.presetToUIShape(presetRdkit)
        : {};
    }

    const setRange = (id, value) => {
      const input = document.getElementById(id);
      if (!input || value == null) return;
      input.value = value;
      const output = document.getElementById(id + "-value");
      if (output) output.textContent = String(value);
    };
    const setCheckbox = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.checked = !!value;
    };
    const setSelect = (id, value) => {
      const el = document.getElementById(id);
      if (el && value) el.value = value;
    };

    setRange("resume-chem-bond-thickness", values.bondThickness);
    setRange("resume-chem-font-size-large", values.fontSizeLarge);
    setRange("resume-chem-font-size-small", values.fontSizeSmall);
    setCheckbox("resume-chem-explicit-hydrogens", values.explicitHydrogens);
    setSelect("resume-chem-colour-scheme", values.colourScheme || "element");
    // Phase 12-1d: orientation default-on for shipped presets / missing keys.
    setCheckbox("resume-chem-coordgen-orientation", values.useCoordGen !== false);
  };

  /**
   * Populate resume-panel advanced controls from an options object.
   * Mirrors _populateAdvancedControlsFromOptions() from mathpix-result-renderer.js.
   * @param {Object} optionsObj - Plain options object with rendering values
   * @private
   */
  proto._populateResumeAdvancedControlsFromOptions = function (optionsObj) {
    const config = window.MATHPIX_CONFIG?.CHEMISTRY_RENDERING;
    if (!config) return;
    const utils = window.MathPixChemistryUtils;
    const baseRdkit = config.PRESETS[config.DEFAULT_PRESET] || {};
    const baseUI = utils?.presetToUIShape
      ? utils.presetToUIShape(baseRdkit)
      : {};
    const values = { ...baseUI, ...(optionsObj || {}) };

    const setRange = (id, value) => {
      const input = document.getElementById(id);
      if (!input || value == null) return;
      input.value = value;
      const output = document.getElementById(id + "-value");
      if (output) output.textContent = String(value);
    };
    const setCheckbox = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.checked = !!value;
    };
    const setSelect = (id, value) => {
      const el = document.getElementById(id);
      if (el && value) el.value = value;
    };

    setRange("resume-chem-bond-thickness", values.bondThickness);
    setRange("resume-chem-font-size-large", values.fontSizeLarge);
    setRange("resume-chem-font-size-small", values.fontSizeSmall);
    setCheckbox("resume-chem-explicit-hydrogens", values.explicitHydrogens);
    setSelect("resume-chem-colour-scheme", values.colourScheme || "element");
    // Phase 12-1d: orientation default-on for any value not explicitly false.
    setCheckbox("resume-chem-coordgen-orientation", values.useCoordGen !== false);
  };

  /**
   * Update the per-image badge and clear button for the resume panel.
   * Mirrors _updatePerImageBadge() from mathpix-result-renderer.js.
   * @param {number} index - Index into this._resumeChemistryData
   * @private
   */
  proto._updateResumePerImageBadge = function (index) {
    const item = this._resumeChemistryData?.[index];
    const hasPerImage = item?.renderOptions &&
      typeof item.renderOptions === "object" &&
      Object.keys(item.renderOptions).length > 0;

    const badge = document.getElementById("resume-chemistry-per-image-badge");
    if (badge) badge.hidden = !hasPerImage;

    const clearBtn = document.getElementById("resume-chem-clear-per-image");
    if (clearBtn) clearBtn.disabled = !hasPerImage;
  };

  /**
   * Sync per-image state (toggle, radio, controls, badge) for a given index.
   * Called on navigation in _displayResumeChemistryStructure.
   * Mirrors _syncPerImageStateForIndex() from mathpix-result-renderer.js.
   * @param {number} index - Index into this._resumeChemistryData
   * @private
   */
  proto._syncResumePerImageState = function (index) {
    const item = this._resumeChemistryData?.[index];
    if (!item) return;

    const utils = window.MathPixChemistryUtils;
    const hasPerImage = item.renderOptions &&
      typeof item.renderOptions === "object" &&
      Object.keys(item.renderOptions).length > 0;

    const toggle = document.getElementById("resume-chem-per-image-toggle");
    if (toggle) toggle.checked = !!hasPerImage;

    const targetPreset = hasPerImage
      ? (item.renderPresetName || "custom")
      : (utils?.getActivePreset?.() || "skeletal");
    const targetRadio = document.querySelector(
      'input[name="resume-chemistry-preset"][value="' + targetPreset + '"]'
    );
    if (targetRadio) targetRadio.checked = true;

    if (hasPerImage) {
      this._populateResumeAdvancedControlsFromOptions(item.renderOptions);
    } else if (utils?.getActivePreset) {
      this._populateResumeAdvancedControlsFromPreset(utils.getActivePreset());
    }

    this._updateResumePerImageBadge(index);
  };

  /**
   * Set up the resume-panel preset selector radio group.
   * Mirrors _setupChemistryPresetSelector() from mathpix-result-renderer.js.
   * @private
   */
  proto._setupResumePresetSelector = function () {
    const container = document.getElementById("resume-chemistry-preset-selector");
    if (!container) return;

    const utils = window.MathPixChemistryUtils;
    const config = window.MATHPIX_CONFIG?.CHEMISTRY_RENDERING;
    if (!utils || !config) return;

    // Set the radio to match the stored preset
    const activePreset = utils.getActivePreset();
    const activeRadio = container.querySelector(
      'input[name="resume-chemistry-preset"][value="' + activePreset + '"]'
    );
    if (activeRadio) activeRadio.checked = true;

    // Listen for changes on the radio group
    const radios = container.querySelectorAll('input[name="resume-chemistry-preset"]');
    const self = this;
    radios.forEach(function (radio) {
      radio.addEventListener("change", function () {
        if (!radio.checked) return;
        const presetName = radio.value;
        const liveRegion = document.getElementById("resume-chemistry-live-region");

        const perImageToggle = document.getElementById("resume-chem-per-image-toggle");
        const perImageActive = !!(perImageToggle && perImageToggle.checked);
        const index = self._resumeChemistryIndex;
        const item = self._resumeChemistryData?.[index];

        if (perImageActive && item) {
          let resolvedOptions;
          if (presetName === "custom") {
            resolvedOptions = self._collectResumeAdvancedControlValues();
          } else {
            const presetOpts = config.PRESETS[presetName];
            resolvedOptions = presetOpts ? { ...presetOpts } : {};
            if (!resolvedOptions.colourScheme) {
              resolvedOptions.colourScheme = "element";
            }
          }

          item.renderOptions = resolvedOptions;
          item.renderPresetName = presetName;

          self._populateResumeAdvancedControlsFromOptions(resolvedOptions);
          self._updateResumePerImageBadge(index);

          const canvas = document.getElementById("resume-chemistry-structure-canvas");
          if (canvas && item.notation) {
            utils.renderStructure(item.notation, canvas, {
              onGraphReady: function () {
                if (utils.generateStructuralDescription) {
                  const pubData = utils._buildPubchemDataFromItem(item);
                  const desc = utils.generateStructuralDescription(item.notation, pubData);
                  if (desc) {
                    item._structuralDescription = desc;
                    // Phase 10-0: mirror the short-tier cache write
                    item._shortDescription =
                      utils.generateShortDescription?.(item.notation, pubData) || null;
                    if (self._resumeChemistryIndex === index) {
                      const descEl = document.getElementById("resume-chemistry-structural-desc-text");
                      const descContainer = document.getElementById("resume-chemistry-structural-description");
                      if (descEl) descEl.textContent = desc;
                      if (descContainer) { descContainer.style.display = ""; _applyResumePreviewMode(descContainer); }
                      // Phase 8A-4 + Phase 10-0: aria-label prefers cached short tier
                      const figure = document.getElementById("resume-chemistry-structure-figure");
                      if (figure) {
                        const live =
                          utils.generateShortDescriptionForAria?.(item.notation, pubData) || "";
                        figure.setAttribute("aria-label", item._shortDescription || live || desc);
                      }

                      // Phase 8C-CT: Comprehensive description for resume panel.
                      // Phase 8C-CT-3e: cache HTML form so tab-switch re-paint
                      // keeps the list-ified output rather than dropping to plain.
                      const compPubData = utils._buildPubchemDataFromItem(item);
                      let compDesc = item._comprehensiveDescription;
                      if (!compDesc && utils.generateComprehensiveDescription) {
                        compDesc = utils.generateComprehensiveDescription(item.notation, compPubData);
                        if (compDesc) item._comprehensiveDescription = compDesc;
                      }
                      if (compDesc && !item._comprehensiveDescriptionHTML && utils.generateComprehensiveDescriptionHTML) {
                        const compHtml = utils.generateComprehensiveDescriptionHTML(item.notation, compPubData);
                        if (compHtml) item._comprehensiveDescriptionHTML = compHtml;
                      }
                      if (compDesc) {
                        _paintResumeComprehensive(
                          document.getElementById("resume-chemistry-comprehensive-desc-text"),
                          document.getElementById("resume-chemistry-comprehensive-description"),
                          item, utils, compPubData,
                        );
                      }
                    }
                  }
                }
              },
              perImageOptions: resolvedOptions,
            });
          }

          const perImageLabel = presetName === "custom"
            ? "Custom"
            : (config.PRESETS[presetName]?.label || presetName);
          if (liveRegion) {
            liveRegion.textContent = "Per-image rendering style set to " + perImageLabel + " for this structure";
          }

          document.dispatchEvent(new CustomEvent("chemistry-settings-changed", {
            detail: { scope: "perImage", index: index, smiles: item.notation },
          }));
          return;
        }

        // Global preset branch
        const saved = utils.setActivePreset(presetName);
        if (!saved) return;

        if (presetName !== "custom") {
          self._populateResumeAdvancedControlsFromPreset(presetName);
        }

        const canvas = document.getElementById("resume-chemistry-structure-canvas");
        if (canvas && item?.notation) {
          utils.renderStructure(item.notation, canvas, {
            onGraphReady: function () {
              if (utils.generateStructuralDescription) {
                const pubData = utils._buildPubchemDataFromItem(item);
                const desc = utils.generateStructuralDescription(item.notation, pubData);
                if (desc) {
                  item._structuralDescription = desc;
                  // Phase 10-0: mirror the short-tier cache write
                  item._shortDescription =
                    utils.generateShortDescription?.(item.notation, pubData) || null;
                  if (self._resumeChemistryIndex === index) {
                    const descEl = document.getElementById("resume-chemistry-structural-desc-text");
                    const descContainer = document.getElementById("resume-chemistry-structural-description");
                    if (descEl) descEl.textContent = desc;
                    if (descContainer) { descContainer.style.display = ""; _applyResumePreviewMode(descContainer); }
                    // Phase 10-0: aria-label prefers cached short tier
                    const figure = document.getElementById("resume-chemistry-structure-figure");
                    if (figure) {
                      const live =
                        utils.generateShortDescriptionForAria?.(item.notation, pubData) || "";
                      figure.setAttribute("aria-label", item._shortDescription || live || desc);
                    }

                    // Phase 8C-CT: Comprehensive description for resume panel.
                    // Phase 8C-CT-3e: cache HTML form alongside plain text.
                    const compPubData = utils._buildPubchemDataFromItem(item);
                    let compDesc = item._comprehensiveDescription;
                    if (!compDesc && utils.generateComprehensiveDescription) {
                      compDesc = utils.generateComprehensiveDescription(item.notation, compPubData);
                      if (compDesc) item._comprehensiveDescription = compDesc;
                    }
                    if (compDesc && !item._comprehensiveDescriptionHTML && utils.generateComprehensiveDescriptionHTML) {
                      const compHtml = utils.generateComprehensiveDescriptionHTML(item.notation, compPubData);
                      if (compHtml) item._comprehensiveDescriptionHTML = compHtml;
                    }
                    if (compDesc) {
                      _paintResumeComprehensive(
                        document.getElementById("resume-chemistry-comprehensive-desc-text"),
                        document.getElementById("resume-chemistry-comprehensive-description"),
                        item, utils, compPubData,
                      );
                    }
                  }
                }
              }
            },
            perImageOptions: item?.renderOptions || null,
          });
        }

        const presetLabel = presetName === "custom"
          ? "Custom"
          : (config.PRESETS[presetName]?.label || presetName);
        if (liveRegion) {
          liveRegion.textContent = "Rendering style changed to " + presetLabel;
        }

        document.dispatchEvent(new CustomEvent("chemistry-settings-changed", {
          detail: { scope: "global" },
        }));
      });
    });

    logInfo("Phase 8A-1: resume preset selector wired");
  };

  /**
   * Set up the resume-panel advanced rendering controls.
   * Mirrors _setupChemistryAdvancedControls() from mathpix-result-renderer.js.
   * @private
   */
  proto._setupResumeAdvancedControls = function () {
    const container = document.getElementById("resume-chemistry-advanced-controls");
    if (!container) return;

    const utils = window.MathPixChemistryUtils;
    const config = window.MATHPIX_CONFIG?.CHEMISTRY_RENDERING;
    if (!utils || !config) return;

    // Guard against double wiring
    if (container.dataset.wired === "true") {
      this._populateResumeAdvancedControlsFromPreset(utils.getActivePreset());
      return;
    }
    container.dataset.wired = "true";

    const ids = {
      bondThickness: "resume-chem-bond-thickness",
      fontSizeLarge: "resume-chem-font-size-large",
      fontSizeSmall: "resume-chem-font-size-small",
      explicitHydrogens: "resume-chem-explicit-hydrogens",
      colourScheme: "resume-chem-colour-scheme",
      // Phase 12-1d: CoordGen layout opt-out.
      coordgenOrientation: "resume-chem-coordgen-orientation",
    };

    // Populate from current active preset
    this._populateResumeAdvancedControlsFromPreset(utils.getActivePreset());

    // Phase 12-1d: hydrate orientation checkbox from persisted custom options.
    const orientationCheckbox = document.getElementById(ids.coordgenOrientation);
    if (orientationCheckbox && utils.getCustomOptions) {
      const stored = utils.getCustomOptions();
      orientationCheckbox.checked = stored.useCoordGen !== false;
    }

    // Debounce timer shared by range sliders
    let debounceTimer = null;
    const self = this;

    const collectOptions = function () {
      const el = (id) => document.getElementById(id);
      return {
        bondThickness: parseFloat(el(ids.bondThickness).value),
        fontSizeLarge: parseFloat(el(ids.fontSizeLarge).value),
        fontSizeSmall: parseFloat(el(ids.fontSizeSmall).value),
        explicitHydrogens: el(ids.explicitHydrogens).checked,
        colourScheme: el(ids.colourScheme).value,
        // Phase 12-1d: orientation toggle (CoordGen vs RDKit default DG).
        useCoordGen: el(ids.coordgenOrientation)
          ? !!el(ids.coordgenOrientation).checked
          : true,
      };
    };

    const reRenderResume = function (item, index, perImageOptions) {
      const canvas = document.getElementById("resume-chemistry-structure-canvas");
      if (canvas && item.notation) {
        utils.renderStructure(item.notation, canvas, {
          onGraphReady: function () {
            if (utils.generateStructuralDescription) {
              const pubData = utils._buildPubchemDataFromItem(item);
              const desc = utils.generateStructuralDescription(item.notation, pubData);
              if (desc) {
                item._structuralDescription = desc;
                // Phase 10-0: mirror the short-tier cache write
                item._shortDescription =
                  utils.generateShortDescription?.(item.notation, pubData) || null;
                if (self._resumeChemistryIndex === index) {
                  const descEl = document.getElementById("resume-chemistry-structural-desc-text");
                  const descContainer = document.getElementById("resume-chemistry-structural-description");
                  if (descEl) descEl.textContent = desc;
                  if (descContainer) { descContainer.style.display = ""; _applyResumePreviewMode(descContainer); }
                  // Phase 10-0: aria-label prefers cached short tier
                  const figure = document.getElementById("resume-chemistry-structure-figure");
                  if (figure) {
                    const live =
                      utils.generateShortDescriptionForAria?.(item.notation, pubData) || "";
                    figure.setAttribute("aria-label", item._shortDescription || live || desc);
                  }

                  // Phase 8C-CT: Comprehensive description for resume panel.
                  // Phase 8C-CT-3e: cache HTML form alongside plain text.
                  const compPubData = utils._buildPubchemDataFromItem(item);
                  let compDesc = item._comprehensiveDescription;
                  if (!compDesc && utils.generateComprehensiveDescription) {
                    compDesc = utils.generateComprehensiveDescription(item.notation, compPubData);
                    if (compDesc) item._comprehensiveDescription = compDesc;
                  }
                  if (compDesc && !item._comprehensiveDescriptionHTML && utils.generateComprehensiveDescriptionHTML) {
                    const compHtml = utils.generateComprehensiveDescriptionHTML(item.notation, compPubData);
                    if (compHtml) item._comprehensiveDescriptionHTML = compHtml;
                  }
                  if (compDesc) {
                    _paintResumeComprehensive(
                      document.getElementById("resume-chemistry-comprehensive-desc-text"),
                      document.getElementById("resume-chemistry-comprehensive-description"),
                      item, utils, compPubData,
                    );
                  }
                }
              }
            }
          },
          perImageOptions: perImageOptions,
        });
      }
    };

    const applyCustom = function () {
      const options = collectOptions();
      const liveRegion = document.getElementById("resume-chemistry-live-region");

      const perImageToggle = document.getElementById("resume-chem-per-image-toggle");
      const perImageActive = !!(perImageToggle && perImageToggle.checked);
      const index = self._resumeChemistryIndex;
      const item = self._resumeChemistryData?.[index];

      if (perImageActive && item) {
        item.renderOptions = options;
        item.renderPresetName = "custom";

        const customRadio = document.querySelector(
          'input[name="resume-chemistry-preset"][value="custom"]'
        );
        if (customRadio) customRadio.checked = true;

        self._updateResumePerImageBadge(index);
        reRenderResume(item, index, options);

        if (liveRegion) {
          liveRegion.textContent = "Per-image rendering updated for this structure";
        }

        document.dispatchEvent(new CustomEvent("chemistry-settings-changed", {
          detail: { scope: "perImage", index: index, smiles: item.notation },
        }));
        return;
      }

      // Global-custom branch
      utils.setActivePreset("custom");
      utils.setCustomOptions(options);

      const customRadio = document.querySelector(
        'input[name="resume-chemistry-preset"][value="custom"]'
      );
      if (customRadio) customRadio.checked = true;

      if (item?.notation) {
        reRenderResume(item, self._resumeChemistryIndex, null);
      }

      if (liveRegion) {
        liveRegion.textContent = "Custom rendering style applied";
      }

      document.dispatchEvent(new CustomEvent("chemistry-settings-changed", {
        detail: { scope: "global" },
      }));
    };

    const debouncedApply = function () {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(function () {
        debounceTimer = null;
        applyCustom();
      }, 150);
    };

    // Wire range sliders — update <output> immediately, debounce re-render
    [ids.bondThickness, ids.fontSizeLarge, ids.fontSizeSmall].forEach(function (id) {
      const input = document.getElementById(id);
      if (!input) return;
      const output = document.getElementById(id + "-value");
      input.addEventListener("input", function () {
        if (output) output.textContent = input.value;
        debouncedApply();
      });
    });

    // Wire checkboxes and select — immediate re-render
    [
      ids.explicitHydrogens,
      ids.colourScheme,
      // Phase 12-1d: orientation toggle joins the same change-listener flow.
      ids.coordgenOrientation,
    ].forEach(function (id) {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("change", function () { applyCustom(); });
    });

    // Reset-to-preset button
    const resetBtn = document.getElementById("resume-chem-reset-to-preset");
    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        let targetPreset = utils.getActivePreset();
        if (targetPreset === "custom") {
          targetPreset = config.DEFAULT_PRESET;
        }

        utils.setActivePreset(targetPreset);
        const radio = document.querySelector(
          'input[name="resume-chemistry-preset"][value="' + targetPreset + '"]'
        );
        if (radio) radio.checked = true;
        self._populateResumeAdvancedControlsFromPreset(targetPreset);

        const index = self._resumeChemistryIndex;
        const item = self._resumeChemistryData?.[index];
        if (item?.notation) {
          reRenderResume(item, index, item.renderOptions || null);
        }

        const presetLabel = config.PRESETS[targetPreset]?.label || targetPreset;
        const liveRegion = document.getElementById("resume-chemistry-live-region");
        if (liveRegion) {
          liveRegion.textContent = "Advanced controls reset to " + presetLabel + " preset";
        }
      });
    }

    // Per-image toggle
    const perImageToggle = document.getElementById("resume-chem-per-image-toggle");
    if (perImageToggle) {
      perImageToggle.addEventListener("change", function () {
        const index = self._resumeChemistryIndex;
        const item = self._resumeChemistryData?.[index];
        if (!item) return;
        const liveRegion = document.getElementById("resume-chemistry-live-region");

        if (perImageToggle.checked) {
          item.renderOptions = collectOptions();
          const checkedRadio = document.querySelector(
            'input[name="resume-chemistry-preset"]:checked'
          );
          item.renderPresetName = checkedRadio?.value || utils.getActivePreset() || "skeletal";
          self._updateResumePerImageBadge(index);
          if (liveRegion) {
            liveRegion.textContent = "Per-image settings enabled for this structure";
          }
        } else {
          delete item.renderOptions;
          delete item.renderPresetName;
          self._updateResumePerImageBadge(index);

          const globalPreset = utils.getActivePreset();
          const globalRadio = document.querySelector(
            'input[name="resume-chemistry-preset"][value="' + globalPreset + '"]'
          );
          if (globalRadio) globalRadio.checked = true;
          self._populateResumeAdvancedControlsFromPreset(globalPreset);

          if (liveRegion) {
            liveRegion.textContent = "Per-image settings disabled, using global preset";
          }
        }

        // Re-render
        const canvas = document.getElementById("resume-chemistry-structure-canvas");
        if (canvas && item.notation) {
          reRenderResume(item, index, item.renderOptions || null);
        }

        document.dispatchEvent(new CustomEvent("chemistry-settings-changed", {
          detail: { scope: "perImage", index: index, smiles: item.notation },
        }));
      });
    }

    // Clear per-image settings button
    const clearPerImageBtn = document.getElementById("resume-chem-clear-per-image");
    if (clearPerImageBtn) {
      clearPerImageBtn.addEventListener("click", function () {
        const index = self._resumeChemistryIndex;
        const item = self._resumeChemistryData?.[index];
        if (!item) return;

        delete item.renderOptions;
        delete item.renderPresetName;

        const toggle = document.getElementById("resume-chem-per-image-toggle");
        if (toggle) toggle.checked = false;

        self._updateResumePerImageBadge(index);

        const globalPreset = utils.getActivePreset();
        const globalRadio = document.querySelector(
          'input[name="resume-chemistry-preset"][value="' + globalPreset + '"]'
        );
        if (globalRadio) globalRadio.checked = true;
        self._populateResumeAdvancedControlsFromPreset(globalPreset);

        reRenderResume(item, index, null);

        const liveRegion = document.getElementById("resume-chemistry-live-region");
        if (liveRegion) {
          liveRegion.textContent = "Per-image settings cleared";
        }

        document.dispatchEvent(new CustomEvent("chemistry-settings-changed", {
          detail: { scope: "perImage", index: index, smiles: item.notation },
        }));
      });
    }

    logInfo("Phase 8A-2: resume advanced controls wired");
  };

  /**
   * Integrate with the MMDEditorPersistence module
   * @param {string} sourceFilename - Source filename
   * @private
   */
  proto.integratePersistenceModule = function (sourceFilename) {
    const persistence = window.getMathPixMMDPersistence?.();
    if (!persistence) {
      logDebug("Persistence module not available, using internal persistence");
      return;
    }

    // Initialise persistence if needed
    if (!persistence.isInitialised) {
      persistence.init();
    }

    // Start a new session with our restored content.
    // F-O: _translateBlobUrlsToCdnForMMD (synchronous, pure blob→CDN reverse).
    // getMMDForAPI became async in F-M Phase 4, and an un-awaited Promise here
    // was silently rejected by startSession's `typeof content !== "string"`
    // guard, so the editor persistence session never started in resume mode.
    // We deliberately do NOT use getMMDForStorage here: the editor persistence
    // module stores content verbatim and has no [user-image:...] placeholder
    // resolver (verified empirically), so placeholder-form content would persist
    // as un-renderable literals. This pure reverse keeps content renderable
    // (CDN URLs) and matches the pre-F-M behaviour of getMMDForAPI on this path.
    const mmdContent = this._translateBlobUrlsToCdnForMMD(
      this.restoredSession?.originalMMD || "",
    );
    if (mmdContent) {
      persistence.startSession(mmdContent, sourceFilename);
      logInfo("Persistence module session started for resume mode");

      // Listen for status changes from persistence
      this.setupPersistenceStatusSync(persistence);
    }
  };

  /**
   * Update AI Enhancement button state after session change
   * @since Phase 7.1
   */
  proto.updateAIEnhanceButton = function () {
    const enhancer = window.getMathPixAIEnhancer?.();
    if (enhancer) {
      enhancer.updateButtonState();
      logDebug("AI Enhancement button state updated");
    }
  };

  /**
   * Sync status updates from persistence module
   * @param {Object} persistence - Persistence module instance
   * @private
   */
  proto.setupPersistenceStatusSync = function (persistence) {
    // Override the persistence module's updateStatus to also update our UI
    const originalUpdateStatus = persistence.updateStatus.bind(persistence);
    persistence.updateStatus = (state) => {
      originalUpdateStatus(state);
      this.updateSessionStatus(state);
    };

    // Initial button state sync
    this.updateUndoRedoButtons();
  };

  /**
   * Configure UI based on source type
   * @param {boolean} isPDF - Whether source is PDF
   * @private
   */
  proto.configureUIForSourceType = function (isPDF) {
    logDebug("Configuring UI for source type:", { isPDF });

    // Show/hide Confidence tab
    if (this.elements.tabConfidence) {
      this.elements.tabConfidence.hidden = !isPDF;
    }

    // Show/hide Compare button
    if (this.elements.mmdViewPdfSplitBtn) {
      this.elements.mmdViewPdfSplitBtn.hidden = !isPDF;
    }

    // Show/hide Split PDF toggle (only visible in split mode with PDF source)
    if (this.elements.splitPdfToggle) {
      this.elements.splitPdfToggle.hidden = !isPDF;
    }

    // Set default view to split
    this.switchMmdView("split");
  };

  /**
   * Update session header with source info
   * @param {string} filename - Source filename
   * @private
   */
  proto.updateSessionHeader = function (filename) {
    if (this.elements.sourceName) {
      this.elements.sourceName.textContent = filename || "Unknown file";
    }
    if (this.elements.sessionStatus) {
      this.elements.sessionStatus.textContent =
        RESTORER_CONFIG.MESSAGES.SESSION_SAVED;
      this.elements.sessionStatus.dataset.state = "saved";
    }
  };

  console.log("[SessionRestorer] Restore mixin loaded");
})();
