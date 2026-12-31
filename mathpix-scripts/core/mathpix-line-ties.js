/**
 * @fileoverview MathPix line ties: part markers that tie a MathPix line to the text an AI correction returns
 * @module MathPixLineTies
 * @version 1.2.0 (LT-1: pure functions. LT-2b: the reader sets an AI note aside, and mapLineTies carries ties onto
 *   the final text. Called only by the AI correction, and only with "Show on page" on.
 *   LT-2c-1: the stored form of ties as pure rules: markOfText, toStored, cleanStored, resolveStored. Called by nothing.
 *   LT-13a: retieStored and pickStored keep a link through an edit (called by the line-tie store).
 *   LT-9: one description of a marker for reader, strip and map, however the AI writes it.
 *   LT-10: a marker needs no space before it; repair 2 checks the words, on the marker's line or across the block.
 *   LT-28: an AI note on its own line between a block and its marker no longer hides the block)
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

  // LT-9: ONE description of a part marker, used by the reader, the strip and mapLineTies, so the three cannot
  // disagree. The AI may write it with any capitals, without the colon, with any spacing on its line, or with the
  // angle brackets as entities. Spacing never crosses a line.
  const SPACE = "[^\\S\\r\\n]*";
  const PART_SOURCE = `(?:<!--|&lt;!--)${SPACE}part${SPACE}:?${SPACE}(\\d+)${SPACE}(?:-->|--&gt;)`;
  const partGlobal = () => new RegExp(PART_SOURCE, "gi");
  const partAny = new RegExp(PART_SOURCE, "i");
  /** One marker, or several standing together. */
  const CLUSTER = `${PART_SOURCE}(?:${SPACE}${PART_SOURCE})*`;
  /** A marker (or several) inside a whole run of backticks: unwrapParts takes the backticks off. */
  const WRAPPED_PART = new RegExp(`(?<!\`)(\`+)${SPACE}(${CLUSTER})${SPACE}\\1(?!\`)`, "gi");
  /** Markers with their one leading space if there is one, or at the very start of a line with their one trailing space. */
  const PART_WITH_SPACE = new RegExp(`^${CLUSTER} ?| ?${CLUSTER}`, "gi");
  /** A code fence's opening and closing lines. */
  const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})[^`]*$/;
  const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

  /** The appended page-marker form at the end of a line (MathPixPageMarkers MARKER_RE, minus the own-line case). */
  const PAGE_AT_END = / <!-- page: \d+ -->$/;
  /** A line that is only a page marker: own-line, or the comment-only form (a space then the marker). */
  const PAGE_ONLY_LINE = /^\s*<!-- page: \d+ -->$/;
  const PAGE_GLOBAL = /<!-- page: \d+ -->/g;

  /** A picture line: the marker would sit on an image, never on words. */
  const PICTURE = /!\[[^\]]*\]\([^)]*\)|\\includegraphics|blob:/i;

  /**
   * Environments that hold text, not maths. A comment at the end of a line inside one of these is safe.
   * LT-30: a figure is one of them, so a figure and the equation under it are not one block.
   */
  const TEXT_ENVIRONMENTS =
    "itemize|enumerate|description|center|quote|flushleft|flushright|document|figure\\*?";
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

  /**
   * One line with any backticks round its part markers taken off (the markers stay). A run that CLOSES an earlier
   * code span is left alone: the opening run follows a space, starts the line, or has an even number of runs before it.
   */
  const unwrapParts = (line) =>
    line.replace(WRAPPED_PART, (...args) => {
      const [whole, , markers] = args;
      const before = args[args.length - 1].slice(0, args[args.length - 2]);
      const opens = /(^|\s)$/.test(before) || (before.match(/`+/g) || []).length % 2 === 0;
      return opens ? markers : whole;
    });

  /** One line with every part marker taken out (each with its one space, and its backticks). */
  const removeParts = (line) => unwrapParts(line).replace(PART_WITH_SPACE, "");

  /** removeParts, with trailing space trimmed. */
  const withoutParts = (line) => removeParts(line).trimEnd();

  /** LT-10: a text's letters and digits, lower case, with part markers, page markers and AI notes set aside. */
  const lettersAndDigits = (text) =>
    pageMarkers().alnumOnly(
      String(text).split("\n").map((l) => withoutNote(withoutParts(l)).replace(PAGE_GLOBAL, "")).join("\n"),
    );

  /** LT-10: true when the host's letters and digits stand whole on one line. A host with none stands nowhere. */
  const standsWholeOn = (hostText, line) => {
    const wanted = lettersAndDigits(hostText);
    return wanted !== "" && lettersAndDigits(line).includes(wanted);
  };

  /** True when a line holds part markers and nothing else. */
  const isPartsOnlyLine = (line) => partAny.test(line) && removeParts(line).trim() === "";

  /**
   * LT-9: the code fences that hold part markers and nothing else (blank lines allowed), as [open, close] line
   * indices (0-based). A fence with anything else in it is left alone.
   */
  function markerOnlyFences(lines) {
    const found = [];
    for (let i = 0; i < lines.length; i++) {
      const open = FENCE_OPEN.exec(lines[i]);
      if (!open) continue;
      const run = open[1];
      let j = i + 1;
      while (j < lines.length) {
        const close = FENCE_CLOSE.exec(lines[j]);
        if (close && close[1][0] === run[0] && close[1].length >= run.length) break;
        j++;
      }
      // An unclosed fence runs to the end of the text, so nothing after it opens another.
      if (j >= lines.length) break;
      const inner = lines.slice(i + 1, j);
      if (inner.some(isPartsOnlyLine) && inner.every((l) => l.trim() === "" || isPartsOnlyLine(l))) found.push([i, j]);
      i = j;
    }
    return found;
  }

  /**
   * LT-9: each line (without its CR) as the strip leaves it, or null when the strip takes the whole line: a line
   * of markers only, and every line of a fence that held only markers. The strip and mapLineTies both use this.
   */
  function stripEachLine(lines) {
    const inFence = new Set();
    markerOnlyFences(lines).forEach(([a, b]) => {
      for (let i = a; i <= b; i++) inFence.add(i);
    });
    return lines.map((line, i) => (inFence.has(i) || isPartsOnlyLine(line) ? null : removeParts(line)));
  }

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

  /**
   * LT-2d: true when a line holds nothing once part markers, page markers AND an AI note are set aside. A block
   * marker belongs alone on its line, and the AI may put a note after it. Real text after the marker still counts.
   */
  const holdsNoContentApartFromNote = (line) =>
    withoutNote(withoutParts(line)).replace(PAGE_GLOBAL, "").trim() === "";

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
   * - a marker INSIDE maths is tied to the maths block it is in (it belongs just after that block), ONLY when the
   *   host's letters and digits stand whole on the marker's own line, or the host and the block are alike at
   *   SAME_CONTENT_AT or above (LT-10). Otherwise the row stays untied and says why.
   *
   * `tied` and `tie` ({ startLine, endLine }, 1-based reply lines) say what the marker's content lines are tied to.
   *
   * @param {Array<{marker:number, kind:string, originalLine:number, text:string, lineIds:string[]}>} hosts
   * @param {string} replyMMD
   * @returns {{ rows: Array<object>, extra: number[], orderKept: boolean, tally: Object<string, number> }}
   */
  function readLineMarkers(hosts, replyMMD) {
    const pm = pageMarkers();
    // LT-9: markers are read as the strip sees them: backticks off them, and the two fence lines round a
    // marker-only fence read as blank. No line is added or removed, so line numbers are the reply's own.
    const replyLines = pm.toLf(replyMMD).split("\n").map(unwrapParts);
    markerOnlyFences(replyLines).forEach(([a, b]) => {
      replyLines[a] = "";
      replyLines[b] = "";
    });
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
      // LT-28: a line that holds only an AI note is passed too: the AI often puts the note between a block and its marker.
      while (end >= 1 && holdsNoContentApartFromNote(replyLines[end - 1])) end--;
      if (end < 1) return null;
      let start = end;
      while (replyMaths[end - 1] && start > 1 && replyMaths[start - 2]) start--;
      // LT-2d: each line's AI note is set aside, as a line host's is, so a note inside the block is not counted into the likeness.
      return { start, end, text: stripped.slice(start - 1, end).map(withoutNote).join("\n") };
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
      // LT-2d: a block marker may be followed by an AI note; a line marker's test is unchanged.
      row.atEnd = isBlock ? holdsNoContentApartFromNote(replyLines[hit.line - 1]) : hit.atEnd && !alone;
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

      // Repair 2: inside maths, the marker belongs just after its block, so it is tied to that block, ONLY when the
      // host stands whole on the marker's own line, or is alike with the block at repair 1's bar (LT-10). A short
      // line inside a long block scores low however right it is, which is what the first test is for.
      if (insideMaths(hit)) {
        const run = mathsRun(hit.line);
        const words = stripped.slice(run.start - 1, run.end).map(withoutNote).join("\n");
        const near = Number(likeness(h.text, words).toFixed(3));
        if (standsWholeOn(h.text, replyLines[hit.line - 1]) || near >= SAME_CONTENT_AT) {
          row.repairedBy = REPAIRS.INSIDE_MATHS;
          row.tied = true;
          row.tie = { startLine: run.start, endLine: run.end };
        } else {
          row.untiedBecause = `inside maths: the host's words do not stand on the marker's line, and the block is not alike (likeness ${near})`;
        }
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
   * Take every part marker out, however it is written (any capitals, no colon, any spacing, entity brackets, in
   * backticks, several together): a line holding only markers goes whole, as does a code fence holding only
   * markers; any other marker goes with its one leading space (one at the very start of a line goes with its one
   * trailing space). Page markers are left alone. A text with no part markers comes back byte-identical, CR kept.
   *
   * @param {string} text
   * @returns {string}
   */
  function stripLineMarkers(text) {
    if (typeof text !== "string") return "";
    if (!holdsLineMarker(text)) return text;
    const split = text.split("\n").map(splitCR);
    const stripped = stripEachLine(split.map(([bare]) => bare));
    return stripped
      .map((line, i) => (line === null ? null : line + split[i][1]))
      .filter((line) => line !== null)
      .join("\n");
  }

  /**
   * LT-9: true when the text holds anything the strip would take for a part marker. The correction asks this of the
   * person's own text: if it does, the request goes unmarked and nothing is stripped.
   *
   * @param {string} text
   * @returns {boolean}
   */
  function holdsLineMarker(text) {
    return partAny.test(String(text ?? ""));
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
    stripEachLine(pm.toLf(String(markedReply ?? "")).split("\n")).forEach((line) => {
      if (line === null) {
        strippedNo.push(null);
        return;
      }
      strippedLines.push(line);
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
  // LT-2c-1: STORED TIES AS PURE RULES
  // ============================================================================

  /** The stored form's format number. A reader accepts this and any higher one (known fields only). */
  const STORED_FORMAT = 1;

  /** Words that must be in a tie's lines before the tie may FOLLOW them to a new place (below this it holds only where it was). */
  const MIN_MOVE_CHARS = 12;

  /** Why a stored tie reads untied. The first is also what a tie that cannot be stored safely is given. */
  const STORED_UNTIED = Object.freeze({
    CHANGED: "the text has changed since these lines were tied",
    COUNT: "the words of these lines now appear a different number of times",
    SHORT: "too few words to follow to a new place",
    REPEATED: "these words stand more than once, so they cannot be followed alone",
  });

  /** How a resolved tie came to be where it is. */
  const RESOLVED_HOW = Object.freeze({
    KEPT: "kept",
    SAME_TEXT: "same-text",
    IN_PLACE: "in-place",
    MOVED: "moved",
    ANCHORED: "anchored",
    UNTIED: "untied",
  });

  /** Read limits for a stored file (§ 2.5 of the LT-2c design). */
  const STORED_LIMITS = Object.freeze({
    MAX_TIES: 5000,
    MAX_LINE_IDS: 50,
    MAX_LINE_ID_CHARS: 64,
    MAX_REASON_CHARS: 500,
    MAX_TIE_LINES: 100000,
    MAX_TIE_CHARS: 10000000,
    MAX_OCCURS: 1000000,
  });

  const HEX8 = /^[0-9a-f]{8}$/;
  /** A web or blob address: a restore renews these, so a line is compared with each one read as URL. */
  const ADDRESS_GLOBAL = /(?:https?:\/\/|blob:)[^\s)"'\]]+/g;
  const FNV_OFFSET = 0x811c9dc5;
  const FNV_PRIME = 0x01000193;

  const isWhole = (n) => Number.isInteger(n);
  const isLineNumber = (n) => Number.isInteger(n) && n >= 1;

  /** FNV-1a, 32 bit, as eight hex digits (the notes store's textMarkOf). */
  function fnvHex(text) {
    let hash = FNV_OFFSET;
    const s = String(text);
    for (let i = 0; i < s.length; i++) {
      hash ^= s.charCodeAt(i);
      hash = Math.imul(hash, FNV_PRIME) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
  }

  /** One line as it is compared: AI note and trailing space off, every web and blob address as URL. */
  function normLine(raw) {
    const line = withoutNote(String(raw).replace(/\r$/, ""));
    return line.replace(ADDRESS_GLOBAL, "URL").trim();
  }

  const splitLines = (text) => String(text ?? "").replace(/\r\n/g, "\n").split("\n");

  /** The lines that hold words, each with its 1-based line number and normal form. */
  const nonBlankLines = (lines) =>
    lines.map((l, i) => ({ line: i + 1, key: normLine(l) })).filter((x) => x.key !== "");

  /** Every run of `k` consecutive keys whose joined hash is `seq`, as start indices into the key list. */
  function windowsOf(keyList, k, seq) {
    const found = [];
    for (let s = 0; s + k <= keyList.length; s++) {
      if (fnvHex(keyList.slice(s, s + k).join("\n")) === seq) found.push(s);
    }
    return found;
  }

  /**
   * LT-2c-1: the mark of a whole text: one hash of every line's normal form, BLANK LINES INCLUDED, so the mark moves when
   * any line changes place. AI notes, web and blob addresses and line-ending style do not move it.
   * @param {string} text
   * @returns {string} eight hex digits
   */
  function markOfText(text) {
    return fnvHex(splitLines(text).map(normLine).join("\n"));
  }

  /**
   * LT-2c-1: the stored form of a set of ties made against `text`. Holds no marker text and none of the document's words
   * (a hash is eight hex digits). A tied tie whose lines hold no words, or whose first line is blank, is stored untied
   * (reason CHANGED): it could not be told from another place's lines.
   * @param {Array<object>} ties - the ties as LT-2b makes them
   * @param {string} text - the text the ties were made against
   * @param {{ savedAt?: string, appliedAt?: string, sent?: *, tally?: object }} [options] - carried as given
   * @returns {{ format:number, savedAt:*, appliedAt:*, textMark:string, lineCount:number, sent:*, tally:*, ties:Array<object> }}
   */
  function toStored(ties, text, options = {}) {
    const opts = options || {};
    const lines = splitLines(text);
    const all = nonBlankLines(lines);
    const allKeys = all.map((x) => x.key);

    const stored = (Array.isArray(ties) ? ties : []).map((t) => {
      const base = {
        marker: t.marker,
        kind: t.kind,
        lineIds: (t.lineIds || []).slice(),
        tied: false,
        untiedBecause: t.untiedBecause || null,
        startLine: null,
        endLine: null,
        seq: "",
        k: 0,
        chars: 0,
        occurs: 0,
        rank: 0,
      };
      if (!t.tied) return base;
      const cannot = { ...base, untiedBecause: STORED_UNTIED.CHANGED };
      if (!isLineNumber(t.startLine) || !isLineNumber(t.endLine) || t.endLine < t.startLine) return cannot;

      const keys = nonBlankLines(lines.slice(t.startLine - 1, t.endLine)).map((x) => x.key);
      if (keys.length === 0) return cannot;
      const seq = fnvHex(keys.join("\n"));
      // How many times these words stand in the text the ties were made against, and which one is this tie's. A tie never
      // follows its words unless the count is still the same, or a line that was never a host could be taken for it.
      const places = windowsOf(allKeys, keys.length, seq);
      const rank = places.findIndex((s) => all[s].line === t.startLine);
      if (rank < 0) return cannot;
      return {
        ...base,
        tied: true,
        untiedBecause: null,
        startLine: t.startLine,
        endLine: t.endLine,
        seq,
        k: keys.length,
        chars: keys.reduce((n, key) => n + key.length, 0),
        occurs: places.length,
        rank,
      };
    });

    return {
      format: STORED_FORMAT,
      savedAt: opts.savedAt ?? null,
      appliedAt: opts.appliedAt ?? null,
      textMark: markOfText(text),
      lineCount: lines.length,
      sent: opts.sent ?? null,
      tally: opts.tally ?? null,
      ties: stored,
    };
  }

  /** One stored tie read safely: the clean tie, or null when it must be dropped. */
  function cleanTie(raw, lineCount, seen) {
    if (!raw || typeof raw !== "object") return null;
    if (!isLineNumber(raw.marker) || seen.has(raw.marker)) return null;
    if (raw.kind !== HOST_KINDS.LINE && raw.kind !== HOST_KINDS.BLOCK) return null;
    const ids = raw.lineIds === undefined ? [] : raw.lineIds;
    if (!Array.isArray(ids) || ids.length > STORED_LIMITS.MAX_LINE_IDS) return null;
    if (!ids.every((id) => typeof id === "string" && id.length <= STORED_LIMITS.MAX_LINE_ID_CHARS)) return null;
    const reason =
      typeof raw.untiedBecause === "string" && raw.untiedBecause.length <= STORED_LIMITS.MAX_REASON_CHARS
        ? raw.untiedBecause
        : null;
    const base = {
      marker: raw.marker,
      kind: raw.kind,
      lineIds: ids.slice(),
      tied: false,
      untiedBecause: reason,
      startLine: null,
      endLine: null,
      seq: "",
      k: 0,
      chars: 0,
      occurs: 0,
      rank: 0,
    };
    if (raw.tied !== true) return base;

    if (!isLineNumber(raw.startLine) || !isLineNumber(raw.endLine) || raw.endLine < raw.startLine) return null;
    if (raw.endLine > lineCount) return null;
    if (typeof raw.seq !== "string" || !HEX8.test(raw.seq)) return null;
    // k 0 and a rank at or past occurs are what a blank first line gives by default: they would take another place's number.
    if (!isWhole(raw.k) || raw.k < 1 || raw.k > STORED_LIMITS.MAX_TIE_LINES || raw.k > raw.endLine - raw.startLine + 1) return null;
    if (!isWhole(raw.chars) || raw.chars < 1 || raw.chars > STORED_LIMITS.MAX_TIE_CHARS) return null;
    if (!isWhole(raw.occurs) || raw.occurs < 1 || raw.occurs > STORED_LIMITS.MAX_OCCURS) return null;
    if (!isWhole(raw.rank) || raw.rank < 0 || raw.rank >= raw.occurs) return null;
    return {
      ...base,
      tied: true,
      untiedBecause: null,
      startLine: raw.startLine,
      endLine: raw.endLine,
      seq: raw.seq,
      k: raw.k,
      chars: raw.chars,
      occurs: raw.occurs,
      rank: raw.rank,
    };
  }

  /**
   * LT-2c-1: read a stored file safely. Never throws. Accepts format 1 and reads a higher format's known fields only.
   * A file that is not JSON, has no ties list, or has a bad header holds nothing (ok false). A bad tie is dropped on its
   * own: a bad line number, a seq that is not eight hex digits, a count out of bounds, too many or too long line ids, a bad
   * kind, or a repeated marker. The list is cut at 5,000; the ties cut count as dropped.
   * @param {string|object} raw - the file's text, or its parsed value
   * @returns {{ ok:boolean, stored:(object|null), dropped:number, reason:(string|null) }}
   */
  function cleanStored(raw) {
    const refuse = (reason) => ({ ok: false, stored: null, dropped: 0, reason });
    try {
      let value = raw;
      if (typeof raw === "string") {
        try {
          value = JSON.parse(raw);
        } catch (parseError) {
          return refuse("not JSON");
        }
      }
      if (!value || typeof value !== "object" || Array.isArray(value)) return refuse("not a stored-ties object");
      if (!isWhole(value.format) || value.format < STORED_FORMAT) return refuse("unknown format");
      if (!Array.isArray(value.ties)) return refuse("no ties list");
      if (typeof value.textMark !== "string" || !HEX8.test(value.textMark)) return refuse("bad text mark");
      if (!isWhole(value.lineCount) || value.lineCount < 0) return refuse("bad line count");

      const seen = new Set();
      const ties = [];
      let dropped = Math.max(0, value.ties.length - STORED_LIMITS.MAX_TIES);
      value.ties.slice(0, STORED_LIMITS.MAX_TIES).forEach((rawTie) => {
        const tie = cleanTie(rawTie, value.lineCount, seen);
        if (!tie) {
          dropped++;
          return;
        }
        seen.add(tie.marker);
        ties.push(tie);
      });

      const tally = value.tally;
      const tallyOk =
        tally && typeof tally === "object" && ["hosts", "tied", "untied"].every((k) => isWhole(tally[k]) && tally[k] >= 0);
      const stored = {
        format: value.format,
        savedAt: typeof value.savedAt === "string" ? value.savedAt : null,
        appliedAt: typeof value.appliedAt === "string" ? value.appliedAt : null,
        textMark: value.textMark,
        lineCount: value.lineCount,
        sent: typeof value.sent === "boolean" || Number.isFinite(value.sent) ? value.sent : null,
        tally: tallyOk ? { hosts: tally.hosts, tied: tally.tied, untied: tally.untied } : null,
        ties,
      };
      return { ok: true, stored, dropped, reason: null };
    } catch (error) {
      logWarn("Stored line ties could not be read", error);
      return refuse("could not be read");
    }
  }

  /**
   * LT-2c-1: where each stored tie is NOW, a pure function of the stored ties and the current text. One entry per stored tie:
   * { tied, startLine, endLine, how, why }. A tie fails towards untied, never towards a wrong line: it is given a place only
   * when that place holds exactly its words, the words stand as many times as when the ties were made, and (for a short or
   * repeated tie that has to move) the nearest tied neighbour on each side moved by the same number of lines.
   * The neighbour anchor reads ties in order of their stored first line, never in list order.
   * @param {{ textMark:string, ties:Array<object> }} stored - the result of cleanStored
   * @param {string} currentText
   * @returns {Array<{ tied:boolean, startLine:(number|null), endLine:(number|null), how:string, why:(string|null) }>}
   */
  function resolveStored(stored, currentText) {
    if (!stored || !Array.isArray(stored.ties)) return [];
    const ties = stored.ties;
    const out = ties.map(() => null);
    const untied = (i, why) => {
      out[i] = { tied: false, startLine: null, endLine: null, how: RESOLVED_HOW.UNTIED, why };
    };

    if (markOfText(currentText) === stored.textMark) {
      ties.forEach((t, i) => {
        out[i] = t.tied
          ? { tied: true, startLine: t.startLine, endLine: t.endLine, how: RESOLVED_HOW.SAME_TEXT, why: null }
          : { tied: false, startLine: null, endLine: null, how: RESOLVED_HOW.KEPT, why: t.untiedBecause };
      });
      return out;
    }

    const cur = nonBlankLines(splitLines(currentText));
    const curKeys = cur.map((x) => x.key);
    const groups = new Map();
    const candidates = new Map(); // ties left untied only because they are repeated or short: i -> the places their words match
    ties.forEach((t, i) => {
      if (!t.tied || !(t.k > 0)) {
        out[i] = { tied: false, startLine: null, endLine: null, how: RESOLVED_HOW.KEPT, why: t.untiedBecause || STORED_UNTIED.CHANGED };
        return;
      }
      const sig = `${t.k}:${t.seq}`;
      if (!groups.has(sig)) groups.set(sig, []);
      groups.get(sig).push(i);
    });

    for (const [sig, members] of groups) {
      const [kText, seq] = sig.split(":");
      const k = Number(kText);
      const matches = windowsOf(curKeys, k, seq);
      members.forEach((i) => {
        const t = ties[i];
        if (matches.length === 0) return untied(i, STORED_UNTIED.CHANGED);
        // The words must stand exactly as many times as when the ties were made; then this tie takes the same-numbered one.
        if (matches.length !== t.occurs) {
          candidates.set(i, { matches, k });
          return untied(i, STORED_UNTIED.COUNT);
        }
        const s = matches[t.rank];
        if (s === undefined) return untied(i, STORED_UNTIED.CHANGED);
        const startLine = cur[s].line;
        const endLine = cur[s + k - 1].line;
        const sameSpot = startLine === t.startLine && endLine === t.endLine;
        if (!sameSpot && t.chars < MIN_MOVE_CHARS) {
          candidates.set(i, { matches: [s], k });
          return untied(i, STORED_UNTIED.SHORT);
        }
        if (!sameSpot && t.occurs > 1) {
          candidates.set(i, { matches: [s], k });
          return untied(i, STORED_UNTIED.REPEATED);
        }
        out[i] = { tied: true, startLine, endLine, how: sameSpot ? RESOLVED_HOW.IN_PLACE : RESOLVED_HOW.MOVED, why: null };
      });
    }

    // The neighbour anchor: a tie that is repeated or short may follow its words to a new place ONLY when the nearest tied
    // neighbour on each side moved by the same number of lines and the words sit exactly that far from where they were.
    // Neighbours and the order the candidates are read in both go by the stored first line, so the list's own order cannot
    // change an answer.
    const byLine = ties
      .map((t, i) => i)
      .filter((i) => isLineNumber(ties[i].startLine))
      .sort((a, b) => ties[a].startLine - ties[b].startLine || ties[a].marker - ties[b].marker || a - b);
    const position = new Map(byLine.map((i, p) => [i, p]));
    const delta = (j) => (out[j] && out[j].tied ? out[j].startLine - ties[j].startLine : null);
    const around = (i, step) => {
      for (let p = position.get(i) + step; p >= 0 && p < byLine.length; p += step) {
        const d = delta(byLine[p]);
        if (d !== null) return d;
      }
      return null;
    };
    const order = [...candidates.keys()].filter((i) => position.has(i)).sort((a, b) => position.get(a) - position.get(b));
    for (const i of order) {
      const c = candidates.get(i);
      const before = around(i, -1);
      const after = around(i, 1);
      if (before === null || after === null || before !== after) continue;
      const want = ties[i].startLine + before;
      const hit = c.matches.find((m) => cur[m].line === want);
      if (hit === undefined) continue;
      out[i] = {
        tied: true,
        startLine: cur[hit].line,
        endLine: cur[hit + c.k - 1].line,
        how: before === 0 ? RESOLVED_HOW.IN_PLACE : RESOLVED_HOW.ANCHORED,
        why: null,
      };
    }
    return out;
  }

  // ============================================================================
  // LT-13a: KEEPING A LINK THROUGH AN EDIT
  // ============================================================================

  /**
   * LT-13a: the stored list for a text whose lines startLine to endLine were replaced by `lineCount` new lines. Each tie is
   * placed where it is in `oldText` and carried to `newText`: before the edit it keeps its lines, after it moves with them,
   * and a tie that holds the whole edit takes the new lines (this is knowledge: the person typed them while looking at its
   * handwriting). A tie the edit covers only in part, or that sits strictly inside a wider edit, is stored untied. A tie
   * already untied in `oldText` stays untied here; the list from before the edit still knows it.
   * @param {{ ties: Array<object> }} stored - a cleanStored or toStored result
   * @param {string} oldText
   * @param {string} newText
   * @param {{ startLine:number, endLine:number, lineCount:number }} edit - 1-based lines of oldText, and how many replace them
   * @param {{ savedAt?: string }} [options]
   * @returns {object|null} a new stored list, or null when the input cannot be used
   */
  function retieStored(stored, oldText, newText, edit, options = {}) {
    if (!stored || !Array.isArray(stored.ties) || !edit) return null;
    const { startLine, endLine, lineCount } = edit;
    if (!isLineNumber(startLine) || !isLineNumber(endLine) || endLine < startLine || !isLineNumber(lineCount)) return null;

    const before = resolveStored(stored, oldText);
    const newLines = splitLines(newText);
    const delta = lineCount - (endLine - startLine + 1);
    const isBlank = (n) => normLine(newLines[n - 1] ?? "") === "";

    const ties = stored.ties.map((tie, i) => {
      const untied = (why) => ({ marker: tie.marker, kind: tie.kind, lineIds: tie.lineIds, tied: false, untiedBecause: why });
      const at = before[i];
      if (!at.tied) return untied(at.why);

      let first = at.startLine;
      let last = at.endLine;
      if (first > endLine) {
        first += delta;
        last += delta;
      } else if (last >= startLine) {
        if (first > startLine || last < endLine) return untied(STORED_UNTIED.CHANGED);
        last += delta;
        // The new lines may begin or end blank; a tie cannot.
        while (first <= last && isBlank(first)) first++;
        while (last >= first && isBlank(last)) last--;
        if (first > last) return untied(STORED_UNTIED.CHANGED);
      }
      return { marker: tie.marker, kind: tie.kind, lineIds: tie.lineIds, tied: true, startLine: first, endLine: last };
    });

    return toStored(ties, newText, {
      savedAt: options.savedAt ?? stored.savedAt,
      appliedAt: stored.appliedAt,
      sent: stored.sent,
      tally: stored.tally,
    });
  }

  /**
   * LT-13a: which of several stored lists (oldest first) speaks for `currentText`. A list made against exactly this text
   * wins (the preferred one first, then the newest). With none, as after typing elsewhere, the preferred list stays unless
   * another ties strictly more.
   * @param {Array<object>} lists
   * @param {string} currentText
   * @param {number} preferred - index of the list in use
   * @returns {number} index into lists
   */
  function pickStored(lists, currentText, preferred) {
    if (!Array.isArray(lists) || lists.length < 2) return 0;
    const mark = markOfText(currentText);
    const matches = (i) => !!lists[i] && lists[i].textMark === mark;
    if (matches(preferred)) return preferred;
    for (let i = lists.length - 1; i >= 0; i--) if (matches(i)) return i;

    const tiedIn = (i) => resolveStored(lists[i], currentText).filter((r) => r.tied).length;
    let best = preferred;
    let most = tiedIn(preferred);
    if (most === lists[preferred].ties.filter((t) => t.tied).length) return best;
    for (let i = lists.length - 1; i >= 0; i--) {
      if (i === preferred) continue;
      const count = tiedIn(i);
      if (count > most) {
        most = count;
        best = i;
      }
    }
    return best;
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
    STORED_FORMAT,
    MIN_MOVE_CHARS,
    STORED_UNTIED,
    markOfText,
    toStored,
    cleanStored,
    resolveStored,
    retieStored,
    pickStored,
    markerText,
    mathsLines,
    likeness,
    placeLineMarkers,
    readLineMarkers,
    stripLineMarkers,
    holdsLineMarker,
    mapLineTies,
  });

  logInfo("MathPixLineTies ready");
})();
