// ─── MathPixSessionRestorer Images Mixin ─────────────────────────────────────
// Image extraction, MMD rewriting, swap/add/delete, and image cache API.
// Depends on: session-restorer-core.js
// ─────────────────────────────────────────────────────────────────────────────

(function () {
  "use strict";

  if (!window._SRShared) {
    console.error(
      "[SessionRestorer] session-restorer-core.js must load before session-restorer-images.js",
    );
    return;
  }

  const { logError, logWarn, logInfo, logDebug, getIcon, RESTORER_CONFIG } =
    window._SRShared;
  const proto = MathPixSessionRestorer.prototype;

  // =========================================================================
  // F-M PHASE 4: BYTES-FIRST EMBEDDING HELPERS
  //
  // Convert-time image embedding for getMMDForAPI. The pre-Phase-4 helper
  // reverse-translated blob URLs back to CDN URLs, which silently lost
  // (a) user replacements (the swap's bytes never reached the API), and
  // (b) chemistry RDKit renders (the API fetched the original Mathpix
  // crops). The bytes-first policy embeds the live registry blob as a
  // dataURI; CDN fallback applies only when no blob is available.
  //
  // See pre-stage-7-prompt-03b-f-m-convert-strategy.md.
  // =========================================================================

  /**
   * Wrap canvas.toBlob in a Promise for use in async encode chains.
   * Supports both HTMLCanvasElement and OffscreenCanvas; we use the
   * HTMLCanvasElement path for broadest compatibility.
   * @param {HTMLCanvasElement} canvas
   * @param {string} mime - e.g. "image/png", "image/jpeg", "image/webp"
   * @param {number} [quality] - 0-1 quality for lossy formats
   * @returns {Promise<Blob>}
   */
  function canvasToBlobPromise(canvas, mime, quality) {
    return new Promise((resolve, reject) => {
      try {
        canvas.toBlob(
          (blob) => {
            if (blob) resolve(blob);
            else reject(new Error(`canvas.toBlob produced null for ${mime}`));
          },
          mime,
          quality,
        );
      } catch (err) {
        reject(err);
      }
    });
  }

  /**
   * Read a Blob as a data: URI via FileReader.
   * @param {Blob} blob
   * @returns {Promise<string>} data URI string
   */
  function blobToDataURI(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error("FileReader failed"));
      reader.readAsDataURL(blob);
    });
  }

  /** Picture file types the browser can be asked to decode; any other extension is not checked. */
  const READABLE_PICTURE_EXTENSIONS = Object.freeze(["jpg", "jpeg", "png", "webp", "gif"]);

  /**
   * FI-29f: can the browser decode this restored picture? Uses
   * createImageBitmap, which rejects a truncated or non-picture file. Where the
   * browser has no createImageBitmap the picture cannot be checked and is
   * treated as readable, as before.
   * @param {Blob} blob
   * @returns {Promise<boolean>}
   */
  async function canDecodePicture(blob) {
    if (typeof createImageBitmap !== "function") return true;
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap && typeof bitmap.close === "function") bitmap.close();
      return true;
    } catch (decodeError) {
      return false;
    }
  }

  /**
   * Pick the encoder candidates for a per-image comparison, given the
   * formats the user has selected for conversion. Always includes PNG and
   * JPEG; adds WebP only when ENABLE_WEBP_EMBEDDING is true AND every
   * selected format is on FORMATS_SUPPORTING_WEBP (format-aware
   * activation per §4a of the strategy doc).
   *
   * @param {Array<string>} selectedFormats - Convert API format keys
   * @returns {Array<string>} encoder format keys, e.g. ["png", "jpeg"] or ["png", "jpeg", "webp"]
   */
  function pickEncoders(selectedFormats) {
    const config = window.MATHPIX_CONFIG?.CONVERT?.EMBEDDING;
    const candidates = ["png", "jpeg"];
    if (!config) return candidates;
    if (!config.ENABLE_WEBP_EMBEDDING) return candidates;
    if (!Array.isArray(selectedFormats) || selectedFormats.length === 0) {
      return candidates;
    }
    const safeList = config.FORMATS_SUPPORTING_WEBP || [];
    const allSafe = selectedFormats.every((f) => safeList.includes(f));
    if (allSafe) candidates.push("webp");
    return candidates;
  }

  /**
   * Encode a Blob to a dataURI using each allowed encoder and return the
   * smallest result. PNG and JPEG are always attempted; WebP joins when
   * pickEncoders returned it.
   *
   * Uses canvas.toBlob() in parallel per encoder so the total cost is
   * dominated by the slowest single encoder rather than their sum.
   *
   * @param {Blob} sourceBlob - Bytes to encode
   * @param {Array<string>} allowedEncoders - Output of pickEncoders()
   * @returns {Promise<string>} The smallest dataURI candidate
   * @throws if no encoder succeeds
   */
  async function encodeBestDataURI(sourceBlob, allowedEncoders) {
    if (!(sourceBlob instanceof Blob) || sourceBlob.size === 0) {
      throw new Error("encodeBestDataURI: empty or non-Blob input");
    }

    const jpegQuality =
      window.MATHPIX_CONFIG?.CONVERT?.EMBEDDING?.JPEG_QUALITY ?? 0.9;

    // Decode source bytes to a canvas. createImageBitmap is the modern,
    // efficient path; fall back to an <img> load if it throws (extremely
    // old engines).
    let imageBitmap;
    try {
      imageBitmap = await createImageBitmap(sourceBlob);
    } catch (e) {
      logWarn(
        "encodeBestDataURI: createImageBitmap failed; falling back to <img> load",
        e,
      );
      imageBitmap = await loadBlobAsImage(sourceBlob);
    }

    const canvas = document.createElement("canvas");
    canvas.width = imageBitmap.width || imageBitmap.naturalWidth;
    canvas.height = imageBitmap.height || imageBitmap.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(imageBitmap, 0, 0);
    if (typeof imageBitmap.close === "function") imageBitmap.close();

    const encodePromises = allowedEncoders.map(async (format) => {
      const mime = format === "jpeg" ? "image/jpeg" : `image/${format}`;
      const quality = format === "jpeg" ? jpegQuality : undefined;
      try {
        const encodedBlob = await canvasToBlobPromise(canvas, mime, quality);
        const uri = await blobToDataURI(encodedBlob);
        return { format, uri, size: uri.length };
      } catch (err) {
        logDebug(`encodeBestDataURI: ${format} encoder failed`, err);
        return null;
      }
    });

    const results = (await Promise.all(encodePromises)).filter(Boolean);
    if (results.length === 0) {
      throw new Error(
        "encodeBestDataURI: no encoder candidate succeeded",
      );
    }

    results.sort((a, b) => a.size - b.size);
    logDebug(
      `encodeBestDataURI: chose ${results[0].format} (${results[0].size} chars; candidates: ${results.map((r) => `${r.format}=${r.size}`).join(", ")})`,
    );
    return results[0].uri;
  }

  /**
   * Last-resort image decoder for engines without createImageBitmap.
   * Returns an HTMLImageElement that can be drawn to a canvas.
   * @param {Blob} blob
   * @returns {Promise<HTMLImageElement>}
   */
  function loadBlobAsImage(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Image decode failed"));
      };
      img.src = url;
    });
  }

  // Expose for tests (window-side so tests can verify encoder selection
  // and dataURI shape without driving a full convert flow).
  if (typeof window !== "undefined") {
    window._fmEmbedHelpers = {
      pickEncoders,
      encodeBestDataURI,
      blobToDataURI,
    };
  }

  // =========================================================================
  // PHASE 8F: IMAGE RESTORE FROM ZIP
  // =========================================================================

  /**
   * Extract images from ZIP and restore the image registry.
   * Creates blob URLs for local display and builds a URL replacement map.
   *
   * @returns {Promise<{restored: boolean, imageCount: number, errors: string[]}>}
   * @private
   */
  proto.extractAndRestoreImages = async function () {
    // FI-29f: unreadableCount / totalTried / registryUnreadable tell the restore
    // when the ZIP is damaged, so its one closing line can say so.
    const result = {
      restored: false,
      imageCount: 0,
      errors: [],
      unreadableCount: 0,
      totalTried: 0,
      registryUnreadable: false,
    };

    // Guard: need raw ZIP file
    if (!this._rawZIPFile) {
      logDebug("No raw ZIP file available — skipping image restore");
      return result;
    }

    // Guard: need MathPixImageRegistry class
    if (typeof window.MathPixImageRegistry !== "function") {
      logDebug("MathPixImageRegistry not loaded — skipping image restore");
      return result;
    }

    try {
      // Re-load ZIP for image extraction
      const zip = await JSZip.loadAsync(this._rawZIPFile);
      const allFiles = Object.keys(zip.files);

      // Check for image-registry.json in metadata/
      const registryPath = allFiles.find(
        (f) => f.endsWith("image-registry.json") && f.includes("metadata"),
      );

      if (!registryPath) {
        logDebug("No image-registry.json found — ZIP predates Phase 8E");
        return result;
      }

      // Parse registry JSON
      let registryData;
      try {
        const registryText = await zip.files[registryPath].async("text");
        registryData = JSON.parse(registryText);
      } catch (parseError) {
        const msg = `Failed to parse image-registry.json: ${parseError.message}`;
        logWarn(msg);
        result.errors.push(msg);
        result.registryUnreadable = true;
        return result;
      }

      // Validate registry data has images
      if (
        !registryData.images ||
        !Array.isArray(registryData.images) ||
        registryData.images.length === 0
      ) {
        logDebug("image-registry.json has no images — nothing to restore");
        return result;
      }

      // Check for images/ folder
      const imageFiles = allFiles.filter(
        (f) => f.includes("images/") && !f.endsWith("/"),
      );

      if (imageFiles.length === 0) {
        logDebug("No image files found in ZIP /images/ folder");
        return result;
      }

      logInfo(
        `Found ${registryData.images.length} registry entries and ${imageFiles.length} image files`,
      );

      // Create and restore registry
      const registry = new window.MathPixImageRegistry();
      const fromJsonOk = registry.fromJSON(registryData);

      if (!fromJsonOk) {
        const msg = "Failed to restore image registry from JSON";
        logWarn(msg);
        result.errors.push(msg);
        return result;
      }

      // Build filename → ZIP path lookup from the filenameMap
      const filenameMap = registryData.filenameMap || {};

      // Phase 8H.1: Preserve for image manager display
      this.imageFilenameMap = filenameMap;
      const filenameLookup = new Map();

      for (const [imageId, mapEntry] of Object.entries(filenameMap)) {
        if (mapEntry && mapEntry.filename && mapEntry.downloaded) {
          // Find matching file in ZIP (case-insensitive path match)
          const targetFilename = mapEntry.filename;
          const matchingPath = imageFiles.find((zipPath) => {
            const zipFilename = zipPath.split("/").pop();
            return zipFilename === targetFilename;
          });

          if (matchingPath) {
            filenameLookup.set(imageId, matchingPath);
          } else {
            logDebug(
              `Image file not found in ZIP for ${imageId}: ${targetFilename}`,
            );
          }
        }
      }

      logDebug(`Mapped ${filenameLookup.size} images to ZIP paths`);

      // Extract each image, create blob URLs, attach to registry
      let extractedCount = 0;

      // VS-2: remember the URL and bytes extracted from THIS archive, so a
      // switch to the ZIP original can tell an untouched picture (re-link)
      // from a swapped, deleted or added one (re-extract from the archive).
      this._archiveImageUrls = new Map();

      for (const [imageId, zipPath] of filenameLookup) {
        try {
          // Extract blob from ZIP
          const blob = await zip.files[zipPath].async("blob");

          // Determine MIME type from filename
          const filename = zipPath.split("/").pop();
          const ext = filename.split(".").pop().toLowerCase();
          const mimeTypes = {
            jpg: "image/jpeg",
            jpeg: "image/jpeg",
            png: "image/png",
            webp: "image/webp",
            gif: "image/gif",
          };
          const mimeType = mimeTypes[ext] || "image/jpeg";

          // Create typed blob if JSZip returned an untyped one
          const typedBlob =
            blob.type && blob.type !== "application/octet-stream"
              ? blob
              : new Blob([blob], { type: mimeType });

          // FI-29f: a picture the browser cannot decode is left out, as a
          // missing file is, and counted so the restore's closing line says so.
          if (
            READABLE_PICTURE_EXTENSIONS.includes(ext) &&
            !(await canDecodePicture(typedBlob))
          ) {
            result.unreadableCount++;
            const unreadableMsg = `Image ${imageId} (${filename}) could not be read and was left out`;
            logWarn(unreadableMsg);
            result.errors.push(unreadableMsg);
            continue;
          }

          // Create blob URL
          const blobUrl = URL.createObjectURL(typedBlob);

          // Track for cleanup
          this.objectURLs.push(blobUrl);

          // Get the original CDN URL from the registry entry
          const registryEntry = registry.getImage(imageId);
          if (registryEntry && registryEntry.originalUrl) {
            this.imageBlobUrlMap.set(registryEntry.originalUrl, blobUrl);
          }

          // Attach blob to registry entry
          registry.attachBlob(imageId, typedBlob);
          this._archiveImageUrls.set(imageId, { blobUrl, blob: typedBlob });
          extractedCount++;

          // For user-added images: regenerate dataUri so getMMDForAPI can embed them
          if (
            registryEntry &&
            (registryEntry.source === "user-upload" ||
              registryEntry.status === "user-added")
          ) {
            try {
              const dataUri = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(typedBlob);
              });
              if (dataUri) {
                // Discovery 23 — restore-time housekeeping. The earlier
                // replaceImage call here wrongly flipped status to
                // "user-replaced" because the registry sees the dataUri
                // field as a content change; this is just re-deriving
                // dataUri from the restored blob, not a user replacement.
                registry.syncDataUriForRestore(imageId, dataUri);
                logDebug(
                  `Regenerated dataUri for user-added image ${imageId} (${(dataUri.length / 1024).toFixed(1)} KB)`,
                );
              }
            } catch (dataUriError) {
              logWarn(
                `Failed to regenerate dataUri for ${imageId}: ${dataUriError.message}`,
              );
            }
          }

          // Phase 9 Feature 2: Cache for cross-session persistence
          // VS-1: write only when the id key is ABSENT. The id keys are stable
          // across reloads for OCR images, so an unconditional write put the
          // archive's original bytes over a swap on every extraction.
          const zipFilename = zipPath.split("/").pop();
          if (!(await this._hasCachedImage(imageId))) {
            this._cacheImage(imageId, zipFilename, typedBlob);
          }

          logDebug(
            `Extracted image: ${imageId} → ${filename} (${typedBlob.size} bytes)`,
          );
        } catch (imgError) {
          const msg = `Failed to extract image ${imageId}: ${imgError.message}`;
          logWarn(msg);
          result.errors.push(msg);
        }
      }

      // Store registry
      this.imageRegistry = registry;

      // FI-19a: check carried TikZ digests against the bytes just attached.
      await this._verifyTikzDigests?.();

      result.restored = extractedCount > 0;
      result.imageCount = extractedCount;
      result.totalTried = filenameLookup.size;

      logInfo(
        `Image restore complete: ${extractedCount}/${filenameLookup.size} images extracted, ${this.imageBlobUrlMap.size} URL mappings created`,
      );

      return result;
    } catch (error) {
      const msg = `Image restore failed: ${error.message}`;
      logError(msg, error);
      result.errors.push(msg);
      return result;
    }
  };

  /**
   * Rewrite MMD content replacing CDN URLs with local blob URLs.
   * Handles both Markdown image syntax and LaTeX \\includegraphics syntax.
   *
   * @param {string} mmdContent - Original MMD content with CDN URLs
   * @returns {string} Rewritten MMD with blob URLs (or unchanged if no mappings)
   * @private
   */
  proto.rewriteMMDWithBlobUrls = function (mmdContent) {
    if (!mmdContent || this.imageBlobUrlMap.size === 0) {
      return mmdContent;
    }

    let rewritten = mmdContent;
    let replacementCount = 0;

    for (const [originalUrl, blobUrl] of this.imageBlobUrlMap) {
      if (!originalUrl || !blobUrl) {
        logWarn(`rewriteMMDWithBlobUrls: skipping invalid map entry`);
        continue;
      }
      // Escape special regex characters in the URL
      const escapedUrl = originalUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

      // Replace in both Markdown ![](url) and LaTeX \includegraphics{url} contexts
      // Using a global regex to catch all occurrences
      const regex = new RegExp(escapedUrl, "g");
      const beforeLength = rewritten.length;
      rewritten = rewritten.replace(regex, blobUrl);

      if (rewritten.length !== beforeLength) {
        replacementCount++;
      }
    }

    logInfo(`Rewrote ${replacementCount} image URL(s) in MMD content`);
    return rewritten;
  };

  /**
   * Sync each registry entry's `mmdReference` from CDN-URL form to
   * blob-URL form, mirroring what `rewriteMMDWithBlobUrls()` just did
   * to the MMD string itself. Must be called immediately after
   * `rewriteMMDWithBlobUrls()` during session restore.
   *
   * Without this sync the registry's `mmdReference` field keeps pointing
   * at the original CDN URL while the live MMD holds blob URLs, so any
   * consumer that does substring matching (e.g. the alt-text serialiser's
   * `findImage`) can no longer bridge the two forms.
   *
   * User-added images skip naturally because their `originalUrl` is a
   * blob URL not present as a key in `imageBlobUrlMap`. A belt-and-braces
   * equality check after `.replace()` covers the residual case where
   * `originalUrl` is not literally present in `mmdReference`.
   *
   * @private
   */
  proto.syncRegistryReferencesToBlobUrls = function () {
    if (!this.imageRegistry || this.imageBlobUrlMap.size === 0) {
      return;
    }

    const entries = this.imageRegistry.getAllImages();
    let syncedCount = 0;

    for (const entry of entries) {
      if (!entry.originalUrl || !entry.mmdReference) continue;

      const blobUrl = this.imageBlobUrlMap.get(entry.originalUrl);
      if (!blobUrl) continue; // user-added images skip naturally

      const newMmdRef = entry.mmdReference.replace(entry.originalUrl, blobUrl);
      if (newMmdRef === entry.mmdReference) continue; // belt-and-braces

      const ok = this.imageRegistry.syncMmdReferenceForRestore(
        entry.id,
        newMmdRef,
      );
      if (ok) syncedCount++;
    }

    logInfo(
      `Synced ${syncedCount} registry mmdReference(s) to blob-URL form`,
    );
  };

  /**
   * Get MMD content with image bytes embedded for the convert API.
   *
   * Thin orchestrator (P1b): builds the ordered substitution manifest via
   * buildManifest, then replays it against the original MMD via applyManifest.
   * The embedded output is byte-for-byte identical to the pre-P1b single-pass
   * method — the branch/encode logic lives in buildManifest now.
   *
   * @param {string} mmdContent - MMD content potentially containing blob URLs
   *   or chemistry CDN references
   * @param {Array<string>} [selectedFormats] - Output formats requested for
   *   this convert (see buildManifest / pickEncoders). Optional.
   * @returns {Promise<string>} MMD with image bytes embedded where present,
   *   CDN URLs preserved otherwise
   */
  proto.getMMDForAPI = async function (mmdContent, selectedFormats) {
    if (!mmdContent) return mmdContent;
    const manifest = await this.buildManifest(mmdContent, selectedFormats);
    return this.applyManifest(mmdContent, manifest);
  };

  /**
   * Build the ordered substitution manifest for convert-time image embedding.
   *
   * F-M Phase 4 — bytes-first policy. For each image referenced in the
   * MMD (OCR blob URL, chemistry CDN URL with cached RDKit render, or
   * user-added blob URL), if live bytes exist in the registry or
   * chemistry cache, encode them with the smallest-candidate selection
   * (PNG vs JPEG, optionally WebP — see pickEncoders) and record a
   * dataURI substitution. Fall back to the original CDN URL only when no
   * bytes are available.
   *
   * Three steps in order:
   *   1. OCR images via imageBlobUrlMap — replaces the pre-Phase-4
   *      reverse-to-CDN step which silently lost user swaps and chemistry
   *      RDKit content.
   *   2. Chemistry RDKit renders via chemistryBlobUrlMap (read from
   *      mathpix-mmd-preview) — embed when the CDN URL appears in the
   *      MMD and a cached blob URL exists.
   *   3. User-added images (blob URL is the originalUrl) — embed bytes
   *      or fall back to cached dataURI from add-time encoding.
   *
   * The internal `apiSafe` working copy is mutated at each step exactly as the
   * pre-P1b method did, because Step 2's `apiSafe.includes(cdnUrl)` gate and
   * Step 3's blob: scan must see the post-prior-stage string. That working copy
   * is discarded; getMMDForAPI rebuilds the output by replaying the manifest.
   *
   * Async because canvas.toBlob() is callback-style. Site 3
   * (session-restorer-convert.js handleConvert) already awaits.
   *
   * See pre-stage-7-prompt-03b-f-m-convert-strategy.md for the locked
   * strategy and rationale.
   *
   * Step 1's blob→CDN regex-escape shares its vocabulary with two sibling
   * helpers (see F-E in pre-stage-7-discoveries-stage6-post-close-audit.md):
   * proto._translateBlobUrlsToCdnForMMD (this file) and
   * MathPixImageManagerUI._translateBlobUrlsToCdn (manager-side). Drift risk on
   * the regex-escape pattern is real but small — fix one, fix all.
   *
   * @param {string} mmdContent - MMD content potentially containing blob URLs
   *   or chemistry CDN references
   * @param {Array<string>} [selectedFormats] - Output formats requested
   *   for this convert. Drives pickEncoders' decision about WebP
   *   participation. Optional; defaults to PNG+JPEG only.
   * @returns {Promise<Array<{url: string, replacement: string}>>} ordered
   *   substitution manifest — each (url, replacement) recorded in application
   *   order; replaying it via applyManifest reproduces the embedded MMD.
   */
  proto.buildManifest = async function (mmdContent, selectedFormats) {
    if (!mmdContent) return [];

    let apiSafe = mmdContent;
    const manifest = [];
    const allowedEncoders = pickEncoders(selectedFormats);

    // -------------------------------------------------------------------
    // Step 1: OCR images via imageBlobUrlMap.
    //
    // The map is CDN_URL → blob_URL where blob_URL is the LIVE URL
    // (post-swap if the user replaced the image, original-fetch otherwise).
    // The MMD contains the blob URLs (the editor's preview rewrote them
    // in for display). For each, find the registry entry by its
    // originalUrl (the CDN URL key) and embed entry.blob bytes.
    // -------------------------------------------------------------------
    if (this.imageBlobUrlMap && this.imageBlobUrlMap.size > 0) {
      const registryImages = this.imageRegistry?.getAllImages() || [];

      const ocrSubs = await Promise.all(
        Array.from(this.imageBlobUrlMap.entries()).map(
          async ([originalUrl, blobUrl]) => {
            if (!blobUrl) {
              logWarn(
                `buildManifest: skipping undefined blobUrl for ${originalUrl}`,
              );
              return null;
            }
            const entry = registryImages.find(
              (img) => img.originalUrl === originalUrl,
            );
            let replacement;
            if (entry?.blob instanceof Blob && entry.blob.size > 0) {
              try {
                replacement = await this._encodeCached(
                  entry.id,
                  entry.blob,
                  allowedEncoders,
                );
                logDebug(
                  `buildManifest: embedded OCR bytes for ${originalUrl.substring(0, 60)} (${replacement.length} chars)`,
                );
              } catch (encodeError) {
                logWarn(
                  `buildManifest: encode failed for ${originalUrl.substring(0, 60)}; falling back to CDN`,
                  encodeError,
                );
                replacement = originalUrl;
              }
            } else if (entry?.dataUri) {
              replacement = entry.dataUri;
              logDebug(
                `buildManifest: used cached dataURI for ${originalUrl.substring(0, 60)}`,
              );
            } else {
              replacement = originalUrl;
              logDebug(
                `buildManifest: no bytes; CDN fallback for ${originalUrl.substring(0, 60)}`,
              );
            }
            return { blobUrl, replacement };
          },
        ),
      );

      for (const sub of ocrSubs) {
        if (!sub) continue;
        const escaped = sub.blobUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        apiSafe = apiSafe.replace(new RegExp(escaped, "g"), sub.replacement);
        manifest.push({ url: sub.blobUrl, replacement: sub.replacement });
      }
    }

    // -------------------------------------------------------------------
    // Step 2: Chemistry RDKit renders via mathpix-mmd-preview's
    // chemistryBlobUrlMap (CDN_URL → { blobUrl, fingerprint }).
    //
    // Unlike Step 1, the chemistry blob URLs typically do NOT appear in
    // the MMD textbox — the editor holds CDN URLs throughout, and only
    // the rendered preview DOM swaps to blob URLs visually. The fix:
    // walk the chemistry map; for each CDN URL that appears in the MMD
    // AND has a cached blob URL, fetch the blob bytes and embed.
    // -------------------------------------------------------------------
    const mmdPreview =
      typeof window.getMathPixMMDPreview === "function"
        ? window.getMathPixMMDPreview()
        : null;
    const chemMap = mmdPreview?.chemistryBlobUrlMap;
    if (chemMap && chemMap.size > 0) {
      const chemSubs = await Promise.all(
        Array.from(chemMap.entries()).map(async ([cdnUrl, chemEntry]) => {
          const blobUrl = chemEntry?.blobUrl;
          if (!blobUrl) return null;
          if (!apiSafe.includes(cdnUrl)) return null;
          try {
            this._encodeMemo ??= new Map();
            let replacement = this._encodeMemo.get(cdnUrl);
            if (replacement === undefined) {
              const blob = await fetch(blobUrl).then((r) => r.blob());
              if (!blob || blob.size === 0) return null;
              replacement = await encodeBestDataURI(blob, allowedEncoders);
              this._encodeMemo.set(cdnUrl, replacement);
              logDebug(
                `buildManifest: embedded chemistry RDKit bytes for ${cdnUrl.substring(0, 60)} (${replacement.length} chars)`,
              );
            } else {
              logDebug(
                `buildManifest: chemistry cache hit for ${cdnUrl.substring(0, 60)}`,
              );
            }
            return { cdnUrl, replacement };
          } catch (chemErr) {
            logWarn(
              `buildManifest: chemistry embed failed for ${cdnUrl.substring(0, 60)}; preserving CDN URL`,
              chemErr,
            );
            return null;
          }
        }),
      );

      for (const sub of chemSubs) {
        if (!sub) continue;
        const escaped = sub.cdnUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        apiSafe = apiSafe.replace(new RegExp(escaped, "g"), sub.replacement);
        manifest.push({ url: sub.cdnUrl, replacement: sub.replacement });
      }
    }

    // -------------------------------------------------------------------
    // Step 3: User-added images.
    //
    // Any blob URLs still present in apiSafe after Step 1 are user-added
    // uploads — their originalUrl IS the blob URL (created at upload via
    // URL.createObjectURL). Prefer encode-from-blob; fall back to the
    // cached dataURI the registry stored at add time.
    // -------------------------------------------------------------------
    if (this.imageRegistry && apiSafe.includes("blob:")) {
      const blobUrlRegex = /blob:https?:\/\/[^\s)}"\\]+/g;
      const matches = [...apiSafe.matchAll(blobUrlRegex)];
      const seen = new Set();
      const userAddedSubs = [];

      for (const match of matches) {
        const blobUrl = match[0];
        if (seen.has(blobUrl)) continue;
        seen.add(blobUrl);

        const images = this.imageRegistry.getAllImages();
        const entry = images.find((img) => img.originalUrl === blobUrl);
        if (!entry) {
          logWarn(
            `buildManifest: unresolvable blob URL: ${blobUrl.substring(0, 60)}…`,
          );
          continue;
        }

        let replacement;
        if (entry.blob instanceof Blob && entry.blob.size > 0) {
          try {
            replacement = await this._encodeCached(
              entry.id,
              entry.blob,
              allowedEncoders,
            );
            logDebug(
              `buildManifest: embedded user-added bytes for ${entry.id}`,
            );
          } catch (encodeError) {
            replacement = entry.dataUri;
            if (!replacement) {
              logWarn(
                `buildManifest: user-added encode failed and no cached dataURI for ${entry.id}`,
                encodeError,
              );
              continue;
            }
          }
        } else if (entry.dataUri) {
          replacement = entry.dataUri;
          logDebug(
            `buildManifest: used cached dataURI for user-added ${entry.id}`,
          );
        } else {
          logWarn(
            `buildManifest: user-added image ${entry.id} has neither blob nor dataUri`,
          );
          continue;
        }

        userAddedSubs.push({ blobUrl, replacement });
      }

      for (const sub of userAddedSubs) {
        const escaped = sub.blobUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        apiSafe = apiSafe.replace(new RegExp(escaped, "g"), sub.replacement);
        manifest.push({ url: sub.blobUrl, replacement: sub.replacement });
      }
    }

    return manifest;
  };

  /**
   * Replay a recorded substitution manifest against the original MMD.
   *
   * Uses the SAME regex-escape and global replace the pre-P1b method applied,
   * in the SAME order the manifest records, so the output is byte-for-byte
   * identical to the original single-pass embedding.
   *
   * @param {string} mmdContent - the original MMD (the unmutated input)
   * @param {Array<{url: string, replacement: string}>} manifest - ordered
   *   substitutions from buildManifest
   * @returns {string} MMD with each recorded substitution applied in order
   */
  proto.applyManifest = function (mmdContent, manifest) {
    let apiSafe = mmdContent;
    for (const { url, replacement } of manifest) {
      const escaped = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      apiSafe = apiSafe.replace(new RegExp(escaped, "g"), replacement);
    }
    return apiSafe;
  };

  /**
   * Estimate the convert payload's byte size after image embedding, without
   * committing the embedded string anywhere downstream.
   *
   * Shares getMMDForAPI's exact path: build the ordered substitution manifest,
   * replay it against the MMD, and measure the result. Measuring the replayed
   * output (rather than predicting it from a raw-MMD occurrence count) keeps the
   * estimate byte-identical to the convert gate's own new Blob([...]).size,
   * including the cascade where a later step's URL exists only after an earlier
   * step has run. The size returned equals
   *   Blob([textMMD]).size + sum over images of (dataURIbytes - URLbytes) * occurrences
   * but that sum is realised by the replay, so occurrences and ordering match
   * the gate by construction rather than by a re-derived count.
   *
   * The encode is the cost; it lives in buildManifest (P3 will cache it).
   * Building and measuring the string is light and runs on the auto-save debounce.
   *
   * @param {string} mmdContent - the MMD to size
   * @param {Array<string>} [selectedFormats] - formats for this convert; drives
   *   pickEncoders inside buildManifest. Optional.
   * @returns {Promise<number>} projected convert-payload size in bytes (0 for
   *   empty input, matching getMMDForAPI's early return)
   */
  proto._estimateConvertSize = async function (mmdContent, selectedFormats) {
    if (!mmdContent) return 0;
    const manifest = await this.buildManifest(mmdContent, selectedFormats);
    const embedded = this.applyManifest(mmdContent, manifest);
    const size = new Blob([embedded]).size;
    logDebug(
      `_estimateConvertSize: ${size} bytes (${manifest.length} substitution(s))`,
    );
    return size;
  };

  // ---------------------------------------------------------------------
  // Convert-size encode cache (P3)
  //
  // _estimateConvertSize calls buildManifest on every auto-save debounce,
  // which would re-encode every embedded image each tick. This per-instance
  // memo caches each image's encoded dataURI by stable identity so repeat
  // ticks skip the encode — and, for chemistry, the network fetch. Keys:
  // registry entry id for OCR and user-added images; CDN URL for chemistry
  // renders (one CDN URL is one fixed molecule render, so its bytes are
  // stable). Only SUCCESSFUL encodes are stored, so a failed encode falls
  // back exactly as before and is never memoised. The memo is instance-
  // scoped and lazily created, so each restorer (and each test stand-in)
  // owns its own and it clears with the instance.
  // ---------------------------------------------------------------------

  /**
   * Return the memoised encoded dataURI for `key`, or encode `blob` once and
   * cache it. The encoder's throw propagates so the caller's existing
   * fallback path runs unchanged and no fallback is memoised.
   *
   * ⚠️ **The memo key is `key` ALONE — `allowedEncoders` is not part of it.**
   * On a hit the cached dataURI is returned whatever encoder list the caller
   * asked for, so the FIRST call for a given key decides the codec for every
   * later call. Measured 27 July 2026, not inferred: `_encodeCached(k, blob,
   * ["jpeg"])` then `_encodeCached(k, blob, ["png"])` returns the JPEG both
   * times, on a blob where the two encoders demonstrably differ.
   *
   * **This is currently harmless, for exactly one reason:** `pickEncoders`
   * has only ONE possible return value while `ENABLE_WEBP_EMBEDDING` is
   * `false` — measured across `undefined`, `[]` and every convert format, it
   * returns `["png","jpeg"]` every time. With no second encoder set in play,
   * a key collision cannot change an outcome.
   *
   * **It stops being harmless the moment `ENABLE_WEBP_EMBEDDING` flips to
   * `true`,** where `pickEncoders` returns two distinct sets: `["png","jpeg"]`
   * for docx/pptx and `["png","jpeg","webp"]` for html/pdf/md/zips. Then, in
   * one session:
   *
   *   convert to `html`  -> image encoded as WebP, memoised under entry.id
   *   convert to `docx`  -> memo HIT -> **docx receives a WebP dataURI**
   *
   * — which is precisely what FORMATS_SUPPORTING_WEBP exists to prevent. The
   * fix when that day comes is to include the encoder set in the key (e.g.
   * `${key}|${allowedEncoders.join(",")}`), not to drop the memo. See the
   * matching warning on ENABLE_WEBP_EMBEDDING in mathpix-config.js.
   *
   * A caller that needs a codec rule of its own must NOT share this memo —
   * see `_createScormImageResolver` in session-restorer-scorm-export.js,
   * which keeps its own local map for that reason.
   *
   * @param {string} key - stable identity (registry id or CDN URL)
   * @param {Blob} blob - source bytes to encode on a miss
   * @param {Array<string>} allowedEncoders - from pickEncoders. Honoured on a
   *   MISS only; ignored on a hit (see the warning above).
   * @returns {Promise<string>} encoded dataURI
   */
  proto._encodeCached = async function (key, blob, allowedEncoders) {
    if (key == null) {
      // No stable identity — do not cache (keyless images would collide).
      return encodeBestDataURI(blob, allowedEncoders);
    }
    this._encodeMemo ??= new Map();
    if (this._encodeMemo.has(key)) {
      logDebug(`_encodeCached: hit for ${String(key).substring(0, 60)}`);
      return this._encodeMemo.get(key);
    }
    const dataUri = await encodeBestDataURI(blob, allowedEncoders);
    this._encodeMemo.set(key, dataUri);
    return dataUri;
  };

  /**
   * Evict one image's memoised encode by key. Called by swapImage (bytes
   * changed) and deleteImage (image removed). Safe before the memo exists.
   * @param {string} key - the registry id (or CDN URL) to drop
   */
  proto._invalidateEncode = function (key) {
    this._encodeMemo?.delete(key);
  };

  /**
   * Estimate the convert payload size AND split it into embedded-image bytes
   * versus text, in a single counting replay of the manifest. The breakdown
   * surfaces the actionable number ("images 9.2 MB") near or over the limit.
   *
   * The replay mirrors applyManifest exactly — same order, same escape, same
   * global replace — but counts how many times each url is actually replaced,
   * so the image tally is replay-aware and stays consistent with the gate
   * total even in the cascade case (a url that exists only after an earlier
   * step has run). total therefore equals _estimateConvertSize, and
   * imageBytes + textBytes === total by construction. Only data: replacements
   * are image bytes; a CDN-fallback url is text, not embedded image data.
   *
   * @param {string} mmdContent - the MMD to size
   * @param {Array<string>} [selectedFormats] - formats; drives buildManifest
   * @returns {Promise<{total:number, imageBytes:number, textBytes:number}>}
   */
  proto._estimateConvertSizeBreakdown = async function (
    mmdContent,
    selectedFormats,
  ) {
    if (!mmdContent) return { total: 0, imageBytes: 0, textBytes: 0 };
    const manifest = await this.buildManifest(mmdContent, selectedFormats);
    let embedded = mmdContent;
    let imageBytes = 0;
    for (const { url, replacement } of manifest) {
      const escaped = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      let count = 0;
      embedded = embedded.replace(new RegExp(escaped, "g"), () => {
        count += 1;
        return replacement;
      });
      // data: replacements are embedded image bytes; the dataURI is ASCII so
      // its character length equals its UTF-8 byte length. A CDN-fallback url
      // is text and contributes nothing to the image tally.
      if (replacement.startsWith("data:")) {
        imageBytes += replacement.length * count;
      }
    }
    const total = new Blob([embedded]).size;
    return { total, imageBytes, textBytes: total - imageBytes };
  };

  // The projection enters the "close" band at this fraction of the limit, so
  // the indicator warns before Convert would fail. Tune here if needed.
  const CONVERT_SIZE_CLOSE_FRACTION = 0.9;

  /**
   * Classify a projected size against the limit: "under", "close" (at or above
   * 90% and below the limit), or "over" (at or above the limit). Pure; the
   * caller supplies the limit via _getConvertSizeLimit so the band and the
   * gate share one boundary.
   * @param {number} total - projected bytes
   * @param {number} limit - limit in bytes
   * @returns {"under"|"close"|"over"}
   */
  proto._convertSizeBand = function (total, limit) {
    if (total >= limit) return "over";
    if (total >= limit * CONVERT_SIZE_CLOSE_FRACTION) return "close";
    return "under";
  };

  // =========================================================================
  // POST-STAGE-6 GHOST-PURGE RETIREMENT (Finding 5 of stage-6-planning-decisions.md)
  //
  // The two helpers below replace the hand-rolled markdown-only ghost-purge
  // loops that used to live at proto.loadZIPContents and proto.applyRecoveredSession
  // in session-restorer-sessions.js. They consolidate the work that used to be
  // done by ad-hoc regex scans + removeImage(id) calls into the Stage 6 Phase 1
  // pattern: registry.buildFromMMD(cdnMMD) for set-diff, then the Q3 four-step
  // cleanup for external state.
  //
  // Three locked-as-improvement gains over the old loops:
  //   - Handles \includegraphics references as well as markdown ![](url). The
  //     old loops used markdown-only regex; entries referenced via includegraphics
  //     would be wrongly purged on session restore. See Group C, Case C4.
  //   - Performs the full Q3 four-step cleanup (blob revocation, imageBlobUrlMap
  //     trim, Cache API removal). The old loops called removeImage(id) only and
  //     leaked both Cache API entries and imageBlobUrlMap entries indefinitely.
  //     See Group C, Cases C1/C2 assertions on removedCacheKeys / blobMap.size.
  //   - Detects and adds MMD-referenced images that aren't in the registry. The
  //     old loops had no add path. See Group C, Case C3.
  //
  // The retirement keeps cleanup at session-load time (no trigger-point shift):
  // moving it to manager-open would mean updateManageImagesButtonState sees the
  // wrong count between session-load and first-manager-open. The replacement is
  // implementation-pattern only.
  // =========================================================================

  /**
   * Translate blob URLs back to their CDN form using imageBlobUrlMap.
   * Walks the map and substitutes each blobUrl back to its originalUrl in the
   * MMD string. User-added images and any blob URL not present in the map pass
   * through unchanged.
   *
   * Used by the post-Stage-6 ghost-purge retirement at proto.loadZIPContents
   * and proto.applyRecoveredSession (session-restorer-sessions.js): the registry's
   * IDs are hash(originalUrl + lineNumber) computed against CDN form, so any
   * MMD passed to registry.buildFromMMD must be translated to CDN form first
   * or every entry lands in setDiff.removed (the Phase 2b discovery from
   * stage-6-planning-decisions.md Finding 10).
   *
   * Sibling helpers carrying the same regex-escape vocabulary (see F-E in
   * pre-stage-7-discoveries-stage6-post-close-audit.md):
   *   - MathPixImageManagerUI._translateBlobUrlsToCdn (manager-side, identical
   *     shape, used in _reconcileOnOpen Phase A).
   *   - proto.getMMDForAPI Step 1 (this file, kept inline because Step 2 composes
   *     with user-added dataURI embedding).
   * Drift risk on the regex-escape pattern is real but small — fix one, fix all.
   *
   * @param {string} mmd - Live MMD content (may contain blob URLs)
   * @returns {string} MMD with restorer-substituted blob URLs reversed to CDN form
   * @private
   */
  proto._translateBlobUrlsToCdnForMMD = function (mmd) {
    if (!mmd || !this.imageBlobUrlMap || this.imageBlobUrlMap.size === 0) {
      return mmd;
    }

    let result = mmd;
    for (const [cdnUrl, blobUrl] of this.imageBlobUrlMap) {
      if (!cdnUrl || !blobUrl) continue;
      const escaped = blobUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      result = result.replace(new RegExp(escaped, "g"), cdnUrl);
    }
    return result;
  };

  /**
   * Per-entry cleanup for entries returned in buildFromMMD's setDiff.removed.
   * Implements Q3's mandatory four-step ordering (per
   * stage-6-planning-decisions.md). Adapted from deleteImage's cleanup block
   * (lines 1062-1091 of this file) minus the user-initiated extras (no undo
   * push, no auto-save, no display refresh — those belong to interactive
   * delete, not reconcile).
   *
   * Step 1 MUST run before Step 2: the CDN-mapped lookup in Step 1 uses
   * imageBlobUrlMap.get(entry.originalUrl), and Step 2 removes that map entry.
   * Flipping the order makes the lookup miss.
   *
   * Mirror of MathPixImageManagerUI._cleanupRemovedEntries (manager-side, Stage 6
   * Phase 2) — same four-step ordering, same null guards, same per-entry try/catch.
   * Collaborator access differs by file: this restorer-side helper reads
   * this.imageBlobUrlMap / this.imageFilenameMap / this._removeCachedImage
   * directly (it IS the restorer), whereas the manager's reference reaches
   * through this.restorer.* indirection.
   *
   * Cache-recovery fidelity note (F-K of
   * pre-stage-7-discoveries-stage6-post-close-audit.md): the isUserAdded
   * predicate below intentionally omits source === "cache-recovery" to
   * mirror the manager's reference exactly. Cache-recovery entries store
   * their blob URL in originalUrl (no imageBlobUrlMap key), so they leak the
   * blob URL through Step 3 if they ever land in setDiff.removed. This is a
   * pre-existing bug in the reference pattern, deferred to Stage 7 for a
   * coordinated fix across both helpers — DO NOT widen the predicate here
   * alone, that would create a fidelity gap.
   *
   * @param {Object[]} removedClones - Entry clones from setDiff.removed
   *   (full clones via buildFromMMD's Phase 3 snapshot, blob field excluded)
   * @returns {Promise<void>}
   * @private
   */
  proto._cleanupBuildFromMMDRemoved = async function (removedClones) {
    if (!Array.isArray(removedClones) || removedClones.length === 0) return;

    for (const entry of removedClones) {
      try {
        // Step 1: Resolve blobUrl FIRST (before Step 2's map.delete invalidates the lookup).
        const isUserAdded =
          entry.source === "user-upload" || entry.status === "user-added";
        const blobUrl = isUserAdded
          ? entry.originalUrl
          : this.imageBlobUrlMap?.get(entry.originalUrl);

        // Step 2: Remove from imageBlobUrlMap (CDN-mapped entries only).
        if (
          !isUserAdded &&
          entry.originalUrl &&
          this.imageBlobUrlMap &&
          this.imageBlobUrlMap.has(entry.originalUrl)
        ) {
          this.imageBlobUrlMap.delete(entry.originalUrl);
        }

        // Step 3: Revoke the blob URL — guard against revoking CDN URLs.
        if (
          blobUrl &&
          typeof blobUrl === "string" &&
          blobUrl.startsWith("blob:")
        ) {
          URL.revokeObjectURL(blobUrl);
        }

        // Step 4 (retired, VS-1): the Cache API entry is deliberately KEPT.
        // Both callers are version switches (loadZIPContents and
        // applyRecoveredSession). The registry entry leaves because the chosen
        // version does not show the picture, but the bytes belong to the
        // version that does, and switching back resolves them from the cache
        // by id. A person's own Delete still removes the entry: that goes
        // through deleteImage and the manager, not through this helper.
      } catch (err) {
        logWarn(
          `_cleanupBuildFromMMDRemoved: error cleaning up entry ${entry?.id}:`,
          err,
        );
      }
    }

    logInfo(
      `_cleanupBuildFromMMDRemoved: completed for ${removedClones.length} entries`,
    );
  };

  /**
   * Get MMD content safe for localStorage storage.
   * Like getMMDForAPI(), reverses blob→CDN for OCR images.
   * Unlike getMMDForAPI(), uses compact placeholders for user-added images
   * instead of embedding full data URIs (which would blow localStorage quota).
   *
   * Placeholder format: [user-image:img-usr-xxxxxxxx]
   * These are resolved back to blob URLs on session recovery.
   *
   * @param {string} mmdContent - MMD with blob URLs
   * @returns {string} MMD safe for localStorage (no blob URLs, no large data URIs)
   */
  proto.getMMDForStorage = function (mmdContent) {
    if (!mmdContent) return mmdContent;

    let storageSafe = mmdContent;

    // Step 1: Reverse blob URLs to CDN URLs for OCR images (same as getMMDForAPI)
    if (this.imageBlobUrlMap && this.imageBlobUrlMap.size > 0) {
      for (const [originalUrl, blobUrl] of this.imageBlobUrlMap) {
        if (!blobUrl) {
          logWarn(
            `getMMDForStorage: skipping undefined blobUrl for ${originalUrl}`,
          );
          continue;
        }
        const escapedBlobUrl = blobUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const regex = new RegExp(escapedBlobUrl, "g");
        storageSafe = storageSafe.replace(regex, originalUrl);
      }
    }

    // Step 2: Replace user-added image blob URLs with compact placeholders
    if (this.imageRegistry && storageSafe.includes("blob:")) {
      const blobUrlRegex = /blob:https?:\/\/[^\s)}"\\]+/g;
      storageSafe = storageSafe.replace(blobUrlRegex, (blobUrl) => {
        const images = this.imageRegistry.getAllImages();
        const entry = images.find((img) => img.originalUrl === blobUrl);
        if (entry) {
          // Include filename for cross-session fallback lookup (IDs change between sessions)
          const fnEntry = this.imageFilenameMap?.[entry.id];
          const suffix = fnEntry?.filename ? `|${fnEntry.filename}` : "";
          return `[user-image:${entry.id}${suffix}]`;
        }
        // Item 2 — distinguish an EXPECTED stale-snapshot blob (case a) from a
        // GENUINE unreversible live blob (case b) before warning.
        //
        // getMMDForStorage is called with snapshots as `mmdContent` (undo/redo
        // entries, baseline, original) as well as the live `current`. A blob can
        // strand here because a swap revoked the pre-swap blob and overwrote its
        // map mapping (CDN→new): that OLD blob survives in older snapshots but is
        // no longer reversible — and that is the working-as-designed outcome, not
        // a failure (the durable copy is the ZIP, not localStorage).
        //
        // The reliable signal (confirmed empirically — re-swap-proof, and the
        // mmdReference/user-replaced signal was refuted) is the LIVE document:
        // `this.restoredSession.currentMMD` — NOT the `mmdContent`/`storageSafe`
        // being processed. If the stranded blob is NOT present in the live
        // document, it is a stale snapshot artifact → downgrade to debug.
        //
        // Fail-toward-warn (load-bearing): downgrade ONLY when currentMMD is a
        // string AND does not contain the blob. Anything else — currentMMD
        // missing/non-string, or the blob IS live in it — keeps the warning, so
        // genuine corruption is never silenced.
        const liveMMD = this.restoredSession?.currentMMD;
        const isStaleSnapshotArtifact =
          typeof liveMMD === "string" && !liveMMD.includes(blobUrl);
        if (isStaleSnapshotArtifact) {
          logDebug(
            `getMMDForStorage: stale snapshot blob (not in live document), reversed to CDN — expected: ${blobUrl.substring(0, 60)}…`,
          );
        } else {
          logWarn(
            `getMMDForStorage: unresolvable blob URL: ${blobUrl.substring(0, 60)}…`,
          );
        }
        return blobUrl;
      });
    }

    return storageSafe;
  };

  /**
   * Rewrite MMD content for ZIP storage.
   * Converts blob URLs to relative paths (images/filename.jpg)
   * that correspond to files in the ZIP's /images/ folder.
   *
   * Handles three URL types:
   *  1. OCR images (original + swapped) — via imageBlobUrlMap reverse lookup
   *  2. User-added images — blob URL is the originalUrl in registry
   *
   * @param {string} mmdContent - MMD with blob URLs
   * @returns {string} MMD with relative image paths
   */
  proto.rewriteMMDForZIP = function (mmdContent) {
    if (!mmdContent) return mmdContent;
    let rewritten = mmdContent;
    let replacementCount = 0;

    // Step 1: OCR images (original + swapped) via imageBlobUrlMap
    if (this.imageBlobUrlMap?.size > 0 && this.imageFilenameMap) {
      for (const [cdnUrl, blobUrl] of this.imageBlobUrlMap) {
        const imageId = this._findImageIdByCdnUrl(cdnUrl);
        if (imageId && this.imageFilenameMap[imageId]?.filename) {
          const relativePath = `images/${this.imageFilenameMap[imageId].filename}`;
          const before = rewritten;
          rewritten = rewritten.replaceAll(blobUrl, relativePath);
          if (rewritten !== before) replacementCount++;
        }
      }
    }

    // Step 2: User-added images — blob URL is the originalUrl in registry
    if (this.imageRegistry && rewritten.includes("blob:")) {
      const allImages = this.imageRegistry.getAllImages();
      for (const img of allImages) {
        if (img.source === "user-upload" || img.status === "user-added") {
          if (img.originalUrl?.startsWith("blob:")) {
            // Generate filename if missing from the map (shared with the
            // add path, which records one at add time since VS-1)
            if (!this.imageFilenameMap?.[img.id]?.filename) {
              const filename = this._ensureUserImageFilename(img);
              logInfo(
                `rewriteMMDForZIP: generated filename "${filename}" for ${img.id}`,
              );
            }

            const relativePath = `images/${this.imageFilenameMap[img.id].filename}`;
            const before = rewritten;
            rewritten = rewritten.replaceAll(img.originalUrl, relativePath);
            if (rewritten !== before) replacementCount++;
          }
        }
      }
    }

    // Safety check: warn if any blob URLs survived
    if (rewritten.includes("blob:")) {
      logWarn("rewriteMMDForZIP: some blob URLs could not be resolved");
    }

    logInfo(
      `rewriteMMDForZIP: rewrote ${replacementCount} image URL(s) to relative paths`,
    );
    return rewritten;
  };

  /**
   * Make sure a user-added image has a file name on record (VS-1).
   *
   * The name is the key the Cache API's secondary lookup and the stored
   * placeholder (`[user-image:id|name]`) both use, so it has to exist when the
   * picture is ADDED, not only when a ZIP is later saved. Returns the existing
   * name when the map already has one; otherwise generates
   * `<document>-image-<n>.<ext>`, unique within the map, and records it in the
   * same shape rewriteMMDForZIP has always used.
   *
   * @param {Object} entry - Registry entry (needs id, mimeType, originalUrl)
   * @returns {string|null} The file name, or null when there is no entry id
   * @private
   */
  proto._ensureUserImageFilename = function (entry) {
    if (!entry || !entry.id) return null;
    if (!this.imageFilenameMap) {
      this.imageFilenameMap = {};
    }

    const existing = this.imageFilenameMap[entry.id]?.filename;
    if (existing) return existing;

    const ext =
      entry.mimeType === "image/png"
        ? ".png"
        : entry.mimeType === "image/webp"
          ? ".webp"
          : ".jpg";
    const docBaseName = (
      this.restoredSession?.source?.filename || "document"
    ).replace(/\.[^/.]+$/, "");

    // Start after existing entries; step past any name already taken
    const inUse = new Set(
      Object.values(this.imageFilenameMap)
        .map((mapEntry) => mapEntry?.filename)
        .filter(Boolean),
    );
    let counter = Object.keys(this.imageFilenameMap).length + 1;
    let filename = `${docBaseName}-image-${counter}${ext}`;
    while (inUse.has(filename)) {
      counter++;
      filename = `${docBaseName}-image-${counter}${ext}`;
    }

    this.imageFilenameMap[entry.id] = {
      filename: filename,
      url: entry.originalUrl,
      downloaded: true,
      status: "user-added",
    };
    return filename;
  };

  /**
   * Find image ID by CDN URL from the registry.
   * @param {string} cdnUrl - CDN URL to look up
   * @returns {string|null} Image ID or null
   * @private
   */
  proto._findImageIdByCdnUrl = function (cdnUrl) {
    if (!this.imageRegistry) return null;
    const allImages = this.imageRegistry.getAllImages();
    const match = allImages.find((img) => img.originalUrl === cdnUrl);
    return match ? match.id : null;
  };

  /**
   * Rewrite relative image paths (images/filename.jpg) to blob URLs
   * for display. Used when loading edits from ZIP that were saved
   * with relative paths (Phase 8H.3).
   *
   * @param {string} mmdContent - MMD with relative image paths
   * @returns {string} MMD with blob URLs for display
   */
  proto.rewriteRelativePathsToBlobUrls = function (mmdContent) {
    if (!mmdContent || !this.imageFilenameMap || !this.imageBlobUrlMap) {
      return mmdContent;
    }

    let rewritten = mmdContent;
    let replacementCount = 0;

    for (const [imageId, mapEntry] of Object.entries(this.imageFilenameMap)) {
      if (!mapEntry?.filename) continue;

      const relativePath = `images/${mapEntry.filename}`;
      if (!rewritten.includes(relativePath)) continue;

      // Find blob URL for this image
      let blobUrl = null;
      const registryEntry = this.imageRegistry?.getImage(imageId);

      if (registryEntry) {
        if (
          registryEntry.source === "user-upload" ||
          registryEntry.status === "user-added"
        ) {
          // User-added: originalUrl may be a stale blob URL from a previous session.
          // Check if extraction already created a blob URL (via imageBlobUrlMap)
          const existingBlobUrl = this.imageBlobUrlMap.get(
            registryEntry.originalUrl,
          );

          if (existingBlobUrl) {
            // Reuse the blob URL from extraction — avoids orphaned duplicates.
            // Discovery 23 — restore-time housekeeping: replaceImage would
            // flip status to "user-replaced", but this is bookkeeping that
            // refreshes the persisted URL from the just-extracted ZIP, not
            // a user-initiated replacement.
            blobUrl = existingBlobUrl;
            this.imageRegistry.syncOriginalUrlForRestore(imageId, blobUrl);
            logInfo(
              `rewriteRelativePathsToBlobUrls: reused extraction blob URL for user-added image ${imageId}`,
            );
          } else if (registryEntry.blob instanceof Blob) {
            // Fallback: create a fresh blob URL from extracted blob data.
            // Same housekeeping rationale as above — see Discovery 23.
            blobUrl = URL.createObjectURL(registryEntry.blob);
            this.objectURLs.push(blobUrl);
            this.imageRegistry.syncOriginalUrlForRestore(imageId, blobUrl);
            logInfo(
              `rewriteRelativePathsToBlobUrls: created fresh blob URL for user-added image ${imageId}`,
            );
          } else {
            // No blob data — fall back to originalUrl (may or may not work)
            blobUrl = registryEntry.originalUrl;
            logWarn(
              `rewriteRelativePathsToBlobUrls: no blob data for user-added image ${imageId}, using originalUrl`,
            );
          }
        } else {
          // OCR image: look up in imageBlobUrlMap
          blobUrl = this.imageBlobUrlMap.get(registryEntry.originalUrl);
        }
      }

      if (blobUrl) {
        rewritten = rewritten.replaceAll(relativePath, blobUrl);
        replacementCount++;
      } else {
        logWarn(
          `rewriteRelativePathsToBlobUrls: no blob URL for ${imageId} (${relativePath})`,
        );
      }
    }

    if (replacementCount > 0) {
      logInfo(
        `rewriteRelativePathsToBlobUrls: resolved ${replacementCount} relative path(s) to blob URLs`,
      );
    }
    return rewritten;
  };

  /**
   * Reconcile recovered MMD content with the current image registry.
   * Handles two patterns from localStorage-stored content:
   *  1. [user-image:xxx] placeholders (Phase 8H.3) — resolve from registry or remove
   *  2. Data URIs (legacy, pre-Phase 8H.3) — create registry entries, convert to blob URLs
   *
   * @param {string} mmdContent - Recovered MMD content
   * @returns {string} MMD with blob URLs for all resolvable images
   */
  proto.reconcileRecoveredImages = function (mmdContent, cachedImages = null) {
    if (!mmdContent) return mmdContent;
    let reconciled = mmdContent;
    let resolvedCount = 0;
    let removedCount = 0;

    // Pattern 1: Resolve [user-image:xxx] or [user-image:xxx|filename.jpg] placeholders
    const placeholderRegex =
      /\[user-image:(img-usr-[a-f0-9]+)(?:\|([^\]]+))?\]/g;
    reconciled = reconciled.replace(
      placeholderRegex,
      (match, imageId, filename) => {
        // Try direct ID lookup first (same session)
        let entry = this.imageRegistry?.getImage(imageId);

        // Fallback: search by filename across registry (cross-session, IDs differ)
        if (!entry && filename && this.imageFilenameMap) {
          for (const [id, mapEntry] of Object.entries(this.imageFilenameMap)) {
            if (mapEntry?.filename === filename) {
              entry = this.imageRegistry?.getImage(id);
              if (entry) {
                logInfo(
                  `reconcileRecoveredImages: resolved ${imageId} via filename fallback "${filename}" → ${id}`,
                );
                break;
              }
            }
          }
        }

        if (entry) {
          // Image found — resolve to blob URL
          if (entry.originalUrl?.startsWith("blob:")) {
            // For user-added images, the originalUrl may be stale (from a previous session
            // or from registry.json in the ZIP). Create a fresh blob URL from extracted data.
            if (
              (entry.source === "user-upload" ||
                entry.status === "user-added") &&
              entry.blob instanceof Blob
            ) {
              const freshBlobUrl = URL.createObjectURL(entry.blob);
              this.objectURLs.push(freshBlobUrl);
              // Look up the actual ID used in the registry (may differ from placeholder ID)
              const actualId = entry.id;
              // Discovery 23 — restore-time housekeeping: this branch
              // refreshes a stale persisted blob URL from the just-extracted
              // ZIP blob. replaceImage would wrongly flip status to
              // "user-replaced"; this is bookkeeping, not user replacement.
              this.imageRegistry.syncOriginalUrlForRestore(
                actualId,
                freshBlobUrl,
              );
              logInfo(
                `reconcileRecoveredImages: created fresh blob URL for ${actualId}`,
              );
              resolvedCount++;
              return freshBlobUrl;
            }
            resolvedCount++;
            return entry.originalUrl;
          }
          const blobUrl = this.imageBlobUrlMap?.get(entry.originalUrl);
          if (blobUrl) {
            resolvedCount++;
            return blobUrl;
          }
        }

        // Phase 9 Feature 2: Try Cache API before removing
        if (cachedImages && cachedImages.size > 0) {
          const cachedBlob =
            cachedImages.get(imageId) ||
            (filename ? cachedImages.get(filename) : null);

          if (cachedBlob) {
            const cachedBlobUrl = URL.createObjectURL(cachedBlob);
            this.objectURLs.push(cachedBlobUrl);

            // Re-register in image registry if available
            if (this.imageRegistry) {
              const recoveredEntry = this.imageRegistry.addImage({
                originalUrl: cachedBlobUrl,
                blob: cachedBlob,
                mimeType: cachedBlob.type || "image/jpeg",
                fileSize: cachedBlob.size,
                source: "cache-recovery",
              });
              if (recoveredEntry) {
                // VS-1: the recovered entry has a NEW id. Record a file name
                // for it (the one the placeholder carried, else a generated
                // one) so the next stored placeholder carries it, and make sure
                // the bytes sit under that name. Filename key only: an id key
                // per recovery would duplicate the bytes on every switch.
                if (filename) {
                  if (!this.imageFilenameMap) this.imageFilenameMap = {};
                  this.imageFilenameMap[recoveredEntry.id] = {
                    filename: filename,
                    url: recoveredEntry.originalUrl,
                    downloaded: true,
                    status: "user-added",
                  };
                }
                this._cacheImageByFilename(
                  this._ensureUserImageFilename(recoveredEntry),
                  cachedBlob,
                );
                logInfo(
                  `reconcileRecoveredImages: recovered ${imageId} from Cache API as ${recoveredEntry.id}`,
                );
              }
            }

            resolvedCount++;
            return cachedBlobUrl;
          }
        }

        // Image not in registry or cache — remove the reference
        logWarn(
          `reconcileRecoveredImages: placeholder ${imageId}${filename ? " (" + filename + ")" : ""} not resolvable — removing`,
        );
        removedCount++;
        return "";
      },
    );

    // Pattern 2: Handle legacy data URIs in image syntax
    // Match ![...](data:image/...;base64,...) patterns
    const dataUriImageRegex =
      /!\[([^\]]*)\]\((data:image\/[^;]+;base64,[^)]+)\)/g;
    let dataUriMatch;
    const dataUriReplacements = [];

    while ((dataUriMatch = dataUriImageRegex.exec(reconciled)) !== null) {
      const fullMatch = dataUriMatch[0];
      const altText = dataUriMatch[1];
      const dataUri = dataUriMatch[2];

      // Check if this data URI image is already in the registry
      const allImages = this.imageRegistry?.getAllImages() || [];
      const existingEntry = allImages.find((img) => img.dataUri === dataUri);

      if (existingEntry) {
        // Already known — resolve to blob URL
        let blobUrl = existingEntry.originalUrl?.startsWith("blob:")
          ? existingEntry.originalUrl
          : this.imageBlobUrlMap?.get(existingEntry.originalUrl);
        if (blobUrl) {
          dataUriReplacements.push({
            fullMatch,
            replacement: `![${altText}](${blobUrl})`,
          });
          resolvedCount++;
        }
      } else if (this.imageRegistry) {
        // Unknown data URI — create blob and registry entry
        try {
          const mimeMatch = dataUri.match(/^data:(image\/[^;]+);base64,/);
          const mimeType = mimeMatch ? mimeMatch[1] : "image/png";
          const base64Data = dataUri.split(",")[1];
          const byteChars = atob(base64Data);
          const byteArray = new Uint8Array(byteChars.length);
          for (let i = 0; i < byteChars.length; i++) {
            byteArray[i] = byteChars.charCodeAt(i);
          }
          const blob = new Blob([byteArray], { type: mimeType });
          const blobUrl = URL.createObjectURL(blob);
          this.objectURLs.push(blobUrl);

          const addedEntry = this.imageRegistry.addImage({
            originalUrl: blobUrl,
            mimeType: mimeType,
            fileSize: blob.size,
            blob: blob,
            dataUri: dataUri,
            mmdReference: `![${altText}](${blobUrl})`,
          });

          if (addedEntry) {
            dataUriReplacements.push({
              fullMatch,
              replacement: `![${altText}](${blobUrl})`,
            });
            resolvedCount++;
            logInfo(
              `reconcileRecoveredImages: created registry entry ${addedEntry.id} from data URI`,
            );
          }
        } catch (err) {
          logWarn(
            `reconcileRecoveredImages: failed to process data URI: ${err.message}`,
          );
        }
      }
    }

    // Apply data URI replacements (done separately to avoid regex interference)
    for (const { fullMatch, replacement } of dataUriReplacements) {
      reconciled = reconciled.replace(fullMatch, replacement);
    }

    if (resolvedCount > 0 || removedCount > 0) {
      logInfo(
        `reconcileRecoveredImages: resolved ${resolvedCount}, removed ${removedCount} image reference(s)`,
      );
    }
    return reconciled;
  };

  // =========================================================================
  // FI-9e: THE SWAP LEDGER — undo and redo bring a swapped picture back
  // =========================================================================
  // Both undo systems store document TEXT only. A swap changes the picture's
  // blob URL inside that text, so undoing the text alone left the registry,
  // the card and the file name on the new picture, and (before FI-9e) pointed
  // the text at a URL the swap had revoked. The ledger keeps, per picture, every
  // state a swap has put it in, keyed by that state's blob URL. After any undo
  // or redo, one reconcile step reads which URL the text now holds and puts the
  // registry, the blob map, the file-name map, the cache and the card back to
  // that state, without pushing an undo step.

  // Arm B: a swap whose bytes are not the type the file name's extension says
  // takes the extension of its bytes. Switched off only by the proof plants.
  const FI9E_RENAME = true;
  // FI-29b: the ledger carries each picture's TikZ code. Switched off only by the proof plants.
  const FI29B_TIKZ = true;
  // FI-32d: the ledger carries each picture's "Text in the image" list. Switched off only by the proof plants.
  const FI32D_TEXT_LIST = true;
  const SWAP_EXTENSIONS = Object.freeze({
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
  });

  /**
   * The swap ledger: image id -> states (each keyed by its blob URL). Tied to
   * the registry it was built for, so a new session starts with an empty one.
   * @returns {Map<string, Object[]>}
   * @private
   */
  proto._swapLedgerMap = function () {
    if (!this._swapLedger || this._swapLedger.registry !== this.imageRegistry) {
      this._swapLedger = { registry: this.imageRegistry, states: new Map() };
    }
    return this._swapLedger.states;
  };

  /** Forget every recorded swap (a stored version or a fresh archive replaced the state). @private */
  proto._resetSwapLedger = function () {
    this._swapLedger = null;
  };

  /**
   * The blob URL the document holds for a picture right now.
   * @param {Object} entry - registry entry
   * @returns {string|null}
   * @private
   */
  proto._currentSwapUrl = function (entry) {
    if (!entry) return null;
    if (entry.source === "user-upload" || entry.status === "user-added") {
      return entry.originalUrl || null;
    }
    return this.imageBlobUrlMap.get(entry.originalUrl) || entry.originalUrl || null;
  };

  /**
   * Everything the swap changes for one picture, as it is now.
   * @param {string} imageId
   * @returns {Object|null} null when the picture is not in the registry
   * @private
   */
  proto._captureSwapState = function (imageId) {
    const entry = this.imageRegistry?.getImage(imageId);
    if (!entry) return null;
    const named = this.imageFilenameMap?.[imageId];
    // FI-29b: the TikZ code this picture holds, so an undo then a redo brings it back.
    // Kept only when it is the code made for the swap digest (or, with no digest,
    // whatever the registry carries); anything else is stale and is not carried.
    const swapDigest = this._swapDigests?.[imageId] || null;
    const code = typeof entry.tikzSource === "string" ? entry.tikzSource : null;
    const codeFor = typeof entry.tikzSourceFor === "string" ? entry.tikzSourceFor : null;
    const carriesCode = code !== null && codeFor !== null && (!swapDigest || swapDigest === codeFor);
    return {
      tikzSource: carriesCode ? code : null,
      tikzSourceFor: carriesCode ? codeFor : null,
      // FI-32d: the "Text in the image" list, so an undo brings back lines a split removed.
      textInImage: typeof entry.textInImage === "string" ? entry.textInImage : "",
      textInImageSource: entry.textInImageSource === undefined ? null : entry.textInImageSource,
      blobUrl: this._currentSwapUrl(entry),
      blob: entry.blob instanceof Blob ? entry.blob : null,
      dataUri: entry.dataUri || null,
      mimeType: entry.mimeType,
      fileSize: entry.fileSize,
      dimensions: entry.dimensions || null,
      digest: this._swapDigests?.[imageId] || null,
      filenameEntry: named ? { ...named } : null,
    };
  };

  /** Record a state in the ledger, replacing an earlier record of the same blob URL. @private */
  proto._recordSwapState = function (imageId, state) {
    if (!state || !state.blobUrl) return;
    const ledger = this._swapLedgerMap();
    const states = ledger.get(imageId) || [];
    const at = states.findIndex((s) => s.blobUrl === state.blobUrl);
    if (at >= 0) states[at] = state;
    else states.push(state);
    ledger.set(imageId, states);
    // Released with the session (file-registration revokes objectURLs), never at swap time.
    const url = state.blobUrl;
    if (url.startsWith("blob:") && !this.objectURLs.includes(url)) {
      this.objectURLs.push(url);
    }
  };

  /**
   * The file-name entry a swap leaves behind: the same name, with the extension
   * of the new bytes when the old extension names a different type (Arm B).
   * A picked file is never re-encoded: its own type wins.
   * @param {string} imageId
   * @param {string} mimeType - type of the new bytes
   * @returns {Object|null}
   * @private
   */
  proto._filenameEntryForSwap = function (imageId, mimeType) {
    const current = this.imageFilenameMap?.[imageId];
    if (!current) return null;
    const kept = { ...current };
    const ext = SWAP_EXTENSIONS[mimeType];
    if (!FI9E_RENAME || !current.filename || !ext) return kept;

    const found = /\.([A-Za-z0-9]+)$/.exec(current.filename);
    const currentExt = found ? found[1].toLowerCase().replace("jpeg", "jpg") : "";
    if (currentExt === ext) return kept;

    const base = found ? current.filename.slice(0, -found[0].length) : current.filename;
    const taken = new Set(
      Object.entries(this.imageFilenameMap)
        .filter(([otherId]) => otherId !== imageId)
        .map(([, other]) => other?.filename)
        .filter(Boolean),
    );
    let name = `${base}.${ext}`;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}.${ext}`;
    kept.filename = name;
    return kept;
  };

  /**
   * Put one picture into a recorded state: registry, blob map, file-name map,
   * the Cache API and the display layer. The one function both a swap and a
   * reconcile use, so the two cannot drift. Does not touch the document text,
   * the undo stacks or the card.
   * @param {string} imageId
   * @param {Object} state - from _captureSwapState / a swap
   * @param {string|null} previousUrl - the URL the document held before
   * @private
   */
  proto._applySwapState = function (imageId, state, previousUrl) {
    const entry = this.imageRegistry.getImage(imageId);
    const user = entry.source === "user-upload" || entry.status === "user-added";
    const previousName = this.imageFilenameMap?.[imageId]?.filename || null;

    const replaceData = {
      blob: state.blob,
      dataUri: state.dataUri,
      mimeType: state.mimeType,
      fileSize: state.fileSize,
      dimensions: state.dimensions,
    };
    // A user-added picture's originalUrl IS the blob URL in the document.
    if (user) replaceData.originalUrl = state.blobUrl;
    this.imageRegistry.replaceImage(imageId, replaceData);
    this._invalidateEncode(imageId);

    // An OCR picture keeps its CDN URL as originalUrl; the map points it at the blob.
    if (!user) this.imageBlobUrlMap.set(entry.originalUrl, state.blobUrl);

    if (this.imageFilenameMap && state.filenameEntry) {
      this.imageFilenameMap[imageId] = { ...state.filenameEntry };
    }

    if (previousUrl && previousUrl !== state.blobUrl && this.isDisplayCollapsed && this.displayLayer) {
      this.displayLayer.updateUrl(previousUrl, state.blobUrl);
    }

    // The Cache API: drop the old name's entry, cache the bytes under the new one.
    const nextName = this.imageFilenameMap?.[imageId]?.filename || null;
    this._removeCachedImage(imageId, previousName);
    this._cacheImage(imageId, nextName, state.blob);

    this._swapDigests = { ...(this._swapDigests || {}) };
    if (state.digest) {
      this._swapDigests[imageId] = state.digest;
      this._cacheSwapImage(imageId, state.digest, state.blob);
    } else {
      delete this._swapDigests[imageId];
    }

    // FI-19a: report the digest of the bytes the picture holds now, so TikZ code
    // made for them is confirmed (undo then redo keeps it). No digest (the
    // original picture after an undo) leaves it marked changed. The registry
    // drops stale code at the next save, never here.
    this.imageRegistry.notePictureDigest?.(imageId, state.digest);

    // FI-29b: a state captured by _captureSwapState carries the picture's code (or
    // none). Put it back, tied to the digest it was made for, so undo then redo
    // keeps "Edit this drawing". A swap's own "after" state has no such keys and
    // leaves the code as the swap path set it.
    if (FI29B_TIKZ && "tikzSource" in state) {
      const registry = this.imageRegistry;
      if (typeof state.tikzSource === "string" && typeof state.tikzSourceFor === "string") {
        registry.setTikzSource?.(imageId, state.tikzSource, state.tikzSourceFor);
      } else {
        registry.clearTikzSource?.(imageId);
      }
    }

    // FI-32d: the same for the "Text in the image" list, through the registry's own setter.
    // A state without the key (a swap with no list change) leaves the list alone.
    if (FI32D_TEXT_LIST && "textInImage" in state && typeof state.textInImage === "string") {
      this.imageRegistry.updateTextInImage?.(imageId, state.textInImage, state.textInImageSource);
    }
  };

  /**
   * FI-19a: after a restore, check each picture's carried TikZ code against the
   * bytes the picture holds now. Digests the Blob with the same `_digestBlob` the
   * swap marker uses (one algorithm) and tells the registry, which keeps code on
   * a match and drops it at the next save otherwise. A picture with no Blob is
   * marked changed, so a file-less entry cannot keep code. Never drops by itself.
   * @returns {Promise<number>} how many pictures were checked
   * @private
   */
  proto._verifyTikzDigests = async function () {
    const registry = this.imageRegistry;
    if (!registry || typeof registry.notePictureDigest !== "function") return 0;

    let checked = 0;
    for (const entry of registry.getAllImages()) {
      if (typeof entry.tikzSourceFor !== "string") continue;
      const digest = entry.blob instanceof Blob ? await this._digestBlob(entry.blob) : null;
      registry.notePictureDigest(entry.id, digest);
      checked++;
    }
    return checked;
  };

  /**
   * After an undo or a redo: for every swapped picture, find which recorded
   * state the document's text now holds, and put the picture back to that
   * state. Pushes no undo step. A no-op when no swap has been made.
   * @returns {boolean} true when at least one picture was put back
   * @private
   */
  proto._reconcileSwapLedger = function () {
    const ledger = this._swapLedgerMap();
    const mmd = this.restoredSession?.currentMMD;
    if (ledger.size === 0 || typeof mmd !== "string" || !this.imageRegistry) {
      return false;
    }

    let changed = false;
    for (const [imageId, states] of ledger) {
      const entry = this.imageRegistry.getImage(imageId);
      if (!entry) continue;

      const held = this._currentSwapUrl(entry);
      const target = states.find((s) => s.blobUrl && mmd.includes(s.blobUrl));
      if (!target || target.blobUrl === held) continue;

      // Refresh the record of the state being left (the manager adds the new
      // file's display name to the map after the swap returns).
      const leaving = this._captureSwapState(imageId);
      if (leaving) this._recordSwapState(imageId, leaving);

      this._applySwapState(imageId, target, held);
      changed = true;
    }

    if (changed) {
      const manager = window.MathPixImageManagerUI?.getInstance?.();
      if (manager && typeof manager.refresh === "function") manager.refresh();
      logInfo("FI-9e: swapped pictures put back to match the document after undo/redo");
    }
    return changed;
  };

  // =========================================================================
  // PHASE 8H.1: IMAGE MANAGEMENT — SWAP / ADD / DELETE
  // =========================================================================

  // FI-32a: typed text placed straight after a picture's whole block.
  const MMD_LINE_BREAK = "\n";

  /**
   * FI-32a: the document text with `text` put on its own lines straight after
   * the whole block of the picture `entry`: after the picture line, or after the
   * closing line of the figure wrapper (which carries any caption) when the
   * picture sits in one. Never inside the wrapper. The long-description appendix
   * is not touched: the picture is found by its own reference in the body.
   * The result differs from the input by the inserted lines only.
   *
   * @param {string} mmd - Working document text
   * @param {Object} entry - Registry entry of the picture
   * @param {string} text - Text to insert, ready-made (the caller decides the maths delimiters)
   * @returns {string|null} The new document text, or null when the picture's block is not found
   */
  proto._mmdWithTextAfterPicture = function (mmd, entry, text) {
    const serialiser = window.MathPixAltTextMMDSerialiser;
    if (!serialiser || typeof mmd !== "string" || !entry) return null;

    const found = serialiser.findImage(mmd, entry, this.imageBlobUrlMap);
    if (!found.found) return null;

    const lines = mmd.split(MMD_LINE_BREAK);
    const figure = serialiser.detectFigureContext(lines, found.lineIndex);
    const blockEnd = figure.inFigure ? figure.endIndex : found.lineIndex;

    const before = lines.slice(0, blockEnd + 1);
    const after = lines.slice(blockEnd + 1);
    const textLines = text.split(MMD_LINE_BREAK);

    let inserted;
    if (after.length === 0) {
      // The picture block ends the document: a blank line, then the text.
      inserted = before.concat([""], textLines);
    } else if (after[0] === "") {
      // The usual blank separator follows: the text goes after it, with its own blank line.
      inserted = before.concat([""], textLines, [""], after.slice(1));
    } else {
      inserted = before.concat([""], textLines, [""], after);
    }
    return inserted.join(MMD_LINE_BREAK);
  };

  /**
   * FI-32a: put typed text (for example maths) straight after a picture's whole
   * block in the working document, as one undo step.
   *
   * Returns false, with a warning and no change and no undo step, when the
   * picture or its block is not found or the text is empty.
   *
   * @param {string} imageId - Registry image ID
   * @param {string} mmdText - Text to insert, ready-made
   * @returns {boolean} true when the text was inserted
   */
  proto.insertAfterImage = function (imageId, mmdText) {
    if (typeof mmdText !== "string" || mmdText.trim() === "") {
      logWarn(`insertAfterImage: no text to insert for ${imageId}`);
      return false;
    }
    const entry = this.imageRegistry?.getImage(imageId);
    this._takeInTyping(); // LT-15
    const current = this.restoredSession?.currentMMD;
    if (!entry || typeof current !== "string") {
      logWarn(`insertAfterImage: image ${imageId} not found`);
      return false;
    }
    const next = this._mmdWithTextAfterPicture(current, entry, mmdText);
    if (next === null) {
      logWarn(`insertAfterImage: no block found for ${imageId} in the document`);
      return false;
    }

    this.pushToUndoStack(current);
    this.restoredSession.currentMMD = next;
    this.loadMMDContent(
      this.restoredSession.currentMMD,
      this.restoredSession.originalMMD,
    );
    this.updateSessionStatus("modified");
    this.scheduleAutoSave(this.restoredSession.currentMMD);
    logInfo(`Text inserted after image ${imageId}`);
    return true;
  };

  /** LT-13a: why replaceLines wrote nothing. */
  const REPLACE_REFUSALS = Object.freeze({
    NO_SESSION: "no session",
    EMPTY: "the new text is empty",
    NOT_EXPECTED: "the text there is not what was expected",
    UNCHANGED: "nothing would change",
    NUMBERING: "the folded document numbers its lines differently",
  });

  /**
   * LT-13a: the working text as the editor holds it NOW. restoredSession's copies are written 300 ms after a keystroke,
   * so they can lack what has just been typed.
   * @returns {string|null}
   * @private
   */
  proto._editorTextNow = function () {
    const area = this.elements?.mmdEditorTextarea;
    if (!area) return null;
    if (this.isDisplayCollapsed && this.displayLayer?.hasActiveMappings()) {
      return this.displayLayer.expand(area.value);
    }
    return area.value;
  };

  /**
   * LT-15: take in typing that is still waiting for its 300 ms copy or its save, before the text is changed from
   * the session's copy. The text from before the typing keeps an undo level of its own and currentMMD becomes what
   * the editor holds. With no typing waiting, nothing is touched. The waiting save is left to run, so a change that
   * then fails loses nothing; a change that succeeds arms its own save, which replaces it.
   * @private
   */
  proto._takeInTyping = function () {
    const typedFrom = this._typingBaseMMD;
    if (typedFrom === undefined || !this.restoredSession) return;
    const typed = this._editorTextNow();
    if (typeof typed !== "string") return;

    clearTimeout(this.previewDebounce); // its callback would put this text back over the change
    this._typingBaseMMD = undefined;
    if (typedFrom !== typed) this.pushToUndoStack(typedFrom);
    this.restoredSession.currentMMD = typed;
    if (this.isDisplayCollapsed) this.restoredSession.workingMMD = typed;
  };

  /**
   * LT-13a: replace lines firstLine to lastLine of the working text (1-based) with newText, as one undo step, and keep
   * any line's link to the page. A refusal writes nothing: no undo step, no save, no event. Says and shows nothing.
   *
   * @param {number} firstLine
   * @param {number} lastLine
   * @param {string} expectedText - what those lines are expected to hold now, joined by "\n"
   * @param {string} newText - the lines to put there
   * @returns {{ written: boolean, reason: (string|null) }} reason is one of REPLACE_REFUSALS when written is false
   */
  proto.replaceLines = function (firstLine, lastLine, expectedText, newText) {
    const refuse = (reason) => {
      logInfo(`replaceLines wrote nothing: ${reason}`);
      return { written: false, reason };
    };
    const current = this.restoredSession ? this._editorTextNow() : null;
    if (typeof current !== "string") return refuse(REPLACE_REFUSALS.NO_SESSION);
    if (typeof newText !== "string" || newText.trim() === "") return refuse(REPLACE_REFUSALS.EMPTY);

    const lines = current.split(MMD_LINE_BREAK);
    const inRange =
      Number.isInteger(firstLine) && Number.isInteger(lastLine) &&
      firstLine >= 1 && lastLine >= firstLine && lastLine <= lines.length;
    const toLines = (text) => String(text).replace(/\r\n/g, MMD_LINE_BREAK);
    if (!inRange || typeof expectedText !== "string" ||
        lines.slice(firstLine - 1, lastLine).join(MMD_LINE_BREAK) !== toLines(expectedText)) {
      return refuse(REPLACE_REFUSALS.NOT_EXPECTED);
    }
    const replacement = toLines(newText);
    if (replacement === toLines(expectedText)) return refuse(REPLACE_REFUSALS.UNCHANGED);

    // Folded pictures: folding can drop a line break inside a picture command, and then a line number read from the
    // working text is not the same line here. With no typing waiting, the two must count the same.
    const working = this.restoredSession.workingMMD;
    if (this.isDisplayCollapsed && this._typingBaseMMD === undefined && typeof working === "string" &&
        working.split(MMD_LINE_BREAK).length !== lines.length) {
      return refuse(REPLACE_REFUSALS.NUMBERING);
    }

    const newLines = replacement.split(MMD_LINE_BREAK);
    const next = [...lines.slice(0, firstLine - 1), ...newLines, ...lines.slice(lastLine)].join(MMD_LINE_BREAK);

    // The typing timers hold the text from before this edit; neither may land on top of it.
    clearTimeout(this.previewDebounce);
    clearTimeout(this.autoSaveTimer);
    this._pendingAutoSave = null;
    // Typing still waiting for its save keeps an undo level of its own.
    this._takeInTyping();
    this.pushToUndoStack(current);

    this.restoredSession.currentMMD = next;
    this.loadMMDContent(next, this.restoredSession.originalMMD);
    try {
      window.MathPixLineTieStore?.keepThroughEdit?.(current, next, {
        startLine: firstLine,
        endLine: lastLine,
        lineCount: newLines.length,
      });
    } catch (tiesError) {
      logWarn("replaceLines: the line links could not be kept:", tiesError);
    }
    this.hasUnsavedChanges = true;
    this.updateSessionStatus("modified");
    this.markConfidenceAsStale?.();
    this.scheduleAutoSave(next);
    logInfo(`Lines ${firstLine} to ${lastLine} replaced`);
    return { written: true, reason: null };
  };

  /**
   * Replace an existing image with a new file.
   *
   * @param {string} imageId - Registry image ID
   * @param {Object} fileData - Processed file data from MathPixImageManagerUI.processFile()
   * @param {Blob} fileData.blob - Image blob
   * @param {string} fileData.blobUrl - Object URL for display
   * @param {string} fileData.dataUri - Base64 data URI for API/ZIP
   * @param {string} fileData.mimeType - MIME type
   * @param {number} fileData.fileSize - File size in bytes
   * @param {Object|null} fileData.dimensions - { width, height } or null
   * @param {Object} [options]
   * @param {string} [options.typesetAfter] - FI-32a: ready-made text to put straight
   *   after the picture's block in the SAME edit and the same single undo step.
   * @param {string} [options.textInImageAfter] - FI-32d: the picture's "Text in the image"
   *   list once those lines are typed in. Used only with a placed `typesetAfter`; carried by
   *   the swap's ledger states, so one undo restores the old list and a redo the new one.
   * @returns {Promise<boolean|undefined>} With `options.typesetAfter`, whether the text
   *   was inserted; undefined otherwise (as before).
   */
  proto.swapImage = async function (imageId, fileData, options = {}) {
    logInfo(`Swapping image: ${imageId}`);

    const entry = this.imageRegistry.getImage(imageId);
    if (!entry) {
      logError(`swapImage: image ${imageId} not found in registry`);
      throw new Error("Image not found in registry");
    }

    // Determine the old blob URL currently in the working MMD
    let oldBlobUrl = null;
    if (entry.source === "user-upload" || entry.status === "user-added") {
      // User-added: originalUrl IS the blob URL in the MMD
      oldBlobUrl = entry.originalUrl;
    } else {
      // OCR image: look up the blob URL from the map
      oldBlobUrl = this.imageBlobUrlMap.get(entry.originalUrl);
    }

    if (!oldBlobUrl) {
      logWarn(`swapImage: could not determine old blob URL for ${imageId}`);
      // Try originalUrl as fallback
      oldBlobUrl = entry.originalUrl;
    }

    // FI-9e: record the picture as it is before the swap (the state an undo
    // brings back). The old bytes are read now, while the old blob URL is alive.
    let before = this._captureSwapState(imageId); /*FI9E_LEDGER_BEFORE*/
    if (before && !before.blob && before.blobUrl) {
      try {
        before.blob = await (await fetch(before.blobUrl)).blob();
      } catch (fetchError) {
        logWarn(`swapImage: could not read the old picture for ${imageId}`, fetchError);
      }
    }

    // VS-3e: the same bytes under a key that names the swap, so two stored
    // versions that swap one picture differently each keep their own. The
    // digest is the marker the snapshot records; it must be known before the
    // auto-save below reads the snapshot.
    const swapDigest = await this._digestBlob(fileData.blob);

    // Push undo. LT-15: typing is taken in here, after the awaits above.
    this._takeInTyping();
    this.pushToUndoStack(this.restoredSession.currentMMD);

    // FI-9e: the swap's own state, and the file-name entry it leaves (Arm B:
    // the extension follows the new bytes' type).
    const after = {
      blobUrl: fileData.blobUrl,
      blob: fileData.blob,
      dataUri: fileData.dataUri,
      mimeType: fileData.mimeType,
      fileSize: fileData.fileSize,
      dimensions: fileData.dimensions,
      digest: swapDigest,
      filenameEntry: this._filenameEntryForSwap(imageId, fileData.mimeType),
    };

    // Registry, blob map, file-name map, cache, swap digest and display layer:
    // one function, shared with the undo/redo reconcile. (Phase 9 Feature 2 cache
    // update and the convert-size encode eviction live inside it.)
    this._applySwapState(imageId, after, oldBlobUrl);

    // Replace in working MMD
    if (oldBlobUrl && this.restoredSession?.currentMMD) {
      this.restoredSession.currentMMD =
        this.restoredSession.currentMMD.replaceAll(
          oldBlobUrl,
          fileData.blobUrl,
        );
    }

    // FI-32a: typed text straight after the picture, in this same edit (the
    // one undo step pushed above covers both).
    const typesetAfter = options?.typesetAfter;
    const wantsTypeset =
      typeof typesetAfter === "string" && typesetAfter.trim() !== "";
    let typesetInserted;
    if (wantsTypeset) {
      const withText = this._mmdWithTextAfterPicture(
        this.restoredSession.currentMMD,
        entry,
        typesetAfter,
      );
      typesetInserted = withText !== null;
      if (typesetInserted) {
        this.restoredSession.currentMMD = withText;
      } else {
        logWarn(`swapImage: no block found for ${imageId}; typesetAfter not inserted`);
      }
    }

    // FI-32d: the list the person keeps once the typed lines are in the document. Used only
    // with a placed typesetAfter, so a list is never shortened for text that is not there. It
    // goes into the swap's own "after" state, so a redo puts it back and an undo (the "before"
    // state) restores the old list.
    const listAfter = options?.textInImageAfter;
    if (FI32D_TEXT_LIST && typesetInserted === true && typeof listAfter === "string") {
      this.imageRegistry.updateTextInImage?.(imageId, listAfter);
      const kept = this.imageRegistry.getImage(imageId);
      after.textInImage = typeof kept?.textInImage === "string" ? kept.textInImage : listAfter;
      after.textInImageSource = kept?.textInImageSource === undefined ? null : kept.textInImageSource;

      // The document's own copy of the list (the long-description appendix) is written in the same
      // edit, so it agrees with the registry. Left alone, opening the Image Manager or reopening a
      // saved ZIP reads the old lines back over the shortened list. The appendix-only writer is the
      // one a save uses; it pushes no undo step (the one pushed above restores this text).
      const serialiser = window.MathPixAltTextMMDSerialiser;
      if (typeof serialiser?.writeAppendix === "function") {
        const written = serialiser.writeAppendix(this.restoredSession.currentMMD, this.imageRegistry);
        if (typeof written?.mmd === "string") this.restoredSession.currentMMD = written.mmd;
      } else {
        logWarn(`swapImage: appendix writer unavailable; the document's list for ${imageId} not updated`);
      }
    }

    // Refresh textarea/code/preview display
    this.loadMMDContent(
      this.restoredSession.currentMMD,
      this.restoredSession.originalMMD,
    );

    // FI-9e: the old blob URL is NOT revoked here any more. An undo puts the
    // document back on it, so it stays alive until the session closes (it is
    // among objectURLs, which file-registration revokes).
    /*FI9E_NO_REVOKE*/
    this._recordSwapState(imageId, before);
    this._recordSwapState(imageId, after);

    // Trigger auto-save
    this.updateSessionStatus("modified");
    this.scheduleAutoSave(this.restoredSession.currentMMD);

    // Screen reader announcement
    this.announceToScreenReader("Picture replaced successfully");
    logInfo(`Image ${imageId} swapped successfully`);

    // Phase 9 Feature 1C: Warn about unsaved image changes
    this.showImageSaveWarning();
    return typesetInserted;
  };

  /**
   * Add a new user-supplied image to the document.
   * Appends the image reference at the end of the MMD.
   *
   * @param {Object} fileData - Processed file data from MathPixImageManagerUI.processFile()
   */
  proto.addImageToDocument = async function (fileData) {
    logInfo("Adding new image to document");

    // Push undo
    this._takeInTyping(); // LT-15
    this.pushToUndoStack(this.restoredSession.currentMMD);

    // Build MMD reference before registry call so we can include it
    const mmdRef = `![](${fileData.blobUrl})`;

    // Add to registry with all data in one call (avoids replaceImage overwriting status)
    const addedEntry = this.imageRegistry.addImage({
      originalUrl: fileData.blobUrl,
      mimeType: fileData.mimeType,
      fileSize: fileData.fileSize,
      dimensions: fileData.dimensions,
      blob: fileData.blob,
      dataUri: fileData.dataUri,
      mmdReference: mmdRef,
    });

    if (!addedEntry) {
      logError("Failed to add image to registry");
      throw new Error("Failed to add image to registry");
    }

    // Phase 9 Feature 2: Cache for cross-session persistence
    // VS-1: record the file name now, so getMMDForStorage writes it into the
    // placeholder and the same name keys the cache's secondary lookup.
    const addedFilename = this._ensureUserImageFilename(addedEntry);
    this._cacheImage(addedEntry.id, addedFilename, fileData.blob);

    // Append to end of working MMD
    this.restoredSession.currentMMD += `\n\n${mmdRef}`;
    // If display collapsed, re-collapse entire document
    if (this.isDisplayCollapsed && this.displayLayer) {
      // Re-collapse will pick up the new image
      const { displayMMD } = this.displayLayer.collapseAll(
        this.restoredSession.currentMMD,
        this.imageRegistry,
      );
      // The display layer tracks the new mapping
      logDebug("Re-collapsed after add");
    }

    // Refresh display
    this.loadMMDContent(
      this.restoredSession.currentMMD,
      this.restoredSession.originalMMD,
    );

    // Show buttons now that images exist
    if (this.elements.collapseImagesBtn) {
      this.elements.collapseImagesBtn.hidden = false;
    }
    // Update manage button label (switches from "Add image" back to "Manage images")
    this.updateManageImagesButtonState();

    // Trigger auto-save
    this.updateSessionStatus("modified");
    this.scheduleAutoSave(this.restoredSession.currentMMD);

    // Screen reader announcement
    this.announceToScreenReader(
      "Picture added at end of document. Move to desired position in the text.",
    );
    logInfo(`Image ${addedEntry.id} added to document`);

    // Phase 9 Feature 1C: Warn about unsaved image changes
    this.showImageSaveWarning();
  };

  /**
   * LT-17: take one picture's entry out of the document's list of long descriptions, and change no other entry.
   * Not serialiser.writeAppendix: that rebuilds every entry from the registry and replaces everything to the end of
   * the document, so it takes back a description typed into another entry and drops anything added after the list.
   * An entry ends at the next entry. The last one ends where its description, as the list writer writes it, ends;
   * what follows that is the person's and is kept, above the list when other entries remain (below it, it would
   * read as theirs). A last description that was edited by hand ends at the next picture, or at the end.
   * The list's heading goes with the last entry. A picture with no entry: the text comes back as it was.
   *
   * @param {string} mmd
   * @param {Object} entry - the picture's registry entry, as it was before it was removed
   * @returns {string}
   * @private
   */
  proto._withoutListEntry = function (mmd, entry) {
    const serialiser = window.MathPixAltTextMMDSerialiser;
    const lines = String(mmd).split("\n");
    const isMarker = (line) => /<!--\s*img-desc:[^\s>]+\s*-->/.test(line);
    const isHeading = (line) => /^#{1,6}\s+\S/.test(line.trim());
    const start = lines.findIndex((line) => line.trim() === `<!-- img-desc:${entry.id} -->`);
    if (start < 0) return mmd;

    const blankEnds = (part) => {
      let from = 0;
      let to = part.length;
      while (from < to && part[from].trim() === "") from += 1;
      while (to > from && part[to - 1].trim() === "") to -= 1;
      return part.slice(from, to);
    };
    const next = lines.findIndex((line, i) => i > start && isMarker(line));
    if (next >= 0) return [...lines.slice(0, start), ...lines.slice(next)].join("\n");

    // The last entry: where does its own text end?
    const writtenEnd = () => {
      const heading = /^(#{1,6})\s/.exec((lines[start + 1] || "").trim());
      if (!heading || typeof serialiser?.demoteEntryHeadings !== "function" || !entry.longDescription) return -1;
      const expected = ["", ...serialiser.demoteEntryHeadings(entry.longDescription, heading[1].length).split("\n")];
      const listed = serialiser.writableTextInImage?.(entry);
      if (typeof listed === "string") {
        // null stands for a line matched by its shape: the list's marker and its heading
        expected.push("", null, "", null, "", ...listed.split("\n"));
      }
      while (expected.length && expected[expected.length - 1] !== null && expected[expected.length - 1].trim() === "") {
        expected.pop();
      }
      const first = start + 2;
      const same = expected.every((want, i) => {
        const line = lines[first + i];
        if (line === undefined) return false;
        return want === null ? line.trim() !== "" : line.trimEnd() === want.trimEnd();
      });
      return same ? first + expected.length : -1;
    };
    let end = writtenEnd();
    if (end < 0) {
      const picture = lines.findIndex((line, i) => i > start && /!\[[^\]]*\]\([^)]+\)|\\includegraphics/.test(line));
      end = picture >= 0 ? picture : lines.length;
    }

    const rest = blankEnds(lines.slice(end));
    // only the end of what comes before is tidied: the document's own first lines stay as they are
    const head = lines.slice(0, start);
    const trimEndBlanks = () => {
      while (head.length && head[head.length - 1].trim() === "") head.pop();
    };
    trimEndBlanks();
    if (!head.some(isMarker)) {
      if (head.length && isHeading(head[head.length - 1])) head.pop();
      trimEndBlanks();
      return (rest.length ? [...head, "", ...rest] : head).join("\n");
    }
    if (rest.length === 0) return head.join("\n");
    let listStart = head.findIndex(isMarker) - 1;
    while (listStart >= 0 && head[listStart].trim() === "") listStart -= 1;
    if (listStart < 0 || !isHeading(head[listStart])) listStart = head.findIndex(isMarker);
    return [...head.slice(0, listStart), ...rest, "", ...head.slice(listStart)].join("\n");
  };

  /**
   * Delete an image from the document.
   * Removes the MMD reference line, the registry entry and the picture's long description.
   *
   * @param {string} imageId - Registry image ID
   */
  proto.deleteImage = async function (imageId) {
    logInfo(`Deleting image: ${imageId}`);

    const entry = this.imageRegistry.getImage(imageId);
    if (!entry) {
      logError(`deleteImage: image ${imageId} not found in registry`);
      throw new Error("Image not found in registry");
    }

    // Determine the blob URL in the working MMD
    let blobUrl = null;
    if (entry.source === "user-upload" || entry.status === "user-added") {
      blobUrl = entry.originalUrl;
    } else {
      blobUrl = this.imageBlobUrlMap.get(entry.originalUrl);
    }

    // Push undo
    this._takeInTyping(); // LT-15
    this.pushToUndoStack(this.restoredSession.currentMMD);

    // Remove the MMD reference line
    if (blobUrl && this.restoredSession?.currentMMD) {
      // Match markdown image: ![...](blobUrl)
      const escapedUrl = blobUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const mdPattern = new RegExp(
        `\\n?!\\[[^\\]]*\\]\\(${escapedUrl}\\)\\n?`,
        "g",
      );
      this.restoredSession.currentMMD = this.restoredSession.currentMMD.replace(
        mdPattern,
        "\n",
      );

      // Also try LaTeX includegraphics pattern
      const latexPattern = new RegExp(
        `\\n?\\\\includegraphics(?:\\[[^\\]]*\\])?\\{${escapedUrl}\\}\\n?`,
        "g",
      );
      this.restoredSession.currentMMD = this.restoredSession.currentMMD.replace(
        latexPattern,
        "\n",
      );

      // Clean up any resulting double blank lines
      this.restoredSession.currentMMD = this.restoredSession.currentMMD.replace(
        /\n{3,}/g,
        "\n\n",
      );
    }

    // Remove from registry
    this.imageRegistry.removeImage(imageId);
    // LT-17: its long description leaves the document's list in the same undo step.
    if (this.restoredSession?.currentMMD) {
      this.restoredSession.currentMMD = this._withoutListEntry(this.restoredSession.currentMMD, entry);
    }
    // Convert-size encode cache: image removed, so drop any memoised dataURI
    // for its id to prevent a stale embed in a later estimate.
    this._invalidateEncode(imageId);

    // Remove from blob map if applicable
    if (entry.source !== "user-upload" && entry.originalUrl) {
      this.imageBlobUrlMap.delete(entry.originalUrl);
    }

    // Phase 9 Feature 2: Remove from image cache
    const deleteFilename = this.imageFilenameMap?.[imageId]?.filename || null;
    this._removeCachedImage(imageId, deleteFilename);

    // If display collapsed, re-collapse
    if (this.isDisplayCollapsed && this.displayLayer) {
      const { displayMMD } = this.displayLayer.collapseAll(
        this.restoredSession.currentMMD,
        this.imageRegistry,
      );
      logDebug("Re-collapsed after delete");
    }

    // Refresh display
    this.loadMMDContent(
      this.restoredSession.currentMMD,
      this.restoredSession.originalMMD,
    );

    // Revoke blob URL
    if (blobUrl && blobUrl.startsWith("blob:")) {
      URL.revokeObjectURL(blobUrl);
    }

    // Update buttons based on remaining image count
    const hasImages = this.imageRegistry.getCount() > 0;
    if (this.elements.collapseImagesBtn) {
      this.elements.collapseImagesBtn.hidden = !hasImages;
    }
    // Manage button stays visible (label switches to "Add image" when empty)
    this.updateManageImagesButtonState();

    // Trigger auto-save
    this.updateSessionStatus("modified");
    this.scheduleAutoSave(this.restoredSession.currentMMD);

    // Screen reader announcement
    this.announceToScreenReader("Picture removed from document");
    logInfo(`Image ${imageId} deleted from document`);

    // Phase 9 Feature 1C: Warn about unsaved image changes
    this.showImageSaveWarning();
  };

  // =========================================================================
  // CACHE API IMAGE PERSISTENCE (Phase 9 Feature 2)
  // Relocated from session-restorer-sessions.js for cohesion — these methods
  // are called by extractAndRestoreImages, swapImage, addImageToDocument,
  // deleteImage, and reconcileRecoveredImages, all in this file.
  // =========================================================================

  /**
   * Check if the Cache API is available in this browser context.
   * @returns {boolean}
   * @private
   */
  proto._hasCacheAPI = function () {
    return typeof caches !== "undefined" && "open" in caches;
  };

  /**
   * Cache an image blob for cross-session persistence.
   * Stores under both image ID and filename for flexible lookup.
   * Fire-and-forget — failures are logged but do not block the caller.
   *
   * @param {string} imageId - Registry image ID (e.g. "img-usr-a1b2c3")
   * @param {string|null} filename - Original filename for secondary lookup
   * @param {Blob} blob - Image blob to cache
   * @private
   */
  proto._cacheImage = async function (imageId, filename, blob) {
    if (!this._hasCacheAPI() || !imageId || !blob) return;

    try {
      const cache = await caches.open("mathpix-user-images");
      const headers = { "Content-Type": blob.type || "image/jpeg" };

      // Primary key: image ID
      await cache.put(
        new Request(`/mathpix-images/id/${imageId}`),
        new Response(blob.slice(), { headers }),
      );

      // Secondary key: filename (for cross-session lookup where IDs differ)
      if (filename) {
        await cache.put(
          new Request(`/mathpix-images/fn/${filename}`),
          new Response(blob.slice(), { headers }),
        );
      }

      logDebug(
        `Cached image: ${imageId}${filename ? " (" + filename + ")" : ""}`,
      );
    } catch (error) {
      logWarn("Failed to cache image:", imageId, error);
    }
  };

  // Length of the swap marker: 128 bits of SHA-256, ample for a handful of
  // swaps per document, short enough to read in a cache key.
  const SWAP_DIGEST_HEX_LENGTH = 32;

  /**
   * Content digest of a blob (VS-3e): SHA-256, first 32 hex characters.
   * Deterministic, so identical bytes give one key. Null when the digest is
   * unavailable, in which case the swap is kept under the plain id key only.
   *
   * @param {Blob} blob
   * @returns {Promise<string|null>}
   * @private
   */
  proto._digestBlob = async function (blob) {
    try {
      if (!blob || typeof crypto === "undefined" || !crypto.subtle) return null;
      const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
      return Array.from(new Uint8Array(hash))
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, SWAP_DIGEST_HEX_LENGTH);
    } catch (error) {
      logWarn("Failed to digest swapped image:", error);
      return null;
    }
  };

  /**
   * Cache swapped bytes under the swap's own key (VS-3e), beside the plain id
   * key `_cacheImage` writes for the newest swap. Fire-and-forget.
   *
   * @param {string} imageId - Registry image ID
   * @param {string} digest - from `_digestBlob`
   * @param {Blob} blob
   * @private
   */
  proto._cacheSwapImage = async function (imageId, digest, blob) {
    if (!this._hasCacheAPI() || !imageId || !digest || !blob) return;

    try {
      const cache = await caches.open("mathpix-user-images");
      await cache.put(
        new Request(`/mathpix-images/id/${imageId}/${digest}`),
        new Response(blob.slice(), {
          headers: { "Content-Type": blob.type || "image/jpeg" },
        }),
      );
    } catch (error) {
      logWarn("Failed to cache swapped image:", imageId, error);
    }
  };

  /**
   * Is there a cached entry under this image id? (VS-1)
   * Fails toward "no entry" on any error, so the caller writes as it always did.
   *
   * @param {string} imageId - Registry image ID
   * @returns {Promise<boolean>}
   * @private
   */
  proto._hasCachedImage = async function (imageId) {
    if (!this._hasCacheAPI() || !imageId) return false;

    try {
      const cache = await caches.open("mathpix-user-images");
      const hit = await cache.match(new Request(`/mathpix-images/id/${imageId}`));
      return !!hit;
    } catch (error) {
      logWarn("Failed to check cached image:", imageId, error);
      return false;
    }
  };

  /**
   * Cache an image blob under its filename key only (VS-1).
   * Used when an image is recovered from the cache under a new id: the id key
   * would duplicate the bytes on every recovery, and the placeholder now
   * carries the file name that resolves it. Idempotent (overwrites the key).
   *
   * @param {string} filename - File name recorded for the image
   * @param {Blob} blob - Image blob to cache
   * @private
   */
  proto._cacheImageByFilename = async function (filename, blob) {
    if (!this._hasCacheAPI() || !filename || !blob) return;

    try {
      const cache = await caches.open("mathpix-user-images");
      await cache.put(
        new Request(`/mathpix-images/fn/${filename}`),
        new Response(blob.slice(), {
          headers: { "Content-Type": blob.type || "image/jpeg" },
        }),
      );
      logDebug(`Cached image by filename: ${filename}`);
    } catch (error) {
      logWarn("Failed to cache image by filename:", filename, error);
    }
  };

  /**
   * Remove a cached image by ID and optional filename.
   * Fire-and-forget — failures are logged but do not block the caller.
   *
   * @param {string} imageId - Registry image ID
   * @param {string|null} filename - Original filename (secondary key)
   * @private
   */
  proto._removeCachedImage = async function (imageId, filename) {
    if (!this._hasCacheAPI() || !imageId) return;

    try {
      const cache = await caches.open("mathpix-user-images");

      await cache.delete(new Request(`/mathpix-images/id/${imageId}`));
      if (filename) {
        await cache.delete(new Request(`/mathpix-images/fn/${filename}`));
      }

      logDebug(
        `Removed cached image: ${imageId}${filename ? " (" + filename + ")" : ""}`,
      );
    } catch (error) {
      logWarn("Failed to remove cached image:", imageId, error);
    }
  };

  /**
   * Pre-fetch all cached images into a synchronous lookup Map.
   * Used by reconcileRecoveredImages() to resolve placeholders without
   * making the regex callback async.
   *
   * @returns {Promise<Map<string, Blob>>} Map of imageId/filename → Blob
   * @private
   */
  proto._prefetchCachedImages = async function () {
    const map = new Map();
    if (!this._hasCacheAPI()) return map;

    try {
      const cache = await caches.open("mathpix-user-images");
      const keys = await cache.keys();

      for (const request of keys) {
        const url = new URL(request.url, location.origin).pathname;
        const idMatch = url.match(/\/mathpix-images\/id\/(.+)$/);
        const fnMatch = url.match(/\/mathpix-images\/fn\/(.+)$/);

        const response = await cache.match(request);
        if (!response) continue;

        const blob = await response.blob();
        if (idMatch) map.set(idMatch[1], blob);
        if (fnMatch) map.set(fnMatch[1], blob);
      }

      if (map.size > 0) {
        logInfo(`Pre-fetched ${map.size} cached image entries`);
      }
    } catch (error) {
      logWarn("Failed to pre-fetch cached images:", error);
    }

    return map;
  };

  // =========================================================================
  // VS-2: THE ZIP ORIGINAL IS THE ARCHIVE AS SAVED (GR-D3)
  // =========================================================================

  const ARCHIVE_IMAGE_MIME_TYPES = Object.freeze({
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif",
  });

  /**
   * Does this blob URL still resolve? A revoked URL fails the fetch.
   * @param {string} url
   * @returns {Promise<boolean>}
   * @private
   */
  proto._blobUrlHoldsBytes = async function (url) {
    if (typeof url !== "string" || !url.startsWith("blob:")) return false;
    try {
      const response = await fetch(url);
      await response.blob();
      return response.ok;
    } catch (error) {
      return false;
    }
  };

  /**
   * The archive's own bytes for one picture (VS-3e factor of the loops in
   * `_rebuildRegistryFromArchive` and `_restoreRegistryFromSnapshot`): the blob
   * extracted from this archive earlier when its URL still resolves (relink),
   * otherwise the kept archive's file (re-extract; the caller mints the URL).
   * Never reads the Cache API. Returns null when neither source is available.
   *
   * @param {Object} source
   * @param {Object} source.entry - registry entry (its originalUrl keys the held map)
   * @param {string} source.id - registry image id
   * @param {Map} source.archiveStore - id to {blobUrl, blob} from the last extraction
   * @param {Map} source.heldMap - CDN URL to blob URL as it stood before the rebuild
   * @param {Object|null} source.zip - loaded archive, or null
   * @param {string|null} source.zipPath - the picture's path in the archive, or null
   * @returns {Promise<{blob: Blob, blobUrl: string|null, kind: string}|null>}
   * @private
   */
  proto._resolveArchiveImageBytes = async function (source) {
    const { entry, id, archiveStore, heldMap, zip, zipPath } = source;
    const held = archiveStore.get(id);
    const mapped = entry.originalUrl ? heldMap.get(entry.originalUrl) : null;
    if (
      held &&
      mapped === held.blobUrl &&
      (await this._blobUrlHoldsBytes(held.blobUrl))
    ) {
      return { blob: held.blob, blobUrl: held.blobUrl, kind: "relinked" };
    }
    if (!zip || !zipPath) return null;

    const raw = await zip.files[zipPath].async("blob");
    const ext = zipPath.split(".").pop().toLowerCase();
    const blob =
      raw.type && raw.type !== "application/octet-stream"
        ? raw
        : new Blob([raw], {
            type: ARCHIVE_IMAGE_MIME_TYPES[ext] || "image/jpeg",
          });
    return { blob, blobUrl: null, kind: "reextracted" };
  };

  /**
   * Replace the live registry, the filename map and the blob-URL map with the
   * archive's own (VS-2). The registry object keeps its identity: fromJSON
   * clears and refills it, so every holder of the reference sees the archive's
   * entries and no ghost survives a swap or a delete.
   *
   * Pictures: an entry whose blob URL is still the one extracted from this
   * archive (the map holds exactly that URL, and it still resolves) is
   * re-linked. Any other entry (swapped, deleted, added since) is re-extracted
   * from the kept archive. Original bytes never come from the Cache API.
   *
   * @returns {Promise<{rebuilt: boolean, relinked: number, reextracted: number, errors: string[]}>}
   * @private
   */
  proto._rebuildRegistryFromArchive = async function () {
    const result = { rebuilt: false, relinked: 0, reextracted: 0, errors: [] };
    if (!this._rawZIPFile || !this.imageRegistry || typeof JSZip === "undefined") {
      return result;
    }

    try {
      const zip = await JSZip.loadAsync(this._rawZIPFile);
      const allFiles = Object.keys(zip.files);
      const registryPath = allFiles.find(
        (f) => f.endsWith("image-registry.json") && f.includes("metadata"),
      );
      if (!registryPath) return result;

      const registryData = JSON.parse(await zip.files[registryPath].async("text"));
      if (!Array.isArray(registryData.images) || registryData.images.length === 0) {
        return result;
      }

      const imageFiles = allFiles.filter(
        (f) => f.includes("images/") && !f.endsWith("/"),
      );
      if (imageFiles.length === 0) return result;

      const registry = this.imageRegistry;

      // What the live state holds now, read before it is replaced.
      const oldIds = registry.getAllImages().map((e) => e.id);
      const oldUrls = new Set();
      for (const e of registry.getAllImages()) {
        if (typeof e.originalUrl === "string" && e.originalUrl.startsWith("blob:")) {
          oldUrls.add(e.originalUrl);
        }
      }
      for (const url of this.imageBlobUrlMap.values()) oldUrls.add(url);
      const archiveStore = this._archiveImageUrls || new Map();

      // A debounced mirror write of the old state must not land after this.
      if (typeof registry._cancelMirrorWrite === "function") {
        registry._cancelMirrorWrite();
      }
      if (!registry.fromJSON(registryData)) {
        result.errors.push("fromJSON refused the archive registry");
        return result;
      }

      const filenameMap = registryData.filenameMap || {};
      this.imageFilenameMap = filenameMap;
      const heldMap = new Map(this.imageBlobUrlMap);
      const nextMap = new Map();
      const nextStore = new Map();

      for (const [imageId, mapEntry] of Object.entries(filenameMap)) {
        if (!mapEntry || !mapEntry.filename || !mapEntry.downloaded) continue;
        const entry = registry.getImage(imageId);
        const zipPath = imageFiles.find(
          (p) => p.split("/").pop() === mapEntry.filename,
        );
        if (!entry || !zipPath) continue;

        try {
          const resolved = await this._resolveArchiveImageBytes({
            entry,
            id: imageId,
            archiveStore,
            heldMap,
            zip,
            zipPath,
          });
          const blob = resolved.blob;
          let blobUrl = resolved.blobUrl;
          if (resolved.kind === "relinked") {
            result.relinked++;
          } else {
            blobUrl = URL.createObjectURL(blob);
            this.objectURLs.push(blobUrl);
            result.reextracted++;
          }

          if (entry.originalUrl) nextMap.set(entry.originalUrl, blobUrl);
          nextStore.set(imageId, { blobUrl, blob });
          registry.attachBlob(imageId, blob);

          if (entry.source === "user-upload" || entry.status === "user-added") {
            const dataUri = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(reader.result);
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(blob);
            });
            if (dataUri) registry.syncDataUriForRestore(imageId, dataUri);
          }
        } catch (imageError) {
          result.errors.push(`${imageId}: ${imageError.message}`);
        }
      }

      this.imageBlobUrlMap.clear();
      for (const [cdnUrl, blobUrl] of nextMap) {
        this.imageBlobUrlMap.set(cdnUrl, blobUrl);
      }
      this._archiveImageUrls = nextStore;
      // The ZIP original holds no swap, so no marker (and reads no swap key).
      this._swapDigests = {};
      this._resetSwapLedger?.();

      // FI-19a: check carried TikZ digests against the bytes just attached.
      await this._verifyTikzDigests?.();

      // Free what the old state held and the archive state does not use.
      const inUse = new Set(nextMap.values());
      for (const url of oldUrls) {
        if (typeof url === "string" && url.startsWith("blob:") && !inUse.has(url)) {
          URL.revokeObjectURL(url);
        }
      }
      for (const id of new Set([...oldIds, ...Object.keys(filenameMap)])) {
        this._invalidateEncode?.(id);
      }

      result.rebuilt = true;
      return result;
    } catch (error) {
      logWarn("_rebuildRegistryFromArchive failed:", error);
      result.errors.push(error.message);
      return result;
    }
  };

  // =========================================================================
  // VS-3b: THE PER-VERSION REGISTRY SNAPSHOT (GR-2 design section 7)
  // =========================================================================

  const REGISTRY_SNAPSHOT_VERSION = 1;

  // A URL that is dead after a reload (a blob URL) or that carries bytes (a
  // data URI). Matched on the URL shape, so prose in an alt text that merely
  // says "data:" is not touched.
  const SNAPSHOT_DEAD_URL_PATTERN = /blob:https?:|data:image\//i;

  // Pictures the person supplied, as opposed to those the archive extracted.
  const isUserSuppliedEntry = (entry) =>
    entry.status === "user-added" ||
    entry.source === "user-upload" ||
    entry.source === "cache-recovery";

  /**
   * The registry as one version stores it (VS-3b). `toJSON` plus the recorded
   * file name of each user-supplied or swapped picture, which `toJSON` does not
   * carry. No bytes and no data URIs (toJSON nulls them); no `stats`; no
   * context (GR-D4). A blob URL is dead after a reload, so it never leaves:
   * an archive original keeps its CDN `originalUrl` and gets its CDN
   * `mmdReference` back, a user picture stores both as null and the restore
   * mints a live URL from the cached bytes.
   *
   * Pure and deterministic: two calls with no change between give equal JSON.
   * (FI-19a: a save also drops TikZ code whose picture has changed, once; a
   * caller that only COMPARES passes `keepStale` so it drops nothing.)
   *
   * @param {Object} [options]
   * @param {boolean} [options.keepStale=false] - compare only: drop no stale TikZ code
   * @returns {{v: number, metadata: Object, images: Object[], filenames: Object}|null}
   * @private
   */
  proto._registrySnapshot = function (options = {}) {
    const registry = this.imageRegistry;
    if (!registry || typeof registry.toJSON !== "function") return null;

    if (!options.keepStale) registry.dropStaleTikz?.();
    const data = registry.toJSON();
    const filenames = {};

    const images = data.images.map((entry) => {
      const out = { ...entry };

      if (SNAPSHOT_DEAD_URL_PATTERN.test(out.originalUrl || "")) {
        out.originalUrl = null;
      }

      if (SNAPSHOT_DEAD_URL_PATTERN.test(out.mmdReference || "")) {
        const liveUrl = this.imageBlobUrlMap?.get(out.originalUrl);
        out.mmdReference =
          liveUrl && out.originalUrl
            ? out.mmdReference.replace(liveUrl, out.originalUrl)
            : null;
        if (SNAPSHOT_DEAD_URL_PATTERN.test(out.mmdReference || "")) {
          out.mmdReference = null;
        }
      }

      const named = this.imageFilenameMap?.[out.id];
      if (
        named?.filename &&
        (isUserSuppliedEntry(out) || out.status === "user-replaced")
      ) {
        filenames[out.id] = {
          filename: named.filename,
          status: named.status || out.status,
        };
      }

      return out;
    });

    // VS-3e: the swap marker of each picture whose bytes were swapped in this
    // version. Present only when there is one, so a snapshot with no swap is
    // byte-identical to those saved before the marker existed.
    const swaps = {};
    for (const out of images) {
      const digest = this._swapDigests?.[out.id];
      if (digest) swaps[out.id] = digest;
    }

    const snapshot = {
      v: REGISTRY_SNAPSHOT_VERSION,
      metadata: { ...data.metadata },
      images,
      filenames,
    };
    if (Object.keys(swaps).length > 0) snapshot.swaps = swaps;
    return snapshot;
  };

  /**
   * Why this value is not a usable snapshot, or null when it is (VS-3b).
   * @param {*} data
   * @returns {string|null}
   * @private
   */
  proto._invalidRegistrySnapshotReason = function (data) {
    if (!data || typeof data !== "object") return "snapshot is not an object";
    if (data.v !== REGISTRY_SNAPSHOT_VERSION) return "snapshot version not 1";
    if (!data.metadata || typeof data.metadata !== "object") {
      return "snapshot has no metadata";
    }
    if (!Array.isArray(data.images)) return "snapshot images is not an array";

    const seen = new Set();
    for (const image of data.images) {
      if (!image || typeof image !== "object") return "snapshot entry is not an object";
      if (typeof image.id !== "string" || image.id.length === 0) {
        return "snapshot entry has no id";
      }
      if (seen.has(image.id)) return "snapshot repeats an id";
      seen.add(image.id);
    }

    if (data.filenames !== undefined) {
      if (!data.filenames || typeof data.filenames !== "object") {
        return "snapshot filenames is not an object";
      }
      for (const named of Object.values(data.filenames)) {
        if (!named || typeof named.filename !== "string") {
          return "snapshot file name is not a string";
        }
      }
    }

    if (data.swaps !== undefined) {
      if (!data.swaps || typeof data.swaps !== "object") {
        return "snapshot swaps is not an object";
      }
      for (const digest of Object.values(data.swaps)) {
        if (typeof digest !== "string" || digest.length === 0) {
          return "snapshot swap marker is not a string";
        }
      }
    }

    return null;
  };

  /**
   * Put the live registry, file-name map and blob-URL map back to a stored
   * version's snapshot (VS-3b). The registry object keeps its identity, as in
   * `_rebuildRegistryFromArchive`. Nothing calls this from production yet
   * (VS-3d wires it).
   *
   * Pictures: an archive original whose blob URL still resolves is re-linked;
   * otherwise it is re-extracted from the kept archive. An added or swapped
   * picture takes its bytes from the Cache API by the SNAPSHOT's id (then by
   * its file name), attached before reconcile, so the id mint is never reached.
   * A picture with no bytes keeps its entry and is reported in `missingBytes`.
   *
   * An unreadable snapshot returns `{applied: false, reason}` and leaves every
   * registry field as it was; everything that can fail is read before the
   * first write.
   *
   * @param {Object|string} snapshot - from `_registrySnapshot`, object or JSON
   * @param {Object} [options]
   * @param {string} [options.mmd] - the stored document; reconciled and rendered
   * @param {boolean} [options.render=true] - render `mmd` into the preview
   * @returns {Promise<{applied: boolean, reason: string|null, relinked: number, reextracted: number, fromCache: number, missingBytes: string[], errors: string[], mmd: string|null}>}
   * @private
   */
  proto._restoreRegistryFromSnapshot = async function (snapshot, options = {}) {
    const result = {
      applied: false,
      reason: null,
      relinked: 0,
      reextracted: 0,
      fromCache: 0,
      missingBytes: [],
      errors: [],
      mmd: null,
    };

    let data = snapshot;
    if (typeof snapshot === "string") {
      try {
        data = JSON.parse(snapshot);
      } catch (parseError) {
        result.reason = "snapshot is not valid JSON";
        return result;
      }
    }

    const invalid = this._invalidRegistrySnapshotReason(data);
    if (invalid) {
      result.reason = invalid;
      return result;
    }
    if (!this.imageRegistry) {
      result.reason = "no image registry";
      return result;
    }

    const registry = this.imageRegistry;

    // ---- Reads: all of them before the first write -------------------------
    let zip = null;
    let zipFilenameMap = null;
    let imageFiles = [];
    if (this._rawZIPFile && typeof JSZip !== "undefined") {
      try {
        zip = await JSZip.loadAsync(this._rawZIPFile);
        const allFiles = Object.keys(zip.files);
        const registryPath = allFiles.find(
          (f) => f.endsWith("image-registry.json") && f.includes("metadata"),
        );
        if (registryPath) {
          const archiveRegistry = JSON.parse(
            await zip.files[registryPath].async("text"),
          );
          zipFilenameMap = archiveRegistry.filenameMap || {};
        }
        imageFiles = allFiles.filter(
          (f) => f.includes("images/") && !f.endsWith("/"),
        );
      } catch (zipError) {
        result.errors.push(`archive: ${zipError.message}`);
        zip = null;
      }
    }
    const cached = await this._prefetchCachedImages();

    const oldIds = registry.getAllImages().map((e) => e.id);
    const oldUrls = new Set();
    for (const e of registry.getAllImages()) {
      if (typeof e.originalUrl === "string" && e.originalUrl.startsWith("blob:")) {
        oldUrls.add(e.originalUrl);
      }
    }
    for (const url of this.imageBlobUrlMap.values()) oldUrls.add(url);
    const archiveStore = this._archiveImageUrls || new Map();
    const heldMap = new Map(this.imageBlobUrlMap);
    const baseFilenames = zipFilenameMap || this.imageFilenameMap || {};

    // ---- Writes -------------------------------------------------------------
    if (typeof registry._cancelMirrorWrite === "function") {
      registry._cancelMirrorWrite();
    }
    const fromJsonOk = registry.fromJSON({
      version: data.metadata.version,
      metadata: data.metadata,
      images: data.images,
    });
    if (!fromJsonOk) {
      result.reason = "fromJSON refused the snapshot";
      return result;
    }
    result.applied = true;

    const nextFilenames = {};
    const nextSwaps = {};
    const nextMap = new Map();
    const nextStore = new Map();

    for (const entry of registry.getAllImages()) {
      const id = entry.id;
      const user = isUserSuppliedEntry(entry);
      const swapped = !user && entry.status === "user-replaced";
      const stored = data.filenames?.[id] || null;
      const archiveName = baseFilenames[id]?.filename || null;
      const knownName = stored?.filename || archiveName;

      if (user && stored) {
        nextFilenames[id] = {
          filename: stored.filename,
          url: null,
          downloaded: true,
          status: stored.status || entry.status,
        };
      } else if (swapped && stored?.filename && baseFilenames[id]) {
        // FI-9e: a swap can change the extension (a PNG over a JPEG), and the
        // stored name is the one the bytes belong under. The archive's name
        // still finds the original bytes (archiveName, below).
        nextFilenames[id] = { ...baseFilenames[id], filename: stored.filename };
      } else if (baseFilenames[id]) {
        nextFilenames[id] = baseFilenames[id];
      }

      try {
        let blob = null;
        let blobUrl = null;
        let fromArchive = false;

        if (user || swapped) {
          // VS-3e: a marked swap takes its own bytes; an entry with no marker
          // (a snapshot saved before markers) takes the plain id key as before.
          const marker = data.swaps?.[id] || null;
          blob = marker ? cached.get(`${id}/${marker}`) || null : null;
          if (blob) nextSwaps[id] = marker;
          if (!blob) {
            blob = cached.get(id) || (knownName ? cached.get(knownName) : null);
          }
          if (blob) result.fromCache++;
        }

        if (!blob && !user) {
          const zipPath = archiveName
            ? imageFiles.find((p) => p.split("/").pop() === archiveName)
            : null;
          const resolved = await this._resolveArchiveImageBytes({
            entry,
            id,
            archiveStore,
            heldMap,
            zip,
            zipPath,
          });
          if (resolved) {
            blob = resolved.blob;
            blobUrl = resolved.blobUrl;
            fromArchive = true;
            if (resolved.kind === "relinked") result.relinked++;
            else result.reextracted++;
          }
        }

        if (!blob) {
          result.missingBytes.push(id);
          continue;
        }

        if (!blobUrl) {
          blobUrl = URL.createObjectURL(blob);
          this.objectURLs.push(blobUrl);
        }
        registry.attachBlob(id, blob);

        if (user) {
          registry.syncOriginalUrlForRestore(id, blobUrl);
          registry.syncMmdReferenceForRestore(id, `![](${blobUrl})`);
          if (nextFilenames[id]) nextFilenames[id].url = blobUrl;
          const dataUri = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          });
          if (dataUri) registry.syncDataUriForRestore(id, dataUri);
          continue;
        }

        if (entry.originalUrl) nextMap.set(entry.originalUrl, blobUrl);
        if (fromArchive) nextStore.set(id, { blobUrl, blob });
      } catch (imageError) {
        result.errors.push(`${id}: ${imageError.message}`);
      }
    }

    this.imageFilenameMap = nextFilenames;
    this._swapDigests = nextSwaps;
    // Guarded: the registry-mirror suite calls this method on a stub without the helper.
    this._resetSwapLedger?.();
    this.imageBlobUrlMap.clear();
    for (const [cdnUrl, blobUrl] of nextMap) {
      this.imageBlobUrlMap.set(cdnUrl, blobUrl);
    }
    this._archiveImageUrls = nextStore;

    // FI-19a: check carried TikZ digests against the bytes just attached.
    await this._verifyTikzDigests?.();

    // Free what the old state held and this version does not use.
    const inUse = new Set(nextMap.values());
    for (const url of oldUrls) {
      if (typeof url === "string" && url.startsWith("blob:") && !inUse.has(url)) {
        URL.revokeObjectURL(url);
      }
    }
    for (const id of new Set([...oldIds, ...data.images.map((i) => i.id)])) {
      this._invalidateEncode?.(id);
    }

    // ---- The document: CDN form to blob form, then placeholders ------------
    if (typeof options.mmd === "string") {
      let working = options.mmd;
      if (typeof this.rewriteRelativePathsToBlobUrls === "function") {
        working = this.rewriteRelativePathsToBlobUrls(working);
      }
      if (typeof this.rewriteMMDWithBlobUrls === "function") {
        working = this.rewriteMMDWithBlobUrls(working);
      }
      this.syncRegistryReferencesToBlobUrls();

      result.mmd = this.reconcileRecoveredImages(working, cached);

      // reconcile may refresh a user picture's blob URL; keep the reference in step.
      for (const entry of registry.getAllImages()) {
        if (isUserSuppliedEntry(entry) && entry.blob instanceof Blob && entry.originalUrl) {
          registry.syncMmdReferenceForRestore(entry.id, `![](${entry.originalUrl})`);
          if (nextFilenames[entry.id]) nextFilenames[entry.id].url = entry.originalUrl;
        }
      }

      if (this.restoredSession) this.restoredSession.currentMMD = result.mmd;
      if (options.render !== false && typeof this.loadMMDContent === "function") {
        this.loadMMDContent(result.mmd, this.restoredSession?.originalMMD);
      }
    }

    return result;
  };

  /**
   * Remove the Cache API keys of every picture the live registry holds, and
   * every file-name key recorded for them (VS-2, Clear Local Saves). Purges by
   * the ids held, never the whole cache, so another document's keys stay.
   * @returns {Promise<number>} number of entries purged
   * @private
   */
  proto._purgeCacheForLiveImages = async function () {
    if (!this.imageRegistry) return 0;
    const ids = this.imageRegistry.getAllImages().map((e) => e.id);
    for (const id of ids) {
      await this._removeCachedImage(
        id,
        this.imageFilenameMap?.[id]?.filename || null,
      );
    }

    // VS-3e: every swap-marker key of those ids, whichever version made it.
    // Matched on the id plus a slash, so another document's id that merely
    // starts with the same letters is left alone.
    if (this._hasCacheAPI() && ids.length > 0) {
      try {
        const cache = await caches.open("mathpix-user-images");
        const prefixes = ids.map((id) => `/mathpix-images/id/${id}/`);
        for (const request of await cache.keys()) {
          const path = new URL(request.url, location.origin).pathname;
          if (prefixes.some((prefix) => path.startsWith(prefix))) {
            await cache.delete(request);
          }
        }
      } catch (error) {
        logWarn("Failed to purge swap-marker keys:", error);
      }
    }
    this._swapDigests = {};
    this._resetSwapLedger?.();
    return ids.length;
  };

  /**
   * Clear all localStorage sessions matching the current ZIP file
   * Shows a confirmation modal before proceeding.
   * After clearing, loads the ZIP original contents into the MMD preview.
   * @param {HTMLElement} banner - The session recovery banner element to remove
   * @private
   */
  proto.clearLocalSavesForCurrentZIP = async function (banner) {
    const sourceFilename = this.restoredSession?.source?.filename;
    if (!sourceFilename) {
      logWarn("Cannot clear local saves — no source filename");
      this.showNotification("No active session to clear", "warning");
      return;
    }

    // Confirm with user via modal
    const confirmed = await window.safeConfirm(
      `This will permanently delete all locally saved edits for "${this.escapeHtml(sourceFilename)}" from your browser. The original ZIP contents will be loaded instead.\n\nThis cannot be undone.`,
      "Clear Local Saves",
    );

    if (!confirmed) return;

    // Cancel any pending autosave first: a save debounced by an edit within the
    // last second would otherwise fire after this clear and re-write the very
    // session we are about to remove, silently undoing the clear.
    clearTimeout(this.autoSaveTimer);
    this.autoSaveTimer = null;

    // Find ALL matching localStorage sessions (no filtering — remove everything for this ZIP)
    const uploadedBaseName = sourceFilename.replace(/\.[^/.]+$/, "");
    const keys = Object.keys(localStorage).filter((k) =>
      k.startsWith("mathpix-resume-session"),
    );

    let clearedCount = 0;
    for (const key of keys) {
      try {
        const data = JSON.parse(localStorage.getItem(key));
        const storedName = data?.sourceFileName || data?.sourceFilename || "";
        const storedBaseName = storedName.replace(/\.[^/.]+$/, "");

        if (storedBaseName && storedBaseName === uploadedBaseName) {
          localStorage.removeItem(key);
          clearedCount++;
          logDebug("Cleared localStorage session:", key);
        }
      } catch (e) {
        logDebug("Skipping invalid entry during clear:", key);
      }
    }

    logInfo(
      `Cleared ${clearedCount} localStorage session(s) for ${sourceFilename}`,
    );

    // VS-2 (GR-D1): every browser-held trace goes, not only the session keys.
    // The registry mirror would otherwise carry the cleared descriptions into
    // the next load, and the Cache API would keep the added and swapped
    // pictures. A pending debounced mirror write is cancelled first so it
    // cannot re-create the key.
    this.imageRegistry?._cancelMirrorWrite?.();
    localStorage.removeItem("mathpix-registry-current");
    const purgedImages = await this._purgeCacheForLiveImages();
    logInfo(`Purged the picture cache for ${purgedImages} image(s)`);

    // Clear internal recovery session references
    this._recoverySessions = [];

    // Load the ZIP original contents into MMD preview. Awaited (VS-2), and the
    // mirror is left unwritten: nothing of the cleared state should persist.
    await this.loadZIPContents({ writeMirror: false });
    this._currentSessionIndex = -1;

    // QZ-33b: the saved quiz goes with the rest. Whatever the person made is
    // forgotten and the quiz the ZIP itself carries (if any) is put back. Not
    // the person's change, so it marks nothing unsaved.
    try {
      window.MathPixQuizStore?.discard?.();
      await this.extractAndRestoreQuiz?.();
    } catch (quizError) {
      logWarn("Clear Local Saves: the practice quiz could not be reset:", quizError);
    }

    // NS-1: the notes go with the rest, as the quiz does. Whatever the person
    // dismissed is forgotten and the notes the ZIP itself carries (if any) are
    // put back. Not the person's change, so it marks nothing unsaved.
    try {
      window.MathPixNotesStore?.discard?.();
      await this.extractAndRestoreNotes?.();
    } catch (notesError) {
      logWarn("Clear Local Saves: the notes could not be reset:", notesError);
    }

    // TB-4: the page-check answers go back to the ones the ZIP itself carries (none, if it carries none).
    try {
      await this.extractAndRestorePageChecks?.();
    } catch (pageChecksError) {
      logWarn("Clear Local Saves: the page-check answers could not be reset:", pageChecksError);
    }

    // LT-2c-2: the stored line ties go back to the ones the ZIP itself carries (none, if it carries none). Not
    // the person's change, so it marks nothing unsaved.
    try {
      window.MathPixLineTieStore?.discard?.();
      await this.extractAndRestoreLineTies?.();
    } catch (lineTiesError) {
      logWarn("Clear Local Saves: the line ties could not be reset:", lineTiesError);
    }

    // Start a fresh persistence session so new edits are tracked cleanly
    this.startPersistenceSession(sourceFilename);

    // Remove the banner
    if (banner) {
      banner.remove();
    }

    // Only show switch version button if there are ZIP edits to switch between
    const zipEdits = this.parseResult?.edits?.files || [];
    if (zipEdits.length > 0) {
      this.showSwitchVersionButton();
    }

    this.showNotification(
      `Cleared ${clearedCount} local save${clearedCount !== 1 ? "s" : ""}. Loaded original ZIP contents.`,
      "success",
    );
  };

  console.log("[SessionRestorer] Images mixin loaded");
})();
