/**
 * @fileoverview MathPix AI Enhancer - LLM Integration for OCR Enhancement
 * @module MathPixAIEnhancer
 * @version 1.0.0
 * @since Phase 7.1
 *
 * Integrates OpenRouter AI capabilities to enhance MathPix OCR output
 * by comparing source PDF with generated MMD and fixing recognition errors.
 *
 * @requires OpenRouterEmbed - Core API client (from openrouter-embed-core.js)
 * @requires EmbedFileUtils - File attachment utilities (from openrouter-embed-file.js)
 * @requires MathPixMMDPreview - MMD rendering for validation
 * @requires MathPixSessionRestorer - Session context access
 * @requires UniversalModal - Modal dialog system
 *
 * @accessibility WCAG 2.2 AA compliant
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
      console.error(`[AIEnhancer] ${message}`, ...args);
  }

  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[AIEnhancer] ${message}`, ...args);
  }

  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[AIEnhancer] ${message}`, ...args);
  }

  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[AIEnhancer] ${message}`, ...args);
  }

  /**
   * CK-28b: the open dialog that belongs to ONE enhancer modal.
   *
   * Try Again closes the old dialog and opens a new one. Modal.close() keeps
   * the old dialog in the tree for about 200 ms (motion allowed), longer than
   * the 50 ms openModal waits, so "the first dialog[open].universal-modal in
   * the document" was the OLD one: the footer went onto a dialog about to be
   * removed and the new dialog never got one (measured 3 November 2026, no
   * warning in the console). The Modal instance holds its dialog on `.modal`.
   * The document query stays as the fallback for a modal with no element.
   * A plain function and not a method, so a receiver that borrows
   * updateFooterButtons (the seam suite's probes do) still reaches it.
   *
   * @param {{modal?: HTMLDialogElement}|null} currentModal
   * @returns {HTMLDialogElement|null}
   */
  function ownOpenDialog(currentModal) {
    const own = currentModal && currentModal.modal;
    if (own && own.isConnected && own.matches("dialog[open].universal-modal")) {
      return own;
    }
    return document.querySelector("dialog[open].universal-modal");
  }

  // ============================================================================
  // CONFIGURATION CONSTANTS
  // ============================================================================

  // ============================================================================
  // CONFIGURATION
  // ============================================================================

  /**
   * AI Enhancer configuration constants
   */
  const AI_ENHANCER_CONFIG = {
    /**
     * Processing stages with progress percentages
     */
    PROCESSING_STAGES: {
      PREPARING: { text: "Preparing enhancement...", progress: 10 },
      ATTACHING: { text: "Attaching PDF document...", progress: 20 },
      ANALYSING: { text: "Analysing document...", progress: 35 },
      ENHANCING: { text: "Enhancing MMD content...", progress: 55 },
      VERIFYING: { text: "Verifying corrections...", progress: 75 },
      VALIDATING: { text: "Validating results...", progress: 90 },
      COMPLETE: { text: "Enhancement complete!", progress: 100 },
    },
    /**
     * Token estimation (approximate chars per token for MMD)
     */
    CHARS_PER_TOKEN: 4,

    /**
     * Path to prompts configuration file
     */
    PROMPTS_PATH: "mathpix-scripts/ai-enhancement/mathpix-ai-prompts.json",

    /**
     * The default provider id (EA-2c). Used as the key a LEGACY flat models
     * block is filed under, and as the fallback when ProviderSwitcher is not
     * on the page. It matches ProviderSwitcher's own DEFAULT_PROVIDER_ID; the
     * two are separate declarations because this module must work when the
     * switcher has not loaded.
     */
    DEFAULT_PROVIDER_ID: "openrouter",

    /**
     * WHICH PURPOSE THIS SEAM ASKS THE SHARED REGISTRY ABOUT (parcel I5-1).
     *
     * THE MAP THAT WAS HERE IS DELETED, NOT MOVED AND LEFT BESIDE ITS
     * REPLACEMENT. It read:
     *
     *     DEFAULT_BY_PROVIDER: Object.freeze({
     *       openrouter: "anthropic/claude-fable-5",
     *       "azure-openai": "azure-openai/gpt-5.6-sol",
     *     })
     *
     * and those two ids now live in `window.MathPixModelRegistry` under the
     * `mmd-correction` purpose, WITH the round that measured them and the date,
     * which a bare map could not carry. A second copy kept "for safety" is
     * exactly how the third copy drifts — and this lane has already paid for
     * that once, with a suite total stale by thirty-four across three parcels.
     *
     * THE IDS ARE UNCHANGED AND STILL MEASURED, NOT PREFERRED (AW-21,
     * 8 September 2026, five documents x five models x three runs).
     * `claude-fable-5` and `gpt-5.6-sol` lead on mean weighted score, on mean
     * net improvement and on the side-assist's blind reading, and they lead by
     * more than the within-model spread on most documents. The registry's own
     * entry carries that provenance; it is repeated here only so a reader of
     * this file is not sent elsewhere to learn that the value is measured.
     *
     * WHY THE PURPOSE IS A CONSTANT AND NOT A LITERAL AT THE CALL SITE. There
     * is one call site today and the registry refuses an unrecognised purpose,
     * so a typo would degrade this seam to "no model at all" rather than to a
     * wrong model — a loud failure, but one a named constant makes impossible.
     *
     * WHAT THE DELETED MAP HAD ITSELF REPLACED, kept because each was a real
     * defect and none of them should come back:
     *
     * 1. `FALLBACK_MODEL: "anthropic/claude-haiku-4.5"` — measured DEAD on
     *    8 September 2026 against comment-stripped source: exactly ONE
     *    occurrence in this file, its own declaration, and no reader anywhere
     *    in the tree. It named the model AW-21 ranked LAST of five.
     * 2. A constructor seed of the literal `"anthropic/claude-sonnet-4"`,
     *    which was the LIVE default and is in neither the prompts JSON nor any
     *    vision list.
     * 3. "Whichever entry the prompts JSON happens to list first with
     *    `recommended: true`" — a default decided by JSON key order rather
     *    than by evidence.
     *
     * A provider the registry does not recognise resolves to null rather than
     * borrowing another provider's id (AW-36, inherited by I5-1). That
     * behaviour is unchanged by the move: an unrecognised provider IS reachable
     * (`getActive()` returns any stored string verbatim, measured live at
     * AW-35), and the borrow sent an OpenRouter id on Foundry's behalf. The
     * alt-text adapter and the Context tab refuse in the same condition.
     */
    RECOMMENDATION_PURPOSE: "mmd-correction",

    /**
     * The one model whose pairing with the mistral-OCR engine is warned
     * against (ME-4, Phase 7.5J — critical failures on 3 of 4 documents).
     *
     * Hoisted to a named constant by AW-22 because `updateEngineWarning` now
     * matches on the MODEL ID rather than on a prompts-JSON key that no longer
     * exists for this model.
     */
    MISTRAL_OCR_WARNING_MODEL: "anthropic/claude-haiku-4.5",

    /**
     * Maximum output tokens for API response
     * Referenced by initialiseEmbed() — was previously undefined
     *
     * RAISED 8,192 → 32,768 on 7 September 2026 (parcel AW-18), on the AW-17
     * measurement and not on preference. AW-17 drove the same fixture through
     * `anthropic/claude-sonnet-5` at both ceilings: at 8,192 it returned
     * `finish_reason: "length"` with 8,192 completion tokens of which ALL 8,192
     * were reasoning, ZERO characters of content, three times, at $0.136 each;
     * at 32,768 it returned `stop` / `end_turn` having spent 13,082 reasoning
     * tokens — 60% more than the entire old ceiling — before writing its first
     * character, and produced a complete 5,493-character applied document for
     * $0.221. The three failures were structural, not bad luck.
     *
     * Capping the reasoning is a separate matter from this ceiling. AW-17
     * (7 September 2026) found at the wire that no reasoning option survived to
     * the request body. THAT IS NO LONGER TRUE (read again 30 November 2026,
     * NS-3c, from the request body captured at fetch with the host refused): the
     * correction's own send carries `reasoning: { enabled: true }` when the
     * option is on and no `reasoning` key when it is off (anthropic/claude-opus-5);
     * anthropic/claude-fable-5.1 carried `{ enabled: true, effort: "high" }` with
     * the option off as well. The slip check's send carries
     * `reasoning: { enabled: true, effort: "high" }` for both models. Both sends
     * carry `max_tokens: 32768`. The wire reads are in
     * .claude/measurements/ns-3c-after-the-slip-check/wire-probe.json.
     *
     * ONE CONSTANT FOR EVERY MODEL — Matthew's decision, 7 September 2026, in
     * preference to a per-model map. It plays two roles in `initialiseEmbed`'s
     * `Math.min(Math.max(scaled, FLOOR), modelMaxOutput)`: the FLOOR, and — via
     * `getModelMaxOutput`'s third source — the model CAP for any model the
     * prompts JSON and the registry are both silent about. Both move together.
     *
     * THE SAFETY NET IS AW-16, NOT THIS NUMBER. A raised ceiling makes a cut
     * reply less likely; it cannot make one impossible. `isIncompleteReply`
     * (~:346) still refuses to apply any reply below 0.94 of the original's
     * character length, so an overrun at 32,768 is refused and announced rather
     * than silently applied.
     *
     * WHAT THIS DOES NOT REACH — CORRECTED AT AW-36, AND THE OLD TEXT WAS
     * WRONG IN BOTH OF ITS NUMBERS. It read: "The six models named in
     * `mathpix-ai-prompts.json` each carry their own `maxTokens: 8192`, which
     * is source 1 of `getModelMaxOutput`'s ladder and therefore still caps them
     * at 8,192." Measured against the shipped file: it carries **four** model
     * entries (`openrouter.fable`, `.opus`, `.sonnet` and `azure-openai.sol`)
     * and **zero** occurrences of `maxTokens`. So source 1 of the ladder is
     * INERT today and nothing is capped at 8,192 — which is what guard row 51.8
     * already pins from the other side, by handing the ladder a synthetic map
     * that DOES carry the old cap and reading 8192 back. The ladder is alive;
     * it is the data that is silent. A prompts JSON that reintroduces
     * `maxTokens` would silently override this constant again.
     */
    MAX_OUTPUT_TOKENS: 32768,

    /**
     * Maximum PDF size for AI enhancement (bytes)
     * 20MB PDF → ~27MB base64 — within OpenRouter's 25MB upload limit
     * Bottleneck fixes in embed-core/client-stream/client-display
     * prevent browser freeze for payloads of this size
     */
    MAX_PDF_SIZE_FOR_ENHANCEMENT: 20 * 1024 * 1024, // 20MB

    /**
     * API request timeout in milliseconds
     * Large PDFs (10MB+) can take 2–3 minutes via native engine. M-10g: with
     * extended thinking on, capacitors runs took 209 to 264 s, so the limit
     * is 10 minutes.
     */
    API_TIMEOUT_MS: 600000, // 10 minutes

    /**
     * Parcel 38: the embed retry layer's attempt ceiling, named once so the
     * spoken cue and the configured limit cannot drift apart. Equal to the
     * embed's own default (DEFAULT_CONFIG.retry.maxRetries in
     * openrouter-embed-core.js). The retry's worst case (about 1 + 2 + 4 s of
     * backoff plus jitter) sits well inside API_TIMEOUT_MS.
     */
    EMBED_RETRY_MAX_ATTEMPTS: 3,

    /**
     * PDF processing engine for OpenRouter file-parser plugin
     *
     * Options:
     *   "auto"        – Let OpenRouter choose (no plugin sent)
     *   "native"      – Model processes PDF directly (token-based cost, free plugin)
     *   "mistral-ocr" — Mistral OCR ($2/1000 pages, best for scanned documents)
     *
     * NOTE: "pdf-text" was removed — it produces empty content for
     * mathematical/scientific PDFs, causing API errors.
     *
     */
    PDF_ENGINE: "native",

    /**
     * API parameters
     */
    API_PARAMS: {
      temperature: 0.3, // Low temperature for accuracy
      max_tokens: 8192, // Allow lengthy responses for full documents
    },
  };

  const PROMPT_VARIANT_STORAGE_KEY = "mathpix-ai-enhancer.promptVariantPath";

  // ============================================================================
  // MAIN CLASS
  // ============================================================================

  /**
   * MathPix AI Enhancer - LLM-powered OCR enhancement
   *
   * @class MathPixAIEnhancer
   * @since Phase 7.1
   *
   * @example
   * const enhancer = getMathPixAIEnhancer();
   * enhancer.openModal();
   */

  // M-5z: the two tails composeFailureLine can end on, and the test that picks one.
  // A whole-phrase, case-insensitive match on the message, so a provider's own
  // "try again" is covered as well as the two M-5y sentences, and "retry against"
  // is not.
  const FAILURE_TAIL_DEFAULT = "You can try again or close the dialog.";
  const FAILURE_TAIL_ALREADY_TRY_AGAIN = "You can also close the dialog.";
  const FAILURE_LINE_SAYS_TRY_AGAIN = /\btry again\b/i;

  /**
   * The ONE composition of the spoken failure line.
   *
   * EA-L2 (FIX-6): join, do not concatenate blindly. Several refusal constants
   * are whole SENTENCES ending in a full stop — NON_PDF_REFUSAL and
   * PROVIDER_REFUSAL both do — so appending ". You can try again" produced
   * "Choose a different model.. You can try again", heard at the 25 August 2026
   * listen. Trimming one trailing terminal mark fixes every such message rather
   * than this one, and leaves a message with no punctuation still correctly
   * terminated.
   *
   * EXTRACTED at EA-5 because the hoisted pre-flight speaks the same sentence
   * from the configuration state, and a second copy of this join is exactly how
   * the doubled full stop would come back.
   *
   * MODULE SCOPE, NOT A PROTOTYPE METHOD, and that is load-bearing rather than
   * stylistic. It was written as a method first, and every FIX-5b and FIX-5d row
   * went red: those drives call `proto.showError.call(stub, ...)` against PLAIN
   * OBJECT receivers, so `this._composeFailureLine` was undefined and showError
   * threw before reaching anything they assert. A pure function of its argument
   * has no business reading `this`, and keeping it off the receiver means no
   * caller can be surprised by what its receiver happens to inherit.
   *
   * @param {string} message the refusal or error, a sentence or a fragment
   * @returns {string} the line a person hears
   */
  function composeFailureLine(message) {
    const body = String(message).trim().replace(/[.!?]+$/, "");
    // M-5z: a message that already says "try again" must not be followed by a
    // second "try again" (heard at owed-listen row 74, 3 November 2026).
    const tail = FAILURE_LINE_SAYS_TRY_AGAIN.test(body)
      ? FAILURE_TAIL_ALREADY_TRY_AGAIN
      : FAILURE_TAIL_DEFAULT;
    return `Enhancement failed: ${body}. ${tail}`;
  }

  /**
   * The one sentence spoken when the run is refused because NO MODEL ID EXISTS
   * to assess (parcel RF-1).
   *
   * WHY IT IS A THIRD CONSTANT AND NOT A REUSE OF EITHER EXISTING ONE. Since
   * AW-36 `_defaultModelForProvider` returns null for a provider the shared
   * registry does not recognise rather than borrowing the OpenRouter default, so
   * `selectedModel` can legitimately be null. Both existing refusals then
   * MISDIRECT: `isModelPdfCapable(null)` returns false on its own non-string
   * guard, so the person was told "The selected model cannot read PDF files.
   * Choose a different model or provider." They go and choose a vision-capable
   * model, and it refuses again — the advice in the sentence cannot fix the
   * condition the sentence reports, because the condition is not about the
   * model they chose. It is that their PROVIDER has no default set up.
   *
   * WHY IT LIVES HERE AND NOT IN mathpix-model-capability.js. That module is
   * shared with the Image Describer and answers CAPABILITY questions about an
   * id in hand. This names an ENHANCER fact — that this seam could not resolve
   * a default for the active provider — and it is decided before any capability
   * authority is consulted. A capability module has no business holding it.
   *
   * MODULE SCOPE, and exposed as a STATIC below, for the same two reasons
   * `composeFailureLine` and `describeProviderFailure` are: both consumers (the
   * pre-flight at `_preflightRefusal` and the send boundary in
   * `initialiseEmbed`) read the static, so ONE patch inverts the product and the
   * seam rows together. An unpatchable seam is an unprovable one.
   *
   * It ends in a full stop, like its two siblings, and `composeFailureLine`
   * trims one terminal mark before appending, so the line a person hears is:
   *   Enhancement failed: No AI model is set up for the AI provider you have
   *   selected. You can try again or close the dialog.
   */
  const ABSENT_MODEL_REFUSAL =
    "No AI model is set up for the AI provider you have selected.";

  /**
   * Is this id unusable as a model id at all? (parcel RF-1)
   *
   * DELIBERATELY THE SAME SHAPE as the guard both capability predicates open
   * with — `!modelId || typeof modelId !== "string" || !modelId.trim()` in
   * `isModelPdfCapable` and `isModelProviderAvailable`. That is the whole point:
   * the set of ids this answers true for is exactly the set those two refuse on
   * their non-string guard, so every id that used to reach a MISDIRECTING
   * capability refusal now reaches the honest one, and no id that reaches a
   * capability answer on its merits is diverted.
   *
   * @param {*} modelId the resolved model id, which may be null
   * @returns {boolean} true when there is no id to assess
   */
  function isAbsentModelId(modelId) {
    return !modelId || typeof modelId !== "string" || !modelId.trim();
  }

  /**
   * Is the shared model registry MODULE absent from the page? (parcel WL-1,
   * 14 September 2026)
   *
   * WHY RF-1's PREDICATE IS NOT ENOUGH, AND THIS IS A DIFFERENT QUESTION.
   * `isAbsentModelId` asks whether there is an id to assess. With the registry
   * gone there IS one — `loadPromptConfiguration`'s ladder finds
   * `_defaultModelForProvider` null, the preferred-entry rung misses, and the
   * FIRST RECOMMENDED entry in the prompt config wins by JSON key order. So
   * `selectedModel` is a non-empty string, `isAbsentModelId` answers false,
   * RF-1's refusal never fires, and enhancement proceeds on a model nobody
   * measured, saying NOTHING. That fall-through is correct for its own
   * condition — a preferred id that is not in this provider's servable set —
   * and AW-36's comment on it is explicit that the rung must keep running. It
   * is left exactly as it was; this question is asked earlier instead.
   *
   * ITS OWN COPY, NOT A REACH INTO A SIBLING. `MathPixAltTextCloudAdapter`
   * exports an identical predicate, and it loads AFTER this file — so a
   * call-time read would resolve during a run. It is refused anyway: that
   * module belongs to the alt-text lane, nothing makes it a dependency of the
   * enhancer, and if it were absent this guard would vanish with it and the
   * defect would return silently. `mathpix-model-capability.js` was also
   * refused as a home, on RF-1's own boundary: every export there takes a model
   * id and answers about that id, and this takes nothing and asks about a
   * different module. There is no DATA here to drift, and a suite row compares
   * all three copies under both registry states.
   *
   * MODULE SCOPE and exposed as a STATIC below, for the same reason
   * `composeFailureLine` and `ABSENT_MODEL_REFUSAL` are: both consumers — the
   * pre-flight and the send boundary — read the static, so ONE patch inverts
   * the product and the seam rows together.
   *
   * Reached at CALL time and never captured.
   *
   * @returns {boolean} true when nothing on the page can answer a preference
   */
  function _modelRegistryIsAbsent() {
    const registry = window.MathPixModelRegistry;
    return !registry || typeof registry.recommendedModel !== "function";
  }

  /** Shown and spoken when a provider body names a rate limit (HTTP 429). */
  const PROVIDER_BUSY_LINE = "The AI service is busy right now";

  /** Shown and spoken when a braced message cannot be read as a JSON body. */
  const PROVIDER_ERROR_LINE = "The AI service returned an error";

  /** A status or code that means "rate limited", whichever name a provider uses. */
  const RATE_LIMIT_PATTERN = /429|rate_limit/i;

  /**
   * M-5y: the AI service's proxy cuts a request that gets no reply after 240
   * seconds (M-5w), and the browser then hands the page a bare fetch failure.
   * A failure at or after this many milliseconds is taken to be that cut: the
   * proxy limit less a margin for the clock starting a little after the send.
   */
  const PROXY_CUT_MIN_ELAPSED_MS = 230000;

  /** M-5y: shown and spoken when a fetch failure arrives at about the proxy's time limit. */
  const PROXY_CUT_LINE =
    "The AI service stopped after four minutes, which is its time limit. " +
    "Your document has not been changed. " +
    "Try again, or correct fewer pages at a time.";

  /** M-5y: shown and spoken when a fetch failure arrives sooner than that. */
  const SERVICE_UNREACHABLE_LINE =
    "The AI service could not be reached. Your document has not been changed. " +
    "Check your connection and try again.";

  /** The correction box's heading, as it is on screen. */
  const AI_BOX_TITLE = "Enhance MMD with AI";

  /** LT-15: why a run that was asked for did not start; the AI tab speaks these. */
  const ALREADY_RUNNING_LINE =
    "A correction is already running. Wait for it to finish, then press Run again.";
  const BOX_OPEN_LINE = `The ${AI_BOX_TITLE} box is open. Close it, then press Run again.`;

  /**
   * M-10g: models whose correction defaults to extended thinking ON until the
   * person chooses. Measured on Foundry gpt-6.1-sol (M-10d, M-10e): reasoning
   * kept the author's `0 \leq r<4` in 3 of 3 replies (1 of 5 off) at about
   * 20 to 40% more cost. M-10h2 (n=1 per fixture) added Fable 5.1: capacitors
   * F4/15 against F3/15 off, moderate 4/4 with the author's `<4` kept, about 2%
   * more cost, the same time. A later parcel adds a model here after testing it.
   */
  const REASONING_DEFAULT_ON_MODELS = Object.freeze([
    "azure-openai/gpt-6.1-sol",
    "anthropic/claude-fable-5.1",
    // MR-17 item 30 (22 December 2026): the newer versions, now the defaults.
    // Carried over from the two above, not tested.
    "azure-openai/gpt-6.2-sol",
    "anthropic/claude-fable-5.2",
  ]);

  /** CM-4: where the correction's saved preferences live. */
  const PREFS_KEY = "ai-enhance-preferences";

  /**
   * CM-4: every model the correction has ever selected by itself. Until CM-4
   * a save wrote the selected model even when the person had only changed the
   * engine, so a saved id from this list WITHOUT the `modelChosen` marker is
   * not a choice. Derived from history (.claude/measurements/cm-4-*).
   *
   * THE TWO CURRENT DEFAULTS ARE LISTED TOO, so that an automatic save made
   * before CM-4 does not stick when the default next moves. A new correction
   * default in the registry belongs here as well (a Stage 8 row holds this).
   */
  const AUTOMATIC_DEFAULT_MODELS = Object.freeze([
    "anthropic/claude-sonnet-4", // the constructor's seed, 20 April to 9 September 2026
    "anthropic/claude-haiku-4.5", // first recommended radio, 20 April to 9 September 2026
    "azure-openai/gpt-5.4-nano", // first recommended Foundry radio, 25 August to 9 September 2026
    "anthropic/claude-fable-5", // default, 9 September to 20 October 2026
    "azure-openai/gpt-5.6-sol", // Foundry default, 9 September to 20 October 2026
    "anthropic/claude-fable-5.1", // default, 20 October to 22 December 2026
    "azure-openai/gpt-6.1-sol", // Foundry default, 20 October to 22 December 2026
    "anthropic/claude-fable-5.2", // default for part of 22 December 2026
    "anthropic/claude-opus-5.6", // current default, from 22 December 2026
    "azure-openai/gpt-6.2-sol", // current Foundry default, from 22 December 2026
  ]);

  /** CM-4: the saved preferences object, or null. Reads only. */
  function readStoredPrefs(key) {
    try {
      const stored = localStorage.getItem(key);
      const prefs = stored ? JSON.parse(stored) : null;
      return prefs && typeof prefs === "object" ? prefs : null;
    } catch (error) {
      logWarn("Saved enhancer preferences could not be read:", error);
      return null;
    }
  }

  /** CM-4: the vision test the dialog's advanced list applies to a registry model. */
  function isVisionListed(model) {
    if (model.supportsImages === true) return true;
    if (model.capabilities?.includes("vision")) return true;
    if (model.capabilities?.includes("image")) return true;
    const id = (model.id || "").toLowerCase();
    return id.includes("vision") || id.includes("-v");
  }

  /** CM-4: is this id served by the ACTIVE provider? An absent facade is a page fault, so true. */
  function isServedByProvider(modelId) {
    const capability = window.MathPixContextAI;
    if (typeof capability?.isModelProviderAvailable !== "function") return true;
    return capability.isModelProviderAvailable(modelId);
  }

  /** CM-4: do the correction's menus offer this id on the active provider? */
  function isOfferedByMenus(modelId) {
    if (!isServedByProvider(modelId)) return false;
    const capability = window.MathPixContextAI;
    if (
      typeof capability?.isModelPdfCapable === "function" &&
      !capability.isModelPdfCapable(modelId)
    ) {
      return false;
    }
    const all = window.modelRegistry?.getAllModels?.() || [];
    return all.some((model) => model.id === modelId && isVisionListed(model));
  }

  /**
   * CM-4: THE ONE READER of the saved model choice, for the load and for the AI
   * tab. Needs no instance, creates nothing and writes nothing.
   *
   * @param {string} [key] - the preferences key
   * @returns {string|null} the chosen model id, or null to use the default
   */
  function readSavedModelChoice(key = PREFS_KEY) {
    const prefs = readStoredPrefs(key);
    const modelId = prefs?.model;
    if (typeof modelId !== "string" || !modelId) return null;
    if (
      prefs.modelChosen !== true &&
      AUTOMATIC_DEFAULT_MODELS.includes(modelId)
    ) {
      return null;
    }
    return isOfferedByMenus(modelId) ? modelId : null;
  }

  /**
   * M-10br-3: the constants behind the correction's cost RANGE. Each part of
   * the cost has a LOW and a HIGH bound taken from its own measured extremes
   * on the 13 correction cells; nothing is fitted. MEASURED on three document
   * families only (FEEG1050, kinetic, three exam sheets), on Fable 5.1 through
   * OpenRouter's `native` PDF path; not calibrated for Foundry or any other
   * model. Each rate is rounded OUTWARD to one decimal place.
   *   - PDF_TOKENS_PER_PAGE: M-10bi measured 1,578 to 1,590 prompt tokens a page.
   *   - PROMPT_CHARS_PER_TOKEN_LOW / _HIGH: M-10bs measured the real system plus
   *     user prompt at 2.013 (2021-22 exam, densest in LaTeX) to 2.678 (kinetic)
   *     characters a token. The LOW cost uses the highest rate (2.7), the HIGH
   *     cost the lowest (2.0). NOT AI_ENHANCER_CONFIG.CHARS_PER_TOKEN (4), which
   *     the other callers still use.
   *   - REPLY_CHARS_PER_TOKEN_LOW / _HIGH: M-10bn's compare.json gives the
   *     visible reply at 1.342 (2022-23 exam r2) to 1.799 (FEEG1050 r1) MMD
   *     characters a token, about 2.2 to 3.0 times the old chars / 4. The LOW
   *     cost uses the highest rate (1.8), the HIGH cost the lowest (1.3).
   *   - REASONING_LOW_MULTIPLE / REASONING_HIGH_MULTIPLE: reasoning tokens
   *     divided by the MMD's tokens (MMD chars / 4) across the 13 cells of
   *     M-10bn. Lowest 1.42, highest 5.46. Kept on that definition, since the
   *     multiples were measured on it.
   */
  const ESTIMATE_BOUNDS = Object.freeze({
    PDF_TOKENS_PER_PAGE: 1590,
    PROMPT_CHARS_PER_TOKEN_LOW: 2.7,
    PROMPT_CHARS_PER_TOKEN_HIGH: 2.0,
    REPLY_CHARS_PER_TOKEN_LOW: 1.8,
    REPLY_CHARS_PER_TOKEN_HIGH: 1.3,
    REASONING_LOW_MULTIPLE: 1.4,
    REASONING_HIGH_MULTIPLE: 5.5,
  });

  /**
   * M-10bt-2: the PDF writer the correction loads, at call time and only when
   * a trim is needed, so the request carries just the pages MathPix processed.
   * pdf-lib 1.17.1 (MIT) from cdnjs, a host the page already uses. The
   * integrity value is the SHA-384 of the 525,099 bytes M-10bt Part A measured
   * (SHA-256 0f9a5cad...694f), so a changed file fails closed.
   */
  const PDF_LIB_LOADER = Object.freeze({
    URL: "https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js",
    INTEGRITY:
      "sha384-weMABwrltA6jWR8DDe9Jp5blk+tZQh7ugpCsF3JwSA53WZM9/14PjS5LAJNHNjAI",
    GLOBAL_NAME: "PDFLib",
    TIMEOUT_MS: 20000,
  });

  /** M-10bt-2: the longest run of pages named one by one in the prompt sentence. */
  const MAX_LISTED_RUN = 2;

  /**
   * M-10bt-2: read the processed-pages string a person typed ("2-3", "all",
   * "1-5, 7, 10-12") into a sorted, de-duplicated list of 1-based page
   * numbers inside the document. Pure. Returns null (no trim) for "all", an
   * empty or unknown string or total, anything that does not parse, a range
   * that runs backwards, a page below 1, no page left after clamping, and a
   * range that covers the whole document.
   *
   * @param {*} range - the stored range string
   * @param {*} totalPages - the document's page count
   * @returns {number[]|null}
   */
  function parseProcessedPages(range, totalPages) {
    const total = Number(totalPages);
    if (!Number.isInteger(total) || total < 1) return null;
    if (typeof range !== "string" && typeof range !== "number") return null;

    const text = String(range).trim().replace(/\s*-\s*/g, "-");
    if (text === "" || text.toLowerCase() === "all") return null;

    const found = new Set();
    for (const token of text.split(/[\s,]+/)) {
      const single = /^(\d+)$/.exec(token);
      const span = /^(\d+)-(\d+)$/.exec(token);
      if (!single && !span) return null;

      const first = Number(single ? single[1] : span[1]);
      const last = Number(single ? single[1] : span[2]);
      if (first < 1 || last < first) return null;

      for (let page = first; page <= Math.min(last, total); page++) {
        found.add(page);
      }
    }

    const pages = Array.from(found).sort((a, b) => a - b);
    if (pages.length === 0 || pages.length === total) return null;
    return pages;
  }

  /**
   * M-10bt-2: the one sentence the correction's user prompt gains when the
   * attached PDF is trimmed. Says in plain words that the attachment holds
   * only the processed pages, in order, and which document page each
   * attached page is. Runs of three or more pages are given as a range.
   *
   * @param {number[]} pages - 1-based document pages, ascending
   * @returns {string}
   */
  function describeAttachedPages(pages) {
    const runs = [];
    for (const page of pages) {
      const run = runs[runs.length - 1];
      if (run && page === run.last + 1) run.last = page;
      else runs.push({ first: page, last: page });
    }

    const clauses = [];
    let attached = 1;
    for (const run of runs) {
      const length = run.last - run.first + 1;
      if (length > MAX_LISTED_RUN) {
        clauses.push(
          `its pages ${attached} to ${attached + length - 1} are pages ${run.first} to ${run.last} of the document`,
        );
      } else {
        for (let i = 0; i < length; i++) {
          clauses.push(`its page ${attached + i} is page ${run.first + i} of the document`);
        }
      }
      attached += length;
    }

    const list =
      clauses.length > 1
        ? `${clauses.slice(0, -1).join(", ")} and ${clauses[clauses.length - 1]}`
        : clauses[0];
    return `The attached PDF holds only the pages that were processed, in their original order, so ${list}, and the page numbers above refer to the document and not to the attachment.`;
  }

  /**
   * M-5y: the two browser wordings of "no response reached the page".
   * Chromium: `TypeError: Failed to fetch` (measured in M-5w). Firefox:
   * `TypeError: NetworkError when attempting to fetch resource.` — READ from
   * MDN, not measured here. Matched exactly so that every other message,
   * `network error` (a cut mid-stream) included, keeps today's wording.
   */
  const FETCH_FAILURE_MESSAGES = Object.freeze([
    "Failed to fetch",
    "NetworkError when attempting to fetch resource.",
  ]);

  /**
   * M-5y: turn a bare fetch failure into a plain line, or return null for any
   * other error so the caller leaves it exactly as it was.
   *
   * MODULE SCOPE and pure, like its siblings. The retry layer never retries
   * these messages (M-5w), and this runs after it, so it changes no retry.
   *
   * @param {*} error what the send path rejected with
   * @param {number} elapsedMs milliseconds from the send starting to the failure
   * @returns {(string|null)} the plain line, or null when the error is not a fetch failure
   */
  function describeFetchFailure(error, elapsedMs) {
    if (!error || error.name !== "TypeError") return null;
    if (!FETCH_FAILURE_MESSAGES.includes(error.message)) return null;
    return elapsedMs >= PROXY_CUT_MIN_ELAPSED_MS
      ? PROXY_CUT_LINE
      : SERVICE_UNREACHABLE_LINE;
  }

  /**
   * Turn a provider error message into a plain line for a person, and keep the
   * raw body for a closed "Technical details" disclosure.
   *
   * AW-12b measured what a person got on an HTTP 429: the provider's raw JSON
   * body — braces, field names and `"code": "rate_limit_exceeded"` — in the
   * on-screen paragraph AND in the spoken line, before "You can try again or
   * close the dialog." The Foundry adapters throw
   * `Foundry request failed: HTTP <status> — <raw body>`, so the body arrives
   * inside `error.message` and nothing downstream had ever looked inside it.
   *
   * Four branches, in order:
   *   1. the message carries a JSON object whose `status` or `code` (at the top
   *      level or under `error`) matches 429 or rate_limit → the busy line, with
   *      the body as detail;
   *   2. it carries a JSON object with a string `error.message` → that message,
   *      with the body as detail;
   *   3. it carries a brace but no JSON object can be read out of it → the
   *      generic line, with the whole message as detail;
   *   4. otherwise the message passes through UNCHANGED with no detail — so the
   *      refusal constants and every plain string keep exactly the line they
   *      had before, and every existing seam row keeps its meaning.
   *
   * MODULE SCOPE and pure, for the same reason composeFailureLine is: it is
   * called against plain-object receivers in the seam suite, and a pure
   * function of its argument has no business reading `this`.
   *
   * @param {string} message the error message as the send path threw it
   * @returns {{ line: string, detail: (string|null) }} the plain line, and the
   *   raw body where there was one
   */
  function describeProviderFailure(message) {
    const text = String(message === undefined || message === null ? "" : message);
    const open = text.indexOf("{");
    if (open === -1) {
      return { line: text, detail: null };
    }

    // The body is the outermost braced span. A message with an opening brace
    // and nothing readable inside it is branch 3.
    const close = text.lastIndexOf("}");
    let body = null;
    if (close > open) {
      try {
        body = JSON.parse(text.slice(open, close + 1));
      } catch (parseError) {
        body = null;
      }
    }
    if (!body || typeof body !== "object") {
      return { line: PROVIDER_ERROR_LINE, detail: text };
    }

    const raw = text.slice(open, close + 1);
    const inner = body.error && typeof body.error === "object" ? body.error : {};
    const codes = [body.status, body.code, inner.status, inner.code]
      .filter((value) => value !== undefined && value !== null)
      .map(String);
    if (codes.some((code) => RATE_LIMIT_PATTERN.test(code))) {
      return { line: PROVIDER_BUSY_LINE, detail: raw };
    }
    if (typeof inner.message === "string" && inner.message.trim() !== "") {
      return { line: inner.message.trim(), detail: raw };
    }
    return { line: PROVIDER_ERROR_LINE, detail: raw };
  }

  /** Shown and spoken when the provider cut the reply off before it finished. */
  const INCOMPLETE_REPLY_LINE =
    "The AI reply was incomplete. Nothing was changed";

  /**
   * The reply-to-original character-length ratio at or above which a reply is
   * treated as COMPLETE. Below it the reply is refused and nothing is applied.
   *
   * MEASURED 6 September 2026 over every staged AW-15 enhancement reply on the
   * Handwritten-Maths-Moderate-33 fixture (5,457 characters of raw OCR),
   * classified by the wire's own `finish_reason` rather than by appearance:
   *
   *   cut (`length`)   0.200, 0.262, 0.368, 0.871   ← highest cut reply 0.871
   *   complete (`stop`) 1.008, 1.014, 1.018, 1.020, 1.033
   *   controls          1.000 raw OCR, 1.023 × 2 AW-14 haiku, 1.027 gold
   *
   * MARGIN ON BOTH SIDES: 0.94 sits 0.069 above the highest cut reply and
   * 0.068 below the lowest complete one. Nineteen further replies from the
   * AW-12, AW-14 and AW-15 blinded packs were measured as a widening check and
   * every one falls at or below 0.565 or at or above 1.008 — nothing in any set
   * lands inside the gap.
   *
   * WHY LENGTH AND NOT LINE RETENTION. Both were measured, and only this one
   * separates. Exact retained-line ratio OVERLAPS by 0.197 (the cut opus reply
   * retains 0.701 of the original's lines, MORE than a complete haiku reply's
   * 0.504, because an enhancement legitimately rewrites lines throughout while
   * a cut reply keeps its early lines verbatim). A tail-coverage variant
   * overlaps by 0.031. A figure that reads high on a cut reply and low on a
   * good one cannot carry a threshold. The diff engine's own measures were
   * read and are not candidates: `computeChangeLog` and `calculateDiff` both
   * need the global `Diff` library, so neither is pure, and its "inventory" is
   * a symbol-substitution report rather than a loss figure.
   *
   * STATED LIMITATION. One fixture, one document length. On a very short
   * original a single dropped line moves the ratio by more than 0.06, so this
   * could refuse a legitimate reply there. That error is the SAFE direction —
   * the person is told nothing was changed and can try again — where the error
   * this closes is silent data loss. No minimum-length floor is added, because
   * nothing has been measured that would set one.
   *
   * EN-2 (15 October 2026) SPLIT THIS ONE VALUE INTO TWO, after EN-1 measured
   * the single 0.94 refusing six COMPLETE `stop` replies (all haiku-4.5, on the
   * two shortest documents, ratios 0.926 to 0.939) while every cut reply was
   * also caught by the `length` net. Rule C, ruling EN-D1:
   *   under RATIO_REFUSE_FLOOR                    refuse
   *   RATIO_REFUSE_FLOOR up to RATIO_WARN_BELOW   apply, and say so
   *   RATIO_WARN_BELOW and above                  apply, nothing said
   * FIRST VALUE, NOT A MEASURED ONE: 0.80 rests on two cut replies (0.632 and
   * 0.711) from one model family. Re-read it when more cut replies exist.
   */
  const RATIO_REFUSE_FLOOR = 0.8;
  const RATIO_WARN_BELOW = 0.94;

  /** MS-16: said instead of "applied" when the reply is the text that was sent. */
  const NO_CHANGE_LINE = "The AI suggested no changes.";

  /** Added to the applied line when the reply sat in the warn band. */
  const SHORTER_REPLY_CLAUSE =
    "The correction is shorter than the original; check it in the diff.";

  /**
   * NS-3: the slip check that follows a correction (mathpix-ai-slip-check.js).
   * NOT_RUN_TEXT is the one sentence said when the check did not run; the AI tab
   * keeps its own copy of it and a row pins the two equal. EFFORT is the reasoning
   * effort EX-13 measured the prompt with (29 November 2026, fable-5.1 through
   * OpenRouter); it is added only for the model family that was measured, so any
   * other model gets exactly the correction's own reasoning config.
   */
  const SLIP_CHECK = Object.freeze({
    NOT_RUN_TEXT: "The slip check did not run.",
    EFFORT: "high",
    EFFORT_MODEL_PREFIX: "anthropic/",
    NUMBER_WORDS: Object.freeze(["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"]),
  });

  /**
   * Decide whether an AI reply was cut off before it finished.
   *
   * The provider knows the answer — it sets `finish_reason: "length"` — but the
   * OpenRouter client discards it before the enhancer can see it (AW-15
   * HEADLINE 2). Until that is surfaced, this measures the consequence rather
   * than the cause: a cut reply is short, and on the measured corpus it is
   * short by a margin nothing complete comes near.
   *
   * MODULE SCOPE and pure, for the same reason `composeFailureLine` and
   * `describeProviderFailure` are: it is called against plain-object receivers
   * in the seam suite, and a pure function of its arguments has no business
   * reading `this`.
   *
   * It returns an OBJECT rather than a bare boolean despite its name, because
   * the refusal has to show its working — the disclosure below the failure line
   * carries the retained figure and the reply length, and a caller that had to
   * recompute them would be a second copy of this arithmetic.
   *
   * @param {string} originalMMD the MMD sent for enhancement
   * @param {string} replyMMD the reply, as processResponse returned it
   * @returns {{ incomplete: boolean, ratio: number, threshold: number,
   *   originalChars: number, replyChars: number, originalLines: number,
   *   replyLines: number }}
   */
  function isIncompleteReply(originalMMD, replyMMD) {
    const asText = (value) =>
      String(value === undefined || value === null ? "" : value);
    const original = asText(originalMMD);
    const reply = asText(replyMMD);

    const meaningfulLines = (text) =>
      text.split("\n").filter((line) => line.trim().length > 0).length;

    const originalChars = original.length;
    const replyChars = reply.length;

    // An empty original gives no ratio to measure against, and startEnhancement
    // cannot reach here with one — openModal refuses when there is no MMD. Read
    // as complete rather than refusing on a figure nothing supports.
    const ratio = originalChars === 0 ? 1 : replyChars / originalChars;

    const incomplete = originalChars > 0 && ratio < RATIO_REFUSE_FLOOR;

    return {
      incomplete,
      warn:
        originalChars > 0 && !incomplete && ratio < RATIO_WARN_BELOW,
      ratio,
      threshold: RATIO_REFUSE_FLOOR,
      warnBelow: RATIO_WARN_BELOW,
      originalChars,
      replyChars,
      originalLines: meaningfulLines(original),
      replyLines: meaningfulLines(reply),
    };
  }

  /**
   * The stop reasons that mean the provider truncated the reply at the output
   * budget rather than finishing it.
   *
   * GROUNDED 9 September 2026, not assumed. OpenRouter and Azure OpenAI v1 both
   * emit the OpenAI-canonical `"length"` on `choices[0].finish_reason`. The
   * Foundry RESPONSES adapter has no entry here on purpose: it never returns a
   * cut reply to a consumer at all, because both its non-streaming and
   * streaming paths THROW on `status: "incomplete"`, naming
   * `incomplete_details.reason` — so a truncation there arrives as a transport
   * failure and is described by `describeProviderFailure`, not by this.
   *
   * Frozen, and compared case-insensitively, because a provider's own casing is
   * not something this codebase controls.
   */
  const PROVIDER_CUT_FINISH_REASONS = Object.freeze(["length"]);

  /** M-2c: the `check` value of a finding that is a LaTeX table (not an M-2 check). */
  const MMD_TABLE_CHECK = "table";
  const MMD_CONVERTED_NOTE_ID = "ai-mmd-converted-note";

  /**
   * Decide whether the PROVIDER said it cut the reply off.
   *
   * AW-23. This is the direct evidence `isIncompleteReply` was standing in for:
   * until this parcel the OpenRouter client read `finish_reason` off the wire
   * and discarded it, so the enhancer could only measure the consequence. It
   * now reaches here, and this runs FIRST — the ratio check stays as a second
   * net for the providers and paths that carry no reason.
   *
   * WHY BOTH NETS REMAIN. AW-21 measured the ratio proxy failing at both ends
   * on a real corpus: a reply the wire marked `length` came back LONGER than
   * its source and so passed the ratio, and three complete replies to a
   * 1,685-character source were refused by it. The first of those is exactly
   * what this closes. The second is untouched here and is a stated residual.
   *
   * MODULE SCOPE and pure, for the same reason `isIncompleteReply` is: it is
   * called against plain-object receivers in the seam suite.
   *
   * @param {Object} response the object the embed returned, unmodified
   * @returns {{ cut: boolean, finishReason: string|null,
   *   nativeFinishReason: string|null }}
   */
  function isProviderCutReply(response) {
    const readReason = (value) =>
      typeof value === "string" && value ? value : null;

    const finishReason = readReason(response && response.finishReason);
    const nativeFinishReason = readReason(
      response && response.nativeFinishReason,
    );

    return {
      cut:
        finishReason !== null &&
        PROVIDER_CUT_FINISH_REASONS.includes(finishReason.toLowerCase()),
      finishReason,
      nativeFinishReason,
    };
  }

  /**
   * Every picture reference the correction can be given or hand back: markdown
   * `![alt](url)` and LaTeX `\includegraphics[opts]{url}`. Module-scope
   * constants, but only ever used through `matchAll`, which clones the regex,
   * so no lastIndex is shared between callers.
   */
  const MARKDOWN_PICTURE_REF = /!\[([^\]]*)\]\(([^)]*)\)/g;
  const LATEX_PICTURE_REF =
    /\\includegraphics\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/g;

  /** The option key whose braced value is a LaTeX picture's alt text. */
  const LATEX_ALT_KEY = "alt={";

  /** A restored page can hand the model a blob: URL for a picture it holds. */
  const BLOB_URL_PATTERN = /^blob:/i;

  /**
   * The picture URLs in a document, in document order, one entry per reference.
   *
   * CR-1. The URL is taken EXACT: the text inside the brackets, with any
   * markdown title (anything after the first whitespace) dropped.
   *
   * DELIBERATELY NOT READ THROUGH the image registry's `createCdnUrlRegex`,
   * though that was the first design. Measured on the stored AX output: it
   * ends one URL `...top_left_x=222}` (a stray brace where the closing
   * parenthesis belongs), a broken picture. The registry body stops at `}`
   * and reads that URL as intact, so the check counted 7 lost pictures where
   * the exact comparison counts 8. A normaliser that forgives what the model
   * damaged cannot be the yardstick for whether it damaged it.
   *
   * @param {string} mmd
   * @returns {string[]}
   */
  function extractPictureUrls(mmd) {
    return extractPictureRefs(mmd).map(({ url }) => url);
  }

  /**
   * The alt text inside a `\includegraphics` option list: the value of
   * `alt={...}`, read to the MATCHING brace.
   *
   * CR-1c. Not to the first `}`: that is the trap AL-2's strip regex fell
   * into, and an alt such as `{x^2}` would be read as `{x^2`. Nested braces
   * count depth, and a backslash-escaped brace (`\{`, `\}`, how the serialiser
   * writes a literal brace) does not.
   *
   * @param {string|undefined} options - text between `[` and `]`
   * @returns {string} the alt text, or "" when there is none
   */
  function readLatexAlt(options) {
    if (!options) return "";
    const keyAt = options.indexOf(LATEX_ALT_KEY);
    if (keyAt === -1) return "";
    const openAt = keyAt + LATEX_ALT_KEY.length - 1;
    let depth = 0;
    for (let i = openAt; i < options.length; i++) {
      const ch = options[i];
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) return options.slice(openAt + 1, i);
      }
    }
    return options.slice(openAt + 1);
  }

  /**
   * Every picture reference in a document, in document order, with the URL
   * (exact, as `extractPictureUrls` documents) and the alt text it carries.
   *
   * @param {string} mmd
   * @returns {{ url: string, alt: string }[]}
   */
  function extractPictureRefs(mmd) {
    const text = String(mmd === undefined || mmd === null ? "" : mmd);
    const found = [];
    for (const m of text.matchAll(MARKDOWN_PICTURE_REF)) {
      found.push({ at: m.index, raw: m[2], alt: m[1] });
    }
    for (const m of text.matchAll(LATEX_PICTURE_REF)) {
      found.push({ at: m.index, raw: m[2], alt: readLatexAlt(m[1]) });
    }
    found.sort((a, b) => a.at - b.at);
    return found.map(({ raw, alt }) => ({
      url: raw.trim().split(/\s+/)[0],
      alt,
    }));
  }

  /**
   * The input pictures whose alt text the output blanked.
   *
   * CR-1c. S6-2 found a correction can keep every URL and still hand back
   * empty alt text, which passes the URL check while the registry goes on
   * saying the picture is covered. Pictures are paired by URL, the nth
   * input reference with the nth output reference of that URL (the last one
   * if the output has fewer). A loss is a non-empty input alt against an empty
   * or absent output alt. A reworded alt is NOT a loss (the correction may fix
   * an OCR slip inside it) and an alt the output adds is not a loss. A URL the
   * output no longer carries is already counted as a lost URL, not here.
   *
   * @param {{ url: string, alt: string }[]} inputRefs
   * @param {{ url: string, alt: string }[]} outputRefs
   * @returns {string[]} the URL of each picture whose alt was blanked
   */
  function findBlankedAlts(inputRefs, outputRefs) {
    const outputByUrl = new Map();
    for (const ref of outputRefs) {
      const list = outputByUrl.get(ref.url);
      if (list) list.push(ref);
      else outputByUrl.set(ref.url, [ref]);
    }

    const seen = new Map();
    const blanked = [];
    for (const input of inputRefs) {
      const nth = seen.get(input.url) || 0;
      seen.set(input.url, nth + 1);
      const candidates = outputByUrl.get(input.url);
      if (!candidates || !input.alt.trim()) continue;

      const output = candidates[Math.min(nth, candidates.length - 1)];
      if (!output.alt.trim()) {
        blanked.push(input.url);
      } else if (output.alt !== input.alt) {
        logDebug("Correction reworded an alt text", {
          url: input.url,
          before: input.alt,
          after: output.alt,
        });
      }
    }
    return blanked;
  }

  /** Shown and spoken when a correction hands back fewer pictures than it was given. */
  function composePicturesLostLine(lostCount, totalCount) {
    return (
      `The correction was not applied because it lost ${lostCount} of ` +
      `${totalCount} pictures.`
    );
  }

  /**
   * Decide whether a corrected document lost any picture the original held.
   *
   * CR-1. A picture is lost when its input URL is absent from the output, or
   * present only as a different URL. A syntax change that keeps the URL
   * (markdown to `\includegraphics`) is NOT a loss, and a reference the output
   * adds is not a loss. A blob: URL in the output stands for a picture the
   * restored page holds locally (S6-1a, FEEG1050), so it is never a change:
   * a blob: input is never lost, and each blob: URL the output carries that
   * the input did not offsets one lost URL.
   *
   * MODULE SCOPE and pure for the same reason `isIncompleteReply` is.
   *
   * @param {string} originalMMD
   * @param {string} replyMMD
   * @returns {{ lost: boolean, lostCount: number, totalCount: number,
   *   missingUrls: string[], line: string }}
   */
  function findLostPictures(originalMMD, replyMMD) {
    const inputRefs = extractPictureRefs(originalMMD);
    const outputRefs = extractPictureRefs(replyMMD);
    const inputUrls = inputRefs.map(({ url }) => url);
    const outputUrls = outputRefs.map(({ url }) => url);
    const outputSet = new Set(outputUrls);
    const inputSet = new Set(inputUrls);

    const absent = inputUrls.filter(
      (url) => !BLOB_URL_PATTERN.test(url) && !outputSet.has(url),
    );
    const newBlobs = outputUrls.filter(
      (url) => BLOB_URL_PATTERN.test(url) && !inputSet.has(url),
    ).length;
    const urlsMissing = Math.max(0, absent.length - newBlobs);

    // CR-1c: a picture whose URL survived but whose alt text was blanked
    // counts as lost too, so the sentence and its figures keep one meaning.
    const blankedAlts = findBlankedAlts(inputRefs, outputRefs).map(
      (url) => `${url} (alt text removed)`,
    );
    const missingUrls = [...absent.slice(0, urlsMissing), ...blankedAlts];
    const missingCount = missingUrls.length;

    return {
      lost: missingCount > 0,
      lostCount: missingCount,
      totalCount: inputUrls.length,
      missingUrls,
      line: composePicturesLostLine(missingCount, inputUrls.length),
    };
  }

  /**
   * Both appendix marker kinds, one pattern: `<!-- img-desc:ID -->` opens an
   * entry's long description and `<!-- img-text:ID -->` its text-in-image
   * subsection (written by `buildAppendix` in mathpix-alt-text-mmd-serialiser.js).
   * Global, so `matchAll` walks every marker in a document.
   */
  const APPENDIX_MARKER_PATTERN =
    /<!--\s*(img-desc|img-text):([^\s>][^\s>]*?)\s*-->/g;

  /** Shown and spoken when a correction drops an appendix marker the input held. */
  function composeDescriptionsLostLine(lostCount, totalCount) {
    return (
      `The correction was not applied because it lost the description of ` +
      `${lostCount} of ${totalCount} pictures.`
    );
  }

  /**
   * Decide whether a corrected document lost an appendix marker the original
   * held.
   *
   * CR-2 (CR-D2). A correction can delete the `img-desc` and `img-text` marker
   * comments and nothing else, which `findLostPictures` cannot see because it
   * reads picture references only (TR-1, ledger entry 145). A picture id is
   * lost when ANY marker kind the input held for it is absent from the output.
   * Marker PRESENCE only: the check is set membership, so a reordered appendix
   * is not a loss, a marker the output adds is not a loss, and a kept marker
   * with an emptied body is not read here.
   *
   * MODULE SCOPE and pure for the same reason `findLostPictures` is.
   *
   * @param {string} originalMMD
   * @param {string} replyMMD
   * @returns {{ lost: boolean, lostCount: number, totalCount: number,
   *   missingIds: string[], line: string }}
   */
  function findLostDescriptions(originalMMD, replyMMD) {
    const markerKinds = (mmd) => {
      const text = String(mmd === undefined || mmd === null ? "" : mmd);
      const byId = new Map();
      for (const m of text.matchAll(APPENDIX_MARKER_PATTERN)) {
        const kinds = byId.get(m[2]);
        if (kinds) kinds.add(m[1]);
        else byId.set(m[2], new Set([m[1]]));
      }
      return byId;
    };

    const inputIds = markerKinds(originalMMD);
    const outputIds = markerKinds(replyMMD);

    const missingIds = [];
    for (const [id, kinds] of inputIds) {
      const kept = outputIds.get(id);
      if ([...kinds].some((kind) => !kept || !kept.has(kind))) {
        missingIds.push(id);
      }
    }

    return {
      lost: missingIds.length > 0,
      lostCount: missingIds.length,
      totalCount: inputIds.size,
      missingIds,
      line: composeDescriptionsLostLine(missingIds.length, inputIds.size),
    };
  }

  /** The validation warning's message when a correction drops a page marker. */
  const PAGE_MARKER_LOST_MESSAGE = "A page number marker was lost";

  /**
   * M-10ao: the page-marker guard. Page numbers are page furniture that code
   * writes and the AI never does, so every marker in the reply whose number the
   * input did not carry is REMOVED (M-10an: one reply wrote `<!-- page: 102 -->`
   * the input never had) and a duplicate collapses to its first. A marker the
   * input held and the reply lost is REPORTED, never refused: the page number
   * can be written again later, and the correction is otherwise good.
   *
   * Returns the cleaned reply in `mmd`; the caller carries on with that text.
   * An input with no markers and a reply with none is the identity. Without
   * `window.MathPixPageMarkers` the reply comes back unchanged.
   *
   * MODULE SCOPE and pure for the same reason `findLostDescriptions` is.
   *
   * @param {string} originalMMD
   * @param {string} replyMMD
   * @returns {{ mmd: string, lost: boolean, lostCount: number, totalCount: number,
   *   missingPages: number[], removedUnknown: number[],
   *   collapsedDuplicates: number[], line: string }}
   */
  function findLostPageMarkers(originalMMD, replyMMD) {
    const reply = String(
      replyMMD === undefined || replyMMD === null ? "" : replyMMD,
    );
    const markers =
      typeof window !== "undefined" ? window.MathPixPageMarkers : undefined;
    if (!markers || typeof markers.keepKnownMarkers !== "function") {
      logWarn("MathPixPageMarkers is not loaded — page markers are not checked");
      return {
        mmd: reply,
        lost: false,
        lostCount: 0,
        totalCount: 0,
        missingPages: [],
        removedUnknown: [],
        collapsedDuplicates: [],
        line: PAGE_MARKER_LOST_MESSAGE,
      };
    }
    const kept = markers.keepKnownMarkers(
      String(originalMMD === undefined || originalMMD === null ? "" : originalMMD),
      reply,
    );
    return {
      mmd: kept.text,
      lost: kept.lost.length > 0,
      lostCount: kept.lost.length,
      totalCount: kept.totalCount,
      missingPages: kept.lost,
      removedUnknown: kept.removedUnknown,
      collapsedDuplicates: kept.collapsedDuplicates,
      line: PAGE_MARKER_LOST_MESSAGE,
    };
  }

  /** The validation warning's message when a correction adds a mark (M-10bj-2). */
  const ADDED_MARK_MESSAGE =
    "Added a tag, arrow or label the original did not have";

  /** How many added marks the warning's detail names before "(and N more)". */
  const ADDED_MARK_MAX_LISTED = 5;

  /**
   * M-10bj-2: the structural marks a correction can invent. A bracketed mark
   * tag such as `[8]` (never the display delimiter `\[`), an arrow, or a label
   * command with a `\text` label. Measured on three exam sheets and twelve
   * fixture replies (`.claude/measurements/mai-10bj2-exam-prompt/`): it caught
   * every invented tag, arrow and label and raised no false alarm. A wider
   * "new words" check fired on 20 to 42 correct fixes a sheet and was dropped.
   */
  const ADDED_MARK_TAG = /(?<!\\)\[\d+\]/g;
  const ADDED_MARK_ARROW =
    /[←→⇒]|\\(?:leftarrow|rightarrow|Rightarrow|to)(?![A-Za-z])/g;
  const ADDED_MARK_LABEL_HEAD = /\\(overset|underset|underbrace)(?![A-Za-z])/g;
  // Lines from this heading on are the descriptions appendix, not the page.
  const DESCRIPTIONS_HEADING = /^## Long descriptions/;
  const PICTURE_LINE = /^(!\[|\\includegraphics|\\caption|\\begin\{figure|\\end\{figure)/;

  /**
   * Read one balanced `{...}` group that opens at `text[start]`.
   * @returns {{ content: string, end: number } | null}
   */
  function readBraceGroup(text, start) {
    if (text[start] !== "{") return null;
    let depth = 0;
    for (let i = start; i < text.length; i += 1) {
      if (text[i] === "\\") {
        i += 1;
        continue;
      }
      if (text[i] === "{") depth += 1;
      else if (text[i] === "}") {
        depth -= 1;
        if (depth === 0) return { content: text.slice(start + 1, i), end: i + 1 };
      }
    }
    return null;
  }

  /**
   * Every structural mark in `text`, each as `{ key, shown }`: `key` compares
   * marks (a label's spaces ignored), `shown` is what the warning prints.
   */
  function structuralMarksOf(text) {
    const marks = [];
    (text.match(ADDED_MARK_TAG) || []).forEach((t) => marks.push({ key: t, shown: t }));
    (text.match(ADDED_MARK_ARROW) || []).forEach((t) => marks.push({ key: t, shown: t }));
    const skipSpaces = (i) => {
      while (text[i] === " ") i += 1;
      return i;
    };
    for (const m of text.matchAll(ADDED_MARK_LABEL_HEAD)) {
      const command = m[1];
      const first = readBraceGroup(text, skipSpaces(m.index + m[0].length));
      if (!first) continue;
      let label = null;
      let end = first.end;
      if (command === "underbrace") {
        const at = skipSpaces(first.end);
        if (text[at] !== "_") continue;
        const second = readBraceGroup(text, skipSpaces(at + 1));
        if (second && /\\text/.test(second.content)) {
          label = second.content;
          end = second.end;
        }
      } else if (/\\text/.test(first.content)) {
        label = first.content;
      }
      if (label === null) continue;
      marks.push({
        key: `\\${command}:${label.replace(/\s+/g, "")}`,
        shown: command === "underbrace" ? `\\underbrace{…}_{${label}}` : text.slice(m.index, end),
      });
    }
    return marks;
  }

  /**
   * M-10bj-2: the tags, arrows and labels the correction wrote that appear
   * nowhere in the original. Lines the AI marked uncertain are skipped (it has
   * already told the person), as are picture lines and the descriptions
   * appendix. A line found verbatim in the original cannot hold a new mark, so
   * only changed lines can fire.
   *
   * MODULE SCOPE and pure, like `findLostPageMarkers`.
   *
   * @param {string} originalMMD
   * @param {string} enhancedMMD
   * @param {Array<{contextLine: string}>} [uncertainty] uncertaintyMetadata
   * @returns {Array<{ lineNumber: number, mark: string }>}
   */
  function findAddedStructuralMarks(originalMMD, enhancedMMD, uncertainty) {
    const known = new Set(structuralMarksOf(String(originalMMD || "")).map((m) => m.key));
    // LT-24: a note below a blank line now names its line in the box, but still skips no line here, so the
    // warnings a correction raises are the same as before.
    const uncertain = new Set(
      (uncertainty || []).map((a) => (a.blankAbove ? "" : String(a.contextLine || "").trim())),
    );
    const added = [];
    const lines = String(enhancedMMD || "").split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (DESCRIPTIONS_HEADING.test(line)) break;
      if (!line || PICTURE_LINE.test(line) || uncertain.has(line)) continue;
      const seen = new Set();
      structuralMarksOf(lines[i]).forEach((m) => {
        if (known.has(m.key) || seen.has(m.key)) return;
        seen.add(m.key);
        added.push({ lineNumber: i + 1, mark: m.shown });
      });
    }
    return added;
  }

  /**
   * Split a document into appendix bodies, keyed `kind:id`.
   *
   * M-5q. A body runs from the line after its marker to the next appendix
   * marker of EITHER kind, or the end of the document. That MIRRORS the
   * serialiser's `_parseAppendixEntries` (mathpix-alt-text-mmd-serialiser.js,
   * alt-text lane, read only), which ends an `img-desc` body at the first
   * `img-text` marker or the next `img-desc` marker; it is mirrored and not
   * imported because that function is private. The seam suite carries a row
   * that fails if the two disagree. The first occurrence of a key wins, as in
   * the serialiser. Lines are split on "\n" only, so a CR stays with its line.
   *
   * @param {string} mmd
   * @returns {{ lines: string[], bodies: Map<string, {start: number, end: number}> }}
   */
  function splitAppendixBodies(mmd) {
    const lines = String(mmd === undefined || mmd === null ? "" : mmd).split(
      "\n",
    );
    const markers = [];
    const markerPattern = new RegExp(APPENDIX_MARKER_PATTERN.source);
    lines.forEach((line, index) => {
      const m = line.match(markerPattern);
      if (m) markers.push({ index, key: `${m[1]}:${m[2]}` });
    });

    const bodies = new Map();
    markers.forEach((marker, i) => {
      if (bodies.has(marker.key)) return;
      const end = i + 1 < markers.length ? markers[i + 1].index : lines.length;
      bodies.set(marker.key, { start: marker.index + 1, end });
    });
    return { lines, bodies };
  }

  /** A body with its leading and trailing blank lines dropped, as the serialiser reads it. */
  function trimmedBody(lines, range) {
    const body = lines.slice(range.start, range.end);
    while (body.length > 0 && body[0].trim() === "") body.shift();
    while (body.length > 0 && body[body.length - 1].trim() === "") body.pop();
    return body.join("\n");
  }

  /** Shown and spoken once, inside the completion line, when bodies were put back. */
  function composeDescriptionsRestoredLine(restoredCount) {
    return `Picture descriptions were kept as they were (${restoredCount}).`;
  }

  /**
   * Put back the original body of every appendix entry whose body a correction
   * changed.
   *
   * M-5q. A correction's job is the OCR text; picture descriptions are written
   * and reviewed in the alt-text tools, so a correction must never change one.
   * CR-2 refuses a reply that DROPS a marker and cannot see a kept marker whose
   * body was edited or emptied (M-5 measured one word moved in a description
   * in four replies). This REPAIRS and does not refuse: the reply's other
   * changes are kept. Covers `img-desc` and `img-text` bodies. Bodies are
   * compared with leading and trailing blank lines dropped. A body that is the
   * same is left alone, and a marker the reply adds is left alone (it has no
   * original). Run it after CR-2 passes, so every original marker is present.
   *
   * MODULE SCOPE and pure, like `findLostDescriptions`.
   *
   * @param {string} originalMMD
   * @param {string} replyMMD
   * @returns {{ mmd: string, restoredKeys: string[], restoredCount: number,
   *   line: string }}
   */
  function restoreDescriptionBodies(originalMMD, replyMMD) {
    const original = splitAppendixBodies(originalMMD);
    const reply = splitAppendixBodies(replyMMD);

    const restorations = [];
    for (const [key, range] of reply.bodies) {
      const originalRange = original.bodies.get(key);
      if (!originalRange) continue;
      if (
        trimmedBody(original.lines, originalRange) ===
        trimmedBody(reply.lines, range)
      ) {
        continue;
      }
      restorations.push({
        key,
        range,
        replacement: original.lines.slice(
          originalRange.start,
          originalRange.end,
        ),
      });
    }

    if (restorations.length === 0) {
      return {
        mmd: String(replyMMD === undefined || replyMMD === null ? "" : replyMMD),
        restoredKeys: [],
        restoredCount: 0,
        line: composeDescriptionsRestoredLine(0),
      };
    }

    // Splice from the last body to the first so earlier line numbers hold.
    const lines = reply.lines.slice();
    [...restorations]
      .sort((a, b) => b.range.start - a.range.start)
      .forEach((r) => {
        lines.splice(r.range.start, r.range.end - r.range.start, ...r.replacement);
      });

    return {
      mmd: lines.join("\n"),
      restoredKeys: restorations.map((r) => r.key),
      restoredCount: restorations.length,
      line: composeDescriptionsRestoredLine(restorations.length),
    };
  }

  // ==========================================================================
  // M-10cg / EX-23: a long division's fraction stack is set in columns
  // ==========================================================================
  // MathPix writes the ruled lines of a long division as a stack of fractions
  // whose bar stands for the rule, so a screen reader says "fraction" for each
  // row. After the correction, code (not the model) rewrites exactly those
  // rows. The rule is M-10cf's: inside `aligned`, outside a code fence, a row
  // holding `\div` with an `=` after it, then directly under it two or more
  // rows that each START with \frac{N}{D} where N starts minus-bracket.
  // EX-23 (EX-22 rule 1, agreed 2 December 2026: "the powers of X lined up"):
  // each accepted stack is written as a separate array after the statement's
  // `aligned` closes, one column per power of x; each subtracted row is
  // `-( & ... & )` with `\hline` after it. A block is refused whole, and left
  // as written, when a row is fused or the columns cannot be worked out.

  const LONGDIV_STATEMENT = /(\\div\b|÷)[^=]*=/;
  const LONGDIV_BEGIN = /\\begin\{aligned\}/g;
  const LONGDIV_END = /\\end\{aligned\}/g;
  const LONGDIV_FENCE = /^\s*(```|~~~)/;
  const LONGDIV_MINUS_BRACKET = /^\s*-\s*(\\left\s*)?\(/;
  const LONGDIV_CLOSES_BRACKET = /(\\right\s*[).]|\))\s*$/;
  const LONGDIV_FRAC_START = /^(\s*&?\s*)\\frac\s*\{/;
  const LONGDIV_LONE_REST = /^\s*(\\\\)?\s*(%%.*)?$/;
  const LONGDIV_MIN_ROWS = 2;
  const LONGDIV_REWRITTEN_NOTE =
    "Long division: the rows are now set in columns, one per power of x. Check them against the page.";
  const LONGDIV_REFUSED_NOTE =
    "Long division: the rows could not be rewritten safely and still read as fractions. Check them against the page.";

  /** Index of the brace closing the one at `open`, or -1. */
  function longDivCloseBrace(s, open) {
    let depth = 0;
    for (let i = open; i < s.length; i++) {
      const c = s[i];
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

  /** Split into { body, eol } keeping each line's own ending. */
  function longDivSplitKeep(text) {
    const out = [];
    const re = /([^\r\n]*)(\r\n|\n|\r|$)/g;
    let m;
    while ((m = re.exec(text))) {
      if (m[0] === "" && m.index >= text.length) break;
      out.push({ body: m[1], eol: m[2] });
      if (m[2] === "") break;
    }
    return out;
  }

  /** A line that STARTS with \frac{N}{D}: { prefix, num, den, rest, lone } or null. */
  function longDivParseFracStart(body) {
    const m = body.match(LONGDIV_FRAC_START);
    if (!m) return null;
    const numOpen = m[0].length - 1;
    const numClose = longDivCloseBrace(body, numOpen);
    if (numClose < 0) return null;
    let j = numClose + 1;
    while (/\s/.test(body[j] || "")) j++;
    if (body[j] !== "{") return null;
    const denClose = longDivCloseBrace(body, j);
    if (denClose < 0) return null;
    const rest = body.slice(denClose + 1);
    return {
      prefix: m[1],
      num: body.slice(numOpen + 1, numClose),
      den: body.slice(j + 1, denClose),
      rest,
      lone: LONGDIV_LONE_REST.test(rest),
    };
  }

  /** The stacks in `lines`: [{ divLine, rows, fused }] (0-based line indexes). */
  function longDivFindStacks(lines) {
    const stacks = [];
    const countOf = (s, re) => (s.match(re) || []).length;
    const depthAfter = new Array(lines.length);
    const inFence = new Array(lines.length);
    let depth = 0;
    let fenced = false;
    for (let i = 0; i < lines.length; i++) {
      const body = lines[i].body;
      if (LONGDIV_FENCE.test(body)) {
        inFence[i] = true;
        fenced = !fenced;
        depthAfter[i] = depth;
        continue;
      }
      inFence[i] = fenced;
      if (!fenced) {
        depth += countOf(body, LONGDIV_BEGIN) - countOf(body, LONGDIV_END);
      }
      if (depth < 0) depth = 0;
      depthAfter[i] = depth;
    }
    for (let i = 0; i < lines.length; i++) {
      if (inFence[i] || depthAfter[i] <= 0) continue;
      if (!LONGDIV_STATEMENT.test(lines[i].body.replace(/%%.*$/, ""))) continue;
      // The statement row never starts with a fraction.
      if (longDivParseFracStart(lines[i].body)) continue;
      const rows = [];
      let fused = false;
      let k = i + 1;
      while (k < lines.length && !inFence[k] && depthAfter[k] > 0) {
        const r = longDivParseFracStart(lines[k].body);
        if (!r || !LONGDIV_MINUS_BRACKET.test(r.num)) break;
        const clean =
          r.lone && LONGDIV_CLOSES_BRACKET.test(r.num) && !/\\frac/.test(r.den);
        if (!clean) fused = true;
        rows.push(k);
        k++;
      }
      if (rows.length >= LONGDIV_MIN_ROWS) {
        // EX-23: the `aligned` this statement sits in (one level only).
        let beginLine = -1;
        let endLine = -1;
        if (depthAfter[i] === 1) {
          for (let j = i; j >= 0; j--) {
            if (!inFence[j] && LONGDIV_BEGIN.test(lines[j].body)) {
              LONGDIV_BEGIN.lastIndex = 0;
              if (depthAfter[j] === 1 && (j === 0 || depthAfter[j - 1] === 0)) {
                beginLine = j;
              }
              break;
            }
            LONGDIV_BEGIN.lastIndex = 0;
          }
          for (let k = rows[rows.length - 1] + 1; k < lines.length; k++) {
            if (depthAfter[k] === 0) {
              endLine = k;
              break;
            }
          }
        }
        stacks.push({ divLine: i, rows, fused, beginLine, endLine });
      }
    }
    return stacks;
  }

  /**
   * NS-4c: is this line only a block delimiter (names no place a person can
   * recognise)? With \end{..}, \begin{..}, $$, \[, \], \(, \), \\, braces and
   * spaces removed, nothing is left. A blank line counts as only a delimiter.
   *
   * @param {string} line
   * @returns {boolean}
   */
  function isDelimiterOnlyLine(line) {
    return (
      String(line)
        // \begin{array}{ll}: the column spec is part of the delimiter.
        .replace(/\\begin\{[^}]*\}(\{[^}]*\})?/g, "")
        .replace(/\\end\{[^}]*\}/g, "")
        .replace(/\$\$|\\\[|\\\]|\\\(|\\\)|\\\\/g, "")
        .replace(/[{}$\s]/g, "") === ""
    );
  }

  /**
   * NS-4c: the line to quote for a note whose context is lines[index]. A line
   * with words is returned unchanged. A line that is only a block end quotes
   * the block's first maths line, else the nearest line of prose above the
   * block, else the line itself. Pure. Own-line notes ("%% AI:") are skipped
   * and a note at the end of a line is cut off the line it returns.
   *
   * @param {string[]} lines the raw lines, notes still in place
   * @param {number} index the index of the note's context line
   * @returns {string}
   */
  function betterQuoteLine(lines, index) {
    const own = lines[index];
    if (typeof own !== "string" || !isDelimiterOnlyLine(own)) return own;

    const ownNote = /^\s*%%\s*AI:/;
    const noteTail = /\s*(?<!\\)%%\s*AI:.*$/;
    const usable = (line) =>
      !ownNote.test(line) && !isDelimiterOnlyLine(line.replace(noteTail, ""));
    const clean = (line) => line.replace(noteTail, "");

    // Walk up to the line that opens this block.
    const openers = /\\begin\{[^}]*\}|\$\$|\\\[|\\\(/;
    let start = -1;
    for (let j = index - 1; j >= 0; j--) {
      if (!ownNote.test(lines[j]) && openers.test(lines[j])) {
        start = j;
        break;
      }
    }

    if (start >= 0) {
      // The first maths line inside the block.
      for (let j = start; j < index; j++) {
        if (usable(lines[j])) return clean(lines[j]);
      }
      // The prose above the block.
      for (let j = start - 1; j >= 0; j--) {
        if (usable(lines[j])) return clean(lines[j]);
      }
    }
    return own;
  }

  /** Why a long division is left as written (EX-23). */
  const LONGDIV_REFUSAL = Object.freeze({
    FUSED_ROW: "a row holds more than a fraction",
    POWER_UNREADABLE: "a term's power of the variable cannot be read",
    NOT_SINGLE_VARIABLE: "the variable is not one single letter throughout",
    COLUMN_COLLISION: "two terms of one row fall in one column",
    TOO_WIDE: "the rows need more columns than the dividend has powers",
    STRUCTURE: "the statement is not in a plain aligned block",
  });
  const LONGDIV_BLOCK_DELIMITERS = Object.freeze({
    "$$": "$$",
    "\\[": "\\]",
  });
  const LONGDIV_TERM_SPLIT_OPEN = "({[";
  const LONGDIV_TERM_SPLIT_CLOSE = ")}]";

  /**
   * The terms of a sum, split at each sign outside brackets and braces. A
   * term keeps its own sign and its own spacing, trimmed. Empty on no terms.
   */
  function longDivSplitTerms(expr) {
    const terms = [];
    let depth = 0;
    let start = 0;
    const s = String(expr).trim();
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === "\\") {
        i++;
        continue;
      }
      if (LONGDIV_TERM_SPLIT_OPEN.includes(c)) depth++;
      else if (LONGDIV_TERM_SPLIT_CLOSE.includes(c)) depth--;
      else if ((c === "+" || c === "-") && depth === 0 && i > start) {
        terms.push(s.slice(start, i).trim());
        start = i;
      }
    }
    const last = s.slice(start).trim();
    if (last) terms.push(last);
    return terms;
  }

  /** The letters a term uses outside \commands and \text blocks. */
  function longDivLetters(term) {
    return new Set(
      term
        .replace(/\\text\s*\{[^}]*\}/g, "")
        .replace(/\\[A-Za-z]+/g, "")
        .match(/[A-Za-z]/g) || [],
    );
  }

  const LONGDIV_TERM_VARIABLE =
    /^[+-]?\s*(?:\d+(?:\.\d+)?)?\s*([A-Za-z])(?:\s*\^\s*(?:\{\s*(\d+)\s*\}|(\d)))?$/;
  const LONGDIV_TERM_CONSTANT = /^[+-]?\s*\d+(?:\.\d+)?$/;

  /** A term's power and letter: { power, letter } or { reason }. */
  function longDivReadTerm(term) {
    const m = term.match(LONGDIV_TERM_VARIABLE);
    if (m) {
      return {
        power: m[2] !== undefined ? Number(m[2]) : m[3] !== undefined ? Number(m[3]) : 1,
        letter: m[1],
      };
    }
    if (LONGDIV_TERM_CONSTANT.test(term)) return { power: 0, letter: null };
    return {
      reason:
        longDivLetters(term).size > 1
          ? LONGDIV_REFUSAL.NOT_SINGLE_VARIABLE
          : LONGDIV_REFUSAL.POWER_UNREADABLE,
    };
  }

  /** The inside of a row's numerator, `-(...)` or `-\left(...\right)`, or null. */
  function longDivBracketBody(num) {
    const open = num.match(/^\s*-\s*(?:\\left\s*)?\(/);
    const close = num.match(/(?:\\right\s*\)|\))\s*$/);
    if (!open || !close) return null;
    return num.slice(open[0].length, close.index);
  }

  /** The highest power of `letter` in a statement's dividend, or -1. */
  function longDivDividendDegree(statement, letter) {
    const row = statement.replace(/%%.*$/, "");
    const cut = row.search(/\\div\b|÷/);
    if (cut < 0) return -1;
    const dividend = row.slice(0, cut).replace(/\\text\s*\{[^}]*\}/g, "");
    const re = new RegExp(
      "(?<![A-Za-z\\\\])" + letter + "(?![A-Za-z])(?:\\s*\\^\\s*(?:\\{\\s*(\\d+)\\s*\\}|(\\d)))?",
      "g",
    );
    let top = -1;
    let m;
    while ((m = re.exec(dividend))) {
      const p = m[1] !== undefined ? Number(m[1]) : m[2] !== undefined ? Number(m[2]) : 1;
      if (p > top) top = p;
    }
    return top;
  }

  /**
   * Work the columns out for one accepted stack: { rows } where each row is
   * { cells, rest, subtracted } (cells run from the highest power down), or
   * { reason }. Pure.
   */
  function longDivBuildColumns(lines, stack) {
    const parsed = stack.rows.map((idx) => longDivParseFracStart(lines[idx].body));
    const expressions = [];
    parsed.forEach((r) => {
      const inner = longDivBracketBody(r.num);
      if (inner === null) expressions.push(null, null);
      else expressions.push(inner, r.den);
    });
    if (expressions.includes(null)) return { reason: LONGDIV_REFUSAL.POWER_UNREADABLE };

    const termSets = expressions.map(longDivSplitTerms);
    if (termSets.some((t) => t.length === 0)) return { reason: LONGDIV_REFUSAL.POWER_UNREADABLE };

    // One single letter throughout; a row with no letter at all is fine.
    const letters = new Set();
    for (const terms of termSets) {
      for (const term of terms) {
        const read = longDivReadTerm(term);
        if (read.reason === LONGDIV_REFUSAL.NOT_SINGLE_VARIABLE) return { reason: read.reason };
        if (read.letter) letters.add(read.letter);
      }
    }
    if (letters.size !== 1) {
      // No letter means no power can be told from a constant.
      return { reason: LONGDIV_REFUSAL.NOT_SINGLE_VARIABLE };
    }
    const letter = [...letters][0];

    const degree = longDivDividendDegree(lines[stack.divLine].body, letter);
    if (degree < 0) return { reason: LONGDIV_REFUSAL.POWER_UNREADABLE };
    const width = degree + 1;

    const out = [];
    for (let e = 0; e < termSets.length; e++) {
      const cells = new Array(width).fill("");
      for (const term of termSets[e]) {
        const read = longDivReadTerm(term);
        if (read.reason) return { reason: read.reason };
        if (read.power > degree) return { reason: LONGDIV_REFUSAL.TOO_WIDE };
        const col = degree - read.power;
        if (cells[col] !== "") return { reason: LONGDIV_REFUSAL.COLUMN_COLLISION };
        cells[col] = term;
      }
      const r = parsed[Math.floor(e / 2)];
      out.push({ cells, subtracted: e % 2 === 0, rest: e % 2 === 1 ? r.rest : "" });
    }
    return { rows: out, width };
  }

  /** The array lines for one stack, as bodies (no line endings). */
  function longDivArrayBodies(columns) {
    const bodies = [];
    const lastIndex = columns.rows.length - 1;
    columns.rows.forEach((row, i) => {
      if (row.subtracted) {
        bodies.push(["-(", ...row.cells, ")"].join(" & ") + " \\\\ \\hline");
        return;
      }
      let rest = row.rest;
      const hasBreak = /\\\\/.test(rest);
      if (i === lastIndex) rest = rest.replace(/\s*\\\\/, "");
      else if (!hasBreak) rest = " \\\\" + (rest.trim() ? " " + rest.trim() : "");
      bodies.push(["", ...row.cells, ""].join(" & ") + rest);
    });
    return bodies;
  }

  /**
   * Rewrite each long division's fraction stack as columns, one per power of
   * the variable (EX-23). Pure. A block holding a fused row, or whose columns
   * cannot be worked out, is refused whole and left as written.
   *
   * @param {string} text
   * @returns {{ text: string, rewritten: number[], refused: number[],
   *   rewrittenAt: Array<{ inputLine: number, outputLine: number, row: string }>,
   *   refusedAt: Array<{ inputLine: number, outputLine: number, row: string,
   *   reason: string }>, lineMap: (number[]|null), outputLineCount: (number|null) }}
   *   `rewritten` and `refused` hold each division's first line (1-based, in
   *   the input); `...At` also gives the line in the returned text.
   *   NL-2: `lineMap[k]` is the line in the returned text of input line k + 1.
   *   A line inside a replaced range (a stack's first row to its `aligned`
   *   end) maps to that division's own `outputLine`. `lineMap` is null (the
   *   identity) when the text was returned as it came in without being split.
   */
  function rewriteLongDivisionStacks(text) {
    const unchanged = {
      text,
      rewritten: [],
      refused: [],
      rewrittenAt: [],
      refusedAt: [],
      lineMap: null,
      outputLineCount: null,
    };
    if (typeof text !== "string" || !/\\frac/.test(text)) return unchanged;
    if (!LONGDIV_STATEMENT.test(text)) return unchanged;

    const lines = longDivSplitKeep(text);
    const stacks = longDivFindStacks(lines);
    if (stacks.length === 0) return unchanged;

    const eolDefault = (text.match(/\r\n|\n|\r/) || ["\n"])[0];
    // Each accepted stack replaces the lines from its first row to its
    // `aligned`'s end: the statement's block closes, the columns follow, and
    // any rows left after the stack open a second block.
    const replaceFrom = new Map(); // first row index -> { to, lines }
    const divisionRows = new Map(); // division line index -> { kind, reason }
    for (const stack of stacks) {
      if (stack.fused) {
        divisionRows.set(stack.divLine, { kind: "refused", reason: LONGDIV_REFUSAL.FUSED_ROW });
        continue;
      }
      const refuse = (reason) =>
        divisionRows.set(stack.divLine, { kind: "refused", reason });

      const beginBody = stack.beginLine >= 0 ? lines[stack.beginLine].body : "";
      const open = beginBody.replace(/\\begin\{aligned\}\s*$/, "").trim();
      const close = LONGDIV_BLOCK_DELIMITERS[open];
      const endBody = stack.endLine >= 0 ? lines[stack.endLine].body : "";
      const endMatch = endBody.match(/^\s*\\end\{aligned\}\s*(\$\$|\\\])?\s*$/);
      if (
        close === undefined ||
        !/\\begin\{aligned\}\s*$/.test(beginBody) ||
        !endMatch ||
        (endMatch[1] || "") !== close
      ) {
        refuse(LONGDIV_REFUSAL.STRUCTURE);
        continue;
      }

      const columns = longDivBuildColumns(lines, stack);
      if (columns.reason) {
        refuse(columns.reason);
        continue;
      }

      const eol = lines[stack.rows[0]].eol || lines[stack.divLine].eol || eolDefault;
      const spec = "r".repeat(columns.width + 2);
      const block = [
        "\\end{aligned}" + close,
        open + "\\begin{array}{" + spec + "}",
        ...longDivArrayBodies(columns),
        "\\end{array}" + close,
      ].map((body) => ({ body, eol }));
      const remaining = lines
        .slice(stack.rows[stack.rows.length - 1] + 1, stack.endLine)
        .filter((l) => l.body.trim() !== "");
      if (remaining.length > 0) {
        block.push({ body: open + "\\begin{aligned}", eol });
        remaining.forEach((l) => block.push({ body: l.body, eol: l.eol || eol }));
        block.push(lines[stack.endLine]);
      } else {
        // The original `aligned` end is gone, so the array's end takes its ending.
        block[block.length - 1].eol = lines[stack.endLine].eol;
      }
      divisionRows.set(stack.divLine, { kind: "rewritten" });
      replaceFrom.set(stack.rows[0], {
        to: stack.endLine,
        lines: block,
        divLine: stack.divLine,
      });
    }

    const out = [];
    const result = { ...unchanged, rewritten: [], refused: [], rewrittenAt: [], refusedAt: [] };
    // NL-2: each input line's line in the output (see the JSDoc above).
    const lineMap = new Array(lines.length);
    const divisionOutputLine = new Map(); // division line index -> output line
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const division = divisionRows.get(i);
      if (division) {
        result[division.kind].push(i + 1);
        const at = { inputLine: i + 1, outputLine: out.length + 1, row: l.body };
        if (division.kind === "refused") at.reason = division.reason;
        result[division.kind + "At"].push(at);
        divisionOutputLine.set(i, at.outputLine);
      }
      const swap = replaceFrom.get(i);
      if (swap) {
        // The division's row comes before the stack, so its line is known.
        const inside = divisionOutputLine.get(swap.divLine);
        for (let k = i; k <= swap.to; k++) lineMap[k] = inside;
        swap.lines.forEach((x) => out.push(x));
        i = swap.to;
        continue;
      }
      lineMap[i] = out.length + 1;
      out.push(l);
    }
    result.text =
      replaceFrom.size === 0 ? text : out.map((l) => l.body + l.eol).join("");
    result.lineMap = lineMap;
    result.outputLineCount = out.length;
    return result;
  }

  class MathPixAIEnhancer {
    /**
     * Create a new MathPixAIEnhancer instance
     */
    constructor() {
      logInfo("Creating MathPixAIEnhancer instance...");

      /**
       * Timing log for Phase 7.3 research - captures processing stage timestamps
       * @type {Array<Object>}
       */
      this.timingLog = [];

      /**
       * Flag indicating initialisation state
       * @type {boolean}
       */
      this.isInitialised = false;

      /**
       * Flag indicating processing state
       * @type {boolean}
       */
      this.isProcessing = false;

      /**
       * Reference to session restorer (lazy loaded)
       * @type {Object|null}
       */
      this.sessionRestorer = null;

      /**
       * Active data provider (Phase 8A)
       * Set explicitly via setDataProvider() or auto-created as resume provider
       * @type {Object|null}
       */
      this.dataProvider = null;

      /**
       * OpenRouter Embed instance (created per request)
       * @type {Object|null}
       */
      this.embed = null;

      /**
       * Current modal ID (for UniversalModal)
       * @type {string|null}
       */
      this.currentModalId = null;

      /**
       * Current modal instance reference
       * @type {Object|null}
       */
      this.currentModal = null;

      /**
       * Abort controller for cancellation
       * @type {AbortController|null}
       */
      this.abortController = null;

      // Enhancement state
      /**
       * Original MMD content before enhancement
       * @type {string}
       */
      this.originalMMD = "";

      /**
       * Enhanced MMD content from LLM
       * @type {string}
       */
      this.enhancedMMD = "";

      /**
       * Currently selected model ID
       *
       * AW-22: seeded through `_defaultModelForProvider` rather than from a
       * literal; I5-1 moved the ids that resolver reads out of this file and
       * into the shared registry, leaving this line unchanged.
       * This line previously read "anthropic/claude-sonnet-4" — an id in
       * neither the prompts JSON nor any vision list, and the LIVE default
       * whenever the config fetch failed, while the dead `FALLBACK_MODEL`
       * constant named a third model entirely.
       *
       * AW-36: THE SEED IS null UNDER AN UNRECOGNISED PROVIDER, and null is
       * deliberately the value rather than `""` or a stale literal. A literal
       * would reintroduce the borrow this parcel removed, one indirection
       * further away from the resolver and therefore harder to find; `""` is
       * falsy in the same places null is but reads as "a model id we have",
       * which is the confusion the sentinel exists to prevent. null then flows
       * into `_preflightRefusal`, whose `isModelPdfCapable` returns false for a
       * non-string, so the journey refuses with the existing refusal sentence
       * rather than dereferencing this property. On every recognised provider
       * this line is unchanged.
       *
       * @type {string|null}
       */
      this.selectedModel = this._defaultModelForProvider();

      /**
       * Selected PDF processing engine (Phase 7.4)
       * @type {'native'|'mistral-ocr'}
       */
      this.selectedEngine = "native";

      /**
       * Whether extended thinking / reasoning is enabled
       * @type {boolean}
       */
      this.reasoningEnabled = false;

      /**
       * M-10g: true once the person has changed the checkbox themselves. Until
       * then the default follows the selected model (REASONING_DEFAULT_ON_MODELS).
       * @type {boolean}
       */
      this.reasoningChosen = false;

      /**
       * Whether multi-pass verification is enabled (Phase 7.5H1/2)
       * When true, Pass 1 output is reviewed by a second API call
       * @type {boolean}
       */
      this.multiPassEnabled = false;

      /**
       * localStorage key for model + engine preferences (Phase 7.4)
       * @type {string}
       */
      this.enhancerPrefsKey = PREFS_KEY;

      // EA-2b: provider:changed subscriber handle, and the radio count the
      // picker's two-sided empty-state branch reads. Declared here so the shape
      // of an instance is complete at construction rather than growing later.
      this._providerChangedHandler = null;
      this._lastModelOptionsCount = -1;

      // AV-1: keep the selection servable whenever the provider moves, with or
      // without a dialog open. The AI tab also asks at read time, so the order
      // of listeners does not matter.
      window.addEventListener("provider:changed", () =>
        this.syncModelToProvider(),
      );

      /**
       * Cached DOM elements
       * @type {Object}
       */
      this.elements = {
        enhanceBtn: null,
      };

      /**
       * Loaded prompt configuration from JSON
       * @type {Object|null}
       */
      this.prompts = null;

      /**
       * Model configurations from JSON
       * @type {Object|null}
       */
      this.models = null;

      this.loadedPromptPath = null;
      this.loadedPromptVersion = null;
      this.loadedPromptLabel = null;

      /**
       * Last error message for display
       * @type {string|null}
       */
      this.lastError = null;

      /**
       * Current processing stage
       * @type {string}
       */
      this.currentStage = "";

      /**
       * Current progress percentage
       * @type {number}
       */
      this.currentProgress = 0;

      /**
       * Elapsed time interval ID (Phase 7.3J)
       * @type {number|null}
       */
      this.elapsedInterval = null;

      /**
       * Elapsed time start timestamp (Phase 7.3J)
       * @type {number|null}
       */
      this.elapsedStartTime = null;

      /**
       * Flag indicating if PDF has been rendered in results view
       * Used for lazy-loading PDF column
       * @type {boolean}
       */
      this.pdfRendered = false;

      /**
       * PDF.js document reference for zoom/navigation
       * @type {Object|null}
       */
      this.pdfDocument = null;

      /**
       * Current PDF zoom scale
       * @type {number}
       */
      this.currentPdfScale = 1;

      /**
       * Enhancement statistics (timing, tokens, cost)
       * @type {Object|null}
       */
      this.stats = null;

      /**
       * Diff statistics (lines changed, etc.)
       * @type {Object|null}
       */
      this.diffStats = null;

      /**
       * Whether to show diff highlighting in MMD columns (Phase 7.2E)
       * @type {boolean}
       */
      this.showDiff = true;

      /**
       * Whether scroll sync is enabled between Original and Enhanced columns (Phase 7.3K)
       * @type {boolean}
       */
      this.syncScrollEnabled = false;

      /**
       * Flag to prevent scroll event loops during sync (Phase 7.3K)
       * @type {boolean}
       */
      this.isSyncingScroll = false;

      /**
       * Bound scroll handler references for cleanup (Phase 7.3K, extended 7.3L)
       * @type {{ original: Function|null, enhanced: Function|null, preview: Function|null }}
       */
      this.scrollHandlers = { original: null, enhanced: null, preview: null };

      /**
       * Scroll sync mode (Phase 7.3L)
       * 'mmd' = Original + Enhanced only; 'all' = Original + Enhanced + Preview
       * @type {'mmd'|'all'}
       */
      this.scrollSyncMode = "mmd";

      /**
       * Cached structural analysis from MMD Analyser (Phase 7.5F)
       * Populated during buildUserPrompt() for UI display
       * @type {Object|null}
       */
      this.lastStructuralAnalysis = null;

      /**
       * Cached semantic analysis from Lines.json Mapper (Phase 7.5F)
       * Populated during buildUserPrompt() for UI display
       * @type {Object|null}
       */
      this.lastSemanticAnalysis = null;

      /**
       * Validation warnings from post-enhancement checks (Phase 7.5F)
       * Array of { severity, message, detail } objects
       * @type {Array<Object>}
       */
      this.validationWarnings = [];

      /**
       * Extracted uncertainty metadata from %% AI: comments (Phase 7.5L)
       * Populated by extractUncertaintyMetadata() after LLM response
       * @type {Array<{lineNumber: number, comment: string, contextLine: string}>}
       */
      this.uncertaintyMetadata = [];

      /**
       * Read-only M-2 findings for the enhanced MMD, set after validation.
       * @type {Array<{check: string, rule: string, line: number, text: string, message: string}>}
       */
      this.mmdCheckFindings = [];

      /**
       * Set after a table is converted from the checks panel (M-2c); shown
       * in the panel as the converted item's replacement, then cleared by
       * the next run.
       * @type {string|null}
       */
      this.mmdConvertedNote = null;
    }

    // ==========================================================================
    // TIMING LOGGING (Phase 7.3 Research)
    // ==========================================================================

    /**
     * Log a timing event for Phase 7.3 research data collection
     * Records timestamps and elapsed time for performance analysis
     *
     * @param {string} stage - Name of the processing stage
     * @param {Object} [details={}] - Additional details to log
     */
    logTiming(stage, details = {}) {
      const entry = {
        stage,
        timestamp: Date.now(),
        elapsed:
          this.timingLog.length > 0
            ? Date.now() - this.timingLog[0].timestamp
            : 0,
        ...details,
      };
      this.timingLog.push(entry);
      console.log(`[AI-TIMING] ${stage}:`, JSON.stringify(entry));
    }

    // ==========================================================================
    // ELAPSED TIMER (Phase 7.3J)
    // ==========================================================================

    /**
     * Start the elapsed time counter display
     * Updates every second showing "Xs elapsed" in the processing UI
     */
    startElapsedTimer() {
      this.stopElapsedTimer(); // safety: clear any previous
      this.elapsedStartTime = Date.now();
      logDebug("Elapsed timer started");

      this.elapsedInterval = setInterval(() => {
        const seconds = Math.floor((Date.now() - this.elapsedStartTime) / 1000);
        const display = document.getElementById("ai-elapsed-display");
        if (display) {
          display.textContent = `${seconds}s elapsed`;
        }
      }, 1000);
    }

    /**
     * Stop the elapsed time counter
     * Safe to call multiple times (idempotent)
     */
    stopElapsedTimer() {
      if (this.elapsedInterval) {
        clearInterval(this.elapsedInterval);
        this.elapsedInterval = null;
        logDebug("Elapsed timer stopped");
      }
    }

    // ==========================================================================
    // INITIALISATION
    // ==========================================================================

    /**
     * Initialise the AI Enhancer module
     * Caches elements and loads configuration
     *
     * @returns {Promise<boolean>} True if initialised successfully
     */
    async init() {
      if (this.isInitialised) {
        logDebug("Already initialised");
        return true;
      }

      logInfo("Initialising AI Enhancer...");

      try {
        // Cache DOM elements
        this.cacheElements();

        // Load prompt configuration
        let initialPath = AI_ENHANCER_CONFIG.PROMPTS_PATH;
        try {
          const stored = localStorage.getItem(PROMPT_VARIANT_STORAGE_KEY);
          if (stored && typeof stored === "string" && stored.length > 0) {
            initialPath = stored;
            logInfo(`Restoring persisted prompt variant: ${stored}`);
          }
        } catch (error) {
          logWarn(
            "Could not read persisted prompt variant from localStorage:",
            error.message,
          );
        }

        try {
          await this.loadPromptConfig(initialPath);
        } catch (error) {
          if (initialPath !== AI_ENHANCER_CONFIG.PROMPTS_PATH) {
            logWarn(
              `Failed to restore persisted variant ${initialPath} — clearing and falling back to default.`,
              error.message,
            );
            try {
              localStorage.removeItem(PROMPT_VARIANT_STORAGE_KEY);
            } catch (clearError) {
              logWarn(
                "Could not clear stale persisted variant:",
                clearError.message,
              );
            }
            await this.loadPromptConfig();
          }
        }

        // Set initial button state
        this.updateButtonState();

        this.isInitialised = true;
        logInfo("AI Enhancer initialised successfully");

        return true;
      } catch (error) {
        logError("Failed to initialise AI Enhancer:", error);
        return false;
      }
    }

    /**
     * Cache DOM element references
     */
    cacheElements() {
      logDebug("Caching DOM elements...");

      // Resume mode button
      this.elements.enhanceBtn = document.getElementById(
        "resume-ai-enhance-btn",
      );

      if (!this.elements.enhanceBtn) {
        logDebug(
          "Resume AI Enhance button not found in DOM (may not be in resume mode)",
        );
      } else {
        logDebug("Resume AI Enhance button cached");
      }

      // Upload mode button (Phase 8 - Conv AD)
      this.elements.uploadEnhanceBtn = document.getElementById(
        "upload-ai-enhance-btn",
      );

      if (this.elements.uploadEnhanceBtn) {
        logDebug("Upload AI Enhance button cached");
      }
    }

    /**
     * Load prompt configuration from JSON file
     *
     * @param {string} [path] - Optional path to prompt JSON; defaults to AI_ENHANCER_CONFIG.PROMPTS_PATH
     * @returns {Promise<void>}
     */
    async loadPromptConfig(path = AI_ENHANCER_CONFIG.PROMPTS_PATH) {
      logDebug("Loading prompt configuration...");

      try {
        const response = await fetch(path);

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        const config = await response.json();

        this.prompts = config.systemPrompt;

        // EA-2c: config.models is now a MAP keyed by provider id. The whole map
        // is kept, and this.models is pointed at the active provider's set —
        // which is what every one of the twenty-odd existing readers of
        // this.models already expects, so none of them changes.
        this.recommendedByProvider = this.normaliseRecommendedSets(
          config.models,
        );
        this.models = this.getRecommendedModels();

        // AW-22: the default is the PROVIDER'S OWN measured best, resolved
        // through `_defaultModelForProvider` — over the shared registry since
        // I5-1. This block previously took "whichever
        // entry carries recommended: true first", so the default was decided
        // by JSON key order — rename a key or reorder the file and the shipped
        // default moves silently.
        //
        // The first-recommended rule is KEPT as a second rung, because
        // getRecommendedModels drops any entry failing the provider-membership
        // or PDF-capability filters: if the preferred id is dropped, falling to
        // a recommended entry that survived is better than keeping a
        // constructor seed the picker is not offering.
        //
        // AW-36: `preferredId` can now be null (a provider the shared registry
        // does not recognise). THAT RUNG BELOW MUST STILL RUN, and it does
        // without a guard here: `model.id === null` is false for every entry,
        // so the find below simply misses and the first-recommended rung takes
        // over. Do NOT add an early return on a null preferredId — the whole
        // point of the second rung is to answer when the preferred id is not
        // servable, and "no preferred id at all" is that case in its purest
        // form. The logWarn in the else branch reports `preferred: null`, which
        // is a log line and not a spoken one.
        const preferredId = this._defaultModelForProvider();
        const preferredEntry = Object.values(this.models || {}).find(
          (model) => model.id === preferredId,
        );

        if (preferredEntry) {
          this.selectedModel = preferredEntry.id;
        } else {
          const firstRecommended = Object.values(this.models || {}).find(
            (model) => model.recommended,
          );
          if (firstRecommended) {
            this.selectedModel = firstRecommended.id;
            logWarn(
              "The preferred default is not in this provider's servable set; falling back to the first recommended entry.",
              { preferred: preferredId, using: firstRecommended.id },
            );
          }
        }

        this.loadedPromptPath = path;
        this.loadedPromptVersion = config.version || null;
        this.loadedPromptLabel = config.label || null;

        logInfo("Prompt configuration loaded", {
          path: this.loadedPromptPath,
          version: this.loadedPromptVersion,
          label: this.loadedPromptLabel,
          providers: Object.keys(this.recommendedByProvider || {}),
          modelsCount: Object.keys(this.models || {}).length,
          defaultModel: this.selectedModel,
        });
      } catch (error) {
        logError("Failed to load prompt configuration:", error);

        // Set fallback defaults
        this.prompts = {
          role: "You are an expert mathematical document reviewer.",
          task: "Correct OCR errors in the provided MMD document.",
          principles: [],
          domainContext: null,
          guidelines: ["Focus on mathematical notation accuracy"],
          commonErrors: [],
          outputFormat: "Return the complete corrected MMD document.",
        };

        // EA-2c: the emergency fallback is an OpenRouter model, so it belongs
        // under the openrouter key. Cost fields are gone from here too — the
        // registry is the single source, via calculateCost.
        // AW-22: this emergency set named "anthropic/claude-sonnet-4" with a
        // maxTokens of 8192. Both were wrong by the time they were read: that
        // id is in no vision list and no current catalogue, and the 8,192 cap
        // is the ceiling AW-17 measured returning zero characters of content
        // on a reasoning model. It now names the SAME id the rest of the file
        // defaults to, so the two cannot drift, and carries no maxTokens so
        // MAX_OUTPUT_TOKENS applies.
        //
        // I5-1: THIS WAS THE THIRD READER AND IT READ THE MAP DIRECTLY, not the
        // resolver — `AI_ENHANCER_CONFIG.DEFAULT_BY_PROVIDER.openrouter`. With
        // the map deleted it now goes through the resolver like the other two,
        // which is why the count in `_defaultModelForProvider`'s own comment
        // moved from two call sites to three. The explicit "openrouter" is
        // DELIBERATE and not a borrow: this emergency set is an OpenRouter set,
        // as the sentence above it says, so it must ask for the OpenRouter
        // recommendation rather than the active provider's.
        this.recommendedByProvider = {
          openrouter: {
            fable: {
              id: this._defaultModelForProvider("openrouter"),
              name: "Claude Opus 5.6",
              description: "Balanced performance",
              recommended: true,
            },
          },
        };
        this.models = this.getRecommendedModels();

        this.loadedPromptPath = path;
        this.loadedPromptVersion = null;
        this.loadedPromptLabel = null;

        if (path !== AI_ENHANCER_CONFIG.PROMPTS_PATH) {
          throw error;
        }
      }
    }

    async setPromptVariant(path) {
      if (typeof path !== "string" || path.trim().length === 0) {
        logError("setPromptVariant: path must be a non-empty string");
        return { success: false, error: "Invalid path" };
      }

      const previousState = {
        prompts: this.prompts,
        models: this.models,
        selectedModel: this.selectedModel,
        loadedPromptPath: this.loadedPromptPath,
        loadedPromptVersion: this.loadedPromptVersion,
        loadedPromptLabel: this.loadedPromptLabel,
      };

      logInfo(`Switching prompt variant to: ${path}`);

      const previousModel = this.selectedModel;

      try {
        await this.loadPromptConfig(path);
      } catch (error) {
        logError(
          `Failed to load prompt variant from ${path} — restoring previous state`,
          error,
        );
        this.prompts = previousState.prompts;
        this.models = previousState.models;
        this.selectedModel = previousState.selectedModel;
        this.loadedPromptPath = previousState.loadedPromptPath;
        this.loadedPromptVersion = previousState.loadedPromptVersion;
        this.loadedPromptLabel = previousState.loadedPromptLabel;
        return { success: false, error: error.message };
      }

      if (previousModel && this.models && this.models[Object.keys(this.models).find((k) => this.models[k].id === previousModel)]) {
        this.selectedModel = previousModel;
        logDebug(`Preserved user model selection: ${previousModel}`);
      }

      try {
        if (path === AI_ENHANCER_CONFIG.PROMPTS_PATH) {
          localStorage.removeItem(PROMPT_VARIANT_STORAGE_KEY);
          logDebug("Cleared persisted variant (set back to production path)");
        } else {
          localStorage.setItem(PROMPT_VARIANT_STORAGE_KEY, path);
          logDebug(`Persisted variant path: ${path}`);
        }
      } catch (error) {
        logWarn("Could not persist prompt variant:", error.message);
      }

      return {
        success: true,
        path: this.loadedPromptPath,
        version: this.loadedPromptVersion,
        label: this.loadedPromptLabel,
      };
    }

    getPromptVersion() {
      return {
        path: this.loadedPromptPath,
        version: this.loadedPromptVersion,
        label: this.loadedPromptLabel,
        identifier: this.loadedPromptLabel
          ? `${this.loadedPromptVersion || "unknown"}-${this.loadedPromptLabel}`
          : (this.loadedPromptVersion || "unknown"),
      };
    }

    async clearPromptVariant() {
      try {
        localStorage.removeItem(PROMPT_VARIANT_STORAGE_KEY);
        logInfo("Cleared persisted prompt variant; reloading production prompt");
      } catch (error) {
        logWarn("Could not clear persisted prompt variant:", error.message);
      }
      return await this.setPromptVariant(AI_ENHANCER_CONFIG.PROMPTS_PATH);
    }

    // ==========================================================================
    // ENHANCER PREFERENCE PERSISTENCE (Phase 7.4)
    // ==========================================================================

    /**
     * Load model and engine preferences from localStorage
     * Validates that saved model exists in prompts.json or registry,
     * and that saved engine is a valid option
     */
    loadEnhancerPreferences() {
      try {
        // CM-4: the model comes from the one reader the AI tab also uses.
        const choice = readSavedModelChoice(this.enhancerPrefsKey);
        if (choice) {
          this.selectedModel = choice;
          logDebug("Restored model preference:", choice);
        } else if (
          this._restoredModel &&
          this.selectedModel === this._restoredModel
        ) {
          // The selection came from a saved choice that no longer counts.
          this.selectedModel =
            this._defaultModelForProvider() || this.selectedModel;
        }
        this._restoredModel = choice;

        const prefs = readStoredPrefs(this.enhancerPrefsKey);
        if (!prefs) {
          // M-10g: nothing saved, so the per-model default decides.
          this._applyReasoningDefault();
          return;
        }
        logDebug("Loading enhancer preferences:", prefs);

        // EA-2b: a remembered id can be valid AND belong to a provider the
        // person is no longer on. The discard is DELIBERATELY SILENT: logged,
        // never announced (it runs before the person has chosen anything).
        if (prefs.model && !choice) {
          if (!isServedByProvider(prefs.model)) {
            logWarn(
              "Saved model is not available with the current provider; falling back to the default:",
              prefs.model,
            );
          } else if (!isOfferedByMenus(prefs.model)) {
            logWarn("Saved model no longer available:", prefs.model);
          } else {
            logDebug("Saved model was a default, not a choice:", prefs.model);
          }
        }

        // Validate and apply engine preference
        const validEngines = ["native", "mistral-ocr"];
        if (prefs.engine && validEngines.includes(prefs.engine)) {
          this.selectedEngine = prefs.engine;
          logDebug("Restored engine preference:", prefs.engine);
        }

        // Restore reasoning preference
        // M-10g: a saved value is the person's own when the marker is present,
        // and also when it is an unmarked `true`: a save made before any choice
        // never writes `true` (see saveEnhancerPreferences), so an unmarked
        // `true` can only be a tick from before the marker existed. An
        // unmarked `false` is never a choice, so the per-model default applies.
        this.reasoningChosen =
          prefs.reasoningChosen === true || prefs.reasoning === true;
        if (this.reasoningChosen && typeof prefs.reasoning === "boolean") {
          this.reasoningEnabled = prefs.reasoning;
          this._syncReasoningBox();
          logDebug("Restored reasoning preference:", prefs.reasoning);
        } else {
          this._applyReasoningDefault();
        }

        // Restore multi-pass preference (Phase 7.5H1/2)
        if (typeof prefs.multiPass === "boolean") {
          this.multiPassEnabled = prefs.multiPass;
          logDebug("Restored multi-pass preference:", prefs.multiPass);
        }
      } catch (error) {
        logWarn("Failed to load enhancer preferences:", error);
      }
    }

    /**
     * M-10g: set reasoningEnabled from the per-model default, unless the person
     * has chosen. Keeps the checkbox (when present) showing what will be sent.
     *
     */
    _applyReasoningDefault() {
      if (!this.reasoningChosen) {
        this.reasoningEnabled = REASONING_DEFAULT_ON_MODELS.includes(
          this.selectedModel,
        );
      }
      this._syncReasoningBox();
    }

    /**
     * M-10bl-2: does the selected model always reason? Asked of the capability
     * module's public answer at CALL TIME, never cached (the module is a plain
     * global that may load after this file). Module absent: behave as for an
     * optional model and warn, never throw.
     *
     * @param {string} [modelId] - defaults to the selected model
     * @returns {boolean}
     */
    _reasoningMandatory(modelId) {
      const capability = window.MathPixModelCapability;
      if (!capability || typeof capability.reasoningMandatory !== "function") {
        logWarn(
          "M-10bl-2: MathPixModelCapability.reasoningMandatory is unavailable; treating reasoning as optional.",
        );
        return false;
      }
      return (
        capability.reasoningMandatory(
          modelId === undefined ? this.selectedModel : modelId,
        ) === true
      );
    }

    /**
     * M-10bl-2: is reasoning on for the request and the estimate? A model that
     * always reasons is on whatever the box last held; the person's own choice
     * (reasoningEnabled / reasoningChosen) is left as it was, so it comes back
     * if they switch to an optional model.
     *
     * @returns {boolean}
     */
    _reasoningOn() {
      return this._reasoningMandatory() || this.reasoningEnabled === true;
    }

    /**
     * M-10bl-2: make the checkbox (when present) show what will be sent. A
     * mandatory model shows ticked and carries aria-disabled (never disabled, so
     * it stays focusable); any other model shows the person's value and has the
     * attribute removed. No announcement: the help text is the voice.
     */
    _syncReasoningBox() {
      const box = document.getElementById("ai-reasoning-checkbox");
      if (!box) return;
      const mandatory = this._reasoningMandatory();
      box.checked = mandatory || this.reasoningEnabled === true;
      if (mandatory) {
        box.setAttribute("aria-disabled", "true");
      } else {
        box.removeAttribute("aria-disabled");
      }
    }

    /**
     * Save current model and engine preferences to localStorage
     *
     * CM-4: the model is written only for a choice. A pick of the provider's
     * default means "follow the default"; with no pick, whatever choice is
     * already stored is carried over untouched.
     *
     * @param {Object} [options]
     * @param {string} [options.pickedModel] - a model the person has just picked
     */
    saveEnhancerPreferences({ pickedModel } = {}) {
      try {
        const stored = readStoredPrefs(this.enhancerPrefsKey) || {};
        let model = stored.model;
        let modelChosen = stored.modelChosen === true;
        if (pickedModel && pickedModel !== this._defaultModelForProvider()) {
          model = pickedModel;
          modelChosen = true;
        } else if (pickedModel && model && isServedByProvider(model)) {
          // Picking the default forgets this provider's choice, never the other's.
          model = undefined;
          modelChosen = false;
        }

        const prefs = {
          engine: this.selectedEngine,
          // M-10g: before any choice the saved value is `false`, whatever the
          // per-model default has switched on, so a default is never read back
          // later as a tick (it would stay on for a model not on the list).
          reasoning: this.reasoningChosen ? this.reasoningEnabled : false,
          multiPass: this.multiPassEnabled,
        };
        // M-10g: the marker is written only once the person has chosen.
        if (this.reasoningChosen) prefs.reasoningChosen = true;
        if (model) prefs.model = model;
        if (model && modelChosen) prefs.modelChosen = true;
        localStorage.setItem(this.enhancerPrefsKey, JSON.stringify(prefs));
        logDebug("Saved enhancer preferences:", prefs);
      } catch (error) {
        logWarn("Failed to save enhancer preferences:", error);
      }
    }

    // ==========================================================================
    // BUTTON STATE MANAGEMENT
    // ==========================================================================

    /**
     * Check if AI enhancement is available
     *
     * Delegates to the active data provider (Phase 8A).
     * Auto-creates a resume provider if none is set (backwards compatibility).
     *
     * @returns {boolean} True if enhancement can be performed
     */
    isEnhancementAvailable() {
      const provider = this.ensureDataProvider();

      if (!provider) {
        logDebug("Enhancement unavailable: No data provider");
        return false;
      }

      return provider.isAvailable();
    }

    /**
     * Update the enhance button's enabled/disabled state
     *
     * Called when:
     * - Module initialises
     * - Session is restored
     * - Session changes
     */
    updateButtonState() {
      if (!this.elements.enhanceBtn) {
        this.cacheElements();
      }

      if (!this.elements.enhanceBtn) {
        logWarn("Cannot update button state: button not found");
        return;
      }

      const available = this.isEnhancementAvailable();
      const wasDisabled = this.elements.enhanceBtn.disabled;

      this.elements.enhanceBtn.disabled = !available || this.isProcessing;

      // Update ARIA attributes
      if (this.isProcessing) {
        this.elements.enhanceBtn.setAttribute("aria-busy", "true");
      } else {
        this.elements.enhanceBtn.removeAttribute("aria-busy");
      }

      if (wasDisabled !== this.elements.enhanceBtn.disabled) {
        logDebug("Button state updated", {
          available,
          disabled: this.elements.enhanceBtn.disabled,
          processing: this.isProcessing,
        });
      }
    }

    // ==========================================================================
    // DATA PROVIDER & SESSION RESTORER ACCESS (Phase 8A)
    // ==========================================================================

    /**
     * Set the active data provider explicitly.
     *
     * Called by upload mode (Conv AD) to wire the upload provider.
     * Resume mode uses auto-detection via ensureDataProvider().
     *
     * @param {Object|null} provider - Data provider or null to clear
     */
    setDataProvider(provider) {
      if (provider && !window.isValidDataProvider(provider)) {
        logError("setDataProvider: Invalid data provider — ignoring");
        return;
      }
      this.dataProvider = provider;
      logInfo(
        `Data provider ${provider ? "set: " + provider.mode : "cleared"}`,
      );
    }

    /**
     * LT-12: put the enhancer back on the open session. Convert mode's button
     * leaves an upload provider behind, and whoever asks about the document
     * next would get the converted one. A run in progress, and an open
     * correction dialog, keep their own document. Clearing is enough:
     * ensureDataProvider() makes the resume provider on the next ask.
     *
     * @returns {boolean} true when an upload provider was cleared
     */
    returnToOpenSession() {
      if (this.dataProvider?.mode !== "upload") return false;
      if (this.isProcessing || this._quietRun || this.currentModal?.isOpen) {
        return false;
      }
      this.setDataProvider(null);
      return true;
    }

    /**
     * Get the active data provider, auto-creating a resume provider
     * if none is set (backwards compatibility).
     *
     * @returns {Object|null} Active data provider or null
     */
    ensureDataProvider() {
      if (this.dataProvider) {
        return this.dataProvider;
      }

      // Auto-create resume provider for backwards compatibility
      const restorer = this.getSessionRestorer();
      if (restorer) {
        this.dataProvider = window.createResumeDataProvider(() =>
          this.getSessionRestorer(),
        );
        logDebug("Auto-created resume data provider");
        return this.dataProvider;
      }

      return null;
    }

    /**
     * Get reference to session restorer (lazy loaded)
     *
     * Retained for resume provider auto-creation and any direct
     * restorer access still needed outside data methods.
     *
     * @returns {Object|null} Session restorer instance
     */
    getSessionRestorer() {
      if (!this.sessionRestorer) {
        this.sessionRestorer = window.getMathPixSessionRestorer?.();
      }
      return this.sessionRestorer;
    }

    /**
     * Get current MMD content
     * Delegates to active data provider (Phase 8A)
     *
     * @returns {string} Current MMD content or empty string
     */
    getCurrentMMD() {
      const provider = this.ensureDataProvider();
      if (provider) {
        return provider.getMMDContent();
      }
      return "";
    }

    /**
     * Get source PDF file
     * Delegates to active data provider (Phase 8A)
     *
     * @returns {Blob|null} PDF blob or null
     */
    getSourcePDF() {
      const provider = this.ensureDataProvider();
      if (provider) {
        return provider.getSourcePDF();
      }
      return null;
    }

    /**
     * Get source filename
     * Delegates to active data provider (Phase 8A)
     *
     * @returns {string} Filename or 'Unknown'
     */
    getSourceFilename() {
      const provider = this.ensureDataProvider();
      if (provider) {
        return provider.getSourceFilename();
      }
      return "Unknown";
    }

    /**
     * Get lines.json data (Phase 7.5F)
     * Delegates to active data provider (Phase 8A)
     *
     * @returns {Object|null} Lines data object or null if unavailable
     */
    getLinesData() {
      const provider = this.ensureDataProvider();
      if (provider) {
        return provider.getLinesData();
      }
      return null;
    }

    // ==========================================================================
    // MODAL MANAGEMENT
    // ==========================================================================

    /**
     * Open the AI Enhancement modal
     *
     * Uses UniversalModal.Modal class for persistent control -
     * the modal stays open through configuration, processing, and results states.
     */
    async openModal() {
      logInfo("Opening AI Enhancement modal...");

      // Close any existing modal first (for "Try Again" flow)
      if (this.currentModal) {
        this.currentModal.close();
        this.currentModal = null;
        // Small delay to ensure DOM cleanup
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      if (!this.isEnhancementAvailable()) {
        logWarn("Cannot open modal: enhancement not available");
        if (window.notifyWarning) {
          window.notifyWarning(
            "AI Enhancement requires a PDF source with MMD content.",
          );
        }
        return;
      }

      // Store original MMD for comparison
      this.originalMMD = this.getCurrentMMD();
      this.enhancedMMD = "";
      this.lastError = null;
      this.pdfRendered = false;
      this.pdfDocument = null;
      this.currentPdfScale = 1;
      this.uncertaintyMetadata = [];
      this._stagedNotes = null; // NS-1: a reopened dialog starts with nothing staged
      this._slipCheck = null; // NS-3: and with no slip check read
      this.mmdCheckFindings = [];
      this.mmdConvertedNote = null;

      // Build modal content (without buttons - they go in footer)
      const content = this.buildConfigurationContent();

      try {
        // Create modal using Modal class for persistent control
        this.currentModal = new UniversalModal.Modal({
          title: AI_BOX_TITLE,
          content: content,
          size: "fullscreen",
          className: "ai-enhancement-modal",
          closeOnOverlayClick: false,
          onClose: () => {
            // EA-2b: drop the provider subscriber with the modal that owns it.
            // Unsubscribing here rather than in a global teardown keeps the
            // listener's lifetime identical to the surface it rebuilds.
            this._unsubscribeProviderChanged();
            if (this.isProcessing) {
              this.cancelEnhancement();
            }
          },
        });

        this.currentModal.open();

        // EA-2b: subscribe AFTER open, so a change arriving mid-construction
        // cannot rebuild a modal that does not exist yet.
        this._subscribeProviderChanged();

        // Inject footer buttons after modal is open
        this.updateFooterButtons("configuration");

        // Attach prompt preview toggle listener (lazy population)
        const previewDetails = document.querySelector(".ai-prompt-preview");
        if (previewDetails) {
          previewDetails.addEventListener("toggle", () => {
            if (previewDetails.open) {
              this.populatePromptPreview();
            }
          });
        }

        logDebug("Modal opened with persistent control");
      } catch (error) {
        logError("Modal error:", error);
      }
    }

    /**
     * Update footer buttons based on current state
     * @param {string} state - Current modal state: 'configuration', 'processing', 'results', 'error'
     */
    updateFooterButtons(state) {
      if (!this.currentModal) return;

      // CK-28b: this instance's own dialog, not the first one in the document
      const modalElement = ownOpenDialog(this.currentModal);
      if (!modalElement) {
        logWarn("Could not find open modal element");
        return;
      }

      // Find the modal container (where header and body are)
      const modalContainer = modalElement.querySelector(
        ".universal-modal-container",
      );
      if (!modalContainer) {
        logWarn("Could not find modal container");
        return;
      }

      let footer = modalContainer.querySelector(".universal-modal-footer");

      // Create footer if it doesn't exist
      if (!footer) {
        footer = document.createElement("div");
        footer.className = "universal-modal-footer";
        // Insert after the status element, or at end of container
        const statusElement = modalContainer.querySelector(
          ".universal-modal-status",
        );
        if (statusElement) {
          modalContainer.insertBefore(footer, statusElement);
        } else {
          modalContainer.appendChild(footer);
        }
        logDebug("Created footer element");
      }

      // Define buttons for each state
      const buttonConfigs = {
        configuration: [
          { text: "Cancel", type: "secondary", action: "cancelAIEnhancement" },
          {
            text: "Start Enhancement",
            type: "primary",
            action: "startAIEnhancement",
          },
        ],
        processing: [
          { text: "Cancel", type: "secondary", action: "cancelAIEnhancement" },
        ],
        results: [
          { text: "Discard", type: "secondary", action: "cancelAIEnhancement" },
          {
            text: "Try Again",
            type: "secondary",
            action: "openAIEnhancementModal",
          },
          {
            text: "Apply Changes",
            type: "primary",
            action: "applyAIEnhancement",
          },
        ],
        error: [
          { text: "Close", type: "secondary", action: "cancelAIEnhancement" },
          {
            text: "Try Again",
            type: "primary",
            action: "openAIEnhancementModal",
          },
        ],
      };

      const buttons = buttonConfigs[state] || buttonConfigs.configuration;

      // Build footer HTML
      footer.innerHTML = buttons
        .map(
          (btn) => `
        <button type="button" 
                class="universal-modal-button universal-modal-button-${btn.type}"
                onclick="window.${btn.action}()">
          ${btn.text}
        </button>
      `,
        )
        .join("");

      logDebug(`Footer buttons updated for state: ${state}`);
    }

    // ========================================================================
    // FIX-5b: THE REBUILD FOCUS SEAM
    // ========================================================================
    // updateFooterButtons above replaces footer.innerHTML, and setContent
    // replaces the modal body. Between them every state change destroys the
    // control the person was standing on. Measured at FIX-5a: the Start
    // Enhancement button is destroyed by the PROCESSING footer rebuild, at the
    // very beginning of a run, so the person is adrift for its whole duration
    // and not merely at the end. All three states therefore land focus.

    /**
     * The footer button whose visible label matches, or null.
     *
     * Read from the LIVE DOM after the rebuild on purpose: updateFooterButtons
     * replaces the footer innerHTML, so every reference taken before it is a
     * detached node that would focus nothing and report success to a proxy
     * check. Matching is on trimmed lowercase text, because the button label is
     * also its accessible name and there is no id to match on.
     *
     * @param {string} text the visible label
     * @returns {HTMLButtonElement|null}
     */
    _footerButtonByLabel(text) {
      const modalElement = ownOpenDialog(this.currentModal);
      const footer = modalElement?.querySelector(".universal-modal-footer");
      if (!footer) {
        logWarn("No modal footer to resolve a focus target from");
        return null;
      }
      const wanted = String(text).trim().toLowerCase();
      const found = Array.from(footer.querySelectorAll("button")).find(
        (b) => b.textContent.trim().toLowerCase() === wanted,
      );
      if (!found) {
        logWarn(`No footer button labelled ${wanted} to land focus on`);
      }
      return found || null;
    }

    /**
     * Speak a line AFTER the rebuild focus settle.
     *
     * ORDERING A (Matthew, 22 August 2026): focus moves at the rebuild, and the
     * spoken line is deferred behind it. Landing focus IS a focus change, and a
     * polite write landing within roughly ten milliseconds of one has been
     * measured lost — the reader is still working through the context change and
     * never speaks it, which is how parcels g-5 and g-8 lost theirs. The cost is
     * that the visible toast is delayed by the same amount, knowingly accepted.
     *
     * The notifier is resolved BY NAME at fire time, never captured: the shared
     * notification globals are published by a plain script and a module-scope
     * capture takes undefined.
     *
     * The settle is READ FROM THE FACADE, never copied. Where the facade is
     * absent the delay degrades to zero, which is exactly the behaviour before
     * this parcel — a page-configuration fault must not silence a line.
     *
     * @param {string} notifierName one of notifyInfo, notifySuccess, notifyError
     * @param {string} message the line to speak
     */
    _announceAfterRebuild(notifierName, message) {
      const settle =
        (window.UniversalModal &&
          window.UniversalModal.UNIVERSAL_MODAL_REBUILD_ANNOUNCE_SETTLE_MS) ||
        0;
      if (!settle) {
        logWarn(
          "Rebuild announce settle unavailable from UniversalModal; speaking immediately",
        );
      }

      // THE SUPERSEDE RULE (parcel FIX-5d). A deferred line carries the state it
      // describes, and a line whose state has ended is DROPPED rather than
      // spoken late. See _beginModalStateTransition for the measurement that
      // forced this.
      const scheduledForState = this._modalStateSeq;

      window.setTimeout(() => {
        if (this._modalStateSeq !== scheduledForState) {
          logWarn(
            `Dropping a superseded deferred line (${notifierName}): scheduled for modal state ${scheduledForState}, current state is ${this._modalStateSeq}. Line was: ${message}`,
          );
          return;
        }
        const notify = window[notifierName];
        if (typeof notify === "function") {
          notify(message);
        } else {
          logWarn(`Notifier ${notifierName} unavailable; line not spoken`);
        }
      }, settle);
    }

    /**
     * Is this run refusable before it starts? (parcel EA-5)
     *
     * Asks the two questions that are decidable from the resolved id alone, in
     * the same order initialiseEmbed asks them so the two layers cannot disagree
     * about which refusal a person hears. Returns the refusal SENTENCE to speak,
     * or null to proceed.
     *
     * READS THE SHARED CAPABILITY MODULE (parcel EA-4) rather than the
     * mathpix-context-ai.js facade. The boundary guards still read the facade and
     * are deliberately untouched by this parcel; repointing them is the hoist
     * parcel EA-4 named. New code goes to the shared home.
     *
     * FAIL OPEN on an absent module, with one logWarn, matching the recorded
     * consumer pattern and for the same reason the boundary guards give: an
     * absent module is a page-configuration fault, not a capability finding, and
     * refusing on it would take enhancement down completely.
     *
     * @returns {string|null} the refusal sentence, or null when nothing is
     *   decidable in advance
     */
    _preflightRefusal() {
      // The SAME id initialiseEmbed captures into resolvedModelId, read from the
      // same property, so the early check and the boundary guard provably assess
      // one value rather than two that happen to agree.
      const modelId = this.selectedModel;

      // ---- RF-1: no id to assess, asked BEFORE either capability question ----
      // THE SENTENCE MUST NAME THE CONDITION THE PERSON CAN ACT ON. Since AW-36
      // `_defaultModelForProvider` answers null for a provider the shared
      // registry does not recognise rather than borrowing OpenRouter's id, so a
      // null
      // `selectedModel` is a reachable state — `ProviderSwitcher.getActive()`
      // returns any stored string verbatim, which is how AW-35 measured it live
      // with `selectedProvider` set to `azure-inference`. Before this branch the
      // null fell through to the PDF question, `isModelPdfCapable(null)` refused
      // on its own non-string guard, and the person was told the selected model
      // could not read PDF files. They would then choose a vision-capable model
      // and be refused again, because nothing they can do to the MODEL fixes a
      // missing default for their PROVIDER.
      //
      // FIRST, AND AHEAD OF THE FAIL-OPEN BELOW, which is not an oversight.
      // Fail-open exists because an absent capability module is a
      // page-configuration fault rather than a capability finding, so refusing
      // on it would take enhancement down completely. This question is not a
      // capability question at all and needs no authority to answer: with no id
      // there is nothing for any authority to assess. Asking it first also means
      // the two orders below are untouched, which is what row 39.3 pins.
      // ---- WL-1: AN ABSENT REGISTRY MODULE REFUSES, asked FIRST of all ------
      // AHEAD OF RF-1's QUESTION, because RF-1's cannot see this condition. The
      // ladder in loadPromptConfiguration fills `selectedModel` with the first
      // `recommended: true` entry when no preferred id resolves, so the id is a
      // non-empty string and `isAbsentModelId` answers false. Before this
      // branch the run proceeded on that model, unannounced — the same shape
      // CF-1 measured in the alt-text lane and the worst way this seam can
      // fail, because the person is told nothing at all.
      //
      // IT REUSES RF-1's CONSTANT UNCHANGED. "No AI model is set up for the AI
      // provider you have selected." is already true of this condition, it is
      // already shipped and it was already HEARD at RF-2. A fourth sentence
      // would be a second way of saying one thing, and one of them would drift.
      //
      // THE HEALTHY PATH IS UNTOUCHED: a page carrying the registry answers
      // false here and reaches exactly the rungs it reached before.
      if (MathPixAIEnhancer._modelRegistryIsAbsent()) {
        logWarn(
          "WL-1 pre-flight: refusing because the shared model registry module is absent from the page, so no measured choice can be read for any provider. This is a page-configuration fault: check the script order in tools.html.",
          { model: modelId },
        );
        return MathPixAIEnhancer.ABSENT_MODEL_REFUSAL;
      }

      if (MathPixAIEnhancer.isAbsentModelId(modelId)) {
        logWarn(
          "RF-1 pre-flight: refusing because no model id is resolved for the active provider, before entering the processing state",
          {
            provider:
              typeof window.ProviderSwitcher?.getActive === "function"
                ? window.ProviderSwitcher.getActive()
                : "__switcher unavailable__",
            model: modelId,
          },
        );
        return MathPixAIEnhancer.ABSENT_MODEL_REFUSAL;
      }

      const capability = window.MathPixModelCapability;
      if (!capability) {
        logWarn(
          "EA-5 pre-flight skipped: MathPixModelCapability unavailable. Proceeding to the send-boundary guards, which fail open on the same reasoning.",
          { model: modelId },
        );
        return null;
      }

      // PDF FIRST, then provider membership. That is initialiseEmbed's order, and
      // matching it is not cosmetic: a model failing BOTH questions must produce
      // the SAME sentence here as it would at the boundary, or the hoist changes
      // what a person hears rather than only when they hear it.
      if (
        typeof capability.isModelPdfCapable === "function" &&
        !capability.isModelPdfCapable(modelId)
      ) {
        logWarn(
          "EA-5 pre-flight: refusing a model that cannot read PDF files, before entering the processing state",
          { model: modelId },
        );
        return capability.NON_PDF_REFUSAL;
      }

      if (
        typeof capability.isModelProviderAvailable === "function" &&
        !capability.isModelProviderAvailable(modelId)
      ) {
        logWarn(
          "EA-5 pre-flight: refusing a model the active provider does not serve, before entering the processing state",
          { model: modelId },
        );
        return capability.PROVIDER_REFUSAL;
      }

      return null;
    }

    /**
     * Open a new modal state, invalidating any deferred line still in flight for
     * the state being left.
     *
     * WHY THIS EXISTS, measured at the FIX-5c listen on 23 August 2026, real
     * NVDA on DINING with speech capture. On the PDF-refusal journey the whole
     * processing state lasts about twenty milliseconds, because the capability
     * guard refuses before any request is built. The start line, deferred by the
     * rebuild settle, therefore arrived 978 ms AFTER the failure had already
     * been announced, and the person was told:
     *     Enhancement Failed, heading level 3
     *     AI enhancement started. Preparing... please wait.
     *     Enhancement failed: The selected model cannot read PDF files...
     * They were told the run was starting after being told it had failed. That
     * is a REGRESSION the deferral itself introduced — before the settle existed
     * the start line fired synchronously and could not arrive out of order.
     *
     * WHY A FIRE-TIME CHECK RATHER THAN A CANCEL, and this is the load-bearing
     * design choice. Cancelling the pending timer on each transition leaves a
     * race: a transition landing between the cancel and the next schedule can
     * still leave a stale timer armed, and the shape has to be got right at
     * every call site. Comparing the token AT FIRE TIME cannot speak a stale
     * line by construction — the check is one place, it runs last, and a new
     * call site inherits it for free. Fire-and-forget is kept deliberately.
     *
     * @param {string} stateName for the log only
     * @returns {number} the token now current
     */
    _beginModalStateTransition(stateName) {
      this._modalStateSeq = (this._modalStateSeq || 0) + 1;
      logDebug(
        `Modal state transition to ${stateName}, token ${this._modalStateSeq}`,
      );
      return this._modalStateSeq;
    }

    /**
     * Handle modal button actions
     *
     * @param {string|boolean} result - Modal action result
     */
    async handleModalAction(result) {
      logDebug("Modal action:", result);

      switch (result) {
        case "start":
          await this.startEnhancement();
          break;

        case "apply":
          await this.applyEnhancement();
          break;

        case "retry":
          // Re-open modal for another attempt
          this.openModal();
          break;

        case "cancel":
        case false:
        case "background":
        case "escape":
          this.cancelEnhancement();
          break;

        default:
          logDebug("Unhandled modal action:", result);
      }
    }

    /**
     * Build configuration state content for modal
     * @returns {string} HTML content
     */
    buildConfigurationContent() {
      const filename = this.getSourceFilename();
      const mmdLength = this.originalMMD.length;
      const lineCount = this.originalMMD.split("\n").length;
      const estimatedTokens = Math.ceil(
        mmdLength / AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
      );

      // Load saved preferences before building UI
      this.loadEnhancerPreferences();

      // M-10j: after the preferences (and so the reasoning default) are applied
      const costDisplay = this.getCostDisplayText();

      return `
      <div class="ai-enhance-configuration" data-state="configuration">
        <!-- Description -->
        <p class="ai-enhance-description">
          AI will analyse your source PDF and correct OCR errors in the MMD output.
          This process uses the source document to verify mathematical notation.
        </p>

        <!-- Document Info -->
        <div class="ai-document-info" role="region" aria-label="Document information">
          <dl>
            <dt>Source file</dt>
            <dd id="ai-doc-filename">${this.escapeHtml(filename)}</dd>
            <dt>MMD lines</dt>
            <dd id="ai-doc-lines">${lineCount.toLocaleString()}</dd>
            <dt>Estimated tokens</dt>
            <dd id="ai-doc-tokens">~${estimatedTokens.toLocaleString()}</dd>
          </dl>
        </div>

        <!-- Model Selection (radio buttons for recommended models) -->
        <!-- EA-2b: under a non-OpenRouter provider every recommended id filters
             out, so the whole group is replaced by visible explanatory text
             rather than left as an empty radiogroup. Visible DOM only — no live
             region, no announcement; the person reads it when they get there. -->
        ${this.buildRecommendedModelSection()}

        <!-- Advanced Options: override model + engine (Phase 7.4) -->
        ${this.buildAdvancedOptions()}

        <!-- Cost Estimate -->
        <div class="ai-cost-estimate" role="region" aria-label="Cost estimate">
          <div class="ai-cost-estimate-label">Estimated cost:</div>
          <div class="ai-cost-estimate-value" id="ai-cost-value" role="status" aria-live="off">
            ${costDisplay}
          </div>
          <div class="ai-cost-estimate-note">
            Actual cost may vary based on response length.
          </div>
        </div>
      </div>
    `;
    }

    /**
     * Get vision-capable models from the model registry, grouped by cost tier
     * Excludes models already in the recommended list (this.models)
     * Phase 7.4
     *
     * @returns {{ low: Array, medium: Array, high: Array }} Models grouped by cost tier
     */
    getRegistryModels() {
      if (
        !window.modelRegistry ||
        typeof window.modelRegistry.getAllModels !== "function"
      ) {
        logDebug("Model registry not available");
        return { low: [], medium: [], high: [] };
      }

      try {
        const allModels = window.modelRegistry.getAllModels();

        // EA-2b DELETED a 13-entry function-local KNOWN_VISION_MODELS list that
        // used to sit here as a fourth branch of this filter. It was measured
        // inert before removal: the filter returns 159 models with it and 159
        // without, and the set difference is EMPTY — every id it named already
        // passes on capabilities. It was also function-local, referenced once,
        // and shared with nothing; the two 27-entry lists elsewhere are separate
        // module-scope copies in different files and cannot see it.
        const visionModels = allModels.filter(isVisionListed);

        // Deduplicate against recommended models
        const recommendedIds = new Set(
          Object.values(this.models || {}).map((m) => m.id),
        );
        const deduplicated = visionModels.filter(
          (m) => !recommendedIds.has(m.id),
        );

        // EA-2b: narrow to what the active provider serves AND what clears the
        // PDF send boundary, in that order. Membership alone is not enough —
        // measured, six azure ids pass membership and fail the PDF guard, so a
        // membership-only list would offer models initialiseEmbed then refuses.
        // Composing here means every model the select offers can be sent.
        const providerScoped = deduplicated.filter(
          (m) => this._isProviderAvailable(m.id) && this._isPdfCapable(m.id),
        );

        // Group by cost tier
        const grouped = { low: [], medium: [], high: [] };
        providerScoped.forEach((model) => {
          const inputCost = model.costs?.input || 0;
          const outputCost = model.costs?.output || 0;
          const avgCost = (inputCost + outputCost * 2) / 3;

          const LOW_MAX = 1.0;
          const MEDIUM_MAX = 10.0;

          if (model.isFree === true || avgCost < LOW_MAX) {
            grouped.low.push(model);
          } else if (avgCost < MEDIUM_MAX) {
            grouped.medium.push(model);
          } else {
            grouped.high.push(model);
          }
        });

        // Sort alphabetically within each group
        const sortByName = (a, b) =>
          (a.name || a.id).localeCompare(b.name || b.id);
        grouped.low.sort(sortByName);
        grouped.medium.sort(sortByName);
        grouped.high.sort(sortByName);

        logDebug("Registry models fetched:", {
          total: visionModels.length,
          deduplicated: deduplicated.length,
          providerScoped: providerScoped.length,
          low: grouped.low.length,
          medium: grouped.medium.length,
          high: grouped.high.length,
        });

        return grouped;
      } catch (error) {
        logWarn("Failed to get registry models:", error);
        return { low: [], medium: [], high: [] };
      }
    }

    /**
     * Build model selection radio options
     *
     * @returns {string} HTML for model options
     */
    /**
     * Normalise whatever `config.models` turned out to be into the
     * provider-keyed map the rest of this class expects.
     *
     * TWO SHAPES ARE ACCEPTED, and the legacy one is a WARNING, never an error
     * (EA-2c). Before this parcel the JSON carried a single flat set of three
     * OpenRouter models; a file still in that shape is treated as the
     * `openrouter` set, because that is what it factually was. Throwing on it
     * would take enhancement down for a file that is merely old.
     *
     * The two are told apart structurally rather than by a version field: a
     * per-provider map's values are themselves objects OF model entries, so
     * they have no `id` of their own. A flat set's values are model entries and
     * do. No entry in either shape can be mistaken for the other.
     *
     * Each entry is normalised so `label` and `name` are interchangeable —
     * EA-2c writes `label` in the JSON, every existing reader here reads
     * `name`, and neither had to change.
     *
     * @param {Object} raw config.models as parsed
     * @returns {Object} { [providerId]: { [key]: entry } }
     */
    normaliseRecommendedSets(raw) {
      if (!raw || typeof raw !== "object") {
        logWarn("Prompt config carries no models block; recommended sets empty");
        return {};
      }

      const values = Object.values(raw);
      const isLegacyFlat =
        values.length > 0 &&
        values.every((v) => v && typeof v === "object" && typeof v.id === "string");

      const map = isLegacyFlat ? { [AI_ENHANCER_CONFIG.DEFAULT_PROVIDER_ID]: raw } : raw;

      if (isLegacyFlat) {
        logWarn(
          "Prompt config uses the LEGACY flat models shape. Treating it as the openrouter recommended set. Migrate it to a provider-keyed map.",
        );
      }

      const out = {};
      for (const [providerId, set] of Object.entries(map)) {
        if (!set || typeof set !== "object") continue;
        out[providerId] = {};
        for (const [key, entry] of Object.entries(set)) {
          if (!entry || typeof entry.id !== "string") continue;
          out[providerId][key] = {
            ...entry,
            name: entry.name || entry.label || entry.id,
            label: entry.label || entry.name || entry.id,
          };
        }
      }
      return out;
    }

    /**
     * The model this provider defaults to — the ONE resolver over the shared
     * `window.MathPixModelRegistry`, asking it for the `mmd-correction` purpose
     * (parcel I5-1; previously over a local `DEFAULT_BY_PROVIDER` map, AW-22).
     *
     * Reached from THREE call sites, each of which once decided for itself: the
     * constructor seed, the post-config default selection in `loadPromptConfig`,
     * and — since I5-1 — the config-failure emergency set. Routing all three
     * here is what stops them naming three different models, which is the state
     * AW-22 found.
     *
     * THE COUNT HAS BEEN WRONG IN BOTH DIRECTIONS AND IS RE-DERIVED HERE.
     * Before AW-36 it read "three places … and the config-failure emergency
     * set", which over-counted: the emergency set read
     * `AI_ENHANCER_CONFIG.DEFAULT_BY_PROVIDER.openrouter` DIRECTLY and never
     * called this method, so AW-36 corrected it to two. I5-1 deleted that map,
     * so the emergency set now DOES call this method and the true figure is
     * three. Measured against comment-stripped source at each correction rather
     * than adjusted by arithmetic. The distinction matters for null-safety
     * review, because a reader auditing "every caller" works from this number.
     *
     * Resolves the ACTIVE provider at CALL time and never captures it —
     * `ProviderSwitcher` loads after this file, and the provider is shared
     * mutable state that the judge and the persistent profile both move
     * (AW-19's standing trap).
     *
     * AW-36 — AN UNRECOGNISED PROVIDER NOW RETURNS null RATHER THAN BORROWING
     * THE OpenRouter ENTRY. This line was
     * `map[active] || map[DEFAULT_PROVIDER_ID]`, and AW-35 measured the borrow
     * FIRING on the live page: with `selectedProvider` set to `azure-inference`
     * in localStorage, `getActive()` returns that id verbatim and this resolver
     * answered `anthropic/claude-fable-5` — an OpenRouter model resolved on
     * behalf of a provider nobody recognises. The alt-text adapter and the
     * Context tab both refuse under the identical condition, so the borrow was
     * the odd one of three seams rather than a considered choice.
     *
     * THE MEMBERSHIP TEST IS THIS MAP, NOT `ProviderSwitcher.isAvailable`.
     * That method conflates membership with CONFIGURATION — for `openrouter`
     * it reads the stored API key and returns false when it is absent — so
     * using it here would refuse a known provider merely because no key had
     * been saved, which is a far wider behaviour change than the defect
     * warrants. `getKnown()` membership would avoid that, but a provider can be
     * known and still absent from this map, in which case there is no id to
     * return anyway. Map membership is the local, stricter test, it subsumes
     * the other two, and it matches what the Context tab's resolver already
     * does (AW-29) — which is the point, since these two seams are folded
     * together by roadmap item 5.
     *
     * WHY null IS SAFE AT BOTH CALL SITES. The constructor seed becomes null,
     * and the pre-flight refusal (`_preflightRefusal`, ~:1706) calls
     * `isModelPdfCapable(null)`, which returns false on its own non-string
     * guard, so the journey refuses with the EXISTING `NON_PDF_REFUSAL`
     * sentence BEFORE `showProcessingState` (~:4428) can reach
     * `this.selectedModel.split("/")` at ~:4821. No sentence's wording changes;
     * only whether one is written at all. At the ladder, `model.id === null` is
     * false for every entry, so the preferred-entry rung simply misses and the
     * first-recommended rung below it still runs.
     *
     * @param {string} [providerId] defaults to the active provider
     * @returns {string|null} a model id, or null for a provider not in the map
     */
    _defaultModelForProvider(providerId) {
      const active =
        providerId ||
        (typeof window.ProviderSwitcher?.getActive === "function"
          ? window.ProviderSwitcher.getActive()
          : AI_ENHANCER_CONFIG.DEFAULT_PROVIDER_ID);

      // I5-1: the shared registry, reached at CALL time and never captured, for
      // the same reason the provider is — this file loads before nothing is
      // guaranteed about, and a module-scope capture of a global published by
      // another script is the dead-announcer shape AGENTS.md § Announcements
      // records ten call sites of.
      const registry = window.MathPixModelRegistry;
      const entry =
        registry && typeof registry.recommendedModel === "function"
          ? registry.recommendedModel(
              AI_ENHANCER_CONFIG.RECOMMENDATION_PURPOSE,
              active,
            )
          : null;

      if (!entry || typeof entry.modelId !== "string") {
        // FAIL CLOSED, NEVER OPEN. A hardcoded id here would reinstate exactly
        // the borrow AW-36 removed, one indirection further from the resolver
        // and therefore harder to find. null flows into `_preflightRefusal`,
        // whose `isAbsentModelId` answers true, and the person is told the
        // condition they can act on (RF-1's ABSENT_MODEL_REFUSAL).
        //
        // ONE WARNING COVERING BOTH CAUSES, and it names which it is. The
        // absent-module case is unreachable on a normally-loaded page — the
        // registry's script tag precedes this file — so it is reported loudly
        // rather than silently, on the EA-4 precedent. Both spellings carry
        // "no default registered for provider", which is what the seam rows
        // match on; the clause in front of it is what tells a reader whether to
        // go looking at the registry's contents or at the page's script order.
        logWarn(
          registry
            ? `_defaultModelForProvider: no default registered for provider '${active}'; returning null rather than borrowing another provider's id.`
            : `_defaultModelForProvider: the shared model registry is absent from the page, so no default registered for provider '${active}'; returning null rather than borrowing another provider's id.`,
        );
        return null;
      }
      return entry.modelId;
    }

    /**
     * The recommended set for one provider, filtered to entries that can
     * actually be sent.
     *
     * THE SINGLE READ POINT FOR BOTH JOURNEYS. `buildConfigurationContent` is
     * reached from `openModal` on the open path and from
     * `rebuildConfigurationBody` on the provider:changed path, and both funnel
     * through `buildModelOptions`, which calls this. So a provider switch is
     * honoured on the rebuild for the same reason it is honoured on the open —
     * there is one place that decides, not two that must be kept in step.
     *
     * Validation composes the EA-2b filters: a JSON entry that fails either the
     * PDF boundary or provider membership is dropped HERE rather than rendered
     * as a radio the send would then refuse. A misconfigured entry therefore
     * disappears quietly instead of becoming a dead control.
     *
     * @param {string} [providerId] defaults to the active provider
     * @returns {Object} { [key]: entry } — possibly empty
     */
    getRecommendedModels(providerId) {
      const active =
        providerId ||
        (typeof window.ProviderSwitcher?.getActive === "function"
          ? window.ProviderSwitcher.getActive()
          : AI_ENHANCER_CONFIG.DEFAULT_PROVIDER_ID);

      const set = (this.recommendedByProvider || {})[active];
      if (!set) {
        logWarn(
          "No recommended model set for the active provider; the picker will show the fallback message.",
          { provider: active },
        );
        return {};
      }

      const kept = {};
      for (const [key, entry] of Object.entries(set)) {
        if (!this._isProviderAvailable(entry.id)) {
          logWarn(
            "Recommended entry dropped: the active provider does not serve it.",
            { provider: active, model: entry.id },
          );
          continue;
        }
        if (!this._isPdfCapable(entry.id)) {
          logWarn(
            "Recommended entry dropped: it does not clear the PDF send boundary.",
            { provider: active, model: entry.id },
          );
          continue;
        }
        kept[key] = entry;
      }
      return kept;
    }

    /**
     * Is this id served by the provider the user currently has selected?
     *
     * One call-time reach into the capability facade, never a module-scope
     * capture: mathpix-context-ai.js loads AFTER this file in tools.html, so a
     * captured reference would be undefined here. Absent facade returns true —
     * a page-configuration fault must not empty the picker.
     *
     * @param {string} modelId
     * @returns {boolean}
     */
    _isProviderAvailable(modelId) {
      const capability = window.MathPixContextAI;
      if (typeof capability?.isModelProviderAvailable !== "function") {
        return true;
      }
      return capability.isModelProviderAvailable(modelId);
    }

    /**
     * Does this id clear the PDF send boundary?
     *
     * Composed with membership on the ADVANCED path so every model the list
     * offers can actually be sent. Without it the picker would offer the six
     * measured azure ids that pass membership and then fail the guard —
     * gpt-4o-mini, gpt-4o, DeepSeek-V3.1 and friends — which is the loud dead
     * end one layer in. The send-boundary guards themselves are untouched.
     *
     * @param {string} modelId
     * @returns {boolean}
     */
    _isPdfCapable(modelId) {
      const capability = window.MathPixContextAI;
      if (typeof capability?.isModelPdfCapable !== "function") {
        return true;
      }
      return capability.isModelPdfCapable(modelId);
    }

    /**
     * Subscribe to provider:changed for as long as the configuration modal is
     * open, rebuilding the picker body when the active provider moves.
     *
     * MEASURED CAVEAT, recorded because it decides how much this listener is
     * really doing: the provider switch fieldset (#provider-switch-fieldset in
     * tools.html) is a descendant of a body child, and makeBackgroundInert sets
     * inert on every `body > *:not(dialog):not(script):not(style)` while a
     * modal is open. So the switch is NOT operable in this tab while this modal
     * is up, and the main journey is carried by the BUILD-TIME filter, not by
     * this subscriber. What the subscriber genuinely serves is the CROSS-TAB
     * path — ProviderSwitcher._handleStorageEvent re-dispatches the same event
     * when another tab switches — plus any future programmatic setActive.
     * It is built regardless: cheap, and the cross-tab case is real.
     *
     * detail is { oldProvider, newProvider }, both always strings.
     */
    _subscribeProviderChanged() {
      if (this._providerChangedHandler) return;

      this._providerChangedHandler = (event) => {
        // Guard on the modal, not on a flag: a rebuild is only meaningful while
        // there is a body to rebuild, and the closed case must do NOTHING.
        if (!this.currentModal) {
          logDebug("provider:changed received with no modal open; no rebuild");
          return;
        }
        // Only the configuration state carries the picker. Rebuilding during
        // processing or results would replace live output with a fresh form.
        if (this.isProcessing) {
          logDebug("provider:changed received while processing; no rebuild");
          return;
        }
        logInfo("provider:changed — rebuilding the enhancer picker", {
          oldProvider: event?.detail?.oldProvider,
          newProvider: event?.detail?.newProvider,
        });
        this.rebuildConfigurationBody();
      };

      window.addEventListener("provider:changed", this._providerChangedHandler);
      logDebug("Subscribed to provider:changed for the enhancer picker");
    }

    /**
     * AV-1: bring `selectedModel` back to a model the ACTIVE provider serves.
     *
     * A pick made under one provider used to survive a switch to another when
     * no dialog was open (the subscriber above only acts on an open modal), so
     * the AI tab's model line read "chosen" with an OpenRouter id on Foundry
     * and the run then refused with "not available with the current provider".
     * Only a stale selection is replaced, by the provider's default, so a valid
     * pick is never lost. Saved preferences are left alone: a later switch back
     * restores them through loadEnhancerPreferences.
     *
     * AV-1c: the models map is re-read first, so a run started from the AI tab
     * after a switch reads the same per-model settings (reasoning mode) as one
     * started from the dialog, which re-reads it when it builds.
     *
     * @returns {boolean} true when the selection was replaced
     */
    syncModelToProvider() {
      this.refreshModelsForProvider();
      const current = this.selectedModel;
      if (current && this._isProviderAvailable(current)) return false;
      const next = this._defaultModelForProvider();
      if (!next || next === current) return false;
      logInfo("Selected model is not served by the active provider; reseeding", {
        from: current,
        to: next,
      });
      this.selectedModel = next;
      return true;
    }

    /**
     * AV-1c: point `this.models` at the ACTIVE provider's recommended set.
     *
     * The one read both journeys share: the dialog calls it when it builds its
     * radios, and syncModelToProvider calls it on every provider switch, dialog
     * or none. Needs no DOM. Before the prompts JSON has loaded there is no set
     * to read, and the map is left as it is.
     *
     * @returns {boolean} true when the map was re-read
     */
    refreshModelsForProvider() {
      if (!this.recommendedByProvider) return false;
      this.models = this.getRecommendedModels();
      logDebug("Models map re-read for the active provider", {
        keys: Object.keys(this.models || {}),
      });
      return true;
    }

    /** Remove the provider:changed subscriber. Idempotent. */
    _unsubscribeProviderChanged() {
      if (!this._providerChangedHandler) return;
      window.removeEventListener(
        "provider:changed",
        this._providerChangedHandler,
      );
      this._providerChangedHandler = null;
      logDebug("Unsubscribed from provider:changed");
    }

    /**
     * Rebuild the configuration body in place, preserving focus.
     *
     * setContent replaces the body wholesale, which destroys whatever had focus
     * inside it — silently. That is the FIX-5a destruction the modal's focus
     * contract exists to cure, so the rebuild is wrapped in
     * captureFocusContext / restoreFocusAfterRebuild exactly as the processing
     * transition is.
     *
     * The FOOTER is deliberately NOT touched. updateFooterButtons resolves its
     * target with document.querySelector("dialog[open].universal-modal") — a
     * GLOBAL lookup that would find the first open universal-modal rather than
     * this one — and the configuration footer is already correct, so there is
     * nothing to rebuild and no reason to take that risk. This path therefore
     * does not reach the global-resolution hazard at all.
     *
     * No announcement is added. The rebuild is silent by design.
     */
    rebuildConfigurationBody() {
      if (!this.currentModal) return;

      const focusContext = this.currentModal.captureFocusContext();

      // Build BEFORE touching the modal, and fail LOUDLY. This runs inside a
      // window event handler, so an uncaught throw here would abandon the
      // rebuild with the old body still on screen and nothing in the log
      // pointing at the cause — the picker would simply go on showing the
      // previous provider's models. Building first also means a failure leaves
      // the modal exactly as it was rather than half-replaced.
      let content;
      try {
        content = this.buildConfigurationContent();
      } catch (error) {
        logError(
          "provider:changed rebuild ABANDONED — buildConfigurationContent threw. The picker still shows the previous provider's models.",
          error,
        );
        return;
      }

      this.currentModal.setContent(content);

      // The picker wires with inline onchange attributes, which survive an
      // innerHTML rebuild by construction — nothing to re-bind. Icons do NOT:
      // populateIcons runs once at DOMContentLoaded, so any data-icon span in
      // the rebuilt string would come back empty. Scoped to the modal element
      // so the call cannot rescan the whole document.
      // The Modal instance holds its dialog on `.modal`, NOT `.element` — read
      // out of universal-modal.js rather than assumed. A wrong field here is
      // silent in both directions: icons come back empty and focus never lands.
      const modalEl = this.currentModal.modal || null;
      if (modalEl && window.IconLibrary?.populateIcons) {
        window.IconLibrary.populateIcons(modalEl);
      }

      // Land focus on the first control the rebuilt body offers. Under Foundry
      // the radios are gone, so the advanced select is the landing by
      // elimination; under OpenRouter the first radio is the natural target.
      const target =
        (modalEl &&
          (modalEl.querySelector('.model-options input[type="radio"]') ||
            modalEl.querySelector("#ai-advanced-model-select"))) ||
        null;

      this.currentModal.restoreFocusAfterRebuild(focusContext, target, {
        label: "enhancer provider rebuild",
      });
    }

    /**
     * Build the recommended-models block: either the radio group, or the
     * explanatory text that replaces it when no recommended model is served by
     * the active provider.
     *
     * Two-sided by construction — exactly one of the two branches renders, so
     * the empty state cannot show radios and the populated state cannot show
     * the message.
     *
     * @returns {string} HTML for the recommended-model section
     */
    buildRecommendedModelSection() {
      const radios = this.buildModelOptions();

      if (this._lastModelOptionsCount === 0) {
        return `
        <div class="ai-model-selection-empty" id="ai-model-selection-empty">
          <p>Recommended models are available with OpenRouter. Choose a model from the advanced list below.</p>
        </div>
      `;
      }

      return `
        <fieldset class="ai-model-selection">
          <legend>Select AI Model</legend>
          <div class="model-options">
            ${radios}
          </div>
        </fieldset>
      `;
    }

    // EA-L2 DELETED buildRadioCostLabel and the per-radio cost line it fed.
    //
    // EA-2c had put a registry-sourced figure on each radio, quoted against a
    // fixed 10,000-token notional. The estimate region below the picker quotes
    // the REAL document. Both were correct; together they were not. A listen on
    // 25 August 2026 heard "Estimated ~£0.053" from the Mini radio and then
    // "~£0.027" from the region, seconds apart, with nothing saying they
    // measured different things.
    //
    // THE TWO FIGURES ABOVE ARE QUOTED AS THEY WERE HEARD, under the pound
    // sign the application showed at the time. CU-1 (17 September 2026) settled
    // the currency as US dollars and corrected every rendering surface, so the
    // same estimate is spoken today with a dollar sign and the SAME digits --
    // the arithmetic never changed, only the symbol. The quotation is left
    // exactly as heard rather than rewritten, because editing it would falsify
    // another parcel listen record.
    //
    // NO GUARD ROW COULD HAVE SEEN THIS. Each figure passed its own assertion
    // in isolation; the defect existed only in the pair, and only when spoken.
    // That is the class of thing the ear finds and static coverage cannot.
    //
    // The estimate region is now the SINGLE cost surface. It keeps role=status
    // and sits inside a labelled region ("Cost estimate"), so it stays
    // reachable and readable — it just no longer interrupts.
    buildModelOptions() {
      // EA-2c: re-read the ACTIVE provider's set on every build. This is what
      // makes the provider:changed rebuild show the new provider's trio —
      // rebuildConfigurationBody reaches buildConfigurationContent, which
      // reaches here, so the open path and the rebuild path share one read
      // rather than needing two that must be kept in step.
      this.refreshModelsForProvider();

      if (!this.models) {
        // Not an empty PROVIDER result — a missing config. Leave the count
        // unset so the caller renders this message rather than the empty-state
        // one, which would misattribute a load failure to the provider.
        this._lastModelOptionsCount = -1;
        return "<p>Model configuration not loaded.</p>";
      }

      // EA-2b's filter is retained rather than trusted to getRecommendedModels.
      // It is the same predicate applied twice on purpose: this one also covers
      // the legacy path and the emergency fallback, neither of which is
      // guaranteed to have gone through the accessor above.
      const available = Object.entries(this.models).filter(([, model]) =>
        this._isProviderAvailable(model.id),
      );

      // Recorded for buildRecommendedModelSection, which decides between the
      // radio group and the empty-state message. Set here rather than recomputed
      // there so both read the SAME filter result and cannot disagree.
      this._lastModelOptionsCount = available.length;

      return available
        .map(([key, model]) => {
          const isChecked = model.id === this.selectedModel;
          const recommendedBadge = model.recommended
            ? ' <span class="model-badge">(Recommended)</span>'
            : "";

          return `
          <label class="model-option">
            <input
              type="radio"
              name="ai-model"
              value="${model.id}"
              ${isChecked ? "checked" : ""}
              onchange="window.getMathPixAIEnhancer?.().handleModelChange('${model.id}')"
            />
            <span class="model-option-content">
              <span class="model-option-name">${this.escapeHtml(model.name)}${recommendedBadge}</span>
              <span class="model-option-description">${this.escapeHtml(model.description)}</span>
            </span>
          </label>
        `;
        })
        .join("");
    }

    /**
     * Build Advanced Options disclosure containing:
     * - Override model <select> (registry models by cost tier)
     * - PDF engine <select>
     * Phase 7.4
     *
     * @returns {string} HTML for <details> disclosure
     */
    buildAdvancedOptions() {
      // Determine if current model is from the recommended set or the registry
      const isRecommendedModel = Object.values(this.models || {}).some(
        (m) => m.id === this.selectedModel,
      );

      // --- Registry model <select> ---
      const registry = this.getRegistryModels();
      const hasRegistryModels =
        registry.low.length > 0 ||
        registry.medium.length > 0 ||
        registry.high.length > 0;

      let modelSelectHTML = "";

      if (hasRegistryModels) {
        const placeholderSelected = isRecommendedModel ? " selected" : "";

        // Plain text, no emoji (Decision 10, EA-4). These labels used to carry
        // a money bag, a balance scale and a rocket. An optgroup label is text
        // sent straight to the synthesiser, so what a screen-reader user heard
        // depended on their own symbol verbosity \u2014 heard as a finding on the
        // EA-L3 listen, 26 August 2026 \u2014 and AGENTS.md forbids emoji as icons
        // in any case, directing UI symbols to the SVG library. A native
        // optgroup cannot host an SVG, so the symbol is dropped rather than
        // replaced; the label already says what the tier is.
        const tiers = [
          {
            key: "low",
            label: "Low Cost",
            models: registry.low,
          },
          {
            key: "medium",
            label: "Medium Cost",
            models: registry.medium,
          },
          {
            key: "high",
            label: "High Cost",
            models: registry.high,
          },
        ];

        let optgroupsHTML = "";
        tiers.forEach((tier) => {
          if (tier.models.length === 0) return;

          const options = tier.models
            .map((model) => {
              const selected =
                !isRecommendedModel && model.id === this.selectedModel
                  ? " selected"
                  : "";
              const provider = model.id.split("/")[0] || "";
              return `<option value="${model.id}"${selected}>${this.escapeHtml(model.name || model.id)} (${provider})</option>`;
            })
            .join("\n              ");

          optgroupsHTML += `
            <optgroup label="${tier.label}">
              ${options}
            </optgroup>`;
        });

        modelSelectHTML = `
          <div class="ai-advanced-model-selection">
            <label for="ai-advanced-model-select">Override model</label>
            <select id="ai-advanced-model-select"
                    onchange="window.handleAIAdvancedModelChange(this.value)"
                    aria-describedby="ai-advanced-model-help">
              <option value=""${placeholderSelected}>\u2014 Use recommended model above \u2014</option>
              ${optgroupsHTML}
            </select>
            <p id="ai-advanced-model-help" class="ai-advanced-help">
              Choose a different model from the registry. The list shows only
              models the current provider serves and that can read PDF files.
            </p>
          </div>`;
      }

      // --- Engine <select> ---
      const engines = [
        {
          value: "native",
          label: "Native \u2014 model reads PDF directly (token-based cost)",
        },
        {
          value: "mistral-ocr",
          label: "Mistral OCR \u2014 best quality ($2/1000 pages)",
        },
      ];

      const engineOptions = engines
        .map((engine) => {
          const selected =
            engine.value === this.selectedEngine ? " selected" : "";
          return `<option value="${engine.value}"${selected}>${engine.label}</option>`;
        })
        .join("\n            ");

      const engineSelectHTML = `
        <div class="ai-engine-selection">
          <label for="ai-engine-select">PDF Processing Engine</label>
          <select id="ai-engine-select"
                  onchange="window.handleAIEngineChange(this.value)"
                  aria-describedby="ai-engine-help">
            ${engineOptions}
          </select>
<p id="ai-engine-help" class="ai-engine-help">
Native is recommended for mathematics documents. Mistral OCR suits scanned documents.
          </p>
          <p id="ai-engine-warning" class="ai-engine-warning" role="alert" hidden>
            <span aria-hidden="true" data-icon="warning"></span> Haiku + mistral-OCR is not recommended — this combination caused critical errors in testing. Consider using native engine with Haiku, or switch to Opus for mistral-OCR.
          </p>
        </div>`;

      // --- Reasoning checkbox ---
      const reasoningChecked = this._reasoningOn() ? " checked" : "";
      // M-10bl-2: a model that always reasons opens ticked and aria-disabled
      const reasoningAriaDisabled = this._reasoningMandatory()
        ? ' aria-disabled="true"'
        : "";
      const reasoningHelpText = this.getReasoningHelpText(this.selectedModel);

      const reasoningHTML = `
        <div class="ai-reasoning-selection">
          <label class="ai-reasoning-label">
            <input type="checkbox"
                   id="ai-reasoning-checkbox"
                   ${reasoningChecked}${reasoningAriaDisabled}
                   onchange="window.handleAIReasoningChange(this.checked)"
                   aria-describedby="ai-reasoning-help" />
            Enable extended thinking
          </label>
          <p id="ai-reasoning-help" class="ai-reasoning-help">
            ${reasoningHelpText}
          </p>
        </div>`;

      // --- Multi-pass verification checkbox (Phase 7.5H1/2) ---
      const multiPassChecked = this.multiPassEnabled ? " checked" : "";

      const multiPassHTML = `
        <div class="ai-multipass-selection">
          <label class="ai-multipass-label">
            <input type="checkbox"
                   id="ai-multipass-checkbox"
                   ${multiPassChecked}
                   onchange="window.handleAIMultiPassChange(this.checked)"
                   aria-describedby="ai-multipass-help" />
            Enable verification pass
          </label>
          <p id="ai-multipass-help" class="ai-multipass-help">
            Runs a second review to catch regressions and missed corrections. Adds ~50% processing time.
          </p>
        </div>`;

      return `
        <details class="ai-advanced-options">
          <summary>Advanced options</summary>
          <div class="ai-advanced-content">
            ${modelSelectHTML}
            ${engineSelectHTML}
            <div class="ai-toggles-row">
              ${reasoningHTML}
              ${multiPassHTML}
            </div>
            ${this.buildPromptPreview()}
          </div>
        </details>`;
    }

    /**
     * Build the prompt preview disclosure HTML skeleton
     * Content is populated lazily when toggled open
     *
     * @returns {string} HTML for nested <details> element
     * @private
     */
    buildPromptPreview() {
      return `
        <details class="ai-prompt-preview">
<summary>
            <span class="ai-prompt-preview-label">Preview prompt</span>
            <span class="ai-prompt-token-badge" id="ai-prompt-token-badge"
                  aria-label="estimated total tokens"></span>
          </summary>
          <div class="ai-prompt-preview-content" role="region" aria-label="Prompt preview">

            <div class="ai-prompt-file-attachment" role="region" aria-label="File attachment details">
              <h4 class="ai-prompt-file-heading">File attachment</h4>
              <dl id="ai-preview-file-info">
                <dt>Status</dt>
                <dd id="ai-preview-file-status">\u2014</dd>
              </dl>
            </div>

            <div class="ai-prompt-token-summary">
              <dl>
                <dt>System prompt</dt>
                <dd id="ai-preview-system-tokens">\u2014</dd>
                <dt>User prompt</dt>
                <dd id="ai-preview-user-tokens">\u2014</dd>
                <dt>Structural metadata (STEP 2)</dt>
                <dd id="ai-preview-structural-tokens">\u2014</dd>
                <dt>Semantic metadata (STEP 3)</dt>
                <dd id="ai-preview-semantic-tokens">\u2014</dd>
                <dt>Total (text only)</dt>
                <dd id="ai-preview-total-tokens">\u2014</dd>
              </dl>
            </div>

            <details class="ai-prompt-section">
              <summary>System prompt</summary>
              <pre class="ai-prompt-text" id="ai-preview-system" tabindex="0"><code></code></pre>
            </details>

            <details class="ai-prompt-section" open>
              <summary>User prompt</summary>
              <pre class="ai-prompt-text" id="ai-preview-user" tabindex="0"><code></code></pre>
            </details>

            <div class="ai-prompt-actions">
              <button type="button"
                      class="ai-prompt-refresh-btn"
                      onclick="window.refreshPromptPreview()"
                      aria-label="Regenerate prompt preview">
                ${window.getIcon?.("refresh") || ""} Refresh preview
              </button>
              <button type="button"
                      class="ai-prompt-copy-btn"
                      onclick="window.copyPromptPreview()"
                      aria-label="Copy full prompt to clipboard">
                ${window.getIcon?.("clipboard") || ""} Copy prompt
              </button>
            </div>
          </div>
        </details>`;
    }

    /**
     * Populate the prompt preview with actual prompt content
     * Called lazily when the preview <details> is toggled open
     *
     * @private
     */
    populatePromptPreview() {
      logDebug("Populating prompt preview...");

      // 1. Build the actual prompts using existing methods
      const systemPrompt = this.buildSystemPrompt();
      const userPrompt = this.buildUserPrompt(this.originalMMD);

      // 2. Calculate token estimates
      const systemTokens = Math.ceil(
        systemPrompt.length / AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
      );
      const userTokens = Math.ceil(
        userPrompt.length / AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
      );

      // 3. Get metadata token breakdown from cached analysis
      const structuralTokens = this.lastStructuralAnalysis
        ? Math.ceil(
            (window
              .getMathPixMMDAnalyser?.()
              ?.formatForPrompt(this.lastStructuralAnalysis)?.length || 0) /
              AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
          )
        : 0;

      const semanticTokens = this.lastSemanticAnalysis
        ? Math.ceil(
            (window
              .getMathPixSemanticMapper?.()
              ?.formatForPrompt(this.lastSemanticAnalysis)?.length || 0) /
              AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
          )
        : 0;

      const totalTokens = systemTokens + userTokens;

      // 4. Populate token summary
      const ids = {
        systemTokens: document.getElementById("ai-preview-system-tokens"),
        userTokens: document.getElementById("ai-preview-user-tokens"),
        structuralTokens: document.getElementById(
          "ai-preview-structural-tokens",
        ),
        semanticTokens: document.getElementById("ai-preview-semantic-tokens"),
        totalTokens: document.getElementById("ai-preview-total-tokens"),
        badge: document.getElementById("ai-prompt-token-badge"),
      };

      if (ids.systemTokens)
        ids.systemTokens.textContent = `~${systemTokens.toLocaleString()}`;
      if (ids.userTokens)
        ids.userTokens.textContent = `~${userTokens.toLocaleString()}`;
      if (ids.structuralTokens) {
        ids.structuralTokens.textContent =
          structuralTokens > 0
            ? `~${structuralTokens.toLocaleString()}`
            : "Not available";
      }
      if (ids.semanticTokens) {
        ids.semanticTokens.textContent =
          semanticTokens > 0
            ? `~${semanticTokens.toLocaleString()}`
            : "Not available";
      }
      if (ids.totalTokens)
        ids.totalTokens.textContent = `~${totalTokens.toLocaleString()}`;
      if (ids.badge)
        ids.badge.textContent = `~${totalTokens.toLocaleString()} tokens`;

      // 5. Populate prompt text (textContent for XSS safety)
      const systemCodeEl = document.querySelector("#ai-preview-system code");
      const userCodeEl = document.querySelector("#ai-preview-user code");

      if (systemCodeEl) systemCodeEl.textContent = systemPrompt;
      if (userCodeEl) {
        userCodeEl.textContent = userPrompt;

        // 6. Apply STEP highlighting (post-process innerHTML after textContent set)
        userCodeEl.innerHTML = userCodeEl.innerHTML.replace(
          /(STEP \d[^<\n]*)/g,
          '<mark class="ai-prompt-step-marker">$1</mark>',
        );
      }

      // 7. Populate file attachment info
      this.populateFileAttachmentInfo();

      // 8. Store prompts for copy functionality
      this._lastPreviewSystemPrompt = systemPrompt;
      this._lastPreviewUserPrompt = userPrompt;

      logDebug(`Prompt preview populated: ~${totalTokens} total tokens`);
    }

    /**
     * Populate the file attachment details in the prompt preview
     * Shows what file will be sent with the API request
     *
     * @private
     */
    populateFileAttachmentInfo() {
      const fileInfoDl = document.getElementById("ai-preview-file-info");
      if (!fileInfoDl) return;

      const pdfBlob = this.getSourcePDF();
      const filename = this.getSourceFilename();
      const engine = this.selectedEngine;

      if (!pdfBlob) {
        fileInfoDl.innerHTML = `
          <dt>Status</dt>
          <dd>No PDF available</dd>`;
        return;
      }

      const sizeMB = (pdfBlob.size / (1024 * 1024)).toFixed(2);
      const maxSizeMB = (
        AI_ENHANCER_CONFIG.MAX_PDF_SIZE_FOR_ENHANCEMENT /
        (1024 * 1024)
      ).toFixed(0);
      const withinLimit =
        pdfBlob.size <= AI_ENHANCER_CONFIG.MAX_PDF_SIZE_FOR_ENHANCEMENT;
      // M-10bt-3: with a trim plan the limit is judged on the trimmed PDF,
      // whose size is only known once it is made. The size shown is then the
      // whole source's, labelled as such, and the status says what will be
      // checked instead of claiming a refusal that will not happen.
      const hasPlan = !!this.getTrimPlan();
      const sizeLabel = hasPlan ? "Size of whole PDF" : "Size";
      const estimatedBase64MB = ((pdfBlob.size * 1.37) / (1024 * 1024)).toFixed(
        2,
      );

      const engineLabels = {
        native: "Native (model reads PDF directly)",
        "mistral-ocr": "Mistral OCR (best for scanned documents)",
      };

      let statusText = "Will be attached";
      if (!withinLimit) {
        statusText = hasPlan
          ? `The whole PDF is over the ${maxSizeMB} MB limit. Only the processed pages will be attached, and the limit is checked on those when you send`
          : `Exceeds ${maxSizeMB} MB limit`;
      }
      const warn = !withinLimit && !hasPlan;

      fileInfoDl.innerHTML = `
        <dt>File</dt>
        <dd>${this.escapeHtml(filename)}</dd>
        <dt>${sizeLabel}</dt>
        <dd>${sizeMB} MB (${estimatedBase64MB} MB as base64)</dd>
        <dt>Processing engine</dt>
        <dd>${this.escapeHtml(engineLabels[engine] || engine)}</dd>
        <dt>Status</dt>
        <dd class="${warn ? "ai-preview-file-warning" : ""}">${statusText}</dd>`;
    }

    /**
     * M-10bt-3: the refusal for a PDF over the limit. One message, naming the
     * size of the PDF that would be sent.
     *
     * @param {number} sizeBytes
     * @returns {Error}
     */
    buildPdfTooLargeError(sizeBytes) {
      const maxSize = AI_ENHANCER_CONFIG.MAX_PDF_SIZE_FOR_ENHANCEMENT;
      const sizeMB = (sizeBytes / (1024 * 1024)).toFixed(1);
      const maxMB = (maxSize / (1024 * 1024)).toFixed(0);
      return new Error(
        `PDF too large for AI enhancement: ${sizeMB}MB (maximum ${maxMB}MB). ` +
          `Large PDFs can cause timeouts. Try processing a smaller document or fewer pages.`,
      );
    }

    /**
     * M-10bt-3: the pre-flight size check, before any expensive work. With a
     * trim plan the check waits for the trimmed PDF (attachPDF applies it);
     * with none it judges the whole source exactly as before.
     *
     * @param {Blob} pdfBlob - the whole source PDF
     * @throws {Error} when the whole PDF will be sent and is over the limit
     */
    checkPdfSizeBeforeAttach(pdfBlob) {
      const maxSize = AI_ENHANCER_CONFIG.MAX_PDF_SIZE_FOR_ENHANCEMENT;
      if (pdfBlob.size <= maxSize) return;
      if (this.getTrimPlan()) return;
      throw this.buildPdfTooLargeError(pdfBlob.size);
    }

    /**
     * Copy full prompt (system + user) to clipboard
     * Uses stored prompts from last populatePromptPreview() call
     *
     * @private
     */
    async copyPromptToClipboard() {
      const systemPrompt = this._lastPreviewSystemPrompt || "";
      const userPrompt = this._lastPreviewUserPrompt || "";

      if (!systemPrompt && !userPrompt) {
        if (window.notifyWarning) {
          window.notifyWarning(
            "No prompt content to copy. Open the preview first.",
          );
        }
        return;
      }

      const fullPrompt = `=== SYSTEM PROMPT ===\n\n${systemPrompt}\n\n=== USER PROMPT ===\n\n${userPrompt}`;

      try {
        await navigator.clipboard.writeText(fullPrompt);
        // Update button text briefly to confirm
        const btn = document.querySelector(".ai-prompt-copy-btn");
        if (btn) {
          const originalHTML = btn.innerHTML;
          btn.innerHTML = `${window.getIcon?.("checkCircle") || ""} Copied!`;
          btn.setAttribute("aria-label", "Prompt copied to clipboard");
          setTimeout(() => {
            btn.innerHTML = originalHTML;
            btn.setAttribute("aria-label", "Copy full prompt to clipboard");
          }, 2000);
        }
        logDebug("Prompt copied to clipboard");
      } catch (err) {
        logError("Failed to copy prompt:", err);
        if (window.notifyError) {
          window.notifyError("Failed to copy to clipboard.");
        }
      }
    }

    /**
     * Handle model selection change
     *
     * @param {string} modelId - Selected model ID
     */
    handleModelChange(modelId) {
      logDebug("Model changed (radio):", modelId);
      this.selectedModel = modelId;

      // Reset the advanced model select back to placeholder (Phase 7.4)
      const advancedSelect = document.getElementById(
        "ai-advanced-model-select",
      );
      if (advancedSelect) {
        advancedSelect.selectedIndex = 0;
      }

      this._applyReasoningDefault(); // M-10g: default follows the model
      this.updateCostDisplay();
      this.updateReasoningHelpText();
      this.updateEngineWarning();
      this.saveEnhancerPreferences({ pickedModel: modelId });
    }

    /**
     * Handle advanced model override selection (Phase 7.4)
     * Called when user picks a model from the registry <select>
     *
     * @param {string} modelId - Selected model ID or empty string for placeholder
     */
    handleAdvancedModelChange(modelId) {
      // Placeholder selected — revert to whichever radio was last active
      if (!modelId) {
        logDebug("Advanced model reset to placeholder");
        return;
      }

      logDebug("Model changed (advanced):", modelId);
      this.selectedModel = modelId;

      // Uncheck all recommended radio buttons
      const radios = document.querySelectorAll('input[name="ai-model"]');
      radios.forEach((radio) => {
        radio.checked = false;
      });

      this._applyReasoningDefault(); // M-10g: default follows the model
      this.updateCostDisplay();
      this.updateReasoningHelpText();
      this.updateEngineWarning();
      this.saveEnhancerPreferences({ pickedModel: modelId });
    }

    /**
     * Handle engine selection change (Phase 7.4)
     *
     * @param {string} engine - Selected engine value
     */
    handleEngineChange(engine) {
      const validEngines = ["native", "mistral-ocr"];
      if (!validEngines.includes(engine)) {
        logWarn("Invalid engine value:", engine);
        return;
      }
      logDebug("Engine changed:", engine);
      this.selectedEngine = engine;
      this.updateEngineWarning();
      this.updateCostDisplay();
      this.saveEnhancerPreferences();
    }

    /**
     * Show or hide the Haiku + mistral-OCR warning (ME-4, Phase 7.5J)
     * This combination caused critical failures on 3/4 documents in 7.5I testing.
     */
    updateEngineWarning() {
      const warningEl = document.getElementById("ai-engine-warning");
      if (!warningEl) return;

      // AW-22: keyed on the MODEL ID, not on the prompts-JSON key.
      //
      // It read `getModelKeyById(this.selectedModel) === "haiku"`, which
      // resolves a key only for models the prompts JSON lists. AW-22 removed
      // Haiku from that JSON — it is no longer a recommended radio and is
      // reached from the advanced select instead — so the key lookup returns
      // null for it and this warning would have gone permanently silent for
      // the one combination it exists to warn about. The warning names a
      // combination that caused critical failures on 3 of 4 documents in 7.5I
      // testing, so losing it silently is a safety regression, not tidying.
      const isDangerous =
        this.selectedModel === AI_ENHANCER_CONFIG.MISTRAL_OCR_WARNING_MODEL &&
        this.selectedEngine === "mistral-ocr";

      warningEl.hidden = !isDangerous;
    }

    /**
     * Handle reasoning checkbox toggle
     *
     * @param {boolean} enabled - Whether reasoning is enabled
     */
    handleReasoningChange(enabled) {
      // M-10bl-2: a model that always reasons cannot be unticked. The toggle is
      // put back, no choice is recorded, and nothing is announced.
      if (this._reasoningMandatory()) {
        logDebug("Reasoning toggle ignored: this model always reasons");
        this._syncReasoningBox();
        return;
      }
      logDebug("Reasoning changed:", enabled);
      this.reasoningEnabled = enabled;
      this.reasoningChosen = true; // M-10g: from here the person's choice rules
      this.updateCostDisplay();
      this.saveEnhancerPreferences();

      // Update the help text to reflect current model + reasoning state
      this.updateReasoningHelpText();
    }

    /**
     * Handle multi-pass verification toggle change (Phase 7.5H1/2)
     *
     * @param {boolean} enabled - Whether multi-pass is enabled
     */
    handleMultiPassChange(enabled) {
      logDebug("Multi-pass changed:", enabled);
      this.multiPassEnabled = enabled;
      this.updateCostDisplay();
      this.saveEnhancerPreferences();
    }

    /**
     * Get reasoning help text based on the selected model
     *
     * @param {string} modelId - Currently selected model ID
     * @returns {string} Help text for the reasoning checkbox
     */
    getReasoningHelpText(modelId) {
      // M-10bl-2: a model that always reasons says so, in plain words.
      if (this._reasoningMandatory(modelId)) {
        return (
          "This model always thinks before it answers, so this cannot be turned off. " +
          "Thinking is billed as output, and the estimate below includes it."
        );
      }

      const modelKey = this.getModelKeyById(modelId);
      const modelDef = modelKey ? this.models?.[modelKey] : null;

      if (modelDef?.reasoningMode === "adaptive") {
        return (
          "Adaptive mode \u2014 the model decides how deeply to think. " +
          "Recommended for complex mathematical OCR correction. " +
          "Reasoning tokens are billed separately and may increase costs."
        );
      }

      if (modelDef?.reasoningMode === "effort") {
        return (
          "Effort-based reasoning with high effort \u2014 " +
          "the model thinks more carefully before responding. " +
          "Reasoning tokens are billed separately and may increase costs."
        );
      }

      if (modelDef && !modelDef.supportsReasoning) {
        return (
          "This model does not support extended thinking. " +
          "The parameter will be sent safely but will have no effect."
        );
      }

      // Registry model or unknown — generic message
      return (
        "Enables the model to reason through problems before responding. " +
        "Reasoning tokens are billed separately and may increase costs. " +
        "Not all models support this feature."
      );
    }

    /**
     * Find the model key (haiku/sonnet/opus) from a model ID
     *
     * @param {string} modelId - Model ID string
     * @returns {string|null} Model key or null
     * @private
     */
    getModelKeyById(modelId) {
      if (!this.models) return null;
      for (const [key, model] of Object.entries(this.models)) {
        if (model.id === modelId) return key;
      }
      return null;
    }

    /**
     * Update the reasoning help text in the DOM
     * Called when model selection changes
     */
    updateReasoningHelpText() {
      const helpEl = document.getElementById("ai-reasoning-help");
      if (helpEl) {
        helpEl.textContent = this.getReasoningHelpText(this.selectedModel);
      }
    }

    /**
     * Build the reasoning configuration object for OpenRouterEmbed
     *
     * @returns {Object} Reasoning config for the embed constructor
     */
    buildReasoningConfig() {
      // M-10bl-2: a model that always reasons is sent enabled whatever the box
      // last held (before this, an unticked or default-off one got no key).
      if (!this._reasoningOn()) {
        return { enabled: false };
      }

      const modelKey = this.getModelKeyById(this.selectedModel);
      const modelDef = modelKey ? this.models?.[modelKey] : null;

      // Opus 4.6: adaptive mode (no effort, no max_tokens)
      if (modelDef?.reasoningMode === "adaptive") {
        logInfo("Reasoning: adaptive mode for", this.selectedModel);
        return { enabled: true };
      }

      // Sonnet 4.5 and effort-based models: high effort for OCR correction
      if (modelDef?.reasoningMode === "effort") {
        logInfo("Reasoning: effort-based (high) for", this.selectedModel);
        return { enabled: true, effort: "high" };
      }

      // Unknown/registry model — send enabled, let API decide
      logInfo("Reasoning: generic enabled for", this.selectedModel);
      return { enabled: true };
    }

    /**
     * Update cost display in modal
     * Handles both prompts.json models and registry models (Phase 7.4)
     */
    updateCostDisplay() {
      const costElement = document.getElementById("ai-cost-value");
      if (!costElement) return;

      costElement.textContent = this.getCostDisplayText();
    }

    /**
     * M-10j: the estimate text for the current settings. Shared by the opening
     * markup (buildConfigurationContent) and updateCostDisplay, so the box opens
     * showing the figure a reselect would show (it used to open on the bare
     * model cost, missing the reasoning, multi-pass and OCR-engine factors).
     * Pure: writes nothing.
     *
     * @returns {string}
     */
    getCostDisplayText() {
      const range = this.estimateCostRange();
      if (range === null) return "Cost data unavailable";

      const low = this.formatCost(range.low);
      const high = this.formatCost(range.high);

      // One figure when the two ends format the same (reasoning off, or a
      // range too narrow to show). Otherwise "about $L to $H".
      if (low === high) return low;
      const stripTilde = (text) => text.replace(/^~/, "");
      return `about ${stripTilde(low)} to ${stripTilde(high)}`;
    }

    /**
     * M-10br-3: the correction's cost as a RANGE, in US dollars. Pure: writes
     * nothing and announces nothing. `calculateCost` is left as it was (the
     * actual-cost path shares it); this prices the real request instead.
     *
     *   input  = (system prompt + user prompt, in characters) / 2.7 (low)
     *            or 2.0 (high) + the PDF's pages as attachPDF sends them x 1,590
     *   output = the visible reply (MMD chars / 1.8 low, / 1.3 high) + reasoning
     *   reasoning = REASONING_LOW_MULTIPLE .. REASONING_HIGH_MULTIPLE x the
     *               MMD's tokens (MMD chars / 4), only when _reasoningOn()
     *
     * The prompts are built at each estimate (M-10br-2 measured the slowest
     * buildUserPrompt at 17.9 ms cold, 6 ms warm, on the largest exam sheet).
     * buildUserPrompt records the two analyser results on the instance; they
     * are put back so this stays free of side effects.
     * The PDF term counts the pages attachPDF will send: the pages MathPix
     * processed when the PDF is trimmed (M-10bt-2), else the whole document.
     * It applies to the `native` engine only.
     * Multi-pass x1.5 and the Mistral OCR surcharge apply to both ends.
     *
     * @returns {{low:number, high:number, pdfPages:(number|null),
     *   inputTokens:number}|null} null when the model has no price
     */
    estimateCostRange() {
      const prices = this._modelPricesPerToken(this.selectedModel);
      if (prices === null) return null;

      const mmd = this.originalMMD || "";
      // Reasoning is a multiple of the MMD's tokens at chars / 4, the
      // definition the multiples were measured on (M-10bn).
      const mmdTokens = Math.ceil(mmd.length / AI_ENHANCER_CONFIG.CHARS_PER_TOKEN);
      const promptChars = this._estimatePromptChars(mmd);

      // The PDF term: only when a PDF will be attached on the measured engine.
      // M-10bt-2: the pages that WILL be attached, the processed ones when
      // the PDF is trimmed, else the whole document's.
      const trimPlan = this.getTrimPlan();
      const pdfPages = trimPlan
        ? trimPlan.pages.length
        : this.getSourcePageCount();
      const sendsPdf =
        this.selectedEngine === "native" && !!this.getSourcePDF();
      const pdfTokens =
        sendsPdf && pdfPages !== null
          ? pdfPages * ESTIMATE_BOUNDS.PDF_TOKENS_PER_PAGE
          : 0;

      // Each part is bounded by its own measured extremes (M-10br-3): the LOW
      // cost takes the highest chars-a-token rate, the HIGH cost the lowest.
      const inputTokensLow =
        Math.ceil(promptChars / ESTIMATE_BOUNDS.PROMPT_CHARS_PER_TOKEN_LOW) +
        pdfTokens;
      const inputTokensHigh =
        Math.ceil(promptChars / ESTIMATE_BOUNDS.PROMPT_CHARS_PER_TOKEN_HIGH) +
        pdfTokens;
      const reasoningOn = this._reasoningOn();
      const costAt = (inputTokens, replyCharsPerToken, reasoningMultiple) => {
        const replyTokens = Math.ceil(mmd.length / replyCharsPerToken);
        const reasoningTokens = reasoningOn ? mmdTokens * reasoningMultiple : 0;
        return (
          inputTokens * prices.input +
          (replyTokens + reasoningTokens) * prices.output
        );
      };

      let low = costAt(
        inputTokensLow,
        ESTIMATE_BOUNDS.REPLY_CHARS_PER_TOKEN_LOW,
        ESTIMATE_BOUNDS.REASONING_LOW_MULTIPLE,
      );
      let high = costAt(
        inputTokensHigh,
        ESTIMATE_BOUNDS.REPLY_CHARS_PER_TOKEN_HIGH,
        ESTIMATE_BOUNDS.REASONING_HIGH_MULTIPLE,
      );

      // Add Mistral OCR engine surcharge ($2 per 1000 pages, estimate 1 page minimum)
      if (this.selectedEngine === "mistral-ocr") {
        const estimatedPages = Math.max(
          1,
          Math.ceil(mmd.split("\n").length / 60),
        );
        const surcharge = (estimatedPages / 1000) * 2.0;
        low += surcharge;
        high += surcharge;
      }

      // Multi-pass doubles the LLM cost (Pass 2 uses same model)
      if (this.multiPassEnabled) {
        low *= 1.5;
        high *= 1.5;
      }

      // NS-3: the slip check is one more call after the correction (not a pass),
      // so its term is added AFTER the multi-pass factor, never multiplied by it.
      const slipTerm = this._slipCostTerm(mmd, prices, reasoningOn);
      if (slipTerm !== null) {
        low += slipTerm.low;
        high += slipTerm.high;
      }

      return {
        low,
        high,
        slipTerm,
        pdfPages: sendsPdf ? pdfPages : null,
        inputTokensLow,
        inputTokens: inputTokensHigh,
      };
    }

    /**
     * M-10br-2: the characters the request's two text prompts carry. Builds the
     * real system and user prompts (analysis blocks included). If the MMD or
     * the semantic analysers are not on the page, or building throws, falls
     * back to the MMD's characters plus the system prompt, which is what the
     * request carries at the least. Restores the two `last*Analysis` fields
     * that buildUserPrompt overwrites.
     *
     * @param {string} mmd
     * @returns {number}
     */
    _estimatePromptChars(mmd) {
      const systemChars = this.buildSystemPrompt().length;
      const analysersPresent =
        typeof window.getMathPixMMDAnalyser === "function" &&
        typeof window.getMathPixSemanticMapper === "function";
      if (!analysersPresent) return systemChars + mmd.length;

      const keptStructural = this.lastStructuralAnalysis;
      const keptSemantic = this.lastSemanticAnalysis;
      try {
        return systemChars + this.buildUserPrompt(mmd).length;
      } catch (err) {
        logWarn("Estimate: could not build the user prompt:", err.message);
        return systemChars + mmd.length;
      } finally {
        this.lastStructuralAnalysis = keptStructural;
        this.lastSemanticAnalysis = keptSemantic;
      }
    }

    /**
     * M-10br-2: price per token (USD) for a model, from the prompts file's
     * per-1K figures or the registry's per-1M figures. null when none.
     * Mirrors the lookup in calculateCost, which is shared and not changed.
     *
     * @param {string} modelId
     * @returns {{input:number, output:number}|null}
     */
    _modelPricesPerToken(modelId) {
      const promptsModel = Object.values(this.models || {}).find(
        (m) => m.id === modelId,
      );
      if (
        promptsModel &&
        typeof promptsModel.costPer1kInput === "number" &&
        typeof promptsModel.costPer1kOutput === "number"
      ) {
        return {
          input: promptsModel.costPer1kInput / 1000,
          output: promptsModel.costPer1kOutput / 1000,
        };
      }

      if (typeof window.modelRegistry?.getAllModels === "function") {
        const registryModel = window.modelRegistry
          .getAllModels()
          .find((m) => m.id === modelId);
        if (registryModel?.costs) {
          return {
            input: (registryModel.costs.input || 0) / 1_000_000,
            output: (registryModel.costs.output || 0) / 1_000_000,
          };
        }
      }

      logWarn("No cost data for model:", modelId);
      return null;
    }

    /**
     * M-10br-2: the number of pages in the source PDF, which is what attachPDF
     * sends (the whole file). Read from the active session: a restored
     * session's `totalPdfPages`, or the upload result's `totalPages` /
     * `pageCount`. null when it is not recorded.
     *
     * @returns {number|null}
     */
    getSourcePageCount() {
      const provider = this.ensureDataProvider();
      if (!provider) return null;

      let total;
      if (provider.mode === "resume") {
        total = this.getSessionRestorer()?.restoredSession?.totalPdfPages;
      } else {
        const renderer = window.getMathPixController?.()?.pdfResultRenderer;
        total =
          renderer?.currentResults?.processingMetadata?.totalPages ??
          renderer?.documentInfo?.pageCount;
      }

      const pages = Number(total);
      return Number.isFinite(pages) && pages > 0 ? pages : null;
    }

    /**
     * M-10bt-2: the processed-pages string for the active session ("2-3",
     * "all", a typed list), read the way the data provider reads it. The
     * provider's own text is shared with the Context tab and is not changed.
     *
     * @returns {string} the range, or "" when none is recorded
     */
    getSourcePageRange() {
      const provider = this.ensureDataProvider();
      if (!provider) return "";

      let range;
      if (provider.mode === "resume") {
        range = this.getSessionRestorer()?.restoredSession?.pageRange;
      } else {
        const renderer = window.getMathPixController?.()?.pdfResultRenderer;
        range =
          renderer?.currentResults?.processingMetadata?.pageRange ||
          renderer?.documentInfo?.pageRange;
      }

      return range === undefined || range === null ? "" : String(range);
    }

    /**
     * M-10bt-2: which pages the correction will attach, or null when the
     * whole PDF goes (range "all", empty, unparsable, or no page count).
     * The same parsed range drives the trim, the prompt sentence and the
     * estimate.
     *
     * @returns {{pages:number[], range:string, total:number}|null}
     */
    getTrimPlan() {
      const range = this.getSourcePageRange();
      if (!range) return null;

      const total = this.getSourcePageCount();
      const pages = parseProcessedPages(range, total);
      return pages ? { pages, range, total } : null;
    }

    /**
     * M-10bt-2: load the PDF writer once, only when a trim needs it, with
     * Subresource Integrity and no credentials. Reuses a library already on
     * the page. Rejects when the load fails, the integrity check fails or
     * the 20-second limit passes; the caller then sends the whole PDF.
     *
     * @param {{URL:string, INTEGRITY:string}} [spec] - tests pass a wrong integrity
     * @returns {Promise<Object>} the library's global
     */
    _loadPdfLib(spec = PDF_LIB_LOADER) {
      const present = window[PDF_LIB_LOADER.GLOBAL_NAME];
      if (present && present.PDFDocument) return Promise.resolve(present);
      if (this._pdfLibLoading) return this._pdfLibLoading;

      const loading = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        const timer = setTimeout(() => {
          script.remove();
          reject(new Error("pdf-lib load timed out"));
        }, PDF_LIB_LOADER.TIMEOUT_MS);

        script.onload = () => {
          clearTimeout(timer);
          const lib = window[PDF_LIB_LOADER.GLOBAL_NAME];
          if (lib && lib.PDFDocument) resolve(lib);
          else reject(new Error("pdf-lib loaded but its global is missing"));
        };
        script.onerror = () => {
          clearTimeout(timer);
          script.remove();
          reject(new Error("pdf-lib failed to load (network or integrity)"));
        };

        script.src = spec.URL;
        script.integrity = spec.INTEGRITY;
        script.crossOrigin = "anonymous";
        document.head.appendChild(script);
      });

      this._pdfLibLoading = loading;
      const clear = () => {
        this._pdfLibLoading = null;
      };
      loading.then(clear, clear);
      return loading;
    }

    /**
     * M-10bt-2: copy the named pages of the source PDF into a new, smaller
     * PDF. Any failure (the library does not load, the source is not the
     * expected length, the trim throws, the output has the wrong page count)
     * returns null with a warning, and the caller sends the whole PDF.
     *
     * @param {Blob} pdfBlob - the whole source PDF
     * @param {{pages:number[], total:number}} plan
     * @returns {Promise<Blob|null>}
     */
    async trimPdfToPages(pdfBlob, plan) {
      try {
        const lib = await this._loadPdfLib();
        const bytes = new Uint8Array(await pdfBlob.arrayBuffer());
        const source = await lib.PDFDocument.load(bytes, {
          ignoreEncryption: true,
        });
        if (source.getPageCount() !== plan.total) {
          throw new Error(
            `source has ${source.getPageCount()} pages, expected ${plan.total}`,
          );
        }

        const target = await lib.PDFDocument.create();
        const copied = await target.copyPages(
          source,
          plan.pages.map((page) => page - 1),
        );
        copied.forEach((page) => target.addPage(page));
        const out = await target.save();

        const written = await lib.PDFDocument.load(out);
        if (written.getPageCount() !== plan.pages.length) {
          throw new Error(
            `trimmed file has ${written.getPageCount()} pages, expected ${plan.pages.length}`,
          );
        }
        return new Blob([out], { type: "application/pdf" });
      } catch (err) {
        logWarn("PDF trim failed; sending the whole PDF:", err.message);
        return null;
      }
    }
    /**
     * Calculate estimated cost for enhancement
     * Checks prompts.json models first, then falls back to registry (Phase 7.4)
     *
     * NOTE: prompts.json costs are per 1K tokens;
     *       registry model.costs are per 1M tokens — conversion applied
     *
     * @param {string} modelId - Model ID
     * @param {number} inputTokens - Estimated input tokens
     * @returns {number|null} Estimated cost in USD, or null if no cost data
     */
    calculateCost(modelId, inputTokens) {
      // Try prompts.json models first
      const promptsModel = Object.values(this.models || {}).find(
        (m) => m.id === modelId,
      );

      // EA-2c: the prompt JSON no longer carries cost fields — the registry is
      // the single source. The branch is KEPT rather than deleted, because a
      // legacy JSON still in the old shape does carry them and should still be
      // honoured. It is now guarded on the fields being NUMBERS: without the
      // guard an entry without them multiplies by undefined and returns NaN,
      // which is worse than falling through, because NaN is not null and would
      // sail past every degradation check downstream and render as "$NaN".
      const hasPromptCosts =
        promptsModel &&
        typeof promptsModel.costPer1kInput === "number" &&
        typeof promptsModel.costPer1kOutput === "number";

      if (hasPromptCosts) {
        const outputTokens = inputTokens;
        const systemPromptTokens = 500;
        const totalInputTokens = inputTokens + systemPromptTokens;
        const inputCost =
          (totalInputTokens / 1000) * promptsModel.costPer1kInput;
        const outputCost = (outputTokens / 1000) * promptsModel.costPer1kOutput;
        return inputCost + outputCost;
      }

      // Try registry models (costs are per 1M tokens)
      if (
        window.modelRegistry &&
        typeof window.modelRegistry.getAllModels === "function"
      ) {
        const registryModel = window.modelRegistry
          .getAllModels()
          .find((m) => m.id === modelId);

        if (registryModel?.costs) {
          const outputTokens = inputTokens;
          const systemPromptTokens = 500;
          const totalInputTokens = inputTokens + systemPromptTokens;
          const inputCost =
            (totalInputTokens / 1_000_000) * (registryModel.costs.input || 0);
          const outputCost =
            (outputTokens / 1_000_000) * (registryModel.costs.output || 0);
          return inputCost + outputCost;
        }
      }

      logWarn("No cost data for model:", modelId);
      return null;
    }

    /**
     * NS-3c: what the slip check's own call cost, in US dollars, for the results box's cost
     * figure. It is the provider's own cost for that call (usage.costUsd on the check's
     * result), added whether or not the check found a slip, because the call was paid for
     * either way. It is 0 when the check did not run, was stopped, was never attempted, or
     * no usable cost came back: nothing is added, and no figure is invented.
     *
     * @returns {number}
     */
    slipCheckCostUsd() {
      const check = this._slipCheck;
      const cost = check && check.ran === true && check.usage ? check.usage.costUsd : null;
      return typeof cost === "number" && Number.isFinite(cost) && cost > 0 ? cost : 0;
    }

    /**
     * Calculate actual cost based on token usage (Phase 7.2)
     *
     * @returns {number} Actual cost in USD
     */
    calculateActualCost() {
      if (!this.stats || !this.models) {
        logWarn("Cannot calculate cost: missing stats or models");
        return 0;
      }

      // Find the model config by ID
      const model = Object.values(this.models).find(
        (m) => m.id === this.stats.model,
      );

      if (!model) {
        logWarn("Model not found for cost calculation:", this.stats.model);
        return 0;
      }

      // EA-2c: same guard, same reason as calculateCost above. Without the
      // JSON cost fields this computed NaN and wrote it into stats.actualCost,
      // where it would have been reported as the ACTUAL SPEND of a completed
      // run — a wrong number in the one place a person is most likely to trust
      // it. Falling back to the registry-based estimate is the honest answer.
      const hasPromptCosts =
        typeof model.costPer1kInput === "number" &&
        typeof model.costPer1kOutput === "number";

      if (!hasPromptCosts) {
        const registryCost = this.calculateCost(
          this.stats.model,
          this.stats.inputTokens,
        );
        this.stats.actualCost =
          (registryCost === null || Number.isNaN(registryCost)
            ? 0
            : registryCost) + this.slipCheckCostUsd();
        logDebug("Actual cost from the registry (no prompt-JSON cost fields)", {
          model: this.stats.model,
          actualCost: this.stats.actualCost,
        });
        return this.stats.actualCost;
      }

      const inputCost = (this.stats.inputTokens / 1000) * model.costPer1kInput;
      const outputCost =
        (this.stats.outputTokens / 1000) * model.costPer1kOutput;

      this.stats.actualCost = inputCost + outputCost + this.slipCheckCostUsd();

      logDebug("Actual cost calculated:", {
        inputTokens: this.stats.inputTokens,
        outputTokens: this.stats.outputTokens,
        inputCost,
        outputCost,
        total: this.stats.actualCost,
      });

      return this.stats.actualCost;
    }

    /**
     * Calculate diff between original and enhanced MMD (Phase 7.2)
     *
     * @returns {Object|null} Diff statistics or null if unavailable
     */
    calculateDiff() {
      // Check if Diff library is available
      if (typeof Diff === "undefined") {
        logWarn("Diff library not loaded - cannot calculate diff");
        return null;
      }

      if (!this.originalMMD || !this.enhancedMMD) {
        logWarn("Missing MMD content for diff calculation");
        return null;
      }

      try {
        // Calculate line-level diff
        const lineDiff = Diff.diffLines(this.originalMMD, this.enhancedMMD);

        let addedLines = 0;
        let removedLines = 0;

        lineDiff.forEach((part) => {
          if (part.added) {
            addedLines += part.count || 1;
          }
          if (part.removed) {
            removedLines += part.count || 1;
          }
        });

        const totalLines = this.originalMMD.split("\n").length;
        const changedLines = Math.max(addedLines, removedLines);
        const changePercent =
          totalLines > 0 ? Math.round((changedLines / totalLines) * 100) : 0;

        this.diffStats = {
          lineDiff,
          addedLines,
          removedLines,
          changedLines,
          totalLines,
          changePercent,
        };

        // Update stats object if exists
        if (this.stats) {
          this.stats.linesChanged = changedLines;
          this.stats.totalLines = totalLines;
        }

        logDebug("Diff calculated:", {
          added: addedLines,
          removed: removedLines,
          changed: changedLines,
          total: totalLines,
          percent: changePercent,
        });

        return this.diffStats;
      } catch (error) {
        logError("Diff calculation failed:", error);
        return null;
      }
    }

    // ==========================================================================
    // DIFF HIGHLIGHTING (Phase 7.2E)
    // ==========================================================================

    /**
     * Render diff-highlighted content in a column
     * Shows line numbers and highlights added/removed lines
     *
     * @param {HTMLElement} container - Target container element
     * @param {'original' | 'enhanced'} mode - Which side to render
     * @param {{before: string, after: string}} [texts] MS-16: the caller's own
     *   copy of the two texts, so a later run cannot change what is drawn
     */
    renderDiffHighlighted(container, mode, texts) {
      if (!container) {
        logWarn("renderDiffHighlighted: no container provided");
        return;
      }

      // a caller with no texts of its own gets the enhancer's
      const own = typeof texts?.before === "string" && typeof texts?.after === "string";
      let lineDiff = null;
      if (own) {
        lineDiff =
          typeof Diff === "undefined"
            ? null
            : Diff.diffLines(texts.before, texts.after);
      } else {
        // Ensure diff is calculated
        if (!this.diffStats?.lineDiff) {
          this.calculateDiff();
        }
        lineDiff = this.diffStats?.lineDiff || null;
      }

      // If diff calculation failed, fall back to plain text
      if (!lineDiff) {
        logWarn("Diff not available, falling back to plain content");
        const original = own ? texts.before : this.originalMMD;
        const enhanced = own ? texts.after : this.enhancedMMD;
        this.renderPlainContent(
          container,
          mode === "original" ? original : enhanced,
        );
        return;
      }

      const fragment = document.createDocumentFragment();
      let lineNumber = 1;

      // Create list wrapper for accessible diff structure
      const listWrapper = document.createElement("div");
      listWrapper.setAttribute("role", "list");
      listWrapper.setAttribute(
        "aria-label",
        mode === "original"
          ? "Original content with removed lines highlighted"
          : "Enhanced content with added lines highlighted",
      );

      lineDiff.forEach((part) => {
        // Skip parts not relevant to this mode
        // Original: show removed lines (skip added)
        // Enhanced: show added lines (skip removed)
        if (mode === "original" && part.added) return;
        if (mode === "enhanced" && part.removed) return;

        const lines = part.value.split("\n");
        // Remove trailing empty string from split (if value ends with \n)
        if (lines.length > 0 && lines[lines.length - 1] === "") {
          lines.pop();
        }

        lines.forEach((lineText) => {
          const lineEl = document.createElement("div");
          lineEl.className = "diff-line";
          // All lines are list items for consistent structure
          lineEl.setAttribute("role", "listitem");

          // Apply diff styling and accessible labels
          if (part.removed) {
            lineEl.classList.add("diff-removed");
            lineEl.setAttribute("aria-label", `Line ${lineNumber}, removed`);
          } else if (part.added) {
            lineEl.classList.add("diff-added");
            lineEl.setAttribute("aria-label", `Line ${lineNumber}, added`);
          }

          // Line number (decorative)
          const numEl = document.createElement("span");
          numEl.className = "diff-line-number";
          numEl.textContent = lineNumber++;
          numEl.setAttribute("aria-hidden", "true");

          // Line content
          const contentEl = document.createElement("code");
          contentEl.className = "diff-line-content";
          contentEl.textContent = lineText || " "; // Preserve empty lines visually

          lineEl.appendChild(numEl);
          lineEl.appendChild(contentEl);
          listWrapper.appendChild(lineEl);
        });
      });

      fragment.appendChild(listWrapper);
      container.innerHTML = "";
      container.appendChild(fragment);

      logDebug(`renderDiffHighlighted complete for ${mode}`, {
        lineCount: lineNumber - 1,
      });
    }

    /**
     * Render plain content without diff highlighting (but with line numbers)
     *
     * @param {HTMLElement} container - Target container element
     * @param {string} content - MMD content to display
     */
    renderPlainContent(container, content) {
      if (!container) {
        logWarn("renderPlainContent: no container provided");
        return;
      }

      if (!content) {
        container.textContent = "";
        return;
      }

      const fragment = document.createDocumentFragment();
      const lines = content.split("\n");

      lines.forEach((lineText, index) => {
        const lineEl = document.createElement("div");
        lineEl.className = "diff-line";

        // Line number (decorative)
        const numEl = document.createElement("span");
        numEl.className = "diff-line-number";
        numEl.textContent = index + 1;
        numEl.setAttribute("aria-hidden", "true");

        // Line content
        const contentEl = document.createElement("code");
        contentEl.className = "diff-line-content";
        contentEl.textContent = lineText || " "; // Preserve empty lines visually

        lineEl.appendChild(numEl);
        lineEl.appendChild(contentEl);
        fragment.appendChild(lineEl);
      });

      container.innerHTML = "";
      container.appendChild(fragment);

      logDebug("renderPlainContent complete", { lineCount: lines.length });
    }

    /**
     * Toggle diff highlighting on/off
     * Called when "Show changes" checkbox is toggled
     */
    toggleDiff() {
      const checkbox = document.getElementById("toggle-diff");
      this.showDiff = checkbox?.checked ?? !this.showDiff;

      const originalContainer = document.getElementById("ai-original-content");
      const enhancedContainer = document.getElementById("ai-enhanced-content");

      if (this.showDiff) {
        // Re-render with diff highlighting
        if (originalContainer) {
          this.renderDiffHighlighted(originalContainer, "original");
        }
        if (enhancedContainer) {
          this.renderDiffHighlighted(enhancedContainer, "enhanced");
        }
      } else {
        // Render plain content (line numbers but no highlighting)
        if (originalContainer) {
          this.renderPlainContent(originalContainer, this.originalMMD);
        }
        if (enhancedContainer) {
          this.renderPlainContent(enhancedContainer, this.enhancedMMD);
        }
      }

      logDebug("Diff highlighting toggled:", this.showDiff);
    }

    /**
     * Build statistics disclosure HTML (Phase 7.2)
     *
     * @returns {string} HTML string for statistics section
     */
    buildStatisticsHTML() {
      const stats = this.stats || {};
      const diff = this.diffStats || {};

      const addedLines = diff.addedLines || 0;
      const removedLines = diff.removedLines || 0;
      const totalLines = diff.totalLines || 0;
      const enhancedLines = totalLines - removedLines + addedLines;

      const totalTokens = (stats.inputTokens || 0) + (stats.outputTokens || 0);

      const actualCost = this.formatCost(stats.actualCost || 0);
      const processingTime = stats.processingTime || "0";

      // Get friendly model name
      const modelConfig = Object.values(this.models || {}).find(
        (m) => m.id === this.selectedModel,
      );
      const modelName = modelConfig?.name || this.selectedModel || "Unknown";

      // Build concise summary for the collapsed state
      const summaryParts = [];
      if (addedLines > 0) summaryParts.push(`+${addedLines}`);
      if (removedLines > 0) summaryParts.push(`−${removedLines}`);
      const summaryBrief =
        summaryParts.length > 0
          ? `${summaryParts.join(", ")} lines`
          : "No changes";

      // Build detailed breakdown for the expanded state
      const detailParts = [];
      if (addedLines > 0) detailParts.push(`${addedLines} added`);
      if (removedLines > 0) detailParts.push(`${removedLines} removed`);
      const linesDetail =
        detailParts.length > 0
          ? `${totalLines} → ${enhancedLines} lines (${detailParts.join(", ")})`
          : `${totalLines} lines (no changes)`;

      return `
        <details class="ai-enhancement-stats">
<summary>
            <span class="stats-summary-icon" aria-hidden="true" data-icon="chart"></span>
            <span class="stats-summary-label">Enhancement Statistics</span>
            <span class="stats-summary-brief">${summaryBrief}</span>
          </summary>
          <dl class="stats-grid">
            <div class="stat-item">
              <dt>Lines</dt>
              <dd>${linesDetail}</dd>
            </div>
            <div class="stat-item">
              <dt>Tokens</dt>
              <dd>~${totalTokens.toLocaleString()}</dd>
            </div>
            <div class="stat-item">
              <dt>Estimated cost</dt>
              <dd>${actualCost}</dd>
            </div>
<div class="stat-item">
              <dt>Model</dt>
              <dd>${this.escapeHtml(modelName)}</dd>
            </div>
            <div class="stat-item">
              <dt>Engine</dt>
              <dd>${this.escapeHtml(this.getEngineDisplayName())}</dd>
            </div>
<div class="stat-item">
              <dt>Processing time</dt>
              <dd>${processingTime}s</dd>
            </div>
          </dl>
          ${this.buildValidationHTML()}
        </details>
      `;
    }

    /**
     * Build validation warnings HTML for the statistics section (Phase 7.5F)
     *
     * @returns {string} HTML string for validation warnings display
     */
    buildValidationHTML() {
      const warnings = this.validationWarnings || [];

      if (warnings.length === 0) {
        return `<p class="ai-validation-ok"><span aria-hidden="true" data-icon="checkCircle"></span> No validation issues detected</p>`;
      }

      const hasCritical = warnings.some((w) => w.severity === "critical");
      const summaryIcon = hasCritical ? "error" : "warning";
      const summaryText = hasCritical
        ? `Critical: ${warnings.length} validation ${warnings.length === 1 ? "issue" : "issues"}`
        : `${warnings.length} validation ${warnings.length === 1 ? "warning" : "warnings"}`;

      const warningItems = warnings
        .map((w) => {
          const sevIcon = w.severity === "critical" ? "error" : "warning";
          return `<li class="ai-validation-item ai-validation-${this.escapeHtml(w.severity)}">
          <span aria-hidden="true" data-icon="${sevIcon}"></span>
          <strong>${this.escapeHtml(w.message)}</strong>
          <span class="ai-validation-detail">${this.escapeHtml(w.detail)}</span>
        </li>`;
        })
        .join("");

      return `
        <details class="ai-validation-warnings">
          <summary>
            <span aria-hidden="true" data-icon="${summaryIcon}"></span>
            <span>${summaryText}</span>
          </summary>
          <ul class="ai-validation-list">
            ${warningItems}
          </ul>
        </details>
`;
    }

    /**
     * Extract %% AI: uncertainty comments from enhanced MMD into structured
     * metadata, then remove the comment lines from the MMD output. (Phase 7.5L, L.6)
     *
     * Matches lines starting with %% AI: (with optional whitespace), and a
     * note at the end of a line (M-5t): the note and the space before it are
     * removed, the rest of the line is kept, and the kept text is the context.
     * Each annotation is stored with its line number and the preceding context line.
     *
     * Called after blank line normalisation but before validation, so the
     * line numbers correspond to the final output.
     */
    extractUncertaintyMetadata() {
      if (!this.enhancedMMD) {
        this.uncertaintyMetadata = [];
        return;
      }

      const lines = this.enhancedMMD.split("\n");
      const metadata = [];
      const cleanedLines = [];

      // A note at the END of a line (M-5t): the first unescaped %% AI: on the
      // line starts it. A backslash before the %% marks a LaTeX-escaped %.
      const lineEndNote = /(?<!\\)%%\s*AI:\s*\S/;
      const noteSplit = /(?<!\\)%%\s*AI:/;

      // NL-1: a note's lineNumber is the 1-based line in the FINAL text (the
      // text with every note lifted out) that the note is about. A note at the
      // end of a line is about its own kept line; a note on its own line is
      // about the nearest non-blank line above it, or line 1 when none.
      const aboveIndex = () => {
        for (let k = cleanedLines.length - 1; k >= 0; k--) {
          if (cleanedLines[k].trim() !== "") return k;
        }
        return -1;
      };
      const aboveLine = () => Math.max(aboveIndex(), 0) + 1;

      // LT-22: is there a note between own-line note i and the line of text above it (blank lines aside)?
      const followsNote = (i) => {
        for (let j = i - 1; j >= 0; j--) {
          if (lineEndNote.test(lines[j])) return true;
          if (lines[j].trim() !== "") return false;
        }
        return false;
      };

      // What an own-line note is about: what the box shows and what the store quotes. The raw line above, unless
      // that would be another note or (LT-24) a blank line; then the kept line its lineNumber points to.
      const above = (i) => {
        const afterNote = followsNote(i);
        const afterBlank = !afterNote && i > 0 && lines[i - 1].trim() === "";
        const source = afterNote || afterBlank ? cleanedLines : lines;
        const index = afterNote || afterBlank ? aboveIndex() : i - 1;
        // NS-4c: what the notes store quotes.
        let quoteLine = index >= 0 ? betterQuoteLine(source, index) : undefined;
        // LT-24: under the end of a maths block, the quote read up from the blank line is already right.
        if (afterBlank && index >= 0 && isDelimiterOnlyLine(source[index])) {
          quoteLine = betterQuoteLine(lines, i - 1).trim() || quoteLine;
        }
        return {
          contextLine: index >= 0 ? source[index] : "(start of document)",
          quoteLine,
          ...(afterBlank ? { blankAbove: true } : {}),
        };
      };

      // LT-17: an own-line note with no line of the text above it is marked, so that the notes store quotes the
      // text's first line instead of the note above it, a blank line or "(start of document)".
      const atStart = () => (cleanedLines.every((line) => line.trim() === "") ? { atStart: true } : {});

      for (let i = 0; i < lines.length; i++) {
        const match = lines[i].match(/^%%\s*AI:\s*(.+)$/);
        if (match) {
          metadata.push({
            lineNumber: aboveLine(),
            comment: match[1].trim(),
            ...above(i),
            ...atStart(),
          });
          // Do not include this line in the cleaned output
          continue;
        }

        const endAt = lines[i].search(lineEndNote);
        if (endAt < 0) {
          cleanedLines.push(lines[i]);
          continue;
        }

        // Lift every note on the line, keep the text before the first one.
        const kept = lines[i].slice(0, endAt).trimEnd();
        const notes = lines[i]
          .slice(endAt)
          .split(noteSplit)
          .slice(1)
          .map((note) => note.trim())
          .filter((note) => note.length > 0);
        // A note after only whitespace is an own-line note that was indented.
        const ownLine = kept.length === 0;
        for (const note of notes) {
          metadata.push({
            lineNumber: ownLine ? aboveLine() : cleanedLines.length + 1,
            comment: note,
            ...(ownLine
              ? { ...above(i), ...atStart() }
              : { contextLine: kept, quoteLine: betterQuoteLine([...lines.slice(0, i), kept], i) }),
          });
        }
        if (!ownLine) {
          cleanedLines.push(kept);
        }
      }

      this.uncertaintyMetadata = metadata;

      if (metadata.length > 0) {
        logInfo(
          `Extracted ${metadata.length} uncertainty annotation(s) from enhanced MMD`,
        );
        // Replace enhancedMMD with the cleaned version (comments removed)
        this.enhancedMMD = cleanedLines.join("\n");
      }
    }

    /**
     * M-10cg: rewrite each long division's fraction stack in the corrected
     * text and tell the checker through the uncertainty panel (one entry per
     * division, in the shape extractUncertaintyMetadata() writes). A refused
     * division leaves its text as written and adds the "could not be
     * rewritten" entry. Silent: no announcement and no toast.
     */
    applyLongDivisionRewrite() {
      if (!this.enhancedMMD) return;

      const result = rewriteLongDivisionStacks(this.enhancedMMD);
      if (result.rewrittenAt.length === 0 && result.refusedAt.length === 0) {
        return;
      }

      this.enhancedMMD = result.text;

      // NL-2: the notes were numbered on the text before this rewrite, which
      // adds lines. Renumber each one through the rewrite's line map, so its
      // number is the line in the FINAL text that the note is about. The
      // division entries below take their own output line, so they are not
      // renumbered.
      const map = result.lineMap;
      if (Array.isArray(map) && Array.isArray(this.uncertaintyMetadata)) {
        const shift = result.outputLineCount - map.length;
        this.uncertaintyMetadata = this.uncertaintyMetadata.map((entry) => {
          const n = entry.lineNumber;
          if (!Number.isInteger(n) || n < 1) return entry;
          // Past the last split line (a text's closing newline): by the shift.
          const mapped = n <= map.length ? map[n - 1] : n + shift;
          return mapped === n ? entry : { ...entry, lineNumber: mapped };
        });
      }

      const entries = [
        ...result.rewrittenAt.map((d) => ({
          lineNumber: d.outputLine,
          comment: LONGDIV_REWRITTEN_NOTE,
          contextLine: d.row,
        })),
        ...result.refusedAt.map((d) => ({
          lineNumber: d.outputLine,
          comment: LONGDIV_REFUSED_NOTE,
          contextLine: d.row,
        })),
      ].sort((a, b) => a.lineNumber - b.lineNumber);
      this.uncertaintyMetadata = [...(this.uncertaintyMetadata || []), ...entries];
      logInfo(
        `Long division: ${result.rewritten.length} rewritten, ${result.refused.length} refused`,
      );
    }

    /**
     * NC-3: a unit the text still holds as maths letters (`3mm`) is written as a
     * unit (MathPixUnitMend), behind MEND_UNITS. One note for the whole
     * correction, on the first changed line. The line count does not move, so no
     * earlier note is renumbered. The marked reply is mended the same way, so a
     * line tie still finds its mended line. Silent. A missing or throwing module
     * leaves the correction exactly as it was.
     */
    applyUnitMend() {
      if (!this.enhancedMMD) return;
      try {
        const cfg = window.MATHPIX_CONFIG && window.MATHPIX_CONFIG.MMD_PREVIEW;
        if (!cfg || typeof cfg.isMendUnitsOn !== "function" || cfg.isMendUnitsOn() !== true) return;
        const unitMend = window.MathPixUnitMend;
        if (!unitMend) return;

        const result = unitMend.mend(this.enhancedMMD);
        if (result.changes.length === 0) return;

        const run = this._lineTieRun;
        const markedReply = run && run.markedReply ? unitMend.mend(run.markedReply).text : null;
        const lineNumber = result.changes[0].line;
        const entry = {
          lineNumber,
          comment: unitMend.composeNote(result.changes),
          contextLine: result.text.split("\n")[lineNumber - 1].replace(/\r$/, ""),
        };

        // Everything that can throw is done; only now is anything changed.
        this.enhancedMMD = result.text;
        if (markedReply !== null) run.markedReply = markedReply;
        this.uncertaintyMetadata = [...(this.uncertaintyMetadata || []), entry];
        logInfo(`Units: ${result.changes.length} written as units`);
      } catch (error) {
        logWarn("Could not write units as units; the text is left as it was:", error);
      }
    }

    /**
     * AC-2: a column of sums typed as several columns becomes one column
     * (MathPixSumsColumnMend), behind MEND_SUMS_COLUMN. The same shape as
     * applyUnitMend(): one note on the first changed line, no line added or
     * removed, the marked reply mended the same way. Silent. A missing or
     * throwing module leaves the correction exactly as it was.
     */
    applySumsColumnMend() {
      if (!this.enhancedMMD) return;
      try {
        const cfg = window.MATHPIX_CONFIG && window.MATHPIX_CONFIG.MMD_PREVIEW;
        if (!cfg || typeof cfg.isMendSumsColumnOn !== "function" || cfg.isMendSumsColumnOn() !== true) return;
        const sumsMend = window.MathPixSumsColumnMend;
        if (!sumsMend) return;

        const result = sumsMend.mend(this.enhancedMMD);
        if (result.changes.length === 0) return;

        const run = this._lineTieRun;
        const markedReply = run && run.markedReply ? sumsMend.mend(run.markedReply).text : null;
        const lineNumber = result.changes[0].line;
        const entry = {
          lineNumber,
          comment: sumsMend.composeNote(result.changes),
          contextLine: result.text.split("\n")[lineNumber - 1].replace(/\r$/, ""),
        };

        // Everything that can throw is done; only now is anything changed.
        this.enhancedMMD = result.text;
        if (markedReply !== null) run.markedReply = markedReply;
        this.uncertaintyMetadata = [...(this.uncertaintyMetadata || []), entry];
        logInfo(`Sums columns: ${result.changes.length} made one column`);
      } catch (error) {
        logWarn("Could not mend a column of sums; the text is left as it was:", error);
      }
    }

    /**
     * NS-1: stage this correction's notes for the notes store, one run id per
     * correction. Reads uncertaintyMetadata and changes nothing in it or in the
     * text. Never throws: a staging failure leaves no staged run, and the
     * correction goes on exactly as before.
     */
    /**
     * NS-4c: the quote the store keeps for an entry. quoteLine is used only
     * when it is found in the final text, so a note is never born stale;
     * otherwise the entry's contextLine, as before. LT-17: a note with no line
     * above it quotes the first line that is not blank in the final text, or
     * nothing when there is none (a note with no quote is never stale).
     */
    quoteForStore(entry) {
      if (entry.atStart) {
        return (this.enhancedMMD || "").split("\n").find((line) => line.trim() !== "") || "";
      }
      const candidate =
        typeof entry.quoteLine === "string" ? entry.quoteLine.trim() : "";
      const text = this.enhancedMMD || "";
      if (candidate && text.includes(candidate)) return entry.quoteLine;
      return entry.contextLine;
    }

    stageNotesForStore() {
      this._stagedNotes = null;
      try {
        const store = window.MathPixNotesStore;
        if (!store || typeof store.newRunId !== "function") return;
        const entries = (this.uncertaintyMetadata || []).map((entry) => ({
          kind: MathPixAIEnhancer.noteKindOf(entry.comment),
          quote: this.quoteForStore(entry),
          line: entry.lineNumber,
          words: entry.comment,
        }));
        this._stagedNotes = { runId: store.newRunId(), entries };
      } catch (error) {
        logWarn("Could not stage the notes for the notes store:", error);
        this._stagedNotes = null;
      }
    }

    /**
     * NS-1: record the staged notes in the notes store once the correction has
     * been applied to the document. Never throws and says nothing.
     * NS-3: returns how many possible slips were recorded (0 when none, or when
     * the store did not take the run), so the dialog's one line can say so.
     *
     * @returns {number}
     */
    recordStagedNotes() {
      const staged = this._stagedNotes;
      this._stagedNotes = null;
      // LT-11: a Convert mode correction is not the open session's, so nothing goes into its notes.
      if (!staged || this._keepOutOfSession) return 0;
      try {
        const store = window.MathPixNotesStore;
        if (!store || typeof store.addRun !== "function") return 0;
        const result = store.addRun({
          runId: staged.runId,
          text: this.enhancedMMD,
          entries: staged.entries,
        });
        if (!result.ok) {
          logDebug(`Notes not recorded: ${result.reason}`);
          return 0;
        }
        return staged.entries.filter((entry) => entry.kind === "slip").length;
      } catch (error) {
        logWarn("Could not record the notes:", error);
        return 0;
      }
    }

    // ==========================================================================
    // LT-2b: LINE TIES, behind "Show on page" (on by default since LT-10)
    // ==========================================================================
    // With the switch on, the request carries part markers (MathPixLineTies) on a
    // COPY of the text; the reply's markers are read and stripped straight after
    // processResponse, so every step after that sees exactly today's text; the
    // ties are mapped onto the final text and staged; Apply records them. With
    // the switch off none of this runs and no MathPixLineTies function is called.
    // The person never sees a marker. Every helper here never throws.

    /**
     * LT-11: is the document being corrected something other than the open Resume session's (Convert mode)? The
     * notes and line-tie stores belong to that session, which can still be held while another document is corrected.
     */
    correctsOutsideSession() {
      const provider = this.ensureDataProvider();
      return !!provider && provider.mode !== "resume";
    }

    /** LT-2b, LT-7: are line ties wanted (Show on page)? Read at call time, never cached. */
    lineTiesTrialOn() {
      const cfg = window.MATHPIX_CONFIG && window.MATHPIX_CONFIG.MMD_PREVIEW;
      return !!cfg && typeof cfg.isShowOnPageOn === "function" && cfg.isShowOnPageOn() === true;
    }

    /**
     * LT-2b: the user prompt the correction sends. Switch off: exactly
     * buildUserPrompt(mmd, pages), as before. Switch on: the prompt is built on a
     * marked copy, then the unmarked prompt is built again so the instance's
     * analyses (the dialog's "Total lines") are the unmarked text's. If marking
     * fails or places nothing, the unmarked prompt is sent and no tie is read.
     *
     * @param {string} mmd the text to correct (never changed)
     * @param {Array|null} attachedPages
     * @returns {string}
     */
    buildRequestPrompt(mmd, attachedPages) {
      this._lineTieRun = null;
      this._stagedLineTies = null;
      // LT-11: nobody can use ties in Convert mode, so that request goes unmarked, as with the switch off.
      if (this._keepOutOfSession || !this.lineTiesTrialOn()) return this.buildUserPrompt(mmd, attachedPages);

      let placed = null;
      const ties = window.MathPixLineTies;
      try {
        // LT-9: a text that already holds something the strip would take out goes unmarked, so the person's
        // own words are never stripped.
        if (ties && typeof ties.placeLineMarkers === "function" && typeof ties.stripLineMarkers === "function" &&
            typeof ties.holdsLineMarker === "function" && !ties.holdsLineMarker(mmd)) {
          placed = ties.placeLineMarkers({ linesData: this.getLinesData(), originalMMD: mmd });
        }
      } catch (error) {
        logWarn("Line ties: could not place the markers; the request goes unmarked:", error);
        placed = null;
      }
      if (!placed || !Array.isArray(placed.hosts) || placed.hosts.length === 0) {
        return this.buildUserPrompt(mmd, attachedPages);
      }

      const markedPrompt = this.buildUserPrompt(placed.text, attachedPages);
      this.buildUserPrompt(mmd, attachedPages);
      // The module is kept with the run, so the reply is stripped by the same module that marked the request.
      this._lineTieRun = { ties, hosts: placed.hosts, sent: placed.hosts.length, read: null, markedReply: null };
      return markedPrompt;
    }

    /**
     * LT-2b: read the ties on the reply, then take every part marker out. With no
     * marked request this returns the reply untouched and calls nothing.
     *
     * @param {string} replyMMD the reply as processResponse returned it
     * @returns {string} the reply with no part marker in it
     */
    takeLineTiesFromReply(replyMMD) {
      const run = this._lineTieRun;
      if (!run) return replyMMD;
      const ties = run.ties;
      try {
        run.read = ties.readLineMarkers(run.hosts, replyMMD);
        run.markedReply = replyMMD;
      } catch (error) {
        logWarn("Line ties: could not read the reply's markers:", error);
        run.read = null;
      }
      this.emptyEmbedBox();
      return ties.stripLineMarkers(replyMMD);
    }

    /**
     * LT-2d: empty the embed's hidden output box once a MARKED reply has been taken. The embed renders the raw
     * reply there, part markers and all, and nothing reads it back (the reply comes from the embed's return
     * value). Called only on a marked run, so with the switch off the box is left exactly as today.
     */
    emptyEmbedBox() {
      const box = document.getElementById("ai-enhance-embed-container");
      if (box) box.innerHTML = "";
    }

    /**
     * LT-2b: map the ties read on the reply onto the final text and stage them,
     * as the notes are staged: nothing is recorded until Apply. Nothing is staged
     * for a run cancelled after its reply arrived.
     */
    stageLineTies() {
      this._stagedLineTies = null;
      const run = this._lineTieRun;
      if (!run || !run.read || this._cancelRequested) return;
      try {
        const mapped = run.ties.mapLineTies({
          rows: run.read.rows,
          markedReply: run.markedReply,
          finalText: this.enhancedMMD,
        });
        this._stagedLineTies = {
          sent: run.sent,
          returnedOnce: run.read.rows.filter((row) => row.once).length,
          extra: run.read.extra.slice(),
          ties: mapped.ties,
          tally: mapped.tally,
        };
      } catch (error) {
        logWarn("Line ties: could not map the ties onto the final text:", error);
        this._stagedLineTies = null;
      }
    }

    /**
     * LT-2b: at Apply, the staged ties become `appliedLineTies` (frozen, with the
     * text they belong to). Never throws and says nothing.
     */
    recordStagedLineTies() {
      const staged = this._stagedLineTies;
      this._stagedLineTies = null;
      this._lineTieRun = null;
      if (!staged) return;
      try {
        const deepFreeze = (value) => {
          if (value && typeof value === "object" && !Object.isFrozen(value)) {
            Object.values(value).forEach(deepFreeze);
            Object.freeze(value);
          }
          return value;
        };
        this._appliedLineTies = deepFreeze({ ...staged, text: this.enhancedMMD, appliedAt: Date.now() });
        this.keepLineTiesWithSession(this._appliedLineTies);
      } catch (error) {
        logWarn("Line ties: could not record the ties:", error);
      }
    }

    /**
     * LT-2c-2: hand the just-applied ties to the line-tie store, which keeps them with the open session (switch on
     * only; it decides), and write them into the browser's copy of the document. Says nothing. A missing or throwing
     * store or restorer changes nothing: the Apply it follows has already happened.
     *
     * @param {object} applied the frozen record just made
     */
    keepLineTiesWithSession(applied) {
      try {
        const store = window.MathPixLineTieStore;
        if (!store || typeof store.record !== "function" || store.record(applied) !== true) return;
        const restorer = typeof window.getMathPixSessionRestorer === "function" ? window.getMathPixSessionRestorer() : null;
        if (restorer && typeof restorer.saveLineTiesToStorage === "function") restorer.saveLineTiesToStorage();
      } catch (error) {
        logWarn("Line ties: could not keep the ties with the session:", error);
      }
    }

    /**
     * LT-2b: the line ties of the last applied correction, frozen, or null.
     * Read-only (no setter). `ties[i]` is { marker, kind, lineIds, tied,
     * startLine, endLine (1-based lines of `text`), untiedBecause }. Kept in
     * memory only; keeping them with the session is LT-2c.
     *
     * @returns {object|null}
     */
    get appliedLineTies() {
      return this._appliedLineTies || null;
    }

    /**
     * NS-3: the slip check's cost term for the estimate, or null when the module
     * or the model's price is absent. Pure: reads and sends nothing.
     *
     * @param {string} mmd the text the correction will be given
     * @param {{input:number, output:number}} prices US dollars per token
     * @param {boolean} reasoningOn whether the correction (and so the slip call) reasons
     * @returns {{low:number, high:number}|null}
     */
    _slipCostTerm(mmd, prices, reasoningOn) {
      const slip = window.MathPixSlipCheck;
      if (!slip || typeof slip.estimateCost !== "function") return null;
      const term = slip.estimateCost({ text: mmd, reasoningOn, prices });
      return term ? { low: term.low, high: term.high } : null;
    }

    /**
     * NS-3: the reasoning the slip call sends. The correction's own config, with
     * EX-13's measured effort added for the model family that was measured.
     *
     * @returns {object}
     */
    slipReasoningConfig() {
      const config = this.buildReasoningConfig();
      const measuredFamily =
        typeof this.selectedModel === "string" &&
        this.selectedModel.startsWith(SLIP_CHECK.EFFORT_MODEL_PREFIX);
      if (config && config.enabled === true && !config.effort && measuredFamily) {
        return { ...config, effort: SLIP_CHECK.EFFORT };
      }
      return config;
    }

    /**
     * NS-3: the slip check. Runs after the notes are staged and the correction's own
     * checks have run, in its own try/catch that NEVER rethrows: a failed check
     * leaves the correction exactly as it was and records that the check did not
     * run. The slips join the SAME staged run as the correction's notes, so they
     * are recorded at Apply and never for a run that is cancelled or closed.
     * The call sends the corrected text and never the notes store.
     * Nothing is said here; the end line reads this._slipCheck.
     *
     * this._slipCheck is null when no check was attempted (the module is absent,
     * or there is no staged run to hold slips): nothing is claimed either way.
     *
     * @returns {Promise<void>}
     */
    async runSlipCheckStep() {
      this._slipCheck = null;
      const slip = window.MathPixSlipCheck;
      if (!slip || typeof slip.runSlipCheck !== "function") return;
      // No staged run (no notes store, or staging failed) means nowhere to hold a slip: do not spend on it.
      if (!this._stagedNotes || !Array.isArray(this._stagedNotes.entries)) return;
      const run = this._quietRun;
      try {
        if (run && typeof run.onSlipCheck === "function") {
          try {
            run.onSlipCheck({ phase: "started" });
          } catch (callbackError) {
            logWarn("The slip check's status callback failed:", callbackError);
          }
        }
        const result = await slip.runSlipCheck({
          text: this.enhancedMMD,
          model: this.selectedModel,
          reasoning: this.slipReasoningConfig(),
          maxTokens: this.getModelMaxOutput(this.selectedModel),
          signal: this.abortController ? this.abortController.signal : undefined,
        });
        const ran = result && result.ran === true;
        const cancelled = !!result && result.cancelled === true;
        const entries = ran && Array.isArray(result.entries) ? result.entries : [];
        this._slipCheck = {
          ran,
          cancelled,
          reason: ran ? "" : String((result && result.reason) || ""),
          count: entries.length,
          usage: (result && result.usage) || null,
        };
        if (entries.length > 0) this._stagedNotes.entries.push(...entries);
      } catch (error) {
        logWarn("The slip check failed:", error);
        this._slipCheck = { ran: false, cancelled: false, reason: String((error && error.message) || "error"), count: 0, usage: null };
      }
    }

    /**
     * NS-3: the sentence the dialog's one applied line gains for the slip check:
     * "The slip check did not run.", "One possible slip, to check with the author.",
     * or "" (a clean check says nothing). A check the person stopped says nothing.
     *
     * @param {number} recordedSlips slips the store took at Apply
     * @returns {string}
     */
    slipSentence(recordedSlips) {
      const check = this._slipCheck;
      if (check && check.ran === false && check.cancelled !== true) return SLIP_CHECK.NOT_RUN_TEXT;
      if (!Number.isInteger(recordedSlips) || recordedSlips <= 0) return "";
      const words = recordedSlips < SLIP_CHECK.NUMBER_WORDS.length ? SLIP_CHECK.NUMBER_WORDS[recordedSlips] : String(recordedSlips);
      const sentence = `${words} possible ${recordedSlips === 1 ? "slip" : "slips"}, to check with the author.`;
      return sentence.charAt(0).toUpperCase() + sentence.slice(1);
    }

    /**
     * Build the uncertainty annotations panel HTML for the results view. (Phase 7.5L, L.7)
     *
     * Shows a collapsible panel with a count badge and each annotation
     * displaying its context line and the AI's uncertainty comment.
     *
     * @returns {string} HTML string for the uncertainty panel
     */
    buildUncertaintyHTML() {
      const annotations = this.uncertaintyMetadata || [];
      const slipsHTML = this.buildSlipPanelHTML(); // LT-22: beside the notes, and without them

      if (annotations.length === 0) {
        return slipsHTML;
      }

      const itemsHTML = annotations
        .map((a, index) => {
          const safeContext = this.escapeHtml(a.contextLine);
          const safeComment = this.escapeHtml(a.comment);
          // NS-2: the same kind label the Notes panel shows (read-only here; the list is kept in the Notes panel after Apply)
          const kindText = this.noteKindLabelFor(a);
          const kindHTML = kindText
            ? `<span class="ai-uncertainty-kind">${this.escapeHtml(kindText)}</span> `
            : "";
          return `
          <li class="ai-uncertainty-item">
            <span class="ai-uncertainty-index" aria-hidden="true">${index + 1}</span>
            <div class="ai-uncertainty-detail">
              ${kindHTML}<code class="ai-uncertainty-context">${safeContext}</code>
              <span class="ai-uncertainty-comment">${safeComment}</span>
            </div>
          </li>`;
        })
        .join("");

      const countText = this.formatUncertainRegionCount(annotations.length);
      // LT-11: a Convert mode correction keeps nothing in the Notes panel, so it does not say it will.
      const keptHTML = this._keepOutOfSession
        ? ""
        : `<p class="ai-uncertainty-kept">After you apply, these are kept in the Notes panel.</p>`;

      return `
        <details class="ai-uncertainty-panel">
          <summary>
            <span class="ai-uncertainty-badge" aria-hidden="true">${annotations.length}</span>
            <span class="ai-uncertainty-label">${countText}</span>
          </summary>
          <ol class="ai-uncertainty-list" aria-label="AI uncertainty annotations">
            ${itemsHTML}
          </ol>
          ${keptHTML}
        </details>
      ${slipsHTML}`;
    }

    /**
     * LT-22: the possible slips of a Convert mode correction, which the Notes
     * panel never receives (LT-11), so the results are the only place to read
     * them. "" in Resume mode and when there are none. Silent.
     *
     * @returns {string}
     */
    buildSlipPanelHTML() {
      if (!this._keepOutOfSession) return "";
      const staged = (this._stagedNotes && this._stagedNotes.entries) || [];
      const slips = staged.filter((entry) => entry.kind === "slip");
      if (slips.length === 0) return "";

      const store = window.MathPixNotesStore;
      const itemsHTML = slips
        .map((slip, index) => {
          // The Notes list's own rule: no label when the words already open "Possible slip:".
          const label = store && typeof store.kindLabel === "function" ? store.kindLabel(slip.kind, slip.words) : "";
          const labelHTML = label ? `<span class="ai-uncertainty-kind">${this.escapeHtml(label)}</span> ` : "";
          return `
          <li class="ai-uncertainty-item">
            <span class="ai-uncertainty-index" aria-hidden="true">${index + 1}</span>
            <div class="ai-uncertainty-detail">
              ${labelHTML}<code class="ai-uncertainty-context">${this.escapeHtml(String(slip.quote || ""))}</code>
              <span class="ai-uncertainty-comment">${this.escapeHtml(String(slip.words || ""))}</span>
            </div>
          </li>`;
        })
        .join("");

      // LT-24: the title says the count, as the notes panel beside it does; the badge is hidden from readers.
      const countText = slips.length === 1 ? "1 possible slip" : `${slips.length} possible slips`;
      return `
        <details class="ai-uncertainty-panel ai-slips-panel">
          <summary>
            <span class="ai-uncertainty-badge" aria-hidden="true">${slips.length}</span>
            <span class="ai-uncertainty-label">${countText}</span>
          </summary>
          <ol class="ai-uncertainty-list" aria-label="Possible slips">
            ${itemsHTML}
          </ol>
          <p class="ai-uncertainty-kept">These are shown only here. Copy any you want to keep before you close this box.</p>
        </details>
      `;
    }

    /** NS-2: the kind label ("AI note:", "Rewritten for you:") for one dialog entry; "" when the store is absent. */
    noteKindLabelFor(entry) {
      try {
        const store = window.MathPixNotesStore;
        if (!store || typeof store.kindLabel !== "function") return "";
        return store.kindLabel(MathPixAIEnhancer.noteKindOf(entry.comment), entry.comment);
      } catch (error) {
        logWarn("Could not label a note:", error);
        return "";
      }
    }

    /**
     * Run the M-2 checks on the enhanced MMD. The module is resolved at call
     * time. A clean text gives an empty array. If the module is absent or throws,
     * the checks did not run: that gives null (CK-1), which the AI tab reads as
     * "not available", never as "nothing to check". Every reader of the stored
     * list guards a non-array with `|| []`.
     *
     * @param {string} mmd - Enhanced MMD
     * @returns {Array|null} Findings (empty when clean), or null when the checks did not run
     */
    computeMMDCheckFindings(mmd) {
      try {
        const checks = window.MathPixMMDChecks;
        if (!checks || typeof checks.checkMMD !== "function") {
          logWarn("MathPixMMDChecks is not loaded; no checks run");
          return null;
        }
        const findings = checks.checkMMD(mmd);
        logDebug(`MMD checks: ${findings.length} finding(s)`);
        return this.sortFindingsByLine(
          (Array.isArray(findings) ? findings : []).concat(
            this.computeTableFindings(mmd),
          ),
        );
      } catch (error) {
        logWarn("MMD checks failed; the checks did not run:", error);
        return null;
      }
    }

    /**
     * Whole panel in line order (M-2c). Array.sort is stable, so findings on
     * the same line keep the order they were produced in.
     *
     * @param {Array} findings
     * @returns {Array} A new array, sorted by line
     */
    sortFindingsByLine(findings) {
      return findings
        .slice()
        .sort((a, b) => Number(a.line) - Number(b.line));
    }

    /**
     * LaTeX tables in the enhanced MMD as findings (M-2c). Both globals are
     * resolved at call time; if either is absent there are no table findings.
     *
     * @param {string} mmd - Enhanced MMD
     * @returns {Array} Findings with check "table" and the tabular attached
     */
    computeTableFindings(mmd) {
      try {
        const converter = window.MathPixTableConvert;
        if (
          !window.MathPixAITableAction ||
          !converter ||
          typeof converter.findTabulars !== "function"
        ) {
          return [];
        }
        return converter.findTabulars(mmd).map((tabular, index) => ({
          check: MMD_TABLE_CHECK,
          rule: tabular.convertible ? "convertible" : "refused",
          line: tabular.line,
          text: "",
          message: "",
          tabular: { ...tabular, index },
        }));
      } catch (error) {
        logWarn("Table findings failed; showing none:", error);
        return [];
      }
    }

    /**
     * Count text for the M-2b findings, e.g. "3 things to check".
     *
     * @param {number} count - Number of findings
     * @returns {string} "1 thing to check" / "N things to check"
     */
    formatMMDCheckCount(count) {
      return count === 1 ? "1 thing to check" : `${count} things to check`;
    }

    /**
     * Count text for the uncertain-region notes, e.g. "17 uncertain regions".
     * Shared by the panel's visible label and the spoken completion line so
     * the two cannot drift apart.
     *
     * @param {number} count - Number of uncertain-region notes
     * @returns {string} "1 uncertain region" / "N uncertain regions"
     */
    formatUncertainRegionCount(count) {
      return count === 1 ? "1 uncertain region" : `${count} uncertain regions`;
    }

    /**
     * Build the spoken completion line. With no findings it is exactly the
     * original line; with findings the counts ride in the same utterance, in
     * on-screen order (uncertain regions above things to check).
     *
     * @returns {string} Completion message
     */
    buildCompletionMessage() {
      const count = (this.mmdCheckFindings || []).length;
      const countPart = count > 0 ? ` ${this.formatMMDCheckCount(count)}.` : "";
      // M-8a: the uncertain-region count, same phrase as the panel's label.
      const uncertainCount = (this.uncertaintyMetadata || []).length;
      const uncertainPart =
        uncertainCount > 0
          ? ` ${this.formatUncertainRegionCount(uncertainCount)}.`
          : "";
      // M-5q: one clause in the same utterance when descriptions were put back.
      const restoredCount = this.descriptionKeysRestored
        ? this.descriptionKeysRestored.size
        : 0;
      const restoredPart =
        restoredCount > 0
          ? ` ${composeDescriptionsRestoredLine(restoredCount)}`
          : "";
      return `Enhancement complete.${restoredPart}${uncertainPart}${countPart} Review the results and choose Apply Changes or Discard.`;
    }

    /**
     * Build the read-only "things to check" panel for the results view (M-2b).
     * Starts folded; no findings means no panel.
     *
     * @returns {string} HTML string, or "" when there are no findings
     */
    buildMMDChecksHTML({ open = false } = {}) {
      const findings = this.mmdCheckFindings || [];
      const action = window.MathPixAITableAction;
      const note = this.mmdConvertedNote;

      if (findings.length === 0 && !note) {
        return "";
      }

      // M-2c: the converted table's replacement. Not a live region: focus
      // is moved to it, and the toast is the one announcement.
      const noteHTML = note
        ? `<p class="ai-mmd-converted-note" id="${MMD_CONVERTED_NOTE_ID}" tabindex="-1">${this.escapeHtml(note)}</p>`
        : "";
      const countLabel =
        findings.length === 0
          ? "Nothing else to check"
          : this.formatMMDCheckCount(findings.length);

      const itemsHTML = findings
        .map((f, index) => {
          if (f.check === MMD_TABLE_CHECK && action) {
            return `
          <li class="ai-uncertainty-item" data-table-item data-table-index="${Number(f.tabular.index)}">
            <span class="ai-uncertainty-index" aria-hidden="true">${index + 1}</span>
            ${action.buildTableItemHTML(f.tabular, (t) => this.escapeHtml(t))}
          </li>`;
          }
          const safeMessage = this.escapeHtml(f.message);
          const safeText = this.escapeHtml(f.text);
          return `
          <li class="ai-uncertainty-item">
            <span class="ai-uncertainty-index" aria-hidden="true">${index + 1}</span>
            <div class="ai-uncertainty-detail">
              <span class="ai-uncertainty-comment">Line ${Number(f.line)}: ${safeMessage}</span>
              <code class="ai-uncertainty-context">${safeText}</code>
            </div>
          </li>`;
        })
        .join("");

      return `
        <details class="ai-uncertainty-panel ai-mmd-checks-panel"${open ? " open" : ""}>
          <summary>
            <span class="ai-uncertainty-badge" aria-hidden="true">${findings.length}</span>
            <span class="ai-uncertainty-label">${countLabel}</span>
          </summary>
          ${noteHTML}
          ${
            itemsHTML
              ? `<ol class="ai-uncertainty-list" aria-label="Things to check in the enhanced text">
            ${itemsHTML}
          </ol>`
              : ""
          }
        </details>
      `;
    }

    /**
     * Attach the panel's two delegated listeners (M-2c): Convert table, and
     * the heading-mode radios. Call after every (re)build of the panel.
     */
    wireMMDChecksPanel() {
      const panel = document.querySelector(".ai-mmd-checks-panel");
      const action = window.MathPixAITableAction;
      if (!panel || !action) return;

      panel.addEventListener("click", (event) => {
        const button = event.target.closest("[data-table-convert]");
        if (!button) return;
        this.convertTableFromPanel(button.closest("[data-table-item]"));
      });

      panel.addEventListener("change", (event) => {
        if (!event.target.matches("[data-table-mode]")) return;
        action.syncHeadingMode(event.target.closest("[data-table-item]"));
      });
    }

    /**
     * Replace the panel with one built from the current findings, folded open,
     * and wire it. Used after a conversion, when line numbers have moved.
     */
    rebuildMMDChecksPanel() {
      const old = document.querySelector(".ai-mmd-checks-panel");
      const html = this.buildMMDChecksHTML({ open: true });
      if (old) old.outerHTML = html;
      this.wireMMDChecksPanel();
    }

    /**
     * Convert one LaTeX table from the checks panel (M-2c). The change goes
     * into this.enhancedMMD only, so Discard undoes it. On a bad heading the
     * error stays inline and nothing changes and nothing is announced.
     *
     * @param {Element|null} itemEl - the table item holding the button
     * @returns {Promise<void>}
     */
    async convertTableFromPanel(itemEl) {
      const action = window.MathPixAITableAction;
      if (!action || !itemEl || this._convertingTable) return;

      const index = Number(itemEl.dataset.tableIndex);
      const finding = (this.mmdCheckFindings || []).find(
        (f) => f.check === MMD_TABLE_CHECK && f.tabular.index === index,
      );
      if (!finding) return;

      action.clearError(itemEl);
      const result = action.applyConversion(
        this.enhancedMMD,
        finding.tabular,
        action.readChoice(itemEl),
      );

      if (!result.ok) {
        logDebug("Table not converted:", result.reason);
        action.showError(itemEl, result.reason);
        const target =
          action.inputToFocus(itemEl, result.field) ||
          itemEl.querySelector("[data-table-convert]");
        if (target) target.focus();
        return;
      }

      this._convertingTable = true;
      try {
        this.enhancedMMD = result.mmd;
        this.calculateDiff();

        // Line numbers have moved, so every finding is recomputed.
        this.mmdCheckFindings = this.computeMMDCheckFindings(this.enhancedMMD);
        this.mmdConvertedNote = action.TEXT.CONVERTED;
        this.rebuildMMDChecksPanel();

        // The button that had focus is gone: land on its replacement first.
        const note = document.getElementById(MMD_CONVERTED_NOTE_ID);
        if (note) note.focus();

        this.renderEnhancedColumns();
        await this.renderPreview();

        // The one announcement: the toast speaks through the shared announcer,
        // and reroutes into the modal's own status area while it is open.
        if (typeof window.notifySuccess === "function") {
          window.notifySuccess("Table converted to a markdown table.");
        }
      } finally {
        this._convertingTable = false;
      }
    }

    /** Re-render the two MMD columns from the current enhanced text. */
    renderEnhancedColumns() {
      const originalContainer = document.getElementById("ai-original-content");
      const enhancedContainer = document.getElementById("ai-enhanced-content");

      if (this.showDiff) {
        if (originalContainer)
          this.renderDiffHighlighted(originalContainer, "original");
        if (enhancedContainer)
          this.renderDiffHighlighted(enhancedContainer, "enhanced");
        return;
      }
      if (originalContainer)
        this.renderPlainContent(originalContainer, this.originalMMD);
      if (enhancedContainer)
        this.renderPlainContent(enhancedContainer, this.enhancedMMD);
    }

    /**
     * Get human-readable display name for the selected engine (Phase 7.4)
     *
     * @returns {string} Display name
     */
    getEngineDisplayName() {
      const engineNames = {
        native: "Native",
        "mistral-ocr": "Mistral OCR",
      };
      return (
        engineNames[this.selectedEngine] || this.selectedEngine || "Unknown"
      );
    }

    /**
     * Format cost for display
     *
     * B2-D1: every cost a person sees is in US dollars, because every
     * measured figure is USD. No conversion, no second currency.
     *
     * @param {number|null} cost - Cost in USD, or null if unavailable
     * @returns {string} Formatted cost
     */
    formatCost(cost) {
      if (cost === null || cost === undefined) return "Cost data unavailable";
      if (cost < 0.01) return "< $0.01";
      if (cost < 0.1) return `~$${cost.toFixed(3)}`;
      return `~$${cost.toFixed(2)}`;
    }

    // ==========================================================================
    // OPENROUTER INTEGRATION
    // ==========================================================================

    /**
     * Build the system prompt for enhancement
     *
     * @returns {string} Complete system prompt
     */
    buildSystemPrompt() {
      if (!this.prompts) {
        return "You are an expert at correcting OCR errors in mathematical documents. Return only the corrected MMD content.";
      }

      const parts = [this.prompts.role, "", "TASK:", this.prompts.task];

      // Phase 7.5B: Principles section (general heuristics)
      if (this.prompts.principles?.length > 0) {
        parts.push(
          "",
          "PRINCIPLES:",
          ...this.prompts.principles.map((p) => `- ${p}`),
        );
      }

      // Phase 7.5B: Domain context section (document type awareness)
      if (this.prompts.domainContext) {
        parts.push(
          "",
          "DOCUMENT CONTEXT:",
          `Document types: ${this.prompts.domainContext.documentTypes}`,
        );
        if (this.prompts.domainContext.commonFeatures?.length > 0) {
          parts.push(
            "Common features to be aware of:",
            ...this.prompts.domainContext.commonFeatures.map((f) => `- ${f}`),
          );
        }
      }

      // Phase 7.5F: Metadata usage instructions
      if (this.prompts.metadataUsage) {
        parts.push(
          "",
          "USING DOCUMENT METADATA:",
          ...this.prompts.metadataUsage.map((m) => `- ${m}`),
        );
      }

      parts.push(
        "",
        "GUIDELINES:",
        ...this.prompts.guidelines.map((g) => `- ${g}`),
        "",
        "COMMON OCR ERRORS TO CHECK:",
        ...this.prompts.commonErrors.map((e) => `- ${e}`),
        "",
        "OUTPUT FORMAT:",
        this.prompts.outputFormat,
      );

      return parts.join("\n");
    }

    /**
     * Build the user prompt for enhancement (Phase 7.5F: chain-of-thought)
     *
     * Assembles a structured prompt with four steps:
     * 1. Document understanding — asks LLM to identify document type/subject
     * 2. Structural inventory — from MMD Analyser (environments, headings, etc.)
     * 3. Semantic context — from Lines.json Mapper (regions, low-confidence, diagrams)
     * 4. Correction — editing instructions + MMD content
     *
     * @param {string} mmdContent - Current MMD content
     * @returns {string} Complete chain-of-thought user prompt
     */
    buildUserPrompt(mmdContent, attachedPages) {
      const parts = [];

      // Phase H.3: Add page range context for partial processing
      const pageRangeContext = this.getPageRangeContext();
      if (pageRangeContext) {
        parts.push(pageRangeContext);
      }

      // M-10bt-2: when the attached PDF holds only the processed pages, say
      // so after the shared provider's wording. `attachedPages` is the list
      // actually attached (null: the whole PDF); left out, the planned trim
      // is used, which is what the preview and the estimate show.
      const trimmedPages =
        attachedPages === undefined
          ? (this.getTrimPlan()?.pages ?? null)
          : attachedPages;
      if (trimmedPages && trimmedPages.length > 0) {
        parts.push(describeAttachedPages(trimmedPages));
      }

      // STEP 1 — Document understanding
      parts.push(
        `STEP 1 — DOCUMENT UNDERSTANDING (think about this before making corrections):`,
        `Based on the source PDF and the metadata below, identify:`,
        `- What type of document is this? (exam, solution sheet, textbook, reference table, etc.)`,
        `- What subject area and level? (e.g. undergraduate number theory, A-level physics)`,
        `- What types of mathematics are involved? (logic, algebra, calculus, statistics, etc.)`,
        `- Are there handwritten sections? What is their quality?`,
        ``,
        `This context should inform your corrections — for example:`,
        `- In a logic proof, ∪ is likely ∨ (disjunction), not set union`,
        `- In a thermofluids document, η is likely efficiency, not the letter 'n'`,
        `- In a solution sheet, [3] in margins means "3 marks", not a citation`,
      );

      // STEP 2 — Structural inventory from MMD Analyser
      let structuralText = "";
      try {
        const analyser = window.getMathPixMMDAnalyser?.();
        if (analyser) {
          const structuralAnalysis = analyser.analyse(mmdContent);
          this.lastStructuralAnalysis = structuralAnalysis;
          structuralText = analyser.formatForPrompt(structuralAnalysis) || "";
        }
      } catch (err) {
        logWarn(
          "MMD Analyser failed, continuing without structural data:",
          err.message,
        );
      }

      if (structuralText) {
        parts.push(
          ``,
          `STEP 2 — STRUCTURAL INVENTORY (preserve all of these exactly):`,
          structuralText,
        );
      } else {
        this.lastStructuralAnalysis = null;
      }

      // STEP 3 — Semantic context from Lines.json Mapper
      let semanticText = "";
      try {
        const mapper = window.getMathPixSemanticMapper?.();
        if (mapper) {
          const linesData = this.getLinesData();
          const semanticAnalysis = mapper.analyse(linesData);
          this.lastSemanticAnalysis = semanticAnalysis;
          semanticText = mapper.formatForPrompt(semanticAnalysis) || "";
        }
      } catch (err) {
        logWarn(
          "Semantic Mapper failed, continuing without semantic data:",
          err.message,
        );
      }

      if (semanticText) {
        parts.push(
          ``,
          `STEP 3 — SEMANTIC CONTEXT (from OCR engine):`,
          semanticText,
        );
      } else {
        this.lastSemanticAnalysis = null;
      }

      // STEP 4 — Correction instructions + MMD content
      parts.push(
        ``,
        `STEP 4 — CORRECTION:`,
        `Now correct OCR errors in the MMD content below. Follow all guidelines in the system prompt.`,
        `Remember: you are EDITING, not REWRITING. Change only what is wrong.`,
        ``,
        `CURRENT MMD CONTENT:`,
        `\`\`\`mmd`,
        mmdContent,
        `\`\`\``,
        ``,
        `Return ONLY the corrected MMD content, with no additional explanation or markdown formatting around it.`,
      );

      return parts.join("\n");
    }

    /**
     * Get page range context for partial PDF processing
     * Phase H.3: Informs AI when only certain pages were OCR'd
     * Delegates to active data provider (Phase 8A)
     *
     * @returns {string} Context string or empty if full document
     */
    getPageRangeContext() {
      const provider = this.ensureDataProvider();
      if (provider) {
        return provider.getPageRangeContext();
      }
      return "";
    }

    // ==========================================================================
    // DYNAMIC MAX TOKENS (Phase 7.4.1)
    // ==========================================================================

    /**
     * Look up the maximum output tokens for a given model
     *
     * Checks three sources in order:
     * 1. Recommended models from prompts.json (this.models)
     * 2. The shared resolver, window.ModelOutputBudget (H-21): the smaller of
     *    32,768 and the model's own published output limit, from generated data
     *    first and the registry's declared limit second
     * 3. Falls back to AI_ENHANCER_CONFIG.MAX_OUTPUT_TOKENS (32,768 since
     *    parcel AW-18, 7 September 2026 — see the constant's own note)
     *
     * @param {string} modelId - The model ID to look up
     * @returns {number} Maximum output tokens for the model
     */
    getModelMaxOutput(modelId) {
      // 1. Check prompts.json models
      const promptsModel = Object.values(this.models || {}).find(
        (m) => m.id === modelId,
      );
      if (promptsModel?.maxTokens) {
        logDebug("Model max output from prompts.json:", {
          modelId,
          maxTokens: promptsModel.maxTokens,
        });
        return promptsModel.maxTokens;
      }

      // 2. The shared resolver (parcel H-21, 3 October 2026): the smaller of this
      //    tool's ceiling and the model's own published output limit. It replaces
      //    three registry field names that no entry carries (H-18: 0 of 536), so
      //    the old step could never answer. A model with no known ceiling gets
      //    exactly the fallback, which is what step 3 returns, so only models
      //    whose own ceiling is below the tool's now move.
      if (
        window.ModelOutputBudget &&
        typeof window.ModelOutputBudget.for === "function"
      ) {
        return window.ModelOutputBudget.for(modelId, {
          toolCeiling: AI_ENHANCER_CONFIG.MAX_OUTPUT_TOKENS,
          fallback: AI_ENHANCER_CONFIG.MAX_OUTPUT_TOKENS,
        });
      }

      // 3. Safe default (also the answer when the resolver is absent)
      logDebug("Using default MAX_OUTPUT_TOKENS for model:", {
        modelId,
        fallback: AI_ENHANCER_CONFIG.MAX_OUTPUT_TOKENS,
      });
      return AI_ENHANCER_CONFIG.MAX_OUTPUT_TOKENS;
    }

    /**
     * Initialise OpenRouter Embed instance for this request
     *
     * @returns {Promise<Object>} Configured embed instance
     */
    async initialiseEmbed() {
      logDebug("Initialising OpenRouter Embed...");

      // Check dependencies
      if (typeof OpenRouterEmbed === "undefined") {
        throw new Error("OpenRouterEmbed not available");
      }

      if (typeof EmbedFileUtils === "undefined") {
        throw new Error("EmbedFileUtils not available");
      }

      // Create a container for the embed (we don't display output, but it's required)
      let container = document.getElementById("ai-enhance-embed-container");
      if (!container) {
        container = document.createElement("div");
        container.id = "ai-enhance-embed-container";
        container.style.display = "none";
        container.setAttribute("aria-hidden", "true");
        document.body.appendChild(container);
      }

      // Phase 7.4.1: Calculate dynamic max_tokens based on MMD input size
      const mmdTokens = Math.ceil(
        this.originalMMD.length / AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
      );
      const modelMaxOutput = this.getModelMaxOutput(this.selectedModel);
      const scaledTokens = Math.ceil(mmdTokens * 1.3);
      const dynamicMaxTokens = Math.min(
        Math.max(scaledTokens, AI_ENHANCER_CONFIG.MAX_OUTPUT_TOKENS),
        modelMaxOutput,
      );

      // Store for diagnostic access
      this.calculatedMaxTokens = dynamicMaxTokens;

      logInfo("Phase 7.4.1: Dynamic max_tokens calculated", {
        mmdChars: this.originalMMD.length,
        mmdTokens,
        scaledTokens,
        floor: AI_ENHANCER_CONFIG.MAX_OUTPUT_TOKENS,
        modelCap: modelMaxOutput,
        result: dynamicMaxTokens,
      });

      // Build reasoning configuration based on model and user preference
      const reasoningConfig = this.buildReasoningConfig();

      // ---- PDF send boundary (S2F-D8, parcel P4-M2b) -------------------------
      // EARLY CHECK FOR THE PERSON; BOUNDARY GUARD FOR THE MACHINE. EA-5 added a
      // pre-flight in startEnhancement that asks these same two questions before
      // the processing state opens, so a refusal a person could have been told
      // about immediately no longer costs them a state transition. THIS GUARD DID
      // NOT MOVE AND MUST NOT. The pre-flight covers ONE entry point and the id
      // it can see there; this covers the send itself, whatever path reached it —
      // a direct caller, a future entry point, a model changed between the
      // gesture and the request. A picker filters a list, a pre-flight improves a
      // journey, and only a boundary guard is a guarantee.
      //
      // The one final id, captured once so the id the guard checks and the id
      // the constructor sends are provably the same value.
      const resolvedModelId = this.selectedModel;

      // ---- RF-1: no id to send with, asked BEFORE either capability question -
      // THE HOIST PRINCIPLE, APPLIED TO A THIRD SENTENCE. The pre-flight must
      // speak the SAME sentence this boundary would, or the hoist changes what a
      // person hears rather than only when they hear it — the reasoning the PDF
      // and provider guards already carry. This guard shares the pre-flight's
      // fault and therefore shares its repair: with `resolvedModelId` null the
      // facade's `isModelPdfCapable` refuses on the shared module's non-string
      // guard and this code threw NON_PDF_REFUSAL, so a caller that reached the
      // send by some path the pre-flight does not cover got the misdirecting
      // sentence anyway.
      //
      // A GUARD APPLIED AT ONE OF TWO SITES IS SILENTLY ABSENT AT THE OTHER, and
      // nothing that asks only about the pre-flight can see it. Row 43.5 drives
      // the REAL initialiseEmbed with the pre-flight bypassed, which is the only
      // way this branch is observable.
      //
      // Throws, where the pre-flight returns a sentence, because that is this
      // layer's existing contract: startEnhancement's catch reaches showError
      // and its notifyError. No new spoken line and no new channel.
      // ---- WL-1: the SAME question at the SAME position, at this layer ------
      // A GUARD APPLIED AT ONE OF TWO SITES IS SILENTLY ABSENT AT THE OTHER —
      // the sentence RF-1 wrote three lines above, and it reaches this parcel
      // unchanged. The pre-flight covers one entry point; this covers the send
      // itself, whatever path reached it. Throws rather than returning a
      // sentence, because that is this layer's existing contract: the catch in
      // startEnhancement reaches showError and its notifyError. No new spoken
      // line and no new channel.
      if (MathPixAIEnhancer._modelRegistryIsAbsent()) {
        logWarn(
          "initialiseEmbed: refusing because the shared model registry module is absent from the page, so no measured choice can be read for any provider",
          { model: resolvedModelId },
        );
        throw new Error(MathPixAIEnhancer.ABSENT_MODEL_REFUSAL);
      }

      if (MathPixAIEnhancer.isAbsentModelId(resolvedModelId)) {
        logWarn(
          "initialiseEmbed: refusing because no model id is resolved for the active provider",
          { model: resolvedModelId },
        );
        throw new Error(MathPixAIEnhancer.ABSENT_MODEL_REFUSAL);
      }

      // The predicate lives in MathPixContextAI and is reached at CALL time, not
      // captured at module scope: mathpix-context-ai.js loads AFTER this file in
      // tools.html, so a module-scope capture would be undefined here. There is
      // deliberately NO second copy of the predicate — the extraction of both it
      // and the vision list into one shared capability module is the recorded
      // follow-up for this seam.
      const capability = window.MathPixContextAI;
      if (typeof capability?.isModelPdfCapable !== "function") {
        // FAIL OPEN, and this is deliberately the OPPOSITE of the predicate's
        // own no-authority branch. Inside isModelPdfCapable, an absent selector
        // means the capability authority was consulted and was not there, so
        // false is the honest answer. Here, an absent facade means a production
        // script did not load — that is a page-configuration fault and NOT a
        // capability finding. Refusing on it would reject every OpenRouter model
        // (204 measured eligible on this page) and take enhancement down
        // completely, which is the outage the FF.1 measurement warns about.
        logWarn(
          "PDF send boundary skipped: MathPixContextAI.isModelPdfCapable unavailable. Proceeding without a capability check.",
          { model: resolvedModelId },
        );
      } else if (!capability.isModelPdfCapable(resolvedModelId)) {
        logWarn("initialiseEmbed: refusing a model that cannot read PDF files", {
          model: resolvedModelId,
        });
        // Throw the facade's own constant, never a retyped copy. startEnhancement
        // catches this and calls showError, whose existing notifyError speaks the
        // outcome line from the modal status text. So NO new announcement is
        // added, the at-most-two polite line pin is satisfied by redirect, and
        // no listen is owed beyond the outcome line that already existed.
        throw new Error(capability.NON_PDF_REFUSAL);
      }

      // ---- Provider membership send boundary (EA-2b) -------------------------
      // Asks a DIFFERENT question from the PDF guard above: not "can this model
      // read a PDF" but "is this model served by the provider the user has
      // selected". Before this parcel the enhancer never consulted the switch in
      // either direction, so with Foundry active all three recommended radios
      // sent to OpenRouter and SUCCEEDED silently. Nothing errored and nothing
      // announced — the defect was silence, not breakage.
      //
      // Same resolvedModelId as the PDF guard and the constructor, so all three
      // provably assess the same value. Same fail-open-on-absent-facade shape,
      // and the same throw into startEnhancement's existing catch, which reaches
      // showError and its notifyError. No new spoken line is added.
      //
      // EARLY CHECK FOR THE PERSON; BOUNDARY GUARD FOR THE MACHINE (EA-5). The
      // pre-flight in startEnhancement asks this same question first, in the same
      // order, on the same id, so on the normal journey this branch is now
      // unreached rather than gone. It is the safety net, not the user
      // experience, and an unreached guard is doing its job.
      if (typeof capability?.isModelProviderAvailable !== "function") {
        logWarn(
          "Provider send boundary skipped: MathPixContextAI.isModelProviderAvailable unavailable. Proceeding without a membership check.",
          { model: resolvedModelId },
        );
      } else if (!capability.isModelProviderAvailable(resolvedModelId)) {
        logWarn("initialiseEmbed: refusing a model the active provider does not serve", {
          model: resolvedModelId,
        });
        throw new Error(capability.PROVIDER_REFUSAL);
      }

      // Create embed instance
      this.embed = new OpenRouterEmbed({
        containerId: "ai-enhance-embed-container",
        model: resolvedModelId,
        systemPrompt: this.buildSystemPrompt(),
        temperature: 0.3, // Lower temperature for more consistent corrections
        max_tokens: dynamicMaxTokens, // Phase 7.4.1: dynamically scaled
        top_p: 0.9,
        reasoning: reasoningConfig,
        showNotifications: false, // We handle notifications ourselves
        // Parcel 38: the embed's own retry layer — same model, up to
        // EMBED_RETRY_MAX_ATTEMPTS resends with exponential backoff, pre-stream
        // failures only. The core's built-in retry announcement only logs and
        // its toast is gated on showNotifications (false above), so the toast
        // below is the ONLY voice a retry has. A toast announces itself
        // through the shared announcer, so nothing is announced beside it.
        retry: {
          enabled: true,
          maxRetries: AI_ENHANCER_CONFIG.EMBED_RETRY_MAX_ATTEMPTS,
          onRetry: (attempt) => {
            if (typeof window.notifyWarning === "function") {
              window.notifyWarning(
                `Retrying, attempt ${attempt} of ${AI_ENHANCER_CONFIG.EMBED_RETRY_MAX_ATTEMPTS}.`,
              );
            }
          },
        },
        enableLogging: true,
      });

      logInfo("OpenRouter Embed initialised", {
        model: this.selectedModel,
        maxTokens: dynamicMaxTokens,
        reasoning: reasoningConfig,
      });

      return this.embed;
    }

    /**
     * Attach PDF file to embed instance
     *
     * @param {Blob} pdfBlob - PDF blob to attach
     * @returns {Promise<void>}
     */
    async attachPDF(pdfBlob) {
      logDebug("Attaching PDF to embed...");

      if (!this.embed) {
        throw new Error("Embed not initialised");
      }

      if (!this.embed.fileUtils) {
        throw new Error("File utilities not available");
      }

      // M-10bt-2: send only the pages MathPix processed. Any failure keeps
      // the whole PDF, byte for byte; the pages actually attached are kept
      // so the prompt describes the file that is sent.
      this._lastAttachedPages = null;
      const plan = this.getTrimPlan();
      if (plan) {
        const trimmed = await this.trimPdfToPages(pdfBlob, plan);
        if (trimmed) {
          logInfo("PDF trimmed to the processed pages", {
            pages: plan.pages,
            fromBytes: pdfBlob.size,
            toBytes: trimmed.size,
          });
          pdfBlob = trimmed;
          this._lastAttachedPages = plan.pages;
        }
      }

      // M-10bt-3: the limit applies to the PDF that will be sent. A failed
      // trim leaves the whole PDF, so an oversize source is still refused.
      if (pdfBlob.size > AI_ENHANCER_CONFIG.MAX_PDF_SIZE_FOR_ENHANCEMENT) {
        this._lastAttachedPages = null;
        throw this.buildPdfTooLargeError(pdfBlob.size);
      }

      // Create File object from blob
      const filename = this.getSourceFilename();
      const file = new File([pdfBlob], filename, { type: "application/pdf" });

      // Read file to base64 with timing
      const b64Start = performance.now();
      const base64Data = await this.readFileAsBase64(pdfBlob);
      const b64Duration = Math.round(performance.now() - b64Start);

      this.logTiming("BASE64_CONVERSION", {
        pdfSizeBytes: pdfBlob.size,
        pdfSizeMB: (pdfBlob.size / (1024 * 1024)).toFixed(2),
        base64Length: base64Data.length,
        base64SizeMB: (base64Data.length / (1024 * 1024)).toFixed(2),
        conversionTimeMs: b64Duration,
        expansionRatio: (base64Data.length / pdfBlob.size).toFixed(2),
      });

      // Store on embed instance
      this.embed.currentFile = file;
      this.embed.currentFileBase64 = base64Data;

      // Get file analysis
      try {
        this.embed.currentFileAnalysis =
          await this.embed.fileUtils.analyzeFile(file);
      } catch (error) {
        logWarn("File analysis failed, using defaults:", error);
        this.embed.currentFileAnalysis = {
          pages: 1,
          engine: "native",
          cost: 0,
        };
      }

      // Override engine with user-selected value (Phase 7.4)
      // Falls back to config default if no user selection
      // The fileUtils analysis picks "pdf-text" for large PDFs, which
      // fails on scanned/mathematical documents. Use selected engine instead.
      const configuredEngine =
        this.selectedEngine || AI_ENHANCER_CONFIG.PDF_ENGINE;
      if (configuredEngine && this.embed.currentFileAnalysis) {
        const originalEngine = this.embed.currentFileAnalysis.engine;
        this.embed.currentFileAnalysis.engine = configuredEngine;
        logInfo("PDF engine set", {
          selected: configuredEngine,
          originalFromAnalysis: originalEngine,
        });
      }

      this.logTiming("PDF_ATTACHED", {
        filename,
        size: file.size,
        engine: this.selectedEngine,
        analysisEngine: this.embed.currentFileAnalysis?.engine,
      });

      logInfo("PDF attached", {
        filename,
        size: file.size,
        engine: this.selectedEngine,
        analysis: this.embed.currentFileAnalysis,
      });
    }

    /**
     * Read blob as base64 string
     *
     * @param {Blob} blob - Blob to read
     * @returns {Promise<string>} Base64 data (without data URL prefix)
     */
    readFileAsBase64(blob) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = () => {
          // Extract base64 data from data URL
          const dataUrl = reader.result;
          const base64 = dataUrl.split(",")[1];
          resolve(base64);
        };

        reader.onerror = () => {
          reject(new Error("Failed to read file"));
        };

        reader.readAsDataURL(blob);
      });
    }

    /**
     * Send API request with timeout protection
     * Prevents indefinite hangs for large PDFs
     *
     * @param {string} userPrompt - The prompt to send
     * @param {number} timeoutMs - Timeout in milliseconds
     * @returns {Promise<Object>} API response
     * @throws {Error} If request times out or fails
     */
    async sendRequestWithTimeout(userPrompt, timeoutMs) {
      logDebug("Sending request with timeout protection", {
        timeoutMs,
        timeoutMinutes: (timeoutMs / 60000).toFixed(1),
      });

      // Use AbortSignal.timeout() instead of setTimeout.
      // Chrome throttles setTimeout in background tabs to ≤1/min,
      // so a setTimeout-based timeout can fire 25+ seconds late
      // (or never, if the tab stays backgrounded).
      // AbortSignal.timeout() fires at the browser level, unaffected
      // by tab throttling — it fires on time even in background tabs.
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const sendStartedAt = Date.now();
      let settled = false;

      return new Promise((resolve, reject) => {
        // Timeout handler — fires reliably even in background tabs
        timeoutSignal.addEventListener("abort", () => {
          if (settled) return;
          settled = true;

          logError("API call timeout reached", {
            timeoutMs,
            embedProcessing: this.embed?.processing,
            embedStreaming: this.embed?.isStreaming,
          });

          // CRITICAL: Reject FIRST to guarantee the promise settles
          reject(
            new Error(
              `AI enhancement timed out after ${Math.round(timeoutMs / 1000)} seconds. ` +
                `The PDF may be too large or complex for the selected model. ` +
                `Try a smaller document, fewer pages, or a faster model (e.g. Haiku).`,
            ),
          );

          // THEN attempt cleanup — wrapped in try/catch so it cannot
          // interfere with the rejection above
          try {
            if (this.embed && typeof this.embed.cancelRequest === "function") {
              this.embed.cancelRequest("Enhancement timed out");
              logDebug("Embed request cancelled after timeout");
            }
          } catch (cancelError) {
            logWarn(
              "Failed to cancel embed request after timeout:",
              cancelError,
            );
          }

          // Also abort via our own controller
          try {
            if (this.abortController && !this.abortController.signal.aborted) {
              this.abortController.abort();
              logDebug("Abort controller triggered after timeout");
            }
          } catch (abortError) {
            logWarn("Failed to abort after timeout:", abortError);
          }
        });

        // Clear timeout signal listener if abort controller fires first
        // (user cancellation via the Cancel button)
        if (this.abortController) {
          this.abortController.signal.addEventListener("abort", () => {
            if (settled) return;
            settled = true;
            logDebug("Request cancelled by user (abort controller)");
            reject(new Error("Cancelled"));
          });
        }

        // Start the actual request
        this.embed
          .sendRequest(userPrompt)
          .then((response) => {
            if (settled) return;
            settled = true;
            resolve(response);
          })
          .catch((error) => {
            if (settled) return;
            settled = true;
            logError("API request failed", {
              error: error.message,
              isTimeout: false,
              embedProcessing: this.embed?.processing,
              embedStreaming: this.embed?.isStreaming,
              embedLastError: this.embed?.lastError?.message,
              base64Length: this.embed?.currentFileBase64?.length,
            });
            // M-5y: a bare fetch failure becomes one plain line for both the
            // tab and the modal (showError reads error.message for each).
            // Through the STATIC so an inversion moves product and rows together.
            const plainLine = MathPixAIEnhancer.describeFetchFailure(
              error,
              Date.now() - sendStartedAt,
            );
            reject(plainLine ? new Error(plainLine) : error);
          });
      });
    }

    // ==========================================================================
    // ENHANCEMENT WORKFLOW
    // ==========================================================================

    /**
     * Start the enhancement process
     *
     * @returns {Promise<void>}
     */
    async startEnhancement() {
      logInfo("Starting AI enhancement...");

      if (this.isProcessing) {
        logWarn("Enhancement already in progress");
        return;
      }

      // ---- EA-5: the pre-decidable refusals, hoisted -------------------------
      // EARLY CHECK FOR THE PERSON; BOUNDARY GUARD FOR THE MACHINE. This asks
      // the same two questions initialiseEmbed asks, on the same id, and it does
      // NOT replace them — see the matching note at both guards there. What it
      // changes is only WHERE the answer is delivered when the answer is already
      // knowable.
      //
      // WHY, measured at the EA-L3 listen on 26 August 2026. A refusal decidable
      // before any request is built still cost a full state transition: the
      // processing state opened, focus landed on its Cancel button for 41ms, the
      // element was destroyed before NVDA could resolve its name, and the person
      // heard a bare "button". The FIX-5 focus contract was working correctly on
      // that path; the fault was that the path existed at all.
      //
      // So these run FIRST, before any state mutation — before isProcessing,
      // before the abort controller, before the timing log, and before the try
      // block opens at all. That last point is why this speaks directly rather
      // than throwing: there is no enclosing catch here yet, and reaching the
      // existing one would mean entering the error state, which is the rebuild
      // this hoist exists to avoid.
      //
      // NOTHING IS MUTATED ON THE REFUSED PATH. No _beginModalStateTransition,
      // so the supersede token is unchanged and no deferred line is scheduled or
      // invalidated; no setContent, so focus stays exactly where the person left
      // it; no footer rebuild, so the control under their hands survives. The
      // modal remains in the configuration state with the picker still open,
      // which is where the fix for the refusal actually is.
      const refusal = this._preflightRefusal();
      if (refusal && this._quietRun) {
        // S6-3b: a modal-free run (runCorrection) hands the sentence back.
        this._quietRun.refused = true;
        this._quietRun.preflight = true;
        this._quietRun.line = refusal;
        return;
      }
      if (refusal) {
        // The modal is open, so the shared notification path reroutes this into
        // the dialogue's own div.universal-modal-status-text — the same host the
        // error state's line reaches, and the same one it would reach from here.
        // Spoken SYNCHRONOUSLY and not through _announceAfterRebuild: that
        // deferral exists to let focus land after a rebuild, and there is no
        // rebuild on this path to settle behind.
        if (typeof window.notifyError === "function") {
          window.notifyError(MathPixAIEnhancer.composeFailureLine(refusal));
        } else {
          logWarn("notifyError unavailable; the pre-flight refusal was not spoken");
        }
        return;
      }

      // LT-11: whose document this run corrects, read once here and used again at Apply.
      this._keepOutOfSession = this.correctsOutsideSession();

      this.isProcessing = true;
      this.abortController = new AbortController();
      // RP-3d: a Cancel pressed before the controller existed still stops the run
      if (this._cancelRequested) this.abortController.abort();
      this.updateButtonState();

      // Phase 7.3: Reset timing log for research data collection
      this.timingLog = [];
      // Phase 7.4.1: Include dynamic max_tokens calculation preview in START
      const estimatedTokens = Math.ceil(
        this.originalMMD.length / AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
      );
      const scaledPreview = Math.ceil(estimatedTokens * 1.3);
      const modelCapPreview = this.getModelMaxOutput(this.selectedModel);
      const maxTokensPreview = Math.min(
        Math.max(scaledPreview, AI_ENHANCER_CONFIG.MAX_OUTPUT_TOKENS),
        modelCapPreview,
      );

      this.logTiming("START", {
        mmdLines: this.originalMMD.split("\n").length,
        mmdChars: this.originalMMD.length,
        estimatedTokens,
        model: this.selectedModel,
        calculatedMaxTokens: maxTokensPreview,
        reasoning: this.buildReasoningConfig(),
      });

      // Phase 7.2: Initialise statistics tracking
      this.stats = {
        startTime: performance.now(),
        endTime: null,
        processingTime: null,
        inputTokens: 0,
        outputTokens: 0,
        actualCost: 0,
        model: this.selectedModel,
        linesChanged: 0,
        totalLines: 0,
      };
      this.diffStats = null;

      try {
        // Show processing state
        this.showProcessingState();

        // Yield to event loop — let the browser paint the processing UI
        await new Promise((r) => setTimeout(r, 0));

        // Phase 7.3J: Start elapsed timer after UI has painted
        this.startElapsedTimer();

        // Stage 1: Prepare
        this.updateProgress("PREPARING");
        await this.initialiseEmbed();

        // Yield — let progress update render
        await new Promise((r) => setTimeout(r, 0));

        // Check for cancellation
        if (this.abortController.signal.aborted) {
          throw new Error("Cancelled");
        }

        // Stage 2: Attach PDF
        this.updateProgress("ATTACHING");

        // Yield — let "Attaching..." text render before potentially slow work
        await new Promise((r) => setTimeout(r, 0));

        const pdfBlob = this.getSourcePDF();
        if (!pdfBlob) {
          throw new Error("Source PDF not available");
        }

        // Pre-flight: Check PDF size before expensive base64 conversion
        // M-10bt-3: with a trim plan the limit is judged on the trimmed PDF
        // inside attachPDF; with none, on the whole source, as before.
        const maxSize = AI_ENHANCER_CONFIG.MAX_PDF_SIZE_FOR_ENHANCEMENT;
        this.checkPdfSizeBeforeAttach(pdfBlob);

        this.logTiming("SIZE_CHECK_PASSED", {
          pdfSize: pdfBlob.size,
          pdfSizeMB: (pdfBlob.size / (1024 * 1024)).toFixed(2),
          maxSizeMB: (maxSize / (1024 * 1024)).toFixed(0),
        });

        await this.attachPDF(pdfBlob);
        // Note: PDF_ATTACHED timing is logged inside attachPDF() (Phase 7.4)

        // Yield — let browser breathe after base64 conversion
        await new Promise((r) => setTimeout(r, 0));

        // Check for cancellation
        if (this.abortController.signal.aborted) {
          throw new Error("Cancelled");
        }

        // Stage 3: Analyse
        this.updateProgress("ANALYSING");

        // Yield — let "Analysing..." text render
        await new Promise((r) => setTimeout(r, 0));

        // Stage 4: Send request
        this.updateProgress("ENHANCING");

        // Yield — CRITICAL: let "Enhancing..." render before the API call
        await new Promise((r) => setTimeout(r, 0));

        // LT-2b: with the switch on, the prompt carries part markers on a
        // copy of the text; this.originalMMD is never marked. Switch off: the
        // same buildUserPrompt call as before.
        const userPrompt = this.buildRequestPrompt(
          this.originalMMD,
          this._lastAttachedPages ?? null,
        );

        // Phase 7.3: Log before API call with full diagnostic dump
        // This auto-logs BEFORE the potentially blocking call so data is
        // already in the console if the browser becomes unresponsive
        // Phase 7.5F: Calculate metadata token overhead for diagnostics
        const structuralTokens = this.lastStructuralAnalysis
          ? Math.ceil(
              (window
                .getMathPixMMDAnalyser?.()
                ?.formatForPrompt(this.lastStructuralAnalysis)?.length || 0) /
                AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
            )
          : 0;
        const semanticTokens = this.lastSemanticAnalysis
          ? Math.ceil(
              (window
                .getMathPixSemanticMapper?.()
                ?.formatForPrompt(this.lastSemanticAnalysis)?.length || 0) /
                AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
            )
          : 0;

        this.logTiming("API_CALL_START", {
          base64Length: this.embed.currentFileBase64?.length || 0,
          base64SizeMB: this.embed.currentFileBase64
            ? (this.embed.currentFileBase64.length / (1024 * 1024)).toFixed(2)
            : "0",
          userPromptLength: userPrompt.length,
          estimatedPayloadMB: (
            ((this.embed.currentFileBase64?.length || 0) +
              userPrompt.length +
              (this.systemPrompt?.length || 0)) /
            (1024 * 1024)
          ).toFixed(2),
          engine: this.selectedEngine,
          timeoutMs: AI_ENHANCER_CONFIG.API_TIMEOUT_MS,
          calculatedMaxTokens: this.calculatedMaxTokens || "unknown",
          metadataTokenOverhead: structuralTokens + semanticTokens,
          structuralTokens,
          semanticTokens,
        });

        // Pre-flight diagnostic dump — visible in console before any freeze
        console.log(
          "[AI-DIAGNOSTIC] Pre-API-call state:",
          JSON.stringify(
            {
              model: this.selectedModel,
              pdfSizeMB: (pdfBlob.size / (1024 * 1024)).toFixed(2),
              base64SizeMB: this.embed.currentFileBase64
                ? (this.embed.currentFileBase64.length / (1024 * 1024)).toFixed(
                    2,
                  )
                : "0",
              mmdLines: this.originalMMD.split("\n").length,
              mmdChars: this.originalMMD.length,
              userPromptChars: userPrompt.length,
              engine: this.selectedEngine,
              timeoutSeconds: Math.round(
                AI_ENHANCER_CONFIG.API_TIMEOUT_MS / 1000,
              ),
              timestamp: new Date().toISOString(),
            },
            null,
            2,
          ),
        );

        // Send request with timeout protection
        const timeoutMs = AI_ENHANCER_CONFIG.API_TIMEOUT_MS;
        const response = await this.sendRequestWithTimeout(
          userPrompt,
          timeoutMs,
        );

        // Phase 7.3: Log after API response
        this.logTiming("API_CALL_END", {
          responseLength:
            typeof response === "string"
              ? response.length
              : response?.text?.length || 0,
        });

        // Check for cancellation
        if (this.abortController.signal.aborted) {
          throw new Error("Cancelled");
        }

        // Yield — let browser recover after long API call
        await new Promise((r) => setTimeout(r, 0));

        // Stage 5: Validate
        this.updateProgress("VALIDATING");

        // Process response. AW-16: into a LOCAL, not straight onto the
        // instance — the completeness check below runs before the reply
        // becomes state, so a refused reply leaves this.enhancedMMD at the ""
        // openModal reset it to, and applyEnhancement has nothing to apply.
        let replyMMD = this.processResponse(response);

        if (!replyMMD || replyMMD.trim().length === 0) {
          throw new Error("Empty response from AI");
        }

        // LT-2b: read the line ties on the reply and strip every part marker
        // BEFORE any check, so the length check, the guards, the note clean-up
        // and every later step see exactly the text they see without line ties.
        // Without a marked request this returns the reply untouched.
        replyMMD = this.takeLineTiesFromReply(replyMMD);

        // AW-23: refuse a reply the provider SAID it cut off. This is the
        // direct evidence; it runs first. AW-15 measured four such replies
        // applied without warning, one turning a 5,457-character document into
        // 1,089 characters in the session, and the wire marked every one of
        // them `finish_reason: "length"` — the OpenRouter client simply
        // discarded it before this parcel carried it through.
        //
        // Ordered AFTER the empty check on purpose, like the ratio net below:
        // an empty reply keeps its own "Empty response from AI" message, which
        // existing rows pin.
        //
        // Reached through the STATIC so an inversion moves product and rows
        // together.
        const providerCut = MathPixAIEnhancer.isProviderCutReply(response);
        if (providerCut.cut) {
          logError("Refusing a reply the provider cut off", providerCut);
          this.showError(
            INCOMPLETE_REPLY_LINE,
            `The provider stopped the reply early and reported ` +
              `finish_reason "${providerCut.finishReason}"` +
              (providerCut.nativeFinishReason
                ? ` (its own wording: "${providerCut.nativeFinishReason}")`
                : "") +
              `.\nThat means the reply ran out of output budget before it ` +
              `finished, so applying it would lose whatever came after.\n` +
              `The document was not changed.`,
          );
          return;
        }

        // AW-16: the second net, for the providers and paths that carry no stop
        // reason — the reply is refused on its LENGTH instead. Runs when
        // finishReason is null or absent. Kept because it is the only cover
        // there, and stated as a proxy: AW-21 measured it failing at both ends
        // on a real corpus.
        //
        // Reached through the STATIC so an inversion moves product and rows
        // together.
        const completeness = MathPixAIEnhancer.isIncompleteReply(
          this.originalMMD,
          replyMMD,
        );
        // EN-2: remembered for applyEnhancement, which composes the clause
        // into the applied line. Assigned BEFORE the refusal branch so a
        // refused run never leaves a stale true behind.
        this._shorterReplyWarn = completeness.warn === true;
        if (completeness.incomplete) {
          logError("Refusing an incomplete AI reply", completeness);
          const percent = (value) => Math.round(value * 100);
          this.showError(
            INCOMPLETE_REPLY_LINE,
            `The reply was ${percent(completeness.ratio)}% of the original's length, ` +
              `below the ${percent(completeness.threshold)}% floor.\n` +
              `Reply: ${completeness.replyChars} characters, ${completeness.replyLines} non-empty lines.\n` +
              `Original: ${completeness.originalChars} characters, ${completeness.originalLines} non-empty lines.\n` +
              `The document was not changed.`,
          );
          return;
        }

        // CR-1: refuse a correction that loses a picture. S6-1a measured 6 of
        // 66 stored AW-21 outputs doing it (three haiku-4.5 cells dropping 5 to
        // 8 pictures, two gpt-5.6-sol cells cutting a URL after its last query
        // parameter, one rewriting markdown as \includegraphics), and the
        // length nets above cannot see it. Reached through the STATIC so an
        // inversion moves product and rows together.
        const pictures = MathPixAIEnhancer.findLostPictures(
          this.originalMMD,
          replyMMD,
        );
        if (pictures.lost) {
          logWarn("Refusing a correction that lost pictures", {
            lostCount: pictures.lostCount,
            totalCount: pictures.totalCount,
            missingUrls: pictures.missingUrls,
          });
          this.showError(
            pictures.line,
            `Missing from the reply (${pictures.lostCount} of ` +
              `${pictures.totalCount}):\n${pictures.missingUrls.join("\n")}\n` +
              `The document was not changed.`,
          );
          return;
        }

        // CR-2 (CR-D2): refuse a correction that drops an appendix marker the
        // input held. The picture guard above reads picture references only,
        // so a reply that deletes the img-desc and img-text comments passed it
        // (TR-1, entry 145). Static, for the same reason as the guard above.
        const descriptions = MathPixAIEnhancer.findLostDescriptions(
          this.originalMMD,
          replyMMD,
        );
        if (descriptions.lost) {
          logWarn("Refusing a correction that lost appendix markers", {
            lostCount: descriptions.lostCount,
            totalCount: descriptions.totalCount,
            missingIds: descriptions.missingIds,
          });
          this.showError(
            descriptions.line,
            `Missing from the reply (${descriptions.lostCount} of ` +
              `${descriptions.totalCount}): ${descriptions.missingIds.join(", ")}\n` +
              `The document was not changed.`,
          );
          return;
        }

        // M-10ao: page numbers are page furniture and the AI never writes
        // them. Drop any page marker the input did not carry (and collapse a
        // duplicate); a marker the input held and the reply lost becomes a
        // validation warning later, never a refusal. Reached through the
        // STATIC like the guards above. The cleaned reply is what carries on.
        const pageMarkers = MathPixAIEnhancer.findLostPageMarkers(
          this.originalMMD,
          replyMMD,
        );
        if (
          pageMarkers.removedUnknown.length > 0 ||
          pageMarkers.collapsedDuplicates.length > 0
        ) {
          logWarn("Removed page markers the AI wrote", {
            removedUnknown: pageMarkers.removedUnknown,
            collapsedDuplicates: pageMarkers.collapsedDuplicates,
          });
        }

        // M-5q: a correction never changes a picture description. Put back
        // the original body of any the reply changed and keep the rest. The
        // person is told once, inside the completion line (no new voice).
        this.descriptionKeysRestored = new Set();
        const restored = MathPixAIEnhancer.restoreDescriptionBodies(
          this.originalMMD,
          pageMarkers.mmd,
        );
        restored.restoredKeys.forEach((key) =>
          this.descriptionKeysRestored.add(key),
        );
        if (restored.restoredCount > 0) {
          logWarn("Restored picture descriptions the correction changed", {
            restoredKeys: restored.restoredKeys,
          });
        }
        this.enhancedMMD = restored.mmd;

        // Phase 7.5H1/2: Multi-pass verification
        if (this.multiPassEnabled && window.MathPixMultiPass) {
          // Check for cancellation before starting Pass 2
          if (!this.abortController.signal.aborted) {
            this.updateProgress("VERIFYING");

            // Yield — let "Verifying..." text render before API call
            await new Promise((r) => setTimeout(r, 0));

            const verifiedMMD = await window.MathPixMultiPass.orchestrate(this);
            if (verifiedMMD) {
              // CR-1b: the picture-loss check covers Pass 2 too. It is compared
              // with the Pass 1 text it would replace (Pass 1 has already been
              // checked against the original, so nothing lost there reaches
              // here). On a loss the whole enhancement is refused, as at Pass 1:
              // enhancedMMD is cleared so Apply cannot write the Pass 1 text
              // behind an error, and the document stays the original.
              const pass2Pictures = MathPixAIEnhancer.findLostPictures(
                replyMMD,
                verifiedMMD,
              );
              if (pass2Pictures.lost) {
                logWarn("Refusing a Pass 2 result that lost pictures", {
                  lostCount: pass2Pictures.lostCount,
                  totalCount: pass2Pictures.totalCount,
                  missingUrls: pass2Pictures.missingUrls,
                });
                this.enhancedMMD = "";
                this.showError(
                  pass2Pictures.line,
                  `Missing from the reply (${pass2Pictures.lostCount} of ` +
                    `${pass2Pictures.totalCount}):\n${pass2Pictures.missingUrls.join("\n")}\n` +
                    `The document was not changed.`,
                );
                return;
              }
              // CR-2: the marker check covers Pass 2 as well, against the
              // Pass 1 text it would replace, with the same whole-run refusal.
              const pass2Descriptions = MathPixAIEnhancer.findLostDescriptions(
                replyMMD,
                verifiedMMD,
              );
              if (pass2Descriptions.lost) {
                logWarn("Refusing a Pass 2 result that lost appendix markers", {
                  lostCount: pass2Descriptions.lostCount,
                  totalCount: pass2Descriptions.totalCount,
                  missingIds: pass2Descriptions.missingIds,
                });
                this.enhancedMMD = "";
                this.showError(
                  pass2Descriptions.line,
                  `Missing from the reply (${pass2Descriptions.lostCount} of ` +
                    `${pass2Descriptions.totalCount}): ${pass2Descriptions.missingIds.join(", ")}\n` +
                    `The document was not changed.`,
                );
                return;
              }
              // M-10ao: the page-marker guard on Pass 2, against the original
              // (the same known set as Pass 1), so Pass 2 cannot add one either.
              const pass2PageMarkers = MathPixAIEnhancer.findLostPageMarkers(
                this.originalMMD,
                verifiedMMD,
              );
              if (
                pass2PageMarkers.removedUnknown.length > 0 ||
                pass2PageMarkers.collapsedDuplicates.length > 0
              ) {
                logWarn("Removed page markers the AI wrote in Pass 2", {
                  removedUnknown: pass2PageMarkers.removedUnknown,
                  collapsedDuplicates: pass2PageMarkers.collapsedDuplicates,
                });
              }
              // M-5q: the same repair on Pass 2, against the original.
              const pass2Restored = MathPixAIEnhancer.restoreDescriptionBodies(
                this.originalMMD,
                pass2PageMarkers.mmd,
              );
              pass2Restored.restoredKeys.forEach((key) =>
                this.descriptionKeysRestored.add(key),
              );
              logInfo("Pass 2 verification applied — replacing Pass 1 output");
              this.enhancedMMD = pass2Restored.mmd;
            } else {
              logInfo("Pass 2 returned null — keeping Pass 1 output");
            }
          }
        }

        // Phase 7.5G′: Normalise blank lines in both original and enhanced
        // Collapses runs of 2+ consecutive blank lines to exactly 1
        // Applied to both sides for fair comparison in diff view
        const origLinesBefore = this.originalMMD.split("\n").length;
        const enhLinesBefore = this.enhancedMMD.split("\n").length;

        this.originalMMD = this.normaliseBlankLines(this.originalMMD);
        this.enhancedMMD = this.normaliseBlankLines(this.enhancedMMD);

        // Track normaliser effect in stats for timing log
        if (this.stats) {
          this.stats.normaliser = {
            originalBefore: origLinesBefore,
            originalAfter: this.originalMMD.split("\n").length,
            enhancedBefore: enhLinesBefore,
            enhancedAfter: this.enhancedMMD.split("\n").length,
          };
          this.stats.normaliser.originalRemoved =
            this.stats.normaliser.originalBefore -
            this.stats.normaliser.originalAfter;
          this.stats.normaliser.enhancedRemoved =
            this.stats.normaliser.enhancedBefore -
            this.stats.normaliser.enhancedAfter;
        }

        // Phase 7.5L: Extract %% AI: uncertainty annotations into structured
        // metadata and remove them from the MMD output (before validation)
        this.extractUncertaintyMetadata();

        // M-10cg: a long division's fraction stack becomes underlined rows,
        // after the notes are lifted (so none are in the text) and before
        // validation. Each division adds one entry to the notes panel.
        this.applyLongDivisionRewrite();

        // NC-3: units typed as maths letters are written as units, on the text
        // as the long-division rewrite left it. Adds no line.
        this.applyUnitMend();

        // AC-2: a column of sums typed as several columns becomes one. Adds no line.
        this.applySumsColumnMend();

        // NS-1: the notes of this correction are staged for the notes store,
        // beside uncertaintyMetadata (which is unchanged). They are recorded
        // only when the correction is applied (applyEnhancement), so a run
        // that is cancelled or closed leaves earlier notes as they were.
        this.stageNotesForStore();

        // Phase 7.5F: Run output validation checks
        this.validationWarnings = this.validateEnhancement(
          this.originalMMD,
          this.enhancedMMD,
        );

        // M-2b: read-only checks on the enhanced text alone (not the
        // original-versus-enhanced validation above)
        this.mmdCheckFindings = this.computeMMDCheckFindings(this.enhancedMMD);
        this.mmdConvertedNote = null;

        // NS-3: a second call lists possible slips in the maths as notes. It never
        // rethrows, so a failed check leaves everything above exactly as it was;
        // only a Cancel pressed while it ran takes the existing cancel path.
        await this.runSlipCheckStep();
        if (this.abortController && this.abortController.signal.aborted) {
          throw new Error("Cancelled");
        }

        // LT-2b: the text is final; map the ties onto it and stage them. They
        // are recorded only at Apply, like the notes.
        this.stageLineTies();

        // Phase 7.2: Capture end time and calculate processing duration
        if (this.stats) {
          this.stats.endTime = performance.now();
          this.stats.processingTime = (
            (this.stats.endTime - this.stats.startTime) /
            1000
          ).toFixed(1);
          logDebug("Processing time:", this.stats.processingTime + "s");
        }

        // Phase 7.2: Calculate diff early so timing log has accurate data
        // (Previously this ran inside showResults(), after the timing log was written,
        // causing linesChanged to always report 0 — see Phase 7.5A evaluation bug)
        this.calculateDiff();

        // Stage 6: Complete
        // Phase 7.3J: Skip updateProgress("COMPLETE") — showResults() immediately
        // replaces the modal content, so the "Enhancement complete!" stage text
        // is never visible. Announcing it via role="status" would only create
        // a redundant screen reader announcement before the results notification.

        // Phase 7.3: Log completion with full timing data
        this.logTiming("COMPLETE", {
          totalTimeMs:
            this.timingLog.length > 0
              ? Date.now() - this.timingLog[0].timestamp
              : 0,
          linesChanged: this.diffStats?.changedLines || 0,
          normaliser: this.stats?.normaliser || null,
        });
        console.log(
          "[AI-TIMING] Full log:",
          JSON.stringify(this.timingLog, null, 2),
        );
        // Phase 7.3J: Stop elapsed timer before switching to results view
        this.stopElapsedTimer();

        // Show results. S6-3b: a modal-free run has no results view; it only
        // needs the cost figure that view would have computed.
        if (this._quietRun) {
          this.calculateActualCost();
        } else {
          await this.showResults();
        }
      } catch (error) {
        if (error.message === "Cancelled") {
          logInfo("Enhancement cancelled by user");
          this.closeModal();
        } else {
          logError("Enhancement failed:", error);
          this.showError(error.message || "Enhancement failed");
        }
      } finally {
        this.isProcessing = false;
        this.updateButtonState();
        this.cleanup();
      }
    }

    /**
     * Show processing state in modal
     */
    showProcessingState() {
      // FIX-5d: open the new state FIRST, so any line still deferred for the
      // state being left is invalidated before this one schedules its own.
      this._beginModalStateTransition("processing");

      if (!this.currentModal) {
        logWarn("No modal to update");
        return;
      }

      const content = `
      <div class="ai-processing-display" data-state="processing">
        <div class="processing-spinner" aria-hidden="true"></div>
        <p class="processing-stage" id="ai-processing-stage" role="status">Preparing... please wait</p>
        <p class="processing-elapsed" id="ai-elapsed-display" aria-live="off"></p>
        <p class="processing-metrics" id="ai-processing-metrics"></p>
        <p class="processing-hint" id="ai-processing-hint"></p>
        <div class="processing-progress" role="progressbar" aria-valuenow="0" aria-valuemin="0" aria-valuemax="100" aria-label="Enhancement progress">
          <div class="progress-fill" id="ai-progress-fill" style="width: 0%"></div>
        </div>
      </div>
    `;

      // FIX-5b: capture before the rebuild, land after it. THIS is the
      // destruction point FIX-5a measured — the Start Enhancement button lives
      // in the footer, and updateFooterButtons("processing") replaces it. Cancel
      // is the only control the processing state has, so it is the landing by
      // elimination rather than by preference.
      const focusContext = this.currentModal.captureFocusContext();

      this.currentModal.setContent(content);
      this.updateFooterButtons("processing");

      this.currentModal.restoreFocusAfterRebuild(
        focusContext,
        this._footerButtonByLabel("Cancel"),
        { label: "enhancer processing" },
      );

      // Phase 7.3J: Populate document metrics
      const lines = this.originalMMD.split("\n").length;
      const tokens = Math.ceil(
        this.originalMMD.length / AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
      );
      const modelConfig = Object.values(this.models || {}).find(
        (m) => m.id === this.selectedModel,
      );
      const modelName =
        modelConfig?.name || this.selectedModel.split("/").pop();

      const metricsEl = document.getElementById("ai-processing-metrics");
      if (metricsEl) {
        metricsEl.textContent = `${lines} lines · ~${tokens.toLocaleString()} tokens · ${modelName}`;
      }

      // Phase 7.3J: Populate typical range hint
      const hintEl = document.getElementById("ai-processing-hint");
      if (hintEl) {
        hintEl.textContent = "Usually takes 15\u201360 seconds";
      }

      // Use notification system to announce start - reliable for screen readers.
      // FIX-5b: deferred behind the rebuild focus settle, ordering A.
      this._announceAfterRebuild(
        "notifyInfo",
        "AI enhancement started. Preparing... please wait.",
      );

      logDebug("Modal updated to processing state");
    }
    /**
     * Update progress display during processing
     *
     * @param {string} stageKey - Key from AI_ENHANCER_CONFIG.PROCESSING_STAGES
     */
    updateProgress(stageKey) {
      const stages = AI_ENHANCER_CONFIG?.PROCESSING_STAGES;
      if (!stages) {
        logError("PROCESSING_STAGES not defined in AI_ENHANCER_CONFIG");
        return;
      }
      const stageInfo = stages[stageKey];
      if (!stageInfo) {
        logWarn("Unknown processing stage:", stageKey);
        return;
      }

      logDebug(`Progress update: ${stageKey} ${stageInfo.progress}%`);

      // Update progress bar
      const progressFill = document.getElementById("ai-progress-fill");
      if (progressFill) {
        progressFill.style.width = `${stageInfo.progress}%`;
        const progressBar = progressFill.closest(".processing-progress");
        if (progressBar) {
          progressBar.setAttribute("aria-valuenow", stageInfo.progress);

          // Phase 7.3J: Toggle indeterminate pulse during API call stage
          if (stageKey === "ENHANCING") {
            progressBar.classList.add("indeterminate");
          } else {
            progressBar.classList.remove("indeterminate");
          }
        }
      }

      // Update stage text (aria-live region will announce changes)
      const stageText = document.getElementById("ai-processing-stage");
      if (stageText) {
        stageText.textContent = stageInfo.text;
      }

      // Note: Screen reader announcements handled by aria-live="polite" on
      // .ai-processing-display container - no need for duplicate UniversalModal.showStatus
    }

    /**
     * Normalise blank lines by collapsing consecutive blank lines to single blank line
     * Phase 7.5G′: Deterministic post-processing to reduce line drift
     *
     * In MMD/markdown, a single blank line is semantically meaningful (paragraph break).
     * However, runs of 2+ consecutive blank lines serve no purpose and are typically
     * LLM-inserted "readability" whitespace that inflates line drift metrics.
     *
     * @param {string} content - MMD content to normalise
     * @returns {string} Content with consecutive blank lines collapsed
     */
    normaliseBlankLines(content) {
      if (!content) return content;

      const before = content.split("\n").length;

      // Replace runs of 2+ consecutive blank lines (lines containing only whitespace)
      // with a single blank line
      const normalised = content.replace(/(\n\s*\n)(\s*\n)+/g, "\n\n");

      const after = normalised.split("\n").length;
      const removed = before - after;

      if (removed > 0) {
        logWarn(
          `Blank line normalisation: ${before} → ${after} lines (${removed} removed)`,
        );
      }

      return normalised;
    }

    /**
     * Process API response to extract MMD content
     *
     * @param {Object} response - API response
     * @returns {string} Extracted MMD content
     */
    processResponse(response) {
      logDebug("Processing response...", response);

      // Phase 7.2: Extract token usage from API response
      // OpenRouterEmbed wraps the raw response and provides estimated token counts
      // Note: These are character-based estimates, not actual API usage values
      if (this.stats && response) {
        const usage =
          response.raw?.usage || response.metadata?.tokens || response.usage;

        if (usage) {
          // Round to integers (OpenRouterEmbed provides decimal estimates)
          this.stats.inputTokens = Math.round(usage.prompt_tokens || 0);
          this.stats.outputTokens = Math.round(usage.completion_tokens || 0);
          logDebug("Token usage extracted (estimates):", {
            input: this.stats.inputTokens,
            output: this.stats.outputTokens,
          });
        } else {
          logWarn("No usage data found in response");
        }
      }

      let content = "";

      // Handle different response formats
      if (typeof response === "string") {
        content = response;
      } else if (response?.text) {
        content = response.text;
      } else if (response?.content) {
        content = response.content;
      } else if (response?.choices?.[0]?.message?.content) {
        content = response.choices[0].message.content;
      }

      // Clean up response
      content = content.trim();

      // Remove markdown code fences if present
      if (content.startsWith("```mmd") || content.startsWith("```")) {
        content = content.replace(/^```(?:mmd)?\n?/, "").replace(/\n?```$/, "");
      }

      logInfo("Response processed", {
        length: content.length,
        lines: content.split("\n").length,
      });

      return content;
    }

    // ==========================================================================
    // OUTPUT VALIDATION (Phase 7.5F)
    // ==========================================================================

    /**
     * Validate enhancement output against original MMD (Phase 7.5F)
     *
     * Performs lightweight checks to detect potential regressions:
     * 1. Image reference count — flags if enhanced has fewer ![  references
     * 3. LaTeX environment preservation — flags if \begin{}/\end{} pairs decreased
     *
     * @param {string} originalMMD - Original MMD content
     * @param {string} enhancedMMD - Enhanced MMD content
     * @returns {Array<{severity: string, message: string, detail: string}>} Validation warnings
     */
    validateEnhancement(originalMMD, enhancedMMD) {
      const warnings = [];

      if (!originalMMD || !enhancedMMD) {
        return warnings;
      }

      // Check 1: Image reference count
      const countImages = (text) => {
        const matches = text.match(/!\[/g);
        return matches ? matches.length : 0;
      };

      const originalImages = countImages(originalMMD);
      const enhancedImages = countImages(enhancedMMD);

      if (originalImages > 0 && enhancedImages < originalImages) {
        const removed = originalImages - enhancedImages;
        const severity = enhancedImages === 0 ? "critical" : "warning";
        warnings.push({
          severity,
          message:
            severity === "critical"
              ? "Critical: All image references removed"
              : `Image references reduced`,
          detail: `Original: ${originalImages} ${originalImages === 1 ? "image" : "images"}, Enhanced: ${enhancedImages} ${enhancedImages === 1 ? "image" : "images"} (${removed} removed)`,
        });
      }

      // Check 3: LaTeX environment preservation
      const countEnvs = (text, marker) => {
        const regex = new RegExp(
          marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
          "g",
        );
        const matches = text.match(regex);
        return matches ? matches.length : 0;
      };

      const originalBegins = countEnvs(originalMMD, "\\begin{");
      const enhancedBegins = countEnvs(enhancedMMD, "\\begin{");
      const originalEnds = countEnvs(originalMMD, "\\end{");
      const enhancedEnds = countEnvs(enhancedMMD, "\\end{");

      if (originalBegins > 0 && enhancedBegins < originalBegins) {
        const removed = originalBegins - enhancedBegins;
        warnings.push({
          severity: "warning",
          message: "LaTeX environments reduced",
          detail: `Original: ${originalBegins} \\begin{} (${originalEnds} \\end{}), Enhanced: ${enhancedBegins} \\begin{} (${enhancedEnds} \\end{}) — ${removed === 1 ? "1 environment may have" : `${removed} environments may have`} been removed`,
        });
      }

      // Check 4 (M-10b): the correction changed a maths relation (for example
      // the author's `0 \leq r<4` turned into `\leq 4`). One warning per run.
      // M-10c: each changed expression is paired with its original and the
      // detail lists only the pairs whose relations differ, as "was → now".
      const mathsWarning = (() => {
        const MAX_CHECK_PAIRS = 3;
        const MAX_EXPRESSION_LENGTH = 60;
        // M-10f: how many characters of shared text a window shows before
        // the first change.
        const WINDOW_LEAD_IN = 20;
        // Two expressions are the same one, before and after, when their
        // bigram similarity is at least this (M-10c).
        const PAIR_MIN_SIMILARITY = 0.5;
        const RELATION_ORDER = ["<", ">", "≤", "≥", "=", "≠", "≈", "∼", "≡", "∝", "≪", "≫"];
        // Command names that mean a relation. A command name runs to the next
        // non-letter, so \leftarrow, \Leftrightarrow, \lesssim and \geometry
        // are read whole and are not in this table.
        const COMMAND_RELATIONS = {
          lt: "<", gt: ">",
          leq: "≤", le: "≤", leqslant: "≤",
          geq: "≥", ge: "≥", geqslant: "≥",
          neq: "≠", ne: "≠", approx: "≈",
          sim: "∼", simeq: "∼", equiv: "≡", propto: "∝", ll: "≪", gg: "≫",
        };
        // \left< and \bigr> are delimiters, not relations.
        const DELIMITER_COMMANDS = /^(left|right|middle|[bB]ig{1,2}[lrm]?)$/;
        // Order matters: ASCII arrows are read before their parts. `<=` and
        // `>=` count as ≤ and ≥; `->`, `=>`, `<->` and `<=>` are arrows.
        const TOKEN =
          /<=>|<->|=>|->|<=|>=|\\([a-zA-Z]+)|\\[^a-zA-Z]|[<>=≤≥≠≈∼≡∝≪≫]/g;
        const ASCII_RELATIONS = { "<=": "≤", ">=": "≥" };
        const MATHS_ENVIRONMENTS =
          "equation|align|alignat|flalign|gather|multline|eqnarray|split|aligned|gathered|array|matrix|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|smallmatrix|cases|math|displaymath";
        const MATHS_SEGMENT = new RegExp(
          [
            "\\$\\$([\\s\\S]*?)\\$\\$",
            "\\\\\\[([\\s\\S]*?)\\\\\\]",
            "\\\\\\(([\\s\\S]*?)\\\\\\)",
            `\\\\begin\\{((?:${MATHS_ENVIRONMENTS})\\*?)\\}[\\s\\S]*?\\\\end\\{\\4\\}`,
            "(?<!\\\\)\\$(?!\\s)([^$\\n]*?[^\\s$])\\$(?!\\d)",
          ].join("|"),
          "g",
        );

        const tidy = (s) => s.replace(/\s+/g, " ").trim();

        // Every maths expression in the text, delimiters removed.
        const mathsSegments = (text) =>
          Array.from(text.matchAll(MATHS_SEGMENT), (m) =>
            tidy(m[1] ?? m[2] ?? m[3] ?? m[5] ?? m[0]),
          );

        const countRelations = (expression) => {
          const counts = {};
          const scan = new RegExp(TOKEN.source, "g");
          let m;
          while ((m = scan.exec(expression)) !== null) {
            const [token, command] = m;
            let relation;
            if (command) {
              if (DELIMITER_COMMANDS.test(command)) {
                // Skip the delimiter that follows, so \left< is not a "<".
                if (/^[<>]/.test(expression.slice(scan.lastIndex))) scan.lastIndex += 1;
                continue;
              }
              relation = COMMAND_RELATIONS[command];
            } else {
              relation = ASCII_RELATIONS[token] || (RELATION_ORDER.includes(token) ? token : undefined);
            }
            if (relation) counts[relation] = (counts[relation] || 0) + 1;
          }
          return counts;
        };

        const tally = (segments) => {
          const total = {};
          segments.forEach((segment) => {
            Object.entries(countRelations(segment)).forEach(([relation, n]) => {
              total[relation] = (total[relation] || 0) + n;
            });
          });
          return total;
        };

        // Dice coefficient on character bigrams, whitespace removed: 0 when
        // nothing is shared, 1 when the two read the same.
        const similarity = (a, b) => {
          const x = a.replace(/\s+/g, "");
          const y = b.replace(/\s+/g, "");
          if (x.length < 2 || y.length < 2) return x === y ? 1 : 0;
          const available = new Map();
          for (let i = 0; i < x.length - 1; i += 1) {
            const gram = x.slice(i, i + 2);
            available.set(gram, (available.get(gram) || 0) + 1);
          }
          let shared = 0;
          for (let i = 0; i < y.length - 1; i += 1) {
            const gram = y.slice(i, i + 2);
            const n = available.get(gram) || 0;
            if (n > 0) {
              shared += 1;
              available.set(gram, n - 1);
            }
          }
          return (2 * shared) / (x.length - 1 + (y.length - 1));
        };

        // The expressions of `from` with no verbatim twin in `other`, one for
        // one, each with its place in `from`.
        const leftOver = (from, other) => {
          const pool = new Map();
          other.forEach((s) => pool.set(s, (pool.get(s) || 0) + 1));
          const left = [];
          from.forEach((text, index) => {
            const n = pool.get(text) || 0;
            if (n > 0) {
              pool.set(text, n - 1);
              return;
            }
            left.push({ text, index });
          });
          return left;
        };

        const originalSegments = mathsSegments(originalMMD);
        const enhancedSegments = mathsSegments(enhancedMMD);
        const originalLeft = leftOver(originalSegments, enhancedSegments);
        const enhancedLeft = leftOver(enhancedSegments, originalSegments);

        // Greedy pairing, best score first, each expression used once.
        const candidates = [];
        enhancedLeft.forEach((e, ei) => {
          originalLeft.forEach((o, oi) => {
            const score = similarity(o.text, e.text);
            if (score >= PAIR_MIN_SIMILARITY) candidates.push({ ei, oi, score });
          });
        });
        candidates.sort((a, b) => b.score - a.score || a.ei - b.ei || a.oi - b.oi);
        const usedEnhanced = new Set();
        const usedOriginal = new Set();
        const pairs = [];
        candidates.forEach(({ ei, oi }) => {
          if (usedEnhanced.has(ei) || usedOriginal.has(oi)) return;
          usedEnhanced.add(ei);
          usedOriginal.add(oi);
          pairs.push({
            was: originalLeft[oi].text,
            now: enhancedLeft[ei].text,
            order: enhancedLeft[ei].index,
          });
        });
        pairs.sort((a, b) => a.order - b.order);

        const differs = (was, now) =>
          RELATION_ORDER.some((r) => (was[r] || 0) !== (now[r] || 0));
        const changedPairs = pairs.filter((pair) =>
          differs(countRelations(pair.was), countRelations(pair.now)),
        );

        // Expressions with no partner (added or removed): their relations
        // are compared as totals.
        const before = tally(
          originalLeft.filter((_, oi) => !usedOriginal.has(oi)).map((o) => o.text),
        );
        const after = tally(
          enhancedLeft.filter((_, ei) => !usedEnhanced.has(ei)).map((e) => e.text),
        );
        const changed = RELATION_ORDER.filter(
          (r) => (before[r] || 0) !== (after[r] || 0),
        );
        if (changedPairs.length === 0 && changed.length === 0) return null;

        // M-10f: a pair too long to show whole is cut around the first
        // character where the two sides differ, so "was" and "now" never read
        // the same. Both sides use the same window start, which lies
        // WINDOW_LEAD_IN characters before the change (or at 0).
        const cutPair = (was, now) => {
          if (was.length <= MAX_EXPRESSION_LENGTH && now.length <= MAX_EXPRESSION_LENGTH) {
            return [was, now];
          }
          const shared = Math.min(was.length, now.length);
          let firstDifference = 0;
          while (firstDifference < shared && was[firstDifference] === now[firstDifference]) {
            firstDifference += 1;
          }
          const start = Math.max(0, firstDifference - WINDOW_LEAD_IN);
          const end = start + MAX_EXPRESSION_LENGTH;
          const windowOf = (s) =>
            `${start > 0 ? "…" : ""}${s.slice(start, end)}${end < s.length ? "…" : ""}`;
          return [windowOf(was), windowOf(now)];
        };

        let detail;
        if (changedPairs.length > 0) {
          const shown = changedPairs.slice(0, MAX_CHECK_PAIRS);
          const more = changedPairs.length - shown.length;
          detail =
            `Check: ${shown
              .map((p) => cutPair(p.was, p.now).join(" → "))
              .join("; ")}` +
            (more > 0 ? ` (and ${more} more)` : "");
        } else {
          detail = changed
            .map((r) => `${r} ${before[r] || 0} → ${after[r] || 0}`)
            .join(", ");
        }

        return {
          severity: "warning",
          message: "Maths relations changed",
          detail,
        };
      })();
      if (mathsWarning) {
        warnings.push(mathsWarning);
      }

      // M-10ao: a page number marker the input held and the enhanced text lost
      // is a warning, never a refusal (the page number can be written again).
      const pageMarkerCheck = findLostPageMarkers(originalMMD, enhancedMMD);
      if (pageMarkerCheck.lost) {
        warnings.push({
          severity: "warning",
          message: PAGE_MARKER_LOST_MESSAGE,
          detail: `Page ${pageMarkerCheck.missingPages.join(", ")} (${pageMarkerCheck.lostCount} of ${pageMarkerCheck.totalCount} markers)`,
        });
      }

      // M-10bj-2: a tag such as [8], an arrow or a \text label the original
      // never had, on a line the AI did not mark uncertain. One warning per run.
      const addedMarks = findAddedStructuralMarks(
        originalMMD,
        enhancedMMD,
        this && this.uncertaintyMetadata,
      );
      if (addedMarks.length > 0) {
        const shown = addedMarks.slice(0, ADDED_MARK_MAX_LISTED);
        const more = addedMarks.length - shown.length;
        warnings.push({
          severity: "warning",
          message: ADDED_MARK_MESSAGE,
          detail:
            shown.map((a) => `line ${a.lineNumber}: ${a.mark}`).join("; ") +
            (more > 0 ? ` (and ${more} more)` : ""),
        });
      }

      logInfo("Validation complete:", {
        imageCheck: `${originalImages} → ${enhancedImages}`,
        envCheck: `${originalBegins}/${originalEnds} → ${enhancedBegins}/${enhancedEnds}`,
        warningCount: warnings.length,
      });

      return warnings;
    }

    // ==========================================================================
    // RESULTS DISPLAY
    // ==========================================================================

    /**
     * Show enhancement results in modal with 4-column comparison view
     * Columns: Original MMD | Enhanced MMD | Preview | Source PDF
     * Default visibility: Enhanced + Preview shown, Original + PDF hidden
     */
    async showResults() {
      // FIX-5d: the third transition. Its own supersede case — a results render
      // arriving after an error, invalidating the failure line — is NOT
      // reachable from the current code, because startEnhancement either
      // resolves through showResults or falls into the catch that calls
      // showError, never both. It is guarded anyway: defence in depth is two
      // lines here, and the alternative is a rule that holds only while nobody
      // adds a retry path.
      this._beginModalStateTransition("results");

      logInfo("Showing enhancement results...");

      // Hide any lingering status notification
      UniversalModal.hideStatus();

      if (!this.currentModal) {
        logWarn("No modal to update");
        return;
      }

      // Phase 7.2: Calculate diff (skip if already calculated in startEnhancement)
      // and actual cost
      if (!this.diffStats) {
        this.calculateDiff();
      }
      this.calculateActualCost();

      // Load saved column preferences
      const prefs = this.loadColumnPreferences();

      // Phase 7.3K: Restore sync scroll state from preferences
      this.syncScrollEnabled = prefs.syncScroll ?? false;
      // Phase 7.3L: Restore sync mode ('mmd' or 'all')
      this.scrollSyncMode = prefs.scrollSyncMode ?? "mmd";

      // Build statistics HTML (Phase 7.2)
      const statsHTML = this.buildStatisticsHTML();

      const content = `
      <div class="ai-results-display" data-state="results">
        <!-- Column Toggles -->
        <fieldset class="ai-column-toggles">
          <legend>Show/hide comparison columns</legend>
          <label>
            <input type="checkbox" id="toggle-original" 
                   ${prefs.original ? "checked" : ""} 
                   onchange="window.toggleAIColumn('original')">
            Original MMD
          </label>
          <label>
            <input type="checkbox" id="toggle-enhanced" 
                   ${prefs.enhanced ? "checked" : ""} 
                   onchange="window.toggleAIColumn('enhanced')">
            Enhanced MMD
          </label>
          <label>
            <input type="checkbox" id="toggle-preview" 
                   ${prefs.preview ? "checked" : ""} 
                   onchange="window.toggleAIColumn('preview')">
            Preview
          </label>
<label>
            <input type="checkbox" id="toggle-pdf" 
                   ${prefs.pdf ? "checked" : ""} 
                   onchange="window.toggleAIColumn('pdf')">
            Source PDF
          </label>
          <span class="toggle-separator" aria-hidden="true"></span>
<label>
            <input type="checkbox" id="toggle-diff" 
                   ${this.showDiff ? "checked" : ""} 
                   onchange="window.toggleAIDiff()">
            Show changes
          </label>
<label>
            <input type="checkbox" id="toggle-sync" 
                   ${this.syncScrollEnabled ? "checked" : ""} 
                   onchange="window.toggleAISync()">
            Sync scrolling
          </label>
          <select id="sync-mode-select" 
                  aria-label="Scroll sync scope"
                  onchange="window.setAISyncMode(this.value)"
                  ${this.syncScrollEnabled ? "" : "hidden"}>
            <option value="mmd" ${this.scrollSyncMode === "mmd" ? "selected" : ""}>MMD only</option>
            <option value="all" ${this.scrollSyncMode === "all" ? "selected" : ""}>MMD and preview</option>
          </select>
        </fieldset>

        <!-- 4-Column Comparison Grid -->
        <div class="ai-comparison-grid">
<!-- Column 1: Original MMD -->
          <div class="ai-comparison-column" id="ai-col-original" ${prefs.original ? "" : "hidden"}>
            <h4>Original MMD</h4>
            <div class="column-content mmd-code" id="ai-original-content" tabindex="0" aria-label="Original MMD content - scrollable region"></div>
          </div>

          <!-- Column 2: Enhanced MMD -->
          <div class="ai-comparison-column" id="ai-col-enhanced" ${prefs.enhanced ? "" : "hidden"}>
            <h4>Enhanced MMD</h4>
            <div class="column-content mmd-code" id="ai-enhanced-content" tabindex="0" aria-label="Enhanced MMD content - scrollable region"></div>
          </div>

<!-- Column 3: Preview (Enhanced) -->
          <div class="ai-comparison-column" id="ai-col-preview" ${prefs.preview ? "" : "hidden"}>
            <h4>Preview (Enhanced)</h4>
            <div class="column-content mmd-preview">
              <a href="#ai-preview-skip-target" class="skip-link" id="ai-preview-skip" onclick="window.aiPreviewSkip(event)">Skip preview content</a>
              <div id="ai-preview-content" tabindex="0" aria-label="Enhanced MMD preview - scrollable region"></div>
              <span id="ai-preview-skip-target" tabindex="-1"></span>
            </div>
          </div>

<!-- Column 4: Source PDF -->
          <div class="ai-comparison-column" id="ai-col-pdf" ${prefs.pdf ? "" : "hidden"}>
            <h4>Source PDF</h4>
            <div class="column-content pdf-viewer" id="ai-pdf-content">
              <div class="ai-pdf-loading" role="status" aria-live="polite">
                <div class="ai-pdf-loading-spinner" aria-hidden="true"></div>
                <p>PDF will load when column is shown</p>
              </div>
            </div>
          </div>
        </div>

<!-- M-8c: the three review panels share one row (DOM order kept) -->
        <div class="ai-review-panels">
        <!-- Phase 7.2: Enhancement Statistics -->
        ${statsHTML}

        <!-- Phase 7.5L: Uncertainty Annotations -->
        ${this.buildUncertaintyHTML()}

        <!-- M-2b: read-only checks on the enhanced text -->
        ${this.buildMMDChecksHTML()}
        </div>
      </div>
    `;

      // FIX-5b: the results state shares the defect — setContent plus a footer
      // rebuild, and no focus handling. It is NOT error-path-only.
      //
      // LANDING TARGET, from a read of buttonConfigs.results rather than a
      // guess. That footer is Discard, Try Again, Apply Changes in DOM order,
      // and the results body has no heading to land on the way the error state
      // does — its first element is a fieldset of display toggles. So the choice
      // is between footer buttons, and first-in-DOM is DISCARD, which points a
      // stray Enter at destroying the enhancement that just succeeded. Apply
      // Changes is taken instead: it is the primary, it is what the spoken line
      // names first, and of the two committing actions it is the recoverable one
      // — applied text can be enhanced again, a discarded result cannot.
      const focusContext = this.currentModal.captureFocusContext();

      this.currentModal.setContent(content);
      this.updateFooterButtons("results");

      this.currentModal.restoreFocusAfterRebuild(
        focusContext,
        this._footerButtonByLabel("Apply Changes"),
        { label: "enhancer results" },
      );

      // Populate SVG icons in the modal content
      if (window.IconLibrary?.populateIcons) {
        window.IconLibrary.populateIcons();
      }

      // Render diff-highlighted content in MMD columns (Phase 7.2E)
      this.renderEnhancedColumns();

      // M-2c: the checks panel's Convert table button and heading radios
      this.wireMMDChecksPanel();

      // Render preview after content is in DOM
      await this.renderPreview();

      // Render PDF if column is visible
      if (prefs.pdf) {
        await this.renderSourcePDF();
      }

      // Phase 7.3K: Set up scroll sync if enabled (deferred to ensure layout is complete)
      if (this.syncScrollEnabled) {
        requestAnimationFrame(() => this.setupScrollSync());
      }

      // Announce completion to screen reader users, deferred behind the focus
      // land per ordering A.
      this._announceAfterRebuild(
        "notifySuccess",
        this.buildCompletionMessage(),
      );

      logDebug("Modal updated to results state with 4-column view");
    }

    /**
     * Render preview of enhanced content using MathPixMMDPreview
     * Uses the same rendering system as the main MMD preview for consistency
     * @returns {Promise<void>}
     */
    async renderPreview() {
      const previewElement = document.getElementById("ai-preview-content");
      if (!previewElement) {
        logWarn("Preview element not found");
        return;
      }

      if (!this.enhancedMMD) {
        previewElement.innerHTML =
          '<p class="ai-preview-empty">No enhanced content to preview</p>';
        return;
      }

      try {
        // Get or create the MMD Preview instance
        const mmdPreview = window.getMathPixMMDPreview?.();

        if (mmdPreview) {
          // Ensure library is loaded
          await mmdPreview.loadLibrary();

          if (mmdPreview.isReady()) {
            // Use the proper render method which handles MathJax
            await mmdPreview.render(this.enhancedMMD, previewElement);
            logDebug("Preview rendered using MathPixMMDPreview");
            return;
          }
        }

        // Fallback: Try using window.markdownToHTML directly (CDN function)
        if (typeof window.markdownToHTML === "function") {
          const renderOptions =
            window.MATHPIX_CONFIG?.MMD_PREVIEW?.RENDER_OPTIONS || {};
          if (Object.keys(renderOptions).length === 0) {
            logWarn(
              "MATHPIX_CONFIG.MMD_PREVIEW.RENDER_OPTIONS unavailable; " +
                "AI enhancer preview will use library defaults",
            );
          }
          const html = window.markdownToHTML(this.enhancedMMD, renderOptions);
          previewElement.innerHTML = html;

          // Trigger MathJax if available
          if (window.MathJax?.typesetPromise) {
            try {
              await window.MathJax.typesetPromise([previewElement]);
            } catch (mathError) {
              logWarn(
                "MathJax typeset failed (content still displayed)",
                mathError,
              );
            }
          }
          logDebug("Preview rendered using markdownToHTML fallback");
          return;
        }

        // Last resort: Show as preformatted text
        logWarn("No MMD renderer available, showing raw content");
        previewElement.innerHTML = `<pre class="ai-preview-raw">${this.escapeHtml(this.enhancedMMD)}</pre>`;
      } catch (error) {
        logError("Preview render failed:", error);
        previewElement.innerHTML = `
        <div class="ai-preview-error">
          <p>Preview rendering failed</p>
          <pre>${this.escapeHtml(this.enhancedMMD)}</pre>
        </div>
      `;
      }
    }

    // ==========================================================================
    // COLUMN VISIBILITY MANAGEMENT (Phase 7.1C)
    // ==========================================================================

    /**
     * Toggle visibility of a comparison column
     * @param {string} columnId - Column identifier: 'original', 'enhanced', 'preview', 'pdf'
     */
    async toggleColumn(columnId) {
      logDebug("Toggling column:", columnId);

      const column = document.getElementById(`ai-col-${columnId}`);
      const checkbox = document.getElementById(`toggle-${columnId}`);

      if (!column) {
        logWarn("Column not found:", columnId);
        return;
      }

      const isChecked = checkbox?.checked ?? false;

      if (isChecked) {
        column.hidden = false;

        // Lazy-load PDF when first shown
        if (columnId === "pdf" && !this.pdfRendered) {
          await this.renderSourcePDF();
        }

        // Phase 7.3L: Re-sync scroll position when unhiding a synced column
        const isSyncedColumn =
          columnId === "original" ||
          columnId === "enhanced" ||
          (columnId === "preview" && this.scrollSyncMode === "all");

        if (this.syncScrollEnabled && isSyncedColumn) {
          const original = document.getElementById("ai-original-content");
          const enhanced = document.getElementById("ai-enhanced-content");
          const previewInner = document.getElementById("ai-preview-content");
          const preview = previewInner?.closest(".column-content") || null;

          // Map column IDs to their scroll elements (mode-dependent)
          const columnMap = { original, enhanced };
          if (this.scrollSyncMode === "all" && preview) {
            columnMap.preview = preview;
          }
          const target = columnMap[columnId];

          if (target) {
            // Find the first visible source column (not the one being unhidden)
            const sourceKeys = Object.keys(columnMap).filter(
              (k) => k !== columnId,
            );
            let source = null;
            for (const key of sourceKeys) {
              const el = columnMap[key];
              if (el && el.offsetParent !== null) {
                source = el;
                break;
              }
            }

            if (source) {
              // Defer to let browser reflow the newly-visible column
              requestAnimationFrame(() => {
                const maxSource = source.scrollHeight - source.clientHeight;
                if (maxSource > 0) {
                  const percent = source.scrollTop / maxSource;
                  const maxTarget = target.scrollHeight - target.clientHeight;
                  if (maxTarget > 0) {
                    target.scrollTop = percent * maxTarget;
                  }
                }
              });
            }
          }
        }
      } else {
        column.hidden = true;
      }

      // Save preferences
      this.saveColumnPreferences();

      logDebug("Column visibility updated", { columnId, visible: isChecked });
    }

    /**
     * Load column visibility preferences from localStorage
     * @returns {Object} Column visibility preferences
     */
    loadColumnPreferences() {
      const defaults = {
        original: false,
        enhanced: true,
        preview: true,
        pdf: false,
        syncScroll: false, // Phase 7.3K: opt-in, unchecked by default
        scrollSyncMode: "mmd", // Phase 7.3L: 'mmd' or 'all'
      };

      try {
        const saved = localStorage.getItem("ai-enhance-column-prefs");
        if (saved) {
          const parsed = JSON.parse(saved);
          // Merge with defaults to handle new columns
          return { ...defaults, ...parsed };
        }
      } catch (error) {
        logWarn("Failed to load column preferences:", error);
      }

      return defaults;
    }

    /**
     * Save column visibility preferences to localStorage
     */
    saveColumnPreferences() {
      const prefs = {
        original: document.getElementById("toggle-original")?.checked ?? false,
        enhanced: document.getElementById("toggle-enhanced")?.checked ?? true,
        preview: document.getElementById("toggle-preview")?.checked ?? true,
        pdf: document.getElementById("toggle-pdf")?.checked ?? false,
        syncScroll: document.getElementById("toggle-sync")?.checked ?? false, // Phase 7.3K
        scrollSyncMode: this.scrollSyncMode, // Phase 7.3L: no UI — set programmatically
      };

      try {
        localStorage.setItem("ai-enhance-column-prefs", JSON.stringify(prefs));
        logDebug("Column preferences saved:", prefs);
      } catch (error) {
        logWarn("Failed to save column preferences:", error);
      }
    }

    // ==========================================================================
    // SCROLL SYNC (Phase 7.3K)
    // ==========================================================================

    /**
     * Toggle scroll sync between Original and Enhanced columns
     * Called when "Sync scrolling" checkbox is toggled
     */
    toggleScrollSync() {
      const checkbox = document.getElementById("toggle-sync");
      this.syncScrollEnabled = checkbox?.checked ?? !this.syncScrollEnabled;

      if (this.syncScrollEnabled) {
        this.setupScrollSync();
      } else {
        this.teardownScrollSync();
      }

      // Show/hide mode selector (Phase 7.3L)
      const modeSelect = document.getElementById("sync-mode-select");
      if (modeSelect) {
        modeSelect.hidden = !this.syncScrollEnabled;
      }

      // Persist preference
      this.saveColumnPreferences();

      logDebug("Scroll sync toggled:", this.syncScrollEnabled);
    }

    /**
     * Set up multi-column scroll sync between Original, Enhanced, and Preview columns (Phase 7.3L)
     * Uses percentage-based sync with loop prevention via isSyncingScroll flag.
     * Preview scroll container is the .column-content wrapper (has overflow-y: auto),
     * not #ai-preview-content itself.
     */
    setupScrollSync() {
      // Clean up any existing listeners first
      this.teardownScrollSync();

      const original = document.getElementById("ai-original-content");
      const enhanced = document.getElementById("ai-enhanced-content");
      // Preview: #ai-preview-content is a child; the scrolling wrapper is its .column-content parent
      const previewInner = document.getElementById("ai-preview-content");
      const preview = previewInner?.closest(".column-content") || null;

      // Build array of available synced columns (Phase 7.3L: mode-dependent)
      const columns = [];
      if (original) columns.push({ key: "original", el: original });
      if (enhanced) columns.push({ key: "enhanced", el: enhanced });
      if (preview && this.scrollSyncMode === "all") {
        columns.push({ key: "preview", el: preview });
      }

      if (columns.length < 2) {
        logWarn(
          "Cannot set up scroll sync — fewer than 2 column containers found",
        );
        return;
      }

      /**
       * Sync scroll position from source to all other visible synced columns using percentage
       * @param {HTMLElement} source - The element being scrolled by the user
       * @param {Array<{key: string, el: HTMLElement}>} targets - Other columns to sync
       */
      const syncScroll = (source, targets) => {
        if (this.isSyncingScroll || !this.syncScrollEnabled) return;

        const maxScroll = source.scrollHeight - source.clientHeight;
        if (maxScroll <= 0) return; // Guard: no scrollable content

        this.isSyncingScroll = true;

        const scrollPercent = source.scrollTop / maxScroll;

        for (const { el } of targets) {
          // Only sync columns that are currently visible (not hidden)
          if (el.offsetParent === null) continue;
          const targetMax = el.scrollHeight - el.clientHeight;
          if (targetMax > 0) {
            el.scrollTop = scrollPercent * targetMax;
          }
        }

        // Release lock after browser has painted the scroll
        requestAnimationFrame(() => {
          this.isSyncingScroll = false;
        });
      };

      // Create handler for each column that syncs to all others
      for (const col of columns) {
        const targets = columns.filter((c) => c.key !== col.key);
        this.scrollHandlers[col.key] = () => syncScroll(col.el, targets);
        col.el.addEventListener("scroll", this.scrollHandlers[col.key], {
          passive: true,
        });
      }

      logDebug(
        "Scroll sync listeners attached for columns:",
        columns.map((c) => c.key),
      );
    }

    /**
     * Remove scroll sync listeners
     * Safe to call when listeners don't exist (idempotent)
     */
    teardownScrollSync() {
      const original = document.getElementById("ai-original-content");
      const enhanced = document.getElementById("ai-enhanced-content");
      const previewInner = document.getElementById("ai-preview-content");
      const preview = previewInner?.closest(".column-content") || null;

      if (original && this.scrollHandlers.original) {
        original.removeEventListener("scroll", this.scrollHandlers.original);
      }
      if (enhanced && this.scrollHandlers.enhanced) {
        enhanced.removeEventListener("scroll", this.scrollHandlers.enhanced);
      }
      if (preview && this.scrollHandlers.preview) {
        preview.removeEventListener("scroll", this.scrollHandlers.preview);
      }

      this.scrollHandlers = { original: null, enhanced: null, preview: null };
      this.isSyncingScroll = false;

      logDebug("Scroll sync listeners removed");
    }

    /**
     * Render source PDF in the PDF column with controls
     * Uses PDF.js to render all pages with zoom and navigation
     * @returns {Promise<void>}
     */
    async renderSourcePDF() {
      const pdfContainer = document.getElementById("ai-pdf-content");
      if (!pdfContainer) {
        logWarn("PDF container not found");
        return;
      }

      // Get PDF blob from session
      const pdfBlob = this.getSourcePDF();
      if (!pdfBlob) {
        pdfContainer.innerHTML = `
          <div class="ai-pdf-error" role="alert">
            <p>Source PDF not available</p>
          </div>
        `;
        return;
      }

      // Show loading state
      pdfContainer.innerHTML = `
        <div class="ai-pdf-loading" role="status" aria-live="polite">
          <div class="ai-pdf-loading-spinner" aria-hidden="true"></div>
          <p>Loading PDF...</p>
        </div>
      `;

      try {
        // Ensure PDF.js is loaded
        await this.ensurePDFJSLoaded();

        const pdfjsLib = window.pdfjsLib;
        if (!pdfjsLib) {
          throw new Error("PDF.js library not available");
        }

        // Load PDF document
        const arrayBuffer = await pdfBlob.arrayBuffer();
        const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
        this.pdfDocument = await loadingTask.promise;

        const totalPages = this.pdfDocument.numPages;
        logInfo("PDF loaded for comparison", { numPages: totalPages });

        // Build PDF viewer HTML with controls at bottom
        pdfContainer.innerHTML = `
<div class="ai-pdf-scroll-container" id="ai-pdf-scroll-container" tabindex="0" aria-label="PDF document viewer - scrollable region">
            <div class="ai-pdf-pages-container" id="ai-pdf-pages-container"></div>
          </div>
          <div class="ai-pdf-controls">
            <div class="ai-pdf-navigation">
              <label for="ai-pdf-page-input" class="sr-only">Go to page</label>
              <input type="number" 
                     id="ai-pdf-page-input" 
                     class="ai-pdf-page-input" 
                     min="1" 
                     max="${totalPages}"
                     value="1" 
                     aria-label="Page number"
                     onchange="window.aiPdfGoToPage(this.value)">
              <span class="ai-pdf-page-total">/ <span id="ai-pdf-total-pages">${totalPages}</span></span>
            </div>
            <div class="ai-pdf-zoom">
              <button type="button" 
                      class="ai-pdf-zoom-btn" 
                      aria-label="Zoom out"
                      onclick="window.aiPdfZoom('out')">
                <span aria-hidden="true" data-icon="zoomOut">
                  <svg aria-hidden="true" class="icon" height="16" viewBox="0 0 21 21" width="16" xmlns="http://www.w3.org/2000/svg">
                    <g fill="none" fill-rule="evenodd" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="translate(3 3)">
                      <circle cx="5.5" cy="5.5" r="5"></circle>
                      <path d="m7.5 5.5h-4z"></path>
                      <path d="m14.571 14.5-5.45-5.381"></path>
                    </g>
                  </svg>
                </span>
              </button>
              <span id="ai-pdf-zoom-level" class="ai-pdf-zoom-level">100%</span>
              <button type="button" 
                      class="ai-pdf-zoom-btn" 
                      aria-label="Zoom in"
                      onclick="window.aiPdfZoom('in')">
                <span aria-hidden="true" data-icon="zoomIn">
                  <svg aria-hidden="true" class="icon" height="16" viewBox="0 0 21 21" width="16" xmlns="http://www.w3.org/2000/svg">
                    <g fill="none" fill-rule="evenodd" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="translate(3 3)">
                      <circle cx="5.5" cy="5.5" r="5"></circle>
                      <path d="m7.5 5.5h-4zm-2 2v-4z"></path>
                      <path d="m14.5 14.5-5.367-5.367"></path>
                    </g>
                  </svg>
                </span>
              </button>
              <button type="button" 
                      class="ai-pdf-zoom-btn" 
                      aria-label="Fit to width"
                      onclick="window.aiPdfZoom('fit')">
                <span aria-hidden="true" data-icon="fit">
                  <svg aria-hidden="true" class="icon" height="16" viewBox="0 0 21 21" width="16" xmlns="http://www.w3.org/2000/svg">
                    <g fill="none" fill-rule="evenodd" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="translate(1.228 .814)">
                      <path d="m14.279 13.701 4-4-4-4.015"></path>
                      <path d="m4.279 13.701-4-4 4-4.015"></path>
                      <path d="m15.636 3.322-12.728 12.728" transform="matrix(.70710678 .70710678 -.70710678 .70710678 9.564742 -3.71933)"></path>
                    </g>
                  </svg>
                </span>
                Fit
              </button>
            </div>
          </div>
        `;

        // Get references
        const scrollContainer = document.getElementById(
          "ai-pdf-scroll-container",
        );
        const pagesContainer = document.getElementById(
          "ai-pdf-pages-container",
        );

        // Calculate initial scale to fit width
        const containerWidth = scrollContainer?.clientWidth || 280;
        const firstPage = await this.pdfDocument.getPage(1);
        const unscaledViewport = firstPage.getViewport({ scale: 1 });
        this.currentPdfScale = (containerWidth - 20) / unscaledViewport.width;

        // Render all pages
        await this.renderPdfPages(pagesContainer);

        // Update zoom display
        this.updatePdfZoomDisplay();

        // Mark as rendered
        this.pdfRendered = true;

        logInfo("PDF comparison rendering complete", { totalPages });
      } catch (error) {
        logError("Failed to render PDF:", error);
        pdfContainer.innerHTML = `
          <div class="ai-pdf-error" role="alert">
            <p>Failed to load PDF: ${this.escapeHtml(error.message)}</p>
          </div>
        `;
      }
    }

    /**
     * Render all PDF pages at current scale
     * @param {HTMLElement} container - Container for pages
     * @returns {Promise<void>}
     */
    async renderPdfPages(container) {
      if (!this.pdfDocument || !container) return;

      const totalPages = this.pdfDocument.numPages;
      const devicePixelRatio = window.devicePixelRatio || 1;

      // Clear existing pages
      container.innerHTML = "";

      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        const page = await this.pdfDocument.getPage(pageNum);
        const viewport = page.getViewport({
          scale: this.currentPdfScale * devicePixelRatio,
        });

        // Create page wrapper with img role for accessibility
        const pageWrapper = document.createElement("div");
        pageWrapper.className = "ai-pdf-page";
        pageWrapper.setAttribute("data-page", pageNum);
        pageWrapper.setAttribute("role", "img");
        pageWrapper.setAttribute(
          "aria-label",
          `PDF page ${pageNum} of ${totalPages}`,
        );

        // Create canvas
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = `${viewport.width / devicePixelRatio}px`;
        canvas.style.height = `${viewport.height / devicePixelRatio}px`;

        pageWrapper.appendChild(canvas);
        container.appendChild(pageWrapper);

        // Render page to canvas
        const renderContext = {
          canvasContext: canvas.getContext("2d"),
          viewport: viewport,
        };

        await page.render(renderContext).promise;
        logDebug(`Rendered PDF page ${pageNum}/${totalPages}`);
      }
    }

    /**
     * Handle PDF zoom
     * @param {string} direction - 'in', 'out', or 'fit'
     */
    async handlePdfZoom(direction) {
      if (!this.pdfDocument) return;

      const scrollContainer = document.getElementById(
        "ai-pdf-scroll-container",
      );
      const pagesContainer = document.getElementById("ai-pdf-pages-container");
      if (!scrollContainer || !pagesContainer) return;

      // Store scroll position ratio
      const scrollTop = scrollContainer.scrollTop;
      const scrollHeight = scrollContainer.scrollHeight || 1;
      const scrollRatio = scrollTop / scrollHeight;

      // Calculate new scale
      const zoomStep = 0.25;
      const minScale = 0.25;
      const maxScale = 3;

      switch (direction) {
        case "in":
          this.currentPdfScale = Math.min(
            maxScale,
            this.currentPdfScale + zoomStep,
          );
          break;
        case "out":
          this.currentPdfScale = Math.max(
            minScale,
            this.currentPdfScale - zoomStep,
          );
          break;
        case "fit":
          const containerWidth = scrollContainer.clientWidth || 280;
          const firstPage = await this.pdfDocument.getPage(1);
          const unscaledViewport = firstPage.getViewport({ scale: 1 });
          this.currentPdfScale = (containerWidth - 20) / unscaledViewport.width;
          break;
      }

      // Re-render pages
      await this.renderPdfPages(pagesContainer);

      // Update zoom display
      this.updatePdfZoomDisplay();

      // Restore scroll position
      scrollContainer.scrollTop = scrollRatio * scrollContainer.scrollHeight;

      logDebug("PDF zoom updated", { direction, scale: this.currentPdfScale });
    }

    /**
     * Navigate to a specific PDF page
     * @param {number|string} pageNum - Page number to navigate to
     */
    goToPdfPage(pageNum) {
      const page = parseInt(pageNum, 10);
      if (!this.pdfDocument || isNaN(page)) return;

      const totalPages = this.pdfDocument.numPages;
      const validPage = Math.max(1, Math.min(page, totalPages));

      // Update input value
      const pageInput = document.getElementById("ai-pdf-page-input");
      if (pageInput) {
        pageInput.value = validPage;
      }

      // Scroll to page
      const scrollContainer = document.getElementById(
        "ai-pdf-scroll-container",
      );
      const pageElement = scrollContainer?.querySelector(
        `[data-page="${validPage}"]`,
      );

      if (pageElement && scrollContainer) {
        pageElement.scrollIntoView({
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
          block: "start",
        });
      }

      logDebug("PDF navigated to page", { page: validPage });
    }

    /**
     * Update the PDF zoom level display
     */
    updatePdfZoomDisplay() {
      const zoomLevelEl = document.getElementById("ai-pdf-zoom-level");
      if (zoomLevelEl) {
        zoomLevelEl.textContent = `${Math.round(this.currentPdfScale * 100)}%`;
      }
    }

    /**
     * Ensure PDF.js library is loaded from CDN
     * @returns {Promise<void>}
     * @private
     */
    async ensurePDFJSLoaded() {
      // Check if already loaded
      if (window.pdfjsLib) {
        logDebug("PDF.js already available");
        return;
      }

      logInfo("Loading PDF.js library from CDN");

      // PDF.js CDN URLs (same version as used elsewhere in project)
      const PDFJS_VERSION = "3.11.174";
      const LIB_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.min.js`;
      const WORKER_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.js`;

      // Load the main library
      await this.loadScript(LIB_URL);

      // Verify it loaded
      if (!window.pdfjsLib) {
        throw new Error("PDF.js library not available after script load");
      }

      // Configure worker
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER_URL;

      logInfo("PDF.js loaded successfully", { version: PDFJS_VERSION });
    }

    /**
     * Load a script from URL
     * @param {string} url - Script URL
     * @returns {Promise<void>}
     * @private
     */
    loadScript(url) {
      return new Promise((resolve, reject) => {
        // Check if already loaded
        const existing = document.querySelector(`script[src="${url}"]`);
        if (existing) {
          logDebug("Script already loaded:", url);
          resolve();
          return;
        }

        const script = document.createElement("script");
        script.src = url;
        script.async = true;

        const timeout = setTimeout(() => {
          reject(new Error(`Script load timeout: ${url}`));
        }, 15000);

        script.onload = () => {
          clearTimeout(timeout);
          logDebug("Script loaded:", url);
          resolve();
        };

        script.onerror = () => {
          clearTimeout(timeout);
          reject(new Error(`Failed to load script: ${url}`));
        };

        document.head.appendChild(script);
      });
    }

    /**
     * Show error state in modal
     *
     * @param {string} message - Error message
     * @param {string} [detail] - AW-16: technical detail the CALLER already
     *   holds, for the closed disclosure. Only the incomplete-reply refusal
     *   passes one today: its message is a sentence rather than a provider
     *   body, so describeProviderFailure has nothing to read a detail out of.
     *   Left undefined, every existing single-argument caller behaves exactly
     *   as it did — the described detail still decides.
     */
    showError(message, detail) {
      // FIX-5d: this is the transition that supersedes the processing start
      // line on the fast-fail journey — the measured case, where the whole
      // processing state lasts about twenty milliseconds.
      this._beginModalStateTransition("error");

      // Phase 7.3J: Stop elapsed timer before showing error
      this.stopElapsedTimer();

      logError("Showing error:", message);
      // lastError keeps the RAW message on purpose: the comparison drive's
      // transport classifier reads it, and the plain line below would hide a
      // 429 from it.
      this.lastError = message;

      // AW-13: a provider body becomes a plain line before anything is shown
      // or spoken. The raw body, where there was one, goes into a closed
      // disclosure below the paragraph — outside every live region, so no
      // reader is made to hear it. Reached through the STATIC for the same
      // reason composeFailureLine is: so an inversion at the static reaches
      // the product.
      const described = MathPixAIEnhancer.describeProviderFailure(message);

      if (this._quietRun) {
        // S6-3b: a modal-free run records the plain sentence and raises nothing.
        this._quietRun.refused = true;
        this._quietRun.line = described.line;
        return;
      }

      if (!this.currentModal) {
        // Modal not open, use notification
        if (window.notifyError) {
          window.notifyError(`Enhancement failed: ${described.line}`);
        }
        return;
      }

      // AW-16: a caller-supplied detail wins; otherwise the described one does,
      // exactly as before. Note the disclosure stays CLOSED and outside every
      // live region either way — the reason 47.5 exists.
      const detailText =
        detail === undefined || detail === null ? described.detail : String(detail);

      const detailsMarkup =
        detailText === null
          ? ""
          : `<details class="ai-error-details">
          <summary>Technical details</summary>
          <pre>${this.escapeHtml(detailText)}</pre>
        </details>`;

      const content = `
      <div class="ai-error-display" data-state="error">
        <div class="error-icon" aria-hidden="true">⚠</div>
        <h3 id="ai-error-heading" tabindex="-1">Enhancement Failed</h3>
        <p>${this.escapeHtml(described.line)}</p>
        ${detailsMarkup}
      </div>
    `;

      // FIX-5b: the heading carries tabindex="-1" set HERE, in the caller
      // markup, because restoreFocusAfterRebuild never mutates its target — a
      // helper that quietly adds attributes makes this template lie about what
      // is focusable. The heading rather than a button is Matthew choice of
      // 22 August 2026: it names the state the person has arrived in, and it
      // points a stray Enter at nothing.
      const focusContext = this.currentModal.captureFocusContext();

      this.currentModal.setContent(content);
      this.updateFooterButtons("error");

      this.currentModal.restoreFocusAfterRebuild(
        focusContext,
        document.getElementById("ai-error-heading"),
        { label: "enhancer error" },
      );

      // Announce error to screen reader users, deferred behind the focus land
      // per ordering A. See _announceAfterRebuild for why beside it is wrong.
      this._announceAfterRebuild(
        "notifyError",
        MathPixAIEnhancer.composeFailureLine(described.line),
      );

      logDebug("Modal updated to error state");
    }

    // ==========================================================================
    // APPLY / CANCEL
    // ==========================================================================

    /**
     * Apply enhanced content to the appropriate target via data provider.
     * Phase 8A: Delegates write-back to the active provider so both
     * resume mode and upload mode work without conditional logic here.
     */
    async applyEnhancement() {
      logInfo("Applying enhancement...");

      if (!this.enhancedMMD) {
        logWarn("No enhanced content to apply");
        return;
      }

      const run = this._quietRun;
      const provider = this.ensureDataProvider();
      if (!provider) {
        logError("No data provider available for apply");
        if (run) {
          run.line = "Cannot apply changes: no data provider";
        } else if (window.notifyError) {
          window.notifyError("Cannot apply changes: no data provider");
        }
        return;
      }

      try {
        // Build AI enhancement metadata for session tracking
        // Enables: AI sparkle icon in session loader, special ZIP filename
        const aiMetadata = {
          appliedAt: Date.now(),
          model: this.selectedModel || "unknown",
          linesAdded: this.diffStats?.addedLines || 0,
          linesRemoved: this.diffStats?.removedLines || 0,
          linesChanged: this.diffStats?.changedLines || 0,
          totalLines: this.diffStats?.totalLines || 0,
          cost: this.stats?.actualCost || 0,
          uncertaintyAnnotations: this.uncertaintyMetadata || [],
          // M-1r2: which correction prompt wrote this edit (identifier only, never the path)
          promptVersion: this.getPromptVersion().identifier,
          // M-5x: how many picture descriptions the correction put back (0 when none)
          descriptionsRestored: this.descriptionKeysRestored
            ? this.descriptionKeysRestored.size
            : 0,
        };

        // MS-16: a reply that changes nothing writes nothing: no undo step and no
        // mark. Its notes, slips and line ties are still recorded below.
        const unchanged = this.enhancedMMD === this.originalMMD;

        // Delegate write-back to provider
        if (!unchanged) {
          await provider.applyEnhancedMMD(this.enhancedMMD, aiMetadata);
        }

        // NS-1: the applied correction's notes go into the notes store, beside
        // (not instead of) aiMetadata.uncertaintyAnnotations above.
        // NS-3: the slips staged with them are recorded here too, and counted.
        const recordedSlips = this.recordStagedNotes();
        // LT-2b: the staged line ties are recorded here too (appliedLineTies).
        this.recordStagedLineTies();

        // Close modal
        this.closeModal();

        // Notify success — message varies by provider mode
        const appliedBase = unchanged
          ? NO_CHANGE_LINE
          : provider.mode === "resume"
            ? "AI enhancement applied."
            : "AI enhancement applied! Use the toggle to compare versions.";
        // EN-2: one line, one raise; the clause rides inside it.
        const shorterLine = this._shorterReplyWarn
          ? appliedBase + " " + SHORTER_REPLY_CLAUSE
          : appliedBase;
        // NS-3: the dialog's one line gains the slip sentence. The AI tab builds its own
        // clause from the store, so a quiet run's line stays as it was.
        const slipSentence = run ? "" : this.slipSentence(recordedSlips);
        const appliedLine = slipSentence ? shorterLine + " " + slipSentence : shorterLine;
        if (run) {
          run.applied = !unchanged;
          run.unchanged = unchanged;
          run.line = appliedLine;
        } else if (window.notifySuccess) {
          window.notifySuccess(appliedLine);
        }

        logInfo(
          "Enhancement applied successfully via " + provider.mode + " provider",
        );
      } catch (error) {
        logError("Failed to apply enhancement:", error);
        if (run) {
          run.line = "Failed to apply changes: " + error.message;
        } else if (window.notifyError) {
          window.notifyError("Failed to apply changes: " + error.message);
        }
      }
    }

    /**
     * S6-3b — the correction without its modal, for the AI tab.
     *
     * Does what Start Enhancement then Apply Changes do, through the same
     * `startEnhancement` and `applyEnhancement` and therefore the same guards
     * (the length nets, the 0.94 ratio, CR-1, CR-1c), but builds no modal and
     * raises nothing. The sentence the modal would have shown comes back as
     * `line`: the plain refusal sentence, or the applied sentence. The values
     * the form feeds (model, engine, multi-pass) are instance state loaded by
     * `loadEnhancerPreferences`, which the modal's own build also calls, so no
     * form is read here. Refuses to run under an open correction modal.
     *
     * @param {{apply?: boolean}} [options] apply the reply once it has passed
     * AT-2: when the reply was applied, `before` and `after` carry the two
     * texts the correction compared (null otherwise), so the AI tab can show
     * what changed through `renderDiffHighlighted`.
     *
     * @returns {Promise<{ran: boolean, applied: boolean, refused: boolean, line: string|null, before: string|null, after: string|null}>}
     */
    async runCorrection(options) {
      const outcome = {
        ran: false,
        applied: false,
        refused: false,
        preflight: false,
        line: null,
        before: null,
        after: null,
      };
      const finish = () => ({
        ran: outcome.ran,
        applied: outcome.applied,
        // MS-16: the reply was accepted and changed nothing
        unchanged: outcome.unchanged === true,
        cancelled: outcome.cancelled === true,
        refused: outcome.refused,
        notStarted: outcome.notStarted === true,
        line: outcome.line,
        before: outcome.before,
        after: outcome.after,
        // NS-3: whether the slip check ran, and how many slips it found; null when no check was attempted
        slipCheck: this._slipCheck
          ? {
              ran: this._slipCheck.ran === true,
              cancelled: this._slipCheck.cancelled === true,
              reason: this._slipCheck.reason || "",
              count: this._slipCheck.count || 0,
            }
          : null,
      });

      // LT-15: a box that has closed but is still held blocks nothing
      if (this.currentModal && !this.currentModal.isOpen) this.currentModal = null;
      const running = this.isProcessing || Boolean(this._quietRun);
      if (running || this.currentModal) {
        outcome.refused = true;
        outcome.notStarted = true;
        outcome.line = running ? ALREADY_RUNNING_LINE : BOX_OPEN_LINE;
        return finish();
      }

      if (!this.isEnhancementAvailable()) {
        outcome.refused = true;
        outcome.line = "AI Enhancement requires a PDF source with MMD content.";
        return finish();
      }

      // The same resets openModal performs before it builds the form.
      this.originalMMD = this.getCurrentMMD();
      this.enhancedMMD = "";
      this.lastError = null;
      this.pdfRendered = false;
      this.pdfDocument = null;
      this.currentPdfScale = 1;
      this.uncertaintyMetadata = [];
      this._stagedNotes = null; // NS-1: a new run starts with nothing staged
      this._slipCheck = null; // NS-3: and with no slip check read
      this.mmdCheckFindings = [];
      this.mmdConvertedNote = null;
      this.loadEnhancerPreferences();

      this._quietRun = outcome;
      // NS-3: the AI tab hears when the slip check starts, to say so in the correction's row
      outcome.onSlipCheck = options && typeof options.onSlipCheck === "function" ? options.onSlipCheck : null;
      this._cancelRequested = false;
      try {
        await this.startEnhancement();
        outcome.ran = !outcome.preflight;
        // RP-3d: a reply that arrived before the Cancel has set enhancedMMD; nothing is applied
        if (this._cancelRequested) {
          outcome.cancelled = true;
          outcome.ran = false;
          outcome.refused = false;
        } else if (!outcome.refused && options && options.apply === true) {
          if (this.enhancedMMD) {
            await this.applyEnhancement();
          } else {
            outcome.refused = true;
          }
        }
      } finally {
        this._quietRun = null;
        this._cancelRequested = false;
      }
      if (outcome.applied) {
        outcome.before = this.originalMMD;
        outcome.after = this.enhancedMMD;
      }
      return finish();
    }

    /**
     * RP-3d: Cancel a modal-free run (the AI tab). Aborts the request and sets
     * the flag runCorrection reads before applying, so the document is never
     * changed. No modal call. The embed's own "Request cancelled" line is
     * silenced on this instance for the length of the call, so the tab's one
     * spoken Cancel line is the only voice. Returns false when no run is active.
     * @returns {boolean}
     */
    cancelQuietRun() {
      if (!this._quietRun || this._cancelRequested) return false;
      this._cancelRequested = true;
      this.stopElapsedTimer();
      if (this.abortController && !this.abortController.signal.aborted) {
        this.abortController.abort();
      }
      const embed = this.embed;
      if (embed && typeof embed.cancelRequest === "function") {
        const ownAnnounce = Object.prototype.hasOwnProperty.call(embed, "announceToScreenReader");
        const savedAnnounce = embed.announceToScreenReader;
        const savedNotify = embed.showNotifications;
        embed.announceToScreenReader = () => {};
        embed.showNotifications = false;
        try {
          embed.cancelRequest("Cancelled from the AI tab");
        } finally {
          if (ownAnnounce) embed.announceToScreenReader = savedAnnounce;
          else delete embed.announceToScreenReader;
          embed.showNotifications = savedNotify;
        }
      }
      return true;
    }

    /**
     * Cancel ongoing enhancement or close modal
     */
    cancelEnhancement() {
      logInfo("Cancelling enhancement...");

      // Phase 7.3J: Stop elapsed timer immediately
      this.stopElapsedTimer();

      // Abort any in-progress request
      if (this.abortController) {
        this.abortController.abort();
      }

      // Cancel embed request if active
      if (this.embed && this.embed.cancelRequest) {
        this.embed.cancelRequest();
      }

      // Reset state
      this.isProcessing = false;
      this.updateButtonState();

      // Close modal
      this.closeModal();
    }

    /**
     * Close the current modal
     */
    closeModal() {
      if (this.currentModal) {
        this.currentModal.close();
        this.currentModal = null;
      }
    }

    // ==========================================================================
    // DOCUMENT ANALYSIS TAB (Phase 7.5F)
    // ==========================================================================

    /**
     * Populate the Document Analysis tab in resume mode (Phase 7.5F)
     *
     * Uses cached analysis from the last enhancement run if available,
     * otherwise runs fresh analysis on current MMD content and lines data.
     * Renders results into the pre-built HTML containers in tools.html.
     */
    populateDocumentAnalysisTab() {
      logInfo("Populating Document Analysis tab");

      const placeholder = document.getElementById(
        "resume-analysis-placeholder",
      );
      const structuralSection = document.getElementById(
        "resume-analysis-structural",
      );
      const semanticSection = document.getElementById(
        "resume-analysis-semantic",
      );
      const combinedSection = document.getElementById(
        "resume-analysis-combined",
      );

      if (!structuralSection || !semanticSection || !combinedSection) {
        logWarn("Document Analysis tab elements not found");
        return;
      }

      // Get or run structural analysis
      let structuralDisplay = null;
      try {
        const analyser = window.getMathPixMMDAnalyser?.();
        if (analyser) {
          const analysis =
            this.lastStructuralAnalysis ||
            analyser.analyse(this.getCurrentMMD());
          if (!this.lastStructuralAnalysis && analysis) {
            this.lastStructuralAnalysis = analysis;
          }
          structuralDisplay = analyser.formatForDisplay(analysis);
        }
      } catch (err) {
        logWarn("Structural analysis failed:", err.message);
      }

      // Get or run semantic analysis
      let semanticDisplay = null;
      try {
        const mapper = window.getMathPixSemanticMapper?.();
        if (mapper) {
          const linesData = this.getLinesData();
          const analysis =
            this.lastSemanticAnalysis || mapper.analyse(linesData);
          if (!this.lastSemanticAnalysis && analysis) {
            this.lastSemanticAnalysis = analysis;
          }
          semanticDisplay = mapper.formatForDisplay(analysis);
        }
      } catch (err) {
        logWarn("Semantic analysis failed:", err.message);
      }

      // Hide placeholder if we have any data
      const hasStructural = structuralDisplay?.summary?.totalLines > 0;
      const hasSemantic = semanticDisplay?.summary?.totalPages > 0;

      if (placeholder) {
        placeholder.hidden = hasStructural || hasSemantic;
      }

      // Populate structural section
      if (hasStructural) {
        structuralSection.hidden = false;
        const dl = document.getElementById("resume-analysis-structural-data");
        if (dl) {
          dl.innerHTML = this.buildStructuralDL(structuralDisplay.summary);
        }
      }

      // Populate semantic section
      if (hasSemantic) {
        semanticSection.hidden = false;
        const dl = document.getElementById("resume-analysis-semantic-data");
        if (dl) {
          dl.innerHTML = this.buildSemanticDL(semanticDisplay.summary);
        }
      }

      // Populate combined statistics
      if (hasStructural || hasSemantic) {
        combinedSection.hidden = false;
        const dl = document.getElementById("resume-analysis-combined-data");
        if (dl) {
          dl.innerHTML = this.buildCombinedDL(
            structuralDisplay,
            semanticDisplay,
          );
        }
      }

      // Populate SVG icons in the newly rendered content
      if (window.IconLibrary?.populateIcons) {
        window.IconLibrary.populateIcons();
      }
    }

    /**
     * Build definition list HTML for structural analysis data
     * @param {Object} summary - From analyser.formatForDisplay().summary
     * @returns {string} HTML for <dl> contents
     * @private
     */
    buildStructuralDL(summary) {
      const items = [];

      items.push(this.dlItem("Total lines", summary.totalLines));
      items.push(this.dlItem("Blank lines", summary.blankLines));

      if (summary.environments?.total > 0) {
        const envDetail = Object.entries(summary.environments.types || {})
          .map(([type, count]) => `${type} (${count})`)
          .join(", ");
        items.push(
          this.dlItem(
            "LaTeX environments",
            `${summary.environments.total}: ${envDetail}`,
          ),
        );
      } else {
        items.push(this.dlItem("LaTeX environments", "0"));
      }

      if (summary.headings?.total > 0) {
        const hdDetail = Object.entries(summary.headings.types || {})
          .map(([type, count]) => `${type} (${count})`)
          .join(", ");
        items.push(
          this.dlItem("Headings", `${summary.headings.total}: ${hdDetail}`),
        );
      } else {
        items.push(this.dlItem("Headings", "0"));
      }

      items.push(this.dlItem("Display math blocks", summary.displayMath || 0));
      items.push(
        this.dlItem("Inline math expressions", summary.inlineMath || 0),
      );

      const imgTotal = summary.images?.total || 0;
      if (imgTotal > 0) {
        items.push(
          this.dlItem(
            "Images",
            `${imgTotal} (${summary.images.withAlt} with alt text, ${summary.images.withoutAlt} without)`,
          ),
        );
      } else {
        items.push(this.dlItem("Images", "0"));
      }

      const latexTbl = summary.tables?.latex || 0;
      const mdTbl = summary.tables?.markdown || 0;
      if (latexTbl + mdTbl > 0) {
        items.push(
          this.dlItem(
            "Tables",
            `${latexTbl + mdTbl} (${latexTbl} LaTeX, ${mdTbl} markdown)`,
          ),
        );
      } else {
        items.push(this.dlItem("Tables", "0"));
      }

      if (summary.notationVariants > 0) {
        items.push(this.dlItem("Notation variants", summary.notationVariants));
      }
      if (summary.greekVariants > 0) {
        items.push(this.dlItem("Greek letter variants", summary.greekVariants));
      }
      if (summary.chemistry > 0) {
        items.push(this.dlItem("Chemistry constructs", summary.chemistry));
      }

      return items.join("");
    }

    /**
     * Build definition list HTML for semantic analysis data
     * @param {Object} summary - From mapper.formatForDisplay().summary
     * @returns {string} HTML for <dl> contents
     * @private
     */
    buildSemanticDL(summary) {
      const items = [];

      items.push(this.dlItem("Pages analysed", summary.totalPages));
      items.push(this.dlItem("Total OCR lines", summary.totalLines));

      const writingParts = [];
      if (summary.handwrittenPages > 0)
        writingParts.push(`${summary.handwrittenPages} handwritten`);
      if (summary.printedPages > 0)
        writingParts.push(`${summary.printedPages} printed`);
      if (summary.mixedPages > 0)
        writingParts.push(`${summary.mixedPages} mixed`);
      if (writingParts.length > 0) {
        items.push(this.dlItem("Page types", writingParts.join(", ")));
      }

      if (
        summary.meanConfidence !== null &&
        summary.meanConfidence !== undefined
      ) {
        const pct = (summary.meanConfidence * 100).toFixed(1);
        items.push(this.dlItem("Mean OCR confidence", `${pct}%`));
      }

      if (summary.lowConfidenceRegions > 0) {
        items.push(
          this.dlItem("Low-confidence regions", summary.lowConfidenceRegions),
        );
      }

      if (summary.diagramCount > 0) {
        items.push(this.dlItem("Diagrams detected", summary.diagramCount));
      }

      if (summary.tableCount > 0) {
        items.push(this.dlItem("Tables detected (OCR)", summary.tableCount));
      }

      return items.join("");
    }

    /**
     * Build definition list HTML for combined statistics
     * @param {Object|null} structuralDisplay - From analyser.formatForDisplay()
     * @param {Object|null} semanticDisplay - From mapper.formatForDisplay()
     * @returns {string} HTML for <dl> contents
     * @private
     */
    buildCombinedDL(structuralDisplay, semanticDisplay) {
      const items = [];

      // Count total features detected
      let featureCount = 0;
      const sSummary = structuralDisplay?.summary;
      const mSummary = semanticDisplay?.summary;

      if (sSummary) {
        featureCount += sSummary.environments?.total || 0;
        featureCount += sSummary.headings?.total || 0;
        featureCount += sSummary.images?.total || 0;
        featureCount += sSummary.displayMath || 0;
        featureCount += sSummary.inlineMath || 0;
        featureCount +=
          (sSummary.tables?.latex || 0) + (sSummary.tables?.markdown || 0);
        featureCount += sSummary.notationVariants || 0;
        featureCount += sSummary.chemistry || 0;
      }
      items.push(this.dlItem("Total structural features", featureCount));

      if (mSummary) {
        const semanticFeatures =
          (mSummary.lowConfidenceRegions || 0) +
          (mSummary.diagramCount || 0) +
          (mSummary.tableCount || 0);
        items.push(this.dlItem("Semantic features", semanticFeatures));
      }

      // Estimate token overhead
      let tokenOverhead = 0;
      try {
        const analyser = window.getMathPixMMDAnalyser?.();
        if (analyser && this.lastStructuralAnalysis) {
          const text =
            analyser.formatForPrompt(this.lastStructuralAnalysis) || "";
          tokenOverhead += Math.ceil(
            text.length / AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
          );
        }
        const mapper = window.getMathPixSemanticMapper?.();
        if (mapper && this.lastSemanticAnalysis) {
          const text = mapper.formatForPrompt(this.lastSemanticAnalysis) || "";
          tokenOverhead += Math.ceil(
            text.length / AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
          );
        }
      } catch (err) {
        logWarn("Token overhead calculation failed:", err.message);
      }
      items.push(
        this.dlItem(
          "Estimated prompt token overhead",
          `~${tokenOverhead} tokens`,
        ),
      );

      return items.join("");
    }

    /**
     * Build a single definition list item
     * @param {string} term - The <dt> text
     * @param {string|number} definition - The <dd> text
     * @returns {string} HTML for one <div class="stat-item"><dt>...<dd>...</div>
     * @private
     */
    dlItem(term, definition) {
      return `<div class="stat-item"><dt>${this.escapeHtml(String(term))}</dt><dd>${this.escapeHtml(String(definition))}</dd></div>`;
    }

    // ==========================================================================
    // UTILITIES
    // ==========================================================================

    /**
     * Escape HTML for safe display
     *
     * @param {string} text - Text to escape
     * @returns {string} Escaped text
     */
    escapeHtml(text) {
      if (!text) return "";
      const div = document.createElement("div");
      div.textContent = text;
      return div.innerHTML;
    }

    /**
     * Cleanup after enhancement (success or failure)
     */
    cleanup() {
      logDebug("Cleaning up...");

      // Phase 7.3K: Remove scroll sync listeners
      this.teardownScrollSync();

      // Phase 7.3J: Safety net — ensure elapsed timer is cleared
      this.stopElapsedTimer();

      // Clear embed instance
      if (this.embed) {
        if (this.embed.currentFile) {
          this.embed.currentFile = null;
          this.embed.currentFileBase64 = null;
          this.embed.currentFileAnalysis = null;
        }
        this.embed = null;
      }

      // Clear abort controller
      this.abortController = null;
    }

    /**
     * Load system prompt (for testing)
     *
     * @returns {Promise<string>} System prompt
     */
    async loadSystemPrompt() {
      if (!this.prompts) {
        await this.loadPromptConfig();
      }
      return this.buildSystemPrompt();
    }
  }

  // ============================================================================
  // SINGLETON PATTERN
  // ============================================================================

  let enhancerInstance = null;

  /**
   * Get or create singleton instance of MathPixAIEnhancer
   *
   * @returns {MathPixAIEnhancer} Singleton instance
   */
  function getMathPixAIEnhancer() {
    if (!enhancerInstance) {
      logDebug("Creating new MathPixAIEnhancer singleton instance");
      enhancerInstance = new MathPixAIEnhancer();

      // Initialise asynchronously
      enhancerInstance.init().catch((error) => {
        logError("Failed to initialise AI Enhancer:", error);
      });
    }
    return enhancerInstance;
  }

  // ============================================================================
  // GLOBAL EXPOSURE
  // ============================================================================

  // The failure-line composer, exposed as a STATIC. Both call sites go through
  // MathPixAIEnhancer.composeFailureLine rather than calling the module-scope
  // function directly, and that indirection is deliberate on two counts.
  //
  // It lets the guard rows assert WHICH refusal was spoken by reading the product
  // own composer instead of re-implementing the join — EA-L2 wrote that
  // expression out longhand in the suite and an inversion then deleted the trim
  // from the product without moving a single row, because the rows were testing
  // the suite own arithmetic.
  //
  // And it makes the composer REACHABLE TO AN INVERSION. Written the other way
  // round first, with the call sites on the closed-over function and the static a
  // mere alias, an inversion that replaced the static moved the suite expectation
  // and left the product untouched — three rows reddened and the one row written
  // to catch a doubled full stop stayed green. An unpatchable seam is an
  // unprovable one.
  MathPixAIEnhancer.composeFailureLine = composeFailureLine;

  /**
   * NS-1: which kind of note an entry of uncertaintyMetadata is, by its words.
   * The two long-division sentences and the unit-mend note (NC-3) are
   * `rewrite`; everything else the correction lifted is the AI's own `ai-note`.
   * Used by the notes store's feed and by the older-record reader.
   * @param {string} comment
   * @returns {"ai-note"|"rewrite"}
   */
  MathPixAIEnhancer.noteKindOf = function noteKindOf(comment) {
    return comment === LONGDIV_REWRITTEN_NOTE || comment === LONGDIV_REFUSED_NOTE ||
      window.MathPixUnitMend?.isNote(comment) === true ||
      window.MathPixSumsColumnMend?.isNote(comment) === true
      ? "rewrite"
      : "ai-note";
  };

  // RF-1: the absent-model refusal sentence and its predicate, published on the
  // same terms and for the same two reasons. The pre-flight and the send
  // boundary both read the STATICS, so one patch inverts the product and the
  // seam rows together, and the rows can assert the sentence BY IDENTITY rather
  // than by retyping a string that would then only ever agree with itself.
  MathPixAIEnhancer.ABSENT_MODEL_REFUSAL = ABSENT_MODEL_REFUSAL;
  MathPixAIEnhancer.isAbsentModelId = isAbsentModelId;

  // WL-1: the module-presence predicate, published on exactly the same terms.
  // BOTH the pre-flight and the send boundary read this static, so a single
  // patch reaches both rungs — which is what makes the inversion bind them
  // together rather than leaving one silently un-inverted.
  MathPixAIEnhancer._modelRegistryIsAbsent = _modelRegistryIsAbsent;

  // AW-13: the provider-body describer, published on the same terms and for
  // the same two reasons. showError calls the static, so one patch of it
  // inverts the product and the seam rows together.
  MathPixAIEnhancer.describeProviderFailure = describeProviderFailure;

  /** M-10br-2: the range's measured constants, so rows can pin them. */
  MathPixAIEnhancer.ESTIMATE_BOUNDS = ESTIMATE_BOUNDS;

  /** M-10bt-2: the trim's parser, sentence and loader spec, so rows can pin them. */
  MathPixAIEnhancer.parseProcessedPages = parseProcessedPages;
  MathPixAIEnhancer.describeAttachedPages = describeAttachedPages;
  MathPixAIEnhancer.PDF_LIB_LOADER = PDF_LIB_LOADER;

  // M-5y: the bare-fetch-failure describer and its two lines, published on the
  // same terms so the rows assert the sentences by identity and one patch of
  // the static inverts the send path and the rows together.
  MathPixAIEnhancer.describeFetchFailure = describeFetchFailure;
  MathPixAIEnhancer.PROXY_CUT_LINE = PROXY_CUT_LINE;
  MathPixAIEnhancer.SERVICE_UNREACHABLE_LINE = SERVICE_UNREACHABLE_LINE;
  MathPixAIEnhancer.PROXY_CUT_MIN_ELAPSED_MS = PROXY_CUT_MIN_ELAPSED_MS;
  MathPixAIEnhancer.ALREADY_RUNNING_LINE = ALREADY_RUNNING_LINE;
  MathPixAIEnhancer.BOX_OPEN_LINE = BOX_OPEN_LINE;

  // AW-16: the incomplete-reply predicate, published on the same terms and for
  // the same two reasons. startEnhancement calls the STATIC, so one patch of it
  // inverts the product and the seam rows together — an unpatchable seam is an
  // unprovable one.
  MathPixAIEnhancer.isIncompleteReply = isIncompleteReply;

  // AW-23: the provider-stop-signal predicate, published on the same terms and
  // for the same two reasons. startEnhancement and MathPixMultiPass both call
  // the STATIC, so one patch of it inverts the product and the seam rows
  // together.
  MathPixAIEnhancer.isProviderCutReply = isProviderCutReply;

  // CR-1: the lost-picture predicate and its sentence builder, published on the
  // same terms. startEnhancement calls the STATIC.
  MathPixAIEnhancer.findLostPictures = findLostPictures;
  MathPixAIEnhancer.extractPictureRefs = extractPictureRefs;
  MathPixAIEnhancer.composePicturesLostLine = composePicturesLostLine;
  MathPixAIEnhancer.findLostDescriptions = findLostDescriptions;
  // M-10ao: the page-marker guard, published on the same terms.
  MathPixAIEnhancer.findLostPageMarkers = findLostPageMarkers;
  MathPixAIEnhancer.PAGE_MARKER_LOST_MESSAGE = PAGE_MARKER_LOST_MESSAGE;
  // M-10bj-2: the added-mark warning's message, for the rows.
  MathPixAIEnhancer.ADDED_MARK_MESSAGE = ADDED_MARK_MESSAGE;
  MathPixAIEnhancer.restoreDescriptionBodies = restoreDescriptionBodies;
  MathPixAIEnhancer.rewriteLongDivisionStacks = rewriteLongDivisionStacks;
  MathPixAIEnhancer.LONGDIV_REFUSAL = LONGDIV_REFUSAL;
  MathPixAIEnhancer.betterQuoteLine = betterQuoteLine;
  MathPixAIEnhancer.composeDescriptionsLostLine = composeDescriptionsLostLine;

  /** The stop reasons that mean truncation, so a guard row can pin them. */
  MathPixAIEnhancer.PROVIDER_CUT_FINISH_REASONS = PROVIDER_CUT_FINISH_REASONS;

  /** The literal a person is shown and hears when a reply was cut. */
  MathPixAIEnhancer.INCOMPLETE_REPLY_LINE = INCOMPLETE_REPLY_LINE;

  /** M-10g: the correction's request limit and the reasoning-default list, so rows can pin them. */
  MathPixAIEnhancer.API_TIMEOUT_MS = AI_ENHANCER_CONFIG.API_TIMEOUT_MS;
  MathPixAIEnhancer.REASONING_DEFAULT_ON_MODELS = REASONING_DEFAULT_ON_MODELS;

  /** The two ratio values and the warn clause, so guard rows can pin them. */
  MathPixAIEnhancer.RATIO_REFUSE_FLOOR = RATIO_REFUSE_FLOOR;
  MathPixAIEnhancer.RATIO_WARN_BELOW = RATIO_WARN_BELOW;
  MathPixAIEnhancer.SHORTER_REPLY_CLAUSE = SHORTER_REPLY_CLAUSE;
  MathPixAIEnhancer.NO_CHANGE_LINE = NO_CHANGE_LINE;
  MathPixAIEnhancer.SLIP_CHECK = SLIP_CHECK; // NS-3: the slip check's words and settings, for the tab and for rows

  // ==========================================================================
  // DEV-ONLY CONSOLE HARNESS GATE
  // ==========================================================================
  // The console test harnesses below are reachable on a PRODUCTION page load,
  // and testAIEnhancerReasoning's part 2 sends a REAL billable request. They
  // are dev tooling, so they refuse unless the page is running in dev mode.

  /** The key the gated-harness loader in tools.html persists. */
  const DEV_FLAG_KEY = "dev-test-harnesses";

  /**
   * Mirrors the gated-harness loader in tools.html: ?dev=1 or ?test enables,
   * ?dev=0 disables outright, otherwise the persisted key decides. READ-ONLY —
   * that loader owns the write and this file must never set the key.
   *
   * location.search is consulted before the stored key on purpose: this file's
   * <script> runs at tools.html ~:19263 and the loader at ~:23377, so on a
   * FIRST ?dev=1 load the key has not been written yet and the persisted value
   * alone would refuse a legitimate dev load.
   *
   * @returns {boolean} whether dev harnesses are enabled for this page load
   */
  function devHarnessesEnabled() {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("dev") === "0") return false;
      if (params.has("dev") || params.has("test")) return true;
      return window.localStorage.getItem(DEV_FLAG_KEY) === "true";
    } catch (error) {
      // A blocked storage accessor must fail CLOSED. Throwing here would leave
      // a billable harness reachable on exactly the pages least able to say so.
      return false;
    }
  }

  /**
   * The gate every dev-only harness consults, held on an object so a seam test
   * can replace it and drive BOTH branches. Call sites must go through this
   * reference rather than calling devHarnessesEnabled() directly — the same
   * reason composeFailureLine is a static above: an unpatchable seam is an
   * unprovable one.
   */
  const devHarnessGate = { enabled: devHarnessesEnabled };
  MathPixAIEnhancer.devHarnessGate = devHarnessGate;

  /** The one refusal line, so the harnesses and their guard rows share it. */
  const DEV_ONLY_REFUSAL =
    "Dev-only console harness. Load tools.html?dev=1 to use it.";
  MathPixAIEnhancer.DEV_ONLY_REFUSAL = DEV_ONLY_REFUSAL;

  // CM-4: the one reader of the saved model choice, and the list it applies.
  MathPixAIEnhancer.readSavedModelChoice = readSavedModelChoice;
  MathPixAIEnhancer.AUTOMATIC_DEFAULT_MODELS = AUTOMATIC_DEFAULT_MODELS;

  window.MathPixAIEnhancer = MathPixAIEnhancer;
  window.getMathPixAIEnhancer = getMathPixAIEnhancer;

  // S6-3a: a READ-ONLY peek at the singleton. getMathPixAIEnhancer() CREATES
  // and initialises it, which the AI tab must not do merely to read the model
  // the person has chosen. Returns null until something has made the instance.
  window.peekMathPixAIEnhancer = () => enhancerInstance;

  // Global action functions for onclick handlers
  window.openAIEnhancementModal = () => {
    // LT-12: clear any stale upload provider so this dialog works on the open session
    enhancerInstance?.returnToOpenSession();
    enhancerInstance?.openModal();
  };
  window.startAIEnhancement = () => {
    // CK-D1: the dialog's Start re-reads the document before it sends, the
    // same reset runCorrection performs. The prompt preview is not rebuilt.
    // Not while a run is in flight: startEnhancement refuses that, and the
    // reset must not change the text an in-flight run is comparing against.
    if (enhancerInstance && !enhancerInstance.isProcessing) {
      enhancerInstance.originalMMD = enhancerInstance.getCurrentMMD();
      enhancerInstance.enhancedMMD = "";
    }
    return enhancerInstance?.startEnhancement();
  };
  window.cancelAIEnhancement = () => enhancerInstance?.cancelEnhancement();
  window.applyAIEnhancement = () => enhancerInstance?.applyEnhancement();
  window.toggleAIColumn = (columnId) =>
    enhancerInstance?.toggleColumn(columnId);

  // Phase 8A: Data provider management
  window.setAIDataProvider = (provider) =>
    enhancerInstance?.setDataProvider(provider);
  window.getAIDataProvider = () => enhancerInstance?.dataProvider || null;

  /**
   * Phase 8 (Conv AD): Open AI Enhancement modal from upload mode.
   *
   * Creates an upload data provider from the current controller state,
   * sets it on the enhancer, and opens the modal.
   *
   * Called by onclick on the #upload-ai-enhance-btn button.
   */
  window.openUploadAIEnhancementModal = async function () {
    logInfo("Opening AI Enhancement modal from upload mode");

    const controller = window.getMathPixController?.();
    if (!controller) {
      logError("Cannot open upload AI modal: MathPix controller not available");
      if (window.notifyError) {
        window.notifyError(
          "MathPix controller not available. Please try again.",
        );
      }
      return;
    }

    // Ensure enhancer singleton exists and is initialised
    const enhancer = getMathPixAIEnhancer();
    if (!enhancer) {
      logError("Cannot open upload AI modal: AI Enhancer not available");
      if (window.notifyError) {
        window.notifyError(
          "AI Enhancer failed to initialise. Please try again.",
        );
      }
      return;
    }

    // Await initialisation to ensure models are loaded
    try {
      await enhancer.init();
    } catch (initError) {
      logWarn("Enhancer init warning (may already be initialised):", initError);
    }

    // Create upload provider and set it
    try {
      const provider = window.createUploadDataProvider(controller);
      if (!provider || !window.isValidDataProvider(provider)) {
        logError("Failed to create valid upload data provider");
        if (window.notifyError) {
          window.notifyError("Failed to create data provider for this file.");
        }
        return;
      }

      enhancer.setDataProvider(provider);
      logInfo("Upload data provider set, opening modal");

      // Open the modal
      enhancer.openModal();
    } catch (error) {
      logError("Error opening upload AI Enhancement modal:", error);
      if (window.notifyError) {
        window.notifyError(`Failed to open AI Enhancement: ${error.message}`);
      }
    }
  };

  /**
   * Phase 8A: Integration test — verifies the enhancer delegates to the
   * data provider correctly in resume mode.
   *
   * Usage: window.testAIDataProviderIntegration()
   */
  window.testAIDataProviderIntegration = function () {
    // Reaches no billable send, but it is a console test harness on the same
    // production exposure — gated with its sibling rather than left behind.
    if (!devHarnessGate.enabled()) {
      logWarn(`testAIDataProviderIntegration: ${DEV_ONLY_REFUSAL}`);
      return;
    }

    const results = { passed: 0, failed: 0, errors: [] };

    function assert(condition, label) {
      if (condition) {
        results.passed++;
        console.log(`  \u2713 ${label}`);
      } else {
        results.failed++;
        results.errors.push(label);
        console.error(`  \u2717 ${label}`);
      }
    }

    console.log("=== AI DATA PROVIDER INTEGRATION TESTS ===\n");

    const e = enhancerInstance || getMathPixAIEnhancer();
    if (!e) {
      console.error("AI Enhancer not available. Switch to MathPix mode first.");
      return results;
    }

    // -----------------------------------------------------------------
    // 1. Provider infrastructure on enhancer
    // -----------------------------------------------------------------
    console.log("--- 1. Provider Infrastructure ---");

    assert("dataProvider" in e, "1.1 enhancer has dataProvider property");
    assert(
      typeof e.setDataProvider === "function",
      "1.2 enhancer has setDataProvider method",
    );
    assert(
      typeof e.ensureDataProvider === "function",
      "1.3 enhancer has ensureDataProvider method",
    );

    // -----------------------------------------------------------------
    // 2. Data method delegation
    // -----------------------------------------------------------------
    console.log("\n--- 2. Data Method Delegation ---");

    // Create a mock provider
    const mockProvider = {
      mode: "test",
      getMMDContent: () => "mock MMD from test provider",
      getSourcePDF: () => new Blob(["test"], { type: "application/pdf" }),
      getSourceFilename: () => "mock-test.pdf",
      getLinesData: () => ({ testPages: true }),
      getPageRangeContext: () => "mock page range context",
      isAvailable: () => true,
      applyEnhancedMMD: async () => {},
    };

    // Save current state
    const savedProvider = e.dataProvider;
    const savedRestorer = e.sessionRestorer;

    // Set mock provider
    e.setDataProvider(mockProvider);
    assert(
      e.dataProvider === mockProvider,
      "2.1 setDataProvider stores the provider",
    );
    assert(e.dataProvider.mode === "test", "2.2 Provider mode is 'test'");

    // Test delegation
    assert(
      e.getCurrentMMD() === "mock MMD from test provider",
      "2.3 getCurrentMMD delegates to provider",
    );
    assert(
      e.getSourcePDF() instanceof Blob,
      "2.4 getSourcePDF delegates to provider",
    );
    assert(
      e.getSourceFilename() === "mock-test.pdf",
      "2.5 getSourceFilename delegates to provider",
    );
    assert(
      e.getLinesData()?.testPages === true,
      "2.6 getLinesData delegates to provider",
    );
    assert(
      e.getPageRangeContext() === "mock page range context",
      "2.7 getPageRangeContext delegates to provider",
    );
    assert(
      e.isEnhancementAvailable() === true,
      "2.8 isEnhancementAvailable delegates to provider",
    );

    // -----------------------------------------------------------------
    // 3. Invalid provider rejection
    // -----------------------------------------------------------------
    console.log("\n--- 3. Invalid Provider Rejection ---");

    e.setDataProvider(mockProvider); // Reset to valid
    e.setDataProvider({ mode: "bad" }); // Invalid — should be rejected
    assert(
      e.dataProvider === mockProvider,
      "3.1 Invalid provider is rejected, previous provider retained",
    );

    // -----------------------------------------------------------------
    // 4. Provider clearing
    // -----------------------------------------------------------------
    console.log("\n--- 4. Provider Clearing ---");

    e.setDataProvider(null);
    assert(
      e.dataProvider === null,
      "4.1 setDataProvider(null) clears the provider",
    );

    // -----------------------------------------------------------------
    // 5. Auto-detect resume provider
    // -----------------------------------------------------------------
    console.log("\n--- 5. Auto-detect Resume Provider ---");

    e.dataProvider = null;
    e.sessionRestorer = null;

    // If getMathPixSessionRestorer is available, auto-detect should work
    const restorerAvailable =
      typeof window.getMathPixSessionRestorer === "function";
    const autoProvider = e.ensureDataProvider();

    if (restorerAvailable && autoProvider) {
      assert(
        autoProvider.mode === "resume",
        "5.1 Auto-detected provider is resume mode",
      );
      assert(
        e.dataProvider === autoProvider,
        "5.2 Auto-detected provider is cached on instance",
      );
    } else {
      console.log(
        "  \u2014 Skipping auto-detect tests (session restorer not available)",
      );
    }

    // -----------------------------------------------------------------
    // 6. Global access
    // -----------------------------------------------------------------
    console.log("\n--- 6. Global Access ---");

    e.setDataProvider(mockProvider);
    assert(
      typeof window.setAIDataProvider === "function",
      "6.1 window.setAIDataProvider exists",
    );
    assert(
      typeof window.getAIDataProvider === "function",
      "6.2 window.getAIDataProvider exists",
    );
    assert(
      window.getAIDataProvider() === mockProvider,
      "6.3 window.getAIDataProvider returns active provider",
    );

    // Restore original state
    e.dataProvider = savedProvider;
    e.sessionRestorer = savedRestorer;

    // -----------------------------------------------------------------
    // Summary
    // -----------------------------------------------------------------
    console.log(
      `\n=== RESULTS: ${results.passed} passed, ${results.failed} failed ===`,
    );
    if (results.errors.length > 0) {
      console.log("Failures:", results.errors);
    }
    return results;
  };

  // Diff toggle function (Phase 7.2E)
  window.toggleAIDiff = () => enhancerInstance?.toggleDiff();
  // Phase 7.5G: Prompt preview refresh and copy
  window.refreshPromptPreview = () => enhancerInstance?.populatePromptPreview();
  window.copyPromptPreview = () => enhancerInstance?.copyPromptToClipboard();
  // Scroll sync toggle function (Phase 7.3K)
  window.toggleAISync = () => enhancerInstance?.toggleScrollSync();

  // Phase 7.4: Model, advanced model, and engine change handlers
  window.handleAIModelChange = (modelId) =>
    enhancerInstance?.handleModelChange(modelId);
  window.handleAIAdvancedModelChange = (modelId) =>
    enhancerInstance?.handleAdvancedModelChange(modelId);
  window.handleAIEngineChange = (engine) =>
    enhancerInstance?.handleEngineChange(engine);
  window.handleAIReasoningChange = (enabled) =>
    enhancerInstance?.handleReasoningChange(enabled);
  window.handleAIMultiPassChange = (enabled) =>
    enhancerInstance?.handleMultiPassChange(enabled);

  // PDF control functions
  window.aiPdfZoom = (direction) => enhancerInstance?.handlePdfZoom(direction);
  window.aiPdfGoToPage = (page) => enhancerInstance?.goToPdfPage(page);

  // Preview skip link handler
  window.aiPreviewSkip = (event) => {
    event.preventDefault();
    const target = document.getElementById("ai-preview-skip-target");
    if (target) {
      target.focus();
    }
  };

  /**
   * Set scroll sync mode programmatically (Phase 7.3L)
   * @param {'mmd'|'all'} mode - 'mmd' for Original+Enhanced only, 'all' to include Preview
   */
  window.setAISyncMode = (mode) => {
    if (mode !== "mmd" && mode !== "all") {
      console.error("Invalid mode. Use 'mmd' or 'all'.");
      return;
    }
    const e = enhancerInstance;
    if (!e) {
      console.error("AI Enhancer not initialised");
      return;
    }
    e.scrollSyncMode = mode;
    // Re-attach listeners with new column set if sync is active
    if (e.syncScrollEnabled) {
      e.setupScrollSync();
    }
    e.saveColumnPreferences();
    console.log(`Scroll sync mode set to '${mode}'`);
  };

  // Diagnostic function for debugging freezes and large PDF issues
  window.diagnoseAIEnhancer = () => {
    const e = enhancerInstance;
    if (!e) {
      console.log("AI Enhancer not initialised yet");
      return;
    }

    const pdfBlob = e.getSourcePDF();
    const maxSize = AI_ENHANCER_CONFIG.MAX_PDF_SIZE_FOR_ENHANCEMENT;

    console.log("=== AI ENHANCER DIAGNOSIS ===");
    // Phase 7.4.1: Calculate what dynamic max_tokens would be for current MMD
    const currentMMD = e.getCurrentMMD();
    const currentMmdTokens = Math.ceil(
      (currentMMD?.length || 0) / AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
    );
    const currentModelCap = e.getModelMaxOutput(e.selectedModel);
    const currentScaled = Math.ceil(currentMmdTokens * 1.3);
    const currentDynamic = Math.min(
      Math.max(currentScaled, AI_ENHANCER_CONFIG.MAX_OUTPUT_TOKENS),
      currentModelCap,
    );

    console.log("Config:", {
      MAX_OUTPUT_TOKENS_DEFAULT: AI_ENHANCER_CONFIG.MAX_OUTPUT_TOKENS,
      dynamicMaxTokens: currentDynamic,
      dynamicReason:
        currentScaled > AI_ENHANCER_CONFIG.MAX_OUTPUT_TOKENS
          ? `Scaled (${currentMmdTokens} × 1.3 = ${currentScaled})`
          : `Floor applied (${currentScaled} < ${AI_ENHANCER_CONFIG.MAX_OUTPUT_TOKENS})`,
      modelOutputCap: currentModelCap,
      MAX_PDF_SIZE_MB: (maxSize / (1024 * 1024)).toFixed(0),
      API_TIMEOUT_MS: AI_ENHANCER_CONFIG.API_TIMEOUT_MS,
      API_TIMEOUT_MINUTES: (AI_ENHANCER_CONFIG.API_TIMEOUT_MS / 60000).toFixed(
        1,
      ),
      PDF_ENGINE: AI_ENHANCER_CONFIG.PDF_ENGINE,
    });
    console.log("State:", {
      isInitialised: e.isInitialised,
      isProcessing: e.isProcessing,
      currentStage: e.currentStage,
      selectedModel: e.selectedModel,
      selectedEngine: e.selectedEngine,
      lastError: e.lastError,
    });
    console.log("PDF Source:", {
      available: !!pdfBlob,
      sizeBytes: pdfBlob?.size || 0,
      sizeMB: pdfBlob ? (pdfBlob.size / (1024 * 1024)).toFixed(2) : "N/A",
      withinLimit: pdfBlob ? pdfBlob.size <= maxSize : "N/A",
      estimatedBase64MB: pdfBlob
        ? ((pdfBlob.size * 1.37) / (1024 * 1024)).toFixed(2)
        : "N/A",
    });
    console.log("MMD Content:", {
      available: !!e.getCurrentMMD(),
      lines: e.getCurrentMMD()?.split("\n").length || 0,
      chars: e.getCurrentMMD()?.length || 0,
      estimatedTokens: Math.ceil(
        (e.getCurrentMMD()?.length || 0) / AI_ENHANCER_CONFIG.CHARS_PER_TOKEN,
      ),
    });
    console.log("Embed:", {
      exists: !!e.embed,
      processing: e.embed?.processing,
      isStreaming: e.embed?.isStreaming,
      hasFile: !!e.embed?.currentFile,
      base64Length: e.embed?.currentFileBase64?.length || 0,
      base64MB: e.embed?.currentFileBase64
        ? (e.embed.currentFileBase64.length / (1024 * 1024)).toFixed(2)
        : "N/A",
      lastError: e.embed?.lastError?.message || null,
    });
    console.log("Abort Controller:", {
      active: !!e.abortController,
      aborted: e.abortController?.signal?.aborted || false,
    });
    console.log("Timing Log:", JSON.stringify(e.timingLog, null, 2));
    console.log("Stats:", JSON.stringify(e.stats, null, 2));
    console.log("=== END DIAGNOSIS ===");
  };

  // ==========================================================================
  // REASONING TESTS
  // ==========================================================================

  /**
   * Test AI Enhancer reasoning configuration
   * Part 1: Synthetic tests (no API call, instant)
   * Part 2: E2E test (sends a real lightweight request)
   *
   * Usage: await window.testAIEnhancerReasoning()
   */
  window.testAIEnhancerReasoning = async function () {
    // Part 2 below sends a REAL billable request. Refuse before anything runs.
    if (!devHarnessGate.enabled()) {
      logWarn(`testAIEnhancerReasoning: ${DEV_ONLY_REFUSAL}`);
      return;
    }

    const results = { passed: 0, failed: 0, errors: [] };

    function assert(condition, label) {
      if (condition) {
        results.passed++;
        console.log(`  ✓ ${label}`);
      } else {
        results.failed++;
        results.errors.push(label);
        console.error(`  ✗ ${label}`);
      }
    }

    // Ensure enhancer is available
    const e = enhancerInstance || getMathPixAIEnhancer();
    if (!e) {
      console.error("AI Enhancer not available. Switch to MathPix mode first.");
      return;
    }

    // Wait for init if needed
    if (!e.isInitialised) {
      console.log("Waiting for AI Enhancer to initialise...");
      await e.init().catch(() => {});
    }

    console.log("=== AI ENHANCER REASONING TESTS ===\n");

    // ------------------------------------------------------------------
    // PART 1: Synthetic tests (no API call)
    // ------------------------------------------------------------------
    console.log("--- Part 1: Configuration Tests ---");

    // 1.1 Constructor default
    assert(
      e.reasoningEnabled === false || e.reasoningEnabled === true,
      "1.1 reasoningEnabled property exists on instance",
    );

    // 1.2 buildReasoningConfig — disabled
    const savedState = e.reasoningEnabled;
    const savedChosen = e.reasoningChosen; // M-10g: restored with savedState
    const savedModel = e.selectedModel;

    e.reasoningEnabled = false;
    const disabledConfig = e.buildReasoningConfig();
    assert(
      disabledConfig.enabled === false,
      "1.2 buildReasoningConfig returns { enabled: false } when reasoning off",
    );

    // 1.3 buildReasoningConfig — Opus 4.6 (adaptive)
    e.reasoningEnabled = true;
    e.selectedModel = "anthropic/claude-opus-4.6";
    const opusConfig = e.buildReasoningConfig();
    assert(opusConfig.enabled === true, "1.3a Opus 4.6: reasoning enabled");
    assert(
      opusConfig.effort === undefined || opusConfig.effort === null,
      "1.3b Opus 4.6: no effort (adaptive mode)",
    );
    assert(
      opusConfig.max_tokens === undefined || opusConfig.max_tokens === null,
      "1.3c Opus 4.6: no max_tokens (adaptive mode)",
    );

    // 1.4 buildReasoningConfig — Sonnet 4.5 (effort-based)
    e.selectedModel = "anthropic/claude-sonnet-4.5";
    const sonnetConfig = e.buildReasoningConfig();
    assert(sonnetConfig.enabled === true, "1.4a Sonnet 4.5: reasoning enabled");
    assert(sonnetConfig.effort === "high", "1.4b Sonnet 4.5: effort is 'high'");

    // 1.5 buildReasoningConfig — Haiku (effort-based)
    e.selectedModel = "anthropic/claude-haiku-4.5";
    const haikuConfig = e.buildReasoningConfig();
    assert(
      haikuConfig.enabled === true && haikuConfig.effort === "high",
      "1.5 Haiku: reasoning enabled with effort 'high'",
    );

    // 1.6 getReasoningHelpText — model-aware
    const opusHelp = e.getReasoningHelpText("anthropic/claude-opus-4.6");
    assert(
      opusHelp.toLowerCase().includes("adaptive"),
      "1.6a Help text for Opus mentions 'adaptive'",
    );

    const sonnetHelp = e.getReasoningHelpText("anthropic/claude-sonnet-4.5");
    assert(
      sonnetHelp.toLowerCase().includes("effort"),
      "1.6b Help text for Sonnet mentions 'effort'",
    );

    const haikuHelp = e.getReasoningHelpText("anthropic/claude-haiku-4.5");
    assert(
      haikuHelp.toLowerCase().includes("effort"),
      "1.6c Help text for Haiku mentions 'effort'",
    );

    // 1.7 getModelKeyById helper
    assert(
      e.getModelKeyById("anthropic/claude-opus-4.6") === "opus",
      "1.7a getModelKeyById finds 'opus'",
    );
    // AW-22 re-pointed this row from haiku to fable: haiku left the prompts
    // JSON with this parcel, so getModelKeyById can no longer resolve a key
    // for it. NOTE 1.7a and the sonnet rows below still name ids this JSON
    // has not carried since before AW-22 (opus-4.6, sonnet-4.5); those were
    // ALREADY failing and are deliberately NOT repaired here.
    assert(
      e.getModelKeyById("anthropic/claude-fable-5") === "fable",
      "1.7b getModelKeyById finds 'fable'",
    );
    assert(
      e.getModelKeyById("unknown/model-xyz") === null,
      "1.7c getModelKeyById returns null for unknown model",
    );

    // 1.8 Preferences round-trip. M-10g amended: a tick the person made is a
    // choice, so the round-trip is run as one (an unchosen true saves as false).
    e.reasoningEnabled = true;
    e.reasoningChosen = true;
    e.saveEnhancerPreferences();
    const savedPrefs = JSON.parse(
      localStorage.getItem(e.enhancerPrefsKey) || "{}",
    );
    assert(
      savedPrefs.reasoning === true,
      "1.8a Preferences save includes reasoning: true",
    );

    e.reasoningEnabled = false;
    e.loadEnhancerPreferences();
    assert(
      e.reasoningEnabled === true,
      "1.8b Preferences load restores reasoning: true",
    );

    // 1.9 JSON model definitions include reasoning fields
    const opusDef = e.models?.opus;
    assert(
      opusDef?.supportsReasoning === true,
      "1.9a opus model definition has supportsReasoning: true",
    );
    assert(
      opusDef?.reasoningMode === "adaptive",
      "1.9b opus model definition has reasoningMode: 'adaptive'",
    );

    const sonnetDef = e.models?.sonnet;
    assert(
      sonnetDef?.supportsReasoning === true,
      "1.9c sonnet model definition has supportsReasoning: true",
    );
    assert(
      sonnetDef?.reasoningMode === "effort",
      "1.9d sonnet model definition has reasoningMode: 'effort'",
    );

    // AW-22 re-pointed this pair from haiku to fable for the same reason as
    // 1.7b: haiku is no longer a prompts-JSON entry, so e.models.haiku is
    // undefined and both rows would report a missing definition as a missing
    // reasoning field.
    const fableDef = e.models?.fable;
    assert(
      fableDef?.supportsReasoning === true,
      "1.9e fable model definition has supportsReasoning: true",
    );
    assert(
      fableDef?.reasoningMode === "effort",
      "1.9f fable model definition has reasoningMode: 'effort'",
    );

    // Restore original state
    e.reasoningEnabled = savedState;
    e.reasoningChosen = savedChosen;
    e.selectedModel = savedModel;
    e.saveEnhancerPreferences();

    // ------------------------------------------------------------------
    // PART 2: E2E test — real API request with reasoning
    // ------------------------------------------------------------------
    console.log("\n--- Part 2: E2E Reasoning Request ---");
    console.log("Sending a lightweight request to verify reasoning is sent...");

    // Check OpenRouterEmbed is available
    if (typeof OpenRouterEmbed === "undefined") {
      console.warn("⚠ OpenRouterEmbed not loaded — skipping E2E test.");
      console.log(
        `\n=== RESULTS: ${results.passed} passed, ${results.failed} failed (E2E skipped) ===`,
      );
      if (results.errors.length > 0) {
        console.log("Failures:", results.errors);
      }
      return results;
    }

    // Create a temporary container
    const tempContainer = document.createElement("div");
    tempContainer.id = "ai-reasoning-test-" + Date.now();
    tempContainer.style.display = "none";
    tempContainer.setAttribute("aria-hidden", "true");
    document.body.appendChild(tempContainer);

    try {
      // Use Sonnet for the E2E test — it supports effort-based reasoning
      // and is cheaper than Opus
      //
      // ⚠ max_tokens: 100 WITH effort: "high" IS A KNOWN TRAP, and this test may return an
      // EMPTY reply for that reason alone rather than because reasoning is broken.
      //
      // Reasoning tokens are drawn from the SAME completion allowance as the visible answer,
      // so a small cap can be spent entirely on thinking: the request then comes back
      // HTTP 200 with empty content and finish_reason "length". Measured 9 September 2026
      // across 23 models whose reasoning cannot be disabled, at a cap of 16: THIRTEEN
      // returned empty, including openai/gpt-5-nano, gpt-5-mini, gpt-5-pro,
      // deepseek/deepseek-r1 and google/gemini-3.1-pro-preview. Re-run at 800 tokens, every
      // one of them answered correctly — qwen/qwen3-next-80b-a3b-thinking spent 160
      // reasoning tokens to produce a single word. The models were fine; the cap was not.
      //
      // 100 with effort "high" is closer to that failing regime than to a realistic budget.
      // Shipped paths are unaffected — openrouter-embed defaults to 2,000, js/config.js to
      // 4,096 and AI_ENHANCER_CONFIG.MAX_OUTPUT_TOKENS to 32,768 — so this is a property of
      // THIS dev-only harness, not of the product.
      //
      // If part 2 fails or the reply is empty, RAISE THE CAP AND RE-RUN BEFORE CONCLUDING
      // ANYTHING. An empty reply here is not evidence that reasoning is unconfigured; it is
      // consistent with reasoning working perfectly and having nowhere left to write.
      // Background and the measurement: .claude/model-add/README.md finding 10.
      const testEmbed = new OpenRouterEmbed({
        containerId: tempContainer.id,
        model: "anthropic/claude-sonnet-4.5",
        max_tokens: 100,
        temperature: 0,
        reasoning: { enabled: true, effort: "high" },
        showNotifications: false,
      });

      // 2.1 Verify reasoning was configured on the embed instance
      assert(
        testEmbed.isReasoningEnabled() === true,
        "2.1 Embed instance reports reasoning enabled",
      );

      const embedConfig = testEmbed.getReasoningConfig();
      assert(
        embedConfig.enabled === true && embedConfig.effort === "high",
        "2.2 Embed reasoning config: enabled=true, effort=high",
      );

      // 2.3 Send a minimal request
      console.log(
        "  → Sending request with reasoning: { enabled: true, effort: 'high' }...",
      );
      const response = await testEmbed.sendRequest(
        "What is 2 + 2? Reply with just the number.",
      );

      assert(
        response && response.text,
        "2.3 Response received with text content",
      );
      console.log(
        `  → Response: "${(response.text || "").trim().substring(0, 80)}"`,
      );

      // 2.4 Verify reasoning was still active on embed after request completed
      // (Debug payload doesn't expose the reasoning param directly,
      //  so we verify the embed's own state survived the request lifecycle)
      assert(
        testEmbed.isReasoningEnabled() === true,
        "2.4 Reasoning still enabled on embed after request completed",
      );

      // 2.5 Check token usage (reasoning tokens may appear separately)
      const tokens = response.metadata?.tokens || {};
      console.log("  → Token usage:", tokens);
      const totalTokens = tokens.total_tokens || tokens.total || 0;
      assert(totalTokens > 0, "2.5 Token usage reported (total_tokens > 0)");
    } catch (error) {
      results.failed++;
      results.errors.push("E2E request: " + error.message);
      console.error("  ✗ E2E request failed:", error.message);
    } finally {
      tempContainer.remove();
    }

    // ------------------------------------------------------------------
    // SUMMARY
    // ------------------------------------------------------------------
    console.log(
      `\n=== RESULTS: ${results.passed} passed, ${results.failed} failed ===`,
    );
    if (results.errors.length > 0) {
      console.log("Failures:", results.errors);
    }
    return results;
  };
})();
