/**
 * MathPix Chemistry Prose — Description-engine prose tier (alt-text, captions,
 *   comprehensive walkthrough).
 *
 * Phase 14-1d — extracted from mathpix-chemistry-descriptions.js +
 *   mathpix-chemistry-comprehensive.js
 * Source attribution: cleave manifest § 3 (move list) + § 1.1 (ownership locks).
 *   - Manifest: mathpix-scripts/docs/phase14-1b-cleave-manifest.md
 *   - Predecessor: 14-1c sealed at d32842c (chemistry-classify.js extraction);
 *     resolves via `git log --oneline d32842c -1`.
 *   - Pre-flight bind audit: clean — zero prose-tier helper references in
 *     classify.js's IIFE (verified at 14-1d Step 0).
 *
 * Owns: prose-tier shape — leaf utilities, body helpers, branch family,
 *   orchestrator, standard-tier prose helpers, STD/SHORT/COMP assemblers,
 *   public generate*Description* wrappers.
 *
 * Public surface: window.MathpixChemistryProse with seven generate*Description*
 *   functions + .internals.helpers (the 9-entry contract migrated from
 *   descriptions.js per cleave manifest § 4.2, plus transit entries during
 *   the cleave). Backwards-compat forwarding stubs in
 *   mathpix-chemistry-descriptions.js (4 stubs) and
 *   mathpix-chemistry-comprehensive.js (3 stubs) preserve the legacy
 *   MathPixChemistryUtils.generate*Description* names — tests + harness require
 *   zero updates.
 *
 * Tier-consistency invariant: STD (caption), SHORT (alt-text/aria-label),
 *   COMP (expandable walkthrough) share data sources but have independent
 *   assembly paths. Any change to prose-order, collapse, scaffold phrase, or
 *   word list of one tier must include an audit of the other two tiers (see
 *   CLAUDE.md "Description-engine tier consistency invariant").
 *
 * Must load AFTER mathpix-chemistry-descriptions.js. This is a load-time
 *   dependency — descriptions.js populates internals.helpers inside its IIFE
 *   body; prose.js reads internals.helpers at IIFE-load time (late-bound to
 *   support Step 5 helpers-table transition). Run-time forwarding stubs in
 *   descriptions.js + comprehensive.js call MathpixChemistryProse.X.apply at
 *   call-time, by which point both IIFEs have loaded.
 *
 * @author Matthew Deeprose, University of Southampton
 */
(function () {
  "use strict";

  // =========================================================================
  // Logging configuration
  // =========================================================================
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
      console.error("[ChemProse]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN))
      console.warn("[ChemProse]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO))
      console.log("[ChemProse]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG))
      console.log("[ChemProse]", message, ...args);
  }

  // =========================================================================
  // Dependency check
  // =========================================================================
  const utils = window.MathPixChemistryUtils;
  if (!utils) {
    logError("MathpixChemistryProse: MathPixChemistryUtils not found — check script load order");
    return;
  }
  const internals = utils._descriptionInternals;
  if (!internals) {
    logError("MathpixChemistryProse: _descriptionInternals not exposed — utils version mismatch");
    return;
  }

  // Phase 14-1d: classify.js shared helpers (loaded BEFORE descriptions.js
  // BEFORE prose.js; see tools.html script ordering). Failing loud surfaces
  // script-load-order errors at page load rather than at first call.
  // Per Rule A: classifyHelpers destructures land per-step as callers arrive:
  // Step 2 binds implicitHydrogens + identifyFusedSystemName; Step 3 binds
  // alkylNames; Step 4 binds enumerateRingBranchPoints +
  // detectSubstitutionPattern + identifyPyrimidinePattern +
  // identifyPyridinonePattern. Step 5 once bound selectNamedSystemLabel; nothing here uses it, so the binding is gone.
  // (Step 6's analyseStructure binding is namespace-level via
  // window.MathpixChemistryClassify.analyseStructure — co-located with
  // the public wrappers; not part of the classifyHelpers destructure chain.)
  const classifyHelpers = window.MathpixChemistryClassify?.internals?.helpers;
  if (!classifyHelpers) {
    logError("MathpixChemistryClassify.internals.helpers not exposed — check script load order (classify.js must precede prose.js)");
    return;
  }

  // Phase 14-1d Step 2: classify.js helpers consumed by Step 2 moves.
  const _implicitHydrogens = classifyHelpers.implicitHydrogens;
  const _identifyFusedSystemName = classifyHelpers.identifyFusedSystemName;

  // Phase 14-1d Step 2: internals direct destructure (consumed by _buildOpener).
  const _formatFormulaUnicode = internals.formatFormulaUnicode;

  // Phase 14-1d Step 3: classify.js helpers consumed by Step 3 moves
  // (ALKYL_NAMES used by _walkAndDescribeBranches for n-carbon-chain labels).
  const ALKYL_NAMES = classifyHelpers.alkylNames;

  // Phase 14-1d Step 4: classify.js helpers consumed by Step 4 moves
  // (all four are residual users inside _buildComprehensiveSections —
  // ring-branch enumeration, substitution-pattern detection, and named
  // heteroaromatic-ring identification).
  const _enumerateRingBranchPointsRaw = classifyHelpers.enumerateRingBranchPoints;
  // Phase 17-F131 (KD-131): the two double-bonded oxygens of a ring sulfonamide's sulfur are ONE ring branch, not two (one cyclic sulfonamide group). A sulfonyl
  // with no ring nitrogen (sulfolane) keeps both. Every caller below counts, narrates and positions branches through this.
  const _enumerateRingBranchPoints = (ringMembers, adjacency) => {
    const el = (v) => (v && v.value && v.value.element) || "";
    const keptSulfurs = new Set();
    return _enumerateRingBranchPointsRaw(ringMembers, adjacency).filter((bp) => {
      if (bp.bondType !== "=") return true;
      const sulfurNeighbours = adjacency.get(bp.attachmentVertexId) || [];
      const root = sulfurNeighbours.find((n) => n.vertex.id === bp.branchRootId);
      const own = (adjacency.get(bp.branchRootId) || []).find((n) => n.vertex.id === bp.attachmentVertexId);
      const sulfur = own && own.vertex;
      if (el(sulfur) !== "S" || !root || el(root.vertex) !== "O") return true;
      const doubleOxygens = sulfurNeighbours.filter((n) => el(n.vertex) === "O" && n.edge.bondType === "=").length;
      // Phase 17-F134 (KD-134): the partner may be a ring nitrogen or a ring oxygen (a sultone, a cyclic sulfate, a cyclic sulfamate).
      const hasRingNitrogen = sulfurNeighbours.some((n) => (el(n.vertex) === "N" || el(n.vertex) === "O") && n.edge.bondType === "-" && ringMembers.has(n.vertex.id)
        && (sulfur.value.rings || []).some((r) => ((n.vertex.value && n.vertex.value.rings) || []).includes(r)));
      if (doubleOxygens < 2 || !hasRingNitrogen) return true;
      if (keptSulfurs.has(sulfur.id)) return false;
      keptSulfurs.add(sulfur.id);
      return true;
    });
  };
  // Phase 17-F134 (KD-134): the words for a ring sulfonyl ester, the same in every tier (no dash formula).
  const _RING_ESTER_WORDS = Object.freeze({
    "sulfonate ester": "a cyclic sulfonate ester",
    "sulfate ester": "a cyclic sulfate ester",
    sulfamate: "a cyclic sulfamate",
  });
  const _detectSubstitutionPattern = classifyHelpers.detectSubstitutionPattern;
  const _identifyPyrimidinePattern = classifyHelpers.identifyPyrimidinePattern;
  const _identifyPyridinonePattern = classifyHelpers.identifyPyridinonePattern;
  // Phase 17 (KD-13): teaching-facing ring aromaticity — perceived aromatic AND
  // < 2 exocyclic ring carbonyls. The description tiers consume this instead of
  // the raw ring.aromatic so a taught-non-aromatic dione ring drops the
  // "aromatic" claim; ring.aromatic and every classification gate keyed on it
  // are left untouched.
  const _isTaughtAromatic = classifyHelpers.isTaughtAromatic;

  // Phase 14-1d Step 5: derived constant. classifyHelpers.alkylNames is the
  // canonical alkyl-name array (Step 3 binding ALKYL_NAMES); .slice(1) drops
  // the empty-string slot at index 0 to form a Set of bare alkyl bases for
  // _isAlkylShortName's substituent-recognition path.
  const ALKYL_BASE_SET = new Set(ALKYL_NAMES.slice(1));

  // Phase 17 (KD-14): principal-characteristic-group seniority cascade, read
  // live from classify.js's internals (the ranking source of truth per
  // CLAUDE.md § 148 — NOT forked here). Consumed by the shared seniority
  // comparator _orderGroupsBySeniority below. Fall back to an empty array if
  // the classify export is older than this field, so the comparator's deferral
  // guard degrades safely to "defer everything" (order untouched) rather than
  // throwing.
  const PCG_CASCADE = Array.isArray(classifyHelpers.pcgCascade)
    ? classifyHelpers.pcgCascade
    : [];
  if (!Array.isArray(classifyHelpers.pcgCascade)) {
    logWarn("classifyHelpers.pcgCascade not exposed — KD-14 seniority ordering will defer on every list (order untouched)");
  }

  // Phase 14-1d: late-bound helpers reference. Pre-Step-5 this resolves to
  // descriptions.js's internals.helpers table (the 9 prose-tier entries that
  // descriptions.js still owns at Steps 1-4). Post-Step-5 rebound to prose.js's
  // own internals.helpers table after the 9 entries move + prose.js's namespace
  // export publishes the table. Function bodies capture `helpers` by closure,
  // so the Step 5 rebind is visible to all subsequent calls without any
  // semantic change to moved bodies. `let` (not `const`) supports the rebind.
  let helpers = internals.helpers;
  if (!helpers) {
    logError("internals.helpers not exposed — descriptions.js must load before prose.js");
    return;
  }

  // =========================================================================
  // Constants
  //   Step 1 native (relocated from comprehensive.js): BOND_NAMES,
  //     SIZE_WORDS, ORDINALS.
  //   Step 5 (relocated from descriptions.js): ELEMENT_NAMES,
  //     ALKYL_VOWEL_SOUND_PREFIXES, FUSED_SYSTEM_SYSTEMATIC. Plus ALKYL_BASE_SET
  //     re-derived in the preamble above from classifyHelpers.alkylNames.
  //   ALKYL_SHORTHANDS canonicalised in classify.js per fix-commit 2a1bc4a;
  //     prose.js can consume via classifyHelpers.alkylShorthands if a
  //     future consumer arrives.
  // =========================================================================

  const BOND_NAMES = { "-": "single", "=": "double", "#": "triple" };
  const SIZE_WORDS = { 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight" };
  const ORDINALS = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];

  // Phase 8C-2: Element symbol → British English name mapping
  // Phase 17-E106 (KD-106): EVERY element, by atomic number, British/IUPAC spelling. The drawing library keys an atom by its
  // symbol for H to Ca, Br and I and by its ATOMIC NUMBER as a string ("34") for every other element it parses, so the
  // table is read both ways: ELEMENT_NAMES by symbol (the published surface) and ELEMENT_NAMES_BY_NUMBER by number.
  const ELEMENT_BY_NUMBER = [
    ["H", "hydrogen"], ["He", "helium"], ["Li", "lithium"], ["Be", "beryllium"], ["B", "boron"], ["C", "carbon"],
    ["N", "nitrogen"], ["O", "oxygen"], ["F", "fluorine"], ["Ne", "neon"], ["Na", "sodium"], ["Mg", "magnesium"],
    ["Al", "aluminium"], ["Si", "silicon"], ["P", "phosphorus"], ["S", "sulfur"], ["Cl", "chlorine"], ["Ar", "argon"],
    ["K", "potassium"], ["Ca", "calcium"], ["Sc", "scandium"], ["Ti", "titanium"], ["V", "vanadium"], ["Cr", "chromium"],
    ["Mn", "manganese"], ["Fe", "iron"], ["Co", "cobalt"], ["Ni", "nickel"], ["Cu", "copper"], ["Zn", "zinc"],
    ["Ga", "gallium"], ["Ge", "germanium"], ["As", "arsenic"], ["Se", "selenium"], ["Br", "bromine"], ["Kr", "krypton"],
    ["Rb", "rubidium"], ["Sr", "strontium"], ["Y", "yttrium"], ["Zr", "zirconium"], ["Nb", "niobium"], ["Mo", "molybdenum"],
    ["Tc", "technetium"], ["Ru", "ruthenium"], ["Rh", "rhodium"], ["Pd", "palladium"], ["Ag", "silver"], ["Cd", "cadmium"],
    ["In", "indium"], ["Sn", "tin"], ["Sb", "antimony"], ["Te", "tellurium"], ["I", "iodine"], ["Xe", "xenon"],
    ["Cs", "caesium"], ["Ba", "barium"], ["La", "lanthanum"], ["Ce", "cerium"], ["Pr", "praseodymium"], ["Nd", "neodymium"],
    ["Pm", "promethium"], ["Sm", "samarium"], ["Eu", "europium"], ["Gd", "gadolinium"], ["Tb", "terbium"], ["Dy", "dysprosium"],
    ["Ho", "holmium"], ["Er", "erbium"], ["Tm", "thulium"], ["Yb", "ytterbium"], ["Lu", "lutetium"], ["Hf", "hafnium"],
    ["Ta", "tantalum"], ["W", "tungsten"], ["Re", "rhenium"], ["Os", "osmium"], ["Ir", "iridium"], ["Pt", "platinum"],
    ["Au", "gold"], ["Hg", "mercury"], ["Tl", "thallium"], ["Pb", "lead"], ["Bi", "bismuth"], ["Po", "polonium"],
    ["At", "astatine"], ["Rn", "radon"], ["Fr", "francium"], ["Ra", "radium"], ["Ac", "actinium"], ["Th", "thorium"],
    ["Pa", "protactinium"], ["U", "uranium"], ["Np", "neptunium"], ["Pu", "plutonium"], ["Am", "americium"], ["Cm", "curium"],
    ["Bk", "berkelium"], ["Cf", "californium"], ["Es", "einsteinium"], ["Fm", "fermium"], ["Md", "mendelevium"], ["No", "nobelium"],
    ["Lr", "lawrencium"], ["Rf", "rutherfordium"], ["Db", "dubnium"], ["Sg", "seaborgium"], ["Bh", "bohrium"], ["Hs", "hassium"],
    ["Mt", "meitnerium"], ["Ds", "darmstadtium"], ["Rg", "roentgenium"], ["Cn", "copernicium"], ["Nh", "nihonium"], ["Fl", "flerovium"],
    ["Mc", "moscovium"], ["Lv", "livermorium"], ["Ts", "tennessine"], ["Og", "oganesson"],
  ];
  const ELEMENT_NAMES = Object.fromEntries(ELEMENT_BY_NUMBER);
  const ELEMENT_NAMES_BY_NUMBER = Object.fromEntries(ELEMENT_BY_NUMBER.map(([, name], i) => [String(i + 1), name]));

  // Phase 17-E106: the one lookup. Resolves a symbol ("Se"), a lower-case or upper-case form ("se", "AL") or an atomic
  // number ("34"). Returns "" when the key is none of them: a caller then says NOTHING for that atom, never a number or a
  // bare symbol (ruling 3).
  function _elementWord(key) {
    if (key === undefined || key === null) return "";
    const k = String(key).trim();
    if (Object.prototype.hasOwnProperty.call(ELEMENT_NAMES, k)) return ELEMENT_NAMES[k];
    if (Object.prototype.hasOwnProperty.call(ELEMENT_NAMES_BY_NUMBER, k)) return ELEMENT_NAMES_BY_NUMBER[k];
    const cased = k.charAt(0).toUpperCase() + k.slice(1).toLowerCase();
    return Object.prototype.hasOwnProperty.call(ELEMENT_NAMES, cased) ? ELEMENT_NAMES[cased] : "";
  }

  // Attachment elements whose single-letter name begins with a vowel sound
  // ("en", "oh", "ess") — used to pick "a" vs "an" for prefixed alkyl labels.
  const ALKYL_VOWEL_SOUND_PREFIXES = new Set(["N", "O", "S", "F", "H"]);

  // Phase 10-4 (CT-4d-named): systematic-name parentheticals for named fused
  // systems whose common name is not self-explanatory. "Xanthine" means little
  // without "(purine-2,6-dione)"; "naphthalene" / "indole" / "quinoline" /
  // "purine" stand on their own, so no parenthetical is emitted for them.
  const FUSED_SYSTEM_SYSTEMATIC = {
    xanthine: "purine-2,6-dione",
    "uric acid": "purine-2,6,8-trione",
  };

  // Phase 15-2c (LOCK 3): amine subtype labels. Emitted at sites that
  // already know the molecule context warrants subtype emission (e.g. the
  // simple-molecule shortcut for methylamine, the central-heteroatom
  // dispatch arms for dimethylamine / trimethylamine). NOT spliced into
  // _groupDisplayName / _shortGroupName because guanidine + urea also
  // carry subtype=1 amine groups and their corrected baselines emit the
  // bare "amine" label — propagating the subtype label there would
  // regress those migration fixtures (post-baseline-correction).
  const AMINE_SUBTYPE_NAMES = { 1: "primary amine", 2: "secondary amine", 3: "tertiary amine" };

  // =========================================================================
  // Comprehensive-tier leaf utilities (Step 1)
  //   _elem, _elementName, _aOrAnElement, _ordinal,
  //   _locantOrder, _describeHeteroatoms, _ringComposition
  // =========================================================================

  function _elem(vertex) { return vertex?.value?.element || "C"; }
  function _elementName(symbol) { return _elementWord(symbol); }
  function _aOrAnElement(elemName) { return /^[aeiou]/i.test(elemName) ? "an" : "a"; }
  function _ordinal(n) { return ORDINALS[n] || String(n) + "th"; }

  // Phase 11-2c: sort locant labels (e.g. "C8", "N1", "N7") for the tail
  // prose so heteroatoms read first, mirroring the bucket-list element sort
  // ("two N–H, and one C–H₂"). N before O before C, then by locant number.
  function _locantOrder(label) {
    const elementPriority = { N: 0, O: 1, C: 2 };
    const m = /^([NCO])([0-9]+)$/.exec(label);
    if (!m) return 9999;
    return (elementPriority[m[1]] ?? 9) * 1000 + Number(m[2]);
  }

  function _describeHeteroatoms(heteroatoms) {
    const counts = {};
    for (const h of heteroatoms) counts[h] = (counts[h] || 0) + 1;
    const parts = [];
    for (const [sym, count] of Object.entries(counts)) {
      const name = _elementName(sym);
      if (!name) continue; // Phase 17-E106: an element with no name is not said
      parts.push((count === 1 ? "one " : helpers.numberWord(count) + " ") + name + " atom" + (count !== 1 ? "s" : ""));
    }
    return helpers.formatList(parts);
  }

  /**
   * 29 Nov 2026 (Phase 17-F7, KD-40): the clause SHORT and STANDARD add to a ring
   * noun that is only a size ("a five-membered ring") so the ring's own oxygen,
   * nitrogen or sulphur is said, in the same words COMPREHENSIVE already uses.
   * Empty when the ring has no heteroatom. No position is stated.
   */
  function _ringHeteroClause(ring) {
    return ring.heteroatoms && ring.heteroatoms.length > 0
      ? " containing " + _describeHeteroatoms(ring.heteroatoms)
      : "";
  }

  // ---- Phase 17-B1C1 (KD-117, KD-118): a fused system says only its own rings; a further ring is said apart, with its link ----
  // The rings of a fused-rings molecule, split into the fused system (the largest set of rings that share atoms and holds a fused
  // pair) and every other ring system. When every ring is in one system, `extra` is empty and the molecule reads as before.
  function _splitFusedSystem(rings) {
    const none = { main: rings, extra: [] };
    if (!rings || rings.length < 2) return none;
    const parent = rings.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) i = parent[i]; return i; };
    for (let i = 0; i < rings.length; i++) {
      const s = new Set(rings[i].memberVertexIds);
      for (let j = i + 1; j < rings.length; j++) if (rings[j].memberVertexIds.some(id => s.has(id))) parent[find(j)] = find(i);
    }
    const comps = new Map();
    rings.forEach((r, i) => { const k = find(i); if (!comps.has(k)) comps.set(k, []); comps.get(k).push(r); });
    const list = [...comps.values()];
    let main = null;
    for (const c of list) if (c.some(r => r.isFused) && (!main || c.length > main.length)) main = c;
    if (!main || list.length === 1) return none;
    return { main, extra: list.filter(c => c !== main) };
  }
  function _fusedSystemOf(rings) { return _splitFusedSystem(rings).main; }
  // A joined ring's words: the joined-rings arm's own name for it ("a benzene ring"), with that arm's two guards; otherwise the
  // size-and-heteroatom phrase the fused list uses.
  function _furtherRingWords(r, graphData, adjacency) {
    const members = new Set(r.memberVertexIds);
    const nbOf = id => adjacency.get(id) || [];
    const elementOf = id => { const v = (graphData.graph.vertices || []).find(x => x.id === id); return v && v.value ? v.value.element : "C"; };
    let typed = !!r.type && !/-membered$/.test(r.type) && r.size <= 8;
    if (typed && r.type === "pyrimidine") {
      const ns = r.memberVertexIds.filter(id => elementOf(id) === "N");
      typed = ns.length === 2 && nbOf(ns[0]).some(a => members.has(a.vertex.id) && nbOf(a.vertex.id).some(b => b.vertex.id === ns[1]));
    }
    if (typed && r.type === "cyclohexane") {
      typed = !r.memberVertexIds.some(id => nbOf(id).some(a => members.has(a.vertex.id) && a.edge.bondType === "="));
    }
    if (typed) return _aOrAnWord(r.type) + " " + r.type + " ring" + _ringBondClause(r, graphData, false);
    return _aSizeWord(_numberWord(r.size)) + "-membered ring" + _ringHeteroClause(r) + _ringBondClause(r, graphData, _ringHeteroClause(r) !== "");
  }
  // How one further ring is linked to the fused system: one direct bond, or one path through atoms that are in no ring. Null otherwise.
  function _furtherRingLink(rings, main, comp, graphData, adjacency) {
    const nbOf = id => adjacency.get(id) || [];
    const elementOf = id => { const v = (graphData.graph.vertices || []).find(x => x.id === id); return v && v.value ? v.value.element : "C"; };
    const allRing = new Set(); for (const r of rings) for (const id of r.memberVertexIds) allRing.add(id);
    const mainSet = new Set(); for (const r of main) for (const id of r.memberVertexIds) mainSet.add(id);
    const target = new Set(); for (const r of comp) for (const id of r.memberVertexIds) target.add(id);
    const direct = []; const via = [];
    for (const a of mainSet) for (const n of nbOf(a)) {
      const nid = n.vertex.id;
      if (target.has(nid)) { direct.push(n.edge.bondType); continue; }
      if (allRing.has(nid)) continue;
      const walk = (cur, path, seen) => {
        for (const m of nbOf(cur)) {
          const mid = m.vertex.id;
          if (seen.has(mid)) continue;
          if (target.has(mid)) { via.push(path.slice()); continue; }
          if (allRing.has(mid)) continue;
          seen.add(mid); path.push(mid); walk(mid, path, seen); path.pop(); seen.delete(mid);
        }
      };
      walk(nid, [nid], new Set([a, nid]));
    }
    if (direct.length === 1 && via.length === 0) return "by a " + (BOND_NAMES[direct[0]] || "single") + " bond";
    if (direct.length !== 0 || via.length !== 1) return null;
    const path = via[0];
    if (path.length === 1) {
      const el = elementOf(path[0]);
      const nb = nbOf(path[0]);
      if (el !== "C") { const nm = _elementName(el); return nm ? "through " + _aOrAnElement(nm) + " " + nm + " atom" : null; }
      if (nb.some(m => m.edge.bondType === "=" && elementOf(m.vertex.id) === "O")) return "through a carbonyl group";
      if (nb.length === 2 && nb.every(m => m.edge.bondType === "-")) return "through a CH₂ group";
      return "through a carbon atom";
    }
    const els = [...new Set(path.map(elementOf))];
    if (els.length === 1) { const nm = _elementName(els[0]); return nm ? "through a chain of " + _numberWord(path.length) + " " + nm + " atoms" : null; }
    return "through a chain of " + _numberWord(path.length) + " atoms";
  }
  // Identical ring words are counted ("two benzene rings"), as the joined-rings arm counts them; a word that ends in a clause is repeated.
  const _countedRingList = (raw) => {
    const items = [];
    for (const wd of raw) {
      const n = raw.filter(x => x === wd).length;
      if (n > 1 && / ring$/.test(wd)) { const t = _numberWord(n) + " " + wd.replace(/^an? /, "") + "s"; if (!items.includes(t)) items.push(t); }
      else items.push(wd);
    }
    return items.length === 1 ? items[0] : items.length === 2 ? items[0] + " and " + items[1] : _formatList(items);
  };
  // A further ring SYSTEM of two or more rings is said with its own name when the namer has one, otherwise with its ring list (the
  // fused list's own words and hold-back). "fused" is said of it only when every ring in it is fused to another.
  function _furtherSystemWords(c, graphData, adjacency) {
    if (c.length === 1) return _furtherRingWords(c[0], graphData, adjacency);
    // Phase 17-F125 (KD-125): a spiro or bridged system is said in its own words.
    const sharedWords = _sharedAtomSystemWords(c, graphData);
    if (sharedWords) return sharedWords.further;
    const allFused = c.every(r => r.isFused);
    const name = allFused ? _identifyFusedSystemName(c, graphData, adjacency) : null;
    const head = allFused ? "a second fused ring system" : "a second ring system";
    if (name) return head + " (" + (FUSED_SYSTEM_SYSTEMATIC[name] ? name + ", " + FUSED_SYSTEM_SYSTEMATIC[name] : name) + ")";
    return head + " of " + _countedRingList(_fusedRingDescs(c, graphData));
  }
  // SHORT and STANDARD: the words that follow the fused system. Null when there is no further ring. With one further ring and a link that is
  // one bond or one path, the link is said ("joined by a single bond to a benzene ring"); otherwise the ring is said as "not fused to it".
  function _furtherRingClause(rings, graphData, adjacency, afterList, split) {
    const { main, extra } = split || _splitFusedSystem(rings); // Phase 17-F168 (KD-168): a caller may hand in its own split
    if (extra.length === 0) return null;
    const words = extra.map(c => _furtherSystemWords(c, graphData, adjacency));
    if (extra.length === 1) {
      const link = _furtherRingLink(rings, main, extra[0], graphData, adjacency);
      if (link) return (afterList ? "," : "") + " joined " + link + " to " + words[0];
    }
    return ", and " + _countedRingList(words) + (words.length === 1 ? " that is not fused to it" : " that are not fused to it");
    // (two or more further rings: "two benzene rings that are not fused to it")
  }
  // COMPREHENSIVE: the sentences that follow the fused system's own.
  function _furtherRingSentences(rings, graphData, adjacency, split) {
    const { main, extra } = split || _splitFusedSystem(rings); // Phase 17-F168 (KD-168): a caller may hand in its own split
    if (extra.length === 0) return "";
    const compDesc = r => { const t = _isTaughtAromatic(r, graphData, adjacency); const sizeWord = SIZE_WORDS[r.size] || String(r.size); return (t ? "an aromatic " + sizeWord : _aSizeWord(sizeWord)) + "-membered ring"; };
    const sysWords = c => { const sw = _sharedAtomSystemWords(c, graphData); if (sw) return sw.further; const n = c.every(r => r.isFused) ? _identifyFusedSystemName(c, graphData, adjacency) : null; return (c.every(r => r.isFused) ? "a second fused ring system of " : "a second ring system of ") + _countedRingList(c.map(compDesc)) + (n ? " (" + n + ")" : ""); };
    const words = extra.map(c => c.length === 1 ? compDesc(c[0]) : sysWords(c));
    const single = extra.length === 1 && extra[0].length === 1;
    const out = [];
    let link = null;
    if (extra.length === 1) link = _furtherRingLink(rings, main, extra[0], graphData, adjacency);
    if (link) out.push((single ? "A further ring, " : "A further ring system, ") + words[0] + ", is joined to this system " + link + ".");
    else if (words.length === 1) out.push("The molecule has one further " + (single ? "ring" : "ring system") + " that is not fused to this system: " + words[0] + ".");
    else out.push("The molecule has " + _numberWord(words.length) + " further " + (extra.every(c => c.length === 1) ? "rings" : "ring systems") + " that are not fused to this system: " + _countedRingList(words) + ".");
    if (single) {
      out.push("This further ring contains " + _ringComposition(extra[0][0]) + ".");
      const bondSentence = _ringBondSentence(extra[0][0], graphData);
      if (bondSentence) out.push(bondSentence.replace(/^The ring has /, "This further ring has "));
    }
    else for (const c of extra) for (const r of c) {
      const s = "The further " + compDesc(r).replace(/^an? /, "") + " contains " + _ringComposition(r) + ".";
      if (out.includes(s)) continue;
      out.push(s);
      const bondSentence = _ringBondSentence(r, graphData);
      if (bondSentence) out.push(bondSentence);
    }
    return " " + out.join(" ");
  }
  // The COMPREHENSIVE branch walk's fall-back names a lone carbon "a methyl group"; not when that carbon is bonded to a second ring atom.
  function _isRingLink(steps, attachId, adjacency) {
    return steps.some(s => (adjacency.get(s.vertexId) || []).some(n => n.vertex.id !== attachId && (n.vertex.value && n.vertex.value.rings && n.vertex.value.rings.length > 0)));
  }

  /**
   * 29 Nov 2026 (Phase 17-F7, KD-40): the fused ring list for SHORT and STANDARD.
   * Each ring is "a six-membered ring" plus its heteroatom clause. Hold-back:
   * when any heteroatom sits in more than one ring of the system (a fusion atom,
   * as in indolizine) no ring gets a clause, because "a six-membered ring
   * containing one nitrogen atom and a five-membered ring containing one
   * nitrogen atom" would be heard as two nitrogens.
   */
  function _fusedRingDescs(rings, graphData) {
    const elementOf = (id) => {
      const v = graphData && graphData.graph && graphData.graph.vertices
        ? graphData.graph.vertices.find(x => x.id === id)
        : null;
      return v && v.value ? v.value.element : null;
    };
    const ringCount = new Map();
    for (const r of rings) {
      for (const id of r.memberVertexIds) ringCount.set(id, (ringCount.get(id) || 0) + 1);
    }
    let sharedHetero = false;
    for (const [id, n] of ringCount) {
      const el = elementOf(id);
      if (n > 1 && el && el !== "C") sharedHetero = true;
    }
    return rings.map(r => { const hc = sharedHetero ? "" : _ringHeteroClause(r); return _aSizeWord(_numberWord(r.size)) + "-membered ring" + hc + _ringBondClause(r, graphData, hc !== ""); });
  }

  /** Build a ring composition clause, e.g. "one nitrogen atom, and five carbon atoms". */
  function _ringComposition(ring) {
    const heteroCount = ring.heteroatoms.length;
    const carbonCount = ring.size - heteroCount;
    if (heteroCount === 0) {
      return helpers.numberWord(carbonCount) + " carbon atoms";
    }
    return helpers.formatList([
      _describeHeteroatoms(ring.heteroatoms),
      helpers.numberWord(carbonCount) + " carbon atom" + (carbonCount !== 1 ? "s" : ""),
    ]);
  }

  // =========================================================================
  // Comprehensive-tier body helpers (Step 2)
  //   _buildOpener, _buildImplicitHydrogenTail, _describeRingTopology,
  //   _describeFusedRingSystem, _describeJoinedRingSystem
  //   ⚠ KD-1 + KD-2 ride through unchanged BY DESIGN — Phase 15 closes;
  //   biphenyl baseline pins the defective sentences as regression bytes.
  // =========================================================================

  /**
   * Phase 10-2: unified implicit-hydrogen tail for single-ring, fused-ring,
   * and joined-ring systems. Replaces the single-ring-only, element-filtered,
   * one-H-per-atom logic that missed G5 (fused rings), G15 (N-H/O-H ring
   * atoms), G20 (fused-ring tail entirely), and N7 (per-atom H count for
   * sp³ ring members such as barbituric acid C5).
   *
   * Iterates all ring atoms not claimed by a branch, tallies per-atom
   * implicit H's via _implicitHydrogens, and emits:
   *   - compact "each carry an implicit hydrogen atom" prose when every
   *     qualifying atom is C with count 1 (preserves aspirin/benzaldehyde/
   *     naphthalene phrasing)
   *   - bucket-list "carry implicit hydrogens: two N–H and one C–H₂" prose
   *     otherwise (uracil, cytosine, thymine, theobromine, barbituric acid)
   *
   * Phase 11-2c: optionally substitutes per-atom locants into the prose when
   * `namedSystem` resolves to a system in the locant table AND every entry
   * has count === 1 (sub-option (i): bucket fallback preserves the Phase 10-2
   * (CH₂) notation for sp³ ring carbons such as barbituric acid C5).
   *
   * @param {Iterable<number>} ringMemberIds all ring atom vertex IDs
   * @param {Set<number>} excludedIds       atoms already described by branches
   * @param {Object} graphData              _graphData (vertex lookup)
   * @param {Map} adjacency                 _adjacency (bond info)
   * @param {string|null} namedSystem       e.g. "xanthine", "purine",
   *                                         "pyrimidine-2,4-dione" — null
   *                                         when the host system has no
   *                                         locant table key
   * @param {Array|null} rings              ring objects for the host system
   *                                         (forwarded to mapAtomToLocant)
   * @returns {Array<string>}               tail sentence(s), or [] if none
   * @private
   */
  function _buildImplicitHydrogenTail(ringMemberIds, excludedIds, graphData, adjacency, namedSystem, rings) {
    const entries = [];
    // Phase 17-F70 (KD-70): a ring atom where a branch is attached can still carry a hydrogen (a saturated ring carbon
    // with one group). It used to be skipped, so "the remaining N" was too small: cyclohexanol was told five positions
    // carry hydrogens when six do. It is counted now, and the sentence drops "The remaining" when it counts such an atom.
    let attachedWithHydrogen = 0;
    for (const id of ringMemberIds) {
      const vertex = graphData.graph.vertices.find(v => v.id === id);
      if (!vertex) continue;
      const count = _implicitHydrogens(_elem(vertex), id, adjacency);
      if (count === 0) continue;
      if (excludedIds.has(id)) attachedWithHydrogen++;
      entries.push({ element: _elem(vertex), count, atomId: id });
    }
    if (entries.length === 0) return [];
    const countsAttached = attachedWithHydrogen > 0;
    // The subject of the sentence. A sentence that opens with the number spells it up to twenty.
    const positionSubject = (n) => {
      // Phase 17-F158 (KD-158): a count from nine to twenty is spelled here too ("The remaining ten ring positions").
      if (!countsAttached) return n === 1 ? "The remaining ring position" : "The remaining " + (JOINED_RING_NUMBER_WORDS[n] || helpers.numberWord(n)) + " ring positions";
      const word = JOINED_RING_NUMBER_WORDS[n] || helpers.numberWord(n);
      return word.charAt(0).toUpperCase() + word.slice(1) + " ring " + (n === 1 ? "position" : "positions");
    };

    const totalAtoms = entries.length;
    const allCarbon = entries.every(e => e.element === "C");
    const uniformCount1 = entries.every(e => e.count === 1);

    // Phase 11-2c: attempt per-atom locant resolution. Gated by uniformCount1
    // so multi-H ring atoms (barbituric acid C5 → CH₂) fall back to the
    // bucket branch and keep their (CH₂) notation per Phase 10-2.
    let locantList = null;
    if (uniformCount1 && namedSystem && rings && window.MathPixChemistryLocants) {
      const ringMemberSet = new Set(ringMemberIds);
      const graphDataLike = { graph: graphData.graph, rings };
      const resolved = entries.map(e => ({
        atomId: e.atomId,
        locant: window.MathPixChemistryLocants.mapAtomToLocant(
          ringMemberSet, e.atomId, namedSystem, graphDataLike),
      }));
      // All-or-nothing: if any atom fails to resolve, fall back to bucket
      // prose so partial-resolution prose ("N1, ?, and C8") is impossible.
      if (resolved.every(r => r.locant)) {
        resolved.sort((a, b) => _locantOrder(a.locant.locant) - _locantOrder(b.locant.locant));
        locantList = resolved.map(r => r.locant.locant);
      }
    }

    if (allCarbon && uniformCount1) {
      // Use "bonded to" rather than "carries" so the compact phrasing includes
      // connectivity language. Naphthalene has no branches to contribute
      // "bond"/"connected"/"attached" elsewhere, and an implicit-H tail that
      // crossed the 8C-CT ≥30-word threshold would otherwise fail the
      // connectivity-language assertion. Drops the awkward "one" when a
      // single ring position remains (caffeine), matching how a chemist
      // would naturally describe a single site.
      if (totalAtoms === 1) {
        if (locantList) {
          return [positionSubject(1) + ", " + locantList[0] +
            ", is bonded to an implicit hydrogen atom."];
        }
        return [positionSubject(1) + " is bonded to an implicit hydrogen atom."];
      }
      return [positionSubject(totalAtoms) +
        " are each bonded to an implicit hydrogen atom."];
    }

    // Phase 17-F70: one position "carries" (it used to read "The remaining one ring position carry").
    const carryWord = totalAtoms === 1 ? " carries" : " carry";
    if (locantList) {
      return [positionSubject(totalAtoms) + carryWord +
        " implicit hydrogens: " + helpers.formatList(locantList) + "."];
    }

    const subscripts = { 1: "", 2: "₂", 3: "₃", 4: "₄" };
    const buckets = new Map();
    for (const e of entries) {
      const key = e.element + ":" + e.count;
      buckets.set(key, (buckets.get(key) || 0) + 1);
    }
    // Sort heteroatom buckets before carbon so prose reads "two N–H and one
    // C–H₂", which matches how a chemist would describe the ring — ties
    // broken alphabetically by element then by H count.
    const sortedKeys = [...buckets.keys()].sort((a, b) => {
      const [ea, ha] = a.split(":");
      const [eb, hb] = b.split(":");
      if (ea === "C" && eb !== "C") return 1;
      if (eb === "C" && ea !== "C") return -1;
      if (ea !== eb) return ea < eb ? -1 : 1;
      return Number(ha) - Number(hb);
    });
    const parts = [];
    for (const key of sortedKeys) {
      const [element, countStr] = key.split(":");
      const hCount = Number(countStr);
      const atomCount = buckets.get(key);
      parts.push(helpers.numberWord(atomCount) + " " + element + "–H" + (subscripts[hCount] || ""));
    }
    return [positionSubject(totalAtoms) + carryWord +
      " implicit hydrogens: " + helpers.formatList(parts) + "."];
  }

  /** Describe a single ring's topology (Phase 8C-CT-3a B7: append composition for named heteroatom rings). */
  function _describeRingTopology(classifiedRing, graphData, adjacency) {
    const sizeWord = SIZE_WORDS[classifiedRing.size] || String(classifiedRing.size);
    // Phase 17 (KD-13): a taught-non-aromatic ring (perceived aromatic but
    // carrying two ring carbonyls) that resolves to a systematic dione/lactam
    // name is described by size + that name — no "aromatic" claim and no
    // aromatic-parent noun. Falls through pyrimidine→pyridinone exactly as the
    // STD/SHORT tiers do; the composition tail is unchanged. Otherwise the
    // existing named-aromatic path below runs untouched.
    if (!_isTaughtAromatic(classifiedRing, graphData, adjacency)) {
      const systematic = _identifyPyrimidinePattern(classifiedRing, graphData, adjacency)
        || _identifyPyridinonePattern(classifiedRing, graphData, adjacency);
      if (systematic) {
        let desc = _aSizeWord(sizeWord) + "-membered ring (" + systematic + ")";
        if (classifiedRing.heteroatoms.length > 0) {
          desc += ", containing " + _ringComposition(classifiedRing);
        }
        return desc;
      }
    }
    // Phase 12-5c-3 (D3 = A): named-aromatic phrase from utils helper. Single
    // source in mathpix-chemistry-utils.js's `NAMED_AROMATIC_RINGS` map.
    const namedPhrase = utils.getNamedAromaticPhrase(classifiedRing.type);
    if (namedPhrase) {
      let desc = namedPhrase;
      if (classifiedRing.heteroatoms.length > 0) {
        desc += ", containing " + _ringComposition(classifiedRing);
      }
      return desc;
    }
    if (classifiedRing.aromatic) {
      let desc = _aSizeWord(sizeWord) + "-membered aromatic ring";
      if (classifiedRing.heteroatoms.length > 0) desc += " containing " + _describeHeteroatoms(classifiedRing.heteroatoms);
      return desc;
    }
    let desc = _aSizeWord(sizeWord) + "-membered ring";
    if (classifiedRing.heteroatoms.length > 0) {
      desc += " containing " + _describeHeteroatoms(classifiedRing.heteroatoms);
    } else {
      desc += " with all " + sizeWord + " positions occupied by carbon atoms";
    }
    return desc;
  }

  /** Describe a fused ring system (Phase 8C-CT-3a B4: aggregation + aromaticity + named systems). */
  function _describeFusedRingSystem(rings, graphData, adjacency) {
    const parts = [];
    const systemKind = _fusedSystemKind(rings, graphData); // Phase 17-F125 (KD-125)
    const namedSystem = _identifyFusedSystemName(rings, graphData, adjacency);
    // Phase 17-F168c (KD-168): a system whose ring list is longer than its ring count is said whole, as a bridged cage is.
    const cage = namedSystem ? null : _overListedCage(rings, graphData);
    if (cage) {
      const carbons = cage.atoms.size - cage.hetero.length;
      const carbonWords = _spellJoinedNumbers(_numberWord(carbons) + " carbon atom" + (carbons !== 1 ? "s" : ""));
      const made = cage.hetero.length > 0 ? _formatList([_describeHeteroatoms(cage.hetero), carbonWords]) : carbonWords;
      return "The structure is built on a " + systemKind + " ring system " + cage.words + ". The ring system contains " + made + ".";
    }
    // Phase 17 (KD-13): describe teaching-facing aromaticity, not RDKit's raw
    // perception — a dione six-ring loses the "aromatic" prefix (and its "an"
    // article) while a genuinely-aromatic fused ring keeps both. Grouping derives
    // from the same predicate so the prefix and the signature agree.
    const taughtAromatic = r => _isTaughtAromatic(r, graphData, adjacency);
    const sigOf = r => r.size + "|" + taughtAromatic(r) + "|" + r.heteroatoms.slice().sort().join(",");
    const allIdentical = rings.every(r => sigOf(r) === sigOf(rings[0]));

    let sharingPhrase = " sharing edges";
    if (rings.length === 2) {
      const set0 = new Set(rings[0].memberVertexIds);
      const sharedCount = rings[1].memberVertexIds.filter(id => set0.has(id)).length;
      sharingPhrase = sharedCount === 2 ? " sharing an edge" : " sharing " + helpers.numberWord(sharedCount) + " atoms";
    }

    const countWord = helpers.numberWord(rings.length);
    let opening;
    if (allIdentical) {
      const sample = rings[0];
      const sizeWord = SIZE_WORDS[sample.size] || String(sample.size);
      const aromaticPrefix = taughtAromatic(sample) ? "aromatic " : "";
      opening = systemKind === "fused"
        ? "The structure is built on " + countWord + " fused " + aromaticPrefix + sizeWord + "-membered rings" + sharingPhrase
        : "The structure is built on a " + systemKind + " ring system of " + countWord + " " + aromaticPrefix + sizeWord + "-membered rings";
    } else {
      const ringDescs = rings.map(r => {
        const sizeWord = SIZE_WORDS[r.size] || String(r.size);
        const aromaticPrefix = taughtAromatic(r) ? "aromatic " : "";
        return (taughtAromatic(r) ? "an " + aromaticPrefix + sizeWord : _aSizeWord(sizeWord)) + "-membered ring";
      });
      if (rings.length === 2) {
        opening = "The structure is built on two fused rings" + sharingPhrase + ": " + ringDescs[0] + " and " + ringDescs[1];
      } else {
        opening = systemKind === "fused"
          ? "The structure is built on " + countWord + " fused rings: " + helpers.formatList(ringDescs)
          : "The structure is built on a " + systemKind + " ring system of " + countWord + " rings: " + helpers.formatList(ringDescs);
      }
    }
    if (namedSystem) opening += " (" + namedSystem + ")";
    parts.push(opening + ".");

    // Composition: aggregate by signature
    const bySig = new Map();
    const sigOrder = [];
    for (const r of rings) {
      const s = sigOf(r);
      if (!bySig.has(s)) { bySig.set(s, []); sigOrder.push(s); }
      bySig.get(s).push(r);
    }
    for (const s of sigOrder) {
      const group = bySig.get(s);
      const sample = group[0];
      const sizeWord = SIZE_WORDS[sample.size] || String(sample.size);
      const aromaticPrefix = taughtAromatic(sample) ? "aromatic " : "";
      const compDesc = _ringComposition(sample);
      // Phase 17-F32 (KD-32): two groups of rings can carry one label (acridine: two all-carbon aromatic six-membered rings and one
      // with a nitrogen). "Each aromatic six-membered ring contains six carbon atoms" was then false, so such a group counts its own
      // rings and says nothing of the others.
      const labelOf = r => r.size + "|" + taughtAromatic(r);
      const labelShared = sigOrder.some(o => o !== s && labelOf(bySig.get(o)[0]) === labelOf(sample));
      const ringLabel = aromaticPrefix + sizeWord + "-membered ring";
      let subject;
      if (group.length === rings.length && rings.length > 1) {
        subject = "Each ring contains ";
      } else if (labelShared) {
        // The last group of a label is "The other …"; the ones before it are counted ("One …", "Two … each").
        const sameLabel = sigOrder.filter(o => labelOf(bySig.get(o)[0]) === labelOf(sample));
        const lastOfLabel = sameLabel[sameLabel.length - 1] === s;
        const groupCountWord = helpers.numberWord(group.length);
        const lead = lastOfLabel
          ? (group.length > 1 ? "The other " + groupCountWord : "The other")
          : (group.length > 1 ? groupCountWord.charAt(0).toUpperCase() + groupCountWord.slice(1) : "One");
        subject = lead + " " + ringLabel + (group.length > 1 ? "s each contain " : " contains ");
      } else if (group.length > 1) {
        subject = "Each " + ringLabel + " contains ";
      } else {
        subject = "The " + ringLabel + " contains ";
      }
      parts.push(subject + compDesc + ".");
      const bondSentence = _ringGroupBondSentence(group, graphData, group.length === rings.length ? "rings" : (labelShared ? "such rings" : ringLabel + "s"));
      if (bondSentence) parts.push(bondSentence);
    }
    return parts.join(" ");
  }

  /** Phase 8C-CT-3a B1: describe multiple rings joined by bonds (not fused). */
  function _describeJoinedRingSystem(rings, graphData, adjacency) {
    const parts = [];
    // Phase 17-F125 (KD-125, KD-109): a bridged system is said whole; a spiro system keeps the per-ring sentences under its own opening.
    const sharedWords = _sharedAtomSystemWords(rings, graphData);
    if (sharedWords && sharedWords.sys.kind === "bridged") return { text: _bridgedSystemComp(sharedWords), coversImplicitHydrogens: false };
    // Phase 17-F168 (KD-168): a spiro or bridged system beside one or more separate rings. The system is said first, as it is when it is the
    // whole molecule, then each further ring and how it is joined. It used to read "… joined by two single bonds" of rings that share atoms.
    const beside = sharedWords ? null : _splitSharedSystem(rings, graphData);
    if (beside) return { text: _describeJoinedRingSystem(beside.main, graphData, adjacency).text + _furtherRingSentences(rings, graphData, adjacency, beside).replace(" not fused to this system", " not part of this system"), coversImplicitHydrogens: false };
    const spiroOpening = sharedWords ? "The structure is " + sharedWords.comp + "." : null;
    // Phase 17 (KD-13): teaching-facing aromaticity for the joined-ring prose,
    // matching _describeFusedRingSystem — grouping and prefix share the predicate.
    const taughtAromatic = r => _isTaughtAromatic(r, graphData, adjacency);
    const sigOf = r => r.size + "|" + taughtAromatic(r) + "|" + r.heteroatoms.slice().sort().join(",");
    const allIdentical = rings.every(r => sigOf(r) === sigOf(rings[0]));
    const countWord = helpers.numberWord(rings.length);

    // Find connecting bonds between distinct rings
    const connectingBonds = [];
    for (let i = 0; i < rings.length; i++) {
      const setI = new Set(rings[i].memberVertexIds);
      for (let j = i + 1; j < rings.length; j++) {
        const setJ = new Set(rings[j].memberVertexIds);
        for (const aI of rings[i].memberVertexIds) {
          for (const n of (adjacency.get(aI) || [])) {
            if (setJ.has(n.vertex.id) && !setI.has(n.vertex.id)) {
              connectingBonds.push({ bondType: n.edge.bondType });
            }
          }
        }
      }
    }
    const bondCount = connectingBonds.length;
    const bondTypes = [...new Set(connectingBonds.map(b => b.bondType))];
    let bondPhrase = "bonds";
    if (bondCount === 1) {
      bondPhrase = "a " + (BOND_NAMES[connectingBonds[0].bondType] || "single") + " bond";
    } else if (bondCount > 1 && bondTypes.length === 1) {
      bondPhrase = helpers.numberWord(bondCount) + " " + (BOND_NAMES[bondTypes[0]] || "single") + " bonds";
    }

    // Phase 15-1a (KD-2): track whether this function emitted the special-
    // case sentence that already accounts for per-ring implicit H atoms +
    // inter-ring connectivity. The caller in _buildComprehensiveSections
    // uses this flag to skip _buildImplicitHydrogenTail and avoid the
    // duplicate "The remaining N ring positions..." sentence. False unless
    // the simple-identical-rings branch fires below.
    let coversImplicitHydrogens = false;
    if (allIdentical) {
      const sample = rings[0];
      const sizeWord = SIZE_WORDS[sample.size] || String(sample.size);
      const aromaticPrefix = taughtAromatic(sample) ? "aromatic " : "";
      let ringDesc = countWord + " " + aromaticPrefix + sizeWord + "-membered rings";
      // Benzene special case
      if (sample.size === 6 && taughtAromatic(sample) && sample.heteroatoms.length === 0) {
        ringDesc += " (benzenes)";
      }
      parts.push(spiroOpening || ("The structure consists of " + ringDesc + " joined by " + bondPhrase + "."));
      // Position/implicit hydrogen detail for simple identical rings
      // Phase 17-F155: only when neither ring carries anything else. It used to be said of every such pair, so
      // 4-chlorobiphenyl was told that all five carbons of its chlorinated ring hold a hydrogen.
      const ringAtoms = new Set(rings.flatMap(r => r.memberVertexIds));
      const nothingElseAttached = (graphData.graph.edges || []).every(e => ringAtoms.has(e.sourceId) === ringAtoms.has(e.targetId));
      if (rings.length === 2 && sample.heteroatoms.length === 0 && bondCount === 1 && nothingElseAttached) {
        const implicitCount = sample.size - 1;
        parts.push("Each ring has " + helpers.numberWord(implicitCount) + " carbon atoms carrying implicit hydrogens; the remaining position of each ring connects to the other ring.");
        coversImplicitHydrogens = true;
      } else {
        parts.push("Each ring contains " + _ringComposition(sample) + ".");
      }
      const bondSentence = _ringGroupBondSentence(rings, graphData, "rings");
      if (bondSentence) parts.push(bondSentence);
    } else {
      const ringDescs = rings.map(r => {
        const sizeWord = SIZE_WORDS[r.size] || String(r.size);
        const aromaticPrefix = taughtAromatic(r) ? "aromatic " : "";
        return (taughtAromatic(r) ? "an " + aromaticPrefix + sizeWord : _aSizeWord(sizeWord)) + "-membered ring";
      });
      parts.push(spiroOpening || ("The structure consists of " + helpers.formatList(ringDescs) + " joined by " + bondPhrase + "."));
      for (const r of rings) {
        const sizeWord = SIZE_WORDS[r.size] || String(r.size);
        const aromaticPrefix = taughtAromatic(r) ? "aromatic " : "";
        parts.push("The " + aromaticPrefix + sizeWord + "-membered ring contains " + _ringComposition(r) + ".");
        const bondSentence = _ringBondSentence(r, graphData);
        if (bondSentence) parts.push(bondSentence);
      }
    }
    return { text: parts.join(" "), coversImplicitHydrogens };
  }

  /**
   * Phase 15-1a (KD-1): short-form scaffold sentence for joined non-fused
   * ring systems. Companion to _describeJoinedRingSystem (COMP-tier formality);
   * emits terser STD/SHORT-tier prose:
   *
   *   biphenyl → "Two benzene rings joined by a single bond"
   *
   * Used by both _assembleDescription (STD) and _assembleShortDescription
   * (SHORT) so the two tiers agree on scaffold phrasing (description-engine
   * tier consistency invariant). No terminating period; caller adds.
   *
   * Returns null when rings are non-identical so callers can fall through to
   * a generic shape. Phase 15-1a fixture coverage is biphenyl (identical
   * rings) only; non-identical joined-ring molecules carry-forward to Phase
   * 15+ — when a fixture is added that exercises that path, surface a STD/
   * SHORT silent-no-op finding and design a fallback template.
   *
   * @param {Object[]} rings - classified rings (length > 1)
   * @param {Object} graphData - SmilesDrawer graph
   * @param {Map} adjacency - precomputed adjacency map
   * @returns {string|null}
   * @private
   */
  function _describeJoinedRingScaffoldShort(rings, graphData, adjacency) {
    // Identical-rings check — mirrors _describeJoinedRingSystem's sigOf gate.
    const sigOf = r => r.size + "|" + r.aromatic + "|" + r.heteroatoms.slice().sort().join(",");
    if (!rings.every(r => sigOf(r) === sigOf(rings[0]))) return null;
    const sample = rings[0];
    // Compute connecting bonds — mirrors _describeJoinedRingSystem's bond-
    // phrase logic exactly so COMP "joined by a single bond" and STD/SHORT
    // "joined by a single bond" agree byte-for-byte for identical molecules.
    const connectingBonds = [];
    for (let i = 0; i < rings.length; i++) {
      const setI = new Set(rings[i].memberVertexIds);
      for (let j = i + 1; j < rings.length; j++) {
        const setJ = new Set(rings[j].memberVertexIds);
        for (const aI of rings[i].memberVertexIds) {
          for (const n of (adjacency.get(aI) || [])) {
            if (setJ.has(n.vertex.id) && !setI.has(n.vertex.id)) {
              connectingBonds.push({ bondType: n.edge.bondType });
            }
          }
        }
      }
    }
    const bondCount = connectingBonds.length;
    const bondTypes = [...new Set(connectingBonds.map(b => b.bondType))];
    let bondPhrase = "bonds";
    if (bondCount === 1) {
      bondPhrase = "a " + (BOND_NAMES[connectingBonds[0].bondType] || "single") + " bond";
    } else if (bondCount > 1 && bondTypes.length === 1) {
      bondPhrase = helpers.numberWord(bondCount) + " " + (BOND_NAMES[bondTypes[0]] || "single") + " bonds";
    }
    const countWord = helpers.numberWord(rings.length);
    const capitalised = countWord.charAt(0).toUpperCase() + countWord.slice(1);
    return capitalised + " " + sample.type + " rings" + _ringBondWordsList(rings, graphData) + " joined by " + bondPhrase;
  }

  // Phase 17-F155: the joined-rings sentence spells its numbers. _numberWord stops at eight.
  // Phase 17-F42b (KD-42): a link between two rings that is a whole sulfone or disulfide is said by its group word.
  // Phase 17-F42c (KD-42): a sulfoxide link, and a sulfonamide's sulfur as the one link atom (its nitrogen is then a ring
  // atom, said by the ring), are said as groups too. The sulfonamide's own shorthand names its nitrogen, so the link takes "–SO₂–".
  const JOINED_RING_LINK_GROUP_WORDS = Object.freeze({ sulfone: "a sulfone group", disulfide: "a disulfide group", sulfoxide: "a sulfoxide group", sulfonamide: "a sulfonyl group" });
  const JOINED_RING_LINK_GROUP_SHORTHAND = Object.freeze({ sulfonamide: "–SO₂–" });
  // A sulfonamide whose nitrogen is a link atom as well (Ar–SO₂–NH–Ar) keeps "a chain of two atoms, with a sulfonamide".
  const JOINED_RING_LINK_ONE_ATOM_ONLY = Object.freeze({ sulfonamide: true });

  const JOINED_RING_NUMBER_WORDS = Object.freeze({
    9: "nine", 10: "ten", 11: "eleven", 12: "twelve", 13: "thirteen", 14: "fourteen",
    15: "fifteen", 16: "sixteen", 17: "seventeen", 18: "eighteen", 19: "nineteen", 20: "twenty",
  });

  // ===== Phase 17-F125 (KD-125, KD-109): rings that share atoms without being fused =====
  // Two rings that share one atom are a spiro pair; two that share three or more atoms, or two atoms with no bond between them, are
  // bridged. Neither is "fused" (a shared bond) and neither is "joined by bonds". The owner ruled the words on 29 December 2026:
  // "A bridged ring system of two five-membered rings that share three atoms.", "A bridged ring system (a cage) of ten ring atoms."
  // and "A six-membered ring and a five-membered ring that share one atom (a spiro ring system)."
  // _sharedAtomSystem reads one whole ring set. It answers only when every ring is in ONE system, no pair is fused, and the pairs
  // are all spiro or all bridged; otherwise null, and the caller says what it said before.
  function _sharedAtomSystem(rings, graphData) {
    if (!rings || rings.length < 2 || !graphData || !graphData.graph) return null;
    if (rings.some(r => r.aromatic || r.size > 8)) return null;
    const edges = graphData.graph.edges || [];
    const vertices = graphData.graph.vertices || [];
    const bonded = (a, b) => edges.some(e => (e.sourceId === a && e.targetId === b) || (e.sourceId === b && e.targetId === a));
    const sets = rings.map(r => new Set(r.memberVertexIds));
    const parent = rings.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) i = parent[i]; return i; };
    let spiroPairs = 0;
    let bridgedPairs = 0;
    for (let i = 0; i < rings.length; i++) {
      for (let j = i + 1; j < rings.length; j++) {
        const shared = rings[j].memberVertexIds.filter(id => sets[i].has(id));
        if (shared.length === 0) continue;
        if (shared.length === 2 && bonded(shared[0], shared[1])) return null;
        if (shared.length === 1) spiroPairs++; else bridgedPairs++;
        parent[find(j)] = find(i);
      }
    }
    if (rings.some((_, i) => find(i) !== find(0))) return null;
    if (spiroPairs > 0 && bridgedPairs > 0) return null;
    const atoms = new Set();
    for (const r of rings) for (const id of r.memberVertexIds) atoms.add(id);
    const inner = edges.filter(e => atoms.has(e.sourceId) && atoms.has(e.targetId));
    const elementOf = (id) => { const v = vertices.find(x => x.id === id); return v && v.value && v.value.element ? v.value.element : "C"; };
    return {
      kind: spiroPairs > 0 ? "spiro" : "bridged",
      atoms,
      hetero: [...atoms].map(elementOf).filter(el => el !== "C"),
      // The number of rings a chemist counts: bonds less atoms plus one. The ring list can hold more (bicyclo[2.2.2]octane is listed as three).
      ringCount: inner.length - atoms.size + 1,
      double: inner.filter(e => e.bondType === "=").length,
      triple: inner.filter(e => e.bondType === "#").length,
    };
  }
  const _spellJoinedNumbers = (s) => s.replace(/(^|[ (])([0-9]+)(?= )/g, (whole, before, digits) => before + (JOINED_RING_NUMBER_WORDS[digits] || digits));
  // The words for such a system, or null. `text` opens a SHORT or STANDARD sentence (lower case first letter), `comp` follows
  // "The structure is ", and `further` follows "joined ... to" when the system sits beside a fused one.
  function _sharedAtomSystemWords(rings, graphData) {
    const sys = _sharedAtomSystem(rings, graphData);
    if (!sys) return _mixedSharedSystemWords(rings, graphData); // Phase 17-F168b (KD-168): a bridged system with one spiro ring on it
    const sizeName = (r) => _aSizeWord(_numberWord(r.size)) + "-membered ring";
    if (sys.kind === "spiro") {
      const ordered = rings.slice().sort((a, b) => b.size - a.size);
      const descs = _fusedRingDescs(ordered, graphData);
      const plain = descs.every(d => / ring$/.test(d));
      const list = _countedRingList(descs);
      const two = rings.length === 2;
      const text = plain
        ? list + (two ? " that share one atom" : ", in which neighbouring rings share one atom") + " (a spiro ring system)"
        : (two ? "two rings that share one atom" : _numberWord(rings.length) + " rings, in which neighbouring rings share one atom") + " (a spiro ring system): " + list;
      const comp = "a spiro ring system: " + list + (two ? ", which share one atom" : ", in which neighbouring rings share one atom");
      return { sys, clause: !plain, text: _spellJoinedNumbers(text), comp: _spellJoinedNumbers(comp), further: _spellJoinedNumbers("a spiro ring system of " + list) };
    }
    const bondWords = sys.double + sys.triple > 0 ? _ringBondWords({ double: sys.double, triple: sys.triple }) + " in the ring system" : "";
    const tail = (sys.hetero.length > 0 ? ", containing " + _describeHeteroatoms(sys.hetero) : "") +
      (bondWords ? (sys.hetero.length > 0 ? ", and with " : ", with ") + bondWords : "");
    let head;
    if (sys.ringCount === 2) {
      const pair = rings.slice().sort((a, b) => a.size - b.size).slice(0, 2).sort((a, b) => b.size - a.size);
      const first = new Set(pair[0].memberVertexIds);
      const shared = pair[1].memberVertexIds.filter(id => first.has(id)).length;
      const names = pair[0].size === pair[1].size ? "two " + _numberWord(pair[0].size) + "-membered rings" : sizeName(pair[0]) + " and " + sizeName(pair[1]);
      head = "a bridged ring system of " + names + " that share " + _numberWord(shared) + " atoms";
    } else {
      head = "a bridged ring system (a cage) of " + sys.atoms.size + " ring atoms";
    }
    const words = _spellJoinedNumbers(head + tail);
    return { sys, clause: tail !== "", text: words, comp: words, further: words };
  }
  // SHORT and STANDARD: the whole sentence for a molecule whose rings are one spiro or one bridged system, with its groups. Null otherwise.
  function _sharedAtomRingsSentence(rings, graphData, groups, tier) {
    const words = _sharedAtomSystemWords(rings, graphData);
    if (!words) return null;
    // A ring double or triple bond is said by the system's own words, so the alkene or alkyne group is not said again.
    const ringBondSaid = (g) => (g.shortName === "alkene" || g.shortName === "alkyne") && (g.atoms || []).length >= 2 &&
      (words.sys.kind === "spiro" ? _ringBondCovers(g, rings, graphData) : g.atoms.every(id => words.sys.atoms.has(id)));
    const sayable = (groups || []).filter(g => !ringBondSaid(g));
    let sentence = words.text.charAt(0).toUpperCase() + words.text.slice(1);
    if (sayable.length > 0) {
      if (tier === "std") {
        sentence += ". It carries " + _formatList(_collapseGroupList(_orderGroupsBySeniority(sayable)));
      } else {
        const names = _collapseGroupListShort(_orderGroupsBySeniority(sayable));
        // After a clause of the system's own ("containing one nitrogen atom"), "with" would be heard on that clause.
        if (names.length <= 3) sentence += (words.clause ? ", and carrying " : ", with ") + (names.length === 2 ? names[0] + " and " + names[1] : _formatList(names));
      }
    }
    return _spellJoinedNumbers(sentence);
  }
  // COMPREHENSIVE, a bridged system: its opening and what it is made of, said of the whole system (a bridge atom is in two rings).
  function _bridgedSystemComp(words) {
    const sys = words.sys;
    const carbons = sys.atoms.size - sys.hetero.length;
    const made = sys.hetero.length > 0
      ? _formatList([_describeHeteroatoms(sys.hetero), _spellJoinedNumbers(_numberWord(carbons) + " carbon atom" + (carbons !== 1 ? "s" : ""))])
      : _spellJoinedNumbers(_numberWord(carbons) + " carbon atoms");
    return "The structure is " + words.comp + ". The ring system contains " + made + ".";
  }
  // The word for the fused system of a fused-rings molecule: "fused", or "fused and bridged", "fused and spiro", "fused, bridged and spiro"
  // when some of its rings share atoms in those ways. It used to be "fused" for all of them.
  function _fusedSystemKind(rings, graphData) {
    const edges = (graphData && graphData.graph && graphData.graph.edges) || [];
    const bonded = (a, b) => edges.some(e => (e.sourceId === a && e.targetId === b) || (e.sourceId === b && e.targetId === a));
    let spiro = false;
    let bridged = false;
    for (let i = 0; i < (rings || []).length; i++) {
      const set = new Set(rings[i].memberVertexIds);
      for (let j = i + 1; j < rings.length; j++) {
        const shared = rings[j].memberVertexIds.filter(id => set.has(id));
        if (shared.length === 1) spiro = true;
        else if (shared.length > 2 || (shared.length === 2 && !bonded(shared[0], shared[1]))) bridged = true;
      }
    }
    return bridged && spiro ? "fused, bridged and spiro" : bridged ? "fused and bridged" : spiro ? "fused and spiro" : "fused";
  }
  // Phase 17-F168c (KD-168): a fused system whose ring list holds more rings than a chemist counts (bonds less atoms plus one: twistane
  // is listed as five six-membered rings and has three, cubane as six four-membered rings and has five) is not said ring by ring. It is
  // said whole, in the cage words F125 gave adamantane: "(a cage) of ten ring atoms". Null when the list is not too long, when a ring
  // is aromatic, or when the system holds a double or triple bond (those keep the ring list, as before).
  function _overListedCage(rings, graphData) {
    const FEWEST_RINGS = 3;
    if (!rings || rings.length < FEWEST_RINGS || !graphData || !graphData.graph) return null;
    if (rings.some(r => r.aromatic)) return null;
    const edges = graphData.graph.edges || [];
    const vertices = graphData.graph.vertices || [];
    const atoms = new Set();
    for (const r of rings) for (const id of r.memberVertexIds) atoms.add(id);
    const inner = edges.filter(e => atoms.has(e.sourceId) && atoms.has(e.targetId));
    if (rings.length <= inner.length - atoms.size + 1) return null;
    if (inner.some(e => e.bondType === "=" || e.bondType === "#")) return null;
    const elementOf = (id) => { const v = vertices.find(x => x.id === id); return v && v.value && v.value.element ? v.value.element : "C"; };
    const hetero = [...atoms].map(elementOf).filter(el => el !== "C");
    const words = _spellJoinedNumbers("(a cage) of " + _numberWord(atoms.size) + " ring atoms" + (hetero.length > 0 ? ", containing " + _describeHeteroatoms(hetero) : ""));
    return { atoms, hetero, clause: hetero.length > 0, words };
  }
  // Phase 17-F168b (KD-168): a mixed system, which is ONE bridged system (F125's, with its words) and ONE further ring that shares exactly one
  // carbon atom with it. The bridged system is said first, then the ring: "…, joined at one shared atom to a five-membered ring (a spiro
  // junction)". It used to read "Three five-membered rings joined by five single bonds". Phase 17-F168d: or TWO such rings, "…, joined at
  // one shared atom each to two five-membered rings (two spiro junctions)". Null for anything else (three spiro rings, two
  // bridged systems, a shared atom that is not carbon), and the caller says what it said before. The answer has the bridged shape, so the
  // callers treat it as a bridged system whose atoms are the whole system's.
  function _mixedSharedSystemWords(rings, graphData) {
    const MAX_RING_SIZE = 8;
    if (!rings || rings.length < 3 || !graphData || !graphData.graph) return null;
    if (rings.some(r => r.aromatic || r.size > MAX_RING_SIZE)) return null;
    // Blocks: rings that share two or more atoms belong together; a ring that shares one atom at most stands alone.
    const parent = rings.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) i = parent[i]; return i; };
    for (let i = 0; i < rings.length; i++) {
      const s = new Set(rings[i].memberVertexIds);
      for (let j = i + 1; j < rings.length; j++) if (rings[j].memberVertexIds.filter(id => s.has(id)).length >= 2) parent[find(j)] = find(i);
    }
    const blocks = new Map();
    rings.forEach((r, i) => { const k = find(i); if (!blocks.has(k)) blocks.set(k, []); blocks.get(k).push(r); });
    const list = [...blocks.values()];
    const systems = list.filter(b => b.length > 1);
    const singles = list.filter(b => b.length === 1);
    const MAX_SPIRO_RINGS = 2; // Phase 17-F168d (KD-168): one or two spiro rings on the bridged system
    if (systems.length !== 1 || singles.length < 1 || singles.length > MAX_SPIRO_RINGS) return null;
    const base = _sharedAtomSystemWords(systems[0], graphData);
    if (!base || base.sys.kind !== "bridged") return null;
    const spiroRings = singles.map(b => b[0]).sort((a, b) => b.size - a.size);
    const vertices = graphData.graph.vertices || [];
    const elementOf = (id) => { const v = vertices.find(x => x.id === id); return v && v.value && v.value.element ? v.value.element : "C"; };
    // Each spiro ring shares exactly one carbon atom with the bridged system, and the spiro rings share no atom with each other.
    const spiroAtoms = new Set();
    for (const ring of spiroRings) {
      const sharedIds = ring.memberVertexIds.filter(id => base.sys.atoms.has(id));
      if (sharedIds.length !== 1 || elementOf(sharedIds[0]) !== "C") return null;
      if (ring.memberVertexIds.some(id => spiroAtoms.has(id))) return null;
      for (const id of ring.memberVertexIds) spiroAtoms.add(id);
    }
    const atoms = new Set(base.sys.atoms);
    for (const id of spiroAtoms) atoms.add(id);
    const inner = (graphData.graph.edges || []).filter(e => atoms.has(e.sourceId) && atoms.has(e.targetId));
    const spiroDescs = spiroRings.map(r => _fusedRingDescs([r], graphData)[0]);
    const link = spiroRings.length === 1
      ? ", joined at one shared atom to " + spiroDescs[0] + " (a spiro junction)"
      : ", joined at one shared atom each to " + _countedRingList(spiroDescs) + " (two spiro junctions)";
    const sys = {
      kind: "bridged",
      atoms,
      hetero: [...atoms].map(elementOf).filter(el => el !== "C"),
      ringCount: inner.length - atoms.size + 1,
      double: inner.filter(e => e.bondType === "=").length,
      triple: inner.filter(e => e.bondType === "#").length,
    };
    return { sys, clause: true, text: _spellJoinedNumbers(base.text + link), comp: _spellJoinedNumbers(base.comp + link), further: _spellJoinedNumbers(base.further + link) };
  }
  // Phase 17-F168 (KD-168): the rings of a molecule in which ONE spiro or bridged system (F125's, with its words) sits beside one or more
  // separate single rings. Null for anything else: two such systems, a further system of joined rings, a mixed spiro and bridged system.
  function _splitSharedSystem(rings, graphData) {
    if (!rings || rings.length < 3) return null;
    const parent = rings.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) i = parent[i]; return i; };
    for (let i = 0; i < rings.length; i++) {
      const s = new Set(rings[i].memberVertexIds);
      for (let j = i + 1; j < rings.length; j++) if (rings[j].memberVertexIds.some(id => s.has(id))) parent[find(j)] = find(i);
    }
    const comps = new Map();
    rings.forEach((r, i) => { const k = find(i); if (!comps.has(k)) comps.set(k, []); comps.get(k).push(r); });
    const list = [...comps.values()];
    const systems = list.filter(c => c.length > 1);
    if (systems.length !== 1 || list.length < 2) return null;
    const words = _sharedAtomSystemWords(systems[0], graphData);
    if (!words) return null;
    return { main: systems[0], extra: list.filter(c => c !== systems[0]), words };
  }
  // SHORT and STANDARD for such a molecule: the system, the further ring or rings (with the link when there is one ring and one link), the groups.
  function _sharedSystemBesideRingsSentence(rings, graphData, adjacency, groups, tier) {
    const MAX_RING_SIZE = 8;
    const split = _splitSharedSystem(rings, graphData);
    if (!split || rings.some(r => r.size > MAX_RING_SIZE)) return null;
    const words = split.words;
    const furtherRings = split.extra.map(c => c[0]);
    // A ring double or triple bond is said by the system's or the further ring's own words, so that alkene or alkyne group is not said again.
    const inSystem = (g) => words.sys.kind === "spiro" ? _ringBondCovers(g, split.main, graphData) : g.atoms.every(id => words.sys.atoms.has(id));
    const ringBondSaid = (g) => (g.shortName === "alkene" || g.shortName === "alkyne") && (g.atoms || []).length >= 2 && (inSystem(g) || _ringBondCovers(g, furtherRings, graphData));
    const sayable = (groups || []).filter(g => !ringBondSaid(g));
    // The fused path's clause says "not fused to it" of a ring with no single link; nothing here is fused, so it is "not part of it".
    const further = _furtherRingClause(rings, graphData, adjacency, true, split).replace(/ not fused to it$/, " not part of it");
    const linked = !/ not part of it$/.test(further);
    let sentence = words.text.charAt(0).toUpperCase() + words.text.slice(1) + further;
    if (sayable.length > 0) {
      if (tier === "std") {
        sentence += ". It carries " + _formatList(_collapseGroupList(_orderGroupsBySeniority(sayable)));
      } else {
        const names = _collapseGroupListShort(_orderGroupsBySeniority(sayable));
        if (names.length <= 3) sentence += (linked ? ", and carrying " : ", with ") + (names.length === 2 ? names[0] + " and " + names[1] : _formatList(names));
      }
    }
    return _spellJoinedNumbers(sentence);
  }
  // ===== end of Phase 17-F125 =====

  /**
   * 30 Nov 2026 (Phase 17-J2, KD-46, KD-63, KD-80, KD-81 in the short tiers): the SHORT and
   * STANDARD sentence for two or more non-fused rings joined by a bond or through atoms.
   * Each ring is named by its own type (identical rings are counted: "Two benzene rings";
   * different ones are listed in an order fixed by the ring's own name, never by SMILES order),
   * the link is named, and the groups follow. No position is stated.
   *
   * Reads the engine's data and detects nothing new. Falls back to exactly the pre-J2 text
   * (_describeJoinedRingScaffoldShort, which may be null) when the molecule is outside what
   * this sentence can say truthfully: a ring of more than eight atoms, two rings sharing an
   * atom, a ring the classifier mislabels (pyrimidine whose two nitrogens are not in the 1,3
   * relation; cyclohexane with a ring double bond: KD-82, KD-48), or any digit in the result.
   *
   * @param {Object[]} rings - classified rings (length > 1)
   * @param {Object} graphData - SmilesDrawer graph
   * @param {Map} adjacency - precomputed adjacency map
   * @param {Object[]} groups - the engine's functional groups
   * @param {string} tier - "short" or "std"
   * @param {Object[]} [sayableOut] - filled with the groups the sentence says (left empty when it falls back)
   * @returns {string|null} the sentence without its final full stop
   * @private
   */
  function _describeJoinedRingsJ2(rings, graphData, adjacency, groups, tier, sayableOut) {
    const fallback = () => _describeJoinedRingScaffoldShort(rings, graphData, adjacency);
    const MAX_RING_SIZE = 8;
    const elementOf = id => {
      const v = (graphData.graph.vertices || []).find(x => x.id === id);
      return v && v.value ? v.value.element : "C";
    };
    const nbOf = id => adjacency.get(id) || [];

    // Fall-backs on the rings themselves.
    const ringOf = new Map();
    for (let i = 0; i < rings.length; i++) {
      if (rings[i].size > MAX_RING_SIZE) return fallback();
      for (const id of rings[i].memberVertexIds) {
        // Phase 17-F125 (KD-125, KD-109): rings that share an atom are a spiro or a bridged system, said in its own words.
        if (ringOf.has(id)) return _sharedAtomRingsSentence(rings, graphData, groups, tier) || _sharedSystemBesideRingsSentence(rings, graphData, adjacency, groups, tier) || fallback();
        ringOf.set(id, i);
      }
    }
    for (const r of rings) {
      const members = new Set(r.memberVertexIds);
      if (r.type === "pyrimidine") {
        const ns = r.memberVertexIds.filter(id => elementOf(id) === "N");
        if (ns.length !== 2) return fallback();
        const [n1, n2] = ns;
        const oneAway = nbOf(n1).some(a => members.has(a.vertex.id) && nbOf(a.vertex.id).some(b => b.vertex.id === n2));
        if (!oneAway) return fallback();
      }
      if (r.type === "cyclohexane") {
        const hasDouble = r.memberVertexIds.some(id =>
          nbOf(id).some(a => members.has(a.vertex.id) && a.edge.bondType === "="));
        if (hasDouble) return fallback();
      }
    }

    // Links: direct ring-to-ring bonds, and paths through non-ring atoms.
    const direct = [];
    const via = [];
    for (let i = 0; i < rings.length; i++) {
      for (const a of rings[i].memberVertexIds) {
        for (const n of nbOf(a)) {
          const nid = n.vertex.id;
          if (ringOf.get(nid) === i) continue;
          if (ringOf.has(nid)) { if (ringOf.get(nid) > i) direct.push({ bondType: n.edge.bondType }); continue; }
          const walk = (cur, path, seen) => {
            for (const m of nbOf(cur)) {
              const mid = m.vertex.id;
              if (seen.has(mid)) continue;
              if (ringOf.has(mid)) { if (ringOf.get(mid) > i) via.push({ path: path.slice() }); continue; }
              seen.add(mid); path.push(mid); walk(mid, path, seen); path.pop(); seen.delete(mid);
            }
          };
          walk(nid, [nid], new Set([a, nid]));
        }
      }
    }
    const bondTypes = [...new Set(direct.map(b => b.bondType))];
    let joinWord = "by";
    let linkPhrase = "bonds";
    if (direct.length === 1) linkPhrase = "a " + (BOND_NAMES[direct[0].bondType] || "single") + " bond";
    else if (direct.length > 1 && bondTypes.length === 1) linkPhrase = _numberWord(direct.length) + " " + (BOND_NAMES[bondTypes[0]] || "single") + " bonds";

    // 30 Nov 2026 (Phase 17-J2-2, KD-81 family): every atom lying on a ring-to-ring path, for any number of rings.
    const bridgeAtoms = new Set();
    for (const v of via) for (const id of v.path) bridgeAtoms.add(id);

    let linkAtoms = null;
    if (rings.length === 2 && direct.length === 0 && via.length === 1) {
      const path = via[0].path;
      linkAtoms = new Set(path);
      joinWord = "through";
      if (path.length === 1) {
        const el = elementOf(path[0]);
        const nb = nbOf(path[0]);
        if (el === "C") {
          const dblO = nb.some(m => m.edge.bondType === "=" && elementOf(m.vertex.id) === "O");
          if (dblO) linkPhrase = "a carbonyl group";
          else if (nb.length === 2 && nb.every(m => m.edge.bondType === "-")) linkPhrase = "a CH₂ group";
          else linkPhrase = "a carbon atom";
        } else {
          const nm = _elementName(el);
          linkPhrase = _aOrAnElement(nm) + " " + nm + " atom";
        }
      } else {
        const els = [...new Set(path.map(elementOf))];
        linkPhrase = els.length === 1
          ? "a chain of " + _numberWord(path.length) + " " + _elementName(els[0]) + " atoms"
          : "a chain of " + _numberWord(path.length) + " atoms";
      }
    }

    // Phase 17-F171 (KD-171): three or more rings that each hold a bond to the same one atom, and no ring-to-ring bond. The
    // rings are joined to that atom, not to each other, so "joined by bonds" was false and left the atom unsaid.
    if (rings.length >= 3 && direct.length === 0 && via.length > 0 && via.every(v => v.path.length === 1 && v.path[0] === via[0].path[0])) {
      const centre = via[0].path[0];
      const ringsOnCentre = new Set(nbOf(centre).filter(m => ringOf.has(m.vertex.id)).map(m => ringOf.get(m.vertex.id)));
      if (ringsOnCentre.size === rings.length) {
        linkAtoms = new Set([centre]);
        joinWord = "to";
        linkPhrase = "one " + _elementName(elementOf(centre)) + " atom";
      }
    }

    // Phase 17-F173 (KD-173): three or more rings, each bonded to its own one atom (an oxygen, a sulfur, an NH, a CH₂: the
    // same for every ring), and all of those bonded to the same one atom (triphenyl phosphate, triphenyl borate,
    // tribenzylamine). "Joined by bonds" was false and left both the arm atoms and the centre atom unsaid.
    // A group found on an arm (a thioether, an amine) is still said after the sentence, so COMPREHENSIVE's group list does not move.
    if (!linkAtoms && rings.length >= 3 && direct.length === 0 && via.length > 0 && via.every(v => v.path.length === 3 && v.path[1] === via[0].path[1])) {
      const centre = via[0].path[1];
      const isArm = id => !ringOf.has(id) && nbOf(id).length === 2 && nbOf(id).every(m => m.edge.bondType === "-") && nbOf(id).some(m => ringOf.has(m.vertex.id));
      const arms = nbOf(centre).map(m => m.vertex.id).filter(isArm);
      const ringsOnArms = new Set(arms.map(id => ringOf.get(nbOf(id).find(m => ringOf.has(m.vertex.id)).vertex.id)));
      const armElements = [...new Set(arms.map(elementOf))];
      if (arms.length === rings.length && ringsOnArms.size === rings.length && armElements.length === 1) {
        const armName = _elementName(armElements[0]);
        linkAtoms = new Set([centre]);
        joinWord = "through";
        linkPhrase = (armElements[0] === "C" ? "a CH₂ group" : _aOrAnElement(armName) + " " + armName + " atom") + " each to one " + _elementName(elementOf(centre)) + " atom";
      }
    }

    // Phase 17-F175 (KD-175): three or more rings with no ring-to-ring bond, where each link between two rings is one atom of its
    // own (rings in a line or around a ring: 1,4-diphenoxybenzene). "Joined by bonds" was false; the link atoms are said and counted.
    // A group found on a link atom (an ether, a ketone) is still said after the sentence, so COMPREHENSIVE's group list does not move.
    if (!linkAtoms && rings.length >= 3 && direct.length === 0 && via.length === rings.length - 1 && via.every(v => v.path.length === 1) && new Set(via.map(v => v.path[0])).size === via.length) {
      const linkWords = id => {
        const el = elementOf(id);
        const nb = nbOf(id);
        if (el !== "C") return [_elementName(el) + " atom", _elementName(el) + " atoms"];
        if (nb.some(m => m.edge.bondType === "=" && elementOf(m.vertex.id) === "O")) return ["carbonyl group", "carbonyl groups"];
        if (nb.length === 2 && nb.every(m => m.edge.bondType === "-")) return ["CH₂ group", "CH₂ groups"];
        return ["carbon atom", "carbon atoms"];
      };
      const linkTally = new Map();
      for (const v of via) {
        const [one, many] = linkWords(v.path[0]);
        if (!linkTally.has(one)) linkTally.set(one, { one, many, count: 0 });
        linkTally.get(one).count++;
      }
      const linkParts = [...linkTally.values()].sort((a, b) => (a.one < b.one ? -1 : a.one > b.one ? 1 : 0))
        .map(t => (t.count === 1 ? _aOrAnElement(t.one) + " " + t.one : _numberWord(t.count) + " " + t.many));
      joinWord = "through";
      linkPhrase = linkParts.length === 2 ? linkParts[0] + " and " + linkParts[1] : _formatList(linkParts);
    }

    // Phase 17-F42b (KD-42): every link atom inside one sulfone or disulfide group: the link is that group, said once, with
    // its shorthand in STANDARD. "A sulfur atom" left a sulfone's two oxygens unsaid.
    const linkGroup = linkAtoms
      ? (groups || []).find(g => JOINED_RING_LINK_GROUP_WORDS[g.shortName] && !(JOINED_RING_LINK_ONE_ATOM_ONLY[g.shortName] && linkAtoms.size !== 1) && [...linkAtoms].every(id => (g.atoms || []).includes(id))) || null
      : null;
    if (linkGroup) {
      const linkShorthand = JOINED_RING_LINK_GROUP_SHORTHAND[linkGroup.shortName] || linkGroup.shorthand;
      linkPhrase = JOINED_RING_LINK_GROUP_WORDS[linkGroup.shortName] + (tier === "std" && linkShorthand ? " (" + linkShorthand + ")" : "");
    }

    // Phase 17-F172 (KD-172): the one atom between the rings is not carbon and holds a double bond to an atom outside the rings
    // (a phosphine oxide, a phosphine sulfide, a selenoxide, a sulfinamide), and no group word says it: that atom is said here.
    if (!linkGroup && linkAtoms && linkAtoms.size === 1) {
      const linkAtom = [...linkAtoms][0];
      const doubleBonded = elementOf(linkAtom) === "C" ? [] : nbOf(linkAtom).filter(m => m.edge.bondType === "=" && !ringOf.has(m.vertex.id)).map(m => elementOf(m.vertex.id));
      if (doubleBonded.length === 1) linkPhrase += " that carries a double-bonded " + _elementName(doubleBonded[0]) + " atom";
      else if (doubleBonded.length > 1 && new Set(doubleBonded).size === 1) linkPhrase += " that carries " + _numberWord(doubleBonded.length) + " double-bonded " + _elementName(doubleBonded[0]) + " atoms";
      // Phase 17-F174 (KD-174): two double-bonded atoms of different elements (a sulfoximine: S(=O)(=N)), each said, in name order.
      else if (doubleBonded.length === 2) linkPhrase += " that carries " + doubleBonded.map(_elementName).sort().map(nm => "a double-bonded " + nm + " atom").join(" and ");
    }

    // Ring names: counted when identical, ordered by the ring's own name.
    const ringName = r => (/-membered$/.test(r.type) ? r.type + " ring" + _ringHeteroClause(r) + _ringBondClause(r, graphData, _ringHeteroClause(r) !== "") : r.type + " ring" + _ringBondClause(r, graphData, false));
    const tally = new Map();
    for (const r of rings) {
      const key = ringName(r);
      if (!tally.has(key)) tally.set(key, { ring: r, key, count: 0 });
      tally.get(key).count++;
    }
    // Order: rings that need a heteroatom clause come last (so the clause ends the list), then by the ring's own name.
    const hasHeteroClause = r => (/-membered$/.test(r.type) && r.heteroatoms && r.heteroatoms.length > 0) || _ringHasBonds(r, graphData);
    const entries = [...tally.values()].sort((a, b) => {
      const ca = hasHeteroClause(a.ring) ? 1 : 0;
      const cb = hasHeteroClause(b.ring) ? 1 : 0;
      if (ca !== cb) return ca - cb;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
    const phrase = e => {
      if (e.count === 1) return _aOrAnWord(e.ring.type) + " " + e.key;
      const clause = _ringHeteroClause(e.ring).replace(/^ containing/, " each containing");
      const bondClause = _ringHasBonds(e.ring, graphData) ? (clause ? ", and each with " : " each with ") + _ringBondWords(_ringBondCounts(e.ring, graphData)) + " in the ring" : "";
      return _numberWord(e.count) + " " + e.ring.type + " rings" + (/-membered$/.test(e.ring.type) ? clause : "") + bondClause;
    };
    const phrases = entries.map(phrase);
    const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
    const hasClause = entries.some(e => hasHeteroClause(e.ring));
    // Two or more phrases that hold their own comma ("one nitrogen atom, and one sulphur atom") cannot sit in a comma list.
    const andList = items => {
      if (items.filter(p => p.indexOf(",") >= 0).length > 1) return items.join("; and ");
      return items.length === 2 ? items[0] + " and " + items[1] : _formatList(items);
    };

    let scaffold;
    if (entries.length === 1 && !hasClause) {
      scaffold = cap(phrases[0]) + " joined " + joinWord + " " + linkPhrase;
    } else if (hasClause) {
      scaffold = "Joined " + joinWord + " " + linkPhrase + ": " + andList(phrases);
    } else if (rings.length === 2) {
      scaffold = cap(phrases[0]) + " joined to " + phrases[1] + " " + joinWord + " " + linkPhrase;
    } else {
      scaffold = cap(andList(phrases)) + " joined " + joinWord + " " + linkPhrase;
    }

    // Groups: those the engine found, less the ones the link already says, hydrazine's "amines",
    // and an acetal's oxygen (not an ether).
    const isAcetalOxygen = g => g.shortName === "ether" && (g.atoms || []).every(id =>
      elementOf(id) === "O" && nbOf(id).some(c => elementOf(c.vertex.id) === "C" &&
        nbOf(c.vertex.id).some(o => o.vertex.id !== id && elementOf(o.vertex.id) === "O" && o.edge.bondType === "-")));
    const isHydrazineAmine = g => /amine/.test(g.shortName) && (g.atoms || []).some(id =>
      elementOf(id) === "N" && nbOf(id).some(m => elementOf(m.vertex.id) === "N"));
    const sayable = (groups || []).filter(g => {
      if (isAcetalOxygen(g) || isHydrazineAmine(g)) return false;
      if (g === linkGroup) return false;
      if (linkAtoms && g.shortName === "hydrazine" && (g.atoms || []).every(id => linkAtoms.has(id))) return false;
      if (_ringBondCovers(g, rings, graphData)) return false;
      if (linkAtoms && linkAtoms.size === 1 && (g.atoms || []).some(id => linkAtoms.has(id))) return false;
      // An alkyl "group" made only of the link's own atoms is the bridge itself, not a substituent.
      if (linkAtoms && _isAlkylShortName(g.shortName) && (g.atoms || []).length > 0 && g.atoms.every(id => linkAtoms.has(id))) return false;
      // A carbon that bridges rings is never an alkyl substituent, whatever the number of rings or the length of the path.
      if (_isAlkylShortName(g.shortName) && (g.atoms || []).some(id => bridgeAtoms.has(id))) return false;
      return true;
    });
    if (sayableOut) sayableOut.push(...sayable);
    let sentence = scaffold;
    if (sayable.length > 0) {
      if (tier === "std") {
        sentence += ". It carries " + _formatList(_collapseGroupList(_orderGroupsBySeniority(sayable)));
      } else {
        // 1 Dec 2026 (Phase 17-J2-3, KD-63): at most three KINDS of group are said, however many of each.
        const names = _collapseGroupListShort(_orderGroupsBySeniority(sayable));
        if (names.length <= 3) sentence += ", with " + (names.length === 2 ? names[0] + " and " + names[1] : _formatList(names));
      }
    }
    // Phase 17-F155: a number is spelled up to twenty, and a larger one stays a digit. This sentence used to be thrown
    // away for any digit, so a link of nine atoms, or nine hydroxyl groups, took the link and every group with it.
    return sentence.replace(/(^|[ (])([0-9]+)(?= )/g, (whole, before, digits) => before + (JOINED_RING_NUMBER_WORDS[digits] || digits));
  }

  // Phase 15-2a: L15 lexical-suppression stereo prefix derivation. Consumes
  // analysis.stereoEmission (from classifier _classifyStereoEmission) + the
  // PubChem display name. Suppresses prefix when name already lexically
  // carries a stereo descriptor.
  //
  // Phase 16-2a (KD-4 + KD-7):
  //   • L15 broadened to also match locant-prefixed combined descriptors
  //     (e.g. "(2S,3E)-") so a name already carrying them is not double-
  //     emitted; the original "(R)-"/"(S)-"/"(E)-"/"(Z)-"/cis-/trans- set
  //     is preserved (the new pattern is a strict superset).
  //   • Locant-prefixed ascending-locant concatenation: bond E/Z and any
  //     combined atom+bond case render "(2E)-" / "(2S,3E)-", with locants
  //     drawn from the IUPAC-ordered chain (anchored on the principal FG —
  //     matches the name's own suffix numbering).
  //   • A lone atom-CIP stereocentre keeps the legacy un-locanted "(R)-"/
  //     "(S)-" form (preserves the 15-2a tier-1 #1/#4 openers; KD-6 owns
  //     the later redundant-CIP suppression).
  // chain + adjacency are optional — when absent (ring stereo, out of tier
  // scope) the descriptors render without locants rather than not at all.
  function _deriveStereoPrefix(stereoEmission, name, chain, adjacency) {
    if (!stereoEmission || !name) return "";
    const { atomCIP = [], bondEZ = [] } = stereoEmission;
    if (atomCIP.length === 0 && bondEZ.length === 0) return "";

    // KD-6 (Phase 16-2b): Fischer-convention-aware suppression, BEFORE the L15
    // lexical match. When the PubChem name already leads with a capital Fischer
    // descriptor (e.g. "L-alanine", "D-glucose"), that authoritative name
    // already encodes the stereochemistry in the convention the curriculum
    // teaches for amino acids/sugars. Emit nothing so the opener shows the name
    // verbatim ("L-alanine"), not the redundant double-described "(S)-L-alanine".
    //
    // Suppress-don't-map: nothing is converted between conventions — there is no
    // L→S / D→R table and (deliberately) no cysteine carve-out. The name is
    // shown as-is and the computed CIP descriptor is dropped; that is the whole
    // behaviour change.
    //
    // Case-sensitive (/^[LD]-/, NO `i` flag) is the over-suppression guard: only
    // a capital L-/D- triggers suppression. A lowercase or non-Fischer leading
    // letter falls through to the L15 match below, so a non-Fischer name with a
    // computed stereocentre keeps its prefix. Racemic "DL-" names do not match
    // /^[LD]-/ (the second char is "L", not "-") and correctly fall through.
    if (/^[LD]-/.test(name)) return "";

    if (/^(\(\d*[srez](,\d*[srez])*\)|cis|trans)-/i.test(name)) return "";

    // Lone atom-CIP stereocentre → legacy un-locanted form (tier-1 #1/#4).
    if (atomCIP.length === 1 && bondEZ.length === 0) {
      return "(" + atomCIP[0].code + ")-";
    }

    // Resolve chain locants once (null for non-chain scaffolds).
    let chainOrder = null;
    if (chain && chain._atomSet && adjacency) {
      chainOrder = _orderChainAtoms(chain._atomSet, adjacency, chain.principalFGAnchor);
    }
    const locantOf = (atomId) => {
      if (!chainOrder) return null;
      const pos = chainOrder.indexOf(atomId);
      return pos >= 0 ? pos + 1 : null;
    };

    const descriptors = [];
    for (const a of atomCIP) {
      descriptors.push({ locant: locantOf(a.atomId), code: a.code });
    }
    for (const b of bondEZ) {
      const l1 = locantOf(b.sourceId);
      const l2 = locantOf(b.targetId);
      const locant =
        l1 != null && l2 != null ? Math.min(l1, l2) : l1 != null ? l1 : l2;
      descriptors.push({ locant, code: b.code });
    }
    if (descriptors.length === 0) return "";

    // KD-7: ascending-locant ordering; un-locanted entries sort last (stable).
    descriptors.sort((x, y) => {
      if (x.locant == null && y.locant == null) return 0;
      if (x.locant == null) return 1;
      if (y.locant == null) return -1;
      return x.locant - y.locant;
    });

    const inner = descriptors
      .map((d) => (d.locant != null ? d.locant : "") + d.code)
      .join(",");
    return "(" + inner + ")-";
  }

  // Phase 16-2c (P-14.5.2): leading italicised affixes stay lower-case.
  //
  // The three opener handlers capitalise the opener via
  // displayName.charAt(0).toUpperCase(). When displayName (a name, or a
  // stereo-prefixed name) begins with an italicised P-14.5.2 affix, that wrongly
  // emits "Tert-butanol" / "Cis-2-butene" / "Trans-2-butene". IUPAC P-14.5.2
  // keeps the affix lower-case. Minimal rule: if displayName begins with an
  // affix from the set, leave it exactly as given (affix lower-case, the rest
  // keeps its own casing — no stem rewrite, per the 15-3 ruling); otherwise
  // capitalise the first character as before.
  //
  // Case-sensitive, leading-token match. The n-/N- distinction is load-bearing:
  // lower-case "n-" (normal-, a structural affix) matches; capital "N-" (a
  // nitrogen-substituent locant) is a legitimately different affix and MUST keep
  // its capital. The set therefore holds lower-case "n-" only and startsWith is
  // case-sensitive, so "N-methyl…" never matches.
  //
  // Deferred (no fixture exercises them; the single-letter forms risk false
  // matches): o-/m-/p-/ortho-/meta-/para-. Extend the constant when needed.
  //
  // One shared helper called at all three opener sites → tier-consistent by
  // construction (L11), matching the stereo-prefix three-site pattern.
  const P1452_ITALIC_AFFIXES = ["tert-", "sec-", "n-", "cis-", "trans-"];

  function _capitaliseOpener(displayName) {
    if (!displayName) return displayName;
    for (const affix of P1452_ITALIC_AFFIXES) {
      if (displayName.startsWith(affix)) return displayName;
    }
    return displayName.charAt(0).toUpperCase() + displayName.slice(1);
  }

  // Phase 17-S4b (29 November 2026), 17-F10a and 17-F10b (1 December 2026): the 20 proved forms of D-glucose, D-fructose,
  // D-ribose and 2-deoxy-D-ribose, then 99 everyday names of molecules outside the 47 fixtures, then the everyday names
  // of 40 of the 47 fixtures, are named from this table, keyed on the molecule's STANDARD InChI. Identity is an exact
  // key match and nothing else
  // (no substructure query, no stereo labels, no PubChem name). Every key is PubChem's InChI for the named compound
  // and equals RDKit's for the SMILES; the check sugar-names (.claude/chemistry/checks) re-proves that at every run.
  // An everyday name is PubChem's Title for that record in lower case (the letters D, L, N, S and O of a prefix keep
  // their case); "sulf" stays "sulf", as PubChem spells it (the engine's own words are "sulfur" and "sulfonamide", since S2 of 3 December 2026).
  // The check derives each name from the frozen Title, so a name typed any other way is a finding. The one listed
  // exception is the record titled "Acetaminophen", named "paracetamol" (the name used in Britain, and a synonym that
  // record holds); the check proves that against the record's own synonym list.
  // To name another molecule, add a key and its name here and in that check's reference.json (build-names.mjs); no code changes.
  // A molecule not in the table reads exactly as before, and so does any molecule whose InChI cannot be read.
  // SUGAR-NAME-TABLE-BEGIN
  const SUGAR_NAME_TABLE = Object.freeze({
    "InChI=1S/C6H12O6/c7-1-3(9)5(11)6(12)4(10)2-8/h1,3-6,8-12H,2H2/t3-,4+,5+,6+/m0/s1":
      "D-glucose, open-chain form",
    "InChI=1S/C6H12O6/c7-1-2-3(8)4(9)5(10)6(11)12-2/h2-11H,1H2/t2-,3-,4+,5-,6-/m1/s1":
      "beta-D-glucopyranose, a ring form of D-glucose",
    "InChI=1S/C6H12O6/c7-1-2-3(8)4(9)5(10)6(11)12-2/h2-11H,1H2/t2-,3-,4+,5-,6+/m1/s1":
      "alpha-D-glucopyranose, a ring form of D-glucose",
    "InChI=1S/C6H12O6/c7-1-2(8)5-3(9)4(10)6(11)12-5/h2-11H,1H2/t2-,3-,4-,5-,6-/m1/s1":
      "beta-D-glucofuranose, a ring form of D-glucose",
    "InChI=1S/C6H12O6/c7-1-2(8)5-3(9)4(10)6(11)12-5/h2-11H,1H2/t2-,3-,4-,5-,6+/m1/s1":
      "alpha-D-glucofuranose, a ring form of D-glucose",
    "InChI=1S/C6H12O6/c7-1-3(9)5(11)6(12)4(10)2-8/h3,5-9,11-12H,1-2H2/t3-,5-,6-/m1/s1":
      "D-fructose, open-chain form",
    "InChI=1S/C6H12O6/c7-1-3-4(9)5(10)6(11,2-8)12-3/h3-5,7-11H,1-2H2/t3-,4-,5+,6+/m1/s1":
      "alpha-D-fructofuranose, a ring form of D-fructose",
    "InChI=1S/C6H12O6/c7-1-3-4(9)5(10)6(11,2-8)12-3/h3-5,7-11H,1-2H2/t3-,4-,5+,6-/m1/s1":
      "beta-D-fructofuranose, a ring form of D-fructose",
    "InChI=1S/C6H12O6/c7-2-6(11)5(10)4(9)3(8)1-12-6/h3-5,7-11H,1-2H2/t3-,4-,5+,6+/m1/s1":
      "alpha-D-fructopyranose, a ring form of D-fructose",
    "InChI=1S/C6H12O6/c7-2-6(11)5(10)4(9)3(8)1-12-6/h3-5,7-11H,1-2H2/t3-,4-,5+,6-/m1/s1":
      "beta-D-fructopyranose, a ring form of D-fructose",
    "InChI=1S/C5H10O5/c6-1-3(8)5(10)4(9)2-7/h1,3-5,7-10H,2H2/t3-,4+,5-/m0/s1":
      "D-ribose, open-chain form",
    "InChI=1S/C5H10O5/c6-1-2-3(7)4(8)5(9)10-2/h2-9H,1H2/t2-,3-,4-,5-/m1/s1":
      "beta-D-ribofuranose, a ring form of D-ribose",
    "InChI=1S/C5H10O5/c6-1-2-3(7)4(8)5(9)10-2/h2-9H,1H2/t2-,3-,4-,5+/m1/s1":
      "alpha-D-ribofuranose, a ring form of D-ribose",
    "InChI=1S/C5H10O5/c6-2-1-10-5(9)4(8)3(2)7/h2-9H,1H2/t2-,3-,4-,5-/m1/s1":
      "beta-D-ribopyranose, a ring form of D-ribose",
    "InChI=1S/C5H10O5/c6-2-1-10-5(9)4(8)3(2)7/h2-9H,1H2/t2-,3-,4-,5+/m1/s1":
      "alpha-D-ribopyranose, a ring form of D-ribose",
    "InChI=1S/C5H10O4/c6-2-1-4(8)5(9)3-7/h2,4-5,7-9H,1,3H2/t4-,5+/m0/s1":
      "2-deoxy-D-ribose, open-chain form",
    "InChI=1S/C5H10O4/c6-2-4-3(7)1-5(8)9-4/h3-8H,1-2H2/t3-,4+,5+/m0/s1":
      "2-deoxy-beta-D-ribofuranose, a ring form of 2-deoxy-D-ribose",
    "InChI=1S/C5H10O4/c6-2-4-3(7)1-5(8)9-4/h3-8H,1-2H2/t3-,4+,5-/m0/s1":
      "2-deoxy-alpha-D-ribofuranose, a ring form of 2-deoxy-D-ribose",
    "InChI=1S/C5H10O4/c6-3-1-5(8)9-2-4(3)7/h3-8H,1-2H2/t3-,4+,5+/m0/s1":
      "2-deoxy-beta-D-ribopyranose, a ring form of 2-deoxy-D-ribose",
    "InChI=1S/C5H10O4/c6-3-1-5(8)9-2-4(3)7/h3-8H,1-2H2/t3-,4+,5-/m0/s1":
      "2-deoxy-alpha-D-ribopyranose, a ring form of 2-deoxy-D-ribose",
    // 17-F10a: everyday names, in alphabetical order of the stored name.
    "InChI=1S/C2H4O/c1-2-3/h2H,1H3":
      "acetaldehyde",
    "InChI=1S/C2H5NO/c1-2(3)4/h1H3,(H2,3,4)":
      "acetamide",
    "InChI=1S/C2H4O2/c1-2(3)4/h1H3,(H,3,4)":
      "acetic acid",
    "InChI=1S/C2H5NO2/c1-2(4)3-5/h5H,1H3,(H,3,4)":
      "acetohydroxamic acid",
    "InChI=1S/C3H6O/c1-3(2)4/h1-2H3":
      "acetone",
    "InChI=1S/C2H3N/c1-2-3/h1H3":
      "acetonitrile",
    "InChI=1S/C2H3BrO/c1-2(3)4/h1H3":
      "acetyl bromide",
    "InChI=1S/C2H3FO/c1-2(3)4/h1H3":
      "acetyl fluoride",
    "InChI=1S/C6H7N/c7-6-4-2-1-3-5-6/h1-5H,7H2":
      "aniline",
    "InChI=1S/C7H8O/c1-8-7-5-3-2-4-6-7/h2-6H,1H3":
      "anisole",
    "InChI=1S/C12H10N2/c1-3-7-11(8-4-1)13-14-12-9-5-2-6-10-12/h1-10H":
      "azobenzene",
    "InChI=1S/C7H7NO/c8-7(9)6-4-2-1-3-5-6/h1-5H,(H2,8,9)":
      "benzamide",
    "InChI=1S/C7H8N2/c8-7(9)6-4-2-1-3-5-6/h1-5H,(H3,8,9)":
      "benzamidine",
    "InChI=1S/C6H6/c1-2-4-6-5-3-1/h1-6H":
      "benzene",
    "InChI=1S/C7H6O2/c8-7(9)6-4-2-1-3-5-6/h1-5H,(H,8,9)":
      "benzoic acid",
    "InChI=1S/C7H8O/c8-6-7-4-2-1-3-5-7/h1-5,8H,6H2":
      "benzyl alcohol",
    "InChI=1S/CH3NO2/c2-1(3)4/h2H2,(H,3,4)":
      "carbamic acid",
    "InChI=1S/CH2O3/c2-1(3)4/h(H2,2,3,4)":
      "carbonic acid",
    "InChI=1S/C2H2Cl2O/c3-1-2(4)5/h1H2":
      "chloroacetyl chloride",
    "InChI=1S/C6H5Cl/c7-6-4-2-1-3-5-6/h1-5H":
      "chlorobenzene",
    "InChI=1S/C9H6O2/c10-9-6-5-7-3-1-2-4-8(7)11-9/h1-6H":
      "coumarin",
    "InChI=1S/C6H12/c1-2-4-6-5-3-1/h1-6H2":
      "cyclohexane",
    "InChI=1S/C6H10O/c7-6-4-2-1-3-5-6/h1-5H2":
      "cyclohexanone",
    "InChI=1S/C6H10/c1-2-4-6-5-3-1/h1-2H,3-6H2":
      "cyclohexene",
    "InChI=1S/C4H10O/c1-3-5-4-2/h3-4H2,1-2H3":
      "diethyl ether",
    "InChI=1S/C4H11N/c1-3-5-4-2/h5H,3-4H2,1-2H3":
      "diethylamine",
    "InChI=1S/C3H6O3/c4-1-3(6)2-5/h4-5H,1-2H2":
      "dihydroxyacetone",
    "InChI=1S/C3H8O2/c1-4-3-5-2/h3H2,1-2H3":
      "dimethoxymethane",
    "InChI=1S/C3H6O3/c1-5-3(4)6-2/h1-2H3":
      "dimethyl carbonate",
    "InChI=1S/C2H6S2/c1-3-4-2/h1-2H3":
      "dimethyl disulfide",
    "InChI=1S/C2H6S/c1-3-2/h1-2H3":
      "dimethyl sulfide",
    "InChI=1S/C2H6O2S/c1-5(2,3)4/h1-2H3":
      "dimethyl sulfone",
    "InChI=1S/C2H7N/c1-3-2/h3H,1-2H3":
      "dimethylamine",
    "InChI=1S/C2H6N2/c1-3-4-2/h1-2H3":
      "dimethyldiazene",
    "InChI=1S/C12H10O2S/c13-15(14,11-7-3-1-4-8-11)12-9-5-2-6-10-12/h1-10H":
      "diphenyl sulfone",
    "InChI=1S/C2H6S/c1-2-3/h3H,2H2,1H3":
      "ethanethiol",
    "InChI=1S/C4H8O2/c1-3-6-4(2)5/h3H2,1-2H3":
      "ethyl acetate",
    "InChI=1S/C2H5Br/c1-2-3/h2H2,1H3":
      "ethyl bromide",
    "InChI=1S/C5H12O/c1-3-5-6-4-2/h3-5H2,1-2H3":
      "ethyl propyl ether",
    "InChI=1S/C2H7N/c1-2-3/h2-3H2,1H3":
      "ethylamine",
    "InChI=1S/C2H4/c1-2/h1-2H2":
      "ethylene",
    "InChI=1S/C3H4O3/c4-3-5-1-2-6-3/h1-2H2":
      "ethylene carbonate",
    "InChI=1S/C2H6O2/c3-1-2-4/h3-4H,1-2H2":
      "ethylene glycol",
    "InChI=1S/C2H4O/c1-2-3-1/h1-2H2":
      "ethylene oxide",
    "InChI=1S/C3H8N2O/c1-2-5-3(4)6/h2H2,1H3,(H3,4,5,6)":
      "ethylurea",
    "InChI=1S/CH2O2/c2-1-3/h1H,(H,2,3)":
      "formic acid",
    "InChI=1S/C3H8O3/c4-1-3(6)2-5/h3-6H,1-2H2":
      "glycerol",
    "InChI=1S/C2H5NO2/c3-1-2(4)5/h1,3H2,(H,4,5)":
      "glycine",
    "InChI=1S/C6H14/c1-3-5-6-4-2/h3-6H2,1-2H3":
      "hexane",
    "InChI=1S/C12H12N2/c1-3-7-11(8-4-1)13-14-12-9-5-2-6-10-12/h1-10,13-14H":
      "hydrazobenzene",
    "InChI=1S/C4H10/c1-4(2)3/h4H,1-3H3":
      "isobutane",
    "InChI=1S/C3H8O/c1-3(2)4/h3-4H,1-2H3":
      "isopropanol",
    "InChI=1S/C3H6O3/c1-2(4)3(5)6/h2,4H,1H3,(H,5,6)":
      "lactic acid",
    "InChI=1S/CH4O/c1-2/h2H,1H3":
      "methanol",
    "InChI=1S/C3H8O/c1-3-4-2/h3H2,1-2H3":
      "methoxyethane",
    "InChI=1S/C3H6O2/c1-3(4)5-2/h1-2H3":
      "methyl acetate",
    "InChI=1S/C3H7NO/c1-3(4)5-2/h4H,1-2H3":
      "methyl acetimidate",
    "InChI=1S/C4H6O2/c1-3-4(5)6-2/h3H,1H2,2H3":
      "methyl acrylate",
    "InChI=1S/C8H8O2/c1-10-8(9)7-5-3-2-4-6-7/h2-6H,1H3":
      "methyl benzoate",
    "InChI=1S/C2H5NO2/c1-5-2(3)4/h1H3,(H2,3,4)":
      "methyl carbamate",
    "InChI=1S/C2H3ClO2/c1-5-2(3)4/h1H3":
      "methyl chloroformate",
    "InChI=1S/C4H8O/c1-3-4(2)5/h3H2,1-2H3":
      "methyl ethyl ketone",
    "InChI=1S/C2H3NO/c1-3-2-4/h1H3":
      "methyl isocyanate",
    "InChI=1S/C2H6O3S/c1-5-6(2,3)4/h1-2H3":
      "methyl methanesulfonate",
    "InChI=1S/C3H7NO2/c1-4-3(5)6-2/h1-2H3,(H,4,5)":
      "methyl methylcarbamate",
    "InChI=1S/CH3NO3/c1-5-2(3)4/h1H3":
      "methyl nitrate",
    "InChI=1S/C4H8O2/c1-3-4(5)6-2/h3H2,1-2H3":
      "methyl propionate",
    "InChI=1S/C3H6O/c1-3-4-2/h3H,1H2,2H3":
      "methyl vinyl ether",
    "InChI=1S/CH6N2/c1-3-2/h3H,2H2,1H3":
      "methylhydrazine",
    "InChI=1S/C2H6N2O/c1-4-2(3)5/h1H3,(H3,3,4,5)":
      "methylurea",
    "InChI=1S/C13H11N/c1-3-7-12(8-4-1)11-14-13-9-5-2-6-10-13/h1-11H":
      "N-benzylideneaniline",
    "InChI=1S/C3H7NO/c1-3(5)4-2/h1-2H3,(H,4,5)":
      "N-methylacetamide",
    "InChI=1S/C2H6N2O/c1-4(2)3-5/h1-2H3":
      "N-nitrosodimethylamine",
    "InChI=1S/C3H8N2O/c1-4-3(6)5-2/h1-2H3,(H2,4,5,6)":
      "N,N'-dimethylurea",
    "InChI=1S/C3H5N3O9/c7-4(8)13-1-3(15-6(11)12)2-14-5(9)10/h3H,1-2H2":
      "nitroglycerin",
    "InChI=1S/C6H6O/c7-6-4-2-1-3-5-6/h1-5,7H":
      "phenol",
    "InChI=1S/C8H4O3/c9-7-5-3-1-2-4-6(5)8(10)11-7/h1-4H":
      "phthalic anhydride",
    "InChI=1S/C5H11N/c1-2-4-6-5-3-1/h6H,1-5H2":
      "piperidine",
    "InChI=1S/C3H6O2/c1-2-3(4)5/h2H2,1H3,(H,4,5)":
      "propionic acid",
    "InChI=1S/C6H10O3/c1-3-5(7)9-6(8)4-2/h3-4H2,1-2H3":
      "propionic anhydride",
    "InChI=1S/C3H4/c1-3-2/h1H,2H3":
      "propyne",
    "InChI=1S/C5H5N/c1-2-4-6-5-3-1/h1-5H":
      "pyridine",
    "InChI=1S/C4H4N2/c1-2-5-4-6-3-1/h1-4H":
      "pyrimidine",
    "InChI=1S/C3H6OS/c1-3(4)5-2/h1-2H3":
      "S-methyl thioacetate",
    "InChI=1S/C4H4O3/c5-3-1-2-4(6)7-3/h1-2H2":
      "succinic anhydride",
    "InChI=1S/C4H5NO2/c6-3-1-2-4(7)5-3/h1-2H2,(H,5,6,7)":
      "succinimide",
    "InChI=1S/C12H22O11/c13-1-4-6(16)8(18)9(19)11(21-4)23-12(3-15)10(20)7(17)5(2-14)22-12/h4-11,13-20H,1-3H2/t4-,5-,6-,7-,8+,9-,10+,11-,12+/m1/s1":
      "sucrose",
    "InChI=1S/C6H8N2O2S/c7-5-1-3-6(4-2-5)11(8,9)10/h1-4H,7H2,(H2,8,9,10)":
      "sulfanilamide",
    "InChI=1S/C5H12O/c1-5(2,3)6-4/h1-4H3":
      "tert-butyl methyl ether",
    "InChI=1S/C4H8O/c1-2-4-5-3-1/h1-4H2":
      "tetrahydrofuran",
    "InChI=1S/C5H12N2O/c1-6(2)5(8)7(3)4/h1-4H3":
      "tetramethylurea",
    "InChI=1S/C2H4OS/c1-2(3)4/h1H3,(H,3,4)":
      "thioacetic acid",
    "InChI=1S/C7H8S/c1-8-7-5-3-2-4-6-7/h2-6H,1H3":
      "thioanisole",
    "InChI=1S/CH4N2S/c2-1(3)4/h(H4,2,3,4)":
      "thiourea",
    "InChI=1S/C7H8/c1-7-5-3-2-4-6-7/h2-6H,1H3":
      "toluene",
    "InChI=1S/C4H10O3/c1-5-4(6-2)7-3/h4H,1-3H3":
      "trimethyl orthoformate",
    "InChI=1S/C3H9N/c1-4(2)3/h1-3H3":
      "trimethylamine",
    "InChI=1S/C3H9NO/c1-4(2,3)5/h1-3H3":
      "trimethylamine oxide",
    "InChI=1S/C4H6O2/c1-3-6-4(2)5/h3H,1H2,2H3":
      "vinyl acetate",
    // 17-F10b: names of 40 of the 47 fixtures, in alphabetical order of the stored name.
    "InChI=1S/C4H6O3/c1-3(5)7-4(2)6/h1-2H3":
      "acetic anhydride",
    "InChI=1S/C2H3ClO/c1-2(3)4/h1H3":
      "acetyl chloride",
    "InChI=1S/C13H9N/c1-3-7-12-10(5-1)9-11-6-2-4-8-13(11)14-12/h1-9H":
      "acridine",
    "InChI=1S/C5H5N5/c6-4-3-5(9-1-7-3)10-2-8-4/h1-2H,(H3,6,7,8,9,10)":
      "adenine",
    "InChI=1S/C14H10/c1-2-6-12-10-14-8-4-3-7-13(14)9-11(12)5-1/h1-10H":
      "anthracene",
    "InChI=1S/C9H8O4/c1-6(10)13-8-5-3-2-4-7(8)9(11)12/h2-5H,1H3,(H,11,12)":
      "aspirin",
    "InChI=1S/C4H4N2O3/c7-2-1-3(8)6-4(9)5-2/h1H2,(H2,5,6,7,8,9)":
      "barbituric acid",
    "InChI=1S/C7H6O/c8-6-7-4-2-1-3-5-7/h1-6H":
      "benzaldehyde",
    "InChI=1S/C12H10/c1-3-7-11(8-4-1)12-9-5-2-6-10-12/h1-10H":
      "biphenyl",
    "InChI=1S/C8H10N4O2/c1-10-4-9-6-5(10)7(13)12(3)8(14)11(6)2/h4H,1-3H3":
      "caffeine",
    "InChI=1S/C12H9N/c1-3-7-11-9(5-1)10-6-2-4-8-12(10)13-11/h1-8,13H":
      "carbazole",
    "InChI=1S/C2H7NS/c3-1-2-4/h4H,1-3H2":
      "cysteamine",
    "InChI=1S/C4H5N3O/c5-3-1-2-6-4(8)7-3/h1-2H,(H3,5,6,7,8)":
      "cytosine",
    "InChI=1S/CH2N2/c1-3-2/h1H2":
      "diazomethane",
    "InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3":
      "ethanol",
    "InChI=1S/C4H4O/c1-2-4-5-3-1/h1-4H":
      "furan",
    "InChI=1S/CH5N3/c2-1(3)4/h(H5,2,3,4)":
      "guanidine",
    "InChI=1S/C3H4N2/c1-2-5-3-4-1/h1-3H,(H,4,5)":
      "imidazole",
    "InChI=1S/C8H7N/c1-2-4-8-7(3-1)5-6-9-8/h1-6,9H":
      "indole",
    "InChI=1S/C8H7N/c1-2-4-8-6-9-5-7(8)3-1/h1-6,9H":
      "isoindole",
    "InChI=1S/C9H7N/c1-2-4-9-7-10-6-5-8(9)3-1/h1-7H":
      "isoquinoline",
    "InChI=1S/C3H3NS/c1-2-4-5-3-1/h1-3H":
      "isothiazole",
    "InChI=1S/C3H3NO/c1-2-4-5-3-1/h1-3H":
      "isoxazole",
    "InChI=1S/CH5NO2S/c1-5(2,3)4/h1H3,(H2,2,3,4)":
      "methanesulfonamide",
    "InChI=1S/C10H8/c1-2-6-10-8-4-3-7-9(10)5-1/h1-8H":
      "naphthalene",
    "InChI=1S/C6H5NO2/c8-7(9)6-4-2-1-3-5-6/h1-5H":
      "nitrobenzene",
    "InChI=1S/C3H3NO/c1-2-5-3-4-1/h1-3H":
      "oxazole",
    "InChI=1S/C8H9NO2/c1-6(10)9-7-2-4-8(11)5-3-7/h2-5,11H,1H3,(H,9,10)":
      "paracetamol",
    "InChI=1S/C7H8N4O2/c1-10-3-8-5-4(10)6(12)11(2)7(13)9-5/h3H,1-2H3,(H,9,13)":
      "paraxanthine",
    "InChI=1S/C14H10/c1-3-7-13-11(5-1)9-10-12-6-2-4-8-14(12)13/h1-10H":
      "phenanthrene",
    "InChI=1S/C3H4N2/c1-2-4-5-3-1/h1-3H,(H,4,5)":
      "pyrazole",
    "InChI=1S/C4H5N/c1-2-4-5-3-1/h1-5H":
      "pyrrole",
    "InChI=1S/C9H7N/c1-2-6-9-8(4-1)5-3-7-10-9/h1-7H":
      "quinoline",
    "InChI=1S/C7H8N4O2/c1-10-3-8-5-4(10)6(12)9-7(13)11(5)2/h3H,1-2H3,(H,9,12,13)":
      "theobromine",
    "InChI=1S/C7H8N4O2/c1-10-5-4(8-3-9-5)6(12)11(2)7(10)13/h3H,1-2H3,(H,8,9)":
      "theophylline",
    "InChI=1S/C3H3NS/c1-2-5-3-4-1/h1-3H":
      "thiazole",
    "InChI=1S/C4H4S/c1-2-4-5-3-1/h1-4H":
      "thiophene",
    "InChI=1S/C5H6N2O2/c1-3-2-6-5(9)7-4(3)8/h2H,1H3,(H2,6,7,8,9)":
      "thymine",
    "InChI=1S/C4H4N2O2/c7-3-1-2-5-4(8)6-3/h1-2H,(H2,5,6,7,8)":
      "uracil",
    "InChI=1S/CH4N2O/c2-1(3)4/h(H4,2,3,4)":
      "urea",
    "InChI=1S/HNO3/c2-1(3)4/h(H,2,3,4)":
      "nitric acid",
    "InChI=1S/H2O4S/c1-5(2,3)4/h(H2,1,2,3,4)":
      "sulfuric acid",
    "InChI=1S/H4N2O2S/c1-5(2,3)4/h(H4,1,2,3,4)":
      "sulfamide",
  });
  // SUGAR-NAME-TABLE-END

  // Phase 17-N3 (3 December 2026): twenty molecules that a British school course teaches under another name open with that
  // school name first and the table's name second ("Ethanoic acid, also called acetic acid."). The wording is the owner's,
  // chosen by listening on 3 December 2026. Keyed on the TABLE'S NAME (the value in the table above), not on the InChI: the three
  // opener sites hold the name and not the key. The check sugar-names proves each school name against PubChem's frozen record
  // and that every key here is a name in the table above. A molecule not listed here reads exactly as before.
  const SCHOOL_NAME_TABLE = Object.freeze({
    "acetic acid": "ethanoic acid",
    "formic acid": "methanoic acid",
    "propionic acid": "propanoic acid",
    "ethylene": "ethene",
    "ethyl acetate": "ethyl ethanoate",
    "acetaldehyde": "ethanal",
    "acetone": "propanone",
    "methyl ethyl ketone": "butanone",
    "isopropanol": "propan-2-ol",
    "ethylene glycol": "ethane-1,2-diol",
    "isobutane": "2-methylpropane",
    "ethyl bromide": "bromoethane",
    "toluene": "methylbenzene",
    "aniline": "phenylamine",
    "acetamide": "ethanamide",
    "acetonitrile": "ethanenitrile",
    "acetyl chloride": "ethanoyl chloride",
    "acetic anhydride": "ethanoic anhydride",
    "methyl acetate": "methyl ethanoate",
    "methyl propionate": "methyl propanoate",
  });

  /**
   * Phase 17-N3: the opener for a molecule that has a school name, without its full stop, or null for every other name.
   * "School, also called table" with no PubChem data; "School, also called table (FORMULA, molecular weight W)" with data.
   * SHORT passes no weight, so SHORT reads "School, also called table (FORMULA)". One helper called at all three opener
   * sites, so the tiers cannot drift apart (the description-engine tier consistency invariant).
   */
  function _schoolOpener(tableName, formulaUnicode, weight) {
    if (!tableName || !Object.prototype.hasOwnProperty.call(SCHOOL_NAME_TABLE, tableName)) return null;
    const opener = _capitaliseOpener(SCHOOL_NAME_TABLE[tableName]) + ", also called " + tableName;
    if (!formulaUnicode) return opener;
    return opener + " (" + formulaUnicode + (weight ? ", molecular weight " + weight : "") + ")";
  }

  /**
   * Phase 17-S4b: the table's name for this molecule, or null. Null on every failure, so the caller falls back to
   * the name it chose before the table existed.
   */
  function _sugarName(analysis) {
    try {
      const smiles = analysis && analysis._graphData && analysis._graphData._smiles;
      const getInchi = utils._rdkitInternals && utils._rdkitInternals.getInchiSync;
      if (!smiles || typeof getInchi !== "function") return null;
      const inchi = getInchi(smiles);
      if (typeof inchi !== "string" || inchi === "") return null;
      return Object.prototype.hasOwnProperty.call(SUGAR_NAME_TABLE, inchi) ? SUGAR_NAME_TABLE[inchi] : null;
    } catch (err) {
      logDebug("_sugarName: lookup failed; using the ordinary name", err && err.message);
      return null;
    }
  }

  /**
   * Phase 17-F84 (KD-84, ruled 1 December 2026): the table's name for this SMILES, capitalised as an opener is, or null.
   * Every place the panel speaks, captions, labels or heads a structure with a name asks this, never PubChem: a molecule
   * off the table has no name there. The same InChI lookup as _sugarName, so null until RDKit is warm (the safe side).
   *
   * @param {string} smiles
   * @returns {string|null}
   */
  function tableNameFor(smiles) {
    if (!smiles || typeof smiles !== "string") return null;
    const name = _sugarName({ _graphData: { _smiles: smiles } });
    return name ? _capitaliseOpener(name) : null;
  }

  function _buildOpener(pubchemData, stereoEmission, chain, adjacency, sugarName) {
    // Phase 17-F9-2 (KD-64): the name is the sugar table's entry or none, and PubChem's formula and weight are read only
    // on a table hit (a table hit takes no computed stereo prefix).
    const name = sugarName || null;
    const pc = sugarName ? pubchemData : null;
    const formula = pc?.inchi ? utils.parseInChIFormula(pc.inchi) : null;
    const weight = pc?.molecularWeight;
    const formulaUnicode = formula ? _formatFormulaUnicode(formula.raw) : null;
    let opener = "";
    if (name) {
      // Phase 16-2a: chain + adjacency feed locant-prefixed stereo (KD-4/KD-7).
      const stereoPrefix = sugarName ? "" : _deriveStereoPrefix(stereoEmission, name, chain, adjacency);
      const displayName = stereoPrefix + name;
      opener = _capitaliseOpener(displayName); // P-14.5.2 affix-aware (16-2c)
    }
    if (formulaUnicode && weight) {
      const p = "(" + formulaUnicode + ", molecular weight " + weight + ")";
      opener = opener ? opener + " " + p : p;
    } else if (formulaUnicode) {
      const p = "(" + formulaUnicode + ")";
      opener = opener ? opener + " " + p : p;
    }
    // Phase 17-N3: a molecule with a school name opens "School, also called table (...)" instead.
    const schoolOpener = _schoolOpener(sugarName, formulaUnicode, weight);
    if (schoolOpener) return schoolOpener + ".";
    return opener ? opener + "." : "";
  }

  // =========================================================================
  // Comprehensive-tier branch family (Step 3)
  //   _walkBranch, _describeBranch, _describeSubBranches,
  //   _walkAndDescribeBranches (largest move — 177 lines)
  // =========================================================================

  /** DFS walk from a ring/chain attachment point outward through the graph. */
  function _walkBranch(startVertexId, parentVertexId, graphData, adjacency, visited) {
    const steps = [];
    let currentId = startVertexId;
    let prevId = parentVertexId;
    while (true) {
      if (visited.has(currentId)) break;
      visited.add(currentId);
      const currentVertex = graphData.graph.vertices.find(v => v.id === currentId);
      if (!currentVertex) break;
      const neighbours = adjacency.get(currentId) || [];
      const parentN = neighbours.find(n => n.vertex.id === prevId);
      steps.push({
        vertexId: currentId,
        element: _elem(currentVertex),
        bondType: parentN ? parentN.edge.bondType : "-",
      });
      const nextN = neighbours.filter(n => n.vertex.id !== prevId && !visited.has(n.vertex.id));
      if (nextN.length === 0) break;
      if (nextN.length === 1) { prevId = currentId; currentId = nextN[0].vertex.id; }
      else break;
    }
    return steps;
  }

  /**
   * Phase 17 (KD-15): the parenthetical implicit-hydrogen annotation for one
   * walked atom, or "" when it carries none — so call sites append it
   * unconditionally and the wording lives in exactly one place.
   */
  function _hydrogenAnnotation(step, adjacency) {
    // 27 Nov 2026 (KD-24): _implicitHydrogens is valence minus bond order and
    // ignores formal charge, so a nitro [O-] was given "one hydrogen" and an
    // [NH3+] "two". For a charged atom, use RDKit's own hydrogen count
    // (bracket.hcount); the graph builder leaves bracket null when RDKit
    // reports no hydrogens, so a charged atom with no bracket has none.
    // The atom's own vertex is read from a neighbour's list.
    let implicitH = _implicitHydrogens(step.element, step.vertexId, adjacency);
    const firstNeighbour = (adjacency.get(step.vertexId) || [])[0];
    const ownEntry = firstNeighbour
      ? (adjacency.get(firstNeighbour.vertex.id) || []).find(n => n.vertex.id === step.vertexId)
      : null;
    const ownValue = ownEntry && ownEntry.vertex.value;
    if (ownValue && ownValue._rdkit && ownValue._rdkit.formalCharge) {
      implicitH = (ownValue.bracket && ownValue.bracket.hcount) || 0;
    }
    if (implicitH === 0) return "";
    const count = implicitH === 1 ? "one hydrogen" : helpers.numberWord(implicitH) + " hydrogens";
    return " (bonded to " + count + ")";
  }

  /**
   * Phase 17 (KD-23): dedicated COMPREHENSIVE walk for single-carbon
   * scaffolds. The multi-carbon walker reads oddly for one carbon (the
   * Phase 10-5 finding), and the previous single-carbon branch computed
   * STANDARD's own expression over the same helpers, so COMP collapsed onto
   * STD by construction on every group-bearing single-carbon fixture.
   * Emits the walker-voice account instead: a structure sentence, one
   * attachment sentence over the shared display-name helpers (group
   * formulas stay byte-identical with STANDARD's), and an unconditional
   * hydrogen sentence stating the measured implicit-hydrogen count —
   * "no hydrogens" for a fully substituted carbon (chemistry-gate ruling:
   * an explicit zero is content STANDARD never states, and asserting
   * hydrogens that do not exist is the KD-24 falsehood class).
   */
  function _buildSingleCarbonWalk(groupLabels, graphData, adjacency) {
    const sentences = ["The structure is a single carbon."];
    if (groupLabels.length > 0) {
      sentences.push("The carbon bears " + helpers.formatList(groupLabels) + ".");
    }
    const carbon = graphData.graph.vertices.find(v => _elem(v) === "C");
    // F132 (KD-132): a charged carbon's hydrogens are the drawn ones (bracket.hcount), as _hydrogenAnnotation reads them; valence minus bond order ignores
    // charge and said the cyanide ion's carbon carried one hydrogen. The graph builder leaves bracket null when RDKit reports none.
    const carbonCharged = !!(carbon && carbon.value && carbon.value._rdkit && carbon.value._rdkit.formalCharge);
    const hCount = !carbon
      ? 0
      : carbonCharged
        ? ((carbon.value.bracket && carbon.value.bracket.hcount) || 0)
        : _implicitHydrogens("C", carbon.id, adjacency);
    const hPhrase = hCount === 0
      ? "no hydrogens"
      : hCount === 1
        ? "one hydrogen"
        : helpers.numberWord(hCount) + " hydrogens";
    sentences.push("The carbon carries " + hPhrase + ".");
    return sentences;
  }

  /** Convert walk steps into plain English prose. */
  function _describeBranch(steps, groupName, adjacency) {
    if (steps.length === 0) return "";
    const sentences = [];
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const elemName = _elementName(step.element);
      const article = _aOrAnElement(elemName);
      const bondName = BOND_NAMES[step.bondType] || "single";
      let sentence;
      if (i === 0 && steps.length === 1) {
        sentence = article.charAt(0).toUpperCase() + article.slice(1) + " " + elemName + " atom is attached to the ring";
      } else if (i === 0) {
        sentence = "From the ring, a " + bondName + " bond connects to " + article + " " + elemName + " atom";
      } else {
        sentence = "From this " + _elementName(steps[i - 1].element) + ", a " + bondName + " bond connects to " + article + " " + elemName + " atom";
      }

      // Phase 17 (KD-15): annotate every atom in the walk, not just a
      // single-step branch's terminal one. The gap was positional, not
      // elemental — a secondary amide's N–H and a methoxy CH₃ were both
      // silently dropped purely because their branch ran to two steps.
      // One annotation site per atom, so nothing is annotated twice.
      sentences.push(sentence + _hydrogenAnnotation(step, adjacency));
    }
    let result = sentences.join(". ") + ".";
    if (groupName) result += " This forms " + groupName + ".";
    return result;
  }

  /** Describe sub-branches from a branch point (vertex with 2+ unvisited neighbours). */
  function _describeSubBranches(vertexId, element, graphData, adjacency, visited) {
    const neighbours = (adjacency.get(vertexId) || []).filter(n => !visited.has(n.vertex.id));
    if (neighbours.length === 0) return "";
    const elemName = _elementName(element);
    const subDescs = [];
    for (const n of neighbours) {
      const subSteps = _walkBranch(n.vertex.id, vertexId, graphData, adjacency, visited);
      if (subSteps.length === 0) continue;
      const step = subSteps[0];
      const subElem = _elementName(step.element);
      const article = _aOrAnElement(subElem);
      const bondName = BOND_NAMES[step.bondType] || "single";
      let desc = "a " + bondName + " bond connects to " + article + " " + subElem + " atom";
      if (subSteps.length === 1) {
        desc += _hydrogenAnnotation(step, adjacency);
      }
      subDescs.push(desc);
    }
    if (subDescs.length === 0) return "";
    if (subDescs.length === 1) return "From this " + elemName + ", " + subDescs[0] + ".";
    return "From this " + elemName + ", " + subDescs.slice(0, -1).join(", ") + ", and " + subDescs[subDescs.length - 1] + ".";
  }

  // Phase 17-F54 (KD-54, KD-53): the ring groups that own two ring C=O: a cyclic imide, and an anhydride whose carbons are ring atoms.
  function _ownsTwoRingCarbonyls(group) {
    return !!group && (group.shortName === "cyclic imide" || group.shortName === "anhydride");
  }

  /**
   * Walk each ring-outward branch and emit prose. If the branch reaches a
   * recognised functional group, append "This forms …"; otherwise fall back
   * to a plain methyl / methoxy / alkyl label.
   */
  function _walkAndDescribeBranches(branches, allGroups, graphData, adjacency, ringMembers, asFused, namedSystem, rings) {
    const parts = [];
    const atomToGroup = new Map();
    for (const g of (allGroups || [])) {
      for (const a of (g.atoms || [])) atomToGroup.set(a, g);
    }
    const visitedGlobal = new Set(ringMembers);
    const ringMemberSet = new Set(ringMembers);
    const saidGroups = new Set(); // Phase 17-F153: the groups this walk has named
    let lastSharedGroup = null; // Phase 17-F165 (KD-165): the two-C=O ring group the sentence just before spoke of
    parts.saidGroups = saidGroups;

    for (let i = 0; i < branches.length; i++) {
      const br = branches[i];
      if (visitedGlobal.has(br.branchRootId)) continue;

      // Phase 9-3 (CT-4ac): intercept ring-internal C=O branches before the
      // generic walk hits them. The branch's attachment is the ring carbon
      // and the branch root is the exocyclic =O. Emit prose that preserves
      // the bond type (resolving C1 for this path) and names the motif via
      // the "This forms …" suffix, matching the existing template family.
      // The "From a … in the ring," / "From the ring," prefixes keep the
      // per-branch count machinery in sync with the HTML <li> form.
      const ringGroupAtAttach = atomToGroup.get(br.attachmentVertexId);
      if (ringGroupAtAttach &&
          (ringGroupAtAttach.shortName === "urea" || ringGroupAtAttach.shortName === "lactam" ||
           ringGroupAtAttach.shortName === "lactone" || ringGroupAtAttach.shortName === "cyclic carbonate" ||
           ringGroupAtAttach.shortName === "cyclic carbamate" || ringGroupAtAttach.shortName === "cyclic thiocarbamate" ||
           _ownsTwoRingCarbonyls(ringGroupAtAttach))) {
        const rootVertex = graphData.graph.vertices.find(v => v.id === br.branchRootId);
        if (rootVertex && _elem(rootVertex) === "O" &&
            ringGroupAtAttach.atoms.includes(br.branchRootId)) {
          // Phase 10-7 (N4): derive flank suffix from the classifier's
          // flanking[].element array rather than a fixed per-kind string.
          // Cytosine C2 has two N flanks → "N–C(=O)–N"; uracil / thymine /
          // caffeine / barbituric acid lactams have one N + one C →
          // "N–C(=O)–C". Sort amide-type N first to preserve the existing
          // urea "N–C(=O)–N" / lactam "N–C(=O)–C" ordering convention.
          const flankElements = Array.isArray(ringGroupAtAttach.flanking)
            ? ringGroupAtAttach.flanking.map(f => f && f.element).filter(Boolean)
            : [];
          let flankA = "N";
          let flankB = ringGroupAtAttach.shortName === "urea" ? "N" : "C";
          if (flankElements.length >= 2) {
            const sorted = flankElements.slice(0, 2).sort((a, b) => {
              if (a === b) return 0;
              // W107a: a ring oxygen comes next, so a lactone reads "O–C(=O)–C".
              return a === "N" ? -1 : b === "N" ? 1 : a === "O" ? -1 : b === "O" ? 1 : 0;
            });
            flankA = sorted[0];
            flankB = sorted[1];
          }
          const bondTriple = flankA + "–C(=O)–" + flankB;
          const groupSuffix = ringGroupAtAttach.shortName === "urea"
            ? "a urea linkage (" + bondTriple + ")"
            : ringGroupAtAttach.shortName === "lactone" ? "a lactone (cyclic ester, " + bondTriple + ")"
            : ringGroupAtAttach.shortName === "cyclic carbonate" ? "a cyclic carbonate (" + bondTriple + ")"
            // Phase 17-F108 (KD-108): "a cyclic carbamate (N–C(=O)–O)", "a cyclic thiocarbamate (N–C(=O)–S)".
            : ringGroupAtAttach.shortName === "cyclic carbamate" ? "a cyclic carbamate (" + bondTriple + ")"
            : ringGroupAtAttach.shortName === "cyclic thiocarbamate" ? "a cyclic thiocarbamate (" + bondTriple + ")"
            : "a lactam (cyclic amide, " + bondTriple + ")";
          visitedGlobal.add(br.branchRootId);
          const saidBefore = saidGroups.has(ringGroupAtAttach); // Phase 17-F54: the second C=O of one group
          const saidSameKind = [...saidGroups].some(g => g !== ringGroupAtAttach && g.shortName === ringGroupAtAttach.shortName); // a second imide on the molecule
          saidGroups.add(ringGroupAtAttach);
          // Phase 10-7 (N8): single intro phrase for both fused and single-ring
          // hosts. The caller's per-ring "Ring A has …" scaffold disambiguates
          // which ring the C=O sits on; the prose doesn't need to repeat that.
          // asFused still drives plainLine vs htmlBody formatting.
          // Phase 17-F54 (KD-54, KD-53): a group that owns two ring C=O is said as one group across its two branches.
          const sharedWords = ringGroupAtAttach.shortName === "cyclic imide" ? ["a cyclic imide (–CO–N–CO–)", "cyclic imide"]
            : ringGroupAtAttach.shortName === "anhydride" ? ["an anhydride group (–CO–O–CO–)", "anhydride group"] : null;
          // Phase 17-F165 (KD-165): with two such groups of one kind on the ring, "the same" is heard of the group said just before.
          // When this C=O belongs to an earlier one, the group is said by its order: "the first cyclic imide", "the second cyclic imide".
          const GROUP_ORDINALS = ["first", "second", "third", "fourth"];
          const sameKindSaid = [...saidGroups].filter(g => g.shortName === ringGroupAtAttach.shortName && _ownsTwoRingCarbonyls(g));
          const whichGroup = (sharedWords && saidBefore && sameKindSaid.length > 1 && lastSharedGroup !== ringGroupAtAttach && GROUP_ORDINALS[sameKindSaid.indexOf(ringGroupAtAttach)]) || "same";
          if (sharedWords) lastSharedGroup = ringGroupAtAttach;
          const intro = "From the ring, a double bond connects to an oxygen atom. " + (sharedWords
            ? (saidBefore ? "This is the other C=O group of the " + whichGroup + " " + sharedWords[1] + "."
              : "This is one of the two C=O groups of " + (saidSameKind ? sharedWords[0].replace(/^an? /, "another ") : sharedWords[0]) + ".")
            : "This forms " + groupSuffix + ".");
          if (asFused) {
            parts.push({ plainLine: intro, htmlBody: intro });
          } else {
            parts.push({
              plainLine: "Branch " + (parts.length + 1) + ": " + intro,
              htmlBody: intro,
            });
          }
          continue;
        }
      }

      const visited = new Set(visitedGlobal);
      const steps = _walkBranch(br.branchRootId, br.attachmentVertexId, graphData, adjacency, visited);
      if (steps.length === 0) continue;

      let associatedGroup = null;
      for (const s of steps) {
        if (atomToGroup.has(s.vertexId)) { associatedGroup = atomToGroup.get(s.vertexId); break; }
      }
      const lastStep = steps[steps.length - 1];
      const subNeighbours = (adjacency.get(lastStep.vertexId) || []).filter(n => !visited.has(n.vertex.id));
      if (!associatedGroup) {
        for (const n of subNeighbours) {
          if (atomToGroup.has(n.vertex.id)) { associatedGroup = atomToGroup.get(n.vertex.id); break; }
        }
      }

      let desc = _describeBranch(steps, null, adjacency);
      const subDesc = _describeSubBranches(lastStep.vertexId, lastStep.element, graphData, adjacency, visited);
      if (subDesc) desc = desc.replace(/\.\s*$/, ". " + subDesc);

      // 28 Nov 2026 (Phase 17-F5, KD-38): the walk stops at its first fork and
      // names only the first group it meets, so a branch such as phenylalanine's
      // (an amine and an acid either side of one carbon) lost the second.
      // Name every non-alkyl group on the branch, in seniority order. A branch
      // with one group reads as before, and a branch that holds another ring,
      // or that bridges back to the ring system at a second branch root
      // (hydrazobenzene's N–N between two rings, where the joined-rings route
      // treats both rings as the ring set), is left as it was.
      const branchAtomIds = _branchAtomIds(br.branchRootId, ringMemberSet, adjacency);
      const branchIsBridge = branches.some(o => o !== br && branchAtomIds.has(o.branchRootId));
      let branchGroupList = [];
      if (!branchIsBridge && !_branchHoldsOtherRing(branchAtomIds, graphData) &&
          !_branchHasHeldBackGroup(branchAtomIds, allGroups)) {
        const onBranch = new Set((allGroups || []).filter(g =>
          !_isAlkylShortName(g.shortName) && (g.atoms || []).length > 0 &&
          !g.atoms.some(a => ringMemberSet.has(a)) && g.atoms.some(a => branchAtomIds.has(a))
        ));
        if (associatedGroup && !_isAlkylShortName(associatedGroup.shortName)) onBranch.add(associatedGroup);
        branchGroupList = (allGroups || []).filter(g => onBranch.has(g));
      }

      // Attach a group label. Prefer a detected functional group; fall back to
      // plain hydrocarbon / methoxy naming so substituents are never silent.
      if (branchGroupList.some(g => g !== associatedGroup)) {
        // Phase 17-F150 (KD-150): "This forms" is said only of a group one of whose atoms the sentence has just named.
        // A group further along the branch gets its own sentence, so it is not heard as the atom just named.
        const namedHere = new Set(steps.map(s => s.vertexId));
        for (const n of subNeighbours) namedHere.add(n.vertex.id);
        const nearGroups = branchGroupList.filter(g => (g.atoms || []).some(a => namedHere.has(a)));
        const farGroups = branchGroupList.filter(g => !nearGroups.includes(g));
        if (nearGroups.length > 0) desc += " This forms " + _joinSideChainNames(_collapseGroupList(_orderGroupsBySeniority(nearGroups))) + ".";
        if (farGroups.length > 0) desc += " Further from the ring this branch " + (nearGroups.length > 0 ? "also has " : "has ") + _joinSideChainNames(_collapseGroupList(_orderGroupsBySeniority(farGroups))) + ".";
      } else if (associatedGroup) {
        desc += " This forms " + helpers.groupDisplayName(associatedGroup) + ".";
      } else if (steps.every(s => s.element === "C") && subNeighbours.length === 0 && _isRingLink(steps, br.attachmentVertexId, adjacency)) {
        desc += " This carbon is also bonded to another ring."; // Phase 17-B1C1 (KD-118): a link between rings is said as what it is, never as a methyl or an ethyl
      } else if (steps.length === 1 && steps[0].element === "C" && subNeighbours.length === 0) {
        desc += " This forms a methyl group (–CH₃).";
      } else if (steps.length === 2 && steps[0].element === "O" && steps[1].element === "C" && subNeighbours.length === 0) {
        desc += " This forms a methoxy group (–OCH₃).";
      } else if (steps.every(s => s.element === "C") && subNeighbours.length === 0 && steps.length >= 2) {
        const name = ALKYL_NAMES[steps.length];
        if (name) desc += " This forms " + _aOrAnElement(name) + " " + name + " group.";
      } else if (steps.every(s => s.element === "C") && steps.length >= 4) {
        desc += " This forms a hydrocarbon chain.";
      }

      for (const v of visited) visitedGlobal.add(v);
      if (branchGroupList.some(g => g !== associatedGroup)) for (const g of branchGroupList) saidGroups.add(g);
      else if (associatedGroup) saidGroups.add(associatedGroup);

      // Phase 8C-CT-3e: produce both plain-text and HTML <li> body forms.
      // plainLine keeps today's byte-identical output; htmlBody strips the
      // "Branch N:" prefix for single-ring (the <ol> marker carries the
      // number) but retains the "From a [element] atom in the ring," prefix
      // for fused/joined rings (which conveys chemistry the marker cannot).
      if (asFused) {
        const attachVertex = graphData.graph.vertices.find(v => v.id === br.attachmentVertexId);
        const elemName = _elementName(_elem(attachVertex));
        let body = desc.charAt(0).toLowerCase() + desc.slice(1);
        // Phase 11-1e (N-post10-9): when _describeBranch emits the bond-first
        // opener ("From the ring, a single bond connects to…") for a
        // multi-step branch on a fused host, its lowercased form survives the
        // prepend below and produces a double-opener ("From a carbon atom in
        // the ring, from the ring, …"). Strip the leading "from the ring, "
        // so the fused-host prefix replaces it. Atom-first openers ("A carbon
        // atom is attached to the ring…") start with the article, not "from",
        // and are unaffected.
        if (body.startsWith("from the ring, ")) {
          body = body.slice("from the ring, ".length);
        }
        // Phase 11-2b: when the named-system locant table resolves the
        // attachment atom, substitute the positional opener ("From N3 of the
        // ring, ...") for the legacy element-only opener. mapAtomToLocant
        // returns null for atoms outside the table or for named systems
        // without a locant table — fall back to the legacy prefix in that
        // case (graceful degradation per 11-2a's defensive null guard).
        const locant = (namedSystem && rings && window.MathPixChemistryLocants)
          ? window.MathPixChemistryLocants.mapAtomToLocant(
              ringMembers,
              br.attachmentVertexId,
              namedSystem,
              { graph: graphData.graph, rings })
          : null;
        const prefix = locant
          ? "From " + locant.locant + " of the ring, "
          : "From a " + elemName + " atom in the ring, ";
        const line = prefix + body;
        parts.push({ plainLine: line, htmlBody: line });
      } else {
        // Phase 12-3c (N-post11-3): when the single-ring named-system locant
        // table resolves the attachment atom, inject "From [locant] of the
        // ring," between the "Branch N: " enumeration and the lowercased
        // branch body. Mirrors the fused-host pattern at lines 673-684.
        // Per (3c-3) the "Branch N: " enumeration prefix is preserved
        // (Phase 13 is the convergence trigger for opener-style harmonisation).
        // Per (3c-2) the C=O intercept path at lines 596-606 is unchanged
        // (positionless C=O branches on cytosine/uracil/thymine/2-pyridone).
        // htmlBody mirrors the existing single-ring fallback's convention —
        // the "Branch N: " prefix is omitted because the consumer wraps
        // single-ring branches in an <ol> whose <li> markers carry the
        // number; the locant prefix reaches htmlBody so the rendered
        // <li> reads "From C4 of the ring, a nitrogen atom...".
        const locant = (namedSystem && rings && window.MathPixChemistryLocants)
          ? window.MathPixChemistryLocants.mapAtomToLocant(
              ringMembers,
              br.attachmentVertexId,
              namedSystem,
              { graph: graphData.graph, rings })
          : null;
        if (locant) {
          let body = desc.charAt(0).toLowerCase() + desc.slice(1);
          if (body.startsWith("from the ring, ")) {
            body = body.slice("from the ring, ".length);
          }
          const htmlBody = "From " + locant.locant + " of the ring, " + body;
          const plainLine = "Branch " + (parts.length + 1) + ": " + htmlBody;
          parts.push({ plainLine: plainLine, htmlBody: htmlBody });
        } else {
          parts.push({ plainLine: "Branch " + (parts.length + 1) + ": " + desc, htmlBody: desc });
        }
      }
    }
    return parts;
  }

  // =========================================================================
  // Comprehensive-tier orchestrator + chain/stereo (Step 4)
  //   _orderChainAtoms, _countStereocenters, _buildComprehensiveSections,
  //   _assembleComprehensiveDescription, _assembleComprehensiveDescriptionHTML,
  //   _escapeHtml, _finaliseDescription
  // =========================================================================

  /**
   * Phase 8C-CT-3a B6: order non-ring carbon chain atoms so ordinals can be assigned.
   * Phase 15-2b: optional anchor parameter applies IUPAC P-14.5 lowest-locant rule —
   * picks the endpoint that gives the anchor atom the lowest position. Math.min
   * endpoint tie-break preserves symmetric-canary direction (#7 tert-butanol,
   * #15 acetone) byte-identically against the legacy `Math.min(...endpoints)` start.
   */
  function _orderChainAtoms(chainAtomSet, adjacency, anchorAtomId = null) {
    const endpoints = [];
    for (const id of chainAtomSet) {
      const chainNeighbours = (adjacency.get(id) || []).filter(n => chainAtomSet.has(n.vertex.id));
      if (chainNeighbours.length <= 1) endpoints.push(id);
    }
    if (endpoints.length === 0) return Array.from(chainAtomSet);
    function walkFrom(start) {
      const order = [start];
      let prev = null, current = start;
      while (true) {
        const next = (adjacency.get(current) || []).find(
          n => chainAtomSet.has(n.vertex.id) && n.vertex.id !== prev && !order.includes(n.vertex.id),
        );
        if (!next) break;
        prev = current; current = next.vertex.id; order.push(current);
      }
      return order;
    }
    if (anchorAtomId == null || endpoints.length === 1) {
      return walkFrom(Math.min(...endpoints));
    }
    let bestOrder = null, bestPos = Infinity, bestEp = Infinity;
    for (const ep of endpoints) {
      const order = walkFrom(ep);
      const pos = order.indexOf(anchorAtomId) + 1;
      if (pos > 0 && (pos < bestPos || (pos === bestPos && ep < bestEp))) {
        bestPos = pos; bestOrder = order; bestEp = ep;
      }
    }
    return bestOrder || walkFrom(Math.min(...endpoints));
  }

  // Phase 15-2b: compute locant string ("at C{N}") for a group on the
  // IUPAC-ordered chain. Scope guard (per Step 2 side-assist refinement):
  //   (1) group must be hydroxyl — restricts emission to the chain-locant
  //       cluster (#5/#6/#7); excludes #15 acetone ketone (symmetric STD/SHORT
  //       canary) and out-of-cluster cascade groups (#8 nitrile,
  //       #12/#13/#14 amines).
  //   (2) no active stereo descriptors — when atomCIP or bondEZ is present,
  //       the 15-2a opener-prefix carries the disambiguation; an inline
  //       locant suffix would break STD/SHORT byte-identical PREFIX
  //       preservation for #1–#4 (15-2a SEAL invariant). #4 specifically
  //       exercises this branch.
  // COMP behaviour intentionally not gated by stereo — _orderChainAtoms
  // chain-direction flip is the cross-sub-stage primitive for #1/#4 COMP
  // refinement (investigation § 6.1 Sequence Option A).
  function _chainLocantSuffix(group, chain, stereoEmission, graphData, adjacency) {
    if (!chain || !chain._atomSet || chain.principalFGAnchor == null) return "";
    if (group.shortName !== "hydroxyl") return "";
    if (stereoEmission && (stereoEmission.atomCIP?.length > 0 || stereoEmission.bondEZ?.length > 0)) return "";
    const chainOrder = _orderChainAtoms(chain._atomSet, adjacency, chain.principalFGAnchor);
    const atoms = group.atoms || [];
    let attach = atoms.find(a => chain._atomSet.has(a));
    if (attach == null) {
      for (const a of atoms) {
        const cn = (adjacency.get(a) || []).find(n => chain._atomSet.has(n.vertex.id));
        if (cn) { attach = cn.vertex.id; break; }
      }
    }
    const pos = attach != null ? chainOrder.indexOf(attach) + 1 : 0;
    return pos > 0 ? " at C" + pos : "";
  }

  /** Phase 8C-CT-3a B5: count stereocenters from SMILES. Each "[C@H]" or "[C@@H]" contributes one. */
  function _countStereocenters(smiles) {
    if (!smiles || typeof smiles !== "string") return 0;
    const matches = smiles.match(/@+/g);
    return matches ? matches.length : 0;
  }

  // Phase 16-2a (KD-4): match an alkene functional group to its bond-E/Z
  // descriptor by atom set, returning the CIP code ("E"/"Z") only — a raw
  // cis/trans code (the get_stereo_tags-absent fallback) returns null so it
  // is not promoted into comprehensive prose.
  function _matchBondEZ(group, stereoEmission) {
    if (!group || !stereoEmission || !Array.isArray(stereoEmission.bondEZ)) return null;
    const atoms = group.atoms || [];
    if (atoms.length < 2) return null;
    const atomSet = new Set(atoms);
    for (const b of stereoEmission.bondEZ) {
      if (atomSet.has(b.sourceId) && atomSet.has(b.targetId)) {
        return b.code === "E" || b.code === "Z" ? b.code : null;
      }
    }
    return null;
  }

  /**
   * KD-33 (27 November 2026, F3-2): true only when EVERY carbon atom of the
   * whole molecule carries at least one implicit hydrogen. The sentence
   * "Each carbon carries implicit hydrogens." is written only then.
   *
   * @param {Object} graphData - _graphData (graph.vertices)
   * @param {Map} adjacency - _adjacency (bond info)
   * @returns {boolean}
   * @private
   */
  function _everyCarbonHasImplicitH(graphData, adjacency) {
    let carbonCount = 0;
    for (const v of graphData.graph.vertices) {
      if (_elem(v) !== "C") continue;
      carbonCount++;
      if (_implicitHydrogens("C", v.id, adjacency) === 0) return false;
    }
    return carbonCount > 0;
  }

  /**
   * KD-52 (27 November 2026, F4): true only when EVERY carbon atom of the
   * whole molecule carries exactly one implicit hydrogen. The sentence
   * "Each carbon carries one implicit hydrogen atom." is written only then.
   * Sits beside _everyCarbonHasImplicitH, whose meaning is unchanged.
   *
   * @param {Object} graphData - _graphData (graph.vertices)
   * @param {Map} adjacency - _adjacency (bond info)
   * @returns {boolean}
   * @private
   */
  function _everyCarbonHasExactlyOneImplicitH(graphData, adjacency) {
    let carbonCount = 0;
    for (const v of graphData.graph.vertices) {
      if (_elem(v) !== "C") continue;
      carbonCount++;
      if (_implicitHydrogens("C", v.id, adjacency) !== 1) return false;
    }
    return carbonCount > 0;
  }

  /**
   * Phase 8C-CT-3e: build the comprehensive description as an intermediate
   * structure so both the plain-text and HTML public APIs can consume it.
   *
   * Return shape:
   *   { singleParagraph: [strings] }                                   // chain, large molecule, unsubstituted rings
   *   { intro: [strings], branches: [{plainLine, htmlBody}], tail: [strings] }  // ring/fused/joined with branches
   *
   * Stereocentre count is NOT appended here — `_finaliseDescription`
   * handles it for the plain path, and `_assembleComprehensiveDescriptionHTML`
   * appends it to the tail paragraph.
   */
  function _buildComprehensiveSections(analysis, pubchemData) {
    analysis = _ionView(analysis);
    analysis = _ringBondView(analysis);
    // Phase 15-2c (LOCK 5): centralHeteroatom + bridgedAcyclic added.
    const { rings, functionalGroups, chain, heavyAtomCount, scaffoldType, stereoEmission,
            centralHeteroatom, bridgedAcyclic, _graphData, _adjacency } = analysis;
    // Phase 17-F105 (KD-105): a group that touches no carbon is not said to be on the carbon (all three tiers).
    const groups = _carbonSentenceGroups(analysis, functionalGroups || []);
    const opener = _buildOpener(pubchemData, stereoEmission, chain, _adjacency, _sugarName(analysis)); // Phase 15-2a: stereo-aware; 16-2a: locant-prefixed
    const intro = [];
    if (opener) intro.push(opener);

    { const carbonFree = _carbonFreeAtoms(analysis); if (carbonFree) { intro.push(...carbonFree.comp); return { singleParagraph: intro }; } }
    if (heavyAtomCount > 40) {
      intro.push("A complex molecule with " + heavyAtomCount + " heavy atoms. The structure is too large for a detailed diagram walkthrough.");
      return { singleParagraph: intro };
    }

    // Phase 15-1a: the legacy inline predicate
    //   const hasMultipleNonFusedRings = rings.length > 1 && !rings.some(r => r.isFused);
    // retired. _classifyScaffold now returns "joined-rings" for the same
    // condition (classify.js:1223+); STD/SHORT/COMP assemblers all branch on
    // scaffoldType === "joined-rings" — single source of truth, tier-
    // consistency by construction (CLAUDE.md description-engine tier
    // consistency invariant).

    if (scaffoldType === "fused-rings") {
      // Phase 17-B1C1 (KD-117): the opening describes the fused system's own rings; a further ring follows in its own sentences. With a
      // further ring in the molecule "Each ring contains ..." reads "Each fused ring contains ...", since it is said of the fused rings only.
      const furtherTail = _furtherRingSentences(rings, _graphData, _adjacency);
      const fusedHead = _describeFusedRingSystem(_fusedSystemOf(rings), _graphData, _adjacency);
      intro.push((furtherTail ? fusedHead.split("Each ring contains ").join("Each fused ring contains ") : fusedHead) + furtherTail);
      const allRingMembers = new Set();
      for (const ring of rings) for (const id of ring.memberVertexIds) allRingMembers.add(id);
      const branchPoints = _enumerateRingBranchPoints(allRingMembers, _adjacency);
      // Phase 10-8 (G21): sort by ring-index then by angle around each
      // branch's own ring centroid. Previously the fused-rings path iterated
      // branchPoints in SMILES-parser vertex order, interleaving methyls
      // and ring-internal C=O on caffeine/theobromine.
      const sortedBranchPoints = helpers.sortBranchPointsByRingAndAngle(branchPoints, rings, _graphData);
      // Phase 11-2b: derive namedSystem so the locant table can substitute
      // positional openers ("From N3 of the ring") for the legacy element-
      // only form on xanthine / purine fused systems.
      const namedSystem = _identifyFusedSystemName(_fusedSystemOf(rings), _graphData, _adjacency);
      // Phase 17 (KD-14): reorder the branch walk by cascade seniority for
      // in-cascade lists (naproxen: acid branch before methoxy branch) so COMP
      // agrees with STD/SHORT. Each branch's locant is atom-derived, not
      // walk-position-derived, so this changes only emission order. Defers on
      // the xanthine class → geometry order (and its N1/N3/N7 walk) preserved.
      const orderedBranchPoints = _orderBranchPointsBySeniority(sortedBranchPoints, groups, allRingMembers, _graphData, _adjacency);
      const branchEntries = _walkAndDescribeBranches(orderedBranchPoints, groups, _graphData, _adjacency, allRingMembers, true, namedSystem, rings);
      const substitutedPos = new Set(branchPoints.map(b => b.attachmentVertexId));
      // Phase 11-2c: forward namedSystem + rings so the tail can substitute
      // per-atom locants ("N1, and C8") for the legacy bucket prose.
      const tail = _buildImplicitHydrogenTail(allRingMembers, substitutedPos, _graphData, _adjacency, namedSystem, rings);
      if (branchEntries.length === 0 && tail.length === 0) return { singleParagraph: intro };
      return { intro, branches: branchEntries, tail };
    }

    if (scaffoldType === "joined-rings") {
      // Phase 15-1a: was `if (hasMultipleNonFusedRings)`; now branches on the
      // classifier finding directly (classify.js:1223+).
      const joined = _describeJoinedRingSystem(rings, _graphData, _adjacency);
      intro.push(joined.text);
      const allRingMembers = new Set();
      for (const ring of rings) for (const id of ring.memberVertexIds) allRingMembers.add(id);
      const branchPoints = _enumerateRingBranchPoints(allRingMembers, _adjacency);
      // Strip branches that are connections to other rings (ring-to-ring bonds)
      const substituentBranches = branchPoints.filter(b => !allRingMembers.has(b.branchRootId));
      // Phase 10-8 (G21): sort substituent branches using the shared helper
      // for symmetry with the fused-rings path. Joined-ring substrates
      // (biphenyl etc.) aren't in the audit fixture set, but respecting the
      // same ordering primitive here future-proofs.
      const sortedSubstituentBranches = helpers.sortBranchPointsByRingAndAngle(substituentBranches, rings, _graphData);
      // Phase 11-2b: joined non-fused rings (biphenyl etc.) have no locant
      // table key — pass null so mapAtomToLocant short-circuits and the
      // legacy element-only opener is preserved.
      // Phase 17 (KD-14): route through the shared seniority reorder for the
      // same tier-consistency reason as the fused path. INERT on the current
      // fixture set (no joined-ring substrate is pinned, so this is not gate-
      // verified) — kept uniform to prevent a partial landing when a joined-
      // ring fixture with an in-cascade substituent pair eventually arrives.
      const orderedSubstituentBranches = _orderBranchPointsBySeniority(sortedSubstituentBranches, groups, allRingMembers, _graphData, _adjacency);
      const branchEntries = _walkAndDescribeBranches(orderedSubstituentBranches, groups, _graphData, _adjacency, allRingMembers, true, null, rings);
      // Phase 10-2: ring-to-ring linkage atoms and exocyclic-substituent
      // attachments both count as "substituted" for tail purposes. Use the
      // full branchPoints (not the stripped list) so biphenyl's inter-ring
      // carbons are excluded from the implicit-H tally.
      const substitutedPos = new Set(branchPoints.map(b => b.attachmentVertexId));
      // Phase 15-1a (KD-2): skip _buildImplicitHydrogenTail when
      // _describeJoinedRingSystem's simple-identical-rings branch already
      // emitted the per-ring implicit-H sentence ("Each ring has N carbon
      // atoms carrying implicit hydrogens..."). For unsubstituted biphenyl
      // this prevents the duplicate trailing sentence "The remaining 10 ring
      // positions are each bonded to an implicit hydrogen atom." Substituted
      // joined-ring molecules (no current fixture; Phase 15+ carry-forward)
      // fall to the else branch in _describeJoinedRingSystem and still
      // receive their across-rings H tally via _buildImplicitHydrogenTail.
      // Phase 11-2c: joined non-fused rings have no locant table key — pass
      // null so mapAtomToLocant short-circuits and the legacy bucket prose
      // is preserved.
      const hydrogenTail = joined.coversImplicitHydrogens
        ? []
        : _buildImplicitHydrogenTail(allRingMembers, substitutedPos, _graphData, _adjacency, null, rings);
      // Phase 17-F153 (KD-153): the first ring's walk runs along the link and uses up the other ring's
      // branch, so a second group on the link went unsaid. Say, after the walk, any group it left out.
      const sayableGroups = [];
      _describeJoinedRingsJ2(rings, _graphData, _adjacency, groups, "std", sayableGroups);
      const unsaidGroups = sayableGroups.filter(g => !branchEntries.saidGroups.has(g));
      const tail = unsaidGroups.length
        ? ["It also contains " + _formatList(_alsoContainsItems(unsaidGroups, intro.concat(branchEntries.map((e) => e.plainLine)).join(" "))) + "."].concat(hydrogenTail)
        : hydrogenTail;
      if (branchEntries.length === 0 && tail.length === 0) return { singleParagraph: intro };
      return { intro, branches: branchEntries, tail };
    }

    if (scaffoldType === "central-heteroatom") {
      // Phase 15-2c (LOCK 5): acyclic central-heteroatom COMP prose.
      // Dispatches on FG element-specifier; targets per § 7 verbatim.
      // CHEMISTRY-CRITICAL invariants enforced inline:
      //   - #14 trimethylamine (subtype 3) emits NO H-bearing-N glyph;
      //     COMP explicitly says "bears no hydrogens" (curriculum-load-
      //     bearing distinction: 3° vs 1°/2° characterised partly by N–H
      //     absence — findings § 7.7).
      //   - #13 dimethylamine (subtype 2) uses (–NH–) at STD; COMP says
      //     "bears one implicit hydrogen". No (–NH₂) glyph anywhere.
      const sulphoxideGroup = groups.find(g => g.shortName === "sulfoxide");
      if (sulphoxideGroup && centralHeteroatom) {
        // § 7.3 COMP target:
        //   "The structure is a sulphoxide. The central sulphur atom is
        //    double-bonded to an oxygen and single-bonded to two methyl
        //    carbons (forming a sulphoxide group, S=O). Each methyl carbon
        //    carries three implicit hydrogens."
        const elemWord = _elementName(centralHeteroatom.element); // "sulphur"
        const subCount = centralHeteroatom.substituents.length;
        intro.push("The structure is a sulfoxide.");
        intro.push(
          "The central " + elemWord + " atom is double-bonded to an oxygen and single-bonded to " +
          _numberWord(subCount) + " methyl carbons (forming a sulfoxide group, S=O)."
        );
        intro.push("Each methyl carbon carries three implicit hydrogens.");
        return { singleParagraph: intro };
      }
      const amineGroup = groups.find(g => g.shortName === "amine" && typeof g.subtype === "number" && g.subtype >= 2);
      if (amineGroup && centralHeteroatom) {
        const subtypeName = AMINE_SUBTYPE_NAMES[amineGroup.subtype]; // "secondary amine" / "tertiary amine"
        const subCount = centralHeteroatom.substituents.length;
        const hcount = amineGroup.nHydrogenCount;
        const hPhrase = hcount === 0
          ? "no hydrogens"
          : hcount === 1
            ? "one implicit hydrogen"
            : _numberWord(hcount) + " implicit hydrogens";
        if (amineGroup.subtype === 3) {
          // § 7.7 COMP: "The structure is a tertiary amine, N(CH₃)₃. ..."
          intro.push("The structure is a " + subtypeName + ", N(CH₃)₃.");
        } else {
          // § 7.6 COMP: "The structure is a secondary amine. ..."
          intro.push("The structure is a " + subtypeName + ".");
        }
        intro.push(
          "The nitrogen atom bears " + hPhrase + " and is bonded to " +
          _numberWord(subCount) + " methyl carbons, characteristic of a " + subtypeName + "."
        );
        return { singleParagraph: intro };
      }
      // Defensive: scaffoldType claimed central-heteroatom but no centre
      // FG found — fall through to other arms (should not fire in tier-1).
    }

    if (scaffoldType === "bridged-acyclic") {
      // Phase 15-2c (LOCK 5): acyclic bridged-heteroatom COMP prose.
      // Walks leftSubstructure.atomIds in ARRAY ORDER (outermost-first per
      // _analyseBridgedAcyclic convention), then bridge, then
      // rightSubstructure.atomIds in ARRAY ORDER (innermost-first). MUST
      // NOT normalise the two arrays to match — the continuous ordinal
      // walk depends on the helper's deliberate left/right asymmetry.
      // For diethyl ether (#11): left=[C0,C1], right=[C3,C4] → "first"
      // (C0) → "second" (C1) → bridge → "third" (C3) → "fourth" (C4).
      if (bridgedAcyclic && bridgedAcyclic.leftSubstructure && bridgedAcyclic.rightSubstructure) {
        // KD-41 (F13-2): unequal or unnamed ends are not "two <left> groups"; see _describeEtherEnds.
        const etherEnds = _describeEtherEnds(analysis);
        if (etherEnds.kind !== "equal") {
          intro.push(...etherEnds.comp);
          return { singleParagraph: intro };
        }
        const left = bridgedAcyclic.leftSubstructure;
        const right = bridgedAcyclic.rightSubstructure;
        const leftLen = left.atomIds.length;
        const rightLen = right.atomIds.length;
        const leftDesc = left.descriptor || "alkyl";
        const rightDesc = right.descriptor || "alkyl";
        const bridgeElem = _elementName(bridgedAcyclic.bridgeElement);

        intro.push("The structure is an ether.");
        intro.push("Two " + leftDesc + " groups are bridged by " + _aOrAnElement(bridgeElem) + " " + bridgeElem + " atom.");
        // Left side: outermost-first walk. First sentence carries the
        // "The first <descriptor>:" prefix to mark the substructure start.
        if (leftLen >= 2) {
          intro.push(
            "The first " + leftDesc + ": the " + _ordinal(1) +
            " carbon is bonded to the " + _ordinal(2) + " carbon by a single bond."
          );
          for (let i = 1; i < leftLen - 1; i++) {
            intro.push(
              "The " + _ordinal(i + 1) + " carbon is bonded to the " +
              _ordinal(i + 2) + " carbon by a single bond."
            );
          }
        }
        // Bridge transition.
        intro.push("The " + _ordinal(leftLen) + " carbon is bonded to the bridging " + bridgeElem + ".");
        intro.push("The " + bridgeElem + " is bonded to the start of a second " + rightDesc + " group.");
        // Right side: innermost-first walk; ordinals continue from leftLen+1.
        const rightStart = leftLen + 1;
        for (let i = 0; i < rightLen - 1; i++) {
          intro.push(
            "The " + _ordinal(rightStart + i) + " carbon is bonded to the " +
            _ordinal(rightStart + i + 1) + " carbon by a single bond."
          );
        }
        // KD-33 (27 November 2026): was unconditional. Written only when every
        // carbon of the molecule carries a hydrogen.
        if (_everyCarbonHasImplicitH(_graphData, _adjacency)) intro.push("Each carbon carries implicit hydrogens.");
        return { singleParagraph: intro };
      }
    }

    if (scaffoldType === "aromatic-ring" || scaffoldType === "ring") {
      const ring = rings[0];
      const ringDesc = _describeRingTopology(ring, _graphData, _adjacency);
      const ringMembers = new Set(ring.memberVertexIds);

      if (ring.heteroatoms.length === 0) {
        const sw = SIZE_WORDS[ring.size] || String(ring.size);
        // Phase 17-F127 (KD-56's family): a ring with no named type already ends "with all six positions occupied by carbon atoms".
        intro.push("The structure is centred on " + ringDesc + (/occupied by carbon atoms$/.test(ringDesc) ? "" : ", with all " + sw + " ring positions occupied by carbon atoms") + ".");
      } else {
        intro.push("The structure is centred on " + ringDesc + ".");
      }

      // 12 Dec 2026 (Phase 17-F48, KD-48): the ring's own double and triple bonds, counted.
      const ringBondSentence = _ringBondSentence(ring, _graphData);
      if (ringBondSentence) intro.push(ringBondSentence);

      const branchPoints = _enumerateRingBranchPoints(ringMembers, _adjacency);
      if (branchPoints.length > 0) {
        // `[ring]` is a 1-element array, so ringIdx is 0 for every branch
        // and the sort degenerates to angle-only around the one ring's
        // centroid.
        const sorted = helpers.sortBranchPointsByRingAndAngle(branchPoints, [ring], _graphData);
        if (sorted.length === 2 && ring.size === 6) {
          const pattern = _detectSubstitutionPattern(ring, sorted, _graphData);
          intro.push(pattern ? "Two branches extend from the ring, " + pattern + ":" : "Two branches extend from the ring:");
        } else if (sorted.length === 1) {
          intro.push("One branch extends from the ring:");
        } else {
          const nw = helpers.numberWord(sorted.length);
          intro.push(nw.charAt(0).toUpperCase() + nw.slice(1) + " branches extend from the ring:");
        }
        // Phase 11-2b: derive namedSystem for single-ring pyrimidines
        // (uracil / thymine / cytosine etc.). The single-ring branch path
        // emits "Branch N: ..." and does not yet substitute locants — the
        // single-ring opener template change is deferred to a later
        // sub-phase. Threading namedSystem here is forward-compatible.
        // Phase 11-2d (N-post10-5): fall through to identifyPyridinonePattern
        // for 2-pyridone (pyridin-2(1H)-one) so the COMP tail-builder picks
        // up locants via the same machinery as the cytosine path.
        const namedSystemSingle = _identifyPyrimidinePattern
          ? (_identifyPyrimidinePattern(ring, _graphData, _adjacency)
             || (_identifyPyridinonePattern
                  ? _identifyPyridinonePattern(ring, _graphData, _adjacency)
                  : null))
          : null;
        // Phase 17 (KD-14): seniority-order the single-ring branch walk for
        // tier-consistency with STD/SHORT. All current single-ring fixtures are
        // out-of-cascade → the guard defers → geometry walk preserved.
        const orderedSorted = _orderBranchPointsBySeniority(sorted, groups, ringMembers, _graphData, _adjacency);
        const branchEntries = _walkAndDescribeBranches(orderedSorted, groups, _graphData, _adjacency, ringMembers, false, namedSystemSingle, [ring]);
        // Phase 17-R2: the ring positions, by number, on a five-membered heteroaromatic ring.
        const fiveRingComp = _fiveRingPositionSentences(ring, sorted, orderedSorted, _graphData, _adjacency);
        if (fiveRingComp) {
          const fiveRingLast = intro.pop();
          for (const s of fiveRingComp.intro) intro.push(s);
          intro.push(fiveRingLast.replace(/:$/, ", at " + fiveRingComp.setText + ":"));
          if (fiveRingComp.perBranch && branchEntries.length === orderedSorted.length) {
            branchEntries.forEach((e, i) => {
              let body = e.htmlBody.charAt(0).toLowerCase() + e.htmlBody.slice(1);
              if (body.startsWith("from the ring, ")) body = body.slice("from the ring, ".length);
              e.htmlBody = "At " + fiveRingComp.perBranch[i] + ", " + body;
              e.plainLine = "Branch " + (i + 1) + ": " + e.htmlBody;
            });
          }
        }
        const substitutedPos = new Set(sorted.map(b => b.attachmentVertexId));
        // Phase 11-2c: forward namedSystemSingle + [ring] so single-ring
        // pyrimidines (uracil / thymine / cytosine) get locant-bearing tail
        // prose ("N1, N3, and C8") when mapAtomToLocant resolves.
        const tail = _buildImplicitHydrogenTail(ring.memberVertexIds, substitutedPos, _graphData, _adjacency, namedSystemSingle, [ring]);
        return { intro, branches: branchEntries, tail };
      }
      // No branches — unsubstituted ring (benzene, pyrrolidine, pyridine)
      // KD-52 (27 November 2026, F4): the sentence is true only when every
      // carbon carries exactly one hydrogen (benzene, pyridine, pyrrole);
      // a saturated ring's carbons carry two, so the sentence is left out.
      if (_everyCarbonHasExactlyOneImplicitH(_graphData, _adjacency)) intro.push("Each carbon carries one implicit hydrogen atom.");
      return { singleParagraph: intro };
    }

    // Phase 17-F15 (KD-45): carbons that another atom separates.
    const runsComp = chain ? _carbonRunsSentence(analysis) : null;
    if (runsComp) {
      intro.push(...runsComp.comp);
      return { singleParagraph: intro };
    }
    if (chain) {
      // Phase 9-3 (CT-4ac): urea-molecule special case. The standalone
      // molecule H₂N–C(=O)–NH₂ currently emits three chain sentences
      // ("one-carbon chain" + amide + amine); replace with one dedicated
      // sentence naming the real motif. Signature is tight enough that
      // guanidine (3 amines, no amide), phosgene (aldehyde + halogens),
      // and carbonic acid (acid + hydroxyl) all skip this branch.
      const isUreaMolecule = chain.length === 1 &&
        heavyAtomCount === 4 &&
        groups.length === 2 &&
        groups.some(g => g.shortName === "amide" && g.shorthand === "–CONH₂") &&
        groups.some(g => g.shortName === "amine");
      if (isUreaMolecule) {
        // Phase 17 (KD-23): route urea through the shared single-carbon walk
        // with its chemistry-canonical urea-linkage label (Phase 9-3 wording).
        // The previous hard-coded COMP literal was shorter than STANDARD.
        intro.push(..._buildSingleCarbonWalk(["a urea linkage (H₂N–CO–NH₂)"], _graphData, _adjacency));
        return { singleParagraph: intro };
      }

      // Phase 10-5 (CT-4g-small): single-carbon scaffolds read oddly as "a
      // one-carbon chain". Emit "A single carbon bearing …" prose with the
      // group list (display names already carry shorthand like "–CHO" / "–OH").
      // Urea is handled by the isUreaMolecule carve-out above; guanidine,
      // formaldehyde, methanol, phosgene reach this branch.
      if (chain.length === 1) {
        if (groups.length === 0) {
          intro.push("The structure is a single carbon atom.");
        } else {
          // Phase 15-2c (LOCK 3): subtype-aware amine display for methylamine
          // (#12). Inline rather than via _groupDisplayName so guanidine /
          // urea's collapsed amine paths stay on "amine groups" (baseline).
          // Trigger: exactly one subtype-tagged amine in the group list.
          const singleSubtypeAmine = groups.length === 1
            && groups[0].shortName === "amine"
            && typeof groups[0].subtype === "number";
          if (singleSubtypeAmine) {
            const g = groups[0];
            const subWord = AMINE_SUBTYPE_NAMES[g.subtype] || "amine";
            const display = "a " + subWord + " group" + (g.shorthand ? " (" + g.shorthand + ")" : "");
            intro.push("A single carbon bearing " + helpers.formatList([display]) + ".");
          } else {
            // Phase 17 (KD-14): seniority-order the single-carbon COMP group
            // list to stay tier-consistent with the STD/SHORT single-carbon
            // paths. All current single-carbon fixtures (urea, guanidine, …)
            // are out-of-cascade → the guard defers → byte-identical.
            // Phase 17 (KD-23): the group-bearing arm routes through the
            // dedicated single-carbon walk — previously it computed STANDARD's
            // own expression, so COMP collapsed onto STD by construction.
            const orderedGroups = _orderGroupsBySeniority(groups);
            const groupLabels = helpers.collapseGroupList
              ? helpers.collapseGroupList(orderedGroups)
              : orderedGroups.map(g => helpers.groupDisplayName(g));
            intro.push(..._buildSingleCarbonWalk(groupLabels, _graphData, _adjacency));
          }
          // Phase 15-2c (LOCK 3): append H-count characterisation clause
          // for subtype-tagged amine. § 7.5 COMP for methylamine:
          //   "The nitrogen bears two implicit hydrogens, characteristic of
          //    a primary amine."
          if (singleSubtypeAmine) {
            const g = groups[0];
            const subWord = AMINE_SUBTYPE_NAMES[g.subtype];
            const hcount = g.nHydrogenCount;
            const hPhrase = hcount === 0
              ? "no implicit hydrogens"
              : hcount === 1
                ? "one implicit hydrogen"
                : _numberWord(hcount) + " implicit hydrogens";
            intro.push("The nitrogen bears " + hPhrase + ", characteristic of a " + subWord + ".");
          }
        }
        // Phase 17-A95 (KD-95): an atom no group covers is said.
        // Phase 17-F105 (KD-105): a group on a non-carbon atom is said on that atom.
        intro.push(..._offCarbonClause(analysis, OFF_CARBON_CLAUSE_TIER.ONE_CARBON));
        return { singleParagraph: intro };
      }

      // Phase 8C-CT-3a B6: describe chain atoms with ordinals so terminal-group
      // branches attach cleanly instead of introducing a phantom extra carbon.
      const chainAtomSet = new Set();
      for (const v of _graphData.graph.vertices) {
        if (_elem(v) === "C" && !(v.value?.rings?.length > 0)) chainAtomSet.add(v.id);
      }
      // Phase 15-2b: pass principal-FG anchor for IUPAC-aware endpoint pick
      // (chain-direction flip for #1/#4/#5/#6; preserves #7/#15 symmetric
      // canaries via Math.min tie-break inside _orderChainAtoms).
      const chainOrder = _orderChainAtoms(chainAtomSet, _adjacency, chain.principalFGAnchor);
      const chainWord = helpers.numberWord(chain.length);
      // Phase 17-B36 (KD-36): a branched chain says so, as STANDARD does.
      intro.push(chain.branched
        ? "The structure is a " + _branchedChainPhrase(chain) + "."
        : "The structure is " + _aSizeWord(chainWord) + "-carbon chain.");
      if (chain.length >= 2 && chainOrder.length >= 2) {
        // KD-5 fix (tail of 17-2): emit the actual bond order between the first
        // two chain carbons via BOND_NAMES instead of hard-coding "single",
        // mirroring the later chain-bond sentences (e.g. lines 775/806). A
        // 1-alkene (C=CCC) / 1-alkyne (C#CCC) now reads "double"/"triple";
        // a single first bond is unchanged.
        const firstBondN = (_adjacency.get(chainOrder[0]) || []).find(
          (n) => n.vertex.id === chainOrder[1]
        );
        const firstBondName =
          (firstBondN && BOND_NAMES[firstBondN.edge.bondType]) || "single";
        intro.push(
          "The first carbon is bonded to the second carbon by a " +
            firstBondName +
            " bond."
        );
      }

      // Phase 10-6 (G10): group functional groups by their chain attachment
      // position first, then emit one sentence per position with a collapsed
      // list. Previously this loop emitted one sentence per group, so a
      // same-carbon multi-group case produced "The first carbon bears X.
      // The first carbon bears Y." — repetitive. The grouping also lets
      // helpers.collapseGroupList pluralise same-shortName duplicates.
      const byChainIdx = new Map();
      for (const group of groups) {
        const groupAtoms = group.atoms || [];
        if (groupAtoms.length === 0) continue;
        let chainIdx = -1;
        // If the group's root atom IS a chain atom, it attaches at that position.
        if (chainAtomSet.has(groupAtoms[0])) {
          chainIdx = chainOrder.indexOf(groupAtoms[0]);
        } else {
          // Otherwise find which chain carbon the group is bonded to.
          for (const a of groupAtoms) {
            const neighbours = _adjacency.get(a) || [];
            const cn = neighbours.find(n => chainAtomSet.has(n.vertex.id) && !groupAtoms.includes(n.vertex.id));
            if (cn) { chainIdx = chainOrder.indexOf(cn.vertex.id); break; }
          }
        }
        if (!byChainIdx.has(chainIdx)) byChainIdx.set(chainIdx, []);
        byChainIdx.get(chainIdx).push(group);
      }
      // Emit in chain order; unresolved (-1) goes last as "The chain also bears …".
      const orderedKeys = [...byChainIdx.keys()].sort((a, b) => {
        if (a === -1) return 1;
        if (b === -1) return -1;
        return a - b;
      });
      for (const idx of orderedKeys) {
        const bucket = byChainIdx.get(idx);
        // Phase 15-2c (LOCK 2 / § 7.1): chemistry-accurate nitrile COMP
        // sentence — surfaces the triple-bond C≡N geometry rather than
        // generic "bears a nitrile group". For #8 propionitrile (CCC#N):
        //   "The third carbon is triple-bonded to a nitrogen atom
        //    (forming a nitrile group, –CN)."
        // Falls through to the generic "Nth carbon bears X" template when
        // the bucket is not a lone nitrile (preserves all other behaviours
        // including the #15 acetone canary "second carbon bears a ketone
        // group (C=O)" emission).
        if (bucket.length === 1 && bucket[0].shortName === "nitrile" && idx >= 0) {
          intro.push(
            "The " + _ordinal(idx + 1) + " carbon is triple-bonded to a nitrogen atom" +
            " (forming a nitrile group, –CN)."
          );
          continue;
        }
        // Phase 16-2a (KD-4, lock 5): a stereo-defined C=C surfaces its
        // CIP (E)/(Z) descriptor inline at the double-bond mention — the
        // COMP render site tier-consistent with the opener prefix. Only a
        // CIP-resolved code is promoted (raw cis/trans is not surfaced in
        // COMP prose); falls through to the generic template otherwise, so
        // builds without get_stereo_tags keep the plain sentence.
        if (bucket.length === 1 && bucket[0].shortName === "alkene" && idx >= 0) {
          const ez = _matchBondEZ(bucket[0], stereoEmission);
          if (ez === "E" || ez === "Z") {
            // Article by spoken letter sound: "an (E)" (ee), "a (Z)" (zed).
            const article = ez === "E" ? "an" : "a";
            intro.push(
              "The " + _ordinal(idx + 1) + " carbon bears " + article + " (" + ez +
              ")-configured carbon-carbon double bond (C=C)."
            );
            continue;
          }
        }
        // Phase 17 (KD-14) tier-audit exemption: `bucket` holds only the groups
        // sharing ONE chain carbon, so it is deliberately NOT routed through
        // _orderGroupsBySeniority (which orders across the whole chain and would
        // fight the positional walk). This is the documented exemption cited in
        // CLAUDE.md's tier-consistency invariant. It is safe for the CURRENT
        // fixture set, NOT unconditionally:
        //   - Every in-scope bucket is single-group (cysteamine's thiol and
        //     amine land on separate carbons → two single-group buckets), so
        //     no bucket collapse ever orders ≥2 groups.
        //   - Intra-bucket order is classifier order (_collapseGroupList emits
        //     first-seen order), with no seniority sort; and the across-carbon
        //     order is chain.principalFGAnchor's C1 anchor THEN positional —
        //     i.e. NOT full cascade seniority beyond C1.
        // Two latent shapes this exemption does not cover (no fixture exercises
        // either today; both are out of KD-14's cysteamine+naproxen scope —
        // recon § 2.2 R2): a ≥2-group bucket from a geminal in-cascade pair on
        // one chain carbon, e.g. 1-aminoethan-1-ol CC(O)N (hydroxyl+amine on
        // C1), and the positional tail beyond C1, e.g. serine (COMP amine@C2
        // before hydroxyl@C3 though hydroxyl is senior). If a fixture of either
        // shape lands, this site must be revisited alongside the R2 regime.
        const items = helpers.collapseGroupList
          ? helpers.collapseGroupList(bucket)
          : bucket.map(g => helpers.groupDisplayName(g));
        const list = helpers.formatList(items);
        if (idx >= 0) {
          intro.push("The " + _ordinal(idx + 1) + " carbon bears " + list + ".");
        } else {
          intro.push("The chain also bears " + list + ".");
        }
      }
      // Phase 9-2 (G11): only emit when at least one chain carbon actually
      // has implicit H. Urea, guanidine, phosgene, carbonic acid all have a
      // central C with no implicit H, so the unconditional claim was false.
      // chainAtomSet members are already filtered to element "C" at build time.
      // KD-33 (27 November 2026, F3-2): "at least one chain carbon" was too weak
      // (acetone, alanine, tert-butanol, propionitrile each have a hydrogen-free
      // carbon). Now every carbon of the whole molecule must carry one.
      // Phase 17-A95 (KD-95): an atom no group covers is said, before the hydrogen sentence.
      // Phase 17-F105 (KD-105): a group on a non-carbon atom is said on that atom.
      intro.push(..._offCarbonClause(analysis, OFF_CARBON_CLAUSE_TIER.CHAIN_WALK));
      if (_everyCarbonHasImplicitH(_graphData, _adjacency)) intro.push("Each carbon carries implicit hydrogens.");
      return { singleParagraph: intro };
    }

    return { singleParagraph: intro };
  }

  function _assembleComprehensiveDescription(analysis, pubchemData, smiles) {
    const sections = _buildComprehensiveSections(analysis, pubchemData);
    const ionSentence = _ionSentence(analysis);
    if (sections.singleParagraph) return _finaliseDescription(ionSentence && sections.singleParagraph.length ? [...sections.singleParagraph, ionSentence] : sections.singleParagraph, smiles);
    const flat = [
      ...sections.intro,
      ...sections.branches.map(b => b.plainLine),
      ...sections.tail,
      ...(ionSentence ? [ionSentence] : []),
    ];
    return _finaliseDescription(flat, smiles);
  }

  /**
   * Phase 8C-CT-3e: HTML form — `<p>` intro + `<ol>` branches + `<p>` tail
   * for ring / fused-ring / joined-ring scaffolds with at least one branch.
   * Everything else returns a single `<p>` wrapping the plain-text output.
   *
   * Defence: `<li>` bodies are built via `document.createElement` +
   * `textContent` (masterplan § 4e) so any future engine additions cannot
   * inject markup. The `<p>` wrappers escape via `_escapeHtml` (order:
   * `&` first, then `<`, `>`, `"`, `'`).
   */
  function _assembleComprehensiveDescriptionHTML(analysis, pubchemData, smiles) {
    const sections = _buildComprehensiveSections(analysis, pubchemData);

    const ionSentence = _ionSentence(analysis);
    if (sections.singleParagraph) {
      const plain = _finaliseDescription(ionSentence && sections.singleParagraph.length ? [...sections.singleParagraph, ionSentence] : sections.singleParagraph, smiles);
      return plain ? "<p>" + _escapeHtml(plain) + "</p>" : "";
    }

    const stereoCount = _countStereocenters(smiles);
    const tail = sections.tail.slice();
    if (ionSentence) tail.push(ionSentence);
    if (stereoCount > 0) {
      tail.push("Contains " + helpers.numberWord(stereoCount) +
        " defined stereocenter" + (stereoCount !== 1 ? "s" : "") + ".");
    }

    const html = [];
    if (sections.intro.length > 0) {
      html.push("<p>" + _escapeHtml(sections.intro.join(" ")) + "</p>");
    }
    if (sections.branches.length > 0) {
      html.push("<ol>");
      for (const b of sections.branches) {
        if (typeof document !== "undefined" && document.createElement) {
          const li = document.createElement("li");
          li.textContent = b.htmlBody;
          html.push(li.outerHTML);
        } else {
          html.push("<li>" + _escapeHtml(b.htmlBody) + "</li>");
        }
      }
      html.push("</ol>");
    }
    if (tail.length > 0) {
      html.push("<p>" + _escapeHtml(tail.join(" ")) + "</p>");
    }
    return html.join("");
  }

  /** Phase 8C-CT-3e: minimal entity-escape for safe interpolation into `<p>` bodies. */
  function _escapeHtml(str) {
    if (typeof str !== "string") return "";
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /** Phase 8C-CT-3a B5: append stereocenter count and final cleanup. */
  function _finaliseDescription(parts, smiles) {
    const stereoCount = _countStereocenters(smiles);
    if (stereoCount > 0) {
      parts.push("Contains " + helpers.numberWord(stereoCount) + " defined stereocenter" + (stereoCount !== 1 ? "s" : "") + ".");
    }
    return parts.join(" ").replace(/\.\./g, ".").trim();
  }

  // =========================================================================
  // Standard-tier prose helpers (Step 5)
  //   _aOrAn, _aOrAnWord, _aOrAnWordCapitalised,
  //   _numberWord, _isAlkylShortName, _alkylArticle,
  //   _groupDisplayName, _shortGroupName, _formatList,
  //   _collapseGroupList, _collapseGroupListShort,
  //   _partitionAlkylGroups, _buildAlkylScaffoldClause,
  //   _toAriaText, _sortBranchPointsByRingAndAngle
  //   Plus deferred constants from Step 1: ELEMENT_NAMES,
  //   FUSED_SYSTEM_SYSTEMATIC, ALKYL_VOWEL_SOUND_PREFIXES.
  // =========================================================================

  /**
   * Phase 10-8 (CT-4f-order): shared branch ordering primitive used by both
   * tiers. Sorts ring-branch points primarily by the index of the ring their
   * attachment atom belongs to, secondarily by a within-ring ordering key.
   *
   * Phase 12-2b: the ordering key is angular position around the ring's
   * centroid when 2D coordinates are available (SmilesDrawer-era graph), and
   * falls back to the ring-member traversal index when they aren't (RDKit-
   * translated graph carries topology only — no `vertex.position`). Both keys
   * produce a deterministic cyclic ordering; under RDKit the diffs vs the
   * angular order are part of the harness gate triage.
   *
   * For single-ring inputs `ringIdx` is 0 for every branch and the sort
   * degenerates to within-ring-only. For fused-ring inputs, branches group
   * by ring before the within-ring key applies, which eliminates the
   * interleaved methyl/C=O sequences seen on caffeine and theobromine pre-10-8.
   *
   * Fallback: a branch whose attachmentVertexId is not in any supplied
   * ring (shouldn't happen for real ring substrates, but defensive) gets
   * ringIdx = Infinity and sorts to the end rather than throwing.
   *
   * Both tiers consume this via internals.helpers.sortBranchPointsByRingAndAngle.
   *
   * @param {Array<{attachmentVertexId:number, branchRootId:number, bondType:string}>} branchPoints
   * @param {Array<{memberVertexIds:number[]}>} rings - ring objects to sort against
   * @param {Object} graphData - { graph: { vertices: [{id, position?:{x,y}}, ...] } }
   * @returns {Array} new sorted array (does not mutate input)
   * @private
   */
  function _sortBranchPointsByRingAndAngle(branchPoints, rings, graphData) {
    if (!Array.isArray(branchPoints) || branchPoints.length <= 1) return branchPoints;
    if (!Array.isArray(rings) || rings.length === 0 || !graphData?.graph?.vertices) {
      return branchPoints;
    }
    const decorated = branchPoints.map((bp, inputIdx) => {
      const ringIdx = rings.findIndex(
        r => Array.isArray(r?.memberVertexIds) && r.memberVertexIds.includes(bp.attachmentVertexId),
      );
      let secondaryKey = 0;
      if (ringIdx >= 0) {
        const ring = rings[ringIdx];
        const ringVertices = ring.memberVertexIds
          .map(id => graphData.graph.vertices.find(v => v.id === id))
          .filter(Boolean);
        const attachVertex = graphData.graph.vertices.find(v => v.id === bp.attachmentVertexId);
        const haveCoords =
          ringVertices.length > 0 &&
          ringVertices.every(v => v && v.position) &&
          attachVertex &&
          attachVertex.position;
        if (haveCoords) {
          const cx = ringVertices.reduce((s, v) => s + v.position.x, 0) / ringVertices.length;
          const cy = ringVertices.reduce((s, v) => s + v.position.y, 0) / ringVertices.length;
          secondaryKey = Math.atan2(
            attachVertex.position.y - cy,
            attachVertex.position.x - cx,
          );
        } else {
          // Phase 12-2b: positions absent (RDKit pipeline) — fall back to the
          // attachment atom's index in the ring's member list. This is a
          // topology-only deterministic ordering; both pipelines emit ring
          // members in stable atom-index order so the result is reproducible.
          secondaryKey = ring.memberVertexIds.indexOf(bp.attachmentVertexId);
        }
      }
      return { bp, ringIdx: ringIdx >= 0 ? ringIdx : Infinity, secondaryKey, inputIdx };
    });
    decorated.sort((a, b) => {
      if (a.ringIdx !== b.ringIdx) return a.ringIdx - b.ringIdx;
      if (a.secondaryKey !== b.secondaryKey) return a.secondaryKey - b.secondaryKey;
      return a.inputIdx - b.inputIdx;
    });
    return decorated.map(d => d.bp);
  }

  /**
   * Return "A" or "An" for a number, based on English vowel-sound rules.
   * Relevant range for atom counts: 1–40 (>40 hits complexity cutoff).
   * "An" is needed for 8 ("eight"), 11 ("eleven"), 18 ("eighteen"), 80–89 ("eighty-x").
   * @param {number} n
   * @returns {string} "A" or "An"
   * @private
   */
  function _aOrAn(n) {
    if (n === 8 || n === 11 || n === 18 || n === 80 || (n >= 81 && n <= 89)) return "An";
    return "A";
  }

  /**
   * Phase 17-5b (KD-29): indefinite article for a WORD, by first letter.
   *
   * The ring-noun sites hard-coded "A "/"a ", which read "A imidazole ring"
   * once the classifier began naming vowel-initial rings. `_aOrAn` above is
   * number-keyed and does not fit; `_aOrAnElement` carries the same first-letter
   * rule but is contracted to element names, so this is its ring-noun sibling.
   *
   * @param {string} word - the noun the article precedes
   * @returns {string} "a" or "an"
   * @private
   */
  function _aOrAnWord(word) { return /^([aeiou]|8(?![0-9])|11(?![0-9])|18(?![0-9]))/i.test(word) ? "an" : "a"; }

  /**
   * Sentence-initial form of `_aOrAnWord`, derived from it so one rule governs.
   *
   * @param {string} word - the noun the article precedes
   * @returns {string} "A" or "An"
   * @private
   */
  function _aOrAnWordCapitalised(word) { return _aOrAnWord(word) === "an" ? "An" : "A"; }

  // Phase 17-F127 (KD-127, KD-30): a size word with its article, "an eight-membered ring", "an eight-carbon chain".
  // "one" starts with a vowel letter and a consonant sound: "a one-carbon chain".
  function _aSizeWord(word) { return (word === "one" ? "a" : _aOrAnWord(word)) + " " + word; }
  function _aSizeWordCapitalised(word) { return "A" + _aSizeWord(word).slice(1); }

  /**
   * Convert a number (1–8) to its English word; 9+ returns the digit string.
   * @param {number} n
   * @returns {string}
   * @private
   */
  function _numberWord(n) {
    const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight"];
    return n < words.length ? words[n] : String(n);
  }

  /**
   * Phase 10-3: is this shortName one of the bare-alkyl substituent labels
   * (methyl, ethyl, … with optional "N-" / "O-" / "S-" prefix)?
   * Callers use this to partition alkyls out of the generic functional-group
   * list so they can join the scaffold sentence instead.
   * @param {string} shortName
   * @returns {boolean}
   * @private
   */
  function _isAlkylShortName(shortName) {
    if (!shortName) return false;
    const dashIdx = shortName.indexOf("-");
    const base = dashIdx === 1 ? shortName.slice(2) : shortName;
    return ALKYL_BASE_SET.has(base);
  }

  /**
   * Phase 10-3: pick "a" / "an" for an alkyl-style shortName. Covers the bare
   * base names ("ethyl" vowel-initial; "methyl"/"propyl" consonant-initial)
   * and prefix variants where the prefix letter is pronounced as a vowel
   * sound ("N-methyl" → "en" → "an N-methyl").
   * @param {string} shortName
   * @returns {string} "a" or "an"
   * @private
   */
  function _alkylArticle(shortName) {
    if (!shortName) return "a";
    if (shortName.length >= 2 && shortName[1] === "-") {
      return ALKYL_VOWEL_SOUND_PREFIXES.has(shortName[0]) ? "an" : "a";
    }
    return /^[aeiouAEIOU]/.test(shortName) ? "an" : "a";
  }

  /**
   * Map a functional-group object to a human-readable English phrase.
   * @param {Object} group - { name, shortName, atoms, attachmentVertexId }
   * @returns {string} e.g. "a carboxylic acid group (–COOH)"
   * @private
   */
  function _groupDisplayName(group) {
    if (group && group._ionDisplay) return group._ionDisplay.std;
    if (_isHydroxylOnNitrogen(group)) return "a hydroxyl group on " + group.onNitrogenWord + " nitrogen (–OH)"; // Phase 17-F160 (KD-160)
    if (group && group.subtype === "ring" && _RING_ESTER_WORDS[group.shortName]) return _RING_ESTER_WORDS[group.shortName]; // Phase 17-F134 (KD-134)
    if (group && group.shortName === "sulfonamide" && group.subtype === "ring") return "a cyclic sulfonamide group"; // Phase 17-F131 (KD-131)
    const names = {
      acid: "a carboxylic acid group",
      ester: "an ester group",
      amide: "an amide group",
      "secondary amide": "a secondary amide group",
      "tertiary amide": "a tertiary amide group",
      imide: "an imide group", // Phase 17-F164 (KD-164): outside a ring
      // Phase 9-3 (CT-4ac): ring-internal carbonyl labels. Urea carries no
      // shorthand (the motif is a bridge, not a terminal substituent) so
      // _groupDisplayName returns "a urea linkage" with no parenthetical.
      // Lactam uses shorthand "cyclic amide" → "a lactam (cyclic amide)".
      urea: "a urea linkage",
      lactam: "a lactam",
      lactone: "a lactone",
      "cyclic carbonate": "a cyclic carbonate",
      "cyclic carbamate": "a cyclic carbamate", // Phase 17-F108 (KD-108)
      "cyclic imide": "a cyclic imide", // Phase 17-F54 (KD-54)
      carbamate: "a carbamate group", // Phase 17-F50 (KD-50): outside a ring
      "trimethylsilyl ether": "a trimethylsilyl ether group", // Phase 17-F147 (KD-147)
      "silyl ether": "a silyl ether group",
      "carbamic acid": "a carbamic acid group",
      "cyclic thiocarbamate": "a cyclic thiocarbamate",
      thioester: "a thioester group",
      isocyanate: "an isocyanate group",
      ketone: "a ketone group",
      aldehyde: "an aldehyde group",
      hydroxyl: "a hydroxyl group",
      amine: "an amine group",
      nitrile: "a nitrile group",
      // Phase 16-3 (KD-9): imine. Explicit entry required — the generic
      // fallback ("a " + shortName) emits the ungrammatical "a imine group".
      // Carries the "=N–" shorthand via the parenthetical mechanism (COMP/STD).
      imine: "an imine group",
      alkene: "a carbon-carbon double bond",
      alkyne: "a carbon-carbon triple bond",
      sulfonamide: "a sulfonamide group",
      "sulfonyl hydrazide": "a sulfonyl hydrazide group",
      "sulfonyl isocyanate": "a sulfonyl isocyanate group",
      "sulfonyl isothiocyanate": "a sulfonyl isothiocyanate group",
      "N-sulfonyl imine": "an N-sulfonyl imine group",
      "N-acyl imine": "an N-acyl imine group", // Phase 17-F166 (KD-166)
      hydrazide: "a hydrazide group",
      hydrazine: "a hydrazine group",
      "sulfonyl hydrazone": "a sulfonyl hydrazone group",
      nitrate: "a nitrate group",
      isocyanide: "an isocyanide group",
      "sulfonic acid": "a sulfonic acid group",
      "sulfonate ester": "a sulfonate ester group", // Phase 17-F134 (KD-134)
      "sulfate ester": "a sulfate ester group",
      "hydrogen sulfate": "a hydrogen sulfate group", // Phase 17-F99 (KD-99)
      "sulfamic acid": "a sulfamic acid group", // Phase 17-F167 (KD-167)
      sulfamate: "a sulfamate group",
      // Phase 15-2c (LOCK 2): new tier-1 FG entries. Subtype-aware "primary
      // amine" / "secondary amine" / "tertiary amine" prose is composed
      // INLINE at the prose dispatch sites (simple-molecule shortcut,
      // central-heteroatom dispatch arm) — NOT here — so guanidine/urea's
      // subtype=1 amines continue to read as plain "amine groups" via
      // _collapseGroupList per the corrected migration baseline (f91362e).
      thiol: "a thiol group",
      thioether: "a thioether group", // Phase 17-F42b (KD-42)
      sulfone: "a sulfone group",
      disulfide: "a disulfide group",
      sulfoxide: "a sulfoxide group",
      ether: "an ether group",
      // Phase 17-4a: the five names 17-4b's catalogue rows will emit, landed
      // ahead of the rows so no row ever emits through the article fallback.
      // "an acid chloride" / "an anhydride" / "an azide" are the three the
      // recon measured the fallback mis-articling as "a acid chloride" etc.
      // Shorthands travel on the catalogue ROW (group.shorthand), not here,
      // and are appended below — 17-4b supplies –COCl, –CO–O–CO–, –NO₂, =N₂
      // and –N₃ respectively. INERT until those rows land.
      "acid chloride": "an acid chloride group",
      anhydride: "an anhydride group",
      nitro: "a nitro group",
      diazo: "a diazo group",
      azide: "an azide group",
      nitroso: "a nitroso group", // Phase 17-F122 (KD-122)
      diazonium: "a diazonium group",
    };
    let baseName;
    if (group.shortName === "halogen") {
      baseName = "a " + group.name;
    } else if (names[group.shortName]) {
      baseName = names[group.shortName];
    } else if (_isAlkylShortName(group.shortName)) {
      // Phase 10-3: alkyl ring substituents — "a methyl group", "an ethyl
      // group", "an N-methyl group", etc. Article picked from the shortName's
      // first letter (or prefix) rather than hardcoded mappings.
      baseName = _alkylArticle(group.shortName) + " " + group.shortName + " group";
    } else {
      // Phase 17-4a: pick the article from the name's first letter rather than
      // hardcoding "a", which mis-emitted "a ester"-shaped prose for any name
      // with no map entry. Reuses _alkylArticle rather than adding a second
      // mechanism — its rule is purely orthographic (vowel-initial, or a
      // one-character prefix whose letter is pronounced as a vowel), with
      // nothing alkyl-specific in it. Fixes the CLASS of defect, not the five
      // instances. NO-OP OVER THE MEASURED CORPUS ONLY: every one of the 13
      // out-of-cascade shortNames has a map entry, so nothing reaches here
      // today — but a molecule outside the fixture set still could.
      baseName = _alkylArticle(group.shortName) + " " + group.shortName + " group";
    }
    // Phase 8C-4: append shorthand formula when available
    if (group.shorthand) {
      return baseName + " (" + group.shorthand + ")";
    }
    return baseName;
  }

  /**
   * Return a group's display name without shorthand notation.
   * Used by the short description tier for brevity.
   * @param {Object} group - functional group object
   * @returns {string} e.g. "a carboxylic acid" (not "a carboxylic acid group (–COOH)")
   * @private
   */
  function _shortGroupName(group) {
    if (group && group._ionDisplay) return group._ionDisplay.short;
    if (_isHydroxylOnNitrogen(group)) return "a hydroxyl group on " + group.onNitrogenWord + " nitrogen"; // Phase 17-F160 (KD-160)
    if (group && group.subtype === "ring" && _RING_ESTER_WORDS[group.shortName]) return _RING_ESTER_WORDS[group.shortName]; // Phase 17-F134 (KD-134)
    if (group && group.shortName === "sulfonamide" && group.subtype === "ring") return "a cyclic sulfonamide"; // Phase 17-F131 (KD-131)
    const names = {
      acid: "a carboxylic acid",
      ester: "an ester",
      amide: "an amide",
      "secondary amide": "an amide",
      "tertiary amide": "an amide",
      imide: "an imide", // Phase 17-F164 (KD-164): outside a ring
      // Phase 9-3 (CT-4ac): ring-internal carbonyl short labels for alt text
      urea: "a urea linkage",
      lactam: "a lactam",
      lactone: "a lactone",
      "cyclic carbonate": "a cyclic carbonate",
      "cyclic carbamate": "a cyclic carbamate", // Phase 17-F108 (KD-108)
      "cyclic imide": "a cyclic imide", // Phase 17-F54 (KD-54)
      carbamate: "a carbamate group", // Phase 17-F50 (KD-50): outside a ring
      "trimethylsilyl ether": "a trimethylsilyl ether group", // Phase 17-F147 (KD-147)
      "silyl ether": "a silyl ether group",
      "carbamic acid": "a carbamic acid group",
      "cyclic thiocarbamate": "a cyclic thiocarbamate",
      thioester: "a thioester",
      isocyanate: "an isocyanate",
      ketone: "a ketone",
      aldehyde: "an aldehyde",
      hydroxyl: "a hydroxyl group",
      // Phase 11-1f (N-post10-10): explicit "group"-suffixed entry so the
      // collapse pluralisation rule produces "methoxy groups" on veratrole
      // rather than the ugly bare-"s" form "methoxys". Mirrors hydroxyl's
      // precedent — the SHORT tier intentionally mixes "group"-suffixed
      // and bare labels (see block comment at ~line 1263).
      methoxy: "a methoxy group",
      amine: "an amine",
      nitrile: "a nitrile",
      // Phase 16-3 (KD-9): imine SHORT entry. Drops the shorthand per the
      // SHORT convention; "an" article (fallback would mis-emit "a imine").
      imine: "an imine",
      alkene: "a double bond",
      alkyne: "a triple bond",
      sulfonamide: "a sulfonamide",
      "sulfonyl hydrazide": "a sulfonyl hydrazide",
      "sulfonyl isocyanate": "a sulfonyl isocyanate",
      "sulfonyl isothiocyanate": "a sulfonyl isothiocyanate",
      "N-sulfonyl imine": "an N-sulfonyl imine",
      "N-acyl imine": "an N-acyl imine", // Phase 17-F166 (KD-166)
      hydrazide: "a hydrazide",
      hydrazine: "a hydrazine",
      "sulfonyl hydrazone": "a sulfonyl hydrazone",
      nitrate: "a nitrate group",
      isocyanide: "an isocyanide",
      "sulfonic acid": "a sulfonic acid",
      "sulfonate ester": "a sulfonate ester", // Phase 17-F134 (KD-134)
      "sulfate ester": "a sulfate ester",
      "hydrogen sulfate": "a hydrogen sulfate group", // Phase 17-F99 (KD-99)
      "sulfamic acid": "a sulfamic acid group", // Phase 17-F167 (KD-167)
      sulfamate: "a sulfamate",
      // Phase 15-2c (LOCK 2): new tier-1 SHORT entries. "an ether" article
      // explicit (fallback "a " + shortName would mis-emit "a ether").
      // Subtype-aware amine SHORT is inlined at the chain branch single-
      // group case — NOT here — for the same reason as _groupDisplayName.
      thiol: "a thiol",
      thioether: "a thioether", // Phase 17-F42b (KD-42)
      sulfone: "a sulfone",
      disulfide: "a disulfide",
      sulfoxide: "a sulfoxide",
      ether: "an ether",
      // Phase 17-4a: SHORT twins of the _groupDisplayName entries above, per
      // the tier-consistency invariant (AGENTS.md § Description-engine tier
      // consistency) — separate maps, both need the entry. Shorthand dropped
      // per the SHORT convention. "nitro" and "diazo" keep the "group" suffix
      // because they are ADJECTIVAL: the collapse pluralises by appending "s",
      // so a bare label would emit the recon-measured "two nitros" / "two
      // diazos" rather than "two nitro groups". Same reason hydroxyl and
      // methoxy carry it. INERT until 17-4b's rows land.
      "acid chloride": "an acid chloride",
      anhydride: "an anhydride",
      nitro: "a nitro group",
      diazo: "a diazo group",
      azide: "an azide",
      nitroso: "a nitroso group", // Phase 17-F122 (KD-122): "group" kept, as for nitro, so two read "two nitroso groups"
      diazonium: "a diazonium group",
    };
    if (group.shortName === "halogen") {
      return "a halogen" + (group.shorthand ? " (" + group.shorthand + ")" : "");
    }
    if (names[group.shortName]) return names[group.shortName];
    // Phase 10-3: bare alkyl substituents — keep the "group" suffix so the
    // phrasing reads naturally alongside "a hydroxyl group" (the short tier
    // already mixes "group"-suffixed and bare labels).
    if (_isAlkylShortName(group.shortName)) {
      return _alkylArticle(group.shortName) + " " + group.shortName + " group";
    }
    // Phase 17-4a: SHORT twin of the _groupDisplayName article fallback — same
    // reuse of _alkylArticle, same bound. No-op over the measured corpus only.
    return _alkylArticle(group.shortName) + " " + group.shortName;
  }

  /**
   * Format a list of display-name strings into an English list with Oxford comma.
   * @param {string[]} items
   * @returns {string}
   * @private
   */
  function _formatList(items) {
    if (items.length === 0) return "";
    if (items.length === 1) return items[0];
    if (items.length === 2) return items[0] + ", and " + items[1];
    return items.slice(0, -1).join(", ") + ", and " + items[items.length - 1];
  }

  // 1 Dec 2026 (Phase 17-F12-2): the key a group is counted under by the two
  // collapse helpers below. Halogens of different elements are different
  // groups, so a halogen is keyed by its shorthand ("–F", "–Cl"), which
  // carries the element; every other group keeps its shortName.
  // Phase 17-F160 (KD-160): a hydroxyl group whose oxygen sits on a nitrogen says so; it is counted apart from one on a carbon.
  function _isHydroxylOnNitrogen(g) { return !!(g && g.shortName === "hydroxyl" && g.subtype === "on-nitrogen" && g.onNitrogenWord); }
  // Where the sentence already names the nitrogen as the atom that carries the group, the plain words are said.
  function _plainHydroxyl(g) { return _isHydroxylOnNitrogen(g) ? { ...g, subtype: undefined, onNitrogenWord: undefined } : g; }
  // Two or more of them: "two hydroxyl groups on nitrogen", true whether they share a nitrogen or not.
  function _hydroxylOnNitrogenPlural(base) { return /^hydroxyl group on (the|a) nitrogen/.test(base) ? base.replace(/^hydroxyl group on (the|a) nitrogen/, "hydroxyl groups on nitrogen") : null; }

  function _collapseKey(g) {
    if (_isHydroxylOnNitrogen(g)) return "hydroxyl-on-nitrogen";
    if (g.subtype === "ring" && _RING_ESTER_WORDS[g.shortName]) return g.shortName + "-ring"; // Phase 17-F134 (KD-134): a ring ester is not counted with a chain one
    if (g.shortName === "sulfonamide" && g.subtype === "ring") return "sulfonamide-ring"; // Phase 17-F131 (KD-131): a ring sulfonamide is not counted with a chain one
    return g.shortName === "halogen" ? "halogen" + (g.shorthand || "") : g.shortName;
  }

  /**
   * Phase 10-6 (CT-4g-collapse): collapse a list of functional-group objects
   * into an Oxford-comma-ready array of display-name strings, pluralising
   * duplicates keyed by shortName. Replaces the open-coded countByShort /
   * seen-Set pattern that was duplicated between the fused-rings branch of
   * _assembleDescription and the standard-tier chain branch; now called from
   * both of those plus the single-ring branch (N6), the comprehensive-tier
   * chain branch (G10), and Phase 10-5's single-carbon branch.
   *
   * Pluralisation preserves the shorthand parenthetical as the fused-rings
   * reference implementation did: " (" is replaced with "s (", so a
   * "lactam (cyclic amide)" becomes "lactams (cyclic amide)" — the outer
   * English label pluralises, the parenthetical shorthand stays singular.
   * Emits counts in the order groups are first seen so caller-chosen
   * ordering (e.g. branch ring-order) is preserved.
   *
   * @param {Object[]} groups  array of { name, shortName, shorthand, … }
   * @returns {string[]}       Oxford-comma-ready list of display names
   * @private
   */
  // Phase 17-F127 (the owner's ruling, 23 December 2026): the items of an "It also contains …" sentence that follows a walk.
  // A group whose words the walk has already said is "a second ketone group (C=O)", "a third …", or "two more ketone groups (C=O)".
  // It is counted from the text the listener has heard, never from a list; where that text holds a plural the item is left as it was.
  function _alsoContainsItems(unsaid, heardText) {
    const ordered = _orderGroupsBySeniority(unsaid);
    const keys = [];
    for (const g of ordered) if (!keys.includes(_collapseKey(g))) keys.push(_collapseKey(g));
    const out = [];
    for (const key of keys) {
      const same = ordered.filter((g) => _collapseKey(g) === key);
      for (const phrase of _collapseGroupList(same)) {
        const noun = _groupDisplayName(same[0]).replace(/ \(.*$/, "");
        const heard = heardText.split(noun + " ").length + heardText.split(noun + ".").length - 2;
        const again = heard > 0 && heard < 10 && !heardText.includes(noun.replace(/^an? /, "") + "s");
        if (!again) out.push(phrase);
        else if (same.length === 1) out.push(phrase.replace(/^an? /, "a " + _ordinal(heard + 1) + " "));
        else out.push(phrase.replace(" ", " more "));
      }
    }
    return out;
  }

  function _collapseGroupList(groups) {
    if (!groups || groups.length === 0) return [];
    // Phase 17-F54 (KD-54, KD-53): a one-ring molecule lists a cyclic imide or a ring anhydride once for each of its two C=O (two branch
    // points, one group; the two entries share one atoms list). They are one item, and it says that it is two C=O groups.
    const firstOfPair = new Set();
    const pairedAtoms = new Set();
    groups = groups.filter((g) => {
      if (!_ownsTwoRingCarbonyls(g) || !Array.isArray(g.atoms)) return true;
      if (firstOfPair.has(g.atoms)) { pairedAtoms.add(g.atoms); return false; }
      firstOfPair.add(g.atoms);
      return true;
    });
    const countByShort = {};
    for (const g of groups) {
      countByShort[_collapseKey(g)] = (countByShort[_collapseKey(g)] || 0) + 1;
    }
    const out = [];
    const seen = new Set();
    for (const g of groups) {
      const n = countByShort[_collapseKey(g)];
      if (n > 1 && !seen.has(_collapseKey(g))) {
        seen.add(_collapseKey(g));
        // Phase 17-F130 (KD-130): sulfonamide groups whose formulas differ share no formula, so the count is said with none.
        const mixedFormulas = ["sulfonamide", "amide", "secondary amide", "tertiary amide", "imide", "hydrazide", "hydrazine"].includes(g.shortName) && groups.some((x) => _collapseKey(x) === _collapseKey(g) && x.shorthand !== g.shorthand);
        const base = _groupDisplayName(mixedFormulas ? { ...g, shorthand: null } : g).replace(/^an? /, "");
        const plural = _hydroxylOnNitrogenPlural(base) || (base.includes(" (") ? base.replace(" (", "s (") : base + "s");
        // Phase 17-F165 (KD-165): two cyclic imides on one ring are four C=O groups, and the item says so.
        const eachPaired = groups.every((x) => _collapseKey(x) !== _collapseKey(g) || pairedAtoms.has(x.atoms));
        out.push((eachPaired ? "the two C=O groups of each of " : "") + _numberWord(n) + " " + plural);
      } else if (n === 1) {
        out.push((pairedAtoms.has(g.atoms) ? "the two C=O groups of " : "") + _groupDisplayName(g));
      }
    }
    return out;
  }

  /**
   * Phase 11-1c (N-post10-7): short-tier sibling of _collapseGroupList.
   * Mirrors the count-by-shortName + seen-Set logic but uses _shortGroupName
   * (bare label, no shorthand parenthetical) rather than _groupDisplayName.
   * Needed because _assembleShortDescription's single-ring and chain
   * scaffold branches previously emitted duplicates verbatim ("a lactam,
   * and a lactam"; "an amine, an amine, and an amine") while STD consumed
   * _collapseGroupList and collapsed them.
   *
   * _collapseGroupList is not reused directly because it returns
   * _groupDisplayName output (e.g. "a lactam (cyclic amide)"), which is
   * STD-shaped; SHORT wants "a lactam". The helpers diverge only on the
   * name function; pluralisation rules (outer label plural, parenthetical
   * shorthand singular via " (" → "s (") are identical, so halogen-style
   * short names ("a halogen (Cl)") collapse to "two halogens (Cl)"
   * consistently with STD's "two halogens (Cl) (–Cl)" shape.
   *
   * @param {Object[]} groups  array of { name, shortName, shorthand, … }
   * @returns {string[]}       Oxford-comma-ready list of short-form names
   * @private
   */
  function _collapseGroupListShort(groups) {
    if (!groups || groups.length === 0) return [];
    const countByShort = {};
    for (const g of groups) {
      countByShort[_collapseKey(g)] = (countByShort[_collapseKey(g)] || 0) + 1;
    }
    const out = [];
    const seen = new Set();
    for (const g of groups) {
      const n = countByShort[_collapseKey(g)];
      if (n > 1 && !seen.has(_collapseKey(g))) {
        seen.add(_collapseKey(g));
        const base = _shortGroupName(g).replace(/^an? /, "");
        const plural = _hydroxylOnNitrogenPlural(base) || (base.includes(" (") ? base.replace(" (", "s (") : base + "s");
        out.push(_numberWord(n) + " " + plural);
      } else if (n === 1) {
        out.push(_shortGroupName(g));
      }
    }
    return out;
  }

  // =========================================================================
  // Phase 17 (KD-14): shared functional-group seniority comparator.
  //
  // Normalises cross-tier group order to IUPAC principal-characteristic-group
  // seniority (PCG_CASCADE, P-43.1, principal group first), so STD / SHORT /
  // COMP agree on the order in which groups are listed. One ranking, reached by
  // every ≥2-group emission site (chain + ring, all three tiers); COMP's chain
  // walk is the sole documented exemption (already seniority-anchored via
  // chain.principalFGAnchor). See CLAUDE.md "Description-engine tier-consistency
  // invariant" and phase17-kd14-investigation-findings.md.
  //
  // Deferral guard: the cascade is deliberately narrowed to tier-1 coverage and
  // omits ester/amide/lactam/urea/imine (classify.js:2412-2419). When a list
  // contains a principal characteristic group OUTSIDE the cascade, ordering it
  // would be a guess, so the comparator returns the list UNCHANGED — leaving
  // aspirin (acid+ester), cytosine (urea+amine) and the xanthines
  // (lactam+urea+N-methyl) exactly as they are today. That gap is a separate
  // (deferred) KD, not this unit.
  // =========================================================================

  /**
   * Is this shortName a PREFIX-ONLY group rather than a suffix-eligible
   * principal characteristic group? Prefix substituents never trigger the
   * deferral guard and always sort AFTER every principal group. The set is
   * closed against the live classifier vocabulary (classify.js shortNames):
   * alkyls via _isAlkylShortName, plus "halogen" and "methoxy" (the only
   * alkoxy shortName the catalogue emits), plus "nitro", "diazo" and "azide".
   *
   * Phase 17-4a widened both the set and this description. The set holds
   * prefix-only groups — those IUPAC never lets lead a name and which are
   * never suffix-eligible — of which alkyls, alkoxy and halo are the carbon
   * and halogen cases. Nitro, diazo and azide are the same kind of thing and
   * belong here on that reading; the earlier "detachable carbon/halogen
   * substituent" wording described the members that happened to be present,
   * not the predicate. Landed INERT: no catalogue row emits the three new
   * names yet (17-4b adds the rows).
   * @param {string} shortName
   * @returns {boolean}
   * @private
   */
  function _isPrefixSubstituent(shortName) {
    if (!shortName) return false;
    return _isAlkylShortName(shortName)
      || shortName === "halogen"
      || shortName === "methoxy"
      || shortName === "nitro"
      || shortName === "nitrate"
      || shortName === "diazo"
      || shortName === "nitroso"
      || shortName === "diazonium"
      || shortName === "azide";
  }

  /**
   * Should group ordering be deferred (left untouched) for this list? True iff
   * any member is a principal characteristic group NOT in PCG_CASCADE — i.e.
   * not a prefix substituent and not a rankable in-cascade principal. Deferring
   * on the whole list (rather than sorting the known part) preserves the
   * caller's existing order byte-for-byte, which is what keeps the out-of-
   * cascade fixtures unchanged.
   * @param {Object[]} groups
   * @returns {boolean}
   * @private
   */
  function _shouldDeferGroupOrder(groups) {
    for (const g of groups || []) {
      const sn = g && g.shortName;
      if (_isPrefixSubstituent(sn)) continue;
      const ionParent = _ionParentOf(sn);
      if (ionParent !== null) {
        if (PCG_CASCADE.indexOf(ionParent) >= 0) continue;
        return true; // a charged group whose parent is out of the cascade defers, as its parent does
      }
      if (PCG_CASCADE.indexOf(sn) >= 0) continue;
      return true; // out-of-cascade principal group → defer
    }
    return false;
  }

  /**
   * Seniority rank for a single group: its PCG_CASCADE index (0 = most senior)
   * for an in-cascade principal, or a sentinel AFTER all principals for a
   * prefix substituent. Only meaningful when _shouldDeferGroupOrder is false
   * (i.e. no out-of-cascade principals remain), so an unranked non-prefix
   * shortName cannot reach here in practice; it is sorted last defensively.
   * @param {Object} group
   * @returns {number}
   * @private
   */
  function _seniorityRank(group) {
    const sn = group && group.shortName;
    const ionParent = _ionParentOf(sn);
    if (ionParent !== null && PCG_CASCADE.indexOf(ionParent) >= 0) return PCG_CASCADE.indexOf(ionParent) - 0.5;
    const idx = PCG_CASCADE.indexOf(sn);
    if (idx >= 0) return idx;
    return PCG_CASCADE.length + 1; // prefixes + defensive tail after principals
  }

  /**
   * Phase 17 (KD-14): order a functional-group list by cascade seniority.
   * Principal groups first (PCG_CASCADE order), then prefix substituents;
   * STABLE for equal rank so nothing else shifts. Returns the list UNCHANGED
   * when the deferral guard fires or fewer than two groups are present. This is
   * the group-list entry point; ring branch-walks use the sibling
   * _orderBranchPointsBySeniority, which shares the same guard and rank.
   * @param {Object[]} groups
   * @returns {Object[]} a new array (or the input when unchanged/deferred)
   * @private
   */
  function _orderGroupsBySeniority(groups) {
    if (!Array.isArray(groups) || groups.length < 2) return groups;
    if (_shouldDeferGroupOrder(groups)) {
      logDebug("_orderGroupsBySeniority: deferring (out-of-cascade principal present)",
        { order: groups.map(g => g && g.shortName) });
      return groups;
    }
    const before = groups.map(g => g && g.shortName);
    const ordered = groups
      .map((g, i) => ({ g, i }))
      .sort((a, b) => (_seniorityRank(a.g) - _seniorityRank(b.g)) || (a.i - b.i))
      .map(x => x.g);
    logDebug("_orderGroupsBySeniority", { before, after: ordered.map(g => g && g.shortName) });
    return ordered;
  }

  /**
   * Phase 17 (KD-14): resolve the functional group a ring branch leads to,
   * mirroring _walkAndDescribeBranches's own `associatedGroup` computation
   * (steps-first, then the last step's sub-neighbours) so the ordering key
   * matches the group the walk will actually name. A fresh visited set seeded
   * with ringMembers is used per branch — accurate for the independent-branch
   * substrates this reorder ever runs on (the deferral guard blocks the
   * shared-atom xanthine class). Ring-internal urea/lactam carbonyls map via
   * the attachment atom, matching the walk's interception; those are
   * out-of-cascade and never reach the sort anyway.
   * @private
   */
  function _branchAssociatedGroup(bp, atomToGroup, ringMembers, graphData, adjacency) {
    const atAttach = atomToGroup.get(bp.attachmentVertexId);
    if (atAttach && (atAttach.shortName === "urea" || atAttach.shortName === "lactam" ||
                     atAttach.shortName === "lactone" || atAttach.shortName === "cyclic carbonate" ||
                     atAttach.shortName === "cyclic carbamate" || atAttach.shortName === "cyclic thiocarbamate" || atAttach.shortName === "cyclic imide")) {
      return atAttach;
    }
    const visited = new Set(ringMembers);
    const steps = _walkBranch(bp.branchRootId, bp.attachmentVertexId, graphData, adjacency, visited);
    for (const s of steps) {
      if (atomToGroup.has(s.vertexId)) return atomToGroup.get(s.vertexId);
    }
    const lastStep = steps[steps.length - 1];
    if (lastStep) {
      const subNeighbours = (adjacency.get(lastStep.vertexId) || []).filter(n => !visited.has(n.vertex.id));
      for (const n of subNeighbours) {
        if (atomToGroup.has(n.vertex.id)) return atomToGroup.get(n.vertex.id);
      }
    }
    return null;
  }

  /**
   * Phase 17 (KD-14): the COMP ring branch-walk sibling of
   * _orderGroupsBySeniority. COMP describes ring substituents by walking
   * branch points (geometry order), not a flat group list, so this adapter
   * reorders the branch-point array by the seniority of each branch's
   * associated group — reusing the SAME guard and rank (no forked ranking).
   * Each branch's locant is derived from its own attachment atom, independent
   * of walk position (see _walkAndDescribeBranches), so reordering changes only
   * the order sentences are emitted. Deferral is decided on the FULL group
   * list, so the out-of-cascade fixtures (caffeine, uracil, …) keep their
   * geometry order untouched and only naproxen-shaped in-cascade lists reorder.
   * @param {Object[]} branchPoints  entries with { branchRootId, attachmentVertexId }
   * @param {Object[]} groups        the full functionalGroups list for the molecule
   * @param {Set|Iterable} ringMembers  ring member vertex ids (walk boundary)
   * @param {Object} graphData
   * @param {Map} adjacency
   * @returns {Object[]} a new array (or the input when unchanged/deferred)
   * @private
   */
  function _orderBranchPointsBySeniority(branchPoints, groups, ringMembers, graphData, adjacency) {
    if (!Array.isArray(branchPoints) || branchPoints.length < 2) return branchPoints;
    if (_shouldDeferGroupOrder(groups)) return branchPoints;
    const atomToGroup = new Map();
    for (const g of groups || []) for (const a of (g.atoms || [])) atomToGroup.set(a, g);
    const rankOfBp = (bp) => _seniorityRank(
      _branchAssociatedGroup(bp, atomToGroup, ringMembers, graphData, adjacency)
    );
    const before = branchPoints.map(bp => bp.branchRootId);
    const ordered = branchPoints
      .map((bp, i) => ({ bp, i }))
      .sort((a, b) => (rankOfBp(a.bp) - rankOfBp(b.bp)) || (a.i - b.i))
      .map(x => x.bp);
    logDebug("_orderBranchPointsBySeniority", { before, after: ordered.map(bp => bp.branchRootId) });
    return ordered;
  }

  /**
   * Phase 10-3: split a group list into bare-alkyl substituents vs everything
   * else, so the scaffold sentence can surface alkyl counts ("with three
   * N-methyl groups") while the "Functional groups: …" clause stays focused
   * on named chemical motifs (lactams, ureas, acids, etc.).
   * @param {Object[]} groups
   * @returns {{alkylGroups: Object[], otherGroups: Object[]}}
   * @private
   */
  function _partitionAlkylGroups(groups) {
    const alkylGroups = [];
    const otherGroups = [];
    for (const g of groups || []) {
      if (_isAlkylShortName(g.shortName)) alkylGroups.push(g);
      else otherGroups.push(g);
    }
    return { alkylGroups, otherGroups };
  }

  // =========================================================================
  // Phase 17-F5 (KD-38): groups on a side chain off a single ring.
  //
  // The single-ring SHORT and STANDARD sentences and the COMPREHENSIVE branch
  // walker each asked only whether the FIRST atom off the ring belongs to a
  // detected group, so a group one atom further out (phenylacetic acid's
  // –COOH behind a CH₂, benzyl alcohol's –OH, a sugar's hydroxymethyl) was
  // dropped from all three tiers. These helpers read the engine's own `groups`
  // list and detect nothing new; every tier calls the same ones so the three
  // cannot disagree on the set.
  // =========================================================================

  /** Every atom reachable from a ring branch's root without passing through the ring. */
  function _branchAtomIds(rootId, ringMembers, adjacency) {
    const seen = new Set([rootId]);
    const stack = [rootId];
    while (stack.length > 0) {
      const id = stack.pop();
      for (const n of (adjacency.get(id) || [])) {
        const nid = n.vertex.id;
        if (ringMembers.has(nid) || seen.has(nid)) continue;
        seen.add(nid);
        stack.push(nid);
      }
    }
    return seen;
  }

  /** True when any of the atoms belongs to a ring (a "side chain" holding a ring would mislead). */
  function _branchHoldsOtherRing(atomIds, graphData) {
    for (const v of graphData.graph.vertices) {
      if (atomIds.has(v.id) && v.value && v.value.rings && v.value.rings.length > 0) return true;
    }
    return false;
  }

  // 28 Nov 2026 (Phase 17-F5-2, ruling B): a branch carrying one of these groups
  // gets no side-chain wording in any tier. The independent catalogue calls
  // benzamidine's C(=N)N group an amidine, so naming "an amine and an imine"
  // would say what the catalogue does not; staying silent says nothing false.
  const SIDE_CHAIN_HELD_BACK_SHORT_NAMES = Object.freeze(["imine"]);

  /** True when any group with an atom on the branch is one the side-chain wording holds back. */
  function _branchHasHeldBackGroup(atomIds, groups) {
    return (groups || []).some(g =>
      SIDE_CHAIN_HELD_BACK_SHORT_NAMES.includes(g.shortName) &&
      (g.atoms || []).some(a => atomIds.has(a))
    );
  }

  /**
   * The non-alkyl groups of a single ring that sit on a side chain: no atom in
   * the ring, no atom that is a ring-branch root (those the ring sentences
   * already name), and not on a branch that contains another ring. Returned in
   * the engine's own `groups` order, with the number of ring branches that
   * carry them.
   * @returns {{groups: Object[], branchCount: number}}
   */
  function _findSideChainGroups(ringMembers, branchPoints, groups, graphData, adjacency) {
    const rootIds = new Set(branchPoints.map(bp => bp.branchRootId));
    const candidates = (groups || []).filter(g => {
      const atoms = g.atoms || [];
      return atoms.length > 0 && !_isAlkylShortName(g.shortName) &&
        !atoms.some(a => ringMembers.has(a) || rootIds.has(a));
    });
    if (candidates.length === 0) return { groups: [], branchCount: 0 };
    const found = new Set();
    let branchCount = 0;
    for (const bp of branchPoints) {
      const atomIds = _branchAtomIds(bp.branchRootId, ringMembers, adjacency);
      if (_branchHoldsOtherRing(atomIds, graphData)) continue;
      if (_branchHasHeldBackGroup(atomIds, groups)) continue;
      let carries = false;
      for (const g of candidates) {
        if (!found.has(g) && g.atoms.some(a => atomIds.has(a))) {
          found.add(g);
          carries = true;
        }
      }
      if (carries) branchCount += 1;
    }
    return { groups: candidates.filter(g => found.has(g)), branchCount };
  }

  /**
   * Phase 17-F141 (KD-141): the side-chain groups of a single ring, split by what their branch starts with.
   * `own` holds those on a branch that is a side chain (its first atom is in no group). `far` holds those on a
   * branch whose first atom belongs to a group the ring sentence already names: they hang from that group, so
   * calling them "a side chain" of the ring counted one branch twice. `total` is both together.
   * @returns {{own: {groups: Object[], branchCount: number}, far: Object[], total: number}}
   */
  function _splitSideChainGroups(ringMembers, branchPoints, groups, graphData, adjacency) {
    const all = _findSideChainGroups(ringMembers, branchPoints, groups, graphData, adjacency);
    const inAGroup = new Set((groups || []).flatMap(g => g.atoms || []));
    const ownBranches = branchPoints.filter(bp => !inAGroup.has(bp.branchRootId));
    const own = _findSideChainGroups(ringMembers, ownBranches, groups, graphData, adjacency);
    return { own, far: all.groups.filter(g => !own.groups.includes(g)), total: all.groups.length };
  }

  // 20 Dec 2026 (Phase 17-F140, KD-140): the two branches STANDARD and SHORT name when no group word does.
  const UNNAMED_BRANCH_NAMES = Object.freeze({
    isopropyl: Object.freeze({ std: "an isopropyl group (–CH(CH₃)₂)", stdPlural: " isopropyl groups (–CH(CH₃)₂)", short: "an isopropyl group", shortPlural: " isopropyl groups" }),
    tertButyl: Object.freeze({ std: "a tert-butyl group (–C(CH₃)₃)", stdPlural: " tert-butyl groups (–C(CH₃)₃)", short: "a tert-butyl group", shortPlural: " tert-butyl groups" }),
  });

  // KD-140: the name of a ring branch that holds no group, or null when it is neither an isopropyl nor a tert-butyl (it is then "a side chain").
  // Both are all-carbon, all single-bonded, joined to the ring by a single bond, with every other atom a leaf off the branch root.
  function _unnamedBranchName(ids, rootId, bondType, graphData, adjacency) {
    if (bondType !== "-") return null;
    const elem = new Map(graphData.graph.vertices.map((v) => [v.id, v.value?.element || "C"]));
    const inside = (id) => (adjacency.get(id) || []).filter((n) => ids.has(n.vertex.id));
    const others = [...ids].filter((id) => id !== rootId);
    const allSingleCarbon = [...ids].every((id) => elem.get(id) === "C" && inside(id).every((n) => n.edge.bondType === "-"));
    if (!allSingleCarbon || !others.every((id) => inside(id).length === 1)) return null;
    if (ids.size === 3 && inside(rootId).length === 2) return UNNAMED_BRANCH_NAMES.isopropyl;
    if (ids.size === 4 && inside(rootId).length === 3) return UNNAMED_BRANCH_NAMES.tertButyl;
    return null;
  }

  // KD-140: every ring branch that no detected group covers, with its name or null. STANDARD and SHORT used to leave these out of the count
  // (an isopropyl on p-cymene was not a substituent). A branch holding another ring or a held-back group is skipped, as is a one-atom branch
  // (a ring =O or =S, an N-oxide O): that is not a chain, and "Outside the ring it also contains ..." already says the atom.
  function _unnamedRingBranches(ringMembers, branchPoints, groups, graphData, adjacency) {
    const out = [];
    for (const bp of branchPoints) {
      const ids = _branchAtomIds(bp.branchRootId, ringMembers, adjacency);
      if (_branchHoldsOtherRing(ids, graphData) || _branchHasHeldBackGroup(ids, groups)) continue;
      if ((groups || []).some((g) => (g.atoms || []).some((a) => ids.has(a)))) continue;
      if (ids.size === 1) continue;
      out.push({ bp, name: _unnamedBranchName(ids, bp.branchRootId, bp.bondType, graphData, adjacency) });
    }
    return out;
  }

  // KD-140: the named branches as list items, each kind counted ("two isopropyl groups"); the unnamed ones are the caller's "side chain" items.
  function _unnamedBranchItems(unnamed, tier) {
    const items = [];
    for (const kind of Object.values(UNNAMED_BRANCH_NAMES)) {
      const hit = unnamed.filter((u) => u.name === kind);
      if (hit.length === 0) continue;
      items.push(hit.length === 1 ? kind[tier] : _numberWord(hit.length) + kind[tier + "Plural"]);
    }
    return items;
  }

  /** "a and b" for two names (the wording KD-38 settled on); three or more use the Oxford list. */
  function _joinSideChainNames(items) {
    return items.length === 2 ? items[0] + " and " + items[1] : _formatList(items);
  }

  /** STANDARD clause body: "a side chain with …" / "side chains with …", or "" when none. */
  function _sideChainClauseStd(sideChain) {
    if (sideChain.groups.length === 0) return "";
    const names = _collapseGroupList(_orderGroupsBySeniority(sideChain.groups));
    // Ruling C (F5-2): the tier's own list helper, so two read "X, and Y" like "Two substituents …: X, and Y."
    return (sideChain.branchCount === 1 ? "a side chain with " : "side chains with ") + _formatList(names);
  }

  /** SHORT clause body: "a side chain bearing …" / "side chains bearing …", or "" when none. */
  function _sideChainClauseShort(sideChain) {
    if (sideChain.groups.length === 0) return "";
    const names = _collapseGroupListShort(_orderGroupsBySeniority(sideChain.groups));
    return (sideChain.branchCount === 1 ? "a side chain bearing " : "side chains bearing ") + _joinSideChainNames(names);
  }

  /**
   * Phase 10-3: build the trailing "with three N-methyl groups" clause for a
   * scaffold sentence. Collapses multiple alkyls of the same shortName into a
   * count, and formats mixed shortNames as an Oxford-comma list.
   * Returns "" if no alkyls.
   * @param {Object[]} alkylGroups
   * @returns {string}
   * @private
   */
  function _buildAlkylScaffoldClause(alkylGroups) {
    if (!alkylGroups || alkylGroups.length === 0) return "";
    const countByShort = {};
    const orderedShorts = [];
    for (const g of alkylGroups) {
      if (countByShort[g.shortName] == null) {
        countByShort[g.shortName] = 0;
        orderedShorts.push(g.shortName);
      }
      countByShort[g.shortName] += 1;
    }
    const items = [];
    for (const sn of orderedShorts) {
      const count = countByShort[sn];
      // Use "one methyl group" (not "a methyl group") so the scaffold clause
      // reads consistently with the multi-count cases ("two N-methyl groups",
      // "three N-methyl groups"). All entries in the clause then lead with a
      // count word, which reads uniformly across singular and plural cases.
      const suffix = count === 1 ? " group" : " groups";
      items.push(_numberWord(count) + " " + sn + suffix);
    }
    return "with " + _formatList(items);
  }

  /**
   * Replace Unicode subscript formula with screen-reader-friendly spaced format.
   * @param {string} description — description text containing Unicode formula
   * @param {string} unicodeFormula — e.g. "C₉H₈O₄"
   * @param {string} srFormula — e.g. "C 9, H 8, O 4"
   * @returns {string}
   * @private
   */
  function _toAriaText(description, unicodeFormula, srFormula) {
    if (!unicodeFormula || !srFormula) return description;
    return description.replace(unicodeFormula, srFormula);
  }

  // =========================================================================
  // Assemblers (Step 5)
  //   _assembleDescription (STD), _assembleShortDescription (SHORT)
  // =========================================================================

  // KD-41 (F13-2, 1 December 2026; F14-2, 3 December 2026): the ends of an open-chain molecule that the classifier files as "bridged by an oxygen".
  // Two equal unbranched ends and nothing else keep today's sentence. Every other pair of named ends is each named: an unbranched
  // alkyl end (methyl to octyl), isopropyl, sec-butyl, isobutyl or tert-butyl. Two EQUAL branched ends
  // are written here ("Two isopropyl groups ..."), never handed back as "equal", because the caller's old sentence names an end
  // by its stem. Anything else takes a sentence that states only the carbon count and the group list, and never calls an
  // ester-type oxygen an ether.
  // One end: the atoms reached from `rootId` without crossing the bridging oxygen. It is named only when it is acyclic, all
  // carbon, and one of the shapes above.
  const ETHER_END_WORDS = Object.freeze({
    isopropyl: "a carbon bonded to the oxygen and to two methyl carbons",
    "tert-butyl": "a carbon bonded to the oxygen and to three methyl carbons",
    "sec-butyl": "a carbon bonded to the oxygen, to a methyl carbon and to an ethyl group",
    isobutyl: "a carbon bonded to the oxygen and to a second carbon, which carries two methyl carbons",
  });

  function _etherEndOf(rootId, bridgeId, graphData, adjacency) {
    const seen = new Set([bridgeId]);
    const atoms = [];
    const queue = [rootId];
    let allCarbon = true;
    let allSingle = true;
    while (queue.length) {
      const id = queue.shift();
      if (seen.has(id)) continue;
      seen.add(id);
      atoms.push(id);
      const v = graphData.graph.vertices.find((x) => x.id === id);
      if (!v || (v.value?.element || "") !== "C") allCarbon = false;
      for (const nb of adjacency.get(id) || []) {
        if (nb.vertex.id === bridgeId) continue;
        if (nb.edge.bondType !== "-") allSingle = false;
        if (!seen.has(nb.vertex.id)) queue.push(nb.vertex.id);
      }
    }
    const neighbours = (id) => (adjacency.get(id) || []).filter((nb) => nb.vertex.id !== bridgeId);
    const n = atoms.length;
    const others = atoms.filter((a) => a !== rootId);
    const rootDegree = neighbours(rootId).length;
    const maxInner = others.reduce((m, a) => Math.max(m, neighbours(a).length), 0);
    // A tree has n - 1 bonds; every bond is counted from both of its atoms. A ring (cyclopropyl, cyclobutyl) is not named.
    const isTree = atoms.reduce((sum, a) => sum + neighbours(a).length, 0) === 2 * (n - 1);
    let name = null;
    let shape = null;
    if (allCarbon && isTree && allSingle) {
      if (rootDegree <= 1 && maxInner <= 2) {
        name = ALKYL_NAMES[n] || null;
        shape = "chain";
      } else {
        shape = "branched";
        if (n === 3 && rootDegree === 2) name = "isopropyl";
        else if (n === 4 && rootDegree === 3) name = "tert-butyl";
        else if (n === 4 && rootDegree === 2) name = "sec-butyl";
        else if (n === 4 && rootDegree === 1 && maxInner === 3) name = "isobutyl";
      }
    }
    // A vinyl or allyl end (a C=C in the end) is not named: the word does not say the double bond, so the molecule takes the fallback sentence, which does.
    return { n, name, shape };
  }

  function _etherEndWords(end) {
    if (end.shape === "chain") {
      return end.n === 1 ? "one carbon, bonded to the oxygen" : _numberWord(end.n) + " carbons in a row, the first bonded to the oxygen";
    }
    return ETHER_END_WORDS[end.name];
  }

  // An "ether" label whose oxygen sits on a carbon double-bonded to O, N or S is an ester-type oxygen: not said as an ether.
  function _trueEtherGroups(groups, adjacency) {
    return groups.filter((g) => {
      if (g.shortName !== "ether" || !g.atoms || g.atoms.length === 0) return true;
      const carbons = (adjacency.get(g.atoms[0]) || []).map((nb) => nb.vertex.id);
      return !carbons.some((c) => (adjacency.get(c) || []).some((nb) => nb.edge.bondType === "=" && ["O", "N", "S"].includes(nb.vertex.value?.element || "")));
    });
  }

  // The three tiers' sentences for a bridged-acyclic molecule. kind "equal": two equal UNBRANCHED ends, and the caller keeps its own sentence.
  function _describeEtherEnds(analysis) {
    const b = analysis.bridgedAcyclic;
    const g = analysis._graphData;
    const adj = analysis._adjacency;
    const heavy = analysis.heavyAtomCount;
    const groups = analysis.functionalGroups || [];
    const opener = _aOrAn(heavy) + " " + heavy + "-atom molecule. ";
    let ends = null;
    if (b && b.bridgeElement === "O") {
      const nb = adj.get(b.bridgeAtomId) || [];
      if (nb.length === 2) {
        const e = nb.map((n) => _etherEndOf(n.vertex.id, b.bridgeAtomId, g, adj));
        if (e[0].name && e[1].name && 1 + e[0].n + e[1].n === heavy) ends = e;
      }
    }
    if (ends) {
      const equal = ends[0].name === ends[1].name;
      if (equal && ends[0].shape === "chain") return { kind: "equal" };
      ends.sort((x, y) => y.n - x.n || (x.name < y.name ? -1 : 1));
      const art = (w) => _aOrAnWord(w) + " " + w + " group";
      const first = art(ends[0].name);
      const pair = equal ? "Two " + ends[0].name + " groups" : first.charAt(0).toUpperCase() + first.slice(1) + " and " + art(ends[1].name);
      const comp = ["The structure is an ether.", pair + " are bridged by an oxygen atom."];
      if (equal) comp.push("Each " + ends[0].name + " group is " + _etherEndWords(ends[0]) + ".");
      else for (const e of ends) comp.push("The " + e.name + " group is " + _etherEndWords(e) + ".");
      if (_everyCarbonHasImplicitH(g, adj)) comp.push("Each carbon carries implicit hydrogens.");
      return { kind: "named", short: pair + " bridged by an oxygen.", std: opener + pair + " bridged by an oxygen (an ether linkage).", comp };
    }
    const carbons = g.graph.vertices.filter((v) => (v.value?.element || "") === "C").length;
    const carbonPhrase = (JOINED_RING_NUMBER_WORDS[carbons] || _numberWord(carbons)) + " carbon atoms";
    const said = _orderGroupsBySeniority(_trueEtherGroups(groups, adj));
    // Phase 17-A95: an atom no group covers (the sulfur of CSCCOC) is said, counted as F15-2's sentence counts it.
    const atomItems = _uncoveredAtomItems(analysis);
    const shortItems = [carbonPhrase, ..._collapseGroupListShort(said), ...atomItems];
    const stdItems = [carbonPhrase, ..._collapseGroupList(said), ...atomItems];
    const two = (items) => (items.length === 2 ? items[0] + " and " + items[1] : _formatList(items));
    const comp = ["The structure is open-chain, with " + carbonPhrase + " that are not all joined in one carbon chain."];
    // Where it gains an atom the list reads as F15-2's does ("an ether group and one sulfur atom"): the pair form. A
    // fallback molecule that gains no atom keeps its list exactly as it was (1-methoxyethanol, methyl vinyl ether).
    if (stdItems.length > 1) comp.push("It contains " + (atomItems.length > 0 ? two(stdItems.slice(1)) : _formatList(stdItems.slice(1))) + ".");
    return {
      kind: "fallback",
      short: "An open-chain structure with " + two(shortItems) + ".",
      std: opener + "An open-chain structure with " + two(stdItems) + ".",
      comp,
    };
  }

  /**
   * Assemble a natural-language structural description from analysis data.
   *
   * @param {Object} analysis - from analyseStructure()
   * @param {Object} [pubchemData] - optional PubChem lookup result
   * @param {Object} [options] - description options
   * @param {string} [options.detail="standard"] - "short", "standard", or "comprehensive"
   * @param {number} [options.maxWords=150] - word limit (ignored for "comprehensive")
   * @returns {string} Plain English description
   * @private
   */
  // Phase 17-B36 (KD-36, D42's proposal B36): the noun phrase for a branched chain, said by SHORT and COMPREHENSIVE in
  // the words STANDARD already uses ("A branched carbon chain with N carbons in the longest path"). STANDARD's own arm
  // keeps its literal copy of the phrase (~3883); change the wording in both places or in neither.
  function _branchedChainPhrase(chain) {
    return "branched carbon chain with " + _numberWord(chain.length) + " carbons in the longest path";
  }

  // Phase 17-A95 (KD-94, KD-95, KD-42, D42's proposal A95): the atoms other than carbon and hydrogen that no named group
  // covers, counted by element ("one oxygen atom"). ONE counter, used by F15-2's sentence, the ether fallback and the A95
  // clause, so the three can never count differently.
  // Phase 17-F105: an optional set of atom ids to leave out (the host atom, which the sentence names separately).
  function _uncoveredAtomItems(analysis, skip) {
    const g = analysis._graphData;
    if (!g) return [];
    const covered = new Set();
    for (const grp of analysis.functionalGroups || []) for (const a of grp.atoms || []) covered.add(a);
    const counts = new Map();
    for (const v of g.graph.vertices) {
      const e = v.value?.element || "C";
      if (e === "C" || e === "H" || covered.has(v.id) || (skip && skip.has(v.id))) continue;
      counts.set(e, (counts.get(e) || 0) + 1);
    }
    // Phase 17-E106 (KD-106): an element with no name is left out, never said as a number or a symbol.
    return [...counts]
      .filter(([e]) => _elementWord(e) !== "")
      .map(([e, n]) => _numberWord(n) + " " + _elementWord(e) + (n === 1 ? " atom" : " atoms"));
  }

  // Phase 17-A95: the carbon facts of a chain-arm molecule (null outside the chain arm): how many carbons, how many runs
  // of carbons joined to one another, and the atoms no group covers. F15-2's sentence needs two or more runs; A95's clause
  // needs exactly one.
  function _carbonRunFacts(analysis) {
    const chain = analysis.chain;
    if (!chain || analysis.scaffoldType !== "chain" || (analysis.rings || []).length > 0 || analysis.heavyAtomCount > 40) return null;
    const g = analysis._graphData;
    const adj = analysis._adjacency;
    if (!g || !adj) return null;
    const elementOf = (v) => v.value?.element || "C";
    const carbonIds = new Set(g.graph.vertices.filter((v) => elementOf(v) === "C").map((v) => v.id));

    // Count the runs of carbons joined to one another.
    const seen = new Set();
    let runs = 0;
    for (const start of carbonIds) {
      if (seen.has(start)) continue;
      runs++;
      const stack = [start];
      while (stack.length) {
        const id = stack.pop();
        if (seen.has(id)) continue;
        seen.add(id);
        for (const n of adj.get(id) || []) if (carbonIds.has(n.vertex.id) && !seen.has(n.vertex.id)) stack.push(n.vertex.id);
      }
    }
    return { carbonCount: carbonIds.size, runs, atomItems: _uncoveredAtomItems(analysis) };
  }

  // Phase 17-A95: where all a chain-arm molecule's carbons are joined and an atom other than carbon or hydrogen is covered
  // by no group, the tier says it, counted by element, after the groups ("one oxygen atom"). Null otherwise.
  function _unsaidAtomsPhrase(analysis) {
    const facts = _carbonRunFacts(analysis);
    if (!facts || facts.runs !== 1 || facts.atomItems.length === 0) return null;
    return _joinItems(facts.atomItems);
  }

  // Phase 17-F42 (KD-42, D107's proposal R2): on a molecule with one ring, an atom other than carbon and hydrogen that is in no ring
  // and that no group covers (the sulfur of thioanisole, the sulfonyl atoms of a benzenesulfonyl chloride) is said, counted by element,
  // and placed "outside the ring", which is true by construction. The elements are ordered by name, so the order never depends on how the
  // atoms were drawn. Null when there is nothing to say.
  // Phase 17-F146 (KD-146, the owner's ruling of 28 December 2026): on a molecule with one ring, an oxygen that no group covers and
  // whose only neighbour is a ring nitrogen (an N-oxide) is said where it sits, "an oxygen atom on the ring nitrogen"; so is one
  // double-bonded to a ring sulfur that holds no second such oxygen (a ring sulfoxide or sulfite). "the" when the ring holds one
  // such atom, "a" when it holds more, "each" when every one of them carries an oxygen. Returns { ids, items }.
  function _ringAtomOxygens(analysis) {
    const none = { ids: new Set(), items: [] };
    const g = analysis._graphData;
    const adj = analysis._adjacency;
    if (!g || !adj || (analysis.rings || []).length !== 1 || analysis.heavyAtomCount > 40) return none;
    const elementOf = (v) => (v && v.value && v.value.element) || "C";
    const inRing = (v) => !!(v && v.value && v.value.rings && v.value.rings.length > 0);
    const covered = new Set();
    for (const grp of analysis.functionalGroups || []) for (const a of grp.atoms || []) covered.add(a);
    const onHost = new Map(); // ring atom id -> the oxygens found on it
    for (const v of g.graph.vertices) {
      if (elementOf(v) !== "O" || covered.has(v.id) || inRing(v)) continue;
      const near = (adj.get(v.id) || []).filter((n) => elementOf(n.vertex) !== "H");
      if (near.length !== 1 || !inRing(near[0].vertex)) continue;
      const hostElement = elementOf(near[0].vertex);
      if (hostElement !== "N" && !(hostElement === "S" && near[0].edge.bondType === "=")) continue;
      const list = onHost.get(near[0].vertex.id) || { element: hostElement, oxygens: [] };
      list.oxygens.push(v.id);
      onHost.set(near[0].vertex.id, list);
    }
    const ids = new Set();
    const items = [];
    for (const [element, word, verb] of [["N", "nitrogen", "on"], ["S", "sulfur", "double-bonded to"]]) {
      const hosts = [...onHost.values()].filter((h) => h.element === element && h.oxygens.length === 1);
      if (hosts.length === 0) continue;
      const inTheRing = g.graph.vertices.filter((v) => inRing(v) && elementOf(v) === element).length;
      for (const h of hosts) ids.add(h.oxygens[0]);
      if (hosts.length === 1) items.push("an oxygen atom " + verb + (inTheRing === 1 ? " the ring " : " a ring ") + word);
      else if (hosts.length === inTheRing) items.push("an oxygen atom " + verb + " each ring " + word);
      else items.push(_numberWord(hosts.length) + " oxygen atoms, each " + verb + " a ring " + word);
    }
    return { ids, items };
  }

  // Phase 17-F100b (KD-100): on a molecule with one ring, the one atom outside the ring that no group covers is an oxygen joining a
  // carbon to the nitrogen of the molecule's only amine (O-phenylhydroxylamine). The amine is then said to be on that oxygen,
  // where the sentence read "plus one oxygen atom outside the ring".
  function _amineOnOxygenLink(analysis) {
    const g = analysis._graphData;
    const adj = analysis._adjacency;
    if (!g || !adj || (analysis.rings || []).length !== 1 || analysis.heavyAtomCount > 40) return false;
    const elementOf = (v) => (v && v.value && v.value.element) || "C";
    const groups = analysis.functionalGroups || [];
    const amines = groups.filter((grp) => grp.shortName === "amine");
    if (amines.length !== 1) return false;
    const covered = new Set();
    for (const grp of groups) for (const a of grp.atoms || []) covered.add(a);
    const loose = g.graph.vertices.filter((v) => elementOf(v) !== "C" && elementOf(v) !== "H" && !covered.has(v.id) && !(v.value && v.value.rings && v.value.rings.length > 0));
    if (loose.length !== 1 || elementOf(loose[0]) !== "O") return false;
    const near = (adj.get(loose[0].id) || []).filter((n) => elementOf(n.vertex) !== "H");
    if (near.length !== 2) return false;
    const nitrogen = near.find((n) => elementOf(n.vertex) === "N");
    const carbon = near.find((n) => elementOf(n.vertex) === "C");
    if (!nitrogen || !carbon || !(amines[0].atoms || []).includes(nitrogen.vertex.id)) return false;
    // The oxygen must lie between the ring and the nitrogen: a nitrogen that reaches the ring without it (N-methoxyaniline) is on the ring side.
    const inRing = (v) => !!(v && v.value && v.value.rings && v.value.rings.length > 0);
    const seen = new Set([loose[0].id, nitrogen.vertex.id]);
    const queue = [nitrogen.vertex.id];
    while (queue.length) {
      for (const n of adj.get(queue.shift()) || []) {
        if (seen.has(n.vertex.id)) continue;
        if (inRing(n.vertex)) return false;
        seen.add(n.vertex.id);
        queue.push(n.vertex.id);
      }
    }
    return true;
  }
  const RING_SIDE_ATOMS_RING_COUNT = 1;
  const RING_SIDE_ATOMS_MAX_HEAVY = 40;
  function _ringSideAtomsPhrase(analysis) {
    const g = analysis._graphData;
    if (!g || (analysis.rings || []).length !== RING_SIDE_ATOMS_RING_COUNT || analysis.heavyAtomCount > RING_SIDE_ATOMS_MAX_HEAVY) return null;
    const covered = new Set();
    for (const grp of analysis.functionalGroups || []) for (const a of grp.atoms || []) covered.add(a);
    const counts = new Map();
    const saidOnRingAtom = _ringAtomOxygens(analysis).ids; // Phase 17-F146 (KD-146): said where they sit, not counted here
    for (const v of g.graph.vertices) {
      const e = v.value?.element || "C";
      if (e === "C" || e === "H" || covered.has(v.id) || (v.value && v.value.rings && v.value.rings.length > 0)) continue;
      if (saidOnRingAtom.has(v.id)) continue;
      if (_elementWord(e) === "") continue;
      counts.set(e, (counts.get(e) || 0) + 1);
    }
    const items = [...counts]
      .sort((a, b) => (_elementWord(a[0]) < _elementWord(b[0]) ? -1 : 1))
      .map(([e, n]) => _numberWord(n) + " " + _elementWord(e) + (n === 1 ? " atom" : " atoms"));
    return items.length ? _joinItems(items) : null;
  }

  // Two items read "a and b"; any other count goes through the list helper.
  function _joinItems(items) {
    return items.length === 2 ? items[0] + " and " + items[1] : _formatList(items);
  }

  // Phase 17-F105 (KD-105, D105's proposal A): a group that touches no carbon is not said to be on the carbon.
  // Where one atom outside the carbon scaffold holds every such group, the sentence says it on that atom
  // ("A single carbon atom bonded to a silicon atom that carries three halogens (–Cl)."); otherwise the group joins
  // A95's contents clause ("..., plus an amine.").
  const OFF_CARBON_CLAUSE_TIER = Object.freeze({ SHORT: "short", STANDARD: "std", ONE_CARBON: "comp1", CHAIN_WALK: "comp" });
  const OFF_CARBON_CLAUSE_SUBJECT = Object.freeze({ std: "It", comp1: "The carbon", comp: "The chain" });

  // A chain-arm molecule whose carbons are all joined (A95's own condition), split into the groups that touch a carbon
  // and the groups that do not. A group touches a carbon when one of its atoms is a carbon or is bonded to a carbon
  // outside the group. Null when the molecule is not on that arm or every group touches a carbon.
  function _offCarbonSplit(analysis) {
    const facts = _carbonRunFacts(analysis);
    if (!facts || facts.runs !== 1) return null;
    const adj = analysis._adjacency;
    const elem = new Map(analysis._graphData.graph.vertices.map((v) => [v.id, v.value?.element || "C"]));
    const on = [];
    const off = [];
    for (const grp of analysis.functionalGroups || []) {
      const atoms = grp.atoms || [];
      const own = new Set(atoms);
      let touchesCarbon = atoms.length === 0;
      for (const a of atoms) {
        if (elem.get(a) === "C") touchesCarbon = true;
        for (const n of adj.get(a) || []) if (!own.has(n.vertex.id) && elem.get(n.vertex.id) === "C") touchesCarbon = true;
      }
      (touchesCarbon ? on : off).push(grp);
    }
    return off.length ? { on, off, elem, adj } : null;
  }

  // The group list the carbon sentences take: only the groups that touch a carbon, on a molecule with any that do not.
  function _carbonSentenceGroups(analysis, groups) {
    const split = _offCarbonSplit(analysis);
    return split ? split.on : groups;
  }

  // The one atom outside the carbon scaffold that holds every off-carbon group, when the molecule is that simple.
  // Returns { hostPhrase, short, std } or null (the contents clause then says them).
  function _offCarbonHost(analysis, split) {
    const { off, elem, adj } = split;
    const all = analysis.functionalGroups || [];
    const covered = new Set();
    for (const grp of all) for (const a of grp.atoms || []) covered.add(a);
    const hosts = new Set();
    for (const grp of off) {
      const own = new Set(grp.atoms || []);
      for (const a of own) for (const n of adj.get(a) || []) if (!own.has(n.vertex.id) && elem.get(n.vertex.id) !== "H") hosts.add(n.vertex.id);
    }
    if (hosts.size !== 1) return null;
    const host = [...hosts][0];
    if (covered.has(host) || elem.get(host) === "C" || _elementWord(elem.get(host)) === "") return null;
    if (!(adj.get(host) || []).some((n) => elem.get(n.vertex.id) === "C")) return null;
    // Every other uncovered atom must be an end atom on the host (the =O of a sulfonyl or phosphoryl).
    for (const v of analysis._graphData.graph.vertices) {
      const e = elem.get(v.id);
      if (e === "C" || e === "H" || covered.has(v.id) || v.id === host) continue;
      const neighbours = (adj.get(v.id) || []).filter((n) => elem.get(n.vertex.id) !== "H");
      if (neighbours.length !== 1 || neighbours[0].vertex.id !== host) return null;
    }
    const word = _elementWord(elem.get(host));
    const otherItems = _uncoveredAtomItems(analysis, new Set([host]));
    return {
      hostPhrase: (/^[aeiou]/.test(word) ? "an " : "a ") + word + " atom",
      short: _joinItems([..._collapseGroupListShort(_orderGroupsBySeniority(elem.get(host) === "N" ? off.map(_plainHydroxyl) : off)), ...otherItems]),
      std: _joinItems([..._collapseGroupList(_orderGroupsBySeniority(elem.get(host) === "N" ? off.map(_plainHydroxyl) : off)), ...otherItems]),
    };
  }

  // What the contents clause holds: { host } (said on its atom), { phrase } (said as contents) or null (nothing to say).
  function _offCarbonContents(analysis, tier) {
    const split = _offCarbonSplit(analysis);
    if (!split) {
      const phrase = _unsaidAtomsPhrase(analysis);
      if (phrase) return { phrase };
      const ringSide = _ringSideAtomsPhrase(analysis);
      if (ringSide && _amineOnOxygenLink(analysis)) return { amineOnOxygen: true }; // Phase 17-F100b (KD-100)
      const onRingAtom = _ringAtomOxygens(analysis).items; // Phase 17-F146 (KD-146)
      if (onRingAtom.length) return { phrase: ringSide, outside: true, onRingAtom: _joinItems(onRingAtom) };
      return ringSide ? { phrase: ringSide, outside: true } : null;
    }
    const host = _offCarbonHost(analysis, split);
    if (host) return { host };
    const words = tier === OFF_CARBON_CLAUSE_TIER.SHORT
      ? _collapseGroupListShort(_orderGroupsBySeniority(split.off))
      : _collapseGroupList(_orderGroupsBySeniority(split.off));
    return { phrase: _joinItems([..._uncoveredAtomItems(analysis), ...words]) };
  }

  // STANDARD and COMPREHENSIVE: the sentences to push after the scaffold sentences (none when there is nothing to say).
  function _offCarbonClause(analysis, tier) {
    const c = _offCarbonContents(analysis, tier);
    if (!c) return [];
    if (c.host) return [OFF_CARBON_CLAUSE_SUBJECT[tier] + " is bonded to " + c.host.hostPhrase + " that carries " + c.host.std + "."];
    if (c.amineOnOxygen) return ["The amine is on an oxygen atom."]; // Phase 17-F100b (KD-100)
    if (c.onRingAtom) return ["It also has " + c.onRingAtom + ".", ...(c.phrase ? ["Outside the ring it also contains " + c.phrase + "."] : [])]; // Phase 17-F146 (KD-146)
    if (c.outside) return ["Outside the ring it also contains " + c.phrase + "."];
    return ["It also contains " + c.phrase + "."];
  }

  // SHORT: the last sentence, with the clause joined on.
  function _offCarbonShort(analysis, last) {
    const c = _offCarbonContents(analysis, OFF_CARBON_CLAUSE_TIER.SHORT);
    if (!c) return last;
    const stem = last.replace(/\.$/, "");
    if (c.host) return stem + (/ with | bearing /.test(stem) ? ", bonded to " : " bonded to ") + c.host.hostPhrase + " that carries " + c.host.short + ".";
    if (c.amineOnOxygen) return stem + ", with the amine on an oxygen atom."; // Phase 17-F100b (KD-100)
    if (c.onRingAtom) { // Phase 17-F146 (KD-146)
      const joined = stem + (/ with | bearing | containing /.test(stem) ? ", plus " : " with ") + c.onRingAtom;
      return joined + (c.phrase ? ", and " + c.phrase + " outside the ring." : ".");
    }
    if (c.outside) return stem + ", plus " + c.phrase + " outside the ring.";
    return stem + ", plus " + c.phrase + ".";
  }

  // Phase 17-F15 (KD-45, D42's proposal A45): a chain-arm molecule whose carbons are in two or more runs that an atom
  // other than carbon separates (dimethyl sulfide, triethylamine). The chain facts count the longest run only, so the
  // arms said "A single carbon atom." for CSC. This says the true carbon count, the groups the engine names, and every
  // atom no group covers, counted by element. Returns null when the carbons are all joined (every other molecule).
  function _carbonRunsSentence(analysis) {
    const facts = _carbonRunFacts(analysis);
    if (!facts || facts.runs < 2) return null;
    const adj = analysis._adjacency;
    const atomItems = facts.atomItems;

    const said = _orderGroupsBySeniority(_trueEtherGroups(analysis.functionalGroups || [], adj));
    // SHORT keeps the amine subtype word where it names one amine ("a secondary amine"), as today's SHORT does.
    const shortGroups = said.length === 1 && said[0].shortName === "amine" && typeof said[0].subtype === "number"
      ? ["a " + (AMINE_SUBTYPE_NAMES[said[0].subtype] || "amine")]
      : _collapseGroupListShort(said);
    const carbonPhrase = (JOINED_RING_NUMBER_WORDS[facts.carbonCount] || _numberWord(facts.carbonCount)) + " carbon atoms";
    const join = (items) => (items.length === 2 ? items[0] + " and " + items[1] : _formatList(items));
    const shortItems = [carbonPhrase, ...shortGroups, ...atomItems];
    const stdItems = [carbonPhrase, ..._collapseGroupList(said), ...atomItems];
    const comp = ["The structure is open-chain, with " + carbonPhrase + " that are not all joined in one carbon chain."];
    if (stdItems.length > 1) comp.push("It contains " + join(stdItems.slice(1)) + ".");
    return {
      short: "An open-chain structure with " + join(shortItems) + ".",
      std: "An open-chain structure with " + join(stdItems) + ".",
      comp,
    };
  }

  // ===== Phase 17-R2: where a group sits on a five-membered heteroaromatic ring =====
  // Owner's ruling 28 November 2026: ring positions on a five-membered ring are said by relation in SHORT and STANDARD and by
  // number as well in COMPREHENSIVE (proposal B of R1, ruled 1 December 2026). The locant deferral of the Phase 17 plan (section
  // 12) is answered by that ruling; this is its build. Everything here is computed from the heavy-atom bond graph and the
  // elements (bond adjacency, never the order of memberVertexIds: plan I-24). It never reads which nitrogen holds a hydrogen,
  // so the SHORT and STANDARD words are the same for every drawing of one compound by construction.
  // Held back (the text stays as it was): an untyped ring (isoxazole, isothiazole, a triazole), a charged ring atom, both
  // nitrogens substituted, a ring atom with a double bond to an outside atom, more than three ring substituents, fused and
  // joined systems.
  const FIVE_RING_POSITION_TYPES = Object.freeze(["furan", "thiophene", "pyrrole", "imidazole", "pyrazole", "thiazole", "oxazole"]);
  const FIVE_RING_SENIORITY = Object.freeze({ O: 0, S: 1, N: 2 });
  const FIVE_RING_SIZE = 5;
  const FIVE_RING_MAX_SUBSTITUENTS = 3;
  const FIVE_RING_KEY = Object.freeze({ NEXT: "next", FAR: "far", BETWEEN: "between", ONE: "one", NONE: "none", NEXT_PREFIX: "next:", ON_PREFIX: "on:" });
  const FIVE_RING_WORDS = Object.freeze({
    ARTICLE_ONE: "the",
    ARTICLE_MANY: "a",
    NEXT_TO: " carbon next to the ",
    NOT_NEXT_TO: " carbon not next to the ",
    TWO_NEXT_TO: "the two carbons next to the ",
    TWO_NOT_NEXT_TO: "the two carbons not next to the ",
    BETWEEN: "the carbon between the ",
    BETWEEN_SAME: "two ",
    ONLY_ONE: " carbon next to only one of the two ",
    TWO_ONLY_ONE: "the two carbons that are each next to only one of the two ",
    NONE: " carbon not next to ",
    NONE_SAME: "either ",
    BUT_NOT: " but not the ",
    ON_THE: "the ",
    ON_ONE_OF: "one of the ",
    OTHER_CARBON: "the other carbon",
    NEIGHBOURS: ", the two on neighbouring ring atoms",
    NOT_NEIGHBOURS: ", the two on ring atoms that are not neighbours",
    RULE_FROM: "The ring positions are numbered from the ",
    RULE_ONE: ", which is position 1",
    RULE_ROUND: ", round to the ",
    RULE_AT: " at position ",
    RULE_CARRIES: " that carries a branch",
    RULE_OTHER: ", round to the other ",
    RULE_HOLDS: " that holds the hydrogen",
    MOVING_HYDROGEN: "That hydrogen can sit on either nitrogen, so a position that depends on it is given both ways.",
  });

  function _fiveRingPositions(ring, graphData, adjacency) {
    if (!ring || ring.size !== FIVE_RING_SIZE || !ring.aromatic || !FIVE_RING_POSITION_TYPES.includes(ring.type)) return null;
    const members = ring.memberVertexIds;
    const set = new Set(members);
    const vById = new Map(graphData.graph.vertices.map(v => [v.id, v]));
    const el = id => (vById.get(id) && vById.get(id).value && vById.get(id).value.element) || "C";
    const nbIds = id => (adjacency.get(id) || []).map(n => n.vertex.id);
    const ringNb = id => nbIds(id).filter(x => set.has(x));
    const exo = id => nbIds(id).filter(x => !set.has(x));
    for (const id of members) {
      if (ringNb(id).length !== 2) return null;
      if (exo(id).length > 1) return null;
      // a double bond from a ring atom to an atom outside the ring (C=O or C=N drawn on the ring): held back
      if ((adjacency.get(id) || []).some(n => !set.has(n.vertex.id) && n.edge.bondType !== "-")) return null;
      const v = vById.get(id);
      if (v && v.value && v.value._rdkit && v.value._rdkit.formalCharge) return null;
    }
    const hetero = members.filter(id => el(id) !== "C");
    if (hetero.length < 1 || hetero.length > 2) return null;
    if (!hetero.every(id => el(id) in FIVE_RING_SENIORITY)) return null;
    // the ring order, by walking bonds
    const cyc = [members[0]];
    let prev = null;
    while (cyc.length < FIVE_RING_SIZE) {
      const cur = cyc[cyc.length - 1];
      const nx = ringNb(cur).find(x => x !== prev && !cyc.includes(x));
      if (nx === undefined) return null;
      prev = cur;
      cyc.push(nx);
    }
    const idx = new Map(cyc.map((a, i) => [a, i]));
    const dist = (a, b) => { const d = Math.abs(idx.get(a) - idx.get(b)); return Math.min(d, FIVE_RING_SIZE - d); };
    const hs = hetero.slice().sort((a, b) => FIVE_RING_SENIORITY[el(a)] - FIVE_RING_SENIORITY[el(b)]);
    const same = hs.length === 2 && el(hs[0]) === el(hs[1]);
    if (same && hs.every(h => exo(h).length > 0)) return null;
    const nm = id => _elementName(el(id));
    const plural = s => s + "s";
    const K = FIVE_RING_KEY;
    const W = FIVE_RING_WORDS;
    const keyOf = id => {
      if (el(id) !== "C") return K.ON_PREFIX + el(id);
      const adjH = hs.filter(h => dist(id, h) === 1);
      if (hs.length === 1) return adjH.length ? K.NEXT : K.FAR;
      if (adjH.length === 2) return K.BETWEEN;
      if (adjH.length === 0) return K.NONE;
      return same ? K.ONE : K.NEXT_PREFIX + el(adjH[0]);
    };
    const sizeOf = key => members.filter(m => keyOf(m) === key).length;
    const hasBetween = members.some(m => keyOf(m) === K.BETWEEN);
    const X = nm(hs[0]);
    const Y = hs.length === 2 ? nm(hs[1]) : null;
    // singular and plural position words for a class of ring atom
    const words = key => {
      const art = sizeOf(key) === 1 ? W.ARTICLE_ONE : W.ARTICLE_MANY;
      if (key.indexOf(K.ON_PREFIX) === 0) {
        const e = _elementName(key.slice(K.ON_PREFIX.length));
        const n = hs.filter(h => el(h) === key.slice(K.ON_PREFIX.length)).length;
        return { sing: n === 1 ? W.ON_THE + e : W.ON_ONE_OF + plural(e), plur: null };
      }
      if (key === K.NEXT) return { sing: art + W.NEXT_TO + X, plur: W.TWO_NEXT_TO + X };
      if (key === K.FAR) return { sing: art + W.NOT_NEXT_TO + X, plur: W.TWO_NOT_NEXT_TO + X };
      if (key === K.BETWEEN) return { sing: W.BETWEEN + (same ? W.BETWEEN_SAME + plural(X) : X + " and the " + Y), plur: null };
      if (key === K.ONE) return { sing: art + W.ONLY_ONE + plural(X), plur: W.TWO_ONLY_ONE + plural(X) };
      if (key === K.NONE) return { sing: art + W.NONE + (same ? W.NONE_SAME + X : "the " + X + " or the " + Y), plur: null };
      const e = _elementName(key.slice(K.NEXT_PREFIX.length));
      const other = e === X ? Y : X;
      return { sing: art + W.NEXT_TO + e + (hasBetween ? W.BUT_NOT + other : ""), plur: null };
    };
    // numbering (the rule is the Hantzsch-Widman convention for a monocyclic five-ring; its test is the positions check)
    const numFrom = (start, sign) => { const m = new Map(); for (let k = 0; k < FIVE_RING_SIZE; k++) m.set(cyc[(idx.get(start) + sign * k + 2 * FIVE_RING_SIZE) % FIVE_RING_SIZE], k + 1); return m; };
    const towards = (s, o) => { const f = numFrom(s, 1); const b = numFrom(s, -1); return f.get(o) <= b.get(o) ? f : b; };
    const subs = members.filter(m => exo(m).length > 0);
    const loc = map => subs.map(a => map.get(a)).sort((x, y) => x - y);
    let maps = [];
    let tie = false;
    let rule = "";
    let mobile = false;
    if (hs.length === 1) {
      const a = numFrom(hs[0], 1);
      const b = numFrom(hs[0], -1);
      const la = loc(a);
      const lb = loc(b);
      let cmp = 0;
      for (let i = 0; i < la.length && cmp === 0; i++) cmp = la[i] - lb[i];
      maps = [cmp <= 0 ? a : b];
      tie = cmp === 0 && subs.some(s => a.get(s) !== b.get(s));
      rule = W.RULE_FROM + X + W.RULE_ONE + ".";
    } else if (!same) {
      maps = [towards(hs[0], hs[1])];
      rule = W.RULE_FROM + X + W.RULE_ONE + W.RULE_ROUND + Y + W.RULE_AT + maps[0].get(hs[1]) + ".";
    } else {
      const sub = hs.filter(h => exo(h).length > 0);
      if (sub.length === 1) {
        const o = hs.find(h => h !== sub[0]);
        maps = [towards(sub[0], o)];
        rule = W.RULE_FROM + X + W.RULE_CARRIES + W.RULE_ONE + W.RULE_OTHER + X + W.RULE_AT + maps[0].get(o) + ".";
      } else {
        maps = [towards(hs[0], hs[1]), towards(hs[1], hs[0])];
        mobile = true;
        rule = W.RULE_FROM + X + W.RULE_HOLDS + W.RULE_ONE + W.RULE_OTHER + X + W.RULE_AT + maps[0].get(hs[1]) + ".";
      }
    }
    const numsOf = atom => [...new Set(maps.map(m => m.get(atom)))].sort((x, y) => x - y);
    const andList = ns => ns.length === 1 ? String(ns[0]) : ns.length === 2 ? ns[0] + " and " + ns[1] : ns.slice(0, -1).join(", ") + ", and " + ns[ns.length - 1];
    const sets = [...new Set(maps.map(m => loc(m).join(",")))].sort().map(s => s.split(",").map(Number));
    const setText = (sets[0].length === 1 ? "position " : "positions ") + sets.map(andList).join(sets[0].length === 1 ? " or " : ", or ");
    const varies = sets.length > 1 || subs.some(s => numsOf(s).length > 1);
    // is the neighbour relation of two attachment atoms already fixed by their two classes?
    const pairAmbiguous = (a, b) => {
      const ka = keyOf(a);
      const kb = keyOf(b);
      const seen = new Set();
      for (const x of members) for (const y of members) {
        if (x === y || keyOf(x) !== ka || keyOf(y) !== kb) continue;
        seen.add(dist(x, y) === 1);
      }
      return seen.size > 1;
    };
    return {
      set, keyOf, sizeOf, words, dist, maps, tie, mobile, rule, numsOf, setText, varies, pairAmbiguous, subs,
    };
  }

  // The group list of SHORT ("short") or STANDARD ("std") with position words, or null when nothing would be added.
  function _fiveRingPositionPlan(ring, ringSubstituents, sideChainFound, branchPoints, groups, graphData, adjacency, tier) {
    const pos = _fiveRingPositions(ring, graphData, adjacency);
    if (!pos) return null;
    const n = ringSubstituents.length;
    if (n > FIVE_RING_MAX_SUBSTITUENTS || branchPoints.length > FIVE_RING_MAX_SUBSTITUENTS) return null;
    const nameOf = tier === "std" ? _groupDisplayName : _shortGroupName;
    const ordered = _orderGroupsBySeniority(ringSubstituents);
    const keyFor = g => {
      if (/^[NOS]-/.test(g.shortName || "")) return null; // "an N-methyl group" already says where it is
      if ((g.atoms || []).some(a => pos.set.has(a))) return null; // a group that is partly in the ring is not "on" it
      return pos.keyOf(g.attachmentVertexId);
    };
    let said = 0;
    // when a class holds two carbons and a second thing lands in it, say "the other carbon ..." (aromatic ring atoms
    // carry one branch each, so the second is always the other one)
    const used = new Map();
    const singFor = key => {
      const u = used.get(key) || 0;
      used.set(key, u + 1);
      const s = pos.words(key).sing;
      return u === 1 && pos.sizeOf(key) === 2 ? s.replace(/^a carbon/, FIVE_RING_WORDS.OTHER_CARBON) : s;
    };
    const buckets = [];
    for (const g of ordered) {
      // Phase 17-R2-2: keyed as every other tier path keys (F12-2), so a halogen of each element is its own group.
      const bucketKey = _collapseKey(g);
      let b = buckets.find(x => x.bucketKey === bucketKey);
      if (!b) { b = { bucketKey, items: [] }; buckets.push(b); }
      b.items.push({ g, key: keyFor(g) });
    }
    const texts = buckets.map(b => {
      const c = b.items.length;
      if (c === 1) {
        const it = b.items[0];
        if (!it.key) return nameOf(it.g);
        said++;
        return nameOf(it.g) + " on " + singFor(it.key);
      }
      const base = nameOf(b.items[0].g).replace(/^an? /, "");
      const head = _numberWord(c) + " " + (base.includes(" (") ? base.replace(" (", "s (") : base + "s");
      if (b.items.some(it => !it.key)) return head;
      const byKey = [];
      for (const it of b.items) { let k = byKey.find(x => x.key === it.key); if (!k) { k = { key: it.key, c: 0 }; byKey.push(k); } k.c++; }
      // a fixed order of the classes, so the sentence never depends on how the molecule was drawn
      const isPositive = key => key === FIVE_RING_KEY.NEXT || key === FIVE_RING_KEY.BETWEEN || key === FIVE_RING_KEY.ONE
        || key.indexOf(FIVE_RING_KEY.NEXT_PREFIX) === 0 || key.indexOf(FIVE_RING_KEY.ON_PREFIX) === 0;
      byKey.sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
      byKey.sort((x, y) => (isPositive(y.key) ? 1 : 0) - (isPositive(x.key) ? 1 : 0));
      const can = k => k.c === 1 || (k.c === pos.sizeOf(k.key) && !!pos.words(k.key).plur && !used.get(k.key));
      if (byKey.some(k => !can(k))) return head;
      const part = k => {
        if (k.c === 1) return singFor(k.key);
        used.set(k.key, k.c);
        return pos.words(k.key).plur;
      };
      said++;
      if (byKey.length === 1) return head + " on " + part(byKey[0]);
      const bits = byKey.map(k => _numberWord(k.c) + " on " + part(k));
      return head + ", " + (bits.length === 2 ? bits[0] + " and " + bits[1] : _formatList(bits));
    });
    // side chain: a position only when exactly one branch carries the side-chain groups and no ring substituent shares its ring atom
    // (two side chains: only when they sit on the two carbons of one class, "side chains on the two carbons next to ...")
    let sideAtom = null;
    let sideWords = null;
    if (sideChainFound && sideChainFound.groups.length > 0) {
      const carrying = branchPoints.filter(bp => {
        const ids = _branchAtomIds(bp.branchRootId, pos.set, adjacency);
        return sideChainFound.groups.some(g => (g.atoms || []).some(a => ids.has(a)));
      });
      const free = carrying.every(c => !ringSubstituents.some(s => s.attachmentVertexId === c.attachmentVertexId));
      if (sideChainFound.branchCount === 1 && carrying.length === 1 && free) {
        sideAtom = carrying[0].attachmentVertexId;
        sideWords = singFor(pos.keyOf(sideAtom));
        said++;
      } else if (sideChainFound.branchCount === 2 && carrying.length === 2 && free) {
        const k0 = pos.keyOf(carrying[0].attachmentVertexId);
        const k1 = pos.keyOf(carrying[1].attachmentVertexId);
        if (k0 === k1 && carrying[0].attachmentVertexId !== carrying[1].attachmentVertexId && pos.sizeOf(k0) === 2 && pos.words(k0).plur && !used.get(k0)) {
          sideWords = pos.words(k0).plur;
          said++;
        }
      }
    }
    // two ring substituents whose classes leave open whether they are neighbours
    let pair = "";
    if (n === 2 && sideAtom == null && sideChainFound.groups.length === 0) {
      const a = ringSubstituents[0].attachmentVertexId;
      const b = ringSubstituents[1].attachmentVertexId;
      if (a !== b && pos.pairAmbiguous(a, b)) {
        pair = pos.dist(a, b) === 1 ? FIVE_RING_WORDS.NEIGHBOURS : FIVE_RING_WORDS.NOT_NEIGHBOURS;
        said++;
      }
    }
    if (said === 0) return null;
    return { texts, pair, sideWords };
  }

  // COMPREHENSIVE: the numbering sentence, the positions for the branch-count line, and a number per branch (or null).
  function _fiveRingPositionSentences(ring, sorted, orderedSorted, graphData, adjacency) {
    const pos = _fiveRingPositions(ring, graphData, adjacency);
    if (!pos || sorted.length > FIVE_RING_MAX_SUBSTITUENTS) return null; // more than three branches: held back in every tier
    const intro = [pos.rule];
    if (pos.mobile && pos.varies) intro.push(FIVE_RING_WORDS.MOVING_HYDROGEN);
    const perBranch = pos.tie ? null : orderedSorted.map(b => "position " + pos.numsOf(b.attachmentVertexId).join(" or "));
    return { intro, setText: pos.setText, perBranch };
  }
  // ===== end of Phase 17-R2 =====

  // ===== Phase 17-F48 (KD-48): a non-aromatic ring says its ring double and triple bonds, counted =====
  // The classifier types any non-aromatic six-carbon ring "cyclohexane", so cyclohexene and the benzoquinones read "A cyclohexane ring."
  // A ring with a ring double or triple bond is said by its size, as every other ring size already is, and the bonds are counted:
  // SHORT and STANDARD "A six-membered ring with one double bond in the ring.", COMPREHENSIVE "The ring has one double bond, between
  // two carbon atoms." Aromatic rings and rings with only single bonds are untouched. The analysis itself is never changed; the three
  // assemblers read a view of it (D48 proposal R48b, measured 11 December 2026).
  function _ringBondCounts(ring, graphData) {
    const out = { double: 0, triple: 0, pairs: [] };
    if (!ring || ring.aromatic || !graphData) return out;
    const members = new Set(ring.memberVertexIds);
    const byId = new Map(graphData.graph.vertices.map((v) => [v.id, v]));
    const elementOf = (v) => (v && v.value && v.value.element) || "C";
    for (const e of graphData.graph.edges) {
      if (!members.has(e.sourceId) || !members.has(e.targetId) || e.isPartOfAromaticRing) continue;
      if (e.bondType !== "=" && e.bondType !== "#") continue;
      if (e.bondType === "=") out.double++; else out.triple++;
      out.pairs.push({ bond: e.bondType, ends: [elementOf(byId.get(e.sourceId)), elementOf(byId.get(e.targetId))].sort() });
    }
    return out;
  }

  function _ringBondWords(counts) {
    const items = [];
    if (counts.double) items.push(_numberWord(counts.double) + (counts.double === 1 ? " double bond" : " double bonds"));
    if (counts.triple) items.push(_numberWord(counts.triple) + (counts.triple === 1 ? " triple bond" : " triple bonds"));
    return items.join(" and ");
  }

  // SHORT and STANDARD: the clause that follows the ring noun ("" when the ring has no ring double or triple bond).
  function _ringBondClause(ring, graphData, afterHeteroClause) {
    const counts = _ringBondCounts(ring, graphData);
    if (!counts.double && !counts.triple) return "";
    return (afterHeteroClause ? ", with " : " with ") + _ringBondWords(counts) + " in the ring";
  }

  // COMPREHENSIVE: one sentence, naming the elements at the ends of the bonds where every bond joins the same pair (or null).
  function _ringBondSentence(ring, graphData) {
    const counts = _ringBondCounts(ring, graphData);
    if (!counts.double && !counts.triple) return null;
    const endWords = (p) => (p.ends[0] === p.ends[1]
      ? "two " + _elementWord(p.ends[0]) + " atoms"
      : _aOrAnElement(_elementWord(p.ends[0])) + " " + _elementWord(p.ends[0]) + " atom and " + _aOrAnElement(_elementWord(p.ends[1])) + " " + _elementWord(p.ends[1]) + " atom");
    const kinds = [...new Set(counts.pairs.map(endWords))];
    const total = counts.double + counts.triple;
    const between = kinds.length === 1 ? (total === 1 ? ", between " + kinds[0] : ", each between " + kinds[0]) : "";
    return "The ring has " + _ringBondWords(counts) + between + ".";
  }

  // The view every assembler reads: a "cyclohexane" ring with a ring double or triple bond is typed by its size instead.
  function _ringBondView(analysis) {
    if (!analysis || analysis._ringBondView) return analysis;
    const view = Object.assign({}, analysis, { _ringBondView: true });
    view.rings = (analysis.rings || []).map((r) => {
      if (r.type !== "cyclohexane") return r;
      const counts = _ringBondCounts(r, analysis._graphData);
      if (!counts.double && !counts.triple) return r;
      return Object.assign({}, r, { type: "six-membered" });
    });
    return view;
  }
  // ===== end of Phase 17-F48 =====

  // ===== Phase 17-F128 (KD-128): a ring bond inside a joined, fused or bridged system is said, per ring, in every tier =====
  // F48 said a ring's double and triple bonds only at the three single-ring sites. A ring of a joined, fused or bridged system now carries the
  // same words: "with one double bond in the ring" in SHORT and STANDARD, F48's own sentence after the ring's sentence in COMPREHENSIVE. An
  // alkene or alkyne group that a ring phrase now says is dropped from the group list, only where a ring list is shown (D128's variant A).
  function _ringHasBonds(ring, graphData) {
    const c = _ringBondCounts(ring, graphData);
    return c.double + c.triple > 0;
  }

  // An alkene or alkyne group whose atoms all lie in one non-aromatic ring of `rings` that has a ring bond: that ring's phrase says it.
  function _ringBondCovers(g, rings, graphData) {
    if (!g || (g.shortName !== "alkene" && g.shortName !== "alkyne")) return false;
    const atoms = g.atoms || [];
    if (atoms.length < 2) return false;
    return rings.some((r) => !r.aromatic && atoms.every((a) => r.memberVertexIds.includes(a)) && _ringHasBonds(r, graphData));
  }

  // COMPREHENSIVE: the bond sentence(s) for rings the caller has just described together; `noun` names the group ("rings"). Null when none has a ring bond.
  function _ringGroupBondSentence(group, graphData, noun) {
    const sents = group.map((r) => _ringBondSentence(r, graphData));
    if (sents.every((s) => s === null)) return null;
    if (group.length === 1) return sents[0];
    const tail = (s) => s.replace(/^The ring has /, "");
    const distinct = [...new Set(sents.filter((s) => s !== null))];
    if (distinct.length === 1 && sents.every((s) => s !== null)) return "Each ring has " + tail(distinct[0]);
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    return distinct.map((s) => {
      const m = sents.filter((x) => x === s).length;
      const of = " of the " + _numberWord(group.length) + " " + noun;
      return (m === 1 ? "One" + of + " has " : cap(_numberWord(m)) + of + " each have ") + tail(s);
    }).join(" ");
  }

  // SHORT and STANDARD fall-back for rings that share atoms: ", one with one double bond in the ring," ("" when no ring has a ring bond).
  function _ringBondWordsList(rings, graphData) {
    const groups = new Map();
    for (const r of rings) {
      const c = _ringBondCounts(r, graphData);
      if (!c.double && !c.triple) continue;
      const k = _ringBondWords(c);
      groups.set(k, (groups.get(k) || 0) + 1);
    }
    if (groups.size === 0) return "";
    const items = [...groups].map(([k, n]) => (n === rings.length ? "each" : _numberWord(n)) + " with " + k + " in the ring");
    return ", " + (items.length === 2 ? items[0] + " and " + items[1] : _formatList(items)) + ",";
  }
  // ===== end of Phase 17-F128 =====

  // =========================================================================
  // Phase 17-F47 (KD-47, 12 December 2026): an ion says its charge and names its charged group; a charged oxygen is never "a hydroxyl".
  //
  // Cause (D48, mathpix-chemistry-classify.js analyseStructure): the catalogue's carboxylic-acid and hydroxyl rows need the hydrogen, so for
  // an ion the legacy graph-walk detector runs and names the neutral parent ("a carboxylic acid" for acetate, "a hydroxyl group" for an
  // O-). The prose now reads the formal charge off the graph and (1) says it, (2) names the charged group, (3) withdraws "hydroxyl"
  // from any one-connected O-. The analysis itself (and so the data field) is never changed: every assembler reads a VIEW of it.
  //
  // A charge is read out only on an atom with no oppositely charged neighbour to cancel it. A nitro group, an N-oxide, an azide, a diazo
  // group, an isocyanide, carbon monoxide and ozone are drawing conventions and are never read out (their charges are paired).
  //
  // Group order (seat ruling, 12 December 2026): a charged group takes the place of its neutral parent in the seniority order, just ahead
  // of it: carboxylate before carboxylic acid, ammonium before amine, sulfonate before sulfonic acid (an anion before a cation). See
  // _ionParentOf, which _seniorityRank and _shouldDeferGroupOrder read.
  // =========================================================================
  const ION_MINUS = "−";
  function _ionElem(v) { return (v && v.value && v.value.element) || "C"; }
  function _ionCharge(v) { return (v && v.value && v.value._rdkit && v.value._rdkit.formalCharge) || 0; }
  function _ionHCount(v) { return (v && v.value && v.value.bracket && v.value.bracket.hcount) || 0; }
  function _ionJoin(items) { return items.length === 2 ? items[0] + " and " + items[1] : _formatList(items); }

  // The number of separate pieces the graph is drawn in (a salt is more than one).
  function _ionFragmentCount(analysis) {
    const g = analysis._graphData, adj = analysis._adjacency;
    const seen = new Set();
    let n = 0;
    for (const v of g.graph.vertices) {
      if (seen.has(v.id)) continue;
      n++;
      const stack = [v.id];
      while (stack.length) {
        const id = stack.pop();
        if (seen.has(id)) continue;
        seen.add(id);
        for (const m of adj.get(id) || []) if (!seen.has(m.vertex.id)) stack.push(m.vertex.id);
      }
    }
    return n;
  }

  // The charged atoms that are an ion's charge, or null. A positive atom bonded to negative atoms that cancel it exactly is a drawing
  // convention and is left out (with the atoms that cancel it).
  function _ionCharges(analysis) {
    const g = analysis._graphData, adj = analysis._adjacency;
    if (!g || !adj) return null;
    const charged = g.graph.vertices.filter((v) => _ionCharge(v) !== 0);
    if (!charged.length) return null;
    const paired = new Set();
    for (const v of charged) {
      const q = _ionCharge(v);
      if (q <= 0) continue;
      const picks = [];
      let left = q;
      for (const m of adj.get(v.id) || []) {
        const mq = _ionCharge(m.vertex);
        if (left > 0 && mq < 0 && !paired.has(m.vertex.id) && -mq <= left) { picks.push(m.vertex.id); left += mq; }
      }
      if (left === 0) { paired.add(v.id); for (const id of picks) paired.add(id); }
    }
    const ionic = charged.filter((v) => !paired.has(v.id));
    if (!ionic.length) return null;
    return { ionic, net: ionic.reduce((s, v) => s + _ionCharge(v), 0), fragments: _ionFragmentCount(analysis) };
  }

  // The charge items, one per kind of charged atom: "a negative charge on an oxygen atom", "positive charges on two ring nitrogen atoms".
  function _ionChargeItems(analysis, atoms) {
    const g = analysis._graphData;
    const totals = new Map();
    for (const v of g.graph.vertices) totals.set(_ionElem(v), (totals.get(_ionElem(v)) || 0) + 1);
    const buckets = new Map();
    for (const v of atoms) {
      const q = _ionCharge(v);
      const inRing = !!(v.value && v.value.rings && v.value.rings.length);
      const key = [q, _ionElem(v), inRing ? "r" : ""].join("|");
      if (!buckets.has(key)) buckets.set(key, { q, el: _ionElem(v), inRing, n: 0 });
      buckets.get(key).n++;
    }
    const out = [];
    for (const b of buckets.values()) {
      const word = _elementWord(b.el);
      if (word === "") continue;
      const sign = b.q > 0 ? "positive" : "negative";
      const only = totals.get(b.el) === 1;
      const noun = (b.inRing && !only ? "ring " : "") + word + " atom";
      if (Math.abs(b.q) !== 1) out.push((b.n === 1 ? "a charge of " : "charges of ") + Math.abs(b.q) + (b.q > 0 ? "+" : ION_MINUS) + " on " + (b.n === 1 ? (only ? "the " : _aOrAnElement(noun) + " ") + noun : _numberWord(b.n) + " " + noun + "s"));
      else if (b.n === 1) out.push("a " + sign + " charge on " + (only ? "the " : _aOrAnElement(noun) + " ") + noun);
      else out.push(sign + " charges on " + _numberWord(b.n) + " " + noun + "s");
    }
    return out;
  }
  function _ionNetWords(net) { return net === 0 ? "no overall charge" : "an overall charge of " + Math.abs(net) + (net > 0 ? "+" : ION_MINUS); }

  // STANDARD and COMPREHENSIVE: one sentence, or null.
  function _ionSentence(analysis) {
    const ions = _ionCharges(analysis);
    if (!ions) return null;
    const items = _ionChargeItems(analysis, ions.ionic);
    if (!items.length) return null;
    if (ions.net !== 0) return "This is an ion: it carries " + _ionJoin(items) + ", giving " + _ionNetWords(ions.net) + ".";
    if (ions.fragments > 1) return "It is drawn as separate ions: " + _ionJoin(items) + ", with no overall charge.";
    return "It is a zwitterion: it carries " + _ionJoin(items) + ", and has no overall charge.";
  }

  // SHORT: a clause joined to the last sentence, for the charged atoms no charged-group word already says. `spoken` is the whole SHORT text so far:
  // a group says its charge only if its word is in it, plural or not (SHORT hides every group's name behind "four functional groups" past three, and then says no charge).
  function _ionShortClause(analysis, last, spoken) {
    const ions = _ionCharges(analysis);
    if (!ions) return last;
    const said = new Set();
    for (const grp of analysis.functionalGroups || []) if (grp._ionDisplay && spoken.includes(grp._ionDisplay.short.replace(/^an? /, ""))) for (const a of grp.atoms || []) said.add(a);
    const items = _ionChargeItems(analysis, ions.ionic.filter((v) => !said.has(v.id)));
    if (!items.length) return last;
    return last.replace(/\.$/, "") + ", with " + _ionJoin(items) + ".";
  }

  // The neutral parent a charged-group shortName takes its place beside in the seniority order, or null for any other name.
  function _ionParentOf(shortName) {
    if (typeof shortName !== "string") return null;
    if (shortName === "ion-carboxylate") return "acid";
    if (shortName === "ion-sulfonate") return "sulfonic acid";
    if (shortName === "ion-sulfate") return "hydrogen sulfate"; // Phase 17-F99 (KD-99)
    if (shortName === "ion-sulfamate") return "sulfamic acid"; // Phase 17-F167 (KD-167)
    if (shortName === "ion-oxygen-minus") return "hydroxyl";
    if (shortName === "ion-sulfur-minus") return "thiol";
    if (/^ion-ammonium-\d$/.test(shortName)) return "amine";
    return null;
  }

  // The group list an ion's sentences take, { groups, changed }: a neutral group word on a charged atom is withdrawn and the charged
  // group is named in its place (carboxylate, sulfonate, a charged oxygen or sulfur atom, ammonium). A "hydroxyl" on ANY one-connected
  // O- is withdrawn, also where the charge is a drawing convention (an N-oxide, a charge-separated sulfoxide, a nitronate); the oxygen is
  // then counted by the existing atom clauses.
  function _ionGroups(analysis) {
    let groups = analysis.functionalGroups || [];
    let oxideChanged = false;
    if (analysis._graphData) {
      const minus = new Set(analysis._graphData.graph.vertices.filter((v) => _ionElem(v) === "O" && _ionCharge(v) === -1).map((v) => v.id));
      const keptX = groups.filter((grp) => !(grp.shortName === "hydroxyl" && (grp.atoms || []).some((a) => minus.has(a))));
      if (keptX.length !== groups.length) { groups = keptX; oxideChanged = true; }
    }
    const ions = _ionCharges(analysis);
    if (!ions) return { groups, changed: oxideChanged };
    const g = analysis._graphData, adj = analysis._adjacency;
    const NEUTRAL_WORDS = new Set(["acid", "hydroxyl", "amine", "sulfonic acid", "hydrogen sulfate", "sulfamic acid", "thiol", "aldehyde", "ketone"]);
    let kept = groups.slice();
    const added = [];
    const dropHolding = (atomIds, names) => { kept = kept.filter((grp) => !(names.has(grp.shortName) && (grp.atoms || []).some((a) => atomIds.includes(a)))); };
    const claimedByOther = (id) => kept.concat(added).some((grp) => (grp.atoms || []).includes(id));
    for (const v of ions.ionic) {
      const el = _ionElem(v), q = _ionCharge(v);
      const inRing = !!(v.value && v.value.rings && v.value.rings.length);
      const nbs = adj.get(v.id) || [];
      if (inRing) continue; // a charged ring atom: the ring's own words stay (urate), the charge sentence says the charge
      if ((el === "O" || el === "S") && q === -1 && nbs.length === 1 && nbs[0].edge.bondType === "-") {
        dropHolding([v.id], NEUTRAL_WORDS);
        const host = nbs[0].vertex;
        const hostNbs = adj.get(host.id) || [];
        const dblO = hostNbs.filter((m) => m.edge.bondType === "=" && _ionElem(m.vertex) === "O" && _ionCharge(m.vertex) === 0);
        if (el === "O" && _ionElem(host) === "C" && dblO.length === 1) {
          dropHolding([host.id, dblO[0].vertex.id], new Set(["aldehyde", "ketone"]));
          if (!claimedByOther(host.id) && !claimedByOther(dblO[0].vertex.id)) {
            added.push({ name: "carboxylate", shortName: "ion-carboxylate", shorthand: null, atoms: [host.id, dblO[0].vertex.id, v.id], _ionDisplay: { std: "a negatively charged carboxylate group (–COO⁻)", short: "a negatively charged carboxylate group" } });
            continue;
          }
        }
        if (el === "O" && _ionElem(host) === "S" && dblO.length === 2 && hostNbs.some((m) => _ionElem(m.vertex) === "C") && !claimedByOther(host.id)) {
          added.push({ name: "sulfonate", shortName: "ion-sulfonate", shorthand: null, atoms: [host.id, dblO[0].vertex.id, dblO[1].vertex.id, v.id], _ionDisplay: { std: "a negatively charged sulfonate group (–SO₃⁻)", short: "a negatively charged sulfonate group" } });
          continue;
        }
        // Phase 17-F99 (KD-99): the charged form of a sulfate monoester, S(=O)(=O)(O-) with no carbon on the sulfur and one oxygen that leads to a carbon.
        const esterO = hostNbs.filter((m) => m.edge.bondType === "-" && _ionElem(m.vertex) === "O" && m.vertex.id !== v.id && (adj.get(m.vertex.id) || []).length === 2 && (adj.get(m.vertex.id) || []).some((k) => _ionElem(k.vertex) === "C"));
        if (el === "O" && _ionElem(host) === "S" && dblO.length === 2 && hostNbs.length === 4 && esterO.length === 1 && !claimedByOther(host.id)) {
          added.push({ name: "sulfate", shortName: "ion-sulfate", shorthand: null, atoms: [host.id, dblO[0].vertex.id, dblO[1].vertex.id, esterO[0].vertex.id, v.id], _ionDisplay: { std: "a negatively charged sulfate group (–OSO₃⁻)", short: "a negatively charged sulfate group" } });
          continue;
        }
        // Phase 17-F167 (KD-167): the charged form of a sulfamic acid on carbon, S(=O)(=O)(O-) with no carbon on the sulfur and one nitrogen that leads to a carbon.
        const amineN = hostNbs.filter((m) => m.edge.bondType === "-" && _ionElem(m.vertex) === "N" && _ionCharge(m.vertex) === 0 &&
          (adj.get(m.vertex.id) || []).every((k) => k.edge.bondType === "-" && (k.vertex.id === host.id || (_ionElem(k.vertex) === "C" && !(adj.get(k.vertex.id) || []).some((x) => x.edge.bondType === "=" && _ionElem(x.vertex) !== "C")))) &&
          (adj.get(m.vertex.id) || []).length >= 2);
        if (el === "O" && _ionElem(host) === "S" && dblO.length === 2 && hostNbs.length === 4 && amineN.length === 1 && !claimedByOther(host.id) && !claimedByOther(amineN[0].vertex.id)) {
          added.push({ name: "sulfamate", shortName: "ion-sulfamate", shorthand: null, atoms: [host.id, dblO[0].vertex.id, dblO[1].vertex.id, amineN[0].vertex.id, v.id], _ionDisplay: { std: "a negatively charged sulfamate group" + ((adj.get(amineN[0].vertex.id) || []).length === 2 ? " (–NHSO₃⁻)" : ""), short: "a negatively charged sulfamate group" } });
          continue;
        }
        const word = _elementWord(el);
        added.push({ name: "charged " + word, shortName: "ion-" + word + "-minus", shorthand: null, atoms: [v.id], _ionDisplay: { std: "a negatively charged " + word + " atom (–" + el + "⁻)", short: "a negatively charged " + word + " atom" } });
        continue;
      }
      if (el === "N" && q === 1 && nbs.every((m) => m.edge.bondType === "-")) {
        dropHolding([v.id], NEUTRAL_WORDS);
        const h = _ionHCount(v);
        if (h >= 1 && nbs.some((m) => _ionElem(m.vertex) === "C")) {
          const glyph = h === 3 ? "–NH₃⁺" : h === 2 ? "–NH₂⁺–" : "–NH⁺<";
          added.push({ name: "ammonium", shortName: "ion-ammonium-" + h, shorthand: null, atoms: [v.id], _ionDisplay: { std: "a positively charged ammonium group (" + glyph + ")", short: "a positively charged ammonium group" } });
        }
        continue;
      }
    }
    const changed = oxideChanged || kept.length !== groups.length || added.length > 0;
    return { groups: changed ? kept.concat(added) : groups, changed };
  }

  // The view every assembler reads (the analysis itself is never changed).
  function _ionView(analysis) {
    if (!analysis || analysis._ionView) return analysis;
    const view = Object.assign({}, analysis, { _ionView: true });
    const ig = _ionGroups(analysis);
    if (ig.changed) {
      view.functionalGroups = ig.groups;
      // The two-ends arms read a neutral amine or ether at the centre; an ion takes the open-chain sentences.
      if (view.scaffoldType === "central-heteroatom" || view.scaffoldType === "bridged-acyclic") { view.scaffoldType = "chain"; view.centralHeteroatom = null; view.bridgedAcyclic = null; }
    }
    return view;
  }

  // =========================================================================
  // Phase 17-F35 (KD-35, D48's proposal A35): a molecule with no carbon says its atoms, counted, hydrogens included, in all four text forms:
  // "A carbon-free structure of one nitrogen atom, three oxygen atoms, and one hydrogen atom." (SHORT and STANDARD) and "The structure contains no
  // carbon atoms. It is made of ..." (COMPREHENSIVE). It says nothing of how the atoms are joined (seat ruling: A35, not B35).
  // Phase 17-F67 (KD-67): water says its atoms like any other one-piece molecule (it was ruled empty until 30 December 2026), and a carbon-free
  // drawing in pieces is described by the F126 path below, piece by piece, so this helper still returns null for it.
  // It stays empty here for: a drawing in two or more pieces (a salt), a ring (a carbon-free ring keeps its ring
  // arm, e.g. cyclo-octasulfur), and an element the engine has no word for. The atoms are listed alphabetically by element word, hydrogens last.
  // An ion's charge is said by the F47 sentence (STANDARD, COMPREHENSIVE) or clause (SHORT), exactly as for any ion.
  // =========================================================================
  function _carbonFreeAtomWord(word, n) { return _numberWord(n) + " " + word + (n === 1 ? " atom" : " atoms"); }
  function _carbonFreeAtoms(analysis) {
    const g = analysis._graphData, adj = analysis._adjacency;
    if (!g || !adj || (analysis.rings || []).length > 0) return null;
    const vs = g.graph.vertices;
    if (!vs.length || vs.some((v) => _ionElem(v) === "C")) return null;
    if (_ionFragmentCount(analysis) > 1) return null; // a salt: said piece by piece (F67, _separateParts)
    const heavy = vs.filter((v) => _ionElem(v) !== "H");
    const hydrogens = vs.reduce((s, v) => s + _ionHCount(v), 0) + (vs.length - heavy.length);
    if (heavy.some((v) => _elementWord(_ionElem(v)) === "")) return null;
    const counts = new Map();
    for (const v of heavy) counts.set(_ionElem(v), (counts.get(_ionElem(v)) || 0) + 1);
    const items = [...counts].sort((a, b) => (_elementWord(a[0]) < _elementWord(b[0]) ? -1 : 1)).map(([e, n]) => _carbonFreeAtomWord(_elementWord(e), n));
    if (hydrogens > 0) items.push(_carbonFreeAtomWord("hydrogen", hydrogens));
    if (!items.length) return null;
    const body = "A carbon-free structure of " + _ionJoin(items) + ".";
    return { short: body, std: body, comp: ["The structure contains no carbon atoms.", "It is made of " + _ionJoin(items) + "."] };
  }

  function _assembleDescription(analysis, pubchemData, options) {
    analysis = _ionView(analysis);
    analysis = _ringBondView(analysis);
    const detail = options?.detail ?? "standard";
    const maxWords = options?.maxWords ?? 150;
    // Phase 15-2c (LOCK 5): centralHeteroatom + bridgedAcyclic added to
    // destructure; populated only when scaffoldType matches their respective
    // arm, null otherwise (analyseStructure return-shape is purely additive).
    const { rings, functionalGroups, chain, heavyAtomCount, scaffoldType, stereoEmission,
            centralHeteroatom, bridgedAcyclic, _graphData, _adjacency } = analysis;
    // Phase 17-F105 (KD-105): a group that touches no carbon is not said to be on the carbon (all three tiers).
    const groups = _carbonSentenceGroups(analysis, functionalGroups || []);

    // Short tier — delegate to dedicated assembler
    if (detail === "short") {
      return _assembleShortDescription(analysis, pubchemData);
    }
    const parts = [];

    // --- 1. Compound name with formula/weight opener (Phase 8C-1) ---
    // Phase 17-F9-2 (KD-64, rulings 29 and 30 November 2026): the opener's name is the sugar table's entry or there is
    // none, and PubChem's answer (name, formula, weight, element list) is read only on a table hit. Off the table the
    // text is exactly the text with no PubChem data. Same choice in all three tiers.
    const sugarName = _sugarName(analysis);
    const name = sugarName || null;
    const pc = sugarName ? pubchemData : null;

    // Parse formula and weight from the PubChem answer (table hit only)
    const formula = pc?.inchi
      ? utils.parseInChIFormula(pc.inchi)
      : null;
    const weight = pc?.molecularWeight;

    // Build opener: "Name (formula, molecular weight X)."
    const formulaUnicode = formula ? _formatFormulaUnicode(formula.raw) : null;
    let opener = "";
    if (name) {
      // Phase 15-2a: stereo prefix injection (atom-CIP + bond-E/Z) with
      // L15 lexical suppression. Tier-consistent with SHORT + COMP openers.
      // Phase 16-2a: chain + adjacency feed locant-prefixed stereo (KD-4/KD-7).
      const stereoPrefix = sugarName ? "" : _deriveStereoPrefix(stereoEmission, name, chain, _adjacency);
      const displayName = stereoPrefix + name;
      opener = _capitaliseOpener(displayName); // P-14.5.2 affix-aware (16-2c)
    }
    if (formulaUnicode && weight) {
      const parenthetical = "(" + formulaUnicode + ", molecular weight " + weight + ")";
      opener = opener ? opener + " " + parenthetical : parenthetical;
    } else if (formulaUnicode) {
      const parenthetical = "(" + formulaUnicode + ")";
      opener = opener ? opener + " " + parenthetical : parenthetical;
    }
    // Phase 17-N3: the same helper as _buildOpener (COMPREHENSIVE) and SHORT.
    const schoolOpener = _schoolOpener(sugarName, formulaUnicode, weight);
    if (schoolOpener) opener = schoolOpener;
    if (opener) {
      parts.push(opener + ".");
    }

    { const carbonFree = _carbonFreeAtoms(analysis); if (carbonFree) { parts.push(carbonFree.std); const ionSentence = _ionSentence(analysis); if (ionSentence) parts.push(ionSentence); return parts.join(" ").trim(); } }
    // --- 5. Complexity cutoff ---
    if (heavyAtomCount > 40) {
      const seen = new Set();
      const unique = [];
      for (const g of groups) {
        if (!seen.has(g.shortName)) {
          seen.add(g.shortName);
          unique.push(_groupDisplayName(g));
          if (unique.length >= 4) break;
        }
      }
      const groupList = unique.length > 0 ? ", featuring " + _formatList(unique) : "";
      parts.push(
        "A complex molecule with " + heavyAtomCount + " heavy atoms" +
        groupList + ". Use the AI description for a full analysis."
      );
      return parts.join(" ").replace(/\.\./g, ".").trim();
    }

    // --- 2. Scaffold sentence + substituents/decorations ---

    // Simple molecule shortcut: ≤2 heavy atoms, exactly 1 group, no rings
    // KD-51 (F13-2): "A methyl group bonded to ..." is said only where there is a methyl group: two heavy atoms,
    // exactly one of them a carbon, joined by a single bond. Ethene, ethyne, formaldehyde, hydrogen cyanide and
    // the hydrogen halides take the ordinary sentences below instead.
    if (heavyAtomCount === 2 && groups.length === 1 && rings.length === 0 &&
        _graphData.graph.vertices.filter((v) => (v.value?.element || "") === "C").length === 1 &&
        _graphData.graph.edges.length === 1 && _graphData.graph.edges[0].bondType === "-") {
      // Phase 15-2c (LOCK 3): subtype-aware amine display for methylamine
      // (#12). Inline here rather than via _groupDisplayName so guanidine /
      // urea continue to read as plain "amine" in their collapsed-list paths.
      const g = groups[0];
      let display;
      if (g.shortName === "amine" && typeof g.subtype === "number") {
        const subWord = AMINE_SUBTYPE_NAMES[g.subtype] || "amine";
        display = "a " + subWord + " group" + (g.shorthand ? " (" + g.shorthand + ")" : "");
      } else {
        display = _groupDisplayName(g);
      }
      parts.push("A methyl group bonded to " + display + ".");
      { const ionSentence = _ionSentence(analysis); if (ionSentence) parts.push(ionSentence); }
      return parts.join(" ").replace(/\.\./g, ".").trim();
    }

    if (scaffoldType === "joined-rings") {
      // Phase 15-1a (KD-1 STD): joined non-fused rings (e.g. biphenyl).
      // Pre-15-1a this case fell into the `scaffoldType === "aromatic-ring"`
      // branch below and used `rings[0]` only, emitting the misleading
      // "A 12-atom molecule. A benzene ring." for biphenyl. The new short-
      // form helper emits a scaffold sentence covering ring count + ring
      // type + junction; the atom-count opener matches the convention for
      // other STD entries.
      // 30 Nov 2026 (Phase 17-J2): each ring by its own type, the link named, the groups said.
      const scaffoldSentence = _describeJoinedRingsJ2(rings, _graphData, _adjacency, groups, "std");
      if (scaffoldSentence) {
        parts.push(_aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule. " + scaffoldSentence + ".");
      }
      // Helper returns null for non-identical-ring scaffolds (Phase 15+
      // carry-forward). No current fixture exercises that path; if a future
      // joined-non-fused fixture has non-identical rings, surface the
      // silent-no-op as a finding and design a fallback template.
    } else if (scaffoldType === "central-heteroatom") {
      // Phase 15-2c (LOCK 5): acyclic central-heteroatom STD prose. Dispatches
      // on FG element-specifier: sulphoxide (S centre) vs amine subtype>=2
      // (N centre). Per § 7 verbatim targets — DMSO #10, dimethylamine #13,
      // trimethylamine #14.
      const sulphoxideGroup = groups.find(g => g.shortName === "sulfoxide");
      if (sulphoxideGroup && centralHeteroatom) {
        // § 7.3 STD: "A 4-atom molecule. A sulphoxide group (S=O) with two methyl substituents."
        const subCount = centralHeteroatom.substituents.length;
        parts.push(
          _aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule. " +
          "A sulfoxide group (S=O) with " + _numberWord(subCount) + " methyl substituents."
        );
      } else {
        const amineGroup = groups.find(g => g.shortName === "amine" && typeof g.subtype === "number" && g.subtype >= 2);
        if (amineGroup && centralHeteroatom) {
          const subCount = centralHeteroatom.substituents.length;
          const countWord = _numberWord(subCount);
          const cap = countWord.charAt(0).toUpperCase() + countWord.slice(1);
          if (amineGroup.subtype === 2) {
            // § 7.6 STD: "Two methyl groups bonded to a secondary amine (–NH–)."
            parts.push(cap + " methyl groups bonded to a secondary amine (–NH–).");
          } else if (amineGroup.subtype === 3) {
            // § 7.7 STD: "Three methyl groups bonded to a tertiary amine nitrogen, N(CH₃)₃."
            // CHEMISTRY-CRITICAL: no H-bearing-N glyph (no –NH₂, no –NH–, no >NH).
            parts.push(cap + " methyl groups bonded to a tertiary amine nitrogen, N(CH₃)₃.");
          }
        }
      }
    } else if (scaffoldType === "bridged-acyclic") {
      // Phase 15-2c (LOCK 5): acyclic bridged-heteroatom STD prose. Tier-1
      // is diethyl ether (#11); generic on substituent descriptor + bridge
      // element word for future fixtures.
      if (bridgedAcyclic && bridgedAcyclic.leftSubstructure) {
        const desc = bridgedAcyclic.leftSubstructure.descriptor || "alkyl";
        const bridgeElem = _elementName(bridgedAcyclic.bridgeElement);
        // § 7.4 STD: "A 5-atom molecule. Two ethyl groups bridged by an oxygen (an ether linkage)."
        const etherEnds = _describeEtherEnds(analysis);
        if (etherEnds.kind !== "equal") {
          parts.push(etherEnds.std);
        } else {
          parts.push(
            _aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule. " +
            "Two " + desc + " groups bridged by " + _aOrAnElement(bridgeElem) + " " + bridgeElem +
            " (an ether linkage)."
          );
        }
      }
    } else if (scaffoldType === "aromatic-ring" || scaffoldType === "ring") {
      // Single ring
      const ring = rings[0];
      const ringName = ring.type.charAt(0).toUpperCase() + ring.type.slice(1);

      // Phase 10-4 (G8-revised): label pyrimidine rings carrying exocyclic
      // carbonyls as "pyrimidine-2,4-dione" (uracil / thymine scaffold) or
      // "pyrimidin-2(1H)-one" (cytosine scaffold). This is additive labelling
      // — the pattern is appended as a parenthetical after the ring type so
      // the existing substituent enumeration still runs.
      // Phase 11-2d (N-post10-5): fall through to _identifyPyridinonePattern
      // for 2-pyridone (1 N + 1 exocyclic C=O) → "pyridin-2(1H)-one", so the
      // four pyrimidine-/pyridine-class ring systems share the same
      // IUPAC-canonical labelling pattern.
      const pyrimidinePattern = _identifyPyrimidinePattern(ring, _graphData, _adjacency);
      const pyridinonePattern = !pyrimidinePattern
        ? _identifyPyridinonePattern(ring, _graphData, _adjacency)
        : null;
      const namedRingPattern = pyrimidinePattern || pyridinonePattern;
      // Phase 17 (KD-13): a taught-non-aromatic dione ring is named by size, not
      // by its aromatic-parent ring type — but only when the systematic
      // parenthetical resolves to carry the ring's identity, so the noun is never
      // left bare. Cytosine / 2-pyridone (one carbonyl, taught-aromatic) and
      // barbituric acid (no pattern) keep ring.type.
      let ringNoun = (namedRingPattern && !_isTaughtAromatic(ring, _graphData, _adjacency))
        ? (SIZE_WORDS[ring.size] || String(ring.size)) + "-membered ring"
        : ring.type + " ring";
      // 29 Nov 2026 (Phase 17-F7, KD-40): a ring the classifier only sized
      // ("five-membered") says its heteroatoms, as COMPREHENSIVE does.
      if (!namedRingPattern && /-membered$/.test(ring.type)) {
        ringNoun += _ringHeteroClause(ring);
      }
      // 12 Dec 2026 (Phase 17-F48, KD-48): the ring's own double and triple bonds, counted.
      ringNoun += _ringBondClause(ring, _graphData, !namedRingPattern && /-membered$/.test(ring.type) && _ringHeteroClause(ring) !== "");
      const ringPhrase = namedRingPattern
        ? ringNoun + " (" + namedRingPattern + ")"
        : ringNoun;

      // Phase 17-5b (KD-29): the article before ringPhrase was hard-coded at all
      // four pushes below ("A " once, "built on a " three times), so a
      // vowel-initial ring noun read "A imidazole ring" / "built on a oxazole
      // ring". Both forms now come from the phrase's own first letter.
      const ringArticle = _aOrAnWord(ringPhrase);
      const ringArticleCapitalised = _aOrAnWordCapitalised(ringPhrase);

      // Phase 9-4 (CT-4h): derive ring substituents from the shared
      // _enumerateRingBranchPoints primitive so position detection matches
      // the comprehensive tier (G18). Each branch is tagged with its
      // functional group via atomToGroup; branches without a recognised
      // group (bare alkyls) are filtered out, preserving the prior scope
      // of "list functional-group substituents only". Spreading the group
      // onto the entry and overriding attachmentVertexId with the
      // branch-point value keeps _detectSubstitutionPattern and
      // _groupDisplayName callers byte-identical downstream.
      const ringMemberSet = new Set(ring.memberVertexIds);
      const branchPoints = _enumerateRingBranchPoints(ringMemberSet, _adjacency);
      // Phase 10-8 (N5): sort branch points via the shared helper so the
      // standard tier's substituent order agrees with the comprehensive
      // tier's branch order. Pre-10-8 this enumeration followed
      // vertex-iteration order, which produced mirror-image orderings vs
      // the comprehensive tier's angular-sorted walk for aspirin / uracil /
      // cytosine / thymine.
      const sortedBranchPoints = _sortBranchPointsByRingAndAngle(branchPoints, [ring], _graphData);
      const atomToGroup = new Map();
      for (const g of groups) for (const a of (g.atoms || [])) atomToGroup.set(a, g);
      const ringSubstituents = sortedBranchPoints
        .map(bp => {
          const group = atomToGroup.get(bp.branchRootId);
          return group ? { ...group, attachmentVertexId: bp.attachmentVertexId } : null;
        })
        .filter(s => s != null);

      // 28 Nov 2026 (Phase 17-F5, KD-38): the lookup above finds a group only
      // when the first atom off the ring is one of its atoms, so a group one
      // atom further out was dropped. Read those from the engine's own group
      // list and say them after whatever the sentence already says.
      const sideChainSplit = _splitSideChainGroups(ringMemberSet, sortedBranchPoints, groups, _graphData, _adjacency);
      const sideChainFound = sideChainSplit.own;
      const sideChainClause = _sideChainClauseStd(sideChainFound);

      // 18 Dec 2026 (Phase 17-F58, KD-58): a side chain is a substituent, so the count of
      // substituents includes it. The side chain is ONE list item ("a side chain", "two side
      // chains") and what it carries is the sentence after the list ("The side chain carries
      // X and Y."). A group further along a ring group's own branch is not a side chain of the
      // ring: it is said last, by furtherSentence (Phase 17-F141, KD-141).
      const sideChainSeen = new Set();
      const sideChainBranches = [];
      for (const bp of sortedBranchPoints) {
        const ids = _branchAtomIds(bp.branchRootId, ringMemberSet, _adjacency);
        if (_branchHoldsOtherRing(ids, _graphData) || _branchHasHeldBackGroup(ids, groups)) continue;
        const carried = sideChainFound.groups.filter((g) => !sideChainSeen.has(g) && g.atoms.some((a) => ids.has(a)));
        carried.forEach((g) => sideChainSeen.add(g));
        if (carried.length > 0) sideChainBranches.push({ bp, carried });
      }
      const sideChainCount = sideChainBranches.length;
      const sideChainItem = sideChainCount === 1 ? "a side chain" : _numberWord(sideChainCount) + " side chains";
      const sideChainNames = _collapseGroupList(_orderGroupsBySeniority(sideChainFound.groups));
      const sideChainCarry =
        sideChainCount === 0
          ? ""
          : (sideChainCount === 1 ? "The side chain carries " : "The side chains carry ") + _joinSideChainNames(sideChainNames) + ".";
      // One ring group plus one side chain on a six-membered ring: say where the two sit.
      const sideChainPattern =
        sideChainCount === 1 && ringSubstituents.length === 1 && ring.size === 6
          ? _detectSubstitutionPattern(ring, [ringSubstituents[0], { attachmentVertexId: sideChainBranches[0].bp.attachmentVertexId }], _graphData)
          : null;

      // Phase 17-R2: where a group sits on a five-membered heteroaromatic ring is said by relation.
      // KD-140: ring branches no group covers (an isopropyl, a tert-butyl or any other chain) are counted too.
      const unnamedBranches = _unnamedRingBranches(ringMemberSet, sortedBranchPoints, groups, _graphData, _adjacency);
      const unnamedGeneric = unnamedBranches.filter((u) => !u.name).length;
      const unnamedNamedItems = _unnamedBranchItems(unnamedBranches, "std");
      const unnamedNamedCount = unnamedBranches.length - unnamedGeneric;
      const unnamedTotal = unnamedBranches.length;
      // Phase 17-F141 (KD-141): "it" is the molecule. After a sentence that mentions a side chain "it" could be heard as the side chain, so say "the molecule".
      const furtherSubject = sideChainCount + unnamedGeneric > 0 ? "the molecule" : "it";
      const furtherSentence = sideChainSplit.far.length === 0
        ? ""
        : " Further from the ring " + furtherSubject + " also has " + _formatList(_collapseGroupList(_orderGroupsBySeniority(sideChainSplit.far))) + ".";
      const fiveRingStd = _fiveRingPositionPlan(ring, ringSubstituents, sideChainFound, sortedBranchPoints, groups, _graphData, _adjacency, "std");
      if (fiveRingStd) {
        const fiveRingCount = ringSubstituents.length + sideChainCount;
        const fiveRingSide = sideChainClause
          ? (fiveRingStd.sideWords ? sideChainClause.replace(/^(a side chain|side chains) with /, "$1 on " + fiveRingStd.sideWords + ", with ") : sideChainClause)
          : "";
        let fiveRingSentence = _aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule built on " + ringArticle + " " + ringPhrase + ".";
        if (ringSubstituents.length === 0) {
          fiveRingSentence += " The ring carries " + fiveRingSide + ".";
        } else {
          const fiveRingWord = _numberWord(fiveRingCount);
          fiveRingSentence += " " + fiveRingWord.charAt(0).toUpperCase() + fiveRingWord.slice(1) + (fiveRingCount === 1 ? " substituent: " : " substituents: ") + _formatList(sideChainCount > 0 ? [...fiveRingStd.texts, sideChainItem + (fiveRingStd.sideWords ? " on " + fiveRingStd.sideWords : "")] : fiveRingStd.texts) + fiveRingStd.pair + ".";
          if (sideChainCount > 0) fiveRingSentence += " " + sideChainCarry;
          fiveRingSentence += furtherSentence;
        }
        parts.push(fiveRingSentence);
      } else if (unnamedTotal > 0) {
        // KD-140: the unnamed branches are counted. Generic ones join the side-chain item; named ones are their own items.
        const sideTotal = sideChainCount + unnamedGeneric;
        const sideItem = sideTotal === 0 ? null : sideTotal === 1 ? "a side chain" : _numberWord(sideTotal) + " side chains";
        const total = ringSubstituents.length + sideTotal + unnamedNamedCount;
        const groupNamesUnnamed = ringSubstituents.length > 0 ? _collapseGroupList(_orderGroupsBySeniority(ringSubstituents)) : [];
        const attachUnnamed = [
          ...ringSubstituents.map((s) => ({ attachmentVertexId: s.attachmentVertexId })),
          ...(sideChainCount > 0 ? sideChainBranches.map((b) => ({ attachmentVertexId: b.bp.attachmentVertexId })) : []),
          ...unnamedBranches.map((u) => ({ attachmentVertexId: u.bp.attachmentVertexId })),
        ];
        const patternUnnamed = total === 2 && ring.size === 6 && attachUnnamed.length === 2 ? _detectSubstitutionPattern(ring, attachUnnamed, _graphData) : null;
        const totalWordUnnamed = _numberWord(total);
        const carryUnnamed = sideChainCount === 0
          ? ""
          : unnamedGeneric === 0
            ? " " + sideChainCarry
            : " " + _numberWord(sideChainCount).charAt(0).toUpperCase() + _numberWord(sideChainCount).slice(1) + " of the side chains " + (sideChainCount === 1 ? "carries " : "carry ") + _joinSideChainNames(sideChainNames) + ".";
        parts.push(
          _aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule built on " + ringArticle + " " + ringPhrase + ". " +
          totalWordUnnamed.charAt(0).toUpperCase() + totalWordUnnamed.slice(1) + (total === 1 ? " substituent" : " substituents") + (patternUnnamed ? " " + patternUnnamed : "") + ": " +
          _formatList([...groupNamesUnnamed, ...(sideItem ? [sideItem] : []), ...unnamedNamedItems]) + "." + carryUnnamed + furtherSentence
        );
      } else if (ringSubstituents.length === 0 && sideChainClause) {
        parts.push(
          _aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule built on " +
          ringArticle + " " + ringPhrase + ". The ring carries " + sideChainClause + "."
        );
      } else if (ringSubstituents.length === 0) {
        parts.push(
          _aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule. " +
          ringArticleCapitalised + " " + ringPhrase + "."
        );
      } else if (ringSubstituents.length === 1) {
        // F58: one ring group plus side-chain branches is "Two substituents ...", and so on.
        const oneGroupCountWord = _numberWord(1 + sideChainCount);
        parts.push(
          _aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule built on " +
          ringArticle + " " + ringPhrase +
          (sideChainCount > 0
            ? ". " + oneGroupCountWord.charAt(0).toUpperCase() + oneGroupCountWord.slice(1) + " substituents" +
              (sideChainPattern ? " " + sideChainPattern : "") + ": " +
              _formatList([_groupDisplayName(ringSubstituents[0]), sideChainItem])
            : ". One substituent: " + _groupDisplayName(ringSubstituents[0])) + "."
        );
      } else if (ringSubstituents.length === 2 && ring.size === 6 && sideChainCount === 0) {
        // Use substitution pattern for 2 substituents on a 6-membered ring
        const pattern = _detectSubstitutionPattern(ring, ringSubstituents, _graphData);
        const posPhrase = pattern ? " " + pattern : "";
        // Phase 10-6 (N6): collapse duplicates (e.g. disubstituted benzene
        // with two hydroxyls → "two hydroxyl groups (–OH)"); two-unique
        // cases fall through to the same display strings as before.
        const groupNames = _collapseGroupList(_orderGroupsBySeniority(ringSubstituents));
        parts.push(
          _aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule built on " +
          ringArticle + " " + ringPhrase +
          ". Two substituents" + posPhrase +
          ": " + _formatList(groupNames) + "."
        );
      } else {
        // Phase 10-6 (N6): collapse duplicates so barbituric acid's three
        // ring-internal carbonyls read "two lactams (cyclic amide), and a
        // urea linkage." instead of "a lactam, a lactam, and a urea linkage."
        const groupNames = _collapseGroupList(_orderGroupsBySeniority(ringSubstituents));
        const countWord = _numberWord(ringSubstituents.length + sideChainCount);
        parts.push(
          _aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule built on " +
          ringArticle + " " + ringPhrase +
          ". " + countWord.charAt(0).toUpperCase() + countWord.slice(1) +
          " substituents: " + _formatList(sideChainCount > 0 ? [...groupNames, sideChainItem] : groupNames) + "."
        );
      }
      // KD-38: when the sentence above already names ring substituents, the
      // side-chain groups follow it as one more sentence (the zero-substituent
      // case wrote its own above).
      if (!fiveRingStd && unnamedTotal === 0 && ringSubstituents.length > 0) {
        parts[parts.length - 1] += (sideChainCount > 0 ? " " + sideChainCarry : "") + furtherSentence;
      }
    } else if (scaffoldType === "fused-rings") {
      // Fused ring system — describe each ring by size
      // 29 Nov 2026 (Phase 17-F7, KD-40): each ring says its heteroatoms
      // (held back when a heteroatom is shared between rings).
      const ringDescs = _fusedRingDescs(_fusedSystemOf(rings), _graphData);
      // Phase 9-1: ring-system atom count is the union of ring member vertex IDs
      // (m + n − k for two fused rings; generalises to arbitrary fusion counts).
      // heavyAtomCount would include exocyclic substituents and is therefore wrong.
      const ringSystemAtomIds = new Set();
      for (const r of rings) for (const id of r.memberVertexIds) ringSystemAtomIds.add(id);
      const ringSystemAtomCount = ringSystemAtomIds.size;

      // Phase 11-1a (N-post10-2): sort functional groups through the shared
      // _sortBranchPointsByRingAndAngle helper so this STD fused-rings list
      // agrees with the COMP tier's branch-walk order. Pre-11-1a, groups[]
      // was consumed in detection order — for theobromine and theophylline
      // the lactam C=O had a lower atom index than the urea C=O, so STD
      // emitted "lactam, urea" while COMP walked urea-then-lactam. 10-8
      // wired the single-ring STD path above and the SHORT tier but left
      // this fused-rings STD call-site on detection order because it does
      // not call _enumerateRingBranchPoints — it consumed groups[] directly.
      const fusedBranchPoints = _enumerateRingBranchPoints(ringSystemAtomIds, _adjacency);
      const fusedSortedBranchPoints = _sortBranchPointsByRingAndAngle(fusedBranchPoints, rings, _graphData);
      const fusedAtomToGroup = new Map();
      for (const g of groups) for (const a of (g.atoms || [])) fusedAtomToGroup.set(a, g);
      const sortedGroups = [];
      const fusedSeenGroups = new Set();
      for (const bp of fusedSortedBranchPoints) {
        const group = fusedAtomToGroup.get(bp.branchRootId);
        if (group && !fusedSeenGroups.has(group)) {
          fusedSeenGroups.add(group);
          sortedGroups.push(group);
        }
      }
      // Defensive tail: any group not reachable via ring-branch enumeration
      // retains its original position. Not expected to fire on xanthine-
      // class substrates; prevents silent loss on future fixtures.
      for (const g of groups) {
        if (!fusedSeenGroups.has(g)) sortedGroups.push(g);
      }

      // Phase 10-3: partition alkyl substituents out of the functional-group
      // list so they join the scaffold sentence ("with three N-methyl groups")
      // rather than being filed under "Functional groups: …" alongside named
      // motifs like lactams. Without this, caffeine would read "Functional
      // groups: a lactam, a urea linkage, and three N-methyl groups", which
      // mis-classifies methyls as functional groups.
      // Phase 17 (KD-14): replace the ring-branch geometry order with cascade
      // seniority for in-cascade lists (naproxen: acid > methoxy) so STD agrees
      // with SHORT/COMP. Defers on out-of-cascade fixtures (caffeine,
      // theobromine, theophylline, paraxanthine) → geometry order preserved
      // byte-for-byte. Subsumes the recon's unwired-SHORT-arm "fourth fork" but
      // corrects to seniority rather than matching a wrong geometry order.
      const seniorityOrderedGroups = _orderGroupsBySeniority(sortedGroups);
      const { alkylGroups, otherGroups: allOtherGroups } = _partitionAlkylGroups(seniorityOrderedGroups);
      const ringListShown = !_identifyFusedSystemName(_fusedSystemOf(rings), _graphData, _adjacency);
      const otherGroups = ringListShown ? allOtherGroups.filter(g => !_ringBondCovers(g, rings, _graphData)) : allOtherGroups;
      const alkylClause = _buildAlkylScaffoldClause(alkylGroups);

      // Phase 10-4 (G3 + G4): if this is a recognised named fused system
      // (naphthalene, indole, quinoline, purine, xanthine), surface the
      // common name as a parenthetical on the "N-atom fused ring system"
      // opener — xanthine additionally carries the "purine-2,6-dione"
      // systematic label. Keeping the "fused ring system" prose preserves
      // the connectivity vocabulary the 8C-CT suite expects to find, and
      // still closes G4 by exposing the named label that the standard tier
      // previously discarded.
      // 27 November 2026 (owner ruling, parcel W1b): the opener leads with the
      // whole molecule's heavy-atom count, as every other STANDARD opener does,
      // instead of the ring system's own atom count (which differed in 7 of 16
      // fixtures). ringSystemAtomCount is still computed above; it is no longer
      // spoken.
      const namedSystem = _identifyFusedSystemName(_fusedSystemOf(rings), _graphData, _adjacency);
      let scaffoldSentence =
        _aOrAn(heavyAtomCount) + " " + heavyAtomCount +
        "-atom molecule built on a " + (namedSystem ? "fused" : _fusedSystemKind(_fusedSystemOf(rings), _graphData)) + " ring system"; // Phase 17-F125 (KD-125)
      if (namedSystem) {
        const systematic = FUSED_SYSTEM_SYSTEMATIC[namedSystem];
        const parenLabel = systematic ? namedSystem + ", " + systematic : namedSystem;
        // Phase 17-B1C1 (KD-117): a ring outside the fused system is said apart; the group clause then speaks of the whole, as in SHORT.
        const furtherClause = _furtherRingClause(rings, _graphData, _adjacency, false);
        scaffoldSentence += " (" + parenLabel + ")" + (furtherClause || "");
        if (alkylClause) scaffoldSentence += furtherClause !== null ? ", which together carry " + alkylClause.replace(/^with /, "") : " " + alkylClause;
      } else {
        const furtherClause = _furtherRingClause(rings, _graphData, _adjacency, true);
        const cageStd = _overListedCage(_fusedSystemOf(rings), _graphData); // Phase 17-F168c (KD-168)
        scaffoldSentence += (cageStd ? " " + cageStd.words : " with " + _formatList(ringDescs)) + (furtherClause || "");
        if (alkylClause) scaffoldSentence += furtherClause !== null ? ", which together carry " + alkylClause.replace(/^with /, "") : ", " + alkylClause;
      }
      parts.push(scaffoldSentence + ".");

      // Functional groups on fused ring systems (excluding alkyls, handled above)
      if (otherGroups.length > 0) {
        // Phase 10-6: collapse via shared helper; previously this branch
        // carried the reference countByShort/seen-Set implementation inline.
        const displayItems = _collapseGroupList(otherGroups);
        if (displayItems.length > 0) {
          parts.push("Functional groups: " + _formatList(displayItems) + ".");
        }
      }
    } else {
      // Chain scaffold
      // Phase 17-F15 (KD-45): carbons that another atom separates.
      const runsStd = chain ? _carbonRunsSentence(analysis) : null;
      if (runsStd) {
        parts.push(_aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule. " + runsStd.std);
      } else if (chain) {
        if (chain.length === 1) {
          // Phase 11-1d (N-post10-8, Part A): thread 10-5's single-carbon
          // scaffold through STD so urea, guanidine, phosgene, carbonic acid
          // all agree on scaffold with COMP (mathpix-chemistry-comprehensive.js:772).
          // Part B: detect urea inline and emit the chemistry-canonical
          // "urea linkage" phrasing in place of the amide+amine decomposition
          // (Option ii — see prompt-phase11-1d.md). Predicate mirrors
          // _buildComprehensiveSections's isUreaMolecule (9-3 design);
          // duplicated here rather than cross-file exposed to keep
          // comprehensive.js untouched this stage.
          const isUreaMolecule = heavyAtomCount === 4 && groups.length === 2 &&
            groups.some(g => g.shortName === "amide" && g.shorthand === "–CONH₂") &&
            groups.some(g => g.shortName === "amine");
          // Phase 17 (KD-23): this was the only arm in _assembleDescription
          // emitting no atom count — and the five fixtures lacking it were
          // exactly the five KD-23 collision fixtures. Prefix the same
          // "N-atom molecule." opener the branched/unbranched arms below
          // emit (user decision: uniform audible opening across all 30
          // STANDARDs). Urea's STD == SHORT collision closes as a
          // consequence, its SHORT untouched.
          const atomCountOpener = _aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule. ";
          if (isUreaMolecule) {
            parts.push(atomCountOpener + "A single carbon bearing a urea linkage (H₂N–CO–NH₂).");
          } else if (groups.length === 0) {
            parts.push(atomCountOpener + "A single carbon atom.");
          } else {
            parts.push(atomCountOpener + "A single carbon bearing " + _formatList(_collapseGroupList(_orderGroupsBySeniority(groups))) + ".");
          }
        } else if (chain.branched) {
          // Phase 17 (KD-12): relocate the molecular heavy-atom count off the
          // chain noun and onto "molecule", matching the ring and joined-rings
          // arms above ("A N-atom molecule. <scaffold>."). Grafted onto the
          // chain it read as though the chain itself carried N atoms,
          // contradicting the carbon count in the same phrase. The chain noun
          // phrase matches SHORT's existing wording.
          parts.push(
            _aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule. A branched carbon chain with " +
            _numberWord(chain.length) + " carbons in the longest path"
          );
        } else {
          // Phase 17 (KD-12): same relocation as the branched arm above.
          parts.push(
            _aOrAn(heavyAtomCount) + " " + heavyAtomCount + "-atom molecule. " +
            _aSizeWordCapitalised(_numberWord(chain.length)) + "-carbon chain"
          );
        }

        // --- 4. Chain decorations ---
        // Phase 11-1d: skip decoration for chain.length === 1 — the
        // single-carbon branch above emits a complete sentence already.
        if (chain.length !== 1) {
          if (groups.length > 0) {
            // Phase 10-6: converge on the shared collapse helper so all
            // tier branches use one implementation. Previously carried an
            // inline countByShort/seen-Set duplicate with a special "all-
            // same-type" single-phrase path; the helper produces the same
            // collapsed strings and _formatList handles the single-item
            // case cleanly.
            // Phase 17 (KD-14): normalise group order to cascade seniority so
            // STD agrees with COMP (which is already anchored) on inverting
            // pairs like cysteamine (thiol > amine). Defers on out-of-cascade
            // lists — see _orderGroupsBySeniority.
            const displayItems = _collapseGroupList(_orderGroupsBySeniority(groups));
            // Phase 15-2b: emit "at C{N}" suffix when single hydroxyl group
            // + no stereo descriptors active (guard inside _chainLocantSuffix).
            const locantSuffix = groups.length === 1
              ? _chainLocantSuffix(groups[0], chain, stereoEmission, _graphData, _adjacency)
              : "";
            parts[parts.length - 1] += " with " + _formatList(displayItems) + locantSuffix + ".";
          } else {
            parts[parts.length - 1] += ".";
          }
        }
      }
    }

    // Phase 17-A95 (KD-95): an atom no group covers is said, counted by element.
    // Phase 17-F105 (KD-105): a group on a non-carbon atom is said on that atom.
    parts.push(..._offCarbonClause(analysis, OFF_CARBON_CLAUSE_TIER.STANDARD));

    { const ionSentence = _ionSentence(analysis); if (ionSentence && parts.length) parts.push(ionSentence); }
    // --- 6. Element list (Phase 8C-2) ---
    if (formula && formula.elements) {
      const elementNames = Object.keys(formula.elements)
        .map(sym => _elementWord(sym))
        .filter(Boolean);
      if (elementNames.length > 0) {
        parts.push("Contains " + _formatList(elementNames) + ".");
      }
    }

    // --- 7. Final assembly + word count guard ---
    const assembled = parts.join(" ").replace(/\.\./g, ".").trim();
    const wordCount = assembled.split(/\s+/).length;
    if (wordCount > maxWords) {
      logWarn("Structural description exceeds " + maxWords + "-word limit", { wordCount, description: assembled });
    }
    return assembled;
  }

  /**
   * Assemble a short (1–2 sentence) structural description for alt text.
   * Omits molecular weight, element list, atom count, and shorthand notation.
   *
   * @param {Object} analysis - from analyseStructure()
   * @param {Object} [pubchemData] - optional PubChem lookup result
   * @returns {string} Short plain English description
   * @private
   */
  function _assembleShortDescription(analysis, pubchemData) {
    analysis = _ionView(analysis);
    analysis = _ringBondView(analysis);
    // Phase 15-2c (LOCK 5): centralHeteroatom + bridgedAcyclic added (matches
    // _assembleDescription's destructure for tier-consistency).
    const { rings, functionalGroups, chain, heavyAtomCount, scaffoldType, stereoEmission,
            centralHeteroatom, bridgedAcyclic, _graphData, _adjacency } = analysis;
    // Phase 17-F105 (KD-105): a group that touches no carbon is not said to be on the carbon (all three tiers).
    const groups = _carbonSentenceGroups(analysis, functionalGroups || []);
    const parts = [];

    // --- 1. Name + formula opener (no molecular weight) ---
    // Phase 17-F9-2 (KD-64, owner's rulings 29 and 30 November 2026): the opener names a molecule only when it is on the
    // programme's own name table, and a molecule off the table opens with nothing extra: no name, formula, weight or
    // element list. So PubChem's answer is read only on a table hit; off the table the text is the text with none.
    // Same choice in all three tiers (the description-engine tier consistency invariant).
    const sugarName = _sugarName(analysis);
    const name = sugarName || null;
    const pc = sugarName ? pubchemData : null;
    const formula = pc?.inchi
      ? utils.parseInChIFormula(pc.inchi)
      : null;
    const formulaUnicode = formula ? _formatFormulaUnicode(formula.raw) : null;

    let opener = "";
    if (name) {
      // Phase 15-2a: stereo prefix injection (atom-CIP + bond-E/Z) with
      // L15 lexical suppression. Tier-consistent with STD + COMP openers.
      // Phase 16-2a: chain + adjacency feed locant-prefixed stereo (KD-4/KD-7).
      const stereoPrefix = sugarName ? "" : _deriveStereoPrefix(stereoEmission, name, chain, _adjacency);
      const displayName = stereoPrefix + name;
      opener = _capitaliseOpener(displayName); // P-14.5.2 affix-aware (16-2c)
      if (formulaUnicode) {
        opener += " (" + formulaUnicode + ")";
      }
      // Phase 17-N3: the same helper as the other two tiers; SHORT carries no molecular weight, so none is passed.
      const schoolOpener = _schoolOpener(sugarName, formulaUnicode, null);
      if (schoolOpener) opener = schoolOpener;
      opener += ".";
      parts.push(opener);
    }

    { const carbonFree = _carbonFreeAtoms(analysis); if (carbonFree) { parts.push(_ionShortClause(analysis, carbonFree.short, carbonFree.short)); return parts.join(" ").trim(); } }
    // --- 2. Scaffold + groups sentence ---
    if (scaffoldType === "joined-rings") {
      // Phase 15-1a (KD-1 SHORT): joined non-fused rings (e.g. biphenyl).
      // Pre-15-1a this case fell into the `scaffoldType === "aromatic-ring"`
      // branch below and emitted the misleading "A 12-atom benzene ring."
      // for biphenyl. The new short-form helper conveys ring count + ring
      // type + junction in the alt-text terseness budget (~43 chars for
      // biphenyl, well under the 125-char cap). No atom-count opener —
      // matches SHORT-tier conventions (e.g. caffeine SHORT doesn't lead
      // with atom count either).
      // 30 Nov 2026 (Phase 17-J2): as the STANDARD call; more than three groups are not named in SHORT.
      const scaffoldSentence = _describeJoinedRingsJ2(rings, _graphData, _adjacency, groups, "short");
      if (scaffoldSentence) {
        parts.push(scaffoldSentence + ".");
      }
      // Helper returns null for non-identical-ring scaffolds (Phase 15+
      // carry-forward; see _assembleDescription's matching note).
    } else if (scaffoldType === "central-heteroatom") {
      // Phase 15-2c (LOCK 5): acyclic central-heteroatom SHORT prose.
      // Dispatches on FG element-specifier; targets per § 7 verbatim.
      const sulphoxideGroup = groups.find(g => g.shortName === "sulfoxide");
      if (sulphoxideGroup && centralHeteroatom) {
        // § 7.3 SHORT: "A sulphoxide group flanked by two methyl groups."
        const subCount = centralHeteroatom.substituents.length;
        parts.push("A sulfoxide group flanked by " + _numberWord(subCount) + " methyl groups.");
      } else {
        const amineGroup = groups.find(g => g.shortName === "amine" && typeof g.subtype === "number" && g.subtype >= 2);
        if (amineGroup && centralHeteroatom) {
          const subCount = centralHeteroatom.substituents.length;
          const subtypeName = AMINE_SUBTYPE_NAMES[amineGroup.subtype] || "amine";
          // § 7.6 SHORT: "A secondary amine with two methyl substituents."
          // § 7.7 SHORT: "A tertiary amine with three methyl substituents."
          parts.push("A " + subtypeName + " with " + _numberWord(subCount) + " methyl substituents.");
        }
      }
    } else if (scaffoldType === "bridged-acyclic") {
      // Phase 15-2c (LOCK 5): acyclic bridged-heteroatom SHORT prose.
      if (bridgedAcyclic && bridgedAcyclic.leftSubstructure) {
        const desc = bridgedAcyclic.leftSubstructure.descriptor || "alkyl";
        const bridgeElem = _elementName(bridgedAcyclic.bridgeElement);
        // § 7.4 SHORT: "Two ethyl groups bridged by an oxygen."
        const etherEnds = _describeEtherEnds(analysis);
        parts.push(
          etherEnds.kind !== "equal"
            ? etherEnds.short
            : "Two " + desc + " groups bridged by " + _aOrAnElement(bridgeElem) + " " + bridgeElem + "."
        );
      }
    } else if (scaffoldType === "aromatic-ring" || scaffoldType === "ring") {
      const ring = rings[0];
      // Phase 9-4 (CT-4h): share the _enumerateRingBranchPoints primitive
      // with the standard and comprehensive tiers so position detection is
      // tier-consistent (G18). See _assembleDescription for the rationale.
      const ringMemberSet = new Set(ring.memberVertexIds);
      const branchPoints = _enumerateRingBranchPoints(ringMemberSet, _adjacency);
      // Phase 10-8 (N5): sort via the shared helper for tier-consistency
      // with the standard tier. If the STD tier sorts but the SHORT tier
      // doesn't, the aria-label (SHORT) and visible description (STD) would
      // diverge on order — a new N5-style inconsistency that didn't exist
      // pre-10-8. One helper, one ordering, all three tiers.
      const sortedBranchPoints = _sortBranchPointsByRingAndAngle(branchPoints, [ring], _graphData);
      const atomToGroup = new Map();
      for (const g of groups) for (const a of (g.atoms || [])) atomToGroup.set(a, g);
      // Phase 17-F54 (KD-54, KD-53): a cyclic imide and a ring anhydride each own two ring C=O, so two branch points lead to one
      // group. It is one substituent, said once ("two anhydrides" was one anhydride).
      const ringGroupsSaid = new Set();
      const ringSubstituents = sortedBranchPoints
        .map(bp => {
          const group = atomToGroup.get(bp.branchRootId);
          if (group && _ownsTwoRingCarbonyls(group)) {
            if (ringGroupsSaid.has(group)) return null;
            ringGroupsSaid.add(group);
          }
          return group ? { ...group, attachmentVertexId: bp.attachmentVertexId } : null;
        })
        .filter(s => s != null);

      // Phase 10-4 (G8-revised): pyrimidine-dione pattern label at the short
      // tier too — uracil / thymine / cytosine scaffolds carry the parenthetical
      // alongside the ring type so the short alt-text identifies them.
      // Phase 11-2d (N-post10-5): fall through to _identifyPyridinonePattern
      // for 2-pyridone (1 N + 1 exocyclic C=O) → "pyridin-2(1H)-one".
      const pyrimidinePatternShort = _identifyPyrimidinePattern(ring, _graphData, _adjacency)
        || _identifyPyridinonePattern(ring, _graphData, _adjacency);

      // Phase 17 (KD-12): the unnamed path used to graft the molecular heavy-atom
      // count onto the ring noun ("A 13-atom benzene ring"), which reads as though
      // the ring itself held 13 atoms. Both paths now emit the scaffold noun the
      // named path already produced; STD keeps the count on "molecule", where it
      // is unambiguous.
      // Phase 17 (KD-13): a taught-non-aromatic dione ring drops the aromatic-
      // parent noun for its size, keeping the systematic parenthetical (appended
      // below) so its identity is never lost. Conditional on the parenthetical
      // resolving — a bare size noun is never emitted.
      let ringNoun;
      if (pyrimidinePatternShort && !_isTaughtAromatic(ring, _graphData, _adjacency)) {
        ringNoun = _aSizeWordCapitalised(SIZE_WORDS[ring.size] || String(ring.size)) + "-membered ring";
      } else {
        // Phase 17-5b (KD-29): article from the ring noun's first letter, so a
        // vowel-initial type reads "An imidazole ring". The redundant benzene
        // branch is an inert observation recorded on KD-29 and left as-is.
        ringNoun = ring.type === "benzene"
          ? "A benzene ring"
          : _aOrAnWordCapitalised(ring.type) + " " + ring.type + " ring";
      }
      // 29 Nov 2026 (Phase 17-F7, KD-40): a ring the classifier only sized says
      // its heteroatoms. The clause is followed by ", with" so "with" is not stacked.
      const shortHeteroClause = !pyrimidinePatternShort && /-membered$/.test(ring.type)
        ? _ringHeteroClause(ring)
        : "";
      // 12 Dec 2026 (Phase 17-F48, KD-48): the ring's own double and triple bonds, counted.
      const ringBondClause = _ringBondClause(ring, _graphData, shortHeteroClause !== "");
      const shortWith = ringBondClause ? ", and " : shortHeteroClause ? ", with " : " with ";
      let scaffold = ringNoun + shortHeteroClause + ringBondClause;
      if (pyrimidinePatternShort) scaffold += " (" + pyrimidinePatternShort + ")";

      // 28 Nov 2026 (Phase 17-F5, KD-38): groups one atom further out than the
      // ring-branch root were dropped by the lookup above; add them after the
      // ring's own groups, from the same shared helper STD and COMP use.
      const sideChainSplitShort = _splitSideChainGroups(ringMemberSet, sortedBranchPoints, groups, _graphData, _adjacency);
      const sideChainFoundShort = sideChainSplitShort.own;
      const sideChainClauseShort = _sideChainClauseShort(sideChainFoundShort);
      // Phase 17-F141 (KD-141): a group further along a ring group's branch is said as "... further from the ring", before
      // any side-chain clause, so it is never heard as something the side chain bears.
      const furtherShort = sideChainSplitShort.far.length === 0
        ? ""
        : _joinSideChainNames(_collapseGroupListShort(_orderGroupsBySeniority(sideChainSplitShort.far))) + " further from the ring";
      const tailShort = (clause) => {
        if (furtherShort && clause) return ", " + furtherShort + ", and " + clause;
        return furtherShort || clause ? ", and " + (furtherShort || clause) : "";
      };
      const sideChainTail = tailShort(sideChainClauseShort);

      // Phase 17-R2: where a group sits on a five-membered heteroaromatic ring is said by relation.
      // KD-140: ring branches no group covers are said too (named ones in the group list, the rest as "a side chain").
      const unnamedBranchesShort = _unnamedRingBranches(ringMemberSet, sortedBranchPoints, groups, _graphData, _adjacency);
      const unnamedGenericShort = unnamedBranchesShort.filter((u) => !u.name).length;
      const unnamedNamedItemsShort = _unnamedBranchItems(unnamedBranchesShort, "short");
      const fiveRingShort = _fiveRingPositionPlan(ring, ringSubstituents, sideChainFoundShort, sortedBranchPoints, groups, _graphData, _adjacency, "short");
      if (fiveRingShort) {
        const fiveRingSide = sideChainClauseShort
          ? (fiveRingShort.sideWords ? sideChainClauseShort.replace(/^(a side chain|side chains) bearing /, "$1 on " + fiveRingShort.sideWords + ", bearing ") : sideChainClauseShort)
          : "";
        const fiveRingList = fiveRingShort.texts.length === 2 ? fiveRingShort.texts[0] + " and " + fiveRingShort.texts[1] : _formatList(fiveRingShort.texts);
        if (ringSubstituents.length === 0) parts.push(scaffold + shortWith + fiveRingSide + ".");
        else parts.push(scaffold + shortWith + fiveRingList + fiveRingShort.pair + tailShort(fiveRingSide) + ".");
      } else if (unnamedBranchesShort.length > 0) {
        // KD-140: the unnamed branches are said. Named ones join the group list; generic ones follow as "a side chain" / "N side chains".
        const groupNamesShort = ringSubstituents.length > 0 ? _collapseGroupListShort(_orderGroupsBySeniority(ringSubstituents)) : [];
        const genericItemShort = unnamedGenericShort === 0 ? null : unnamedGenericShort === 1 ? "a side chain" : _numberWord(unnamedGenericShort) + " side chains";
        const attachShort = [
          ...ringSubstituents.map((s) => ({ attachmentVertexId: s.attachmentVertexId })),
          ...unnamedBranchesShort.map((u) => ({ attachmentVertexId: u.bp.attachmentVertexId })),
        ];
        const totalShortUnnamed = ringSubstituents.length + sideChainSplitShort.total + unnamedBranchesShort.length;
        if (ringSubstituents.length > 3 && _collapseGroupListShort(_orderGroupsBySeniority(ringSubstituents)).length > 2) { // the existing threshold: more than three ring groups is a count, not a list
          parts.push(scaffold + shortWith + _numberWord(totalShortUnnamed) + " functional groups.");
        } else {
          const listShort = [...groupNamesShort, ...unnamedNamedItemsShort, ...(genericItemShort ? [genericItemShort] : [])];
          const groupListShort = listShort.length === 2 ? listShort[0] + " and " + listShort[1] : _formatList(listShort);
          const patternShort = attachShort.length === 2 && ring.size === 6 && sideChainFoundShort.groups.length === 0 ? _detectSubstitutionPattern(ring, attachShort, _graphData) : null;
          parts.push(scaffold + shortWith + groupListShort + (patternShort ? " " + patternShort : "") + sideChainTail + ".");
        }
      } else if (ringSubstituents.length === 0) {
        parts.push(sideChainClauseShort ? scaffold + shortWith + sideChainClauseShort + "." : scaffold + ".");
      } else if (ringSubstituents.length <= 3 || _collapseGroupListShort(_orderGroupsBySeniority(ringSubstituents)).length <= 2) {
        // Phase 11-1c (N-post10-7): collapse duplicate short-form names via
        // the short-tier sibling of _collapseGroupList so barbituric acid's
        // two lactams surface as "two lactams" rather than "a lactam, and
        // a lactam" — matching STD's already-collapsed behaviour.
        // Phase 17 (KD-14): seniority-order the single-ring substituent list so
        // SHORT stays tier-consistent with STD/COMP. All current single-ring
        // fixtures are out-of-cascade (aspirin, cytosine, uracil, thymine,
        // barbituric acid) → the guard defers → geometry order preserved.
        const groupNames = _collapseGroupListShort(_orderGroupsBySeniority(ringSubstituents));
        let groupList;
        if (groupNames.length === 2) {
          groupList = groupNames[0] + " and " + groupNames[1];
        } else {
          groupList = _formatList(groupNames);
        }
        let suffix = "";
        // Phase 17-F165 (KD-165): a cyclic imide or ring anhydride spans two ring positions, so no one position phrase is true of it.
        if (ringSubstituents.length === 2 && ring.size === 6 && !ringSubstituents.some(_ownsTwoRingCarbonyls)) {
          const pattern = _detectSubstitutionPattern(ring, ringSubstituents, _graphData);
          if (pattern) suffix = " " + pattern;
        }
        parts.push(scaffold + shortWith + groupList + suffix + sideChainTail + ".");
      } else {
        // Ruling A (F5-2): the count is the molecule's total, so it includes the
        // side-chain groups and no side-chain clause follows (a listener reads
        // "four functional groups" as everything the molecule carries).
        const totalGroups = ringSubstituents.length + sideChainSplitShort.total;
        parts.push(scaffold + shortWith + _numberWord(totalGroups) + " functional groups.");
      }
    } else if (scaffoldType === "fused-rings") {
      // Phase 10-3: surface alkyl substituents so caffeine (three N-methyls)
      // and theobromine (two N-methyls) become distinguishable at short tier.
      // Phase 12-3b (N-post11-4): when no alkyls are present, also surface
      // non-alkyl substituents so adenine SHORT emits its amine and naproxen
      // SHORT emits its methoxy + COOH. The alkyls-only-when-alkyls-present
      // rule preserves the xanthine SHORT byte-identity guarantee (caffeine /
      // theobromine / theophylline are alkyls-only fixtures); see (3b-2) = (c)
      // in prompt-phase12-3b.md.
      // Phase 17 (KD-14): normalise to cascade seniority so SHORT fused-rings
      // agrees with STD/COMP on in-cascade lists (naproxen already acid >
      // methoxy here, so it stays put); defers on the xanthine class.
      const { alkylGroups, otherGroups: allOtherGroups } = _partitionAlkylGroups(_orderGroupsBySeniority(groups));
      const ringListShown = !_identifyFusedSystemName(_fusedSystemOf(rings), _graphData, _adjacency);
      const otherGroups = ringListShown ? allOtherGroups.filter(g => !_ringBondCovers(g, rings, _graphData)) : allOtherGroups;
      const alkylClause = _buildAlkylScaffoldClause(alkylGroups);

      let nonAlkylClause = "";
      if (!alkylClause && otherGroups.length > 0) {
        // Mirrors the single-ring branch's pattern at lines 2076-2096:
        // _collapseGroupListShort handles duplicate pluralisation; 2-item
        // lists drop the Oxford comma; 3-item lists keep it; 4+ collapses
        // to "<count> functional groups".
        const groupNames = _collapseGroupListShort(otherGroups);
        let groupList = "";
        if (groupNames.length === 1) {
          groupList = groupNames[0];
        } else if (groupNames.length === 2) {
          groupList = groupNames[0] + " and " + groupNames[1];
        } else if (groupNames.length <= 3) {
          groupList = _formatList(groupNames);
        } else {
          groupList = _numberWord(otherGroups.length) + " functional groups";
        }
        if (groupList) nonAlkylClause = "with " + groupList;
      }

      // Phase 10-4 (G3 + G4): surface the named fused system as a short
      // parenthetical on "A fused ring system …" so both alt-text and the
      // standard tier share the "fused ring system" vocabulary. For caffeine
      // / theobromine this becomes "A fused ring system (xanthine,
      // purine-2,6-dione) with three N-methyl groups." — comfortably under
      // the 125-char cap and differentiating the two compounds.
      const namedSystem = _identifyFusedSystemName(_fusedSystemOf(rings), _graphData, _adjacency);
      const cageShort = namedSystem ? null : _overListedCage(_fusedSystemOf(rings), _graphData); // Phase 17-F168c (KD-168)
      let scaffold;
      if (namedSystem) {
        const systematic = FUSED_SYSTEM_SYSTEMATIC[namedSystem];
        const parenLabel = systematic ? namedSystem + ", " + systematic : namedSystem;
        scaffold = "A fused ring system (" + parenLabel + ")";
      } else {
        // 29 Nov 2026 (Phase 17-F7, KD-40): as STANDARD's fused list.
        const ringDescs = _fusedRingDescs(_fusedSystemOf(rings), _graphData);
        let ringList;
        if (ringDescs.length === 2) {
          ringList = ringDescs[0] + " and " + ringDescs[1];
        } else {
          ringList = _formatList(ringDescs);
        }
        // Phase 17-F125 (KD-125): "fused and bridged", "fused and spiro" when some rings share atoms in those ways.
        scaffold = "A " + _fusedSystemKind(_fusedSystemOf(rings), _graphData) + " ring system " + (cageShort ? cageShort.words : "of " + ringList);
      }
      // Phase 17-F111 (KD-111, KD-113; D111's pick P3h). SHORT said the alkyls and, only when there were none, the other groups, and
      // joined its clause after the whole scaffold, so on a ring list the clause was heard on the last ring named. Now (a) the other
      // groups are named beside the alkyls, and (b) on a ring list the clause is said of the whole system, which places nothing on a ring.
      // A system whose label already says its groups keeps today's sentence, so every xanthine's three tiers stay byte-equal: a purine-
      // skeleton name, and a pair of rings inside a larger system that is such a labelled system (doxofylline).
      const isLabelledSystem = (name) => !!(name && FUSED_SYSTEM_SYSTEMATIC[name]);
      const pairIsLabelled =
        rings.length > 2 &&
        rings.some((a, i) => rings.some((b, j) => j > i && isLabelledSystem(_identifyFusedSystemName([a, b], _graphData, _adjacency))));
      const keepsLabelledSentence = isLabelledSystem(namedSystem) || pairIsLabelled || namedSystem === "purine";
      // Held back: an imide would read "two lactams" (KD-54), so the clause stays as it was. It is read from the flanking
      // atoms the lactam record already carries. (Phase 17-F108 closed KD-108: a ring carbamate is no longer a lactam
      // record, so the oxygen test below now matches nothing; it stays as a guard.)
      const lactams = otherGroups.filter((g) => g.shortName === "lactam");
      const lactamsShareNitrogen = lactams.some((a, i) =>
        lactams.some((b, j) => j > i && (a.flanking || []).some((fa) => fa.element === "N" && (b.flanking || []).some((fb) => fb.vertexId === fa.vertexId))),
      );
      const lactamBesideOxygen = lactams.some((g) => (g.flanking || []).some((f) => f.element === "O"));
      const namesOtherGroups = !!alkylClause && otherGroups.length > 0 && !keepsLabelledSentence && !lactamsShareNitrogen && !lactamBesideOxygen;
      let clause = (alkylClause || nonAlkylClause).replace(/^with /, "");
      if (namesOtherGroups) {
        // The alkyls, counted by name in the order first met, then the other groups: up to three names, otherwise "N functional groups".
        const alkylCounts = new Map();
        for (const g of alkylGroups) alkylCounts.set(g.shortName, (alkylCounts.get(g.shortName) || 0) + 1);
        const alkylItems = [...alkylCounts].map(([name, count]) => _numberWord(count) + " " + name + (count === 1 ? " group" : " groups"));
        const groupNames = _collapseGroupListShort(otherGroups);
        const otherItems = groupNames.length <= 3 ? groupNames : [_numberWord(otherGroups.length) + " functional groups"];
        const items = alkylItems.concat(otherItems);
        clause = items.length === 2 ? items[0] + " and " + items[1] : _formatList(items);
      }
      const WHICH_TOGETHER_CARRY = ", which together carry ";
      // Phase 17-B1C1 (KD-117): a ring outside the fused system is said apart, with its link, and the clause then speaks of the whole.
      const furtherClause = _furtherRingClause(rings, _graphData, _adjacency, !namedSystem);
      if (furtherClause !== null) {
        parts.push(scaffold + furtherClause + (clause ? WHICH_TOGETHER_CARRY + clause : "") + ".");
      } else if (!namedSystem && !pairIsLabelled && clause) {
        // A cage is one thing, so its groups follow "with" (or "and carrying" after its own "containing" clause), not "which together carry".
        parts.push(scaffold + (cageShort ? (cageShort.clause ? ", and carrying " : ", with ") : WHICH_TOGETHER_CARRY) + clause + ".");
      } else {
        parts.push(scaffold + (clause ? " with " + clause : "") + ".");
      }
    } else if (chain && _carbonRunsSentence(analysis)) {
      // Phase 17-F15 (KD-45): carbons that another atom separates.
      parts.push(_carbonRunsSentence(analysis).short);
    } else if (chain) {
      // Phase 11-1d (N-post10-8): single-carbon short-circuit, gated on
      // heavyAtomCount > 2 to keep methanol (C + O) on its existing
      // "A one-carbon chain with …" prose. The gate mirrors STD's early-
      // return at line ~1508 ("A methyl group bonded to …" for
      // heavyAtomCount <= 2 && groups.length === 1 && rings.length === 0)
      // in polarity: SHORT skips single-carbon rephrasing when STD takes
      // its alkyl-style shortcut. Methanol tier alignment is explicitly
      // deferred — see Phase 11 backlog.
      // Phase 17-A95 (KD-96, D42's proposal M): a single carbon with no group at all (methane) takes this arm too, so
      // its SHORT says "A single carbon atom." as STANDARD and COMPREHENSIVE do.
      if (chain.length === 1 && (heavyAtomCount > 2 || groups.length === 0)) {
        const isUreaMolecule = heavyAtomCount === 4 && groups.length === 2 &&
          groups.some(g => g.shortName === "amide" && g.shorthand === "–CONH₂") &&
          groups.some(g => g.shortName === "amine");
        if (isUreaMolecule) {
          parts.push("A single carbon bearing a urea linkage (H₂N–CO–NH₂).");
        } else if (groups.length === 0) {
          parts.push("A single carbon atom.");
        } else {
          // Phase 17 (KD-14): seniority-ordered to stay tier-consistent with STD/COMP.
          const groupNames = _collapseGroupListShort(_orderGroupsBySeniority(groups));
          const groupList = groupNames.length === 2
            ? groupNames[0] + " and " + groupNames[1]
            : _formatList(groupNames);
          parts.push("A single carbon bearing " + groupList + ".");
        }
      } else {
        // Phase 17-B36 (KD-36): a branched chain says so, as STANDARD does.
        let scaffold = chain.branched
          ? "A " + _branchedChainPhrase(chain)
          : _aSizeWordCapitalised(_numberWord(chain.length)) + "-carbon chain";
        if (groups.length === 0) {
          parts.push(scaffold + ".");
        } else if (groups.length === 1) {
          // Phase 15-2b: locant suffix per scope guard (hydroxyl + no stereo).
          const locantSuffix = _chainLocantSuffix(groups[0], chain, stereoEmission, _graphData, _adjacency);
          // Phase 15-2c (LOCK 3): subtype-aware amine SHORT for methylamine
          // (#12). Inline rather than via _shortGroupName so guanidine's
          // collapsed 2-amine SHORT path stays on "two amines" (baseline).
          const g = groups[0];
          let shortName;
          if (g.shortName === "amine" && typeof g.subtype === "number") {
            shortName = "a " + (AMINE_SUBTYPE_NAMES[g.subtype] || "amine");
          } else {
            shortName = _shortGroupName(g);
          }
          parts.push(scaffold + " with " + shortName + locantSuffix + ".");
        } else if (groups.length <= 3 || _collapseGroupListShort(_orderGroupsBySeniority(groups)).length <= 2) {
          // Phase 11-1c (N-post10-7): collapse duplicate short-form names so
          // guanidine's three amines surface as "three amines" rather than
          // "an amine, an amine, and an amine" — matching STD's already-
          // collapsed behaviour.
          // Phase 17 (KD-14): normalise to cascade seniority so SHORT agrees
          // with STD/COMP on inverting pairs (cysteamine thiol > amine).
          const groupNames = _collapseGroupListShort(_orderGroupsBySeniority(groups));
          let groupList;
          if (groupNames.length === 2) {
            groupList = groupNames[0] + " and " + groupNames[1];
          } else {
            groupList = _formatList(groupNames);
          }
          parts.push(scaffold + " with " + groupList + ".");
        } else {
          parts.push(scaffold + " with " + _numberWord(groups.length) + " functional groups.");
        }
      }
    }

    // Phase 17-A95 (KD-95): an atom no group covers is said, counted by element, after the groups.
    // Phase 17-F105 (KD-105): a group on a non-carbon atom is said on that atom.
    if (parts.length) parts[parts.length - 1] = _offCarbonShort(analysis, parts[parts.length - 1]);
    if (parts.length > (name ? 1 : 0)) parts[parts.length - 1] = _ionShortClause(analysis, parts[parts.length - 1], parts.join(" "));

    return parts.join(" ").replace(/\.\./g, ".").trim();
  }

  // =========================================================================

  // =========================================================================
  // Public surface
  //   generateStructuralDescription / *ForAria,
  //   generateShortDescription / *ForAria,
  //   generateComprehensiveDescription / *ForAria / *HTML
  // =========================================================================

  // Phase 14-1d Step 6: Public-wrapper preamble bindings.
  //   FEATURE_FLAGS — gates all 7 wrappers (early return on disabled flag).
  //   analyseStructure — namespace-level binding into classify.js's relocated
  //     analyseStructure (Phase 14-1c). Bound here per Rule A — only callers
  //     are the 4 desc.js public wrappers (now relocated). comp.js's 3
  //     public wrappers use utils.analyseStructure which self-resolves via
  //     the existing utils binding above.
  const FEATURE_FLAGS = internals.featureFlags;
  const analyseStructure = window.MathpixChemistryClassify.analyseStructure;

  // =========================================================================
  // Phase 17-F126 (KD-126; wording A, the owner's ruling of 23 December 2026): a drawing in separate pieces (a salt, a hydrate, a mixture)
  // is not one molecule. Each piece is described on its own by the same engine and the texts are joined:
  // "Two separate parts. Part 1: A two-carbon chain with a negatively charged carboxylate group. Part 2: A sodium ion, with a positive charge."
  // A single charged atom is said as an ion (an anion by its -ide name) and water as "A water molecule." (the seat's chemistry). Pieces that hold
  // carbon come first, larger first. Identical pieces share one line ("Parts 2 and 3, each: ..."). STANDARD and COMPREHENSIVE close on the
  // charge of the whole when a part is charged. Phase 17-F67 (KD-67): a drawing with no carbon at all is described the same way (sodium chloride:
  // "Two separate parts. Part 1: A chloride ion, with a negative charge. Part 2: A sodium ion, with a positive charge."); it was empty before.
  // If a piece cannot be read on its own the drawing falls back to the single description.
  // =========================================================================
  const PART_ANION_NAME = Object.freeze({ F: "fluoride", Cl: "chloride", Br: "bromide", I: "iodide", O: "oxide", S: "sulfide", H: "hydride" });
  const PART_LIMIT = 12;
  function _partHeavy(a) { return a._graphData.graph.vertices.filter((v) => _ionElem(v) !== "H"); }
  function _partNet(a) { return a._graphData.graph.vertices.reduce((s, v) => s + _ionCharge(v), 0); }
  function _partChargeWord(q) { return Math.abs(q) === 1 ? (q > 0 ? "a positive charge" : "a negative charge") : "a charge of " + Math.abs(q) + (q > 0 ? "+" : ION_MINUS); }

  // The pieces of a drawing in two or more pieces (with or without carbon, since F67), each with its own analysis; null for anything else.
  function _separateParts(analysis) {
    const g = analysis && analysis._graphData;
    if (!g || !analysis._adjacency || typeof g._smiles !== "string" || typeof internals.populateGraphCache !== "function") return null;
    const count = _ionFragmentCount(analysis);
    if (count < 2 || count > PART_LIMIT) return null;
    const pieces = g._smiles.split(".");
    if (pieces.length !== count) return null;
    const parts = [];
    for (let i = 0; i < pieces.length; i++) {
      internals.populateGraphCache(pieces[i]);
      const a = analyseStructure(pieces[i]);
      if (!a || !a._graphData || !a._adjacency || _ionFragmentCount(a) !== 1) return null;
      parts.push({ smiles: pieces[i], analysis: a, index: i, carbon: a._graphData.graph.vertices.some((v) => _ionElem(v) === "C"), size: _partHeavy(a).length });
    }
    parts.sort((x, y) => (x.carbon !== y.carbon ? (x.carbon ? -1 : 1) : y.size - x.size || x.index - y.index));
    return parts;
  }

  // The seat's words for a one-atom piece: an ion, or water. Null for every other piece.
  function _partWord(a) {
    const vs = a._graphData.graph.vertices, heavy = _partHeavy(a);
    if (heavy.length !== 1) return null;
    const v = heavy[0], el = _ionElem(v), q = _ionCharge(v), h = _ionHCount(v) + (vs.length - 1);
    if (el === "O" && q === 0 && h === 2) return "A water molecule.";
    if (h !== 0 || q === 0 || _elementWord(el) === "") return null;
    const name = q < 0 && PART_ANION_NAME[el] ? PART_ANION_NAME[el] : _elementWord(el);
    return (/^[aeiou]/.test(name) ? "An " : "A ") + name + " ion, with " + _partChargeWord(q) + ".";
  }

  function _partText(part, tier) {
    const word = _partWord(part.analysis);
    if (word) return word;
    if (tier === "short") return _assembleDescription(part.analysis, null, { detail: "short" });
    if (tier === "std") return _assembleDescription(part.analysis, null);
    return _assembleComprehensiveDescription(part.analysis, null, part.smiles);
  }

  // [{ label, text, part }] with identical texts sharing one line, or null if any piece has no text.
  function _partLines(parts, tier) {
    const lines = [];
    let n = 0;
    for (const part of parts) {
      const text = _partText(part, tier);
      if (!text) return null;
      n++;
      const same = lines.find((l) => l.text === text);
      if (same) same.numbers.push(n); else lines.push({ text, numbers: [n], part });
    }
    // Numbers follow the spoken order: a repeated piece takes the next numbers after the line it joins.
    let next = 1;
    for (const l of lines) {
      const k = l.numbers.length;
      l.label = k === 1 ? "Part " + next + ":" : "Parts " + next + (k === 2 ? " and " : " to ") + (next + k - 1) + ", each:";
      next += k;
    }
    return lines;
  }

  function _partsOpening(parts) { const w = _numberWord(parts.length); return w.charAt(0).toUpperCase() + w.slice(1) + " separate parts."; }
  function _partsClosing(parts, tier) {
    if (tier === "short" || !parts.some((p) => _partNet(p.analysis) !== 0)) return "";
    const net = parts.reduce((s, p) => s + _partNet(p.analysis), 0);
    return net === 0 ? "Together the parts have no overall charge." : "Together the parts have an overall charge of " + Math.abs(net) + (net > 0 ? "+" : ION_MINUS) + ".";
  }

  // The joined text of a drawing in separate pieces, or null (the caller then says what it said before).
  function _partsText(parts, tier) {
    const lines = _partLines(parts, tier);
    if (!lines) return null;
    const closing = _partsClosing(parts, tier);
    return [_partsOpening(parts), ...lines.map((l) => l.label + " " + l.text), ...(closing ? [closing] : [])].join(" ");
  }

  function _partsHTML(parts) {
    const lines = _partLines(parts, "comp");
    if (!lines) return null;
    const closing = _partsClosing(parts, "comp");
    return "<p>" + _escapeHtml(_partsOpening(parts)) + "</p>" + lines.map((l) => "<p>" + _escapeHtml(l.label) + "</p>" +
      (_partWord(l.part.analysis) ? "<p>" + _escapeHtml(l.text) + "</p>" : _assembleComprehensiveDescriptionHTML(l.part.analysis, null, l.part.smiles))).join("") +
      (closing ? "<p>" + _escapeHtml(closing) + "</p>" : "");
  }

  /**
   * Generate a natural-language structural description of a SMILES molecule.
   * Synchronous — returns empty string if no cached graph is available.
   * The graph is automatically cached by renderStructure() and renderStructureToBlob().
   *
   * @param {string} smiles - SMILES notation
   * @param {Object} [pubchemData] - PubChem lookup result (optional)
   * @param {string[]} [pubchemData.commonNames] - Common names (e.g. ["aspirin"])
   * @param {string} [pubchemData.iupacName] - IUPAC name
   * @returns {string} Natural English description, or empty string
   */
  function generateStructuralDescription(smiles, pubchemData) {
    if (!FEATURE_FLAGS.STRUCTURAL_DESCRIPTIONS) return "";
    const analysis = analyseStructure(smiles);
    if (!analysis) return "";
    const parts = _separateParts(analysis); // Phase 17-F126 (KD-126)
    const joined = parts ? _partsText(parts, "std") : null;
    if (joined) return joined;
    return _assembleDescription(analysis, pubchemData);
  }

  /**
   * Generate a screen-reader-optimised structural description.
   * Same as generateStructuralDescription but uses spaced-out formula
   * format (e.g. "C 9, H 8, O 4") instead of Unicode subscripts.
   *
   * @param {string} smiles - SMILES notation
   * @param {Object} [pubchemData] - PubChem lookup result (optional)
   * @returns {string} Screen-reader-friendly description, or empty string
   */
  function generateStructuralDescriptionForAria(smiles, pubchemData) {
    if (!FEATURE_FLAGS.STRUCTURAL_DESCRIPTIONS) return "";
    const analysis = analyseStructure(smiles);
    if (!analysis) return "";
    const parts = _separateParts(analysis); // Phase 17-F126 (KD-126)
    const joined = parts ? _partsText(parts, "std") : null;
    if (joined) return joined;
    const desc = _assembleDescription(analysis, pubchemData);
    if (!desc) return "";
    // Replace Unicode subscript formula with screen-reader-friendly format.
    // Phase 17-F9-2 (KD-64): only a table hit prints PubChem's formula, so only a table hit has one to respell.
    const spoken = _sugarName(analysis) ? pubchemData : null;
    const formula = spoken?.inchi
      ? utils.parseInChIFormula(spoken.inchi)
      : null;
    if (formula) {
      const unicodeFormula = _formatFormulaUnicode(formula.raw);
      const srFormula = utils.formatFormulaForScreenReader(formula.raw);
      return _toAriaText(desc, unicodeFormula, srFormula);
    }
    return desc;
  }

  /**
   * Generate a short (1–2 sentence) structural description for alt text.
   * Synchronous — returns empty string if no cached graph is available.
   *
   * @param {string} smiles - SMILES notation
   * @param {Object} [pubchemData] - PubChem lookup result (optional)
   * @returns {string} Short description, or empty string
   */
  function generateShortDescription(smiles, pubchemData) {
    if (!FEATURE_FLAGS.STRUCTURAL_DESCRIPTIONS) return "";
    const analysis = analyseStructure(smiles);
    if (!analysis) return "";
    const parts = _separateParts(analysis); // Phase 17-F126 (KD-126)
    const joined = parts ? _partsText(parts, "short") : null;
    if (joined) return joined;
    return _assembleDescription(analysis, pubchemData, { detail: "short" });
  }

  // Build a short "Name (formula)" caption for the export. Phase 17-F84 (KD-84, ruled 1 December 2026): the name is the
  // table's name for the SMILES or none, never PubChem's, and a molecule off the table gets no caption at all (null; the
  // registry writer skips a null), as F9-2 took PubChem's formula out of the tiers off the table. On the table: the name
  // and PubChem's formula from its InChI, else the name alone. With no PubChem data at all there is no caption, as before.
  function generateChemistryCaption(pubchemData, smiles) {
    if (!pubchemData) return null;
    const name = tableNameFor(smiles);
    if (!name) {
      logDebug("generateChemistryCaption: not on the name table — returning null");
      return null;
    }
    const formula = pubchemData?.inchi ? utils.parseInChIFormula(pubchemData.inchi) : null;
    const formulaUnicode = formula ? _formatFormulaUnicode(formula.raw) : null;
    return formulaUnicode ? name + " (" + formulaUnicode + ")" : name;
  }

  /**
   * Generate a screen-reader-optimised short description.
   * Same as generateShortDescription but with spaced-out formula format.
   *
   * @param {string} smiles - SMILES notation
   * @param {Object} [pubchemData] - PubChem lookup result (optional)
   * @returns {string} Screen-reader-friendly short description, or empty string
   */
  function generateShortDescriptionForAria(smiles, pubchemData) {
    if (!FEATURE_FLAGS.STRUCTURAL_DESCRIPTIONS) return "";
    const analysis = analyseStructure(smiles);
    if (!analysis) return "";
    const parts = _separateParts(analysis); // Phase 17-F126 (KD-126)
    const joined = parts ? _partsText(parts, "short") : null;
    if (joined) return joined;
    const desc = _assembleDescription(analysis, pubchemData, { detail: "short" });
    if (!desc) return "";
    // Phase 17-F9-2 (KD-64): only a table hit prints PubChem's formula, so only a table hit has one to respell.
    const spoken = _sugarName(analysis) ? pubchemData : null;
    const formula = spoken?.inchi
      ? utils.parseInChIFormula(spoken.inchi)
      : null;
    if (formula) {
      const unicodeFormula = _formatFormulaUnicode(formula.raw);
      const srFormula = utils.formatFormulaForScreenReader(formula.raw);
      return _toAriaText(desc, unicodeFormula, srFormula);
    }
    return desc;
  }

  function generateComprehensiveDescription(smiles, pubchemData) {
    if (!FEATURE_FLAGS.STRUCTURAL_DESCRIPTIONS) return "";
    const analysis = utils.analyseStructure(smiles);
    if (!analysis) return "";
    const parts = _separateParts(analysis); // Phase 17-F126 (KD-126)
    const joined = parts ? _partsText(parts, "comp") : null;
    if (joined) return joined;
    return _assembleComprehensiveDescription(analysis, pubchemData, smiles);
  }

  function generateComprehensiveDescriptionForAria(smiles, pubchemData) {
    if (!FEATURE_FLAGS.STRUCTURAL_DESCRIPTIONS) return "";
    const analysis = utils.analyseStructure(smiles);
    if (!analysis) return "";
    const parts = _separateParts(analysis); // Phase 17-F126 (KD-126)
    const joined = parts ? _partsText(parts, "comp") : null;
    if (joined) return joined;
    const desc = _assembleComprehensiveDescription(analysis, pubchemData, smiles);
    if (!desc) return "";
    // Phase 17-F9-2 (KD-64): only a table hit prints PubChem's formula, so only a table hit has one to respell.
    const spoken = _sugarName(analysis) ? pubchemData : null;
    const formula = spoken?.inchi ? utils.parseInChIFormula(spoken.inchi) : null;
    if (formula) {
      const unicodeFormula = _formatFormulaUnicode(formula.raw);
      const srFormula = utils.formatFormulaForScreenReader(formula.raw);
      return helpers.toAriaText(desc, unicodeFormula, srFormula);
    }
    return desc;
  }

  /**
   * Phase 8C-CT-3e: HTML form of the comprehensive description for the
   * `<details>` panel. Plain-text API is unchanged.
   */
  function generateComprehensiveDescriptionHTML(smiles, pubchemData) {
    if (!FEATURE_FLAGS.STRUCTURAL_DESCRIPTIONS) return "";
    const analysis = utils.analyseStructure(smiles);
    if (!analysis) return "";
    const parts = _separateParts(analysis); // Phase 17-F126 (KD-126)
    const joined = parts ? _partsHTML(parts) : null;
    if (joined) return joined;
    return _assembleComprehensiveDescriptionHTML(analysis, pubchemData, smiles);
  }

  // =========================================================================
  // internals.helpers contract
  //   prose.js owns at Step 6 final state (44 entries):
  //     - 26 transit entries from Steps 1-4 (consumed by comprehensive.js's
  //       residual destructure bindings during the cleave; STAY per
  //       transit-STAY pattern even when destructure-side trims at Step 4
  //       and Step 6 — see cleave manifest § 2.3).
  //     - 11 prose-tier publish entries from Step 5 (9 migrated from
  //       descriptions.js's Table 1 + 2 forwarding-stub publish entries
  //       assembleDescription / assembleShortDescription).
  //     - 7 wrapper publish entries from Step 6 (the 7 generate*Description*
  //       wrappers, consumed by the 7 forwarding stubs in desc.js + comp.js
  //       via MathpixChemistryProse.internals.helpers.X.apply at call-time).
  //   Per transit-STAY (cleave manifest § 2.3): publish surface stays
  //   defensively even when its consumers retire (e.g. desc.js's Step 5
  //   _assembleDescription / _toAriaText stubs were retired at Step 6 but
  //   their publish entries assembleDescription / assembleShortDescription
  //   stay for future consumers). Cleanup belongs to 14-3 hygiene.
  //   Lesson seed (Step 6 closure): transit-STAY scope clarification —
  //   applies to published namespace surface, not just destructure-side
  //   bindings.
  // =========================================================================

  // =========================================================================
  // Namespace export
  // =========================================================================
  window.MathpixChemistryProse = {
    // Phase 14-1d Step 6: public wrappers exposed at namespace level. Per
    // prose.js header — "window.MathpixChemistryProse with seven
    // generate*Description* functions". Forwarding stubs in desc.js + comp.js
    // route through internals.helpers (per Surface 4 stub-target form);
    // these namespace-level fields preserve the cleave-manifest contract.
    generateStructuralDescription: generateStructuralDescription,
    generateStructuralDescriptionForAria: generateStructuralDescriptionForAria,
    generateShortDescription: generateShortDescription,
    generateShortDescriptionForAria: generateShortDescriptionForAria,
    generateComprehensiveDescription: generateComprehensiveDescription,
    generateComprehensiveDescriptionForAria: generateComprehensiveDescriptionForAria,
    generateComprehensiveDescriptionHTML: generateComprehensiveDescriptionHTML,
    // Phase 17-F84: the table's name for a SMILES, or null.
    tableNameFor: tableNameFor,
    internals: {
      helpers: {
        // Phase 14-1d Step 1 transit entries (7 functions + 3 constants).
        // Consumed by comprehensive.js's residual code via the proseHelpers
        // destructure block in its IIFE preamble. Trim or keep per
        // transit-STAY pattern when consumers vacate (Steps 2-4).
        elem: _elem,
        elementName: _elementName,
        aOrAnElement: _aOrAnElement,
        ordinal: _ordinal,
        locantOrder: _locantOrder,
        describeHeteroatoms: _describeHeteroatoms,
        ringComposition: _ringComposition,
        bondNames: BOND_NAMES,
        sizeWords: SIZE_WORDS,
        ordinals: ORDINALS,
        // Phase 14-1d Step 2 transit entries — comprehensive-tier body
        // helpers sourced via comprehensive.js's proseHelpers destructure
        // block. Per transit-STAY pattern (cleave manifest § 2.3): publish
        // surface stays even when destructure-side trims at Step 4.
        buildOpener: _buildOpener,
        // Phase 17-S4b: the sugar-name table, read by the sugar-names check.
        sugarNameTable: SUGAR_NAME_TABLE,
        // Phase 17-F84: the table's name for a SMILES, or null (also on the namespace and on MathPixChemistryUtils).
        tableNameFor: tableNameFor,
        // Phase 17-N3: the school-name table, read by the sugar-names check.
        schoolNameTable: SCHOOL_NAME_TABLE,
        buildImplicitHydrogenTail: _buildImplicitHydrogenTail,
        describeRingTopology: _describeRingTopology,
        describeFusedRingSystem: _describeFusedRingSystem,
        describeJoinedRingSystem: _describeJoinedRingSystem,
        // Phase 14-1d Step 3 transit entries — comprehensive-tier branch
        // family. Only walkAndDescribeBranches has a destructure binding in
        // comprehensive.js (3 residual callers in _buildComprehensiveSections,
        // a Step 4 mover); the other 3 are publish-only per transit-STAY
        // (their callers all co-moved with them at Step 3).
        walkBranch: _walkBranch,
        describeBranch: _describeBranch,
        describeSubBranches: _describeSubBranches,
        walkAndDescribeBranches: _walkAndDescribeBranches,
        // Phase 14-1d Step 4 transit entries — comprehensive-tier orchestrator
        // + chain/stereo. Only assembleComprehensiveDescription and
        // assembleComprehensiveDescriptionHTML have destructure bindings in
        // comprehensive.js (consumed by the 3 public wrappers, Step 6 movers);
        // the other 5 are publish-only per transit-STAY (their callers all
        // co-moved with them at Step 4 — the orchestrator
        // _buildComprehensiveSections retired all proseHelpers destructure
        // residuals on its way out).
        orderChainAtoms: _orderChainAtoms,
        countStereocenters: _countStereocenters,
        buildComprehensiveSections: _buildComprehensiveSections,
        assembleComprehensiveDescription: _assembleComprehensiveDescription,
        assembleComprehensiveDescriptionHTML: _assembleComprehensiveDescriptionHTML,
        escapeHtml: _escapeHtml,
        finaliseDescription: _finaliseDescription,
        // Phase 14-1d Step 5 prose-tier publish entries — the 9 entries
        // migrated from descriptions.js's internals.helpers Table 1.
        // Together with Step 5's helpers-rebind activation (post-namespace-
        // export below), prose.js now owns the prose-tier publish surface
        // for both descriptions.js's 4 public wrappers (Step 6 movers, via
        // local forwarding stubs) and comprehensive.js's helpers source
        // (rewired at Step 5). Per transit-STAY (cleave manifest § 2.3):
        // these entries are now PRIMARY publish surface, not transit.
        numberWord: _numberWord,
        formatList: _formatList,
        aOrAn: _aOrAn,
        groupDisplayName: _groupDisplayName,
        toAriaText: _toAriaText,
        elementNames: ELEMENT_NAMES,
        sortBranchPointsByRingAndAngle: _sortBranchPointsByRingAndAngle,
        collapseGroupList: _collapseGroupList,
        collapseGroupListShort: _collapseGroupListShort,
        // Phase 14-1d Step 5 forwarding-stub publish entries — required by
        // descriptions.js's local forwarding stubs (_assembleDescription,
        // _toAriaText) for call-time resolution via
        // MathpixChemistryProse.internals.helpers.X.apply(null, arguments).
        // _assembleDescription is NEW publish surface (was internal-only in
        // pre-Step-5 descriptions.js); _toAriaText was already published
        // above (Table 1 migrant). _assembleShortDescription published
        // alongside for symmetry + future-consumer defence. Caught at
        // Step 5 harness gate via "Cannot read properties of undefined
        // (reading 'apply')" — Surface 4 (forwarding-stub publish coverage)
        // formalised as discipline carry-forward.
        // Total post-Step-5: 37 entries (26 transit + 11 prose-tier publish).
        assembleDescription: _assembleDescription,
        assembleShortDescription: _assembleShortDescription,
        // Phase 14-1d Step 6 wrapper publish entries — consumed by the 7
        // forwarding stubs in descriptions.js (4 stubs) + comprehensive.js
        // (3 stubs) for call-time resolution via
        // MathpixChemistryProse.internals.helpers.X.apply(null, arguments).
        // Per Surface 4 discipline (formalised at Step 5 closure): every
        // forwarding stub MUST have a matching publish entry in this contract.
        // Total post-Step-6: 44 entries (26 transit + 11 Step 5 prose-tier
        // publish + 7 Step 6 wrapper publish).
        generateStructuralDescription: generateStructuralDescription,
        generateStructuralDescriptionForAria: generateStructuralDescriptionForAria,
        generateShortDescription: generateShortDescription,
        generateChemistryCaption: generateChemistryCaption,
        generateShortDescriptionForAria: generateShortDescriptionForAria,
        generateComprehensiveDescription: generateComprehensiveDescription,
        generateComprehensiveDescriptionForAria: generateComprehensiveDescriptionForAria,
        generateComprehensiveDescriptionHTML: generateComprehensiveDescriptionHTML,
      },
    },
  };

  // =========================================================================
  // Step 5 — helpers rebind (load-bearing per IIFE preamble spec point 4a)
  //   After Step 5's atomic commit:
  //     1. The 9 prose-tier helpers are defined above
  //     2. The namespace export's helpers literal above is augmented with
  //        the 9 entries
  //     3. The rebind line below activates, flipping the local `helpers`
  //        variable from descriptions.js's (now-empty) table to prose.js's
  //        own (now-populated) table
  //   Function bodies' bare helpers.X callsites continue to resolve — the
  //   binding source flips, the syntax is unchanged. Position-after-namespace-
  //   export is mandatory: the rebind reads window.MathpixChemistryProse,
  //   which is undefined until the namespace-export statement above runs.
  // =========================================================================

  // Phase 14-1d Step 5: helpers rebind activation (load-bearing per IIFE
  // preamble spec point 4a). Flips the local `helpers` variable from
  // descriptions.js's (now-empty) Table 1 to prose.js's own (now-populated)
  // Table 2. Position-after-namespace-export is mandatory: the right-hand
  // side reads window.MathpixChemistryProse, which is undefined until the
  // namespace-export statement above runs.
  helpers = window.MathpixChemistryProse.internals.helpers;

  // Phase 17-F84: the panel, the restorer, the writer and the renderer reach the table's name here.
  if (utils) utils.tableNameFor = tableNameFor;

  logInfo("MathpixChemistryProse initialised (Phase 14-1d Step 1)");
})();
