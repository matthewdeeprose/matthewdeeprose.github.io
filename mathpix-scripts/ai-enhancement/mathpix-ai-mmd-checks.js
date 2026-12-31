/**
 * @fileoverview MMD free structure checks — eight mechanical checks on MathPix Markdown.
 * @module MathPixMMDChecks
 * @version 1.0.0
 * @since MathPix AI lane, parcel M-2
 *
 * Pure string parsing: no DOM, no network, no API calls. It returns findings for
 * a person to review and never fixes anything. It is loaded by a <script> tag in
 * tools.html (since 84c2bbc) and called by the enhancer's computeMMDCheckFindings
 * (parcel M-2b), which shows the findings in the "things to check" panel.
 *
 * Definitions (each is deliberately narrow):
 *
 * 1. EMPTY_BRACE — an \overbrace or \underbrace that is a sign a symbol was dropped.
 *    Rule "empty-body": the body group is empty or whitespace only.
 *    Rule "no-label": the brace has a body but is not followed by a ^ or _ label.
 *    (MathPix wrote the review's fault as \overbrace{\substack{charge density}}:
 *    the label text sits in the body and nothing is under the brace.)
 *
 * 2. MATHS_HEADING — a heading that is an equation, not a title. Headings are a
 *    "#" line or \section, \subsection, \subsubsection (starred or not).
 *    Rule "maths-only": once maths spans are removed no letter or digit is left.
 *    Rule "starts-with-equation": the heading starts with a maths span that
 *    contains "=" (the review's heading also carries a prose note after the maths).
 *
 * 3. INTEGRAL_LIMITS — one document uses the same single-LETTER lower limit with
 *    two or more different single-letter upper limits (\int_{i}^{f} and
 *    \int_{i}^{t}). Digit lower limits are ignored. The occurrences that differ from
 *    the most common upper limit are reported (a tie reports the later ones).
 *
 * 4. STRAY_QUOTE — a line starting ">" outside code and outside display maths that
 *    is a run of one line. A run of two or more ">" lines reads as a quotation.
 *
 * 5. UNBALANCED — per paragraph (split on blank lines), outside code: unescaped "{"
 *    against "}", and the parity of unescaped single "$" and of "$$". \{ \} \$ are
 *    skipped, and \( \) \[ \] are skipped as escapes.
 *
 * 6. COLLAPSED_COFACTOR — inside one display block, an inverse (^{-1}, then "=") or
 *    an adjugate whose FIRST matrix after the "=" is 3x3 or larger, has no
 *    determinant of any spelling in it, and is either transposed (inverse) or is
 *    the adjugate itself. Rule "plain-matrix" is the transposed inverse; rule
 *    "plain-adjugate" is an adjugate written as plain entries. One finding per
 *    matrix, on its opening line. A matrix after one that holds determinants, a
 *    2x2 inverse and a matrix wrapped in bars never fire. It never changes text:
 *    the page's working is reproduced as shown.
 *
 * 7. PICTURE_BEFORE_NUMBER — a picture straight after a page break, heading or
 *    title and straight before a question number, so it is read with the
 *    question before (AC-2).
 *
 * 8. NOTE_AS_FACTOR — words set under a term (\underset{\text...}) straight
 *    after a fraction, read as a factor (AC-2).
 */
