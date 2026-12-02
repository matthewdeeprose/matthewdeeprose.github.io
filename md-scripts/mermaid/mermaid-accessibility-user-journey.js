/**
 * Mermaid Accessibility - User Journey Module
 * Generates accessible descriptions for user journey diagrams
 */
const MermaidAccessibilityUserJourney = (function () {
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

  let currentLogLevel = DEFAULT_LOG_LEVEL;

  // Helper logging functions
  function shouldLog(level) {
    if (DISABLE_ALL_LOGGING) return false;
    if (ENABLE_ALL_LOGGING) return true;
    return level <= currentLogLevel;
  }

  function logError(message) {
    if (shouldLog(LOG_LEVELS.ERROR)) {
      console.error(`[Mermaid Accessibility - User Journey] ERROR: ${message}`);
    }
  }

  function logWarn(message) {
    if (shouldLog(LOG_LEVELS.WARN)) {
      console.warn(`[Mermaid Accessibility - User Journey] WARN: ${message}`);
    }
  }

  function logInfo(message) {
    if (shouldLog(LOG_LEVELS.INFO)) {
      console.log(`[Mermaid Accessibility - User Journey] INFO: ${message}`);
    }
  }

  function logDebug(message) {
    if (shouldLog(LOG_LEVELS.DEBUG)) {
      console.log(`[Mermaid Accessibility - User Journey] DEBUG: ${message}`);
    }
  }

  // Ensure the core module exists
  if (!window.MermaidAccessibility) {
    logError("Core module not loaded!");
    return;
  }

  logInfo("Initialising User Journey module");

  // Utility function aliases
  const Utils = window.MermaidAccessibilityUtils;
  const Common = window.MermaidAccessibilityCommon;

  /**
   * Format a list of actors with proper grammar
   * @param {Array} actors - Array of actor names
   * @returns {string} Formatted list (e.g., "Me and Cat" or "Me, Cat, and Dog")
   */
  function formatActorsList(actors) {
    logDebug(`Formatting actors list: ${actors}`);

    if (!actors || actors.length === 0) {
      logDebug("No actors provided, returning empty string");
      return "";
    }

    if (actors.length === 1) {
      logDebug(`Single actor: ${actors[0]}`);
      return actors[0];
    }

    if (actors.length === 2) {
      const result = `${actors[0]} and ${actors[1]}`;
      logDebug(`Two actors formatted: ${result}`);
      return result;
    }

    // For 3 or more actors, use commas and "and" before the last one
    const lastActor = actors[actors.length - 1];
    const otherActors = actors.slice(0, -1);
    const result = `${otherActors.join(", ")}, and ${lastActor}`;
    logDebug(`Multiple actors formatted: ${result}`);
    return result;
  }

  /**
   * Every group of tasks in drawing order: the tasks written before the first
   * section (JY11), if any, then each named section.
   * @param {Object} journey - The parsed journey data
   * @returns {Array} Groups with a `tasks` array
   */
  function allTaskGroups(journey) {
    return journey.beforeFirst
      ? [journey.beforeFirst, ...journey.sections]
      : journey.sections;
  }

  /**
   * Whether the section clause is written at all. JY11: a journey whose only
   * tasks come before any section has no named section to count, so the clause
   * is left out rather than reading "across 0 sections".
   * @param {Object} journey - The parsed journey data
   * @returns {boolean}
   */
  function hasSectionClause(journey) {
    return !(journey.beforeFirst && journey.sections.length === 0);
  }

  /**
   * Whether some tasks sit before the first section AND at least one named
   * section follows. JY16: only then do the short and the overview say how many
   * tasks are outside any section. With no section at all every task is "before
   * the first section", and saying so would only repeat the count.
   * @param {Object} journey - The parsed journey data
   * @returns {boolean}
   */
  function hasBeforeFirstClause(journey) {
    return Boolean(journey.beforeFirst) && journey.sections.length > 0;
  }

  /**
   * Generate a visual indicator for satisfaction scores
   * @param {number} score - The satisfaction score
   * @param {number} maxScore - The maximum possible score
   * @returns {string} HTML for the visual indicator
   */
  function generateSatisfactionIndicator(score, maxScore) {
    logDebug(
      `Generating satisfaction indicator for score ${score}/${maxScore}`
    );

    // Skip for invalid scores
    if (!score || score < 1) {
      logDebug("Invalid score provided, returning empty indicator");
      return "";
    }

    const percentage = Math.round((score / maxScore) * 100);
    let description = "";

    // Verbal description of satisfaction level
    if (percentage >= 80) description = "Very High";
    else if (percentage >= 60) description = "High";
    else if (percentage >= 40) description = "Medium";
    else if (percentage >= 20) description = "Low";
    else description = "Very Low";

    logDebug(`Satisfaction level determined: ${description} (${percentage}%)`);

    return `<span class="satisfaction-indicator" 
      aria-label="${description} satisfaction (${score} out of ${maxScore})">
      <span class="satisfaction-bar" style="width: ${percentage}%" 
        data-level="${description.toLowerCase().replace(" ", "-")}"></span>
    </span>`;
  }

  /**
   * Generate a short description for a user journey
   * @param {HTMLElement} svgElement - The SVG element of the diagram
   * @param {string} code - The original mermaid code
   * @returns {Object} An object with HTML and plain text versions of the description
   */
  function generateShortDescription(svgElement, code) {
    logInfo("Generating short description for user journey");

    // Parse journey structure
    const journey = parseUserJourney(code);

    // JY5 (item 189 build 3, CD-44b J7): no fallback title. With no title in
    // the source the short tiers carry no "titled ..." clause at all, because
    // the picture draws no title either.
    const title = journey.title;
    logDebug(`Journey title: ${title || "(none)"}`);

    // Count tasks
    let totalTasks = 0;
    allTaskGroups(journey).forEach((section) => {
      totalTasks += section.tasks.length;
    });

    logDebug(
      `Total tasks counted: ${totalTasks} across ${journey.sections.length} sections`
    );

    // Noun-only locals rather than Common.formatCountNoun: in the HTML form
    // below a diagram-count span wraps the digit alone, so the digit and its
    // noun are separated by markup and cannot be emitted as one string. Both
    // short forms share these, which is what keeps the plain tier word-identical
    // to the HTML tier apart from the markup.
    const taskNoun = totalTasks === 1 ? "task" : "tasks";
    const sectionNoun = journey.sections.length === 1 ? "section" : "sections";

    // Convert actors to array for easy handling
    const actors = Array.from(journey.actors);
    logDebug(`Actors involved: ${actors.join(", ")}`);

    // Determine score description
    // JY2: scores read as typed (journey.minScoreText / maxScoreText).
    let scoreDescription = "";
    if (journey.minScore !== journey.maxScore) {
      scoreDescription = ` with satisfaction scores ranging from ${journey.minScoreText} to ${journey.maxScoreText}`;
    } else if (journey.minScore > 0) {
      scoreDescription = ` with a satisfaction score of ${journey.minScoreText}`;
    }

    logDebug(`Score description: ${scoreDescription}`);

    // Build HTML description
    let htmlDescription = `A user journey diagram`;
    if (title) {
      htmlDescription += ` titled "<span class="diagram-title">${Common.escapeHtml(
        title
      )}</span>"`;
    }
    htmlDescription += ` showing <span class="diagram-count">${totalTasks}</span> ${taskNoun}`;
    if (hasBeforeFirstClause(journey)) {
      htmlDescription += `, <span class="diagram-count">${journey.beforeFirst.tasks.length}</span> of them before the first section,`;
    }
    if (hasSectionClause(journey)) {
      htmlDescription += ` across <span class="diagram-count">${journey.sections.length}</span> ${sectionNoun}`;
    }

    // Add actors if not too many
    if (actors.length > 0 && actors.length <= 5) {
      htmlDescription += ` involving <span class="diagram-actors">${formatActorsList(
        actors.map((a) => Common.escapeHtml(a))
      )}</span>`;
    } else if (actors.length > 5) {
      htmlDescription += ` involving <span class="diagram-actors">${actors.length} different actors</span>`;
      logDebug(
        `Large number of actors (${actors.length}), using count instead of names`
      );
    }

    // Add score description
    htmlDescription += `<span class="diagram-scores">${scoreDescription}</span>.`;

    // Plain text version
    let plainTextDescription = `A user journey diagram`;
    if (title) plainTextDescription += ` titled "${title}"`;
    plainTextDescription += ` showing ${totalTasks} ${taskNoun}`;
    if (hasBeforeFirstClause(journey)) {
      plainTextDescription += `, ${journey.beforeFirst.tasks.length} of them before the first section,`;
    }
    if (hasSectionClause(journey)) {
      plainTextDescription += ` across ${journey.sections.length} ${sectionNoun}`;
    }

    if (actors.length > 0 && actors.length <= 5) {
      plainTextDescription += ` involving ${formatActorsList(actors)}`;
    } else if (actors.length > 5) {
      plainTextDescription += ` involving ${actors.length} different actors`;
    }

    plainTextDescription += `${scoreDescription}.`;

    logInfo("Short description generated successfully");

    return {
      html: htmlDescription,
      text: plainTextDescription,
    };
  }

  /**
   * Wrapper for the short description generator to maintain backwards compatibility
   * @param {HTMLElement} svgElement - The SVG element of the diagram
   * @param {string} code - The original mermaid code
   * @returns {string} The plain text description for backwards compatibility
   */
  function shortDescriptionWrapper(svgElement, code) {
    logDebug("Generating backward-compatible short description");
    const descriptions = generateShortDescription(svgElement, code);
    return descriptions.text;
  }

  // JY19 (CD-102aa JB28): Mermaid 11.17.2 runs encodeEntities over the whole
  // text BEFORE its lexer, so a "#" that starts an entity code (/#\w+;/) is
  // turned into an entity and is never a comment. Before that, two pre-passes
  // (/style.*:\S*#.*;/g and /classDef.*:\S*#.*;/g) drop the last ";" of what
  // they match, so "style:F#35;" has no entity left and "#35" is a comment.
  // The dropped ";" is replaced by a placeholder, not removed, so positions in
  // the probe are positions in the line. This one helper is the only place the
  // module decides where a comment starts.
  const JOURNEY_STYLE_PREPASSES = [/style.*:\S*#.*;/g, /classDef.*:\S*#.*;/g];
  const JOURNEY_ENTITY_AT_START = /^#\w+;/;
  const JOURNEY_DROPPED_SEMICOLON = "\u0000";

  /**
   * Where the comment in a line starts, as Mermaid's lexer sees it.
   * @param {string} line - One source line
   * @returns {number} Index of the first "#" that is not an entity code, or -1
   */
  function journeyCommentStart(line) {
    let probe = line;
    JOURNEY_STYLE_PREPASSES.forEach((pattern) => {
      probe = probe.replace(
        pattern,
        (match) => match.slice(0, -1) + JOURNEY_DROPPED_SEMICOLON
      );
    });

    for (let at = probe.indexOf("#"); at !== -1; at = probe.indexOf("#", at + 1)) {
      if (!JOURNEY_ENTITY_AT_START.test(probe.slice(at))) return at;
    }
    return -1;
  }

  /**
   * The line up to its comment, white space kept as typed.
   * @param {string} line - One source line
   * @returns {string} The line before its first comment "#"
   */
  function cutJourneyComment(line) {
    const start = journeyCommentStart(line);
    return start === -1 ? line : line.slice(0, start);
  }

  // JY20 (CD-102aa JB29): Mermaid reads "title" or "section" followed by ONE
  // white-space character and then the text, so "title  # x" is a title of no
  // text and "section  # x" an unnamed band. The section's stored string is
  // what follows that one character, up to the comment, white space kept.
  const JOURNEY_TITLE_KEYWORD = /^title\s/i;
  const JOURNEY_SECTION_KEYWORD = /^section\s/i;
  const JOURNEY_TITLE_KEYWORD_LENGTH = "title ".length;
  const JOURNEY_SECTION_KEYWORD_LENGTH = "section ".length;
  const UNNAMED_SECTION = "an unnamed section";

  /**
   * The words for a section's name: the name, or "an unnamed section".
   * @param {string} name - The trimmed section name ("" when it has none)
   * @returns {string}
   */
  function sectionLabel(name) {
    return name === "" ? UNNAMED_SECTION : name;
  }

  // JY22 (CD-102ab JB34): Mermaid's journey lexer reads a task as a name
  // ([^#:\n;]+, after any leading white space) and then a colon with at least
  // one more character after it (:[^#\n;]+). That is the whole of "a task the
  // picture draws": what the slot after the colon holds does not matter, so
  // "Sit: slow: Sam" and "Make tea: " (a colon and one space) are drawn, and
  // "Make tea:" with nothing after the colon is rejected whole. An entity code
  // is not a "#" or a ";" to the lexer, so it is hidden before the test.
  const JOURNEY_ENTITY_CODE = /#\w+;/g;
  const JOURNEY_DRAWN_TASK_LINE = /^[^:]+:[^\n]/;

  /**
   * Whether Mermaid draws a task for this line (the line cut at its comment,
   * white space kept, leading white space removed).
   * @param {string} cutText - The line up to its comment
   * @returns {boolean}
   */
  function isDrawnJourneyTask(cutText) {
    return JOURNEY_DRAWN_TASK_LINE.test(cutText.replace(JOURNEY_ENTITY_CODE, "E"));
  }

  /**
   * JY21 (CD-102aa JB30): the picture draws BANDS, and the words follow it.
   * Mermaid's renderer walks the TASKS and starts a new band when a task's
   * section string differs from the last one drawn, so a band is a run of
   * consecutive tasks whose stored section string is identical byte for byte.
   * A section with no tasks draws nothing and does not split a run. A band is
   * named by its first section.
   * JY22 (CD-102ab JB34): a task the picture draws counts toward its band even
   * when the words cannot read its score. Such a task is NOT one of the band's
   * `tasks` (it is not counted, scored or given actors), so a band that holds
   * only those has no tasks to speak of and a step count of 0.
   * @param {Array} sections - Every section as read: { name, stored, tasks, unscored }
   * @returns {Array} Bands: { name, tasks }
   */
  function groupSectionsIntoBands(sections) {
    const bands = [];
    sections.forEach((section) => {
      if (section.tasks.length === 0 && section.unscored === 0) return;
      const last = bands[bands.length - 1];
      if (last && last.stored === section.stored) {
        last.tasks.push(...section.tasks);
        return;
      }
      bands.push({
        name: section.name,
        stored: section.stored,
        tasks: [...section.tasks],
      });
    });
    return bands;
  }

  /**
   * Parse user journey structure from the code
   * @param {string} code - The original mermaid code
   * @returns {Object} Structured user journey data
   */
  function parseUserJourney(code) {
    logInfo("Parsing user journey structure from mermaid code");

    const journey = {
      title: "",
      sections: [],
      // JY11: tasks written before the first "section" line. Mermaid draws them
      // (in no band, with no label), so they are counted and described. Null when
      // there are none, which keeps every journey without them unchanged. NOT part
      // of `sections`, so the section count stays the count of named sections.
      beforeFirst: null,
      actors: new Set(),
      minScore: Infinity,
      maxScore: -Infinity,
      minScoreText: "0",
      maxScoreText: "0",
    };

    // Split the code into lines, then drop what Mermaid does not read as a task.
    // JY21: each line keeps its untrimmed text beside the trimmed one, because
    // Mermaid does not trim a section's name and the bands compare it as stored.
    const trimmed = code.split("\n").map((raw) => ({
      line: raw.trim(),
      raw: raw.replace(/\r$/, "").trimStart(),
    }));

    // JY14: a multi-line %%{ ... }%% block (an init block written over several
    // lines) is skipped whole, from the line that opens it to the line that
    // closes it. Otherwise its inner lines, such as `"fontSize": 16`, are read
    // as tasks. A one-line init block opens and closes on the same line.
    const outsideBlocks = [];
    let inInitBlock = false;
    trimmed.forEach((entry) => {
      const { line } = entry;
      if (inInitBlock) {
        if (line.includes("}%%")) inInitBlock = false;
        return;
      }
      if (line.startsWith("%%{")) {
        if (!line.includes("}%%")) inInitBlock = true;
        return;
      }
      outsideBlocks.push(entry);
    });

    // JY14: no line before the journey header line is ever a task, so a
    // frontmatter block (`config:` ... `width: 150`) is never read as tasks.
    // The header is the first line whose first word is "journey" ("journey:",
    // a key inside the frontmatter, is not the header). With no header line the
    // whole text is scanned, as before.
    const headerIndex = outsideBlocks.findIndex((entry) => /^journey(\s|$)/i.test(entry.line));
    const afterHeader = headerIndex === -1 ? outsideBlocks : outsideBlocks.slice(headerIndex + 1);

    // JY9 and JY15: a line whose first non-space character is % not followed
    // by {, or is #, is a comment to Mermaid's lexer (its rules are
    // %(?!\{)[^\n]* and #[^\n]*), so it is dropped before the scan. Otherwise
    // "%% note: 4: You" and "# note: 4: You" are read as a task with an actor.
    // A line starting %{ is not a comment to the lexer, so it stays.
    // JY19: nor is a line starting with an entity code ("#35; x"), which
    // Mermaid has already turned into a character before its lexer runs.
    const lines = afterHeader.filter(
      ({ line }) => line && !/^%(?!\{)/.test(line) && journeyCommentStart(line) !== 0
    );

    logDebug(`Processing ${lines.length} lines of mermaid code`);

    // The task line shape the scan reads. Title and section lines are read by
    // their keyword (JY20), because Mermaid accepts a title or section of no text.
    const JOURNEY_TASK_LINE = /^\s*(.+?):\s*(\d+(?:\.\d+)?)\s*(?::\s*(.*))?$/;

    // Every section as written, tasks or none; grouped into bands at the end (JY21)
    const writtenSections = [];

    // Flag to track if we're in a section
    let currentSection = null;

    // True while inside a multi-line "accDescr { ... }" block
    let inAccDescrBlock = false;

    // Process each line
    lines.forEach(({ line, raw }, index) => {
      logDebug(`Processing line ${index + 1}: ${line}`);

      // Accessibility metadata is not drawn. Without this guard a line such as
      // "accTitle: 5", or a "Plan: 3: Me" line inside an accDescr block, would be
      // read as a task now that tasks before the first section are counted (JY11).
      if (inAccDescrBlock) {
        if (line.includes("}")) inAccDescrBlock = false;
        return;
      }
      if (/^accTitle\s*:/i.test(line) || /^accDescr\s*:/i.test(line)) return;
      if (/^accDescr\s*\{/i.test(line)) {
        if (!line.includes("}")) inAccDescrBlock = true;
        return;
      }

      // JY16: Mermaid's journey lexer starts a comment at "#", with or without
      // a space before it, so a title, section or task line ends at its first
      // "#" and the picture draws only what comes before it ("title Sprint #3
      // review" is drawn "Sprint"; an actor named after the "#" is not drawn).
      // The cut is made once, here, after the accTitle and accDescr checks
      // above (a "#" inside accDescr text is not a comment), and the three
      // readers below all read the cut line. Where the cut would leave none of
      // the three readable (the forms "title #", "section #1" and "Make tea
      // #2: 5: Me", which Mermaid rejects whole, so no picture exists), JY19
      // and JY20 (CD-102aa) remove the old fallback that read such a line
      // uncut: the line is read as Mermaid reads it, up to its comment, so a
      // title or section of no text is a blank title or an unnamed section.
      // The comment starts at the first "#" that is not an entity code (JY19).
      const cutText = cutJourneyComment(raw);
      const readLine = cutText.trimEnd();

      // Extract title (a blank title replaces an earlier one, as in the picture)
      if (JOURNEY_TITLE_KEYWORD.test(cutText)) {
        journey.title = cutText.slice(JOURNEY_TITLE_KEYWORD_LENGTH).trim();
        logDebug(`Title found: ${journey.title}`);
        return;
      }

      // Extract section. JY21: `stored` is the string Mermaid keeps (what follows
      // the keyword and one white-space character, white space kept); `name` is
      // the same, trimmed, for the words.
      if (JOURNEY_SECTION_KEYWORD.test(cutText)) {
        const stored = cutText.slice(JOURNEY_SECTION_KEYWORD_LENGTH);
        currentSection = {
          name: stored.trim(),
          stored,
          tasks: [],
          unscored: 0,
        };
        writtenSections.push(currentSection);
        logDebug(`New section started: ${currentSection.name}`);
        return;
      }

      // Extract task. JY11: a task before the first section goes in the
      // beforeFirst group, created on the first such task.
      {
        // JY1: the actor list is optional ("Task: 3" is a task with no actors).
        // JY2: the score may carry a decimal ("3.5"), read as typed.
        const taskMatch = readLine.match(JOURNEY_TASK_LINE);
        if (taskMatch) {
          const taskName = taskMatch[1].trim();
          const scoreText = taskMatch[2];
          const score = Number(scoreText);

          // JY3: an actor is counted once per task, however often it is listed.
          const actorsList = [
            ...new Set(
              (taskMatch[3] || "")
                .split(",")
                .map((actor) => actor.trim())
                .filter((actor) => actor)
            ),
          ];

          logDebug(
            `Task found: "${taskName}" with score ${scoreText} and actors [${actorsList.join(
              ", "
            )}]`
          );

          // Update journey stats (the text of each extreme is kept as typed)
          if (score < journey.minScore) {
            journey.minScore = score;
            journey.minScoreText = scoreText;
          }
          if (score > journey.maxScore) {
            journey.maxScore = score;
            journey.maxScoreText = scoreText;
          }

          // Add actors to the set
          actorsList.forEach((actor) => journey.actors.add(actor));

          // Add task to current section (or, before the first section, to the
          // beforeFirst group)
          let target = currentSection;
          if (!target) {
            if (!journey.beforeFirst) journey.beforeFirst = { name: "", tasks: [] };
            target = journey.beforeFirst;
          }
          target.tasks.push({
            name: taskName,
            score: score,
            scoreText: scoreText,
            actors: actorsList,
          });
        } else if (currentSection && isDrawnJourneyTask(cutText)) {
          // JY22: drawn, but the score is not one the words read. It is not
          // counted, scored or given actors; it only keeps its band drawn.
          currentSection.unscored += 1;
        }
      }
    });

    // JY21: the sections the words count, list and compare are the bands the
    // picture draws (a run of tasks sharing one stored section string).
    journey.sections = groupSectionsIntoBands(writtenSections);

    // Ensure min/max scores have reasonable defaults if no tasks were found
    if (journey.minScore === Infinity) journey.minScore = 0;
    if (journey.maxScore === -Infinity) journey.maxScore = 0;

    logInfo(
      `Journey parsed successfully: ${journey.sections.length} sections, ${
        Array.from(journey.actors).length
      } actors, score range ${journey.minScore}-${journey.maxScore}`
    );

    return journey;
  }

  /**
   * Generate a detailed description for a user journey
   * @param {HTMLElement} svgElement - The SVG element of the diagram
   * @param {string} code - The original mermaid code
   * @returns {string} HTML description with structured, accessible information
   */
  function generateDetailedDescription(svgElement, code) {
    logInfo("Generating detailed description for user journey");

    // Parse journey structure
    const journey = parseUserJourney(code);

    // Create structured description
    let description = "";

    // 1. Overview Section
    description += `<section class="mermaid-section journey-overview">
        <h4 class="mermaid-section-heading">Journey Overview</h4>
        <p>This user journey diagram`;

    if (journey.title) {
      description += ` titled "<span class="diagram-title">${Common.escapeHtml(
        journey.title
      )}</span>"`;
    }

    // Count total tasks
    let totalTasks = 0;
    allTaskGroups(journey).forEach((section) => {
      totalTasks += section.tasks.length;
    });

    // Same noun-only treatment as the short tiers: the diagram-count span wraps
    // the digit alone, so the noun is chosen separately.
    const taskNoun = totalTasks === 1 ? "task" : "tasks";
    const sectionNoun = journey.sections.length === 1 ? "section" : "sections";

    description += ` shows the steps taken to complete a process with <span class="diagram-count">${totalTasks}</span> ${taskNoun}`;
    if (hasBeforeFirstClause(journey)) {
      // JY16: say how many tasks sit outside every section, and that the rest do.
      description += `, <span class="diagram-count">${journey.beforeFirst.tasks.length}</span> of them before the first section and the rest organised into <span class="diagram-count">${journey.sections.length}</span> ${sectionNoun}.`;
    } else if (hasSectionClause(journey)) {
      description += ` organised into <span class="diagram-count">${journey.sections.length}</span> ${sectionNoun}.`;
    } else {
      description += `.`;
    }

    // Score range description
    if (journey.minScore !== journey.maxScore) {
      description += ` Tasks are rated on a satisfaction scale from ${journey.minScoreText} (lowest) to ${journey.maxScoreText} (highest).`;
      logDebug(
        `Score range described: ${journey.minScore} to ${journey.maxScore}`
      );
    } else if (journey.maxScore > 0) {
      description += ` All tasks have a satisfaction rating of ${journey.maxScoreText}.`;
      logDebug(`Uniform score described: ${journey.maxScore}`);
    }

    // Actors involved
    const actors = Array.from(journey.actors);
    if (actors.length > 0) {
      description += ` The journey involves `;
      if (actors.length === 1) {
        description += `<span class="diagram-actor">${Common.escapeHtml(
          actors[0]
        )}</span>`;
      } else {
        description += `<span class="diagram-actors">${actors.length}</span> actors: `;
        description += actors
          .map((actor) => `<span class="diagram-actor">${Common.escapeHtml(actor)}</span>`)
          .join(", ");
      }
      description += `.`;
      logDebug(`Actors section added with ${actors.length} actors`);
    }

    description += `</p></section>`;

    // 2. Sections Breakdown
    description += `<section class="mermaid-section journey-details">
        <h4 class="mermaid-section-heading">Journey Details</h4>`;

    // List all sections with their tasks. JY11: the tasks written before the
    // first section come first, under a lead-in of their own. The picture draws
    // them in no band and with no label, so the lead-in names no section and the
    // numbering of the named sections is unchanged.
    allTaskGroups(journey).forEach((section) => {
      const isBeforeFirst = section === journey.beforeFirst;
      const headingText = isBeforeFirst
        ? "Before the first section:"
        : `Section ${journey.sections.indexOf(section) + 1}: ${Common.escapeHtml(
            sectionLabel(section.name)
          )}`;

      logDebug(
        `Processing ${isBeforeFirst ? "the tasks before the first section" : `section ${headingText}`} with ${
          section.tasks.length
        } tasks`
      );

      description += `<div class="journey-section">
          <h5 class="journey-section-name">${headingText}</h5>
          <ol class="journey-tasks">`;

      section.tasks.forEach((task) => {
        description += `<li class="journey-task">
            <div class="task-header">
              <span class="task-name">${Common.escapeHtml(task.name)}</span>
            </div>
            <ul class="task-details">
              <li class="task-detail">
                <span class="detail-label">Satisfaction:</span> 
                <span class="score-value score-${task.scoreText}">${
          task.scoreText
        }</span>
                ${generateSatisfactionIndicator(task.score, journey.maxScore)}
              </li>${
                // JY1: a task with no actors has no actors line at all.
                task.actors.length === 0
                  ? ""
                  : `
              <li class="task-detail">
                <span class="detail-label">Actors:</span> 
                <span class="actor-list">${formatActorsList(
                  task.actors.map((a) => Common.escapeHtml(a))
                )}</span>
              </li>`
              }
            </ul>
          </li>`;
      });

      description += `</ol></div>`;
    });

    description += `</section>`;

    // 3. Journey Analysis
    description += generateJourneyAnalysis(journey);

    // 4. Visual Representation. JY12: the sentence that said the actors are
    // "listed alongside the task name" is gone. The picture draws a coloured dot
    // on each task and lists the actor names once, in a key, and the Actors line
    // under each task above already says who takes part.
    // JY17: the sentence is true only when every task sits in a section. A task
    // before the first section is drawn in no band, so when there is one the
    // whole section is left out rather than kept as a heading with nothing under it.
    if (!journey.beforeFirst) {
      description += `<section class="mermaid-section journey-visual">
        <h4 class="mermaid-section-heading">Visual Representation</h4>
        <p>In the diagram, each task is represented as a step within its section.</p>
      </section>`;
    }

    logInfo("Detailed description generated successfully");

    return description;
  }

  /**
   * Generate a journey analysis section with insights
   * @param {Object} journey - The parsed journey data
   * @returns {string} HTML for the analysis section
   */
  function generateJourneyAnalysis(journey) {
    logInfo("Generating journey analysis insights");

    // Prepare data for analysis
    const highScoreTasks = [];
    const lowScoreTasks = [];
    const actorFrequency = {};

    // JY11: the tasks before the first section count here too, so the totals
    // and the percentage below agree with the counts in the overview. They have
    // no section name (section: null).
    allTaskGroups(journey).forEach((section) => {
      const sectionName = section === journey.beforeFirst ? null : section.name;
      section.tasks.forEach((task) => {
        // Track high/low score tasks
        if (task.score === journey.maxScore) {
          highScoreTasks.push({ section: sectionName, ...task });
        }
        if (
          task.score === journey.minScore &&
          journey.minScore !== journey.maxScore
        ) {
          lowScoreTasks.push({ section: sectionName, ...task });
        }

        // Track actor frequency
        task.actors.forEach((actor) => {
          actorFrequency[actor] = (actorFrequency[actor] || 0) + 1;
        });
      });
    });

    logDebug(
      `Analysis data: ${highScoreTasks.length} high-score tasks, ${lowScoreTasks.length} low-score tasks`
    );

    // Find most active actor
    let mostActiveActor = null;
    let maxFrequency = 0;
    for (const [actor, frequency] of Object.entries(actorFrequency)) {
      if (frequency > maxFrequency) {
        mostActiveActor = actor;
        maxFrequency = frequency;
      }
    }

    if (mostActiveActor) {
      logDebug(`Most active actor: ${mostActiveActor} (${maxFrequency} tasks)`);
    }

    // Where a listed task sits: "in <section>", or, for a task written before
    // the first section (JY11), "before the first section".
    const describePlace = (task) =>
      task.section === null
        ? "before the first section"
        : `in ${Common.escapeHtml(sectionLabel(task.section))}`;

    // Build analysis HTML
    let analysis =`<section class="mermaid-section journey-analysis">
        <h4 class="mermaid-section-heading">Journey Analysis</h4>
        <ul class="journey-insights">`;

    // Insight: High satisfaction tasks
    if (highScoreTasks.length > 0) {
      analysis += `<li class="journey-insight high-satisfaction">
          <strong class="insight-title">High Satisfaction:</strong> 
          ${highScoreTasks.length} task${
        highScoreTasks.length !== 1 ? "s" : ""
      } received the highest score (${journey.maxScoreText}): 
          <ul class="insight-details">
            ${highScoreTasks
              .map(
                (task) =>
                  `<li>"${Common.escapeHtml(task.name)}" ${describePlace(task)}</li>`
              )
              .join("")}
          </ul>
        </li>`;

      logDebug(
        `Added high satisfaction insight for ${highScoreTasks.length} tasks`
      );
    }

    // Insight: Low satisfaction tasks
    if (lowScoreTasks.length > 0 && journey.minScore !== journey.maxScore) {
      analysis += `<li class="journey-insight low-satisfaction">
          <strong class="insight-title">Areas for Improvement:</strong> 
          ${lowScoreTasks.length} task${
        lowScoreTasks.length !== 1 ? "s" : ""
      } received the lowest score (${journey.minScoreText}): 
          <ul class="insight-details">
            ${lowScoreTasks
              .map(
                (task) =>
                  `<li>"${Common.escapeHtml(task.name)}" ${describePlace(task)}</li>`
              )
              .join("")}
          </ul>
        </li>`;

      logDebug(
        `Added low satisfaction insight for ${lowScoreTasks.length} tasks`
      );
    }

    // Insight: Most active actor
    if (mostActiveActor && maxFrequency > 1) {
      const actorTasks = (
        (maxFrequency /
          allTaskGroups(journey).reduce(
            (sum, section) => sum + section.tasks.length,
            0
          )) *
        100
      ).toFixed(0);
      analysis += `<li class="journey-insight key-participant">
          <strong class="insight-title">Key Participant:</strong> 
          <span class="key-actor">"${Common.escapeHtml(
            mostActiveActor
          )}"</span> is involved in ${Common.formatCountNoun(
        maxFrequency,
        "task"
      )} (${actorTasks}% of the journey).
        </li>`;

      logDebug(`Added key participant insight for ${mostActiveActor}`);
    }

    // Insight: Section with most tasks
    const sectionCounts = journey.sections.map((section) => ({
      name: section.name,
      count: section.tasks.length,
    }));
    sectionCounts.sort((a, b) => b.count - a.count);

    // JY18: the tasks before the first section are counted as a group. When
    // there is at least one named section and that group is strictly larger than
    // every section, it is the largest group; on a tie the named section keeps
    // the insight, and with no named section there is no comparison to make.
    const beforeFirstCount = journey.beforeFirst ? journey.beforeFirst.tasks.length : 0;
    const beforeFirstLargest =
      sectionCounts.length > 0 && beforeFirstCount > sectionCounts[0].count;

    if (beforeFirstLargest) {
      analysis += `<li class="journey-insight complex-stage">
          <strong class="insight-title">Most Complex Stage:</strong>
          The tasks before the first section are the largest group, with ${beforeFirstCount} task${beforeFirstCount !== 1 ? "s" : ""}.
        </li>`;

      logDebug(`Added complex stage insight for the tasks before the first section`);
    } else if (sectionCounts.length > 0 && sectionCounts[0].count > 0) {
      // JY20: a section with no name is not quoted ("An unnamed section ...").
      // The heading line has always ended in one space; kept so the markup of a
      // journey without an unnamed section is byte-for-byte what it was.
      const TRAILING_SPACE = " ";
      const largestName =
        sectionCounts[0].name === ""
          ? "An unnamed section"
          : `The "<span class="stage-name">${Common.escapeHtml(
              sectionCounts[0].name
            )}</span>" section`;
      analysis += `<li class="journey-insight complex-stage">
          <strong class="insight-title">Most Complex Stage:</strong>${TRAILING_SPACE}
          ${largestName} has the most steps with ${
        sectionCounts[0].count
      } task${sectionCounts[0].count !== 1 ? "s" : ""}.
        </li>`;

      logDebug(
        `Added complex stage insight for section "${sectionCounts[0].name}"`
      );
    }

    analysis += `</ul></section>`;

    logInfo("Journey analysis completed successfully");

    return analysis;
  }

  // Register with the core module
  try {
    window.MermaidAccessibility.registerDescriptionGenerator("userJourney", {
      generateShort: shortDescriptionWrapper,
      generateDetailed: generateDetailedDescription,
      // Add a new property for HTML-formatted short description
      generateShortHTML: function (svgElement, code) {
        return generateShortDescription(svgElement, code).html;
      },
    });

    logInfo("User Journey module successfully registered with core module");
  } catch (error) {
    logError(`Failed to register module: ${error.message}`);
  }

  logInfo("User Journey module loaded and initialised successfully");

  // Return public API for configuration if needed
  return {
    setLogLevel: function (level) {
      if (level >= LOG_LEVELS.ERROR && level <= LOG_LEVELS.DEBUG) {
        currentLogLevel = level;
        logInfo(`Log level changed to: ${Object.keys(LOG_LEVELS)[level]}`);
      } else {
        logWarn(`Invalid log level: ${level}. Valid levels are 0-3.`);
      }
    },
    getLogLevel: function () {
      return currentLogLevel;
    },
    LOG_LEVELS: LOG_LEVELS,
  };
})();

// Export logic (keep outside the IIFE)
if (typeof module !== "undefined" && module.exports) {
  module.exports = MermaidAccessibilityUserJourney;
} else if (typeof window !== "undefined") {
  window.MermaidAccessibilityUserJourney = MermaidAccessibilityUserJourney;
}
