/**
 * @file mathpix-model-registry.js
 * @module MathPixModelRegistry
 * @description
 * Parcel I5-1 — the recommended-by-purpose model registry, first increment.
 *
 * ONE map recording which model is recommended for which PURPOSE on which
 * PROVIDER, carrying the measuring round and the date beside each choice.
 *
 * WHY A PURPOSE DIMENSION AND NOT A SINGLE SHARED DEFAULT. Three AI workflows
 * each carried their own frozen map — `AI_ENHANCER_CONFIG.DEFAULT_BY_PROVIDER`
 * in mathpix-ai-enhancer.js, `DEFAULT_BY_PROVIDER` in mathpix-context-ai.js,
 * and `PREFERRED_BY_PROVIDER` in alt-text-cloud-adapter.js — and TWO OF THE
 * THREE DIVERGENCES ARE CORRECT. Alt text prefers `anthropic/claude-sonnet-5`
 * on OpenRouter where the other two prefer `anthropic/claude-fable-5`, because
 * they are different tasks measured in different rounds and they have different
 * winners. Collapsing the three to one value would erase a measured result; the
 * purpose dimension is what makes the divergence EXPRESSIBLE rather than
 * accidental. The case for folding them is single-sourcing, not disagreement.
 *
 * WHY THE ROUND AND THE DATE ARE STORED BESIDE THE ID. A bare id cannot be
 * compared against anything. A later parcel assessing a new model version needs
 * to know what the incumbent was measured against and when, so the two are
 * fields of the entry rather than prose in a comment that a re-point would
 * leave behind.
 *
 * THE UNRECOGNISED-PROVIDER CONTRACT IS INHERITED, NOT DECIDED HERE. All three
 * seams already refuse — return null, log a warning, never borrow another
 * provider's id (AW-36 for the enhancer; the other two always did). This module
 * refuses on the same terms, and refuses an unrecognised PURPOSE identically,
 * so there is one refusal shape rather than two.
 *
 * NO DOM, NO network, NO globals consulted. Pure data and one pure lookup, so
 * this file takes no load-order dependency in either direction beyond loading
 * BEFORE the consumers that read it. Its script tag sits immediately after
 * mathpix-model-capability.js and therefore ahead of mathpix-ai-enhancer.js,
 * mathpix-context-ai.js and alt-text-cloud-adapter.js.
 *
 * WHAT CONSUMES IT TODAY — ONE OF THREE. The AI enhancer's
 * `_defaultModelForProvider` reads the `mmd-correction` purpose and its own map
 * is deleted. The Context tab and the alt-text cloud adapter still carry their
 * own maps and are pointed here in their own parcels; their entries are already
 * recorded below so the two cannot drift while they wait.
 *
 * THE TWO OUT-OF-LANE DEFAULTS, RECORDED AND DELIBERATELY NOT CONSUMED. There
 * are FIVE model-default declarations in the tree, not three, and the other two
 * belong to other lanes:
 *
 *   - `isDefault: true` on `anthropic/claude-haiku-4.5` in js/model-definitions.js
 *     (~:27017), which is the model-registry picker's own default.
 *   - `DEFAULT_CONFIG.model`, also `anthropic/claude-haiku-4.5`, in
 *     openrouter-embed/openrouter-embed-core.js (~:61), which is the embed's
 *     fallback when a caller names no model.
 *
 * They are written here so they cannot be rediscovered as a new finding, and
 * NEITHER IS CONSUMED BY THIS MODULE. Absorbing them would pull two other
 * lanes' surfaces into a MathPix parcel; that is scope creep, not completeness.
 * Neither file is edited by this parcel.
 *
 * MA-8 (29 September 2026) — A RATING CAN NOW CARRY ITS EVIDENCE. Decision
 * MA-D1 grew a rating from {modelId, round, measured} towards a record that
 * says what instrument measured it, under which prompt, against whom, by what
 * margin and with what finish reasons. Each entry now carries a fourth field,
 * `evidence`, which is either null or a frozen record with exactly six keys,
 * checked by `evidenceIsValid`. ALL SIX ENTRIES STILL CARRY null: this parcel
 * builds the shape and writes no evidence, so nothing a picker shows changes.
 * Writing the first record, and any change of default, is MA-8b's.
 *
 * @see mathpix-scripts/core/mathpix-model-capability.js (the shape this follows)
 * @see mathpix-scripts/docs/alt-text/phase-4-roadmap-decisions.md (item 5)
 */

