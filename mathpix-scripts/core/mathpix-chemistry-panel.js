/**
 * MathPix Chemistry Panel: the chemistry output panel's code as one shared file (Phase 17, parcel V4a).
 *
 * Created 27 November 2026. The methods below are COPIED from
 * mathpix-scripts/ui/components/mathpix-result-renderer.js (the chemistry range, every method except
 * showChemistryTab), with the edits listed in the parcel report and nothing else changed. NOTHING IN
 * THE PRODUCT CALLS THIS FILE YET. Parcel V4b makes the renderer use it.
 *
 * UPDATED 29 NOVEMBER 2026 (V4c-2): since V4b (2f37f17) the renderer delegates to this file and holds no
 * copy, so the code exists once. The earlier "exists twice on purpose" note no longer applies.
 *
 * Use: const panel = window.MathPixChemistryPanel.create({ root, idPrefix, announce, features });
 *   root      where to look elements up: a Document (the default) or an Element that holds the panel.
 *   idPrefix  put in front of every id the panel looks up (default ""). MathPix uses the document and "".
 *   announce  function(message, tag): when given, every announcement goes to it and the panel writes to
 *             no live region itself. Tags: "count", "chemistry", "screen-reader". Default: the panel
 *             writes to the same regions the renderer wrote to.
 *   features  stored as panel.features and not acted on yet (a later parcel reads it).
 *
 * Lookups go through the document by default because the PDF mode MOVES the panel's elements out of
 * #mathpix-output-smiles into #panel-chemistry, and a lookup scoped to the first container would stop
 * finding them.
 *
 * @author Matthew Deeprose, University of Southampton
 */
