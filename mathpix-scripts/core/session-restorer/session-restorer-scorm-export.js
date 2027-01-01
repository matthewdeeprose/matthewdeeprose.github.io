// ─── MathPixSessionRestorer SCORM/HTML Export Mixin ──────────────────────────
// Assembles the current resume session (working MMD + image registry + Stage 7
// context) into export-ready HTML for the vendored `scorm-builder` library.
// Route A: everything happens in the browser — no MathPix Convert API call.
// Depends on: session-restorer-core.js
//
// Phase 3 status: the assembly only. Nothing here mounts a control or touches
// the DOM of tools.html — the wiring is Phase 4 (H1/H3/H4 of the plan).
// ─────────────────────────────────────────────────────────────────────────────

(function () {
  "use strict";

  if (!window._SRShared) {
    console.error(
      "[SessionRestorer] session-restorer-core.js must load before session-restorer-scorm-export.js",
    );
    return;
  }

  const { logError, logWarn, logInfo, logDebug } = window._SRShared;
  const proto = MathPixSessionRestorer.prototype;

  // ========================================================================
  // SCORM/HTML export facade URL (captured at parse time)
  // ========================================================================

  // Classic IIFE: document.currentScript is valid only during this initial
  // synchronous execution and is null inside every later callback. Capture the
  // module URL now and resolve the ES-module facade relative to it, so the
  // mixin works from any served subpath. Mirrors ally-statement-preview.js.
  const EXPORT_FACADE_URL =
    document.currentScript && document.currentScript.src
      ? new URL(
          "../../../js/scorm-export/scorm-export.js",
          document.currentScript.src,
        ).href
      : null;

  // ========================================================================
  // Constants
  // ========================================================================

  /** Last-resort document title when the context carries nothing usable. */
  const DEFAULT_EXPORT_TITLE = "MathPix document";

  /**
   * The two export targets offered as Convert checkboxes, built ENTIRELY in the
   * browser — no MathPix Convert API call and no conversion credit.
   *
   * **Deliberately NOT in `MATHPIX_CONFIG.CONVERT.FORMATS`.** That object is the
   * same one the Convert API client validates against
   * (`mathpix-convert-api-client.js` `_validateFormats`), so an entry there would
   * be treated as a real API format and posted in the request body — and a
   * browser-only selection would be rejected outright as INVALID_FORMAT. Keeping
   * the registry here also keeps the facade coupling (`target`) in the one file
   * that owns the export.
   *
   * `target` is the value handed to `exportContent({ target })`.
   * Compound extensions mirror the existing `.tex.zip` / `.md.zip` convention.
   */
  const BROWSER_FORMATS = Object.freeze({
    scorm: Object.freeze({
      label: "SCORM package",
      extension: ".scorm.zip",
      mimeType: "application/zip",
      target: "scorm",
      binary: true,
    }),
    "standalone-html": Object.freeze({
      label: "Web page (HTML)",
      extension: ".standalone.html",
      mimeType: "text/html",
      target: "html",
      binary: false,
    }),
  });

  /** Live region the browser branch reports progress into (already in tools.html). */
  const CONVERT_STATUS_ID = "resume-convert-status";

  /**
   * QZ-3: the start of the error-list line when a held practice quiz could not
   * be added. The export still goes ahead, without the quiz.
   */
  const QUIZ_REFUSAL_PREFIX = "Practice quiz: not added to the export.";

  /**
   * PF-12: the "Label the questions and answers" option on the Resume page (tools.html). One choice
   * covers the SCORM package and the Standalone HTML, because one build serves both.
   */
  const LABEL_ANSWERS_OPTION_ID = "resume-answer-labels-option";
  const LABEL_ANSWERS_CHECKBOX_ID = "resume-label-answers";
  const LABEL_ANSWERS_HINT_ID = "resume-label-answers-desc";
  /** PF-12: why a question run the rendered page did not keep as a pair of paragraphs is left plain. */
  const QUESTION_RUN_NOT_KEPT = "the-rendered-page-did-not-hold-the-question-tokens";

  /** base64 expands binary by 4/3; used for the advisory pre-export estimate. */
  const BASE64_EXPANSION = 4 / 3;

  /** Marker class the library's long-description enhancer looks for. */
  const LONGDESC_CLASS = "longdesc";

  /**
   * Alt text for a picture that is neither decorative nor described. An empty
   * alt means "decorative" to a screen reader and to Read Aloud, so an
   * undescribed picture says so plainly instead (RA-5). No full stop: it is read
   * as a label. No role word ("picture", "image"): the screen reader says
   * "graphic" and Read Aloud says "Image:" already, so naming the role again
   * made it be spoken twice (owner listen T12, 9 October 2026).
   */
  const UNDESCRIBED_ALT = "No description";

  /** Selector for headings, and for the blocks whose headings do not count. */
  const HEADING_SELECTOR = "h1,h2,h3,h4,h5,h6";
  const MAX_HEADING_LEVEL = 6;
  const DESCRIPTION_BLOCK_SELECTOR = ".image-long-description, .longdesc";

  /** Class the mathpix figure normaliser uses to spot an image wrapper. */
  const FIGURE_IMG_CLASS = "figure_img";

  /**
   * Render options for the MMD → HTML pass. `output_format: "latex"` keeps the
   * maths as TeX delimiters in the source so MathJax typesets it in the
   * exported document — the library's accessible maths route (L1/D10). Without
   * it mathpix pre-renders SVG, which exports as inaccessible pictures.
   */
  const EXPORT_RENDER_OPTIONS = Object.freeze({
    htmlTags: true,
    width: 0,
    outMath: { output_format: "latex" },
    // Keeps "(c)" as typed: the library's "replacements" rule would turn it into a copyright sign
    disableRules: ["replacements"],
  });

  /** Registry stub that makes writeAppendix REMOVE the appendix wholesale. */
  const EMPTY_REGISTRY_STUB = Object.freeze({ getAllImages: () => [] });

  /**
   * Stage 7 audienceLevel → a human label. LOM has no vocabulary for these, so
   * they land in `classification` free text rather than a `<value>` token
   * (L4: `<source>` is itself enumerated to LOMv1.0, so inventing a token is
   * schema-invalid).
   */
  const AUDIENCE_LABELS = Object.freeze({
    general: "General audience",
    ug1: "Undergraduate year 1",
    ug2: "Undergraduate year 2",
    ug3: "Undergraduate year 3",
    ug4: "Undergraduate year 4",
    pg: "Postgraduate",
    staff: "Staff",
  });

  /**
   * Stage 7 documentType → a LOM `learningResourceType` token. Only tokens in
   * LOM_VOCABULARIES.learningResourceType are legal; anything unmapped is left
   * out so the library keeps its own default rather than being handed a token
   * it will drop with a warning.
   */
  const DOCUMENT_TYPE_TO_LRT = Object.freeze({
    "solution-sheet": "narrative text",
    handout: "narrative text",
    article: "narrative text",
    "past-exam-paper": "exam",
    "lecture-notes": "lecture",
    worksheet: "exercise",
  });

  /** Stage 7 documentType → a readable label for the classification taxon. */
  const DOCUMENT_TYPE_LABELS = Object.freeze({
    "solution-sheet": "Solution sheet",
    handout: "Handout",
    article: "Article",
    "past-exam-paper": "Past exam paper",
    "lecture-notes": "Lecture notes",
    worksheet: "Worksheet",
    other: "Other",
  });

  // ========================================================================
  // Small helpers
  // ========================================================================

  /** Trimmed string, or "" for anything that is not a usable string. */
  function str(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  /** Today as YYYY-MM-DD — the only date shape LOM's DATE_RE accepts. */
  function isoDateOnly() {
    return new Date().toISOString().slice(0, 10);
  }

  /** Filename base of a source document, with the extension removed. */
  function filenameBase(name) {
    const clean = str(name);
    if (!clean) return "";
    return clean.replace(/\.[^.]+$/, "");
  }

  // ========================================================================
  // Step 3 — strip the long-description appendix
  // ========================================================================

  /**
   * Remove the "Long descriptions" heading appendix from the MMD.
   *
   * The manager writes long descriptions into the MMD as a trailing heading
   * appendix. The export renders each one as a per-image `<details>` disclosure
   * instead, so the appendix would duplicate every description. Reuse the
   * serialiser's own state machine with an EMPTY registry — the "no entry has a
   * long description" case is exactly "remove the appendix".
   *
   * @param {string} mmd
   * @returns {{mmd: string, removed: boolean}}
   */
  proto._stripLongDescriptionAppendix = function (mmd) {
    const safe = typeof mmd === "string" ? mmd : "";
    const serialiser = window.MathPixAltTextMMDSerialiser;

    if (!serialiser || typeof serialiser.writeAppendix !== "function") {
      logWarn(
        "_stripLongDescriptionAppendix: MathPixAltTextMMDSerialiser.writeAppendix unavailable; leaving the appendix in place",
      );
      return { mmd: safe, removed: false };
    }

    try {
      const result = serialiser.writeAppendix(safe, EMPTY_REGISTRY_STUB);
      const next = typeof result?.mmd === "string" ? result.mmd : safe;
      const removed = next !== safe;
      logDebug(
        `_stripLongDescriptionAppendix: ${removed ? "removed" : "no appendix present"} (${safe.length} → ${next.length} chars)`,
      );
      return { mmd: next, removed };
    } catch (err) {
      logError(
        "_stripLongDescriptionAppendix: writeAppendix threw; leaving the appendix in place",
        err,
      );
      return { mmd: safe, removed: false };
    }
  };

  // ========================================================================
  // The image index — <img src> → registry entry
  // ========================================================================

  /**
   * Build the `src` → registry-entry lookup the post-pass and the image
   * resolver share.
   *
   * Two key families are registered per entry, because the rendered HTML can
   * carry either form:
   *   - `entry.originalUrl` — the CDN URL, and the registry's own identity key
   *   - the blob URL from `imageBlobUrlMap` (CDN → blob) — what the working
   *     MMD actually contains once images have been restored from a ZIP
   *
   * @returns {{index: Map<string, object>, keyCount: number}}
   */
  proto._buildScormImageIndex = function () {
    const index = new Map();
    const entries = this.imageRegistry?.getAllImages?.() || [];

    for (const entry of entries) {
      const cdnUrl = str(entry.originalUrl);
      if (cdnUrl) index.set(cdnUrl, entry);
    }

    if (this.imageBlobUrlMap) {
      for (const [cdnUrl, blobUrl] of this.imageBlobUrlMap) {
        if (!blobUrl) continue;
        const entry = entries.find((e) => e.originalUrl === cdnUrl);
        if (entry) index.set(blobUrl, entry);
      }
    }

    logDebug(
      `_buildScormImageIndex: ${entries.length} registry entries → ${index.size} src keys`,
    );
    return { index, keyCount: index.size };
  };

  // ========================================================================
  // The image resolver — src → data: URI
  // ========================================================================

  /**
   * Resolver for the library's image embedder: `src` → base64 data URI, or
   * null to leave the src alone.
   *
   * **Passthrough first — the registry's own bytes, not a canvas re-encode.**
   * The Convert path's `encodeBestDataURI` decodes to a canvas, re-encodes with
   * every candidate encoder and keeps whichever is smallest. That rule is right
   * for an API upload with a hard size gate; it is wrong for an export, on both
   * of the two content shapes this app actually produces. Measured on
   * `s00894-022-05258-w-mathpix.zip`:
   *
   *   - RDKit chemistry renders (PNG line art, 1000×750): re-encoding picks
   *     JPEG because it roughly halves the bytes, and that costs a maximum
   *     channel deviation of 61/255 with 2,185 pure-white background pixels
   *     dirtied — ringing around the thin black bond strokes. Passthrough keeps
   *     the PNG, +38,431 base64 chars.
   *   - OCR scans (already JPEG): passthrough is *smaller* than the re-encode
   *     (-992, -812, -548 chars measured) AND avoids a second lossy generation.
   *     Strictly better on both axes; there is no trade-off to weigh.
   *
   * So passthrough is unambiguously right for the scans and a size-for-fidelity
   * trade for the renders. Sizes are recorded in `stats.bytes` so the host's
   * advisory size check (D9) can speak for itself rather than the codec quietly
   * deciding on the user's behalf.
   *
   * **The memo is deliberately export-local.** `_encodeCached` keys its memo on
   * `entry.id` ALONE — `allowedEncoders` is not part of the key (read from
   * `session-restorer-images.js:856-868`, not measured). Sharing it would mean
   * whichever of export/Convert ran first decided the codec for both. That is
   * benign today only because both happen to resolve to `["png","jpeg"]`; it
   * stops being benign the moment the two want different rules — which is
   * exactly what this function now does.
   *
   * @param {Map<string, object>} index - from _buildScormImageIndex
   * @param {{calls: string[], skipped: string[], bytes: object[]}} stats
   * @returns {(src: string) => Promise<string|null>}
   */
  proto._createScormImageResolver = function (index, stats) {
    const restorer = this;
    const memo = new Map(); // export-local; never restorer._encodeMemo

    const passthrough = window._fmEmbedHelpers?.blobToDataURI;

    return async function resolveImage(src) {
      stats.calls.push(src);

      const entry = index.get(src);
      if (!entry) {
        stats.skipped.push(src);
        logWarn(
          `scorm image resolver: no registry entry for ${String(src).substring(0, 80)}`,
        );
        return null;
      }

      if (memo.has(entry.id)) return memo.get(entry.id);

      if (entry.blob instanceof Blob && entry.blob.size > 0) {
        if (typeof passthrough === "function") {
          try {
            const uri = await passthrough(entry.blob);
            stats.bytes.push({
              id: entry.id,
              type: entry.blob.type,
              blobBytes: entry.blob.size,
              chars: uri.length,
              route: "passthrough",
            });
            memo.set(entry.id, uri);
            return uri;
          } catch (err) {
            logWarn(
              `scorm image resolver: passthrough failed for ${entry.id}; falling back to the re-encoder`,
              err,
            );
          }
        }

        // Fallback only. Uses the shared memo, so it inherits the codec caveat
        // above — acceptable because it is the same rule Convert would apply.
        try {
          const uri = await restorer._encodeCached(entry.id, entry.blob, undefined);
          stats.bytes.push({
            id: entry.id,
            type: entry.blob.type,
            blobBytes: entry.blob.size,
            chars: uri.length,
            route: "re-encoded",
          });
          memo.set(entry.id, uri);
          return uri;
        } catch (err) {
          logWarn(
            `scorm image resolver: encode failed for ${entry.id}; falling back to any cached dataUri`,
            err,
          );
        }
      }

      if (str(entry.dataUri)) {
        memo.set(entry.id, entry.dataUri);
        return entry.dataUri;
      }

      stats.skipped.push(src);
      logWarn(
        `scorm image resolver: entry ${entry.id} has neither blob nor dataUri`,
      );
      return null;
    };
  };

  // ========================================================================
  // The post-pass
  // ========================================================================

  /**
   * The container an image's `<figcaption>` and long-description disclosure
   * must be appended to, and how the caption should be spelled there.
   *
   * mathpix renders images in three shapes and only `![](url)` produces a real
   * `<figure>`. The library's `processMathpixFigures` normalises the other two
   * — but it runs INSIDE buildHtml, i.e. AFTER this post-pass. So the post-pass
   * must either find a real figure, or hand the normaliser markup it will
   * convert correctly, or build the figure itself:
   *
   *   - existing `<figure>`            → append `<figcaption>` directly
   *   - `div.table` wrapper (Rule A)   → append `div.caption_figure`; Rule A
   *                                      converts it to `<figcaption>` and the
   *                                      wrapper to `<figure>`
   *   - anything else                  → wrap in a `<figure>` here. Rule B is
   *                                      skipped for a `div.figure_img` already
   *                                      inside a figure, so this is stable.
   *
   * @param {HTMLImageElement} img
   * @param {Document} doc
   * @returns {{host: Element, captionMode: "figcaption"|"caption_figure"}}
   */
  function resolveFigureHost(img, doc) {
    const existingFigure = img.closest("figure");
    if (existingFigure) {
      return { host: existingFigure, captionMode: "figcaption" };
    }

    // Rule A's own discriminator: a div.table counts as a figure wrapper only
    // when it holds a figure_img and no table_tabular. Anything else is a real
    // table and must not be touched.
    const tableWrapper = img.closest("div.table");
    if (
      tableWrapper &&
      tableWrapper.querySelector(`.${FIGURE_IMG_CLASS}`) &&
      !tableWrapper.querySelector(".table_tabular")
    ) {
      return { host: tableWrapper, captionMode: "caption_figure" };
    }

    const inner = img.closest(`div.${FIGURE_IMG_CLASS}`) || img;
    const figure = doc.createElement("figure");
    inner.parentNode.insertBefore(figure, inner);
    figure.appendChild(inner);
    return { host: figure, captionMode: "figcaption" };
  }

  /**
   * Level (1-6) of the nearest heading that comes before `img` in document
   * order, ignoring headings inside long-description blocks. 1 when there is
   * none, so description headings then start at h2.
   * @param {Document} doc
   * @param {Element} img
   * @returns {number}
   */
  function nearestPrecedingHeadingLevel(doc, img) {
    let level = 1;
    for (const h of doc.querySelectorAll(HEADING_SELECTOR)) {
      if (h.closest(DESCRIPTION_BLOCK_SELECTOR)) continue;
      // A heading precedes the image when the image FOLLOWS it.
      if (!(h.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_FOLLOWING)) {
        continue;
      }
      level = Number(h.tagName[1]);
    }
    return level;
  }

  /**
   * Demote a description's headings so they sit below the picture's section.
   * Falls back to the undemoted text, with a warning, if the serialiser is
   * absent: the export must never fail because of this.
   * @param {string} markdown
   * @param {number} sectionLevel
   * @returns {string}
   */
  function demoteDescriptionHeadings(markdown, sectionLevel) {
    const serialiser = window.MathPixAltTextMMDSerialiser;
    if (!serialiser || typeof serialiser.demoteEntryHeadings !== "function") {
      logWarn("scorm export: heading demotion unavailable, descriptions keep their own levels");
      return markdown;
    }
    return serialiser.demoteEntryHeadings(markdown, sectionLevel);
  }

  /**
   * PV-1, PV-2: the render copy with any figure the renderer would print as \begin{figure} mended, and
   * any \cline in maths made a full-width \hline, by the preview's own functions. The exported page
   * typesets the TeX given here, so it holds no hidden copy to put \cline back into. Absent is not
   * fatal: the export then draws the copy as it is and says so.
   * @param {string} mmd
   * @returns {string}
   */
  function repairedRenderCopy(mmd) {
    const Preview = window.MathPixMMDPreview;
    if (typeof Preview?.repairFiguresInLists !== "function" || typeof Preview.mendPartWidthLines !== "function") {
      logWarn("scorm export: render repairs unavailable, a figure or a table line may show its commands");
      return mmd;
    }
    return Preview.mendPartWidthLines(Preview.repairFiguresInLists(mmd)).text;
  }

  /**
   * Render one long description (markdown) to an HTML fragment.
   * @param {string} markdown
   * @returns {string} HTML, or "" when the renderer is unavailable
   */
  function renderDescriptionFragment(markdown) {
    if (typeof window.markdownToHTML !== "function") return "";
    try {
      return window.markdownToHTML(repairedRenderCopy(markdown), EXPORT_RENDER_OPTIONS);
    } catch (err) {
      logError("renderDescriptionFragment: markdownToHTML threw", err);
      return "";
    }
  }

  /**
   * Apply registry truth to the rendered DOM: alt text, decorative handling,
   * captions, and per-image long-description containers.
   *
   * NO REGISTRY WRITES HAPPEN HERE (decision D4). `applyRegistryToMMD` is
   * deliberately not called: it mutates the registry via `updateImageReference`,
   * which would leave every entry describing a document that was never
   * committed. The export must have no side effects.
   *
   * @param {Document} doc
   * @param {Map<string, object>} index
   * @param {object} stats - mutated: misses, altApplied, decorative, captions,
   *   longDescriptions, missingAlt
   * @returns {Promise<void>}
   */
  proto._applyRegistryToExportDom = async function (doc, index, stats) {
    const images = Array.from(doc.querySelectorAll("img"));
    stats.imgCount = images.length;

    // Pair each image with its entry first, so the markdown renders for every
    // long description happen in ONE Promise.all and the DOM walk stays
    // synchronous (no interleaved mutation while awaiting).
    const described = [];
    for (const img of images) {
      const src = img.getAttribute("src") || "";
      const entry = index.get(src);

      if (!entry) {
        stats.misses.push(src);
        continue;
      }

      if (entry.decorative) {
        // Decorative wins over everything stored. An empty alt is the whole
        // point; a caption or a description would put the image back into the
        // accessibility tree by another door.
        img.setAttribute("alt", "");
        stats.decorative.push(entry.id);
        continue;
      }

      const alt = str(entry.altText);
      if (alt) {
        img.setAttribute("alt", alt);
        stats.altApplied.push(entry.id);
      } else {
        // Deliberately NOT alt="": an empty alt is a positive claim that the
        // image is decorative, so a screen reader and Read Aloud skip it. An
        // undescribed picture says so instead (RA-5). Our own advisory count
        // (stats.missingAlt) is the author's warning and still fires; the
        // library's img-missing-alt audit keys on the attribute being absent
        // or empty and no longer sees these pictures.
        stats.missingAlt.push(entry.id);
        if (img.hasAttribute("alt") && !str(img.getAttribute("alt"))) {
          // Record the renderer's own empty alt before overwriting it.
          stats.emptyAltFromRenderer.push(entry.id);
        }
        img.setAttribute("alt", UNDESCRIBED_ALT);
      }

      // SX-1 (SX-D1): the serialiser's own test decides what is writable, so the
      // sentinel and blank values are excluded exactly as the appendix excludes them.
      const textInImage = window.MathPixAltTextMMDSerialiser?.writableTextInImage?.(entry) ?? null;

      if (str(entry.longDescription) || textInImage !== null) {
        // Read the section level now, synchronously, before any await.
        described.push({
          img,
          entry,
          textInImage,
          sectionLevel: nearestPrecedingHeadingLevel(doc, img),
        });
      }
    }

    const fragments = await Promise.all(
      described.map(async (d) => {
        const description = str(d.entry.longDescription)
          ? renderDescriptionFragment(
              demoteDescriptionHeadings(d.entry.longDescription, d.sectionLevel),
            )
          : "";
        if (d.textInImage === null) return { description, text: "" };
        // One level below the description headings (section level plus one).
        const hashes = "#".repeat(Math.min(MAX_HEADING_LEVEL, d.sectionLevel + 2));
        const heading = window.MathPixAltTextMMDSerialiser.TEXT_IN_IMAGE_HEADING;
        const text = renderDescriptionFragment(`${hashes} ${heading}\n\n${d.textInImage}`);
        return { description, text };
      }),
    );

    // Synchronous DOM walk from here down.
    for (const img of images) {
      const entry = index.get(img.getAttribute("src") || "");
      if (!entry || entry.decorative) continue;

      const caption = str(entry.title);
      const describedIndex = described.findIndex((d) => d.img === img);
      const parts = describedIndex >= 0 ? fragments[describedIndex] : { description: "", text: "" };
      const fragment = parts.description + parts.text;

      if (!caption && !fragment) continue;

      const { host, captionMode } = resolveFigureHost(img, doc);

      if (caption && !host.querySelector("figcaption, .caption_figure")) {
        const el = doc.createElement(
          captionMode === "figcaption" ? "figcaption" : "div",
        );
        if (captionMode === "caption_figure") el.className = "caption_figure";
        el.textContent = caption;
        host.appendChild(el);
        stats.captions.push(entry.id);
      }

      if (fragment) {
        // MUST be a SIBLING AFTER the image, never a wrapper around it:
        // enhancers/long-descriptions.js REPLACES this element with the
        // <details> and then wires the nearest <img> BEFORE it. A wrapper
        // would put the image inside its own disclosure.
        const container = doc.createElement("div");
        container.className = LONGDESC_CLASS;
        container.innerHTML = fragment;
        host.appendChild(container);
        if (parts.description) stats.longDescriptions.push(entry.id);
        if (parts.text) stats.textInImage.push(entry.id);
      }
    }
  };

  // ========================================================================
  // Metadata
  // ========================================================================

  /**
   * Map the Stage 7 context object onto the library's LOM metadata shape.
   *
   * Three rules that are easy to get wrong and silently lose data:
   *   - metadata must be passed as `metadata: {…}`; `build({ title })` is
   *     documented but silently ignored
   *   - dates must be YYYY / YYYY-MM / YYYY-MM-DD; a full ISO instant is
   *     rejected by the LOM date pattern
   *   - `keywords` REPLACES the default five; `addKeywords` appends
   *
   * `description` is OMITTED entirely when the context has nothing to say, so
   * generateLom still falls back to generateIntelligentDescription.
   *
   * @returns {{metadata: object, context: object, titleSource: string}}
   */
  proto._buildScormExportMetadata = function () {
    const context = window.MathPixContextManager?.getContext?.() || {};

    const specificTopic = str(context.specificTopic);
    const moduleName = str(context.moduleName);
    // Measured against the 08-capacitors fixture: the source filename lives at
    // metadata.processing.sourceFileName ("08-capacitors.pdf"), with the
    // results-file list as a second source. There is no top-level
    // `sourceFilename` on restoredSession — reading one yields the default
    // title and looks like a blank context rather than a bad lookup.
    const meta = this.restoredSession?.metadata || {};
    const sourceName = filenameBase(
      meta.processing?.sourceFileName ||
        meta.files?.source?.[0]?.filename ||
        meta.files?.results?.[0]?.filename ||
        "",
    );

    // Precedence per H2. Deliberately does NOT look for a first heading —
    // mathpix content starts at <h2> and has no <h1> to read (§1.2c).
    let title = DEFAULT_EXPORT_TITLE;
    let titleSource = "default";
    if (specificTopic) {
      title = specificTopic;
      titleSource = "specificTopic";
    } else if (moduleName) {
      title = moduleName;
      titleSource = "moduleName";
    } else if (sourceName) {
      title = sourceName;
      titleSource = "sourceFilename";
    }

    const metadata = {
      title,
      date: isoDateOnly(),
    };

    // The keyword tier is the one an LMS might actually display, so the two
    // most content-bearing context fields go there. addKeywords APPENDS to the
    // library's default five rather than replacing them.
    const extraKeywords = [str(context.subjectArea), specificTopic].filter(
      Boolean,
    );
    if (extraKeywords.length) metadata.addKeywords = extraKeywords;

    const description = str(context.learningObjective);
    if (description) metadata.description = description;

    const documentType = str(context.documentType);
    const lrt = DOCUMENT_TYPE_TO_LRT[documentType];
    if (lrt) metadata.educational = { learningResourceType: [lrt] };

    // Everything with no LOM vocabulary goes to classification free text.
    const taxons = [];
    if (str(context.moduleCode)) {
      taxons.push({ id: "moduleCode", entry: str(context.moduleCode) });
    }
    if (moduleName) taxons.push({ id: "moduleName", entry: moduleName });
    if (str(context.audienceLevel)) {
      taxons.push({
        id: "audienceLevel",
        entry:
          AUDIENCE_LABELS[str(context.audienceLevel)] ||
          str(context.audienceLevel),
      });
    }
    if (documentType) {
      taxons.push({
        id: "documentType",
        entry: DOCUMENT_TYPE_LABELS[documentType] || documentType,
      });
    }
    if (taxons.length) {
      metadata.classification = [
        {
          purpose: "discipline",
          taxonPath: [{ source: "MathPix document context", taxons }],
        },
      ];
    }

    return { metadata, context, titleSource };
  };

  // ========================================================================
  // The assembly
  // ========================================================================

  /**
   * Assemble the current session into export-ready HTML.
   *
   * 1. describeChemistryIntoWorkingMMD  — degrades, never blocks
   * 2. getCurrentMMDContent            — canonical read (display-layer aware)
   * 3. _stripLongDescriptionAppendix   — our disclosures replace it
   * 4. markdownToHTML                  — TeX out, not pre-rendered SVG
   * 5. DOMParser → post-pass → body.innerHTML
   *
   * The full build record (metadata, the export options, and the measurement
   * stats) is left on `this._lastScormExportBuild` so the Phase 4 control can
   * read it through `getMetadata` / `getOptions` without rebuilding.
   *
   * @param {object} [opts]
   * @param {(message: string) => void} [opts.setStatus] - progress reporter
   * @param {boolean} [opts.skipChemistry=false] - skip step 1 because the caller
   *   has already run it. `handleConvert` runs chemistry ONCE for both the API
   *   and browser branches, so the browser branch passes true. Defaults to false
   *   so every other caller — including the Phase 3 console harness — is
   *   unchanged.
   * @param {boolean} [opts.labelAnswers=true] - PF-12: false builds the export as it
   *   was before answer labelling existed (no answer wrapper, no "Answer" label, no
   *   question wrapper), the path a paper that fails the answer test already takes.
   *   Defaults to true so every other caller is unchanged.
   * @returns {Promise<string>} the content HTML
   */
  proto._buildScormExportContent = async function (opts = {}) {
    const setStatus = typeof opts.setStatus === "function" ? opts.setStatus : () => {};
    const stats = {
      misses: [],
      altApplied: [],
      missingAlt: [],
      emptyAltFromRenderer: [],
      decorative: [],
      captions: [],
      longDescriptions: [],
      textInImage: [],
      imgCount: 0,
      chemistry: null,
      appendixRemoved: false,
    };
    const resolverStats = { calls: [], skipped: [], bytes: [] };

    // --- 1. chemistry prose ------------------------------------------------
    // Mirrors handleConvert:416-425 — a chemistry failure degrades to
    // "export with whatever the document already says", never blocks.
    if (opts.skipChemistry) {
      stats.chemistry = { skipped: true, reason: "already run by the caller" };
    } else if (typeof this.describeChemistryIntoWorkingMMD === "function") {
      setStatus("Preparing chemistry descriptions…");
      try {
        stats.chemistry = await this.describeChemistryIntoWorkingMMD();
      } catch (chemErr) {
        stats.chemistry = { failed: true, message: chemErr?.message || String(chemErr) };
        setStatus(
          "Chemistry descriptions could not be generated; exporting with the existing content.",
        );
        logError(
          "_buildScormExportContent: chemistry describe failed; continuing",
          chemErr,
        );
      }
    }

    // --- 2. canonical MMD read --------------------------------------------
    setStatus("Reading the document…");
    const workingMMD = this.getCurrentMMDContent();
    if (!str(workingMMD)) {
      throw new Error("There is no document content to export yet.");
    }

    // --- 3. strip the appendix --------------------------------------------
    // PF-2: the correction's "%% AI:" notes come off the render copy first, so
    // a note between two appendix lines cannot upset the appendix strip below.
    // The stored text keeps them. A page marker's line is still there for the
    // furniture placer, which runs later.
    const stripped = this._stripLongDescriptionAppendix(
      MathPixSessionRestorer.prototype._stripAiNotes.call(this, workingMMD),
    );
    stats.appendixRemoved = stripped.removed;

    // --- 4. MMD → HTML -----------------------------------------------------
    setStatus("Rendering the document…");
    if (typeof window.markdownToHTML !== "function") {
      throw new Error("The markdown renderer has not loaded yet.");
    }
    // PM-1 (PM-D1e): page furniture is placed on a render copy, after the
    // appendix strip. The copy has no markers; a placeholder token stands at
    // each page start and is swapped for the Read Aloud contract's element
    // LAST, after promoteParagraphs. Any failure falls back to a plain strip.
    //
    // PF-3: the printed marks boxes (a page's "out of 4" or "[8]", which the MMD
    // never holds) are placed on the same render copy, as a paragraph after the
    // block they follow, and declined when any test fails. Nothing is stored; the
    // working text is only read. Any failure leaves the export as it was.
    let furniture = null;
    let marksPlan = null;
    let renderMMD = stripped.mmd;
    if (typeof window.MathPixPageMarkers?.placePageFurniture === "function") {
      try {
        if (typeof window.MathPixPageMarkers.planMarksBoxes === "function") {
          try {
            marksPlan = window.MathPixPageMarkers.planMarksBoxes({
              linesData: this.restoredSession?.linesData,
              originalMMD: this.restoredSession?.results?.mmd,
              workingMMD: stripped.mmd,
            });
          } catch (marksErr) {
            marksPlan = null;
            logWarn("scorm export: marks boxes could not be placed; none sent", marksErr);
          }
        }
        furniture = marksPlan?.text
          ? window.MathPixPageMarkers.placePageFurniture(marksPlan.text, marksPlan.pages)
          : window.MathPixPageMarkers.placePageFurniture(stripped.mmd);
        renderMMD = furniture.text;
      } catch (furnitureErr) {
        furniture = null;
        marksPlan = null;
        renderMMD = MathPixSessionRestorer.prototype._stripPageMarkers.call(this, stripped.mmd);
        logWarn("scorm export: page furniture could not be placed; markers stripped", furnitureErr);
      }
    } else {
      renderMMD = MathPixSessionRestorer.prototype._stripPageMarkers.call(this, stripped.mmd);
    }

    // PF-6: each run of the student's handwritten answers is wrapped and labelled "Answer"
    // on the same render copy, only on a paper that prints its question headings. The tokens
    // are added AFTER the marks, so a mark beside a run's blocks sits inside it, and the copy
    // is used only when taking the tokens out again gives exactly today's text. Any doubt, in
    // the text or in the rendered page, and the export is what it was. Nothing is stored.
    const baseRender = { furniture, marksPlan, renderMMD };
    let answerRuns = null;
    if (furniture && opts.labelAnswers !== false && typeof window.MathPixPageMarkers?.planAnswerRuns === "function") {
      try {
        const PM = window.MathPixPageMarkers;
        const plan = PM.planAnswerRuns({
          linesData: this.restoredSession?.linesData,
          originalMMD: this.restoredSession?.results?.mmd,
          workingMMD: stripped.mmd,
        });
        if (plan.runs.length) {
          const lf = String(stripped.mmd).replace(/\r\n/g, "\n");
          const copy = marksPlan?.text
            ? { text: marksPlan.text, pages: marksPlan.pages, inserts: marksPlan.inserts }
            : { text: PM.stripMarkers(lf), pages: PM.readMarkers(lf).map((m) => ({ page: m.page, anchor: { line: m.startLine } })), inserts: [] };
          const tokens = PM.addAnswerRunTokens(plan, copy);
          if (tokens.text) {
            const withRuns = PM.placePageFurniture(tokens.text, tokens.pages);
            if (PM.stripAnswerRunTokens(withRuns.text, tokens.runs) === furniture.text) {
              answerRuns = { plan, tokens, furniture: withRuns };
              furniture = withRuns;
              renderMMD = withRuns.text;
            } else {
              logWarn("scorm export: answer runs not wrapped; the tokens did not come out to today's text");
            }
          }
          // PF-12: `found` and `declined` stay about the ANSWERS; the printed questions are counted apart.
          const isQuestion = (r) => r.kind === PM.RUN_KIND?.QUESTION;
          const declinedRuns = [...plan.declined, ...tokens.declined];
          stats.answerRuns = {
            found: plan.runs.filter((r) => !isQuestion(r)).length,
            wrapped: 0,
            declined: declinedRuns.filter((d) => !isQuestion(d)).map((d) => d.reason),
            questions: { found: plan.runs.filter(isQuestion).length, wrapped: 0, declined: declinedRuns.filter(isQuestion).map((d) => d.reason) },
          };
        }
      } catch (answerErr) {
        answerRuns = null;
        furniture = baseRender.furniture;
        renderMMD = baseRender.renderMMD;
        logWarn("scorm export: answer runs could not be planned; none wrapped", answerErr);
      }
    }
    let renderedHTML = window.markdownToHTML(repairedRenderCopy(renderMMD), EXPORT_RENDER_OPTIONS);

    // --- 5. post-pass ------------------------------------------------------
    setStatus("Applying image descriptions…");
    const { index } = this._buildScormImageIndex();
    const parseRendered = (html) =>
      new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, "text/html");
    let doc = parseRendered(renderedHTML);
    if (answerRuns) {
      let wrap = { ok: false, wrapped: 0 };
      try {
        wrap = window.MathPixPageMarkers.wrapAnswerRunsInDocument(doc.body, answerRuns.tokens.runs);
      } catch (wrapErr) {
        logWarn("scorm export: answer runs could not be wrapped", wrapErr);
      }
      if (wrap.ok) {
        stats.answerRuns.wrapped = wrap.wrapped;
        // PF-12: a question run the renderer would not wrap is left plain on its own; the answers above are kept.
        const q = wrap.questions || { wrapped: 0, declined: 0 };
        stats.answerRuns.questions.wrapped = q.wrapped;
        for (let n = 0; n < q.declined; n++) stats.answerRuns.questions.declined.push(QUESTION_RUN_NOT_KEPT);
      } else {
        // The renderer did not keep the tokens as paragraphs of their own: render today's copy again.
        furniture = baseRender.furniture;
        marksPlan = baseRender.marksPlan;
        renderMMD = baseRender.renderMMD;
        renderedHTML = window.markdownToHTML(repairedRenderCopy(renderMMD), EXPORT_RENDER_OPTIONS);
        doc = parseRendered(renderedHTML);
        logWarn("scorm export: answer runs not wrapped; the rendered page did not hold the tokens as paragraphs");
      }
    }
    await this._applyRegistryToExportDom(doc, index, stats);

    // PN-2: bare text divs become paragraphs, by the preview's own function.
    // The body and the long descriptions are promoted by the same rule (PN-D1c).
    // Absent is not fatal: the export keeps the divs and says so.
    if (typeof window.MathPixMMDPreview?.promoteParagraphs === "function") {
      window.MathPixMMDPreview.promoteParagraphs(doc.body);
    } else {
      logWarn("scorm export: paragraph promotion unavailable, paragraphs stay as divs");
    }
    let content = doc.body.innerHTML;

    // PM-1 (PM-D1e): the swap runs last, on the promoted body.
    if (furniture) {
      const swapped = furniture.swap(content);
      content = swapped.html;
      stats.pageFurniture = {
        placed: swapped.swapped,
        placements: furniture.placements,
        unplaced: furniture.unplaced,
        left: swapped.left,
      };
      if (furniture.unplaced.length || swapped.left.length) {
        logWarn("scorm export: page furniture not fully placed", stats.pageFurniture);
      }
    }

    // PF-3: the marks elements go in after the page numbers, by the same swap.
    if (marksPlan && (marksPlan.placements.length || marksPlan.declined.length || marksPlan.skipped.length)) {
      const marked = marksPlan.swap(content);
      content = marked.html;
      stats.marksBoxes = {
        placed: marked.swapped,
        placements: marksPlan.placements,
        declined: marksPlan.declined.map((d) => ({ page: d.box.page, words: d.box.words, reason: d.reason })),
        skipped: marksPlan.skipped.map((d) => ({ page: d.box.page, words: d.box.words, reason: d.reason })),
        left: marked.left,
      };
      if (marked.left.length) logWarn("scorm export: marks boxes not fully placed", stats.marksBoxes);
    }

    if (stats.misses.length) {
      logWarn(
        `_buildScormExportContent: ${stats.misses.length} <img> src(s) did not resolve to a registry entry`,
        stats.misses,
      );
      // UT-9 (UT-D4): proper singular and plural; zero takes the plural.
      setStatus(
        stats.misses.length === 1
          ? "1 image is not in the registry and will not be embedded."
          : `${stats.misses.length} images are not in the registry and will not be embedded.`,
      );
    }
    if (stats.missingAlt.length) {
      setStatus(
        stats.missingAlt.length === 1
          ? "1 image has no alt text."
          : `${stats.missingAlt.length} images have no alt text.`,
      );
    }

    const { metadata, context, titleSource } = this._buildScormExportMetadata();

    const options = {
      imageResolver: this._createScormImageResolver(index, resolverStats),
      onImageSkip: (src) => {
        resolverStats.skipped.push(src);
        logWarn(`scorm export: image could not be embedded — ${String(src).substring(0, 80)}`);
      },
      onAccessibilityWarning: (w) => logWarn("scorm export a11y warning", w),
      onLongDescriptionWarning: (w) => logWarn("scorm export longdesc warning", w),
      onMetadataWarning: (w) => logWarn("scorm export metadata warning", w),
      onQuizWarning: (w) => logWarn("scorm export quiz warning", w),
      onMathjaxAssetWarning: (w) => logWarn("scorm export mathjax asset warning", w),
      ensureH1: true,
      // Opt-in audit for "a long description has been crammed into alt": an <img>
      // with alt over 150 chars and no adjacent long description. P3 measured this
      // app's auto alt-text generator at 265 characters, so it fires precisely on
      // that shape and stays silent where the generator produced both fields.
      warnMissingLongDescription: true,
    };

    this._lastScormExportBuild = {
      content,
      metadata,
      context,
      titleSource,
      options,
      stats,
      resolverStats,
      facadeUrl: EXPORT_FACADE_URL,
      mmdLength: stripped.mmd.length,
    };

    logInfo(
      `_buildScormExportContent: ${stats.imgCount} image(s), ${stats.altApplied.length} with alt, ` +
        `${stats.decorative.length} decorative, ${stats.captions.length} caption(s), ` +
        `${stats.longDescriptions.length} long description(s), ${stats.textInImage.length} text-in-image subsection(s), ` +
        `${stats.misses.length} unresolved`,
    );
    setStatus("Document ready to export.");
    return content;
  };

  // ========================================================================
  // The control-facing half (Phase 4 / H2)
  // ========================================================================

  /**
   * Byte size of whatever `exportContent` handed back as its payload. Closure
   * helper, not a prototype method — nothing outside this file needs it.
   * @param {Blob|ArrayBuffer|ArrayBufferView|string|null} data
   * @returns {number|null} bytes, or null if the shape is unrecognised
   */
  function scormExportPayloadBytes(data) {
    if (!data) return null;
    if (typeof Blob !== "undefined" && data instanceof Blob) return data.size;
    if (typeof data === "string") return new TextEncoder().encode(data).length;
    if (data.byteLength != null) return data.byteLength;
    return null;
  }

  /**
   * Advisory projected size of the embedded images, in bytes.
   *
   * **Why this reads the registry and not `resolverStats.bytes`.** The plan
   * specifies summing `resolverStats.bytes[].blobBytes`, but that array is filled
   * by `imageResolver`, which the LIBRARY calls during `exportDocument` — i.e.
   * after this build has already returned. Measured: `resolverStats.bytes.length`
   * is 0 at the moment `_buildScormExportContent` resolves, so a pre-export
   * advisory built from it would read "0 B" on the first export and show the
   * PREVIOUS export's figure on every one after that. The distinct registry
   * entries behind the index carry the same `blob.size` values the resolver would
   * later record, and they are available now.
   *
   * Advisory only (D9) — it never blocks an export.
   *
   * @param {Map<string, object>} index - from _buildScormImageIndex
   * @returns {{bytes: number, images: number}}
   * @private
   */
  proto._estimateScormExportImageBytes = function (index) {
    const seen = new Set();
    let bytes = 0;
    for (const entry of index.values()) {
      if (!entry || seen.has(entry.id)) continue;
      seen.add(entry.id);
      if (entry.blob instanceof Blob) bytes += entry.blob.size;
    }
    return { bytes: Math.round(bytes * BASE64_EXPANSION), images: seen.size };
  };

  // ========================================================================
  // Browser-only Convert formats (Phase 4b)
  // ========================================================================

  /**
   * Is this Convert checkbox value one of the browser-only export targets?
   * Used by `handleConvert` to partition the selection, and by `getFormatInfo`
   * to resolve a label/extension without touching the API whitelist.
   *
   * @param {string} format
   * @returns {boolean}
   */
  proto._isBrowserOnlyFormat = function (format) {
    return Object.prototype.hasOwnProperty.call(BROWSER_FORMATS, format);
  };

  /**
   * Label/extension/MIME/target record for a browser-only format, or null.
   * Returns the frozen record itself — callers must not mutate it.
   *
   * @param {string} format
   * @returns {{label:string, extension:string, mimeType:string, target:string, binary:boolean}|null}
   */
  proto._getBrowserFormatInfo = function (format) {
    return BROWSER_FORMATS[format] || null;
  };

  /**
   * Normalise an `exportContent` payload to a Blob for `conversionResults`.
   *
   * The payload SHAPE varies by target and is measured rather than assumed: the
   * zip targets hand back a Blob, standalone HTML hands back a string. A Blob
   * built from a JS string is UTF-8, so the charset is declared explicitly —
   * these documents routinely carry µ, ε and ₀, and a consumer that assumes
   * latin-1 would mangle them.
   *
   * @param {object} result - the `exportContent` return value
   * @param {string} format - browser-only format key
   * @returns {Blob}
   * @private
   */
  proto._toBrowserFormatBlob = function (result, format) {
    const info = BROWSER_FORMATS[format] || {};
    const data = result && result.data;

    if (typeof Blob !== "undefined" && data instanceof Blob) return data;
    if (typeof data === "string") {
      const mime = result.mediaType || info.mimeType || "text/html";
      return new Blob([data], { type: `${mime};charset=utf-8` });
    }
    if (data && data.byteLength != null) {
      return new Blob([data], { type: result.mediaType || info.mimeType });
    }
    throw new Error("The export produced no downloadable data.");
  };

  /**
   * QZ-3: the export facade's module, behind a method so a test can supply a
   * stub `exportContent` on an instance. The URL and the import are unchanged.
   * @returns {Promise<object>} the facade module
   * @private
   */
  proto._importScormExportFacade = function () {
    return import(EXPORT_FACADE_URL);
  };

  /**
   * PF-12: the hint under "Label the questions and answers", from the paper's own figures. Plain
   * words, written into a plain paragraph: nothing here announces. An example heading is quoted
   * only when the paper has one.
   *
   * @param {{ headings:number, example:?string, handwrittenPages:number, pages:number, answers:?number, answersLost?:number }} figures - from describeAnswerLabelling
   * @returns {string}
   */
  function composeAnswerLabelsHint(figures) {
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const found = `Found ${count(figures.headings, "printed question heading", "printed question headings")}${figures.example ? `, such as ${figures.example},` : ""} and handwriting on ${figures.handwrittenPages} of ${count(figures.pages, "page", "pages")}.`;
    const answers = figures.answers === null ? "Answers will be labelled" : figures.answers === 0
      ? "No answers could be labelled in the text as it stands, but any that are will be"
      : `Up to ${count(figures.answers, "answer", "answers")} will be labelled`;
    // PF-14: only when the text as MathPix read it gives more answers than the text now does.
    const lost = !figures.answersLost ? "" : figures.answersLost === 1
      ? " 1 other answer will not be labelled: its words have changed or been taken out."
      : ` ${figures.answersLost} other answers will not be labelled: their words have changed or been taken out.`;
    return `${found} ${answers} \u201CAnswer\u201D and the printed questions get a light style.${lost} This applies to the SCORM package and the web page (HTML). Untick it if the labels look wrong.`;
  }

  /**
   * PF-12: show the "Label the questions and answers" option only while the open paper passes the
   * answer test (printed question headings and handwriting), and write its hint. Called from the
   * convert-size refresh, so it runs when a session opens and after every edit. The box is ticked
   * each time the option appears and when a different session opens; an edit to the same session
   * never undoes a person's untick. Silent: no announce(), no live region. Absent markup is a no-op.
   *
   * @private
   */
  proto._refreshAnswerLabelsOption = function () {
    try {
      const option = document.getElementById(LABEL_ANSWERS_OPTION_ID);
      const box = document.getElementById(LABEL_ANSWERS_CHECKBOX_ID);
      const hint = document.getElementById(LABEL_ANSWERS_HINT_ID);
      if (!option || !box) return;
      const PM = window.MathPixPageMarkers;
      const session = this.restoredSession;
      let figures = null;
      if (session && typeof PM?.describeAnswerLabelling === "function" && typeof this.getCurrentMMDContent === "function") {
        const working = this._stripLongDescriptionAppendix(
          MathPixSessionRestorer.prototype._stripAiNotes.call(this, this.getCurrentMMDContent()),
        ).mmd;
        figures = PM.describeAnswerLabelling(session.linesData, { originalMMD: session.results?.mmd, workingMMD: working });
      }
      const show = !!(figures && figures.pass);
      const wasShown = !option.hidden;
      const sameSession = this._answerLabelsSession === session;
      this._answerLabelsSession = session;
      option.hidden = !show;
      if (!show) return;
      if (!wasShown || !sameSession) box.checked = true;
      if (hint) {
        const words = composeAnswerLabelsHint(figures);
        if (hint.textContent !== words) hint.textContent = words;
      }
    } catch (err) {
      logWarn("_refreshAnswerLabelsOption failed; the option is left as it was", err);
    }
  };

  /**
   * PF-12: the person's choice. Only a shown, unticked option says no. Missing or hidden reads as yes
   * and the build's own answer test decides, as it did before the option existed.
   *
   * @returns {boolean} the `labelAnswers` option for the build
   * @private
   */
  proto._readLabelAnswersChoice = function () {
    const option = document.getElementById(LABEL_ANSWERS_OPTION_ID);
    const box = document.getElementById(LABEL_ANSWERS_CHECKBOX_ID);
    if (!option || !box || option.hidden) return true;
    return box.checked !== false;
  };

  /**
   * QZ-3: the practice quiz blocks for this export, or nothing.
   *
   * Only when `MathPixQuizStore` holds a quiz for the open session AND its
   * Convert option is shown and ticked (`quizForExport`). The blocks are built
   * ONCE here with `MathPixQuizFormat.toQuizContent`, so both formats carry the
   * same string. A refusal (or a missing module) gives no blocks and one
   * plain-English line for the error list; it never stops the export.
   *
   * @returns {Promise<{content: (string|null), count: number, refusal: (string|null)}>}
   * @private
   */
  proto._prepareBrowserExportQuiz = async function () {
    const none = { content: null, count: 0, refusal: null };
    const store = window.MathPixQuizStore;
    if (!store || typeof store.quizForExport !== "function") return none;

    const quiz = store.quizForExport();
    if (!quiz) return none;

    const format = window.MathPixQuizFormat;
    if (!format || typeof format.toQuizContent !== "function") {
      return { ...none, refusal: `${QUIZ_REFUSAL_PREFIX} The quiz checker has not loaded.` };
    }

    let built;
    try {
      built = await format.toQuizContent(quiz);
    } catch (err) {
      built = { ok: false, errors: [{ questionId: null, field: "", message: (err && err.message) || String(err) }] };
    }

    if (!built || !built.ok || typeof built.content !== "string" || !built.content) {
      const errors = (built && built.errors) || [];
      logWarn("browser export: the practice quiz was refused and left out", errors);
      const first = errors[0];
      const where = first && first.questionId ? `Question ${first.questionId}: ` : "";
      const reason = first ? `${where}${first.message}` : "The quiz could not be checked";
      const more = errors.length > 1 ? ` (and ${errors.length - 1} more)` : "";
      return { ...none, refusal: `${QUIZ_REFUSAL_PREFIX} ${reason}${more}` };
    }

    return { content: built.content, count: quiz.questions.length, refusal: null };
  };

  /**
   * Build the browser-only export formats and hand each one to the SHARED
   * convert UI — the same progress rows and the same "Ready for Download"
   * buttons the API formats use. No Convert API call is made.
   *
   * **`download: false` is load-bearing, not tidiness.** The library's
   * `download()` performs a programmatic `<a>` click. After a multi-second
   * assembly the click no longer carries transient user activation, so the
   * browser classes it as an automatic download and silently discards it —
   * measured 27 July 2026 in BOTH Chrome and Firefox, with the status line
   * reporting success and no file reaching disk in either. Suppressing it here
   * leaves `triggerDownload`, reached from the user's click on the rendered
   * download button, as the only save path. That click always carries live
   * activation, so no browser gates it and repeat downloads work.
   *
   * Isolation: one shared build for both targets, then a per-format try/catch,
   * so a SCORM failure still yields the standalone HTML and neither can abort
   * the API formats (which have already run and are in `conversionResults`).
   *
   * @param {string[]} browserFormats - subset of BROWSER_FORMATS keys
   * @param {string[]} errorMessages  - shared sink, rendered once by the caller
   * @returns {Promise<void>} never rejects
   * @private
   */
  proto._runBrowserConvertFormats = async function (browserFormats, errorMessages) {
    // Parcel T-08a: this run's token; an abandoned run (new session restored,
    // Cancel) finds it out of date and writes nothing further, matching O-04.
    const runToken = this._runToken;
    const isCurrentRun = () => this._runToken === runToken;

    const statusEl = document.getElementById(CONVERT_STATUS_ID);
    const setStatus = (msg) => {
      if (statusEl && isCurrentRun()) statusEl.textContent = msg;
    };

    const failAll = (message) => {
      if (!isCurrentRun()) return;
      for (const format of browserFormats) {
        this.updateConvertProgressItem(format, "error", message);
        const info = BROWSER_FORMATS[format] || { label: format };
        errorMessages.push(`${info.label}: ${message}`);
      }
    };

    for (const format of browserFormats) {
      this.updateConvertProgressItem(format, "processing");
    }

    // --- one build, shared by both targets ---------------------------------
    // Chemistry already ran once in handleConvert for both branches, so it is
    // skipped here rather than run a second time.
    let content;
    try {
      setStatus("Building your export in this browser…");
      content = await this._buildScormExportContent({
        setStatus,
        skipChemistry: true,
        // PF-12: read once, for both formats, as the quiz option is read below.
        labelAnswers: this._readLabelAnswersChoice(),
      });
    } catch (err) {
      // The assembly's two caller-facing messages surface here verbatim:
      // "There is no document content to export yet." / "The markdown renderer
      // has not loaded yet."
      const message = (err && err.message) || String(err);
      logError("browser export: build failed", err);
      failAll(message);
      setStatus("");
      return;
    }

    // QZ-3: the practice quiz, appended ONCE after the shared build so both
    // formats carry it; refused → exported without it, and the reason joins the
    // error list (which stays on screen). Nothing held or option unticked →
    // content and every exportContent argument are exactly as before.
    const quizPart = await this._prepareBrowserExportQuiz();
    if (!isCurrentRun()) return; // T-08a
    if (quizPart.content) content = `${content}\n${quizPart.content}`;
    if (quizPart.refusal) errorMessages.push(quizPart.refusal);
    this._lastScormExportQuiz = {
      included: !!quizPart.content,
      count: quizPart.count,
      refusal: quizPart.refusal,
    };

    let exportContent;
    try {
      ({ exportContent } = await this._importScormExportFacade());
    } catch (err) {
      const message = "The export library could not be loaded.";
      logError("browser export: facade import failed", err);
      failAll(message);
      setStatus("");
      return;
    }
    if (!isCurrentRun()) return; // T-08a

    const build = this._lastScormExportBuild || {};

    // --- per-format, isolated ---------------------------------------------
    for (const format of browserFormats) {
      const info = BROWSER_FORMATS[format];
      try {
        setStatus(`Building the ${info.label.replace(/^(\w)(?=[a-z])/, (c) => c.toLowerCase())}…`);
        const result = await exportContent({
          content,
          // The assembly returns rendered HTML, not MMD.
          format: "html",
          target: info.target,
          title: build.metadata && build.metadata.title,
          metadata: build.metadata,
          // Same object reference for every target on purpose: options.imageResolver
          // closes over an export-local memo, so each image is base64-encoded once
          // across both packages rather than once per package.
          options: build.options,
          download: false,
          // QZ-3: only with a quiz. Never `scorm.reportScore`: the quiz is
          // practice, so no score is sent and no mastery score is written.
          // QZ-3b: and then no "passed" on close; completion is still reported.
          ...(quizPart.content
            ? { features: { quiz: true }, honestCompletionStatus: true }
            : {}),
        });

        if (!isCurrentRun()) return; // T-08a
        this.conversionResults.set(format, this._toBrowserFormatBlob(result, format));
        this.updateConvertProgressItem(format, "completed");
        logInfo(`browser export complete: ${format} → ${result && result.filename}`);
      } catch (err) {
        const message = (err && err.message) || String(err);
        logError(`browser export failed for ${format}`, err);
        if (!isCurrentRun()) return; // T-08a
        this.updateConvertProgressItem(format, "error", message);
        errorMessages.push(`${info.label}: ${message}`);
      }
    }

    if (!isCurrentRun()) return; // T-08a

    // Advisory notes, from the registry rather than the library's audit:
    // mathpix-markdown-it emits alt="" itself and the audit correctly reads that
    // as a decorative marker, so undescribed images produce ZERO warnings there.
    const stats = build.stats || {};
    const notes = [];
    const missingAlt = (stats.missingAlt || []).length;
    if (missingAlt) {
      notes.push(
        missingAlt === 1
          ? "1 image has no alt text."
          : `${missingAlt} images have no alt text.`,
      );
    }

    // EX-1: one picture that cannot be embedded is pushed by the registry pass,
    // the resolver and the library callback (and again for each format), so
    // count distinct sources, not pushes.
    const unembedded = new Set([
      ...(stats.misses || []),
      ...((build.resolverStats && build.resolverStats.skipped) || []),
    ]).size;
    if (unembedded) {
      const unembeddedNoun = unembedded === 1 ? "1 image" : `${unembedded} images`;
      notes.push(`${unembeddedNoun} could not be embedded.`);
      if (typeof this.showNotification === "function") {
        this.showNotification(
          `${unembeddedNoun} could not be embedded in the export.`,
          "warning",
        );
      }
    }

    setStatus(notes.length ? `Export ready. ${notes.join(" ")}` : "");
  };
})();