(function () {
  "use strict";

  // ==========================================================================
  // LOGGING CONFIGURATION
  // ==========================================================================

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
      console.error(`[MMDChecks] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[MMDChecks] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[MMDChecks] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[MMDChecks] ${message}`, ...args);
  }

  // ==========================================================================
  // CONSTANTS
  // ==========================================================================

  const CHECKS = Object.freeze({
    EMPTY_BRACE: "1-empty-brace",
    MATHS_HEADING: "2-maths-heading",
    INTEGRAL_LIMITS: "3-integral-limits",
    STRAY_QUOTE: "4-stray-quote",
    UNBALANCED: "5-unbalanced",
    COLLAPSED_COFACTOR: "6-collapsed-cofactor",
    PICTURE_BEFORE_NUMBER: "7-picture-before-number",
    NOTE_AS_FACTOR: "8-note-as-factor",
  });

  const EXCERPT_LENGTH = 120;

  // Check 6. A cofactor matrix needs at least this many rows and columns before
  // the 2x2 determinants are worth keeping (a 2x2 inverse has no such working).
  const COFACTOR_MIN_SIZE = 3;

  const COFACTOR_MESSAGE =
    "Cofactor working may be missing: the inverse goes straight to a matrix of values. If the page shows each 2×2 determinant, keep them.";

  const COFACTOR_RULES = Object.freeze({
    PLAIN_MATRIX: "plain-matrix",
    PLAIN_ADJUGATE: "plain-adjugate",
  });

  // Transpose marks accepted after a matrix, each with or without braces:
  // ^T, ^{T}, ^\top, ^{\top}, ^{\mathrm{T}}, ^\intercal, ^{\intercal}.
  const TRANSPOSE_SPELLINGS = Object.freeze([
    "T",
    "\\\\top",
    "\\\\mathrm\\{T\\}",
    "\\\\intercal",
  ]);

  const TRANSPOSE_AFTER_MATRIX = new RegExp(
    `^\\s*\\^\\s*(?:\\{\\s*(?:${TRANSPOSE_SPELLINGS.join("|")})\\s*\\}|(?:${TRANSPOSE_SPELLINGS.join("|")})(?![A-Za-z]))`,
  );

  // Matrix environments whose entries are values. vmatrix and Vmatrix are
  // determinants and are handled separately.
  const MATRIX_ENV = "array|pmatrix|bmatrix|Bmatrix|matrix|vmatrix|Vmatrix";
  const DETERMINANT_ENV = /^(?:vmatrix|Vmatrix)$/;

  // Anything in a matrix that shows a determinant at work.
  const DETERMINANT_MARK =
    /\||\\vert|\\lvert|\\det(?![A-Za-z])|\\(?:operatorname|mathrm|text)\s*\{\s*det\s*\}|vmatrix|Vmatrix/;

  // An inverse (^{-1}) and an adjugate, as the page may spell them.
  const INVERSE_MARK = /\^\s*\{?\s*-\s*1\s*\}?/g;
  const ADJUGATE_MARK =
    /\\(?:operatorname|mathrm|text)\s*\{\s*adj(?:ugate)?\s*\}|\\adj(?![A-Za-z])/gi;

  // ==========================================================================
  // HELPERS
  // ==========================================================================

  /** Replace every character except newlines with a space, keeping offsets. */
  function blank(segment) {
    return segment.replace(/[^\n]/g, " ");
  }

  /** Blank fenced and inline code so line numbers and offsets stay valid. */
  function stripCode(text) {
    return text
      .replace(/```[\s\S]*?```/g, blank)
      .replace(/`[^`\n]*`/g, blank);
  }

  /** 1-based line number of a character offset. */
  function lineAt(text, offset) {
    let line = 1;
    for (let i = 0; i < offset && i < text.length; i++) {
      if (text.charCodeAt(i) === 10) line++;
    }
    return line;
  }

  /** The trimmed, shortened text of a 1-based line of the ORIGINAL text. */
  function excerptOfLine(lines, lineNumber) {
    const raw = (lines[lineNumber - 1] || "").replace(/\r$/, "").trim();
    return raw.length > EXCERPT_LENGTH ? raw.slice(0, EXCERPT_LENGTH) : raw;
  }

  /** Index of the "}" matching the "{" at openIndex, or -1. Skips escapes. */
  function matchGroup(text, openIndex) {
    let depth = 0;
    for (let i = openIndex; i < text.length; i++) {
      const c = text[i];
      if (c === "\\") {
        i++;
        continue;
      }
      if (c === "{") depth++;
      else if (c === "}") {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  /** Maths spans as { start, end, inner, display } over (code-stripped) text. */
  function findMathSpans(text) {
    // Mask \$ so a literal dollar cannot open a span.
    const masked = text.replace(/\\\$/g, "  ");
    const spans = [];
    const pattern =
      /\$\$([\s\S]*?)\$\$|\$((?:\\.|[^$\\])+)\$|\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]/g;
    let m;
    while ((m = pattern.exec(masked)) !== null) {
      const inner = m[1] ?? m[2] ?? m[3] ?? m[4] ?? "";
      spans.push({
        start: m.index,
        end: m.index + m[0].length,
        inner,
        display: m[1] !== undefined || m[4] !== undefined,
      });
    }
    return spans;
  }

  function makeFinding(check, rule, lines, line, message) {
    return { check, rule, line, text: excerptOfLine(lines, line), message };
  }

  // ==========================================================================
  // CHECK 1 — EMPTY BRACE
  // ==========================================================================

  function checkEmptyBrace(code, lines) {
    const findings = [];
    const pattern = /\\(overbrace|underbrace)(?![A-Za-z])/g;
    let m;
    while ((m = pattern.exec(code)) !== null) {
      const name = m[1];
      const line = lineAt(code, m.index);
      let i = m.index + m[0].length;
      while (i < code.length && /\s/.test(code[i])) i++;

      if (code[i] !== "{") {
        findings.push(
          makeFinding(
            CHECKS.EMPTY_BRACE,
            "empty-body",
            lines,
            line,
            `This \\${name} has nothing under or over it. Was a symbol dropped?`,
          ),
        );
        continue;
      }

      const close = matchGroup(code, i);
      if (close === -1) continue; // an unclosed group is the unbalanced check's business

      if (code.slice(i + 1, close).trim() === "") {
        findings.push(
          makeFinding(
            CHECKS.EMPTY_BRACE,
            "empty-body",
            lines,
            line,
            `This \\${name} is empty. Was a symbol dropped?`,
          ),
        );
        continue;
      }

      let j = close + 1;
      while (j < code.length && /\s/.test(code[j])) j++;
      if (code[j] !== "^" && code[j] !== "_") {
        findings.push(
          makeFinding(
            CHECKS.EMPTY_BRACE,
            "no-label",
            lines,
            line,
            `This \\${name} has no label. Is there a symbol missing, with its label standing in the brace?`,
          ),
        );
      }
    }
    return findings;
  }

  // ==========================================================================
  // CHECK 2 — MATHS-ONLY HEADING
  // ==========================================================================

  function assessHeading(headingText) {
    const spans = findMathSpans(headingText);
    if (spans.length === 0) return null;

    let remainder = "";
    let cursor = 0;
    for (const s of spans) {
      remainder += headingText.slice(cursor, s.start);
      cursor = s.end;
    }
    remainder += headingText.slice(cursor);
    if (!/[\p{L}\p{N}]/u.test(remainder)) return "maths-only";

    const first = spans[0];
    const leading = headingText.slice(0, first.start).trim();
    if (leading === "" && first.inner.includes("=")) return "starts-with-equation";
    return null;
  }

  function checkMathsHeading(code, lines) {
    const findings = [];
    const spans = findMathSpans(code);
    const insideDisplay = (offset) =>
      spans.some((s) => s.display && offset >= s.start && offset < s.end);

    const report = (rule, line) =>
      findings.push(
        makeFinding(
          CHECKS.MATHS_HEADING,
          rule,
          lines,
          line,
          "This heading contains an equation. Is it a heading, or maths that ended up in one?",
        ),
      );

    const atx = /^[ \t]{0,3}#{1,6}[ \t]+(.*)$/gm;
    let m;
    while ((m = atx.exec(code)) !== null) {
      if (insideDisplay(m.index)) continue;
      const rule = assessHeading(m[1]);
      if (rule) report(rule, lineAt(code, m.index));
    }

    const section = /\\(?:sub){0,2}section\*?\s*\{/g;
    while ((m = section.exec(code)) !== null) {
      const open = m.index + m[0].length - 1;
      const close = matchGroup(code, open);
      if (close === -1) continue;
      const rule = assessHeading(code.slice(open + 1, close));
      if (rule) report(rule, lineAt(code, m.index));
    }

    return findings;
  }

  // ==========================================================================
  // CHECK 3 — INTEGRAL LIMITS
  // ==========================================================================

  function checkIntegralLimits(code, lines) {
    const limit = "(?:\\{([^{}]*)\\}|([^\\s{}\\\\]))";
    const pattern = new RegExp(`\\\\int\\s*_\\s*${limit}\\s*\\^\\s*${limit}`, "g");
    const byLower = new Map();
    let m;
    while ((m = pattern.exec(code)) !== null) {
      const lower = (m[1] ?? m[2]).trim();
      const upper = (m[3] ?? m[4]).trim();
      if (!/^[A-Za-z]$/.test(lower) || !/^[A-Za-z]$/.test(upper)) continue;
      if (!byLower.has(lower)) byLower.set(lower, []);
      byLower.get(lower).push({ upper, line: lineAt(code, m.index) });
    }

    const findings = [];
    for (const [lower, uses] of byLower) {
      const counts = new Map();
      for (const u of uses) counts.set(u.upper, (counts.get(u.upper) || 0) + 1);
      if (counts.size < 2) continue;

      let majority = null;
      for (const u of uses) {
        if (majority === null || counts.get(u.upper) > counts.get(majority)) {
          majority = u.upper;
        }
      }
      for (const u of uses) {
        if (u.upper === majority) continue;
        findings.push(
          makeFinding(
            CHECKS.INTEGRAL_LIMITS,
            "mixed-upper-limit",
            lines,
            u.line,
            `This integral runs from ${lower} to ${u.upper}, but others in this document run from ${lower} to ${majority}. Is one of the limits misread?`,
          ),
        );
      }
    }
    return findings;
  }

  // ==========================================================================
  // CHECK 4 — STRAY ">"
  // ==========================================================================

  function checkStrayQuote(code, lines) {
    const findings = [];
    const spans = findMathSpans(code);
    const codeLines = code.split("\n");

    let offset = 0;
    const startsWithQuote = [];
    for (let i = 0; i < codeLines.length; i++) {
      const lineStart = offset;
      offset += codeLines[i].length + 1;
      const isQuote =
        /^[ \t]{0,3}>/.test(codeLines[i]) &&
        !spans.some((s) => s.display && lineStart >= s.start && lineStart < s.end);
      startsWithQuote.push(isQuote);
    }

    let i = 0;
    while (i < startsWithQuote.length) {
      if (!startsWithQuote[i]) {
        i++;
        continue;
      }
      let end = i;
      while (end + 1 < startsWithQuote.length && startsWithQuote[end + 1]) end++;
      if (end === i) {
        findings.push(
          makeFinding(
            CHECKS.STRAY_QUOTE,
            "single-line",
            lines,
            i + 1,
            "This line starts with '>' so it displays as a quotation. Is it a quotation, or a note written beside the working?",
          ),
        );
      }
      i = end + 1;
    }
    return findings;
  }

  // ==========================================================================
  // CHECK 5 — UNBALANCED BRACES OR $
  // ==========================================================================

  function checkUnbalanced(code, lines) {
    const findings = [];
    const paragraph = /[^\n](?:[^\n]|\n(?![ \t]*\n))*/g;
    let m;
    while ((m = paragraph.exec(code)) !== null) {
      const body = m[0];
      let open = 0;
      let close = 0;
      let inlineDollars = 0;
      let displayDollars = 0;

      for (let i = 0; i < body.length; i++) {
        const c = body[i];
        if (c === "\\") {
          i++;
          continue;
        }
        if (c === "{") open++;
        else if (c === "}") close++;
        else if (c === "$") {
          if (body[i + 1] === "$") {
            displayDollars++;
            i++;
          } else {
            inlineDollars++;
          }
        }
      }

      const firstContent = m.index + (body.length - body.trimStart().length);
      const line = lineAt(code, firstContent);

      if (open !== close) {
        findings.push(
          makeFinding(
            CHECKS.UNBALANCED,
            "braces",
            lines,
            line,
            `This paragraph has ${open} '{' and ${close} '}'. Is a brace missing?`,
          ),
        );
      }
      if (inlineDollars % 2 !== 0 || displayDollars % 2 !== 0) {
        findings.push(
          makeFinding(
            CHECKS.UNBALANCED,
            "dollars",
            lines,
            line,
            "This paragraph has an odd number of maths markers ($). Is one missing?",
          ),
        );
      }
    }
    return findings;
  }

  // ==========================================================================
  // CHECK 6 — COLLAPSED COFACTOR WORKING
  // ==========================================================================

  /** Blank "%" comments in maths, keeping offsets. A "\%" is not a comment. */
  function blankMathComments(text) {
    return text.replace(/(^|[^\\])(%[^\n]*)/gm, (all, lead, comment) =>
      lead + blank(comment),
    );
  }

  /**
   * Top-level matrices of one display block, as { start, end, env, body, isDeterminant,
   * holdsDeterminant }. Matrices nested inside another matrix are not listed.
   */
  function findTopLevelMatrices(block) {
    const matrices = [];
    const token = /\\begin\{(\w+)\}|\\end\{(\w+)\}/g;
    const isMatrixEnv = new RegExp(`^(?:${MATRIX_ENV})$`);
    // Only matrix environments count as nesting: an enclosing aligned is not one.
    let depth = 0;
    let open = null;
    let m;
    while ((m = token.exec(block)) !== null) {
      const name = m[1] ?? m[2];
      if (!isMatrixEnv.test(name)) continue;
      if (m[1] !== undefined) {
        if (depth === 0) {
          open = { start: m.index, env: name, bodyStart: m.index + m[0].length };
        }
        depth++;
        continue;
      }
      depth--;
      if (depth !== 0 || open === null || name !== open.env) continue;

      let bodyStart = open.bodyStart;
      if (open.env === "array") {
        // Skip the column specification, which may hold "|".
        const spec = /^\s*(?:\[[^\]]*\])?\s*\{/.exec(block.slice(bodyStart));
        if (spec) {
          const close = matchGroup(block, bodyStart + spec[0].length - 1);
          if (close !== -1) bodyStart = close + 1;
        }
      }
      const body = block.slice(bodyStart, m.index);
      const before = block.slice(0, open.start);
      const wrappedInBars = /(?:\\left\s*(?:\||\\vert|\\lvert)|\||\\vert|\\lvert)\s*$/.test(before);
      const isDeterminant = DETERMINANT_ENV.test(open.env) || wrappedInBars;

      matrices.push({
        start: open.start,
        end: m.index + m[0].length,
        env: open.env,
        body,
        isDeterminant,
        holdsDeterminant: !isDeterminant && DETERMINANT_MARK.test(body),
      });
      open = null;
    }
    return matrices;
  }

  /** { rows, columns } of a matrix body, counting only its own & and \\ separators. */
  function matrixSize(body) {
    const token = /\\begin\{\w+\}|\\end\{\w+\}|\\\\|&/g;
    let depth = 0;
    let rowBreaks = 0;
    let firstRowAmpersands = 0;
    let m;
    while ((m = token.exec(body)) !== null) {
      if (m[0].startsWith("\\begin")) depth++;
      else if (m[0].startsWith("\\end")) depth--;
      else if (depth !== 0) continue;
      else if (m[0] === "&" && rowBreaks === 0) firstRowAmpersands++;
      else if (m[0] === "\\\\") rowBreaks++;
    }
    // A trailing "\\" opens no further row.
    const trailingBreak = /\\\\\s*$/.test(body);
    return {
      rows: rowBreaks + 1 - (trailingBreak ? 1 : 0),
      columns: firstRowAmpersands + 1,
    };
  }

  /** True when the matrix is followed by a transpose mark, past any closing bracket. */
  function isTransposed(block, matrix) {
    const tail = block.slice(matrix.end);
    const bracket = /^\s*\\right\s*(?:[)\]]|\\\})/.exec(tail);
    return TRANSPOSE_AFTER_MATRIX.test(tail.slice(bracket ? bracket[0].length : 0));
  }

  function checkCollapsedCofactor(code, lines) {
    const findings = [];
    const spans = findMathSpans(code).filter((s) => s.display);

    for (const span of spans) {
      const block = blankMathComments(code.slice(span.start, span.end));
      const matrices = findTopLevelMatrices(block);
      if (matrices.length === 0) continue;

      const triggers = [];
      for (const [pattern, isAdjugate] of [
        [INVERSE_MARK, false],
        [ADJUGATE_MARK, true],
      ]) {
        pattern.lastIndex = 0;
        let t;
        while ((t = pattern.exec(block)) !== null) {
          triggers.push({ end: t.index + t[0].length, isAdjugate });
        }
      }

      // One finding per matrix, however many triggers lead to it.
      const flagged = new Map();
      for (const trigger of triggers) {
        const equals = block.indexOf("=", trigger.end);
        if (equals === -1) continue;

        const matrix = matrices.find((x) => x.start > equals);
        if (!matrix || matrix.isDeterminant || matrix.holdsDeterminant) continue;

        // A matrix that follows one holding determinants is the result, not the working.
        if (matrices.some((x) => x.start < matrix.start && x.holdsDeterminant)) continue;

        const size = matrixSize(matrix.body);
        if (size.rows < COFACTOR_MIN_SIZE || size.columns < COFACTOR_MIN_SIZE) continue;

        if (!trigger.isAdjugate && !isTransposed(block, matrix)) continue;

        const rule = trigger.isAdjugate
          ? COFACTOR_RULES.PLAIN_ADJUGATE
          : COFACTOR_RULES.PLAIN_MATRIX;
        if (!flagged.has(matrix.start) || trigger.isAdjugate) {
          flagged.set(matrix.start, rule);
        }
      }

      for (const [start, rule] of flagged) {
        findings.push(
          makeFinding(
            CHECKS.COLLAPSED_COFACTOR,
            rule,
            lines,
            lineAt(code, span.start + start),
            COFACTOR_MESSAGE,
          ),
        );
      }
    }
    return findings;
  }

  // ==========================================================================
  // CHECK 7 — PICTURE ABOVE ITS QUESTION NUMBER
  // ==========================================================================

  const QUESTION_LINE = /^(?:\\item\[\(?\d+\)?\]|\(\d+\))/;
  const PICTURE_LINE = /^!\[[^\]]*\]\(/;
  // Lines that travel with a picture and do not separate it from a number.
  const CARRIER_LINE =
    /^(?:\s*|\\begin\{itemize\}|\\item\[\]|Optional:.*|OPTIONAL.*)$/i;
  const TYPED_METHOD_LINE = /^Cross method, typed:/;
  const ARRAY_BLOCK_START = /^\$\$\\begin\{array\}/;
  const ARRAY_BLOCK_END = /\\end\{array\}\$\$/;
  // A page break, a heading, or a title line in capitals.
  const FRESH_START = /^\\pagebreak|^\\section\*|^[A-Z0-9 /\-–]+$/;

  /** The index of the line a picture stands before, past the lines that travel with it. */
  function lineAfterPicture(codeLines, pictureIndex) {
    const isCarrier = (line) =>
      CARRIER_LINE.test(line) || TYPED_METHOD_LINE.test(line);
    let below = pictureIndex + 1;
    while (below < codeLines.length && isCarrier(codeLines[below])) below++;
    if (!ARRAY_BLOCK_START.test(codeLines[below] || "")) return below;

    // A typed version of the picture's working sits between the two.
    while (below < codeLines.length && !ARRAY_BLOCK_END.test(codeLines[below])) {
      below++;
    }
    below++;
    while (below < codeLines.length && CARRIER_LINE.test(codeLines[below])) below++;
    return below;
  }

  function checkPictureBeforeNumber(code, lines) {
    const findings = [];
    const codeLines = code.split("\n").map((line) => line.replace(/\r$/, ""));

    codeLines.forEach((line, index) => {
      if (!PICTURE_LINE.test(line)) return;
      const below = lineAfterPicture(codeLines, index);
      if (!QUESTION_LINE.test(codeLines[below] || "")) return;

      let above = index - 1;
      while (above >= 0 && CARRIER_LINE.test(codeLines[above])) above--;
      if (above >= 0 && !FRESH_START.test(codeLines[above])) return;

      findings.push(
        makeFinding(
          CHECKS.PICTURE_BEFORE_NUMBER,
          "picture-above-its-question",
          lines,
          index + 1,
          "This picture stands above a question number, so it is read with the question before. Does it belong to the question below it?",
        ),
      );
    });
    return findings;
  }

  // ==========================================================================
  // CHECK 8 — WORDS UNDER A TERM AFTER A FRACTION
  // ==========================================================================

  const FRACTION_COMMAND = /\\[dt]?frac(?![A-Za-z])/g;
  const WORDS_UNDER_A_TERM = /^\s*\\underset\s*\{\s*\\text/;

  /** The index just past the braced group that starts at or after `from`, or -1. */
  function pastGroup(code, from) {
    const open = from + /^\s*/.exec(code.slice(from))[0].length;
    if (code[open] !== "{") return -1;
    const close = matchGroup(code, open);
    return close === -1 ? -1 : close + 1;
  }

  function checkNoteAsFactor(code, lines) {
    const findings = [];
    for (const m of code.matchAll(FRACTION_COMMAND)) {
      const top = pastGroup(code, m.index + m[0].length);
      const end = top === -1 ? -1 : pastGroup(code, top);
      if (end === -1) continue;
      const words = WORDS_UNDER_A_TERM.exec(code.slice(end));
      if (!words) continue;
      findings.push(
        makeFinding(
          CHECKS.NOTE_AS_FACTOR,
          "words-under-a-term",
          lines,
          lineAt(code, end + words[0].indexOf("\\")),
          "These words sit under a term straight after a fraction, so they read as something multiplied. Is it a note, or part of the maths?",
        ),
      );
    }
    return findings;
  }

  // ==========================================================================
  // PUBLIC API
  // ==========================================================================

  /**
   * Run all eight checks.
   * @param {string} mmd - MathPix Markdown text
   * @returns {Array<{check: string, rule: string, line: number, text: string, message: string}>}
   */
  function checkMMD(mmd) {
    if (typeof mmd !== "string" || mmd === "") return [];
    const lines = mmd.split("\n");
    const code = stripCode(mmd);

    const findings = [
      ...checkEmptyBrace(code, lines),
      ...checkMathsHeading(code, lines),
      ...checkIntegralLimits(code, lines),
      ...checkStrayQuote(code, lines),
      ...checkUnbalanced(code, lines),
      ...checkCollapsedCofactor(code, lines),
      ...checkPictureBeforeNumber(code, lines),
      ...checkNoteAsFactor(code, lines),
    ];
    logDebug(`checkMMD: ${findings.length} finding(s)`);
    return findings;
  }

  window.MathPixMMDChecks = { CHECKS, checkMMD };

  logInfo("MathPixMMDChecks loaded");
})();
