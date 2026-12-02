// ─── MathPixDocxHeadings ─────────────────────────────────────────────────────
// window.MathPixDocxHeadings — gives the headings in a Convert API docx real
// Word heading styles (Heading1 to Heading6), so the Navigation pane and a
// screen reader see the document's structure. The API writes headings as
// bold, large direct formatting on Normal paragraphs, with no w:pStyle.
//
// Grounding: HW-0 (.claude/measurements/hw-0-headings-word/HW-0-record.md).
// Heading-shaped paragraphs are bold in every non-empty run with w:sz 56, 42,
// 33, 28, 23 or 19 (levels 1 to 6); the MMD heading sequence aligns with them in order,
// level and text. The regex set and text normalisation below are HW-0's, so
// its committed alignment stays the reference.
//
// HW-1b wires it into the post-await block of the Resume-mode conversion
// (session-restorer-convert.js, _runApiConvertFormats). Fail safe throughout: any
// mismatch or error returns null, or resolves the ORIGINAL blob unchanged.
//
// XML is edited with string operations only. A DOM serialiser can rewrite
// namespace declarations and self-closing tags; HW-0 proved the round trip on
// untouched bytes, so only the inserted w:pStyle and w:style text changes.
//
// WD-1 (WD-D1, 14 October 2026): the same pass also repairs w:ind attributes
// whose value is not a valid measure. The API renders a \pagebreak after a
// blockquote as a "Page Break" paragraph carrying w:ind w:left="true", and Word
// refuses the whole package. repairDocumentXml removes only such attributes;
// the MMD sent to the API is never altered.
//
// WD-2 (WD-D2, 14 October 2026): repairDocxBlob runs the same repair at the
// shared download seam in mathpix-convert-api-client.js, so every mode gets it.
// ─────────────────────────────────────────────────────────────────────────────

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
    if (shouldLog(LOG_LEVELS.ERROR))
      console.error("[DocxHeadings]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn("[DocxHeadings]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log("[DocxHeadings]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log("[DocxHeadings]", message, ...args);
  }

  // =========================================================================
  // Constants
  // =========================================================================

  const DOCX_MIME =
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  /** MMD heading rules, as HW-0's probe. "^# " cannot match "## x". */
  const HEADING_RULES = Object.freeze([
    { level: 1, re: /^# (.*)$/ },
    { level: 1, re: /^\\title\{(.*)\}\s*$/ },
    { level: 2, re: /^## (.*)$/ },
    { level: 2, re: /^\\section\*?\{(.*)\}\s*$/ },
    { level: 3, re: /^### (.*)$/ },
    // HW-1c: the star is optional. Measured: the numbered \subsection{} and
    // \subsubsection{} both arrive as headings ("1.1. ..."), sized as starred.
    { level: 3, re: /^\\subsection\*?\{(.*)\}\s*$/ },
    { level: 4, re: /^#### (.*)$/ },
    { level: 4, re: /^\\subsubsection\*?\{(.*)\}\s*$/ },
    { level: 5, re: /^##### (.*)$/ },
    { level: 6, re: /^###### (.*)$/ },
    // \paragraph{} and \subparagraph{} are NOT here: measured, the API writes
    // them as literal plain text, not as headings.
  ]);

  /**
   * Docx half-point size to heading level, every level MEASURED on a real
   * Convert docx (HW-0 for 56, 42, 33; HW-1c for 28, 23, 19, from a synthetic
   * document carrying every heading form,
   * .claude/measurements/hw-1c-word-checkpoint/levels.mmd). Markdown has six
   * heading levels, so this covers all of them. HW-0 had read a size-28
   * paragraph as a bold non-heading; it was "#### Text in the image".
   */
  const SIZE_TO_LEVEL = Object.freeze({ 56: 1, 42: 2, 33: 3, 28: 4, 23: 5, 19: 6 });

  /** Heading level to Word outline level (0-based). */
  const LEVEL_TO_OUTLINE = Object.freeze({ 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5 });

  /** Every level the map can style, in order. */
  const HEADING_LEVELS = Object.freeze([1, 2, 3, 4, 5, 6]);

  // Every w:p in document order: self-closing, or open tag to close tag.
  // "<w:p[ >]" excludes w:pPr and w:pStyle. Paragraphs do not nest here
  // (no text boxes in the Convert output, measured at HW-0).
  const PARAGRAPH_RE = /<w:p\/>|<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g;
  const RUN_RE = /<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g;
  const TEXT_RE = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
  const BOLD_RE = /<w:b(?:\s+w:val="(?:true|1|on)")?\s*\/>/;
  const SIZE_RE = /<w:sz\s+w:val="(\d+)"\s*\/>/g;
  const PPR_FIRST_RE = /^(<w:p(?:\s[^>]*)?>)(<w:pPr\/>|<w:pPr(?:\s[^>]*)?>)/;
  const PSTYLE_RE = /<w:pStyle\s+w:val="([^"]*)"\s*\/>/;

  // WD-1: w:ind, self-closing or open. "\b" after "ind" excludes w:indent-style names.
  const IND_RE = /<w:ind\b([^>]*?)(\/?)>/g;
  const IND_ATTR_RE = /\s+(w:[A-Za-z]+)="([^"]*)"/g;

  /** w:ind attributes typed ST_SignedTwipsMeasure (or its Chars variants). */
  const IND_MEASURE_ATTRS = Object.freeze([
    "w:left",
    "w:right",
    "w:hanging",
    "w:firstLine",
    "w:start",
    "w:end",
    "w:leftChars",
    "w:rightChars",
    "w:hangingChars",
    "w:firstLineChars",
  ]);

  /** An integer, or a universal measure such as 0.5in. */
  const VALID_MEASURE_RE = /^(?:-?\d+|-?\d+(?:\.\d+)?(?:mm|cm|in|pt|pc|pi))$/;

  // =========================================================================
  // Text helpers
  // =========================================================================

  /** HW-0's comparison form: lower case, maths stripped, punctuation to space. */
  function normaliseText(s) {
    return String(s)
      .toLowerCase()
      .replace(/\$[^$]*\$/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  // WCX-2, measured on one converted probe: the docx heading keeps a link's
  // text and drops its URL, and keeps \textbf{...}'s text and drops the command.
  const MD_LINK_RE = /(?<!!)\[([^\]]*)\]\([^)]*\)/g;
  const TEXT_STYLE_RE =
    /\\(?:textbf|textit|emph|underline|textsl|textsc|texttt|textrm|textsf|textup|textmd)\s*\{([^{}]*)\}/g;
  const STYLE_UNWRAP_LIMIT = 8;

  /**
   * The MMD heading as the converter writes its text: links to their text,
   * text-style commands to their argument. MMD side only. Pure.
   */
  function plainMmdHeading(s) {
    let out = String(s).replace(MD_LINK_RE, "$1");
    for (let n = 0; n < STYLE_UNWRAP_LIMIT; n++) {
      const next = out.replace(TEXT_STYLE_RE, "$1");
      if (next === out) break;
      out = next;
    }
    return out;
  }

  /** A \section{} number arrives in the docx as literal text: drop it there only. */
  function stripLeadingNumber(s) {
    return String(s).replace(/^\s*\d+(?:\.\d+)*\.?\s+/, "");
  }

  function decodeXmlText(s) {
    return s
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&");
  }

  // =========================================================================
  // headingSequence
  // =========================================================================

  /**
   * Read the heading sequence from MMD, skipping fenced and verbatim blocks.
   * @param {string} mmd
   * @returns {Array<{line:number, level:number, text:string}>}
   */
  function headingSequence(mmd) {
    const out = [];
    if (typeof mmd !== "string") return out;

    let inFence = false;
    let inVerbatim = false;

    mmd.split("\n").forEach((raw, i) => {
      const line = raw.replace(/\r$/, "");

      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        return;
      }
      if (/^\s*\\begin\{verbatim\}/.test(line)) {
        inVerbatim = true;
        return;
      }
      if (/^\s*\\end\{verbatim\}/.test(line)) {
        inVerbatim = false;
        return;
      }
      if (inFence || inVerbatim) return;

      for (const rule of HEADING_RULES) {
        const m = line.match(rule.re);
        if (!m) continue;
        const text = m[1]
          .replace(/\s+#+\s*$/, "")
          .replace(/\s+/g, " ")
          .trim();
        out.push({ line: i + 1, level: rule.level, text });
        return;
      }
    });

    return out;
  }

  // =========================================================================
  // Paragraph analysis
  // =========================================================================

  /**
   * Describe one paragraph: its heading level when heading-shaped, else null.
   * Only direct w:r runs count for text and bold; maths runs are m:r.
   */
  function analyseParagraph(xml) {
    const runs = xml.match(RUN_RE) || [];
    const nonEmpty = [];
    let text = "";

    for (const run of runs) {
      let runText = "";
      TEXT_RE.lastIndex = 0;
      let t;
      while ((t = TEXT_RE.exec(run))) runText += t[1];
      runText = decodeXmlText(runText);
      text += runText;
      if (runText.trim() !== "") nonEmpty.push(run);
    }

    // Sizes are read outside the paragraph properties (the paragraph mark).
    const body = xml.replace(/<w:pPr(?:\s[^>]*)?>[\s\S]*?<\/w:pPr>/, "");
    const levels = new Set();
    let sizeCount = 0;
    let outOfSet = false;
    SIZE_RE.lastIndex = 0;
    let s;
    while ((s = SIZE_RE.exec(body))) {
      sizeCount++;
      const level = SIZE_TO_LEVEL[s[1]];
      if (level === undefined) outOfSet = true;
      else levels.add(level);
    }

    const allBold =
      nonEmpty.length > 0 &&
      nonEmpty.every((run) => {
        const tagsOnly = run.replace(TEXT_RE, "");
        return BOLD_RE.test(tagsOnly);
      });

    const level =
      allBold && sizeCount > 0 && !outOfSet && levels.size === 1
        ? [...levels][0]
        : null;

    return { level, text };
  }

  /**
   * Give one paragraph the w:pStyle, as the FIRST child of w:pPr.
   * @returns {{xml:string, changed:boolean}|null} null when it cannot be done safely
   */
  function styleParagraph(xml, styleId) {
    const wanted = `<w:pStyle w:val="${styleId}"/>`;
    const head = xml.match(PPR_FIRST_RE);

    if (head) {
      const [whole, pOpen, pPrOpen] = head;
      if (pPrOpen === "<w:pPr/>") {
        return {
          xml: `${pOpen}<w:pPr>${wanted}</w:pPr>${xml.slice(whole.length)}`,
          changed: true,
        };
      }
      const rest = xml.slice(whole.length);
      const existing = rest.match(PSTYLE_RE);
      const pPrClose = rest.indexOf("</w:pPr>");
      if (existing && existing.index < pPrClose) {
        if (existing[1] === styleId) return { xml, changed: false };
        logWarn(`paragraph already styled "${existing[1]}", wanted ${styleId}`);
        return null;
      }
      return { xml: `${pOpen}${pPrOpen}${wanted}${rest}`, changed: true };
    }

    // No w:pPr as the first child. One elsewhere would be malformed.
    if (/<w:pPr[\s/>]/.test(xml)) {
      logWarn("paragraph has w:pPr that is not its first child");
      return null;
    }
    const pOpen = xml.match(/^<w:p(?:\s[^>]*)?>/);
    if (!pOpen) return null;
    return {
      xml: `${pOpen[0]}<w:pPr>${wanted}</w:pPr>${xml.slice(pOpen[0].length)}`,
      changed: true,
    };
  }

  /** Append Heading1 to Heading6 before </w:styles>, skipping ids present. */
  function addHeadingStyles(stylesXml) {
    let additions = "";
    for (const level of HEADING_LEVELS) {
      const id = `Heading${level}`;
      if (stylesXml.includes(`w:styleId="${id}"`)) continue;
      additions +=
        `<w:style w:type="paragraph" w:styleId="${id}">` +
        `<w:name w:val="heading ${level}"/>` +
        `<w:basedOn w:val="Normal"/>` +
        `<w:next w:val="Normal"/>` +
        `<w:qFormat/>` +
        `<w:pPr><w:outlineLvl w:val="${LEVEL_TO_OUTLINE[level]}"/></w:pPr>` +
        `</w:style>`;
    }
    if (!additions) return stylesXml;
    const at = stylesXml.lastIndexOf("</w:styles>");
    return stylesXml.slice(0, at) + additions + stylesXml.slice(at);
  }

  // =========================================================================
  // mapHeadings
  // =========================================================================

  /**
   * Walk heading-shaped paragraphs against the MMD sequence and, only on a
   * full match, style each one. Never throws.
   * @param {string} documentXml - word/document.xml
   * @param {string} stylesXml - word/styles.xml
   * @param {Array<{level:number, text:string}>} sequence - from headingSequence
   * @returns {{documentXml:string, stylesXml:string, mapped:number}|null}
   */
  function mapHeadings(documentXml, stylesXml, sequence) {
    try {
      if (
        typeof documentXml !== "string" ||
        typeof stylesXml !== "string" ||
        !Array.isArray(sequence) ||
        sequence.length === 0
      ) {
        logWarn("mapHeadings: missing input or empty sequence");
        return null;
      }
      if (!/<w:body[\s>]/.test(documentXml) || !documentXml.includes("</w:body>")) {
        logWarn("mapHeadings: document.xml has no w:body");
        return null;
      }
      if (!stylesXml.includes("</w:styles>")) {
        logWarn("mapHeadings: styles.xml has no closing w:styles");
        return null;
      }

      // Heading-shaped paragraphs, in document order, with their offsets.
      const candidates = [];
      PARAGRAPH_RE.lastIndex = 0;
      let m;
      while ((m = PARAGRAPH_RE.exec(documentXml))) {
        const info = analyseParagraph(m[0]);
        if (info.level !== null) {
          candidates.push({ start: m.index, xml: m[0], ...info });
        }
      }

      // Pair them one to one with the sequence; any disagreement is a refusal.
      for (let k = 0; k < sequence.length; k++) {
        const entry = sequence[k];
        const para = candidates[k];
        if (!para) {
          logWarn(
            `mapHeadings: heading-shaped paragraphs ran out at position ${k + 1} of ${sequence.length}: MMD "${entry && entry.text}" has no docx paragraph`,
          );
          return null;
        }
        // A numbered \section{} carries its number in the docx only, so the
        // docx text is compared with the number stripped. A heading whose own
        // text starts with a number ("34 Pythagoras ...") carries it on BOTH
        // sides, so the unstripped docx text is accepted too. Nothing else is
        // loosened: the level and every other word must still agree.
        const mmdText = normaliseText(plainMmdHeading(entry && entry.text));
        const textMatches =
          mmdText === normaliseText(stripLeadingNumber(para.text)) ||
          mmdText === normaliseText(para.text);
        if (!entry || entry.level !== para.level || !textMatches) {
          logWarn(
            `mapHeadings: no match at position ${k + 1}: MMD level ${entry && entry.level} "${entry && entry.text}", docx level ${para.level} "${para.text}"`,
          );
          return null;
        }
      }
      if (candidates.length > sequence.length) {
        logWarn(
          `mapHeadings: the MMD has ${sequence.length} heading(s) but the docx has ${candidates.length} heading-shaped paragraph(s); the first extra is "${candidates[sequence.length].text}"`,
        );
        return null;
      }

      // Full match: rebuild document.xml with each paragraph styled.
      let out = "";
      let cursor = 0;
      let mapped = 0;
      for (const para of candidates) {
        const styled = styleParagraph(para.xml, `Heading${para.level}`);
        if (!styled) return null;
        out += documentXml.slice(cursor, para.start) + styled.xml;
        cursor = para.start + para.xml.length;
        mapped++;
      }
      out += documentXml.slice(cursor);

      logInfo(`mapHeadings: ${mapped} heading(s) mapped`);
      return {
        documentXml: out,
        stylesXml: addHeadingStyles(stylesXml),
        mapped,
      };
    } catch (err) {
      logWarn("mapHeadings: failed, original kept", err);
      return null;
    }
  }

  // =========================================================================
  // swapGreyPageBreaks (CV-2)
  // =========================================================================

  /**
   * The API's own real page-break paragraph, byte for byte as it writes it
   * (CV-1's kept Word files: 9 of 9 real breaks in the with-words exam).
   */
  const REAL_PAGE_BREAK_PARAGRAPH =
    '<w:p><w:pPr><w:spacing w:lineRule="auto"/></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>';

  /** A paragraph element: opening tag (not self-closing) to the first close. */
  const SWAP_PARAGRAPH_RE = /<w:p(?:\s[^>/]*)?>(?:(?!<\/w:p>)[\s\S])*<\/w:p>/g;

  /**
   * The grey paragraph's whole shape: a pPr, then ONE run holding an optional
   * rPr and ONE w:t reading exactly "Page Break". Nothing else may be in it.
   */
  const GREY_PAGE_BREAK_RE =
    /^<w:p(?:\s[^>/]*)?>(<w:pPr>(?:(?!<\/w:pPr>)[\s\S])*<\/w:pPr>)<w:r>(?:<w:rPr>(?:(?!<\/w:rPr>)[\s\S])*<\/w:rPr>)?<w:t(?:\s[^>]*)?>Page Break<\/w:t><\/w:r><\/w:p>$/;

  /** How many invalid w:ind measure attributes sit in this XML fragment. */
  function countInvalidIndAttributes(fragment) {
    let count = 0;
    for (const ind of fragment.matchAll(IND_RE)) {
      for (const attr of ind[1].matchAll(IND_ATTR_RE)) {
        if (IND_MEASURE_ATTRS.includes(attr[1]) && !VALID_MEASURE_RE.test(attr[2])) {
          count++;
        }
      }
    }
    return count;
  }

  /**
   * Replace each paragraph that is only the words "Page Break" AND carries an
   * invalid indent attribute (the API's rendering of a \pagebreak after a
   * quote) with the API's own real page-break paragraph. A paragraph that says
   * "Page Break" with a valid indent or none is an author's, and is untouched.
   * @param {string} documentXml - word/document.xml
   * @returns {{documentXml:string, swapped:number, removed:number}} removed:
   *   invalid indent attributes that went with the swapped paragraphs
   */
  function swapGreyPageBreaks(documentXml) {
    let swapped = 0;
    let removed = 0;
    const out = documentXml.replace(SWAP_PARAGRAPH_RE, (paragraph) => {
      const shape = GREY_PAGE_BREAK_RE.exec(paragraph);
      if (!shape) return paragraph;
      const invalid = countInvalidIndAttributes(shape[1]);
      if (invalid === 0) return paragraph;
      swapped++;
      removed += invalid;
      logWarn(`swapGreyPageBreaks: grey "Page Break" paragraph made a real page break`);
      return REAL_PAGE_BREAK_PARAGRAPH;
    });
    return { documentXml: out, swapped, removed };
  }

  // =========================================================================
  // repairDocumentXml (WD-1)
  // =========================================================================

  /**
   * Remove w:ind measure attributes whose value is not a valid measure, e.g.
   * w:left="true", which Word rejects for the whole package. A w:ind left with
   * no attributes is removed (self-closing form only). CV-2: a paragraph that
   * is only the words "Page Break" and carried such an attribute becomes a real
   * page break. Every other byte is untouched. Never throws: on any error the
   * input comes back, repaired 0.
   * @param {string} documentXml - word/document.xml
   * @returns {{documentXml:string, repaired:number, swapped:number}} repaired:
   *   attributes removed; swapped: grey paragraphs made real page breaks
   */
  function repairDocumentXml(documentXml) {
    try {
      if (typeof documentXml !== "string") return { documentXml, repaired: 0, swapped: 0 };

      // CV-2: the grey "Page Break" paragraph the API writes after a quote
      // becomes the API's own real page break, before the indent pass runs.
      const swap = swapGreyPageBreaks(documentXml);
      const source = swap.documentXml;

      let repaired = swap.removed;
      const out = source.replace(IND_RE, (whole, attrs, slash, offset) => {
        let removedHere = 0;
        let remaining = 0;
        const kept = attrs.replace(IND_ATTR_RE, (attr, name, value) => {
          if (!IND_MEASURE_ATTRS.includes(name)) {
            remaining++;
            return attr;
          }
          if (VALID_MEASURE_RE.test(value)) {
            remaining++;
            return attr;
          }
          removedHere++;
          const paragraph = (source.slice(0, offset).match(/<w:p[\s/>]/g) || [])
            .length;
          logWarn(`repairDocumentXml: removed ${name}="${value}" from paragraph ${paragraph}`);
          return "";
        });
        if (removedHere === 0) return whole;
        repaired += removedHere;
        if (slash === "") {
          logWarn("repairDocumentXml: w:ind in open form, attributes removed, element kept");
          return `<w:ind${kept}>`;
        }
        // No attribute left: the element says nothing, so drop it whole.
        return remaining === 0 ? "" : `<w:ind${kept}/>`;
      });

      return { documentXml: out, repaired, swapped: swap.swapped };
    } catch (err) {
      logError("repairDocumentXml: failed, input kept", err);
      return { documentXml, repaired: 0, swapped: 0 };
    }
  }

  // =========================================================================
  // repairDocxBlob (WD-2)
  // =========================================================================

  /**
   * Repair the w:ind measures in a docx blob. Used at the Convert download
   * seam (WD-D2), so every mode gets the repair. Resolves the INPUT blob object
   * when nothing needed repairing or anything fails; never rejects.
   * @param {Blob} blob - the docx from the Convert API
   * @returns {Promise<{blob:Blob, repaired:number}>}
   */
  async function repairDocxBlob(blob) {
    const unchanged = { blob, repaired: 0 };
    try {
      if (typeof window.JSZip !== "function") {
        logWarn("repairDocxBlob: JSZip not loaded, original kept");
        return unchanged;
      }
      const zip = await window.JSZip.loadAsync(blob);
      const docEntry = zip.file("word/document.xml");
      if (!docEntry) return unchanged;

      const repair = repairDocumentXml(await docEntry.async("string"));
      if (repair.repaired === 0) return unchanged;

      zip.file("word/document.xml", repair.documentXml, { compression: "DEFLATE" });
      const newBlob = await zip.generateAsync({ type: "blob", mimeType: DOCX_MIME });
      return { blob: newBlob, repaired: repair.repaired };
    } catch (err) {
      logError("repairDocxBlob: failed, original kept", err);
      return unchanged;
    }
  }

  // =========================================================================
  // restyleDocxHeadings
  // =========================================================================

  /**
   * Repair and restyle a Convert API docx. Resolves the ORIGINAL blob object
   * whenever there is nothing to repair and the map does not align, or anything
   * fails; never rejects. The zip is written only when something changed.
   * @param {Blob} blob - the docx from the Convert API
   * @param {string} mmd - the MMD the conversion was sent
   * @returns {Promise<{blob:Blob, mapped:number, applied:boolean, expected:number, repaired:number}>}
   *   expected: how many headings the MMD carries, so a caller can tell "no
   *   map was needed" (0) from "a map was needed and failed" (applied false).
   *   repaired: invalid w:ind attributes removed (WD-1).
   */
  async function restyleDocxHeadings(blob, mmd) {
    const sequence = headingSequence(mmd);
    const expected = sequence.length;
    const unchanged = { blob, mapped: 0, applied: false, expected, repaired: 0 };
    try {
      if (typeof window.JSZip !== "function") {
        logWarn("restyleDocxHeadings: JSZip not loaded, original kept");
        return unchanged;
      }

      const zip = await window.JSZip.loadAsync(blob);
      const docEntry = zip.file("word/document.xml");
      const stylesEntry = zip.file("word/styles.xml");
      if (!docEntry || !stylesEntry) {
        logWarn("restyleDocxHeadings: document.xml or styles.xml missing");
        return unchanged;
      }

      const rawDocumentXml = await docEntry.async("string");
      const stylesXml = await stylesEntry.async("string");
      const repair = repairDocumentXml(rawDocumentXml);
      const result = mapHeadings(repair.documentXml, stylesXml, sequence);
      if (!result && repair.repaired === 0) return unchanged;

      // Only the entries that changed are rewritten; every other entry keeps
      // its original compressed data.
      const documentXml = result ? result.documentXml : repair.documentXml;
      zip.file("word/document.xml", documentXml, { compression: "DEFLATE" });
      if (result) {
        zip.file("word/styles.xml", result.stylesXml, { compression: "DEFLATE" });
      }
      const newBlob = await zip.generateAsync({ type: "blob", mimeType: DOCX_MIME });

      logDebug(
        `restyleDocxHeadings: ${result ? result.mapped : 0} heading(s) styled, ${repair.repaired} attribute(s) repaired`,
      );
      return {
        blob: newBlob,
        mapped: result ? result.mapped : 0,
        applied: Boolean(result),
        expected,
        repaired: repair.repaired,
      };
    } catch (err) {
      logError("restyleDocxHeadings: failed, original kept", err);
      return unchanged;
    }
  }

  window.MathPixDocxHeadings = Object.freeze({
    headingSequence,
    mapHeadings,
    repairDocumentXml,
    repairDocxBlob,
    restyleDocxHeadings,
  });
})();
