/**
 * OpenRouter Embed API - Microsoft Foundry Provider (Stage 2, Task 2.1)
 *
 * Concrete provider implementing the contract from `providers/_interface.js`
 * for Azure AI Foundry's OpenAI-compatible v1 surface. Provider id is
 * 'azure-openai'. Self-registers with `window.EmbedProviderRegistry` on load.
 *
 * Unlike the OpenRouter provider — which delegates transport to
 * `window.openRouterClient` — this provider owns its own transport: it
 * does its own `fetch` + SSE reading + parsing. The four contract methods
 * (buildRequest, endpoint, parseStreamChunk, parseResponse) are joined
 * by two transport methods (streamRequest, request) that mirror the
 * OpenRouter client's `(messages, options)` signature. Core.js dispatches
 * to these via a `typeof provider.streamRequest === 'function'` check —
 * see openrouter-embed-core.js for the dispatch surface.
 *
 * Stage 2 scope:
 *   - Task 2.1 (this file): adapter + transport, max_tokens → max_completion_tokens
 *   - Task 2.4 (extends this file): reasoning-model temperature drop
 *   - Task 2.6: empirical verification of reasoning content extraction
 *
 * Configuration: arrives via `options.providerConfig` from core.js.
 * Task 2.2 wires the source of that config; until then, `endpoint()`
 * and the transport methods throw a clear error if config is absent.
 *
 * @version 1.0.0 (Stage 2, Task 2.1)
 */

