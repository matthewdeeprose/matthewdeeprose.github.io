/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LATEX PDF TOOL — draft helpers (window.LatexPdfDrafts), roadmap 2.4c
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Pure functions, no DOM and no network (D-50). A model is asked for a
 * JUDGEMENT only; this file writes every line the person is shown:
 *
 *   rule 2   the model says "heading, level N" (or "not a heading"). The
 *            sectioning command for that level is wrapped round the text
 *            LIFTED from the source line, so no wording or maths can change.
 *            Where the text cannot be lifted with confidence the answer is the
 *            level only and the person writes the line.
 *   rule 12  the model returns plain words. They are escaped and written into
 *            a copy of that one \includegraphics line as alt={...}.
 *
 * Every built line then goes through a TEXT CHECK that does not trust the
 * builder: for a heading the argument must be found verbatim in the source
 * line with only wrapper tokens left over; for alt text nothing outside the
 * optional argument may differ. A line that fails is never shown.
 *
 * A reply that is not exactly the fixed JSON shape is "no draft". It is never
 * patched up (D-50, D-55).
 *
 * Architecture: IIFE with a window global, no import/export.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfDrafts = (function () {
  "use strict";

  // ── Logging (British spelling) ────────────────────────────────────────────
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfDrafts]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfDrafts]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfDrafts]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfDrafts]", message, ...args);
  }

  // ── Constants ─────────────────────────────────────────────────────────────

  /**
   * Lines sent either side of the finding. Five is enough to take in a whole
   * \begin{figure} ... \caption ... \end{figure} or the paragraph before a
   * heading, and small enough that very little of a paper leaves the person's
   * machine (D-43). Clipped at the ends of the file.
   */
  const CONTEXT_LINES = 5;

  const RULE = Object.freeze({ HEADINGS: 2, ALT_TEXT: 12 });
  const KIND = Object.freeze({ HEADING: "heading", ALT: "alt" });

  /** A sanity cap on a reply's alt text. A longer one is refused, never cut (no character limit on alt text). */
  const MAX_ALT_CHARS = 2000;

  /** The styling commands rule 2's checker treats as "styled text" (check.mjs isStyledGroup). */
  const STYLE_COMMANDS = Object.freeze([
    "tiny", "scriptsize", "footnotesize", "small", "large", "Large", "LARGE", "huge", "Huge",
    "bfseries", "bf", "itshape", "it", "sffamily", "scshape",
  ]);

  /** Document classes with \chapter, so level 1 is \chapter. Any other class starts at \section. */
  const CHAPTER_CLASSES = Object.freeze(["report", "book", "scrreprt", "scrbook", "memoir", "amsbook", "extreport", "extbook"]);

  const COMMANDS_WITH_CHAPTER = Object.freeze(["chapter", "section", "subsection", "subsubsection", "paragraph"]);
  const COMMANDS_WITHOUT_CHAPTER = Object.freeze(["section", "subsection", "subsubsection", "paragraph"]);

  /** The characters LaTeX treats specially, and their text-mode spelling. */
  const ALT_ESCAPES = Object.freeze({
    "\\": "\\textbackslash{}",
    "#": "\\#",
    "$": "\\$",
    "%": "\\%",
    "&": "\\&",
    "_": "\\_",
    "{": "\\{",
    "}": "\\}",
    "~": "\\textasciitilde{}",
    "^": "\\textasciicircum{}",
  });

  const HEADING_REPLY_KEYS = Object.freeze(["isHeading", "level"]);
  const ALT_REPLY_KEYS = Object.freeze(["alt"]);

  // ── Text helpers ──────────────────────────────────────────────────────────

  /** The source's lines, a final empty line (the trailing newline) not counted. */
  function splitLines(text) {
    const lines = String(text).split(/\r\n|\r|\n/);
    if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
    return lines;
  }

  /** Index of the first % that is not escaped, or -1. */
  function firstUnescapedPercent(text) {
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "\\") {
        i += 1;
        continue;
      }
      if (text[i] === "%") return i;
    }
    return -1;
  }

  /** Index of the } that closes the { at openIndex, or -1 (also -1 if an unescaped % comes first). */
  function matchBrace(text, openIndex) {
    let depth = 0;
    for (let i = openIndex; i < text.length; i++) {
      const ch = text[i];
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === "%") return -1;
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  // ── The snippet ───────────────────────────────────────────────────────────

  /**
   * The finding's line with `radius` lines either side, clipped at the ends of
   * the file, each prefixed with its line number. Comments stay; nothing else
   * is added or removed.
   *
   * @param {string} sourceText
   * @param {number} line - 1-based
   * @param {number} [radius]
   * @returns {{startLine:number,endLine:number,line:number,lineText:string,text:string}|null}
   */
  function snippet(sourceText, line, radius) {
    const reach = typeof radius === "number" ? radius : CONTEXT_LINES;
    const lines = splitLines(sourceText);
    if (!Number.isInteger(line) || line < 1 || line > lines.length) return null;
    const start = Math.max(1, line - reach);
    const end = Math.min(lines.length, line + reach);
    const width = String(end).length;
    const out = [];
    for (let n = start; n <= end; n++) {
      out.push(String(n).padStart(width, " ") + " | " + lines[n - 1]);
    }
    return { startLine: start, endLine: end, line: line, lineText: lines[line - 1], text: out.join("\n") };
  }

  // ── The document's own context (step 6d) ──────────────────────────────────

  /** The most characters of context sent beside the snippet. Caption and headings are never trimmed to fit. */
  const CONTEXT_MAX_CHARS = 3000;
  /** A paragraph is cut to fit only if at least this much of it would stay; otherwise it is dropped whole. */
  const CONTEXT_MIN_KEEP_CHARS = 80;
  const CONTEXT_CUT_MARK = " ...";
  /** Environments whose contents never travel: an exam's worked answer. The checker knows none, so this list is this file's own. */
  const ANSWER_ENVIRONMENTS = Object.freeze(["solution", "answer", "markscheme"]);
  const SECTION_COMMANDS = Object.freeze(["chapter", "section", "subsection", "subsubsection", "paragraph", "subparagraph"]);
  const STRUCTURAL_LINE = /^[ \t]*\\(?:chapter|section|subsection|subsubsection|paragraph|subparagraph|maketitle|label)\b.*$/gm;

  function oneLine(text) {
    return String(text).replace(/\s+/g, " ").trim();
  }

  /** The text with every character except line breaks turned into a space, so offsets stay put. */
  function blankRange(text, from, to) {
    return text.slice(0, from) + text.slice(from, to).replace(/[^\n]/g, " ") + text.slice(to);
  }

  function blankMatches(text, regex) {
    return text.replace(regex, function (found) {
      return found.replace(/[^\n]/g, " ");
    });
  }

  /** The source with comments removed line by line (same number of lines). */
  function withoutComments(sourceText) {
    return splitLines(sourceText)
      .map(function (raw) {
        const pct = firstUnescapedPercent(raw);
        return pct === -1 ? raw : raw.slice(0, pct);
      })
      .join("\n");
  }

  /** The braced argument of the first \command{...} at or after `from`: {text, index, end} or null. */
  function bracedAfter(clean, commandPattern, from) {
    const re = new RegExp(commandPattern + "(?![A-Za-z])\\*?\\s*(?:\\[[^\\]]*\\])?\\s*\\{", "g");
    re.lastIndex = from;
    const found = re.exec(clean);
    if (!found) return null;
    const open = found.index + found[0].length - 1;
    const close = matchBrace(clean, open);
    if (close === -1) return null;
    return { text: oneLine(clean.slice(open + 1, close)), index: found.index, end: close + 1 };
  }

  /** The figure environment holding `offset`, or null. */
  function figureAround(clean, offset) {
    const begin = /\\begin\{figure\*?\}/g;
    let last = null;
    let found;
    while ((found = begin.exec(clean)) && found.index < offset) last = found;
    if (!last) return null;
    const end = /\\end\{figure\*?\}/g;
    end.lastIndex = last.index;
    const closed = end.exec(clean);
    if (!closed || closed.index < offset) return null;
    return { start: last.index, end: closed.index + closed[0].length };
  }

  function escapeRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /** Paragraphs of what is left after blanking: runs of non-blank lines, each with its offsets. */
  function paragraphsOf(working) {
    const out = [];
    let offset = 0;
    let current = null;
    working.split("\n").forEach(function (line) {
      if (line.trim() === "") {
        if (current) out.push(current);
        current = null;
      } else if (current) {
        current.end = offset + line.length;
        current.raw += "\n" + line;
      } else {
        current = { start: offset, end: offset + line.length, raw: line };
      }
      offset += line.length + 1;
    });
    if (current) out.push(current);
    return out.map(function (p) {
      return { start: p.start, end: p.end, text: oneLine(p.raw) };
    });
  }

  /** Cuts `text` by `over` characters: the start is kept for a far paragraph, the end for the one before the picture. */
  function cutToFit(text, over, keepEnd) {
    const keep = text.length - over - CONTEXT_CUT_MARK.length;
    if (keep < CONTEXT_MIN_KEEP_CHARS) return "";
    return keepEnd ? CONTEXT_CUT_MARK.trimStart() + " " + text.slice(text.length - keep) : text.slice(0, keep).trimEnd() + CONTEXT_CUT_MARK;
  }

  function assembleContext(p) {
    const lines = [];
    if (p.title) lines.push("Document title: " + p.title);
    if (p.headings.length) lines.push("Sections containing the picture: " + p.headings.join(" > "));
    if (p.caption) lines.push("Caption: " + p.caption);
    if (p.label) lines.push("Label: " + p.label);
    if (p.before) lines.push("Paragraph before the picture: " + p.before);
    if (p.after) lines.push("Paragraph after the picture: " + p.after);
    p.cited.forEach(function (c) {
      lines.push("Paragraph that refers to the picture: " + c);
    });
    return lines.join("\n");
  }

  /**
   * The document's own context for the \includegraphics on `line`: its title,
   * the headings that contain it, its caption and label, the paragraph before
   * and after, and any paragraph that cites its label. Comments, other figures
   * and answer environments are left out. Capped at CONTEXT_MAX_CHARS, trimming
   * the far paragraphs first (cited, then after, then before); the title,
   * headings, caption and label are never trimmed.
   *
   * @param {string} sourceText
   * @param {number} line - 1-based
   * @returns {{text:string, parts:object, trimmed:string[], length:number, overCap:boolean}|null}
   */
  function buildContext(sourceText, line) {
    const lines = splitLines(sourceText);
    if (!Number.isInteger(line) || line < 1 || line > lines.length) return null;
    const clean = withoutComments(sourceText);
    const cleanLines = clean.split("\n");
    let lineStart = 0;
    for (let i = 0; i < line - 1; i++) lineStart += cleanLines[i].length + 1;
    const lineEnd = lineStart + cleanLines[line - 1].length;
    const figure = figureAround(clean, lineStart) || { start: lineStart, end: lineEnd };

    const parts = { title: "", headings: [], caption: "", label: "", before: "", after: "", cited: [] };
    const title = bracedAfter(clean, "\\\\title", 0);
    if (title) parts.title = title.text;

    const upTo = clean.slice(0, figure.start);
    const headingRe = new RegExp("\\\\(" + SECTION_COMMANDS.join("|") + ")(?![A-Za-z])\\*?\\s*(?:\\[[^\\]]*\\])?\\s*\\{", "g");
    let stack = [];
    let found;
    while ((found = headingRe.exec(upTo))) {
      const open = found.index + found[0].length - 1;
      const close = matchBrace(upTo, open);
      if (close === -1) continue;
      const level = SECTION_COMMANDS.indexOf(found[1]);
      stack = stack.filter(function (h) {
        return h.level < level;
      });
      stack.push({ level: level, text: oneLine(upTo.slice(open + 1, close)) });
    }
    parts.headings = stack.map(function (h) {
      return h.text;
    });

    const inside = clean.slice(figure.start, figure.end);
    const caption = bracedAfter(inside, "\\\\caption", 0);
    const label = bracedAfter(inside, "\\\\label", 0);
    if (caption) parts.caption = caption.text;
    if (label) parts.label = label.text;

    let working = clean;
    const documentStart = /\\begin\{document\}/.exec(working);
    if (documentStart) working = blankRange(working, 0, documentStart.index + documentStart[0].length);
    const documentEnd = /\\end\{document\}/.exec(working);
    if (documentEnd) working = blankRange(working, documentEnd.index, working.length);
    working = blankMatches(working, /\\begin\{figure\*?\}[\s\S]*?\\end\{figure\*?\}/g);
    ANSWER_ENVIRONMENTS.forEach(function (name) {
      working = blankMatches(working, new RegExp("\\\\begin\\{" + name + "\\*?\\}[\\s\\S]*?\\\\end\\{" + name + "\\*?\\}", "g"));
    });
    working = blankRange(working, figure.start, figure.end);
    working = blankMatches(working, STRUCTURAL_LINE);

    const paragraphs = paragraphsOf(working);
    let beforeP = null;
    let afterP = null;
    paragraphs.forEach(function (p) {
      if (p.end <= figure.start) beforeP = p;
      else if (p.start >= figure.end && !afterP) afterP = p;
    });
    if (beforeP) parts.before = beforeP.text;
    if (afterP) parts.after = afterP.text;
    if (parts.label) {
      const cites = new RegExp("\\\\(?:auto)?ref\\s*\\{" + escapeRegex(parts.label) + "\\}");
      paragraphs.forEach(function (p) {
        if (p === beforeP || p === afterP) return;
        if (cites.test(p.text)) parts.cited.push(p.text);
      });
    }

    const trimmed = [];
    let text = assembleContext(parts);
    const trimOrder = parts.cited
      .map(function (_, i) {
        return { name: "cited" + (i + 1), get: () => parts.cited[i], set: (v) => (parts.cited[i] = v), keepEnd: false };
      })
      .reverse()
      .concat([
        { name: "after", get: () => parts.after, set: (v) => (parts.after = v), keepEnd: false },
        { name: "before", get: () => parts.before, set: (v) => (parts.before = v), keepEnd: true },
      ]);
    trimOrder.forEach(function (item) {
      const over = text.length - CONTEXT_MAX_CHARS;
      if (over <= 0 || item.get() === "") return;
      const cut = cutToFit(item.get(), over, item.keepEnd);
      trimmed.push(item.name + (cut === "" ? " dropped" : " cut"));
      item.set(cut);
      parts.cited = parts.cited.filter(function (c) {
        return c !== "";
      });
      text = assembleContext(parts);
    });
    return { text: text, parts: parts, trimmed: trimmed, length: text.length, overCap: text.length > CONTEXT_MAX_CHARS };
  }

  // ── Heading levels the document class supports ────────────────────────────

  /** The sectioning commands, level 1 first, for the document's class. */
  function headingCommands(sourceText) {
    const lines = splitLines(sourceText);
    for (const raw of lines) {
      const pct = firstUnescapedPercent(raw);
      const code = pct === -1 ? raw : raw.slice(0, pct);
      const match = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/.exec(code);
      if (match) {
        return CHAPTER_CLASSES.indexOf(match[1].trim()) !== -1 ? COMMANDS_WITH_CHAPTER : COMMANDS_WITHOUT_CHAPTER;
      }
    }
    return COMMANDS_WITHOUT_CHAPTER;
  }

  // ── Which findings get a Draft button (D-53) ──────────────────────────────

  /**
   * @param {{rule:number}} finding
   * @param {string} lineText - the source line the finding points at
   * @returns {"heading"|"alt"|null}
   */
  function draftKindFor(finding, lineText) {
    if (!finding || typeof lineText !== "string") return null;
    if (finding.rule === RULE.HEADINGS) {
      // The "no \title or \maketitle" finding sits on \begin{document}: no styled text to judge.
      return /\\begin\{document\}/.test(lineText) ? null : KIND.HEADING;
    }
    if (finding.rule === RULE.ALT_TEXT) {
      const info = scanGraphics(lineText);
      return info && info.count === 1 ? KIND.ALT : null;
    }
    return null;
  }

  // ── The prompts ───────────────────────────────────────────────────────────

  /**
   * Alt-text rules copied as text from the Image Describer (step 6c, 3 December 2026).
   * Copied, never loaded: this page must not depend on another tool's load order.
   * A dev guard (testing/prove-alt-prompt.mjs) reads each source passage and fails
   * if a sentence below no longer appears in it, so a later Image Describer change shows up.
   *   alt-text section: image-describer/prompts/prompt-image-description.txt lines 59 to 65
   *   writing guide:    image-describer/prompts/prompt-writing-guide.txt lines 12 to 15
   * The long-description, title and markdown rules are left out: they do not apply to an alt key.
   */
  const ALT_RULES_COPIED = Object.freeze([
    Object.freeze({ source: "image-describer/prompts/prompt-image-description.txt", lines: "59-65", text: "Maximum two sentences." }),
    Object.freeze({
      source: "image-describer/prompts/prompt-image-description.txt",
      lines: "59-65",
      text: "State only what the picture plainly shows: what it is, who or what is in it, to whom, when and where, wherever the picture itself says so. Do not claim that it is important or significant, and do not say what it provides insight into, highlights or illustrates. A second sentence, where you use one, gives one more plainly shown fact.",
    }),
    Object.freeze({ source: "image-describer/prompts/prompt-image-description.txt", lines: "59-65", text: "This text must work standalone when an image fails to load." }),
    Object.freeze({ source: "image-describer/prompts/prompt-writing-guide.txt", lines: "12-15", text: "Eliminate filler words: very, really, just, quite, somewhat, rather, basically." }),
    Object.freeze({
      source: "image-describer/prompts/prompt-writing-guide.txt",
      lines: "12-15",
      text: 'Never open with "The image shows": do not begin a sentence with "The image", "This image", "The picture" or "This picture", and do not call the thing you are describing "the image" or "the picture". Name what it is, or start with what is in it.',
    }),
    Object.freeze({
      source: "image-describer/prompts/prompt-writing-guide.txt",
      lines: "12-15",
      text: "Write directly: state each fact plainly, in as few words as it needs. Leave out lead-ins and scene-setting that carry no fact.",
    }),
  ]);

  /**
   * Rules copied as text from the Image Describer's full prompt for step 6d.
   * Same arrangement and the same drift guard as ALT_RULES_COPIED.
   *   image-describer/prompts/prompt-image-description.txt line 15 (step 7, "Consider the educational purpose")
   *   image-describer/prompts/prompt-image-description.txt line 28 (self-check 4, "Describe appearance before function")
   */
  const ALT_CONTEXT_COPIED = Object.freeze([
    Object.freeze({ source: "image-describer/prompts/prompt-image-description.txt", lines: "28-28", text: "Describe appearance before function" }),
    Object.freeze({
      source: "image-describer/prompts/prompt-image-description.txt",
      lines: "28-28",
      text: "For any visual feature whose meaning depends on domain knowledge (e.g., clear zones on plates, colour gradients on maps, shading in diagrams), first describe its visual appearance (colour, tone, texture, size), then — and only then — state what it represents. Do not skip straight to the functional interpretation.",
    }),
    Object.freeze({ source: "image-describer/prompts/prompt-image-description.txt", lines: "15-15", text: "Why has this image been included in the course material?" }),
  ]);

  const PROMPTS = Object.freeze({
    // The alt prompt that adds the document's own context (step 6d): the exam-answer rule first, then the context rules.
    altContext: Object.freeze({
      usesContext: true,
      system:
        "You write alternative text for pictures in LaTeX documents, for readers who cannot see them. " +
        "Reply with one JSON object and nothing else: no prose, no code fence.",
      task:
        "Below are details from a LaTeX document (its title, the sections the picture sits in, its caption and nearby text), then numbered lines from the file, then one picture. " +
        "A checker flagged the \\includegraphics line because it has no alt text. " +
        "Write concise alt text for the HTML alt attribute, in at most two sentences.\n\n" +
        "First rule: never give away an answer to any question in the text. If the text asks a question that the picture answers, describe the picture and do not state the answer.\n\n" +
        "- Say what the picture is and what it shows in the document's own terms, wherever the picture or the surrounding text says so.\n" +
        "- Use the text's names for things: if the text says the figure shows the first law of thermodynamics, say so. If the text does not say what the picture is for, describe what is plainly shown.\n" +
        "- " + ALT_CONTEXT_COPIED[0].text + ": " + ALT_CONTEXT_COPIED[1].text + "\n" +
        "- Ask yourself: " + ALT_CONTEXT_COPIED[2].text + " Where the text says why, use its words.\n" +
        "- " + ALT_RULES_COPIED[1].text + "\n\n" +
        "Do not mention the file name and do not begin with 'Image of' or 'Picture of'.",
      shape: 'Reply exactly in this shape: {"alt": "your description"}.',
    }),
    // The alt prompt with the Image Describer's rules (step 6c). Compared with `alt` before one is kept.
    altRules: Object.freeze({
      system:
        "You write alternative text for pictures in LaTeX documents, for readers who cannot see them. " +
        "Reply with one JSON object and nothing else: no prose, no code fence.",
      task:
        "Below are numbered lines from a LaTeX file, then one picture. A checker flagged the \\includegraphics line because it has no alt text. " +
        "Write concise alt text for the HTML alt attribute.\n\n" +
        ALT_RULES_COPIED.map(function (rule) {
          return "- " + rule.text;
        }).join("\n") +
        "\n\nAlso: never give away an answer to any question in the text. " +
        "Do not mention the file name and do not begin with 'Image of' or 'Picture of'.",
      shape: 'Reply exactly in this shape: {"alt": "your description"}.',
    }),
    heading: Object.freeze({
      system:
        "You help make LaTeX documents accessible. You give a judgement only and never rewrite the document. " +
        "Reply with one JSON object and nothing else: no prose, no code fence.",
      task:
        "Below are numbered lines from a LaTeX file. A checker flagged one line because styled text sits alone on it, " +
        "which may be a heading. Decide whether that line is a heading in the document's structure, and if so which level.",
      shape:
        'Reply exactly in this shape: {"isHeading": true or false, "level": a whole number from 1 to LEVELCOUNT, or null}. ' +
        "level must be null when isHeading is false.",
    }),
    alt: Object.freeze({
      system:
        "You write alternative text for pictures in LaTeX documents, for readers who cannot see them. " +
        "Reply with one JSON object and nothing else: no prose, no code fence.",
      task:
        "Below are numbered lines from a LaTeX file, then one picture. A checker flagged the \\includegraphics line because it has no alt text. " +
        "Describe what the picture shows in at most two sentences. Never give away an answer to any question in the text. " +
        "Do not mention the file name and do not begin with 'Image of' or 'Picture of'.",
      shape: 'Reply exactly in this shape: {"alt": "your description"}.',
    }),
  });

  /**
   * The system and user text for one request.
   *
   * @param {"heading"|"alt"} kind
   * @param {{snippet:{text:string}, line:number, commands?:string[]}} input
   * @returns {{system:string, user:string, instruction:string, fromFile:string}|null}
   *   `system` and `user` are what is sent. `instruction` (the system text, the task and the reply
   *   shape) and `fromFile` (the flagged line, the levels, the context and the numbered lines) are the
   *   same words split for display, so the confirm view can fold away the first (D-67).
   */
  function buildPrompt(kind, input) {
    // input.promptSet names another prompt of the same kind (the 6c and 6d comparisons). Since D-61 the page sets "altContext" for alt drafts; a call with no promptSet still gets the plain `alt` prompt.
    const named = kind === KIND.ALT && input && (input.promptSet === "altRules" || input.promptSet === "altContext");
    const set = PROMPTS[named ? input.promptSet : kind];
    if (!set || !input || !input.snippet) return null;
    const parts = [set.task, "", "The flagged line is line " + input.line + ".", ""];
    // What comes from the person's own file (shown open on the confirm view) and what is the same for
    // every request (the instruction, shown folded away, D-67). The text SENT is `user` and is unchanged:
    // `fromFile` and `instruction` are two views of the same words, so nothing sent is hidden.
    const fromFile = ["The flagged line is line " + input.line + "."];
    let shape = set.shape;
    if (kind === KIND.HEADING) {
      const commands = input.commands || COMMANDS_WITHOUT_CHAPTER;
      const levels =
        "Levels: " +
        commands
          .map(function (c, i) {
            return i + 1 + " = \\" + c;
          })
          .join(", ") +
        ".";
      parts.push(levels, "");
      fromFile.push("", levels);
      shape = set.shape.replace("LEVELCOUNT", String(commands.length));
      parts.push(shape);
    } else {
      parts.push(shape);
      if (set.usesContext) {
        const context = input.context || "(none found)";
        parts.push("", "Context from the document:", context);
        fromFile.push("", "Context from the document:", context);
      }
    }
    parts.push("", "Lines:", input.snippet.text);
    fromFile.push("", "Lines:", input.snippet.text);
    return {
      system: set.system,
      user: parts.join("\n"),
      instruction: [set.system, set.task, shape].join("\n\n"),
      fromFile: fromFile.join("\n"),
    };
  }

  // ── Reading a reply ───────────────────────────────────────────────────────

  function sameKeys(object, expected) {
    const keys = Object.keys(object).sort();
    const want = expected.slice().sort();
    return keys.length === want.length && keys.every(function (k, i) {
      return k === want[i];
    });
  }

  function refuse(reason, detail) {
    logWarn("No draft: " + reason, detail === undefined ? "" : detail);
    return { ok: false, reason: reason };
  }

  /**
   * Accepts only the fixed JSON shape, whole and on its own. Prose round the
   * JSON, a code fence, extra keys, a wrong type: all "no draft".
   *
   * @param {"heading"|"alt"} kind
   * @param {*} replyText
   * @param {number} [maxLevel] - how many levels the document class has (heading only)
   * @returns {{ok:true,isHeading?:boolean,level?:number|null,alt?:string}|{ok:false,reason:string}}
   */
  function parseReply(kind, replyText, maxLevel) {
    if (typeof replyText !== "string" || replyText.trim() === "") return refuse("empty");
    let data;
    try {
      data = JSON.parse(replyText.trim());
    } catch (error) {
      return refuse("not-json", replyText.slice(0, 80));
    }
    if (data === null || typeof data !== "object" || Array.isArray(data)) return refuse("wrong-shape");

    if (kind === KIND.HEADING) {
      if (!sameKeys(data, HEADING_REPLY_KEYS)) return refuse("wrong-shape");
      if (typeof data.isHeading !== "boolean") return refuse("wrong-shape");
      if (data.isHeading === false) {
        if (data.level !== null) return refuse("wrong-shape");
        return { ok: true, isHeading: false, level: null };
      }
      const top = typeof maxLevel === "number" ? maxLevel : COMMANDS_WITHOUT_CHAPTER.length;
      if (!Number.isInteger(data.level) || data.level < 1 || data.level > top) return refuse("level-out-of-range", data.level);
      return { ok: true, isHeading: true, level: data.level };
    }

    if (kind === KIND.ALT) {
      if (!sameKeys(data, ALT_REPLY_KEYS)) return refuse("wrong-shape");
      if (typeof data.alt !== "string") return refuse("wrong-shape");
      const alt = data.alt.replace(/\s+/g, " ").trim();
      if (alt === "") return refuse("empty");
      if (alt.length > MAX_ALT_CHARS) return refuse("too-long", alt.length);
      if (/[\u0000-\u001F\u007F]/.test(alt)) return refuse("control-characters");
      return { ok: true, alt: alt };
    }

    return refuse("unknown-kind", kind);
  }

  // ── Rule 2: lifting the heading text, building and checking the line ──────

  /** The wrapper tokens a heading line may carry round its text. Used by the text check. */
  const WRAPPER_TOKENS = new RegExp(
    "\\\\\\\\|\\\\begin\\{center\\}|\\\\end\\{center\\}|\\\\textbf(?![A-Za-z])|\\\\par(?![A-Za-z])|\\\\(?:" +
      STYLE_COMMANDS.join("|") +
      ")(?![A-Za-z])|[{}\\s]",
    "g",
  );

  /**
   * The text of a styled heading line, or null where it cannot be lifted with
   * confidence. Understands \textbf{...} and {\bfseries\large ...}, optionally
   * inside \begin{center}...\end{center}, optionally followed by \\ or \par
   * and a % comment.
   *
   * @param {string} lineText
   * @returns {{text:string, comment:string}|null}
   */
  function liftHeading(lineText) {
    let core = String(lineText);
    let comment = "";
    const pct = firstUnescapedPercent(core);
    if (pct !== -1) {
      comment = core.slice(pct).trim();
      core = core.slice(0, pct);
    }
    core = core.trim();
    core = core.replace(/^\\begin\{center\}\s*/, "").replace(/\s*\\end\{center\}$/, "");
    core = core.replace(/(?:\s*(?:\\\\|\\par(?![A-Za-z])))+$/, "").trim();
    if (core === "") return null;

    let inner = null;
    const bold = /^\\textbf\s*\{/.exec(core);
    if (bold) {
      const open = bold[0].length - 1;
      if (matchBrace(core, open) !== core.length - 1) return null;
      inner = core.slice(bold[0].length, core.length - 1);
    } else if (core[0] === "{") {
      if (matchBrace(core, 0) !== core.length - 1) return null;
      inner = core.slice(1, core.length - 1);
      let styles = 0;
      for (;;) {
        const style = /^\s*\\([A-Za-z]+)(?![A-Za-z])\s*/.exec(inner);
        if (!style || STYLE_COMMANDS.indexOf(style[1]) === -1) break;
        inner = inner.slice(style[0].length);
        styles += 1;
      }
      if (styles === 0) return null;
    } else {
      return null;
    }

    const text = inner.trim();
    if (text === "") return null;
    if (/\\\\/.test(text)) return null; // a line break inside the heading: not confident
    return { text: text, comment: comment };
  }

  /**
   * The corrected line for a heading draft.
   *
   * @param {string} lineText - the source line
   * @param {number} level - 1-based index into `commands`
   * @param {string[]} commands - headingCommands()
   * @returns {{status:"line",line:string,command:string}|{status:"level-only",command:string}|{status:"refused",reason:string}}
   */
  function buildHeadingLine(lineText, level, commands) {
    const command = commands[level - 1];
    if (!command) return { status: "refused", reason: "level-out-of-range" };
    const lifted = liftHeading(lineText);
    if (!lifted) return { status: "level-only", command: command };
    const indent = /^\s*/.exec(lineText)[0];
    const line = indent + "\\" + command + "{" + lifted.text + "}" + (lifted.comment ? " " + lifted.comment : "");
    return { status: "line", line: line, command: command };
  }

  /**
   * The text check for rule 2. Does NOT use liftHeading: it finds the built
   * line's argument verbatim in the source line and requires that only
   * wrapper tokens are left once it is taken out. A changed or lost character
   * of wording or maths leaves something behind (or is not found) and fails.
   *
   * @returns {boolean}
   */
  function checkHeadingLine(lineText, builtLine, commands) {
    const head = /^\s*\\([A-Za-z]+)\{/.exec(builtLine);
    if (!head || (commands || COMMANDS_WITH_CHAPTER).indexOf(head[1]) === -1) return false;
    const open = head[0].length - 1;
    const close = matchBrace(builtLine, open);
    if (close === -1) return false;
    const argument = builtLine.slice(open + 1, close);
    if (argument === "") return false;

    const afterBuilt = builtLine.slice(close + 1);
    const builtPct = firstUnescapedPercent(afterBuilt);
    if (afterBuilt.slice(0, builtPct === -1 ? afterBuilt.length : builtPct).trim() !== "") return false;
    const builtComment = builtPct === -1 ? "" : afterBuilt.slice(builtPct).trim();
    const sourcePct = firstUnescapedPercent(lineText);
    const sourceComment = sourcePct === -1 ? "" : lineText.slice(sourcePct).trim();
    if (builtComment !== sourceComment) return false;

    const sourceCode = sourcePct === -1 ? lineText : lineText.slice(0, sourcePct);
    let from = sourceCode.indexOf(argument);
    while (from !== -1) {
      const leftover = (sourceCode.slice(0, from) + sourceCode.slice(from + argument.length)).replace(WRAPPER_TOKENS, "");
      if (leftover === "") return true;
      from = sourceCode.indexOf(argument, from + 1);
    }
    return false;
  }

  /**
   * One call for the page: parsed heading reply to what to show.
   *
   * @returns {{status:"line",line:string,command:string}|{status:"level-only",command:string}|{status:"not-heading"}|{status:"refused",reason:string}}
   */
  function headingDraft(lineText, parsed, commands) {
    if (!parsed || !parsed.ok) return { status: "refused", reason: (parsed && parsed.reason) || "no-reply" };
    if (!parsed.isHeading) return { status: "not-heading" };
    const built = buildHeadingLine(lineText, parsed.level, commands);
    if (built.status !== "line") return built;
    if (!checkHeadingLine(lineText, built.line, commands)) {
      logWarn("Text check refused a heading line", { lineText: lineText, built: built.line });
      return { status: "refused", reason: "text-check" };
    }
    return built;
  }

  // ── Rule 12: the \includegraphics line ────────────────────────────────────

  /** Alt text with LaTeX's special characters spelled safely. One pass, so a replacement is never escaped again. */
  function escapeAlt(text) {
    let out = "";
    for (const ch of String(text)) {
      out += Object.prototype.hasOwnProperty.call(ALT_ESCAPES, ch) ? ALT_ESCAPES[ch] : ch;
    }
    return out;
  }

  /** Index of the ] that closes the [ at openIndex (braces inside are skipped), or -1. */
  function matchBracket(text, openIndex) {
    let depth = 0;
    for (let i = openIndex + 1; i < text.length; i++) {
      const ch = text[i];
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
      else if (ch === "]" && depth === 0) return i;
    }
    return -1;
  }

  /**
   * Where the first \includegraphics is on a line, and its optional argument.
   * `count` is how many there are (a comment's are not counted).
   *
   * @returns {{count:number,cmdEnd:number,optStart:number,optEnd:number}|null}
   */
  function scanGraphics(lineText) {
    const pct = firstUnescapedPercent(lineText);
    const code = pct === -1 ? lineText : lineText.slice(0, pct);
    const pattern = /\\includegraphics\*?/g;
    const first = pattern.exec(code);
    if (!first) return null;
    let count = 1;
    while (pattern.exec(code) !== null) count += 1;
    const cmdEnd = first.index + first[0].length;
    const after = /^\s*\[/.exec(code.slice(cmdEnd));
    if (!after) return { count: count, cmdEnd: cmdEnd, optStart: -1, optEnd: -1 };
    const optStart = cmdEnd + after[0].length - 1;
    const optEnd = matchBracket(code, optStart);
    if (optEnd === -1) return null;
    return { count: count, cmdEnd: cmdEnd, optStart: optStart, optEnd: optEnd };
  }

  /** The options split at commas outside braces, each with its start and end in `inner`. */
  function splitOptions(inner) {
    const pieces = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
      else if (ch === "," && depth === 0) {
        pieces.push({ start: start, end: i });
        start = i + 1;
      }
    }
    pieces.push({ start: start, end: inner.length });
    return pieces;
  }

  function isAltPiece(inner, piece) {
    return /^\s*alt\s*=/.test(inner.slice(piece.start, piece.end));
  }

  /**
   * A copy of the line with alt={...} added to its \includegraphics, or its
   * existing alt replaced. Refuses a line with no picture or more than one.
   *
   * @returns {{status:"line",line:string}|{status:"refused",reason:string}}
   */
  function buildAltLine(lineText, altText) {
    const info = scanGraphics(lineText);
    if (!info) return { status: "refused", reason: "no-picture" };
    if (info.count !== 1) return { status: "refused", reason: "more-than-one-picture" };
    const value = "{" + escapeAlt(altText) + "}";

    if (info.optStart === -1) {
      return { status: "line", line: lineText.slice(0, info.cmdEnd) + "[alt=" + value + "]" + lineText.slice(info.cmdEnd) };
    }

    const inner = lineText.slice(info.optStart + 1, info.optEnd);
    const pieces = splitOptions(inner);
    const existing = pieces.filter(function (p) {
      return isAltPiece(inner, p);
    })[0];
    let newInner;
    if (existing) {
      const equals = inner.indexOf("=", existing.start);
      const valueEnd = existing.start + inner.slice(existing.start, existing.end).replace(/\s+$/, "").length;
      newInner = inner.slice(0, equals + 1) + value + inner.slice(valueEnd);
    } else if (inner.trim() === "") {
      newInner = "alt=" + value;
    } else {
      newInner = inner.replace(/\s+$/, "") + ", alt=" + value;
    }
    return { status: "line", line: lineText.slice(0, info.optStart + 1) + newInner + lineText.slice(info.optEnd) };
  }

  /** The line with its first \includegraphics options taken out, for comparing what lies outside them. */
  function outsideOptions(lineText, info) {
    const resume = info.optEnd === -1 ? info.cmdEnd : info.optEnd + 1;
    return lineText.slice(0, info.cmdEnd) + "\u0000" + lineText.slice(resume);
  }

  /** The options other than alt, trimmed, in order. */
  function otherOptions(lineText, info) {
    if (info.optStart === -1) return [];
    const inner = lineText.slice(info.optStart + 1, info.optEnd);
    return splitOptions(inner)
      .filter(function (p) {
        return !isAltPiece(inner, p) && inner.slice(p.start, p.end).trim() !== "";
      })
      .map(function (p) {
        return inner.slice(p.start, p.end).trim();
      });
  }

  /**
   * The text check for rule 12: nothing outside the optional argument has
   * changed, the other options are as they were, and exactly one alt is set.
   *
   * @returns {boolean}
   */
  function checkAltLine(lineText, builtLine) {
    const before = scanGraphics(lineText);
    const after = scanGraphics(builtLine);
    if (!before || !after || before.count !== 1 || after.count !== 1) return false;
    if (outsideOptions(lineText, before) !== outsideOptions(builtLine, after)) return false;
    if (JSON.stringify(otherOptions(lineText, before)) !== JSON.stringify(otherOptions(builtLine, after))) return false;
    if (after.optStart === -1) return false;
    const inner = builtLine.slice(after.optStart + 1, after.optEnd);
    const alts = splitOptions(inner).filter(function (p) {
      return isAltPiece(inner, p);
    });
    if (alts.length !== 1) return false;
    const piece = inner.slice(alts[0].start, alts[0].end).trim();
    const open = piece.indexOf("{");
    return open !== -1 && /^alt\s*=\s*$/.test(piece.slice(0, open)) && matchBrace(piece, open) === piece.length - 1;
  }

  /**
   * One call for the page (and for the Edit box): alt text to the line to show.
   *
   * @returns {{status:"line",line:string,alt:string}|{status:"refused",reason:string}}
   */
  function altDraft(lineText, altText) {
    const alt = String(altText == null ? "" : altText).replace(/\s+/g, " ").trim();
    if (alt === "") return { status: "refused", reason: "empty" };
    const built = buildAltLine(lineText, alt);
    if (built.status !== "line") return built;
    if (!checkAltLine(lineText, built.line)) {
      logWarn("Text check refused an alt-text line", { lineText: lineText, built: built.line });
      return { status: "refused", reason: "text-check" };
    }
    return { status: "line", line: built.line, alt: alt };
  }

  // The picture commands of the old epsfig and epsf packages. \epsfig and \psfig take alt= inside their curly
  // brackets (built by the checker's own evidence, 4.72); \epsfbox and \epsffile take no options at all.
  const OLD_PICTURE_PATTERN = /\\(epsfig|psfig|epsfbox|epsffile)(?![A-Za-z@])/g;
  const OLD_KEY_COMMANDS = Object.freeze(["epsfig", "psfig"]);

  /**
   * The person's line with their alt text on its one old picture command (2.17), for them to copy. \epsfbox and
   * \epsffile become \includegraphics, which needs graphicx. Null when the line does not hold exactly one such
   * picture with its file or keys closed on that line.
   *
   * @returns {{line:string, needsGraphicx:boolean}|null}
   */
  function oldPictureLine(lineText, altText) {
    const alt = String(altText == null ? "" : altText).replace(/\s+/g, " ").trim();
    if (alt === "") return null;
    const pct = firstUnescapedPercent(lineText);
    const code = pct === -1 ? lineText : lineText.slice(0, pct);
    const found = Array.from(code.matchAll(OLD_PICTURE_PATTERN));
    if (found.length !== 1 || /\\includegraphics/.test(code)) return null;

    // Past any [ ] groups (a bounding box) to the { } that holds the keys or the file name.
    let from = found[0].index + found[0][0].length;
    for (let group = /^\s*\[/.exec(code.slice(from)); group; group = /^\s*\[/.exec(code.slice(from))) {
      const end = matchBracket(code, from + group[0].length - 1);
      if (end === -1) return null;
      from = end + 1;
    }
    const brace = /^\s*\{/.exec(code.slice(from));
    if (!brace) return null;
    const open = from + brace[0].length - 1;
    const close = matchBrace(code, open);
    if (close === -1) return null;
    const inner = code.slice(open + 1, close);
    const value = "{" + escapeAlt(alt) + "}";

    if (OLD_KEY_COMMANDS.indexOf(found[0][1]) !== -1) {
      if (/(^|,)\s*alt\s*=/.test(inner)) return null;
      const keys = inner.replace(/[\s,]+$/, "");
      return { line: lineText.slice(0, open + 1) + (keys ? keys + "," : "") + "alt=" + value + lineText.slice(close), needsGraphicx: false };
    }
    const file = inner.trim();
    if (!file) return null;
    return { line: lineText.slice(0, found[0].index) + "\\includegraphics[alt=" + value + "]{" + file + "}" + lineText.slice(close + 1), needsGraphicx: true };
  }

  /**
   * Roadmap 2.4d (D-60): a copy of the source that carries the alt text a person
   * confirmed, and nothing else. Each confirmed line goes through altDraft (the
   * same builder and text check the Draft button uses), so a line whose wording
   * or maths would change is refused and left exactly as it was. Lines keep
   * their own line endings. The string passed in is never changed.
   *
   * Two confirmations for one line: the later one wins.
   *
   * @param {string} sourceText
   * @param {Array<{line:number, alt:string}>} confirmations - line is 1-based
   * @returns {{source:string, applied:Array<{line:number,alt:string,before:string,after:string}>, refused:Array<{line:number,alt:string,reason:string,lineText:string}>}}
   */
  function applyConfirmedAlts(sourceText, confirmations) {
    const original = String(sourceText == null ? "" : sourceText);
    const list = Array.isArray(confirmations) ? confirmations : [];
    const result = { source: original, applied: [], refused: [] };
    if (list.length === 0) return result;

    // Even indexes are lines, odd indexes the line endings between them.
    const parts = original.split(/(\r\n|\r|\n)/);
    const lineCount = Math.floor(parts.length / 2) + 1;

    const byLine = new Map();
    list.forEach(function (item) {
      if (item) byLine.set(Number(item.line), item.alt);
    });
    const lines = Array.from(byLine.keys()).sort(function (a, b) {
      return a - b;
    });

    lines.forEach(function (line) {
      const alt = byLine.get(line);
      if (!Number.isInteger(line) || line < 1 || line > lineCount) {
        result.refused.push({ line: line, alt: String(alt), reason: "no-such-line", lineText: "" });
        return;
      }
      const index = (line - 1) * 2;
      const before = parts[index];
      const draft = altDraft(before, alt);
      if (draft.status !== "line") {
        result.refused.push({ line: line, alt: String(alt), reason: draft.reason, lineText: before });
        return;
      }
      parts[index] = draft.line;
      result.applied.push({ line: line, alt: draft.alt, before: before, after: draft.line });
    });

    result.source = parts.join("");
    return result;
  }

  /** The file name offered for the corrected copy: "paper.tex" gives "paper-alt-text.tex". */
  function correctedTexName(texName) {
    const last = String(texName || "").split(/[\\/]/).pop();
    const base = last.replace(/\.tex$/i, "");
    return (base || "document") + "-alt-text.tex";
  }

  logDebug("Drafts loaded");

  return {
    CONTEXT_LINES: CONTEXT_LINES,
    RULE: RULE,
    KIND: KIND,
    PROMPTS: PROMPTS,
    ALT_RULES_COPIED: ALT_RULES_COPIED,
    ALT_CONTEXT_COPIED: ALT_CONTEXT_COPIED,
    buildContext: buildContext,
    CONTEXT_MAX_CHARS: CONTEXT_MAX_CHARS,
    snippet: snippet,
    headingCommands: headingCommands,
    draftKindFor: draftKindFor,
    buildPrompt: buildPrompt,
    parseReply: parseReply,
    liftHeading: liftHeading,
    buildHeadingLine: buildHeadingLine,
    checkHeadingLine: checkHeadingLine,
    headingDraft: headingDraft,
    escapeAlt: escapeAlt,
    scanGraphics: scanGraphics,
    buildAltLine: buildAltLine,
    checkAltLine: checkAltLine,
    altDraft: altDraft,
    oldPictureLine: oldPictureLine,
    applyConfirmedAlts: applyConfirmedAlts,
    correctedTexName: correctedTexName,
  };
})();
