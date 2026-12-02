/**
 * @file smiles-viewer-facts.js
 * @description Tells the SMILES viewer whether pasted text is a valid molecule and gives
 * its identifiers (canonical SMILES, InChI, InChIKey, formula). Decides nothing about wording.
 * Reaches the chemistry engine's own RDKit instance through
 * MathPixChemistryUtils._rdkitInternals, so RDKit is never loaded a second time.
 * Not loaded by any page yet: a later parcel adds its <script> tag together with the tool.
 *
 * @module SmilesViewerFacts
 */
(function () {
  "use strict";

  // Logging configuration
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
      console.error("[SmilesViewerFacts]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn("[SmilesViewerFacts]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log("[SmilesViewerFacts]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log("[SmilesViewerFacts]", message, ...args);
  }

  /** The kinds of answer getSmilesFacts can give. */
  const FACT_KINDS = Object.freeze({
    EMPTY: "empty",
    INVALID: "invalid",
    NO_DESCRIPTION_EXPECTED: "no-description-expected",
    OK: "ok",
    UNAVAILABLE: "unavailable",
  });

  /** Separates fragments in a SMILES (cannot occur inside square brackets). */
  const FRAGMENT_SEPARATOR = ".";

  /** Element symbol and optional count, as in an InChI formula layer. */
  const ELEMENT_REGEX = /([A-Z][a-z]?)(\d*)/g;

  /** The formula layer of an InChI, e.g. "InChI=1S/C9H8O4/c1-..." gives "C9H8O4". */
  const INCHI_FORMULA_REGEX = /^InChI=1S?\/([^/]+)/;

  /**
   * Get the engine's RDKit helpers, or null if the engine is not loaded.
   * @returns {{getRdkit: function, withRdkitMol: function}|null}
   */
  function getInternals() {
    const utils = window.MathPixChemistryUtils;
    const internals = utils && utils._rdkitInternals;
    if (!internals || typeof internals.getRdkit !== "function") return null;
    if (typeof internals.withRdkitMol !== "function") return null;
    return internals;
  }

  /**
   * Read the formula layer from an InChI string.
   * @param {string|null} inchi
   * @returns {string|null}
   */
  function formulaFromInchi(inchi) {
    const match = INCHI_FORMULA_REGEX.exec(inchi || "");
    return match ? match[1] : null;
  }

  /**
   * True if a formula (InChI formula layer) names carbon as an element.
   * @param {string|null} formula
   * @returns {boolean}
   */
  function formulaHasCarbon(formula) {
    if (!formula) return false;
    for (const match of formula.matchAll(ELEMENT_REGEX)) {
      if (match[1] === "C") return true;
    }
    return false;
  }

  /**
   * Run one RDKit call that may be missing from the build; null with a warning on failure.
   * @param {string} label
   * @param {function(): *} fn
   * @returns {*}
   */
  function safely(label, fn) {
    try {
      const value = fn();
      return value === undefined || value === "" ? null : value;
    } catch (err) {
      logWarn(label + " unavailable", { error: err && err.message });
      return null;
    }
  }

  /**
   * Work out what RDKit says about a pasted SMILES. Never throws.
   *
   * @param {string} rawText - Whatever was typed or pasted.
   * @returns {Promise<{kind: string, input: string, canonicalSmiles?: (string|null),
   *   inchi?: (string|null), inchiKey?: (string|null), formula?: (string|null),
   *   heavyAtomCount?: (number|null), fragmentCount?: (number|null)}>}
   *   kind is one of FACT_KINDS: empty, invalid, no-description-expected (valid, but a
   *   salt, several fragments or no carbon: the engine answers these with silence),
   *   ok, or unavailable (RDKit could not be loaded).
   */
  async function getSmilesFacts(rawText) {
    const input = typeof rawText === "string" ? rawText.trim() : "";
    try {
      if (input === "") return { kind: FACT_KINDS.EMPTY, input };

      const internals = getInternals();
      if (!internals) {
        logError("getSmilesFacts: chemistry engine RDKit helpers not found");
        return { kind: FACT_KINDS.UNAVAILABLE, input };
      }
      const rdkit = await internals.getRdkit();
      if (!rdkit) return { kind: FACT_KINDS.UNAVAILABLE, input };

      // withRdkitMol returns null for an invalid SMILES and cleans up the molecule.
      const facts = await internals.withRdkitMol(input, (mol) => {
        const canonicalSmiles = safely("get_smiles", () => mol.get_smiles());
        const inchi = safely("get_inchi", () => mol.get_inchi(""));
        const inchiKey = inchi
          ? safely("get_inchikey_for_inchi", () =>
              rdkit.get_inchikey_for_inchi(inchi),
            )
          : null;
        const heavyAtomCount = safely("NumHeavyAtoms", () =>
          JSON.parse(mol.get_descriptors()).NumHeavyAtoms,
        );
        return { canonicalSmiles, inchi, inchiKey, heavyAtomCount };
      });
      if (!facts) return { kind: FACT_KINDS.INVALID, input };

      const formula = formulaFromInchi(facts.inchi);
      const fragmentCount = facts.canonicalSmiles
        ? facts.canonicalSmiles.split(FRAGMENT_SEPARATOR).length
        : null;
      const silent =
        fragmentCount === null ||
        fragmentCount > 1 ||
        (formula !== null && !formulaHasCarbon(formula));

      return {
        kind: silent ? FACT_KINDS.NO_DESCRIPTION_EXPECTED : FACT_KINDS.OK,
        input,
        canonicalSmiles: facts.canonicalSmiles,
        inchi: facts.inchi,
        inchiKey: facts.inchiKey,
        formula,
        heavyAtomCount: facts.heavyAtomCount,
        fragmentCount,
      };
    } catch (err) {
      logError("getSmilesFacts failed", { error: err && err.message });
      return { kind: FACT_KINDS.INVALID, input };
    }
  }

  logDebug("smiles-viewer-facts loaded");
  logInfo("SmilesViewerFacts ready");

  window.SmilesViewerFacts = Object.freeze({
    FACT_KINDS,
    getSmilesFacts,
  });
})();