(function () {
  "use strict";

  // ============================================================================
  // LOGGING CONFIGURATION
  // ============================================================================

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
      console.error(`[EmbedFoundryProvider ERROR] ${message}`, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[EmbedFoundryProvider WARN] ${message}`, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[EmbedFoundryProvider INFO] ${message}`, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[EmbedFoundryProvider DEBUG] ${message}`, ...args);
  }

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  // OpenAI-compatible v1 chat completions path on the Foundry proxy.
  // The proxy forwards POST /openai/v1/chat/completions to
  // https://<resource>.openai.azure.com/openai/v1/chat/completions
  // (see foundry-proxy/worker.js#forwardToFoundry).
  const PROXY_PATH = "/openai/v1/chat/completions";

  // localStorage keys for user-configured proxy URL and optional user token.
  // Set Up tool (setup-tool.js) writes these; this provider reads them as
  // a fallback when no explicit providerConfig was passed to the embed.
  const LS_PROXY_URL_KEY = "foundryProxyUrl";
  const LS_USER_TOKEN_KEY = "foundry-user-token";

  // The EntraAuth scope name this provider authenticates against. Matches the
  // "foundry" key in SCOPES in auth/entra-auth.js.
  const ENTRA_SCOPE_NAME = "foundry";

  // Built-in last-resort proxy URL. Hits this when neither
  // providerConfig.proxyUrl nor localStorage.getItem('foundryProxyUrl')
  // yields a non-empty string. Kept here so direct OpenRouterEmbed
  // instantiation works out of the box for the project author.
  //
  // THIS IS THE AZURE UK SOUTH CONTAINER APP AS OF 21 SEPTEMBER 2026, NOT THE
  // CLOUDFLARE WORKER. Owner decision, taken for tester reach: the whole
  // service is beta, and a beta host nobody selects finds no bugs. The two
  // hosts run the same foundry-proxy/worker.js logic, so this is a change of
  // network path rather than of behaviour.
  //
  // THE CONSEQUENCE, ACCEPTED RATHER THAN ENGINEERED AROUND: Cloudflare used
  // to be stored as ABSENCE, so "chose Cloudflare" and "never chose" were
  // indistinguishable and BOTH now arrive here at Azure. That trade still
  // exists and simply runs the other way — "chose Azure" and "never chose" are
  // now the ones stored identically. No migration, no second key, no version
  // flag: a second persisted key that can disagree with this one is the
  // wrong-host bug the proxy picker exists to prevent.
  //
  // KEEP IN STEP with the five other copies of this value — the sibling
  // DEFAULT_PROXY_URL in azure-openai-responses.js and
  // openrouter-embed-transcribe.js, the FOUNDRY_PROXY_FALLBACK in chat/chat.js
  // and image-describer/image-describer-controller-generate.js, and
  // FOUNDRY_AZURE_PROXY_URL in setup-tool/setup-tool.js. The host itself is
  // recorded in .claude/appservice/README.md, which is the record of what is
  // actually deployed.
  const DEFAULT_PROXY_URL =
    "https://accesstools-proxy-staging.politebeach-5f8ce065.uksouth.azurecontainerapps.io";

  // SSE [DONE] terminator marker per OpenAI streaming convention.
  const SSE_DONE_MARKER = "[DONE]";

  // Deployment-name patterns for models that reject `temperature` and `top_p`.
  // The Foundry adapter drops these sampling parameters from the wire body
  // when the deployment matches any pattern below. Tested against the STRIPPED
  // deployment id (e.g. "gpt-5.4-mini"), not the prefixed library id
  // ("azure-openai/gpt-5.4-mini") — see buildRequest for sequencing.
  //
  // Initial list per Stage 0 empirical findings + the staged plan's Task 2.4
  // spec. Adding a new reasoning model to a Foundry resource? Add its
  // deployment-name pattern here. Future Stage 4 work may migrate this into
  // a Provider-contract field; until then, single source of truth lives at
  // the wire-format layer.
  const REASONING_MODEL_PATTERNS = [
    // EVERY ENTRY IS ANCHORED TO A DEPLOYMENT THAT EXISTS. No family
    // wildcards (parcel 9, 16 September 2026) — see "WHY ENUMERATED AND NOT
    // REGISTRY-DERIVED" below for the measurement that settled it, and for
    // what would have to change before the registry could drive this table.
    /^gpt-5\.4-mini$/i, // was inside /^gpt-5.*-mini.*$/i
    /^gpt-5-mini$/i, // was inside /^gpt-5.*-mini.*$/i
    /^gpt-5$/i, // gpt-5 (bare) rejects temperature/top_p — NOT 5.1/5.2/5.4 which accept them
    /^gpt-oss-120b$/i, // was /^gpt-oss.*$/i; the only gpt-oss deployment that exists
    /^o3$/i, // was /^o3.*$/i; the only o3-family deployment that exists
    /^o4-mini$/i, // was /^o4.*$/i; the only o4-family deployment that exists
    // /^o1.*$/i was RETIRED here: it matched ZERO of the 43 deployments on
    // accesstools-foundry-uk (measured against discover-2026-09-14.json), so
    // it only ever spoke about models nobody has deployed or probed.

    // Added 29 August 2026. Each of the five below was measured REFUSING all
    // four sampling parameters (temperature, top_p, frequency_penalty,
    // presence_penalty) by .claude/foundry-catalogue/probe.mjs on 27-28 August
    // 2026, one deployment at a time — the classify-don't-infer routine, not a
    // family guess. They were registered in js/foundry-model-definitions.js at
    // fa66522 and the wire-format gate was not widened to match, so a live send
    // returned HTTP 400 "Unsupported value: 'temperature' does not support 0.7
    // with this model" until this entry landed.
    //
    // ANCHORED EXACTLY, per the lesson-22 rule: a family pattern such as
    // /^gpt-5\.6.*$/i would also capture deployments nobody has probed, and
    // breadth is a bug wherever the family is mixed. gpt-5.4-nano in
    // particular has NEVER been probed and is deliberately NOT matched here.
    /^gpt-5-nano$/i,
    /^gpt-5\.5$/i,
    /^gpt-5\.6-terra$/i,
    /^gpt-5\.6-luna$/i,
    /^gpt-5\.6-sol$/i,

    // Added 17 September 2026, parcel 11-foundry-add-sweep. Deployed and then
    // PROBED BEFORE REGISTRATION, which is the order the closing note below
    // made mandatory. Measured refusing all four sampling parameters
    // (results/probe-gpt-6-astra-2026-09-17.json): temperature returns
    // unsupported_value "Only the default (1) value is supported", the other
    // three return unsupported_parameter.
    //
    // ANCHORED EXACTLY, for the rule parcel 9 established rather than for any
    // property of this model's name.
    //
    // CORRECTED 17 September 2026, parcel 12. This comment previously justified
    // the anchor by saying "the catalogue also carries gpt-6-astra-pro, a
    // DIFFERENT model never deployed or probed on this resource". THERE IS NO
    // SUCH MODEL. `.claude/foundry-catalogue/results/discover-2026-09-17.json`,
    // committed in the very commit that added these two entries, holds exactly
    // ONE row matching /gpt-6/i: `gpt-6-astra` at version 2026-09-03. The
    // sibling was invented, and an invented reason is worse than no reason —
    // it is a factual claim about the catalogue that a later reader would have
    // had no cause to doubt and every cause to repeat.
    //
    // The real reason is stronger and needs no sibling. Parcel 9 (35fbd73,
    // "every wildcard goes") removed EVERY family wildcard from this file on
    // purpose: /^gpt-oss.*$/i, /^o3.*$/i, /^o4.*$/i and /^gpt-5.*-mini.*$/i all
    // became exact anchors, and /^o1.*$/i was retired outright for matching
    // nothing. A family pattern claims a capability reading for deployments
    // nobody has probed, which is exactly the evidence-free generalisation this
    // lane exists to refuse. So an exact anchor is the house rule here, and a
    // new entry needs no local justification to earn one — it would need a
    // justification to DEPART from one.
    /^gpt-6-astra$/i,

    // Added 27 September 2026, parcel 46. Both deployed by the owner that day
    // and PROBED BEFORE REGISTRATION. Each measured refusing all four sampling
    // parameters (results/probe-gpt-6-luna-2026-09-27.json and
    // results/probe-gpt-6-sol-2026-09-27.json), with the same code pair as
    // astra. Anchored exactly, per the parcel-9 rule above.
    /^gpt-6-luna$/i,
    /^gpt-6-sol$/i,

    // Added 13 October 2026, MR-7. Deployed by the owner that day and PROBED
    // BEFORE REGISTRATION (results/probe-gpt-6.1-sol-2026-10-13.json): all four
    // sampling parameters refused with the same code pair as gpt-6-sol.
    // Anchored exactly, per the parcel-9 rule above.
    /^gpt-6\.1-sol$/i,

    // Added 27 October 2026, MR-9T. Deployed by the owner that day and PROBED
    // BEFORE REGISTRATION (results/probe-gpt-6.1-terra-2026-10-27.json): all
    // four sampling parameters refused with the same code pair as gpt-6.1-sol.
    // Anchored exactly, per the parcel-9 rule above.
    /^gpt-6\.1-terra$/i,

    // Added 24 November 2026, MR-13T. Deployed by the owner that day and PROBED
    // BEFORE REGISTRATION (results/probe-gpt-6.2-sol-2026-11-24.json and
    // results/probe-gpt-6.2-astra-2026-11-24.json): all four sampling
    // parameters refused on both, temperature unsupported_value and the other
    // three unsupported_parameter, the same code pair as gpt-6.1-terra.
    // Anchored exactly, per the parcel-9 rule above.
    /^gpt-6\.2-sol$/i,
    /^gpt-6\.2-astra$/i,

    // Added 22 December 2026, MR-17T. Deployed by the owner that day and PROBED
    // BEFORE REGISTRATION (results/probe-gpt-6.3-astra-2026-12-22.json): all
    // four sampling parameters refused with the same code pair as gpt-6.2-astra.
    // Anchored exactly, per the parcel-9 rule above.
    /^gpt-6\.3-astra$/i,
  ];

  // Deployment-name patterns for models whose strict MaaS schema rejects
  // `max_completion_tokens` (HTTP 422 extra_forbidden, confirmed 19 June 2026)
  // and require plain `max_tokens` instead. Tested against the STRIPPED
  // deployment id (e.g. "Mistral-Large-3"), not the prefixed library id.
  // Add new strict surfaces here.
  const PLAIN_MAX_TOKENS_PATTERNS = [/^Mistral-Large-3$/i];

  // Deployment-name patterns for models that ACCEPT temperature and top_p but
  // REFUSE presence_penalty and frequency_penalty. A partial refusal, so it
  // cannot ride on REASONING_MODEL_PATTERNS, which drops all four: that would
  // strip two parameters these models accept. Tested against the STRIPPED
  // deployment id. Anchored exactly, per the parcel-9 rule above.
  //
  // Added 13 October 2026, MR-7. grok-4.7's probe
  // (results/probe-grok-4.7-2026-10-13.json) recorded temperature and top_p
  // accepted and both penalties refused with HTTP 400. The wire-check of the
  // shipped body (results/wire-check-2026-10-13-grok-4.7.json) then showed why
  // it matters: the embed sends both penalties at 0 on every request
  // (openrouter-embed-core.js), and that body was refused, "Model grok-4.7 does
  // not support p…", while the same body without them answered HTTP 200.
  const PENALTY_UNSUPPORTED_PATTERNS = [/^grok-4\.7$/i];

  // Reasoning-budget floor for chat-surface models that spend hidden reasoning
  // budget before any visible content. A tiny token cap is consumed entirely by
  // that hidden phase, yielding a completed-but-EMPTY answer (observed for Kimi
  // at a 60-token cap, 19 June 2026). We raise sub-floor caps to this value.
  //
  // DISTINCT from REASONING_MODEL_PATTERNS: these models accept temperature/top_p
  // (Kimi does), they just need a minimum budget. Mirrors the Responses provider's
  // REASONING_OUTPUT_FLOOR, but at a far smaller, probe-sized value (1024 vs 16000)
  // because the chat surface only needs enough headroom to emit visible content.
  const REASONING_BUDGET_FLOOR = 1024;
  const REASONING_BUDGET_FLOOR_PATTERNS = [
    /^Kimi-K2\.5$/i,
    /^gpt-oss-120b$/i, // was /^gpt-oss.*$/i; enumerated with the table above

    // Added 29 August 2026. Hidden reasoning spend measured on an image task
    // by .claude/foundry-catalogue/probe.mjs, three runs each (27-28 August
    // 2026): gpt-5-nano 398/782/462, gpt-5.5 63/79/104, gpt-5.6-terra
    // 55/102/61, gpt-5.6-luna 68/70/59, gpt-5.6-sol 8/8/8. All five sit
    // comfortably under 1024, so the standard floor is sufficient — but none
    // was in ANY floor list before today, so a caller passing a small cap got
    // a completed-but-empty answer with no error. Anchored exactly, same rule
    // as REASONING_MODEL_PATTERNS above.
    /^gpt-5-nano$/i,
    /^gpt-5\.5$/i,
    /^gpt-5\.6-terra$/i,
    /^gpt-5\.6-luna$/i,
    /^gpt-5\.6-sol$/i,

    // Added 17 September 2026, parcel 11-foundry-add-sweep. Hidden reasoning
    // spend measured on the same image task, three runs: 37 / 50 / 44
    // completion tokens, and NOT empty at a high cap on any run. That sits
    // comfortably under 1024, so the standard floor is sufficient and the HIGH
    // floor is deliberately not used — the same reading that placed the five
    // above. Anchored exactly, per the parcel-9 no-wildcards rule set out in
    // REASONING_MODEL_PATTERNS above — NOT for the gpt-6-astra-pro reason this
    // line used to cite, which was invented; there is no such catalogue row.
    /^gpt-6-astra$/i,

    // Added 27 September 2026, parcel 46. gpt-6-sol's hidden reasoning spend on
    // the same image task was 222 / 267 / 162 completion tokens, not empty at a
    // high cap on any run, so the standard floor is sufficient. gpt-6-luna is
    // NOT here: it measured 1460 / 471 / 1161 and belongs to the HIGH list below.
    /^gpt-6-sol$/i,

    // Added 13 October 2026, MR-7. gpt-6.1-sol's image task produced 98 / 7 / 7
    // completion tokens across three runs, never empty at a high cap
    // (results/probe-gpt-6.1-sol-2026-10-13.json), so the standard floor is
    // sufficient.
    /^gpt-6\.1-sol$/i,

    // Added 27 October 2026, MR-9T. gpt-6.1-terra's image task produced 102 /
    // 55 / 82 completion tokens across three runs, never empty at a high cap
    // (results/probe-gpt-6.1-terra-2026-10-27.json), so the standard floor is
    // sufficient.
    /^gpt-6\.1-terra$/i,

    // Added 24 November 2026, MR-13T. The image task produced 7 / 7 / 7
    // completion tokens on each of gpt-6.2-sol and gpt-6.2-astra, never empty
    // at a high cap (results/probe-gpt-6.2-sol-2026-11-24.json and
    // results/probe-gpt-6.2-astra-2026-11-24.json), so the standard floor is
    // sufficient.
    /^gpt-6\.2-sol$/i,
    /^gpt-6\.2-astra$/i,

    // Added 22 December 2026, MR-17T. gpt-6.3-astra's image task produced 7 / 7 / 7
    // completion tokens across three runs, never empty at a high cap
    // (results/probe-gpt-6.3-astra-2026-12-22.json), so the standard floor is
    // sufficient.
    /^gpt-6\.3-astra$/i,

    // Added 13 October 2026, MR-7. grok-4.7 spends hidden reasoning: 25 / 26 /
    // 29 reasoning tokens on the effort rows, and 3 completion tokens on each
    // of the three image runs, never empty at a high cap
    // (results/probe-grok-4.7-2026-10-13.json). The standard floor is
    // sufficient. It accepts temperature/top_p, which this list allows for.
    /^grok-4\.7$/i,
  ];

  // Raised floor for chat models whose hidden reasoning spend EXCEEDS
  // REASONING_BUDGET_FLOOR, so the standard 1024 would be a floor that looks
  // like coverage and provides none. Checked before the standard floor.
  //
  // o3 burned 1583 / 1622 / 790 completion tokens on an image task across
  // three runs, and returned EMPTY three times at a 1024 cap — i.e. the
  // standard floor is measurably insufficient for it, not merely tight.
  // gpt-5-mini burned 654 / 1024 / 462 across the same three runs and
  // returned empty once; the middle figure EQUALS the cap that produced it,
  // so its true spend is a LOWER BOUND of 1024 and is unknown above that.
  // 2048 is therefore measured-sufficient for o3 and provisional for
  // gpt-5-mini — a guard against an empty answer, not a promise of a roomy
  // one. A caller wanting substantive output from either on an image should
  // pass a cap well above this.
  //
  // Chosen at 2048: above o3's observed maximum of 1622 with headroom, and
  // close enough to the 2000-token app default that it barely inflates a
  // normal call. Both patterns anchored exactly — gpt-5.4-nano and the
  // other o-series deployments are deliberately not matched.
  //
  // gpt-6-luna added 27 September 2026, parcel 46: 1460 / 471 / 1161 completion
  // tokens on the image task across three runs (results/probe-gpt-6-luna-
  // 2026-09-27.json), never empty at a high cap. Two of three runs exceed 1024,
  // so the standard floor would be insufficient; its observed maximum sits under
  // 2048 with headroom, the same reading that placed o3 here.
  const REASONING_BUDGET_FLOOR_HIGH = 2048;
  const REASONING_BUDGET_FLOOR_HIGH_PATTERNS = [
    /^o3$/i,
    /^gpt-5-mini$/i,
    /^gpt-6-luna$/i,
  ];

  // ==========================================================================
  // WHY ENUMERATED AND NOT REGISTRY-DERIVED (parcel 9, 16 September 2026)
  // ==========================================================================
  //
  // The four tables above decide wire-format behaviour by matching a model's
  // NAME. The obvious improvement is to stop asking what a model is CALLED and
  // ask what the registry says it CAN DO — which is what the Responses adapter
  // does (providers/azure-openai-responses.js, isReasoningModel at ~:345 reads
  // capabilities from the registry in silent mode).
  //
  // THAT WAS MEASURED AND IT DOES NOT WORK HERE. The registry describes the
  // UPSTREAM MODEL'S FEATURE SET, inherited from its OpenRouter sibling. These
  // tables describe the FOUNDRY DEPLOYMENT'S WIRE CONTRACT. They are different
  // things, and the registry has no field for the second. Measured against all
  // 43 registered Foundry entries:
  //
  //   1. "reasoning" is not "rejects sampling". The registry carries exactly
  //      ONE reasoning bit, spelled three redundant ways — capabilities
  //      includes "reasoning", parameterSupport.supported includes "reasoning",
  //      and metadata.accessibility.reasoningCapabilities — which agree on all
  //      43 entries with zero disagreements. That bit disagrees with this table
  //      on FOUR chat deployments: grok-4-1-fast-reasoning, Phi-4-reasoning,
  //      Phi-4-mini-reasoning (all enabled) and DeepSeek-R1 (disabled). Driving
  //      the sampling drop from it would silently strip temperature and top_p
  //      from three live MaaS deployments that have never been probed and are
  //      not known to reject them.
  //
  //   2. parameterSupport.supported is WRONG on the token field, in the
  //      direction that reads as good news. All 43 entries list "max_tokens";
  //      NONE lists "max_completion_tokens". Yet all seven probed chat
  //      deployments were measured returning HTTP 400 "Unsupported parameter:
  //      'max_tokens' is not supported with this model. Use
  //      'max_completion_tokens' instead" (probe artefacts, 27-28 August 2026).
  //      A reader consulting that field to choose the token field would invert
  //      this table for every model in it.
  //
  //   3. The registry cannot SEE the distinctions this file makes. NINE chat
  //      deployments carry a byte-identical capabilities[] AND a byte-identical
  //      parameterSupport.supported[] — grok-4-1-fast-non-reasoning,
  //      DeepSeek-V3.1, cohere-command-a, Llama-3.3-70B-Instruct, Phi-4,
  //      Phi-4-mini-instruct, DeepSeek-V3.2, Kimi-K2.5 and Mistral-Large-3 —
  //      and this file gives them THREE different treatments: Mistral-Large-3
  //      takes plain max_tokens, Kimi-K2.5 takes a 1024 budget floor, the other
  //      seven take neither. No function of those fields can separate them.
  //
  //   4. Kimi-K2.5 refutes a registry-driven FLOOR specifically. It does NOT
  //      carry "reasoning", yet it is the deployment the floor was originally
  //      measured on (completed-but-empty answer at a 60-token cap, 19 June
  //      2026). Deriving the floor from the reasoning bit would remove it.
  //
  //   5. parameterSupport.statistics is boilerplate. temperature reads
  //      p10 0.1 / p50 0.7 / p90 1.1 identically on o3 and gpt-5.5, both of
  //      which were measured refusing temperature outright.
  //
  // WHAT WOULD HAVE TO CHANGE BEFORE THE REGISTRY COULD DRIVE THIS.
  // A per-deployment, PROBE-DERIVED field describing the Foundry wire contract
  // rather than the upstream feature set — minimally: which token field the
  // deployment accepts, whether it accepts the four sampling parameters, and
  // its measured hidden-reasoning spend. It must be written from probe
  // artefacts, must record the probe date, and must be ABSENT rather than
  // guessed for an unprobed deployment, so that absence is readable. Until
  // such a field exists, a derivation from the fields listed above would look
  // principled and be wrong — which is worse than these tables.
  //
  // WHY ENUMERATION RATHER THAN WILDCARDS, GIVEN THE TABLES STAY.
  // The two designs fail in opposite directions for an UNPROBED model: a
  // wildcard captures it and may needlessly cripple it; an enumeration misses
  // it and may send a parameter it rejects (HTTP 400). Neither is free. This
  // file had already chosen enumeration by hand for the five deployments added
  // on 29 August 2026, recording that a gpt-5.6 family pattern "would also
  // capture deployments nobody has probed" — so the boundary between the two
  // styles was drawn by hand and sat mid-table. It is now enumeration
  // throughout, for consistency and because the wildcards were not earning
  // their breadth: measured against the 43 real deployments in
  // discover-2026-09-14.json, the o1 wildcard matched NOTHING, and the gpt-oss,
  // o3 and o4 wildcards matched exactly ONE deployment each. The only wildcard
  // that reached more than one was the gpt-5-mini pattern, and its third match
  // was gpt-5.1-codex-mini — a RESPONSES-surface deployment this adapter never
  // serves, which is the breadth problem in miniature: a name-based rule
  // reaching across a surface boundary it knows nothing about.
  //
  // CONSEQUENCE, STATED PLAINLY: no deployment that exists today changes
  // behaviour (proved by prove-wire-format.mjs, which compares the retired
  // wildcards against these enumerations over all 43 real deployment names).
  // The change is entirely about FUTURE deployments, which now fall through to
  // the standard path instead of being captured on a family guess. That is
  // safe only if a new deployment is probed before it is registered — which is
  // the next parcel's job. ADDING A DEPLOYMENT WITHOUT PROBING IT IS NOW THE
  // FAILURE MODE; it was previously a silent mis-classification instead.

  // ============================================================================
  // INTERNAL HELPERS
  // ============================================================================

  /**
   * Read a non-empty trimmed string from localStorage, or null on miss / failure.
   * Swallows errors (private browsing, disabled storage, quota exceeded) so
   * the provider falls through to the next precedence tier instead of throwing.
   *
   * @param {string} key
   * @returns {string|null}
   * @private
   */
  function readLocalStorageString(key) {
    try {
      const raw = localStorage.getItem(key);
      if (typeof raw !== "string") return null;
      const trimmed = raw.trim();
      return trimmed.length > 0 ? trimmed : null;
    } catch (err) {
      logDebug(`localStorage read failed for '${key}'; treating as missing`, err);
      return null;
    }
  }

  /**
   * Read the Entra cached access token for the Foundry scope, or null.
   *
   * THE typeof CHECK BELOW IS NOT BELT-AND-BRACES — IT IS LOAD-BEARING, AND IT
   * MUST STAY even though getCachedToken is synchronous today. readProviderConfig
   * is synchronous because endpoint() is, and endpoint()'s four call sites
   * destructure { url, headers } without awaiting. If this ever returned a
   * promise — a refactor of entra-auth.js, a different auth module wired to the
   * same global — nothing downstream would catch it: a promise is truthy, so it
   * passes the `if (userToken)` guard, logs hasUserToken: true, and fetch()
   * stringifies it onto the wire as the literal "[object Promise]". The request
   * then fails at the Worker with nothing at the call site to explain it. A
   * typeof test costs nothing and is the only thing standing between that
   * refactor and a silent production failure.
   *
   * Every guard failure falls through to the legacy path silently — an absent
   * EntraAuth is the ordinary case on a page that never wired sign-in, not an
   * error worth logging on every request.
   *
   * @returns {string|null} a non-empty trimmed token, or null. Never a Promise.
   * @private
   */
  function readEntraToken() {
    const auth = window.EntraAuth;
    if (!auth) return null;
    if (typeof auth.getCachedToken !== "function") return null;

    const token = auth.getCachedToken(ENTRA_SCOPE_NAME);
    if (typeof token !== "string") return null;

    const trimmed = token.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  /**
   * Whether EntraAuth is present and reports a signed-in account.
   *
   * Guarded exactly like readEntraToken: the global may be absent, and a stub
   * or partial implementation may not carry the method.
   *
   * @returns {boolean}
   * @private
   */
  function isEntraSignedIn() {
    const auth = window.EntraAuth;
    if (!auth || typeof auth.isSignedIn !== "function") return false;
    return auth.isSignedIn() === true;
  }

  /**
   * Tell the sign-in module the proxy rejected a token it was sent, so it can
   * renew silently and the status bar can follow what the server accepts rather
   * than what is merely cached. Fire-and-forget on window: no EntraAuth member
   * is called, and nothing happens if the module is absent.
   * @param {number} status - HTTP status of the failed response
   * @param {Object} headers - the request headers that were sent
   * @private
   */
  function notifyTokenRejected(status, headers) {
    if (status !== 401 || !headers || !headers["x-user-token"]) return;
    window.dispatchEvent(new CustomEvent("entra:token-rejected"));
  }

  /** M-9a: the status an in-stream error carries when it names none. */
  const IN_STREAM_ERROR_DEFAULT_STATUS = 502;

  /**
   * M-9a: turn a parsed stream payload whose top level carries an `error`
   * object into the SAME error the `!response.ok` branch of streamRequest
   * throws, or return null for any other payload.
   *
   * Why: the Foundry proxy now answers `200` early to keep a long request
   * alive, so an upstream failure that arrives after that can only travel
   * inside the stream, as `data: {"error":{"status":<n>,"message":…}}`.
   * Without this the payload carries no `choices`, adds no text, and the
   * stream ends as an empty success. Same message shape, `status`, `body`
   * and `notifyTokenRejected` call, so a late 429 reads as an early 429.
   *
   * @param {Object} parsed - one parsed SSE `data:` payload
   * @param {Object} headers - the request headers that were sent
   * @returns {(Error|null)}
   * @private
   */
  function inStreamError(parsed, headers) {
    const error = parsed && parsed.error;
    if (!error || typeof error !== "object" || Array.isArray(error)) return null;

    const status =
      typeof error.status === "number" ? error.status : IN_STREAM_ERROR_DEFAULT_STATUS;
    // M-9a2: the body is Azure's own reply text where the proxy forwarded one
    // (a JSON-object `message`), else the error wrapped as Azure would send it.
    const errorBody = (() => {
      try {
        const inner = JSON.parse(error.message);
        if (inner && typeof inner === "object" && !Array.isArray(inner)) return error.message;
      } catch (_) {
        /* not JSON: a native in-stream error */
      }
      return JSON.stringify({ error });
    })();
    const err = new Error(`Foundry request failed: HTTP ${status} — ${errorBody}`);
    err.status = status;
    err.body = errorBody;
    notifyTokenRejected(status, headers);
    return err;
  }

  /**
   * Resolve the proxy URL + optional user token for the next request.
   *
   * Precedence (Task 3.2c — providerConfig-wins decision):
   *   1. options.providerConfig.{proxyUrl,userToken} if explicitly passed
   *      and non-empty (explicit caller intent always wins; preserves
   *      test isolation and backwards compatibility with Image Describer's
   *      Stage 2 wiring).
   *   2. USER TOKEN ONLY (F2-10b): the Entra cached token, read synchronously
   *      via window.EntraAuth.getCachedToken. A live institutional sign-in
   *      beats the legacy shared token below.
   *   3. localStorage.getItem('foundryProxyUrl' / 'foundry-user-token')
   *      written by the Set Up tool (Task 3.2b). Read fresh on every call —
   *      no in-memory cache, so a user changing the URL in Set Up takes
   *      effect on the next request from any NEW OpenRouterEmbed instance
   *      without a page reload. This is also the ROLLBACK PATH: with no
   *      EntraAuth on the page, nobody signed in, or an empty token cache,
   *      behaviour is identical to the pre-F2-10b build.
   *   4. Hardcoded DEFAULT_PROXY_URL fallback (proxy URL only — there is
   *      no default user token; if none of the above supplies one, the
   *      request omits the x-user-token header).
   *
   * No longer throws: the hardcoded default guarantees a usable proxy URL
   * in all paths. Pre-3.2c callers that relied on the throw-on-missing
   * behaviour to surface configuration mistakes will instead silently fall
   * through to the project's deployed Worker. If your deployment needs a
   * different default, override via providerConfig or the Set Up tool.
   *
   * @param {Object} options
   * @returns {{proxyUrl: string, userToken: string|null, source: string}}
   * @private
   */
  function readProviderConfig(options) {
    const cfg = (options && options.providerConfig) || null;

    // Proxy URL precedence: providerConfig → localStorage → hardcoded
    let proxyUrl = null;
    let proxyUrlSource = null;
    if (cfg && typeof cfg.proxyUrl === "string" && cfg.proxyUrl.trim()) {
      proxyUrl = cfg.proxyUrl.trim();
      proxyUrlSource = "providerConfig";
    } else {
      const fromStorage = readLocalStorageString(LS_PROXY_URL_KEY);
      if (fromStorage) {
        proxyUrl = fromStorage;
        proxyUrlSource = "localStorage";
      } else {
        proxyUrl = DEFAULT_PROXY_URL;
        proxyUrlSource = "default";
      }
    }
    // Normalise: strip trailing slash so PROXY_PATH concatenation is clean.
    proxyUrl = proxyUrl.replace(/\/+$/, "");

    // User token precedence: providerConfig → Entra cached token → localStorage.
    // A live institutional sign-in beats a stale shared token, but an explicit
    // providerConfig value still wins, because a caller passing one means it.
    let userToken = null;
    let userTokenSource = null;
    if (cfg && typeof cfg.userToken === "string" && cfg.userToken.trim()) {
      userToken = cfg.userToken.trim();
      userTokenSource = "providerConfig";
    } else {
      const entraToken = readEntraToken();
      if (entraToken) {
        userToken = entraToken;
        userTokenSource = "entra";
      } else {
        userToken = readLocalStorageString(LS_USER_TOKEN_KEY);
        userTokenSource = userToken ? "localStorage" : null;
      }
    }

    // Signed in, but nothing to send. The request goes out unauthenticated and
    // the Worker answers 401 — which, without this line, looks like a server
    // fault rather than a client-side cache miss. Named here so the diagnosis
    // lands at the call site instead of in the Worker's logs.
    if (!userToken && isEntraSignedIn()) {
      logWarn(
        "Signed in to Entra but no token is cached, so this request will go " +
          "out unauthenticated and the proxy will reject it. Likely causes: a " +
          "page load where priming failed, or a token that expired without " +
          "being renewed.",
      );
    }

    logDebug("Foundry provider config resolved", {
      proxyUrlSource,
      hasUserToken: !!userToken,
      userTokenSource,
    });

    return { proxyUrl, userToken, source: proxyUrlSource };
  }

  /**
   * Test whether a stripped deployment id matches any pattern in
   * REASONING_MODEL_PATTERNS. Used by buildRequest to decide whether
   * to drop `temperature` and `top_p` from the wire body.
   *
   * @param {string} strippedDeploymentId - e.g. "gpt-5.4-mini" (NOT
   *   "azure-openai/gpt-5.4-mini"). Strip the registry prefix before
   *   calling this.
   * @returns {boolean}
   * @private
   */
  function isReasoningModel(strippedDeploymentId) {
    if (typeof strippedDeploymentId !== "string" || !strippedDeploymentId) {
      return false;
    }
    return REASONING_MODEL_PATTERNS.some((re) => re.test(strippedDeploymentId));
  }

  /**
   * Test whether a stripped deployment id matches any pattern in
   * PLAIN_MAX_TOKENS_PATTERNS — i.e. its strict MaaS schema rejects
   * `max_completion_tokens` and needs plain `max_tokens`. Used by
   * buildRequest to choose the token field name.
   *
   * @param {string} strippedDeploymentId - e.g. "Mistral-Large-3" (NOT
   *   "azure-openai/Mistral-Large-3"). Strip the registry prefix before
   *   calling this.
   * @returns {boolean}
   * @private
   */
  function usesPlainMaxTokens(strippedDeploymentId) {
    if (typeof strippedDeploymentId !== "string" || !strippedDeploymentId) {
      return false;
    }
    return PLAIN_MAX_TOKENS_PATTERNS.some((re) => re.test(strippedDeploymentId));
  }

  /**
   * Test whether a stripped deployment id matches any pattern in
   * PENALTY_UNSUPPORTED_PATTERNS — i.e. it refuses presence_penalty and
   * frequency_penalty while accepting temperature and top_p. Used by
   * buildRequest to drop the two penalties only.
   *
   * @param {string} strippedDeploymentId - e.g. "grok-4.7" (NOT
   *   "azure-openai/grok-4.7"). Strip the registry prefix before calling this.
   * @returns {boolean}
   * @private
   */
  function refusesPenalties(strippedDeploymentId) {
    if (typeof strippedDeploymentId !== "string" || !strippedDeploymentId) {
      return false;
    }
    return PENALTY_UNSUPPORTED_PATTERNS.some((re) => re.test(strippedDeploymentId));
  }

  /**
   * Resolve the reasoning-budget floor that applies to a stripped deployment
   * id — i.e. the minimum token cap it needs to emit visible content after
   * its hidden reasoning phase. Used by buildRequest to decide whether, and
   * to what, a sub-floor token cap should be raised.
   *
   * Returns a NUMBER (the applicable floor) or `null` (no floor applies), so
   * a model needing more than the standard floor is expressible. The high
   * list is checked first: a deployment in both lists takes the higher value.
   *
   * @param {string} strippedDeploymentId - e.g. "Kimi-K2.5" (NOT
   *   "azure-openai/Kimi-K2.5"). Strip the registry prefix before calling this.
   * @returns {number|null}
   * @private
   */
  function reasoningBudgetFloorFor(strippedDeploymentId) {
    if (typeof strippedDeploymentId !== "string" || !strippedDeploymentId) {
      return null;
    }
    if (
      REASONING_BUDGET_FLOOR_HIGH_PATTERNS.some((re) =>
        re.test(strippedDeploymentId),
      )
    ) {
      return REASONING_BUDGET_FLOOR_HIGH;
    }
    if (
      REASONING_BUDGET_FLOOR_PATTERNS.some((re) =>
        re.test(strippedDeploymentId),
      )
    ) {
      return REASONING_BUDGET_FLOOR;
    }
    return null;
  }

  /**
   * Parse a single SSE `data:` line into a parsed chunk object.
   *
   * Returns null for the [DONE] terminator, malformed JSON (logged as warn),
   * or non-`data:` lines. The OpenAI v1 surface emits one JSON object per
   * data line. Verified empirically against OpenRouter on 2026-05-10:
   *
   *   {
   *     id: 'gen-...',
   *     object: 'chat.completion.chunk',
   *     created: 1778401548,
   *     model: '<deployment-name>',
   *     choices: [{
   *       index: 0,
   *       delta: { content?: string, role?: 'assistant' },
   *       finish_reason: null | 'stop' | ...
   *     }],
   *     usage?: { prompt_tokens, completion_tokens, total_tokens }  // final chunk
   *   }
   *
   * @param {string} dataLine
   * @returns {Object|null}
   * @private
   */
  function parseSSEDataLine(dataLine) {
    if (typeof dataLine !== "string") return null;
    const trimmed = dataLine.trim();
    if (!trimmed.startsWith("data:")) return null;

    const payload = trimmed.slice(5).trim();
    if (payload === "" || payload === SSE_DONE_MARKER) return null;

    try {
      return JSON.parse(payload);
    } catch (err) {
      logWarn("Failed to parse SSE data line as JSON:", payload, err);
      return null;
    }
  }

  /**
   * Pull complete SSE events out of a buffer string. An event ends at a
   * blank line (`\n\n`). Within each event, lines starting with `data:`
   * carry the payload; other line types (event:, id:, retry:, comments)
   * are ignored — OpenAI's surface doesn't use them but accepting them
   * keeps us spec-compliant.
   *
   * @param {string} buffer
   * @returns {{events: Array<Array<Object>>, remaining: string}}
   * @private
   */
  function extractSSEEvents(buffer) {
    const events = [];
    let remaining = buffer;

    while (true) {
      const eventEnd = remaining.indexOf("\n\n");
      if (eventEnd === -1) break;

      const rawEvent = remaining.slice(0, eventEnd);
      remaining = remaining.slice(eventEnd + 2);

      const lines = rawEvent.split("\n");
      const parsedDataPayloads = [];

      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const parsed = parseSSEDataLine(line);
        if (parsed !== null) parsedDataPayloads.push(parsed);
      }

      if (parsedDataPayloads.length > 0) {
        events.push(parsedDataPayloads);
      }
    }

    return { events, remaining };
  }

  // ============================================================================
  // PROVIDER OBJECT
  // ============================================================================

  /** @type {Provider} */
  const provider = {
    id: "azure-openai",

    /**
     * Provider-level capability flags. Describe what the Azure OpenAI v1 API
     * surface CAN support, NOT what any specific deployment offers.
     * Per-deployment variation (e.g. gpt-5.4-mini may not accept images even
     * though the surface does) is declared in config.models[i].capabilities
     * (architecture decision A7).
     *
     *   - pdf: true — the chat surface reads PDF via Azure server-side
     *     extraction across the OpenAI-family vision deployments (proven this
     *     session against an image-only scan: gpt-5.4/.4-mini/.4-nano, gpt-5/
     *     .1/.2, gpt-4.1/-mini/-nano, gpt-4o, o4-mini all read it cheaply). The
     *     floor is true; per-model variation is declared per model, not here —
     *     gpt-4o-mini transmits but reads blind (its def omits the "pdf" token),
     *     and non-OpenAI-format MaaS deployments (e.g. Phi-4-multimodal) reject
     *     the file part on this route with HTTP 422, pending the deferred
     *     azure-inference surface.
     *   - reasoning: true reflects o-series and GPT-5 family support.
     *     Empirical content-format work happens in Task 2.6.
     */
    capabilities: {
      streaming: true,
      images: true,
      pdf: true,
      reasoning: true,
      toolCalls: true,
    },

    /**
     * Translate canonical request options to an Azure OpenAI v1 request body.
     *
     * Translations applied:
     *   - Registry prefix stripped from `options.model` (Task 2.1, fixed
     *     Task 2.2). Azure expects raw deployment names; prefixed ids
     *     produce HTTP 404 DeploymentNotFound.
     *   - max_tokens → max_completion_tokens (Task 2.1, unconditional),
     *     OR pass-through of an existing max_completion_tokens (Task 2.5b,
     *     handles the streaming second-pass scenario).
     *   - Reasoning models (REASONING_MODEL_PATTERNS): `temperature` and
     *     `top_p` dropped from the wire body when the consumer passed them
     *     (Task 2.4). Reasoning families reject these parameters; their
     *     internal sampling policy ignores caller hints.
     *   - `reasoning_effort` sent top-level when the instance's reasoning
     *     option carries a non-empty effort (stage ro); see
     *     readReasoningEffort. Absent otherwise, so the body is unchanged.
     *
     * Streaming-specific:
     *   - Adds `stream_options: { include_usage: true }` whenever
     *     options.stream === true. Without this, Azure does not include
     *     usage stats in streaming responses, breaking responseData.usage
     *     and downstream cost reporting.
     */
    buildRequest(messages, options) {
      logDebug("Building Foundry request body");

      // Strip the `azure-openai/` registry prefix before sending to Azure.
      // Azure expects raw deployment names (e.g. `gpt-5.4-mini`), not the
      // library's namespaced ids (`azure-openai/gpt-5.4-mini`). The regex is
      // anchored to the start and is a no-op if the caller already passed a
      // bare deployment name. Confirmed by Azure 404 `DeploymentNotFound`
      // during Task 2.2 verification (Step 6) on 11 May 2026.
      const deploymentName =
        typeof options.model === "string"
          ? options.model.replace(/^azure-openai\//, "")
          : options.model;

      const body = {
        model: deploymentName,
        messages: messages,
      };

      // max_tokens → max_completion_tokens (Task 2.1 — unconditional),
      // OR pass through an existing max_completion_tokens value directly
      // (Task 2.5b — handles the streaming second-pass scenario).
      //
      // `buildRequest` is invoked twice per streaming request: once via
      // `buildOptions` to produce canonical options, then again inside
      // `streamRequest` with `stream: true` added. On the second pass
      // `max_tokens` is already absent (renamed on the first pass), so
      // without the pass-through branch below the token cap silently
      // disappears from the wire body.
      // Discovered in Task 2.4 Step 6; codified by the regression-guard
      // assertions in `testEmbedFoundry_ParameterTranslation` (labels
      // ending "(Task 2.5b)").
      //
      // `max_tokens` takes precedence if both are somehow set (unusual
      // but well-defined — the rename always wins).
      //
      // Token-field quirk (19 June 2026): strict-MaaS deployments
      // (PLAIN_MAX_TOKENS_PATTERNS, e.g. Mistral-Large-3) reject
      // `max_completion_tokens` with HTTP 422 extra_forbidden and need plain
      // `max_tokens`. usesPlainMaxTokens picks the wire field accordingly;
      // every other surface keeps the OpenAI-style `max_completion_tokens`.
      const tokenField = usesPlainMaxTokens(deploymentName)
        ? "max_tokens"
        : "max_completion_tokens";
      let tokenValue = null;
      if (typeof options.max_tokens === "number") {
        tokenValue = options.max_tokens;
      } else if (typeof options.max_completion_tokens === "number") {
        tokenValue = options.max_completion_tokens;
      }
      if (tokenValue !== null) {
        body[tokenField] = tokenValue;
      }

      // Reasoning-budget floor (19 June 2026; two-tier since 29 August 2026).
      // Chat models in either floor list (e.g. Kimi-K2.5) spend hidden
      // reasoning budget before emitting visible content, so a sub-floor cap
      // returns a completed-but-empty answer. Raise such caps to whichever
      // floor applies — reasoningBudgetFloorFor returns the higher value for
      // the models measured to exceed the standard one.
      const applicableFloor = reasoningBudgetFloorFor(deploymentName);
      if (
        tokenValue !== null &&
        applicableFloor !== null &&
        typeof body[tokenField] === "number" &&
        body[tokenField] < applicableFloor
      ) {
        const original = body[tokenField];
        body[tokenField] = applicableFloor;
        logDebug(
          `Reasoning-budget floor: raised ${tokenField} ${original} → ${applicableFloor} for ${deploymentName}`,
        );
      }

      // Sampling-parameter drop for reasoning models (Task 2.4).
      //
      // Reasoning models (o-series, GPT-5 family) reject `temperature` and
      // `top_p` with HTTP 400. They route through an internal sampling
      // policy that ignores caller hints. We drop both parameters when the
      // deployment matches REASONING_MODEL_PATTERNS.
      //
      // Deviation from plan literal: the staged plan says "drop temperature"
      // only, but the Stage 0 empirical principle ("only pass parameters
      // that are explicitly set, and only when the model accepts them")
      // applies symmetrically to `top_p`. Cost of being wrong: dropping on
      // an accepting model = mild fidelity loss. Keeping on a rejecting
      // model = HTTP 400. Asymmetry favours dropping.
      const isReasoning = isReasoningModel(deploymentName);
      // The two penalties are also dropped for a deployment that refuses only
      // them (PENALTY_UNSUPPORTED_PATTERNS), keeping temperature and top_p.
      const dropsPenalties = isReasoning || refusesPenalties(deploymentName);

      if (typeof options.temperature === "number" && !isReasoning) {
        body.temperature = options.temperature;
      }
      if (typeof options.top_p === "number" && !isReasoning) {
        body.top_p = options.top_p;
      }
      if (typeof options.frequency_penalty === "number" && !dropsPenalties) {
        body.frequency_penalty = options.frequency_penalty;
      }
      if (typeof options.presence_penalty === "number" && !dropsPenalties) {
        body.presence_penalty = options.presence_penalty;
      }

      // Single DEBUG log per drop, only when something was actually dropped.
      // Avoids log spam on routine reasoning-model requests where the
      // consumer didn't pass sampling parameters in the first place.
      if (isReasoning) {
        const droppedTemperature = typeof options.temperature === "number";
        const droppedTopP = typeof options.top_p === "number";
        if (droppedTemperature || droppedTopP) {
          logDebug(
            `Reasoning model detected — dropped sampling parameters for '${deploymentName}'`,
            {
              droppedTemperature,
              droppedTopP,
              originalTemperature: options.temperature,
              originalTopP: options.top_p,
            },
          );
        }
      }

      // Reasoning effort (stage ro, 28 September 2026). Read through the
      // registered provider object, not a private function, so a check can
      // patch the reader. Only a non-empty string is sent; unset leaves the body as it
      // was before the stage, byte for byte.
      const reasoningEffort = provider.readReasoningEffort(options);
      if (reasoningEffort !== null) {
        body.reasoning_effort = reasoningEffort;
        logDebug(`Reasoning effort sent: ${reasoningEffort}`);
      }

      // Tool calling (TC-2, 2 November 2026): pass the three request fields
      // through unchanged, each ONLY WHEN GIVEN. That matters most here:
      // strict-MaaS deployments reject unknown fields with HTTP 422
      // extra_forbidden (see the token-field note above), so a field must
      // never appear unless the caller asked for it. A request with none of
      // them keeps a byte-identical body. Reads options only, so the second
      // build in a streaming request (first body plus stream:true) gives the
      // same fields. Whether the deployment can use tools is the runner's
      // check, not this builder's.
      if (Array.isArray(options.tools) && options.tools.length > 0) {
        body.tools = options.tools;
      }
      if (options.tool_choice !== undefined) {
        body.tool_choice = options.tool_choice;
      }
      if (typeof options.parallel_tool_calls === "boolean") {
        body.parallel_tool_calls = options.parallel_tool_calls;
      }

      if (options.stream === true) {
        body.stream = true;
        // Critical: ensures Azure returns usage stats in the final chunk.
        body.stream_options = { include_usage: true };
      }

      logDebug("Foundry request body built", { keys: Object.keys(body) });
      return body;
    },

    /**
     * The reasoning effort to send, or null for none (stage ro).
     *
     * First pass: the core's canonical options carry the instance's reasoning
     * configuration as `options.reasoning`, and only while it is enabled
     * (openrouter-embed-core.js buildOptions). Second pass: streamRequest and
     * request rebuild the body from the first body minus `messages`, where
     * `reasoning` is absent and the effort already sits as `reasoning_effort`,
     * so it is passed through exactly as max_completion_tokens is (Task 2.5b).
     * The registry is never read here. Value checking belongs to the core's
     * configureReasoning; this reader only refuses a non-string or "".
     *
     * @param {Object} options - canonical options, or a first-pass body
     * @returns {string|null}
     */
    readReasoningEffort(options) {
      const opts = options || {};
      const reasoning = opts.reasoning;
      if (reasoning && typeof reasoning.effort === "string" && reasoning.effort !== "") {
        return reasoning.effort;
      }
      if (typeof opts.reasoning_effort === "string" && opts.reasoning_effort !== "") {
        return opts.reasoning_effort;
      }
      return null;
    },

    /**
     * Compute the proxy URL + headers for an Azure OpenAI v1 chat completion.
     *
     * The proxy forwards /openai/v1/... to the configured Foundry resource
     * with the API key injected server-side. We never send the Azure key
     * ourselves — only the optional user token (per worker.js
     * validateUserToken).
     *
     * Proxy URL + user token resolution: see readProviderConfig — three-tier
     * precedence (providerConfig → localStorage → hardcoded DEFAULT_PROXY_URL),
     * Task 3.2c. Never throws.
     */
    endpoint(model, options) {
      const { proxyUrl, userToken } = readProviderConfig(options);

      const headers = {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      };
      if (userToken) {
        headers["x-user-token"] = userToken;
      }

      // Note: no `Authorization: Bearer <key>` — the Worker holds the Azure
      // key and injects it server-side. See foundry-proxy/worker.js.

      return {
        url: proxyUrl + PROXY_PATH,
        headers,
      };
    },

    /**
     * Parse a single SSE `data:` line into a parsed chunk object.
     *
     * Unlike the OpenRouter provider's pass-through (the OpenRouter client
     * pre-parses), this provider receives raw SSE strings because it owns
     * its own transport. Returns null for [DONE], malformed JSON, or
     * non-`data:` lines. The contract's "input format provider-defined"
     * wording allows this asymmetry (see providers/_interface.js typedef).
     */
    parseStreamChunk(rawLine) {
      return parseSSEDataLine(rawLine);
    },

    /**
     * Translate a non-streaming wire response to the canonical shape.
     *
     * Azure OpenAI v1 JSON shape matches the canonical OpenAI shape
     * ({choices: [{message: {content}}], usage, model, ...}), so this is
     * pass-through. Future non-OpenAI-compatible providers (e.g. Anthropic
     * Messages API on Foundry, Stage 4) will need real translation here.
     */
    parseResponse(json) {
      return json;
    },

    /**
     * Send a streaming chat-completion request to Foundry and dispatch
     * canonical callbacks as chunks arrive.
     *
     * Mirrors window.openRouterClient.sendStreamingRequest(messages, options)
     * in signature and behaviour, so core.js's dispatch can fall through to
     * either provider transparently.
     *
     * Callback contract (verified empirically 2026-05-10):
     *   - onStart(): no args; called once before the first chunk
     *   - onChunk(text: string, parsedChunk: Object): called per chunk that
     *     carries non-empty delta.content. parsedChunk is the full
     *     OpenAI-shape {id, object, created, model, choices, ...} so
     *     downstream consumers can introspect.
     *   - onComplete(fullText: string, responseData: Object): called once
     *     when the stream ends. responseData carries
     *     {model, usage, choices, created, processingTime}. usage is
     *     populated from the final SSE chunk (requires
     *     stream_options.include_usage in the request body).
     *   - onError(error: Error): transport failures or non-2xx HTTP
     *     responses. AbortError is propagated unchanged so core.js's
     *     expected-cancellation detection works.
     *
     * Cancellation: reads options.abortSignal and threads it into fetch.
     */
    async streamRequest(messages, options) {
      const opts = options || {};
      const onStart = typeof opts.onStart === "function" ? opts.onStart : null;
      const onChunk = typeof opts.onChunk === "function" ? opts.onChunk : null;
      const onComplete =
        typeof opts.onComplete === "function" ? opts.onComplete : null;
      const onError = typeof opts.onError === "function" ? opts.onError : null;
      // Reasoning surfacing: some chat models stream their reasoning as
      // delta.reasoning_content (e.g. Kimi-K2.5, null once visible content
      // starts). Forward its TEXT through onReasoning, mirroring the Responses
      // provider's summary-delta handling. The answer buffer is never touched.
      const onReasoning =
        typeof opts.onReasoning === "function" ? opts.onReasoning : null;
      const abortSignal = opts.abortSignal || null;

      try {
        const { url, headers } = this.endpoint(opts.model, opts);
        const body = this.buildRequest(messages, { ...opts, stream: true });

        logInfo("Foundry streaming request", { url, model: opts.model });

        if (onStart) {
          try {
            onStart();
          } catch (callbackErr) {
            logWarn("onStart callback threw:", callbackErr);
          }
        }

        const startTime = Date.now();

        const response = await fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: abortSignal || undefined,
        });

        if (!response.ok) {
          let errorBody = "";
          try {
            errorBody = await response.text();
          } catch (_) {
            errorBody = "<unable to read error body>";
          }
          const err = new Error(
            `Foundry request failed: HTTP ${response.status} — ${errorBody}`,
          );
          err.status = response.status;
          err.body = errorBody;
          notifyTokenRejected(response.status, headers);
          throw err;
        }

        if (!response.body) {
          throw new Error("Foundry response has no body — cannot stream");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        let fullText = "";
        let finalChunkData = null;
        let chunkIndex = 0;

        // AW-23: per-stream latch for the provider's stop signal. finalChunkData
        // is overwritten by EVERY chunk, so a trailing usage-only chunk (choices
        // absent or empty, which is what stream_options.include_usage produces)
        // would leave responseData.choices carrying no finish_reason at all.
        // Latching as the stream goes past is what makes the signal survive it.
        let latchedFinishReason = null;
        let latchedNativeFinishReason = null;

        // TC-2b: per-stream tool-call accumulator, folded by
        // ModalityCore.reduceStreamDelta (TC-1 merges fragments by `index`).
        // Null until a chunk carries delta.tool_calls, so a stream with no
        // tool call never touches it and responseData gains no key.
        let streamToolCalls = null;
        let warnedNoModalityCore = false;

        const processParsed = (parsed) => {
          // M-9a: an error sent inside the stream fails it, as !response.ok does.
          const lateError = inStreamError(parsed, headers);
          if (lateError) throw lateError;

          finalChunkData = parsed;
          const choice = parsed && parsed.choices && parsed.choices[0];

          if (choice) {
            if (
              typeof choice.finish_reason === "string" &&
              choice.finish_reason
            ) {
              latchedFinishReason = choice.finish_reason;
            }
            if (
              typeof choice.native_finish_reason === "string" &&
              choice.native_finish_reason
            ) {
              latchedNativeFinishReason = choice.native_finish_reason;
            }
          }

          const delta = choice && choice.delta;
          const contentPiece = delta && delta.content;

          // Reasoning surfacing: forward delta.reasoning_content TEXT through
          // onReasoning (typed summary payload), independent of delta.content.
          // Kimi-K2.5 streams reasoning here, null once content starts.
          const reasoningPiece = delta && delta.reasoning_content;
          if (
            onReasoning &&
            typeof reasoningPiece === "string" &&
            reasoningPiece.length > 0
          ) {
            try {
              onReasoning({ type: "summary", text: reasoningPiece });
            } catch (callbackErr) {
              logWarn(
                "onReasoning (reasoning_content) callback threw:",
                callbackErr,
              );
            }
          }

          // Emit only when content is a non-empty string. Role-only chunks
          // (typically the first) are skipped to avoid empty callbacks.
          if (typeof contentPiece === "string" && contentPiece !== "") {
            fullText += contentPiece;
            if (onChunk) {
              try {
                onChunk(contentPiece, parsed);
              } catch (callbackErr) {
                logWarn("onChunk callback threw:", callbackErr);
              }
            }
            chunkIndex++;
          }

          // TC-2b: streamed tool-call fragments, independent of the text
          // above so a chunk carrying both keeps both. ModalityCore is
          // resolved here, at call time: this file loads BEFORE
          // js/modality/modality-core.js in tools.html, so a reference taken
          // at load would capture undefined. No inline fallback, which would
          // be a second copy of the merge; if the core is absent the text
          // path carries on and responseData gains no key.
          const toolDeltas = delta && delta.tool_calls;
          if (Array.isArray(toolDeltas) && toolDeltas.length > 0) {
            const core = typeof window !== "undefined" ? window.ModalityCore : null;
            if (core && typeof core.reduceStreamDelta === "function") {
              streamToolCalls = core.reduceStreamDelta(
                { tool_calls: toolDeltas },
                streamToolCalls,
              );
            } else if (!warnedNoModalityCore) {
              warnedNoModalityCore = true;
              logWarn(
                "window.ModalityCore is unavailable; streamed tool calls are dropped. " +
                  "js/modality/modality-core.js must load before a stream runs.",
              );
            }
          }
        };

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });

            const { events, remaining } = extractSSEEvents(buffer);
            buffer = remaining;

            for (const eventPayloads of events) {
              for (const parsed of eventPayloads) {
                processParsed(parsed);
              }
            }
          }

          // Drain anything left in the buffer at stream end. Defensive
          // against connections that close without a trailing blank line.
          if (buffer.trim().length > 0) {
            const { events: tailEvents } = extractSSEEvents(buffer + "\n\n");
            for (const eventPayloads of tailEvents) {
              for (const parsed of eventPayloads) {
                processParsed(parsed);
              }
            }
          }
        } finally {
          try {
            reader.releaseLock();
          } catch (_) {
            /* may already be released */
          }
        }

        const elapsedMs = Date.now() - startTime;

        // Compose responseData mirroring the shape core.js's
        // buildFinalResponse expects (model, usage, processingTime).
        // Pull usage from the final chunk if present.
        const responseData = {
          model: (finalChunkData && finalChunkData.model) || opts.model || null,
          usage:
            finalChunkData && finalChunkData.usage
              ? finalChunkData.usage
              : null,
          choices:
            finalChunkData && finalChunkData.choices
              ? finalChunkData.choices
              : null,
          // AW-23: the latched stop signal, carried beside choices rather than
          // inside it, because choices here is whatever the last chunk held and
          // may be empty. Core reads this in preference to the choices copy.
          finish_reason: latchedFinishReason,
          native_finish_reason: latchedNativeFinishReason,
          created:
            finalChunkData && finalChunkData.created
              ? finalChunkData.created
              : null,
          processingTime: elapsedMs,
        };

        // TC-2b: the merged calls in the whole-reply shape. choices is
        // replaced by a NEW array (the parsed chunk is never mutated), whose
        // first entry keeps whatever the last chunk's first choice held.
        if (streamToolCalls && streamToolCalls.toolCalls) {
          const lastChoices = responseData.choices || [];
          responseData.choices = [
            {
              ...(lastChoices[0] || {}),
              message: {
                role: "assistant",
                content: fullText,
                tool_calls: streamToolCalls.toolCalls,
              },
            },
            ...lastChoices.slice(1),
          ];
        }

        logInfo("Foundry streaming complete", {
          chunks: chunkIndex,
          chars: fullText.length,
          elapsedMs,
          hasUsage: !!responseData.usage,
        });

        if (onComplete) {
          try {
            onComplete(fullText, responseData);
          } catch (callbackErr) {
            logWarn("onComplete callback threw:", callbackErr);
          }
        }
      } catch (error) {
        // Propagate AbortError unchanged so core.js's
        // expected-cancellation detection treats it correctly.
        if (error && error.name === "AbortError") {
          logDebug("Foundry stream aborted (expected cancellation)");
          if (onError) {
            try {
              onError(error);
            } catch (_) {
              /* suppress to keep AbortError identity */
            }
          }
          throw error;
        }

        logError("Foundry streaming error:", error);
        if (onError) {
          try {
            onError(error);
          } catch (callbackErr) {
            logWarn("onError callback threw:", callbackErr);
          }
        }
        throw error;
      }
    },

    /**
     * Send a non-streaming chat-completion request to Foundry.
     *
     * Mirrors window.openRouterClient.sendRequest(messages, options). Used
     * by core.js's reduced-motion fallback path (_sendNonStreamingFallback).
     */
    async request(messages, options) {
      const opts = options || {};
      const abortSignal = opts.abortSignal || null;

      const { url, headers } = this.endpoint(opts.model, opts);
      const body = this.buildRequest(messages, { ...opts, stream: false });

      logInfo("Foundry non-streaming request", { url, model: opts.model });

      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: abortSignal || undefined,
      });

      if (!response.ok) {
        let errorBody = "";
        try {
          errorBody = await response.text();
        } catch (_) {
          errorBody = "<unable to read error body>";
        }
        const err = new Error(
          `Foundry request failed: HTTP ${response.status} — ${errorBody}`,
        );
        err.status = response.status;
        err.body = errorBody;
        notifyTokenRejected(response.status, headers);
        throw err;
      }

      const json = await response.json();
      return this.parseResponse(json);
    },
  };

  // ============================================================================
  // SELF-REGISTRATION
  // ============================================================================

  if (
    window.EmbedProviderRegistry &&
    typeof window.EmbedProviderRegistry.register === "function"
  ) {
    try {
      window.EmbedProviderRegistry.register(provider);
      logInfo("Foundry (azure-openai) provider registered");
    } catch (error) {
      logError("Failed to register Foundry provider:", error);
    }
  } else {
    logError(
      "EmbedProviderRegistry not available — script load order issue. " +
        "providers/_interface.js must load before providers/azure-openai-v1.js.",
    );
  }

  // ============================================================================
  // INITIALISATION LOG
  // ============================================================================

  logInfo("OpenRouter Embed Foundry Provider (Stage 2, Task 2.1) loaded");
  logInfo("Provider id: 'azure-openai'");
})();