(function () {
  "use strict";

  // Logging configuration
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[MathPixChemistryPanel]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[MathPixChemistryPanel]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[MathPixChemistryPanel]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[MathPixChemistryPanel]", message, ...args);
  }

  // Which of the three announcement paths a message came from, passed to options.announce.
  const ANNOUNCE_TAG = Object.freeze({
    COUNT: "count",
    CHEMISTRY: "chemistry",
    SCREEN_READER: "screen-reader",
  });

  const DOCUMENT_NODE_TYPE = 9;

class MathPixChemistryPanelImpl {
  /**
   * @param {Object} [options]
   * @param {Document|Element} [options.root] - Where element lookups start (default: the document)
   * @param {string} [options.idPrefix] - Put in front of every id looked up (default: "")
   * @param {Function} [options.announce] - function(message, tag); replaces every live-region write
   * @param {Object} [options.features] - Stored, not acted on yet
   */
  constructor(options = {}) {
    this._root = options.root || document;
    this._idPrefix = options.idPrefix || "";
    this._announceFn = typeof options.announce === "function" ? options.announce : null;
    this.features = Object.assign({}, options.features);
    // _chemistryData and _currentStructureIndex are set by populateChemistryFormat, as in the renderer.
  }

  /**
   * Find one of the panel's elements by its unprefixed id.
   * @param {string} id - The id without the prefix
   * @returns {Element|null}
   */
  _el(id) {
    const fullId = this._idPrefix + id;
    if (this._root.nodeType === DOCUMENT_NODE_TYPE) return this._root.getElementById(fullId);
    return this._root.querySelector("#" + CSS.escape(fullId));
  }

  /**
   * Phase 17-F170 (KD-170): is this item still the one on screen? Work that finishes late (a PubChem answer,
   * the 10-second description timer) asks this before it writes. The index alone is not enough: a second
   * result, or each draw in the SMILES tool, replaces _chemistryData and shows index 0 again, so an earlier
   * molecule's late write would land under the later drawing.
   * @param {Object} item - The item the late work belongs to
   * @param {number} expectedIndex - Its index when the work started
   * @returns {boolean}
   */
  _isShownItem(item, expectedIndex) {
    return this._currentStructureIndex === expectedIndex && this._chemistryData?.[expectedIndex] === item;
  }

  /**
   * Announce how many structures were detected. By default writes straight into the chemistry live
   * region (as the renderer did); with options.announce it goes to that function instead.
   * @param {string} message
   */
  _announceCount(message) {
    if (this._announceFn) {
      this._announceFn(message, ANNOUNCE_TAG.COUNT);
      return;
    }
    const liveRegion = this._el("chemistry-live-region");
    if (liveRegion) liveRegion.textContent = message;
  }

  /**
   * Announce message to screen readers using ARIA live region
   * @param {string} message - Message to announce
   * @private
   */
  announceToScreenReader(message) {
    if (this._announceFn) {
      this._announceFn(message, ANNOUNCE_TAG.SCREEN_READER);
      return;
    }
    // Look for existing live region or create one
    let liveRegion = document.getElementById("mathpix-sr-announcements");

    if (!liveRegion) {
      liveRegion = document.createElement("div");
      liveRegion.id = "mathpix-sr-announcements";
      liveRegion.setAttribute("aria-live", "polite");
      liveRegion.setAttribute("aria-atomic", "true");
      liveRegion.className = "sr-only";
      liveRegion.style.cssText =
        "position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;";
      document.body.appendChild(liveRegion);
    }

    // Clear and set message (clearing first ensures re-announcement)
    liveRegion.textContent = "";
    setTimeout(() => {
      liveRegion.textContent = message;
    }, 100);
  }

  /**
   * Populate chemistry format with SMILES notation data
   * @param {Array<Object>} smilesArray - Array of SMILES data objects
   */
  populateChemistryFormat(smilesArray) {
    if (!Array.isArray(smilesArray) || smilesArray.length === 0) {
      logDebug("No SMILES data to display");
      return;
    }

    // Store chemistry data for navigation
    this._chemistryData = smilesArray;
    this._currentStructureIndex = 0;

    // Populate legacy element for backwards compatibility
    const legacyElement = this._el("mathpix-content-smiles");
    if (legacyElement) {
      const legacyText = smilesArray
        .map((item, i) => `// Structure ${i + 1}\nSMILES: ${item.notation}`)
        .join("\n\n");
      legacyElement.textContent = legacyText;
    }

    // Display first structure
    this._displayChemistryStructure(0);

    // Show/hide structure selector based on count
    const selector = this._el("chemistry-structure-selector");
    if (selector) {
      selector.style.display = smilesArray.length > 1 ? "" : "none";
    }

    // Set up navigation buttons
    this._setupChemistryNavigation();

    // Phase 7C-2: Set up rendering preset selector
    this._setupChemistryPresetSelector();

    // Phase 7C-3: Set up advanced rendering controls
    this._setupChemistryAdvancedControls();

    // Set up action buttons
    this._setupChemistryActions();

    // Phase 6D: Set initial heading (count-based; names update as lookups resolve)
    this._updateChemistryHeading();

    // Announce to screen readers
    this._announceCount(
      smilesArray.length === 1
        ? "One chemical structure detected"
        : `${smilesArray.length} chemical structures detected`,
    );

    logInfo("Chemistry format populated", {
      structureCount: smilesArray.length,
      notations: smilesArray.map((s) => s.notation),
    });

    // Phase 7A-4: Background pre-fetch PubChem data + structural descriptions
    // for all structures so navigation is instant and accessible
    if (smilesArray.length > 1) {
      this._prefetchAllChemistryData().catch((err) => {
        logWarn("Background chemistry pre-fetch failed", { error: err.message });
      });
    }
  }

  /**
   * Phase 7A-4: Pre-fetch PubChem data and structural descriptions for all
   * chemistry structures in the background. Runs after the first structure is
   * displayed, so the user can navigate to any structure without waiting.
   *
   * PubChem utils have a session cache, so concurrent calls for the same key
   * are deduplicated at the network level. Structural descriptions are cached
   * per-item on `_structuralDescription`.
   *
   * @private
   */
  async _prefetchAllChemistryData() {
    const data = this._chemistryData;
    if (!Array.isArray(data) || data.length === 0) return;

    const utils = window.MathPixChemistryUtils;
    if (!utils) return;

    // Run all items in parallel — PubChem cache dedupes network calls
    const promises = data.map((item, index) =>
      this._prefetchPubChemForItem(item, index),
    );
    await Promise.allSettled(promises);

    logInfo("Background chemistry pre-fetch complete", {
      count: data.length,
      resolved: data.filter((i) => i._pubchemResolved).length,
      withDescription: data.filter((i) => i._structuralDescription).length,
    });
  }

  /**
   * Phase 7A-4: Pre-fetch PubChem data for a single item and cache it on the
   * item object. Does not touch the DOM — that happens later via
   * `_lookupAndPopulateName` when the user navigates to the structure.
   *
   * After PubChem resolves, attempts to generate the structural description
   * if the molecular graph is already cached (e.g. from the MMD preview's
   * `renderStructureToBlob` call). If the graph isn't ready, the description
   * will be generated when the user navigates to the structure.
   *
   * @param {Object} item - Chemistry data item
   * @param {number} index - Index in _chemistryData (for logging)
   * @private
   */
  async _prefetchPubChemForItem(item, index) {
    if (item._pubchemResolved) return;

    const utils = window.MathPixChemistryUtils;
    if (!utils) return;

    try {
      let result = null;
      if (item.inchiKey && utils.lookupPubChem) {
        result = await utils.lookupPubChem(item.inchiKey);
      } else if (item.notation && utils.lookupPubChemBySmiles) {
        result = await utils.lookupPubChemBySmiles(item.notation);
      } else {
        item._pubchemResolved = true;
        return;
      }

      item._pubchemResolved = true;

      if (result && result.found) {
        this._backPopulateFromPubChem(item, result);
      }

      // Try to generate structural description if the molecular graph is
      // already cached (from the MMD preview's renderStructureToBlob).
      if (utils.generateStructuralDescription && !item._structuralDescription) {
        const pubchemData = utils._buildPubchemDataFromItem(item);
        let desc = utils.generateStructuralDescription(item.notation, pubchemData);

        // Phase 7A-5a: If desc is null the graph is not yet cached (race with
        // MMD preview rendering). Prime the cache by rendering to a throw-away
        // blob, then retry description generation.
        if (!desc && utils.renderStructureToBlob) {
          try {
            await utils.renderStructureToBlob(item.notation);
            desc = utils.generateStructuralDescription(item.notation, pubchemData);
            if (desc) {
              logDebug("Graph cache primed for structural description", {
                index,
                smiles: item.notation,
              });
            }
          } catch (primeError) {
            logDebug("Graph cache priming failed (non-blocking)", {
              index,
              smiles: item.notation,
              error: primeError.message,
            });
          }
        }

        if (desc) {
          item._structuralDescription = desc;
          // Phase 10-0: also cache the short tier. Same graph-cache requirement
          // applies — when generateStructuralDescription succeeded, the graph is
          // cached, so generateShortDescription will also succeed. Pre-populating
          // the field eliminates the aria-label race (see _showStructuralDescription)
          // and supplies the chemistry-data.json ZIP persistence path with a
          // ready-to-serialise string.
          item._shortDescription =
            utils.generateShortDescription?.(item.notation, pubchemData) || null;
          logDebug("Background structural description generated", {
            index,
            smiles: item.notation,
          });
        }
      }
    } catch (error) {
      item._pubchemResolved = true;
      logDebug("Background PubChem pre-fetch failed for item", {
        index,
        notation: item.notation,
        error: error.message,
      });
    }
  }

  /**
   * Phase 14-3 Step 3 (Bundle A): single-source 8-field PubChem back-population.
   * Caches PubChem data on item so navigation back shows resolved fields without
   * re-fetching. PDF mode: back-populates inchi/inchiKey when item arrived with
   * only notation. Caller must gate on result.found.
   *
   * Single-arg semantics: writes via item reference (same object as
   * this._chemistryData[expectedIndex] at call time per _displayChemistryStructure's
   * local `item = data[index]` capture). Slightly more defensive against the
   * degenerate concurrent-swap during await — writes to a discarded item are
   * no-op rather than polluting a freshly-swapped one.
   *
   * @param {Object} item - Chemistry data item.
   * @param {Object} result - PubChem result with .found = true.
   * @private
   */
  /**
   * Phase 17-F84 (KD-84, ruled 1 December 2026): the name this structure is spoken, captioned, labelled or headed by,
   * which is the programme's name table's or none, never PubChem's. The Name row and the download filename still read
   * PubChem's name. Null until RDKit is warm, and for every molecule off the table.
   *
   * @param {Object} item - Chemistry data item.
   * @returns {string|null}
   * @private
   */
  _tableName(item) {
    const utils = window.MathPixChemistryUtils;
    return (item && utils?.tableNameFor?.(item.notation)) || null;
  }

  _backPopulateFromPubChem(item, result) {
    const commonName = result.commonNames?.[0];
    if (commonName || result.iupacName) {
      item._resolvedName = commonName || result.iupacName;
    }
    if (result.commonNames) item.commonNames = result.commonNames;
    if (result.iupacName) item.iupacName = result.iupacName;
    if (result.molecularWeight) item.molecularWeight = result.molecularWeight;
    if (result.pubchemUrl) item.pubchemUrl = result.pubchemUrl;
    if (result.pubchemCid) item.pubchemCid = result.pubchemCid;
    if (!item.inchi && result.inchi) item.inchi = result.inchi;
    if (!item.inchiKey && result.inchiKey) item.inchiKey = result.inchiKey;
  }

  /**
   * Phase 7C-6: Restore chemistry rendering state from a chemistry-settings
   * manifest extracted from a resumed ZIP.
   *
   * Applies the global preset and (if applicable) customOptions, then walks
   * the manifest's perImageOverrides, matching each entry by SMILES against
   * `_chemistryData`. First-match-wins on duplicate SMILES (same rule as the
   * export side). Unmatched entries are logged but do not throw. After state
   * is written, re-syncs the currently-visible structure and re-renders its
   * canvas with the restored per-image options.
   *
   * Defensive throughout: the session-restore pipeline must not break if the
   * manifest is partial, corrupt, or references SMILES that no longer exist.
   *
   * @param {Object} manifest - Parsed manifest from readChemistrySettingsFromZip
   */
  /**
   * Phase 7C-7: Dispatch a `chemistry-settings-changed` event on document so
   * the MMD preview (and anything else interested) can re-enhance in response
   * to a genuine rendering-preference change. Safe to call repeatedly.
   *
   * @param {Object} [detail={}] - Event detail payload (e.g. { scope: "global" })
   * @private
   */
  _dispatchChemistrySettingsChanged(detail = {}) {
    try {
      document.dispatchEvent(
        new CustomEvent("chemistry-settings-changed", { detail }),
      );
    } catch (err) {
      logWarn("Failed to dispatch chemistry-settings-changed", {
        error: err.message,
      });
    }
  }

  restoreChemistryFromManifest(manifest) {
    if (!manifest || typeof manifest !== "object") {
      logWarn("restoreChemistryFromManifest: invalid manifest, skipping");
      return;
    }

    const utils = window.MathPixChemistryUtils;
    if (!utils) {
      logWarn("restoreChemistryFromManifest: chemistry utils unavailable");
      return;
    }

    // 1. Restore global preset
    if (
      typeof manifest.globalPreset === "string" &&
      typeof utils.setActivePreset === "function"
    ) {
      try {
        utils.setActivePreset(manifest.globalPreset);
      } catch (err) {
        logWarn("restoreChemistryFromManifest: setActivePreset failed", {
          error: err.message,
        });
      }
    }

    // 2. Restore customOptions when the global preset is "custom"
    if (
      manifest.globalPreset === "custom" &&
      manifest.customOptions &&
      typeof manifest.customOptions === "object" &&
      typeof utils.setCustomOptions === "function"
    ) {
      try {
        utils.setCustomOptions(manifest.customOptions);
      } catch (err) {
        logWarn("restoreChemistryFromManifest: setCustomOptions failed", {
          error: err.message,
        });
      }
    }

    // 3. Select the matching preset radio in the DOM (if rendered)
    if (typeof manifest.globalPreset === "string") {
      const presetRadio = this._root.querySelector(
        `input[name="chemistry-preset"][value="${manifest.globalPreset}"]`
      );
      if (presetRadio) presetRadio.checked = true;
    }

    // 4. Walk perImageOverrides and write back onto matching _chemistryData
    const overrides = Array.isArray(manifest.perImageOverrides)
      ? manifest.perImageOverrides
      : [];
    const data = Array.isArray(this._chemistryData) ? this._chemistryData : [];
    const claimed = new Set();
    let matchedCount = 0;
    let unmatchedCount = 0;

    for (const entry of overrides) {
      if (!entry || typeof entry !== "object") {
        unmatchedCount++;
        continue;
      }
      const targetSmiles = entry.smiles;
      if (typeof targetSmiles !== "string" || !targetSmiles) {
        unmatchedCount++;
        continue;
      }

      // First-match wins — same rule as Phase 7C-5 export
      let matchIndex = -1;
      for (let i = 0; i < data.length; i++) {
        if (claimed.has(i)) continue;
        if (data[i]?.notation === targetSmiles) {
          matchIndex = i;
          break;
        }
      }

      if (matchIndex === -1) {
        unmatchedCount++;
        logDebug("restoreChemistryFromManifest: unmatched SMILES", {
          smiles: targetSmiles,
        });
        continue;
      }

      claimed.add(matchIndex);
      if (entry.options && typeof entry.options === "object") {
        data[matchIndex].renderOptions = { ...entry.options };
      }
      if (typeof entry.preset === "string") {
        data[matchIndex].renderPresetName = entry.preset;
      }
      matchedCount++;
    }

    // 5. Re-sync the currently-visible structure
    const currentIndex = this._currentStructureIndex || 0;
    if (typeof this._syncPerImageStateForIndex === "function") {
      try {
        this._syncPerImageStateForIndex(currentIndex);
      } catch (err) {
        logWarn(
          "restoreChemistryFromManifest: _syncPerImageStateForIndex failed",
          { error: err.message }
        );
      }
    }

    // 6. Re-render the visible canvas with any restored per-image options
    const currentItem = data[currentIndex];
    if (currentItem && currentItem.notation) {
      const canvas = this._el("chemistry-structure-canvas");
      if (canvas && typeof utils.renderStructure === "function") {
        try {
          const perImageOptions =
            currentItem.renderOptions &&
            typeof currentItem.renderOptions === "object"
              ? currentItem.renderOptions
              : undefined;
          utils.renderStructure(currentItem.notation, canvas, {
            onGraphReady: () => {
              if (typeof this._upgradeToStructuralDescription === "function") {
                this._upgradeToStructuralDescription(currentItem, currentIndex);
              }
            },
            perImageOptions,
          });
        } catch (err) {
          logWarn("restoreChemistryFromManifest: re-render failed", {
            error: err.message,
          });
        }
      }
    }

    logInfo("Phase 7C-6: chemistry settings restored", {
      globalPreset: manifest.globalPreset,
      perImageCount: overrides.length,
      matchedCount,
      unmatchedCount,
    });

    // Phase 7C-7: notify listeners (MMD preview) so the live preview rebuilds
    // its chemistry images to match the restored state. Directly fixes the
    // 7C-6 gap where the MMD preview stayed on the pre-restore global preset.
    this._dispatchChemistrySettingsChanged({ scope: "global" });
  }

  /**
   * Display a specific chemistry structure in the panel.
   *
   * @param {number} index - Index into this._chemistryData
   * @private
   */
  _displayChemistryStructure(index) {
    const data = this._chemistryData;
    if (!data || index < 0 || index >= data.length) return;

    // Phase 7A-4: Cancel any pending structural description timeout from the
    // previous structure before switching
    // Phase 17-F170 (KD-170): the structure last shown is also remembered as an object, because the list may
    // have been replaced since, and the index would then name the new list's item and leave the old timer running.
    const indexedItem = this._currentStructureIndex != null
      ? data[this._currentStructureIndex]
      : null;
    for (const prevItem of new Set([this._shownItem, indexedItem])) {
      if (prevItem?._structDescTimerId) {
        clearTimeout(prevItem._structDescTimerId);
        prevItem._structDescTimerId = null;
      }
    }

    const item = data[index];
    this._currentStructureIndex = index;
    this._shownItem = item;

    // Reset PubChem-populated fields from previous structure (5D-2)
    const pubchemRow = this._el("chemistry-row-pubchem");
    if (pubchemRow) pubchemRow.remove();

    const weightRow = this._el("chemistry-row-weight");
    if (weightRow) {
      const weightDisplay = weightRow.querySelector(".chemistry-value");
      if (weightDisplay) weightDisplay.textContent = "—";
    }

    // Hide description area and clear provenance when switching structures (5E-1)
    const descArea = this._el("chemistry-description-area");
    if (descArea) descArea.style.display = "none";
    const copyDescBtn = this._el("chemistry-copy-description-btn");
    if (copyDescBtn) copyDescBtn.style.display = "none";
    const provEl = this._el("chemistry-description-provenance");
    if (provEl) provEl.textContent = "";

    const utils = window.MathPixChemistryUtils;

    // Clear AI description flag for new structure (Phase 7A-3)
    const figure = this._el("chemistry-structure-figure");
    if (figure) delete figure.dataset.aiDescribed;

    // F8: no short description has been put on the figure for this structure yet. Once
    // _showStructuralDescription has, the name-time writes below leave the figure's label alone.
    this._shortLabelShown = false;

    // Phase 7C-4: look up per-image override for this structure
    const perImageOptions =
      item.renderOptions && typeof item.renderOptions === "object" &&
      Object.keys(item.renderOptions).length > 0
        ? item.renderOptions
        : null;

    // Phase 7A-4: Clear structural description BEFORE renderStructure() so that
    // a synchronous SmilesDrawer callback cannot set the description and then
    // have it immediately cleared by later code.
    const structDescEl = this._el("chemistry-structural-desc-text");
    const structDescContainer = this._el("chemistry-structural-description");
    if (structDescEl) structDescEl.textContent = "";
    if (structDescContainer) structDescContainer.style.display = "none";

    // Phase 8C-CT: also clear comprehensive description
    const compDescEl = this._el("chemistry-comprehensive-desc-text");
    const compDescContainer = this._el("chemistry-comprehensive-description");
    if (compDescEl) compDescEl.textContent = "";
    if (compDescContainer) compDescContainer.style.display = "none";

    // 1. Render structure diagram on canvas
    const canvas = this._el("chemistry-structure-canvas");
    if (canvas && utils?.renderStructure) {
      utils.renderStructure(item.notation, canvas, {
        onGraphReady: () => {
          this._upgradeToStructuralDescription(item, index);
        },
        perImageOptions,
      });
    }

    // Phase 7C-2: Show preset selector
    const presetSelector = this._el("chemistry-preset-selector");
    if (presetSelector) presetSelector.style.display = "";

    // Phase 7C-3: Show advanced rendering controls
    const advancedControls = this._el("chemistry-advanced-controls");
    if (advancedControls) advancedControls.style.display = "";

    // Phase 7C-4: Sync per-image checkbox, badge, clear button, and control values
    this._syncPerImageStateForIndex(index);

    // 2. Populate identifiers
    const smilesEl = this._el("chemistry-smiles-display");
    if (smilesEl) smilesEl.textContent = item.notation || "—";

    const inchiEl = this._el("chemistry-inchi-display");
    if (inchiEl) inchiEl.textContent = item.inchi || "—";

    const inchikeyEl = this._el("chemistry-inchikey-display");
    if (inchikeyEl) inchikeyEl.textContent = item.inchiKey || "—";

    // Parse and display molecular formula
    const formulaEl = this._el("chemistry-formula-display");
    if (formulaEl && utils) {
      const parsed = item.inchi ? utils.parseInChIFormula(item.inchi) : null;
      if (parsed?.raw) {
        formulaEl.innerHTML = utils.formatFormulaAsHTML(parsed.raw);
        formulaEl.setAttribute(
          "aria-label",
          "Molecular formula: " +
            utils.formatFormulaForScreenReader(parsed.raw)
        );
      } else {
        formulaEl.textContent = "—";
        formulaEl.setAttribute("aria-label", "");
      }
    }

    // 5D-2 + 6B: Look up compound name from PubChem
    const nameEl = this._el("chemistry-name-display");

    // Phase 7A-5b: Short-circuit when PubChem already resolved (pre-fetch path).
    // Populate all UI elements from the item cache — avoids a redundant session-
    // cache lookup that would re-trigger _upgradeToStructuralDescription and
    // produce a duplicate "Structural description set" log.
    if (nameEl && item._pubchemResolved) {
      nameEl.classList.remove("chemistry-loading", "chemistry-not-found");

      const displayName = item._resolvedName;
      if (displayName) {
        const commonName = item.commonNames?.[0];
        if (commonName && item.iupacName && commonName !== item.iupacName) {
          nameEl.textContent = commonName;
          const iupacSpan = document.createElement("span");
          iupacSpan.className = "chemistry-iupac-secondary";
          iupacSpan.textContent = ` (${item.iupacName})`;
          nameEl.appendChild(iupacSpan);
        } else {
          nameEl.textContent = displayName;
        }

        // Update heading with resolved name
        this._updateChemistryHeading();

        // Molecular weight
        if (item.molecularWeight) {
          const weightDisplay = this._el("chemistry-weight-display");
          if (weightDisplay) {
            weightDisplay.textContent = item.molecularWeight.toFixed(2) + " g/mol";
          }
        }

        // PubChem link
        if (item.pubchemUrl) {
          this._addPubChemLink(item.pubchemUrl, item.pubchemCid);
        }

        // Phase 17-F84: the label, caption and announcement carry the table's name or none, never PubChem's.
        const tableName = this._tableName(item);

        // Update aria-label on figure with compound name
        // (F8: not once the short description is the label)
        if (figure && utils && !this._shortLabelShown) {
          const parsed = item.inchi ? utils.parseInChIFormula(item.inchi) : null;
          const descData = {
            notation: item.notation,
            formula: parsed,
            iupacName: tableName,
          };
          const description = utils.generateBasicAccessibleDescription(descData);
          figure.setAttribute("aria-label", description);
        }

        // Update figcaption with compound name
        const caption = this._el("chemistry-structure-caption");
        if (caption) {
          caption.textContent = tableName ? `2D structural diagram of ${tableName}` : "2D structural diagram";
        }

        // Screen reader announcement (none off the table: a bare "Compound identified." says nothing)
        if (tableName) this._announceChemistry(`Compound identified: ${tableName}`);
      } else {
        // PubChem resolved but no name found
        nameEl.textContent = "Not found in PubChem";
        nameEl.classList.add("chemistry-not-found");
      }

      logInfo("Navigation UI populated from pre-fetch cache", {
        smiles: item.notation,
        name: displayName || "(none)",
      });
    } else if (nameEl && item.inchiKey) {
      // Image mode path: have InChI Key, look up by key
      nameEl.textContent = "Looking up…";
      nameEl.classList.add("chemistry-loading");
      nameEl.classList.remove("chemistry-not-found");
      this._lookupAndPopulateName(item, index);
    } else if (nameEl && !item.inchiKey && item.notation) {
      // PDF mode path (Phase 6B): no InChI Key, look up by SMILES notation
      nameEl.textContent = "Looking up…";
      nameEl.classList.add("chemistry-loading");
      nameEl.classList.remove("chemistry-not-found");
      this._lookupAndPopulateBySmiles(item, index);
    } else if (nameEl) {
      nameEl.textContent = "—";
      nameEl.classList.remove("chemistry-loading", "chemistry-not-found");
      // Phase 7A-4: no PubChem lookup possible — unblock deferred description
      item._pubchemResolved = true;
    }

    // 3. Update figure aria-label with accessible description
    // Phase 7A-5b: use resolved name when available (pre-fetch cache path)
    // F8: skipped when a synchronous graph callback has already put the short description on the figure
    // Phase 17-F84: the table's name or none, never PubChem's (_resolvedName).
    const tableName = this._tableName(item);
    if (figure && utils && !this._shortLabelShown) {
      const parsed = item.inchi ? utils.parseInChIFormula(item.inchi) : null;
      const descData = {
        notation: item.notation,
        formula: parsed,
        iupacName: tableName,
      };
      const description =
        utils.generateBasicAccessibleDescription(descData);
      figure.setAttribute("aria-label", description);
    }

    // 4. Update figcaption
    // Phase 7A-5b: use resolved name when available (pre-fetch cache path); Phase 17-F84: the table's name
    const caption = this._el("chemistry-structure-caption");
    if (caption) {
      if (tableName) {
        caption.textContent = `2D structural diagram of ${tableName}`;
      } else {
        const parsed = item.inchi
          ? utils?.parseInChIFormula(item.inchi)
          : null;
        caption.textContent = parsed?.raw
          ? `2D structural diagram of ${parsed.raw}`
          : "2D structural diagram";
      }
    }

    // 5. Update structure counter
    const counter = this._el("chemistry-structure-counter");
    if (counter) {
      counter.textContent = `Structure ${index + 1} of ${data.length}`;
    }

    // 6. Update navigation button states
    const prevBtn = this._el("chemistry-prev-structure");
    const nextBtn = this._el("chemistry-next-structure");
    if (prevBtn) prevBtn.disabled = index === 0;
    if (nextBtn) nextBtn.disabled = index === data.length - 1;

    // 7. Enable action buttons (they start disabled in HTML)
    const copySmiles = this._el("chemistry-copy-smiles-btn");
    const copyInchi = this._el("chemistry-copy-inchi-btn");
    if (copySmiles) copySmiles.disabled = !item.notation;
    if (copyInchi) copyInchi.disabled = !item.inchi;

    // Lookup and Describe buttons enabled if we have the required data
    const lookupBtn = this._el("chemistry-lookup-btn");
    const describeBtn = this._el("chemistry-describe-btn");
    if (lookupBtn) lookupBtn.disabled = !item.inchiKey;
    if (describeBtn) describeBtn.disabled = !item.notation;

    // Phase 8B: Save image button enabled when SMILES is available
    const saveImageBtn = this._el("chemistry-save-image-btn");
    if (saveImageBtn) saveImageBtn.disabled = !item.notation;
    // Phase 12-1d: Save-as-SVG sibling enabled on the same condition.
    const saveSvgBtn = this._el("chemistry-save-as-svg-btn");
    if (saveSvgBtn) saveSvgBtn.disabled = !item.notation;

    logDebug("Chemistry structure displayed", {
      index,
      notation: item.notation,
    });
  }

  /**
   * Set up chemistry structure navigation (prev/next buttons).
   *
   * @private
   */
  _setupChemistryNavigation() {
    const prevBtn = this._el("chemistry-prev-structure");
    const nextBtn = this._el("chemistry-next-structure");

    if (prevBtn) {
      prevBtn.onclick = () => {
        if (this._currentStructureIndex > 0) {
          this._displayChemistryStructure(
            this._currentStructureIndex - 1
          );
          this._announceNavigatedStructure();
        }
      };
    }

    if (nextBtn) {
      nextBtn.onclick = () => {
        if (
          this._currentStructureIndex <
          this._chemistryData.length - 1
        ) {
          this._displayChemistryStructure(
            this._currentStructureIndex + 1
          );
          this._announceNavigatedStructure();
        }
      };
    }
  }

  /**
   * Phase 7C-2: Set up chemistry rendering preset selector.
   * Reads active preset from localStorage, wires change handler to re-render.
   * @private
   */
  _setupChemistryPresetSelector() {
    const container = this._el("chemistry-preset-selector");
    if (!container) return;

    const utils = window.MathPixChemistryUtils;
    const config = window.MATHPIX_CONFIG?.CHEMISTRY_RENDERING;
    if (!utils || !config) return;

    // Set the radio to match the stored preset
    const activePreset = utils.getActivePreset();
    const activeRadio = container.querySelector(
      `input[name="chemistry-preset"][value="${activePreset}"]`
    );
    if (activeRadio) activeRadio.checked = true;

    // Listen for changes on the radio group. P1 (KD-65): assigned to onchange, not added, so a later
    // entry call (or a later panel object on the same elements) replaces the handler instead of stacking.
    const radios = container.querySelectorAll('input[name="chemistry-preset"]');
    radios.forEach((radio) => {
      radio.onchange = () => {
        if (!radio.checked) return;
        const presetName = radio.value;

        // Phase 7C-5: when the per-image toggle is ticked, the preset pick
        // applies ONLY to the current structure — the global preset is left
        // alone. This is what lets users choose Skeletal for diagram 1 and
        // Textbook for diagram 2.
        const perImageToggle =
          this._el("chem-per-image-toggle");
        const perImageActive = !!(perImageToggle && perImageToggle.checked);
        const index = this._currentStructureIndex;
        const item = this._chemistryData?.[index];

        if (perImageActive && item) {
          let resolvedOptions;
          if (presetName === "custom") {
            // Custom keeps whatever the user currently has on-screen
            resolvedOptions = this._collectAdvancedControlValues();
          } else {
            const presetOpts = config.PRESETS[presetName];
            resolvedOptions = presetOpts ? { ...presetOpts } : {};
            // Phase 7C-5 fix: presets that don't explicitly set colourScheme
            // (skeletal, textbook) must default to "element" so they don't
            // inherit the global preset's palette via the merge chain —
            // otherwise picking Textbook over a monochrome global leaks
            // monochrome colours into the render.
            if (!resolvedOptions.colourScheme) {
              resolvedOptions.colourScheme = "element";
            }
          }

          item.renderOptions = resolvedOptions;
          item.renderPresetName = presetName;

          this._populateAdvancedControlsFromOptions(resolvedOptions);
          this._updatePerImageBadge(index);

          const canvas = this._el(
            "chemistry-structure-canvas"
          );
          if (canvas && item.notation) {
            utils.renderStructure(item.notation, canvas, {
              onGraphReady: () => {
                this._upgradeToStructuralDescription(item, index);
              },
              perImageOptions: resolvedOptions,
            });
          }

          const perImageLabel =
            presetName === "custom"
              ? "Custom"
              : config.PRESETS[presetName]?.label || presetName;
          this.announceToScreenReader(
            "Per-image rendering style set to " +
              perImageLabel +
              " for this structure"
          );

          // Phase 7C-7: notify MMD preview to re-enhance this SMILES
          this._dispatchChemistrySettingsChanged({
            scope: "perImage",
            index,
            smiles: item.notation,
          });
          return;
        }

        // Global preset branch (unchanged 7C-3 behaviour)
        const saved = utils.setActivePreset(presetName);
        if (!saved) return;

        // Phase 7C-3: when a named preset is chosen, sync the advanced
        // controls back to that preset's values (not for "custom", which
        // is driven by the advanced controls themselves)
        if (presetName !== "custom") {
          this._populateAdvancedControlsFromPreset(presetName);
        }

        // Re-render current structure with new preset
        const canvas = this._el("chemistry-structure-canvas");
        if (canvas && item?.notation) {
          utils.renderStructure(item.notation, canvas, {
            onGraphReady: () => {
              this._upgradeToStructuralDescription(
                item,
                this._currentStructureIndex
              );
            },
            perImageOptions: item.renderOptions || null,
          });
        }

        // Announce to screen readers
        const presetLabel =
          presetName === "custom"
            ? "Custom"
            : config.PRESETS[presetName]?.label || presetName;
        this.announceToScreenReader(
          "Rendering style changed to " + presetLabel
        );

        // Phase 7C-7: notify MMD preview to re-enhance non-overridden structures
        this._dispatchChemistrySettingsChanged({ scope: "global" });
      };
    });
  }

  /**
   * Phase 7C-5: Collect current advanced control values into a flat options
   * object. Shared by preset + custom apply paths.
   * @private
   */
  _collectAdvancedControlValues() {
    const el = (id) => this._el(id);
    const safeFloat = (node, fallback) => {
      const v = node ? parseFloat(node.value) : NaN;
      return Number.isFinite(v) ? v : fallback;
    };
    // Phase 12-1d: orientation toggle defaults to true (CoordGen on) when
    // the checkbox is missing — matches the four shipped presets' default-on
    // behaviour, so the value persists correctly even if the form has not
    // been opened yet.
    const orientationCheckbox = el("chem-coordgen-orientation");
    const useCoordGen = orientationCheckbox
      ? !!orientationCheckbox.checked
      : true;
    return {
      bondThickness: safeFloat(el("chem-bond-thickness"), 2),
      fontSizeLarge: safeFloat(el("chem-font-size-large"), 18),
      fontSizeSmall: safeFloat(el("chem-font-size-small"), 13),
      explicitHydrogens: !!el("chem-explicit-hydrogens")?.checked,
      colourScheme: el("chem-colour-scheme")?.value || "element",
      useCoordGen,
    };
  }

  /**
   * Phase 7C-3: Set up advanced rendering controls (sliders, checkboxes, select).
   *
   * On any control change:
   *  - selects the "Custom" radio in the preset selector
   *  - collects all control values into an options object
   *  - persists the custom options and re-renders
   *  - announces "Custom rendering style applied" to screen readers
   *
   * Range sliders are debounced (150ms) to avoid overwhelming SmilesDrawer
   * while the user drags.
   *
   * @private
   */
  _setupChemistryAdvancedControls() {
    const container = this._el("chemistry-advanced-controls");
    if (!container) return;

    const utils = window.MathPixChemistryUtils;
    const config = window.MATHPIX_CONFIG?.CHEMISTRY_RENDERING;
    if (!utils || !config) return;

    // P1 (KD-65): the handlers below are ASSIGNED (oninput, onchange, onclick), so running this again
    // replaces them and the most recently made panel object is the one that acts. The guard used to
    // return early, which kept the FIRST panel's handlers for good. It now only decides whether the
    // one-off hydration below runs again.
    const alreadyWired = container.dataset.wired === "true";
    container.dataset.wired = "true";

    const ids = {
      bondThickness: "chem-bond-thickness",
      fontSizeLarge: "chem-font-size-large",
      fontSizeSmall: "chem-font-size-small",
      explicitHydrogens: "chem-explicit-hydrogens",
      colourScheme: "chem-colour-scheme",
      // Phase 12-1d: CoordGen layout opt-out.
      coordgenOrientation: "chem-coordgen-orientation",
    };

    // Populate from current active preset
    this._populateAdvancedControlsFromPreset(utils.getActivePreset());

    // Phase 12-1d: hydrate the orientation checkbox from persisted custom
    // options (default-on if missing).
    const orientationCheckbox = this._el(ids.coordgenOrientation);
    if (!alreadyWired && orientationCheckbox && utils.getCustomOptions) {
      const stored = utils.getCustomOptions();
      orientationCheckbox.checked = stored.useCoordGen !== false;
    }

    // Debounce timer shared by range sliders
    let debounceTimer = null;

    const collectOptions = () => {
      const el = (id) => this._el(id);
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

    const applyCustom = () => {
      const options = collectOptions();

      // Phase 7C-4: when the per-image toggle is checked, writes go to the
      // current structure's renderOptions instead of the global custom preset.
      const perImageToggle = this._el("chem-per-image-toggle");
      const perImageActive = !!(perImageToggle && perImageToggle.checked);
      const index = this._currentStructureIndex;
      const item = this._chemistryData?.[index];

      if (perImageActive && item) {
        item.renderOptions = options;
        // Phase 7C-5: hand-tweaking implies custom for this structure
        item.renderPresetName = "custom";

        // Snap the per-image preset radio to Custom so the UI is honest
        const customRadio = this._root.querySelector(
          'input[name="chemistry-preset"][value="custom"]'
        );
        if (customRadio) customRadio.checked = true;

        this._updatePerImageBadge(index);

        // Re-render with per-image overrides
        const canvas = this._el("chemistry-structure-canvas");
        if (canvas && item.notation) {
          utils.renderStructure(item.notation, canvas, {
            onGraphReady: () => {
              this._upgradeToStructuralDescription(item, index);
            },
            perImageOptions: options,
          });
        }

        this.announceToScreenReader(
          "Per-image rendering updated for this structure"
        );

        // Phase 7C-7: notify MMD preview to re-enhance this SMILES
        this._dispatchChemistrySettingsChanged({
          scope: "perImage",
          index,
          smiles: item.notation,
        });
        return;
      }

      // Global-custom branch (7C-3 behaviour, unchanged)
      utils.setActivePreset("custom");
      utils.setCustomOptions(options);

      // Select the Custom radio button
      const customRadio = this._root.querySelector(
        'input[name="chemistry-preset"][value="custom"]'
      );
      if (customRadio) customRadio.checked = true;

      // Re-render current structure
      const canvas = this._el("chemistry-structure-canvas");
      if (canvas && item?.notation) {
        utils.renderStructure(item.notation, canvas, {
          onGraphReady: () => {
            this._upgradeToStructuralDescription(
              item,
              this._currentStructureIndex
            );
          },
          perImageOptions: null,
        });
      }

      this.announceToScreenReader("Custom rendering style applied");

      // Phase 7C-7: notify MMD preview — global custom options changed
      this._dispatchChemistrySettingsChanged({ scope: "global" });
    };

    const debouncedApply = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        applyCustom();
      }, 150);
    };

    // Wire range sliders — update <output> immediately, debounce re-render
    const rangeIds = [
      ids.bondThickness,
      ids.fontSizeLarge,
      ids.fontSizeSmall,
    ];
    rangeIds.forEach((id) => {
      const input = this._el(id);
      if (!input) return;
      const output = this._el(id + "-value");
      input.oninput = () => {
        if (output) output.textContent = input.value;
        debouncedApply();
      };
    });

    // Wire checkboxes and select — immediate re-render
    [
      ids.explicitHydrogens,
      ids.colourScheme,
      // Phase 12-1d: orientation toggle joins the same change-listener flow.
      // applyCustom() collects all advanced controls (including useCoordGen)
      // and persists them via setCustomOptions(), then re-renders.
      ids.coordgenOrientation,
    ].forEach((id) => {
      const el = this._el(id);
      if (!el) return;
      el.onchange = () => applyCustom();
    });

    // Reset-to-preset button
    const resetBtn = this._el("chem-reset-to-preset");
    if (resetBtn) {
      resetBtn.onclick = () => {
        // Find currently selected named preset (ignore custom)
        let targetPreset = utils.getActivePreset();
        if (targetPreset === "custom") {
          // Fall back to the last non-custom radio that exists, else default
          targetPreset = config.DEFAULT_PRESET;
        }

        // Set the named preset radio, persist, and sync controls
        utils.setActivePreset(targetPreset);
        const radio = this._root.querySelector(
          `input[name="chemistry-preset"][value="${targetPreset}"]`
        );
        if (radio) radio.checked = true;
        this._populateAdvancedControlsFromPreset(targetPreset);

        // Re-render
        const canvas = this._el("chemistry-structure-canvas");
        const item = this._chemistryData?.[this._currentStructureIndex];
        if (canvas && item?.notation) {
          utils.renderStructure(item.notation, canvas, {
            onGraphReady: () => {
              this._upgradeToStructuralDescription(
                item,
                this._currentStructureIndex
              );
            },
            perImageOptions: item.renderOptions || null,
          });
        }

        const presetLabel =
          config.PRESETS[targetPreset]?.label || targetPreset;
        this.announceToScreenReader(
          "Advanced controls reset to " + presetLabel + " preset"
        );
      };
    }

    // Phase 7C-4: per-image toggle
    const perImageToggle = this._el("chem-per-image-toggle");
    if (perImageToggle) {
      perImageToggle.onchange = () => {
        const index = this._currentStructureIndex;
        const item = this._chemistryData?.[index];
        if (!item) return;

        if (perImageToggle.checked) {
          // Phase 7C-5: capture current control values AND the currently
          // selected preset radio. This lets the user then switch presets
          // per-structure (Skeletal for one, Textbook for another).
          item.renderOptions = collectOptions();
          const checkedRadio = this._root.querySelector(
            'input[name="chemistry-preset"]:checked'
          );
          item.renderPresetName =
            checkedRadio?.value || utils.getActivePreset() || "skeletal";
          this._updatePerImageBadge(index);
          this.announceToScreenReader(
            "Per-image settings enabled for this structure"
          );
        } else {
          // Remove per-image override and revert to global preset
          delete item.renderOptions;
          delete item.renderPresetName;
          this._updatePerImageBadge(index);

          // Re-sync the preset radio group to the global active preset
          const globalPreset = utils.getActivePreset();
          const globalRadio = this._root.querySelector(
            `input[name="chemistry-preset"][value="${globalPreset}"]`
          );
          if (globalRadio) globalRadio.checked = true;
          this._populateAdvancedControlsFromPreset(globalPreset);

          this.announceToScreenReader(
            "Per-image settings disabled, using global preset"
          );
        }

        // Re-render with the current (possibly null) per-image override
        const canvas = this._el("chemistry-structure-canvas");
        if (canvas && item.notation) {
          utils.renderStructure(item.notation, canvas, {
            onGraphReady: () => {
              this._upgradeToStructuralDescription(item, index);
            },
            perImageOptions: item.renderOptions || null,
          });
        }

        // Phase 7C-7: notify MMD preview — toggling flips this SMILES
        // between its override and the global preset.
        this._dispatchChemistrySettingsChanged({
          scope: "perImage",
          index,
          smiles: item.notation,
        });
      };
    }

    // Phase 7C-4: Clear per-image settings button
    const clearPerImageBtn = this._el("chem-clear-per-image");
    if (clearPerImageBtn) {
      clearPerImageBtn.onclick = () => {
        const index = this._currentStructureIndex;
        const item = this._chemistryData?.[index];
        if (!item) return;

        delete item.renderOptions;
        delete item.renderPresetName;

        // Untick the checkbox
        const toggle = this._el("chem-per-image-toggle");
        if (toggle) toggle.checked = false;

        // Hide badge, disable clear button
        this._updatePerImageBadge(index);

        // Re-sync preset radio group + controls to the global preset
        const globalPreset = utils.getActivePreset();
        const globalRadio = this._root.querySelector(
          `input[name="chemistry-preset"][value="${globalPreset}"]`
        );
        if (globalRadio) globalRadio.checked = true;
        this._populateAdvancedControlsFromPreset(globalPreset);

        // Re-render
        const canvas = this._el("chemistry-structure-canvas");
        if (canvas && item.notation) {
          utils.renderStructure(item.notation, canvas, {
            onGraphReady: () => {
              this._upgradeToStructuralDescription(item, index);
            },
            perImageOptions: null,
          });
        }

        this.announceToScreenReader("Per-image settings cleared");

        // Phase 7C-7: notify MMD preview — structure falls back to global preset
        this._dispatchChemistrySettingsChanged({
          scope: "perImage",
          index,
          smiles: item.notation,
        });
      };
    }
  }

  /**
   * Phase 7C-4: Update the per-image badge and clear button state for the
   * given structure index.
   * @private
   */
  _updatePerImageBadge(index) {
    const item = this._chemistryData?.[index];
    const hasPerImage =
      item?.renderOptions &&
      typeof item.renderOptions === "object" &&
      Object.keys(item.renderOptions).length > 0;

    const badge = this._el("chemistry-per-image-badge");
    if (badge) badge.hidden = !hasPerImage;

    const clearBtn = this._el("chem-clear-per-image");
    if (clearBtn) clearBtn.disabled = !hasPerImage;
  }

  /**
   * Phase 7C-4: Sync the per-image checkbox, badge, clear button, and
   * advanced-control values to the state stored for the given structure
   * index. Called on navigation so each structure reflects its own state.
   * @private
   */
  _syncPerImageStateForIndex(index) {
    const item = this._chemistryData?.[index];
    if (!item) return;

    const utils = window.MathPixChemistryUtils;
    const hasPerImage =
      item.renderOptions &&
      typeof item.renderOptions === "object" &&
      Object.keys(item.renderOptions).length > 0;

    const toggle = this._el("chem-per-image-toggle");
    if (toggle) toggle.checked = !!hasPerImage;

    // Phase 7C-5: select the appropriate preset radio — per-structure when
    // a per-image override is active, otherwise the global preset.
    const targetPreset = hasPerImage
      ? item.renderPresetName || "custom"
      : utils?.getActivePreset?.() || "skeletal";
    const targetRadio = this._root.querySelector(
      `input[name="chemistry-preset"][value="${targetPreset}"]`
    );
    if (targetRadio) targetRadio.checked = true;

    if (hasPerImage) {
      this._populateAdvancedControlsFromOptions(item.renderOptions);
    } else if (utils?.getActivePreset) {
      this._populateAdvancedControlsFromPreset(utils.getActivePreset());
    }

    this._updatePerImageBadge(index);
  }

  /**
   * Phase 7C-4: Populate advanced controls from a plain options object.
   * Like _populateAdvancedControlsFromPreset() but takes values directly,
   * used to restore per-image override state on navigation.
   *
   * Phase 12-4c (C3.5): translates the RDKit-shape preset base via
   * MathPixChemistryUtils.presetToUIShape() before merging the
   * SmilesDrawer-shape per-image override on top, so reads against
   * SmilesDrawer-shape names work uniformly across both code paths.
   * @private
   */
  _populateAdvancedControlsFromOptions(optionsObj) {
    const config = window.MATHPIX_CONFIG?.CHEMISTRY_RENDERING;
    if (!config) return;
    const utils = window.MathPixChemistryUtils;
    const baseRdkit = config.PRESETS[config.DEFAULT_PRESET] || {};
    const baseUI = utils?.presetToUIShape
      ? utils.presetToUIShape(baseRdkit)
      : {};
    const values = { ...baseUI, ...(optionsObj || {}) };

    const setRange = (id, value) => {
      const input = this._el(id);
      if (!input || value == null) return;
      input.value = value;
      const output = this._el(id + "-value");
      if (output) output.textContent = String(value);
    };
    const setCheckbox = (id, value) => {
      const el = this._el(id);
      if (el) el.checked = !!value;
    };
    const setSelect = (id, value) => {
      const el = this._el(id);
      if (el && value) el.value = value;
    };

    setRange("chem-bond-thickness", values.bondThickness);
    setRange("chem-font-size-large", values.fontSizeLarge);
    setRange("chem-font-size-small", values.fontSizeSmall);
    setCheckbox("chem-explicit-hydrogens", values.explicitHydrogens);
    setSelect("chem-colour-scheme", values.colourScheme || "element");
    // Phase 12-1d: orientation defaults to CoordGen (checked) for any
    // values object that doesn't explicitly opt out.
    setCheckbox("chem-coordgen-orientation", values.useCoordGen !== false);
  }

  /**
   * Phase 7C-3: Populate advanced controls to reflect a named preset's values.
   * When presetName is "custom", merges stored custom options on top of the
   * skeletal defaults so controls show the user's last custom values.
   *
   * Phase 12-4c (C3.5): both branches translate the RDKit-shape preset
   * source to SmilesDrawer-shape via MathPixChemistryUtils.presetToUIShape()
   * before any read. Resolves the C3 α latent regression on the custom-preset
   * path (where the C3 α one-line `values.bondLineWidth` read returned the
   * skeletal base default instead of the user's saved bondThickness — the
   * mixed-shape `values` object held both keys side-by-side after the spread).
   * Reads now use SmilesDrawer-shape names uniformly, matching collectOptions
   * output and the customOptions / manifest / per-image-override contract.
   *
   * @param {string} presetName - Preset name from config.PRESETS or "custom"
   * @private
   */
  _populateAdvancedControlsFromPreset(presetName) {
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
      const input = this._el(id);
      if (!input || value == null) return;
      input.value = value;
      const output = this._el(id + "-value");
      if (output) output.textContent = String(value);
    };
    const setCheckbox = (id, value) => {
      const el = this._el(id);
      if (el) el.checked = !!value;
    };
    const setSelect = (id, value) => {
      const el = this._el(id);
      if (el && value) el.value = value;
    };

    setRange("chem-bond-thickness", values.bondThickness);
    setRange("chem-font-size-large", values.fontSizeLarge);
    setRange("chem-font-size-small", values.fontSizeSmall);
    setCheckbox("chem-explicit-hydrogens", values.explicitHydrogens);
    setSelect("chem-colour-scheme", values.colourScheme || "element");
    // Phase 12-1d: orientation default-on for shipped presets and for any
    // missing value in stored custom options.
    setCheckbox("chem-coordgen-orientation", values.useCoordGen !== false);
  }

  /**
   * Set up chemistry action button event handlers (copy, lookup, describe).
   *
   * @private
   */
  _setupChemistryActions() {
    const self = this;

    // Copy SMILES
    const copySmiles = this._el("chemistry-copy-smiles-btn");
    if (copySmiles) {
      copySmiles.onclick = async () => {
        const item =
          self._chemistryData?.[self._currentStructureIndex];
        if (!item?.notation) return;
        try {
          await navigator.clipboard.writeText(item.notation);
          self._announceChemistry(
            "SMILES notation copied to clipboard"
          );
        } catch (err) {
          logWarn("Clipboard write failed", { error: err.message });
          self._announceChemistry(
            "Failed to copy — please select and copy manually"
          );
        }
      };
    }

    // Copy InChI
    const copyInchi = this._el("chemistry-copy-inchi-btn");
    if (copyInchi) {
      copyInchi.onclick = async () => {
        const item =
          self._chemistryData?.[self._currentStructureIndex];
        if (!item?.inchi) return;
        try {
          await navigator.clipboard.writeText(item.inchi);
          self._announceChemistry(
            "InChI identifier copied to clipboard"
          );
        } catch (err) {
          logWarn("Clipboard write failed", { error: err.message });
          self._announceChemistry(
            "Failed to copy — please select and copy manually"
          );
        }
      };
    }

    // Copy Description (Phase 6D)
    const copyDesc = this._el("chemistry-copy-description-btn");
    if (copyDesc) {
      copyDesc.onclick = async () => {
        const descText = this._el("chemistry-description-text");
        if (!descText?.textContent) return;
        try {
          await navigator.clipboard.writeText(descText.textContent);
          // Brief "Copied!" feedback: visible only, the announcement is below
          showChemistryCopied(copyDesc);
          self._announceChemistry("Description copied to clipboard");
        } catch (err) {
          logWarn("Clipboard write failed", { error: err.message });
          self._announceChemistry(
            "Failed to copy — please select and copy manually"
          );
        }
      };
    }

    // Look Up Compound (wired to PubChem in 5D-2)
    const lookupBtn = this._el("chemistry-lookup-btn");
    if (lookupBtn) {
      lookupBtn.onclick = () => {
        const item =
          self._chemistryData?.[self._currentStructureIndex];
        if (!item?.inchiKey) return;

        // Phase 5D-2 will replace this with PubChem panel integration
        // For now, open PubChem search in new tab
        const url = `https://pubchem.ncbi.nlm.nih.gov/#query=${encodeURIComponent(item.inchiKey)}`;
        window.open(url, "_blank", "noopener,noreferrer");
        self._announceChemistry(
          "Opening PubChem search in new tab"
        );
      };
    }

    // Describe Structure (5E-1: AI description via OpenRouter Embed)
    const describeBtn = this._el("chemistry-describe-btn");
    if (describeBtn) {
      describeBtn.onclick = async () => {
        const item =
          self._chemistryData?.[self._currentStructureIndex];
        if (!item?.notation) return;

        const utils = window.MathPixChemistryUtils;
        const service = utils?.getDescriptionService?.();
        if (!service) {
          self._announceChemistry("Description service not available");
          return;
        }

        // Show loading state (Phase 6E — E5: sync aria-label with visual state)
        describeBtn.disabled = true;
        // SC 2.5.3: no aria-label here. The innerHTML below already swaps the
        // VISIBLE text to "Generating…", so an aria-label saying anything else
        // would name the button something the user cannot see — in this state and
        // in the restored state below. Letting the content name the button keeps
        // the two in step automatically; aria-busy carries the "please wait".
        describeBtn.setAttribute("aria-busy", "true");
        const iconHtml = typeof window.getIcon === "function"
          ? window.getIcon("hourglass")
          : '<span aria-hidden="true" data-icon="hourglass"></span>';
        describeBtn.innerHTML = iconHtml + " Generating…";
        self._announceChemistry("Generating accessible description…");

        // Build context. Phase 17-F84 (KD-84): the IUPAC slot carries PubChem's systematic IUPAC name (a computed
        // name, not a first synonym; it used to carry the Name row's common name), and the Common names line carries
        // the table's name or nothing.
        const iupacName = item.iupacName || null;
        const tableName = self._tableName(item);

        const parsed = item.inchi
          ? utils.parseInChIFormula(item.inchi)
          : null;

        const chemData = {
          notation: item.notation,
          formula: parsed?.raw || null,
          iupacName: iupacName,
          commonNames: tableName ? [tableName] : [],
        };

        try {
          const startTime = performance.now();
          const description = await service.describe(chemData);
          const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);

          // Show description in the panel
          const descArea = this._el(
            "chemistry-description-area"
          );
          const descText = this._el(
            "chemistry-description-text"
          );
          if (descArea && descText) {
            descText.textContent = description;
            descArea.style.display = "";
          }

          // Phase 6D: Show Copy Description button
          const copyDescBtn = this._el("chemistry-copy-description-btn");
          if (copyDescBtn) copyDescBtn.style.display = "";

          // Populate provenance line
          const provEl = this._el(
            "chemistry-description-provenance"
          );
          if (provEl) {
            const modelName =
              service._embed?.model || "anthropic/claude-haiku-5.5";
            const shortModel = modelName.split("/").pop();
            const now = new Date();
            const dateStr = now.toLocaleDateString("en-GB", {
              day: "numeric",
              month: "short",
              year: "numeric",
            });
            const timeStr = now.toLocaleTimeString("en-GB", {
              hour: "2-digit",
              minute: "2-digit",
            });
            provEl.textContent =
              `Generated by ${shortModel} in ${elapsed}s on ${dateStr} at ${timeStr}`;
          }

          // Update figure aria-label to include the AI description
          const figure = this._el(
            "chemistry-structure-figure"
          );
          if (figure) {
            const currentLabel =
              figure.getAttribute("aria-label") || "";
            figure.setAttribute(
              "aria-label",
              currentLabel + ". " + description
            );
            figure.dataset.aiDescribed = "true";
          }

          // Phase 6E (E3): Hide figcaption from a11y tree to prevent
          // double-announce — aria-label on the figure is the canonical name
          const caption = this._el(
            "chemistry-structure-caption"
          );
          if (caption) {
            caption.setAttribute("aria-hidden", "true");
          }

          self._announceChemistry(
            "Description generated: " + description.substring(0, 120)
          );

          logInfo("Chemistry description displayed", {
            notation: item.notation,
            descriptionLength: description.length,
            generationTime: elapsed + "s",
          });
        } catch (error) {
          logWarn("Chemistry description failed", {
            error: error.message,
          });
          self._announceChemistry("Failed to generate description");
        } finally {
          // Restore button (Phase 6E — E5: restore aria-label)
          describeBtn.disabled = false;
          describeBtn.removeAttribute("aria-busy");
          const sparkleHtml = typeof window.getIcon === "function"
            ? window.getIcon("aiSparkle")
            : '<span aria-hidden="true" data-icon="aiSparkle"></span>';
          describeBtn.innerHTML = sparkleHtml + " Describe Structure";
        }
      };
    }

    // Phase 8B: Save structure image
    const saveImageBtn = this._el("chemistry-save-image-btn");
    if (saveImageBtn) {
      saveImageBtn.onclick = async () => {
        const item = self._chemistryData?.[self._currentStructureIndex];
        if (!item?.notation) return;

        const utils = window.MathPixChemistryUtils;
        if (!utils?.renderStructureToBlob) return;

        // KD-66: never disable the pressed button (focus would fall to the body).
        // aria-busy is the re-entry flag, shared by every panel object on these elements.
        if (saveImageBtn.getAttribute("aria-busy") === "true") return;
        saveImageBtn.setAttribute("aria-busy", "true");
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
            logWarn("Phase 8B: first render returned null — retrying", {
              notation: item.notation,
            });
            await new Promise((resolve) => setTimeout(resolve, 50));
            blob = await utils.renderStructureToBlob(item.notation, renderOpts);
          }

          if (!blob) {
            // The toast already announces through the shared announcer, so it is
            // the only voice when available; the chemistry live region is the
            // fallback for when the notification module is absent.
            if (typeof window.notifyError === "function") {
              window.notifyError(
                "Failed to generate structure image. Please try again."
              );
            } else {
              self._announceChemistry(
                "Failed to generate structure image. Please try again."
              );
            }
            return;
          }

          const name = item._resolvedName || item.commonNames?.[0] || item.iupacName;
          const filename = name
            ? name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-+$/, "") + ".png"
            : "structure-" + (self._currentStructureIndex + 1) + ".png";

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

          // Toast first, chemistry live region as the fallback — see above.
          if (typeof window.notifySuccess === "function") {
            window.notifySuccess("Structure image saved as " + filename);
          } else {
            self._announceChemistry("Structure image saved as " + filename);
          }
        } catch (err) {
          logWarn("Phase 8B: Save image failed", { error: err.message });
          if (typeof window.notifyError === "function") {
            window.notifyError(
              "Failed to save structure image. Please try again."
            );
          } else {
            self._announceChemistry(
              "Failed to save structure image. Please try again."
            );
          }
        } finally {
          saveImageBtn.removeAttribute("aria-busy");
          saveImageBtn.innerHTML = originalHTML;
        }
      };
    }

    // Phase 12-1d: Save as SVG — vector sibling to Save as PNG. Reads the
    // cached SVG markup for the visible canvas (populated on every
    // renderStructure call) and serves it as a download. No re-render
    // needed; if the cache is empty, the structure has not been rendered
    // and the click is a no-op with a warning toast.
    const saveAsSvgBtn = this._el("chemistry-save-as-svg-btn");
    if (saveAsSvgBtn) {
      saveAsSvgBtn.onclick = () => {
        const item = self._chemistryData?.[self._currentStructureIndex];
        if (!item?.notation) return;

        const utils = window.MathPixChemistryUtils;
        const svgString = utils?.getLastRenderedSvgString?.(
          self._idPrefix + "chemistry-structure-canvas"
        );
        if (!svgString) {
          if (typeof window.notifyWarning === "function") {
            window.notifyWarning(
              "No SVG to download yet — render the structure first"
            );
          }
          return;
        }

        const name =
          item._resolvedName || item.commonNames?.[0] || item.iupacName;
        const filename = name
          ? name
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/-+$/, "") + ".svg"
          : "structure-" + (self._currentStructureIndex + 1) + ".svg";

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
        // Match the PNG handler — revoke after a delay so the browser has
        // time to read the blob asynchronously after a.click().
        setTimeout(() => URL.revokeObjectURL(url), 1000);

        // Toast first, chemistry live region as the fallback — see above.
        if (typeof window.notifySuccess === "function") {
          window.notifySuccess("Structure SVG saved as " + filename);
        } else {
          self._announceChemistry("Structure SVG saved as " + filename);
        }
      };
    }
  }

  /**
   * Phase 6D: Update the chemistry heading to include resolved compound names.
   * Collects all known names from _chemistryData and updates the heading text.
   * Called after each successful PubChem lookup resolves a name.
   *
   * @private
   */
  _updateChemistryHeading() {
    const heading = this._el("smiles-output-heading");
    if (!heading || !this._chemistryData?.length) return;

    // Collect names from _chemistryData. Phase 17-F84: the table's name or none, never PubChem's, and only for a
    // structure PubChem has answered for, so the heading still changes when it did before.
    const names = this._chemistryData
      .map(item => (item._resolvedName ? this._tableName(item) : null))
      .filter(Boolean);

    if (names.length > 0) {
      heading.textContent = "Chemistry Detected: " + names.join(", ");
    } else {
      const count = this._chemistryData.length;
      heading.textContent = `Chemistry Detected: ${count} structure${count !== 1 ? "s" : ""}`;
    }
  }

  /**
   * Look up compound on PubChem and populate name + metadata in the panel.
   * Called asynchronously — updates the panel when the response arrives.
   *
   * @param {Object} item - Chemistry data object (notation, inchi, inchiKey)
   * @param {number} expectedIndex - Structure index at time of call (guards against navigation race)
   * @private
   */
  async _lookupAndPopulateName(item, expectedIndex) {
    const utils = window.MathPixChemistryUtils;
    if (!utils?.lookupPubChem) {
      logWarn("lookupPubChem not available on MathPixChemistryUtils");
      item._pubchemResolved = true; // Phase 7A-4: unblock deferred description
      return;
    }

    try {
      const result = await utils.lookupPubChem(item.inchiKey);

      // Phase 7A-4: mark PubChem as resolved regardless of result
      item._pubchemResolved = true;

      // Guard: user may have navigated to a different structure while we waited
      if (!this._isShownItem(item, expectedIndex)) {
        logDebug("PubChem result arrived but structure index changed", {
          expected: expectedIndex,
          current: this._currentStructureIndex,
        });
        return;
      }

      if (result.found) {
        this._backPopulateFromPubChem(item, result);
      }

      const nameEl = this._el("chemistry-name-display");
      if (!nameEl) return;

      nameEl.classList.remove("chemistry-loading");

      if (result.found && result.iupacName) {
        // Build name display with common name if available
        const commonName = result.commonNames?.[0];
        if (commonName) {
          nameEl.textContent = commonName;

          // Add IUPAC name as secondary text
          const iupacSpan = document.createElement("span");
          iupacSpan.className = "chemistry-iupac-secondary";
          iupacSpan.textContent = ` (${result.iupacName})`;
          nameEl.appendChild(iupacSpan);
        } else {
          nameEl.textContent = result.iupacName;
        }

        // Phase 6D: Update heading
        this._updateChemistryHeading();

        // Phase 7A-3: Re-generate structural description with compound name
        this._upgradeToStructuralDescription(item, expectedIndex);

        // Add molecular weight if available
        if (result.molecularWeight) {
          const weightDisplay = this._el("chemistry-weight-display");
          if (weightDisplay) {
            weightDisplay.textContent = result.molecularWeight.toFixed(2) + " g/mol";
          }
        }

        // Add PubChem link
        if (result.pubchemUrl) {
          this._addPubChemLink(result.pubchemUrl, result.pubchemCid);
        }

        // Phase 17-F84: the label, caption and announcement carry the table's name or none, never PubChem's.
        const tableName = this._tableName(item);

        // Update aria-label on figure with the human-readable name
        // (F8: not once the short description is the label)
        const figure = this._el("chemistry-structure-figure");
        if (figure && utils && !this._shortLabelShown) {
          const parsed = item.inchi ? utils.parseInChIFormula(item.inchi) : null;
          const descData = {
            notation: item.notation,
            formula: parsed,
            iupacName: tableName,
          };
          const description = utils.generateBasicAccessibleDescription(descData);
          figure.setAttribute("aria-label", description);
        }

        // Update figcaption with human-readable name
        const caption = this._el("chemistry-structure-caption");
        if (caption) {
          caption.textContent = tableName ? `2D structural diagram of ${tableName}` : "2D structural diagram";
        }

        // Announce to screen readers (none off the table)
        if (tableName) this._announceChemistry(`Compound identified: ${tableName}`);

        logInfo("PubChem lookup populated", {
          inchiKey: item.inchiKey,
          iupacName: result.iupacName,
          commonName,
          cid: result.pubchemCid,
        });
      } else {
        nameEl.textContent = "Not found in PubChem";
        nameEl.classList.add("chemistry-not-found");
        logDebug("Compound not found in PubChem", { inchiKey: item.inchiKey });
        // Phase 7A-4: PubChem resolved with no name — show deferred description
        this._upgradeToStructuralDescription(item, expectedIndex);
      }
    } catch (error) {
      logWarn("PubChem lookup failed", { error: error.message });
      item._pubchemResolved = true; // Phase 7A-4: unblock deferred description

      const nameEl = this._el("chemistry-name-display");
      if (nameEl) {
        nameEl.classList.remove("chemistry-loading");
        nameEl.textContent = "—";
      }
      // Phase 7A-4: PubChem failed — show deferred description (nameless)
      this._upgradeToStructuralDescription(item, expectedIndex);
    }
  }

  /**
   * Phase 6B: Look up compound on PubChem by SMILES notation and back-populate
   * chemistry data with the returned InChI, InChI Key, and compound metadata.
   *
   * This is the PDF-mode equivalent of _lookupAndPopulateName(). After a successful
   * lookup, the chemistry data object is enriched so that navigating back to this
   * structure shows all data immediately without re-fetching.
   *
   * @param {Object} item - Chemistry data object (notation present, inchi/inchiKey null)
   * @param {number} expectedIndex - Structure index at time of call (guards against navigation race)
   * @private
   */
  async _lookupAndPopulateBySmiles(item, expectedIndex) {
    const utils = window.MathPixChemistryUtils;
    if (!utils?.lookupPubChemBySmiles) {
      logWarn("lookupPubChemBySmiles not available on MathPixChemistryUtils");
      item._pubchemResolved = true; // Phase 7A-4: unblock deferred description
      return;
    }

    try {
      const result = await utils.lookupPubChemBySmiles(item.notation);

      // Phase 7A-4: mark PubChem as resolved regardless of result
      item._pubchemResolved = true;

      // Guard: user may have navigated to a different structure while we waited
      if (!this._isShownItem(item, expectedIndex)) {
        logDebug("PubChem SMILES result arrived but structure index changed", {
          expected: expectedIndex,
          current: this._currentStructureIndex,
        });
        return;
      }

      if (result.found) {
        this._backPopulateFromPubChem(item, result);
      }

      const nameEl = this._el("chemistry-name-display");
      if (!nameEl) return;

      nameEl.classList.remove("chemistry-loading");

      if (result.found && result.iupacName) {
        // Build name display with common name if available
        const commonName = result.commonNames?.[0];
        if (commonName) {
          nameEl.textContent = commonName;
          const iupacSpan = document.createElement("span");
          iupacSpan.className = "chemistry-iupac-secondary";
          iupacSpan.textContent = ` (${result.iupacName})`;
          nameEl.appendChild(iupacSpan);
        } else {
          nameEl.textContent = result.iupacName;
        }

        // Phase 6D: Update heading
        this._updateChemistryHeading();

        // Phase 7A-3: Re-generate structural description with compound name
        this._upgradeToStructuralDescription(item, expectedIndex);

        // Update molecular weight
        if (result.molecularWeight) {
          const weightDisplay = this._el("chemistry-weight-display");
          if (weightDisplay) {
            weightDisplay.textContent = result.molecularWeight.toFixed(2) + " g/mol";
          }
        }

        // Add PubChem link
        if (result.pubchemUrl) {
          this._addPubChemLink(result.pubchemUrl, result.pubchemCid);
        }

        // Phase 6B: Update InChI and InChI Key displays (were "—" before)
        if (result.inchi) {
          const inchiEl = this._el("chemistry-inchi-display");
          if (inchiEl) inchiEl.textContent = result.inchi;
        }

        if (result.inchiKey) {
          const inchikeyEl = this._el("chemistry-inchikey-display");
          if (inchikeyEl) inchikeyEl.textContent = result.inchiKey;
        }

        // Phase 6B: Update molecular formula display (was "—" before)
        if (result.inchi && utils) {
          const formulaEl = this._el("chemistry-formula-display");
          if (formulaEl) {
            const parsed = utils.parseInChIFormula(result.inchi);
            if (parsed?.raw) {
              formulaEl.innerHTML = utils.formatFormulaAsHTML(parsed.raw);
              formulaEl.setAttribute(
                "aria-label",
                "Molecular formula: " + utils.formatFormulaForScreenReader(parsed.raw)
              );
            }
          }
        }

        // Phase 6B: Enable buttons that were disabled due to missing data
        const copyInchi = this._el("chemistry-copy-inchi-btn");
        if (copyInchi && result.inchi) copyInchi.disabled = false;

        const lookupBtn = this._el("chemistry-lookup-btn");
        if (lookupBtn && result.inchiKey) lookupBtn.disabled = false;

        // Phase 17-F84: the label, caption and announcement carry the table's name or none, never PubChem's.
        const tableName = this._tableName(item);

        // Update aria-label on figure with enriched data
        // (F8: not once the short description is the label)
        const figure = this._el("chemistry-structure-figure");
        if (figure && utils && !this._shortLabelShown) {
          const parsed = result.inchi ? utils.parseInChIFormula(result.inchi) : null;
          const descData = {
            notation: item.notation,
            formula: parsed,
            iupacName: tableName,
          };
          const description = utils.generateBasicAccessibleDescription(descData);
          figure.setAttribute("aria-label", description);
        }

        // Update figcaption with human-readable name
        const caption = this._el("chemistry-structure-caption");
        if (caption) {
          caption.textContent = tableName ? `2D structural diagram of ${tableName}` : "2D structural diagram";
        }

        // Announce to screen readers (none off the table)
        if (tableName) this._announceChemistry(`Compound identified: ${tableName}`);

        logInfo("PubChem SMILES lookup populated and back-populated", {
          smiles: item.notation,
          iupacName: result.iupacName,
          commonName,
          cid: result.pubchemCid,
          backPopulated: { inchi: !!result.inchi, inchiKey: !!result.inchiKey },
        });
      } else {
        nameEl.textContent = "Not found in PubChem";
        nameEl.classList.add("chemistry-not-found");
        logDebug("Compound not found in PubChem by SMILES", { smiles: item.notation });
        // Phase 7A-4: PubChem resolved with no name — show deferred description
        this._upgradeToStructuralDescription(item, expectedIndex);
      }
    } catch (error) {
      logWarn("PubChem SMILES lookup failed", { error: error.message });
      item._pubchemResolved = true; // Phase 7A-4: unblock deferred description

      const nameEl = this._el("chemistry-name-display");
      if (nameEl) {
        nameEl.classList.remove("chemistry-loading");
        nameEl.textContent = "—";
      }
      // Phase 7A-4: PubChem failed — show deferred description (nameless)
      this._upgradeToStructuralDescription(item, expectedIndex);
    }
  }

  /**
   * Add a PubChem link to the chemistry panel identifiers list.
   *
   * @param {string} url - PubChem compound URL
   * @param {number|null} cid - PubChem CID for display
   * @private
   */
  _addPubChemLink(url, cid) {
    // Check if link already exists
    let linkEl = this._el("chemistry-pubchem-link");

    if (!linkEl) {
      // Create PubChem link row in the identifiers section
      const dataList = this._root.querySelector(".chemistry-data-list");
      if (!dataList) return;

      const row = document.createElement("div");
      row.className = "chemistry-data-row";
      row.id = "chemistry-row-pubchem";

      const dt = document.createElement("dt");
      dt.textContent = "PubChem";

      const dd = document.createElement("dd");
      const link = document.createElement("a");
      link.id = "chemistry-pubchem-link";
      link.className = "chemistry-value chemistry-link";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      dd.appendChild(link);

      row.appendChild(dt);
      row.appendChild(dd);
      dataList.appendChild(row);

      linkEl = link;
    }

    if (linkEl) {
      linkEl.href = url;
      linkEl.textContent = cid ? `CID ${cid} — View on PubChem` : "View on PubChem";
      linkEl.setAttribute(
        "aria-label",
        cid
          ? `View compound CID ${cid} on PubChem (opens in new tab)`
          : "View on PubChem (opens in new tab)"
      );
    }
  }

  /**
   * Phase 6E (E2): Announce the newly-navigated structure's name and formula.
   * Only called from prev/next button handlers, not from initial load.
   *
   * @private
   */
  _announceNavigatedStructure() {
    const item = this._chemistryData?.[this._currentStructureIndex];
    if (!item) return;

    const index = this._currentStructureIndex;
    const utils = window.MathPixChemistryUtils;

    // Phase 7A-3: Try structural description first (richer announcement)
    if (utils?.generateStructuralDescription) {
      const pubchemData = utils._buildPubchemDataFromItem(item);
      const desc = utils.generateStructuralDescription(item.notation, pubchemData);
      if (desc) {
        this._announceChemistry(desc);
        return;
      }
    }

    // Fallback: name + formula announcement (Phase 17-F84: the table's name or none, never PubChem's)
    const name = this._tableName(item);
    const parsed = item.inchi ? utils?.parseInChIFormula(item.inchi) : null;
    const formula = parsed?.raw || null;

    if (name && formula) {
      this._announceChemistry(`Showing ${name}, ${utils.formatFormulaForScreenReader(formula)}`);
    } else if (name) {
      this._announceChemistry(`Showing ${name}`);
    } else {
      this._announceChemistry(`Showing structure ${index + 1}`);
    }
  }

  /**
   * Phase 7A-3: Upgrade the chemistry panel with a structural description.
   * Called from the onGraphReady callback after SmilesDrawer has rendered.
   *
   * @param {Object} item - Chemistry data item
   * @param {number} expectedIndex - Index when the render was initiated
   * @private
   */
  _upgradeToStructuralDescription(item, expectedIndex) {
    // Guard: user may have navigated away while render was in progress
    if (!this._isShownItem(item, expectedIndex)) return;

    const utils = window.MathPixChemistryUtils;
    if (!utils?.generateStructuralDescription) return;

    // Build pubchemData from whatever we know at this point
    const pubchemData = utils._buildPubchemDataFromItem(item);

    // Phase 7A-4: Check item-level cache first.
    // Phase 17-F9-2 (KD-64): the engine no longer opens a description with PubChem's name, so the old test (does the
    // cached text start with PubChem's first name?) can never pass and would regenerate and re-show the description on
    // every call. The cache is now keyed on the PubChem facts the engine reads: the InChI (a table hit prints the formula
    // and the element list from it) and the molecular weight. Off the name table the engine reads neither, so the text
    // is the same whatever PubChem says; the key still changes once, when PubChem resolves, and the description is made
    // again once. A description with no recorded key (written by the pre-fetch, or restored from a saved session) is
    // served as it is: restored items have no graph to regenerate from.
    const pubchemKey = (pubchemData.inchi || "") + "|" + (pubchemData.molecularWeight || "");
    const cachedDesc = item._structuralDescription;
    if (cachedDesc) {
      const cacheIsCurrent =
        item._structuralDescriptionKey === undefined || item._structuralDescriptionKey === pubchemKey;
      if (cacheIsCurrent) {
        // Serve from item cache — show immediately, no deferral needed
        this._showStructuralDescription(cachedDesc, item);
        logInfo("Structural description served from item cache", { smiles: item.notation });
        return;
      }
    }

    const desc = utils.generateStructuralDescription(item.notation, pubchemData);
    if (!desc) return;

    // Phase 7A-4: Cache on the item so navigation / resume can reuse it
    // without needing the molecular graph cache
    item._structuralDescription = desc;
    // Phase 17-F9-2: the PubChem facts this description was made from (see the cache check above).
    item._structuralDescriptionKey = pubchemKey;
    // Phase 10-0: mirror the short-tier cache write (see _prefetchAllChemistryData
    // near line 2110). Same graph-cache precondition.
    item._shortDescription =
      utils.generateShortDescription?.(item.notation, pubchemData) || null;

    // Phase 7A-4: Deferred display — avoid flicker for vestibular/seizure safety.
    // On the very first render, PubChem hasn't resolved yet. Rather than showing
    // a nameless description and then flashing in the name ~1 second later, we
    // defer display until PubChem completes (or a 10-second timeout fires).
    // Once PubChem has resolved (success or failure), show immediately.
    // Phase 17-F9-3: the name test F9-2 orphaned (it deleted the `namePrefix` constant and left this use, which threw
    // "namePrefix is not defined" on a first draw while PubChem was pending). Restores the pre-F9-2 condition exactly.
    if (item._pubchemResolved || pubchemData.commonNames?.[0]) {
      // PubChem done or name already available — show now
      if (item._structDescTimerId) {
        clearTimeout(item._structDescTimerId);
        item._structDescTimerId = null;
      }
      this._showStructuralDescription(desc, item);
      logInfo("Structural description set", { smiles: item.notation, desc });
    } else {
      // PubChem still pending — defer display, wait up to 10 seconds
      if (!item._structDescTimerId) {
        item._structDescTimerId = setTimeout(() => {
          item._structDescTimerId = null;
          if (!this._isShownItem(item, expectedIndex)) return;
          const currentDesc = item._structuralDescription;
          if (currentDesc) {
            this._showStructuralDescription(currentDesc, item);
            logInfo("Structural description shown after PubChem timeout", {
              smiles: item.notation,
            });
          }
        }, 10000);
      }
      logDebug("Structural description deferred — waiting for PubChem", {
        smiles: item.notation,
      });
    }
  }

  /**
   * Phase 7A-4: Show a structural description in the DOM.
   * Extracted helper to avoid duplication between immediate and deferred paths.
   *
   * @param {string} desc - Description text to display
   * @param {Object} item - Chemistry data item (for aiDescribed check)
   * @private
   */
  _showStructuralDescription(desc, item) {
    const textEl = this._el("chemistry-structural-desc-text");
    const container = this._el("chemistry-structural-description");
    if (textEl) textEl.textContent = desc;
    if (container) {
      container.style.display = "";
      this._applyChemistryPreviewMode(container);
    }

    const utils = window.MathPixChemistryUtils;
    // Phase 12-5c-1: ternary guard preserved at this site — downstream calls
    // gate on item?.notation independently, but preserving the guard keeps
    // call-site intent honest (no allocation when there's no notation to
    // describe). The helper is generic; gating is a renderer-specific concern.
    const pubchemData = item?.notation
      ? utils._buildPubchemDataFromItem(item)
      : null;

    // Phase 8C-ST + Phase 10-0: prefer the cached short-tier value from the
    // pre-fetch flow. Falls back to a live call (for any path that bypasses
    // pre-fetch caching), then to the structural description `desc`.
    const figure = this._el("chemistry-structure-figure");
    if (figure && !figure.dataset.aiDescribed) {
      const cached = item?._shortDescription;
      const live =
        item?.notation && utils?.generateShortDescriptionForAria
          ? utils.generateShortDescriptionForAria(item.notation, pubchemData)
          : "";
      figure.setAttribute("aria-label", cached || live || desc);
      // F8: from here the label is the short description and no name-time write replaces it
      this._shortLabelShown = true;
    }

    // Phase 8C-CT: Generate and display comprehensive description.
    // Phase 8C-CT-3e: also cache + paint the structured HTML form for the
    // `<details>` panel. The plain-text form is retained on item for 8D ZIP
    // persistence, 8E alt-text, the Copy button, and ARIA consumers.
    const compContainer = this._el("chemistry-comprehensive-description");
    const compTextEl = this._el("chemistry-comprehensive-desc-text");
    if (compContainer && compTextEl && item?.notation) {
      const compDesc = utils?.generateComprehensiveDescription?.(item.notation, pubchemData);
      const compHtml = utils?.generateComprehensiveDescriptionHTML?.(item.notation, pubchemData);
      if (compDesc) {
        item._comprehensiveDescription = compDesc;
        item._comprehensiveDescriptionHTML = compHtml || null;
        if (compHtml) {
          compTextEl.innerHTML = compHtml;
        } else {
          compTextEl.textContent = compDesc;
        }
        compContainer.style.display = "";
        this._applyChemistryPreviewMode(compContainer);
        logDebug("Comprehensive description displayed", {
          smiles: item.notation,
          length: compDesc.length,
          htmlForm: !!compHtml,
        });
      } else {
        compContainer.style.display = "none";
      }
    }
  }

  /**
   * Phase 13-α: Toggle the .chemistry-preview-mode class on a description
   * container based on MATHPIX_CONFIG.CHEMISTRY_DESCRIPTIONS.PREVIEW_MODE.
   * When the flag is true (default), the container's CSS reveals the
   * "Preview" pill + disclosure text appended in tools.html. When false,
   * both elements remain display:none and no preview UI is shown.
   *
   * Idempotent — safe to call on every render path.
   *
   * @param {HTMLElement} container - Description container element
   * @private
   */
  _applyChemistryPreviewMode(container) {
    if (!container) return;
    const cfg = window.MATHPIX_CONFIG?.CHEMISTRY_DESCRIPTIONS;
    if (!cfg) {
      logWarn("CHEMISTRY_DESCRIPTIONS config missing; preview-mode default = on");
    }
    const previewMode = cfg?.PREVIEW_MODE !== false;
    container.classList.toggle("chemistry-preview-mode", previewMode);
    logDebug("Preview-mode class toggled", { container: container.id, on: previewMode });
  }

  /**
   * Announce a message via the chemistry live region.
   *
   * @param {string} message - Message to announce
   * @private
   */
  _announceChemistry(message) {
    if (this._announceFn) {
      this._announceFn(message, ANNOUNCE_TAG.CHEMISTRY);
      return;
    }
    const liveRegion = this._el("chemistry-live-region");
    if (liveRegion) {
      liveRegion.textContent = "";
      // Brief delay ensures screen readers detect the change
      requestAnimationFrame(() => {
        liveRegion.textContent = message;
      });
    }
  }
}

window.MathPixChemistryPanel = {
  /**
   * @param {Object} [options] - See the header of this file
   * @returns {MathPixChemistryPanelImpl}
   */
  create(options) {
    return new MathPixChemistryPanelImpl(options);
  },
};

logInfo("MathPixChemistryPanel initialised");
})();
