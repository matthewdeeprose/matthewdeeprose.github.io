/**
 * Mermaid Accessibility - Flowchart Module
 * Generates accessible descriptions for flowchart diagrams
 * Enhanced to properly handle complex flowcharts with labeled edges
 */
const FlowchartModule = (function () {
  // Logging configuration (inside module scope)
  const LOG_LEVELS = {
    ERROR: 0,
    WARN: 1,
    INFO: 2,
    DEBUG: 3,
  };

  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  // Current logging level (can be modified at runtime if needed)
  let currentLogLevel = DEFAULT_LOG_LEVEL;

  /**
   * Check if logging should occur for the given level
   * @param {number} level - The log level to check
   * @returns {boolean} Whether logging should occur
   */
  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= currentLogLevel;
  }

  /**
   * Log an error message
   * @param {string} context - The context for the log
   * @param {any} message - The message to log
   */
  function logError(context, message) {
    if (!shouldLog(LOG_LEVELS.ERROR)) return;

    if (typeof message === "object") {
      console.error(`[Flowchart][ERROR][${context}]`);
      console.dir(message, { depth: null });
    } else {
      console.error(`[Flowchart][ERROR][${context}] ${message}`);
    }
  }

  /**
   * Log a warning message
   * @param {string} context - The context for the log
   * @param {any} message - The message to log
   */
  function logWarn(context, message) {
    if (!shouldLog(LOG_LEVELS.WARN)) return;

    if (typeof message === "object") {
      console.warn(`[Flowchart][WARN][${context}]`);
      console.dir(message, { depth: null });
    } else {
      console.warn(`[Flowchart][WARN][${context}] ${message}`);
    }
  }

  /**
   * Log an info message
   * @param {string} context - The context for the log
   * @param {any} message - The message to log
   */
  function logInfo(context, message) {
    if (!shouldLog(LOG_LEVELS.INFO)) return;

    if (typeof message === "object") {
      console.log(`[Flowchart][INFO][${context}]`);
      console.dir(message, { depth: null });
    } else {
      console.log(`[Flowchart][INFO][${context}] ${message}`);
    }
  }

  /**
   * Log a debug message
   * @param {string} context - The context for the log
   * @param {any} message - The message to log
   */
  function logDebug(context, message) {
    if (!shouldLog(LOG_LEVELS.DEBUG)) return;

    if (typeof message === "object") {
      console.log(`[Flowchart][DEBUG][${context}]`);
      console.dir(message, { depth: null });
    } else {
      console.log(`[Flowchart][DEBUG][${context}] ${message}`);
    }
  }

  // Ensure the core module exists
  if (!window.MermaidAccessibility) {
    logError("Module Check", "Core module not loaded!");
    return;
  }

  // Shared prose layer (loads before every diagram module — knowledge base
  // § 2): narrationNumber, labelFullStop, formatList, capitalize.
  const Common = window.MermaidAccessibilityCommon;

  // Direction phrases for the short description. The adapter has already
  // collapsed the TD synonym to TB, so only these four keys can arrive.
  const DIRECTION_PHRASES = Object.freeze({
    TB: "top to bottom",
    BT: "bottom to top",
    LR: "left to right",
    RL: "right to left",
  });

  // DECISION_NODE_RATIO retired in Session 5. It gated a "decision flowchart"
  // opening the gold short tier does not have: all six frozen shorts open
  // "A flowchart of N steps", whatever the diamond ratio. Nothing else read it.

  /**
   * ITEM 187 round A, FA1 (FC-1): resolve an edge whose end is a group's id.
   *
   * Mermaid's db creates a vertex, with no type, for an edge endpoint that
   * names a subgraph, and the adapter passes it through as a node. Counted and
   * narrated, it is a step the picture does not draw: the picture draws an
   * arrow that ends at the group's border. The module reads the adapter's
   * graph at two places (the short and detailed tiers) and both call this
   * once, so the tiers read one graph. The adapter is not edited.
   *
   * An edge INTO the group goes to the group's entry steps: the members, at
   * any depth, that no other member of the group reaches by an edge. An edge
   * OUT of it leaves from its exit steps: the members that reach no other
   * member. Where several steps qualify, every one of them does, so the order
   * of the adapter's arrays decides nothing. Where none does (every member
   * is reached from another member, as in a cycle), the group has no
   * distinguished step and every member qualifies. A group with no member at
   * all has no step to point at: edges that name it are dropped, and FA3's
   * sentence says that the group holds no steps.
   *
   * @param {Object} graph - The parse adapter's normalised graph
   * @returns {Object} The graph with no phantom vertex and its edges re-pointed
   */
  function resolveGroupEndpoints(graph) {
    const groupIds = new Set(graph.subgraphs.map((sub) => sub.id));
    const phantomIds = new Set(
      graph.nodes.filter((node) => groupIds.has(node.id)).map((node) => node.id)
    );
    if (phantomIds.size === 0) return graph;

    const realIds = new Set(
      graph.nodes.filter((node) => !phantomIds.has(node.id)).map((node) => node.id)
    );
    const subById = new Map(graph.subgraphs.map((sub) => [sub.id, sub]));
    const membersOf = (groupId, seen = new Set()) => {
      const sub = subById.get(groupId);
      if (!sub || seen.has(groupId)) return [];
      seen.add(groupId);
      let members = sub.nodeIds.filter((id) => realIds.has(id));
      for (const childId of sub.childSubgraphIds || []) {
        members = members.concat(membersOf(childId, seen));
      }
      return members;
    };
    const stepsAt = (groupId, isEntry) => {
      const members = new Set(membersOf(groupId));
      const inside = [...members].filter(
        (id) =>
          !graph.edges.some((edge) =>
            isEntry
              ? edge.to === id && members.has(edge.from) && edge.from !== id
              : edge.from === id && members.has(edge.to) && edge.to !== id
          )
      );
      return inside.length > 0 ? inside : [...members];
    };

    const edges = [];
    const emptyGroupLinks = [...(graph.emptyGroupLinks || [])];
    // ITEM 187 round C2, FC6: links between two empty groups.
    const emptyGroupBridges = [...(graph.emptyGroupBridges || [])];
    for (const edge of graph.edges) {
      const fromPhantom = phantomIds.has(edge.from);
      const toPhantom = phantomIds.has(edge.to);
      if (!fromPhantom && !toPhantom) {
        edges.push(edge);
        continue;
      }
      // An edge from a group to itself has no step at either end to keep.
      if (edge.from === edge.to) continue;
      const fromIds = fromPhantom ? stepsAt(edge.from, false) : [edge.from];
      const toIds = toPhantom ? stepsAt(edge.to, true) : [edge.to];
      // ITEM 187 round B, FB1: THE TAG. Every expanded edge keeps the group id
      // its written end named, so one predicate (linkEndsAtGroup) can say "this
      // link ends at a group". The expansion itself is unchanged, so the starts,
      // ends, loops and numbering read the steps as they did (FB3).
      const groupEnd = {
        from: fromPhantom ? edge.from : null,
        to: toPhantom ? edge.to : null,
      };
      // FB2: a link INTO an empty group has no step to expand to. It is kept
      // beside the graph, not in its edge list, so no numbering, ending or
      // loop test ever reads a phantom vertex.
      // An INVISIBLE link draws nothing, so it is never narrated (FA8): it is
      // dropped from this list, as it is from every other narration site.
      //
      // ITEM 187 round C2, FC6: THE CHOKE POINT. A link with an empty group at
      // either end is NEVER dropped, whatever sits at the other end: a step, a
      // group that holds steps (kept once per step it leaves from or enters,
      // with `viaGroup` naming that group so its words read as a group's exit
      // or entry), or another empty group (kept as a bridge). Before FC6 only a
      // step at the other end was kept, so a link between a group with steps
      // and an empty group vanished and one chain read as two flows.
      if (toPhantom && toIds.length === 0) {
        if (isInvisibleLink(edge)) continue;
        if (fromPhantom && fromIds.length === 0) {
          emptyGroupBridges.push({ from: edge.from, to: edge.to, edge });
          continue;
        }
        for (const step of fromIds) {
          emptyGroupLinks.push({
            step,
            groupId: edge.to,
            direction: EMPTY_LINK.IN,
            edge,
            viaGroup: fromPhantom ? edge.from : null,
          });
        }
        continue;
      }
      // ITEM 187 round B3, FB6: the mirror case, a link OUT of an empty group.
      // It is kept for the same reason, so the step it reaches is connected and
      // is not a start. FC6: the other end may be a group that holds steps.
      if (fromPhantom && fromIds.length === 0) {
        if (isInvisibleLink(edge)) continue;
        for (const step of toIds) {
          emptyGroupLinks.push({
            step,
            groupId: edge.from,
            direction: EMPTY_LINK.OUT,
            edge,
            viaGroup: toPhantom ? edge.to : null,
          });
        }
        continue;
      }
      for (const from of fromIds) {
        for (const to of toIds) edges.push({ ...edge, from, to, groupEnd });
      }
    }

    return {
      ...graph,
      nodes: graph.nodes.filter((node) => !phantomIds.has(node.id)),
      edges,
      emptyGroupLinks,
      emptyGroupBridges,
      subgraphs: graph.subgraphs.map((sub) => ({
        ...sub,
        nodeIds: sub.nodeIds.filter((id) => !phantomIds.has(id)),
      })),
    };
  }

  /**
   * ITEM 187 round B, FB1: does this link end at a group? The ONE predicate
   * every narration site reads. True for a link whose written start or end is
   * a group's id (the tag resolveGroupEndpoints sets). Such a link is one link
   * to or from the group: never a split, a merge, a rejoin or a "parallel" path.
   *
   * @param {Object} edge - A normalised edge, after resolveGroupEndpoints
   * @returns {boolean} Whether the link's written end was a group
   */
  function linkEndsAtGroup(edge) {
    return Boolean(edge.groupEnd && (edge.groupEnd.from || edge.groupEnd.to));
  }

  /**
   * ITEM 187 round B3, FB6. The title of a group, for naming it where it is
   * not a node (an empty group in a start or end list).
   *
   * @param {Object} t - The traversal result (carries groupSubById)
   * @param {string} groupId - The group's id
   * @returns {string} The group's title, or its id when it has none
   */
  function groupTitleOf(t, groupId) {
    const sub = t.groupSubById.get(groupId);
    return sub ? sub.title || sub.id : groupId;
  }

  /**
   * ITEM 187 round B3, FA3 and FB7. Does a group hold at least one step, at any
   * depth? The one predicate for "empty group": the detailed tier names the
   * groups that hold none, and the short tier counts only the groups that hold
   * one. A group holding only another group is not empty, because the inner
   * one's steps are its own.
   *
   * @param {Object} graph - The parse adapter's normalised graph
   * @param {Object} sub - The group to test
   * @param {Set<string>} seen - Groups already visited (cycle guard)
   * @returns {boolean} Whether a step sits in the group, at any depth
   */
  function groupHoldsAStep(graph, sub, seen = new Set()) {
    if (seen.has(sub.id)) return false;
    seen.add(sub.id);
    const nodeIds = new Set(graph.nodes.map((node) => node.id));
    if (sub.nodeIds.some((id) => nodeIds.has(id))) return true;
    return (sub.childSubgraphIds || []).some((childId) => {
      const child = graph.subgraphs.find((candidate) => candidate.id === childId);
      return child ? groupHoldsAStep(graph, child, seen) : false;
    });
  }

  /**
   * Generate a short description for a flowchart
   *
   * Async since stage 2 of the flowchart rewrite: the values come from the
   * parse adapter's normalised graph, not from the SVG or a source-text
   * scan. A parse rejection is deliberately NOT caught here — the core's
   * catch turns it into the generation-failed fallback.
   *
   * Since Session 5 this runs the SAME traversal the detailed tier runs, so
   * the two tiers cannot disagree about how many steps there are, where the
   * flow begins and ends, or how many loops it has. That is the whole reason
   * the traversal is called from here rather than the counts being
   * re-derived: the previous short tier counted nodes and read the direction
   * and shared nothing else with the detailed tier.
   *
   * @param {HTMLElement} svgElement - Unused since stage 2; kept for interface stability
   * @param {string} code - The original mermaid code
   * @returns {Promise<Object>} Resolves to an object with HTML and plain text versions of the description
   */
  async function generateShortDescription(svgElement, code) {
    logInfo("generateShortDescription", "Generating short description");

    const graph = resolveGroupEndpoints(await window.MermaidParseAdapter.parse(code));
    if (window.MermaidParseAdapter.isHealthy() === false) {
      throw new Error(
        "Parse adapter failed its self-check; refusing to narrate an unverified graph"
      );
    }

    const descriptions = buildShortTier(graph, buildFlowchartTraversal(graph));
    logDebug("Final Short Description", descriptions.text);
    return descriptions;
  }

  /**
   * Wrapper for the short description generator to maintain backwards compatibility
   * @param {HTMLElement} svgElement - Unused since stage 2; kept for interface stability
   * @param {string} code - The original mermaid code
   * @returns {Promise<string>} Resolves to the plain text description
   */
  async function shortDescriptionWrapper(svgElement, code) {
    const descriptions = await generateShortDescription(svgElement, code);

    // Return text version for backwards compatibility
    return descriptions.text;
  }


  // ---------------------------------------------------------------------
  // Stage 3: the detailed tier on the parse adapter — traversal + narration
  // ---------------------------------------------------------------------

  // Edge kinds that impose order, start to end (stage 0 M2). Open links
  // (arrow_open) connect two steps without direction: they count for
  // connectivity and the "also linked to" narration, never for numbering.
  // R22 DOUBLE-ENDED EDGES (ruled 20 August 2026, gold targets version 8).
  // The three kinds Mermaid emits for a link with an arrowhead at BOTH ends:
  // `<-->`, `o--o` and `x--x`. They are ordering edges and they narrate
  // through one set of paths, which is why this is a named set rather than
  // three string comparisons — the probe sweep found the two new members
  // matching NEITHER branch of the edge classification and vanishing from the
  // description entirely, and a set is what stops that recurring the next time
  // Mermaid adds an arrowhead pair.
  const DOUBLE_ARROW_KINDS = Object.freeze([
    "double_arrow_point",
    "double_arrow_circle",
    "double_arrow_cross",
  ]);
  const isDoubleArrow = (edge) => DOUBLE_ARROW_KINDS.includes(edge.kind);

  const ORDERING_EDGE_KINDS = Object.freeze([
    "arrow_point",
    "arrow_circle",
    "arrow_cross",
    ...DOUBLE_ARROW_KINDS,
  ]);

  // R24 LINE BREAKS IN LABELS is decided in the parse adapter, NOT here. This
  // module used to collapse typed break tags on the adapter's decoded text, and
  // there an author-escaped `&lt;br&gt;` was the same four characters as a typed
  // `<br>`, so it was read as a space although the picture draws the tag as
  // characters. The adapter now replaces typed breaks on the raw string
  // (decodeAuthorTextBreaks) and delivers an escaped one as the characters
  // `<br>`, which this module narrates as written and escapes once. A second
  // transform here would collapse the escaped form again — do not reinstate it.
  // Register item 82, ruling of 2 October 2026.

  /**
   * R21 INVISIBLE LINKS (ruled 20 August 2026, gold targets version 8).
   *
   * Mermaid's `~~~` arrives as kind `arrow_open` with `stroke: "invisible"`,
   * which is the ONLY thing separating it from an author's `---` association —
   * the probe sweep measured two diagrams differing only in that operator
   * producing byte-identical descriptions. The edge is kept for ORDERING and
   * narrated by no sentence of its own: an invisible link is written to force
   * layout, so the ordering it implies is the ordering the author meant a
   * reader to follow, while the visible connection it does not draw must not
   * be claimed.
   *
   * This is the ONLY place the module reads `stroke`, and it reads it for this
   * one value. Dotted and thick carry no guaranteed meaning in Mermaid, so
   * narrating them would invent semantics — the standing convention that
   * stroke styles are never narrated still holds for them (R21, ruling 6).
   *
   * @param {Object} edge - A normalised edge from the parse adapter
   * @returns {boolean} True when the author drew this link to be unseen
   */
  const isInvisibleLink = (edge) => edge.stroke === "invisible";

  // ITEM 187 round B3, FB6. Which way a link to or from an EMPTY group runs.
  // It is kept on graph.emptyGroupLinks, because an empty group expands to no
  // step and so cannot be an edge.
  const EMPTY_LINK = Object.freeze({ IN: "in", OUT: "out" });

  // R11 NUMBERS (gold targets, version 2): "Step totals in digits ("13
  // steps"); descriptive counts in words ("four decision points"); step
  // references in words up to nine and digits from 10."
  //
  // Step totals are interpolated as raw digits below; every other number
  // goes through Common.narrationNumber, which is words to nine and digits
  // from 10. That satisfies R11's step-reference clause exactly, and its
  // descriptive-count clause for every count the corpus can produce — the
  // two readings of that clause (always words, or the shared word form)
  // diverge only at a descriptive count of 10 or more, which no fixture and
  // no exemplar reaches. The divergence is recorded rather than resolved
  // here: resolving it towards "always words" needs an unbounded
  // number-to-words converter with no target to check it against, and
  // narrationNumber is shared with every other diagram module, so it could
  // not be changed from this file in any case.
  //
  // Oxford-comma joining, label full stops and capitalisation also come
  // from the shared prose layer since the helper promotion (register
  // item: shared narration helpers).

  // The sentences R3, R5 and R13 pin, named so the rule each implements is
  // visible where it is used. Frozen-object enum per the codebase's
  // no-magic-strings convention.
  const NARRATION = Object.freeze({
    // R3: the overview convention that lets every in-sequence step stay silent.
    SEQUENCE_CONVENTION:
      "Steps follow in numbered order unless a step states otherwise.",
    // R5: a sole end point, versus one of several ending paths.
    SOLE_ENDING: "This is the end of the process.",
    PATH_ENDING: "This path ends here.",
    // R13: the word is "decision point" everywhere (ruled by Matthew,
    // 16 August 2026).
    DECISION_PREFIX: "Decision point:",
    // R25 SHAPE VOCABULARY (ruled 20 August 2026). Three visual shapes carry
    // a convention sourced from BOTH Mermaid's own documentation and an
    // ISO 5807 guide, and none of the three is derivable from the graph — a
    // datastore is an ordinary node, and input, output and manual entry are
    // invisible to a traversal. Every other shape stays unnarrated: Set B
    // duplicates what R1, R5, R7 and R13 already say from structure, Set C
    // has no sourced convention, and subroutine is placed out with a
    // user-feedback re-open trigger. Grounding: Q3 in
    // docs/mermaid-shape-grounding-2026-08-20.md.
    DATASTORE_PREFIX: "Datastore:",
    // One prefix for BOTH parallelogram directions. Mermaid draws them as
    // mirrored shapes and the adapter keeps them apart, but the convention
    // its two sources give is the same one either way round — "input or
    // output" — so the narration does not distinguish them.
    IN_OUT_PREFIX: "Input or output:",
    MANUAL_INPUT_PREFIX: "Manual input:",
  });

  // R25's lookup, canonical adapter string to prefix. Keyed on the CANONICAL
  // only: an alias spelling is collapsed upstream by the parse adapter's
  // SHAPE_SYNONYMS (register item 44), which is why the table extends to
  // these shapes in the same change as this rule. A shape absent from this
  // map takes no prefix, which is every shape but these four spellings.
  const SHAPE_PREFIXES = Object.freeze({
    cylinder: NARRATION.DATASTORE_PREFIX,
    lean_right: NARRATION.IN_OUT_PREFIX,
    lean_left: NARRATION.IN_OUT_PREFIX,
    "sl-rect": NARRATION.MANUAL_INPUT_PREFIX,
  });

  /**
   * R25: the narration prefix for a step's shape, ready to concatenate.
   *
   * Returns the prefix WITH its trailing space, or the empty string, so every
   * emission site can interpolate it unconditionally and no site needs a
   * conditional of its own. A `typeof` guard rather than a truthy one, for
   * the same reason the adapter's normaliseShape uses one: the shape string
   * reaches here from author text, and a name that happens to match an
   * Object.prototype member must not resolve through the prototype chain.
   *
   * @param {string|null} shape - The canonical shape from the parse adapter
   * @returns {string} "Datastore: ", "Input or output: ", "Manual input: ", or ""
   */
  const shapePrefix = (shape) => {
    const prefix = SHAPE_PREFIXES[shape];
    return typeof prefix === "string" ? `${prefix} ` : "";
  };

  // R10 BRANCH-LABEL QUOTING. A branch label is spoken bare; one carrying
  // punctuation is wrapped in double quotes; one carrying a double quote is
  // wrapped in single quotes. The punctuation set is the clause- and
  // sentence-ending marks, because those are what make a bare label run into
  // the "If X, go to…" frame around it — gold's only positive witness is the
  // comma in exemplar 4's "Yes, in full or in part". An apostrophe is
  // deliberately NOT in the set: it ends nothing, and wrapping a possessive
  // would read as a quotation. A label carrying BOTH a double quote and an
  // apostrophe has no gold witness and no third form; it takes the single
  // quotes and reads ambiguously, which is recorded rather than invented past.
  const BRANCH_LABEL_PUNCTUATION = /[,.;:!?]/;

  // ITEM 82, ENACTMENT 4 (3 October 2026): "a label that draws nothing (only a
  // break, or only spaces) is read as unlabelled, in each type's own words."
  // The test is a TEST only: it trims to decide and never alters the bytes it
  // narrates. It runs on the DELIVERED label, after the adapter's break
  // transform. A node written without a label is delivered with its id as the
  // label, so an empty one can only be a label that was written and draws
  // nothing; the canvas then shows a blank box and never the id.
  const UNLABELLED_STEP_PHRASE = "unlabelled step";
  const UNLABELLED_GROUP_PHRASE = "Unlabelled subgraph";

  /**
   * Does this delivered author text draw nothing?
   * @param {*} text - A delivered node label or subgraph title
   * @returns {boolean} True for an empty or whitespace-only string
   */
  function drawsNothing(text) {
    return typeof text === "string" && text.trim() === "";
  }

  /**
   * Is this step one whose label draws nothing? The one emptiness test for a
   * step's name: every read site asks it here, so they cannot disagree.
   * @param {Object} node - A delivered node
   * @returns {boolean} Whether to narrate it as unlabelled
   */
  function isUnlabelledNode(node) {
    return drawsNothing(node.label);
  }

  /**
   * Is this group one whose title draws nothing? The one emptiness test for a
   * subgraph's heading.
   * @param {Object} group - A delivered subgraph
   * @returns {boolean} Whether to narrate it as an unlabelled subgraph
   */
  function isUnlabelledGroup(group) {
    return drawsNothing(group.title);
  }

  /**
   * The unlabelled reading of a step: the generator's own noun, then the
   * author's id in the generator's quotes, never inflected (ledger entry 9).
   * Lower case, for the middle of a sentence; a caller that opens a sentence
   * capitalises it. Escaped, because the id is author text.
   * @param {Object} node - A delivered node
   * @returns {string} e.g. unlabelled step "qa"
   */
  function unlabelledStepPhrase(node) {
    return `${UNLABELLED_STEP_PHRASE} "${Common.escapeHtml(node.id)}"`;
  }

  /**
   * A step's name where the generator quotes it: the quoted escaped label, or
   * the unlabelled phrase, which carries its own quotation marks.
   * @param {Object} node - A delivered node
   * @returns {string} The name, ready for the HTML sink
   */
  function quotedStepName(node) {
    return isUnlabelledNode(node)
      ? unlabelledStepPhrase(node)
      : quoteAuthorLabel(node.label, "double");
  }

  /**
   * Wrap an author label in the generator's own quotation marks.
   *
   * THE ONE ESCAPING SITE for every quoted author label in the branch layer —
   * R4's previews, R10's branch wrapping and R12's open-link sentence all
   * arrive here, so the escaping decision is made once and can be checked
   * once. Escape EXACTLY ONCE, on the raw label: Common.escapeHtml maps `"` to
   * `&quot;` and `&` to `&amp;`, so escaping an already-escaped label emits
   * `&amp;quot;` — a sequence flowchart-quotes/hostile forbids by name. The
   * quotation marks this adds are generator-authored markup and stay literal,
   * which is the OQ4 closure's scope: in gold exemplar 6 exactly two
   * characters change, both inside the author's P1 label.
   *
   * Item 82, L2: a caller that is the label's own list site passes the
   * delivered `segments`, so a link the picture draws is a working link there
   * (Common.renderSegmentsHtml, the one place an anchor is written). Every
   * other caller passes none and reads the text.
   *
   * @param {string} label - The RAW author label, never a pre-escaped one
   * @param {string} style - "double", "single" or "bare"
   * @param {Array} [segments] - The label's delivered link segments
   * @returns {string} The escaped label, wrapped as asked
   */
  function quoteAuthorLabel(label, style, segments) {
    const safe = Common.renderSegmentsHtml(segments, label);
    if (style === "single") return `'${safe}'`;
    if (style === "double") return `"${safe}"`;
    return safe;
  }

  /**
   * R10: a branch label as it is spoken in the "If X," slot.
   *
   * The quoting test reads the RAW label, because after escaping there is no
   * double quote left to find.
   *
   * @param {string} label - The raw branch label
   * @param {Array} [segments] - The edge's delivered link segments
   * @returns {string} The escaped label, quoted per R10
   */
  function renderBranchLabel(label, segments) {
    const style = label.includes('"')
      ? "single"
      : BRANCH_LABEL_PUNCTUATION.test(label)
        ? "double"
        : "bare";
    return quoteAuthorLabel(label, style, segments);
  }

  /**
   * R4 LABEL PREVIEWS: "step five, "New deadline set and recorded"".
   *
   * Every branch and jump that names a step number also names that step's
   * label, so a listener never has to hold a bare number in mind. The
   * punctuation that follows sits OUTSIDE the closing quote, which is what
   * every gold witness shows, and is why this returns the reference without a
   * terminator and lets each caller add its own.
   *
   * NOT applied to a step's own flat connectives — "Proceed to step seven.",
   * "The process returns to step one." — which gold shows unpreviewed at 16
   * sites across five exemplars (counted, not estimated). The preview belongs
   * to the branch list and to R12's association sentence.
   *
   * @param {string} id - The referenced node id
   * @param {Object} t - The traversal model
   * @returns {string} "step N, "LABEL"" with no trailing punctuation
   */
  function stepReference(id, t) {
    const word = Common.narrationNumber(t.numberOf.get(id));
    return `step ${word}, ${quotedStepName(t.nodeById.get(id))}`;
  }

  /**
   * Join narration items WITHOUT the Oxford comma: "a", "a and b",
   * "a, b and c". This is the form every list inside a gold sentence takes —
   * R1's end-point names ("X", "Y" or "Z"), R6's loop addresses ("from step
   * four and from step 10"), R7's split targets ("to steps three, four and
   * five").
   *
   * Deliberately NOT Common.formatList, which inserts the Oxford comma the
   * shared prose layer uses for its own lists (the Groups section, the
   * isolated-step paragraph). The two forms coexist on purpose; matching
   * gold here would silently change those.
   *
   * @param {string[]} items - The rendered items
   * @param {string} conjunction - "and" or "or"
   * @returns {string} The joined list
   */
  function joinPlain(items, conjunction = "and") {
    if (items.length === 0) return "";
    if (items.length === 1) return items[0];
    return `${items.slice(0, -1).join(", ")} ${conjunction} ${items[items.length - 1]}`;
  }

  /**
   * Join whole CLAUSES the way exemplar 5's overview does — with a comma
   * before "and", which is what separates a clause join from the item join
   * above: "At step two the flow splits into three parallel paths that
   * rejoin at step six, and one loop returns the flow from step eight to
   * step six."
   *
   * @param {string[]} clauses - The rendered clauses, uncapitalised
   * @returns {string} The joined clause string, still uncapitalised
   */
  function joinClauses(clauses) {
    if (clauses.length === 0) return "";
    if (clauses.length === 1) return clauses[0];
    return `${clauses.slice(0, -1).join(", ")}, and ${clauses[clauses.length - 1]}`;
  }

  /**
   * Render a set of step numbers as the run-collapsed phrases the overview
   * uses, one string per RUN of consecutive numbers.
   *
   * The convention is pinned by the gold targets, section Ordering
   * specification: one step reads "step N"; two read "steps N and M"; three
   * or more read "steps N to M". The caller joins the phrases — with
   * joinClauses, so separate runs read "steps seven and eight, and step 11" —
   * and decides whether the joined list needs a closing comma, which is why
   * this returns the phrases rather than one string. Gold exemplar 4 puts
   * that comma in ("…and step 11, sit outside the groups"); a single run does
   * not need one.
   *
   * @param {number[]} numbers - Step numbers, any order
   * @returns {string[]} One phrase per run of consecutive numbers
   */
  function stepRunPhrases(numbers) {
    const sorted = [...numbers].sort((a, b) => a - b);
    const runs = [];
    for (const n of sorted) {
      const last = runs[runs.length - 1];
      if (last && n === last[last.length - 1] + 1) last.push(n);
      else runs.push([n]);
    }
    return runs.map((run) => {
      const words = run.map(Common.narrationNumber);
      if (run.length === 1) return `step ${words[0]}`;
      if (run.length === 2) return `steps ${words[0]} and ${words[1]}`;
      return `steps ${words[0]} to ${words[run.length - 1]}`;
    });
  }

  /**
   * "a" or "an" before one of R11's rendered counts — "a seven-step thread",
   * "an eight-step thread", "an 11-step thread".
   *
   * DERIVED: no gold witness. The corpus and the exemplars reach "two",
   * "three" and "seven" only, all of which take "a", so this exists to stop a
   * larger diagram reading wrongly rather than to satisfy anything measured.
   * Deliberately BOUNDED to the counts R11 can put here — the words one to
   * nine, and digits from 10 — because a general number-to-words article rule
   * would be untestable against anything. Anything outside that set takes
   * "a", which is the safe default in English and is what the code did before
   * this helper existed.
   *
   * @param {string} rendered - The count as Common.narrationNumber rendered it
   * @returns {string} "a" or "an"
   */
  function countArticle(rendered) {
    return /^(eight|8|11|18|8\d)$/.test(rendered) ? "an" : "a";
  }

  /**
   * R19 THREAD CLAUSE. One clause naming one open-link thread, for the
   * overview's structure sentence.
   *
   * Gold exemplar 6 is the single witness and reads: "an open link joins step
   * 12 to a final two-step thread, steps 14 and 15, ending at "Continual
   * improvement"".
   *
   * Three things in it scale, and R19 rules all three:
   *
   * - The STEP RUN collapses to a range from three steps up ("steps three to
   *   nine"). That is valid only because R15 numbers a thread contiguously; if
   *   R15 were ever relaxed, this range would start lying and stepRunPhrases
   *   would silently produce several phrases instead of one.
   * - "final" appears only when the thread's steps END the list. A thread
   *   numbered before some other thread is not final, and saying so would tell
   *   the reader the description was about to stop when it was not.
   * - The ENDINGS reuse R1's scaling exactly — one named, two as a pair, three
   *   listed, more than three counted — so a thread's ending reads the way the
   *   main flow's does. Only the one-ending form has a gold witness; the rest
   *   are R1's own frozen shapes, borrowed rather than invented.
   *
   * A thread with no ending at all (every step of it loops) says nothing about
   * endings. DERIVED, and unreachable in the corpus.
   *
   * @param {Object} thread - One entry of the traversal's threads array
   * @param {Object} t - The traversal model
   * @param {number} totalNumbered - How many steps the list carries in all
   * @returns {string} The clause, uncapitalised, for joinClauses
   */
  function threadClause(thread, t, totalNumbered) {
    const numbers = thread.stepIds.map((id) => t.numberOf.get(id));
    const countWord = Common.narrationNumber(numbers.length);
    const isFinal = Math.max(...numbers) === totalNumbered;
    const joinWord = Common.narrationNumber(t.numberOf.get(thread.joinStepId));
    // With "final" present the article answers to that word, not to the count.
    const article = isFinal ? "a" : countArticle(countWord);
    const where = joinClauses(stepRunPhrases(numbers));

    let clause = `an open link joins step ${joinWord} to ${article} ${isFinal ? "final " : ""}${countWord}-step thread, ${where}`;

    const ends = thread.endIds.map((id) => quotedStepName(t.nodeById.get(id)));
    if (ends.length === 1) {
      clause += `, ending at ${ends[0]}`;
    } else if (ends.length === 2) {
      clause += `, ending at either ${ends[0]} or ${ends[1]}`;
    } else if (ends.length === 3) {
      clause += `, ending at one of three outcomes: ${joinPlain(ends, "or")}`;
    } else if (ends.length > 3) {
      clause += `, ending at one of ${Common.narrationNumber(ends.length)} outcomes`;
    }
    return clause;
  }

  /**
   * The gold PLAIN short tier.
   *
   * Shape, read off the six frozen shorts:
   *
   *   A flowchart of {N} steps[ in {G} groups], from {START} to {END}[, with {FEATURES}].
   *
   * The comma before "from" appears only with the groups clause — exemplar 4
   * is the only grouped exemplar and is its only witness. Direction, the
   * "complex"/"moderate" size words and the "decision flowchart" opening are
   * all GONE: no gold short carries any of them.
   *
   * ESCAPING. This builds BOTH tiers in one pass, and the difference between
   * them is exactly two things: the plain tier interpolates author labels RAW
   * and the step total as digits, the HTML tier escapes the labels and wraps
   * the total in the count span. The plain string feeds figcaption.textContent
   * and the SVG aria-label (mermaid-accessibility-core.js ~:1286-1299), so
   * escaping it would put "&amp;" in front of a reader. The detailed tier's
   * escape-everything rule must not leak in here; that is why the two renders
   * share a function and differ by one flag, rather than one being derived
   * from the other by a substitution.
   *
   * WHAT IS DERIVED, all of it noted because none of it has a gold witness:
   * the two- and three-start forms (every exemplar has one start), the
   * zero-end form, the plural group, split and thread forms, the feature
   * ORDER, and the no-steps guard. The feature order follows the rule numbers
   * that own each feature — R2 decision points, R6 loops, R7 splits, R12 and
   * R19 threads — which is the only ordering basis available: the two
   * exemplars showing more than one feature (3 and 6) are consistent with it
   * and do not pin it.
   *
   * ONE KNOWN DIFFERENCE FROM GOLD, reported rather than fitted to: exemplar 5
   * has a decision point, a loop and a three-way parallel split, and its
   * frozen short names only the first and the third. Every other exemplar's
   * short names every feature its diagram carries. The rule below names all
   * three, so exemplar 5's short differs from gold by ", one loop". Recorded
   * as an OPEN QUESTION in the version 4 changelog of
   * docs/mermaid-flowchart-gold-targets-2026-08-16.md. Do NOT "fix" it here by
   * suppressing loops wherever a split exists: that is a rule fitted to one
   * datum, with no rationale behind it.
   *
   * @param {Object} graph - The parse adapter's normalised graph
   * @param {Object} t - The traversal model, shared with the detailed tier
   * @returns {{html: string, text: string}} The two short tiers
   */
  function buildShortTier(graph, t) {
    const totalSteps = graph.nodes.length;

    const render = (asHtml) => {
      // No steps at all: there is no start, no end and nothing to count, and
      // "A flowchart of 0 steps" is not a sentence anyone should hear.
      if (totalSteps === 0) return "A flowchart with no steps.";

      const quoted = (id) => {
        // ITEM 187 round B3, FB6: an empty group in a start or end list (not a node).
        if (!t.nodeById.has(id)) {
          const title = groupTitleOf(t, id);
          return `"${asHtml ? Common.escapeHtml(title) : title}"`;
        }
        const node = t.nodeById.get(id);
        const raw = node.label;
        // A label that draws nothing reads as the unlabelled phrase, whose
        // id is author text and is escaped only for the HTML tier.
        if (isUnlabelledNode(node)) {
          return `${UNLABELLED_STEP_PHRASE} "${asHtml ? Common.escapeHtml(node.id) : node.id}"`;
        }
        return `"${asHtml ? Common.escapeHtml(raw) : raw}"`;
      };
      const total = asHtml
        ? `<span class="diagram-count">${totalSteps}</span>`
        : `${totalSteps}`;

      // One end reads as a name, two as a pair, three or more as a count —
      // exemplars 1 and 5 (one), 3 and 4 (two) and 2 (three) between them pin
      // the end side; the start side mirrors it and is DERIVED.
      const namedSet = (ids, countNoun) => {
        const names = ids.map(quoted);
        if (names.length === 1) return names[0];
        if (names.length === 2) return `${names[0]} or ${names[1]}`;
        return `one of ${Common.narrationNumber(names.length)} ${countNoun}`;
      };

      let sentence = `A flowchart of ${total} step${totalSteps === 1 ? "" : "s"}`;

      // FA7 (FC-10): a lone step has no flow, so no start, no end and no
      // "no distinct end point" to say. Its group clause takes no trailing
      // comma, because nothing follows it.
      const loneStep = totalSteps === 1 && t.isolated.length === 1;

      // ITEM 187 round B3, FB7 (finding 4): the group clause counts only the
      // groups that hold at least one step. With none, there is no clause.
      // The detailed tier still names every group (FB8: no other wording moves).
      const groupCount = graph.subgraphs.filter((sub) =>
        groupHoldsAStep(graph, sub)
      ).length;
      if (groupCount > 0) {
        sentence += ` in ${Common.narrationNumber(groupCount)} group${groupCount === 1 ? "" : "s"}${loneStep ? "" : ","}`;
      }

      // FA5 (FC-6a): where the only start is the only end, "from X to X"
      // reads as a loop that is not drawn, so the short names neither.
      const soleStartIsSoleEnd =
        t.mainStartIds.length === 1 &&
        t.mainEndIds.length === 1 &&
        t.mainStartIds[0] === t.mainEndIds[0];
      if (t.mainStartIds.length > 0 && !soleStartIsSoleEnd && !loneStep) {
        sentence += ` from ${namedSet(t.mainStartIds, "starting points")}`;
      }
      if (t.mainEndIds.length > 0 && !soleStartIsSoleEnd && !loneStep) {
        sentence += ` to ${namedSet(t.mainEndIds, "outcomes")}`;
      }

      const features = [];
      // A flow with nowhere to end is a fact about the diagram rather than a
      // feature of it, but the short has no other slot for it once the "to …"
      // clause has nothing to say. DERIVED; the detailed tier's wording is
      // reused so the two tiers say the same thing.
      if (t.mainEndIds.length === 0 && !loneStep) features.push("no distinct end point");
      if (t.diamondCount > 0) {
        features.push(
          `${Common.narrationNumber(t.diamondCount)} decision point${t.diamondCount === 1 ? "" : "s"}`
        );
      }
      const loopCount = t.cycleEdges.size;
      if (loopCount > 0) {
        features.push(
          `${Common.narrationNumber(loopCount)} loop${loopCount === 1 ? "" : "s"}`
        );
      }
      // R20 REPEAT CLAUSE, immediately after the loops so the ruled order —
      // "two loops and one step that can repeat" — falls out of the push
      // order rather than being sorted for.
      const repeatCount = t.repeatStepCount;
      if (repeatCount > 0) {
        features.push(
          `${Common.narrationNumber(repeatCount)} step${repeatCount === 1 ? "" : "s"} that can repeat`
        );
      }
      if (t.splits.length === 1) {
        // Gold exemplar 5: "a three-way parallel split". The way-count is kept
        // for a single split and dropped for several, which is R1's
        // name-it-or-count-it scaling reaching a feature rather than a label.
        const ways = Common.narrationNumber(t.splits[0].wayCount);
        features.push(
          `${countArticle(ways)} ${ways}-way ${t.splits[0].mixed ? "" : "parallel "}split`
        );
      } else if (t.splits.length > 1) {
        features.push(
          `${Common.narrationNumber(t.splits.length)} parallel splits`
        );
      }
      if (t.threads.length === 1) {
        features.push("a linked follow-on thread");
      } else if (t.threads.length > 1) {
        features.push(
          `${Common.narrationNumber(t.threads.length)} linked follow-on threads`
        );
      }
      // FA10 (CD-100a FF-7): the group clause already ends in a comma when
      // nothing was written after it, so the features clause adds its comma
      // only where the sentence does not already end in one.
      if (features.length > 0) {
        sentence += `${sentence.endsWith(",") ? "" : ","} with ${joinPlain(features)}`;
      }

      return `${sentence}.`;
    };

    return { html: render(true), text: render(false) };
  }

  /**
   * R8 GROUP PRESENTATION — THE SWAPPABLE STRATEGY, and the only place group
   * presentation is decided.
   *
   * The targets document pins VARIANT A, headed segments, with user feedback
   * as the re-open trigger; Matthew's NVDA log of 16 August 2026 records the
   * trade both ways (list-item continuity against heading navigation).
   * VARIANT C — one unbroken list with the groups announced inside the
   * boundary items — is the documented alternative, and swapping to it means
   * replacing this object and nothing else.
   *
   * It is an object with two members rather than a single function for one
   * structural reason: the segmentation has to be known BEFORE any step item
   * renders, because R3's connective fires on a step whose successor sits
   * under a different heading, and that question is asked from inside
   * renderStepItem. So `segment` runs during the traversal and feeds
   * nextInSegment, and `render` runs at assembly. A variant that segments
   * differently then gets both halves right by construction, which a single
   * render function could not.
   *
   * Variant C would return ONE segment carrying every step from `segment` —
   * making nextInSegment the plain component relation again, so no connective
   * fires at a group boundary — and would announce each group inside its
   * boundary items from `render`.
   */
  const GROUP_PRESENTATION = Object.freeze({
    name: "variant A — headed segments",

    /**
     * Cut one component's steps into runs of common group membership.
     *
     * MEMBERSHIP ORDER COMES FROM STEP ORDER, never from the adapter's
     * `nodeIds` field: the grounding report measured `nodeIds` arriving out of
     * source order (exemplar 4's `early` group declares A then B then C, and
     * the field is delivered as ["B","A","C"]). This walks the already-numbered
     * step list, so that array's order cannot reach the output at all.
     *
     * @param {string[]} stepIds - One component's step ids, in step order
     * @param {Function} groupOf - id -> the subgraph object, or null
     * @returns {Array<{group: (Object|null), stepIds: string[]}>} The segments
     */
    segment(stepIds, groupOf) {
      const segments = [];
      for (const id of stepIds) {
        const group = groupOf(id);
        const last = segments[segments.length - 1];
        if (last && last.group === group) last.stepIds.push(id);
        else segments.push({ group, stepIds: [id] });
      }
      return segments;
    },

    /**
     * Render the segments as headed <ol> blocks, exactly as the frozen
     * exemplar 4 fragment shows: a subheading per segment, global numbering
     * kept by each list's `start`, and "Ungrouped steps" over a run belonging
     * to no group. Multiple ungrouped runs are allowed and each takes its own
     * heading — the heading text is a description, not a name.
     *
     * @param {Array} segments - From segment() above
     * @param {Object} t - The traversal model
     * @param {string} tag - "h5" or "h6", per the pinned heading allocation
     * @returns {string[]} Markup parts
     */
    render(segments, t, tag) {
      const parts = [];
      // Item 82, L2: a group's heading repeats for every segment of the group,
      // and a link is drawn once, so only the FIRST heading of a group carries
      // it; every later one reads the text. The set lives on the traversal so
      // it spans every component's render call.
      t.linkedGroupHeadings = t.linkedGroupHeadings || new Set();
      for (const segment of segments) {
        const firstHeading =
          segment.group && !t.linkedGroupHeadings.has(segment.group);
        if (segment.group) t.linkedGroupHeadings.add(segment.group);
        // A group title that draws nothing reads as an unlabelled subgraph
        // naming the author's id (enactment 4, P2); before it, an empty
        // title fell back to the bare id.
        const heading = segment.group
          ? isUnlabelledGroup(segment.group)
            ? `${UNLABELLED_GROUP_PHRASE} "${Common.escapeHtml(segment.group.id)}"`
            : segment.group.title
              ? Common.renderSegmentsHtml(
                  firstHeading ? segment.group.segments : undefined,
                  segment.group.title
                )
              : Common.escapeHtml(segment.group.id)
          : "Ungrouped steps";
        parts.push(
          `<${tag} class="flow-heading group-heading">${heading}</${tag}>`
        );
        parts.push(
          `<ol class="flowchart-steps" start="${t.numberOf.get(segment.stepIds[0])}">`
        );
        for (const id of segment.stepIds) parts.push(renderStepItem(id, t));
        parts.push(`</ol>`);
      }
      return parts;
    },
  });

  /**
   * Traverse the normalised graph: weakly-connected components over ALL
   * edges, then a Kahn topological numbering per component over ordering
   * edges only, tie-broken by source first-mention order. When cycles
   * block the queue the earliest-mention unnumbered node is forced, and
   * any ordering edge whose target is numbered at or before its source is
   * a cycle edge ("go back to").
   *
   * ORDERING SPECIFICATION OF RECORD. This routine is the ordering the
   * gold targets are numbered against, per the OQ1 ruling of 18 August
   * 2026 (Option B). Three points are pinned by
   * docs/mermaid-flowchart-gold-targets-2026-08-16.md and must not be
   * changed without re-deriving the targets:
   *
   * - The CYCLE-BREAK rule is the forcing rule below: nothing is removed
   *   up front, the queue is allowed to block, and the earliest-mention
   *   unnumbered node is then forced. Which arrow R6 narrates as the
   *   return follows from that. On exemplar 3 it breaks the cycle at
   *   J -> G ("returns to step seven"); on exemplar 6 at M -> J
   *   ("returns to step 10"). A depth-first back-edge rule would break
   *   both at a different arrow and rewrite an approved exemplar.
   * - R15 THREAD-LAST: a component is numbered one flow sub-partition at
   *   a time, so a thread joined to the rest only by open links is
   *   numbered after the flow rather than interleaved with it.
   * - R16 ENDINGS-LAST: a tie-break on the last two steps of a component
   *   keeps the list closing on an ending rather than on a return.
   *
   * @param {Object} graph - The parse adapter's normalised graph
   * @returns {Object} The traversal model the renderer consumes
   */
  function buildFlowchartTraversal(graph) {
    const mention = new Map();
    const nodeById = new Map();
    graph.nodes.forEach((node, index) => {
      mention.set(node.id, index);
      nodeById.set(node.id, node);
    });

    // R21: an invisible link orders, whatever its kind. Routing it here is
    // what makes the association clause and the thread BOTH disappear, and it
    // does so by the edge never reaching either site rather than by a guard
    // at the site — it never enters `openFrom`, which R12's sentence reads,
    // and it does enter `flowNeighbours`, which is what R15 uses to tell a
    // thread apart from the flow it hangs off.
    const isOrdering = (edge) =>
      (ORDERING_EDGE_KINDS.includes(edge.kind) || isInvisibleLink(edge)) &&
      edge.from !== edge.to;

    // Per-node edge lists, all in graph.edges (source) order.
    const orderingOut = new Map(graph.nodes.map((n) => [n.id, []]));
    const selfLoops = new Map(graph.nodes.map((n) => [n.id, []]));
    const openFrom = new Map(graph.nodes.map((n) => [n.id, []]));
    const touched = new Set();
    const neighbours = new Map(graph.nodes.map((n) => [n.id, new Set()]));
    // Undirected adjacency over ORDERING edges only. `neighbours` counts
    // open links, which is what makes a thread part of its component;
    // this map deliberately does not, which is what lets R15 tell the
    // thread apart from the flow it hangs off.
    const flowNeighbours = new Map(graph.nodes.map((n) => [n.id, new Set()]));

    // ITEM 187 round A2, FA8 and FA8b. One predicate says whether a link is
    // DRAWN: `!isInvisibleLink(edge)`. An invisible link keeps its place in the
    // NUMBERING (it stays in `orderingOut`, so it still orders steps and still
    // holds a flow together for the numbering) and is read by nothing else:
    // not the starts, the ends, the outcomes, the loops, the splits, the
    // decision points, the way-on lines or the rejoin. Those read `drawnOut`
    // and `hasWayOut` below. FA8b: a step with no DRAWN link at all is
    // unconnected, so it takes no number and an invisible link that reaches it
    // is dropped here. Census of the sites that read links is in
    // docs/mermaid-item-187-roundA2-2026-11-28.md.
    const hasDrawnLink = new Set();
    for (const edge of graph.edges) {
      if (isInvisibleLink(edge)) continue;
      hasDrawnLink.add(edge.from);
      hasDrawnLink.add(edge.to);
    }

    for (const edge of graph.edges) {
      if (
        isInvisibleLink(edge) &&
        (edge.from === edge.to ||
          !hasDrawnLink.has(edge.from) ||
          !hasDrawnLink.has(edge.to))
      ) {
        continue;
      }
      touched.add(edge.from);
      touched.add(edge.to);
      if (edge.from === edge.to) {
        selfLoops.get(edge.from).push(edge);
        continue;
      }
      neighbours.get(edge.from).add(edge.to);
      neighbours.get(edge.to).add(edge.from);
      if (isOrdering(edge)) {
        orderingOut.get(edge.from).push(edge);
        flowNeighbours.get(edge.from).add(edge.to);
        flowNeighbours.get(edge.to).add(edge.from);
      } else if (edge.kind === "arrow_open") {
        openFrom.get(edge.from).push(edge);
      }
    }

    // ITEM 187 round B3, FB6. An EMPTY group is a vertex for the start, end and
    // "not connected" tests, but it is never numbered and never counted as a
    // step. A link into or out of one is a link of the step it touches, so that
    // step is connected (it is not isolated), and the group itself is:
    //   a start when a link leaves it and none enters it,
    //   an end when a link enters it and none leaves it.
    // The numbering reads graph.nodes and the expanded edges only, so none of
    // this touches a number.
    const emptyLinks = graph.emptyGroupLinks || [];
    for (const link of emptyLinks) touched.add(link.step);
    const stepsEnteringEmpty = new Set(
      emptyLinks.filter((link) => link.direction === EMPTY_LINK.IN).map((link) => link.step)
    );
    const stepsLeavingEmpty = new Set(
      emptyLinks.filter((link) => link.direction === EMPTY_LINK.OUT).map((link) => link.step)
    );
    // ITEM 187 round C2, FC6: a link between two empty groups (a bridge) is a
    // way in to the one it reaches and a way out of the one it leaves.
    const bridges = graph.emptyGroupBridges || [];
    const emptyGroupIds = [
      ...new Set([
        ...emptyLinks.map((link) => link.groupId),
        ...bridges.flatMap((bridge) => [bridge.from, bridge.to]),
      ]),
    ];
    const groupHasIn = (groupId) =>
      emptyLinks.some((link) => link.groupId === groupId && link.direction === EMPTY_LINK.IN) ||
      bridges.some((bridge) => bridge.to === groupId);
    const groupHasOut = (groupId) =>
      emptyLinks.some((link) => link.groupId === groupId && link.direction === EMPTY_LINK.OUT) ||
      bridges.some((bridge) => bridge.from === groupId);
    const emptyGroupStarts = emptyGroupIds.filter(
      (groupId) => groupHasOut(groupId) && !groupHasIn(groupId)
    );
    const emptyGroupEnds = emptyGroupIds.filter(
      (groupId) => groupHasIn(groupId) && !groupHasOut(groupId)
    );
    // The empty groups a bridge chain reaches from one (itself included), and
    // the cluster a bridge chain joins either way round.
    const bridgeReach = (groupId, undirected) => {
      const seen = new Set([groupId]);
      const queue = [groupId];
      while (queue.length) {
        const at = queue.shift();
        for (const bridge of bridges) {
          const next =
            bridge.from === at ? bridge.to : undirected && bridge.to === at ? bridge.from : null;
          if (next && !seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
        }
      }
      return seen;
    };

    // ITEM 187 round C, FC1. An empty group is a vertex when the module finds
    // flows too: every step that touches the same empty group is in the same
    // flow, so A --> E --> B is one flow and not two. The join is made in BOTH
    // adjacency maps, so the flow is one component AND one R15 partition (a
    // partition split would make B an "open-link thread"). It orders: a step
    // that enters the group comes before a step the group leads to, kept in
    // `emptyOrderOut` and read by the Kahn loop alone, so no ordering edge,
    // split, ending or loop test sees it. The group is still never numbered.
    const emptyOrderOut = new Map();
    const emptyOrderIn = new Map();
    for (const groupId of emptyGroupIds) {
      const cluster = bridgeReach(groupId, true);
      const touching = [
        ...new Set(
          emptyLinks.filter((link) => cluster.has(link.groupId)).map((link) => link.step)
        ),
      ];
      for (const a of touching) {
        for (const b of touching) {
          if (a === b) continue;
          neighbours.get(a).add(b);
          flowNeighbours.get(a).add(b);
        }
      }
      const entering = emptyLinks
        .filter((link) => link.groupId === groupId && link.direction === EMPTY_LINK.IN)
        .map((link) => link.step);
      // FC6: a step leaving any empty group this one reaches by bridges.
      const reach = bridgeReach(groupId, false);
      const leaving = emptyLinks
        .filter((link) => reach.has(link.groupId) && link.direction === EMPTY_LINK.OUT)
        .map((link) => link.step);
      for (const from of entering) {
        for (const to of leaving) {
          if (from === to) continue;
          const list = emptyOrderOut.get(from) || [];
          if (list.includes(to)) continue;
          list.push(to);
          emptyOrderOut.set(from, list);
          emptyOrderIn.set(to, (emptyOrderIn.get(to) || 0) + 1);
        }
      }
    }

    // Isolated nodes: no incident edges at all. Excluded from the steps
    // list and declared in a paragraph after it.
    const isolated = graph.nodes
      .filter((node) => !touched.has(node.id))
      .map((node) => node.id);
    const isolatedSet = new Set(isolated);

    // FA8: the ordering exits that are DRAWN, per step. Every narration site
    // reads this, never `orderingOut`, which belongs to the numbering.
    const drawnOut = new Map(
      [...orderingOut].map(([id, edges]) => [
        id,
        edges.filter((edge) => !isInvisibleLink(edge)),
      ])
    );

    // In-degree and out-degree over ordering edges, self-loops ignored.
    //
    // THESE TWO MAPS BELONG TO THE NUMBERING and must not gain a two-way
    // edge's reverse direction. Four sites read them for ordering: the
    // component start set, the R15 partition start set, the Kahn seed
    // `localIn`, and R16's endings-last tie-break. Adding the reverse there
    // turns every two-way edge into a two-node cycle, which blocks the queue,
    // fires the cycle-break forcing rule and renumbers the diagram. R23's
    // ending question is answered by `hasWayOut` below instead.
    const inDegree = new Map(graph.nodes.map((n) => [n.id, 0]));
    const outDegree = new Map(graph.nodes.map((n) => [n.id, 0]));
    for (const edges of orderingOut.values()) {
      for (const edge of edges) {
        inDegree.set(edge.to, inDegree.get(edge.to) + 1);
        outDegree.set(edge.from, outDegree.get(edge.from) + 1);
      }
    }

    // R23 TWO-WAY ENDINGS (ruled 20 August 2026, gold targets version 9).
    //
    // A two-way edge is ONE edge with TWO traversable directions, and the
    // ending question is whether a step has a way out. The adapter delivers a
    // single `from`/`to` pair with only `kind` recording that it runs both
    // ways, so the target's out-degree is never incremented and the step was
    // announced as an ending while the diagram showed a way onward — sweep
    // finding F19, propagated to `o--o` and `x--x` when R22 made them
    // ordering edges.
    //
    // Counted as ARRIVALS of a two-way edge rather than pushed into
    // `orderingOut`, for the reason in the block above: `orderingOut` drives
    // the numbering, the R7 split detection, the decision-point exit count
    // and every step's branch list, and a second entry there would change all
    // of them. This map is read by the ending predicate and by nothing else.
    const twoWayIn = new Map(graph.nodes.map((n) => [n.id, 0]));
    for (const edges of orderingOut.values()) {
      for (const edge of edges) {
        if (isDoubleArrow(edge)) {
          twoWayIn.set(edge.to, twoWayIn.get(edge.to) + 1);
        }
      }
    }

    /**
     * Does this step have a way out? THE single ending predicate, and every
     * consumer reads it — the two endpoint sets, both end counts, and the
     * step item's own closing sentence. Before R23 the step item derived its
     * answer independently, from `orderingOut.get(id).length`, which is how
     * the overview and the step list could have disagreed about the same node.
     *
     * @param {string} id - The node id
     * @returns {boolean} True when a reader can leave this step
     */
    // FA8: reads the DRAWN exits, so an invisible link is never a way out.
    // ITEM 187 round B3, FB6: a link INTO an empty group is a way out, so the
    // step that makes it is connected and is not an ending (finding 5).
    const hasWayOut = (id) =>
      drawnOut.get(id).length > 0 ||
      twoWayIn.get(id) > 0 ||
      stepsEnteringEmpty.has(id);

    // Weakly-connected components among non-isolated nodes, over all edges.
    const componentOf = new Map();
    const components = [];
    for (const node of graph.nodes) {
      if (isolatedSet.has(node.id) || componentOf.has(node.id)) continue;
      const members = [];
      const queue = [node.id];
      componentOf.set(node.id, components.length);
      while (queue.length) {
        const id = queue.shift();
        members.push(id);
        for (const next of neighbours.get(id)) {
          if (!componentOf.has(next) && !isolatedSet.has(next)) {
            componentOf.set(next, components.length);
            queue.push(next);
          }
        }
      }
      components.push({ members, stepIds: [] });
    }

    // Order components by their start's first mention (earliest member
    // where no start node exists — the loop case).
    for (const component of components) {
      const starts = component.members.filter((id) => inDegree.get(id) === 0);
      const pool = starts.length ? starts : component.members;
      component.startMention = Math.min(...pool.map((id) => mention.get(id)));
    }
    components.sort((a, b) => a.startMention - b.startMention);

    /**
     * R15 THREAD-LAST. Split one component's members into the runs the
     * ordering edges connect. Two members fall in different sub-partitions
     * only when every route between them uses an open link — an open link
     * imposes no direction, so it holds a component together without ever
     * placing one step before another. Every sub-partition after the first
     * is therefore exactly the "open-link thread" R12 describes, and
     * numbering them one at a time stops a thread interleaving with the
     * flow it hangs off.
     *
     * Sub-partitions are ordered the way components themselves are, by
     * their start's first mention, so the sub-partition the diagram opens
     * with is numbered in full before any other. Internal flow order is
     * untouched: each sub-partition runs the same Kahn numbering as before.
     *
     * A component with no open links yields exactly one sub-partition, so
     * this changes nothing for a diagram that has none.
     *
     * @param {string[]} members - One component's node ids
     * @returns {string[][]} Its sub-partitions, flow first, threads after
     */
    const flowPartitionsOf = (members) => {
      const memberSet = new Set(members);
      const placed = new Set();
      const partitions = [];

      for (const seed of members) {
        if (placed.has(seed)) continue;
        const group = [];
        const queue = [seed];
        placed.add(seed);
        while (queue.length) {
          const id = queue.shift();
          group.push(id);
          for (const next of flowNeighbours.get(id)) {
            if (memberSet.has(next) && !placed.has(next)) {
              placed.add(next);
              queue.push(next);
            }
          }
        }
        // Flow edges never cross a sub-partition boundary, so the global
        // in-degree is already the sub-partition-local one.
        const starts = group.filter((id) => inDegree.get(id) === 0);
        const pool = starts.length ? starts : group;
        partitions.push({
          group,
          startMention: Math.min(...pool.map((id) => mention.get(id))),
        });
      }

      partitions.sort((a, b) => a.startMention - b.startMention);
      return partitions.map((partition) => partition.group);
    };

    // Kahn numbering, continuous across components and, within each
    // component, across its flow sub-partitions (R15).
    const numberOf = new Map();
    const stepsInOrder = [];
    let counter = 0;
    for (const component of components) {
      let componentRemaining = component.members.length;
      const partitions = flowPartitionsOf(component.members);
      // The component's MAIN FLOW is its first sub-partition; every later one
      // is an open-link thread (R15). R1 names the start and end points of
      // the main flow only, and R12 (a later session) speaks the thread.
      component.mainIds = new Set(partitions[0] || []);
      // Kept for R19: every sub-partition after the first IS an open-link
      // thread, which is what R15 established when it lifted them out of the
      // flow. Recomputing them later would be a second implementation of the
      // same rule, free to drift from this one.
      component.partitions = partitions;
      for (const partition of partitions) {
        const remaining = new Set(partition);
        // FC1: a step an empty group leads to waits for the steps that enter it.
        const localIn = new Map(
          partition.map((id) => [id, inDegree.get(id) + (emptyOrderIn.get(id) || 0)])
        );
        while (remaining.size) {
          let candidates = [...remaining].filter((id) => localIn.get(id) === 0);
          if (candidates.length === 0) {
            // A cycle blocks the queue: force the earliest-mention node.
            // This forcing IS the cycle-break rule pinned by the targets
            // document — see the note on this function.
            candidates = [...remaining];
          }
          candidates.sort((a, b) => mention.get(a) - mention.get(b));

          // R16 ENDINGS-LAST. With two steps of the component left and a
          // free choice between them, take the one that still leads
          // somewhere, so the list closes on an ending rather than on
          // "go back to step N" with the reader left mid-loop. At this
          // point an out-edge can only reach an already-numbered step:
          // if one of the two led to the other, the other would not yet
          // be a candidate. So a positive out-degree here means a return,
          // and a zero one means an ending.
          if (componentRemaining === 2 && candidates.length > 1) {
            const leadsOn = candidates.find((id) => outDegree.get(id) > 0);
            if (leadsOn) {
              candidates = [
                leadsOn,
                ...candidates.filter((id) => id !== leadsOn),
              ];
            }
          }

          const id = candidates[0];
          remaining.delete(id);
          componentRemaining -= 1;
          counter += 1;
          numberOf.set(id, counter);
          stepsInOrder.push(id);
          component.stepIds.push(id);
          for (const edge of orderingOut.get(id)) {
            if (remaining.has(edge.to)) {
              localIn.set(edge.to, localIn.get(edge.to) - 1);
            }
          }
          for (const to of emptyOrderOut.get(id) || []) {
            if (remaining.has(to)) localIn.set(to, localIn.get(to) - 1);
          }
        }
      }
    }

    // R8 GROUP MEMBERSHIP. A step belongs to the subgraph whose `nodeIds`
    // holds it. The adapter reports subgraphs FLAT, with a child subgraph's
    // id appearing in its parent's node list and filtered out into
    // `childSubgraphIds`, so `nodeIds` is DIRECT membership only and no node
    // can be claimed by two groups through nesting. The array's ORDER is not
    // read here and must not be: the grounding report measured it arriving out
    // of source order. Only membership is asked of it.
    const groupById = new Map();
    for (const sub of graph.subgraphs) {
      for (const id of sub.nodeIds) {
        if (!groupById.has(id)) groupById.set(id, sub);
      }
    }
    const groupOf = (id) => groupById.get(id) || null;

    // R8's segments, cut by the pinned presentation strategy. Computed HERE,
    // inside the traversal, because R3's next-item relation below depends on
    // them: a step whose implicit successor sits under a different heading
    // takes an explicit connective, and that is decided by where the segment
    // boundaries fall. See GROUP_PRESENTATION's header for why segmentation
    // and rendering are two members of one strategy.
    for (const component of components) {
      component.segments = GROUP_PRESENTATION.segment(component.stepIds, groupOf);
    }

    // R3's "next list item" relation, resolved on SEGMENTS rather than on step
    // numbers. A segment is one rendered <ol>. Before R8 that was one per
    // component; it is now one per run of common group membership within a
    // component, which is exactly R8's clause: a step whose implicit successor
    // sits under a DIFFERENT heading still takes an explicit connective, and
    // comparing step numbers alone would silence precisely that case.
    //
    // This is the ONE place the relation is built, which is what the pre-R8
    // note here promised: the guard was written over component segments while
    // it was inert, so that turning groups into headed segments meant
    // rebuilding one map rather than finding every site that assumed N + 1.
    const nextInSegment = new Map();
    for (const component of components) {
      for (const segment of component.segments) {
        for (let i = 0; i + 1 < segment.stepIds.length; i += 1) {
          nextInSegment.set(segment.stepIds[i], segment.stepIds[i + 1]);
        }
      }
    }

    // Cycle edges: ordering edges pointing at an already-numbered node.
    // FA8 (cures FF-3): only a DRAWN link can be a loop, so an invisible link
    // written backwards is not one.
    const cycleEdges = new Set();
    for (const edges of drawnOut.values()) {
      for (const edge of edges) {
        if (numberOf.get(edge.to) <= numberOf.get(edge.from)) {
          cycleEdges.add(edge);
        }
      }
    }

    // Start points exclude cycle edges (stage 3.1 amendment A): a
    // back-edge does not stop a node being where reading begins, but it
    // does mean the process continues from that node — so end points keep
    // counting cycle edges. Every edge into a component's first-numbered
    // node is a cycle edge by construction, so each component contributes
    // at least one start point.
    const nonCycleInDegree = new Map(graph.nodes.map((n) => [n.id, 0]));
    for (const edges of drawnOut.values()) {
      for (const edge of edges) {
        if (cycleEdges.has(edge)) continue;
        nonCycleInDegree.set(edge.to, nonCycleInDegree.get(edge.to) + 1);
      }
    }

    // ------------------------------------------------------------------
    // SHARED REJOIN COMPUTATION — used by R2, R7 and R14, built once.
    //
    // The rejoin of a branching step is its IMMEDIATE POST-DOMINATOR on the
    // BACK-EDGE-FREE flow graph: the nearest step every path out of it must
    // pass through. Cycle edges are removed first, so a loop back to an
    // earlier step is not mistaken for a path that rejoins; what is left is
    // a DAG, and the step numbering is already one of its topological
    // orders (an edge is a cycle edge exactly when its target is numbered
    // at or before its source), so walking stepsInOrder backwards visits
    // every successor before its predecessor and one pass reaches the
    // fixpoint.
    //
    // postdom(n) = {n} union the intersection of postdom over n's
    // successors. A sink's postdom is {n} alone, so two paths that end at
    // different sinks intersect to nothing and the step has no rejoin —
    // which is the silent case R2 needs (exemplar 5 is its frozen witness).
    // The IMMEDIATE post-dominator is the candidate with the LARGEST
    // postdom set, the sets along a postdominator chain being nested.
    //
    // R2 asks it of the sole decision point, R7 of a parallel split, R14 of
    // the step a split names. One computation, three consumers.
    // ------------------------------------------------------------------
    const forwardSucc = new Map(graph.nodes.map((n) => [n.id, []]));
    for (const [id, edges] of drawnOut) {
      for (const edge of edges) {
        if (!cycleEdges.has(edge)) forwardSucc.get(id).push(edge.to);
      }
    }
    const postDom = new Map();
    for (let i = stepsInOrder.length - 1; i >= 0; i -= 1) {
      const id = stepsInOrder[i];
      const successors = forwardSucc.get(id);
      let set = null;
      for (const next of successors) {
        const nextSet = postDom.get(next) || new Set([next]);
        set =
          set === null
            ? new Set(nextSet)
            : new Set([...set].filter((x) => nextSet.has(x)));
      }
      const own = set === null ? new Set() : set;
      own.add(id);
      postDom.set(id, own);
    }
    const immediatePostDominator = (id) => {
      const candidates = [...(postDom.get(id) || [])].filter((x) => x !== id);
      if (candidates.length === 0) return null;
      return candidates.reduce((best, x) =>
        (postDom.get(x) || new Set()).size > (postDom.get(best) || new Set()).size
          ? x
          : best
      );
    };

    // R7 PARALLEL SPLITS. An unlabelled multi-way exit on a non-diamond: a
    // fork in the flow rather than a choice between branches. Diamonds are
    // excluded because only a diamond is a decision point (R13) and a
    // decision is never narrated as parallel paths. A cycle edge is
    // excluded because a return is not a parallel path, a double arrow
    // because a two-way link is not a fork, and a labelled self-loop
    // because it needs the nested form to say so.
    // DECISION POINTS. Being a diamond is NECESSARY and not sufficient: the
    // decision-point treatment requires a decision to make, so a diamond with
    // fewer than two ordering exits narrates as an ordinary step (ruled 20
    // August 2026, closing probe-sweep finding F23). Before that ruling a
    // one-exit diamond was announced as a decision point over a one-item path
    // list carrying no condition, and a ZERO-exit diamond was announced as one
    // with no list at all AND no ending sentence, even where the overview
    // named it as where the process ends.
    //
    // This Set is the single definition, and it exists so the three consumers
    // cannot drift: `diamondCount` in the return object, the step prefix in
    // renderStepItem, and R2's sole-decision lookup. Self-loops and open links
    // are not exits here — `orderingOut` is the flow, which is what a decision
    // decides between. An isolated diamond has no ordering exits and so is not
    // a decision point either, which is why this reads every node rather than
    // only the numbered ones.
    //
    // ITEM 210 round D, RD2: a direct way into an EMPTY group is a branch too.
    // The resolver keeps such a link in `emptyGroupLinks`, never in `drawnOut`,
    // so a diamond whose branches reach empty groups counted zero ways.
    const emptyWayCount = new Map();
    for (const link of graph.emptyGroupLinks || []) {
      if (link.direction === EMPTY_LINK.IN && !link.viaGroup) {
        emptyWayCount.set(link.step, (emptyWayCount.get(link.step) || 0) + 1);
      }
    }
    const decisionIds = new Set(
      graph.nodes
        .filter(
          (node) =>
            node.shape === "diamond" &&
            drawnOut.get(node.id).length + (emptyWayCount.get(node.id) || 0) >= 2
        )
        .map((node) => node.id)
    );

    // ITEM 187 round B3, FB5. Each way on to a group keeps its label and its
    // segments, so a labelled one can read as a condition, exactly as a way on
    // to a step does. Entries are one per group and label. (Moved above the
    // split loop at round C2, FC7, which reads these ways.)
    const groupIntoLines = new Map();
    const addGroupInto = (stepId, groupId, edge) => {
      const list = groupIntoLines.get(stepId) || [];
      const label = edge.label || null;
      if (!list.some((entry) => entry.groupId === groupId && entry.label === label)) {
        list.push({ groupId, label, segments: edge.segments });
      }
      groupIntoLines.set(stepId, list);
    };
    for (const edge of graph.edges) {
      if (isInvisibleLink(edge)) continue;
      if (linkEndsAtGroup(edge) && edge.groupEnd.to && !edge.groupEnd.from) {
        addGroupInto(edge.from, edge.groupEnd.to, edge);
      }
    }
    // FB6: a link into an empty group is a way on to that group (its entry in
    // the step's list), as it is for a group with members. FC6: a link that
    // leaves a GROUP into an empty group is that group's exit, told on its
    // last step, so it is not the step's own way on.
    for (const link of graph.emptyGroupLinks || []) {
      if (link.direction === EMPTY_LINK.IN && !link.viaGroup) {
        addGroupInto(link.step, link.groupId, link.edge);
      }
    }

    const splits = [];
    const splitById = new Map();
    for (const id of stepsInOrder) {
      // ITEM 187 round B, FB1: a link that ends at a group never counts towards
      // a parallel split. The group's expanded steps still order and end the flow.
      const out = drawnOut.get(id).filter((edge) => !linkEndsAtGroup(edge));
      // Deliberately the RAW shape test, not `decisionIds`: this guard is
      // about a diamond never being narrated as a parallel fork, whatever its
      // exit count, and the two populations cannot overlap anyway because a
      // split needs two exits and a non-decision diamond has fewer.
      if (nodeById.get(id).shape === "diamond") continue;
      // ITEM 210 round D, RD1: a step with ONE way to a step and a way to a
      // group, one labelled and one not, is a mixed split too, so the early
      // exit now waits for the mixed test below.
      const groupWays = groupIntoLines.get(id) || [];
      const labelledWays =
        out.filter((edge) => edge.label).length +
        groupWays.filter((entry) => entry.label).length;
      const totalWays = out.length + groupWays.length;
      const mixedByGroups =
        out.length < 2 && totalWays >= 2 && labelledWays > 0 && labelledWays < totalWays;
      if (out.length < 2 && !mixedByGroups) continue;
      const plain = out.every(
        (edge) =>
          !cycleEdges.has(edge) &&
          // R22: any two-way link, not only `<-->`, disqualifies a fork.
          !isDoubleArrow(edge)
      );
      if (!plain) continue;
      // ITEM 187 round C2, FC7: a step with more than one way on, at least one
      // labelled and at least one not, is a split too (its conditions kept, so
      // it is "mixed"). A step whose ways are ALL labelled reads as it did.
      if (labelledWays === totalWays) continue;
      if (selfLoops.get(id).some((edge) => edge.label)) continue;
      const targets = out
        .map((edge) => edge.to)
        .sort((a, b) => numberOf.get(a) - numberOf.get(b));
      let rejoin = immediatePostDominator(id);
      // A rejoin that IS one of the split's own targets is not a place the
      // paths meet — it is one path running through another — so R7's
      // rejoin clause and R14's acknowledgement both stay silent there.
      if (rejoin && targets.includes(rejoin)) rejoin = null;
      // FC7: a labelled way is not a parallel path, so no rejoin is spoken for
      // it (it was silent here before, as the step read as a branch list).
      const labelledOut = out.some((edge) => edge.label);
      if (labelledOut || mixedByGroups) rejoin = null;
      const outEdges = [...out].sort((a, b) => numberOf.get(a.to) - numberOf.get(b.to));
      const split = { id, targets, rejoin, outEdges, mixed: labelledWays > 0 };
      splits.push(split);
      splitById.set(id, split);
    }

    // R14 REJOIN ACKNOWLEDGEMENT. Keyed by the step a split rejoins at, so
    // the renderer can ask one question of the step it is rendering. Fires
    // only at an R7 rejoin, whatever the node type; where two splits share
    // a rejoin the earlier split is the one acknowledged.
    const rejoinAcknowledgement = new Map();
    for (const split of splits) {
      if (split.rejoin && !rejoinAcknowledgement.has(split.rejoin)) {
        rejoinAcknowledgement.set(split.rejoin, split);
      }
    }

    // R19 THREAD CLAUSE. A THREAD is a flow sub-partition after the first: a
    // run of steps reachable from the rest of its component only across an
    // open link, which R15 has already numbered after the flow and therefore
    // CONTIGUOUSLY — that contiguity is what lets R19 speak a range.
    //
    // One clause per THREAD, not per link. A thread joined by three open links
    // is still one place the reader can go, and three clauses saying so would
    // be three ways of describing one detour. The clause attaches at the step
    // where the thread's FIRST open link joins, ordered by the joining step's
    // own number, so it is spoken against the earliest point the reader could
    // have left the flow.
    //
    // The joining step is the endpoint OUTSIDE the thread, whichever end of
    // the link the author wrote it from: an open link imposes no direction, so
    // edge.from carries no meaning here beyond where it was typed.
    const threads = [];
    for (const component of components) {
      const partitions = component.partitions || [];
      for (let i = 1; i < partitions.length; i += 1) {
        const memberSet = new Set(partitions[i]);
        // Step order, taken from the component's numbered list rather than
        // from the partition array, which is in BFS order.
        const threadStepIds = component.stepIds.filter((id) => memberSet.has(id));
        const inside = (id) => memberSet.has(id);
        const joinEdges = [];
        for (const edges of openFrom.values()) {
          for (const edge of edges) {
            if (inside(edge.from) !== inside(edge.to)) joinEdges.push(edge);
          }
        }
        if (joinEdges.length === 0) {
          // Unreachable by construction — a sub-partition is in this component
          // at all only because some non-ordering edge holds it there, and the
          // only non-ordering kind the adapter emits is arrow_open. Guarded
          // rather than asserted, because a silent wrong clause is worse than
          // a missing one, and logged so the impossible case is not silent.
          logWarn(
            "R19",
            `Thread of ${threadStepIds.length} step(s) has no open link; no clause spoken`
          );
          continue;
        }
        const outsideOf = (edge) => (inside(edge.from) ? edge.to : edge.from);
        const insideOf = (edge) => (inside(edge.from) ? edge.from : edge.to);
        joinEdges.sort((a, b) => {
          const byJoin = numberOf.get(outsideOf(a)) - numberOf.get(outsideOf(b));
          return byJoin !== 0
            ? byJoin
            : numberOf.get(insideOf(a)) - numberOf.get(insideOf(b));
        });
        threads.push({
          stepIds: threadStepIds,
          joinStepId: outsideOf(joinEdges[0]),
          // R1's endpoint test, asked of the thread instead of the main flow.
          endIds: threadStepIds.filter((id) => !hasWayOut(id)),
        });
      }
    }

    const nonIsolated = graph.nodes.filter((n) => !isolatedSet.has(n.id));

    // R1's start and end sets, restricted to the MAIN FLOW of each
    // component. A node in an open-link thread is left out: exemplar 6 has
    // two start points and two end points by the counts below, and its gold
    // overview names one of each — the thread's own start and ending belong
    // to R12's thread clause, not to R1's endpoint sentence. The counts
    // themselves are NOT restricted, because R5 chooses its ending sentence
    // from endCount and gold gives exemplar 6's thread ending "This path
    // ends here", i.e. the diagram-wide count of two.
    const inMainFlow = (id) =>
      components.some((component) => component.mainIds.has(id));
    // ITEM 187 round B3, FB6: a step a link leaves an empty group INTO is not a
    // start (finding 2), and an empty group with a link out and none in is one
    // (named after the steps, in the group's own quotes). The mirror holds for
    // ends. A group id in these lists is named by groupSubById, not nodeById.
    const mainStartIds = [
      ...stepsInOrder.filter(
        (id) =>
          nonCycleInDegree.get(id) === 0 &&
          inMainFlow(id) &&
          !stepsLeavingEmpty.has(id)
      ),
      ...emptyGroupStarts,
    ];
    const mainEndIds = [
      ...stepsInOrder.filter((id) => !hasWayOut(id) && inMainFlow(id)),
      ...emptyGroupEnds,
    ];
    const threadEndCount = nonIsolated.filter(
      (n) => !hasWayOut(n.id) && !inMainFlow(n.id)
    ).length;

    // ITEM 187 round B, FB2. Three things the step item and the overview read:
    // the group's display phrase, the groups a step's way on LEAVES for (into),
    // and the sentence telling the way out of a group (exit). A link into an
    // empty group is in graph.emptyGroupLinks, because it expands to no step.
    const groupSubById = new Map(graph.subgraphs.map((sub) => [sub.id, sub]));
    const groupPhrase = (groupId) => {
      const sub = groupSubById.get(groupId);
      const name = !sub
        ? `"${Common.escapeHtml(groupId)}"`
        : isUnlabelledGroup(sub)
          ? `"${Common.escapeHtml(sub.id)}"`
          : quoteAuthorLabel(sub.title || sub.id, "double");
      return `the group ${name}`;
    };
    const membersOfGroup = (sub, seen = new Set()) => {
      if (seen.has(sub.id)) return [];
      seen.add(sub.id);
      let ids = sub.nodeIds.filter((id) => numberOf.has(id));
      for (const childId of sub.childSubgraphIds || []) {
        const child = groupSubById.get(childId);
        if (child) ids = ids.concat(membersOfGroup(child, seen));
      }
      return ids;
    };

    // ITEM 187 round C, FC4. A split counts EVERY drawn way on from the step,
    // the ways into groups as well as the ways to steps. `mixed` is true when
    // one of those ways carries a condition: that way is not a parallel path,
    // so it cannot be spoken in the flat split sentence. (Round C2, FC7: the
    // test now reads the ways to steps as well; see the split loop above.)
    for (const split of splits) {
      split.groupWays = groupIntoLines.get(split.id) || [];
      split.wayCount = split.targets.length + split.groupWays.length;
    }

    // The exit targets of each group: a step, or another group. Told once, on
    // the last listed step of the group, so the group's own members do not
    // repeat it.
    const exitTargetsOf = new Map();
    for (const edge of graph.edges) {
      if (isInvisibleLink(edge)) continue;
      if (!linkEndsAtGroup(edge) || !edge.groupEnd.from) continue;
      const targets = exitTargetsOf.get(edge.groupEnd.from) || [];
      // ITEM 187 round C, FC3: a target is told once PER LABEL, so two ways to
      // the same step that carry different conditions are both kept.
      const label = edge.label || null;
      const same = targets.some(
        (target) =>
          (edge.groupEnd.to
            ? target.group === edge.groupEnd.to
            : target.step === edge.to) && target.label === label
      );
      if (!same) {
        const way = { label, segments: edge.segments, back: cycleEdges.has(edge) };
        targets.push(
          edge.groupEnd.to
            ? { group: edge.groupEnd.to, ...way }
            : { step: edge.to, ...way }
        );
      }
      exitTargetsOf.set(edge.groupEnd.from, targets);
    }
    // ITEM 187 round C2, FC6/FC6a: a group's exit INTO an empty group is told
    // as an exit to a group, by the same builder, and keeps its label.
    for (const link of emptyLinks) {
      if (link.direction !== EMPTY_LINK.IN || !link.viaGroup) continue;
      const targets = exitTargetsOf.get(link.viaGroup) || [];
      const label = link.edge.label || null;
      if (!targets.some((target) => target.group === link.groupId && target.label === label)) {
        targets.push({
          group: link.groupId,
          label,
          segments: link.edge.segments,
          back: false,
        });
      }
      exitTargetsOf.set(link.viaGroup, targets);
    }

    // ITEM 187 round C, FC2 and FC3. THE one way-on builder for the way out of
    // a group: the decision's own wording, "If approved, go to step three,
    // "Publish".", so a condition is kept. (There was no single function for the
    // step item's lines; those are written in renderStepItem and are not moved.)
    // `entries` are { step | group, label, segments, back }, steps first by
    // number, then groups.
    const wayOnEntries = (entries) => {
      const refs = { numberOf, nodeById };
      const byStepNumber = (a, b) =>
        (a.step ? numberOf.get(a.step) : Infinity) -
        (b.step ? numberOf.get(b.step) : Infinity);
      return [...entries].sort(byStepNumber).map((entry) => {
        const where = entry.group
          ? groupPhrase(entry.group)
          : stepReference(entry.step, refs);
        const go = entry.back ? "go back to" : "go to";
        return entry.label
          ? `If ${renderBranchLabel(entry.label, entry.segments)}, ${go} ${where}.`
          : `${Common.capitalize(go)} ${where}.`;
      });
    };
    // ITEM 210 round D, RD1: an exit whose ways mix labelled and unlabelled
    // takes the split lead. The ways follow as sentences (this line is one
    // appended string, so a nested list has nowhere to hang).
    const groupWayOnSentence = (groupId, entries) => {
      const mixed =
        entries.some((entry) => entry.label) && entries.some((entry) => !entry.label);
      const lead = mixed
        ? `From ${groupPhrase(groupId)}, the flow splits ${Common.narrationNumber(entries.length)} ways. `
        : `From ${groupPhrase(groupId)}: `;
      return `${lead}${wayOnEntries(entries).join(" ")}`;
    };

    // FC2: an EMPTY group with a link out says where it leads, on its own line
    // after "holds no steps". One unconditional way keeps round B's "proceed
    // to" form; any other shape reads as the list above.
    const emptyExitLines = new Map();
    for (const groupId of emptyGroupIds) {
      // FC6: the way out may lead into a group that holds steps (told once per
      // group and label, not once per entry step) or into another empty group.
      const entries = [];
      const addGroupEntry = (group, edge) => {
        const label = edge.label || null;
        if (entries.some((entry) => entry.group === group && entry.label === label)) return;
        entries.push({ group, label, segments: edge.segments, back: false });
      };
      for (const link of emptyLinks) {
        if (link.groupId !== groupId || link.direction !== EMPTY_LINK.OUT) continue;
        if (link.viaGroup) {
          addGroupEntry(link.viaGroup, link.edge);
          continue;
        }
        entries.push({
          step: link.step,
          label: link.edge.label || null,
          segments: link.edge.segments,
          back: false,
        });
      }
      for (const bridge of bridges) {
        if (bridge.from === groupId) addGroupEntry(bridge.to, bridge.edge);
      }
      if (entries.length === 0) continue;
      const only = entries[0];
      emptyExitLines.set(
        groupId,
        entries.length === 1 && !only.label
          ? `From ${groupPhrase(groupId)}, proceed to ${
              only.group
                ? groupPhrase(only.group)
                : stepReference(only.step, { numberOf, nodeById })
            }.`
          : groupWayOnSentence(groupId, entries)
      );
    }
    const groupExitLines = new Map();
    for (const [groupId, targets] of exitTargetsOf) {
      const sub = groupSubById.get(groupId);
      if (!sub) continue;
      const members = membersOfGroup(sub);
      if (members.length === 0) continue;
      const last = members.reduce((a, b) =>
        numberOf.get(a) >= numberOf.get(b) ? a : b
      );
      // FC3: any labelled exit takes the way-on form, so the label is kept.
      // Every exit unlabelled keeps round B's sentence, byte for byte.
      if (targets.some((target) => target.label)) {
        groupExitLines.set(last, [
          ...(groupExitLines.get(last) || []),
          groupWayOnSentence(groupId, targets),
        ]);
        continue;
      }
      // ITEM 210 round D, RD4 (FC4d): an unlabelled exit names the step, as an
      // empty group's does. One way reads "proceed to step four, "Name"."; two
      // or more read as the way-on list.
      const only = targets[0];
      groupExitLines.set(last, [
        ...(groupExitLines.get(last) || []),
        targets.length === 1
          ? `From ${groupPhrase(groupId)}, proceed to ${
              only.group
                ? groupPhrase(only.group)
                : stepReference(only.step, { numberOf, nodeById })
            }.`
          : groupWayOnSentence(groupId, targets),
      ]);
    }

    return {
      nodeById,
      orderingOut,
      drawnOut,
      groupIntoLines,
      groupSubById,
      groupExitLines,
      emptyExitLines,
      groupPhrase,
      selfLoops,
      openFrom,
      isolated,
      components,
      numberOf,
      stepsInOrder,
      nextInSegment,
      groupOf,
      threads,
      cycleEdges,
      splits,
      splitById,
      rejoinAcknowledgement,
      // The raw immediate post-dominator, for R2. R7 additionally discards
      // a rejoin that is one of the split's own targets, because R14 would
      // then claim a path leading from the very step it is spoken at; R2
      // has no such self-reference and takes the value unfiltered.
      rejoinOf: immediatePostDominator,
      mainStartIds,
      mainEndIds,
      threadEndCount,
      // No startCount: R1 replaced its only consumer, and the surviving
      // count would be the UNRESTRICTED one — a later reader reaching for
      // it would silently get the threads back. mainStartIds is the
      // main-flow set R1 names, and it is the only start-side figure.
      // endCount survives because R5 chooses its ending sentence from the
      // diagram-wide count, threads included, which gold requires.
      // FB6: an empty group that is an end counts as one (its link in is the
      // only way it is reached), so R5's sole-or-many choice agrees with the
      // names listed in the end sentence.
      endCount:
        nonIsolated.filter((n) => !hasWayOut(n.id)).length + emptyGroupEnds.length,
      // R23: the step item's closing sentence reads THIS, not its own
      // out-edge count, so the overview and the step list cannot disagree.
      hasWayOut,
      decisionIds,
      // R20 REPEAT CLAUSE (ruled 20 August 2026, gold targets version 7). The
      // number of DISTINCT STEPS that can repeat, not the number of self-loop
      // edges: a step carrying two self-loops is one step that can repeat.
      //
      // Computed here, once, so the short tier and the detailed overview
      // cannot drift — the same reason decisionIds exists. It is deliberately
      // NOT folded into cycleEdges: R6's loop count excludes self-loops,
      // because a self-loop returns to the SAME step and would falsify
      // "N loops return the flow to earlier steps" of the very edge it added.
      // A self-looping node is always a step, never isolated, because the
      // classification loop marks both endpoints touched before it tests
      // from === to.
      repeatStepCount: [...selfLoops.values()].filter(
        (edges) => edges.length > 0
      ).length,
      // Counts DECISION POINTS, not diamonds — see decisionIds above. The
      // overview and the short tier both read this, so a diamond the step
      // list declines to announce cannot be counted in either.
      diamondCount: decisionIds.size,
    };
  }

  /**
   * Render one step's list item from the traversal model.
   * @param {string} id - The node id
   * @param {Object} t - The traversal model
   * @returns {string} An <li> fragment
   */
  function renderStepItem(id, t) {
    const node = t.nodeById.get(id);
    const label = node.label;

    // Diagram-source text is escaped once, here, where it enters an HTML
    // string. Everything downstream of this point is generator-authored
    // markup and must never be escaped. labelFullStop still reads the RAW
    // label: it is a text-level test for trailing sentence punctuation.
    // (safeLabel is settled below, after the shape lead, because a step whose
    // label draws nothing reads as the unlabelled phrase and that phrase is
    // capitalised only when nothing precedes it in the item.)

    // FA2 and FA8 (CD-100a FF-2): an invisible link draws nothing, so it is
    // never a way on. The traversal keeps it in `orderingOut` for numbering
    // only; this item reads the drawn exits. A step whose only exit is
    // invisible therefore reads as an ending (FA2's earlier exception, which
    // kept it, is withdrawn).
    // ITEM 187 round B, FB2: the way-on sentences read the step's own links.
    // A link that ends at a group is NOT one of them: a link into a group is
    // told on this step as `into`, and a link out of one is told on the
    // group's last step (t.groupExitLines), so neither is in `out`.
    const out = t.drawnOut.get(id).filter((edge) => !linkEndsAtGroup(edge));
    const into = t.groupIntoLines.get(id) || [];
    const loops = t.selfLoops.get(id);
    const opens = t.openFrom.get(id);
    // A DECISION POINT, not merely a diamond: a diamond with fewer than two
    // ordering exits has no decision to offer and narrates as an ordinary
    // step (ruled 20 August 2026). Defined once, in the traversal.
    const isDecisionPoint = t.decisionIds.has(id);
    const split = t.splitById.get(id) || null;

    // R17 LABEL PUNCTUATION (ruled 18 August 2026). A decision-point label
    // takes no appended full stop — "Decision point: Criteria met?" and
    // "Decision point: Risk level" end as the author wrote them. Every
    // other label, including a non-diamond that heads a branch list under
    // R9, takes one when it lacks terminal punctuation of its own.
    const labelStop = isDecisionPoint ? "" : Common.labelFullStop(label);

    // R25 SHAPE VOCABULARY. Empty for every shape but the four canonicals
    // R25 narrates, and carries its own trailing space, so each emission
    // site below interpolates it unconditionally. It cannot collide with
    // R13's prefix: a decision point is `shape === "diamond"` by definition
    // and a node has exactly one shape, so the two populations are disjoint
    // by construction rather than by a guard. R17 is unaffected — these are
    // ordinary steps and keep their appended full stop.
    const shapeLead = shapePrefix(node.shape);

    // The step's own name. Ordinary labels are escaped once, here. A label
    // that draws nothing reads as the unlabelled phrase (enactment 4, P2);
    // it opens its sentence only when there is no decision prefix and no
    // shape lead before it, and is capitalised exactly then.
    const opensSentence = !isDecisionPoint && shapeLead === "";
    const safeLabel = isUnlabelledNode(node)
      ? opensSentence
        ? Common.capitalize(unlabelledStepPhrase(node))
        : unlabelledStepPhrase(node)
      : Common.renderSegmentsHtml(node.segments, label);

    // A labelled self-loop is narrated as a nested item, so it forces the
    // nested form too. An R7 parallel split never takes it: its exits are
    // one sentence at the splitting step, not a branch list.
    // ITEM 187 round B3, FB5: a labelled way on to a group is a branch, so it
    // forces the nested form like a labelled way on to a step does.
    const nestedForm =
      !split &&
      (isDecisionPoint ||
        out.length + into.length >= 2 ||
        out.some((edge) => edge.label) ||
        into.some((entry) => entry.label) ||
        loops.some((edge) => edge.label));

    // The reference phrase for one ordering edge, lowercase. Called only from
    // the nested branch list below, which is R4's site: every reference here
    // carries its target's label preview.
    const referencePhrase = (edge) => {
      const reference = stepReference(edge.to, t);
      if (isDoubleArrow(edge)) {
        // DERIVED, and unreachable in the corpus today: a two-way link only
        // reaches this branch when its source also has a second exit or a
        // labelled one. Previewed for consistency with its neighbours in the
        // same list rather than on a gold witness, which there is none of.
        return `connects both ways with ${reference}`;
      }
      // The nested return keeps "go back to step N" and gains the preview by
      // the same shape as its siblings. DERIVED: gold's three returns are all
      // the flat form, which R6 speaks and which takes no preview, so this
      // form has no gold witness.
      return t.cycleEdges.has(edge)
        ? `go back to ${reference}`
        : `go to ${reference}`;
    };

    let main;
    const nestedItems = [];

    if (nestedForm) {
      main = isDecisionPoint
        ? `${NARRATION.DECISION_PREFIX} <span class="diagram-decision">${safeLabel}</span>${labelStop}`
        : `${shapeLead}<span class="diagram-action">${safeLabel}</span>${labelStop}`;
      for (const edge of out) {
        nestedItems.push(
          edge.label
            ? `<li>If ${renderBranchLabel(edge.label, edge.segments)}, ${referencePhrase(edge)}.</li>`
            : `<li>${Common.capitalize(referencePhrase(edge))}.</li>`
        );
      }
      // FB2: each group this step leaves for, in the list's own "go to" form.
      // FB5: a labelled one reads as the step's branch does, "If yes, go to …".
      for (const entry of into) {
        nestedItems.push(
          entry.label
            ? `<li>If ${renderBranchLabel(entry.label, entry.segments)}, go to ${t.groupPhrase(entry.groupId)}.</li>`
            : `<li>${Common.capitalize(`go to ${t.groupPhrase(entry.groupId)}`)}.</li>`
        );
      }
      for (const edge of loops) {
        if (edge.label) {
          nestedItems.push(
            `<li>If ${renderBranchLabel(edge.label, edge.segments)}, this step repeats.</li>`
          );
        }
      }
    } else if (split) {
      // R7 PARALLEL SPLITS, narrated at the splitting step, with the rejoin
      // named when one exists. The step numbers are R11's word-or-digit
      // forms and the list takes no Oxford comma, per gold exemplar 5.
      // ITEM 187 round C, FC4: the split counts every way on, groups included.
      const wayWord = Common.narrationNumber(split.wayCount);
      const targetWords = split.targets.map((target) =>
        Common.narrationNumber(t.numberOf.get(target))
      );
      if (split.mixed) {
        // DRAFT, awaiting the seat's ruling: a way into a group that carries a
        // condition is not parallel, so the split is counted and the ways are
        // listed in the nested form, each as a decision's are.
        main = `${shapeLead}<span class="diagram-action">${safeLabel}</span>${labelStop} The flow splits ${wayWord} ways.`;
        // FC7: a labelled way to a step keeps its condition, as a decision's does.
        for (const edge of split.outEdges) {
          nestedItems.push(
            edge.label
              ? `<li>If ${renderBranchLabel(edge.label, edge.segments)}, go to ${stepReference(edge.to, t)}.</li>`
              : `<li>Go to ${stepReference(edge.to, t)}.</li>`
          );
        }
        for (const entry of split.groupWays) {
          nestedItems.push(
            entry.label
              ? `<li>If ${renderBranchLabel(entry.label, entry.segments)}, go to ${t.groupPhrase(entry.groupId)}.</li>`
              : `<li>Go to ${t.groupPhrase(entry.groupId)}.</li>`
          );
        }
      } else {
        let sentence = `The flow splits ${wayWord} ways, to steps ${joinPlain(targetWords)}`;
        for (const entry of split.groupWays) {
          sentence += ` and to ${t.groupPhrase(entry.groupId)}`;
        }
        if (split.rejoin) {
          const allPaths =
            split.wayCount === 2 ? "both paths" : `all ${wayWord} paths`;
          sentence += `; ${allPaths} rejoin at step ${Common.narrationNumber(t.numberOf.get(split.rejoin))}`;
        }
        main = `${shapeLead}<span class="diagram-action">${safeLabel}</span>${labelStop} ${sentence}.`;
      }
    } else if (into.length === 1 && out.length === 0) {
      // FB2: the only way on leaves for a group. It is not an ending, and
      // the group is named, so the reader knows where the flow goes. (A
      // labelled one is nested above, so this is always unconditional.)
      main = `${shapeLead}<span class="diagram-action">${safeLabel}</span>${labelStop} Proceed to ${t.groupPhrase(into[0].groupId)}.`;
    } else if (out.length === 1) {
      const edge = out[0];
      const word = Common.narrationNumber(t.numberOf.get(edge.to));
      let sentence;
      if (isDoubleArrow(edge)) {
        // Not a sequencing connective: it states that the two steps are
        // joined in both directions, which R3 has nothing to say about and
        // which no reader could recover from the numbering. Always spoken.
        sentence = `Connects both ways with step ${word}.`;
      } else if (t.cycleEdges.has(edge)) {
        // R6 LOOPS: the looping step itself says so. The nested branch form
        // keeps "go back to step N" — that is a branch reference, which R4
        // governs, not the looping step's own sentence.
        sentence = `The process returns to step ${word}.`;
      } else if (t.nextInSegment.get(id) === edge.to) {
        // R3 IMPLICIT SEQUENCING. The successor is the next list item, so
        // the overview's convention sentence already carries this and the
        // step says nothing. A cycle edge never reaches here: it points at
        // a step numbered at or before this one, so it can never be the
        // next item.
        sentence = "";
      } else {
        sentence = `Proceed to step ${word}.`;
      }
      main = `${shapeLead}<span class="diagram-action">${safeLabel}</span>${labelStop}${sentence ? ` ${sentence}` : ""}`;
    } else if (t.hasWayOut(id)) {
      // R23 TWO-WAY ENDINGS. No ordering edge LEAVES this step, so the chain
      // above found nothing to say — but a two-way edge ARRIVES at it, and
      // that is a way out. It is therefore not an ending, and it takes no
      // sentence of its own: the relation is already narrated at the other
      // end of the two-way edge, by R22's "Connects both ways with step N."
      // No new wording is minted here, which is what ruling 7 asked for.
      main = `${shapeLead}<span class="diagram-action">${safeLabel}</span>${labelStop}`;
    } else {
      // R5 ENDINGS. A sole end point closes the process; where several
      // paths end, each says so for itself. The count is the diagram-wide
      // one the overview reports, so the two always agree — and since R23
      // both read `hasWayOut`, they cannot drift apart.
      const ending =
        t.endCount === 1 ? NARRATION.SOLE_ENDING : NARRATION.PATH_ENDING;
      // FA4 (FC-5): a step whose only way on is a loop to itself does not end
      // the process. Every self-loop that reaches this branch is unlabelled (a
      // labelled one forces the nested form above), so the appendix below
      // says "This step can repeat itself." and the item still says it repeats.
      main =
        loops.length > 0
          ? `${shapeLead}<span class="diagram-action">${safeLabel}</span>${labelStop}`
          : `${shapeLead}<span class="diagram-node">${safeLabel}</span>${labelStop} ${ending}`;
    }

    // ITEM 187 round B, FB2: the way out of a group, told once after the
    // group's last listed step, after the step's own sentence.
    const exitLines = t.groupExitLines.get(id);
    if (exitLines) main = `${main} ${exitLines.join(" ")}`;

    // R14 REJOIN ACKNOWLEDGEMENT. A generator-owned sentence naming the
    // paths this step gathers, before the step's own text — so it reads
    // ahead of the "Decision point:" prefix where the rejoin is a diamond.
    // Fires only at an R7 rejoin, whatever the node type.
    const gathered = t.rejoinAcknowledgement.get(id);
    if (gathered) {
      const gatheredWords = gathered.targets.map((target) =>
        Common.narrationNumber(t.numberOf.get(target))
      );
      main = `The ${Common.narrationNumber(gathered.targets.length)} parallel paths from steps ${joinPlain(gatheredWords)} meet here. ${main}`;
    }

    // Appended sentences: unlabelled self-loops, then open links (narrated
    // on the edge's start-side step only).
    let appendix = "";
    if (loops.some((edge) => !edge.label)) {
      appendix += " This step can repeat itself.";
    }
    // R12 OPEN LINKS. A link without an arrowhead is an association, not
    // flow, so it is spoken after the step's flow sentences — and it names
    // the step number as well as the label, because the thread it reaches is
    // numbered and a bare label leaves the listener no way to find it.
    for (const edge of opens) {
      appendix += ` It is also linked to ${stepReference(edge.to, t)}.`;
    }

    // Newlines between elements keep text-content extraction readable:
    // without them, block and list boundaries concatenate with no space.
    if (nestedItems.length) {
      return `<li>${main}${appendix}\n<ul class="decision-paths">\n${nestedItems.join("\n")}\n</ul>\n</li>`;
    }
    return `<li>${main}${appendix}</li>`;
  }

  /**
   * Generate a detailed description for a flowchart
   *
   * Async since stage 3 of the flowchart rewrite: the narration is built
   * from the parse adapter's normalised graph — order by flow, never by
   * alphabet — to contract clauses D1 to D6. A parse rejection or a failed
   * adapter self-check propagates; the core's catch produces the honest
   * generation-failed statement (pinned by fault-pie/generator-throws).
   * Never catch and narrate anyway.
   *
   * @param {HTMLElement} svgElement - Unused since stage 3; kept for interface stability
   * @param {string} code - The original mermaid code
   * @returns {Promise<string>} Resolves to the detailed HTML fragment
   */
  async function generateDetailedDescription(svgElement, code) {
    logInfo("generateDetailedDescription", "Generating flowchart description");

    const graph = resolveGroupEndpoints(await window.MermaidParseAdapter.parse(code));
    if (window.MermaidParseAdapter.isHealthy() === false) {
      throw new Error(
        "Parse adapter failed its self-check; refusing to narrate an unverified graph"
      );
    }

    const t = buildFlowchartTraversal(graph);
    // The step total counts ALL nodes, isolated ones included (stage 3.1
    // amendment B); the overview then says how many are unconnected.
    const totalSteps = graph.nodes.length;

    // --- Overview -------------------------------------------------------
    const sentences = [];

    const directionPhrase = DIRECTION_PHRASES[graph.direction] || "";
    let flowSentence = directionPhrase
      ? `This flowchart flows from ${directionPhrase} through ${totalSteps} step${totalSteps === 1 ? "" : "s"}`
      : `This flowchart flows through ${totalSteps} step${totalSteps === 1 ? "" : "s"}`;
    // FA7 (FC-10): a lone step has no flow and no "others" to be unconnected
    // from, so it is named instead of being called disconnected.
    const loneStep = totalSteps === 1 && t.isolated.length === 1;
    if (loneStep) {
      flowSentence = `This flowchart has one step, ${quotedStepName(t.nodeById.get(t.isolated[0]))}`;
    }
    if (t.diamondCount > 0) {
      flowSentence += `, including ${Common.narrationNumber(t.diamondCount)} decision point${t.diamondCount === 1 ? "" : "s"}`;
    }
    if (t.isolated.length > 0 && !loneStep) {
      flowSentence +=
        t.isolated.length === 1
          ? `, one of which is not connected to the others`
          : `, ${Common.narrationNumber(t.isolated.length)} of which are not connected to the others`;
    }
    sentences.push(`${flowSentence}.`);

    // R1 NAMED ENDPOINTS. The overview names the start and end labels when
    // there are at most three of each, and counts them beyond that. The
    // three phrasings for one, two and three ends are the frozen gold ones
    // (exemplars 1 and 5, 3 and 4, 2 respectively); the beyond-three form
    // is the three-end form with its list dropped.
    //
    // Routed through quoteAuthorLabel, the branch layer's one escaping site,
    // so the escape-exactly-once decision is made in a single place. Its
    // header carries the reasoning: the generator's own quotation marks are
    // markup and stay literal, and a second escaping pass would emit
    // "&amp;quot;" on a label carrying an author quote, which one fixture
    // forbids by name.
    // ITEM 187 round B3, FB6: an empty group in a start or end list is named by
    // its own title, in the same quotes as a step (it is not a node).
    const quotedLabel = (id) =>
      t.nodeById.has(id)
        ? quotedStepName(t.nodeById.get(id))
        : quoteAuthorLabel(groupTitleOf(t, id), "double");
    // A zero start count is unreachable (stage 3.1 amendment A): every
    // edge into a component's first-numbered node is a cycle edge, so
    // each component contributes at least one start point. A diagram with
    // no numbered steps at all simply skips this sentence.
    if (t.mainStartIds.length > 0) {
      const starts = t.mainStartIds.map(quotedLabel);
      const ends = t.mainEndIds.map(quotedLabel);
      let beginClause;
      if (starts.length === 1) {
        beginClause = `It begins at ${starts[0]}`;
      } else if (starts.length === 2) {
        beginClause = `It begins at either ${starts[0]} or ${starts[1]}`;
      } else if (starts.length === 3) {
        beginClause = `It begins at one of three points: ${joinPlain(starts, "or")}`;
      } else {
        beginClause = `It begins at one of ${Common.narrationNumber(starts.length)} starting points`;
      }

      // Where an open-link thread carries an ending of its own, the ending
      // named here is the MAIN path's — gold exemplar 6 names one of its
      // two end points and leaves the thread's to R12's clause.
      const mainPath = t.threadEndCount > 0;
      const endsLead = mainPath
        ? ends.length === 1
          ? "its main path ends at"
          : "its main paths end at"
        : ends.length <= 2
          ? "ends at"
          : "every path ends at";
      let endClause;
      if (ends.length === 0) {
        endClause = "has no distinct end point";
      } else if (ends.length === 1) {
        endClause = `${endsLead} ${ends[0]}`;
      } else if (ends.length === 2) {
        endClause = `${endsLead} either ${ends[0]} or ${ends[1]}`;
      } else if (ends.length === 3) {
        endClause = `${endsLead} one of three outcomes: ${joinPlain(ends, "or")}`;
      } else {
        endClause = `${endsLead} one of ${Common.narrationNumber(ends.length)} outcomes`;
      }
      // FA5 (FC-6a): the only start is the only end, so "and ends at X" would
      // repeat the name and read as a loop that is not drawn.
      if (starts.length === 1 && ends.length === 1 && t.mainStartIds[0] === t.mainEndIds[0]) {
        sentences.push(`${beginClause}.`);
      } else {
        // FA6 (FC-11): a three-name list reads on into the next clause with a
        // comma, "…or "Start three", and every path ends…". The name lists
        // themselves keep their no-serial-comma form.
        sentences.push(`${beginClause}${starts.length === 3 ? "," : ""} and ${endClause}.`);
      }
    }

    // R2 DECISION-POINT NAMING AND REJOIN. Only when the diagram has
    // exactly one decision point AND its branches rejoin; with no rejoin
    // the overview says nothing beyond the count in the flow sentence
    // (gold exemplar 5 is the frozen witness for that silence).
    if (t.diamondCount === 1) {
      // Must use the SAME predicate diamondCount was derived from, or the
      // count could refer to one node and this lookup find another.
      const soleDecision = t.stepsInOrder.find((id) => t.decisionIds.has(id));
      const rejoin = soleDecision ? t.rejoinOf(soleDecision) : null;
      const branchCount = soleDecision
        ? t.drawnOut
            .get(soleDecision)
            .filter((edge) => !t.cycleEdges.has(edge)).length
        : 0;
      if (rejoin && branchCount >= 2) {
        sentences.push(
          `The decision point, ${quotedLabel(soleDecision)}, splits the flow into ${Common.narrationNumber(branchCount)} paths that rejoin at step ${Common.narrationNumber(t.numberOf.get(rejoin))}.`
        );
      }
    }

    if (t.components.length > 1) {
      sentences.push(
        `The diagram contains ${Common.narrationNumber(t.components.length)} separate flows.`
      );
    }

    // R8's overview clause. It counts the groups and says WHERE they are.
    //
    // "whose names appear as headings in the list below" replaced "marked by
    // headings in the list below" on 20 August 2026, at version 7 of the gold
    // targets — the first amendment to a frozen exemplar's text this project
    // has made. The withdrawn wording invites a one-to-one reading of the
    // heading COUNT, and R8 version 6 (19 August 2026) licensed a group whose
    // steps are forced apart to repeat its heading over several segments, so
    // the counts legitimately disagree: the probe sweep measured two groups
    // over five headings. Two groups still have two NAMES, and every heading
    // carries one of them, which is true however often a name recurs. The gold
    // sentence predated the rule that invalidated it.
    //
    // The ungrouped runs are then named, collapsed to ranges by the
    // convention the ordering specification pins.
    //
    // The closing comma before "sit" is gold exemplar 4's ("…and step 11, sit
    // outside the groups") and is written only when the list itself is
    // comma-joined; a single run reads "step five sits outside the groups"
    // with no comma. DERIVED for the single-run case, which gold does not
    // show.
    if (graph.subgraphs.length > 0) {
      const groupCount = graph.subgraphs.length;
      const ungrouped = t.stepsInOrder
        .filter((id) => !t.groupOf(id))
        .map((id) => t.numberOf.get(id));
      // FA9d (CD-102m m14, item 187 round B2): the heading test reads the step
      // list's OWN headings, the segments it is built from, not a second
      // computation. A group is HEADED when some segment carries it. When ANY
      // group is unheaded, the clause names every group in FA9's form (no
      // serial comma), because "whose names appear as headings" would promise
      // a heading the list never gives. When EVERY group is headed, the clause
      // stays as it was. FA9 (CD-100a FF-4, no heading at all) is the case
      // where every group is unheaded, so it is unchanged.
      const headedGroups = new Set(
        t.components
          .flatMap((component) => component.segments.map((segment) => segment.group))
          .filter(Boolean)
      );
      const groupNameOf = (sub) =>
        isUnlabelledGroup(sub)
          ? `${UNLABELLED_GROUP_PHRASE} "${Common.escapeHtml(sub.id)}"`
          : quoteAuthorLabel(sub.title || sub.id, "double");
      const headedNames = graph.subgraphs
        .filter((sub) => headedGroups.has(sub))
        .map(groupNameOf);
      const unheadedCount = groupCount - headedNames.length;
      let clause;
      if (unheadedCount === 0) {
        // ITEM 210 round D, RD3: one group reads "whose name appears as a heading".
        clause =
          groupCount === 1
            ? `The steps fall into one group, whose name appears as a heading in the list below`
            : `The steps fall into ${Common.narrationNumber(groupCount)} groups, whose names appear as headings in the list below`;
      } else {
        const groupNames = graph.subgraphs.map(groupNameOf);
        clause = `The steps fall into ${Common.narrationNumber(groupCount)} group${groupCount === 1 ? "" : "s"}${groupCount === 1 ? ", " : ": "}${joinPlain(groupNames)}`;
      }
      if (ungrouped.length > 0) {
        const phrases = stepRunPhrases(ungrouped);
        const verb = ungrouped.length === 1 ? "sits" : "sit";
        const noun = groupCount === 1 ? "group" : "groups";
        clause += `; ${joinClauses(phrases)}${phrases.length > 1 ? "," : ""} ${verb} outside the ${noun}`;
      }
      sentences.push(`${clause}.`);
      // FA9d: when some groups are headed AND some are not, one sentence says
      // which ones the list heads. Singular and plural as the module's own
      // noun logic.
      if (unheadedCount > 0 && headedNames.length > 0) {
        sentences.push(
          headedNames.length === 1
            ? `The group ${headedNames[0]} appears as a heading in the list below.`
            : `The groups ${joinPlain(headedNames)} appear as headings in the list below.`
        );
      }
    }

    // R7's overview mention and R6's loop addresses share ONE sentence,
    // joined with ", and", as gold exemplar 5's frozen overview shows. Each
    // stands alone, capitalised, when it is the only clause present.
    const structureClauses = [];

    for (const split of t.splits) {
      const at = `at step ${Common.narrationNumber(t.numberOf.get(split.id))}`;
      // FC4: counts every way, and a split with a conditional way is not "parallel".
      const ways = `the flow splits into ${Common.narrationNumber(split.wayCount)} ${split.mixed ? "" : "parallel "}paths`;
      structureClauses.push(
        split.rejoin
          ? `${at} ${ways} that rejoin at step ${Common.narrationNumber(t.numberOf.get(split.rejoin))}`
          : `${at} ${ways}`
      );
    }

    // R6 LOOPS. One loop names both ends; several count themselves and give
    // their step addresses, in step order, without naming each target.
    const cycleList = [...t.cycleEdges].sort(
      (a, b) => t.numberOf.get(a.from) - t.numberOf.get(b.from)
    );
    if (cycleList.length === 1) {
      const edge = cycleList[0];
      structureClauses.push(
        `one loop returns the flow from step ${Common.narrationNumber(t.numberOf.get(edge.from))} to step ${Common.narrationNumber(t.numberOf.get(edge.to))}`
      );
    } else if (cycleList.length > 1) {
      const addresses = cycleList.map(
        (edge) => `from step ${Common.narrationNumber(t.numberOf.get(edge.from))}`
      );
      structureClauses.push(
        `${Common.narrationNumber(cycleList.length)} loops return the flow to earlier steps, ${joinPlain(addresses)}`
      );
    }

    // R20 REPEAT CLAUSE, after R6's loops and before R19's threads, so the
    // ruled order — loops first — holds and threads still read last.
    //
    // R20's ruled forms are NOUN PHRASES ("one step that can repeat"), which
    // is what the short tier's feature list wants and what it uses verbatim.
    // A structure clause here has to carry a verb: every sibling does, and a
    // lone clause is capitalised and given a full stop, where a bare noun
    // phrase would render "One step that can repeat." and not be a sentence.
    // The ruled phrase is therefore kept intact inside an existential carrier,
    // which reads correctly both alone and joined — "There is one step that
    // can repeat." and "…from step four and from step nine, and there are
    // three steps that can repeat."
    if (t.repeatStepCount > 0) {
      const repeatWord = Common.narrationNumber(t.repeatStepCount);
      const repeatVerb = t.repeatStepCount === 1 ? "is" : "are";
      const repeatNoun = t.repeatStepCount === 1 ? "step" : "steps";
      structureClauses.push(
        `there ${repeatVerb} ${repeatWord} ${repeatNoun} that can repeat`
      );
    }

    // R19 THREAD CLAUSES, last in the structure sentence — gold exemplar 6
    // puts the thread after the loop ("One loop returns the flow from step 13
    // to step 10, and an open link joins step 12 to a final two-step
    // thread…"), and a thread is the furthest thing from the main flow that
    // this sentence describes, so it reads last on both counts.
    for (const thread of t.threads) {
      structureClauses.push(threadClause(thread, t, t.stepsInOrder.length));
    }

    if (structureClauses.length > 0) {
      sentences.push(`${Common.capitalize(joinClauses(structureClauses))}.`);
    }

    // R3's convention sentence, and it goes LAST: it is what licenses every
    // in-sequence step to stay silent, so it is read after the flow has been
    // described rather than interrupting it. All six gold exemplars close
    // their overview with it.
    //
    // Guarded on there being a numbered list to describe. A diagram whose
    // nodes are all isolated renders no steps, and a convention about an
    // order that nothing follows would be saying nothing about nothing.
    if (t.stepsInOrder.length > 0) {
      sentences.push(NARRATION.SEQUENCE_CONVENTION);
    }

    // --- Assembly ---------------------------------------------------------
    const parts = [];
    parts.push(`<section class="mermaid-section">`);
    parts.push(`<h4 class="mermaid-details-heading">Overview</h4>`);
    parts.push(`<p>${sentences.join(" ")}</p>`);
    // FA7: a Steps heading over an empty list introduces nothing, so when no
    // step is numbered (every step is isolated) the heading and its list are
    // both omitted. The isolated steps are named in the paragraph below.
    const hasNumberedSteps = t.stepsInOrder.length > 0;
    if (hasNumberedSteps) {
      parts.push(`<h4 class="mermaid-details-heading">Steps</h4>`);
    }

    // R8 HEADING ALLOCATION, pinned 19 August 2026 (re-open trigger: user
    // feedback). Groups take h5 in a single-component diagram, which is the
    // frozen exemplar 4 witness. In a MULTI-component diagram the per-flow
    // headings keep h5 and groups drop to h6, so a group stays nested under
    // the flow it belongs to rather than competing with it. That case has no
    // gold witness and no corpus fixture; Session 6's multi-component fixture
    // is its witness.
    const multiComponent = t.components.length > 1;
    const groupHeadingTag = multiComponent ? "h6" : "h5";
    // A diagram can declare a subgraph that holds no numbered step, in which
    // case every segment is ungrouped and a lone "Ungrouped steps" heading
    // would be furniture over the whole list. Segmented rendering therefore
    // turns on a segment actually CARRYING a group, not on the subgraph count.
    const isSegmented = (component) =>
      component.segments.some((segment) => segment.group);

    if (multiComponent) {
      t.components.forEach((component, index) => {
        parts.push(
          `<h5 class="flow-heading">Flow ${Common.narrationNumber(index + 1)}</h5>`
        );
        if (isSegmented(component)) {
          parts.push(
            ...GROUP_PRESENTATION.render(component.segments, t, groupHeadingTag)
          );
        } else {
          parts.push(
            `<ol class="flowchart-steps" start="${t.numberOf.get(component.stepIds[0])}">`
          );
          for (const id of component.stepIds) {
            parts.push(renderStepItem(id, t));
          }
          parts.push(`</ol>`);
        }
      });
    } else if (t.components.length === 1 && isSegmented(t.components[0])) {
      parts.push(
        ...GROUP_PRESENTATION.render(t.components[0].segments, t, groupHeadingTag)
      );
    } else if (hasNumberedSteps) {
      // One component with no groups.
      parts.push(`<ol class="flowchart-steps">`);
      for (const id of t.stepsInOrder) {
        parts.push(renderStepItem(id, t));
      }
      parts.push(`</ol>`);
    }

    // FA3 (FC-3, option B): a group that holds no step at any depth is drawn
    // as a box and counted in the overview, and it takes no step heading, so
    // it is named once here, after the step list. A group that holds only
    // another group is NOT empty: the steps inside the inner one are its own.
    const emptyGroups = graph.subgraphs.filter(
      (sub) => !groupHoldsAStep(graph, sub)
    );
    if (emptyGroups.length > 0) {
      const sentencesForEmpty = emptyGroups.map((sub) =>
        isUnlabelledGroup(sub)
          ? `${UNLABELLED_GROUP_PHRASE} "${Common.escapeHtml(sub.id)}" holds no steps.`
          : `The group ${quoteAuthorLabel(sub.title || sub.id, "double")} holds no steps.`
      ).map((holds, index) => {
        // FC2: where an empty group leads, on its own line.
        const exit = t.emptyExitLines.get(emptyGroups[index].id);
        return exit ? `${holds} ${exit}` : holds;
      });
      parts.push(`<p>${sentencesForEmpty.join(" ")}</p>`);
    }

    if (t.isolated.length > 0 && !loneStep) {
      // Each label is escaped BEFORE the list is formatted — formatList
      // inserts its own commas and "and", which must not be escaped.
      const labels = t.isolated.map((id) => {
        const node = t.nodeById.get(id);
        return isUnlabelledNode(node)
          ? unlabelledStepPhrase(node)
          : Common.renderSegmentsHtml(node.segments, node.label);
      });
      const countWord = Common.capitalize(Common.narrationNumber(t.isolated.length));
      const noun = t.isolated.length === 1 ? "step" : "steps";
      const verb = t.isolated.length === 1 ? "is" : "are";
      parts.push(
        `<p>${countWord} ${noun}, ${Common.formatList(labels)}, ${verb} not connected to the others.</p>`
      );
    }

    // THE TRAILING "Groups" SECTION IS GONE, retired by R8 in Session 5.
    //
    // It listed each group and the steps it held, after the step list. R8
    // moves that information INTO the list as subheadings, and the frozen
    // exemplar 4 fragment — the rule's own witness — carries no such section,
    // so keeping one would say everything twice.
    //
    // ONE THING WAS LOST WITH IT, and it is recorded rather than quietly
    // dropped: the old section was the only place a NESTED group was narrated
    // ("X contains the group Y and steps one and two"). Headed segments carry
    // membership and cannot express containment, because a step belongs to
    // exactly one segment. No exemplar and no corpus fixture nests a subgraph,
    // so nothing measures the loss today. If it matters, the answer is
    // probably a containment sentence in the overview rather than the section
    // coming back — but that is a ruling nobody has made, and inventing it
    // here would have put an unwitnessed shape into the one release that was
    // meant to reach gold exactly.

    parts.push(`</section>`);
    // Newline-joined for the same text-extraction reason as the list items.
    return parts.join("\n");
  }


  // Register with the core module
  window.MermaidAccessibility.registerDescriptionGenerator("flowchart", {
    generateShort: shortDescriptionWrapper,
    generateDetailed: generateDetailedDescription,
    // Add a new property for HTML-formatted short description
    generateShortHTML: async function (svgElement, code) {
      const descriptions = await generateShortDescription(svgElement, code);
      return descriptions.html;
    },
    // Add a flag to help with CSS class application
    diagramType: "flowchart",
  });

  // Public API to allow runtime configuration of logging levels
  const publicAPI = {
    // Allow external configuration of logging level
    setLogLevel: function (level) {
      if (typeof level === "number" && level >= 0 && level <= 3) {
        currentLogLevel = level;
        logInfo("setLogLevel", `Logging level changed to ${level}`);
      } else {
        logWarn("setLogLevel", `Invalid log level: ${level}`);
      }
    },

    getLogLevel: function () {
      return currentLogLevel;
    },

    // Expose log level constants for external use
    LOG_LEVELS: LOG_LEVELS,
  };

  logInfo(
    "Flowchart Module",
    "Flowchart module loaded and registered with enhanced parsing for complex diagrams"
  );

  return publicAPI;
})();

// Export statements (outside the IIFE as required)
if (typeof module !== "undefined" && module.exports) {
  module.exports = FlowchartModule;
} else {
  window.FlowchartModule = FlowchartModule;
}
