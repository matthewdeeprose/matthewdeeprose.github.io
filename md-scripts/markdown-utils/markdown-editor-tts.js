/**
 * Markdown Editor: Read Aloud and Save as MP3 / WAV for the rendered preview.
 *
 * Reads what is in #output (not the typed Markdown) through the shared
 * TTSController, with the same text preparation as MathPix Convert.
 * Self-starting: the markup is in tools.html and stays hidden until the shared
 * text-to-speech is found.
 */
(function () {
  // Logging configuration
  const LOG_LEVELS = {
    ERROR: 0,
    WARN: 1,
    INFO: 2,
    DEBUG: 3,
  };

  const DEFAULT_LOG_LEVEL = LOG_LEVELS.WARN;
  const ENABLE_ALL_LOGGING = false;
  const DISABLE_ALL_LOGGING = false;

  // Current log level (can be changed at runtime)
  let currentLogLevel = DEFAULT_LOG_LEVEL;

  // Logging utilities
  const Logger = {
    shouldLog: function (level) {
      if (DISABLE_ALL_LOGGING) return false;
      if (ENABLE_ALL_LOGGING) return true;
      return level <= currentLogLevel;
    },

    error: function (message, ...args) {
      if (this.shouldLog(LOG_LEVELS.ERROR)) {
        console.error(message, ...args);
      }
    },

    warn: function (message, ...args) {
      if (this.shouldLog(LOG_LEVELS.WARN)) {
        console.warn(message, ...args);
      }
    },

    info: function (message, ...args) {
      if (this.shouldLog(LOG_LEVELS.INFO)) {
        console.info(message, ...args);
      }
    },

    debug: function (message, ...args) {
      if (this.shouldLog(LOG_LEVELS.DEBUG)) {
        console.log(message, ...args);
      }
    },

    setLevel: function (level) {
      if (level >= LOG_LEVELS.ERROR && level <= LOG_LEVELS.DEBUG) {
        currentLogLevel = level;
        this.info(`Logging level set to: ${Object.keys(LOG_LEVELS)[level]}`);
      } else {
        this.warn(
          `Invalid log level: ${level}. Valid levels are ${LOG_LEVELS.ERROR}-${LOG_LEVELS.DEBUG}`
        );
      }
    },

    getCurrentLevel: function () {
      return currentLogLevel;
    },
  };

  // Where this tool's speech request has got to. TTS is shared by the whole
  // page, so its events are ignored while the phase is "none".
  const PHASES = Object.freeze({
    none: "none",
    preparing: "preparing",
    requested: "requested",
    playing: "playing",
  });

  const BUTTON_STATES = Object.freeze({
    idle: Object.freeze({ label: "Read Aloud", icon: "message" }),
    loading: Object.freeze({ label: "Preparing…", icon: "hourglass" }),
    speaking: Object.freeze({ label: "Stop", icon: "close" }),
    paused: Object.freeze({ label: "Resume", icon: "message" }),
  });

  // Own storage key, so a change made in another tool cannot leave this
  // button's label out of step with the format it saves.
  const AUDIO_FORMAT_KEY = "markdown-editor-tts-export-format";
  const AUDIO_FORMATS = Object.freeze({ mp3: "mp3", wav: "wav" });
  const AUDIO_SAVED_MESSAGE = "Audio file saved.";
  const AUDIO_SAVE_FAILED_PREFIX = "Audio export failed: ";

  const SKIP_SELECTORS = "mathml, asciimath, latex";

  // Page-only parts added around tables, code, diagrams and charts. They are
  // removed before the text is prepared, because the table rewriter would
  // otherwise repeat a sort button's hidden status in every cell. The chart
  // caption repeats the short description.
  const PAGE_ONLY_SELECTORS = [
    ".mdSortableTable-sr-only",
    ".mdSortableTable-sort-icon",
    ".code-copy-button",
    ".mermaid-view-controls",
    ".mermaid-controls",
    ".mermaid-export-controls",
    ".mermaid-description-pointer",
    ".mermaid-fullscreen-status",
    ".chart-view-controls",
    ".chart-controls",
    ".chart-export-controls",
    ".chart-figcaption",
  ].join(", ");

  let elements = null;
  let phase = PHASES.none;
  let buttonState = "idle";
  let requestCount = 0;
  let savingAudio = false;

  function hasPreviewText() {
    return !!elements.output.textContent.trim();
  }

  // Neither control is disabled while it is busy: disabling the focused button
  // drops focus to the page.
  function applyReadyState() {
    const empty = !hasPreviewText();
    elements.speakBtn.disabled = empty && phase === PHASES.none;
    if (savingAudio) return;
    elements.saveBtn.disabled = empty;
    elements.formatBtn.disabled = empty;
  }

  function setButtonState(state) {
    buttonState = state;
    elements.speakLabel.textContent = BUTTON_STATES[state].label;
    elements.speakIcon.setAttribute("data-icon", BUTTON_STATES[state].icon);
    window.refreshIcons?.(elements.speakIcon);
    if (state === "loading") {
      elements.speakBtn.setAttribute("aria-busy", "true");
    } else {
      elements.speakBtn.removeAttribute("aria-busy");
    }
    applyReadyState();
  }

  function release() {
    phase = PHASES.none;
    setButtonState("idle");
  }

  async function getPreparedResult() {
    let target = elements.output.cloneNode(true);
    target.querySelectorAll(PAGE_ONLY_SELECTORS).forEach((el) => el.remove());
    if (window.TTSRewriters?.preparePanelForTts) {
      target = await window.TTSRewriters.preparePanelForTts(target);
    }
    if (window.TTSSemantic?.linearise) {
      const result = window.TTSSemantic.linearise(target, {
        verbosity: window.TTSSemantic.getVerbosity(),
        skipSelectors: SKIP_SELECTORS,
      });
      if (result?.text) return result;
    }
    const plain = (target.innerText || target.textContent || "").trim();
    return plain ? { text: plain, sections: null } : null;
  }

  async function handleSpeakClick() {
    const speech = window.TTSController;
    if (buttonState === "speaking") {
      speech.stop();
      return;
    }
    if (buttonState === "paused") {
      speech.resume();
      return;
    }
    if (phase !== PHASES.none || !hasPreviewText()) return;

    // Stopping first tells whichever tool was speaking that it has ended.
    speech.stop();
    const request = ++requestCount;
    phase = PHASES.preparing;
    if (!window.TTSSreLoader?.isLoaded?.()) setButtonState("loading");

    try {
      const result = await getPreparedResult();
      // Another tool started speaking while the text was being prepared.
      if (request !== requestCount || phase !== PHASES.preparing) return;
      if (!result?.text) {
        release();
        return;
      }
      phase = PHASES.requested;
      if (speech.speak(result) === false) release();
    } catch (error) {
      Logger.error("[Markdown Editor TTS] Read aloud failed", error);
      release();
    }
  }

  function wireSpeechEvents() {
    const bus = window.EmbedEventEmitter;
    if (!bus?.on) {
      Logger.warn("[Markdown Editor TTS] No event emitter; button state is fixed");
      return;
    }

    bus.on("tts:start", () => {
      if (phase === PHASES.none) return;
      const ours =
        phase === PHASES.requested ||
        // Resume on Android and after a neural pause starts the speech again.
        (phase === PHASES.playing && buttonState === "paused");
      if (!ours) {
        // A new start we did not ask for: another tool has taken the voice.
        release();
        return;
      }
      phase = PHASES.playing;
      setButtonState("speaking");
    });

    ["tts:end", "tts:error"].forEach((name) => {
      bus.on(name, () => {
        if (phase === PHASES.requested || phase === PHASES.playing) release();
      });
    });

    bus.on("tts:pause", () => {
      if (phase === PHASES.playing) setButtonState("paused");
    });
    bus.on("tts:resume", () => {
      if (phase === PHASES.playing) setButtonState("speaking");
    });

    // The progress event is page-wide: write only while the export is ours.
    bus.on("tts:exportProgress", (data) => {
      if (!savingAudio || !data) return;
      window.AudioExportProgress?.setExportProgress(
        data.chunk,
        data.totalChunks
      );
    });
  }

  function audioFormat() {
    try {
      const stored = localStorage.getItem(AUDIO_FORMAT_KEY);
      if (stored === AUDIO_FORMATS.mp3 || stored === AUDIO_FORMATS.wav) {
        return stored;
      }
    } catch (error) {
      Logger.debug("[Markdown Editor TTS] Audio format not readable", error);
    }
    return AUDIO_FORMATS.mp3;
  }

  function showAudioFormat(format) {
    const upper = format.toUpperCase();
    elements.saveLabel.textContent = "Save as " + upper;
    elements.formatLabel.textContent = upper;
    elements.formatBtn.setAttribute(
      "aria-label",
      "Change audio format. Currently " + upper + "."
    );
  }

  function announce(message) {
    window.accessibilityHelpers?.announce(message);
  }

  function handleFormatClick() {
    if (savingAudio) return;
    const next =
      audioFormat() === AUDIO_FORMATS.mp3
        ? AUDIO_FORMATS.wav
        : AUDIO_FORMATS.mp3;
    try {
      localStorage.setItem(AUDIO_FORMAT_KEY, next);
    } catch (error) {
      Logger.warn("[Markdown Editor TTS] Audio format not stored", error);
      return;
    }
    showAudioFormat(next);
    announce("Audio format set to " + next.toUpperCase());
  }

  async function handleSaveClick() {
    if (savingAudio || !hasPreviewText()) return;

    const format = audioFormat();
    const exporter =
      format === AUDIO_FORMATS.mp3
        ? window.TTSController.exportMp3
        : window.TTSController.exportWav;
    if (typeof exporter !== "function") {
      window.notifyError?.(
        AUDIO_SAVE_FAILED_PREFIX +
          format.toUpperCase() +
          " export is not available."
      );
      return;
    }

    savingAudio = true;
    elements.saveBtn.setAttribute("aria-busy", "true");
    elements.formatBtn.setAttribute("aria-busy", "true");

    try {
      window.AudioExportProgress?.showExportProgress();
      announce("Generating " + format.toUpperCase() + " audio file…");

      const result = await getPreparedResult();
      if (!result?.text) throw new Error("No text to export");
      await exporter.call(window.TTSController, result);
      window.notifySuccess?.(AUDIO_SAVED_MESSAGE);
    } catch (error) {
      Logger.error("[Markdown Editor TTS] Audio export failed", error);
      window.notifyError?.(
        AUDIO_SAVE_FAILED_PREFIX + (error?.message || "unknown error")
      );
    } finally {
      savingAudio = false;
      elements.saveBtn.removeAttribute("aria-busy");
      elements.formatBtn.removeAttribute("aria-busy");
      window.AudioExportProgress?.hideExportProgress();
      applyReadyState();
    }
  }

  function initialise() {
    if (!window.TTSController?.isAvailable()) {
      Logger.debug("[Markdown Editor TTS] Text-to-speech not available");
      return;
    }

    const byId = (id) => document.getElementById(id);
    const found = {
      output: byId("output"),
      controls: byId("md-tts-controls"),
      speakBtn: byId("md-speak-btn"),
      speakIcon: byId("md-speak-icon"),
      speakLabel: byId("md-speak-label"),
      saveBtn: byId("md-save-audio"),
      saveLabel: byId("md-save-audio-label"),
      formatBtn: byId("md-save-audio-format"),
      formatLabel: byId("md-save-audio-format-label"),
    };
    if (Object.values(found).some((element) => !element)) {
      Logger.warn("[Markdown Editor TTS] Controls missing from the page");
      return;
    }
    elements = found;

    elements.speakBtn.addEventListener("click", handleSpeakClick);
    elements.saveBtn.addEventListener("click", handleSaveClick);
    elements.formatBtn.addEventListener("click", handleFormatClick);
    wireSpeechEvents();

    // The preview is filled, redrawn and emptied from several places.
    new MutationObserver(applyReadyState).observe(elements.output, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    showAudioFormat(audioFormat());
    applyReadyState();
    elements.controls.hidden = false;
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialise);
  } else {
    initialise();
  }
})();
