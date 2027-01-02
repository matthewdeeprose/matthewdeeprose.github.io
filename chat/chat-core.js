/**
 * Unified Chat Tool — Stage 3 step 5a-ii (rich-render wiring in postGeneration)
 *
 * Duplicates Local Chat's send path, scoped entirely to the Chat tool. This file
 * drives window.ChatState ONLY — it never calls any window.LocalChat* /
 * window.localChat* global and never touches window.LocalChatState.
 *
 * It reuses the single engine handle that chat/chat.js already built in
 * buildEngineHandle (stored on S.embed). Before each send it sets that embed's
 * instance properties for the turn — crucially embed.model = S.currentModel, the
 * FULL chosen id (local/…, an OpenRouter id like anthropic/…, or azure-openai/…),
 * which is what lets the embed route cross-provider. It does NOT construct a
 * second embed and does NOT re-prefix the model the way Local Chat does.
 *
 * Bubble creation is intentionally minimal and inline for this step; it reuses
 * Local Chat's CLASS names (local-chat-bubble, -user, -assistant, local-chat-typing)
 * so the richer messages module in step 3 can supersede it without a CSS change.
 *
 * Loads AFTER chat/chat.js so window.ChatState and the engine handle exist.
 *
 * @version 0.4.0 — step 5b-iii: standing Clear-conversation button + the
 *                   conversation-state UI seam (updateConversationUI) — the one
 *                   place conversation-dependent controls are enabled/disabled.
 *                   Today the seam owns exactly one control (the clear button);
 *                   parity controls (sliders, regenerate, history) hook in here
 *                   later instead of toggling inline.
 *                   step 5b-ii: wire persistence into the lifecycle — restore the
 *                   saved session (and show the restore banner) on init, and save
 *                   the session at the end of postGeneration so each completed
 *                   assistant turn (with its model + providerId) is persisted
 */
