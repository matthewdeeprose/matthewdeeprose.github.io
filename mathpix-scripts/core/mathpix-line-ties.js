/**
 * @fileoverview MathPix line ties: part markers that tie a MathPix line to the text an AI correction returns
 * @module MathPixLineTies
 * @version 1.1.0 (LT-1: pure functions. LT-2b: the reader sets an AI note aside, and mapLineTies carries ties onto
 *   the final text. Called only by the AI correction, and only with the page-check trial switch on)
 *
 * @description
 * Before a correction, code puts one part marker after each plain line of the original text that a MathPix
 * line was matched to (` <!-- part: N -->` at the end of the line), and one after each maths block (a line that
 * is exactly `<!-- part: N -->`, straight after the block). After the correction, the reader finds where each
 * marker landed, applies the two repair rules, and every marker is taken out again.
 *
 * Page markers (`window.MathPixPageMarkers`) must end their line, so on a line that ends with a page marker the
 * part marker goes IMMEDIATELY BEFORE it, and an own-line page marker line is never a host.
 *
 * Ported from the measurement lane: `placeLineMarkers`, `mathsLines`, `readMarkers` and `likeness` in
 * `.claude/measurements/pp-5-marker-send-two-more-papers/line-markers.mjs` (PP-2, PP-5). The line matcher is
 * NOT copied: it is `MathPixPageMarkers.matchContentLines`, resolved at call time.
 *
 * Every function here is pure: no DOM, no storage, no network.
 *
 * @see .claude/measurements/pp-1-line-survival-after-ai-correction/report.md
 * @see .claude/measurements/pp-5-marker-send-two-more-papers/report.md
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
      console.error(`[MathPixLineTies] ${message}`, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[MathPixLineTies] ${message}`, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[MathPixLineTies] ${message}`, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[MathPixLineTies] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const MARKER_PREFIX = "<!-- part: ";
  const MARKER_SUFFIX = " -->";

  /** Any part marker, as the reader counts it (the AI may change the spacing inside the comment). */
  const PART_SOURCE = "<!--\\s*part:\\s*(\\d+)\\s*-->";
  const partGlobal = () => new RegExp(PART_SOURCE, "g");
  /** A line, without its CR, that holds one part marker and nothing else. */
  const OWN_LINE_PART = new RegExp(`^\\s*${PART_SOURCE}\\s*$`);
  /** A part marker with its one leading space, or one at the very start of a line with its one trailing space. */
  const PART_WITH_SPACE = new RegExp(` ${PART_SOURCE}|^${PART_SOURCE} ?`, "g");

  /** The appended page-marker form at the end of a line (MathPixPageMarkers MARKER_RE, minus the own-line case). */
  const PAGE_AT_END = / <!-- page: \d+ -->$/;
  /** A line that is only a page marker: own-line, or the comment-only form (a space then the marker). */
  const PAGE_ONLY_LINE = /^\s*<!-- page: \d+ -->$/;
  const PAGE_GLOBAL = /<!-- page: \d+ -->/g;

  /** A picture line: the marker would sit on an image, never on words. */
  const PICTURE = /!\[[^\]]*\]\([^)]*\)|\\includegraphics|blob:/i;

  /** Environments that hold text, not maths. A comment at the end of a line inside one of these is safe. */
  const TEXT_ENVIRONMENTS =
    "itemize|enumerate|description|center|quote|flushleft|flushright|document";
  const MATHS_BEGIN_SOURCE = `\\\\begin\\{(?!(?:${TEXT_ENVIRONMENTS})\\})`;
  const MATHS_END_SOURCE = `\\\\end\\{(?!(?:${TEXT_ENVIRONMENTS})\\})`;

  /** Likeness at or above this means the same content (PP-2's bar, used by the reader and by repair 1). */
  const SAME_CONTENT_AT = 0.5;

  const HOST_KINDS = Object.freeze({ LINE: "line", BLOCK: "block" });

  /** Why a MathPix content line took no marker. */
  const UNMARKED = Object.freeze({
    NO_PLACE: "no place in the original text",
    BLANK: "blank line",
    PICTURE: "picture line",
    PAGE_MARKER: "page marker line",
  });

  /** Where a marker was found in a reply, before any repair (the names of line-markers.mjs). */
  const OUTCOMES = Object.freeze({
    LOST: "lost",
    DUPLICATED: "duplicated",
    NOT_AT_END: "not at the end of its line",
    NOT_ALONE: "not alone on its line",
    OTHER_CONTENT: "on other content",
    IN_PLACE_UNCHANGED: "in place, host unchanged",
    IN_PLACE_EDITED: "in place, host edited",
  });

  /** The two repair rules (PP-2), recorded on a row as `repairedBy`. */
  const REPAIRS = Object.freeze({
    ALONE_UNDER_BLOCK: "alone on its line: tied to the block above",
    INSIDE_MATHS: "inside maths: tied to its block",
  });

  const IN_PLACE = new Set([OUTCOMES.IN_PLACE_UNCHANGED, OUTCOMES.IN_PLACE_EDITED]);

  /**
   * LT-2b: where an AI note starts on a line: the first unescaped `%% AI:` followed by words. The same test the
   * correction's note clean-up uses (`extractUncertaintyMetadata`, mathpix-ai-enhancer.js), so the two agree on
   * what is a note.
   */
  const AI_NOTE_AT = /(?<!\\)%%\s*AI:\s*\S/;

  /** LT-2b: why the map could not carry a tie onto the final text. A row the reader left untied keeps its own reason. */
  const UNTIED = Object.freeze({
    NO_TEXT: "its lines hold no text once AI notes are set aside",
    NOT_FOUND: "its lines are not in the final text (a step changed or removed them)",
    NOT_TOGETHER: "its lines are no longer next to each other in the final text",
  });

  // ============================================================================
  // SMALL HELPERS
  // ============================================================================

  const markerText = (n) => `${MARKER_PREFIX}${n}${MARKER_SUFFIX}`;

  /** A line without its trailing CR, and that CR (or ""). */
  const splitCR = (line) =>
    line.endsWith("\r") ? [line.slice(0, -1), "\r"] : [line, ""];

  /** The shared page-markers module, resolved at call time and never cached. */
  function pageMarkers() {
    const pm = window.MathPixPageMarkers;
    if (!pm || typeof pm.matchContentLines !== "function" || typeof pm.alnumOnly !== "function" || typeof pm.toLf !== "function") {
      throw new Error("MathPixLineTies needs MathPixPageMarkers with matchContentLines, toLf and alnumOnly");
    }
    return pm;
  }

  /** One line with every part marker taken out (each with its one space), and trailing space trimmed. */
  const withoutParts = (line) => line.replace(PART_WITH_SPACE, "").trimEnd();

  /** True when a line holds nothing once part and page markers are taken out. */
  const holdsNoContent = (line) =>
    withoutParts(line).replace(PAGE_GLOBAL, "").trim() === "";

  /** LT-2b: one line with its AI note (and anything after it) set aside, trailing space trimmed. */
  const withoutNote = (line) => {
    const at = line.search(AI_NOTE_AT);
    return (at < 0 ? line : line.slice(0, at)).trimEnd();
  };

  /** LT-2b: true when what follows a marker is only an AI note (once page markers are taken out). */
  const isOnlyNote = (rest) => {
    const trimmed = rest.trim();
    return trimmed !== "" && trimmed.search(AI_NOTE_AT) === 0;
  };

  const countOf = (text, source) => (text.match(new RegExp(source, "g")) || []).length;

  /** The maths state after one piece of text: the `$$` parity flips, environments and `\[ \]` nest. */
  function advanceMaths(state, text) {
    const dollars = countOf(text, "\\$\\$");
    const opens = countOf(text, MATHS_BEGIN_SOURCE) + countOf(text, "\\\\\\[");
    const closes = countOf(text, MATHS_END_SOURCE) + countOf(text, "\\\\\\]");
    return {
      inDollar: dollars % 2 === 1 ? !state.inDollar : state.inDollar,
      depth: Math.max(0, state.depth + opens - closes),
      touched: dollars > 0 || opens > 0 || closes > 0,
    };
  }

  const inMathsState = (state) => state.inDollar || state.depth > 0;

  /** The maths state BEFORE each line (0-based), plus one entry for after the last line. */
  function mathsStatesBefore(lines) {
    const states = [];
    let state = { inDollar: false, depth: 0 };
    lines.forEach((line) => {
      states.push(state);
      state = advanceMaths(state, line);
    });
    states.push(state);
    return states;
  }

  const bigrams = (s) => {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) || 0) + 1);
    }
    return m;
  };

  // ============================================================================
  // PUBLIC FUNCTIONS
  // ============================================================================

  /**
   * For each line (0-based), true when a comment at its end would sit inside or on the edge of maths:
   * a line inside a `$$` block, `\[ \]` or a non-text LaTeX environment, or one that opens or closes one.
   *
   * @param {string[]} lines - lines without their CR
   * @returns {boolean[]}
   */
  function mathsLines(lines) {
    const states = mathsStatesBefore(lines);
    return lines.map((line, i) => {
      const after = advanceMaths(states[i], line);
      return inMathsState(states[i]) || inMathsState(after) || after.touched;
    });
  }

  /**
   * Dice likeness of two strings over their letter-and-digit pairs, from 0 to 1.
   *
   * @param {string} a
   * @param {string} b
   * @returns {number}
   */
  function likeness(a, b) {
    const { alnumOnly } = pageMarkers();
    const x = bigrams(alnumOnly(a));
    const y = bigrams(alnumOnly(b));
    let both = 0;
    let total = 0;
    for (const [g, c] of x) {
      both += Math.min(c, y.get(g) || 0);
      total += c;
    }
    for (const c of y.values()) total += c;
    return total ? (2 * both) / total : 0;
  }

  /**
   * Put a part marker after each line of the original text that a MathPix content line was matched to.
   * A plain line takes ` <!-- part: N -->` at its end (before a page marker that ends the line); a maths block
   * takes one `<!-- part: N -->` on its own line straight after the block, for every content line in it.
   * A picture line, a blank line, a page-marker-only line and a line with no place are not marked, and say why.
   * Each line keeps its own CR, so a CRLF, LF or mixed text keeps its line endings.
   *
   * @param {{ linesData: {pages: Array<{lines: Array<object>}>}, originalMMD: string }} input
   * @returns {{ text: string, hosts: Array<{marker:number, kind:string, originalLine:number, endLine:number,
   *   text:string, lineIds:string[]}>, content: Array<{id:string, page:number, originalLine:(number|null),
   *   marker:(number|null), kind:(string|null), why:(string|null)}>, eol: string }}
   */
  function placeLineMarkers({ linesData, originalMMD } = {}) {
    const pm = pageMarkers();
    const original = String(originalMMD ?? "");
    const eol = original.includes("\r\n") ? "\r\n" : "\n";
    const rawLines = original.split("\n");
    const bareLines = rawLines.map((raw) => splitCR(raw)[0]);
    const pages = linesData && Array.isArray(linesData.pages) ? linesData : { pages: [] };
    const { flat, matched } = pm.matchContentLines(pages, bareLines);
    const inMaths = mathsLines(bareLines);

    // Every content line, grouped by the original line it was matched to.
    const byLine = new Map();
    const content = [];
    flat.forEach((f, fi) => {
      if (!f.ln || !f.ln.conversion_output) return;
      const n = matched.has(fi) ? matched.get(fi) : null;
      const rec = { id: f.ln.id, page: f.pageIndex + 1, originalLine: n, marker: null, kind: null, why: null };
      content.push(rec);
      if (n === null) {
        rec.why = UNMARKED.NO_PLACE;
        return;
      }
      if (!byLine.has(n)) byLine.set(n, []);
      byLine.get(n).push(rec);
    });

    // The maths block round line n: every maths line joined to it (1-based, inclusive).
    const blockOf = (n) => {
      let start = n;
      let end = n;
      while (start > 1 && inMaths[start - 2]) start--;
      while (end < bareLines.length && inMaths[end]) end++;
      return { start, end };
    };

    const hosts = [];
    const blocks = new Map();
    for (const n of [...byLine.keys()].sort((a, b) => a - b)) {
      const text = bareLines[n - 1];
      const why = text.trim() === ""
        ? UNMARKED.BLANK
        : PAGE_ONLY_LINE.test(text)
          ? UNMARKED.PAGE_MARKER
          : PICTURE.test(text)
            ? UNMARKED.PICTURE
            : null;
      if (why) {
        byLine.get(n).forEach((r) => { r.why = why; });
        continue;
      }
      if (!inMaths[n - 1]) {
        hosts.push({ kind: HOST_KINDS.LINE, originalLine: n, endLine: n, text, records: byLine.get(n) });
        continue;
      }
      const b = blockOf(n);
      if (!blocks.has(b.end)) {
        const h = { kind: HOST_KINDS.BLOCK, originalLine: b.start, endLine: b.end, text: bareLines.slice(b.start - 1, b.end).join("\n"), records: [] };
        blocks.set(b.end, h);
        hosts.push(h);
      }
      blocks.get(b.end).records.push(...byLine.get(n));
    }

    // Number the hosts in text order; a line and a block ending on the same line put the line first.
    hosts.sort((a, b) => a.endLine - b.endLine || (a.kind === HOST_KINDS.LINE ? -1 : 1));
    hosts.forEach((h, i) => {
      h.marker = i + 1;
      h.records.forEach((r) => {
        r.marker = h.marker;
        r.kind = h.kind;
      });
      h.lineIds = h.records.map((r) => r.id);
      delete h.records;
    });

    // Line markers first (no line moves), then block markers from the bottom up.
    const out = rawLines.slice();
    hosts.filter((h) => h.kind === HOST_KINDS.LINE).forEach((h) => {
      const [bare, cr] = splitCR(rawLines[h.endLine - 1]);
      const marked = PAGE_AT_END.test(bare)
        ? bare.replace(PAGE_AT_END, (page) => ` ${markerText(h.marker)}${page}`)
        : `${bare} ${markerText(h.marker)}`;
      out[h.endLine - 1] = marked + cr;
    });
    hosts
      .filter((h) => h.kind === HOST_KINDS.BLOCK)
      .sort((a, b) => b.endLine - a.endLine)
      .forEach((h) => {
        const [, cr] = splitCR(rawLines[h.endLine - 1]);
        out.splice(h.endLine, 0, markerText(h.marker) + cr);
      });

    logDebug("placed", { hosts: hosts.length, content: content.length });
    return { text: out.join("\n"), hosts, content, eol };
  }

  /**
   * Where each part marker landed in a reply, one row per host, with the two repair rules applied.
   *
   * Outcome (before repair): lost, duplicated, not at the end of its line (a line marker; one followed only by a
   * page marker counts as at the end), not alone on its line (a block marker), on other content, in place with
   * the host unchanged, in place with the host edited (likeness at or above SAME_CONTENT_AT).
   *
   * Repairs, recorded as `repairedBy`:
   * - a line marker ALONE on its line is tied to the block above it, ONLY when that block holds the host's words
   *   (likeness at or above SAME_CONTENT_AT). Below the bar the row stays untied and says why. Never a guess.
   * - a marker INSIDE maths is tied to the maths block it is in (it belongs just after that block).
   *
   * `tied` and `tie` ({ startLine, endLine }, 1-based reply lines) say what the marker's content lines are tied to.
   *
   * @param {Array<{marker:number, kind:string, originalLine:number, text:string, lineIds:string[]}>} hosts
   * @param {string} replyMMD
   * @returns {{ rows: Array<object>, extra: number[], orderKept: boolean, tally: Object<string, number> }}
   */
  function readLineMarkers(hosts, replyMMD) {
    const pm = pageMarkers();
    const replyLines = pm.toLf(replyMMD).split("\n");
    const hostList = Array.isArray(hosts) ? hosts : [];

    const seen = new Map();
    replyLines.forEach((line, i) => {
      for (const m of line.matchAll(partGlobal())) {
        const n = Number(m[1]);
        const rest = line.slice(m.index + m[0].length).replace(PAGE_GLOBAL, "");
        if (!seen.has(n)) seen.set(n, []);
        // LT-2b: a marker followed only by an AI note is at the end of its line (the note counts as nothing).
        seen.get(n).push({ line: i + 1, index: m.index, atEnd: rest.trim() === "" || isOnlyNote(rest) });
      }
    });

    const stripped = replyLines.map(withoutParts);
    const replyMaths = mathsLines(stripped);
    const statesBefore = mathsStatesBefore(stripped);

    // The run of maths lines round a 1-based line.
    const mathsRun = (line) => {
      let start = line;
      let end = line;
      while (start > 1 && replyMaths[start - 2]) start--;
      while (end < replyLines.length && replyMaths[end]) end++;
      return { start, end };
    };
    // The block a marker sits under: the nearest line above that holds content, and every maths line joined to it.
    const blockAbove = (line) => {
      let end = line - 1;
      while (end >= 1 && holdsNoContent(replyLines[end - 1])) end--;
      if (end < 1) return null;
      let start = end;
      while (replyMaths[end - 1] && start > 1 && replyMaths[start - 2]) start--;
      return { start, end, text: stripped.slice(start - 1, end).join("\n") };
    };
    // Is the marker inside maths at its own position on its line?
    const insideMaths = (hit) => {
      const before = statesBefore[hit.line - 1];
      const prefix = withoutParts(replyLines[hit.line - 1].slice(0, hit.index));
      return inMathsState(advanceMaths(before, prefix));
    };
    const trimLines = (t) => t.split("\n").map((l) => l.trimEnd()).join("\n");

    const rows = hostList.map((h) => {
      const hits = seen.get(h.marker) || [];
      const row = {
        marker: h.marker, kind: h.kind, originalLine: h.originalLine, lineIds: (h.lineIds || []).slice(),
        count: hits.length, once: hits.length === 1, replyLine: null, atEnd: null, unchanged: null, likeness: null,
        outcome: null, repairedBy: null, tied: false, tie: null, untiedBecause: null,
      };
      if (hits.length === 0) {
        row.outcome = OUTCOMES.LOST;
        row.untiedBecause = OUTCOMES.LOST;
        return row;
      }
      if (hits.length > 1) {
        row.outcome = OUTCOMES.DUPLICATED;
        row.untiedBecause = OUTCOMES.DUPLICATED;
        return row;
      }

      const hit = hits[0];
      row.replyLine = hit.line;
      const alone = holdsNoContent(replyLines[hit.line - 1]);
      const isBlock = h.kind === HOST_KINDS.BLOCK;
      // A line marker belongs at the end of a line of text; a block marker belongs alone on its line.
      row.atEnd = isBlock ? alone : hit.atEnd && !alone;
      const above = isBlock ? blockAbove(hit.line) : null;
      // LT-2b: a line host is compared without its AI note, before or after the marker.
      const replyHost = isBlock ? (above ? above.text : "") : withoutNote(stripped[hit.line - 1]);
      row.unchanged = trimLines(replyHost) === trimLines(h.text);
      row.likeness = Number(likeness(h.text, replyHost).toFixed(3));
      row.outcome = !row.atEnd
        ? isBlock ? OUTCOMES.NOT_ALONE : OUTCOMES.NOT_AT_END
        : row.unchanged
          ? OUTCOMES.IN_PLACE_UNCHANGED
          : row.likeness >= SAME_CONTENT_AT
            ? OUTCOMES.IN_PLACE_EDITED
            : OUTCOMES.OTHER_CONTENT;

      // Repair 2: inside maths, the marker belongs just after its block, so it is tied to that block.
      if (insideMaths(hit)) {
        const run = mathsRun(hit.line);
        row.repairedBy = REPAIRS.INSIDE_MATHS;
        row.tied = true;
        row.tie = { startLine: run.start, endLine: run.end };
        return row;
      }

      // Repair 1: a line marker alone on its line, tied to the block above only when that block holds its words.
      if (!isBlock && alone) {
        const block = blockAbove(hit.line);
        const near = block ? Number(likeness(h.text, block.text).toFixed(3)) : 0;
        if (block && near >= SAME_CONTENT_AT) {
          row.repairedBy = REPAIRS.ALONE_UNDER_BLOCK;
          row.tied = true;
          row.tie = { startLine: block.start, endLine: block.end };
        } else {
          row.untiedBecause = `alone on its line, and the block above does not hold the host's words (likeness ${near})`;
        }
        return row;
      }

      if (IN_PLACE.has(row.outcome)) {
        row.tied = true;
        row.tie = isBlock ? { startLine: above.start, endLine: above.end } : { startLine: hit.line, endLine: hit.line };
      } else {
        row.untiedBecause = row.outcome;
      }
      return row;
    });

    const known = new Set(hostList.map((h) => h.marker));
    const extra = [...seen.keys()].filter((n) => !known.has(n)).sort((a, b) => a - b);
    const placedOnce = rows.filter((r) => r.once).sort((a, b) => a.marker - b.marker);
    const orderKept = placedOnce.every((r, i) => i === 0 || r.replyLine >= placedOnce[i - 1].replyLine);
    const tally = {};
    rows.forEach((r) => { tally[r.outcome] = (tally[r.outcome] || 0) + 1; });
    logDebug("read", tally);
    return { rows, extra, orderKept, tally };
  }

  /**
   * Take every part marker out: a line holding only a part marker goes whole, any other part marker goes with its
   * one leading space (one at the very start of a line goes with its one trailing space). Page markers are left
   * alone. A text with no part markers comes back byte-identical, CR kept.
   *
   * @param {string} text
   * @returns {string}
   */
  function stripLineMarkers(text) {
    if (typeof text !== "string") return "";
    if (!partGlobal().test(text)) return text;
    const out = [];
    text.split("\n").forEach((raw) => {
      const [bare, cr] = splitCR(raw);
      if (OWN_LINE_PART.test(bare)) return;
      out.push(bare.replace(PART_WITH_SPACE, "") + cr);
    });
    return out.join("\n");
  }

  /** LT-2b: the largest middle section (lines × lines) the map will align; beyond it every tie there is untied. */
  const MAX_ALIGN_CELLS = 4000000;

  /**
   * LT-2b: match two lists of line keys in order (a longest common subsequence). Equal runs at the start and the
   * end are matched first, so an unchanged text costs no table. Returns, for each entry of `a`, the index in `b`
   * it matched, or -1.
   *
   * @param {string[]} a
   * @param {string[]} b
   * @returns {number[]}
   */
  function alignInOrder(a, b) {
    const match = new Array(a.length).fill(-1);
    let lo = 0;
    while (lo < a.length && lo < b.length && a[lo] === b[lo]) {
      match[lo] = lo;
      lo++;
    }
    let endA = a.length;
    let endB = b.length;
    while (endA > lo && endB > lo && a[endA - 1] === b[endB - 1]) {
      endA--;
      endB--;
      match[endA] = endB;
    }
    const n = endA - lo;
    const m = endB - lo;
    if (n === 0 || m === 0) return match;
    if (n * m > MAX_ALIGN_CELLS) {
      logWarn("Line ties: the changed middle is too large to align; its ties stay untied", { n, m });
      return match;
    }

    // Table from the bottom right: dp[i][j] is the longest match of a[lo+i..] against b[lo+j..].
    const width = m + 1;
    const dp = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * width + j] = a[lo + i] === b[lo + j]
          ? dp[(i + 1) * width + j + 1] + 1
          : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[lo + i] === b[lo + j]) {
        match[lo + i] = lo + j;
        i++;
        j++;
      } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
        i++;
      } else {
        j++;
      }
    }
    return match;
  }

  /**
   * LT-2b: carry each tie read on a marked reply onto the final text, by a line alignment that keeps order.
   *
   * Lines are compared with their AI note set aside and trailing space trimmed; blank lines and lines that are only
   * an AI note take no part (the correction removes both). A tie moves to the final lines its own lines matched.
   * A tie whose lines match nothing, or no longer sit together, is untied and says why: never a guess.
   * A row the reader left untied stays untied with the reader's reason.
   *
   * @param {{ rows: Array<object>, markedReply: string, finalText: string }} input - `rows` from readLineMarkers,
   *   the reply they were read on (markers in), and the text the person gets
   * @returns {{ ties: Array<{marker:number, kind:string, lineIds:string[], tied:boolean, startLine:(number|null),
   *   endLine:(number|null), replyStartLine:(number|null), replyEndLine:(number|null), untiedBecause:(string|null)}>,
   *   tally: {hosts:number, tied:number, untied:number} }}
   */
  function mapLineTies({ rows, markedReply, finalText } = {}) {
    const pm = pageMarkers();

    // Each marked-reply line's number in the stripped reply (1-based), or null for a line the strip removes.
    const strippedNo = [];
    const strippedLines = [];
    pm.toLf(String(markedReply ?? "")).split("\n").forEach((raw) => {
      if (OWN_LINE_PART.test(raw)) {
        strippedNo.push(null);
        return;
      }
      strippedLines.push(raw.replace(PART_WITH_SPACE, ""));
      strippedNo.push(strippedLines.length);
    });

    // The lines that take part, with their 1-based numbers.
    const takingPart = (lines) => {
      const out = [];
      lines.forEach((l, i) => {
        const key = withoutNote(l);
        if (key.trim() !== "") out.push({ line: i + 1, key });
      });
      return out;
    };
    const from = takingPart(strippedLines);
    const to = takingPart(pm.toLf(String(finalText ?? "")).split("\n"));
    const match = alignInOrder(from.map((x) => x.key), to.map((x) => x.key));
    const fromIndex = new Map(from.map((x, k) => [x.line, k]));

    const ties = (Array.isArray(rows) ? rows : []).map((row) => {
      const tie = {
        marker: row.marker, kind: row.kind, lineIds: (row.lineIds || []).slice(), tied: false,
        startLine: null, endLine: null, replyStartLine: null, replyEndLine: null, untiedBecause: null,
      };
      if (!row.tied || !row.tie) {
        tie.untiedBecause = row.untiedBecause || row.outcome || UNTIED.NOT_FOUND;
        return tie;
      }

      // The tie's lines, as lines of the stripped reply, and which of them take part.
      const parts = [];
      for (let line = row.tie.startLine; line <= row.tie.endLine; line++) {
        const s = strippedNo[line - 1];
        if (s === null || s === undefined) continue;
        if (tie.replyStartLine === null) tie.replyStartLine = s;
        tie.replyEndLine = s;
        if (fromIndex.has(s)) parts.push(fromIndex.get(s));
      }
      if (parts.length === 0) {
        tie.untiedBecause = UNTIED.NO_TEXT;
        return tie;
      }

      const landed = parts.map((k) => match[k]);
      if (landed.some((t) => t < 0)) {
        tie.untiedBecause = UNTIED.NOT_FOUND;
        return tie;
      }
      if (landed.some((t, i) => i > 0 && t !== landed[i - 1] + 1)) {
        tie.untiedBecause = UNTIED.NOT_TOGETHER;
        return tie;
      }
      tie.tied = true;
      tie.startLine = to[landed[0]].line;
      tie.endLine = to[landed[landed.length - 1]].line;
      return tie;
    });

    const tied = ties.filter((t) => t.tied).length;
    logDebug("mapped", { hosts: ties.length, tied });
    return { ties, tally: { hosts: ties.length, tied, untied: ties.length - tied } };
  }

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  window.MathPixLineTies = Object.freeze({
    MARKER_PREFIX,
    MARKER_SUFFIX,
    SAME_CONTENT_AT,
    HOST_KINDS,
    UNMARKED,
    OUTCOMES,
    REPAIRS,
    UNTIED,
    markerText,
    mathsLines,
    likeness,
    placeLineMarkers,
    readLineMarkers,
    stripLineMarkers,
    mapLineTies,
  });

  logInfo("MathPixLineTies ready");
})();