const MathPixModelRegistry = (function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Logging (per CLAUDE.md § Logging Standards — IIFE pattern)
  // ---------------------------------------------------------------------------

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
      console.error(`[MathPixModelRegistry] ${message}`, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn(`[MathPixModelRegistry] ${message}`, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log(`[MathPixModelRegistry] ${message}`, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log(`[MathPixModelRegistry] ${message}`, ...args);
  }

  // ===========================================================================
  // PURPOSES
  // ===========================================================================

  /**
   * The three AI workflows, as a frozen enum rather than free-form strings.
   *
   * A closed set, because an unrecognised purpose must be REFUSABLE. Free-form
   * keys would make a typo resolve to "no entry", which is indistinguishable
   * from "this purpose has no recommendation yet" — and the first is a defect
   * while the second is a legitimate state.
   */
  const PURPOSES = Object.freeze({
    ALT_TEXT: "alt-text",
    MMD_CORRECTION: "mmd-correction",
    CONTEXT: "context",
    // QZ-4 (22 November 2026): the practice quiz writer. A fourth purpose.
    PRACTICE_QUIZ: "practice-quiz",
  });

  /**
   * The provider keys, spelled EXACTLY as all three consumer maps already spell
   * them and as `ProviderSwitcher.getActive()` returns them.
   *
   * Verified identical across the three maps on 14 September 2026 before this
   * file was written: `openrouter` and `azure-openai` in every one. A registry
   * keyed on a spelling one consumer does not use fails silently AT THAT
   * CONSUMER, which is the worst place for it to fail.
   */
  const PROVIDERS = Object.freeze({
    OPENROUTER: "openrouter",
    AZURE_OPENAI: "azure-openai",
  });

  // ===========================================================================
  // THE REGISTRY
  // ===========================================================================

  /**
   * The six keys an evidence record carries, in order (MA-8).
   *
   * EXACTLY SIX, NO MORE AND NO FEWER. A seventh key is refused rather than
   * carried, because a field nobody declared is a field no reader checks, and
   * a missing key is refused rather than defaulted, because "unknown" is
   * written as null on purpose and an absent key cannot say which it meant.
   */
  const EVIDENCE_KEYS = Object.freeze([
    "instrument",
    "promptHash",
    "opponents",
    "margin",
    "finishReasons",
    "notes",
  ]);

  /**
   * Whether a value is an acceptable evidence argument to `entry` (MA-8).
   *
   * TRUE for null, which is what "no evidence recorded" means. Otherwise true
   * only for a plain object carrying exactly the six EVIDENCE_KEYS, typed:
   *
   *   instrument     string — the parcel and method, e.g. "MA-7 blinded pairwise reading"
   *   promptHash     string, or null when the round recorded none
   *   opponents      array of model-id strings, possibly empty
   *   margin         string — human-readable, e.g. "20 to 12 to 1 top-three credits of 33"
   *   finishReasons  plain object of non-negative integer counts, e.g. { stop: 33 }
   *   notes          string, or null — the confound or limit stated plainly
   *
   * undefined is FALSE, not treated as null: `entry` turns an omitted argument
   * into null itself, so a caller passing undefined explicitly has passed
   * something it did not mean.
   *
   * @param {*} e the candidate evidence record
   * @returns {boolean}
   */
  function evidenceIsValid(e) {
    if (e === null) return true;
    if (typeof e !== "object" || Array.isArray(e)) return false;

    const keys = Object.keys(e);
    if (keys.length !== EVIDENCE_KEYS.length) return false;
    if (!EVIDENCE_KEYS.every((k) => Object.prototype.hasOwnProperty.call(e, k)))
      return false;

    if (typeof e.instrument !== "string") return false;
    if (e.promptHash !== null && typeof e.promptHash !== "string") return false;
    if (!Array.isArray(e.opponents)) return false;
    if (!e.opponents.every((id) => typeof id === "string")) return false;
    if (typeof e.margin !== "string") return false;
    if (e.notes !== null && typeof e.notes !== "string") return false;

    const fr = e.finishReasons;
    if (typeof fr !== "object" || fr === null || Array.isArray(fr)) return false;
    return Object.values(fr).every((n) => Number.isInteger(n) && n >= 0);
  }

  /**
   * Build one frozen entry. Kept as a helper so every entry has the same four
   * fields and no entry can be written with a field missing.
   *
   * THE EVIDENCE IS COPIED AND FROZEN, NOT ADOPTED. The record returned is a
   * new object built from the six declared keys, with its array and its counts
   * frozen too, so a caller keeping a reference to what it passed cannot
   * re-point a recorded rating afterwards — the same reason every other level
   * of the registry is frozen.
   *
   * @param {string} modelId the recommended model id
   * @param {string} round the measuring round that settled this choice
   * @param {string} measured ISO date of that round, YYYY-MM-DD
   * @param {object|null} [evidence] an evidence record, or null (the default)
   * @returns {Readonly<{modelId: string, round: string, measured: string, evidence: object|null}>}
   * @throws {TypeError} when evidence is given and `evidenceIsValid` refuses it
   */
  function entry(modelId, round, measured, evidence = null) {
    if (!evidenceIsValid(evidence)) {
      throw new TypeError(
        `entry: the evidence record for '${modelId}' is not valid; it must be null or an object with exactly the six keys ${EVIDENCE_KEYS.join(", ")}, each of its declared type.`
      );
    }

    const record =
      evidence === null
        ? null
        : Object.freeze({
            instrument: evidence.instrument,
            promptHash: evidence.promptHash,
            opponents: Object.freeze(
              Array.isArray(evidence.opponents) ? evidence.opponents.slice() : []
            ),
            margin: evidence.margin,
            finishReasons: Object.freeze({ ...evidence.finishReasons }),
            notes: evidence.notes,
          });

    return Object.freeze({ modelId, round, measured, evidence: record });
  }

  /**
   * The normalised prompt hashes the MA-10 round measured under (MA-D2): one
   * per image, 11 images, sorted by value and joined by commas. Round 2A
   * carried each image's round 1 hash on all 132 cells, so the set is the same
   * for round 1 and round 2A. The source is `promptNormHash` in
   * `.claude/measurements/ma-10-round-2a/ma10-live-*-record.json`.
   */
  const PROMPT_HASH_11_IMAGES = [
    "0aee8d89b3a7b5bf96957bc1896ead11fd17b6e6ebbab6f05fc13e86fbda21b3",
    "66b103ac3b925918a6531144b459800812c663dc0625e36d69eddba2146e5d25",
    "7176cc5ca2a4a45c08dff68ea7bef69e24757fb51a91257350987d724af0f6ee",
    "7a35dbe06638cc35b50334e98373241c99fce87c34e8de0e6164f9a8f6810ad1",
    "88b1ae2f03657ff10fe2f28105c86b5b7684b80601f2fe8b41d77628a7e327ce",
    "97188da381ae3380e0802330d3888d5c18d68639476a2e32c576290afcad4a3f",
    "b3d890d9cf99286b6b1dc1f4a5759482f017a6ddef9513d27f6c21654d44cc3e",
    "cb8ad3ad932de0997849ac1adf645163b2d7652d48d6607dea2068d4bf8bc324",
    "d6954697fcb00b89ed9f6e84de2aff6e74a33e5c0054d05e957dc53e203f2328",
    "f1a79c3fd6b06e01359957a4a8ec05acbcde19afd2542b55e6162dedae1ddacc",
    "f6f6a434309e0bc5a6b1fc4e05322b541230d17c0de43ecb6107e5f33d0651b4",
  ].join(",");

  /**
   * THE RECOMMENDED MODEL PER PURPOSE PER PROVIDER.
   *
   * SINCE 22 DECEMBER 2026 SEVEN OF THE EIGHT ARE THE OWNER'S CHOICE, NOT
   * MEASURED (MR-17 item 30): each moved to the newer version of its model with
   * no round run, and each entry says so. The exception is the OpenRouter MMD
   * correction, measured later the same day (CM-1 and CM-2). For the seven, the
   * rounds described in the comments below chose the PREVIOUS ids. Their full records are in git history at
   * 6d53e0a and, for correction and context, in mathpix-model-evidence.json.
   * One recorded risk: at Q3-F1 gpt-6.1-sol left the Context tab's audience
   * level empty in 18 of 18 cells, and gpt-6.2-sol has not been checked for it.
   *
   * Frozen at every level: the outer map, each purpose's provider map, and each
   * entry. So a consumer cannot re-point a recommendation at run time, which is
   * how a single source becomes a second copy.
   *
   * THE ROUND AND THE DATE NAME THE ROUND THAT SETTLED THE CHOICE, not every
   * round that touched it. Where a later round re-verified the same id against
   * a changed prompt, the later round is named too and the date is the LATER
   * one — because the question a future reader asks is "when was this last
   * confirmed against what we actually ship", not "when was it first picked".
   */
  const RECOMMENDED_BY_PURPOSE = Object.freeze({
    /**
     * ALT TEXT — the image-description cloud adapter.
     *
     * AW-4r ranked eight models on three images, AW-5 held the model still and
     * varied the configuration, AW-6x widened to six models with a fresh judge,
     * and AW-7ck settled it on 3 September 2026: three survivors over all
     * eleven capacitors images, on the shipped configuration, judged blind by a
     * judge sharing a vendor with none of them. `azure-openai/gpt-5.6-sol` came
     * first outright at 18.91 of 20.
     *
     * MA-D2 (1 October 2026) REPLACED BOTH DEFAULTS on three blinded rounds
     * (MA-7b, MA-10c, MA-12c): `anthropic/claude-opus-5.5` on OpenRouter, where
     * the previous default was `anthropic/claude-sonnet-5`, and
     * `azure-openai/gpt-6-astra` on Foundry, where it was
     * `azure-openai/gpt-5.6-sol`. The evidence records below carry the margins
     * and their limits; neither is a statistical separation on every measure.
     *
     * THIS IS THE DIVERGENCE THE PURPOSE DIMENSION EXISTS FOR — the other two
     * purposes recommend fable-5 on the same provider, and that is correct.
     */
    [PURPOSES.ALT_TEXT]: Object.freeze({
      [PROVIDERS.OPENROUTER]: entry(
        "anthropic/claude-opus-5.6",
        "MR-17, not measured",
        "2026-12-22",
        {
          instrument: "none: not measured",
          promptHash: null,
          opponents: [],
          margin: "not measured, so there is no margin to report",
          finishReasons: {},
          notes:
            "NOT A RATING. The owner's choice on 22 December 2026 to follow the newer version, with no round run. The previous default, anthropic/claude-opus-5.5, was chosen or recorded at MA-4 to MA-12c (2026-10-01).",
        }
      ),
      [PROVIDERS.AZURE_OPENAI]: entry(
        "azure-openai/gpt-6.3-astra",
        "MR-17, not measured",
        "2026-12-22",
        {
          instrument: "none: not measured",
          promptHash: null,
          opponents: [],
          margin: "not measured, so there is no margin to report",
          finishReasons: {},
          notes:
            "NOT A RATING. The owner's choice on 22 December 2026 to follow the newer version, with no round run. The previous default, azure-openai/gpt-6-astra, was chosen or recorded at MA-12 to MA-12c (2026-10-01).",
        }
      ),
    }),

    /**
     * MMD CORRECTION — the AI enhancer.
     *
     * AW-19 (7 September 2026) was the first MMD-correction round that could be
     * ranked, and it ranked the then-shipped default LAST. AW-21 (8 September
     * 2026) settled it: five documents x five models x three runs.
     * `claude-fable-5` and `gpt-5.6-sol` lead on mean weighted score, on mean
     * net improvement and on the side-assist's blind reading, and they lead by
     * more than the within-model spread on most documents.
     *
     * Q3-2 (20 October 2026) MOVED THE OPENROUTER DEFAULT to
     * `anthropic/claude-fable-5.1` under Q3-D5: clean mechanical screen, a
     * blinded reading no worse than the incumbent, and cheaper (0.77 against
     * 0.96 USD a run). Both arms sat at the error floor, so this is parity at
     * a lower cost, not superiority. At Q3-F0 (20 October 2026) the Foundry
     * entry gained an evidence record, "measured, no candidate", from the
     * stored AW-21 cells.
     *
     * Q3-F3 (20 October 2026) MOVED THE FOUNDRY DEFAULT to
     * `azure-openai/gpt-6.1-sol` under Q3-D6, the Q3-D5 rule applied on
     * Foundry: no picture lost against the incumbent's 2, a blinded reading
     * no worse (1 worse-than-median reply against 3), and cheaper by list-price
     * estimate. The Foundry Context default did NOT move (see CONTEXT below).
     *
     * CM-1 and CM-2 (22 December 2026) MOVED THE OPENROUTER DEFAULT to
     * `anthropic/claude-opus-5.6`: fewest errors in a blind reading of three
     * documents against Fable 5.2 and 5.1, and the cheapest of the three.
     */
    [PURPOSES.MMD_CORRECTION]: Object.freeze({
      [PROVIDERS.OPENROUTER]: entry(
        "anthropic/claude-opus-5.6",
        "CM-1 and CM-2",
        "2026-12-22",
        {
          instrument:
            "CM-1 live round and CM-2 blind errors-first reading with the page images, reader Claude Sonnet 5.6, three documents by three runs, prompt 2.12.0, reasoning effort high, slip check off",
          promptHash: "286b960c0033a882",
          opponents: [
            "anthropic/claude-fable-5.2",
            "anthropic/claude-fable-5.1",
          ],
          margin:
            "wrong changes plus missed errors over nine replies each: 5 against 14 (Fable 5.2) and 18 (Fable 5.1); mean cost per run US$0.174 against 0.477 and 0.423",
          finishReasons: { stop: 9 },
          notes:
            "Evidence record: mathpix-scripts/core/mathpix-model-evidence.json (mmd-correction|openrouter). Three documents, none of them long. The slip check was off, so the cost on the Run question is still an estimate.",
        }
      ),
      [PROVIDERS.AZURE_OPENAI]: entry(
        "azure-openai/gpt-6.2-sol",
        "MR-17, not measured",
        "2026-12-22",
        {
          instrument: "none: not measured",
          promptHash: null,
          opponents: [],
          margin: "not measured, so there is no margin to report",
          finishReasons: {},
          notes:
            "NOT A RATING. The owner's choice on 22 December 2026 to follow the newer version, with no round run. The previous default, azure-openai/gpt-6.1-sol, was chosen or recorded at Q3-F1 and Q3-F3 (2026-10-20). Its record is in mathpix-scripts/core/mathpix-model-evidence.json (mmd-correction|foundry).",
        }
      ),
    }),

    /**
     * CONTEXT — the Context tab's field auto-fill.
     *
     * AW-27 (10 September 2026) measured it: six documents x five models x
     * three runs, blinded. Against the previous value `claude-haiku-4.5`, both
     * winners record ZERO unstable fields in 24 checks where haiku records
     * three; both read `solution-sheet` on the handwritten class test whose own
     * face prints "Solutions"; both leave `audienceLevel` empty on the sheet
     * that states no level; neither ever put a topic in `moduleName`.
     *
     * AW-34 (11 September 2026) re-verified both ids against the prompt that
     * results once the page-range clause moved into the user prompt, so the
     * date below is AW-34's rather than AW-27's.
     */
    [PURPOSES.CONTEXT]: Object.freeze({
      [PROVIDERS.OPENROUTER]: entry(
        "anthropic/claude-fable-5.2",
        "MR-17, not measured",
        "2026-12-22",
        {
          instrument: "none: not measured",
          promptHash: null,
          opponents: [],
          margin: "not measured, so there is no margin to report",
          finishReasons: {},
          notes:
            "NOT A RATING. The owner's choice on 22 December 2026 to follow the newer version, with no round run. The previous default, anthropic/claude-fable-5, was chosen or recorded at AW-27, re-verified AW-34 (2026-09-11). Its record is in mathpix-scripts/core/mathpix-model-evidence.json (context|openrouter).",
        }
      ),
      [PROVIDERS.AZURE_OPENAI]: entry(
        "azure-openai/gpt-6.2-sol",
        "MR-17, not measured",
        "2026-12-22",
        {
          instrument: "none: not measured",
          promptHash: null,
          opponents: [],
          margin: "not measured, so there is no margin to report",
          finishReasons: {},
          notes:
            "NOT A RATING. The owner's choice on 22 December 2026 to follow the newer version, with no round run. The previous default, azure-openai/gpt-5.6-sol, was chosen or recorded at AW-27, re-verified AW-34 (2026-09-11). Its record is in mathpix-scripts/core/mathpix-model-evidence.json (context|foundry).",
        }
      ),
    }),

    /**
     * PRACTICE QUIZ — the quiz writer (QZ-4, 22 November 2026).
     *
     * Both ids are COPIED from MMD_CORRECTION. The OpenRouter entry carries the
     * QZ-5 and QZ-9 paid rounds (22 and 23 November 2026, recorded at QZ-10): one
     * model, 16 sends, a record and not a ranking. The Foundry entry has NOT
     * been measured: its evidence is null on
     * purpose, which `entry` accepts and which says "not measured" rather than
     * borrowing the correction's record, and its round reads "QZ-4, not
     * measured" so nobody takes it for a rating.
     */
    [PURPOSES.PRACTICE_QUIZ]: Object.freeze({
      [PROVIDERS.OPENROUTER]: entry(
        "anthropic/claude-fable-5.2",
        "MR-17, not measured",
        "2026-12-22",
        {
          instrument: "none: not measured",
          promptHash: null,
          opponents: [],
          margin: "not measured, so there is no margin to report",
          finishReasons: {},
          notes:
            "NOT A RATING. The owner's choice on 22 December 2026 to follow the newer version, with no round run. The previous default, anthropic/claude-fable-5.1, was chosen or recorded at QZ-9 (2026-11-23).",
        }
      ),
      [PROVIDERS.AZURE_OPENAI]: entry(
        "azure-openai/gpt-6.2-sol",
        "MR-17, not measured",
        "2026-12-22",
        {
          instrument: "none: not measured",
          promptHash: null,
          opponents: [],
          margin: "not measured, so there is no margin to report",
          finishReasons: {},
          notes:
            "NOT A RATING. The owner's choice on 22 December 2026 to follow the newer version, with no round run. The previous default, azure-openai/gpt-6.1-sol, had not been measured for this either.",
        }
      ),
    }),
  });

  // ===========================================================================
  // THE LOOKUP
  // ===========================================================================

  /**
   * The recommended entry for one purpose on one provider.
   *
   * THE ONE READ POINT. Consumers take the whole entry rather than a bare id,
   * so a caller that wants to report which round chose a model can, without a
   * second lookup that could disagree with the first.
   *
   * REFUSES ON BOTH AXES, IDENTICALLY. An unrecognised purpose and an
   * unrecognised provider both return null and warn — the shape all three seams
   * already use for an unrecognised provider, extended to the new dimension so
   * there is one refusal to reason about rather than two.
   *
   * NO CROSS-PROVIDER FALLBACK, and none may be added. Borrowing another
   * provider's entry is precisely the defect AW-35 measured live on the
   * enhancer and AW-36 removed: `getActive()` returns any stored string
   * verbatim, so an unrecognised provider IS reachable, and the borrow sent an
   * OpenRouter id on Foundry's behalf. A fallback here would reinstate it one
   * indirection further from the seam and therefore harder to find.
   *
   * NO CROSS-PURPOSE FALLBACK EITHER, for the stronger reason: the purposes
   * disagree deliberately, so borrowing across them would hand alt text the
   * MMD-correction winner and read as a working answer.
   *
   * @param {string} purpose one of PURPOSES
   * @param {string} providerId one of PROVIDERS
   * @returns {Readonly<{modelId: string, round: string, measured: string, evidence: object|null}>|null}
   */
  function recommendedModel(purpose, providerId) {
    const byProvider = RECOMMENDED_BY_PURPOSE[purpose];
    if (!byProvider) {
      logWarn(
        `recommendedModel: no recommendations registered for purpose '${purpose}'; returning null rather than borrowing another purpose's entry.`
      );
      return null;
    }

    const found = byProvider[providerId];
    if (!found) {
      logWarn(
        `recommendedModel: no default registered for provider '${providerId}' under purpose '${purpose}'; returning null rather than borrowing another provider's id.`
      );
      return null;
    }

    logDebug(
      `recommendedModel: ${purpose} on ${providerId} resolves ${found.modelId} (${found.round}, ${found.measured}).`
    );
    return found;
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  logInfo(
    `MathPixModelRegistry ready (${Object.keys(RECOMMENDED_BY_PURPOSE).length} purposes).`
  );

  // `entry` and `evidenceIsValid` are exported for MA-8's guard rows and for
  // the parcel that writes the first evidence record; no production caller
  // builds an entry at run time.
  return {
    PURPOSES,
    PROVIDERS,
    RECOMMENDED_BY_PURPOSE,
    EVIDENCE_KEYS,
    entry,
    evidenceIsValid,
    recommendedModel,
  };
})();

window.MathPixModelRegistry = MathPixModelRegistry;