(function () {
  "use strict";

  // ── Logging configuration ───────────────────────────────────────────────
  const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 };
  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  // Tokens held back beyond the answer reservation, to absorb the estimator's
  // approximation and any slack in a copied/borrowed context limit. Tunable.
  const BUDGET_SAFETY_MARGIN = 512;
  // Answer-room reservation used only if the embed exposes no numeric max_tokens;
  // matches the embed's own default so behaviour stays consistent if it fires.
  const DEFAULT_ANSWER_RESERVATION = 2000;
  // Flat per-image token allowance added by applyTokenWindow for each image part
  // in the payload (Unified Chat attachments, checkpoint 1). Deliberately
  // CONSERVATIVE: real vision billing ranges from ~85 tokens (low detail) to
  // ~1.5k+ (high detail) depending on model and resolution, and the exact figure
  // is not known at window time. Over-estimating only trims the payload more
  // aggressively — it never causes an over-send — so a generous flat value keeps
  // an image-bearing turn from overflowing the context window. This lives in the
  // pure window function (not only the token estimator) so it still applies when
  // ChatBudgetTests inject their own estimate; it is additive and ZERO for
  // text-only threads, so those tests are unaffected.
  const IMAGE_TOKEN_ESTIMATE = 1600;

  // Answer length follows the model (parcel H-20). The slider and number entry
  // top out at the smaller of this ceiling and the model's own published output
  // limit (js/model-output-budget.js). A model nobody knows keeps today's 4,096,
  // and so does every on-device model, whose limits the resolver does not know.
  const CHAT_OUTPUT_CEILING = 32000;
  const CHAT_OUTPUT_FALLBACK = 4096;
  const LOCAL_MODEL_PREFIX = "local/";
  const LOCAL_OUTPUT_CEILING = 4096;
  // Chat's own list of Foundry output limits (parcel P12). The resolver knows no
  // Foundry ceiling, so these ids would stop at 4,096. The seven numbers are
  // Microsoft's published maximum output (REGISTER item 10, R10c, Microsoft Learn
  // model table, read 29 Oct 2026). grok-4.7 has no published output cap (one
  // 500,000 window shared by input and output), so it takes Chat's own ceiling.
  // The resolver is shared with other tools and is not changed. Passed as its
  // `fallback`, so the slider tops out at the smaller of this and CHAT_OUTPUT_CEILING.
  const FOUNDRY_PUBLISHED_OUTPUT = 128000;
  const FOUNDRY_OUTPUT_LIMIT = Object.freeze({
    "azure-openai/gpt-6-sol": FOUNDRY_PUBLISHED_OUTPUT,
    "azure-openai/gpt-6-luna": FOUNDRY_PUBLISHED_OUTPUT,
    "azure-openai/gpt-6.1-sol": FOUNDRY_PUBLISHED_OUTPUT,
    "azure-openai/gpt-5.6-sol": FOUNDRY_PUBLISHED_OUTPUT,
    "azure-openai/gpt-5.6-terra": FOUNDRY_PUBLISHED_OUTPUT,
    "azure-openai/gpt-5.4-mini": FOUNDRY_PUBLISHED_OUTPUT,
    "azure-openai/gpt-5": FOUNDRY_PUBLISHED_OUTPUT,
    "azure-openai/grok-4.7": CHAT_OUTPUT_CEILING,
    // Parcel P22c-2: the seven Responses models whose adapter raises a small cap to
    // 16,000. None carries a registered limit, so each takes Microsoft's published
    // Max Output Tokens (128,000) from its own row on Microsoft Learn's "Foundry
    // Models sold by Azure" page (ms.date 2026-09-21, updated 2026-10-29; read
    // 13 Nov 2026; rows quoted in .claude/measurements/da-p22c-2-responses-floor/).
    "azure-responses/gpt-5-pro": FOUNDRY_PUBLISHED_OUTPUT,
    "azure-responses/gpt-5-codex": FOUNDRY_PUBLISHED_OUTPUT,
    "azure-responses/gpt-5.1-codex": FOUNDRY_PUBLISHED_OUTPUT,
    "azure-responses/gpt-5.1-codex-mini": FOUNDRY_PUBLISHED_OUTPUT,
    "azure-responses/gpt-5.2-codex": FOUNDRY_PUBLISHED_OUTPUT,
    "azure-responses/gpt-5.4-pro": FOUNDRY_PUBLISHED_OUTPUT,
    "azure-responses/gpt-5.1-codex-max": FOUNDRY_PUBLISHED_OUTPUT,
  });

  // Answer room for the Foundry thinking models (parcel 16b). These models spend
  // part of max_tokens on reasoning before the answer, so at the 1,024 default
  // many replies came back empty or cut off (parcel 16: gpt-5-nano 18 of 20,
  // gpt-5 13, Kimi 15, o4-mini 7, gpt-5-mini 3). Each figure is the smallest
  // tested cap with no cut-off (8,000 for nano and gpt-5; 4,000 for the others),
  // snapped UP to a slider step (8,192 and 4,096). gpt-5.5, gpt-5.6-luna and
  // gpt-5.6-sol are UNTESTED above 1,024 (16 lost 4 of 90 replies there; parcel
  // 16d measures); 4,096 is a precaution for them. Foundry ids have no entry in
  // the generated output ceilings, so modelOutputMax lifts the slider to these.
  const DEFAULT_ANSWER_ROOM = 1024;
  const FOUNDRY_ANSWER_ROOM = Object.freeze({
    "azure-openai/gpt-5": 8192,
    "azure-openai/gpt-5-nano": 8192,
    "azure-openai/gpt-5-mini": 4096,
    "azure-openai/o4-mini": 4096,
    "azure-openai/Kimi-K2.5": 4096,
    "azure-openai/gpt-5.5": 4096,
    "azure-openai/gpt-5.6-luna": 4096,
    "azure-openai/gpt-5.6-sol": 4096,
  });
  // Answer room for OpenRouter's thinking models (parcel 16f, from parcel 16e's
  // 130 replies per cap: 63 came back empty or cut at Chat's 1,024; 4,096 cleared
  // 59 and 8,192 all 63). Every OpenRouter model Chat counts as a reasoning model
  // starts at 4,096, so new models are covered without a list. Three needed 8,192
  // in 16e: gpt-5-nano (2 prompts), gpt-5 (1) and qwen3.7-flash (1). Foundry and
  // on-device ids never take this rule: the two providers are separate streams.
  const OPENROUTER_REASONING_ANSWER_ROOM = 4096;
  const OPENROUTER_ANSWER_ROOM_HIGH = Object.freeze([
    "openai/gpt-5-nano",
    "openai/gpt-5",
    "qwen/qwen3.7-flash",
  ]);
  const FOUNDRY_ID_PREFIX = "azure-";
  const isNonOpenRouterId = (model) =>
    model.indexOf(FOUNDRY_ID_PREFIX) === 0 || model.indexOf(LOCAL_MODEL_PREFIX) === 0;
  // Chat's own test for a reasoning model (chat-chips.js), read at call time;
  // false when the selector is missing. A saved chat is restored on DOMContentLoaded,
  // before the picker has built its list, so Chat has no entry yet: fall back to the
  // registry entry, as chat.js does.
  function countsAsReasoning(model) {
    const chat = window.Chat;
    const selector = window.EmbedModelSelector;
    if (!selector || typeof selector._modelHasCapabilities !== "function") return false;
    let entry =
      chat && typeof chat.getModelEntry === "function" ? chat.getModelEntry(model) : null;
    if (!entry && window.modelRegistry && typeof window.modelRegistry.getModel === "function") {
      entry = window.modelRegistry.getModel(model, true);
    }
    return !!entry && selector._modelHasCapabilities(entry, ["reasoning"]);
  }
  // The answer length a model starts with: the Foundry table, else the OpenRouter
  // rule, else the 1,024 default.
  function tableAnswerRoomFor(model) {
    if (!model) return DEFAULT_ANSWER_ROOM;
    if (FOUNDRY_ANSWER_ROOM[model]) return FOUNDRY_ANSWER_ROOM[model];
    if (isNonOpenRouterId(model)) return DEFAULT_ANSWER_ROOM;
    if (OPENROUTER_ANSWER_ROOM_HIGH.indexOf(model) !== -1) return 8192;
    if (countsAsReasoning(model)) return OPENROUTER_REASONING_ANSWER_ROOM;
    return DEFAULT_ANSWER_ROOM;
  }
  // Parcel 15f: while the default prompt is in the system box, a model starts with
  // at least 4,096. Parcel 15e part B: with that prompt 0 of 95 explain replies was
  // cut at 4,096 (longest 2,016 tokens), against 10 of 80 cut at 1,024. Models
  // already higher keep their start. The rule follows the prompt, not the provider;
  // on-device models never take it.
  const DEFAULT_PROMPT_ANSWER_ROOM = 4096;
  function answerRoomFor(model) {
    const base = tableAnswerRoomFor(model);
    if (!model || model.indexOf(LOCAL_MODEL_PREFIX) === 0) return base;
    const systemBox = S.els ? S.els.systemInput : null;
    const promptRoom =
      systemBox && systemBox.value === FOUNDRY_DEFAULT_SYSTEM_PROMPT
        ? Math.max(base, DEFAULT_PROMPT_ANSWER_ROOM)
        : base;
    return Math.max(promptRoom, fileAnswerRoomFor(model));
  }
  // Parcel P8b: with a file in the conversation a model starts at 8,192 (owner,
  // 28 Oct 2026: "Default: 8,192 while a file is in the conversation"; R10b found
  // no cut-off at 1,024 to 16,384 for a 3,750-token document, a long answer was
  // not measured). Never more than a quarter of the model's context, because the
  // answer reservation comes out of the context before the thread is windowed, so
  // a large reservation on a small model would drop earlier turns and the file
  // sooner. Aligned DOWN to a slider step; never below today's rule (the caller
  // takes the larger); no raise when the context is not a positive finite number.
  // Parcel P12: a Foundry model starts at 16,384 with a file (owner, 29 Oct 2026;
  // R10d: all six tested finished a detailed answer at 16,384, two were still cut
  // at 8,192). Same guards. OpenRouter and on-device ids keep 8,192.
  const FILE_ANSWER_ROOM = 8192;
  const FOUNDRY_FILE_ANSWER_ROOM = 16384;
  const FILE_ANSWER_ROOM_CONTEXT_SHARE = 0.25;
  const FILE_PART_TYPES = Object.freeze(["document", "file", "image_url"]);
  // A file is in the conversation when one is held in the attach box or a live
  // turn still carries a file part. A turn restored from a saved session keeps only
  // a byte-free reference (no `type`), so it does not count: the next send carries
  // no file.
  function conversationHoldsFile() {
    const attach = window.ChatAttach;
    if (attach && typeof attach.hasAttachment === "function" && attach.hasAttachment()) {
      return true;
    }
    return S.messages.some(function (m) {
      return (
        m &&
        Array.isArray(m.content) &&
        m.content.some(function (p) {
          return p && FILE_PART_TYPES.indexOf(p.type) !== -1;
        })
      );
    });
  }
  function fileAnswerRoomFor(model) {
    if (!model || model.indexOf(LOCAL_MODEL_PREFIX) === 0) return 0;
    if (!conversationHoldsFile()) return 0;
    const context = window.Chat ? window.Chat.getContextLimit(model) : NaN;
    if (!(Number.isFinite(context) && context > 0)) return 0;
    const room = model.indexOf(FOUNDRY_ID_PREFIX) === 0 ? FOUNDRY_FILE_ANSWER_ROOM : FILE_ANSWER_ROOM;
    const wanted = Math.min(room, Math.floor(context * FILE_ANSWER_ROOM_CONTEXT_SHARE));
    const r = maxTokenRange();
    if (wanted < r.min) return 0;
    return r.min + Math.floor((wanted - r.min) / r.step) * r.step;
  }
  // Parcel P22b: true once the person has set the answer length themselves (slider,
  // number field or a preset), and only then. Set by those three handlers and by
  // nothing else: not setMaxTokens, not the load-time sync, not applyModelTokenRange.
  // The value is never inferred from the number, so a person who chooses exactly
  // the default (1,024) or exactly the model's start is still believed.
  let answerLengthChosenByPerson = false;
  const FINISH_REASON_LENGTH = "length";
  // One sentence on screen and in the ear, per the announcement rules: the
  // refusal goes through the toast (which announces once), the cut-off line is
  // announced INSTEAD of "Response ready.", never beside it.
  const TOO_LONG_REFUSAL =
    "That message is too long for this model's context window. Shorten it or choose a model with a larger context.";
  const INCOMPLETE_ANNOUNCEMENT =
    "Response incomplete: the model stopped at its length limit.";
  const INCOMPLETE_NOTE =
    "This answer stopped at the model’s length limit, so the end is missing. Raise “Maximum response length” in the Parameters panel to allow a longer answer.";

  // Default caption sent when a PDF is attached without a typed caption — the
  // embed core rejects an empty prompt, so a caption-less PDF send needs one.
  const DEFAULT_ATTACHMENT_CAPTION = "Please review the attached file";
  // Replaces an earlier image or PDF part the CURRENT model cannot read (REGISTER item 2).
  const IMAGE_HISTORY_NOTE =
    "[An image was attached here. The current model cannot read images, so it was not sent.]";
  const PDF_HISTORY_NOTE =
    "[A PDF was attached here. The current model cannot read PDFs, so it was not sent.]";

  // Plain-language error text for the HTTP statuses the Foundry proxy actually
  // returns for a sign-in problem. Keyed by NUMERIC status; postError checks
  // `typeof error.status === "number"` BEFORE looking a key up here, because a
  // property access coerces its key to a string and a string "401" would
  // otherwise match this map exactly as a real 401 does.
  //
  // 403 DELIBERATELY DOES NOT SUGGEST SIGNING IN AGAIN. A 403 means the account
  // signed in successfully and is not permitted to use the service, so another
  // sign-in cannot change the outcome. Sending somebody round that loop — sign
  // out, sign in, fail identically — is worse than saying nothing, because it
  // costs them time and implies the fault is theirs to fix. Do not "improve"
  // this wording by adding a next step it does not have.
  const ERROR_TEXT_BY_STATUS = Object.freeze({
    401: "Your sign-in has expired. Sign in again to continue, then send your message.",
    403: "Your account is not permitted to use this service.",
    503: "The service could not check your sign-in just now. Please try again shortly.",
  });

  // The named Entra scope the Foundry providers ask for. Matches ENTRA_SCOPE_NAME
  // in openrouter-embed/providers/azure-openai-v1.js and -responses.js, and a key
  // of SCOPES in auth/entra-auth.js. One access token carries one audience, so
  // this must stay the Foundry scope and never be widened.
  const ENTRA_SCOPE_NAME = "foundry";

  // What a screen reader hears when the failure carries no status we recognise.
  // The bubble still shows the raw provider message (unchanged from before), but
  // that text can run to a full HTTP body and is not worth speaking — so the
  // announcement stays the short sentence the two call sites used to say.
  const GENERIC_ERROR_ANNOUNCEMENT = "Error generating response.";

  // What a press of Send says when no model is chosen (parcel 55). Shown and
  // spoken once per press, by the toast alone.
  const NO_MODEL_REFUSAL = "Nothing was sent: no model is chosen. Choose a model first.";

  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= DEFAULT_LOG_LEVEL;
  }

  function logError(message) {
    if (shouldLog(LOG_LEVELS.ERROR)) {
      const args = Array.prototype.slice.call(arguments);
      args.unshift("[ChatCore]");
      console.error.apply(console, args);
    }
  }

  function logWarn(message) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      const args = Array.prototype.slice.call(arguments);
      args.unshift("[ChatCore]");
      console.warn.apply(console, args);
    }
  }

  function logInfo(message) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      const args = Array.prototype.slice.call(arguments);
      args.unshift("[ChatCore]");
      console.log.apply(console, args);
    }
  }

  function logDebug(message) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      const args = Array.prototype.slice.call(arguments);
      args.unshift("[ChatCore]");
      console.log.apply(console, args);
    }
  }

  // ── State handle ─────────────────────────────────────────────────────────
  // Capture the state OBJECT once at load; chat/chat.js creates it synchronously
  // before this file's IIFE runs. Everything inside (S.els, S.messages,
  // S.currentModel, S.embed) is read LIVE through S at call time, never cached
  // here, mirroring chat.js's own discipline.
  const S = window.ChatState;
  if (!S) {
    logError(
      "window.ChatState is missing — chat/chat.js must load before chat/chat-core.js",
    );
    return;
  }

  // Wire-once guard so init() stays idempotent (the static buttons persist; we
  // must not stack a second click/keydown listener on re-entry).
  let wired = false;

  // ── Draft stash (F2-13b) ───────────────────────────────────────────────────
  //
  // sendMessage clears the input twenty-odd lines before the request is issued,
  // and until now kept nothing recoverable — so a send that failed on an expired
  // sign-in silently lost whatever had been typed. A module variable would not
  // do, because the remedy for an expired sign-in is to sign in again and that
  // NAVIGATES THE PAGE AWAY to Microsoft, destroying every variable on it.
  // sessionStorage survives that round trip; nothing else available here does.
  //
  // The key is DERIVED from the state's own id prefix rather than hardcoded,
  // following the <idPrefix>-<purpose> convention the ChatState factory already
  // uses for SESSION_KEY ("chat-session") and ARCHIVE_KEY ("chat-history").
  // Chat's idPrefix is "chat", so this resolves to "chat-draft"; Local Chat is
  // built from the same factory with idPrefix "local-chat" and would resolve to
  // its own key, so the two tools can never share a draft. The fallback exists
  // only so a factory that stopped supplying idPrefix would still produce a
  // usable, non-colliding key rather than the string "undefined-draft".
  const DRAFT_KEY = (S.idPrefix || "chat") + "-draft";

  // ── Element caching ───────────────────────────────────────────────────────
  // Extend S.els with the step-1 message-area elements. chat.js::cacheElements
  // caches only the picker elements, so these keys are additive. We use S.elId()
  // because the ChatState factory's elId prefixes with "chat-", which matches the
  // step-1 HTML ids (chat-messages / chat-input / chat-send / chat-cancel /
  // chat-stats). messageList lands on els.messageList so S.setMessageListLive()
  // (which reads this.els.messageList) works.
  function cacheElements() {
    const els = S.els;
    els.messageList = document.getElementById(S.elId("messages"));
    els.input = document.getElementById(S.elId("input"));
    els.sendBtn = document.getElementById(S.elId("send"));
    els.cancelBtn = document.getElementById(S.elId("cancel"));
    els.clearBtn = document.getElementById(S.elId("clear"));
    els.exportBtn = document.getElementById(S.elId("export"));
    els.stats = document.getElementById(S.elId("stats"));
    // Visible-only draft token counter (Half 1, Stage A). Mirrors Local Chat's
    // plain-div counter — it is SEEN while typing but never a live region, so it
    // is not announced. Resolves to #chat-input-counter via the "chat-" prefix.
    els.inputCounter = document.getElementById(S.elId("input-counter"));
    // Optional system-prompt input — not present in step 1, so this resolves to
    // null and the per-send systemPrompt becomes undefined.
    els.systemInput = document.getElementById(S.elId("system"));
    // Generation-parameters panel (5c-i). Cached into the SAME S.els the shared
    // helpers read, so S.getTemperature()/S.getMaxTokens() see the live sliders.
    els.temperatureSlider = document.getElementById(S.elId("temperature"));
    els.temperatureValue = document.getElementById(S.elId("temperature-value"));
    els.temperatureDesc = document.getElementById(S.elId("temperature-desc"));
    els.topPSlider = document.getElementById(S.elId("top-p"));
    els.topPValue = document.getElementById(S.elId("top-p-value"));
    els.frequencyPenaltySlider = document.getElementById(S.elId("frequency-penalty"));
    els.frequencyPenaltyValue = document.getElementById(S.elId("frequency-penalty-value"));
    els.presencePenaltySlider = document.getElementById(S.elId("presence-penalty"));
    els.presencePenaltyValue = document.getElementById(S.elId("presence-penalty-value"));
    els.maxTokensSlider = document.getElementById(S.elId("max-tokens"));
    els.maxTokensValue = document.getElementById(S.elId("max-tokens-value"));
    els.maxTokensDesc = document.getElementById(S.elId("max-tokens-desc"));
    els.maxTokensNumber = document.getElementById(S.elId("max-tokens-number"));
    els.maxTokensPresets = Array.prototype.slice.call(document.querySelectorAll(".chat-token-preset"));
    // System-prompt preset select (5c-ii-b). Changing it fills the system box from
    // the shared S.SYSTEM_PRESETS map; "None (custom)" clears it. Wired in wire().
    els.presetSelect = document.getElementById(S.elId("preset-select"));
  }

  // ── Max-tokens range helpers ───────────────────────────────────────────────
  // The slider's own min/max/step is the single source of the range, so a future
  // model-aware ceiling only sets the slider max. Read S.els live (no cached alias).
  function maxTokenRange() {
    const s = S.els.maxTokensSlider;
    return {
      min: s ? parseInt(s.min, 10) : 128,
      max: s ? parseInt(s.max, 10) : 4096,
      step: s ? parseInt(s.step, 10) : 128,
    };
  }
  function clampSnapTokens(raw) {
    const r = maxTokenRange();
    let v = parseInt(raw, 10);
    if (isNaN(v))
      v =
        parseInt(S.els.maxTokensSlider ? S.els.maxTokensSlider.value : "1024", 10) ||
        1024;
    v = Math.max(r.min, Math.min(r.max, v));
    v = r.min + Math.round((v - r.min) / r.step) * r.step;
    return Math.max(r.min, Math.min(r.max, v));
  }
  // Single write path: clamp/snap once, then mirror to slider, number field, value
  // output and description. getMaxTokens() still reads the slider, so it stays the
  // authoritative source for the token budget.
  function setMaxTokens(raw) {
    const v = clampSnapTokens(raw);
    if (S.els.maxTokensSlider) S.els.maxTokensSlider.value = v;
    if (S.els.maxTokensNumber) S.els.maxTokensNumber.value = v;
    if (S.els.maxTokensValue) S.els.maxTokensValue.textContent = v;
    if (S.els.maxTokensDesc)
      S.els.maxTokensDesc.textContent = S.getMaxTokensDescription(v);
    return v;
  }

  // ── Answer length is never shown under what is sent (parcel P22) ───────────
  // The slider's own default minimum, in tokens (tools.html min="128").
  const ANSWER_MIN_DEFAULT = 128;
  const FOUNDRY_V1_PREFIX = "azure-openai/";
  const FOUNDRY_V1_PROVIDER_ID = "azure-openai";
  const FOUNDRY_RESPONSES_PREFIX = "azure-responses/";
  const FOUNDRY_RESPONSES_PROVIDER_ID = "azure-responses";
  function setTokenMin(value) {
    if (S.els.maxTokensSlider) S.els.maxTokensSlider.min = String(value);
    if (S.els.maxTokensNumber) S.els.maxTokensNumber.min = String(value);
  }
  // The cap the Foundry v1 adapter really sends for the smallest cap Chat can ask
  // for: its reasoning-budget floor, or ANSWER_MIN_DEFAULT when it has none. Read
  // through the registered provider's buildRequest (pure: no network, no stored
  // state; its logs are DEBUG), so Chat keeps no copy of the adapter's two floor
  // lists. The Responses surface is read the same way (P22c-2). Other ids
  // (OpenRouter, on-device) have none.
  function answerFloorFor(model) {
    if (!model) return ANSWER_MIN_DEFAULT;
    // Parcel P22c-2: the Responses surface is read the same way, through its own
    // registered provider; it names the cap max_output_tokens.
    let providerId = null;
    if (model.indexOf(FOUNDRY_V1_PREFIX) === 0) providerId = FOUNDRY_V1_PROVIDER_ID;
    else if (model.indexOf(FOUNDRY_RESPONSES_PREFIX) === 0) providerId = FOUNDRY_RESPONSES_PROVIDER_ID;
    if (!providerId) return ANSWER_MIN_DEFAULT;
    const registry = window.EmbedProviderRegistry;
    const provider = registry && typeof registry.get === "function" ? registry.get(providerId) : null;
    if (!provider || typeof provider.buildRequest !== "function") return ANSWER_MIN_DEFAULT;
    try {
      const body = provider.buildRequest([], { model: model, max_tokens: ANSWER_MIN_DEFAULT });
      let sent = body.max_completion_tokens != null ? body.max_completion_tokens : body.max_tokens;
      if (sent == null) sent = body.max_output_tokens;
      if (typeof sent !== "number" || sent <= ANSWER_MIN_DEFAULT) return ANSWER_MIN_DEFAULT;
      // Aligned UP to a slider step, so a floor is always on the grid.
      const step = maxTokenRange().step || ANSWER_MIN_DEFAULT;
      return ANSWER_MIN_DEFAULT + Math.ceil((sent - ANSWER_MIN_DEFAULT) / step) * step;
    } catch (e) {
      return ANSWER_MIN_DEFAULT;
    }
  }

  // ── A length preset under the model's minimum is hidden (parcel P22d) ──────
  // Each preset whose value is under the control's current minimum gets `hidden`;
  // the rest lose it. When none is left the group is hidden too, so nobody reaches
  // an empty "Quick length presets" group. Nothing is announced: a hidden button
  // is simply absent. A preset that holds focus when it goes sends focus to the
  // slider, so it never falls to <body>.
  function applyPresetVisibility(minimum) {
    const presets = S.els.maxTokensPresets || [];
    if (!presets.length) return;
    const active = document.activeElement;
    let anyVisible = false;
    let focusedPresetHidden = false;
    presets.forEach(function (btn) {
      const tooLow = parseInt(btn.dataset.tokens, 10) < minimum;
      if (tooLow && btn === active) focusedPresetHidden = true;
      btn.hidden = tooLow;
      if (!tooLow) anyVisible = true;
    });
    const group = presets[0].parentNode;
    if (group && group.nodeType === 1) group.hidden = !anyVisible;
    if (focusedPresetHidden && S.els.maxTokensSlider) S.els.maxTokensSlider.focus();
  }

  // ── Answer length follows the model (parcel H-20) ──────────────────────────
  // The most a model can be asked to write, aligned DOWN to a slider step so the
  // slider, the number entry and the sent value can never disagree (a range input
  // snaps an off-step max to a lower value on its own, leaving the two controls
  // apart). A local/… model keeps today's cap; a model nobody knows keeps 4,096.
  function modelOutputMax(model) {
    const r = maxTokenRange();
    let ceiling = LOCAL_OUTPUT_CEILING;
    const isLocal = !model || model.indexOf(LOCAL_MODEL_PREFIX) === 0;
    if (!isLocal && window.ModelOutputBudget) {
      ceiling = window.ModelOutputBudget.for(model, {
        toolCeiling: CHAT_OUTPUT_CEILING,
        fallback: FOUNDRY_OUTPUT_LIMIT[model] || CHAT_OUTPUT_FALLBACK,
      });
    }
    const base = r.min + Math.max(0, Math.floor((ceiling - r.min) / r.step)) * r.step;
    return Math.max(base, FOUNDRY_ANSWER_ROOM[model] || 0);
  }

  // Parcel P22e: what the last applyModelTokenRange call did to a PERSON's value:
  // null (nothing), or { kind: "raised" | "lowered", value }. Reset at the top of
  // every call, so a stale move can never be read; a value the person never set
  // is never recorded (it follows the model, and is not theirs to be told about).
  const LENGTH_MOVE = Object.freeze({ RAISED: "raised", LOWERED: "lowered" });
  let lastLengthMove = null;

  // Set the visible range for the model being sent to, and lower the user's value
  // if it now sits above it. Silent itself: it speaks nothing and writes no
  // region. A move of the PERSON's own value is recorded (lastLengthMove) so the
  // one caller that already announces the model change, chat.js wireChange, can
  // say it inside that same line, never as a second one (parcel P22e). Called at
  // the picker (chat.js reflectSelection) and, as the one that must be right, at
  // the top of every send.
  function applyModelTokenRange(model) {
    lastLengthMove = null;
    const slider = S.els.maxTokensSlider;
    // Read BEFORE the range moves: a range input clamps its own value the instant
    // its min or max moves, which would hide that the user's value was outside it.
    const before = slider ? parseInt(slider.value, 10) : NaN;
    // The minimum goes back to the default first, so modelOutputMax aligns the max
    // to the same step grid whatever floor the previous model had.
    setTokenMin(ANSWER_MIN_DEFAULT);
    const max = modelOutputMax(model);
    if (slider) slider.max = String(max);
    if (S.els.maxTokensNumber) S.els.maxTokensNumber.max = String(max);
    // Parcel P22: a Foundry model whose adapter raises a small cap to a floor never
    // shows a value under that floor. The floor becomes the minimum (never above
    // the max); a value already under it is raised, silently, below.
    const floor = Math.min(answerFloorFor(model), max);
    if (floor > ANSWER_MIN_DEFAULT) setTokenMin(floor);
    // Parcel P22d: a length preset under the minimum is hidden, never shown.
    applyPresetVisibility(floor);
    // Parcel 16b: a value the person has not set is not their choice, so it follows
    // the model. Parcel P22b: "has not set" is the flag the three person handlers
    // raise, not a comparison of the number with the default or with what this code
    // last wrote (which also caught a person who chose exactly that number). The
    // flag never clears: a person's value survives every model change, lowered only
    // to fit the max and raised only to the floor, and stays theirs afterwards.
    const untouched = isNaN(before) || !answerLengthChosenByPerson;
    if (untouched && slider) {
      const wanted = Math.max(Math.min(answerRoomFor(model), max), floor);
      setMaxTokens(wanted);
    } else if (!isNaN(before) && before > max) {
      setMaxTokens(max);
      lastLengthMove = { kind: LENGTH_MOVE.LOWERED, value: max };
    } else if (!isNaN(before) && before < floor) {
      setMaxTokens(floor);
      lastLengthMove = { kind: LENGTH_MOVE.RAISED, value: floor };
    }
    return max;
  }

  // The tokens to ask for: never more than the user's value, the model's own
  // ceiling, or the room the windowed conversation leaves in its context. A
  // local/… model's context is not known to the resolver, so it keeps today's
  // windowing only.
  function resolveAnswerBudget(model, userMax, promptTokens) {
    const isLocal = !model || model.indexOf(LOCAL_MODEL_PREFIX) === 0;
    if (isLocal || !window.ModelOutputBudget) {
      return { budget: userMax, contextExhausted: false, limitedBy: "tool" };
    }
    const d = window.ModelOutputBudget.describe(model, {
      toolCeiling: userMax,
      fallback: userMax,
      promptTokens: promptTokens,
    });
    return { budget: d.budget, contextExhausted: d.contextExhausted, limitedBy: d.limitedBy };
  }

  // Same estimate applyTokenWindow trims against, for the payload that will be sent.
  function estimatePayloadTokens(messages, systemPrompt) {
    const sys =
      systemPrompt && systemPrompt.trim() ? [{ role: "system", content: systemPrompt }] : [];
    const images = messages.reduce(function (sum, m) {
      return sum + IMAGE_TOKEN_ESTIMATE * contentImageCount(m.content);
    }, 0);
    return Math.ceil(estimateWithBridge(sys.concat(messages)) + images);
  }

  // Everything a send needs from the model actually being sent to: the refreshed
  // range, the windowed payload (the user's value is the answer reservation, as
  // before) and the answer budget. `extraTurn` is a turn not yet in S.messages, so
  // a send can be checked BEFORE anything is committed.
  function planSend(extraTurn) {
    const model = S.currentModel;
    applyModelTokenRange(model);
    const userMax = S.getMaxTokens();
    const systemPrompt = S.els.systemInput ? S.els.systemInput.value.trim() : "";
    const thread = S.messages.concat(extraTurn ? [extraTurn] : []).map(function (m) {
      return { role: m.role, content: normaliseTurnForWire(m.content, model) };
    });
    const contextLimit = window.Chat.getContextLimit(model);
    const windowed = applyTokenWindow({
      messages: thread,
      limit: contextLimit,
      answerReservation: userMax,
      safetyMargin: BUDGET_SAFETY_MARGIN,
      systemPrompt: systemPrompt,
    });
    const answer = resolveAnswerBudget(
      model,
      userMax,
      estimatePayloadTokens(windowed.messages, systemPrompt),
    );
    return { model, systemPrompt, userMax, contextLimit, windowed, answer };
  }

  // ── Bubble rendering (delegated to the step-3 messages module) ─────────────
  // chat/chat-messages.js loads AFTER this file and registers window.ChatMessages.
  // These thin wrappers keep the send-flow call sites unchanged while routing all
  // rendering through that module. They are only ever called at runtime (send
  // time), by which point window.ChatMessages is defined.

  function createUserBubble(text, index) {
    return window.ChatMessages.createUserBubble(text, index);
  }

  function createAssistantBubble() {
    return window.ChatMessages.createAssistantBubble();
  }

  function addTypingIndicator(bubble) {
    window.ChatMessages.addTypingIndicator(bubble);
  }

  function removeTypingIndicator(bubble) {
    window.ChatMessages.removeTypingIndicator(bubble);
  }

  function scrollMessagesToBottom() {
    window.ChatMessages.scrollMessagesToBottom();
  }

  // ── Send/cancel UI state ───────────────────────────────────────────────────
  //
  // The message box and Send are HELD busy with window.BusyControl rather than
  // natively disabled. Native `disabled` blurs the focused control inside the
  // assignment, so a send threw focus to <body> and a screen reader re-read the
  // whole document (parcel 39 measured it, and it was heard). A hold keeps focus
  // where the person is: the box goes readOnly, Send gets aria-disabled, and the
  // helper's guard refuses a second send while the reply is on its way.
  //
  // The helper is resolved AT CALL TIME and never cached. If it failed to load,
  // Chat falls back to the native lines below and still works.

  // The two hold handles while a send is in flight; null when nothing is held.
  let busyHandles = null;
  // True while the native fallback (no helper) is what disabled the controls.
  let heldNatively = false;

  function disableSend() {
    const els = S.els;
    // A second call while held changes nothing.
    if (busyHandles) return;

    const busy = window.BusyControl;
    if (!busy || typeof busy.hold !== "function") {
      logWarn(
        "BusyControl is not loaded — disabling Send and the message box natively, which drops focus",
      );
      heldNatively = true;
      if (els.sendBtn) els.sendBtn.disabled = true;
      if (els.cancelBtn) els.cancelBtn.hidden = false;
      if (els.input) els.input.disabled = true;
      return;
    }

    // A person who sent with the Send button lands in the message box, as they
    // did before (owner's ruling, parcel 41). Moved HERE, inside their own
    // gesture, and deliberately NOT through hold's moveTo option: release()
    // restores focus FROM a moveTo target back TO the held control, which would
    // put them back on Send when the reply lands.
    if (els.sendBtn && els.input && document.activeElement === els.sendBtn) {
      els.input.focus();
    }

    if (els.cancelBtn) els.cancelBtn.hidden = false;
    busyHandles = {
      input: els.input ? busy.hold(els.input) : null,
      send: els.sendBtn ? busy.hold(els.sendBtn) : null,
    };
  }

  function enableSend() {
    const els = S.els;

    if (busyHandles) {
      // Order matters, and each step is load-bearing:
      //  1. Hide Cancel FIRST. If Cancel has focus it drops to <body> here, and
      //     release() restores focus only from <body> (or its moveTo target).
      //  2. Release the message box BEFORE Send: the first release that finds
      //     focus on <body> takes it, and the box is where it belongs.
      //  3. Clear the handles. Cancel and then the late reply both call this, so
      //     the second call must find nothing held and do nothing.
      // No focus() and no `disabled = false` here: release() puts focus back
      // only when it was lost, and never takes it from where the person moved it.
      const handles = busyHandles;
      busyHandles = null;
      if (els.cancelBtn) els.cancelBtn.hidden = true;
      if (handles.input) handles.input.release();
      if (handles.send) handles.send.release();
      return;
    }

    if (heldNatively || !window.BusyControl) {
      // Fallback path: the helper was not loaded when the send began. Today's code.
      heldNatively = false;
      if (els.sendBtn) els.sendBtn.disabled = false;
      if (els.cancelBtn) els.cancelBtn.hidden = true;
      if (els.input) {
        els.input.disabled = false;
        els.input.focus();
      }
      return;
    }

    // Nothing is held: the second call after a Cancel. Cancel is already hidden.
    if (els.cancelBtn) els.cancelBtn.hidden = true;
  }

  // Trim notice — written to the visible stats region (#chat-stats), an <output>
  // with implicit role="status"/aria-live="polite", so it is seen AND announced
  // without colliding with the shared "Generating response." cue. Wording makes
  // clear the model won't see older turns; nothing is deleted.
  function announceTrim(dropped) {
    if (!S.els.stats) return;
    S.els.stats.textContent =
      dropped > 0
        ? "Older messages aren't sent to this model, to fit its context limit."
        : "";
  }

  // Pure composer for the post-turn token readout (Stage D; honesty rule Stage
  // D-bis). Turns a completed turn's usage object into a short, British-spelt
  // line, reading the OpenAI-style keys prompt_tokens / completion_tokens /
  // total_tokens (both OpenRouter and the Azure/Foundry proxy return them).
  //
  // The two providers hand back usage of different QUALITY, so the line hedges
  // to match:
  //   • TRUSTWORTHY (Foundry-style real usage) — prompt AND completion are both
  //     present, both integers, and prompt > 0. Only then is the in/out split
  //     shown, e.g. "83 tokens (71 in, 12 out)" (total = total_tokens when an
  //     integer, else prompt + completion).
  //   • OTHERWISE — the OpenRouter STREAMING path returns a fractional chars/4
  //     estimate with prompt_tokens 0 (e.g. completion 7.25). Splitting that
  //     would print a misleading "0 in", so instead show one hedged, rounded
  //     figure: "about {n} tokens" (n = total_tokens, else completion_tokens,
  //     else prompt + completion). Never an in/out split, never a "0 in".
  // Returns "" when usage is falsy or carries no usable positive number, so the
  // caller can leave the send-time trim notice untouched rather than blanking it.
  // Does NOT compute tokens-per-second — that timing readout is a separate track.
  function composeTokenReadout(usage) {
    if (!usage || typeof usage !== "object") return "";
    function num(v) {
      return typeof v === "number" && isFinite(v) ? v : null;
    }
    const promptTokens = num(usage.prompt_tokens);
    const completionTokens = num(usage.completion_tokens);
    const totalTokens = num(usage.total_tokens);
    // No usable numbers at all.
    if (promptTokens === null && completionTokens === null && totalTokens === null) {
      return "";
    }
    // Trustworthy: real integer usage with a genuine prompt count → in/out split.
    if (
      promptTokens !== null &&
      completionTokens !== null &&
      Number.isInteger(promptTokens) &&
      Number.isInteger(completionTokens) &&
      promptTokens > 0
    ) {
      const total = Number.isInteger(totalTokens)
        ? totalTokens
        : promptTokens + completionTokens;
      return (
        total.toLocaleString() +
        " tokens (" +
        promptTokens.toLocaleString() +
        " in, " +
        completionTokens.toLocaleString() +
        " out)"
      );
    }
    // Estimate: one hedged, rounded figure — never a split, never a "0 in".
    const basis =
      totalTokens !== null
        ? totalTokens
        : completionTokens !== null
          ? completionTokens
          : (promptTokens || 0) + (completionTokens || 0);
    const n = Math.round(basis);
    if (!(n > 0)) return "";
    return "about " + n.toLocaleString() + " tokens";
  }

  // ── Input token counter (visible-only, Stage A) ────────────────────────────
  // Mirrors Local Chat's updateInputTokenCount, but cross-provider: the context
  // limit is read from window.Chat.getContextLimit(S.currentModel) rather than a
  // single local registry, so it tracks OpenRouter / Azure / local models alike.
  // The counter is a plain <div> (not a live region), so it is seen while typing
  // and never announced. Guarded — a missing element is a no-op warn, never a
  // throw. Hides when the draft is empty and after a send.
  function updateInputTokenCount() {
    const els = S.els;
    if (!els.inputCounter || !els.input) {
      logWarn("updateInputTokenCount: input counter or input element missing");
      return;
    }

    const text = els.input.value;
    if (!text || text.trim().length === 0) {
      els.inputCounter.hidden = true;
      return;
    }

    const estimate = Math.ceil(text.length / 4);
    let display = "~" + estimate.toLocaleString() + " tokens";

    // Current model's context window, cross-provider via the picker's lookup.
    // Fall back to a safe positive value when the lookup is unavailable or <= 0,
    // so the percentage check never divides by zero or a bad limit.
    let limit = 0;
    if (window.Chat && typeof window.Chat.getContextLimit === "function") {
      const l = window.Chat.getContextLimit(S.currentModel);
      if (typeof l === "number" && l > 0) limit = l;
    }
    if (!(limit > 0)) limit = 4096;

    if (estimate / limit > 0.5) {
      display += " — over half the context window";
      els.inputCounter.classList.add("chat-input-counter-warning");
    } else {
      els.inputCounter.classList.remove("chat-input-counter-warning");
    }

    els.inputCounter.textContent = display;
    els.inputCounter.hidden = false;
  }

  // ── Provider id from the full model id ─────────────────────────────────────
  // Single home for the prefix → providerId mapping. Stored on each assistant
  // turn now; the visible per-turn badge consumes it. Both Foundry surfaces
  // (azure-openai/ and azure-responses/) resolve to the single providerId
  // "azure-openai", matching the selector's group key (chat.js GROUP_ORDER),
  // so the badge reads "Microsoft Foundry" for either surface.
  function providerIdFromModel(id) {
    if (typeof id !== "string") return "openrouter";
    if (id.indexOf("local/") === 0) return "local";
    if (id.indexOf("azure-openai/") === 0) return "azure-openai";
    if (id.indexOf("azure-responses/") === 0) return "azure-openai";
    return "openrouter";
  }

  // ── Draft stash: identity, read, write, clear (F2-13b) ─────────────────────

  /**
   * The username of whoever is signed in, or null.
   *
   * THIS IS CHAT'S FIRST REFERENCE TO window.EntraAuth. Every guard below exists
   * because a chat send must not depend on the auth layer being present at all:
   * Chat runs perfectly well against OpenRouter and against a local model on a
   * page where EntraAuth was never loaded, and on any of those paths this must
   * return null rather than throw. Guarded exactly as the Foundry providers
   * guard their own reads (readEntraToken / isEntraSignedIn in
   * openrouter-embed/providers/azure-openai-v1.js) — global present, method is a
   * function, result is the shape expected — with a try/catch on top purely so a
   * throwing implementation cannot take a send down with it.
   *
   * @returns {string|null} the signed-in username, or null on any doubt
   */
  function currentIdentity() {
    const auth = window.EntraAuth;
    if (!auth) return null;
    if (typeof auth.getAccount !== "function") return null;
    try {
      const account = auth.getAccount();
      if (!account || typeof account !== "object") return null;
      return typeof account.username === "string" ? account.username : null;
    } catch (err) {
      logWarn("reading the signed-in identity threw — treating as signed out", err);
      return null;
    }
  }

  /**
   * Stash the draft with the identity of whoever typed it.
   *
   * THE IDENTITY TAG IS THE WHOLE POINT OF THE JSON WRAPPER. sessionStorage is
   * per-TAB, not per-person, and it survives the sign-in redirect — so on a
   * shared machine person A's failed send could otherwise leave text that gets
   * restored into person B's input box after B signs in on that same tab.
   *
   * A storage failure is logged and swallowed: losing the ability to restore a
   * draft is a far smaller harm than failing the send the person is making.
   *
   * @param {string} text the text that will actually be sent
   */
  function stashDraft(text) {
    try {
      sessionStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({ text: text, identity: currentIdentity() }),
      );
    } catch (err) {
      logWarn("could not stash the draft — the send continues regardless", err);
    }
  }

  /**
   * Read and validate the stash. Anything malformed reads as absent, so a
   * hand-edited or half-written value can never reach the input box.
   * @returns {{text: string, identity: string|null}|null}
   */
  function readDraftStash() {
    try {
      const raw = sessionStorage.getItem(DRAFT_KEY);
      if (typeof raw !== "string") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      if (typeof parsed.text !== "string") return null;
      return {
        text: parsed.text,
        identity: typeof parsed.identity === "string" ? parsed.identity : null,
      };
    } catch (err) {
      logWarn("could not read the draft stash — treating it as absent", err);
      return null;
    }
  }

  function clearDraftStash() {
    try {
      sessionStorage.removeItem(DRAFT_KEY);
    } catch (err) {
      logWarn("could not clear the draft stash", err);
    }
  }

  /**
   * Put the draft back after a failed send — but only when it is safe to.
   *
   * The stash is consumed on EVERY path through here, restored or not: it exists
   * to survive exactly one failure, and nothing else in Chat would ever clean it
   * up (every other storage removal in this tool is a targeted removeItem of a
   * different key, so an abandoned draft would sit in sessionStorage until the
   * tab closed).
   *
   * Three conditions, each protecting a different person:
   *   1. a stash exists and parses;
   *   2. the input is empty — someone who has started typing something new must
   *      not have it overwritten by a resurrected draft;
   *   3. the identity MATCHES. Both null counts as a match, which covers an
   *      OpenRouter user whose send failed for an unrelated reason and a page
   *      with no EntraAuth at all. Any mismatch — including null against a
   *      string in either direction — discards the draft SILENTLY and restores
   *      nothing. THE SCENARIO THIS PROTECTS: person A's send fails, person A
   *      walks away, person B signs in on the same tab, and B must never see A's
   *      text appear in their input box.
   */
  function restoreDraftAfterFailure() {
    const stash = readDraftStash();
    if (!stash) return;
    // Consumed either way — restored or discarded, it has served its purpose.
    clearDraftStash();

    const els = S.els;
    if (!els.input) return;

    if (els.input.value.trim().length > 0) {
      logDebug("draft not restored — the input already holds newly typed text");
      return;
    }

    if (stash.identity !== currentIdentity()) {
      logDebug("draft discarded — it belongs to a different signed-in identity");
      return;
    }

    els.input.value = stash.text;
    // sendMessage called this when it cleared the input, so without it here the
    // visible draft token counter would stay hidden over a repopulated box.
    updateInputTokenCount();
    logDebug("draft restored after a failed send");
  }

  // ── Send-boundary token refresh (F2-13b) ───────────────────────────────────

  /**
   * Renew the Foundry token immediately before a request, when one is due.
   *
   * WHY HERE AND NOT ONLY ON A TIMER. entra-auth.js schedules a renewal at about
   * 75% of each token's life, which covers a page left open and working. It
   * cannot cover a machine that SLEPT: a setTimeout does not fire while the
   * laptop is suspended, so a person who closes the lid over lunch and reopens
   * it wakes to a token that expired unrenewed. Refreshing at the send boundary
   * removes nearly every expiry event, including that one, because it is the
   * moment the token is about to be used.
   *
   * Gated three ways, so no non-Foundry send ever waits on the auth layer:
   * providerIdFromModel must resolve "azure-openai" (which covers BOTH Foundry
   * surfaces and excludes local/ and OpenRouter), EntraAuth must be present with
   * a callable ensureFresh, and somebody must actually be signed in.
   *
   * ENSUREFRESH RESOLVES TO NULL ON FAILURE — IT DOES NOT THROW. So the failure
   * guard is a test of the RETURNED VALUE, and the try/catch below is DEFENCE
   * against a synchronous throw from a future implementation, not the failure
   * path. entra-auth.js draws exactly this distinction in its own priming code
   * ("THE FALSY RETURN IS THE REAL FAILURE SIGNAL, NOT THE CATCH"); a guard
   * written only as a catch here would be dead code.
   *
   * A failed refresh WARNS AND PROCEEDS. It never blocks the send: the cached
   * token may still be valid, so the request may well succeed — and if it does
   * not, postError now says exactly what went wrong rather than swallowing it.
   */
  async function refreshFoundryTokenIfNeeded() {
    if (providerIdFromModel(S.currentModel) !== "azure-openai") return;

    const auth = window.EntraAuth;
    if (!auth || typeof auth.ensureFresh !== "function") return;
    if (typeof auth.isSignedIn !== "function" || auth.isSignedIn() !== true) return;

    try {
      const token = await auth.ensureFresh(ENTRA_SCOPE_NAME);
      if (!token) {
        logWarn(
          "send-boundary token refresh returned nothing — proceeding with " +
            "whatever token is already cached, which may be expired. If it is, " +
            "the proxy answers 401 and the error bubble says so.",
        );
      }
    } catch (err) {
      // Defence only. ensureFresh is documented not to throw; if it ever does,
      // the send still goes out rather than dying here.
      logWarn(
        "send-boundary token refresh threw — proceeding with the cached token",
        err,
      );
    }
  }

  // ── Embed handle ───────────────────────────────────────────────────────────

  /**
   * Reuse the engine handle chat/chat.js already built (S.embed). We do NOT
   * construct a second embed here. Per-turn instance properties are set by the
   * caller (sendMessage) immediately before the send. Returns null when the
   * handle is unavailable (e.g. chat.js init has not run, or OpenRouterEmbed is
   * absent); the caller surfaces that as an error in the assistant bubble.
   * @returns {Object|null} the shared OpenRouterEmbed instance, or null
   */
  function getOrCreateEmbed() {
    const embed = S.embed || null;
    if (!embed) {
      logWarn("no engine handle on S.embed — chat/chat.js init/refresh must run first");
    }
    return embed;
  }

  // ── Post-generation / post-error (DRY) ─────────────────────────────────────

  // TRUE once the current send's failure has been treated, so the SECOND arrival
  // of the same failure is a no-op.
  //
  // ONE FAILURE REACHES postError TWICE, BY DESIGN OF THE EMBED CORE'S ERROR
  // SURFACE — this is measured, not suspected. Both of these fire, in this order:
  //
  //   1. the `onError` callback passed to embed.sendStreamingRequest (see
  //      dispatchSend below, in the streaming-options object), which the embed
  //      core invokes from its terminal handler _finaliseStreamError;
  //   2. the `.catch` chained onto the promise sendStreamingRequest returns
  //      (see the tail of dispatchSend).
  //
  // Neither may be removed. Which one arrives first depends on where the failure
  // occurred — a pre-stream rejection and a mid-stream abort take different
  // routes — so deleting either would lose a failure mode outright and leave a
  // send hung with the typing indicator still spinning.
  //
  // Until this guard existed the duplication was INAUDIBLE RATHER THAN ABSENT:
  // both sites announced the identical fixed string, and the shared announcer
  // (accessibility-announcer.js) drops an identical repeat inside a five-second
  // window keyed on string EQUALITY. That masking is incidental — it is a
  // debounce, not a design, and it evaporates the moment the two utterances
  // differ by even one character. THIS FLAG IS THEREFORE THE PRECONDITION FOR
  // THE MESSAGE VARYING AT ALL: without it, the status-aware text below would be
  // spoken twice, and the developer panel would be written twice per failure.
  let sendErrorHandled = false;

  /**
   * Choose the bubble text and the announcement for one failure.
   *
   * The status has always been reachable here — the provider attaches it to the
   * Error it throws (err.status = response.status) and nothing between there and
   * this function wraps or reshapes the object, so postError receives the very
   * same reference. It was simply never read.
   *
   * Falls through to the pre-existing wording for anything unrecognised, which
   * covers three distinct cases with one branch: an unmapped status, an error
   * carrying no status at all, and the plain object literal that dispatchSend
   * passes when there is no engine handle ({ message: … }, no status, not even
   * an Error).
   *
   * @param {Error|{message: string}} error
   * @returns {{bubble: string, announcement: string}}
   */
  function composeErrorText(error) {
    const status = error ? error.status : undefined;
    // A send refused before it left (parcel H-20): the same plain sentence on
    // screen and in the ear.
    if (error && error.tooLongForModel === true) {
      return { bubble: TOO_LONG_REFUSAL, announcement: TOO_LONG_REFUSAL };
    }
    // typeof FIRST: the map is keyed by number but property access stringifies,
    // so a string "401" would match without this test.
    if (typeof status === "number" && ERROR_TEXT_BY_STATUS[status]) {
      const plain = ERROR_TEXT_BY_STATUS[status];
      // Same sentence on screen and in the ear — nothing is said that cannot
      // also be read, and nothing read that cannot also be heard.
      return { bubble: plain, announcement: plain };
    }
    return {
      bubble: "Error: " + (error && error.message ? error.message : error),
      announcement: GENERIC_ERROR_ANNOUNCEMENT,
    };
  }

  async function postGeneration(assistantBubble, response) {
    removeTypingIndicator(assistantBubble);
    // Derive the provider id ONCE — reused for the stored turn and the badge.
    const providerId = providerIdFromModel(S.currentModel);
    S.messages.push({
      role: "assistant",
      content: response.text,
      model: S.currentModel,
      providerId: providerId,
    });
    const assistantIndex = S.messages.length - 1;

    // Build the assistant bubble through the shared helper so the live path and
    // the restore path (step 5b-i) produce identical bubbles from one code path:
    // rich accessible body first (replacing the streamed plain render), then the
    // badge (inserted before the bubble's first child) and the parity controls
    // (copy, formatted copy, timestamp), then the data-icon glyph population.
    //
    // M4-4b: a reply with maths is announced with each equation's words. The
    // speech engine is readied HERE, before the reply is drawn, because anything
    // awaited after the draw lets the reply land while the log is "off".
    const equations = window.ExploreEquations;
    const arrivalWords = await equations?.prepareArrivalWords?.(response.text);

    await window.ChatMessages.renderAssistantTurn(
      assistantBubble,
      response.text,
      S.currentModel,
      providerId,
      assistantIndex,
    );

    // NO await, timer or promise from here down to setMessageListLive("polite"):
    // the drawn reply, its words and the log going live must be one task, or the
    // reply is not announced as words (or not announced at all).
    try {
      equations?.putArrivalWords?.(assistantBubble, arrivalWords, {
        list: S.els.messageList,
        setListLive: (value) => S.setMessageListLive(value),
        isBusy: () => S.isGenerating,
      });
    } catch (error) {
      logWarn("Could not put the reply's equations into words", error);
    }

    // A reply the provider cut off at the length limit has text in it, so it is
    // kept — but it is not called a success (parcel H-20, H-16's treatment). The
    // note is a plain, NON-live paragraph written while the log is still "off",
    // so it is read with the reply and never spoken by itself; the one spoken
    // line is chosen below. Any other finish reason, null included, is as before.
    const replyCutOff = !!response && response.finishReason === FINISH_REASON_LENGTH;
    if (replyCutOff) {
      const note = document.createElement("p");
      note.className = "chat-incomplete-note";
      note.textContent = INCOMPLETE_NOTE;
      assistantBubble.appendChild(note);
      logWarn("Reply cut off at the length limit — marked as incomplete");
    }

    // Populate the developer panel silently from the completed turn — finish
    // reason, the scrubbed wire request, and the raw response. Guarded so a
    // missing panel is a no-op; adds no spoken cue (no region is a live region).
    if (window.ChatDevPanel) window.ChatDevPanel.update(response);

    // Post-turn token readout (Stage D): now the reply is rendered, overwrite the
    // send-time trim notice in #chat-stats with the usage line. The stats <output>
    // is a polite live region, so this progression (trim-at-send → tokens-at-
    // completion) is both seen and announced once. Guarded, and only written when
    // usage yielded a line, so a usage-less turn keeps the trim notice in place.
    if (S.els.stats) {
      const tokenLine = composeTokenReadout(
        response && response.raw ? response.raw.usage : null,
      );
      if (tokenLine) S.els.stats.textContent = tokenLine;
    }

    S.isGenerating = false;
    // A send that completed leaves no failure outstanding, so reset the guard
    // here as well as at the start of the next dispatchSend. Belt and braces on
    // purpose: this is the path that runs when nothing went wrong, and leaving a
    // stale TRUE behind would swallow the NEXT send's error entirely.
    sendErrorHandled = false;
    // The send landed, so the draft is no longer wanted. Nothing else in Chat
    // would ever remove it — every other storage removal here targets a
    // different key — so a completed send has to clear it itself or the stash
    // would outlive its purpose until the tab closed.
    clearDraftStash();
    enableSend();
    // Under reduced motion the embed answers without streaming, and its final
    // injection focuses the reply bubble (openrouter-embed-core.js injectContent).
    // The EMBED moved focus there, not the person: the bubble only gains
    // tabindex="-1" at that injection, so Tab could never have reached it. Put
    // focus back in the message box, where it was held through the send.
    if (S.els.input && document.activeElement === assistantBubble) S.els.input.focus();
    // Reply, badge and controls are now in the bubble: switch the log live so the
    // whole response reads cleanly, then announce readiness ONCE.
    S.setMessageListLive("polite");
    // ONE line: "Response incomplete" replaces "Response ready." on a cut-off reply.
    S.announceToScreenReader(replyCutOff ? INCOMPLETE_ANNOUNCEMENT : "Response ready.");
    scrollMessagesToBottom();
    // Persist the thread now the assistant turn is pushed and rendered, so the
    // saved session includes the completed turn with its model + providerId.
    window.ChatPersistence.saveSession();
    // Refresh conversation-state-dependent UI (the clear button) now the thread
    // has a completed turn — routed through the single seam, not toggled inline.
    updateConversationUI();
  }

  function postError(assistantBubble, error) {
    // The second arrival of the same failure stops here, before ANY side effect:
    // no bubble write, no developer-panel update, no S.isGenerating flip, no
    // enableSend, no announcement. See sendErrorHandled above for why a single
    // failure reaches this function twice and why both call sites must stay.
    if (sendErrorHandled) {
      logDebug(
        "postError suppressed — this send's failure has already been treated " +
          "(the embed core's onError and the promise .catch both fire)",
      );
      return;
    }
    sendErrorHandled = true;

    removeTypingIndicator(assistantBubble);
    // Status-aware where we recognise the status, today's exact wording where we
    // do not — see composeErrorText.
    const text = composeErrorText(error);
    // Plain-text error for this step; the full error-bubble UI lands later.
    assistantBubble.textContent = text.bubble;
    // Reflect what is available in the developer panel: the finish reason
    // resolves to "not reported", the request from the scrubbed wire snapshot,
    // and the error itself as the response. Minimal and guarded. The RAW error
    // goes here unchanged, so the developer panel still shows the provider's own
    // message and status even when the bubble shows plain language.
    if (window.ChatDevPanel) window.ChatDevPanel.update({ raw: error });
    S.isGenerating = false;
    enableSend();
    // Restore the log's politeness in a LATER task — deliberately, and not to be
    // tidied into a plain attribute set. #chat-messages is a live region in the
    // STATIC markup (tools.html: role="log" plus aria-live="polite");
    // setMessageListLive only silences and un-silences it. Writing the error
    // sentence into the assistant bubble — a child of that region — and flipping
    // the region back to polite in the SAME task gives the browser one
    // accessibility-tree diff, computed at the end of the task, by which point
    // aria-live is already polite: the mutation is attributed to a live region
    // and spoken. The announcer below says the same sentence, so the region's
    // utterance is a straight duplicate — and the region reads adjacent content
    // besides, including the preceding user bubble's visible "Edit" label and
    // earlier turns, which is the wrong voice for a single error sentence.
    //
    // Confirmed by a real NVDA listen with the flip removed ENTIRELY: the
    // doubling still occurred. So this is about the TASK BOUNDARY — the tree diff
    // for the text insertion must be computed while the region is still "off" —
    // not about the toggle. A macrotask (setTimeout 0) is used rather than a
    // microtask because a microtask still runs before the browser computes that
    // diff, which would change nothing.
    //
    // The region MUST end up polite: left "off" it would silence Chat's log for
    // the rest of the session, which is worse than the stutter. Hence
    // unconditional, outside every guard.
    setTimeout(function () {
      S.setMessageListLive("polite");
    }, 0);

    // Put the typed text back, so the send can be retried without retyping it.
    // Runs inside the idempotence guard, so it happens once per failed send —
    // and it consumes the stash whether or not it restores. See
    // restoreDraftAfterFailure for the three conditions and who each protects.
    restoreDraftAfterFailure();

    // The announcement lives HERE, not at the two call sites, because only this
    // function knows the status and therefore what to say. It is written AFTER
    // the bubble so the spoken sentence is the sentence already on screen, and
    // it runs exactly once per failed send by virtue of the guard above.
    //
    // Deliberately NOT a toast. Toasts now announce through the same polite
    // channel this uses, so a toast alongside this would put two different
    // strings on one failure — audibly, since they would not be equal and the
    // announcer's repeat suppression would not apply.
    S.announceToScreenReader(text.announcement);
  }

  // ── Token-budget sliding window ────────────────────────────────────────────

  // Impure estimate via the published bridge (step one). Separate so the pure
  // window function stays testable with an injected estimate.
  function estimateWithBridge(messages) {
    if (window.TokenEstimator && typeof window.TokenEstimator.estimateTokens === "function") {
      return window.TokenEstimator.estimateTokens(messages);
    }
    logError("window.TokenEstimator unavailable — trimming to the latest turn only");
    return Number.MAX_SAFE_INTEGER; // fail safe: trim rather than over-send
  }

  // ── Multimodal content helpers (Unified Chat attachments, checkpoint 1) ─────

  /** Concatenate the text parts (and bare strings) of array content into one string. */
  function extractTextFromContent(content) {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    const parts = [];
    for (const p of content) {
      if (typeof p === "string") parts.push(p);
      else if (p && p.type === "text" && typeof p.text === "string") parts.push(p.text);
    }
    return parts.join(" ");
  }

  /** Count the SENDABLE image parts (live image_url) in a content value. */
  function contentImageCount(content) {
    if (!Array.isArray(content)) return 0;
    return content.filter(function (p) {
      return p && (p.type === "image_url" || p.type === "image");
    }).length;
  }

  /**
   * Expand a { type:"document", doc } part into the wire parts for the CURRENT
   * model. The reader is resolved at call time (its <script> tag arrives with
   * P1b-2). With no reader the part is dropped and the caption kept: document
   * text is never sent outside its <document> wrapper.
   *
   * Pictures: the part carries the person's "Include pictures" choice as
   * `includeImages` (true only when the box was showing and ticked when the part
   * was built), and toParts adds them only for a model that can read images. A
   * document turn is re-expanded on EVERY later send while it stays in the window
   * (planSend maps the whole thread through normaliseTurnForWire), so its pictures
   * are sent again each time, exactly as an attached image is today. Nothing here
   * is stored: persistence replaces the document part with a byte-free reference.
   */
  function expandDocumentPart(part, model) {
    const reader = window.EmbedDocumentReader;
    if (!reader || typeof reader.toParts !== "function") {
      logError("document part dropped: EmbedDocumentReader is unavailable");
      return [];
    }
    const attach = window.ChatAttach;
    const vision =
      !!attach && typeof attach.modelAcceptsImages === "function"
        ? !!attach.modelAcceptsImages(model)
        : false;
    return reader.toParts(part.doc, {
      includeImages: part.includeImages === true,
      vision: vision,
    });
  }

  /**
   * History for a model that cannot read the parts: an image_url or file part
   * the CURRENT model cannot read becomes one text note (REGISTER item 2).
   * Returns the part unchanged when ChatAttach is missing (today's behaviour).
   */
  function noteUnreadablePart(part, model) {
    if (!model) return part; // no model to judge against (direct test call)
    const attach = window.ChatAttach;
    if (!attach) {
      logWarn("history not stripped: window.ChatAttach is unavailable");
      return part;
    }
    if (part.type === "image_url" && !attach.modelAcceptsImages(model)) {
      return { type: "text", text: IMAGE_HISTORY_NOTE };
    }
    if (part.type === "file" && !attach.modelAcceptsPDF(model)) {
      return { type: "text", text: PDF_HISTORY_NOTE };
    }
    return part;
  }

  /**
   * Normalise ONE turn's content for the wire.
   *   - String content passes through unchanged.
   *   - Live array content (a real image_url part, or a PDF file part, + text) is
   *     PRESERVED as an array (never stringified) so the image or PDF file part
   *     reaches the provider, unless the CURRENT model cannot read it, when a
   *     one-line text note takes its place.
   *   - A { type:"document", doc } part is EXPANDED through the reader's toParts
   *     for the current model; this is the single place a document reaches the
   *     wire, so the token window and the refusal measure the expanded form.
   *   - A restored turn whose only attachment element is a BYTE-FREE reference
   *     ({ kind:"image"|"pdf"|"document", … }, no bytes) has no sendable part,
   *     so it collapses to its text string — the honest outcome (a restored
   *     attachment cannot be re-sent).
   * Non-text, non-attachment parts (e.g. a stray reference) are dropped from live
   * arrays.
   * @param {*} content a turn's content
   * @param {string} [model] the model the turn is being sent to
   */
  function normaliseTurnForWire(content, model) {
    if (!Array.isArray(content)) return content;
    const hasLiveAttachment = content.some(function (p) {
      return p && (p.type === "image_url" || p.type === "file" || p.type === "document");
    });
    if (!hasLiveAttachment) return extractTextFromContent(content);
    const wire = [];
    content.forEach(function (p) {
      if (typeof p === "string") {
        wire.push(p);
        return;
      }
      if (!p) return;
      if (p.type === "document") {
        Array.prototype.push.apply(wire, expandDocumentPart(p, model));
        return;
      }
      if (p.type === "image_url" || p.type === "file") {
        wire.push(noteUnreadablePart(p, model));
        return;
      }
      if (p.type === "text") wire.push(p);
    });
    return wire;
  }

  /**
   * Pure limit-aware sliding window. Keeps a recent slice of the thread that fits
   * the model's context window once the answer reservation and safety margin are
   * held back. Never returns empty — the most recent message is always kept, even
   * if it alone exceeds the budget (a tiny placeholder window). Trims the PAYLOAD
   * only; the caller's stored S.messages is untouched.
   * @returns {{messages: Array, dropped: number}}
   */
  function applyTokenWindow(o) {
    const estimate = o.estimate || estimateWithBridge;
    // Flat per-image allowance (default IMAGE_TOKEN_ESTIMATE; overridable for tests).
    // Added here — not only in the estimator — so it still applies under an injected
    // estimate. Zero for text-only threads, so existing behaviour is unchanged.
    const imageEstimate =
      typeof o.imageEstimate === "number" ? o.imageEstimate : IMAGE_TOKEN_ESTIMATE;
    const inputBudget = o.limit - o.answerReservation - o.safetyMargin;
    const sysMsgs =
      o.systemPrompt && o.systemPrompt.trim()
        ? [{ role: "system", content: o.systemPrompt }]
        : [];
    const imageCost = function (msgs) {
      return msgs.reduce(function (sum, m) {
        return sum + imageEstimate * contentImageCount(m.content);
      }, 0);
    };
    const totalEstimate = function (msgs) {
      return estimate(sysMsgs.concat(msgs)) + imageCost(msgs);
    };
    const kept = o.messages.slice();
    while (kept.length > 1 && totalEstimate(kept) > inputBudget) {
      kept.shift();
    }
    return { messages: kept, dropped: o.messages.length - kept.length };
  }

  // ── Send flow ──────────────────────────────────────────────────────────────

  /**
   * Send the typed message, with the held attachment if there is one.
   *
   * CONTRACT with window.ChatAttach (P1b-2 implements the document half):
   *   hasAttachment()       → boolean
   *   buildReference()      → byte-free and text-free, one of
   *                           { kind:"image"|"pdf", filename, mimeType, size }
   *                           { kind:"document", docType, filename, mimeType, size, chars }
   *                           where chars is doc.text.length
   *   getAttachmentPart()   → { type:"image_url", … } | { type:"file", … } |
   *                           { type:"document", doc } where doc is exactly what
   *                           EmbedDocumentReader.read() resolved
   *   clearAttachment()     → drops the held attachment
   *   modelAcceptsImages(id), modelAcceptsPDF(id) → boolean
   * A stored document turn is
   *   { role:"user", content:[ { type:"document", doc }, { type:"text", text } ],
   *     attachment:<the reference> }
   * and normaliseTurnForWire is the only place doc.text reaches the wire.
   */
  function sendMessage() {
    const els = S.els;
    if (!els.input) return;

    const rawText = els.input.value.trim();

    // Attachment decision — PURE READS, no side effects — hoisted above the
    // empty-text guard so a caption-less PDF send can supply a default caption.
    // If an image or a PDF is attached AND the model accepts it, we build
    // multimodal content below:
    //   image → [ { type:"image_url", image_url:{ url:"data:…" } }, { type:"text", text } ]
    //   pdf   → [ { type:"file",      file:{ filename, file_data:"data:…" } }, { type:"text", text } ]
    // Otherwise the turn stays a bare string, byte-identical to before.
    const attach = window.ChatAttach;
    // Capture the BYTE-FREE reference (kind/filename/type/size) WHILE the attachment
    // is still live — the live turn's wire content deliberately omits the filename,
    // so chat-persistence.js reads this to serialise the session without the base64.
    // buildReference is called ONCE here and reused as the attachmentRef below.
    const held =
      attach &&
      typeof attach.hasAttachment === "function" &&
      attach.hasAttachment() &&
      typeof attach.buildReference === "function"
        ? attach.buildReference() // { kind, filename, mimeType, size } | null
        : null;
    const kind = held ? held.kind : null;
    // A held document always passes: it is sent as text, which every model takes.
    const modelAcceptsHeld =
      kind === "pdf"
        ? attach.modelAcceptsPDF(S.currentModel)
        : kind === "image"
        ? attach.modelAcceptsImages(S.currentModel)
        : kind === "document";
    const useAttachment = !!held && modelAcceptsHeld;

    // A caption-less PDF or document that will actually send gets the neutral
    // default caption (the embed core rejects an empty prompt). Caption-less IMAGE
    // sends stay blocked by the empty-text guard, exactly as before.
    const text =
      !rawText && useAttachment && (kind === "pdf" || kind === "document")
        ? DEFAULT_ATTACHMENT_CAPTION
        : rawText;
    if (!text) return;
    if (S.isGenerating) return;

    // Refuse HERE, before anything commits to a send: the draft stays in the box,
    // the attachment stays held, no turn is pushed and nothing reaches the embed.
    if (refuseIfNoModel("sendMessage")) return;

    // Likewise refuse a message the model's context cannot hold, before anything
    // commits: the draft stays in the box, no turn is pushed, nothing is sent.
    if (
      refuseIfTooLong(
        "sendMessage",
        {
          role: "user",
          content: useAttachment
            ? [attach.getAttachmentPart(), { type: "text", text: text }]
            : text,
        },
      )
    )
      return;

    S.isGenerating = true;
    S.setMessageListLive("off");

    // Stash the draft BEFORE the input is cleared, so a send that fails can put
    // it back. Stashes `text`, not rawText — the default-caption substitution
    // above has already run, so this is the string that will actually be sent,
    // and a restore therefore returns the person to exactly what they sent.
    stashDraft(text);

    // Clear the input.
    els.input.value = "";
    // Hide the draft token counter now the input is empty (Stage A).
    updateInputTokenCount();

    // Build the turn content. The attachment is cleared AFTER the turn is pushed
    // so its bytes live on in the stored turn.
    const attachmentRef = useAttachment ? held : null;
    const content = useAttachment
      ? [attach.getAttachmentPart(), { type: "text", text: text }]
      : text;

    // Push the user turn and render it. An attachment turn carries its byte-free
    // reference alongside the (bytes-bearing) content; the bytes live only for
    // this session and are dropped on save.
    const turn = { role: "user", content: content };
    if (attachmentRef) turn.attachment = attachmentRef;
    S.messages.push(turn);
    createUserBubble(content, S.messages.length - 1);
    if (useAttachment) attach.clearAttachment();
    scrollMessagesToBottom();

    // Hand off to the shared back half (assistant bubble → embed → stream).
    dispatchSend({ userPrompt: text });
  }

  /**
   * Refuse a send when no model is chosen — a withdrawn on-device thread, or
   * nothing usable set up (parcel 55; shared with edit-and-resend by parcel 56).
   * Both callers of the send back half call this BEFORE they change anything, so
   * a refused press leaves the draft, the thread and the saved session as they
   * were. Send and Re-send stay enabled on purpose (disabling a focused control
   * drops focus to <body> and cannot say why), so the press itself gets the
   * answer. One voice: the toast announces through the shared announcer, so no
   * announce() beside it.
   * @param {string} caller the calling function's name, for the log line only
   * @returns {boolean} true when the send was refused and the caller must return
   */
  function refuseIfNoModel(caller) {
    if (S.currentModel) return false;
    logWarn(caller + ": refused — no model is chosen");
    if (typeof window.notifyWarning === "function") {
      window.notifyWarning(NO_MODEL_REFUSAL);
    }
    return true;
  }

  /**
   * Refuse a send whose windowed conversation leaves the model no room to answer
   * (parcel H-20). Called BEFORE anything commits, so a refused press leaves the
   * draft, the thread and the saved session as they were. One voice: the toast
   * announces through the shared announcer, so no announce() beside it.
   * @param {string} caller the calling function's name, for the log line only
   * @param {{role: string, content: *}} newTurn the turn about to be added
   * @returns {boolean} true when the send was refused and the caller must return
   */
  function refuseIfTooLong(caller, newTurn) {
    const plan = planSend(newTurn);
    if (!plan.answer.contextExhausted) return false;
    logWarn(caller + ": refused — the message leaves no room in the model's context", S.currentModel);
    if (typeof window.notifyWarning === "function") {
      window.notifyWarning(TOO_LONG_REFUSAL);
    }
    return true;
  }

  /**
   * Shared send back-half: create the assistant bubble, set the per-turn embed
   * properties, apply the token window and fire the streaming request. Extracted
   * verbatim from sendMessage so a later edit-resend slice can reuse it.
   *
   * Owns the disableSend() side (moved here from sendMessage's front half); the
   * enable side stays with postGeneration/postError, which the callbacks below
   * call. assistantBubble is closed over by the callbacks.
   * @param {{userPrompt: string}} opts
   */
  async function dispatchSend(opts) {
    disableSend();

    // Arm the one-treatment-per-send guard at the very TOP of the function, not
    // beside the request below, because the no-engine-handle branch a few lines
    // down calls postError and returns without ever reaching the request. Reset
    // there and a previous send's stale TRUE would swallow that error silently,
    // leaving the user with a spinning typing indicator and nothing said.
    sendErrorHandled = false;

    // Empty assistant bubble + typing indicator.
    const assistantBubble = createAssistantBubble();
    addTypingIndicator(assistantBubble);
    // Immediate cue that work has started — heard right away. The clean full
    // read comes on completion ("Response ready."); we do NOT announce per chunk.
    S.announceToScreenReader("Generating response.");

    // Reuse the shared handle.
    const embed = getOrCreateEmbed();
    if (!embed) {
      postError(assistantBubble, {
        message: "Chat engine is not ready yet. Open the Chat tool and pick a model first.",
      });
      return;
    }

    // Set per-turn instance properties. embed.model = the FULL chosen id is what
    // routes the request to the right provider; no "local/" re-prefixing.
    embed.model = S.currentModel;
    const systemPrompt = S.els.systemInput ? S.els.systemInput.value.trim() : "";
    embed.systemPrompt = systemPrompt || undefined;
    embed.container = assistantBubble; // the embed renders its output here

    // Per-turn generation parameters from the Parameters panel. Reading the helpers
    // (not the elements) keeps the slider as the single source. max_tokens is set
    // BEFORE the budget block below, so the answer reservation tracks the slider.
    embed.temperature = S.getTemperature();
    embed.top_p = S.getTopP();
    embed.frequency_penalty = S.getFrequencyPenalty();
    embed.presence_penalty = S.getPresencePenalty();
    // Everything below follows the model actually being sent to, worked out NOW
    // (the model is set at five places, so the send is the one that must be
    // right): the refreshed range, the user's value lowered if it is above the
    // model's maximum, the limit-aware window (the user's value reserves the
    // answer room, as before) and the answer budget, capped by what the
    // conversation leaves in the model's context. Trims the PAYLOAD only —
    // S.messages and the on-screen thread are untouched.
    const plan = planSend(null);
    if (plan.answer.contextExhausted) {
      // Backstop for the one caller that reaches here without passing
      // sendMessage's pre-commit check (edit-and-resend). Nothing is sent.
      postError(assistantBubble, { tooLongForModel: true });
      return;
    }
    embed.max_tokens =
      typeof plan.answer.budget === "number" ? plan.answer.budget : DEFAULT_ANSWER_RESERVATION;
    const contextLimit = plan.contextLimit;
    const windowed = plan.windowed;
    announceTrim(windowed.dropped);
    if (windowed.dropped > 0) {
      logInfo("token budget: dropped", windowed.dropped, "oldest turn(s) to fit", contextLimit, "tokens for", S.currentModel);
    }
    const messagesForApi = windowed.messages;

    // THE FIRST AND ONLY AWAIT IN THIS FUNCTION, and it is placed here on
    // purpose: every synchronous step above — the assistant bubble, the typing
    // indicator, the "Generating response." cue, the embed properties and the
    // token window — has already run, so nothing a person sees or hears is
    // delayed by it. It is a no-op for any non-Foundry model. Making this
    // function async changes its return type to a Promise, which is safe for
    // both callers: sendMessage ignores the return, and chat-messages.js's
    // edit-resend (commitEdit) also ignores it and continues synchronously —
    // its own announcement still lands after the cue above, as its comment
    // there requires.
    await refreshFoundryTokenIfNeeded();

    embed
      .sendStreamingRequest({
        userPrompt: opts.userPrompt, // required by the embed core's validation
        messages: messagesForApi,
        onChunk: function () {
          // The embed writes the text into embed.container itself; we only clear
          // the typing indicator and keep the view pinned to the bottom.
          removeTypingIndicator(assistantBubble);
          scrollMessagesToBottom();
        },
        onComplete: async function (response) {
          // postGeneration owns the "Response ready." announcement (after the
          // badge is in place), so we do not announce again here.
          await postGeneration(assistantBubble, response);
          logInfo("response complete —", (response.text || "").length, "chars");
        },
        onError: function (error) {
          // postError owns the announcement now — it is the only place that
          // knows the status, and announcing here as well would speak twice.
          postError(assistantBubble, error);
          logError("send error:", (error && error.message) || error);
        },
      })
      .catch(function (error) {
        // The second of the two arrivals in the common case — postError's guard
        // makes it a no-op then. It is NOT redundant: when the failure bypasses
        // the embed core's onError this is the only path that treats it, which
        // is why it stays and why it, too, no longer announces.
        postError(assistantBubble, error);
        logError("send error (catch):", (error && error.message) || error);
      });
  }

  /**
   * Minimal cancel for this step: drop the generating flag and restore the send
   * controls. Full cancellation parity (aborting the in-flight request) is a
   * later step.
   */
  function cancel() {
    S.isGenerating = false;
    enableSend();
    logDebug("cancel — generating flag cleared, send re-enabled");
  }

  // ── Conversation-state UI seam ─────────────────────────────────────────────

  // Single source of truth for conversation-state-dependent UI. Every control
  // whose enabled/visible state depends on the thread (today: the clear button;
  // later, as we reach parity: sliders, regenerate, history) is updated HERE, and
  // callers that change the thread call updateConversationUI() afterwards rather
  // than toggling a control inline. This keeps controls from drifting out of sync
  // with the thread.
  function updateConversationUI() {
    const hasMessages = S.messages.length > 0;
    // A cleared thread blanks the developer panel through this single seam —
    // never by touching the panel's elements inline elsewhere. Guarded.
    if (!hasMessages && window.ChatDevPanel) window.ChatDevPanel.clear();
    if (S.els.clearBtn) {
      S.els.clearBtn.disabled = !hasMessages;
    }
    if (S.els.exportBtn) S.els.exportBtn.disabled = !hasMessages;
    // Re-check every Chat Save-as-Audio button through the container-scoped seam
    // exposed in commit 1. This is the single place every thread-state change
    // converges — the end of postGeneration (once S.isGenerating has flipped
    // false), edit re-sends, clears, and the post-restore sync — so the Save
    // button never stays stuck disabled from the one-microtask-too-early
    // enabled-state read on the live send path. Guarded because this seam also
    // runs on the init/restore path; a no-op is preferable to a throw if the
    // messages module is somehow not yet registered.
    if (
      window.ChatMessages &&
      typeof window.ChatMessages.refreshAllChatSaveAudioButtons === "function"
    ) {
      window.ChatMessages.refreshAllChatSaveAudioButtons();
    }
    // Empty-log tab stop: a role="log" region only earns a tab stop when it has
    // content to scroll. Keep it focusable when populated so keyboard users can
    // arrow-scroll it; drop the tab stop when empty so it is not a dead stop.
    if (S.els.messageList) {
      if (hasMessages) {
        S.els.messageList.setAttribute("tabindex", "0");
      } else {
        S.els.messageList.removeAttribute("tabindex");
      }
    }
    // Starter prompts: show when the thread is empty, hide when it has messages.
    if (window.ChatChips && typeof window.ChatChips.syncToConversationState === "function") {
      window.ChatChips.syncToConversationState();
    }
    // Previous / Next question buttons (parcel P10): re-check whether they show. Guarded.
    if (window.ChatTurnNav) window.ChatTurnNav.refresh();
    // Future parity controls hook in here.
  }

  // ── Clear conversation ─────────────────────────────────────────────────────

  // Confirm-then-clear, no archive (Chat has no history). Local Chat consumes
  // window.safeConfirm asynchronously (it returns a Promise), so we await it here
  // and match that contract. performClear() (confirmed in 5b) already clears the
  // session, empties S.messages and the message list, focuses the input, and
  // announces "Conversation cleared." — we do not duplicate any of that; we only
  // confirm, call performClear, then refresh the UI seam.
  async function handleClear() {
    if (S.messages.length === 0) return; // nothing to clear
    const ok =
      typeof window.safeConfirm === "function"
        ? await window.safeConfirm(
            "Clear this conversation? This cannot be undone.",
            "Confirm",
            // DECLARED, and deliberately NOT the opener. #chat-clear is the
            // control that opened this confirmation, and performClear() below
            // disables it — so naming it reproduces the defect this
            // declaration exists to cure, on both motion arms and for two
            // different reasons. Under prefers-reduced-motion:reduce the whole
            // focus restore completes INSIDE close(), before safeConfirm
            // resolves and therefore before performClear runs, so the opener is
            // still enabled at the instant it is checked and is destroyed a
            // moment later; under no-preference it is already disabled when
            // finishClose runs 200ms later, .focus() is a silent no-op, and the
            // lower tiers never get a turn because they sit in the else.
            //
            // #chat-input is the message box the person will use next. It is
            // live before the clear and live after it — performClear focuses it
            // itself on the arm where that call is not swallowed by the
            // background inert sweep — so it is the one target that survives
            // whichever order the two run in.
            { returnFocusTo: "chat-input" },
          )
        : window.confirm("Clear this conversation? This cannot be undone.");
    if (!ok) return;
    // afterModalClose: safeConfirm resolves while its modal still holds the top
    // layer, so an announcement made here lands in an ignored region and is not
    // spoken — measured silent on both motion arms on this journey. See the note
    // on MODAL_CLOSE_ANNOUNCE_DELAY_MS in chat/chat-persistence.js.
    window.ChatPersistence.performClear({ afterModalClose: true });
    updateConversationUI();
    // Clear leaves the box as it was; re-assert the default for the selected model.
    applyDefaultSystemPrompt(S.currentModel);
  }

  // ── Global handlers + wiring ───────────────────────────────────────────────

  window.chatSend = sendMessage;
  window.chatCancel = cancel;

  // Inert guard for a model-ignored sampling slider. chat.js marks a slider
  // aria-disabled="true" (and records data-preserved-value) when the selected
  // model ignores that parameter. A keyboard nudge must then be a no-op: restore
  // the preserved value so the nudge is reverted, and report that the listener
  // should bail before updating any value output or description. With the CSS's
  // pointer-events:none this makes the dimmed control fully inert, while its
  // preserved value still reaches dispatchSend unchanged (the provider wire drops
  // the ignored param model-side). Returns true when it reverted so the caller
  // returns early. Only ever true for the four sampling sliders chat.js dims.
  function revertIfSamplingDisabled(slider) {
    if (slider.getAttribute("aria-disabled") !== "true") return false;
    const preserved = slider.getAttribute("data-preserved-value");
    if (preserved !== null) slider.value = preserved;
    return true;
  }

  function wire() {
    if (wired) return;
    const els = S.els;
    if (els.sendBtn) {
      els.sendBtn.addEventListener("click", function () {
        window.chatSend();
      });
    }
    if (els.cancelBtn) {
      els.cancelBtn.addEventListener("click", function () {
        window.chatCancel();
      });
    }
    if (els.clearBtn) {
      els.clearBtn.addEventListener("click", function () {
        handleClear();
      });
    }
    if (els.input) {
      // Enter sends; Shift+Enter inserts a newline.
      els.input.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          window.chatSend();
        }
      });
      // Live draft token estimate — a SEPARATE "input" listener from the keydown
      // above. Visible-only; never announced (Stage A).
      els.input.addEventListener("input", updateInputTokenCount);
    }
    // Sign-out drops the draft stash (F2-13b). Signing out is a deliberate
    // handover signal — it is the moment somebody on a shared machine expects
    // their traces gone — so a draft they never got to send must not outlive it.
    //
    // Tested for isSignedIn === false SPECIFICALLY, not merely "not true". A
    // "renewal-failed" event fires while the person is still signed in, and that
    // is the very case this stage exists to protect: their token expired, their
    // send failed, and their text must survive so they can sign in and retry.
    // Clearing on anything falsy would throw that draft away at exactly the
    // wrong moment.
    //
    // Touches the stash and NOTHING else — no announcement (this is not a state
    // change anybody needs read to them, and the sign-in card already announces
    // sign-out through the shared announcer), and never the input box.
    if (window.EntraAuth && typeof window.EntraAuth.CHANGE_EVENT === "string") {
      window.addEventListener(window.EntraAuth.CHANGE_EVENT, function (event) {
        const detail = event && event.detail ? event.detail : {};
        if (detail.isSignedIn === false) clearDraftStash();
      });
    }
    // Parameters panel (5c-i): live value + description on drag. The banding is
    // owned by the shared description helpers — we do not reimplement it here.
    if (els.temperatureSlider) {
      els.temperatureSlider.addEventListener("input", function () {
        if (revertIfSamplingDisabled(els.temperatureSlider)) return;
        const val = parseFloat(els.temperatureSlider.value);
        if (els.temperatureValue) els.temperatureValue.textContent = val.toFixed(1);
        if (els.temperatureDesc) els.temperatureDesc.textContent = S.getTemperatureDescription(val);
      });
    }
    if (els.topPSlider) {
      els.topPSlider.addEventListener("input", function () {
        if (revertIfSamplingDisabled(els.topPSlider)) return;
        const val = parseFloat(els.topPSlider.value);
        if (els.topPValue) els.topPValue.textContent = val.toFixed(2);
      });
    }
    if (els.frequencyPenaltySlider) {
      els.frequencyPenaltySlider.addEventListener("input", function () {
        if (revertIfSamplingDisabled(els.frequencyPenaltySlider)) return;
        const val = parseFloat(els.frequencyPenaltySlider.value);
        if (els.frequencyPenaltyValue) els.frequencyPenaltyValue.textContent = val.toFixed(1);
      });
    }
    if (els.presencePenaltySlider) {
      els.presencePenaltySlider.addEventListener("input", function () {
        if (revertIfSamplingDisabled(els.presencePenaltySlider)) return;
        const val = parseFloat(els.presencePenaltySlider.value);
        if (els.presencePenaltyValue) els.presencePenaltyValue.textContent = val.toFixed(1);
      });
    }
    if (els.maxTokensSlider) {
      els.maxTokensSlider.addEventListener("input", function () {
        answerLengthChosenByPerson = true;
        setMaxTokens(els.maxTokensSlider.value);
      });
    }
    if (els.maxTokensNumber) {
      els.maxTokensNumber.addEventListener("change", function () {
        answerLengthChosenByPerson = true;
        setMaxTokens(els.maxTokensNumber.value);
      });
    }
    els.maxTokensPresets.forEach(function (btn) {
      btn.addEventListener("click", function () {
        answerLengthChosenByPerson = true;
        setMaxTokens(btn.dataset.tokens);
      });
    });
    // Guaranteed initial sync so the number field matches the slider on load.
    if (els.maxTokensSlider) setMaxTokens(els.maxTokensSlider.value);
    // System-prompt preset (5c-ii-b): selecting a preset fills the system box from
    // the shared S.SYSTEM_PRESETS map; "None (custom)" clears it. Textarea only —
    // Chat has no welcome card / currentEmbed to touch.
    if (els.presetSelect) {
      els.presetSelect.addEventListener("change", function () {
        if (!els.systemInput) return;
        const key = els.presetSelect.value;
        // Parcel 15d: the Chat-only default prompt is offered as a named preset. It
        // is not in the shared map (Local Chat's), so it is resolved here; and a
        // person's own choice of it is remembered so a model change does not undo it.
        defaultChosenByPerson = key === DEFAULT_PRESET_KEY;
        if (key === DEFAULT_PRESET_KEY) {
          els.systemInput.value = FOUNDRY_DEFAULT_SYSTEM_PROMPT;
        } else if (key && S.SYSTEM_PRESETS[key]) {
          els.systemInput.value = S.SYSTEM_PRESETS[key];
        } else {
          els.systemInput.value = "";
        }
        // The answer room follows the box (parcel 15f).
        if (S.currentModel) /*15F-REAPPLY-MENU*/ applyModelTokenRange(S.currentModel);
        S.logInfo("Chat system-prompt preset changed to:", key || "none (custom)");
      });
    }
    // Parcel P8a: the room follows the box (parcel 15f), so it is re-applied when the
    // person types, pastes, cuts or empties it, not only at Send; otherwise the slider
    // shows one value and Send uses another. Silent, as applyModelTokenRange is.
    if (els.systemInput) {
      els.systemInput.addEventListener("input", function () {
        if (S.currentModel) /*P8A-REAPPLY-INPUT*/ applyModelTokenRange(S.currentModel);
      });
    }
    wired = true;
  }

  // ── Foundry default system prompt (parcel 15c; text replaced at parcels 15f and 15l) ─
  // Source: .claude/measurements/p15i-reword-v2/draft-v3b.txt, held here byte for
  // byte (v2 until parcel 15l). Parcel 15e (.claude/measurements/p15e-prompt-v1-v2/report.md)
  // measured v2 against the 15c text on these models: a drawn visual on 91 of 95
  // explain replies against 68. Parcel 15k measured v3b against v2 on Foundry, 22 of
  // 23 models (gpt-6-astra untested): visual on E1-E5, 102 of 110 (v3b) against 105
  // (v2); on the held-out C1-C3, 22 of 66 (v3b) against 43 (v2).
  // Text replaced at parcel 15l. Foundry only: no OpenRouter model gets it by
  // model, and nothing crosses the provider streams. Chat-only map — Local Chat's
  // SYSTEM_PRESETS is shared and is deliberately not touched.
  const FOUNDRY_DEFAULT_SYSTEM_PROMPT = [
    "You write accessible, well-structured answers in British English. Your replies are rendered as rich Markdown, so use its features to make an answer easier to follow.\n",
    "\n",
    "WHEN TO ADD A VISUAL\n",
    "Before you write, ask: does the subject itself contain steps, a cycle, quantities or options that sit side by side? If it does, add one visual from the list below. If it does not, write prose only, however the question is worded. \"Explain\" does not by itself call for a picture.\n",
    "- Steps, cause and effect, a cycle or a decision: a mermaid diagram.\n",
    "- Numbers over time, or a comparison of amounts: a chart.\n",
    "- Options or features set side by side: a table (a table counts as a visual).\n",
    "Put one sentence before each visual saying what it shows, and still explain it in words. For greetings, short facts, opinions and code, write plain prose.\n",
    "\n",
    "RULES\n",
    "- Never start a reply with a code fence, and never put a table inside a code block.\n",
    "- Use headings in order (## then ###). Keep answers focused, but do not leave out a visual that would help just to save space.\n",
    "- Every image needs alt text. Every link needs descriptive text.\n",
    "- Put a short sentence of context before a diagram, chart or equation, and say in words what it shows.\n",
    "\n",
    "MARKDOWN THAT RENDERS\n",
    "Tables: pipe tables with a header row (sortable on screen). Task lists: - [x] done, - [ ] to do. ==highlight==, ~~strike~~, H~2~O, E=mc^2^, footnotes [^1] with [^1]: text, containers ::: info, ::: warning or ::: danger (closed by :::), [[toc]] for long documents.\n",
    "\n",
    "MATHS: always LaTeX, never plain text. Inline: $x^2$ or \\(x^2\\). Display: $$ ... $$ on its own lines. Example: $$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$\n",
    "\n",
    "DIAGRAMS: a ```mermaid fence whose first line is the diagram type. These render well:\n",
    "flowchart TD, sequenceDiagram, stateDiagram-v2, classDiagram, gantt, pie, xychart-beta, mindmap, timeline, kanban, block-beta, C4Context.\n",
    "- One diagram per fence, valid Mermaid only, nothing else inside the fence.\n",
    "- Put labels containing brackets, quotes, colons or commas in double quotes.\n",
    "- Do not set colours, themes, styles or %%{init}%% directives; the page supplies them.\n",
    "- Keep diagrams small enough to read (about 12 nodes or fewer); split large ones.\n",
    "Example:\n",
    "```mermaid\n",
    "flowchart TD\n",
    "    A[Question] --> B{Clear?}\n",
    "    B -->|Yes| C[Answer]\n",
    "    B -->|No| D[Ask for detail]\n",
    "```\n",
    "Pie: pie title Browser share, then lines such as \"Chrome\" : 62. Gantt: needs dateFormat YYYY-MM-DD and task lines such as Draft :a1, 2026-03-02, 5d.\n",
    "\n",
    "CHARTS: a ```chart fence holding JSON for Chart.js v3+ (bar, line, pie, doughnut, radar, scatter). Use \"x\" and \"y\" scale keys, give a title and axis titles, and never specify colours.\n",
    "```chart\n",
    "{\"type\":\"bar\",\"data\":{\"labels\":[\"A\",\"B\"],\"datasets\":[{\"label\":\"Score\",\"data\":[85,45]}]},\"options\":{\"plugins\":{\"title\":{\"display\":true,\"text\":\"Scores\"}},\"scales\":{\"y\":{\"title\":{\"display\":true,\"text\":\"Score\"}},\"x\":{\"title\":{\"display\":true,\"text\":\"Group\"}}}}}\n",
    "```\n",
    "\n",
    "CODE: fenced with the language name, e.g. ```javascript.\n",
  ].join("");

  // The preset-menu value for the default prompt (tools.html #chat-preset-select),
  // and whether the person picked it themselves rather than the model change
  // filling it (parcel 15d).
  const DEFAULT_PRESET_KEY = "visual";
  let defaultChosenByPerson = false;

  // The four after grok-4.7 drew every fence with the v2 text at 4,096 (parcel 15e, part C).
  const FOUNDRY_DEFAULT_PROMPT_MODEL_IDS = Object.freeze([
    "azure-openai/Llama-3.3-70B-Instruct",
    "azure-openai/Llama-4-Maverick-17B-128E-Instruct-FP8",
    "azure-openai/Mistral-Large-3",
    "azure-openai/cohere-command-a",
    "azure-openai/gpt-4.1",
    "azure-openai/gpt-4.1-mini",
    "azure-openai/gpt-4.1-nano",
    "azure-openai/gpt-4o",
    "azure-openai/gpt-5.4",
    "azure-openai/gpt-5.4-mini",
    "azure-openai/gpt-5.5",
    "azure-openai/gpt-5.6-luna",
    "azure-openai/gpt-5.6-sol",
    "azure-openai/gpt-5.6-terra",
    "azure-openai/gpt-6-astra",
    "azure-openai/gpt-6-luna",
    "azure-openai/gpt-6-sol",
    "azure-openai/gpt-6.1-sol",
    "azure-openai/gpt-6.1-terra",
    "azure-openai/grok-4.7",
    "azure-openai/DeepSeek-V3.2",
    "azure-openai/o4-mini",
    "azure-openai/Phi-4",
    "azure-openai/Kimi-K2.5",
  ]);

  /**
   * Keep the system box in step with the selected model without ever replacing
   * the person's text. Fills the box with the default only when it is empty or
   * already holds the default exactly; clears it, on a move to an unlisted model,
   * only when it still holds the default exactly. Silent by design: this is
   * selection-time state, not an event the person caused, and the box sits in a
   * collapsed disclosure (AGENTS.md: announce changes, never the initial set).
   * Chat saves no system prompt, so re-applying on selection, restore and Clear
   * is the persistence.
   */
  function applyDefaultSystemPrompt(modelId) {
    // Restore and Clear reach here without passing the picker, so the answer room
    // (parcel 16b) is re-asserted alongside the prompt. Silent for the same reason.
    if (modelId) applyModelTokenRange(modelId);
    const box = S.els ? S.els.systemInput : null;
    if (!box) return;
    // A textarea normalises line breaks to LF, so compare against LF text.
    const untouched = box.value === "" || box.value === FOUNDRY_DEFAULT_SYSTEM_PROMPT;
    if (!untouched) return;
    if (box.value !== FOUNDRY_DEFAULT_SYSTEM_PROMPT) defaultChosenByPerson = false;
    // A default the person chose from the menu stays through a model change.
    const wanted = defaultChosenByPerson || FOUNDRY_DEFAULT_PROMPT_MODEL_IDS.includes(modelId);
    const next = wanted ? FOUNDRY_DEFAULT_SYSTEM_PROMPT : "";
    const changed = box.value !== next;
    if (changed) box.value = next;
    // Keep the menu naming what the box holds. Only when the box changed, so a
    // menu the person set is never moved. Assigning .value fires no event: silent.
    const menu = S.els ? S.els.presetSelect : null;
    if (changed && menu) menu.value = wanted ? DEFAULT_PRESET_KEY : "";
    // The room above was read before the box changed (parcel 15f).
    if (changed && modelId) /*15F-REAPPLY-FILL*/ applyModelTokenRange(modelId);
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  /**
   * Initialise the Chat core send loop. Idempotent — re-caches the message-area
   * elements and wires the static buttons exactly once. Safe to call before or
   * after chat.js's picker init, because the handle is fetched lazily at send
   * time, not here.
   */
  function init() {
    cacheElements();
    wire();
    // Restore any saved session once on load (cacheElements() above has populated
    // S.els.messageList, which the restore path rebuilds into). Persistence binds
    // its own state via its default window.ChatState capture — core does not call
    // attach on the other modules, so we do not add an attach call here. init() is
    // not async and self-runs on DOMContentLoaded, so kick the restore off without
    // blocking; show the banner only when a thread was actually restored.
    window.ChatPersistence.restoreSession().then(function (restored) {
      if (restored) {
        window.ChatPersistence.showRestoreBanner();
      }
      // In all cases, sync the conversation-state UI once after restore resolves
      // through the single seam, so the clear button reflects whether a thread was
      // restored (enabled) or not (disabled on a fresh load).
      updateConversationUI();
    });
    logInfo("init complete (core send loop wired)");
  }

  // Self-init on DOM-ready. The step-1 message-area elements are static HTML, so
  // wiring does not depend on the tool being switched to; and S.embed is read
  // lazily at send time (by then chat.js's init/refresh has built it). This keeps
  // chat-core.js self-contained — no edit to chat.js's lifecycle is required.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  // ── Expose singleton ───────────────────────────────────────────────────────
  window.ChatCore = {
    init: init,
    sendMessage: sendMessage,
    _dispatchSend: dispatchSend,
    // The no-model refusal, shared with edit-and-resend (chat-messages.js
    // commitEdit), which reaches _dispatchSend without passing sendMessage.
    _refuseIfNoModel: refuseIfNoModel,
    _getOrCreateEmbed: getOrCreateEmbed,
    _postGeneration: postGeneration,
    _updateConversationUI: updateConversationUI,
    // Refresh the visible draft token counter — called by chat.js on model change
    // (Stage B) so the >50% warning re-computes against the new context window.
    _updateInputCounter: updateInputTokenCount,
    // Pure post-turn token-readout composer (Stage D) — exposed for inspection /
    // cross-provider verification (OpenRouter and Foundry usage share the keys).
    _composeTokenReadout: composeTokenReadout,
    applyTokenWindow: applyTokenWindow,
    // Answer length follows the model (parcel H-20): the picker refreshes the
    // range through _applyModelTokenRange; the other two are exposed for inspection.
    _applyModelTokenRange: applyModelTokenRange,
    // Parcel P22e: what the last _applyModelTokenRange call did to a person's value,
    // as a copy ({ kind, value }) or null. Read by chat.js reflectSelection right
    // after its own call, because the default-prompt call that follows resets it.
    _lastLengthMove: function () {
      return lastLengthMove ? { kind: lastLengthMove.kind, value: lastLengthMove.value } : null;
    },
    // Foundry default system prompt (parcel 15c): called by chat.js reflectSelection().
    _applyDefaultSystemPrompt: applyDefaultSystemPrompt,
    _foundryDefaultPromptModelIds: FOUNDRY_DEFAULT_PROMPT_MODEL_IDS,
    _foundryDefaultSystemPrompt: FOUNDRY_DEFAULT_SYSTEM_PROMPT,
    _modelOutputMax: modelOutputMax,
    _answerFloorFor: answerFloorFor,
    // Parcel P22b test hook: read the "person chose the length" flag, optionally
    // setting it, and return the value it had before. Nothing in the product calls it.
    _answerLengthChosen: function (next) {
      const was = answerLengthChosenByPerson;
      if (typeof next === "boolean") answerLengthChosenByPerson = next;
      return was;
    },
    _resolveAnswerBudget: resolveAnswerBudget,
    // Wire-normalisation of one turn's content (Unified Chat attachments) —
    // exposed for inspection: preserves live arrays, collapses byte-free refs.
    _normaliseTurnForWire: normaliseTurnForWire,
    _contentImageCount: contentImageCount,
  };
})();
