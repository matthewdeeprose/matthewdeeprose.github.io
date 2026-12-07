/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LATEX PDF TOOL — draft panels (window.LatexPdfDraftsUI), roadmap 2.4c
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Adds a "Draft a heading level" or "Draft alt text" button to the findings
 * that need a person's judgement (rule 2 and rule 12; D-53). NOTHING goes to a
 * model until the person has pressed that button, seen exactly what will be
 * sent (and, for alt text, the one picture), and pressed Send (D-43).
 *
 * The model gives a judgement only; every corrected line is written by
 * window.LatexPdfDrafts and passed through its text check (D-50). The service
 * never changes the person's file.
 *
 * STREAMS ARE NEVER CROSSED (D-42). The provider is whatever the tools page's
 * switcher says, read at press time; the model list comes from that provider
 * only; a provider with no suitable model says so and stops. This file never
 * switches provider and never falls back to the other one.
 *
 * ANNOUNCEMENTS (AGENTS.md § Announcements). NO LIVE REGION IS CREATED HERE.
 *   - a draft arriving   one sentence through window.accessibilityHelpers,
 *                        beside the focus move to the draft's heading
 *   - a copy             one sentence
 *   - Send pressed       "Asking the model for a draft." once (2.4f parcel 4)
 *   - every failure     notifyError / notifyWarning with { duration: 0 }, which
 *                        announce themselves and stay on screen; NOT announced
 *                        again here
 *   Opening a panel moves focus to its heading and says nothing else.
 *
 * FOCUS. Opening a panel: its heading (tabindex="-1"). A draft arriving: the
 * draft's heading. Closing: the finding's own Draft button. Nothing focused is
 * ever disabled: Send uses aria-busy and a re-entry guard.
 *
 * EMBED (D-54). One embed instance, built on the first Send, writing into one
 * hidden container that already exists in tools.html. Its own toasts and live
 * region are off, and it does not retry (a retry would bill twice). The reply
 * is read from the returned object.
 *
 * Architecture: IIFE with a window global, no import/export.
 * ═══════════════════════════════════════════════════════════════════════════
 */

