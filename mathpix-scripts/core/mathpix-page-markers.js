/**
 * @fileoverview MathPix page markers: one shared module for the printed page numbers
 * @module MathPixPageMarkers
 * @version 1.0.0 (M-10ao, half 1: inert until something writes markers)
 *
 * @description
 * Page numbers are page furniture. Code, never the AI, writes `<!-- page: N -->` into
 * the working MMD, one per printed page, at the END OF THE LINE ABOVE the page's first
 * line (M-10an: 31 of 31 survived the production correction in place). A page that
 * starts at line 1, or whose host line is a picture line, takes an OWN-LINE marker
 * directly before the target instead. This module holds every pure function that
 * finds, writes, reads, removes or uses those markers. It publishes
 * `window.MathPixPageMarkers` and touches no DOM except the string handed to `swap`.
 *
 * THE MARKER LITERAL IS FROZEN (M-10ao addendum): appended form is one space then
 * `<!-- page: N -->` (N decimal digits only) at the very end of the host line, before
 * any CR; own-line form is a line that is exactly `<!-- page: N -->`. Readers pin it
 * by literal through MARKER_PREFIX, MARKER_SUFFIX and MARKER_RE (applied per line).
 *
 * Page starts are found on the ORIGINAL OCR text (where lines.json order equals text
 * order) and carried onto the working text by text, never by line number. Lifted from
 * the measurement lane: `derivePageStarts` is M-10af step 1 plus step 2;
 * `resolvePageStarts`, `makeKey`, `resolveAnchors` and `placePageFurniture` are
 * M-10ak's key v2 and rule v2.
 *
 * @see .claude/measurements/mai-10ak-placement-rule/page-furniture-postpass.mjs
 * @see .claude/measurements/mai-10an-eol-markers/report.md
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
      console.error(`[MathPixPageMarkers] ${message}`, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[MathPixPageMarkers] ${message}`, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[MathPixPageMarkers] ${message}`, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[MathPixPageMarkers] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const MARKER_PREFIX = "<!-- page: ";
  const MARKER_SUFFIX = " -->";
  /** Applied per line, to the line without its trailing CR. Group 1 is the page number. */
  const MARKER_RE = /(?:^| )<!-- page: (\d+) -->$/;

  /** A line that is exactly an own-line marker. */
  const OWN_LINE_PATTERN = /^<!-- page: (\d+) -->$/;

  /** The first line of the appendix: a marker is never written at or after it. */
  const APPENDIX_START = "<!-- img-desc:";

  /**
   * A host that is a picture line or a figure's frame never takes an appended marker:
   * the picture itself, either end of a figure or figure* environment, and its caption
   * (M-10ar: the caption writer skips a figure whose last line hosts a marker). The
   * caption command must end at the command name, so `\captionof` is not matched.
   */
  const OWN_LINE_HOST_PATTERN =
    /^\s*(?:!\[|\\includegraphics|\\(?:begin|end)\{figure\*?\}|\\caption(?![A-Za-z]))/;

  /** The printed-page-number read the sequence rule accepts (M-10af step 2). */
  const CLEAN_PAGE_PATTERN = /^\d{2,3}$/;

  /** Look-alike letters a page-number read can contain (M-10af step 2). */
  const CHARMAP = Object.freeze({
    D: "0",
    O: "0",
    o: "0",
    l: "1",
    I: "1",
    S: "5",
    B: "8",
  });

  /** The sequence rule accepts a jump of at most this many pages and reports the gap. */
  const MAX_SEQUENCE_GAP = 3;

  /** Picture coordinates may differ by this many pixels between lines.json and the URL. */
  const COORD_TOLERANCE = 2;

  /** Matcher prefix length (M-10af step 1) and the shortest probe it will use. */
  const MATCH_PROBE_LENGTH = 18;
  const MATCH_MIN_PROBE = 4;

  /** The `source` stamped on a start derived from MathPix page_info. */
  const SOURCE_PAGE_INFO = "mathpix-page-info";
  /** The `source` stamped by the render copy when the caller gave no metadata. */
  const SOURCE_PAGE_MARKER = "page-marker";

  const PLACEHOLDER_PATTERN = /PFMARK(\d+)PF/g;
  const placeholder = (page) => `PFMARK${page}PF`;

  const PLACEMENT_RULES = Object.freeze({
    MID_LINE: "0-mid-line",
    OWN_PARAGRAPH: "1-own-paragraph",
    END_OF_PREVIOUS_LINE: "2-end-of-previous-line",
    PICTURE_RUN_OWN_LINE: "3-picture-run-own-line",
    BLOCK_OWN_PARAGRAPH: "4-block-own-paragraph",
    AFTER_MARKER: "5-after-marker",
    GLUE_START: "6-glue-start",
  });

  const PICTURE_START = /^!\[/;
  const OWN_BLOCK =
    /^(\\(sub){0,2}section\*?\{|#{1,6}\s|```|~~~|\\begin\{)/;
  const LIST_MARKER =
    /^(\s*(?:[-*+]|\d+[.)])\s+|\s*>\s?|\|\s*|\s*\\item(?:\[[^\]]*\])?\s+)/;

  // ============================================================================
  // SMALL HELPERS
  // ============================================================================

  const markerText = (page) => `${MARKER_PREFIX}${page}${MARKER_SUFFIX}`;
  const toLf = (text) => String(text ?? "").replace(/\r\n/g, "\n");
  /** A line without its trailing CR, and that CR (or ""). */
  const splitCR = (line) =>
    line.endsWith("\r") ? [line.slice(0, -1), "\r"] : [line, ""];
  const escapeAttr = (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  /** Text normalised for matching (M-10af step 1; also key v2's `normLine`). */
  const normLine = (s) =>
    String(s ?? "")
      .replace(/\\[a-zA-Z]+|[\s\\${}^_()*#!\[\]|&~.,;:'"`-]/g, "")
      .toLowerCase();

  // ============================================================================
  // READ, STRIP, KEEP
  // ============================================================================

  /**
   * Every marker in a text, one per line at most (the frozen literal ends its line).
   *
   * `startLine` is the 1-based line the page starts on in the UNMARKED text (own-line
   * marker lines are not counted), which is where the render copy puts the page.
   * `kind` is "own-line", "comment-only" (a blank host: the line is a space and the
   * marker) or "appended".
   *
   * @param {string} mmd
   * @returns {Array<{page:number, line:number, startLine:number, kind:string}>}
   */
  function readMarkers(mmd) {
    const found = [];
    let ownLinesSoFar = 0;
    String(mmd ?? "")
      .split("\n")
      .forEach((raw, index) => {
        const [text] = splitCR(raw);
        const m = MARKER_RE.exec(text);
        if (!m) return;
        const own = OWN_LINE_PATTERN.test(text);
        const kind = own
          ? "own-line"
          : text.trim() === markerText(m[1])
            ? "comment-only"
            : "appended";
        if (own) ownLinesSoFar += 1;
        found.push({
          page: Number(m[1]),
          line: index + 1,
          startLine: index + 2 - ownLinesSoFar,
          kind,
        });
      });
    return found;
  }

  /**
   * Remove every page marker, leaving the text byte-identical to the unmarked text:
   * an own-line marker line goes whole, any other marker goes with its one space.
   *
   * @param {string} text
   * @returns {string}
   */
  function stripMarkers(text) {
    if (typeof text !== "string" || text === "") return typeof text === "string" ? text : "";
    const out = [];
    text.split("\n").forEach((raw) => {
      const [bare, cr] = splitCR(raw);
      if (OWN_LINE_PATTERN.test(bare)) return;
      out.push(bare.replace(MARKER_RE, "") + cr);
    });
    return out.join("\n");
  }

  /**
   * Drop every marker in the reply whose number the input did not carry, and collapse
   * duplicates (the first stays). The AI never writes page furniture (M-10an: one reply
   * wrote `<!-- page: 102 -->` the input never had).
   *
   * @param {string} inputMMD
   * @param {string} replyMMD
   * @returns {{ text:string, removedUnknown:number[], collapsedDuplicates:number[],
   *   lost:number[], keptCount:number, totalCount:number }}
   */
  function keepKnownMarkers(inputMMD, replyMMD) {
    const known = new Set(readMarkers(inputMMD).map((m) => m.page));
    const reply = typeof replyMMD === "string" ? replyMMD : "";
    const removedUnknown = [];
    const collapsedDuplicates = [];
    const seen = new Set();
    const out = [];

    reply.split("\n").forEach((raw) => {
      const [bare, cr] = splitCR(raw);
      const m = MARKER_RE.exec(bare);
      if (!m) { out.push(raw); return; }
      const page = Number(m[1]);
      const drop = !known.has(page) ? removedUnknown : seen.has(page) ? collapsedDuplicates : null;
      if (drop) {
        drop.push(page);
        // An own-line marker goes with its line; an appended one goes with its space.
        if (!OWN_LINE_PATTERN.test(bare)) out.push(bare.replace(MARKER_RE, "") + cr);
        return;
      }
      seen.add(page);
      out.push(raw);
    });

    const lost = [...known].filter((page) => !seen.has(page));
    return {
      text: out.join("\n"),
      removedUnknown,
      collapsedDuplicates,
      lost,
      keptCount: seen.size,
      totalCount: known.size,
    };
  }

  // ============================================================================
  // KEY v2 (M-10ak)
  // ============================================================================

  const MIN_KEY = 4;
  const BASE_KEY = 18;
  const isPageBreak = (s) => /^\\pagebreak\s*$/.test(s.trim());
  const stripPictures = (s) => String(s ?? "").replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  const lineKey = (s) => normLine(stripPictures(s));

  function neighbourKey(lines, i, step) {
    for (let j = i + step; j >= 0 && j < lines.length; j += step) {
      const s = lines[j];
      if (s.trim() === "" || isPageBreak(s) || PICTURE_START.test(s)) continue;
      return lineKey(s).slice(0, BASE_KEY);
    }
    return "";
  }

  function picturePosition(lines, i) {
    if (!PICTURE_START.test(lines[i])) return 0;
    let n = 0;
    for (let j = i; j >= 0; j--) {
      const s = lines[j];
      if (PICTURE_START.test(s)) { n++; continue; }
      if (s.trim() === "" || isPageBreak(s)) continue;
      break;
    }
    return n;
  }

  /**
   * A text key for line `lineNo` (1-based) of `lines`: its normalised text, extended
   * past 18 characters until no OTHER line contains it, with the keys of the nearest
   * text lines above and below and, for a repeated line, its occurrence. A picture
   * line has no text of its own: its key is its position in its run of pictures.
   */
  function makeKey(lines, lineNo) {
    const i = lineNo - 1;
    const line = lines[i];
    const before = neighbourKey(lines, i, -1);
    const after = neighbourKey(lines, i, +1);
    const pictures = picturePosition(lines, i);
    if (pictures > 0) return { key: null, before, after, pictures };
    const full = lineKey(line);
    if (full.length < MIN_KEY) return { key: null, before, after, pictures: 0 };
    const others = lines.map((s, j) => (j === i ? null : lineKey(s)));
    let len = Math.min(BASE_KEY, full.length);
    while (len < full.length && others.some((o) => o !== null && o.includes(full.slice(0, len)))) len++;
    const key = full.slice(0, len);
    const all = lines.map((s, j) => (lineKey(s).includes(key) ? j : -1)).filter((j) => j >= 0);
    return { key, before, after, pictures: 0, occurrence: all.indexOf(i) + 1, of: all.length };
  }

  /**
   * Resolve key anchors against `lines`, in page order (each search starts after the
   * previous page's line). One line holds the key: "unique". Several: the first whose
   * neighbour matches ("resolved-by-context"), else the same occurrence when the count
   * is unchanged ("resolved-by-occurrence"), else NO line: "ambiguous". A wrong place
   * is worse than none.
   *
   * LT-31: with `distrustJumps`, a line found past a later, longer line that is still to come is "out of order":
   * it gets no line and does not move the search on. A removed short line is otherwise found again further down,
   * and every line between is lost.
   */
  function resolveAnchors(lines, pages, { distrustJumps = false } = {}) {
    const norm = lines.map(lineKey);
    let from = 0;
    // The first later key long enough to trust, standing once from `from`, says where the reading really is.
    const jumpsPast = (k, i) => {
      for (let n = k + 1; n < pages.length; n++) {
        const key = pages[n].anchor?.key;
        if (!key || key.length < MIN_ANCHOR_LINE) continue;
        const first = norm.findIndex((s, j) => j >= from && s.includes(key));
        if (first < 0 || norm.some((s, j) => j > first && s.includes(key))) continue;
        return first < i;
      }
      return false;
    };
    return pages.map((p, k) => {
      const a = p.anchor || {};
      if (a.key == null && !(a.pictures > 0)) return { page: p.page, line: null, candidates: 0, status: "no key" };
      const fail = (status, candidates = 0) => ({ page: p.page, line: null, candidates, status });
      const ok = (i, candidates, status) => {
        if (distrustJumps && jumpsPast(k, i)) return fail("out of order", candidates);
        from = i + 1;
        return { page: p.page, line: i + 1, candidates, status };
      };
      const ctx = (i) => (a.before && neighbourKey(lines, i, -1) === a.before ? 1 : a.after && neighbourKey(lines, i, +1) === a.after ? 2 : 0);
      if (a.key == null) {
        const hits = [];
        for (let i = from; i < lines.length; i++) if (picturePosition(lines, i) === a.pictures && ctx(i)) hits.push(i);
        return hits.length === 0 ? fail("not found") : ok(hits[0], hits.length, hits.length === 1 ? "unique" : "resolved-by-context");
      }
      const all = [];
      for (let i = 0; i < lines.length; i++) if (norm[i].includes(a.key)) all.push(i);
      const hits = all.filter((i) => i >= from);
      if (hits.length === 0) return fail("not found");
      if (hits.length === 1) return ok(hits[0], 1, "unique");
      const byBefore = a.before ? hits.filter((i) => neighbourKey(lines, i, -1) === a.before) : [];
      if (byBefore.length) return ok(byBefore[0], hits.length, "resolved-by-context");
      const byAfter = a.after ? hits.filter((i) => neighbourKey(lines, i, +1) === a.after) : [];
      if (byAfter.length) return ok(byAfter[0], hits.length, "resolved-by-context");
      if (a.of && all.length === a.of && all[a.occurrence - 1] >= from) return ok(all[a.occurrence - 1], hits.length, "resolved-by-occurrence");
      return fail("ambiguous", hits.length);
    });
  }

  // ============================================================================
  // DERIVE (M-10af step 1 + step 2) AND RESOLVE (key v2)
  // ============================================================================

  /**
   * The consecutive-sequence rule (M-10af step 2). Input: the page_info reads in
   * lines.json order. Output: one `{ value, flag }` per read and the numbers it
   * reports as missing (no slot).
   */
  function sequenceRule(readList) {
    const out = [];
    const missing = [];
    const clean = (t) => {
      const s = String(t).replace(/[()\s]/g, "");
      return CLEAN_PAGE_PATTERN.test(s) ? Number(s) : null;
    };
    const firstIdx = readList.findIndex((t) => clean(t) != null);
    if (firstIdx < 0) {
      return { out: readList.map(() => ({ value: null, flag: "none" })), missing };
    }
    for (let k = 0; k < readList.length; k++) {
      if (k < firstIdx) {
        out.push({ value: clean(readList[firstIdx]) - (firstIdx - k), flag: "backfilled" });
        continue;
      }
      if (k === firstIdx) {
        out.push({ value: clean(readList[k]), flag: "anchor" });
        continue;
      }
      const prev = out[k - 1].value;
      const c = clean(readList[k]);
      if (c === prev + 1) out.push({ value: c, flag: "ok" });
      else if (c != null && c > prev + 1 && c <= prev + MAX_SEQUENCE_GAP) {
        for (let m = prev + 1; m < c; m++) missing.push({ value: m, afterSlot: k - 1 });
        out.push({ value: c, flag: "ok-after-gap" });
      } else if (c != null) out.push({ value: prev + 1, flag: "assumed" });
      else {
        const s = String(readList[k]).replace(/[()\s]/g, "");
        const want = String(prev + 1);
        const mapped = s.replace(/./g, (ch) => CHARMAP[ch] ?? ch);
        if (want.startsWith(s) || mapped === want) out.push({ value: prev + 1, flag: "repaired" });
        else out.push({ value: prev + 1, flag: "assumed" });
      }
    }
    return { out, missing };
  }

  /** True when lines.json holds at least one page_info line. */
  function hasPageInfo(linesData) {
    return !!(
      linesData &&
      Array.isArray(linesData.pages) &&
      linesData.pages.some((pg) => (pg.lines || []).some((ln) => ln.type === "page_info"))
    );
  }

  /**
   * Where each printed page starts in the ORIGINAL OCR text (the ZIP's results/*.mmd,
   * where lines.json order equals text order: M-10aj).
   *
   * For every page_info line, the page starts at the next content line
   * (`conversion_output`) in lines.json order, matched forward-only to an MMD line: a
   * picture by the top_left_x / top_left_y pair in its `![](…)` URL, a text line by a
   * normalised 18-character prefix. The printed number is repaired by the sequence
   * rule. A number it cannot place or repair is returned as unplaced, never guessed.
   *
   * @param {Object} linesData - parsed lines.json (`{ pages:[{ lines:[…] }] }`)
   * @param {string} originalMMD - the unedited OCR text
   * @returns {{ starts:Array<{page:number,label:string,source:string,confidence:?number,
   *   originalLine:number}>, unplaced:Array<{page:?number, reason:string}> }}
   */
  function derivePageStarts(linesData, originalMMD) {
    const unplaced = [];
    if (!linesData || !Array.isArray(linesData.pages) || typeof originalMMD !== "string") {
      return { starts: [], unplaced: [{ page: null, reason: "no lines data" }] };
    }
    const mmdLines = toLf(originalMMD).split("\n");
    const mmdNorm = mmdLines.map(normLine);
    const imgRe = /top_left_y=(\d+)&top_left_x=(\d+)/;
    const imgAt = mmdLines.map((s) => {
      const m = imgRe.exec(s);
      return m ? { y: Number(m[1]), x: Number(m[2]) } : null;
    });

    const flat = [];
    linesData.pages.forEach((pg) => (pg.lines || []).forEach((ln) => flat.push({ ln })));

    // Forward-only matching of every content line to an MMD line.
    let cursor = 0;
    const matched = new Map();
    flat.forEach((f, fi) => {
      const ln = f.ln;
      if (!ln.conversion_output) return;
      if ((ln.type === "diagram" || ln.type === "chart") && ln.region) {
        for (let j = cursor; j < mmdLines.length; j++) {
          const im = imgAt[j];
          if (
            im &&
            Math.abs(im.y - ln.region.top_left_y) <= COORD_TOLERANCE &&
            Math.abs(im.x - ln.region.top_left_x) <= COORD_TOLERANCE
          ) {
            matched.set(fi, j + 1);
            cursor = j + 1;
            return;
          }
        }
      }
      const disp = ln.text_display || ln.text || "";
      const first =
        String(disp)
          .split("\n")
          .map((s) => s.trim())
          .find((s) => normLine(s).length >= MATCH_MIN_PROBE) || disp;
      const probe = normLine(first).slice(0, MATCH_PROBE_LENGTH);
      if (probe.length < MATCH_MIN_PROBE) return;
      for (let j = cursor; j < mmdLines.length; j++) {
        if (mmdNorm[j].includes(probe)) {
          matched.set(fi, j + 1);
          cursor = j;
          return;
        }
      }
    });

    // The page_info slots that carry a digit; 'final' and 'voltage' are words, skipped.
    const slots = [];
    flat.forEach((f, fi) => {
      if (f.ln.type !== "page_info" || !/\d/.test(String(f.ln.text ?? ""))) return;
      let next = null;
      for (let k = fi + 1; k < flat.length; k++) {
        if (flat[k].ln.conversion_output) { next = k; break; }
      }
      slots.push({ read: String(f.ln.text), confidence: f.ln.confidence, next });
    });

    const rule = sequenceRule(slots.map((s) => s.read));
    const starts = [];
    slots.forEach((slot, k) => {
      const { value } = rule.out[k];
      if (value == null) { unplaced.push({ page: null, reason: `unreadable "${slot.read}"` }); return; }
      if (slot.next == null) { unplaced.push({ page: value, reason: "end of document: no content after it" }); return; }
      const originalLine = matched.get(slot.next);
      if (!originalLine) { unplaced.push({ page: value, reason: "next content line not found in the text" }); return; }
      starts.push({
        page: value,
        label: String(value),
        source: SOURCE_PAGE_INFO,
        confidence: typeof slot.confidence === "number" ? slot.confidence : null,
        originalLine,
      });
    });
    rule.missing.forEach((m) =>
      unplaced.push({ page: m.value, reason: "no page_info slot (number in a gap)" }),
    );
    logDebug("derivePageStarts", { starts: starts.length, unplaced: unplaced.length });
    return { starts, unplaced };
  }

  /**
   * Carry page starts from the original text onto the working text by TEXT: the key
   * is taken from the original line (key v2) and looked up in the working text, in
   * page order. It declines rather than guesses.
   *
   * @param {Array} starts - from derivePageStarts
   * @param {string} originalMMD
   * @param {string} workingMMD
   * @returns {Array<Object>} each start plus `workingLine` (1-based) or `declineReason`
   */
  function resolvePageStarts(starts, originalMMD, workingMMD) {
    const origLines = toLf(originalMMD).split("\n");
    const workLines = toLf(workingMMD).split("\n");
    const anchored = (starts || []).map((s) => ({
      page: s.page,
      anchor: makeKey(origLines, s.originalLine),
    }));
    const resolved = resolveAnchors(workLines, anchored);
    return (starts || []).map((s, i) => {
      const r = resolved[i];
      return r.line != null
        ? { ...s, workingLine: r.line, status: r.status }
        : { ...s, workingLine: null, declineReason: r.status };
    });
  }

  // ============================================================================
  // INSERT
  // ============================================================================

  /**
   * Write markers into the working MMD. `resolved` is the output of resolvePageStarts.
   *
   * Per page, and counted, nothing is written when: the target line is at or after the
   * first `<!-- img-desc:` line (the appendix); the target was not found; the host or
   * the target already carries a page marker. A marker is never appended to a picture
   * line: where the host is one, or the target is line 1, the marker goes on its own
   * line directly before the target. A blank host becomes a comment-only line. Line
   * endings are kept (the marker goes before a CR). Bottom-up, so line numbers hold.
   *
   * @param {string} workingMMD
   * @param {Array} resolved
   * @returns {{ text:string, inserted:Array<{page:number,line:number,kind:string}>,
   *   declined:Array<{page:?number, reason:string}> }}
   */
  function insertMarkers(workingMMD, resolved) {
    const lines = String(workingMMD ?? "").split("\n");
    const appendixAt = lines.findIndex((l) => l.includes(APPENDIX_START));
    const inserted = [];
    const declined = [];
    const work = [];
    const carries = (i) => MARKER_RE.test(splitCR(lines[i])[0]);

    (resolved || []).forEach((p) => {
      const page = p && p.page;
      if (!p || p.workingLine == null) {
        declined.push({ page, reason: (p && p.declineReason) || "target not found" });
        return;
      }
      const i = p.workingLine - 1;
      if (!Number.isInteger(i) || i < 0 || i >= lines.length) {
        declined.push({ page, reason: "target not found" });
        return;
      }
      if (appendixAt >= 0 && i >= appendixAt) {
        declined.push({ page, reason: "target is in the appendix" });
        return;
      }
      if (carries(i) || (i > 0 && carries(i - 1))) {
        declined.push({ page, reason: "host or target already carries a page marker" });
        return;
      }
      if (work.some((w) => w.i === i)) {
        declined.push({ page, reason: "another page already starts on this target" });
        return;
      }
      work.push({ page, i });
    });

    work.sort((a, b) => b.i - a.i);
    work.forEach(({ page, i }) => {
      const [target, cr] = splitCR(lines[i]);
      const host = i > 0 ? splitCR(lines[i - 1]) : null;
      if (host === null || OWN_LINE_HOST_PATTERN.test(host[0])) {
        lines.splice(i, 0, markerText(page) + cr);
        inserted.push({ page, line: i + 1, kind: "own-line" });
        return;
      }
      lines[i - 1] = `${host[0]} ${markerText(page)}${host[1]}`;
      inserted.push({
        page,
        line: i + 1,
        kind: host[0].trim() === "" ? "comment-only" : "appended",
      });
    });
    inserted.sort((a, b) => a.line - b.line);
    return { text: lines.join("\n"), inserted, declined };
  }

  /**
   * The ONE entry for the ledger. Idempotent: a working text that already holds any
   * page marker comes back unchanged with `skipped: "already marked"`; lines.json with
   * no page_info gives `skipped: "no page_info"`. Logs once per call, at INFO.
   *
   * @param {{ workingMMD:string, originalMMD:string, linesData:Object }} args
   * @returns {{ text:string, inserted:Array, declined:Array<{page:?number,reason:string}>,
   *   skipped:?string }}
   */
  function ensurePageMarkers({ workingMMD, originalMMD, linesData } = {}) {
    const working = typeof workingMMD === "string" ? workingMMD : "";
    const unchanged = (skipped) => {
      logInfo("ensurePageMarkers skipped", { skipped });
      return { text: working, inserted: [], declined: [], skipped };
    };
    if (readMarkers(working).length > 0) return unchanged("already marked");
    if (!hasPageInfo(linesData)) return unchanged("no page_info");

    const derived = derivePageStarts(linesData, originalMMD);
    const resolved = resolvePageStarts(derived.starts, originalMMD, working);
    const written = insertMarkers(working, resolved);
    const declined = [...derived.unplaced, ...written.declined];
    logInfo("ensurePageMarkers", {
      inserted: written.inserted.length,
      declined: declined.length,
    });
    return { text: written.text, inserted: written.inserted, declined, skipped: null };
  }

  // ============================================================================
  // PLACE AND SWAP (M-10ak rule v2)
  // ============================================================================

  /** The contract's element (design-page-furniture.md § 1): five attributes, no children. */
  function elementFor(p) {
    const conf =
      p.confidence == null || Number.isNaN(Number(p.confidence))
        ? ""
        : ` data-page-confidence="${Number(p.confidence).toFixed(2)}"`;
    return `<span data-page-furniture="page-number" data-page="${escapeAttr(p.page)}" data-page-label="${escapeAttr(p.label)}" data-page-source="${escapeAttr(p.source)}"${conf}></span>`;
  }

  /**
   * M-10ar: an anchor on a blank line moves forward to the next non-blank line, so the
   * rule is chosen for the content the page starts with (a blank line after an own-line
   * marker is what the first Save of a picture writes). It stays where it is when it
   * carries an explicit offset, when only blank lines follow, or when the next
   * non-blank line is the appendix. `line` is 1-based; the result is too.
   */
  function skipBlankLines(lines, line, offset) {
    if (offset != null || lines[line - 1].trim() !== "") return line;
    for (let j = line; j < lines.length; j++) {
      if (lines[j].trim() === "") continue;
      return lines[j].includes(APPENDIX_START) ? line : j + 1;
    }
    return line;
  }

  /**
   * Build the render copy: the markers come out, and a placeholder token goes at each
   * page start by RULE V2 (cases 0 to 6, tried in order; see M-10ak). `swap(html)`
   * then turns each placeholder in the RENDERED html into the contract's element.
   *
   * Anchors come from `readMarkers(mmd)` (the page starts on the line after the
   * marker, counted in the unmarked text). `pages` is optional metadata,
   * `[{ page, label, source, confidence, anchor }]`: a page that carries its own
   * `anchor` ({ line } / { line, offset } / a text key) uses it instead.
   *
   * @param {string} mmd - a marked MMD
   * @param {Array} [pages]
   * @returns {{ text:string, placements:Array, unplaced:Array, swap:Function }}
   */
  function placePageFurniture(mmd, pages) {
    const marked = toLf(mmd);
    if (new RegExp(PLACEHOLDER_PATTERN.source).test(marked)) {
      throw new Error("the MMD already contains a PFMARK<n>PF string; a placeholder would be ambiguous");
    }
    const meta = new Map((pages || []).map((p) => [String(p.page), p]));
    const list = [];
    const seen = new Set();
    readMarkers(marked).forEach((m) => {
      seen.add(String(m.page));
      const given = meta.get(String(m.page)) || {};
      list.push({
        page: m.page,
        label: given.label ?? String(m.page),
        source: given.source ?? SOURCE_PAGE_MARKER,
        confidence: given.confidence ?? null,
        anchor: given.anchor ?? { line: m.startLine },
      });
    });
    (pages || []).forEach((p) => {
      if (seen.has(String(p.page))) return;
      list.push({
        page: p.page,
        label: p.label ?? String(p.page),
        source: p.source ?? SOURCE_PAGE_MARKER,
        confidence: p.confidence ?? null,
        anchor: p.anchor ?? null,
      });
    });

    const lines = stripMarkers(marked).split("\n");
    const unplaced = [];
    const work = [];
    const keyed = list.filter((p) => p.anchor && (p.anchor.key != null || p.anchor.pictures > 0));
    const resolved = new Map(resolveAnchors(lines, keyed).map((r) => [r.page, r]));
    list.forEach((p) => {
      const a = p.anchor;
      if (!a) { unplaced.push({ page: p.page, reason: "no anchor" }); return; }
      let line = a.line ?? null;
      if (line == null && (a.key != null || a.pictures > 0)) {
        const r = resolved.get(p.page);
        line = r ? r.line : null;
      }
      if (line == null) { unplaced.push({ page: p.page, reason: "anchor not found" }); return; }
      if (line < 1 || line > lines.length) { unplaced.push({ page: p.page, reason: "line out of range" }); return; }
      work.push({ p, line: skipBlankLines(lines, line, a.offset ?? null), offset: a.offset ?? null });
    });
    work.sort((x, y) => y.line - x.line);

    const out = lines.slice();
    const placements = [];
    work.forEach(({ p, line, offset }) => {
      const i = line - 1;
      const tok = placeholder(p.page);
      const T = lines[i];
      const P = i > 0 ? lines[i - 1] : "";
      let rule;
      if (offset != null) { out[i] = out[i].slice(0, offset) + tok + out[i].slice(offset); rule = PLACEMENT_RULES.MID_LINE; }
      else if (i === 0 || P.trim() === "") { out.splice(i, 0, tok, ""); rule = PLACEMENT_RULES.OWN_PARAGRAPH; }
      else if (PICTURE_START.test(T) && !PICTURE_START.test(P)) { out[i - 1] = out[i - 1] + tok; rule = PLACEMENT_RULES.END_OF_PREVIOUS_LINE; }
      else if (PICTURE_START.test(T)) { out.splice(i, 0, tok); rule = PLACEMENT_RULES.PICTURE_RUN_OWN_LINE; }
      else if (OWN_BLOCK.test(T)) { out.splice(i, 0, "", tok, ""); rule = PLACEMENT_RULES.BLOCK_OWN_PARAGRAPH; }
      else if (LIST_MARKER.test(T)) { const m = LIST_MARKER.exec(T)[0]; out[i] = m + tok + T.slice(m.length); rule = PLACEMENT_RULES.AFTER_MARKER; }
      else { out[i] = tok + out[i]; rule = PLACEMENT_RULES.GLUE_START; }
      placements.push({ page: p.page, line, rule });
    });
    placements.sort((x, y) => x.line - y.line);

    const byPage = new Map(list.map((p) => [String(p.page), p]));
    const swap = (html) => {
      let swapped = 0;
      const left = [];
      const el = (n) => {
        const p = byPage.get(String(n));
        if (!p) return null;
        swapped++;
        return elementFor(p);
      };
      const ownLine = new Set(
        placements.filter((x) => x.rule === PLACEMENT_RULES.PICTURE_RUN_OWN_LINE).map((x) => String(x.page)),
      );
      // A token on a line of its own between two picture lines renders as "PFMARK<n>PF<br>": the break goes with it.
      let s = String(html).replace(/PFMARK(\d+)PF<br\s*\/?>\s*/g, (m, n) => (ownLine.has(n) ? (el(n) ?? m) : m));
      // An own-paragraph token renders as "<p>PFMARK<n>PF</p>" plus a newline; the element replaces all of it.
      s = s.replace(/<p>\s*PFMARK(\d+)PF\s*<\/p>\n?/g, (m, n) => el(n) ?? m);
      s = s.replace(/PFMARK(\d+)PF/g, (m, n) => el(n) ?? m);
      for (const m of s.matchAll(/PFMARK\d+PF/g)) left.push(m[0]);
      return { html: s, swapped, left };
    };
    return { text: out.join("\n"), placements, unplaced, swap };
  }

  // ============================================================================
  // MARKS BOXES (PF-3): the printed marks the page holds and the MMD does not
  // ============================================================================

  /** The two kinds of line a marks box can be (PF-1 census: 17 page_info, 2 equation_number). */
  const MARKS_LINE_TYPES = Object.freeze(["page_info", "equation_number"]);
  /** "out of 4". Marks are small whole numbers, so "[2021]" is not a box. */
  const MARKS_OUT_OF_PATTERN = /^out of (\d{1,3})$/i;
  /** "[8]" or "$[8]$". */
  const MARKS_BRACKET_PATTERN = /^\$?\[\s*(\d{1,3})\s*\]\$?$/;
  const MARKS_FORMS = Object.freeze({ OUT_OF: "out-of", BRACKET: "bracket" });
  /** BAND: the share of the box's height a converted line must overlap to sit in its band. */
  const BAND_OVERLAP_FRACTION = 0.5;
  /** GUARD: how far above the box's top the next converted line may start. */
  const GUARD_NEXT_FRACTION = 0.5;
  const BOX_TOKEN_PATTERN = /PFBOX(\d+)PF/;
  const boxToken = (n) => `PFBOX${n}PF`;
  const KEY_STATUS_OK = Object.freeze(["unique", "resolved-by-context"]);
  const TAG_PATTERN = /\\tag\*?\{\s*(\d{1,3})\s*\}/g;
  /**
   * PF-3d. A typed question heading that carries its own total: "(1) [10 marks]". One or
   * two digits for the label, so "(2021) [3 marks]" is not a heading; "marks" is required,
   * so "[3]" alone and "(a) [3 marks]" are not either.
   */
  const QUESTION_HEADING_PATTERN = /^\s*\(\s*(\d{1,2})\s*\)\s*\[\s*(\d{1,3})\s*marks?\s*\]/i;
  /**
   * PF-3d position veto: a box is not called a total when another box on its page starts
   * this many pixels or more to its right (a box that far left of a neighbour is a part
   * mark). The figure was chosen on one exam (PF-3c: 2.8% of its page width), so the test
   * can only HOLD a skip back, never cause one.
   */
  const TOTAL_POSITION_MARGIN = 100;
  /** The two table environments PF-3d can end safely; others stay declined. */
  const TABLE_ENV_PATTERN = /^\\begin\{(tabular|array|table|longtable)\}/;
  /** A line after a table that may carry on the table or its maths, so no mark goes between. */
  const TABLE_RUN_ON_PATTERN = /^[\\&|$>]/;
  const PIPE_DELIMITER_PATTERN = /^\|?[\s:|-]*-[\s:|-]*\|?$/;

  /** Why a box was not sent. A decline means the export is what it was before. */
  const MARKS_DECLINE = Object.freeze({
    NO_GEOMETRY: "no-geometry",
    NO_LINE_BEFORE: "no-placeable-line-before-it",
    BAND_MANY: "more-than-one-line-in-band",
    GUARD_PREVIOUS_BELOW: "guard-previous-line-starts-below-the-box",
    GUARD_NEXT_ABOVE: "guard-next-line-starts-well-above-the-box",
    KEY_PREFIX: "key-",
    PICTURE: "picture",
    TABLE: "table",
    TABLE_UNCLOSED: "table-not-closed",
    TABLE_RUNS_ON: "table-runs-on-into-text",
    CODE: "code",
    LIST: "list",
    HEADING: "heading",
    UNSUPPORTED: "unsupported-block",
    APPENDIX: "appendix",
    UNCLOSED_DISPLAY: "unclosed-display-block",
    BLOCK_CONTINUES: "block-continues-into-the-next-line",
    NO_DATA: "no-lines-data-or-original-text",
  });
  /** Not declined: the printed number is already in the block as its own equation tag. */
  const MARKS_SKIP_TAG_DUPLICATE = "equation-number-duplicate";
  /** Not declined: the question's heading already says this total ("(4) [12 marks]"). */
  const MARKS_SKIP_QUESTION_TOTAL = "question-total-in-heading";

  /**
   * PF-3d. The typed question headings in lines.json, in file order, each with the flat
   * index of its line (the same index findMarksBoxes uses).
   *
   * @returns {Array<{flat:number, label:string, total:number}>}
   */
  function findQuestionHeadings(linesData, { printedOnly = false } = {}) {
    const headings = [];
    if (!linesData || !Array.isArray(linesData.pages)) return headings;
    let flat = 0;
    linesData.pages.forEach((pg) => {
      (pg.lines || []).forEach((ln) => {
        const index = flat++;
        if (!ln || !ln.conversion_output || ln.type !== "text") return;
        // PF-6b: the answer rule counts a heading only when the page PRINTS it. A handwritten "(1) [10 marks]" is a student's own line.
        if (printedOnly && !(ln.is_printed === true && ln.is_handwritten !== true)) return;
        const found = QUESTION_HEADING_PATTERN.exec(String(ln.text ?? ""));
        // PF-12: `text` is the matched heading itself ("(1) [10 marks]"), for the answer-labelling hint. Additive.
        if (found) headings.push({ flat: index, label: found[1], total: Number(found[2]), text: found[0].replace(/\s+/g, " ").trim() });
      });
    });
    return headings;
  }

  /**
   * PF-3d. The boxes that are a question's total, which its heading already says. A box
   * is one only when EVERY test holds (PF-3c's combined rule, with one addition):
   * a typed heading precedes it and its number equals the heading's; it is the last box
   * before the next heading (or the end); the boxes since the heading, whatever became of
   * them, add up to the same number, or it is the only box since the heading; and no
   * other box on its page starts TOTAL_POSITION_MARGIN or more to its right.
   * The PF-3c rule left a lone box unsure; PF-3d calls it a total when it equals the heading.
   *
   * @param {Array} boxes - from findMarksBoxes
   * @param {Array} headings - from findQuestionHeadings
   * @returns {Set<Object>} the boxes (by identity)
   */
  function findQuestionTotals(boxes, headings) {
    const totals = new Set();
    boxes.forEach((box, i) => {
      const head = headings.filter((h) => h.flat < box.flat).pop();
      if (!head || box.number !== head.total) return;
      const next = headings.find((h) => h.flat > box.flat);
      const isLast = !boxes.slice(i + 1).some((o) => !next || o.flat < next.flat);
      if (!isLast) return;
      const since = boxes.slice(0, i).filter((o) => o.flat > head.flat);
      if (since.length > 0 && since.reduce((sum, o) => sum + o.number, 0) !== box.number) return;
      const left = box.region ? box.region.top_left_x : null;
      const partBeside = left !== null && boxes.some((o) => o !== box && o.pageIndex === box.pageIndex && o.region && o.region.top_left_x - left >= TOTAL_POSITION_MARGIN);
      if (partBeside) return;
      totals.add(box);
    });
    return totals;
  }

  /**
   * The marks boxes in lines.json: a `page_info` or `equation_number` line that is not
   * in the MMD and reads exactly "out of N" or "[N]" (with or without the dollar
   * signs MathPix wraps round it). Nothing wider (PF-1 step 1). Returned in file order,
   * each with the flat index of its line, its page index and its geometry.
   *
   * @param {Object} linesData - parsed lines.json
   * @returns {Array<{flat:number, pageIndex:number, page:*, words:string, form:string,
   *   number:number, region:?Object, type:string}>}
   */
  function findMarksBoxes(linesData) {
    const boxes = [];
    if (!linesData || !Array.isArray(linesData.pages)) return boxes;
    let flat = 0;
    linesData.pages.forEach((pg, pageIndex) => {
      (pg.lines || []).forEach((ln) => {
        const index = flat++;
        if (!ln || ln.conversion_output || !MARKS_LINE_TYPES.includes(ln.type)) return;
        const printed = String(ln.text ?? "").trim().replace(/\s+/g, " ");
        const outOf = MARKS_OUT_OF_PATTERN.exec(printed);
        const bracket = outOf ? null : MARKS_BRACKET_PATTERN.exec(printed);
        const found = outOf || bracket;
        if (!found) return;
        boxes.push({
          flat: index,
          pageIndex,
          page: pg.page,
          // The words as the page shows them: the dollar signs are MathPix's, not the page's.
          words: printed.replace(/\$/g, ""),
          form: outOf ? MARKS_FORMS.OUT_OF : MARKS_FORMS.BRACKET,
          number: Number(found[1]),
          region: ln.region || null,
          type: ln.type,
        });
      });
    });
    return boxes;
  }

  /**
   * The contract's marks element (RA-175): empty, kind `unknown`, the printed words
   * escaped. `data-marks` is never sent: no real box holds an awarded number (PF-1).
   */
  function marksElementFor(box) {
    return `<span data-page-furniture="marks" data-marks-kind="unknown" data-marks-text="${escapeAttr(box.words)}"></span>`;
  }

  // ============================================================================
  // THE LINE MATCHER (LT-30): which line of the text each MathPix line is
  // ============================================================================

  /** A `\begin{…}` or `\end{…}` with its arguments. Its NAME is not the reading's words, so the matcher reads past it. */
  const WRAPPER_PATTERN = /\\(begin|end)\{[^}]*\}(\[[^\]]*\])?(\{[^}]*\})?/g;
  /** A table's rules. Every table holds them, so they say nothing about which table this is. */
  const TABLE_RULE_PATTERN = /\\hline|\\cline\{[^}]*\}/g;
  /** A table's `\begin` or `\end` line: the one wrapper that may be looked for, and only when the cells hold too little. */
  const TABLE_WRAPPER_PATTERN = /\\(begin|end)\{(tabular|tabularx|table)\*?\}/;
  /** The shortest probe, in letters and digits, when command names have to be kept. */
  const MATCH_MIN_NAMED_PROBE = 5;
  /** Where a picture was cut from the page, as its address in the text says it. */
  const PICTURE_PLACE_PATTERN = /top_left_y=(\d+)&top_left_x=(\d+)/;
  /** A reading that is itself a picture, not words. */
  const PICTURE_READING_PATTERN = /!\[|\\includegraphics|https?:\/\//;
  /** A line that only opens display maths or an environment. A list, a figure and a table are not stepped back over. */
  const BLOCK_OPENER_PATTERN =
    /^\s*(\$\$|\\\[)?\s*(\\begin\{(?!itemize|enumerate|figure|table)[^}]*\}(\{[^}]*\})?)?\s*$/;
  /** A line that itself starts display maths or an environment. */
  const BLOCK_START_PATTERN = /^\s*(\$\$|\\\[|\\begin\{)/;
  /** Two fits closer than this are equal, so the nearer place keeps it. */
  const FIT_MARGIN = 1e-9;

  /** Text with its command names KEPT (backslash and all), so `\therefore` is not the word "therefore". */
  const namedLine = (s) =>
    String(s ?? "")
      .replace(TABLE_RULE_PATTERN, " ")
      .toLowerCase()
      .replace(/\\(?![a-z])|[^a-z0-9\\]/g, "");

  const timesIn = (text, part) => text.split(part).length - 1;

  /**
   * For each line, true when it only OPENS a block. A `$$` on its own line both opens and closes, so the count of
   * `$$` above it says which: a closing one belongs to the block before and is never stepped back onto.
   */
  function findBlockOpeners(lines) {
    let dollarsAbove = 0;
    return lines.map((line) => {
      const found = line.trim() === "" ? null : BLOCK_OPENER_PATTERN.exec(line);
      const closesDisplay = !!found && found[1] === "$$" && dollarsAbove % 2 === 1;
      dollarsAbove += timesIn(line, "$$");
      return !!found && !closesDisplay;
    });
  }

  /** The share (0 to 1) of a reading's letter pairs that stand in the `rows` lines of text from index `j`. */
  function readingFit(readPairs, lines, j, rows) {
    const there = letterPairs(alnumOnly(lines.slice(j, j + rows).join("\n").replace(WRAPPER_PATTERN, " ")));
    let shared = 0;
    let total = 0;
    readPairs.forEach((n, pair) => {
      shared += Math.min(n, there.get(pair) || 0);
      total += n;
    });
    return total ? shared / total : 0;
  }

  /**
   * What to look for in the text for one reading, or null when it holds too little to look for. The first part with
   * enough words once command names are removed; else the first with enough once they are kept. A table whose cells
   * are too short for either ("A & B") is looked for by its own wrapper line, and the whole reading picks which table.
   */
  function probeFor(reading) {
    const clean = reading.replace(WRAPPER_PATTERN, " ");
    const parts = clean.split("\n").map((s) => s.trim()).filter(Boolean);
    // `above` is the rows of the reading too short to look for, which stand over the one looked for.
    // `keys` says which set of the text's lines the probe is compared with.
    const found = (keys, at, key) => ({
      rows: parts.length,
      whole: alnumOnly(clean),
      keys,
      probe: key(parts[at]).slice(0, MATCH_PROBE_LENGTH),
      above: parts.slice(0, at).map(namedLine).filter(Boolean),
    });

    const plain = parts.findIndex((s) => normLine(s).length >= MATCH_MIN_PROBE);
    if (plain >= 0) return found("plain", plain, normLine);

    const named = parts.findIndex((s) => namedLine(s).replace(/\\/g, "").length >= MATCH_MIN_NAMED_PROBE);
    if (named >= 0) return found("named", named, namedLine);

    const raw = reading.split("\n").map((s) => s.trim()).filter(Boolean);
    const wrapper = raw.find((s) => TABLE_WRAPPER_PATTERN.test(s));
    if (!wrapper) return null;
    return {
      rows: raw.length,
      whole: alnumOnly(clean),
      keys: "wrapper",
      probe: normLine(wrapper).slice(0, MATCH_PROBE_LENGTH),
      above: [],
    };
  }

  /**
   * lines.json order flattened, with each line's page index, and the text line (1-based) each content line is.
   * Forward only. A picture is matched by its place on the page, or not at all. Words are looked for past the
   * wrappers, and among the places at or after the cursor that begin alike, the one the whole reading fits best
   * wins (the nearest of equals). The line returned is the one a block OPENS on.
   *
   * `derivePageStarts` has its own, older copy of the matcher and is deliberately left alone (LT-30), so that
   * page starts stay exactly as they were.
   */
  function matchContentLines(linesData, originalLines) {
    const bare = originalLines.map((l) => l.replace(WRAPPER_PATTERN, " "));
    const plainKeys = bare.map(normLine);
    const namedKeys = bare.map(namedLine);
    const keySets = { plain: plainKeys, named: namedKeys, wrapper: originalLines.map(normLine) };
    const isOpener = findBlockOpeners(originalLines);
    // A line holding only table rules: part of the table round it, with nothing to be found by.
    const isRule = originalLines.map((s) => s.trim() !== "" && s.replace(TABLE_RULE_PATTERN, "").trim() === "");
    const pictures = originalLines.map((s) => {
      const m = PICTURE_PLACE_PATTERN.exec(s);
      return m ? { y: Number(m[1]), x: Number(m[2]) } : null;
    });
    const flat = [];
    linesData.pages.forEach((pg, pageIndex) =>
      (pg.lines || []).forEach((ln) => flat.push({ ln, pageIndex })),
    );
    const matched = new Map();
    // How many times each whole reading has already taken each text line: words that stand there once are taken once.
    const taken = new Map();
    let cursor = 0;

    flat.forEach((f, fi) => {
      const ln = f.ln;
      if (!ln.conversion_output) return;
      const reading = String(ln.text_display || ln.text || "");

      // A picture. A chemistry or table reading of a diagram is words, and goes on to the text search.
      if ((ln.type === "diagram" || ln.type === "chart") && ln.region) {
        const here = [];
        pictures.forEach((p, j) => {
          if (
            p &&
            Math.abs(p.y - ln.region.top_left_y) <= COORD_TOLERANCE &&
            Math.abs(p.x - ln.region.top_left_x) <= COORD_TOLERANCE
          ) here.push(j);
        });
        if (here.length || PICTURE_READING_PATTERN.test(reading)) {
          const j = here.find((i) => i >= cursor);
          if (j === undefined) return;
          matched.set(fi, j + 1);
          cursor = j + 1;
          return;
        }
      }

      const sought = probeFor(reading);
      if (!sought) return;
      const keys = keySets[sought.keys];
      const takenKey = (j) => `${j} ${sought.whole}`;
      const holding = [];
      for (let j = cursor; j < originalLines.length; j++) {
        if (keys[j].includes(sought.probe)) holding.push(j);
      }
      if (!holding.length) return;
      // The same words twice (an equation, a printed note on two pages): the second takes the next place they
      // stand. With no other place left, it shares the one already taken.
      const free = holding.filter((j) => (taken.get(takenKey(j)) || 0) < timesIn(keys[j], sought.probe));
      const places = free.length ? free : holding;

      let best = places[0];
      if (places.length > 1) {
        const readPairs = letterPairs(sought.whole);
        let bestFit = -1;
        places.forEach((j) => {
          const fit = readingFit(readPairs, originalLines, j, sought.rows);
          if (fit > bestFit + FIT_MARGIN) {
            bestFit = fit;
            best = j;
          }
        });
      }
      taken.set(takenKey(best), (taken.get(takenKey(best)) || 0) + 1);
      cursor = best;

      // Back to where the reading starts: over its own short rows and any table rules, then over the lines that open
      // the block. The short rows count only where they are a block's first rows, so `\title{` alone is never the line.
      let top = best;
      const overRules = () => {
        while (top > 0 && isRule[top - 1]) top--;
      };
      overRules();
      for (let i = sought.above.length - 1; i >= 0 && top > 0 && namedKeys[top - 1] === sought.above[i]; i--) {
        top--;
        overRules();
      }
      let opens = (top > 0 && isOpener[top - 1]) || BLOCK_START_PATTERN.test(originalLines[top]) ? top : best;
      while (opens > 0 && isOpener[opens - 1]) opens--;
      matched.set(fi, opens + 1);
    });
    return { flat, matched };
  }

  /** The module's own key for original line `n`, resolved back against the original text. */
  function originalKeyStatus(originalLines, n) {
    return resolveAnchors(originalLines, [{ page: 1, anchor: makeKey(originalLines, n) }])[0].status;
  }

  /**
   * Which line of the ORIGINAL text each box follows. BAND first: the one converted line
   * whose vertical band the box shares, when its key resolves. Else ORDER: the nearest
   * converted line before the box in file order on its page that the matcher placed,
   * accepted only when GUARD agrees (it starts at or above the box's top, and the next
   * converted line does not start more than half a box height above the box's top).
   * Returns `{ line, how }` or `{ decline }`.
   */
  function originalLineFor(box, flat, matched, originalLines) {
    const region = box.region;
    if (!region) return { decline: MARKS_DECLINE.NO_GEOMETRY };
    const top = region.top_left_y;
    const height = region.height;
    const sameCoverage = (f) => f.pageIndex === box.pageIndex && f.ln.conversion_output && f.ln.region;
    const band = [];
    flat.forEach((f, fi) => {
      if (fi === box.flat || !sameCoverage(f)) return;
      const overlap =
        Math.min(top + height, f.ln.region.top_left_y + f.ln.region.height) -
        Math.max(top, f.ln.region.top_left_y);
      if (overlap >= BAND_OVERLAP_FRACTION * height) band.push(fi);
    });
    if (band.length === 1 && matched.get(band[0])) {
      const n = matched.get(band[0]);
      if (KEY_STATUS_OK.includes(originalKeyStatus(originalLines, n))) return { line: n, how: "band" };
    }
    if (band.length > 1) return { decline: MARKS_DECLINE.BAND_MANY };
    let previous = -1;
    for (let i = box.flat - 1; i >= 0; i--) {
      if (flat[i].pageIndex === box.pageIndex && flat[i].ln.conversion_output && matched.get(i)) {
        previous = i;
        break;
      }
    }
    if (previous < 0) return { decline: MARKS_DECLINE.NO_LINE_BEFORE };
    const previousRegion = flat[previous].ln.region;
    if (!previousRegion || previousRegion.top_left_y > top) return { decline: MARKS_DECLINE.GUARD_PREVIOUS_BELOW };
    let next = -1;
    for (let i = box.flat + 1; i < flat.length; i++) {
      if (flat[i].pageIndex === box.pageIndex && flat[i].ln.conversion_output) {
        next = i;
        break;
      }
    }
    const nextRegion = next >= 0 ? flat[next].ln.region : null;
    if (nextRegion && nextRegion.top_left_y < top - GUARD_NEXT_FRACTION * height) {
      return { decline: MARKS_DECLINE.GUARD_NEXT_ABOVE };
    }
    const n = matched.get(previous);
    const status = originalKeyStatus(originalLines, n);
    if (!KEY_STATUS_OK.includes(status)) return { decline: MARKS_DECLINE.KEY_PREFIX + status };
    return { line: n, how: "order" };
  }

  /**
   * PF-3d. What follows a table's own last line must be a break the renderer makes: the end
   * of the text, a blank line, a page break, or a plain line of text. A line that starts with
   * a backslash, ampersand, bar, dollar or angle bracket may carry the table on, so the box
   * is declined rather than put between them.
   */
  function marksAfterTable(lines, last, stop) {
    const after = last + 1 < stop ? lines[last + 1] : null;
    const t = after === null ? "" : after.trim();
    if (after !== null && t !== "" && !isPageBreak(t) && TABLE_RUN_ON_PATTERN.test(t)) {
      return { decline: MARKS_DECLINE.TABLE_RUNS_ON };
    }
    return { end: last + 1, trailingBlank: after !== null && t !== "" };
  }

  /**
   * PF-3d. A `\begin{tabular}` (or array, table, longtable) block starting on index `i`:
   * its own end is the line holding the matching `\end{...}` with nothing after it. No blank
   * line may sit inside it, and it must close before the appendix.
   */
  function marksTableEnd(lines, i, stop, name) {
    const open = `\\begin{${name}}`;
    const close = `\\end{${name}}`;
    const count = (s, needle) => s.split(needle).length - 1;
    let depth = 0;
    for (let j = i; j < stop; j++) {
      const line = lines[j];
      if (j > i && line.trim() === "") return { decline: MARKS_DECLINE.TABLE_UNCLOSED };
      depth += count(line, open) - count(line, close);
      if (depth > 0) continue;
      if (!line.trim().endsWith(close)) return { decline: MARKS_DECLINE.TABLE_RUNS_ON };
      return marksAfterTable(lines, j, stop);
    }
    return { decline: MARKS_DECLINE.TABLE_UNCLOSED };
  }

  /**
   * PF-3d. A pipe table starting on index `i`: its own end is its last `|` line, and it needs
   * a delimiter row. Markdown takes a plain line straight after it as one more row, so only
   * the end of the text, a blank line or a page break may follow.
   */
  function marksPipeTableEnd(lines, i, stop) {
    let last = i;
    while (last + 1 < stop && lines[last + 1].trim().startsWith("|")) last++;
    const hasDelimiter = lines.slice(i, last + 1).some((l) => PIPE_DELIMITER_PATTERN.test(l.trim()));
    if (!hasDelimiter) return { decline: MARKS_DECLINE.TABLE };
    const after = last + 1 < stop ? lines[last + 1] : null;
    if (after !== null && after.trim() !== "" && !isPageBreak(after)) return { decline: MARKS_DECLINE.TABLE_RUNS_ON };
    return { end: last + 1, trailingBlank: after !== null && after.trim() !== "" };
  }

  /**
   * Where the block that STARTS on `lineNo` (1-based) of `lines` ends, and whether a
   * marks element may follow it. A picture, code, a list, a heading and any other
   * environment are declined, as is a block the appendix holds or one that runs on
   * into a line the renderer would keep in the same paragraph. A table that closes cleanly
   * returns its own end (PF-3d); one that does not is declined. `appendixAt` is the
   * 0-based index of the first `<!-- img-desc:` line, or -1.
   *
   * @returns {{ end:number, trailingBlank:boolean }|{ decline:string }} `end` is 1-based
   */
  function marksBlockEnd(lines, lineNo, appendixAt) {
    const i = lineNo - 1;
    const stop = appendixAt >= 0 ? appendixAt : lines.length;
    if (i < 0 || i >= lines.length || i >= stop) return { decline: MARKS_DECLINE.APPENDIX };
    const t = lines[i].trim();
    if (PICTURE_START.test(t)) return { decline: MARKS_DECLINE.PICTURE };
    const tableEnv = TABLE_ENV_PATTERN.exec(t);
    if (tableEnv) return marksTableEnd(lines, i, stop, tableEnv[1]);
    if (t.startsWith("|")) return marksPipeTableEnd(lines, i, stop);
    if (/^\\begin\{(tabular|array|table|longtable)/.test(t)) return { decline: MARKS_DECLINE.TABLE };
    if (/^(```|~~~)/.test(t)) return { decline: MARKS_DECLINE.CODE };
    if (/^([-*+]|\d+[.)])\s/.test(t) || /^\\item\b/.test(t)) return { decline: MARKS_DECLINE.LIST };
    if (/^(#{1,6}\s|\\(sub){0,2}section\*?\{)/.test(t)) return { decline: MARKS_DECLINE.HEADING };
    if (/^\\begin\{/.test(t) || isPageBreak(t)) return { decline: MARKS_DECLINE.UNSUPPORTED };

    // The block ends at the line the renderer closes it on; the line after must be a
    // break the renderer already makes, unless the block is closed display maths.
    let end = i;
    let closed = false;
    if (t.startsWith("$$")) {
      if (t.length > 4 && t.endsWith("$$")) closed = true;
      else {
        let j = i + 1;
        while (j < stop && lines[j].trim() !== "" && !lines[j].trim().endsWith("$$")) j++;
        if (j >= stop || lines[j].trim() === "") return { decline: MARKS_DECLINE.UNCLOSED_DISPLAY };
        end = j;
        closed = true;
      }
    } else if (t.startsWith(">")) {
      while (end + 1 < stop && lines[end + 1].trim().startsWith(">")) end++;
    }
    const after = end + 1 < stop ? lines[end + 1] : null;
    const atBoundary = after === null || after.trim() === "" || isPageBreak(after);
    if (!closed && !atBoundary) return { decline: MARKS_DECLINE.BLOCK_CONTINUES };
    return { end: end + 1, trailingBlank: after !== null && after.trim() !== "" };
  }

  /**
   * PF-3. Work out, for the render copy only, where each marks box goes: the end of the
   * block it follows, as a paragraph of its own between blocks. Nothing is stored and the
   * working text is never changed; the returned `text` is a copy with one placeholder
   * paragraph per placed box. A box is placed only when EVERY test passes, else it is
   * declined with a reason and the export is what it was: its line is found in the
   * original text (BAND, else ORDER with GUARD), the module's own key finds that line in
   * the current working text in exactly one place, and the block there is a plain
   * paragraph, display equation or block quote that is not in a picture, a table, a list,
   * a heading or the appendix. A box whose printed number is already the block's own
   * `\tag{N}` is skipped, so a reader does not get the number twice, and so is a question
   * total its typed heading already says (PF-3d). A table is not a block to decline when it
   * closes cleanly: its box is placed straight after the table's own last line.
   *
   * `pages` carries the page-number starts the caller would have read from the markers,
   * moved down by the lines inserted above them, so the page furniture lands where it
   * would have without marks. Hand `text` and `pages` to `placePageFurniture`.
   *
   * @param {{ linesData:Object, originalMMD:string, workingMMD:string }} args
   * @returns {{ text:?string, pages:Array, placements:Array, declined:Array, skipped:Array,
   *   swap:Function }}
   */
  function planMarksBoxes({ linesData, originalMMD, workingMMD } = {}) {
    const result = { text: null, pages: [], placements: [], declined: [], skipped: [], inserts: [], swap: (html) => ({ html: String(html), swapped: 0, left: [] }) };
    if (!linesData || !Array.isArray(linesData.pages) || typeof originalMMD !== "string" || typeof workingMMD !== "string") {
      return result;
    }
    const boxes = findMarksBoxes(linesData);
    if (boxes.length === 0) return result;
    const marked = toLf(workingMMD);
    if (new RegExp(BOX_TOKEN_PATTERN.source).test(marked)) {
      throw new Error("the MMD already contains a PFBOX<n>PF string; a placeholder would be ambiguous");
    }
    const workLines = stripMarkers(marked).split("\n");
    const appendixAt = workLines.findIndex((l) => l.includes(APPENDIX_START));
    const originalLines = toLf(originalMMD).split("\n");
    const { flat, matched } = matchContentLines(linesData, originalLines);

    // 1. The original line each box follows.
    const decide = [];
    boxes.forEach((box) => {
      const found = originalLineFor(box, flat, matched, originalLines);
      if (found.decline) result.declined.push({ box, reason: found.decline });
      else decide.push({ box, originalLine: found.line, how: found.how });
    });

    // 2. That line in the working text. One search per distinct original line, in text
    // order (the resolver moves forward only), so two boxes on one line cannot lose it.
    const distinct = [...new Set(decide.map((d) => d.originalLine))].sort((a, b) => a - b);
    const resolved = resolveAnchors(
      workLines,
      distinct.map((n) => ({ page: n, anchor: makeKey(originalLines, n) })),
    );
    const workingFor = new Map();
    resolved.forEach((r) => workingFor.set(r.page, r));

    // 3. The block there, the \tag skip, and the question-total skip.
    const questionTotals = findQuestionTotals(boxes, findQuestionHeadings(linesData));
    const placed = [];
    decide.forEach((d) => {
      const r = workingFor.get(d.originalLine);
      if (!r || r.line == null || !KEY_STATUS_OK.includes(r.status)) {
        result.declined.push({ box: d.box, reason: MARKS_DECLINE.KEY_PREFIX + (r ? r.status : "not found") });
        return;
      }
      const block = marksBlockEnd(workLines, r.line, appendixAt);
      if (block.decline) {
        result.declined.push({ box: d.box, reason: block.decline });
        return;
      }
      if (d.box.form === MARKS_FORMS.BRACKET) {
        const text = workLines.slice(r.line - 1, block.end).join("\n");
        const tags = [...text.matchAll(TAG_PATTERN)].map((m) => Number(m[1]));
        if (tags.includes(d.box.number)) {
          result.skipped.push({ box: d.box, reason: MARKS_SKIP_TAG_DUPLICATE, workingLine: r.line });
          return;
        }
      }
      if (questionTotals.has(d.box)) {
        result.skipped.push({ box: d.box, reason: MARKS_SKIP_QUESTION_TOTAL, workingLine: r.line });
        return;
      }
      placed.push({ ...d, workingLine: r.line, endLine: block.end, trailingBlank: block.trailingBlank, status: r.status });
    });
    if (placed.length === 0) return result;

    // 4. Insert one paragraph per box after the end of its block, boxes on one block in
    // file order, from the bottom up so the numbers above hold.
    placed.sort((a, b) => a.endLine - b.endLine || a.box.flat - b.box.flat);
    placed.forEach((p, n) => { p.token = boxToken(n); });
    const groups = new Map();
    placed.forEach((p) => {
      if (!groups.has(p.endLine)) groups.set(p.endLine, []);
      groups.get(p.endLine).push(p);
    });
    const out = workLines.slice();
    const inserts = [];
    [...groups.keys()].sort((a, b) => b - a).forEach((endLine) => {
      const group = groups.get(endLine);
      const lines = [];
      group.forEach((p) => lines.push("", p.token));
      if (group[0].trailingBlank) lines.push("");
      out.splice(endLine, 0, ...lines);
      inserts.push({ endLine, count: lines.length });
    });

    // 5. The page starts the markers carry, moved down by what went in above them.
    result.pages = readMarkers(marked).map((m) => ({
      page: m.page,
      anchor: { line: m.startLine + inserts.filter((x) => x.endLine < m.startLine).reduce((s, x) => s + x.count, 0) },
    }));
    // PF-6: where the lines went in, so a later step can map a working line to a line of `text`.
    result.inserts = inserts;
    result.text = out.join("\n");
    result.placements = placed.map((p) => ({
      page: p.box.page,
      words: p.box.words,
      how: p.how,
      originalLine: p.originalLine,
      workingLine: p.workingLine,
      endLine: p.endLine,
      token: p.token,
      status: p.status,
    }));
    const byToken = new Map(placed.map((p) => [p.token, p.box]));
    result.swap = (html) => {
      let swapped = 0;
      const el = (n) => {
        const box = byToken.get(boxToken(n));
        if (!box) return null;
        swapped++;
        return marksElementFor(box);
      };
      // The token's paragraph renders as "<p>PFBOX<n>PF</p>" plus a newline; the element replaces all of it.
      let s = String(html).replace(/<p>\s*PFBOX(\d+)PF\s*<\/p>\n?/g, (m, n) => el(n) ?? m);
      s = s.replace(/PFBOX(\d+)PF/g, (m, n) => el(n) ?? m);
      const left = [...s.matchAll(/PFBOX\d+PF/g)].map((m) => m[0]);
      return { html: s, swapped, left };
    };
    logDebug("planMarksBoxes", { placed: placed.length, declined: result.declined.length, skipped: result.skipped.length });
    return result;
  }

  /** PF-4: the words a reader of the export gets before a printed mark ("Marks: out of 4"). */
  const MARKS_WORDS_LABEL = "Marks: ";

  /**
   * PF-4. Turn a plan from planMarksBoxes into the text the converter is sent: each box's
   * own-paragraph token becomes the plain-words paragraph "Marks: " + the printed words
   * (the same words the Read Aloud library shows, scorm-builder/enhancers/page-furniture.js),
   * with no HTML. Nothing is stored. A declined or skipped box has no token, so it adds
   * nothing. Returns `null` when the plan carries no text, when a token is missing or
   * repeated, or when any token is left over, so the caller keeps the text it had.
   *
   * @param {{ text:?string, placements:Array }} plan
   * @returns {?{ text:string, words:Array<{token:string, words:string, line:string}> }}
   */
  function planToPlainWords(plan) {
    if (!plan || typeof plan.text !== "string" || !Array.isArray(plan.placements) || plan.placements.length === 0) return null;
    const byToken = new Map(plan.placements.map((p) => [p.token, `${MARKS_WORDS_LABEL}${p.words}`]));
    const used = [];
    const lines = plan.text.split("\n").map((l) => {
      const line = byToken.get(l);
      if (line === undefined) return l;
      used.push({ token: l, words: line.slice(MARKS_WORDS_LABEL.length), line });
      return line;
    });
    const out = lines.join("\n");
    if (used.length !== plan.placements.length || new Set(used.map((u) => u.token)).size !== used.length) return null;
    if (/PFBOX\d+PF/.test(out)) return null;
    return { text: out, words: used };
  }

  // ============================================================================
  // ANSWER RUNS (PF-6): a run of handwritten answer blocks, wrapped and labelled in the export
  // ============================================================================

  /** The word above each answer run (Matthew, 29 November 2026). A plain visible paragraph: the Read Aloud library speaks it as its own utterance. */
  const ANSWER_LABEL_TEXT = "Answer";
  const ANSWER_LABEL_CLASS = "answer-label";
  const ANSWER_RUN_ATTRIBUTE = "data-answer-run";
  /** PF-12 (Matthew, 18 December 2026): the printed questions get a visual-only wrapper. No label, no role, no name, no id, no text. */
  const QUESTION_RUN_ATTRIBUTE = "data-question-run";
  /** PF-12. What a run is: a run of handwritten answers, or a run of printed questions. A run with no `kind` is an answer run. */
  const RUN_KIND = Object.freeze({ ANSWER: "answer", QUESTION: "question" });
  const RUN_TOKEN_PATTERN = /PFRUN(?:OPEN|CLOSE)\d+PF/;
  const RUN_TOKEN_GLOBAL = /PFRUN(?:OPEN|CLOSE)\d+PF/g;
  const RUN_TOKEN_EXACT = /^PFRUN(OPEN|CLOSE)(\d+)PF$/;
  const runOpenToken = (n) => `PFRUNOPEN${n}PF`;
  const runCloseToken = (n) => `PFRUNCLOSE${n}PF`;
  const CODE_FENCE_PATTERN = /^(```|~~~)/;
  const BLOCK_CLASS = Object.freeze({
    QUESTION: "question",
    ANSWER: "answer",
    MIXED: "mixed",
    UNKNOWN: "unknown",
    OTHER: "other",
  });
  /** Why a run that was found is not wrapped. Nothing is ever wrapped on a doubt. */
  const RUN_DECLINE = Object.freeze({
    VOIDED: "an-unknown-block-sits-in-the-run",
    PAGE_STARTS_BESIDE: "a-page-number-starts-beside-the-run",
    NOT_IN_COPY: "the-run-is-not-in-the-render-copy",
  });
  /** PF-6b. Why a mixed paragraph is left whole. Nothing is ever cut on a doubt. */
  const SPLIT_DECLINE = Object.freeze({
    NOT_A_PLAIN_PARAGRAPH: "not-a-plain-paragraph",
    LINE_NOT_PLACED: "a-line-is-not-placed-with-certainty",
    NO_BOUNDARY: "no-printed-handwritten-boundary-between-two-lines",
  });
  /** PF-6b. A working line's ink: one of the two pure kinds, or anything else (never a side of a cut). */
  const LINE_INK = Object.freeze({ PRINTED: "p", HANDWRITTEN: "h", OTHER: "x" });
  /** A paragraph line that makes the block more than prose: a quote, a pipe row, display maths or a fence at its start, or a LaTeX environment anywhere in it. */
  const NOT_PROSE_LINE = /^(>|\||\$\$|```|~~~)|\\begin\{/;
  const alnumOnly = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

  // PF-14: the answer planner reads a line as the lookup (`normLine`) does, ignoring LaTeX command names, so putting
  // `\mathbb{}` round a letter does not make a found line look like a different one. `alnumOnly` is left as it was:
  // the line-ties module uses it.
  const answerNorm = (s) => alnumOnly(String(s ?? "").replace(/\\[a-zA-Z]+/g, ""));

  // PF-14. A line that is a table's edge or row, or a heading: no ink is ever placed on one.
  const PLACE_REFUSED_PATTERN = /^(\\(begin|end)\{(tabular|array|table|longtable)|\\hline|\||#{1,6}\s|\\(sub){0,2}section\*?\{|\\title\{)/;
  // PF-14. At or above this (and nearer to it than to what stood here), the line now at a place reads as a line that
  // stood somewhere else in the first text.
  const MOVED_LINE_LIKENESS = 0.6;
  // PF-14. The shortest normalised line that may fix a place by standing once in each text.
  const MIN_ANCHOR_LINE = 8;

  const letterPairs = (s) => {
    const pairs = new Map();
    for (let i = 0; i + 1 < s.length; i++) {
      const p = s.slice(i, i + 2);
      pairs.set(p, (pairs.get(p) || 0) + 1);
    }
    return pairs;
  };

  /** PF-14. 0 to 1: how alike two normalised lines are (shared letter pairs; identical is 1). */
  function lineLikeness(a, b) {
    if (a === b) return a === "" ? 0 : 1;
    const x = letterPairs(a);
    const y = letterPairs(b);
    let shared = 0;
    x.forEach((n, p) => { shared += Math.min(n, y.get(p) || 0); });
    const total = Math.max(0, a.length - 1) + Math.max(0, b.length - 1);
    return total ? (2 * shared) / total : 0;
  }

  /**
   * PF-14. Where a line the lookup lost now stands. Between two lines that are certainly found, when the first
   * text and the text now hold the SAME number of content lines, each line takes the one in the same position.
   * Different counts mean lines were added or taken out there, so nothing is placed. Only a gap where words changed
   * is used (an unchanged text places nothing), never onto a picture, a table edge or a heading, and never onto a
   * line that reads as some other line of the first text which was not handwritten only (a printed line moved here).
   *
   * @param {{ originalLines:Array<string>, workLines:Array<string>, certain:Map<number,number>, handwrittenOnly:Set<number>, printed:Set<number> }} args
   *   `certain` is original line to working line, both 1-based; `handwrittenOnly` and `printed` hold original line numbers
   * @returns {{ placed:Map<number,number>, movedPrinted:Array<number>, fixed:Map<number,number> }} `placed` is original
   *   line to working line; `movedPrinted` holds working lines that read as a printed line moved there; `fixed` is the
   *   lines the places were measured from (certainly found, or standing once in each text and in order)
   */
  function placeByNeighbours({ originalLines, workLines, certain, handwrittenOnly, printed }) {
    const placed = new Map();
    const movedPrinted = [];
    const isContent = (s) => s.trim() !== "" && !isPageBreak(s);
    const between = (lines, from, to) => {
      const out = [];
      for (let n = from + 1; n < to; n++) if (isContent(lines[n - 1])) out.push(n);
      return out;
    };
    // An unchanged line that stands once in each text is found too (a line inside a long display has no MathPix line of
    // its own). It is used only where it keeps the order of the lines around it, and it makes the gaps smaller.
    const onceOnly = (lines) => {
      const at = new Map();
      lines.forEach((s, i) => {
        const key = normLine(s);
        if (key.length >= MIN_ANCHOR_LINE) at.set(key, at.has(key) ? 0 : i + 1);
      });
      return at;
    };
    const fixed = new Map(certain);
    const workingAt = onceOnly(workLines);
    onceOnly(originalLines).forEach((originalLine, key) => {
      const workingLine = workingAt.get(key);
      if (!originalLine || !workingLine || fixed.has(originalLine)) return;
      const inOrder = [...certain].every(([o, w]) => (o < originalLine ? w < workingLine : w > workingLine));
      if (inOrder) fixed.set(originalLine, workingLine);
    });
    const anchors = [...fixed].sort((a, b) => a[0] - b[0]);
    let others = null;
    // The other lines of the first text (not handwritten only) that this text reads as, more than as what stood here.
    const readsAsOtherLines = (text, ownLine, ownText) => {
      others = others || originalLines.map(answerNorm);
      const own = lineLikeness(text, ownText);
      return others.reduce((out, s, j) => {
        if (j + 1 === ownLine || handwrittenOnly.has(j + 1)) return out;
        const alike = lineLikeness(text, s);
        if (alike >= MOVED_LINE_LIKENESS && alike > own) out.push(j + 1);
        return out;
      }, []);
    };
    for (let k = 1; k < anchors.length; k++) {
      const [originalAbove, workingAbove] = anchors[k - 1];
      const [originalBelow, workingBelow] = anchors[k];
      if (workingBelow <= workingAbove) continue;
      const was = between(originalLines, originalAbove, originalBelow);
      const is = between(workLines, workingAbove, workingBelow);
      if (was.length !== is.length) continue;
      // Only where words changed: a gap that reads as it did is left exactly to the lookup, so an unedited paper is
      // untouched. Inside an edited gap an unchanged line may need its place too (a repeated `$$\begin{aligned}` is told
      // apart by its neighbours, and they are what changed).
      if (was.every((originalLine, i) => normLine(originalLines[originalLine - 1]) === normLine(workLines[is[i] - 1]))) continue;
      was.forEach((originalLine, i) => {
        const before = originalLines[originalLine - 1];
        const now = workLines[is[i] - 1];
        const t = now.trim();
        if (PICTURE_START.test(t) || PLACE_REFUSED_PATTERN.test(t) || QUESTION_HEADING_PATTERN.test(t)) return;
        const reads = readsAsOtherLines(answerNorm(now), originalLine, answerNorm(before));
        if (reads.length) {
          if (reads.some((n) => printed.has(n))) movedPrinted.push(is[i]);
          return;
        }
        placed.set(originalLine, is[i]);
      });
    }
    return { placed, movedPrinted, fixed };
  }

  /**
   * PF-6b. Where a mixed paragraph can be cut so every piece is printed only or handwritten only.
   * A cut goes between two ADJACENT working lines when each is placed with certainty (the key
   * resolves and the working line holds its own text, not merely the block), each carries one pure
   * flag, and the two flags differ. Every line of the paragraph must be placed, so a line the
   * matcher could not find, a line two MathPix lines of different ink share, a line flagged both,
   * and a table, quote, display, code fence or pipe row all leave the paragraph whole.
   *
   * @param {{start:number,end:number}} block - 1-based working line numbers
   * @param {Map<number,{flags:Array,sure:boolean}>} lineInk - per working line
   * @param {Array<string>} workLines
   * @returns {{ cuts:Array<number>, reason:?string }} `cuts` are the working lines each piece after the first starts at
   */
  function findInkBoundaries(block, lineInk, workLines) {
    const kinds = [];
    for (let n = block.start; n <= block.end; n++) {
      if (NOT_PROSE_LINE.test(workLines[n - 1].trim())) return { cuts: [], reason: SPLIT_DECLINE.NOT_A_PLAIN_PARAGRAPH };
      const ink = lineInk.get(n);
      if (!ink || !ink.sure) return { cuts: [], reason: SPLIT_DECLINE.LINE_NOT_PLACED };
      const printed = ink.flags.includes("printed");
      const handwritten = ink.flags.includes("handwritten");
      const both = ink.flags.includes("both");
      kinds.push(both || printed === handwritten ? LINE_INK.OTHER : printed ? LINE_INK.PRINTED : LINE_INK.HANDWRITTEN);
    }
    const cuts = [];
    for (let k = 1; k < kinds.length; k++) {
      if (kinds[k] !== LINE_INK.OTHER && kinds[k - 1] !== LINE_INK.OTHER && kinds[k] !== kinds[k - 1]) cuts.push(block.start + k);
    }
    return { cuts, reason: cuts.length ? null : SPLIT_DECLINE.NO_BOUNDARY };
  }

  /**
   * PF-6. The document guard: the rule applies only to a paper that PRINTS its question
   * headings ("(2) [12 marks]", the PF-3d heading rule; PF-6b: a handwritten line of that
   * shape is not a printed heading and does not count) and has at least one handwritten
   * content line. Ink alone is not enough: handwritten lecture notes are flagged
   * handwritten from first line to last and are not question papers (PF-5, step 5).
   */
  function answerRunGuard(linesData) {
    const headings = findQuestionHeadings(linesData, { printedOnly: true }).length;
    // PF-12: the same handwriting test, counted over every page instead of stopped at the first hit (`handwritten` is `handwrittenPages > 0`).
    const hasPages = !!linesData && Array.isArray(linesData.pages);
    const handwrittenPages = hasPages
      ? linesData.pages.filter((pg) => (pg.lines || []).some((ln) => ln && ln.conversion_output && ln.is_handwritten === true)).length
      : 0;
    const handwritten = handwrittenPages > 0;
    return { pass: headings >= 1 && handwritten, headings, handwritten, handwrittenPages, pages: hasPages ? linesData.pages.length : 0 };
  }

  /**
   * PF-6. The working lines as blocks the renderer makes: blank-separated paragraphs, whole
   * tables, whole display maths, block quotes, code fences and picture lines (the last two are
   * kind "other": never an answer, never a doubt). Lines are 0-based in, blocks 1-based out.
   */
  function splitContentBlocks(lines) {
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
      const t = lines[i].trim();
      if (t === "" || isPageBreak(t)) { i++; continue; }
      let end = i;
      let other = false;
      const env = TABLE_ENV_PATTERN.exec(t);
      if (CODE_FENCE_PATTERN.test(t)) {
        other = true;
        end = i + 1;
        while (end < lines.length - 1 && !lines[end].trim().startsWith(t.slice(0, 3))) end++;
        end = Math.min(end, lines.length - 1);
      } else if (env) {
        const endRe = new RegExp(`\\\\end\\{${env[1]}\\}`);
        while (end < lines.length - 1 && !endRe.test(lines[end])) end++;
      } else if (t.startsWith("$$")) {
        // Display maths is its own element: a closed one-line display ends its block, an open one runs to the line that closes it.
        if (!(t.length > 4 && t.endsWith("$$"))) while (end < lines.length - 1 && !lines[end].trim().endsWith("$$")) end++;
      } else if (t.startsWith(">")) {
        while (end + 1 < lines.length && lines[end + 1].trim().startsWith(">")) end++;
      } else {
        other = PICTURE_START.test(t);
        while (
          end + 1 < lines.length &&
          lines[end + 1].trim() !== "" &&
          !TABLE_ENV_PATTERN.test(lines[end + 1].trim()) &&
          !isPageBreak(lines[end + 1]) &&
          !lines[end + 1].trim().startsWith("$$")
        ) end++;
      }
      blocks.push({ start: i + 1, end: end + 1, other });
      i = end + 1;
    }
    return blocks;
  }

  // PF-10: a block whose first working line opens a tabular (the table MathPix writes for a ruled grid).
  const TABULAR_START = /^\\begin\{tabular\}/;

  const classOfFlags = (flags) => {
    if (flags.length === 0) return BLOCK_CLASS.UNKNOWN;
    const printed = flags.some((f) => f === "printed" || f === "both");
    const handwritten = flags.some((f) => f === "handwritten" || f === "both");
    if (printed && handwritten) return BLOCK_CLASS.MIXED;
    return handwritten ? BLOCK_CLASS.ANSWER : BLOCK_CLASS.QUESTION;
  };

  /**
   * PF-6. Work out, for the render copy only, which blocks of the working text are the
   * student's handwritten answers, and where the wrapper goes round each run of them. MathPix
   * flags every line printed or handwritten; the flag is carried to the block the matcher put
   * the line in (the same matcher and key as the marks boxes). A block is an ANSWER only when
   * every flagged line in it is handwritten only. A run is consecutive answer blocks on one
   * page; a question, mixed, unknown, picture or code block ends it, and an unknown block
   * inside it VOIDS it (no claim is made). A line whose text does not lie inside the block the
   * matcher put it in is dropped, never trusted.
   *
   * Nothing is stored and the working text is never changed. The runs are given as line numbers
   * of the working text (page markers not counted), as planMarksBoxes counts them; hand them to
   * `addAnswerRunTokens` with the copy the marks step produced. A paper with no printed question
   * heading, or no handwritten line, gets no runs.
   *
   * @param {{ linesData:Object, originalMMD:string, workingMMD:string }} args
   * @returns {{ runs:Array, blocks:Array, guard:Object, declined:Array }}
   */
  function planAnswerRuns({ linesData, originalMMD, workingMMD } = {}) {
    const result = { runs: [], blocks: [], guard: { pass: false, headings: 0, handwritten: false, handwrittenPages: 0, pages: 0 }, declined: [], splits: [], splitsDeclined: [] };
    if (!linesData || !Array.isArray(linesData.pages) || typeof originalMMD !== "string" || typeof workingMMD !== "string") return result;
    result.guard = answerRunGuard(linesData);
    if (!result.guard.pass) return result;
    const marked = toLf(workingMMD);
    if (RUN_TOKEN_PATTERN.test(marked)) {
      throw new Error("the MMD already contains a PFRUN<n>PF string; a placeholder would be ambiguous");
    }
    const workLines = stripMarkers(marked).split("\n");
    const originalLines = toLf(originalMMD).split("\n");
    const { flat, matched } = matchContentLines(linesData, originalLines);
    const distinct = [...new Set(matched.values())].sort((a, b) => a - b);
    // LT-31: a line found out of order is not trusted here; PF-14's place step below may still give it its place.
    const resolved = resolveAnchors(workLines, distinct.map((n) => ({ page: n, anchor: makeKey(originalLines, n) })), { distrustJumps: true });
    const workingFor = new Map(resolved.map((r) => [r.page, r]));

    const blocks = splitContentBlocks(workLines);
    blocks.forEach((b) => {
      b.flags = [];
      b.lineInk = new Map();
      b.firstPage = null;
      b.norm = answerNorm(workLines.slice(b.start - 1, b.end).join(" "));
    });
    const blockAt = (line) => blocks.find((b) => line >= b.start && line <= b.end);
    // LT-33: a line's words with any `\begin{…}` or `\end{…}` taken out, so an environment's name is not read as words.
    const wrappedNorm = (s) => answerNorm(String(s).replace(WRAPPER_PATTERN, " "));
    const flagOf = (ln) => (ln.is_printed && ln.is_handwritten ? "both" : ln.is_printed ? "printed" : ln.is_handwritten ? "handwritten" : null);
    // PF-6b: the same line, seen as the split needs it: on its own working line, and only when that line holds its own text.
    const carry = (block, f, line, sure) => {
      if (block.firstPage === null) block.firstPage = f.pageIndex + 1;
      (block.readings || (block.readings = new Set())).add(f);
      const flag = flagOf(f.ln);
      if (flag) block.flags.push(flag);
      const ink = block.lineInk.get(line) || { flags: [], sure: true };
      if (flag) ink.flags.push(flag);
      if (!sure || !flag) ink.sure = false;
      block.lineInk.set(line, ink);
    };
    // PF-14: the lines certainly found (original line to working line), and the MathPix lines not found.
    const certain = new Map();
    const missed = [];
    flat.forEach((f, fi) => {
      const ln = f.ln;
      if (!ln || !ln.conversion_output || !matched.get(fi)) return;
      const found = workingFor.get(matched.get(fi));
      const block = found && found.line != null && KEY_STATUS_OK.includes(found.status) ? blockAt(found.line) : null;
      // MISPLACED: the matcher found this line's probe inside another line. Its own text must lie inside the block.
      const own = String(ln.text_display || ln.text || "").split("\n").map(answerNorm).find((s) => s.length >= 3) || "";
      if (!block || (own && !block.norm.includes(own.slice(0, MATCH_PROBE_LENGTH)))) { missed.push({ f, originalLine: matched.get(fi) }); return; }
      const sure = !!own && answerNorm(workLines[found.line - 1]).includes(own.slice(0, MATCH_PROBE_LENGTH));
      if (sure) certain.set(matched.get(fi), found.line);
      carry(block, f, found.line, sure);
    });
    if (missed.length) {
      // PF-14: a line not found takes its ink from its place, when that place is certain.
      const inkOn = new Map();
      flat.forEach((f, fi) => {
        const n = matched.get(fi);
        if (n) inkOn.set(n, [...(inkOn.get(n) || []), flagOf(f.ln)]);
      });
      const handwrittenOnly = new Set([...inkOn].filter(([, flags]) => flags.every((x) => x === "handwritten")).map(([n]) => n));
      const printed = new Set([...inkOn].filter(([, flags]) => flags.includes("printed")).map(([n]) => n));
      const { placed, movedPrinted, fixed } = placeByNeighbours({ originalLines, workLines, certain, handwrittenOnly, printed });
      missed.forEach(({ f, originalLine }) => {
        const line = placed.get(originalLine);
        const block = line ? blockAt(line) : null;
        if (block) carry(block, f, line, true);
      });
      // LT-31: a printed line distrusted as out of order may have been moved: every line that reads as it is treated
      // as printed. A short key found inside some other, longer line does not read as it, and marks nothing.
      missed.forEach(({ f, originalLine }) => {
        if (!f.ln.is_printed || workingFor.get(originalLine)?.status !== "out of order") return;
        const was = answerNorm(originalLines[originalLine - 1]);
        workLines.forEach((s, i) => {
          if (lineLikeness(answerNorm(s), was) >= MOVED_LINE_LIKENESS) movedPrinted.push(i + 1);
        });
      });
      // A printed line moved into handwriting and corrected there: its block is not all the student's, and is never cut.
      movedPrinted.forEach((line) => {
        const block = blockAt(line);
        // A line the lookup found already carries its own ink.
        if (!block || block.lineInk.has(line)) return;
        block.flags.push("printed");
        block.lineInk.set(line, { flags: ["printed"], sure: false });
      });
      // LT-33: one handwritten MathPix line can cover a whole display, and its first line is often a bare
      // `$$\begin{aligned}` that only its place can find. Where that fails, a later line of the SAME reading that was
      // certainly found carries the ink, but only to a block with no ink yet whose every line reads as one of the
      // reading's own: a typed or moved sentence inside it leaves the block unknown. Never a place to cut (not sure).
      missed.forEach(({ f, originalLine }) => {
        if (flagOf(f.ln) !== "handwritten" || placed.has(originalLine)) return;
        const reading = String(f.ln.text_display || f.ln.text || "").trim();
        const rows = reading.split("\n").length;
        const own = originalLines.slice(originalLine - 1, originalLine - 1 + rows).map(wrappedNorm);
        const isOwn = (s) => s === "" || own.some((o) => lineLikeness(s, o) >= MOVED_LINE_LIKENESS);
        const readingNorm = wrappedNorm(reading);
        own.forEach((key, i) => {
          const line = i && key && readingNorm.includes(key) ? fixed.get(originalLine + i) : null;
          const block = line ? blockAt(line) : null;
          if (!block || block.flags.length) return;
          if (workLines.slice(block.start - 1, block.end).every((s) => isOwn(wrappedNorm(s)))) carry(block, f, line, false);
        });
      });
    }
    // LT-34: a correction may split one handwritten display, leaving a half with no ink. A display right beside one
    // that holds a handwritten reading takes its ink, only when the lines of both, in order, each read as a different
    // line of that reading: a typed or repeated line in either half leaves it unknown. Never a place to cut (not sure).
    const contentOf = (b) => workLines.slice(b.start - 1, b.end).map(wrappedNorm).filter(Boolean);
    const isDisplay = (b) => !!b && workLines[b.start - 1].trim().startsWith("$$");
    const readInOrder = (lines, rows) => {
      let at = 0;
      return lines.every((s) => {
        while (at < rows.length && lineLikeness(s, rows[at]) < MOVED_LINE_LIKENESS) at++;
        return at++ < rows.length;
      });
    };
    // Listed before any ink is given, so a half that takes ink is never itself grown from.
    const holders = blocks.flatMap((b, k) => (isDisplay(b) ? [...(b.readings || [])].map((f) => ({ k, f })) : []));
    holders.forEach(({ k, f }) => {
      if (flagOf(f.ln) !== "handwritten") return;
      const rows = String(f.ln.text_display || f.ln.text || "").split("\n").map(wrappedNorm).filter(Boolean);
      let low = k;
      let high = k;
      const takes = (j) => {
        const half = blocks[j];
        if (!isDisplay(half) || half.flags.length || !contentOf(half).length) return false;
        if (!readInOrder(blocks.slice(Math.min(low, j), Math.max(high, j) + 1).flatMap(contentOf), rows)) return false;
        carry(half, f, half.start, false);
        return true;
      };
      while (takes(high + 1)) high++;
      while (takes(low - 1)) low--;
    });
    blocks.forEach((b) => {
      b.cls = b.other ? BLOCK_CLASS.OTHER : classOfFlags(b.flags);
      // PF-10: MathPix reads a whole handwritten table as ONE line flagged both (printed and handwritten), so the table
      // is MIXED and the planner would not touch it. A table whose every flag is "both" is the student's answer table.
      // A table with any printed-only flag stays as it is, and so does any block that is not a table.
      if (b.cls === BLOCK_CLASS.MIXED && TABULAR_START.test(workLines[b.start - 1].trim()) && b.flags.every((f) => f === "both")) b.cls = BLOCK_CLASS.ANSWER;
    });

    // PF-6b: a mixed paragraph is cut where printed meets handwritten, in the render copy only (the cut is
    // made by the run tokens' own blank lines, so a cut that no run needs is never made). Declined: see SPLIT_DECLINE.
    result.splits = [];
    result.splitsDeclined = [];
    const pieces = [];
    blocks.forEach((b) => {
      if (b.cls !== BLOCK_CLASS.MIXED) { pieces.push(b); return; }
      const found = findInkBoundaries(b, b.lineInk, workLines);
      if (found.reason) { result.splitsDeclined.push({ start: b.start, end: b.end, reason: found.reason }); pieces.push(b); return; }
      const bounds = [b.start, ...found.cuts, b.end + 1];
      for (let p = 0; p + 1 < bounds.length; p++) {
        const start = bounds[p];
        const end = bounds[p + 1] - 1;
        const flags = [];
        for (let n = start; n <= end; n++) flags.push(...b.lineInk.get(n).flags);
        pieces.push({ start, end, other: false, flags, lineInk: b.lineInk, firstPage: b.firstPage, norm: answerNorm(workLines.slice(start - 1, end).join(" ")), cls: classOfFlags(flags), split: true });
      }
      result.splits.push({ start: b.start, end: b.end, cuts: found.cuts });
    });
    blocks.splice(0, blocks.length, ...pieces);

    const starts = readMarkers(marked).map((m) => ({ page: m.page, line: m.startLine }));
    blocks.forEach((b, k) => {
      if (starts.length) {
        b.page = 0;
        starts.forEach((s) => { if (s.line <= b.start) b.page = s.page; });
      } else {
        b.page = b.firstPage !== null ? b.firstPage : k ? blocks[k - 1].page : 1;
      }
    });

    // Runs: consecutive answer blocks on one page. An unknown block between answers on that page voids the run.
    const found = [];
    let current = null;
    const close = () => { if (current) found.push(current); current = null; };
    blocks.forEach((b, k) => {
      const continuing = current && blocks[current.blocks[current.blocks.length - 1]].page === b.page;
      if (b.cls === BLOCK_CLASS.ANSWER || (b.cls === BLOCK_CLASS.UNKNOWN && continuing)) {
        if (!continuing) close();
        if (!current) current = { blocks: [], voided: false };
        current.blocks.push(k);
        if (b.cls === BLOCK_CLASS.UNKNOWN) current.voided = true;
      } else close();
    });
    close();
    found.forEach((r) => {
      while (r.blocks.length && blocks[r.blocks[0]].cls === BLOCK_CLASS.UNKNOWN) r.blocks.shift();
      while (r.blocks.length && blocks[r.blocks[r.blocks.length - 1]].cls === BLOCK_CLASS.UNKNOWN) r.blocks.pop();
      // PF-10: trimming took off the unknown blocks at either end (a closing \end{itemize} after the answer is one), so the run
      // is voided only if an unknown block is still INSIDE it.
      r.voided = r.blocks.some((i) => blocks[i].cls === BLOCK_CLASS.UNKNOWN);
    });

    const wrapped = [];
    found.filter((r) => r.blocks.length).forEach((r) => {
      const first = blocks[r.blocks[0]];
      const last = blocks[r.blocks[r.blocks.length - 1]];
      const run = { kind: RUN_KIND.ANSWER, firstBlock: r.blocks[0], lastBlock: r.blocks[r.blocks.length - 1], startLine: first.start, endLine: last.end, page: first.page };
      if (r.voided) { result.declined.push({ ...run, reason: RUN_DECLINE.VOIDED }); return; }
      run.id = wrapped.length;
      wrapped.push(run);
      r.blocks.forEach((k) => { blocks[k].run = run.id; });
    });

    // PF-12: the printed questions, after the answers (ids follow them). The whole list is then put in
    // document order: addAnswerRunTokens pushes a run's two events in list order and keeps that order for
    // two events on one line, so where a split paragraph puts a question's last line right before an
    // answer's first, only document order nests the tokens correctly (PF-11, measured: unsorted, every answer label was lost).
    blocks.forEach((b) => { b.firstText = workLines[b.start - 1] || ""; });
    const questionRuns = wrapped.length ? planQuestionRuns(blocks, wrapped.length) : [];
    questionRuns.forEach((q) => { for (let k = q.firstBlock; k <= q.lastBlock; k++) blocks[k].questionRun = q.id; });
    const everyRun = [...wrapped, ...questionRuns].sort((a, b) => a.startLine - b.startLine);

    result.blocks = blocks.map((b, k) => ({ index: k, start: b.start, end: b.end, page: b.page, cls: b.cls, run: b.run ?? null, questionRun: b.questionRun ?? null, split: b.split === true }));
    result.runs = everyRun;
    logDebug("planAnswerRuns", { answers: wrapped.length, questions: questionRuns.length, declined: result.declined.length });
    return result;
  }

  /**
   * PF-12. Where the printed questions go. The planner's QUESTION class means only "every flagged line
   * is printed", so it also covers the front matter before the first question and any printed block
   * after the last answer (an exam's cover text, its "Extra space" page); a wrapper there would be wrong.
   * So a question run is a run of consecutive QUESTION blocks on one page, taken only from the first block
   * that opens with a printed question heading to the last block of a wrapped answer run. A block of any
   * other class (an unknown block among them) ends the run. Seat's rule, accepted by Matthew 18 December 2026.
   *
   * @param {Array} blocks - the plan's blocks, each with `cls`, `page`, `start`, `end`, `run`
   * @param {number} firstId - the id of the first question run (the answer runs hold the ids before it)
   * @returns {Array} runs of `kind: "question"`, in document order
   */
  function planQuestionRuns(blocks, firstId) {
    const opensWithHeading = (b) => QUESTION_HEADING_PATTERN.test(b.firstText || "");
    const firstHeading = blocks.findIndex((b) => b.cls === BLOCK_CLASS.QUESTION && opensWithHeading(b));
    let lastAnswer = -1;
    blocks.forEach((b, k) => { if (b.run != null) lastAnswer = k; });
    if (firstHeading < 0 || lastAnswer < 0) return [];
    const found = [];
    let current = null;
    const close = () => { if (current) found.push(current); current = null; };
    blocks.forEach((b, k) => {
      const inSpan = k >= firstHeading && k <= lastAnswer;
      if (b.cls !== BLOCK_CLASS.QUESTION || !inSpan) { close(); return; }
      if (current && current.page !== b.page) close();
      if (!current) current = { kind: RUN_KIND.QUESTION, firstBlock: k, lastBlock: k, startLine: b.start, endLine: b.end, page: b.page };
      else { current.lastBlock = k; current.endLine = b.end; }
    });
    close();
    return found.map((q, n) => ({ ...q, id: firstId + n }));
  }

  /**
   * PF-6. Add the open and close token to the render copy, round each run. The copy is the one
   * the marks step produced (`text`, marker-free; `pages`, the page starts as line numbers of
   * it; `inserts`, the lines the marks put in, as `planMarksBoxes` returns them), or, for a
   * paper with no marks, the working text with its markers taken out and the page starts read
   * from them. A token is a paragraph of its own: a blank line is added beside it only where
   * the line there is not blank, and the plan records which, so the tokens come out again
   * exactly. A mark that follows any block of a run lands inside it, because the close token
   * goes after the marks the marks step put straight after the run's last block. A run is not
   * wrapped when a page number starts beside it or its lines cannot be found in the copy. Nothing is stored.
   *
   * @param {{ runs:Array }} plan - from planAnswerRuns
   * @param {{ text:string, pages:Array, inserts:Array }} copy
   * @returns {{ text:?string, pages:Array, runs:Array, declined:Array }} `text` is `null` when no run was placed
   */
  function addAnswerRunTokens(plan, copy) {
    const out = { text: null, pages: (copy && copy.pages) || [], runs: [], declined: [] };
    if (!plan || !Array.isArray(plan.runs) || plan.runs.length === 0 || !copy || typeof copy.text !== "string") return out;
    if (RUN_TOKEN_PATTERN.test(copy.text)) {
      throw new Error("the MMD already contains a PFRUN<n>PF string; a placeholder would be ambiguous");
    }
    const lines = copy.text.split("\n");
    const inserts = Array.isArray(copy.inserts) ? copy.inserts : [];
    const pageLines = (copy.pages || []).map((p) => (p && p.anchor ? p.anchor.line : null)).filter((n) => Number.isInteger(n));
    // Working-text line number to copy line number: the marks step put `count` lines after each `endLine`.
    const toCopy = (lineNo) => lineNo + inserts.filter((x) => x.endLine < lineNo).reduce((sum, x) => sum + x.count, 0);
    const blankAt = (n) => n < 1 || n > lines.length || lines[n - 1].trim() === "";

    const placed = [];
    plan.runs.forEach((run) => {
      const first = toCopy(run.startLine);
      // The marks put straight after the run's last block sit inside it, so the run ends after them.
      const last = toCopy(run.endLine) + inserts.filter((x) => x.endLine === run.endLine).reduce((sum, x) => sum + x.count, 0);
      const why =
        first < 1 || last > lines.length ? RUN_DECLINE.NOT_IN_COPY :
        pageLines.some((a) => a >= first - 1 && a <= last + 1) ? RUN_DECLINE.PAGE_STARTS_BESIDE :
        null;
      if (why) { out.declined.push({ ...run, reason: why }); return; }
      placed.push({ ...run, first, last });
    });
    if (placed.length === 0) return out;

    // Insertions, each as "before copy line n" (n = lines.length + 1 is the end). Padding is recorded.
    const events = [];
    placed.forEach((run) => {
      run.openPadBefore = !blankAt(run.first - 1) && run.first > 1;
      run.openPadAfter = true;
      run.closePadBefore = !blankAt(run.last);
      run.closePadAfter = run.last < lines.length && !blankAt(run.last + 1);
      events.push({ at: run.first, lines: [...(run.openPadBefore ? [""] : []), runOpenToken(run.id), ""] });
      events.push({ at: run.last + 1, lines: [...(run.closePadBefore ? [""] : []), runCloseToken(run.id), ...(run.closePadAfter ? [""] : [])] });
    });
    // Two events at one position CAN happen since PF-12: a question's last line may sit right before an answer's first
    // (a split paragraph), or the reverse. The run list is in document order, so the earlier run's close was pushed
    // before the later run's open, and the sort below is stable: the close comes first.
    events.sort((a, b) => a.at - b.at);
    const result = [];
    let next = 0;
    for (let n = 1; n <= lines.length + 1; n++) {
      while (next < events.length && events[next].at === n) { result.push(...events[next].lines); next++; }
      if (n <= lines.length) result.push(lines[n - 1]);
    }
    out.text = result.join("\n");
    out.pages = (copy.pages || []).map((p) => {
      if (!p || !p.anchor || !Number.isInteger(p.anchor.line)) return p;
      const shift = events.filter((e) => e.at <= p.anchor.line).reduce((sum, e) => sum + e.lines.length, 0);
      return { ...p, anchor: { ...p.anchor, line: p.anchor.line + shift } };
    });
    out.runs = placed.map(({ first, last, ...run }) => ({ ...run, copyStart: first, copyEnd: last }));
    return out;
  }

  /**
   * PF-6. The text a plan's tokens were added to: each token comes out with the blank lines the
   * plan recorded beside it. Returns `null` when a token is not shaped as addAnswerRunTokens
   * wrote it or any token is left, so the caller keeps what it had.
   *
   * @param {string} text
   * @param {Array} runs - `runs` from addAnswerRunTokens
   */
  function stripAnswerRunTokens(text, runs) {
    if (!Array.isArray(runs)) return null;
    const byOpen = new Map(runs.map((r) => [runOpenToken(r.id), r]));
    const byClose = new Map(runs.map((r) => [runCloseToken(r.id), r]));
    const lines = String(text ?? "").split("\n");
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const open = byOpen.get(line);
      const close = byClose.get(line);
      if (!open && !close) { out.push(line); continue; }
      const padBefore = open ? open.openPadBefore : close.closePadBefore;
      const padAfter = open ? open.openPadAfter : close.closePadAfter;
      // Every token is its own paragraph: a blank line before and after it, either one possibly added by us.
      if (padBefore) {
        if (out[out.length - 1] !== "") return null;
        out.pop();
      } else if (out.length > 0 && out[out.length - 1] !== "") return null;
      if (padAfter) {
        if (lines[i + 1] !== "") return null;
        i++;
      }
    }
    const joined = out.join("\n");
    return RUN_TOKEN_PATTERN.test(joined) ? null : joined;
  }

  /**
   * PF-6. In a rendered document, find each run's open and close token paragraphs. All or
   * nothing: every token must be a paragraph of its own, once, with the open before the close
   * under the same parent, and no token anywhere else. Returns `null` otherwise.
   */
  /** PF-12. The lone paragraphs in a rendered document that hold exactly one run token, by token text. */
  function findLoneTokenParagraphs(root) {
    const lone = new Map();
    // The renderer writes a lone paragraph as a bare div; the export turns it into a p later (promoteParagraphs).
    Array.from(root.querySelectorAll("p, div")).forEach((p) => {
      const text = p.textContent.trim();
      if (p.children.length === 0 && p.attributes.length === 0 && RUN_TOKEN_EXACT.test(text)) lone.set(text, [...(lone.get(text) || []), p]);
    });
    return lone;
  }

  const tokenRunId = (token) => Number(/(\d+)PF$/.exec(token)[1]);

  /**
   * `runs` are the runs of ONE pass (answers, or questions); `everyRun` is the whole plan's list, so the
   * tokens of the other pass are known rather than strays. A token no run owns refuses the pass.
   */
  function findAnswerRunPairs(root, runs, everyRun = runs) {
    if (!root || !Array.isArray(runs)) return null;
    const lone = findLoneTokenParagraphs(root);
    const known = new Set(everyRun.map((r) => r.id));
    const own = new Set(runs.map((r) => r.id));
    const everywhere = root.innerHTML.match(RUN_TOKEN_GLOBAL) || [];
    if (everywhere.some((t) => !known.has(tokenRunId(t)))) return null;
    if (everywhere.filter((t) => own.has(tokenRunId(t))).length !== runs.length * 2) return null;
    const pairs = [];
    for (const run of runs) {
      const open = lone.get(runOpenToken(run.id));
      const close = lone.get(runCloseToken(run.id));
      if (!open || !close || open.length !== 1 || close.length !== 1) return null;
      if (open[0].parentNode !== close[0].parentNode) return null;
      if (!(open[0].compareDocumentPosition(close[0]) & 4)) return null;
      pairs.push({ open: open[0], close: close[0] });
    }
    return pairs;
  }

  /**
   * PF-6. Wrap each run in rendered HTML: the open token's paragraph becomes
   * `<div data-answer-run><p class="answer-label">Answer</p>`, the blocks up to the close token
   * move inside it, and the close token goes. No role, no name, no id, no style: the Read Aloud
   * library passes the wrapper through whole and speaks the label as its own short utterance.
   *
   * PF-12: the list may also hold question runs (`kind: "question"`). They are wrapped in a SECOND pass, after
   * the answers, as `<div data-question-run>` with nothing else in it. The answers are all-or-nothing as
   * before and are decided first; a question run the renderer did not keep as a paragraph pair is dropped
   * on its own (its tokens come out, the paragraphs stay as they were) and never takes an answer label
   * with it. Question runs with no answer run to go with them are not wrapped at all (`ok: false`).
   *
   * @param {Element} root - the body of the rendered document
   * @param {Array} runs - from planAnswerRuns (a run with no `kind` is an answer run)
   * @returns {{ ok:boolean, wrapped:number, questions:{ found:number, wrapped:number, declined:number } }} `ok` false means nothing was changed; `wrapped` counts answers
   */
  function wrapAnswerRunsInDocument(root, runs) {
    const questions = Array.isArray(runs) ? runs.filter((r) => r.kind === RUN_KIND.QUESTION) : [];
    const answers = Array.isArray(runs) ? runs.filter((r) => r.kind !== RUN_KIND.QUESTION) : runs;
    const none = { found: questions.length, wrapped: 0, declined: questions.length };
    if (Array.isArray(answers) && answers.length === 0 && questions.length > 0) return { ok: false, wrapped: 0, questions: none };
    const pairs = findAnswerRunPairs(root, answers, runs);
    if (!pairs) return { ok: false, wrapped: 0, questions: none };
    const doc = root.ownerDocument;
    pairs.forEach(({ open, close }) => {
      const wrapper = doc.createElement("div");
      wrapper.setAttribute(ANSWER_RUN_ATTRIBUTE, "");
      const label = doc.createElement("p");
      label.className = ANSWER_LABEL_CLASS;
      label.textContent = ANSWER_LABEL_TEXT;
      wrapper.appendChild(label);
      let node = open.nextSibling;
      while (node && node !== close) {
        const next = node.nextSibling;
        wrapper.appendChild(node);
        node = next;
      }
      open.replaceWith(wrapper);
      close.remove();
    });
    return { ok: true, wrapped: pairs.length, questions: wrapQuestionRunsInDocument(root, questions) };
  }

  /**
   * PF-12. The second pass: each question run is wrapped on its own. Its open and close token must be
   * paragraphs of their own, once, under one parent, open before close; otherwise that run's tokens are
   * taken out (the lone paragraph, or the token text where a renderer put it inside other text) and the
   * run stays plain. Never touches an answer token or wrapper.
   *
   * @returns {{ found:number, wrapped:number, declined:number }}
   */
  function wrapQuestionRunsInDocument(root, questions) {
    const out = { found: questions.length, wrapped: 0, declined: 0 };
    if (!questions.length) return out;
    const doc = root.ownerDocument;
    const lone = findLoneTokenParagraphs(root);
    const ownIds = new Set(questions.map((q) => q.id));
    questions.forEach((run) => {
      const open = lone.get(runOpenToken(run.id));
      const close = lone.get(runCloseToken(run.id));
      const placed =
        open && close && open.length === 1 && close.length === 1 &&
        open[0].parentNode === close[0].parentNode && !!(open[0].compareDocumentPosition(close[0]) & 4);
      if (!placed) {
        out.declined++;
        [open, close].forEach((found) => { if (found) found.forEach((p) => p.remove()); });
        return;
      }
      const wrapper = doc.createElement("div");
      wrapper.setAttribute(QUESTION_RUN_ATTRIBUTE, "");
      let node = open[0].nextSibling;
      while (node && node !== close[0]) {
        const next = node.nextSibling;
        wrapper.appendChild(node);
        node = next;
      }
      open[0].replaceWith(wrapper);
      close[0].remove();
      out.wrapped++;
    });
    // A token the renderer left inside other text: take the token's own characters out, nothing else.
    const walker = doc.createTreeWalker(root, 4);
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    texts.forEach((t) => {
      const cleaned = t.nodeValue.replace(RUN_TOKEN_GLOBAL, (token) => (ownIds.has(tokenRunId(token)) ? "" : token));
      if (cleaned !== t.nodeValue) t.nodeValue = cleaned;
    });
    return out;
  }

  // PF-14: the answers in the text as MathPix read it, kept per lines.json so an edit does not work it out again.
  const scannedAnswers = new WeakMap();
  const countAnswers = (plan) => plan.runs.filter((r) => r.kind !== RUN_KIND.QUESTION).length;

  function answersAsRead(linesData, originalMMD) {
    const kept = scannedAnswers.get(linesData);
    if (kept && kept.originalMMD === originalMMD) return kept.answers;
    const answers = countAnswers(planAnswerRuns({ linesData, originalMMD, workingMMD: originalMMD }));
    scannedAnswers.set(linesData, { originalMMD, answers });
    return answers;
  }

  /**
   * PF-12. The figures the Resume page's answer-labelling hint is built from, worked out from the three
   * inputs the export passes the planner. No wording here: the page puts its own words round the figures.
   * A paper that does not pass the answer test gets `pass: false` and no figures beyond the guard's.
   *
   * @param {Object} linesData - `restoredSession.linesData`
   * @param {{ originalMMD:string, workingMMD:string }} [texts] - the stored and the working text; without them `answers` is `null`
   * `answersLost` (PF-14) is how many more answers the text as MathPix read it gives than the text now does.
   *
   * @returns {{ pass:boolean, headings:number, example:?string, handwrittenPages:number, pages:number, answers:?number, answersLost:number }}
   */
  function describeAnswerLabelling(linesData, { originalMMD, workingMMD } = {}) {
    const guard = answerRunGuard(linesData);
    const described = { pass: guard.pass, headings: guard.headings, example: null, handwrittenPages: guard.handwrittenPages, pages: guard.pages, answers: null, answersLost: 0 };
    if (!guard.pass) return described;
    const first = findQuestionHeadings(linesData, { printedOnly: true })[0];
    described.example = first ? first.text : null;
    if (typeof originalMMD === "string" && typeof workingMMD === "string") {
      const plan = planAnswerRuns({ linesData, originalMMD, workingMMD });
      described.answers = countAnswers(plan);
      if (toLf(workingMMD) !== toLf(originalMMD)) described.answersLost = Math.max(0, answersAsRead(linesData, originalMMD) - described.answers);
    }
    return described;
  }

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  window.MathPixPageMarkers = Object.freeze({
    MARKER_PREFIX,
    MARKER_SUFFIX,
    MARKER_RE,
    PLACEMENT_RULES,
    derivePageStarts,
    resolvePageStarts,
    insertMarkers,
    ensurePageMarkers,
    readMarkers,
    stripMarkers,
    keepKnownMarkers,
    placePageFurniture,
    makeKey,
    resolveAnchors,
    elementFor,
    findMarksBoxes,
    findQuestionHeadings,
    planMarksBoxes,
    planToPlainWords,
    marksElementFor,
    MARKS_DECLINE,
    answerRunGuard,
    planAnswerRuns,
    addAnswerRunTokens,
    stripAnswerRunTokens,
    wrapAnswerRunsInDocument,
    describeAnswerLabelling,
    ANSWER_LABEL_TEXT,
    QUESTION_RUN_ATTRIBUTE,
    RUN_KIND,
    // LT-1: the line matcher and two helpers, shared with the line-ties module so it never keeps a copy.
    matchContentLines,
    toLf,
    alnumOnly,
  });

  logInfo("MathPixPageMarkers ready");
})();
