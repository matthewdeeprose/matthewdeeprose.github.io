/**
 * @fileoverview MathPix Alt Text MMD Serialiser — caption sync between registry and MMD
 * @module MathPixAltTextMMDSerialiser
 * @requires MathPixImageRegistry (consumed at call time; not imported)
 * @version 1.0.0 (Stage 1.B — production module, tests extracted)
 * @since Image Manager Alt Text plan, Stage 1
 *
 * @description
 * Translates between registry caption titles and `\begin{figure}\caption{...}\end{figure}`
 * content in the MMD. Supports wrap, replace, unwrap, empty-caption, insert-caption, no-op,
 * and the MMD → registry read path. Multi-line `\caption{}` content is parsed across lines
 * (Stage 1.B fix) and flattened to a single space on registry round-trip.
 *
 * Design decision (post-Stage-0): captions live inside figure environments rather than as
 * bare paragraphs below an image. Adding a caption to a bare `![](url)` wraps it; clearing
 * the caption on a previously-bare image unwraps back to `![alt](url)`. The `originalSyntax`
 * field added in the Stage 0 addendum drives the unwrap-vs-keep-shell decision.
 *
 * Test suite lives in `mathpix-scripts/testing/mathpix-alt-text-serialiser-tests.js`
 * (`window.runStage1Tests`, `window.runStage1aTests`). Stage 2 extends this module with
 * appendix serialisation for long descriptions.
 *
 * @see mathpix-scripts/docs/alt-text/image-manager-alt-text-build-plan.md — Stage 1 spec
 * @see mathpix-image-registry.js — entry shape, `originalSyntax`, `title`, `updateTitle()`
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
      console.error(`[AltTextMMDSerialiser] ${message}`, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[AltTextMMDSerialiser] ${message}`, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[AltTextMMDSerialiser] ${message}`, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[AltTextMMDSerialiser] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const FIGURE_BEGIN = "\\begin{figure}";
  const FIGURE_END = "\\end{figure}";
  const CAPTION_SETUP_LINE = "\\captionsetup{labelformat=empty}";
  // M-10cd-2: the unmarked list item written before a figure block that would
  // otherwise sit in an open item after a nested list has closed.
  const EMPTY_LIST_ITEM_LINE = "\\item[]";
  const LIST_ITEM_LINE_PATTERN = /^\\item(?:\[|\s|$)/;
  const LIST_BEGIN_LINE_PATTERN = /^\\begin\{(?:itemize|enumerate)\}/;
  const LIST_END_LINE_PATTERN = /^\\end\{(?:itemize|enumerate)\}/;

  const DEFAULT_OPTIONS = Object.freeze({
    suppressFigureNumbering: true,
    includeMaxWidth: true,
  });

  // ============================================================================
  // STRING HELPERS
  // ============================================================================

  /**
   * Escape a string for use inside a RegExp.
   * @param {string} text
   * @returns {string}
   */
  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /**
   * Encode alt text for inclusion in `\includegraphics[alt={...}]`.
   * Escape backslashes first, then braces, so a backslash in input doesn't
   * get re-interpreted as an escape sequence for the inserted brace-escapes.
   * @param {string} text
   * @returns {string}
   */
  function escapeAltForLatex(text) {
    if (typeof text !== "string") return "";
    return encodeBracketEntities(
      flattenLineBreaks(text)
        .replace(/\\/g, "\\\\")
        .replace(/\{/g, "\\{")
        .replace(/\}/g, "\\}"),
    );
  }

  /**
   * Decode a string previously processed by `escapeAltForLatex`.
   * One left-to-right pass over the three escape tokens, after the bracket
   * entities are decoded.
   * @param {string} text
   * @returns {string}
   */
  function unescapeAltFromLatex(text) {
    if (typeof text !== "string") return "";
    return decodeBracketEntities(text).replace(/\\([\\{}])/g, "$1");
  }

  // ============================================================================
  // ROUND-TRIP ENCODING (UT-3, ledger entry 55)
  // ============================================================================
  //
  // A caption title or an alt text is free text, and the MMD syntax around it
  // reads certain characters as structure: a closing brace ends `\caption{}`, a
  // right square bracket ends a markdown alt or the `[...]` options of
  // `\includegraphics`, a line break splits the line every image parser reads.
  // Written raw, each of those either changed the text on the way back or cost
  // the picture. Each form now has an encode (used on every write) and the
  // decode that inverts it (used on every read). Text with none of those
  // characters is written byte-for-byte as before.
  //
  // The one deliberate normalisation: a line break in a title or an alt becomes
  // a single space, because both are one line of plain prose.
  //
  // `]` has no backslash escape that survives the image parsers (every one of
  // them stops at the first `]`), so it is written as the entity `&#93;`. To keep
  // that invertible, a literal `&#93;` already in the text (or `&amp;#93;`, and so
  // on) gains one `amp;` on write and loses one on read.

  const BRACKET_ENTITY_RE = /&((?:amp;)*)#93;/g;
  const AMP_ENTITY_UNIT = "amp;";

  /**
   * Line breaks become single spaces — alt text and titles are one line.
   * @param {string} text
   * @returns {string}
   */
  function flattenLineBreaks(text) {
    if (typeof text !== "string") return "";
    return text.replace(/\r\n|\r|\n/g, " ");
  }

  /**
   * Write every `]` as `&#93;`, first adding one `amp;` to any literal entity
   * run already present so the decode below cannot confuse the two.
   * @param {string} text
   * @returns {string}
   */
  function encodeBracketEntities(text) {
    return text
      .replace(BRACKET_ENTITY_RE, (m, amps) => `&${AMP_ENTITY_UNIT}${amps}#93;`)
      .replace(/\]/g, "&#93;");
  }

  /**
   * Inverse of `encodeBracketEntities`: a bare `&#93;` is `]`; a run with
   * `amp;` units loses one.
   * @param {string} text
   * @returns {string}
   */
  function decodeBracketEntities(text) {
    return text.replace(BRACKET_ENTITY_RE, (m, amps) =>
      amps === "" ? "]" : `&${amps.slice(AMP_ENTITY_UNIT.length)}#93;`,
    );
  }

  /**
   * Encode a caption title for `\caption{...}`. A backslash before a backslash,
   * a brace or the end of the text is doubled; the braces are left alone when
   * they balance (so `$x_{1}$` and `\frac{1}{2}` are unchanged) and escaped
   * individually when they do not.
   * @param {string} title
   * @returns {string}
   */
  function encodeCaptionTitle(title) {
    if (typeof title !== "string") return "";
    const doubled = flattenLineBreaks(title).replace(/\\(?=[\\{}]|$)/g, "\\\\");
    let depth = 0;
    let balanced = true;
    for (let i = 0; i < doubled.length && balanced; i++) {
      const ch = doubled[i];
      if (ch === "\\") {
        i++;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth < 0) balanced = false;
      }
    }
    if (balanced && depth === 0) return doubled;

    let out = "";
    for (let i = 0; i < doubled.length; i++) {
      const ch = doubled[i];
      if (ch === "\\") {
        out += ch + (doubled[i + 1] || "");
        i++;
      } else if (ch === "{" || ch === "}") {
        out += "\\" + ch;
      } else {
        out += ch;
      }
    }
    return out;
  }

  /**
   * Decode the content of a `\caption{...}` written by `encodeCaptionTitle`.
   * @param {string} raw
   * @returns {string}
   */
  function decodeCaptionTitle(raw) {
    if (typeof raw !== "string") return "";
    return raw.replace(/\\([\\{}])/g, "$1");
  }

  /**
   * Encode an alt text for a markdown `![alt](url)`. Brackets that balance and
   * never form `](` are left alone; otherwise every `[` becomes `\[` and every
   * `]` becomes `&#93;`. A backslash before a backslash, a `[` or the end of the
   * text is doubled.
   * @param {string} alt
   * @returns {string}
   */
  function encodeAltForMarkdown(alt) {
    if (typeof alt !== "string") return "";
    const doubled = flattenLineBreaks(alt).replace(/\\(?=[\\[]|$)/g, "\\\\");
    let depth = 0;
    let safe = true;
    for (let i = 0; i < doubled.length && safe; i++) {
      const ch = doubled[i];
      if (ch === "\\") {
        if (doubled[i + 1] === "]") safe = false;
        i++;
      } else if (ch === "[") {
        depth++;
      } else if (ch === "]") {
        depth--;
        if (depth < 0 || doubled[i + 1] === "(") safe = false;
      }
    }
    if (safe && depth === 0) {
      return doubled.replace(BRACKET_ENTITY_RE, (m, amps) => `&${AMP_ENTITY_UNIT}${amps}#93;`);
    }
    return encodeBracketEntities(doubled).replace(/\[/g, "\\[");
  }

  /**
   * Decode the alt of a markdown image written by `encodeAltForMarkdown`.
   * @param {string} raw
   * @returns {string}
   */
  function decodeAltFromMarkdown(raw) {
    if (typeof raw !== "string") return "";
    return decodeBracketEntities(raw).replace(/\\([\\[])/g, "$1");
  }

  /**
   * Find the matching `}` for the `{` at `openIndex` in `text`. Handles
   * LaTeX-style backslash-escapes — `\{` and `\}` do not affect depth.
   *
   * @param {string} text
   * @param {number} openIndex - Index of the opening `{` (must be `{`).
   * @returns {number} Index of the matching `}`, or -1 if not found.
   */
  function findMatchingBrace(text, openIndex) {
    if (typeof text !== "string" || text[openIndex] !== "{") return -1;
    let depth = 0;
    for (let i = openIndex; i < text.length; i++) {
      if (text[i] === "\\" && i + 1 < text.length) {
        i++;
        continue;
      }
      if (text[i] === "{") {
        depth++;
      } else if (text[i] === "}") {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  // ============================================================================
  // IMAGE LOCATION
  // ============================================================================

  /**
   * Locate an image entry's reference inside an MMD string. Tries exact
   * match on `entry.mmdReference` first, then falls back to a URL-pattern
   * regex based on `entry.originalSyntax`.
   *
   * Discovery 18: the URL-regex fallback is two-prong. When a CDN→blob
   * `imageBlobUrlMap` is supplied (restored sessions hold it on the
   * session-restorer instance), the fallback first builds a regex from
   * the blob URL form and scans the MMD. If that misses, it falls back
   * to the CDN URL form as a safety net. The safety net always runs
   * even when the map HAS an entry — needed in case the blob URL has
   * been revoked from the MMD between the map being populated and the
   * lookup running (e.g. a hand-edit that removed the blob form).
   *
   * Omitting the third argument preserves the legacy single-prong
   * fallback that matches against `entry.originalUrl` directly.
   *
   * @param {string} mmd
   * @param {Object} entry - Registry entry (must have at least mmdReference + originalUrl).
   * @param {Map<string, string>} [imageBlobUrlMap=null] - Optional CDN→blob URL map.
   *   When provided, the URL-regex fallback tries the blob form before the CDN form.
   * @returns {{ found: boolean, lineIndex?: number, viaFallback?: boolean }}
   */
  function findImage(mmd, entry, imageBlobUrlMap = null) {
    if (typeof mmd !== "string" || !entry) return { found: false };
    const lines = mmd.split("\n");

    if (entry.mmdReference) {
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].includes(entry.mmdReference)) {
          return { found: true, lineIndex: i, viaFallback: false };
        }
      }
    }

    if (!entry.originalUrl) return { found: false };

    // Two-prong fallback: try the blob URL first (if the map has it),
    // then the CDN URL as the always-tried safety net. Order matters
    // for restored sessions; the safety net catches the case where the
    // map's blob URL has been revoked from the MMD since population.
    const candidateUrls = [];
    if (imageBlobUrlMap && typeof imageBlobUrlMap.get === "function") {
      const blobUrl = imageBlobUrlMap.get(entry.originalUrl);
      if (blobUrl && blobUrl !== entry.originalUrl) {
        candidateUrls.push(blobUrl);
      }
    }
    candidateUrls.push(entry.originalUrl);

    // For each URL, the stored syntax is tried first and the other syntax
    // second: a figure-wrap or restore can leave the MMD in the other form
    // while the entry still records the syntax it was created in.
    for (const url of candidateUrls) {
      const escapedUrl = escapeRegExp(url);
      const includegraphicsPattern = new RegExp(
        `\\\\includegraphics\\s*(\\[[^\\]]*\\])?\\s*\\{${escapedUrl}\\}`,
      );
      const markdownPattern = new RegExp(
        `!\\[(?:[^\\]]|\\](?!\\())*\\]\\(${escapedUrl}\\)`,
      );
      const patterns =
        entry.originalSyntax === "includegraphics"
          ? [includegraphicsPattern, markdownPattern]
          : [markdownPattern, includegraphicsPattern];
      for (const pattern of patterns) {
        for (let i = 0; i < lines.length; i++) {
          if (pattern.test(lines[i])) {
            logWarn(
              `findImage(): fell back to URL regex for entry ${entry.id || "?"} (mmdReference no longer matches)`,
            );
            return { found: true, lineIndex: i, viaFallback: true };
          }
        }
      }
    }

    return { found: false };
  }

  /**
   * Determine whether `lines[imageLineIndex]` sits inside a `\begin{figure}...\end{figure}`
   * environment, and if so, where any caption + captionsetup commands live.
   *
   * @param {Array<string>} lines
   * @param {number} imageLineIndex
   * @returns {Object} Context descriptor — see fields below.
   */
  function detectFigureContext(lines, imageLineIndex) {
    let beginIndex = null;
    for (let i = imageLineIndex - 1; i >= 0; i--) {
      const trimmed = lines[i].trim();
      if (trimmed === FIGURE_BEGIN) {
        beginIndex = i;
        break;
      }
      if (trimmed === FIGURE_END) {
        return { inFigure: false };
      }
    }
    if (beginIndex === null) return { inFigure: false };

    let endIndex = null;
    for (let i = imageLineIndex + 1; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (trimmed === FIGURE_END) {
        endIndex = i;
        break;
      }
      if (trimmed === FIGURE_BEGIN) {
        logWarn(
          "detectFigureContext(): nested \\begin{figure} before matching \\end{figure} — treating as outside figure env",
        );
        return { inFigure: false };
      }
    }
    if (endIndex === null) return { inFigure: false };

    let captionIndex = null;
    let captionEndIndex = null;
    let captionText = null;
    let captionSetupIndex = null;

    for (let i = beginIndex + 1; i < endIndex; i++) {
      const line = lines[i];

      if (captionSetupIndex === null && line.includes("\\captionsetup{")) {
        captionSetupIndex = i;
      }

      if (captionIndex === null) {
        const tagIdx = line.indexOf("\\caption{");
        if (tagIdx !== -1) {
          const openBraceIdx = tagIdx + "\\caption".length;
          const singleLineCloseIdx = findMatchingBrace(line, openBraceIdx);
          if (singleLineCloseIdx !== -1) {
            captionIndex = i;
            captionEndIndex = i;
            captionText = decodeCaptionTitle(
              line.substring(openBraceIdx + 1, singleLineCloseIdx),
            );
          } else {
            // Stage 1.B: span multiple lines until the closing brace is found
            // (or the end of the figure env). Flatten internal newlines to a
            // single space when storing captionText so write-back stays single-line.
            const joined = lines.slice(i, endIndex).join("\n");
            const joinedCloseIdx = findMatchingBrace(joined, openBraceIdx);
            if (joinedCloseIdx === -1) {
              logWarn(
                "detectFigureContext(): \\caption{ has unbalanced braces across figure env — caption parse skipped",
              );
            } else {
              const lineOffset =
                joined.substring(0, joinedCloseIdx + 1).split("\n").length - 1;
              captionIndex = i;
              captionEndIndex = i + lineOffset;
              captionText = decodeCaptionTitle(
                joined
                  .substring(openBraceIdx + 1, joinedCloseIdx)
                  .replace(/\n/g, " "),
              );
            }
          }
        }
      }
    }

    return {
      inFigure: true,
      beginIndex,
      endIndex,
      captionIndex,
      captionEndIndex,
      captionText,
      captionSetupIndex,
    };
  }

  // ============================================================================
  // INTERNAL WRITE TRANSFORMATIONS
  // ============================================================================

  /**
   * Build the `\includegraphics[...]{url}` line for a wrap or rebuild operation.
   * @private
   */
  function _buildIncludegraphicsLine(url, altText, options) {
    const escapedAlt = escapeAltForLatex(altText || "");
    const optionParts = [`alt={${escapedAlt}}`];
    if (options.includeMaxWidth) {
      optionParts.push("max width=\\textwidth");
    }
    return `\\includegraphics[${optionParts.join(",")}]{${url}}`;
  }

  /**
   * Build the figure block (as an array of lines) for the wrap operation.
   * @private
   */
  function _buildFigureBlock(url, altText, captionText, options) {
    const block = [FIGURE_BEGIN, _buildIncludegraphicsLine(url, altText, options)];
    if (options.suppressFigureNumbering) block.push(CAPTION_SETUP_LINE);
    block.push(`\\caption{${encodeCaptionTitle(captionText)}}`);
    block.push(FIGURE_END);
    return block;
  }

  /**
   * Parse `![alt](url)` from a markdown image line. Returns the first match.
   * Returns null if the line contains content beyond the image syntax — we
   * refuse to wrap inline images in Stage 1.A to avoid mangling surrounding text.
   * @private
   */
  function _parseMarkdownImage(line) {
    const trimmed = line.trim();
    const m = /^!\[((?:[^\]]|\](?!\())*)\]\(([^)]+)\)$/.exec(trimmed);
    if (!m) return null;
    return { alt: m[1], url: m[2] };
  }

  /**
   * Parse `\includegraphics[opts]{url}` from a line. Bare includegraphics only —
   * line must contain just the command (after trim). Stage 1.B will broaden.
   * @private
   */
  function _parseIncludegraphics(line) {
    const trimmed = line.trim();
    const m = /^\\includegraphics\s*(\[([^\]]*)\])?\s*\{([^}]+)\}$/.exec(trimmed);
    if (!m) return null;
    return { options: m[2] || "", url: m[3] };
  }

  /**
   * M-10cd-2: true when the picture line sits in an open list item AFTER a
   * nested list has closed (the shape in which the library shows the figure
   * block as raw text). Walks upward from the picture: a list end raises the
   * depth and its begin lowers it; text lines are walked past. At depth zero an
   * `\item` is the open item (true only if a nested list closed on the way, so
   * a picture straight after its own `\item` is left alone), and a list begin
   * is the top of the list with no item open (false: left out on purpose). The
   * top of the text means the picture is outside any list (false).
   * @private
   * @param {Array<string>} lines
   * @param {number} idx - index of the picture line
   * @returns {boolean}
   */
  function _isAfterNestedListInOpenItem(lines, idx) {
    let depth = 0;
    let nestedListClosed = false;
    for (let i = idx - 1; i >= 0; i--) {
      const trimmed = lines[i].trim();
      if (LIST_END_LINE_PATTERN.test(trimmed)) {
        depth++;
        nestedListClosed = true;
        continue;
      }
      if (LIST_BEGIN_LINE_PATTERN.test(trimmed)) {
        if (depth === 0) return false;
        depth--;
        continue;
      }
      if (depth === 0 && LIST_ITEM_LINE_PATTERN.test(trimmed)) {
        return nestedListClosed;
      }
    }
    return false;
  }

  /**
   * Wrap a bare image line into a figure environment. Returns an object with the
   * updated lines array plus the new `\includegraphics` line we just inserted
   * (so the caller can refresh `entry.mmdReference`). Returns null if the line
   * couldn't be parsed (e.g. inline image with surrounding text).
   * @private
   * @returns {{ lines: Array<string>, newMmdReference: string, newSyntax: string }|null}
   */
  function _wrapBareImage(lines, idx, entry, options) {
    const line = lines[idx];
    let url = entry.originalUrl;
    let altForFigure = "";

    if (entry.originalSyntax === "markdown") {
      const parsed = _parseMarkdownImage(line);
      if (!parsed) {
        logWarn(
          `_wrapBareImage(): line is not a stand-alone markdown image — refusing to wrap. Line: ${JSON.stringify(line)}`,
        );
        return null;
      }
      url = parsed.url;
      altForFigure = decodeAltFromMarkdown(parsed.alt);
    } else {
      const parsed = _parseIncludegraphics(line);
      if (!parsed) {
        logWarn(
          `_wrapBareImage(): line is not a stand-alone \\includegraphics — refusing to wrap. Line: ${JSON.stringify(line)}`,
        );
        return null;
      }
      url = parsed.url;
      altForFigure = entry.altText || "";
    }

    const figureBlock = _buildFigureBlock(url, altForFigure, entry.title, options);
    // figureBlock[1] is the `\includegraphics[...]{url}` line — the new
    // mmdReference for the entry. Capture it before splice so any later refactor
    // that omits `max width=\textwidth` or otherwise re-shapes the line is
    // reflected verbatim, not reconstructed from a template.
    const newMmdReference = figureBlock[1];

    // M-10cd-2: start a new unmarked list item first, so the block is not
    // left as raw text inside an open item after a nested list. The block
    // itself is unchanged, so newMmdReference above is still its own line.
    const startsNewItem = _isAfterNestedListInOpenItem(lines, idx);
    const blockLines = startsNewItem
      ? [EMPTY_LIST_ITEM_LINE, ...figureBlock]
      : figureBlock;

    lines.splice(idx, 1, ...blockLines);
    let insertStart = idx;
    let insertEnd = idx + blockLines.length - 1;

    if (insertStart > 0 && lines[insertStart - 1].trim() !== "") {
      lines.splice(insertStart, 0, "");
      insertStart++;
      insertEnd++;
    }
    if (insertEnd + 1 < lines.length && lines[insertEnd + 1].trim() !== "") {
      lines.splice(insertEnd + 1, 0, "");
    }
    return { lines, newMmdReference, newSyntax: "includegraphics" };
  }

  /**
   * Replace the content of an existing `\caption{X}` with `newText`. Handles
   * both single-line and multi-line caption ranges. When the caption spans
   * multiple lines (Stage 1.B fix), the entire range is collapsed to one line
   * after replacement; round-trip stability is preserved because subsequent
   * reads of the resulting MMD see a fully single-line `\caption{...}`.
   * @private
   */
  function _replaceCaptionContent(lines, ctx, newText) {
    const startIdx = ctx.captionIndex;
    const endIdx = typeof ctx.captionEndIndex === "number" ? ctx.captionEndIndex : startIdx;

    if (startIdx === endIdx) {
      const line = lines[startIdx];
      const tagIdx = line.indexOf("\\caption{");
      const openBraceIdx = tagIdx + "\\caption".length;
      const closeBraceIdx = findMatchingBrace(line, openBraceIdx);
      if (closeBraceIdx === -1) {
        logWarn("_replaceCaptionContent(): could not find matching brace — skipping");
        return null;
      }
      lines[startIdx] =
        line.substring(0, openBraceIdx + 1) + newText + line.substring(closeBraceIdx);
      return lines;
    }

    const startLine = lines[startIdx];
    const tagIdx = startLine.indexOf("\\caption{");
    const openBraceIdx = tagIdx + "\\caption".length;
    const joined = lines.slice(startIdx, endIdx + 1).join("\n");
    const joinedCloseIdx = findMatchingBrace(joined, openBraceIdx);
    if (joinedCloseIdx === -1) {
      logWarn(
        "_replaceCaptionContent(): multi-line caption has unbalanced braces — skipping",
      );
      return null;
    }
    const prefix = startLine.substring(0, openBraceIdx + 1);
    // Tail-after-close-brace strips internal newlines so the collapsed line
    // remains a single line; anything after the closing brace was extra
    // intra-figure content that we don't carry over (typical input has just `}`).
    const tail = joined.substring(joinedCloseIdx).replace(/\n/g, "");
    const collapsed = prefix + newText + tail;
    lines.splice(startIdx, endIdx - startIdx + 1, collapsed);
    return lines;
  }

  /**
   * Unwrap a figure environment back to a bare `![alt](url)` line. Used when
   * the registry caption is cleared and `originalSyntax === "markdown"`.
   * Returns the new bare image line so the caller can refresh `entry.mmdReference`.
   * @private
   * @returns {{ lines: Array<string>, newMmdReference: string, newSyntax: string }|null}
   */
  function _unwrapFigureEnv(lines, ctx) {
    let includegraphicsIdx = null;
    for (let i = ctx.beginIndex + 1; i < ctx.endIndex; i++) {
      if (lines[i].includes("\\includegraphics")) {
        includegraphicsIdx = i;
        break;
      }
    }
    if (includegraphicsIdx === null) {
      logWarn("_unwrapFigureEnv(): no \\includegraphics line found inside figure env");
      return null;
    }

    const igLine = lines[includegraphicsIdx];
    const igMatch =
      /\\includegraphics\s*(\[([^\]]*)\])?\s*\{([^}]+)\}/.exec(igLine);
    if (!igMatch) {
      logWarn("_unwrapFigureEnv(): could not parse \\includegraphics line");
      return null;
    }
    const optionsStr = igMatch[2] || "";
    const url = igMatch[3];

    let altRaw = "";
    const altMatch = /(?:^|,)\s*alt\s*=\s*\{/.exec(optionsStr);
    if (altMatch) {
      const braceStart = altMatch.index + altMatch[0].length - 1;
      const braceEnd = findMatchingBrace(optionsStr, braceStart);
      if (braceEnd !== -1) {
        altRaw = optionsStr.substring(braceStart + 1, braceEnd);
      }
    }
    const alt = unescapeAltFromLatex(altRaw);

    const bareLine = `![${encodeAltForMarkdown(alt)}](${url})`;
    lines.splice(ctx.beginIndex, ctx.endIndex - ctx.beginIndex + 1, bareLine);
    return { lines, newMmdReference: bareLine, newSyntax: "markdown" };
  }

  /**
   * Refresh an entry's `mmdReference` and `syntax` in the registry after wrap
   * or unwrap has mutated the MMD. No-op when no registry was supplied (so
   * `writeCaption` remains callable in standalone mode).
   *
   * Uses `updateImageReference` — a narrow setter that touches only the two
   * reference fields plus `isModified` and the registry's `lastUpdated`. We
   * deliberately do NOT use `replaceImage` here: that method flips `status`
   * to `"user-replaced"` and stamps `replacedAt`, which is correct for a real
   * image swap but wrong for a caption-driven MMD reshape.
   *
   * @private
   */
  function _refreshEntryReference(registry, id, newMmdReference, newSyntax) {
    if (!registry || typeof registry.updateImageReference !== "function") return;
    registry.updateImageReference(id, newMmdReference, newSyntax);
  }

  // ============================================================================
  // PUBLIC: writeCaption
  // ============================================================================

  /**
   * Apply a single entry's caption state to the MMD. The state machine described
   * in the Stage 1 build plan (§ "Behaviour spec") is realised here.
   *
   * When a `registry` is provided, wrap and unwrap transformations also refresh
   * the entry's `mmdReference` and `syntax` in-place via `updateImageReference`
   * (see `_refreshEntryReference` for the deliberate choice over `replaceImage`),
   * so a subsequent call on the same `(mmd, registry)` pair locates the image
   * correctly instead of falling through to `image-not-found`. `originalSyntax`
   * is preserved across the refresh. No-op / replace-caption / empty-caption /
   * insert-caption do not touch the registry — they only mutate the caption line.
   *
   * @param {string} mmd
   * @param {Object} entry - Registry entry (read-only — caller decides whether to write back).
   * @param {Object} [opts] - Same shape as `DEFAULT_OPTIONS`.
   * @param {Object} [registry] - MathPixImageRegistry instance. Optional;
   *   when supplied, wrap/unwrap refresh `entry.mmdReference` and `entry.syntax`.
   * @param {Map<string, string>} [imageBlobUrlMap=null] - Discovery 18 — passed through
   *   to `findImage` so the URL-regex fallback can match blob-URL-rewritten MMD on
   *   restored sessions.
   * @returns {{ mmd: string, transformed: boolean, action: string }}
   */
  function writeCaption(mmd, entry, opts, registry, imageBlobUrlMap = null) {
    const options = Object.assign({}, DEFAULT_OPTIONS, opts || {});
    if (typeof mmd !== "string" || !entry) {
      return { mmd: mmd || "", transformed: false, action: "no-op" };
    }

    const loc = findImage(mmd, entry, imageBlobUrlMap);
    if (!loc.found) {
      logWarn(`writeCaption(): image not found for entry ${entry.id || "?"}`);
      return { mmd, transformed: false, action: "image-not-found" };
    }

    const lines = mmd.split("\n");
    const ctx = detectFigureContext(lines, loc.lineIndex);
    const T = typeof entry.title === "string" ? entry.title : "";

    if (!ctx.inFigure) {
      if (T === "") {
        return { mmd, transformed: false, action: "no-op" };
      }
      const wrapped = _wrapBareImage(lines, loc.lineIndex, entry, options);
      if (wrapped === null) {
        return { mmd, transformed: false, action: "no-op" };
      }
      _refreshEntryReference(
        registry,
        entry.id,
        wrapped.newMmdReference,
        wrapped.newSyntax,
      );
      return { mmd: wrapped.lines.join("\n"), transformed: true, action: "wrap" };
    }

    if (ctx.captionIndex !== null) {
      const X = ctx.captionText;
      if (X === T) {
        return { mmd, transformed: false, action: "no-op" };
      }
      if (T !== "") {
        const replaced = _replaceCaptionContent(lines, ctx, encodeCaptionTitle(T));
        if (replaced === null) {
          return { mmd, transformed: false, action: "no-op" };
        }
        return { mmd: replaced.join("\n"), transformed: true, action: "replace-caption" };
      }
      if (entry.originalSyntax === "markdown") {
        const unwrapped = _unwrapFigureEnv(lines, ctx);
        if (unwrapped === null) {
          return { mmd, transformed: false, action: "no-op" };
        }
        _refreshEntryReference(
          registry,
          entry.id,
          unwrapped.newMmdReference,
          unwrapped.newSyntax,
        );
        return { mmd: unwrapped.lines.join("\n"), transformed: true, action: "unwrap" };
      }
      const emptied = _replaceCaptionContent(lines, ctx, "");
      if (emptied === null) {
        return { mmd, transformed: false, action: "no-op" };
      }
      return { mmd: emptied.join("\n"), transformed: true, action: "empty-caption" };
    }

    if (T === "") {
      return { mmd, transformed: false, action: "no-op" };
    }
    lines.splice(ctx.endIndex, 0, `\\caption{${encodeCaptionTitle(T)}}`);
    return { mmd: lines.join("\n"), transformed: true, action: "insert-caption" };
  }

  // ============================================================================
  // PUBLIC: writeAllCaptions
  // ============================================================================

  /**
   * Apply every registry entry's caption state to the MMD in turn. Returns the
   * accumulated MMD plus a count of transformations and a per-action breakdown.
   *
   * @param {string} mmd
   * @param {Object} registry - MathPixImageRegistry instance (exposes getAllImages()).
   * @param {Object} [opts]
   * @param {Map<string, string>} [imageBlobUrlMap=null] - Discovery 18 — passed through
   *   to each `writeCaption` call so post-restore image lookups succeed.
   * @returns {{ mmd: string, transformations: number, actions: Object }}
   */
  function writeAllCaptions(mmd, registry, opts, imageBlobUrlMap = null) {
    if (!registry || typeof registry.getAllImages !== "function") {
      logError("writeAllCaptions(): registry is missing getAllImages()");
      return { mmd: mmd || "", transformations: 0, actions: {} };
    }
    let current = typeof mmd === "string" ? mmd : "";
    let transformations = 0;
    const actions = {};
    for (const entry of registry.getAllImages()) {
      const result = writeCaption(current, entry, opts, registry, imageBlobUrlMap);
      current = result.mmd;
      if (result.transformed) transformations++;
      actions[result.action] = (actions[result.action] || 0) + 1;
    }
    logInfo(
      `writeAllCaptions(): ${transformations} transformations across ${Object.values(actions).reduce((a, b) => a + b, 0)} entries`,
    );
    return { mmd: current, transformations, actions };
  }

  // ============================================================================
  // PUBLIC: parseCaptions
  // ============================================================================

  /**
   * Read captions from the MMD and update each matching registry entry's title.
   * MMD wins — when the MMD value differs from the registry value, the registry
   * is updated. When values already agree, the registry is left untouched so we
   * don't spuriously flip `isModified` on every parse.
   *
   * @param {string} mmd
   * @param {Object} registry - MathPixImageRegistry instance.
   * @param {Map<string, string>} [imageBlobUrlMap=null] - Discovery 18 — passed through
   *   to `findImage` so post-restore image lookups succeed.
   * @returns {{ processed: number, updated: number, skipped: number, notFound: number }}
   */
  function parseCaptions(mmd, registry, imageBlobUrlMap = null) {
    if (!registry || typeof registry.getAllImages !== "function") {
      logError("parseCaptions(): registry is missing getAllImages()");
      return { processed: 0, updated: 0, skipped: 0, notFound: 0 };
    }
    if (typeof mmd !== "string") {
      logError("parseCaptions(): mmd must be a string");
      return { processed: 0, updated: 0, skipped: 0, notFound: 0 };
    }

    let processed = 0;
    let updated = 0;
    let skipped = 0;
    let notFound = 0;
    const lines = mmd.split("\n");

    for (const entry of registry.getAllImages()) {
      processed++;
      const loc = findImage(mmd, entry, imageBlobUrlMap);
      if (!loc.found) {
        logWarn(`parseCaptions(): image not found for entry ${entry.id || "?"}`);
        notFound++;
        continue;
      }
      const ctx = detectFigureContext(lines, loc.lineIndex);
      let newTitle = "";
      if (ctx.inFigure && ctx.captionIndex !== null) {
        newTitle = ctx.captionText;
      }
      if (newTitle === entry.title) {
        skipped++;
        continue;
      }
      const ok = registry.updateTitle(
        entry.id,
        newTitle,
        window.MathPixAltTextProvenance.nextSource(entry.titleSource),
      );
      if (ok) {
        updated++;
      } else {
        logWarn(
          `parseCaptions(): updateTitle returned false for entry ${entry.id || "?"}`,
        );
      }
    }
    logInfo(
      `parseCaptions(): processed=${processed} updated=${updated} skipped=${skipped} notFound=${notFound}`,
    );
    return { processed, updated, skipped, notFound };
  }

  // ============================================================================
  // PUBLIC: captureCaptionsIntoEmptyTitles
  // ============================================================================

  /**
   * Capture each figure's `\caption{}` into its registry entry's `title` when
   * that title is still empty, stamping the captured value with source
   * "original". Reuses `findImage` + `detectFigureContext` so the
   * caption-to-image association is identical to the rest of the serialiser.
   *
   * Only empty titles are filled, and a frozen source is never disturbed: an
   * entry whose title already holds text, or whose `titleSource` is "user" or
   * "ai-reviewed", is left untouched so a human-authored or human-approved
   * caption is never overwritten.
   *
   * Intended to run before the chemistry description writer so a real OCR
   * caption present in the MMD seeds the title ahead of any synthesised one.
   *
   * @param {string} mmd
   * @param {Object} registry - MathPixImageRegistry instance (exposes getAllImages()).
   * @returns {{ captured: number, skipped: number, examined: number }}
   */
  function captureCaptionsIntoEmptyTitles(mmd, registry) {
    if (
      typeof mmd !== "string" ||
      mmd.length === 0 ||
      !registry ||
      typeof registry.getAllImages !== "function"
    ) {
      logWarn(
        "captureCaptionsIntoEmptyTitles(): mmd must be a non-empty string and registry must expose getAllImages()",
      );
      return { captured: 0, skipped: 0, examined: 0 };
    }

    const lines = mmd.split("\n");
    let captured = 0;
    let skipped = 0;
    let examined = 0;

    for (const entry of registry.getAllImages()) {
      examined++;
      const title = typeof entry.title === "string" ? entry.title : "";

      // Fill an empty title only, and never touch a frozen source.
      if (
        title !== "" ||
        entry.titleSource === "user" ||
        entry.titleSource === "ai-reviewed"
      ) {
        skipped++;
        logDebug(
          `captureCaptionsIntoEmptyTitles(): skipped entry ${entry.id || "?"} (title present or frozen source "${entry.titleSource}")`,
        );
        continue;
      }

      const loc = findImage(mmd, entry, null);
      if (!loc.found) {
        skipped++;
        logDebug(
          `captureCaptionsIntoEmptyTitles(): image not found for entry ${entry.id || "?"}`,
        );
        continue;
      }

      const ctx = detectFigureContext(lines, loc.lineIndex);
      if (
        ctx.inFigure &&
        ctx.captionIndex !== null &&
        typeof ctx.captionText === "string" &&
        ctx.captionText !== ""
      ) {
        registry.updateTitle(entry.id, ctx.captionText, "original");
        captured++;
        logDebug(
          `captureCaptionsIntoEmptyTitles(): captured caption for entry ${entry.id || "?"} → "${ctx.captionText}"`,
        );
      } else {
        // No figure caption to capture — count as skipped so
        // examined === captured + skipped holds.
        skipped++;
        logDebug(
          `captureCaptionsIntoEmptyTitles(): no figure caption for entry ${entry.id || "?"}`,
        );
      }
    }

    logInfo(
      `captureCaptionsIntoEmptyTitles(): captured=${captured} skipped=${skipped} examined=${examined}`,
    );
    return { captured, skipped, examined };
  }

  // ============================================================================
  // STAGE 2.A — APPENDIX CONSTANTS
  // ============================================================================

  /**
   * Frozen set of action keys emitted by writeAppendix / parseAppendix.
   * Promoted to a constant rather than relying on string literals at call
   * sites per the Stage 1.B lesson about stringly-typed action keys drifting
   * between implementation and tests. Internal — not exposed on the namespace.
   *
   * @private
   */
  const APPENDIX_ACTIONS = Object.freeze({
    CREATED: "created-appendix",
    APPENDED: "appended-entry",
    UPDATED: "updated-entry",
    REMOVED_ENTRY: "removed-entry",
    REMOVED_APPENDIX: "removed-appendix",
    NO_OP: "no-op",
    ENTRY_NOT_MAPPED: "entry-not-mapped",
  });

  const APPENDIX_MARKER_RE = /<!--\s*img-desc:([^\s>][^\s>]*?)\s*-->/;
  const APPENDIX_HEADING_RE = /^(#{1,6})\s+\S/;

  // TC-1 (26 September 2026). The marker that opens an entry's "Text in the
  // image" subsection: `<!-- img-text:<id> -->`, the img-desc form with "text"
  // in place of "desc". Decision (Matthew, via the side-assist): the boundary
  // between an entry's long description and its text-in-image subsection is
  // this MARKER COMMENT, not the heading text. Two readers parse an entry body
  // back out of the MMD — `_parseAppendixEntries` here, which reconcile runs on
  // every Image Manager open, and `extractWorkingLongById` in
  // mathpix-chemistry-registry-writer.js, whose adopt path freezes what it
  // copies. Both must end the body at this marker, or the subsection is taken
  // into `longDescription` and grows on every open. A heading match would also
  // cut short any long description that carries its own "Text in the image"
  // heading. Exported so the chemistry reader uses this constant rather than a
  // copy of it.
  const TEXT_IN_IMAGE_MARKER_KEY = "img-text";
  const TEXT_IN_IMAGE_MARKER_RE = new RegExp(
    "<!--\\s*" + TEXT_IN_IMAGE_MARKER_KEY + ":([^\\s>][^\\s>]*?)\\s*-->",
  );
  const APPENDIX_FENCE_RE = /^(```|~~~)/;

  // CTX-P1. The deepest level markdown has; every level computed in this module
  // is capped at it. The existing Stage 2.A routines — buildAppendix BELOW this
  // point — spell it literally and are deliberately left as they are, per the
  // do-not-refactor-working-code rule; this const governs new code only.
  const MAX_HEADING_LEVEL = 6;

  // CTX-P1. Matches the leading hash run WITH its indentation captured, so a
  // rewrite can replace the hashes and put the line's own whitespace back.
  // Deliberately separate from APPENDIX_HEADING_RE, which tests a TRIMMED line
  // and so cannot carry indentation.
  const HEADING_HASHES_RE = /^(\s*)#{1,6}/;

  // ============================================================================
  // STAGE 2.A — HEADING-LEVEL DETECTION
  // ============================================================================

  /**
   * Find the shallowest ATX heading level present in the MMD. Returns 1–6 for
   * the smallest `#`-count among heading lines, or `null` if the document
   * contains no headings at all. Fenced code blocks (``` or ~~~) are skipped
   * so `# Comment` lines inside code samples do not shift the appendix level.
   *
   * Setext-style headings and LaTeX `\section*{}` are not considered — the
   * heading-level rule of Stage 2 is about the markdown heading hierarchy
   * that Mathpix Convert promotes to LaTeX sectioning, not already-LaTeX
   * content.
   *
   * @param {string} mmd
   * @returns {number|null}
   */
  function detectShallowestHeading(mmd) {
    if (typeof mmd !== "string") return null;
    const lines = mmd.split("\n");
    let inFence = false;
    let shallowest = null;
    for (const raw of lines) {
      const trimmed = raw.trim();
      if (APPENDIX_FENCE_RE.test(trimmed)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = trimmed.match(APPENDIX_HEADING_RE);
      if (m) {
        const level = m[1].length;
        if (shallowest === null || level < shallowest) {
          shallowest = level;
          if (shallowest === 1) break;
        }
      }
    }
    return shallowest;
  }

  // ============================================================================
  // CTX-P1 — ENTRY HEADING DEMOTION (rank compaction)
  // ============================================================================

  /**
   * Normalise the ATX heading levels inside ONE appendix entry's text so none
   * of them is shallower than the entry heading that owns it.
   *
   * A model asked for structured output emits headings at whatever depth it
   * likes — typically `##`, because that is the level its own prompt uses. Left
   * alone, such a heading lands at or above the appendix's own parent heading
   * and reads in a heading outline as a SIBLING of the appendix rather than a
   * child of the figure it describes, orphaning the content from its image.
   * Emitted levels are therefore rewritten mechanically here rather than being
   * requested from the model, which cannot know the level and would not apply
   * it consistently if told.
   *
   * RANK COMPACTION, not a fixed shift. The distinct heading ranks present, in
   * ascending order, map onto CONSECUTIVE levels starting at `entryLevel + 1`.
   * Relative order is preserved; gaps are normalised away. So H1 and H4 in an
   * entry whose heading is at level 3 become H4 and H5 — not H4 and H7, and not
   * H4 and H6. This mirrors the image describer's shipped `adjustHeadingLevels`
   * (`image-describer/image-describer-controller-ui.js`), with the base level
   * computed from the appendix rather than hard-coded.
   *
   * Levels cap at 6. When the base is itself 6 every rank collapses onto 6,
   * losing the relative depth: that is DOCUMENTED BEHAVIOUR and not an error —
   * markdown has no seventh level, and a flat run of H6 headings is a better
   * outcome than an invalid one.
   *
   * IDEMPOTENT BY CONSTRUCTION. Applying this to its own output changes
   * nothing, because the output's distinct ranks are already consecutive from
   * the base: rank i then sits at `base + i` and maps to `base + i`, itself.
   * The cap does not break this — collapsed ranks are a single rank on the
   * second pass and map to 6 again. This matters because `parseAppendix` reads
   * the emitted text back into the registry, so a round trip can persist the
   * demoted form, and a second write must not demote it twice.
   *
   * Fenced code blocks are skipped using the SAME discipline as
   * `detectShallowestHeading` above, so a `# Comment` line inside a code sample
   * is left exactly as the model wrote it. Setext headings and LaTeX
   * `\section*{}` are out of scope, matching this module's stated heading rule.
   *
   * @param {string} text - One entry's long description.
   * @param {number} entryLevel - The level of the entry's own heading (1-6).
   * @returns {string} The text with heading levels normalised; the input
   *   byte-identical when it carries no headings, or when either argument is
   *   invalid.
   */
  function demoteEntryHeadings(text, entryLevel) {
    if (typeof text !== "string") {
      logWarn("demoteEntryHeadings(): text must be a string — returning input");
      return text;
    }
    if (
      typeof entryLevel !== "number" ||
      !Number.isFinite(entryLevel) ||
      entryLevel < 1 ||
      entryLevel > 6
    ) {
      logWarn(
        `demoteEntryHeadings(): entryLevel must be 1-6, got ${entryLevel} — returning input unchanged`,
      );
      return text;
    }

    const base = Math.min(MAX_HEADING_LEVEL, Math.floor(entryLevel) + 1);
    const lines = text.split("\n");

    // Pass one — collect the distinct ranks actually present, outside fences.
    let inFence = false;
    const ranks = [];
    for (const raw of lines) {
      const trimmed = raw.trim();
      if (APPENDIX_FENCE_RE.test(trimmed)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = trimmed.match(APPENDIX_HEADING_RE);
      if (m && !ranks.includes(m[1].length)) {
        ranks.push(m[1].length);
      }
    }

    // No headings — return the input itself, so the no-op case is provably
    // byte-identical rather than a re-joined copy that happens to match.
    if (ranks.length === 0) return text;

    ranks.sort((a, b) => a - b);
    const mapping = new Map();
    ranks.forEach((level, index) =>
      mapping.set(level, Math.min(MAX_HEADING_LEVEL, base + index)),
    );

    // Pass two — rewrite, re-walking the fences rather than trusting pass one's
    // final state, and preserving each line's own leading whitespace.
    inFence = false;
    const out = lines.map((raw) => {
      const trimmed = raw.trim();
      if (APPENDIX_FENCE_RE.test(trimmed)) {
        inFence = !inFence;
        return raw;
      }
      if (inFence) return raw;
      const m = trimmed.match(APPENDIX_HEADING_RE);
      if (!m) return raw;
      const to = mapping.get(m[1].length);
      if (m[1].length === to) return raw;
      return raw.replace(
        HEADING_HASHES_RE,
        (match, indent) => indent + "#".repeat(to),
      );
    });

    logDebug(
      `demoteEntryHeadings(): base=${base} ranks=${JSON.stringify(ranks)} mapping=${JSON.stringify([...mapping])}`,
    );
    return out.join("\n");
  }

  // ============================================================================
  // STAGE 2.A — APPENDIX PARSING (internal)
  // ============================================================================

  /** Copy of `lines` without leading or trailing blank lines (TI-1). */
  function _trimBlankLines(lines) {
    let start = 0;
    let end = lines.length;
    while (start < end && lines[start].trim() === "") start++;
    while (end > start && lines[end - 1].trim() === "") end--;
    return lines.slice(start, end);
  }

  /**
   * Find every appendix entry currently present in the MMD via its marker
   * comment. Each entry's text is the prose between its heading line and the
   * first of: a text-in-image marker (TC-1), the next img-desc marker, or
   * end-of-document. Leading and trailing blank lines in the
   * captured prose are trimmed; internal blank lines are preserved so
   * multi-paragraph descriptions round-trip cleanly.
   *
   * Does not require the parent heading (`## Long descriptions`) to be
   * present — markers are the canonical anchor. Robust to hand-edits of the
   * parent heading text. Duplicate marker IDs keep the first occurrence and
   * log a warning.
   *
   * `entryLevel` is the level of the entry's own heading as it stands in the
   * MMD, or `null` when the entry has no heading line. It is the level the
   * writer passed to `demoteEntryHeadings` for this entry, and `parseAppendix`
   * uses it to compare like with like (PR-1).
   *
   * @private
   * @param {string} mmd
   * @returns {Array<{id: string, text: string, markerLine: number, headingLine: number|null, entryLevel: number|null}>}
   */
  function _parseAppendixEntries(mmd) {
    if (typeof mmd !== "string") return [];
    const lines = mmd.split("\n");
    const markers = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(APPENDIX_MARKER_RE);
      if (m) markers.push({ line: i, id: m[1] });
    }
    if (markers.length === 0) return [];

    const entries = [];
    const seenIds = new Set();
    for (let mi = 0; mi < markers.length; mi++) {
      const { line: markerLine, id } = markers[mi];
      const nextMarkerLine =
        mi + 1 < markers.length ? markers[mi + 1].line : lines.length;

      if (seenIds.has(id)) {
        logWarn(
          `_parseAppendixEntries(): duplicate marker for ID "${id}" — keeping first occurrence only`,
        );
        continue;
      }
      seenIds.add(id);

      let headingLine = -1;
      let entryLevel = null;
      for (let i = markerLine + 1; i < nextMarkerLine; i++) {
        const trimmedI = lines[i].trim();
        const headingMatch = trimmedI.match(APPENDIX_HEADING_RE);
        if (headingMatch) {
          headingLine = i;
          entryLevel = headingMatch[1].length;
          break;
        }
        if (trimmedI !== "") break;
      }

      const textStart = headingLine === -1 ? markerLine + 1 : headingLine + 1;

      // TC-1. The body ends at the first text-in-image marker before the next
      // entry; everything from that marker to the next entry is the
      // subsection. TI-1 reads it into `textInImage` (null when the entry has
      // no marker); the body above is unchanged for every other reader.
      let textEnd = nextMarkerLine;
      let subsectionLines = null;
      for (let i = textStart; i < nextMarkerLine; i++) {
        if (TEXT_IN_IMAGE_MARKER_RE.test(lines[i])) {
          textEnd = i;
          subsectionLines = _trimBlankLines(lines.slice(i + 1, nextMarkerLine));
          // The subsection's own heading line is not text.
          if (
            subsectionLines.length > 0 &&
            APPENDIX_HEADING_RE.test(subsectionLines[0].trim())
          ) {
            subsectionLines = _trimBlankLines(subsectionLines.slice(1));
          }
          break;
        }
      }

      const textLines = _trimBlankLines(lines.slice(textStart, textEnd));

      entries.push({
        id,
        text: textLines.join("\n"),
        textInImage: subsectionLines === null ? null : subsectionLines.join("\n"),
        markerLine,
        headingLine: headingLine === -1 ? null : headingLine,
        entryLevel,
      });
    }
    return entries;
  }

  /**
   * Find the line range occupied by the appendix in the MMD, for splicing.
   * Starts at the parent heading immediately preceding the first marker (if
   * one is present), or at the first marker line if no preceding heading
   * exists. Ends at the last line of the MMD — Stage 2.A treats the appendix
   * as always living at the trailing end of the document.
   *
   * Returns `null` if the MMD contains no marker comments at all.
   *
   * @private
   * @param {string} mmd
   * @returns {{startLine: number, endLine: number}|null}
   */
  function _findAppendixRange(mmd) {
    if (typeof mmd !== "string") return null;
    const lines = mmd.split("\n");
    let firstMarkerLine = -1;
    for (let i = 0; i < lines.length; i++) {
      if (APPENDIX_MARKER_RE.test(lines[i])) {
        firstMarkerLine = i;
        break;
      }
    }
    if (firstMarkerLine === -1) return null;

    let startLine = firstMarkerLine;
    for (let i = firstMarkerLine - 1; i >= 0; i--) {
      const trimmed = lines[i].trim();
      if (trimmed === "") continue;
      if (APPENDIX_HEADING_RE.test(trimmed)) {
        startLine = i;
      }
      break;
    }
    return { startLine, endLine: lines.length - 1 };
  }

  /**
   * Build a single entry's heading text. Uses the entry's title if non-empty,
   * else its alt text, else its registry ID. Internal whitespace collapses to
   * a single space so the heading remains single-line.
   *
   * @private
   */
  function _entryHeadingText(entry) {
    const raw =
      (typeof entry.title === "string" && entry.title.trim()) ||
      (typeof entry.altText === "string" && entry.altText.trim()) ||
      entry.id;
    const flat = String(raw).replace(/\s+/g, " ").trim();
    return `Description of ${flat}`;
  }

  // ============================================================================
  // TC-1 — TEXT IN THE IMAGE, WRITTEN UNDER THE LONG DESCRIPTION
  // ============================================================================
  //
  // Decision (Matthew, 26 September 2026, via the side-assist). The model's
  // section-4 Text Content is stored in the registry as `textInImage`, and until
  // TC-1 it never reached the MMD: a reader of the exported document never met
  // the text in the image (PB-0). It is now written into the appendix, after the
  // entry's demoted long description, as its own subsection:
  //
  //   <!-- img-text:<id> -->
  //
  //   #### Text in the image      (entry level plus one, capped at 6)
  //
  //   <textInImage, verbatim>
  //
  // Three rules, each decided rather than defaulted:
  //   - The Stage 2 filter is KEPT. An entry with text in the image but no long
  //     description writes nothing, because entries are selected on a non-empty
  //     `longDescription` and the remove-appendix branch depends on that.
  //   - An empty or whitespace-only value, or the section-4 sentinel "No text
  //     content.", writes no marker and no subsection. The sentinel is read from
  //     MathPixAltTextWriteStage at call time, never copied here.
  //   - The subsection is NOT read back into the registry in this parcel. The
  //     marker exists so that BOTH readers of an entry body — the reader above
  //     and the chemistry writer's `extractWorkingLongById` — end the body where
  //     the subsection begins. Without it, reconcile on every manager open would
  //     take the subsection into `longDescription`, the next write would add a
  //     second one, and the chemistry adopt path would freeze the result.

  const TEXT_IN_IMAGE_HEADING = "Text in the image";

  /**
   * The entry's `textInImage` as it should be written, or `null` when no
   * subsection should be written (not a string, blank, or the sentinel).
   *
   * @private
   * @param {Object} entry - Registry entry.
   * @returns {string|null}
   */
  function _writableTextInImage(entry) {
    const value = entry && entry.textInImage;
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (trimmed === "") return null;
    const sentinel = window.MathPixAltTextWriteStage?.NO_TEXT_SENTINEL;
    if (typeof sentinel !== "string") {
      logWarn(
        "_writableTextInImage(): MathPixAltTextWriteStage.NO_TEXT_SENTINEL unavailable — sentinel not excluded",
      );
    } else if (trimmed === sentinel) {
      return null;
    }
    return value;
  }

  // ============================================================================
  // STAGE 2.A — PUBLIC: buildAppendix
  // ============================================================================

  /**
   * Construct the appendix string from registry entries with non-empty
   * `longDescription`. Since TC-1, an entry with writable `textInImage` also
   * carries a marked "Text in the image" subsection after its long
   * description (see the TC-1 block above). The top heading level is
   * `(detectShallowestHeading(mmd) ?? 1) + 1`, capped at 6; entry headings
   * are one deeper, also capped at 6. An explicit `options.appendixHeadingLevel`
   * overrides the auto-detection but is still capped at 6.
   *
   * Returns the rendered string, the chosen top level, and the entry count.
   * The string has no leading or trailing blank lines — the caller decides
   * splicing context.
   *
   * @param {Object} registry - MathPixImageRegistry instance.
   * @param {string} mmd - Used only for heading-level detection.
   * @param {Object} [options]
   * @param {string} [options.appendixHeading="Long descriptions"]
   * @param {number} [options.appendixHeadingLevel] - Explicit override (1–6).
   * @returns {{appendix: string, level: number, entryCount: number}}
   */
  function buildAppendix(registry, mmd, options) {
    const opts = Object.assign(
      { appendixHeading: "Long descriptions" },
      options || {},
    );
    if (!registry || typeof registry.getAllImages !== "function") {
      logError("buildAppendix(): registry is missing getAllImages()");
      return { appendix: "", level: 2, entryCount: 0 };
    }

    let topLevel;
    if (
      typeof opts.appendixHeadingLevel === "number" &&
      opts.appendixHeadingLevel >= 1
    ) {
      topLevel = Math.min(6, Math.floor(opts.appendixHeadingLevel));
    } else {
      const shallowest = detectShallowestHeading(mmd);
      topLevel = Math.min(6, (shallowest === null ? 1 : shallowest) + 1);
    }
    const entryLevel = Math.min(6, topLevel + 1);
    const topHashes = "#".repeat(topLevel);
    const entryHashes = "#".repeat(entryLevel);
    // TC-1. The text-in-image subsection sits one below the entry heading, the
    // same level the demoted long description's own shallowest heading takes.
    const textHashes = "#".repeat(Math.min(MAX_HEADING_LEVEL, entryLevel + 1));

    const entries = registry
      .getAllImages()
      .filter(
        (e) =>
          typeof e.longDescription === "string" &&
          e.longDescription.length > 0,
      );
    if (entries.length === 0) {
      return { appendix: "", level: topLevel, entryCount: 0 };
    }

    const out = [];
    out.push(`${topHashes} ${opts.appendixHeading}`);
    out.push("");
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      out.push(`<!-- img-desc:${e.id} -->`);
      out.push(`${entryHashes} ${_entryHeadingText(e)}`);
      out.push("");
      // CTX-P1. Demote the entry's own headings so none is shallower than the
      // heading above it. Uses the level already computed for this appendix, so
      // the transform and the heading it must sit under can never disagree.
      out.push(demoteEntryHeadings(e.longDescription, entryLevel));
      const textInImage = _writableTextInImage(e);
      if (textInImage !== null) {
        out.push("");
        out.push(`<!-- ${TEXT_IN_IMAGE_MARKER_KEY}:${e.id} -->`);
        out.push("");
        out.push(`${textHashes} ${TEXT_IN_IMAGE_HEADING}`);
        out.push("");
        out.push(textInImage);
      }
      if (i < entries.length - 1) out.push("");
    }
    return {
      appendix: out.join("\n"),
      level: topLevel,
      entryCount: entries.length,
    };
  }

  // ============================================================================
  // STAGE 2.A — PUBLIC: writeAppendix
  // ============================================================================

  /**
   * Apply the registry's `longDescription` state to the MMD via the write
   * state machine in the Stage 2 build plan. Operates on the whole appendix
   * in one pass — rebuilds it from registry truth and splices the result onto
   * the trailing end of the MMD.
   *
   * Action counts use the values from `APPENDIX_ACTIONS`. The `transformations`
   * count parallels `writeAllCaptions`'s — it is the sum of work-doing
   * actions (created, appended, updated, removed-entry, removed-appendix);
   * `no-op` and `entry-not-mapped` are not counted as transformations.
   *
   * @param {string} mmd
   * @param {Object} registry - MathPixImageRegistry instance.
   * @param {Object} [options] - Forwarded to buildAppendix.
   * @returns {{mmd: string, actions: Object, transformations: number}}
   */
  function writeAppendix(mmd, registry, options) {
    const actions = {};
    const safeMmd = typeof mmd === "string" ? mmd : "";

    if (!registry || typeof registry.getAllImages !== "function") {
      logError("writeAppendix(): registry is missing getAllImages()");
      return { mmd: safeMmd, actions, transformations: 0 };
    }

    const existingEntries = _parseAppendixEntries(safeMmd);
    const existingById = new Map(existingEntries.map((e) => [e.id, e]));

    const registryEntries = registry
      .getAllImages()
      .filter(
        (e) =>
          typeof e.longDescription === "string" &&
          e.longDescription.length > 0,
      );
    const registryIds = new Set(registryEntries.map((e) => e.id));

    const appendixExisted = existingEntries.length > 0;
    const willHaveAppendix = registryEntries.length > 0;

    // Strip the existing appendix region (if any) to get the prefix MMD.
    // Heading-level detection then runs on the prefix only — an appendix-only
    // MMD doesn't inflate its own next heading level.
    let lines = safeMmd.split("\n");
    const range = _findAppendixRange(safeMmd);
    if (range) {
      lines.splice(range.startLine, range.endLine - range.startLine + 1);
    }
    while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
      lines.pop();
    }
    const prefixMmd = lines.join("\n");

    if (!willHaveAppendix && !appendixExisted) {
      actions[APPENDIX_ACTIONS.NO_OP] = 1;
      return { mmd: safeMmd, actions, transformations: 0 };
    }

    if (!willHaveAppendix && appendixExisted) {
      actions[APPENDIX_ACTIONS.REMOVED_APPENDIX] = 1;
      logInfo(
        `writeAppendix(): removed appendix (${existingEntries.length} stale entries cleared)`,
      );
      return { mmd: prefixMmd, actions, transformations: 1 };
    }

    const built = buildAppendix(registry, prefixMmd, options);
    const nextMmd =
      prefixMmd.length === 0
        ? built.appendix
        : prefixMmd + "\n\n" + built.appendix;

    if (!appendixExisted) {
      // Per spec: per-entry actions are subsumed by `created-appendix` when
      // the appendix is being created from scratch.
      actions[APPENDIX_ACTIONS.CREATED] = 1;
      logInfo(
        `writeAppendix(): created appendix with ${registryEntries.length} entries (level ${built.level})`,
      );
      return { mmd: nextMmd, actions, transformations: 1 };
    }

    // Appendix exists, > 0 registry entries — per-entry actions + removed-entry.
    let appended = 0;
    let updated = 0;
    let noOp = 0;
    for (const e of registryEntries) {
      const existing = existingById.get(e.id);
      if (!existing) {
        appended++;
      } else if (existing.text === e.longDescription) {
        noOp++;
      } else {
        updated++;
      }
    }
    let removedEntry = 0;
    for (const e of existingEntries) {
      if (!registryIds.has(e.id)) removedEntry++;
    }
    if (appended > 0) actions[APPENDIX_ACTIONS.APPENDED] = appended;
    if (updated > 0) actions[APPENDIX_ACTIONS.UPDATED] = updated;
    if (noOp > 0) actions[APPENDIX_ACTIONS.NO_OP] = noOp;
    if (removedEntry > 0)
      actions[APPENDIX_ACTIONS.REMOVED_ENTRY] = removedEntry;
    const transformations = appended + updated + removedEntry;

    logInfo(
      `writeAppendix(): appended=${appended} updated=${updated} removed-entry=${removedEntry} no-op=${noOp}`,
    );
    return { mmd: nextMmd, actions, transformations };
  }

  // ============================================================================
  // PR-1 — COMPARE THE MMD BODY WITH THE REGISTRY VALUE AS THE WRITER EMITS IT
  // ============================================================================
  //
  // PR-1 (26 September 2026). `buildAppendix` writes each long description
  // through `demoteEntryHeadings`, so the MMD holds the demoted form while the
  // registry keeps the form the model wrote. Before PR-1, `parseAppendix`
  // compared the two directly, found every long description with headings
  // "changed", and wrote the demoted text back with `nextSource`. TC-1 measured
  // the result on the shipped path: the first manager open after a generate
  // took the canary from 506 to 510 characters and from `ai-generated` to
  // `ai-reviewed`, a reviewed stamp nobody gave, on a field the freeze floor
  // then locks. The same comparison stamped an `algo-generated` value `user`.
  //
  // The reader now passes the registry value through the SAME function the
  // writer used, at the entry's own heading level, before deciding. Equal after
  // demotion means the MMD holds what the writer wrote: no content write and no
  // source change. Anything else is a real MMD edit and takes the existing
  // path, `nextSource` and all.

  /**
   * Whether an appendix entry's MMD body is exactly what the writer would emit
   * for the registry's `longDescription`, so that nobody has edited it.
   *
   * @private
   * @param {{text: string, entryLevel: number|null}} entry - From `_parseAppendixEntries`.
   * @param {string} registryValue - The registry entry's `longDescription`.
   * @returns {boolean}
   */
  function _appendixBodyUnchanged(entry, registryValue) {
    if (registryValue === entry.text) return true;
    if (typeof registryValue !== "string" || entry.entryLevel === null) {
      return false;
    }
    return demoteEntryHeadings(registryValue, entry.entryLevel) === entry.text;
  }

  // ============================================================================
  // TI-1 — READ THE TEXT IN THE IMAGE BACK (ledger entry 49, decision TI-D1)
  // ============================================================================
  //
  // An edit to the "Text in the image" subsection in the MMD editor is read back
  // into the entry's `textInImage` on the next sync, the same way the long
  // description is. An entry whose marker is present but whose subsection is
  // empty (or has lost its text) sets `textInImage` to "", so the next write
  // drops the marker and heading. An entry with NO marker is left untouched: a
  // document written before TC-1 has none, and a missing marker line cannot be
  // told apart from that. The no-text sentinel is never read back as text.
  // The subsection is verbatim text, so no UT-3 codec applies to it.

  /**
   * @private
   * @param {{id: string, textInImage: string|null}} entry - From `_parseAppendixEntries`.
   * @param {Object} regEntry - The registry entry.
   * @param {Object} registry - MathPixImageRegistry instance.
   * @returns {boolean} True when the registry was written.
   */
  function _readBackTextInImage(entry, regEntry, registry) {
    if (entry.textInImage === null) return false;
    if (typeof registry.updateTextInImage !== "function") return false;

    const sentinel = window.MathPixAltTextWriteStage?.NO_TEXT_SENTINEL;
    let incoming = entry.textInImage;
    if (typeof sentinel === "string" && incoming.trim() === sentinel) {
      incoming = "";
    }

    // What the writer would emit for the registry value, compared like with like.
    const written = _writableTextInImage(regEntry);
    const current =
      written === null ? "" : _trimBlankLines(written.split("\n")).join("\n");
    if (incoming === current) return false;

    return registry.updateTextInImage(
      entry.id,
      incoming,
      window.MathPixAltTextProvenance.nextSource(regEntry.textInImageSource),
    );
  }

  // ============================================================================
  // STAGE 2.A — PUBLIC: parseAppendix
  // ============================================================================

  /**
   * Read appendix entries from the MMD and update each matching registry
   * entry's `longDescription`. MMD wins — when the MMD value differs from the
   * registry value, the registry is updated. When values already agree, the
   * registry is left untouched so we don't spuriously flip `isModified` on
   * every parse (parallel to `parseCaptions`'s convention). Since PR-1 the
   * values "agree" when the MMD body equals the registry value passed through
   * `demoteEntryHeadings` at the entry's level, which is what the writer
   * emitted; see the PR-1 block above.
   *
   * Defensiveness rule: if the MMD contains no appendix at all, the registry
   * is left untouched — `longDescription` fields are never blanked on the
   * basis of an absent appendix. Manual deletion of an entry from the
   * appendix is "noticed" only on the next `writeAppendix`, which re-creates
   * it from the registry's still-populated `longDescription`.
   *
   * Note: the spec called for source `"mmd"` but `VALID_LONG_DESC_SOURCES`
   * does not include that value (it allows original/user/ai-generated/
   * ai-reviewed/null). We use `"user"` to match Stage 1's `parseCaptions`
   * convention — a textarea-driven manual edit and an MMD-driven sync both
   * read as "user origin" downstream.
   *
   * @param {string} mmd
   * @param {Object} registry - MathPixImageRegistry instance.
   * @returns {{updated: number, actions: Object}}
   */
  function parseAppendix(mmd, registry) {
    const actions = {};
    let updated = 0;

    if (typeof mmd !== "string") {
      logError("parseAppendix(): mmd must be a string");
      return { updated, actions };
    }
    if (
      !registry ||
      typeof registry.updateLongDescription !== "function" ||
      typeof registry.getImage !== "function"
    ) {
      logError(
        "parseAppendix(): registry is missing updateLongDescription/getImage",
      );
      return { updated, actions };
    }

    const existingEntries = _parseAppendixEntries(mmd);
    if (existingEntries.length === 0) {
      logDebug("parseAppendix(): no appendix found — registry untouched");
      return { updated, actions };
    }

    for (const e of existingEntries) {
      const regEntry = registry.getImage(e.id);
      if (!regEntry) {
        logWarn(
          `parseAppendix(): marker ID "${e.id}" not present in registry`,
        );
        actions[APPENDIX_ACTIONS.ENTRY_NOT_MAPPED] =
          (actions[APPENDIX_ACTIONS.ENTRY_NOT_MAPPED] || 0) + 1;
        continue;
      }
      // TI-1: the text-in-image subsection is read back on its own, whether or
      // not the long description above it changed.
      if (_readBackTextInImage(e, regEntry, registry)) {
        updated++;
        actions[APPENDIX_ACTIONS.UPDATED] =
          (actions[APPENDIX_ACTIONS.UPDATED] || 0) + 1;
      }
      // PR-1: compare with the registry value as the writer emits it.
      if (_appendixBodyUnchanged(e, regEntry.longDescription)) {
        actions[APPENDIX_ACTIONS.NO_OP] =
          (actions[APPENDIX_ACTIONS.NO_OP] || 0) + 1;
        continue;
      }
      const ok = registry.updateLongDescription(
        e.id,
        e.text,
        window.MathPixAltTextProvenance.nextSource(regEntry.longDescriptionSource),
      );
      if (ok) {
        updated++;
        actions[APPENDIX_ACTIONS.UPDATED] =
          (actions[APPENDIX_ACTIONS.UPDATED] || 0) + 1;
      } else {
        logWarn(
          `parseAppendix(): updateLongDescription returned false for ID "${e.id}"`,
        );
      }
    }

    logInfo(
      `parseAppendix(): updated=${updated} entries=${existingEntries.length}`,
    );
    return { updated, actions };
  }

  // ============================================================================
  // AP-1 — CONVERSION-TIME APPENDIX IMAGE COPIES
  // ============================================================================
  //
  // Decision AP-D1 (Matthew, 5 October 2026). Each appendix entry gets a copy of
  // its body image, with the registry alt text, directly under its "Description
  // of" heading. The copy exists ONLY in the MMD handed to the Convert API from
  // Resume mode: the editable MMD, the registry, the preview and
  // `parseAppendix` never see it (a copy left in the editable MMD would be read
  // back into the long description). This function is pure and not yet wired.

  /**
   * MB-15e: build the lines of an appendix copy, written exactly as a body
   * picture is written (figure wrapper, `alt` then `max width`, same escaping
   * through `_buildIncludegraphicsLine`) with the caption lines left off. A lone
   * markdown picture got an empty outer Figure in the PDF and a lone `alt=`
   * option lost the picture in the LaTeX PDF (MB-15b, MB-15c, MB-15d). The alt is
   * empty for a decorative or alt-less image.
   *
   * @private
   * @returns {string[]}
   */
  function _buildAppendixCopyBlock(url, altText) {
    return [
      FIGURE_BEGIN,
      _buildIncludegraphicsLine(url, altText, { includeMaxWidth: true }),
      FIGURE_END,
    ];
  }

  /**
   * MB-15e: write the first body `\section*{Title}` line as `# Title`, in the
   * conversion copy only, so the converted PDF has one top-level heading.
   * Rewrites only the first such line above the appendix, outside code fences,
   * when the line is the whole command and the title holds no `$`, `{` or `}`.
   * Any other document is returned unchanged. Pure.
   *
   * @param {string} mmd
   * @returns {string}
   */
  function withFirstBodyHeadingAsTopLevel(mmd) {
    if (typeof mmd !== "string") return mmd;
    const lines = mmd.split("\n");
    const range = _findAppendixRange(mmd);
    const stop = range === null ? lines.length : range.startLine;
    let fenced = false;
    for (let i = 0; i < stop; i++) {
      const line = lines[i];
      if (/^\s*```/.test(line)) {
        fenced = !fenced;
        continue;
      }
      if (fenced) continue;
      const m = /^\\section\*\{([^${}]*)\}\s*$/.exec(line);
      if (m) {
        lines[i] = `# ${m[1]}`;
        return lines.join("\n");
      }
      // The first \section* line decides, even when it is not rewritable.
      if (/^\\section\*\{/.test(line)) return mmd;
    }
    return mmd;
  }

  /**
   * Add to each appendix entry a copy of its body image, on its own line
   * immediately after the entry's heading and followed by one blank line.
   *
   * Everything outside those insertions is byte-identical. An entry is skipped
   * (WARN once per id) when it has no heading, no resolvable body image, or a
   * body image that is not a bare markdown or includegraphics line. An entry
   * whose heading is already followed by an image with the body image's URL is
   * skipped silently, so the function is idempotent on its own output.
   *
   * @param {string} mmd
   * @param {Object} registry - Needs `getImage(id)`.
   * @param {Map<string, string>} [imageBlobUrlMap=null] - CDN→blob map, forwarded
   *   to `findImage` so a restored session resolves its body images.
   * @returns {{ mmd: string, copies: number }}
   */
  function withAppendixImageCopies(mmd, registry, imageBlobUrlMap = null) {
    const unchanged = { mmd, copies: 0 };
    if (typeof mmd !== "string") {
      logError("withAppendixImageCopies(): mmd must be a string");
      return unchanged;
    }
    if (!registry || typeof registry.getImage !== "function") {
      logError("withAppendixImageCopies(): registry is missing getImage");
      return unchanged;
    }

    const entries = _parseAppendixEntries(mmd);
    const range = _findAppendixRange(mmd);
    if (entries.length === 0 || range === null) return unchanged;

    const lines = mmd.split("\n");
    // The body image is searched for ABOVE the appendix only, so a copy this
    // function wrote earlier can never be mistaken for the body image.
    const bodyMmd = lines.slice(0, range.startLine).join("\n");

    const warned = new Set();
    const skip = (id, reason) => {
      if (warned.has(id)) return;
      warned.add(id);
      logWarn(`withAppendixImageCopies(): skipped "${id}" — ${reason}`);
    };

    const insertions = [];
    for (const entry of entries) {
      const reg = registry.getImage(entry.id);
      if (!reg) continue;
      if (entry.headingLine === null) {
        skip(entry.id, "entry has no heading line");
        continue;
      }

      const loc = findImage(bodyMmd, reg, imageBlobUrlMap);
      if (!loc.found) {
        skip(entry.id, "no body image found");
        continue;
      }
      const bodyLine = lines[loc.lineIndex];
      const parsed = _parseMarkdownImage(bodyLine) || _parseIncludegraphics(bodyLine);
      if (!parsed) {
        skip(entry.id, "body image is not a bare image line");
        continue;
      }

      // Already carries a copy: the first non-blank line after the heading is
      // an image with the body image's URL.
      let next = entry.headingLine + 1;
      while (next < lines.length && lines[next].trim() === "") next++;
      const existing = next < lines.length ? _parseMarkdownImage(lines[next]) : null;
      if (existing && existing.url === parsed.url) continue;
      // MB-15e: the copy is now a figure block; recognise one too.
      const existingBlock =
        next + 1 < lines.length &&
        lines[next].trim() === FIGURE_BEGIN &&
        _parseIncludegraphics(lines[next + 1]);
      if (existingBlock && existingBlock.url === parsed.url) continue;

      const alt = reg.decorative === true ? "" : reg.altText;
      const at = entry.headingLine + 1;
      const blankFollows = at < lines.length && lines[at].trim() === "";
      const block = _buildAppendixCopyBlock(parsed.url, alt);
      insertions.push({
        at,
        add: blankFollows ? block : [...block, ""],
      });
    }

    if (insertions.length === 0) return unchanged;

    // Splice from the bottom up so earlier indices stay valid.
    insertions.sort((a, b) => b.at - a.at);
    for (const ins of insertions) lines.splice(ins.at, 0, ...ins.add);

    logInfo(`withAppendixImageCopies(): copies=${insertions.length}`);
    return { mmd: lines.join("\n"), copies: insertions.length };
  }

  // ============================================================================
  // GLOBAL EXPOSURE
  // ============================================================================

  window.MathPixAltTextMMDSerialiser = {
    parseCaptions,
    captureCaptionsIntoEmptyTitles,
    writeAllCaptions,
    writeCaption,
    findImage,
    detectFigureContext,
    findMatchingBrace,
    escapeAltForLatex,
    unescapeAltFromLatex,
    // UT-3 — round-trip encodings for titles and alt text.
    flattenLineBreaks,
    encodeCaptionTitle,
    decodeCaptionTitle,
    encodeAltForMarkdown,
    decodeAltFromMarkdown,
    // Stage 2.A
    detectShallowestHeading,
    // CTX-P1 — pure, exported so it can be gated with no page and no registry.
    demoteEntryHeadings,
    buildAppendix,
    writeAppendix,
    // AP-1 — conversion-time only; not wired to any caller yet.
    withAppendixImageCopies,
    // MB-15e — conversion copy only: the first body heading as a top-level `#`.
    withFirstBodyHeadingAsTopLevel,
    parseAppendix,
    APPENDIX_ACTIONS,
    // TC-1 — the text-in-image marker, read by the chemistry writer's parse.
    TEXT_IN_IMAGE_MARKER_RE,
    // SX-1 — the browser exports read the same test and heading text, never a copy.
    writableTextInImage: _writableTextInImage,
    TEXT_IN_IMAGE_HEADING,
  };

  // ============================================================================
  // STAGE 2.A — INLINE SMOKE TESTS
  // ============================================================================

  /**
   * Stage 2.A smoke suite — 5 fixtures covering create / update / remove /
   * remove-all / parse-roundtrip. Mirrors Stage 1.A's inline style and the
   * Stage 0 alias-placement convention. The full Stage 2.B suite (formal
   * round-trip, idempotency, MMD-wins defensiveness, options, edge cases)
   * lives in the extracted test file.
   *
   * @returns {{passed: number, failed: number, total: number, results: string[]}}
   */
  function runStage2aSmokeTests() {
    console.log(
      "=== MathPix Alt Text MMD Serialiser — Stage 2.A Smoke Suite ===\n",
    );

    if (typeof window.MathPixImageRegistry !== "function") {
      console.error(
        "MathPixImageRegistry not available — load the registry module first.",
      );
      return {
        passed: 0,
        failed: 1,
        total: 1,
        results: ["❌ Registry not loaded"],
      };
    }

    let passed = 0;
    let failed = 0;
    const results = [];

    function assert(name, condition, detail) {
      if (condition) {
        passed++;
        results.push(`✅ ${name}`);
      } else {
        failed++;
        const msg = detail ? `${name} — ${detail}` : name;
        results.push(`❌ ${msg}`);
        console.error(`FAILED: ${msg}`);
      }
    }

    const Registry = window.MathPixImageRegistry;
    const S = window.MathPixAltTextMMDSerialiser;

    // ------------------------------------------------------------------------
    // Fixture 1: create-appendix from a no-headings MMD
    // ------------------------------------------------------------------------
    console.log("\n--- F1: create-appendix (no-headings doc → H2/H3) ---");
    {
      const mmdBefore =
        "Intro paragraph.\n\n" +
        "![](https://cdn.mathpix.com/img1.png)\n\n" +
        "Outro paragraph.";
      const reg = new Registry();
      reg.buildFromMMD(mmdBefore);
      const entry = reg.getAllImages()[0];
      reg.updateTitle(entry.id, "First image", "user");
      reg.updateLongDescription(
        entry.id,
        "A detailed description of image 1.",
        "user",
      );

      assert(
        "F1: detectShallowestHeading returns null for no-headings doc",
        S.detectShallowestHeading(mmdBefore) === null,
      );

      const built = S.buildAppendix(reg, mmdBefore);
      assert(
        "F1: buildAppendix level === 2 (H1 baseline + 1)",
        built.level === 2,
        `got ${built.level}`,
      );
      assert(
        "F1: buildAppendix entryCount === 1",
        built.entryCount === 1,
      );

      const r = S.writeAppendix(mmdBefore, reg);
      assert(
        "F1: writeAppendix action created-appendix === 1",
        r.actions["created-appendix"] === 1,
        JSON.stringify(r.actions),
      );
      assert(
        "F1: writeAppendix transformations === 1",
        r.transformations === 1,
      );
      assert(
        "F1: output contains '## Long descriptions'",
        r.mmd.includes("## Long descriptions"),
      );
      assert(
        "F1: output contains entry heading '### Description of First image'",
        r.mmd.includes("### Description of First image"),
      );
      assert(
        "F1: output contains marker for the registry ID",
        r.mmd.includes(`<!-- img-desc:${entry.id} -->`),
      );
      assert(
        "F1: output contains the longDescription text",
        r.mmd.includes("A detailed description of image 1."),
      );
      assert(
        "F1: output starts with original intro prose",
        r.mmd.startsWith("Intro paragraph."),
      );
    }

    // ------------------------------------------------------------------------
    // Fixture 2: update-entry (existing appendix, registry text differs)
    // ------------------------------------------------------------------------
    console.log("\n--- F2: update-entry (existing appendix, text differs) ---");
    {
      const prefix =
        "Intro.\n\n![](https://cdn.mathpix.com/img2.png)\n\nOutro.";
      const reg = new Registry();
      reg.buildFromMMD(prefix);
      const id = reg.getAllImages()[0].id;
      const mmdBefore =
        prefix +
        "\n\n## Long descriptions\n\n" +
        `<!-- img-desc:${id} -->\n` +
        "### Description of Old title\n\n" +
        "Old description text.";
      reg.updateLongDescription(id, "New description text.", "user");

      const r = S.writeAppendix(mmdBefore, reg);
      assert(
        "F2: action updated-entry === 1",
        r.actions["updated-entry"] === 1,
        JSON.stringify(r.actions),
      );
      assert("F2: transformations === 1", r.transformations === 1);
      assert(
        "F2: output no longer contains 'Old description text.'",
        !r.mmd.includes("Old description text."),
      );
      assert(
        "F2: output contains 'New description text.'",
        r.mmd.includes("New description text."),
      );
      assert(
        "F2: '## Long descriptions' heading still present",
        r.mmd.includes("## Long descriptions"),
      );
      assert(
        "F2: marker for entry still present",
        r.mmd.includes(`<!-- img-desc:${id} -->`),
      );
    }

    // ------------------------------------------------------------------------
    // Fixture 3: remove-entry (existing 2-entry appendix, one longDesc cleared)
    // ------------------------------------------------------------------------
    console.log(
      "\n--- F3: remove-entry (clear one of two longDescriptions) ---",
    );
    {
      const prefix =
        "Para A.\n\n" +
        "![](https://cdn.mathpix.com/img3a.png)\n\n" +
        "Para B.\n\n" +
        "![](https://cdn.mathpix.com/img3b.png)";
      const reg = new Registry();
      reg.buildFromMMD(prefix);
      const ids = reg.getAllImages().map((e) => e.id);
      const idA = ids[0];
      const idB = ids[1];
      const mmdBefore =
        prefix +
        "\n\n## Long descriptions\n\n" +
        `<!-- img-desc:${idA} -->\n` +
        "### Description of A\n\n" +
        "Description A text.\n\n" +
        `<!-- img-desc:${idB} -->\n` +
        "### Description of B\n\n" +
        "Description B text.";
      reg.updateLongDescription(idA, "Description A text.", "user");
      reg.updateLongDescription(idB, "Description B text.", "user");
      // Now clear B's longDescription — A keeps its description.
      reg.updateLongDescription(idB, "", "user");

      const r = S.writeAppendix(mmdBefore, reg);
      assert(
        "F3: removed-entry action === 1",
        r.actions["removed-entry"] === 1,
        JSON.stringify(r.actions),
      );
      assert("F3: transformations === 1", r.transformations === 1);
      assert(
        "F3: '## Long descriptions' heading still present",
        r.mmd.includes("## Long descriptions"),
      );
      assert(
        "F3: A's marker still present",
        r.mmd.includes(`<!-- img-desc:${idA} -->`),
      );
      assert(
        "F3: B's marker removed",
        !r.mmd.includes(`<!-- img-desc:${idB} -->`),
      );
      assert(
        "F3: A's description text preserved",
        r.mmd.includes("Description A text."),
      );
      assert(
        "F3: B's description text removed",
        !r.mmd.includes("Description B text."),
      );
    }

    // ------------------------------------------------------------------------
    // Fixture 4: remove-appendix (existing 1-entry appendix, longDesc cleared)
    // ------------------------------------------------------------------------
    console.log(
      "\n--- F4: remove-appendix (clear the only longDescription) ---",
    );
    {
      const prefix = "Body.\n\n![](https://cdn.mathpix.com/img4.png)";
      const reg = new Registry();
      reg.buildFromMMD(prefix);
      const id = reg.getAllImages()[0].id;
      const mmdBefore =
        prefix +
        "\n\n## Long descriptions\n\n" +
        `<!-- img-desc:${id} -->\n` +
        "### Description of Sole\n\n" +
        "Sole description text.";
      reg.updateLongDescription(id, "Sole description text.", "user");
      // Now clear it.
      reg.updateLongDescription(id, "", "user");

      const r = S.writeAppendix(mmdBefore, reg);
      assert(
        "F4: removed-appendix action === 1",
        r.actions["removed-appendix"] === 1,
        JSON.stringify(r.actions),
      );
      assert("F4: transformations === 1", r.transformations === 1);
      assert(
        "F4: output has no '## Long descriptions'",
        !r.mmd.includes("## Long descriptions"),
      );
      assert(
        "F4: output has no markers",
        !r.mmd.includes(`<!-- img-desc:${id} -->`),
      );
      assert(
        "F4: pre-appendix prose preserved (body + image)",
        r.mmd.includes("Body.") &&
          r.mmd.includes("https://cdn.mathpix.com/img4.png"),
      );
    }

    // ------------------------------------------------------------------------
    // Fixture 5: parse-roundtrip (one entry differs, one matches)
    // ------------------------------------------------------------------------
    console.log(
      "\n--- F5: parse-roundtrip (one differs, one matches; defensiveness) ---",
    );
    {
      const prefix =
        "![](https://cdn.mathpix.com/img5a.png)\n\n" +
        "![](https://cdn.mathpix.com/img5b.png)";
      const reg = new Registry();
      reg.buildFromMMD(prefix);
      const ids = reg.getAllImages().map((e) => e.id);
      const idA = ids[0];
      const idB = ids[1];
      reg.updateLongDescription(idA, "Original A text.", "user");
      reg.updateLongDescription(idB, "Original B text.", "user");

      const mmd =
        prefix +
        "\n\n## Long descriptions\n\n" +
        `<!-- img-desc:${idA} -->\n` +
        "### Description of A\n\n" +
        "Edited A text.\n\n" +
        `<!-- img-desc:${idB} -->\n` +
        "### Description of B\n\n" +
        "Original B text.";

      const res = S.parseAppendix(mmd, reg);
      assert(
        "F5: parseAppendix updated === 1",
        res.updated === 1,
        JSON.stringify(res),
      );
      assert(
        "F5: actions[updated-entry] === 1",
        res.actions["updated-entry"] === 1,
      );
      assert(
        "F5: actions[no-op] === 1 (B's content matched, no call)",
        res.actions["no-op"] === 1,
      );
      assert(
        "F5: A's longDescription now equals MMD value",
        reg.getImage(idA).longDescription === "Edited A text.",
        `got "${reg.getImage(idA).longDescription}"`,
      );
      assert(
        "F5: B's longDescription unchanged (matched, skipped)",
        reg.getImage(idB).longDescription === "Original B text.",
      );

      // Defensiveness: parseAppendix on MMD with no appendix is a no-op,
      // and the registry's existing longDescriptions are preserved.
      const noAppendixMmd = "Just prose, no appendix here.";
      const res2 = S.parseAppendix(noAppendixMmd, reg);
      assert(
        "F5: parseAppendix on no-appendix MMD returns updated=0",
        res2.updated === 0,
      );
      assert(
        "F5: registry longDescriptions preserved by defensive parse",
        reg.getImage(idA).longDescription === "Edited A text." &&
          reg.getImage(idB).longDescription === "Original B text.",
      );
    }

    // ------------------------------------------------------------------------
    console.log("\n" + "=".repeat(60));
    console.log(
      `\nResults: ${passed} passed, ${failed} failed out of ${passed + failed} tests\n`,
    );
    if (failed > 0) {
      console.log("Failed tests:");
      results
        .filter((r) => r.startsWith("❌"))
        .forEach((r) => console.log(`  ${r}`));
    }
    console.log("\n=== Stage 2.A Smoke Suite Complete ===");
    return { passed, failed, total: passed + failed, results };
  }

  window.runStage2aTests = runStage2aSmokeTests;

  logInfo(
    "MathPixAltTextMMDSerialiser module loaded (Stage 2.A appendix functions registered)",
  );
})();