window.LatexPdfDraftsUI = (function () {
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
    if (shouldLog(LOG_LEVELS.ERROR)) console.error("[LatexPdfDraftsUI]", message, ...args);
  }
  function logWarn(message, ...args) {
    if (shouldLog(LOG_LEVELS.WARN)) console.warn("[LatexPdfDraftsUI]", message, ...args);
  }
  function logInfo(message, ...args) {
    if (shouldLog(LOG_LEVELS.INFO)) console.log("[LatexPdfDraftsUI]", message, ...args);
  }
  function logDebug(message, ...args) {
    if (shouldLog(LOG_LEVELS.DEBUG)) console.log("[LatexPdfDraftsUI]", message, ...args);
  }

  // ── Constants ─────────────────────────────────────────────────────────────
  const EMBED_CONTAINER_ID = "latex-pdf-draft-embed";
  const EMBED_TEMPERATURE = 0.2; // a judgement, not prose
  const EMBED_MAX_TOKENS = 2000; // room for a reasoning model's thinking as well as a short JSON reply

  // The same compression the Image Describer uses (generate.js:281, 4856-4860).
  const COMPRESSION_THRESHOLD_BYTES = 200 * 1024;
  const COMPRESSION_MAX_WIDTH = 1200;
  const COMPRESSION_MAX_HEIGHT = 900;
  const COMPRESSION_QUALITY = 0.7;

  const PROVIDER = Object.freeze({ OPENROUTER: "openrouter", FOUNDRY: "azure-openai" });
  const PROVIDER_LABEL = Object.freeze({ openrouter: "OpenRouter", "azure-openai": "Microsoft Foundry" });
  const PICTURE_MIME = Object.freeze({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" });

  /**
   * The model preselected when the chosen provider is Microsoft Foundry. D-57
   * (the 6b comparison, 3 December 2026) chose Terra on cost; Matthew overrode
   * it with D-58: GPT-6.2 Sol, quality over cost for learning materials. The
   * person can still pick another. OpenRouter keeps D-51's cheapest-first, and
   * so does Foundry when this model is not in its list (for instance disabled).
   */
  const FOUNDRY_DEFAULT_MODEL_ID = "azure-openai/gpt-6.2-sol";

  const COST_NOTE = Object.freeze({
    openrouter: "Your own OpenRouter key pays for this.",
    "azure-openai": "The project's Microsoft Foundry credit pays for this, not you.",
  });

  const EXAM_WARNING =
    "Don't send unreleased exam papers. The text below leaves this page and goes to the AI service named here.";

  const PHASE = Object.freeze({ CONFIRM: "confirm", SENDING: "sending", DRAFT: "draft" });

  // Plain words for each reason code (D-89). A code not in this map shows the plain fallback, never the code.
  const REASON_WORDS = Object.freeze({
    empty: "the answer was empty",
    "not-json": "it wasn't in the expected format",
    "wrong-shape": "it wasn't in the expected format",
    "level-out-of-range": "it gave a heading level your file can't use",
    "too-long": "the alt text was far too long",
    "control-characters": "it had hidden control characters in it",
    "unknown-kind": "something went wrong inside the page",
    "no-picture": "the line has no picture command",
    "more-than-one-picture": "the line has more than one picture",
    "text-check": "it would have changed your wording or maths",
  });
  const UNKNOWN_REASON_WORDS = "something went wrong inside the page";

  function reasonWords(code) {
    return Object.prototype.hasOwnProperty.call(REASON_WORDS, code) ? REASON_WORDS[code] : UNKNOWN_REASON_WORDS;
  }

  // ── State ─────────────────────────────────────────────────────────────────
  let embed = null;
  const controllers = new Set();

  // ── Small helpers ─────────────────────────────────────────────────────────
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === "text") node.textContent = attrs[key];
      else if (key === "class") node.className = attrs[key];
      else node.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) {
      if (child) node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    });
    return node;
  }

  function drafts() {
    return window.LatexPdfDrafts;
  }

  function say(message) {
    const announcer = window.accessibilityHelpers;
    if (announcer && typeof announcer.announce === "function") announcer.announce(message, "polite");
  }

  function toastError(message) {
    if (typeof window.notifyError === "function") window.notifyError(message);
    else logError(message);
  }

  function toastWarning(message) {
    if (typeof window.notifyWarning === "function") window.notifyWarning(message, { duration: 0 });
    else logWarn(message);
  }

  function lineOf(texText, line) {
    const lines = String(texText).split(/\r\n|\r|\n/);
    return lines[line - 1];
  }

  // ── Provider and model (D-42, D-51) ───────────────────────────────────────
  function activeProvider() {
    const sw = window.ProviderSwitcher;
    return sw && typeof sw.getActive === "function" ? sw.getActive() : PROVIDER.OPENROUTER;
  }

  function providerLabel(id) {
    return PROVIDER_LABEL[id] || id;
  }

  /**
   * What stops a request before anything is shown, in plain words, or "".
   * Never switches provider: that is the person's choice (D-42).
   */
  function providerProblem(id) {
    const sw = window.ProviderSwitcher;
    if (sw && typeof sw.isAvailable === "function" && !sw.isAvailable(id)) {
      return id === PROVIDER.OPENROUTER
        ? "You chose OpenRouter, but you haven't added an OpenRouter key. Add your key on the Set Up page, or choose Microsoft Foundry there. Then press the Draft button again."
        : "The AI service you chose (" + providerLabel(id) + ") isn't available. Choose another on the Set Up page, then press the Draft button again.";
    }
    if (id === PROVIDER.FOUNDRY && window.EntraAuth && typeof window.EntraAuth.isSignedIn === "function" && !window.EntraAuth.isSignedIn()) {
      return "Microsoft Foundry needs your University sign-in. Sign in on the Set Up page, then press the Draft button again.";
    }
    return "";
  }

  /**
   * The provider's enabled models for this kind of draft, cheapest first. Alt
   * text needs a model that can see pictures; a heading does not. Models marked
   * free are left out: free tiers commonly train on what is sent, and this can
   * be exam text.
   */
  function eligibleModels(providerId, kind) {
    const selector = window.EmbedModelSelector;
    if (!selector || typeof selector.getEligibleModels !== "function") return [];
    let found = [];
    try {
      found = selector.getEligibleModels({ providerId: providerId, capabilities: kind === drafts().KIND.ALT ? ["vision"] : [] }) || [];
    } catch (error) {
      logError("getEligibleModels failed", error);
      return [];
    }
    return found
      .filter(function (m) {
        return m && typeof m.id === "string" && m.isFree !== true && !/:free$/.test(m.id);
      })
      .map(function (m, index) {
        const price = m.costs && typeof m.costs.input === "number" ? m.costs.input : Infinity;
        return { id: m.id, name: m.name || m.displayName || m.id, price: price, index: index };
      })
      .sort(function (a, b) {
        return a.price - b.price || a.index - b.index;
      });
  }

  /**
   * The id to preselect in the model list, or "" to leave the list as it is.
   * Foundry only, and only when the named default is one of the listed models.
   */
  function preselectedModelId(providerId, models) {
    if (providerId !== PROVIDER.FOUNDRY) return "";
    return models.some(function (m) {
      return m.id === FOUNDRY_DEFAULT_MODEL_ID;
    })
      ? FOUNDRY_DEFAULT_MODEL_ID
      : "";
  }

  // ── The embed (D-54) ──────────────────────────────────────────────────────
  function getEmbed(modelId) {
    if (embed) return embed;
    if (typeof window.OpenRouterEmbed !== "function") throw new Error("The AI part of this page didn't load. Reload the page and try again.");
    if (!document.getElementById(EMBED_CONTAINER_ID)) throw new Error("Part of this page is missing, so it can't ask for a draft. Reload the page and try again.");
    embed = new window.OpenRouterEmbed({
      containerId: EMBED_CONTAINER_ID,
      announceContainer: false,
      model: modelId,
      temperature: EMBED_TEMPERATURE,
      max_tokens: EMBED_MAX_TOKENS,
      showNotifications: false,
      showStreamingProgress: false,
      progressStyle: "minimal",
      enableCompression: true,
      compressionThreshold: COMPRESSION_THRESHOLD_BYTES,
      compressionMaxWidth: COMPRESSION_MAX_WIDTH,
      compressionMaxHeight: COMPRESSION_MAX_HEIGHT,
      compressionQuality: COMPRESSION_QUALITY,
    });
    return embed;
  }

  /** Plain words for a failed request, or "" for one the person cancelled. */
  function describeFailure(error, providerId) {
    const message = String((error && error.message) || error || "");
    const status = error && (error.status || error.statusCode);
    if (/cancel|abort/i.test(message) && !/network/i.test(message)) return "";
    if (status === 401 || status === 403 || /\b40[13]\b|unauthori[sz]ed|forbidden|sign.?in/i.test(message)) {
      return providerId === PROVIDER.FOUNDRY
        ? "Microsoft Foundry refused the request. Sign in again with your University account on the Set Up page, then press Send again."
        : "OpenRouter refused the request. Check your key on the Set Up page, then press Send again.";
    }
    if (status === 429 || /\b429\b|rate.?limit|quota|credit|insufficient/i.test(message)) {
      return providerLabel(providerId) + " says there are too many requests or no credit left. Wait a minute and press Send again, or choose another model.";
    }
    if (/network|failed to fetch|fetch failed|timed? ?out|unreachable/i.test(message)) {
      return providerLabel(providerId) + " could not be reached. Check your connection, then press Send again.";
    }
    // The model's own words may end with no full stop; add one so the next sentence does not run on.
    const detail = message.slice(0, 200).trim();
    const stopped = detail && !/[.!?]$/.test(detail) ? detail + "." : detail;
    return "The model couldn't give a draft. " + (stopped ? stopped + " " : "") + "Press Send again, choose another model, or write the line yourself.";
  }

  // ── One finding's controller ──────────────────────────────────────────────
  /**
   * Adds the Draft button (and its panel) to a finding's list item, when the
   * finding is one a draft can help with.
   *
   * @param {HTMLElement} li - the finding's list item
   * @param {{rule:number,line:number}} finding
   * @param {function():{texText:string, pictureFor:function(number):object|null}} getContext
   *   Read at press time, never captured.
   */
  function decorate(li, finding, getContext) {
    const D = drafts();
    if (!D) return;
    const start = getContext();
    const kind = D.draftKindFor(finding, lineOf(start.texText, finding.line));
    if (!kind) return;

    const base = "latex-pdf-draft-" + kind + "-" + finding.line;
    const label = kind === D.KIND.HEADING ? "Draft a heading level" : "Draft alt text";
    addController(li, kind, finding, getContext, base, label + " (line " + finding.line + ")", null);
  }

  /**
   * Builds one finding's controller and adds its button and panel to `host`.
   * `fill` is null for a finding's own Draft button (the draft view with Copy),
   * or an object { onFill, extraNote } for a picture's "Draft with AI" button
   * (roadmap 2.4d), whose draft goes into the person's box instead.
   */
  function addController(host, kind, finding, getContext, base, label, fill) {
    const button = el("button", { type: "button", id: base + "-btn", class: "latex-pdf-draft-btn", "aria-expanded": "false", "aria-controls": base + "-panel" }, [label]);
    const panel = el("div", { id: base + "-panel", class: "latex-pdf-draft", hidden: "" });

    const ctl = {
      kind: kind,
      finding: finding,
      li: host,
      button: button,
      panel: panel,
      base: base,
      getContext: getContext,
      onFill: fill ? fill.onFill : null,
      extraNote: fill ? fill.extraNote : null,
      phase: null,
      sending: false,
      token: 0,
      objectUrl: null,
      prompt: null,
      commands: null,
      lineText: "",
      providerId: "",
      picture: null,
    };
    controllers.add(ctl);
    button.addEventListener("click", function () {
      openConfirm(ctl);
    });
    // A picture's own button sits in the card's row of buttons (parcel 3); a finding's gets a row of its own.
    if (fill && fill.buttonHost) fill.buttonHost.appendChild(button);
    else host.appendChild(el("p", { class: "latex-pdf-draft-row" }, [button]));
    host.appendChild(panel);
    return ctl;
  }

  /**
   * Roadmap 2.4d: the "Draft with AI" button inside a picture's own box. It
   * opens the SAME confirm view as a finding's Draft button (nothing is sent
   * until Send, the exact text and the one picture are shown), but a draft that
   * passes the page's text check is handed to `spec.onFill(altText)` for the
   * person to edit and confirm, instead of showing a line to copy.
   *
   * @param {HTMLElement} host - where the button and its panel go
   * @param {{line:number, base:string, getContext:function, label:string,
   *          onFill:function(string):void, extraNote:function():string,
   *          buttonHost:(HTMLElement|undefined)}} spec
   *   `buttonHost`, when given, is the row the button goes into (the panel still goes into `host`).
   *   `base` must be unique per picture; a controller left from an earlier draw
   *   with the same base is closed and forgotten first.
   * @returns {HTMLElement|null} the button
   */
  function attachAlt(host, spec) {
    const D = drafts();
    if (!D) return null;
    forget(spec.base);
    const ctl = addController(host, D.KIND.ALT, { rule: D.RULE.ALT_TEXT, line: spec.line }, spec.getContext, spec.base, spec.label, {
      onFill: spec.onFill,
      extraNote: spec.extraNote,
      buttonHost: spec.buttonHost || null,
    });
    return ctl.button;
  }

  /** Closes and drops the controller made for `base`, if any. Moves no focus. */
  function forget(base) {
    controllers.forEach(function (ctl) {
      if (ctl.base !== base) return;
      closePanel(ctl, { focus: false });
      controllers.delete(ctl);
    });
  }

  function releaseUrl(ctl) {
    if (ctl.objectUrl) URL.revokeObjectURL(ctl.objectUrl);
    ctl.objectUrl = null;
  }

  function closePanel(ctl, options) {
    ctl.token += 1; // a late answer for this panel is dropped
    if (ctl.sending && embed && typeof embed.cancelStreaming === "function") {
      try {
        embed.cancelStreaming("The person closed the panel");
      } catch (error) {
        logWarn("Could not cancel the request", error);
      }
    }
    ctl.sending = false;
    ctl.phase = null;
    ctl.li.removeAttribute("aria-busy");
    releaseUrl(ctl);
    ctl.panel.replaceChildren();
    ctl.panel.hidden = true;
    ctl.button.setAttribute("aria-expanded", "false");
    if (!options || options.focus !== false) ctl.button.focus();
  }

  function newHeading(ctl, text) {
    return el("h4", { id: ctl.base + "-heading", tabindex: "-1", text: text });
  }

  // ── The confirm view ──────────────────────────────────────────────────────
  function openConfirm(ctl) {
    const D = drafts();
    if (ctl.sending) return;
    if (ctl.phase) {
      // Already open: put the person back at its heading rather than build a second one.
      const heading = document.getElementById(ctl.base + "-heading");
      if (heading) heading.focus();
      return;
    }
    const ctx = ctl.getContext();
    const line = ctl.finding.line;
    const snippet = D.snippet(ctx.texText, line);
    if (!snippet) {
      toastWarning("This page could not find line " + line + " in your file, so it cannot draft for it. Choose the file again and press Check file.");
      return;
    }

    const providerId = activeProvider();
    const problem = providerProblem(providerId);
    if (problem) {
      toastWarning(problem);
      return;
    }
    const models = eligibleModels(providerId, ctl.kind);
    if (models.length === 0) {
      toastWarning(
        ctl.kind === D.KIND.ALT
          ? providerLabel(providerId) + " has no model this page can use to look at a picture, so it cannot draft alt text. Choose the other provider on the Set Up page, or write the alt text yourself."
          : providerLabel(providerId) + " has no model this page can use, so it cannot draft a heading level. Choose the other provider on the Set Up page, or decide the level yourself.",
      );
      return;
    }

    ctl.lineText = snippet.lineText;
    ctl.providerId = providerId;
    ctl.commands = D.headingCommands(ctx.texText);
    // Alt drafts also send the document's own context (D-61, step 6d); heading drafts keep the 5-line snippet.
    const promptInput = { snippet: snippet, line: line, commands: ctl.commands };
    if (ctl.kind === D.KIND.ALT) {
      const built = D.buildContext(ctx.texText, line);
      promptInput.promptSet = "altContext";
      promptInput.context = built ? built.text : "";
    }
    ctl.prompt = D.buildPrompt(ctl.kind, promptInput);
    ctl.picture = null;
    if (ctl.kind === D.KIND.ALT) ctl.picture = ctx.pictureFor(line);

    ctl.phase = PHASE.CONFIRM;
    ctl.button.setAttribute("aria-expanded", "true");
    const panel = ctl.panel;
    panel.replaceChildren();
    panel.hidden = false;
    // A picture's own button (2.4d) gets the plan's heading; a finding's own Draft button keeps its line number.
    panel.appendChild(
      newHeading(ctl, ctl.kind === D.KIND.HEADING ? "Draft a heading level for line " + line : ctl.onFill ? "Draft alt text with AI: check what will be sent" : "Draft alt text for line " + line),
    );

    // A picture the page cannot send: say so, offer no Send.
    // A finding's own alt text button (no onFill) is left only on a rule 12 finding that has no picture card, so
    // the page never has the picture for it: it says why and offers no Send (D-71, D-72). Only a picture's own
    // Draft with AI button (onFill) goes on to send.
    const noPicture = ctl.kind === D.KIND.ALT ? pictureProblem(ctl.picture) || (ctl.onFill ? "" : UNPLACED_PICTURE) : "";
    if (noPicture) {
      panel.appendChild(el("p", { text: noPicture }));
      const row = el("p", { class: "latex-pdf-draft-actions" }, [el("button", { type: "button", id: ctl.base + "-cancel", text: "Close" })]);
      panel.appendChild(row);
      row.firstChild.addEventListener("click", function () {
        closePanel(ctl);
      });
      focusHeading(ctl);
      return;
    }

    panel.appendChild(
      el("p", {
        text:
          "Nothing has been sent yet. When you press Send, this page sends the text below to " +
          providerLabel(providerId) +
          "." +
          (ctl.kind === D.KIND.ALT ? " For alt text, that includes your document's title, headings, the caption and nearby paragraphs, and the picture below." : "") +
          " " +
          COST_NOTE[providerId],
      }),
    );
    panel.appendChild(el("p", { class: "latex-pdf-draft-warning" }, [el("strong", { text: "Warning: " }), EXAM_WARNING]));
    const extra = ctl.extraNote ? ctl.extraNote() : "";
    if (extra) panel.appendChild(el("p", { class: "latex-pdf-help", text: extra }));

    // The model list is built first because both Send buttons read it.
    const modelId = partId(ctl, "model");
    const select = el("select", { id: modelId });
    models.forEach(function (m) {
      select.appendChild(el("option", { value: m.id, text: m.name }));
    });
    const preferred = preselectedModelId(providerId, models);
    if (preferred) select.value = preferred;

    // Send and Cancel sit at the top (so Send is on screen when the panel opens) and again at the end
    // (so a person who has read it all need not go back up). The first pair keeps the plain ids.
    function actionRow(suffix) {
      const send = el("button", { type: "button", id: ctl.base + "-send" + suffix, text: "Send" });
      const cancel = el("button", { type: "button", id: ctl.base + "-cancel" + suffix, text: "Cancel" });
      send.addEventListener("click", function () {
        sendRequest(ctl, select);
      });
      cancel.addEventListener("click", function () {
        closePanel(ctl);
      });
      return el("p", { class: "latex-pdf-draft-actions" }, [send, cancel]);
    }
    panel.appendChild(actionRow(""));
    panel.appendChild(el("p", { id: ctl.base + "-status", class: "latex-pdf-help" }));

    // The picture, then what comes from the person's own file, then the standing instruction folded away (D-67).
    if (ctl.picture && ctl.picture.bytes) {
      const blob = new Blob([ctl.picture.bytes], { type: PICTURE_MIME[extensionOf(ctl.picture.name)] || "application/octet-stream" });
      ctl.objectUrl = URL.createObjectURL(blob);
      panel.appendChild(el("h5", { text: "The picture" }));
      panel.appendChild(
        el("p", { class: "latex-pdf-help" }, [el("strong", { text: ctl.picture.name }), ", " + window.LatexPdfUtils.formatBytes(ctl.picture.bytes.length) + (ctl.picture.bytes.length > COMPRESSION_THRESHOLD_BYTES ? ". It is made smaller before it is sent." : ".")]),
      );
      panel.appendChild(el("img", { class: "latex-pdf-draft-picture", src: ctl.objectUrl, alt: "The picture " + ctl.picture.name + " as it will be sent, shown so you can check it" }));
    }
    panel.appendChild(el("h5", { text: "From your file" }));
    panel.appendChild(window.LatexPdfUtils.latexBox(ctl.prompt.fromFile, { id: ctl.base + "-prompt" }));
    panel.appendChild(
      el("details", { id: ctl.base + "-instruction", class: "latex-pdf-fold" }, [
        el("summary", { text: "The instruction sent with it (the same for every " + (ctl.kind === D.KIND.ALT ? "picture" : "heading") + ")" }),
        el("pre", { id: ctl.base + "-prompt-instruction", class: "latex-pdf-context", text: ctl.prompt.instruction }),
      ]),
    );

    panel.appendChild(el("label", { for: modelId, text: "Model (" + providerLabel(providerId) + ")" }));
    panel.appendChild(select);
    panel.appendChild(actionRow("-2"));
    focusHeading(ctl);
    // Focus on the heading brings the heading into view, which can leave Send just below the window.
    // Bring Send into view too (it is a few lines below the heading), without moving focus.
    const firstSend = document.getElementById(ctl.base + "-send");
    if (firstSend && typeof firstSend.scrollIntoView === "function") firstSend.scrollIntoView({ block: "nearest", behavior: "instant" });
  }

  function partId(ctl, part) {
    return ctl.base + "-" + part;
  }

  function extensionOf(name) {
    return window.LatexPdfUtils.extensionOf(name);
  }

  function focusHeading(ctl) {
    const heading = document.getElementById(ctl.base + "-heading");
    if (heading) heading.focus();
  }

  const UNPLACED_PICTURE = "This page can't tell which file this picture is, so it can't send it. Write the alt text yourself.";

  /** Why no picture can be sent for this finding, or "". D-52. */
  function pictureProblem(picture) {
    if (!picture) return "Add the picture first, so the model can see it. Add it under Pictures, then press the Draft button again.";
    if (picture.unresolved) return UNPLACED_PICTURE;
    const ext = extensionOf(picture.name);
    if (ext === "pdf") return "This picture is a PDF, and this page can't show a PDF to a model. Add a PNG or JPEG copy to get a draft, or write the alt text yourself.";
    if (!PICTURE_MIME[ext]) return "This page can only show a PNG or JPEG picture to a model. Write the alt text yourself.";
    return "";
  }

  // ── Sending ───────────────────────────────────────────────────────────────
  async function sendRequest(ctl, select) {
    const D = drafts();
    if (ctl.sending || ctl.phase !== PHASE.CONFIRM) return; // one press, one request
    const modelId = select.value;
    const token = ++ctl.token;
    ctl.sending = true;
    ctl.phase = PHASE.SENDING;
    ctl.li.setAttribute("aria-busy", "true");
    // Both Send buttons (top and bottom) are busy together; neither is ever disabled, so focus stays where it was.
    const sends = [document.getElementById(ctl.base + "-send"), document.getElementById(ctl.base + "-send-2")].filter(Boolean);
    sends.forEach(function (button) {
      button.setAttribute("aria-busy", "true");
    });
    const status = document.getElementById(ctl.base + "-status");
    if (status) status.textContent = "Asking the model for a draft. This usually takes a few seconds.";
    // The one voice for this event (UX-PLAN.md § 5). The status line above is a plain paragraph, not a live
    // region, and no toast fires on a press, so this is not a second announcement. Past the re-entry guard,
    // so three quick presses announce once.
    say("Asking the model for a draft.");

    let replyText = "";
    let finishReason = null;
    let failure = "";
    let instance = null;
    try {
      instance = getEmbed(modelId);
      instance.setModel(modelId);
      instance.setSystemPrompt(ctl.prompt.system);
      if (typeof instance.clearFile === "function") instance.clearFile();
      if (ctl.kind === D.KIND.ALT) {
        const type = PICTURE_MIME[extensionOf(ctl.picture.name)];
        await instance.attachFile(new File([ctl.picture.bytes], ctl.picture.name, { type: type }));
      }
      const response = await instance.sendStreamingRequest({ userPrompt: ctl.prompt.user });
      replyText = response && typeof response.text === "string" ? response.text : "";
      finishReason = response ? response.finishReason : null;
    } catch (error) {
      logError("The request failed", error);
      failure = describeFailure(error, ctl.providerId);
      if (failure === "") failure = null;
    } finally {
      try {
        if (instance && typeof instance.clearFile === "function") instance.clearFile();
      } catch (error) {
        logWarn("Could not clear the attached picture", error);
      }
    }

    if (token !== ctl.token) return; // the panel was closed meanwhile
    ctl.sending = false;
    ctl.li.removeAttribute("aria-busy");
    sends.forEach(function (button) {
      button.removeAttribute("aria-busy");
    });
    ctl.phase = PHASE.CONFIRM;
    if (status) status.textContent = "";

    if (failure !== "") {
      if (failure !== null) toastError(failure);
      return;
    }
    if (finishReason === "length") {
      toastWarning("The model stopped before it finished, so there's no draft. Press Send again, or choose another model.");
      return;
    }

    const commands = ctl.commands;
    const parsed = D.parseReply(ctl.kind, replyText, commands.length);
    if (!parsed.ok) {
      toastWarning("This page couldn't use the model's answer: " + reasonWords(parsed.reason) + ". There's no draft. Press Send again, choose another model, or write it yourself.");
      return;
    }
    const result = ctl.kind === D.KIND.HEADING ? D.headingDraft(ctl.lineText, parsed, commands) : D.altDraft(ctl.lineText, parsed.alt);
    if (result.status === "refused") {
      toastWarning("The model's answer would have changed your wording or maths, so this page doesn't show it. Press Send again, or write it yourself.");
      return;
    }
    if (ctl.kind === D.KIND.ALT) {
      // Only a picture's own box reaches here (D-72). 2.4d: the draft goes into the box for the person to edit. It counts
      // for nothing until they press "Use this alt text". One announcement, after focus has moved.
      const line = ctl.finding.line;
      closePanel(ctl, { focus: false });
      ctl.onFill(result.alt);
      say("Draft ready for line " + line + ". It is in the box for you to edit.");
      return;
    }
    showDraft(ctl, parsed, result);
  }

  // ── The draft view ────────────────────────────────────────────────────────
  function describeAnswer(ctl, parsed, result) {
    if (result.status === "not-heading") return "The model thinks this line is not a heading. No change is suggested.";
    return "The model thinks this line is a heading, at level " + parsed.level + " (\\" + result.command + ").";
  }

  function showDraft(ctl, parsed, result) {
    const D = drafts();
    const line = ctl.finding.line;
    ctl.phase = PHASE.DRAFT;
    releaseUrl(ctl);
    const panel = ctl.panel;
    panel.replaceChildren();
    panel.appendChild(newHeading(ctl, "Draft for line " + line));
    panel.appendChild(el("p", { id: ctl.base + "-answer", text: describeAnswer(ctl, parsed, result) }));

    const lineArea = el("div", { id: ctl.base + "-linearea" });
    const copy = el("button", { type: "button", id: ctl.base + "-copy", text: "Copy the corrected line" });
    let currentLine = "";

    function paintLine(next) {
      lineArea.replaceChildren();
      currentLine = "";
      if (next.status === "line") {
        currentLine = next.line;
        lineArea.appendChild(el("p", { class: "latex-pdf-help", text: "Corrected line " + line + ". Copy it into your file in place of line " + line + ":" }));
        lineArea.appendChild(window.LatexPdfUtils.latexBox(next.line, { id: ctl.base + "-line" }));
        copy.removeAttribute("aria-disabled");
      } else if (next.status === "level-only") {
        lineArea.appendChild(
          el("p", { text: "This page couldn't safely pick out the heading's words from this line, so here is the command only: \\" + next.command + "{...}. Write the line yourself, with your words inside the braces." }),
        );
        copy.setAttribute("aria-disabled", "true");
      } else if (next.status === "not-heading") {
        copy.setAttribute("aria-disabled", "true");
      } else {
        lineArea.appendChild(el("p", { text: next.reason === "empty" ? "Type some alt text to see the corrected line." : "This page can't build a line from this: " + reasonWords(next.reason) + "." }));
        copy.setAttribute("aria-disabled", "true");
      }
    }
    paintLine(result);

    // Edit: the heading level. (The finding's own alt text draft view is gone: D-72.)
    if (parsed.isHeading) {
      const levelId = ctl.base + "-level";
      panel.appendChild(el("label", { for: levelId, text: "Heading level (change it if you like)" }));
      const levelSelect = el("select", { id: levelId });
      ctl.commands.forEach(function (command, index) {
        const option = el("option", { value: String(index + 1), text: "Level " + (index + 1) + ": \\" + command });
        if (index + 1 === parsed.level) option.selected = true;
        levelSelect.appendChild(option);
      });
      levelSelect.addEventListener("change", function () {
        paintLine(D.headingDraft(ctl.lineText, { ok: true, isHeading: true, level: Number(levelSelect.value) }, ctl.commands));
      });
      panel.appendChild(levelSelect);
    }
    panel.appendChild(lineArea);

    const reject = el("button", { type: "button", id: ctl.base + "-reject", text: "Reject this draft" });
    const done = el("button", { type: "button", id: ctl.base + "-done", text: "Close" });
    panel.appendChild(el("p", { class: "latex-pdf-draft-actions" }, [copy, reject, done]));
    copy.addEventListener("click", function () {
      copyLine(currentLine);
    });
    reject.addEventListener("click", function () {
      closePanel(ctl);
    });
    done.addEventListener("click", function () {
      closePanel(ctl);
    });

    say(
      result.status === "not-heading"
        ? "Draft ready for line " + line + ". The model thinks it is not a heading."
        : "Draft ready for line " + line + ". The model thinks it is a level " + parsed.level + " heading.",
    );
    focusHeading(ctl);
  }

  async function copyLine(text) {
    if (!text) {
      toastWarning("There is no corrected line to copy yet.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      say("Corrected line copied.");
    } catch (error) {
      logWarn("Clipboard write failed", error);
      toastWarning("This page couldn't copy the line. Select it and copy it yourself.");
    }
  }

  // ── Resetting ─────────────────────────────────────────────────────────────
  /** Closes every panel without moving focus (a new check has replaced the findings). */
  function reset() {
    controllers.forEach(function (ctl) {
      closePanel(ctl, { focus: false });
    });
    controllers.clear();
  }

  logDebug("Drafts UI loaded");

  return { decorate: decorate, describeFailure: describeFailure, attachAlt: attachAlt, forget: forget, reset: reset, eligibleModels: eligibleModels, preselectedModelId: preselectedModelId, FOUNDRY_DEFAULT_MODEL_ID: FOUNDRY_DEFAULT_MODEL_ID };
})();
