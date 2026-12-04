/**
 * @fileoverview MathPix Slip Check - after a correction, a second call lists POSSIBLE SLIPS in the author's maths
 * @module MathPixSlipCheck
 * @version 1.0.0
 * @since NS-3 (30 November 2026)
 *
 * WHAT IT DOES. It sends the corrected text, each line numbered "L12|", to the same
 * model the correction just used, with one prompt that only lists possible slips
 * (arithmetic, sign, bracket, copied number, notation). It reads the reply as JSON,
 * keeps an item only when its quote is found in the text, keeps at most eight, and
 * hands back notes of kind "slip" for the correction to stage with its own notes.
 * It NEVER rewrites, corrects or reformats anything, and it never writes to the
 * notes store itself: the correction records the slips at Apply, with its own run.
 *
 * WHAT IT NEVER DOES. It never throws, never retries, never announces, never shows a
 * toast and adds no live region. It sends the text and nothing else: the notes
 * store, the picture descriptions and the session are not read here. It does not
 * choose a provider: it is given the correction's model id, and the embed routes
 * that id to its own provider, so a Foundry correction gets a Foundry slip call.
 *
 * MEASURED AT EX-13 (29 November 2026): twelve real sends on anthropic/claude-fable-5.1,
 * reasoning on, 12 of 12 replies valid JSON, at most four items a sheet, every item's
 * quote found in the sheet. The prompt (mathpix-ai-slip-prompt.json) is EX-13's word for word.
 *
 * @requires window.OpenRouterEmbed (the correction's client)
 * @accessibility No live region, no announcement, no toast. The caller owns every spoken line.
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
      console.error(`[SlipCheck] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[SlipCheck] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[SlipCheck] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[SlipCheck] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const VERSION = "1.0.0";

  /** Where the prompt file sits, relative to this script. */
  const PROMPTS_FILE = "mathpix-ai-slip-prompt.json";

  /** The note kind the notes store already knows for a slip. */
  const NOTE_KIND = "slip";

  /** The most items one check keeps (NS-3 brief; EX-13 saw 0 to 4). */
  const MAX_ITEMS = 8;

  /** A quote shorter than this is too short to prove an item is real (EX-13's shortest was 18). */
  const MIN_QUOTE_CHARS = 8;

  /** The most characters of the model's "what" that are kept. */
  const WHAT_MAX_CHARS = 200;

  /** The words a stored slip reads, and the end of them. The store prints no label when the words begin like this. */
  const WORDS_PREFIX = "Possible slip:";
  const WORDS_SUFFIX = "Check with the author.";

  /** The characters of the prompt when the file has not loaded yet (EX-13's file: 1,185). Only the estimate uses it. */
  const SYSTEM_CHARS_FALLBACK = 1185;

  const EMBED_CONTAINER_ID = "slip-check-embed-container";

  /** A stop reaches the embed through cancelRequest, which returns false until the embed is busy (as the quiz writer's). */
  const STOP_RETRY_MS = 50;
  const STOP_RETRY_LIMIT = 40;

  /** The words a stored or reported failure uses. Plain sentences; the caller decides what is said aloud. */
  const REASONS = Object.freeze({
    noText: "There is no text to check",
    noPrompts: "The slip prompt file has not loaded",
    noClient: "The AI client has not loaded",
    noModel: "No model was given for the slip check",
    cutOff: "The reply was cut off before it finished",
    emptyReply: "The reply was empty",
    notJson: "The reply was not a list in the expected format",
    sendFailed: "The request failed",
    cancelled: "The check was stopped",
  });

  /**
   * THE COST TERM, fitted free from EX-13's twelve real sends (NS-3, 30 November 2026). All twelve real costs sit inside
   * their own text's [low, high]; that is BY CONSTRUCTION, not an independent test (the three NS-3 sends are the test).
   *   - MEASURED: prompt characters (system plus numbered text) per token, 1.505 to 2.011 over the twelve.
   *   - MEASURED: completion tokens (reasoning included), 2,887 to 5,471, and flat: they do not grow with the text.
   *   - ASSUMED, NOT MEASURED: a reply with reasoning off (a short list only). Nothing was sent that way.
   */
  const COST_BOUNDS = Object.freeze({
    PROMPT_CHARS_PER_TOKEN_LOW: 2.1,
    PROMPT_CHARS_PER_TOKEN_HIGH: 1.5,
    REPLY_TOKENS_REASONING_LOW: 2500,
    REPLY_TOKENS_REASONING_HIGH: 6000,
    REPLY_TOKENS_PLAIN_LOW: 0,
    REPLY_TOKENS_PLAIN_HIGH: 1000,
  });

  // ============================================================================
  // STATE
  // ============================================================================

  /** The parsed prompt file, or null until loadPrompts or setPrompts. */
  let prompts = null;

  const SCRIPT_URL =
    typeof document !== "undefined" && document.currentScript
      ? document.currentScript.src
      : "";

  // ============================================================================
  // THE PROMPT FILE
  // ============================================================================

  function promptsAreUsable(p) {
    return !!p && typeof p.version === "string" && typeof p.system === "string" && p.system.trim() !== "";
  }

  /** Load the prompt file once. Resolves to true when it is held. Never throws. */
  async function loadPrompts() {
    if (prompts) return true;
    try {
      const url = SCRIPT_URL
        ? new URL(PROMPTS_FILE, SCRIPT_URL).href
        : `mathpix-scripts/ai-enhancement/${PROMPTS_FILE}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const parsed = await response.json();
      if (!promptsAreUsable(parsed)) throw new Error("the prompt file is missing a part");
      prompts = parsed;
      return true;
    } catch (e) {
      logError("Could not load the slip prompt file", e);
      return false;
    }
  }

  /** Test hook: supply the parsed prompt file, or null to forget it. */
  function setPrompts(p) {
    prompts = p === null ? null : promptsAreUsable(p) ? p : prompts;
    return prompts !== null;
  }

  // ============================================================================
  // THE REQUEST (pure)
  // ============================================================================

  /** The text with each line numbered "L12|", one-based, joined with the text's own line break. */
  function numberLines(text) {
    return String(text)
      .split("\n")
      .map((line, index) => `L${index + 1}|${line}`)
      .join("\n");
  }

  /**
   * The request the check sends: the prompt as the system message and the numbered
   * text as the user message. Nothing else goes in it.
   * @returns {{ok: true, messages: object[], promptVersion: string, promptChars: number} | {ok: false, reason: string}}
   */
  function buildRequest(text) {
    if (typeof text !== "string" || text.trim() === "") return { ok: false, reason: REASONS.noText };
    if (!prompts) return { ok: false, reason: REASONS.noPrompts };
    const user = numberLines(text);
    return {
      ok: true,
      messages: [
        { role: "system", content: prompts.system },
        { role: "user", content: user },
      ],
      promptVersion: prompts.version,
      promptChars: prompts.system.length + user.length,
    };
  }

  // ============================================================================
  // READING THE REPLY (pure)
  // ============================================================================

  /**
   * The reply as a list. STRICT: the prompt asks for JSON only, so text before or
   * after the object is refused. One wrapping code fence is tolerated because
   * models add it unasked.
   * @returns {{ok: true, items: object[]} | {ok: false, reason: string}}
   */
  function parseReply(text) {
    const trimmed = String(text === undefined || text === null ? "" : text).trim();
    if (trimmed === "") return { ok: false, reason: REASONS.emptyReply };
    const unfenced = trimmed.replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?```$/, "").trim();
    if (!unfenced.startsWith("{") || !unfenced.endsWith("}")) return { ok: false, reason: REASONS.notJson };
    try {
      const parsed = JSON.parse(unfenced);
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.items)) {
        return { ok: false, reason: REASONS.notJson };
      }
      return { ok: true, items: parsed.items };
    } catch (e) {
      return { ok: false, reason: REASONS.notJson };
    }
  }

  const oneLine = (value) => String(value).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();

  /** The one-based line of the text where `quote` first appears, preferring the model's own line when it holds the quote. */
  function lineOfQuote(text, quote, hint) {
    const lines = text.split("\n");
    if (Number.isInteger(hint) && hint >= 1 && hint <= lines.length && lines[hint - 1].includes(quote)) return hint;
    const at = lines.findIndex((line) => line.includes(quote));
    return at >= 0 ? at + 1 : null;
  }

  /**
   * THE GUARD. An item is kept only when it is an object with a quote of at least
   * MIN_QUOTE_CHARS that is found in the text, and some words saying what looks wrong.
   * At most MAX_ITEMS are kept; the count before that limit is reported.
   * @returns {{kept: object[], droppedNotInText: number, droppedInvalid: number, beforeLimit: number}}
   */
  function keepItems(items, text) {
    const result = { kept: [], droppedNotInText: 0, droppedInvalid: 0, beforeLimit: 0 };
    const source = String(text);
    const seen = new Set();
    const list = Array.isArray(items) ? items : [];
    const accepted = [];
    for (const item of list) {
      const quote = item && typeof item.quote === "string" ? item.quote.trim() : "";
      const what = item && typeof item.what === "string" ? oneLine(item.what) : "";
      if (quote.length < MIN_QUOTE_CHARS || what === "") {
        result.droppedInvalid += 1;
        continue;
      }
      if (!source.includes(quote)) {
        result.droppedNotInText += 1;
        continue;
      }
      const line = lineOfQuote(source, quote, item.line);
      const key = `${line}|${quote}`;
      if (seen.has(key)) continue;
      seen.add(key);
      accepted.push({
        line,
        quote,
        kind: typeof item.kind === "string" ? oneLine(item.kind).slice(0, 40) : "",
        what: what.slice(0, WHAT_MAX_CHARS),
      });
    }
    result.beforeLimit = accepted.length;
    result.kept = accepted.slice(0, MAX_ITEMS);
    return result;
  }

  // ============================================================================
  // WHERE A SLIP IS (pure; EX-25, EX-22 rule 9)
  // ============================================================================

  /**
   * The forms a question or part marker takes on a line, tried in order; the first that matches names the line.
   * Copied from EX-24's lib.mjs (six forms). The seventh, a part written on its question's own line
   * (`\item[(14)] (a) ...`), is read by locate() from the text after an "item-question" marker.
   */
  const MARKER_FORM = Object.freeze({
    itemQuestion: "item-question",
    itemPart: "item-part",
    lineStartQuestionPart: "linestart-question-part",
    lineStartQuestion: "linestart-question",
    lineStartPart: "linestart-part",
    textPartInRow: "text-part-in-row",
  });
  const MARKER_QUESTION = "\\d{1,2}";
  const MARKER_PART = "[a-h]|i{1,3}|iv|v";
  const MARKER_FORMS = Object.freeze([
    { id: MARKER_FORM.itemQuestion, re: new RegExp(`^\\s*\\\\item\\[\\(\\s*(${MARKER_QUESTION})\\s*\\)\\]`), kind: "question" },
    { id: MARKER_FORM.itemPart, re: new RegExp(`^\\s*\\\\item\\[\\(\\s*(${MARKER_PART})\\s*\\)\\]`), kind: "part" },
    { id: MARKER_FORM.lineStartQuestionPart, re: new RegExp(`^\\s*\\(\\s*(${MARKER_QUESTION})\\s*\\)\\s*\\(\\s*(${MARKER_PART})\\s*\\)`), kind: "both" },
    { id: MARKER_FORM.lineStartQuestion, re: new RegExp(`^\\s*\\(\\s*(${MARKER_QUESTION})\\s*\\)`), kind: "question" },
    { id: MARKER_FORM.lineStartPart, re: new RegExp(`^\\s*\\(\\s*(${MARKER_PART})\\s*\\)`), kind: "part" },
    { id: MARKER_FORM.textPartInRow, re: new RegExp(`\\\\text\\s*\\{\\s*\\(\\s*(${MARKER_PART})\\s*\\)\\s*\\}`), kind: "part" },
  ]);
  const INLINE_PART_RE = new RegExp(`^\\s*\\(\\s*(${MARKER_PART})\\s*\\)`);

  /** The most words quoted from the sheet: the opening of a question or the nearest words, and the paper's title. */
  const OPENING_WORDS_MAX = 10;
  const PAPER_WORDS_MAX = 12;
  /** A line is "worded" for the nearest-words fallback when it holds at least this many ordinary words outside maths. */
  const NEAR_WORDS_MIN = 3;
  /** Ordinary words that must be left, after the cut before the first LaTeX (EX-25d), for a quoted opening or paper title. */
  const OPENING_WORDS_MIN = 1;
  const PAPER_WORDS_MIN = 1;
  /** An ordinary word: two or more letters (a lone letter is a variable). */
  const ORDINARY_WORD_RE = /[A-Za-z]{2,}/g;
  /** Wrappers whose braces are dropped and whose words are kept. */
  const WRAPPER_RE = /\\(?:text|textbf|textit|mathrm|emph|section\*?|subsection\*?|subsubsection\*?)\s*\{([^{}]*)\}/g;

  /**
   * Lines the tool wrote into the text it sent, never printed on the author's page (EX-25c). A slip note quotes words
   * so the author can find the place on the PDF, so these are never a source for opensWith, nearWords or paper.
   *   figure: every line from `\begin{figure}` to `\end{figure}`, which holds the next four kinds
   *   caption, captionSetup, picture: a `\caption{...}`, `\captionsetup{...}` or `\includegraphics[alt={...}]` line
   *   aiComment: a `%%` comment line (the tool's "%% AI: uncertain ..." notes)
   *   longDescriptions: from a `## Long descriptions` heading to the end of the text
   */
  const TOOL_WRITTEN = Object.freeze({
    figure: "figure",
    caption: "caption",
    captionSetup: "captionsetup",
    picture: "includegraphics",
    aiComment: "ai-comment",
    longDescriptions: "long-descriptions",
  });
  const TOOL_LINE_FORMS = Object.freeze([
    { kind: TOOL_WRITTEN.caption, re: /^\s*\\caption\s*\{/ },
    { kind: TOOL_WRITTEN.captionSetup, re: /^\s*\\captionsetup\b/ },
    { kind: TOOL_WRITTEN.picture, re: /\\includegraphics\b/ },
    { kind: TOOL_WRITTEN.aiComment, re: /^\s*%%/ },
  ]);
  const FIGURE_BEGIN_RE = /^\s*\\begin\{figure\*?\}/;
  const FIGURE_END_RE = /^\s*\\end\{figure\*?\}/;
  const LONG_DESCRIPTIONS_RE = /^\s*#{1,6}\s+Long descriptions\s*$/;

  /** For each line, the TOOL_WRITTEN kind it is, or null when it is the author's own. */
  function toolWrittenKinds(lines) {
    let inFigure = false;
    let inLong = false;
    return lines.map((raw) => {
      if (LONG_DESCRIPTIONS_RE.test(raw)) inLong = true;
      if (FIGURE_BEGIN_RE.test(raw)) inFigure = true;
      let kind = null;
      if (inLong) kind = TOOL_WRITTEN.longDescriptions;
      else if (inFigure) kind = TOOL_WRITTEN.figure;
      else {
        const form = TOOL_LINE_FORMS.find((f) => f.re.test(raw));
        if (form) kind = form.kind;
      }
      if (FIGURE_END_RE.test(raw)) inFigure = false;
      return kind;
    });
  }

  /** The text of a line with maths removed, and whether a display block is still open at its end. */
  function proseOf(line, display) {
    let open = display;
    const prose = [];
    line.split("$$").forEach((segment, index) => {
      if (index > 0) open = !open;
      if (!open) prose.push(segment.replace(/\$[^$]*\$/g, " "));
    });
    return { prose: prose.join(" ").replace(WRAPPER_RE, "$1"), display: open };
  }

  function ordinaryWordCount(prose) {
    return (prose.replace(/\\[A-Za-z]+\*?/g, " ").match(ORDINARY_WORD_RE) || []).length;
  }

  /** Quote marks (straight or curly, single or double) and stray punctuation a quoted piece must not start or end with (EX-25b). */
  const QUOTED_EDGE_START_RE = /^(?:[\s"'`‘’“”,;:.!?]|[-–—*•&](?=\s))+/;
  const QUOTED_EDGE_END_RE = /[\s"'`‘’“”,;:]+$/;

  /** A piece of the sheet's words without a quote mark or stray punctuation at its start or end; any inside stay. */
  function cleanEdges(words) {
    return String(words).replace(QUOTED_EDGE_START_RE, "").replace(QUOTED_EDGE_END_RE, "");
  }

  /**
   * The first piece of LaTeX in a line (EX-25d): a backslash followed by a letter, `{`, `}`, `\` or `[`, or a `^`, `_`,
   * `{` or `}`. The PDF prints none of these as typed, so a person cannot search for words past one.
   */
  const LATEX_TOKEN_RE = /\\[A-Za-z{}\\[]|[\^_{}]/;

  /**
   * At most `max` words of a line, with `$` signs and text wrappers removed and straight double quotes made single.
   * Quote marks and stray punctuation are dropped from its start and end (EX-25b); any inside the words stay.
   * EX-25d: the words end just before the first piece of LaTeX (LATEX_TOKEN_RE), and when what is left holds fewer than
   * `minWords` ordinary words the line gives no words at all (""), so the caller's scan carries on to the next line.
   */
  function openingWords(raw, max, minWords) {
    const plain = oneLine(
      String(raw)
        .replace(WRAPPER_RE, "$1")
        .replace(/^\s*\\item\b\s*(\[[^\]]*\])?/, "")
        .replace(/\$/g, "")
    ).replace(/"/g, "'");
    const token = LATEX_TOKEN_RE.exec(plain);
    const printed = token ? plain.slice(0, token.index) : plain;
    const words = printed === "" ? "" : cleanEdges(printed.split(" ").slice(0, max).join(" "));
    return ordinaryWordCount(words) >= minWords ? words : "";
  }

  /**
   * Where `line` (one-based) is, read from the text alone and never guessed. Any field it cannot find is absent.
   *   question, part: the nearest question marker at or above, and the nearest part marker since it
   *   opensWith: the opening words of the nearest marker line at or above (the part's, else the question's); when that
   *     line holds no words, the first line below it (no lower than the slip's line) that holds ordinary words (EX-25b)
   *   nearWords: with no opensWith, the nearest line ABOVE holding NEAR_WORDS_MIN ordinary words outside maths
   *   paper: the first line of the text holding ordinary words
   * EX-25c: every words scan skips a line the tool wrote (see TOOL_WRITTEN) and carries on to the next; a slip line that
   * is itself tool-written keeps question, part and line and gets no opensWith or nearWords.
   * @returns {{question?: string, part?: string, opensWith?: string, nearWords?: string, paper?: string}}
   */
  function locate(text, line) {
    const found = {};
    const lines = String(text === undefined || text === null ? "" : text).split("\n");
    const target = Number.isInteger(line) && line >= 1 ? Math.min(line, lines.length) : 0;

    // One pass: the display-maths state at the start of each line, the first worded line and the markers.
    const toolKinds = toolWrittenKinds(lines);
    const authors = (index) => toolKinds[index] === null;
    // A slip line inside tool-written text keeps its question, part and line (EX-25c) but is given no words to find it by.
    const slipIsAuthors = target === 0 || authors(target - 1);
    const displayAt = [];
    let display = false;
    let question = null;
    let part = null;
    let questionLine = 0;
    let partLine = 0;
    let questionRest = "";
    let partRest = "";
    let paper = "";
    lines.forEach((raw, index) => {
      displayAt[index] = display;
      const result = proseOf(raw, display);
      display = result.display;
      if (paper === "" && authors(index) && ordinaryWordCount(result.prose) >= 1) paper = openingWords(raw, PAPER_WORDS_MAX, PAPER_WORDS_MIN);
      if (index + 1 > target) return;
      for (const form of MARKER_FORMS) {
        const m = form.re.exec(raw);
        if (!m) continue;
        const after = raw.slice(m.index + m[0].length);
        if (form.kind === "question" || form.kind === "both") {
          question = m[1];
          questionLine = index + 1;
          questionRest = after;
          part = null;
          partLine = 0;
          partRest = "";
        }
        if (form.kind === "both") {
          part = m[2];
          partLine = index + 1;
          partRest = after;
        } else if (form.kind === "part") {
          part = m[1];
          partLine = index + 1;
          partRest = after;
        } else if (form.id === MARKER_FORM.itemQuestion) {
          // The seventh form: a part written on the question's own line, `\item[(14)] (a) ...`.
          const inline = INLINE_PART_RE.exec(after);
          if (inline) {
            part = inline[1];
            partLine = index + 1;
            questionRest = after.slice(inline[0].length);
            partRest = questionRest;
          }
        }
        return;
      }
    });

    if (question !== null) found.question = question;
    if (part !== null) found.part = part;
    if (question !== null || part !== null) {
      const rest = part !== null ? partRest : questionRest;
      const at = (part !== null ? partLine : questionLine) - 1;
      // EX-25c: no words at all when the slip's own line is tool-written; a tool-written marker line gives none either.
      if (slipIsAuthors && authors(at) && ordinaryWordCount(proseOf(rest, displayAt[at]).prose) >= 1) {
        const words = openingWords(rest, OPENING_WORDS_MAX, OPENING_WORDS_MIN);
        if (words !== "") found.opensWith = words;
      }
      // EX-25b rule 2: a marker line with no words takes the first line BELOW it, no lower than the slip's own line,
      // that holds ordinary words outside maths (EX-25c: and is the author's own).
      if (slipIsAuthors && !found.opensWith) {
        for (let index = at + 1; index <= target - 1 && index < lines.length; index += 1) {
          if (!authors(index)) continue;
          if (ordinaryWordCount(proseOf(lines[index], displayAt[index]).prose) < 1) continue;
          const words = openingWords(lines[index], OPENING_WORDS_MAX, OPENING_WORDS_MIN);
          // EX-25d: a line whose words stop before the maths with none left gives no words; carry on to the next.
          if (words === "") continue;
          found.opensWith = words;
          break;
        }
      }
    }
    // With no marker, or a marker and no words below it, the nearest worded line ABOVE the slip.
    if (slipIsAuthors && !found.opensWith) {
      for (let index = target - 2; index >= 0; index -= 1) {
        if (!authors(index)) continue;
        const prose = proseOf(lines[index], displayAt[index]).prose;
        if (ordinaryWordCount(prose) < NEAR_WORDS_MIN) continue;
        const words = openingWords(lines[index], OPENING_WORDS_MAX, NEAR_WORDS_MIN);
        if (words === "") continue;
        found.nearWords = words;
        break;
      }
    }
    if (paper !== "") found.paper = paper;
    return found;
  }

  /** The Where piece: a marker, else the nearest words, else the line alone; "" when nothing at all is known. */
  function whereWords(item, where) {
    const w = where && typeof where === "object" ? where : {};
    const lineNo = Number.isInteger(item.line) ? `line ${item.line}` : "";
    const quoted = (words) => `"${String(words).replace(/"/g, "'")}"`;
    let place = "";
    if (w.question || w.part) {
      place = w.question ? `question ${w.question}${w.part ? `(${w.part})` : ""}` : `part (${w.part})`;
      if (w.opensWith) place += `, which begins ${quoted(w.opensWith)}`;
      else if (w.nearWords) place += `, near the words ${quoted(w.nearWords)}`;
    } else if (w.nearWords) {
      place = `near the words ${quoted(w.nearWords)}`;
    }
    const joined = [place, lineNo].filter(Boolean).join(", ");
    return joined === "" ? "" : `Where: ${joined}.`;
  }

  /**
   * "Possible slip: <what>. Where: <place>. Paper: "<title>". Check with the author." with one full stop between.
   * `where` is locate()'s answer; without it the words are the short form, and the Where and Paper pieces
   * are left out when nothing is known for them.
   */
  function wordsFor(item, where) {
    const what = oneLine(item.what).replace(/[.\s]+$/, "");
    const paper = where && where.paper ? `Paper: "${String(where.paper).replace(/"/g, "'")}".` : "";
    return [`${WORDS_PREFIX} ${what}.`, whereWords(item, where), paper, WORDS_SUFFIX].filter(Boolean).join(" ");
  }

  /** The kept items as entries for the notes store (the shape stageNotesForStore builds). `text` is the text that was sent. */
  function toEntries(kept, text) {
    return kept.map((item) => ({
      kind: NOTE_KIND,
      quote: item.quote,
      line: item.line,
      words: wordsFor(item, typeof text === "string" ? locate(text, item.line) : undefined),
    }));
  }

  // ============================================================================
  // THE COST TERM (pure)
  // ============================================================================

  /**
   * The slip call's cost as a LOW and a HIGH in US dollars, for a text of this
   * size. ESTIMATE ONLY. Input tokens come from the prompt characters at the
   * measured extremes; the reply is a flat range, because reasoning is most of it
   * and does not grow with the text.
   * @param {{ text: string, reasoningOn: boolean, prices: {input: number, output: number}, systemChars?: number }} args
   *   prices are US dollars per token
   * @returns {{low: number, high: number, inputTokensLow: number, inputTokensHigh: number}|null}
   */
  function estimateCost({ text, reasoningOn, prices, systemChars }) {
    if (!prices || typeof prices.input !== "number" || typeof prices.output !== "number") return null;
    const system = typeof systemChars === "number" ? systemChars : prompts ? prompts.system.length : SYSTEM_CHARS_FALLBACK;
    const promptChars = system + numberLines(text || "").length;
    const inputTokensLow = Math.ceil(promptChars / COST_BOUNDS.PROMPT_CHARS_PER_TOKEN_LOW);
    const inputTokensHigh = Math.ceil(promptChars / COST_BOUNDS.PROMPT_CHARS_PER_TOKEN_HIGH);
    const replyLow = reasoningOn ? COST_BOUNDS.REPLY_TOKENS_REASONING_LOW : COST_BOUNDS.REPLY_TOKENS_PLAIN_LOW;
    const replyHigh = reasoningOn ? COST_BOUNDS.REPLY_TOKENS_REASONING_HIGH : COST_BOUNDS.REPLY_TOKENS_PLAIN_HIGH;
    return {
      low: inputTokensLow * prices.input + replyLow * prices.output,
      high: inputTokensHigh * prices.input + replyHigh * prices.output,
      inputTokensLow,
      inputTokensHigh,
    };
  }

  // ============================================================================
  // SENDING
  // ============================================================================

  /**
   * The default transport: a fresh OpenRouterEmbed with the correction's model id,
   * reasoning and output limit, then embed.sendRequest(userPrompt), exactly as the
   * correction sends (mathpix-ai-enhancer.js initialiseEmbed and sendRequestWithTimeout).
   * No temperature, no top_p and no retry: EX-13 sent none, and a failed check is not repeated.
   * `control.onStop` is set so an abort can stop the embed.
   */
  async function embedTransport(request, control) {
    if (typeof OpenRouterEmbed === "undefined") throw new Error(REASONS.noClient);

    let container = document.getElementById(EMBED_CONTAINER_ID);
    const made = !container;
    if (made) {
      container = document.createElement("div");
      container.id = EMBED_CONTAINER_ID;
      container.style.display = "none";
      container.setAttribute("aria-hidden", "true");
      document.body.appendChild(container);
    }

    try {
      const config = {
        containerId: EMBED_CONTAINER_ID,
        model: request.model,
        systemPrompt: request.messages[0].content,
        max_tokens: request.maxTokens,
        showNotifications: false,
        enableLogging: false,
      };
      if (request.reasoning) config.reasoning = request.reasoning;
      const embed = new OpenRouterEmbed(config);
      // The end line is the one voice for this event, so the helper call announces nothing of its own.
      embed.announceToScreenReader = () => {};

      let settled = false;
      const stopEmbed = (reason) => {
        let tries = 0;
        const attempt = () => {
          if (settled) return;
          let reached = false;
          try {
            reached = embed.cancelRequest(reason) === true;
          } catch (e) {
            logWarn("The embed could not be stopped", e);
          }
          if (reached || ++tries >= STOP_RETRY_LIMIT) return;
          setTimeout(attempt, STOP_RETRY_MS);
        };
        attempt();
      };
      if (control) control.onStop = stopEmbed;
      try {
        const sending = embed.sendRequest(request.messages[1].content);
        if (control && control.stopped) stopEmbed("The check was stopped");
        return await sending;
      } finally {
        settled = true;
      }
    } finally {
      if (made && container.parentNode) container.parentNode.removeChild(container);
    }
  }

  function replyText(response) {
    if (typeof response === "string") return response;
    if (!response) return "";
    if (typeof response.text === "string") return response.text;
    if (typeof response.content === "string") return response.content;
    const choice = response.choices && response.choices[0];
    return choice && choice.message && typeof choice.message.content === "string" ? choice.message.content : "";
  }

  /** The usage as plain numbers: prompt and completion tokens, reasoning tokens when given, and the provider's own cost when given. */
  function replyUsage(response) {
    if (!response || typeof response !== "object") return null;
    const raw =
      (response.raw && response.raw.usage) ||
      (response.metadata && response.metadata.tokens) ||
      response.usage ||
      null;
    if (!raw || typeof raw !== "object") return null;
    const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    return {
      promptTokens: num(raw.prompt_tokens ?? raw.prompt),
      completionTokens: num(raw.completion_tokens ?? raw.completion),
      reasoningTokens: num(raw.completion_tokens_details && raw.completion_tokens_details.reasoning_tokens),
      costUsd: num(raw.cost),
    };
  }

  function replyWasCutOff(response) {
    const raw = response && response.raw;
    const choice = raw && raw.choices && raw.choices[0];
    if (choice && choice.finish_reason === "length") return true;
    return !!response && typeof response === "object" && response.finishReason === "length";
  }

  function replyWasCancelled(response) {
    return (
      !!response &&
      typeof response === "object" &&
      (response.cancelled === true || (!!response.raw && response.raw.cancelled === true))
    );
  }

  /**
   * Run the check. NEVER THROWS and never retries: any failure comes back as
   * { ran: false, reason }. A stopped check comes back with cancelled: true.
   *
   * @param {{ text: string, model: string, reasoning?: object, maxTokens?: number, signal?: AbortSignal,
   *   transport?: function }} options
   *   `text` is the corrected text. `model`, `reasoning` and `maxTokens` are the correction's own.
   *   `transport(request, control)` is for a test; it defaults to the real client.
   * @returns {Promise<{ran: boolean, cancelled: boolean, items: object[], entries: object[], reason: string,
   *   usage: (object|null), droppedNotInText: number, droppedInvalid: number, beforeLimit: number, promptVersion: string}>}
   */
  async function runSlipCheck(options) {
    const out = {
      ran: false,
      cancelled: false,
      items: [],
      entries: [],
      reason: "",
      usage: null,
      droppedNotInText: 0,
      droppedInvalid: 0,
      beforeLimit: 0,
      promptVersion: "",
    };
    try {
      const o = options && typeof options === "object" ? options : {};
      const signal = o.signal || null;
      const stopped = () => !!signal && signal.aborted === true;
      const stop = () => {
        out.cancelled = true;
        out.reason = REASONS.cancelled;
        return out;
      };

      if (typeof o.model !== "string" || o.model === "") {
        out.reason = REASONS.noModel;
        return out;
      }
      await loadPrompts();
      if (stopped()) return stop();
      const built = buildRequest(o.text);
      if (!built.ok) {
        out.reason = built.reason;
        return out;
      }
      out.promptVersion = built.promptVersion;
      const request = {
        model: o.model,
        messages: built.messages,
        maxTokens: typeof o.maxTokens === "number" ? o.maxTokens : undefined,
        reasoning: o.reasoning || null,
      };

      const control = { stopped: false, onStop: null };
      const transport = typeof o.transport === "function" ? o.transport : embedTransport;
      const sending = (async () => transport(request, control))();
      sending.catch(() => {}); // a stopped check's late failure is not an unhandled rejection

      let onAbort = null;
      const stopSignal = new Promise((resolve) => {
        if (!signal) return;
        onAbort = () => {
          control.stopped = true;
          if (typeof control.onStop === "function") {
            try {
              control.onStop("The check was stopped");
            } catch (e) {
              logWarn("The transport could not be stopped", e);
            }
          }
          resolve({ stopped: true });
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      });

      let response;
      try {
        const winner = await Promise.race([sending.then((reply) => ({ reply })), stopSignal]);
        if (winner.stopped || stopped()) return stop();
        response = winner.reply;
      } catch (e) {
        if (stopped()) return stop();
        logWarn("The slip check request failed", e);
        out.reason = REASONS.sendFailed;
        return out;
      } finally {
        if (signal && onAbort) signal.removeEventListener("abort", onAbort);
      }

      if (replyWasCancelled(response)) return stop();
      out.usage = replyUsage(response);
      if (replyWasCutOff(response)) {
        out.reason = REASONS.cutOff;
        return out;
      }
      const parsed = parseReply(replyText(response));
      if (!parsed.ok) {
        out.reason = parsed.reason;
        return out;
      }

      const guard = keepItems(parsed.items, o.text);
      out.items = guard.kept;
      out.entries = toEntries(guard.kept, o.text);
      out.droppedNotInText = guard.droppedNotInText;
      out.droppedInvalid = guard.droppedInvalid;
      out.beforeLimit = guard.beforeLimit;
      out.ran = true;
      logInfo(`Slip check ran: ${guard.kept.length} kept of ${guard.beforeLimit}`);
      return out;
    } catch (e) {
      logWarn("The slip check failed", e);
      out.ran = false;
      out.items = [];
      out.entries = [];
      out.reason = REASONS.sendFailed;
      return out;
    }
  }

  window.MathPixSlipCheck = Object.freeze({
    VERSION,
    NOTE_KIND,
    MAX_ITEMS,
    MIN_QUOTE_CHARS,
    WORDS_PREFIX,
    WORDS_SUFFIX,
    REASONS,
    COST_BOUNDS,
    loadPrompts,
    setPrompts,
    numberLines,
    buildRequest,
    parseReply,
    keepItems,
    locate,
    wordsFor,
    toEntries,
    estimateCost,
    runSlipCheck,
  });

  logInfo("Slip check ready");
})();
