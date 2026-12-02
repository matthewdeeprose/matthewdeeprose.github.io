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

  /** "Possible slip: <what>. Check with the author." with one full stop between. */
  function wordsFor(item) {
    const what = oneLine(item.what).replace(/[.\s]+$/, "");
    return `${WORDS_PREFIX} ${what}. ${WORDS_SUFFIX}`;
  }

  /** The kept items as entries for the notes store (the shape stageNotesForStore builds). */
  function toEntries(kept) {
    return kept.map((item) => ({
      kind: NOTE_KIND,
      quote: item.quote,
      line: item.line,
      words: wordsFor(item),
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
      out.entries = toEntries(guard.kept);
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
    wordsFor,
    toEntries,
    estimateCost,
    runSlipCheck,
  });

  logInfo("Slip check ready");
})();
