/**
 * OpenRouter Embed API - Core Foundation (Stage 6)
 *
 * Lightweight embed API for integrating OpenRouter AI into applications
 * without UI dependencies. Includes streaming, file handling, progress
 * indicators, and retry with exponential backoff.
 *
 * @version 6.0.0 (Stage 6 Phase 1 - Retry Integration)
 * @requires window.openRouterClient
 * @requires window.MarkdownEditor
 * @requires window.notifySuccess, window.notifyError, etc.
 * @requires window.EmbedRetryHandler (optional - for retry support)
 */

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
    console.error(`[OpenRouterEmbed] ${message}`, ...args);
}

function logWarn(message, ...args) {
  if (shouldLog(LOG_LEVELS.WARN))
    console.warn(`[OpenRouterEmbed] ${message}`, ...args);
}

function logInfo(message, ...args) {
  if (shouldLog(LOG_LEVELS.INFO))
    console.log(`[OpenRouterEmbed] ${message}`, ...args);
}

function logDebug(message, ...args) {
  if (shouldLog(LOG_LEVELS.DEBUG))
    console.log(`[OpenRouterEmbed] ${message}`, ...args);
}

// ============================================================================
// SHARED RENDERER (MarkdownRenderCore) SETTINGS
// ============================================================================

// Off switch: localStorage["embed-render-core"] === "0" keeps the embed's own
// markdown-it route (the route that ran before MRC-117).
const RENDER_CORE_SWITCH_KEY = "embed-render-core";
const RENDER_CORE_OFF_VALUE = "0";

// The core's named options set to what the embed's own markdown-it does, so the
// HTML is the same as before (parity, not improvement). supSub stays false.
const RENDER_CORE_OPTIONS = Object.freeze({
  anchorStyle: "none",
  html: true,
  breaks: true,
  linkify: true,
  typographer: true,
  highlight: false,
  supSub: false,
  taskListStyle: "plain",
  tables: "plain",
  diagrams: false,
  images: "plain",
  plugins: false,
  attrs: false,
});

// ============================================================================
// DEFAULT CONFIGURATION
// ============================================================================

const DEFAULT_CONFIG = {
  model: "anthropic/claude-haiku-4.5",
  systemPrompt: null,
  temperature: 0.7,
  max_tokens: 2000,
  top_p: 1.0,
  frequency_penalty: 0,
  presence_penalty: 0,
  showNotifications: true,
  enableLogging: true,
  logLevel: "WARN",
  // Phase 3: Request Control & Accessibility
  respectReducedMotion: true, // Auto-fallback to non-streaming when reduced motion preferred
  allowCancellation: true, // Enable request cancellation support
  // Stage 6 Phase 1: Retry with Exponential Backoff
  retry: {
    enabled: false, // Disabled by default - opt-in for reliability
    maxRetries: 3,
    initialDelay: 1000,
    maxDelay: 30000,
    backoffMultiplier: 2,
    jitter: true,
    retryableStatuses: [408, 429, 500, 502, 503, 504],
    retryableErrors: [
      "ETIMEDOUT",
      "ECONNRESET",
      "ECONNREFUSED",
      "NETWORK_ERROR",
    ],
    onRetry: null, // Callback: (attempt, delay, error) => void
  },
  // Stage 6 Phase 4: Request Debouncing/Throttling
  throttle: {
    debounceDelay: 0, // Debounce delay in ms (0 = disabled)
    throttleInterval: 0, // Min time between requests in ms (0 = disabled)
    maxConcurrent: 1, // Max concurrent requests
    onThrottled: null, // Callback: (waitTime, reason) => boolean
  },
  // Stage 6 Phase 5: Response Caching
  cache: {
    enabled: false, // Disabled by default (opt-in for cost savings)
    maxEntries: 100, // Maximum cached responses
    ttl: 3600000, // Time-to-live in ms (1 hour)
    keyGenerator: null, // Custom key generator: (request) => string
    storage: "memory", // 'memory' or 'sessionStorage'
    excludeModels: [], // Models to never cache
    onCacheHit: null, // Callback: (key, response) => void
    onCacheMiss: null, // Callback: (key) => void
  },
  // Stage 6 Phase 6: Request Preprocessing
  preprocess: {
    enabled: false, // Disabled by default (opt-in)
    processors: [], // Array of {name, processor, priority} to auto-register
  },
  // Stage 6 Phase 7: Request Queue
  queue: {
    enabled: false, // Disabled by default (opt-in)
    maxSize: 50, // Maximum queue size
    concurrency: 1, // Concurrent requests
    defaultPriority: "normal", // 'critical' | 'high' | 'normal' | 'low'
    onQueueChange: null, // Callback: (queueLength) => void
  },
  // Stage 6 Phase 8: Health Monitoring
  health: {
    enabled: false, // Disabled by default (opt-in)
    checkInterval: 30000, // Health check interval (ms)
    timeout: 5000, // Health check timeout (ms)
    unhealthyThreshold: 3, // Consecutive failures before unhealthy
    onStatusChange: null, // Callback: (status) => void
  },
  // Reasoning / Extended Thinking
  // Supports OpenRouter reasoning parameter for models that advertise the
  // "reasoning" capability.  Disabled by default — opt-in only.
  //
  // Usage examples:
  //   reasoning: { enabled: true }                        — adaptive (recommended for Claude 4.6 Opus)
  //   reasoning: { enabled: true, effort: 'high' }        — effort-based (older reasoning models)
  //   reasoning: { enabled: true, max_tokens: 10000 }     — budget-based (explicit token budget)
  reasoning: {
    enabled: false, // Disabled by default (opt-in)
    effort: null, // 'minimal' | 'low' | 'medium' | 'high' | null (null = adaptive/model default)
    max_tokens: null, // Explicit reasoning token budget (null = let model/provider decide)
  },
  // Send reasoning OFF explicitly (PB-5b, 27 September 2026). `reasoning.enabled
  // false` above means "send no reasoning field", which leaves the choice to the
  // model: anthropic/claude-sonnet-5 reasoned on 5 of 6 alt-text cells with the
  // field absent (PB-4). When TRUE, and reasoning is not enabled, buildOptions
  // forwards exactly { enabled: false } and the OpenRouter provider sends it.
  // Default false, so every existing embed's request is byte-identical. May be
  // set in config or on the instance (embed.sendReasoningOff = true) before a
  // send. The alt-text cloud adapter sets it for OpenRouter sends only.
  sendReasoningOff: false,
  // Stage 2 Task 2.2: Provider configuration map.
  // Keyed by provider id; each value is a free-form config object the provider's
  // adapter reads at request time. Default is empty — providers configure
  // themselves on-demand via embed.configureProvider() or the `providers`
  // constructor option.
  //
  // Current shape per provider:
  //   azure-openai: { proxyUrl: string (required), userToken?: string }
  //
  // OpenRouter is intentionally absent — its API key is read from localStorage
  // by window.openRouterClient and is not plumbed through this map.
  providers: {},
};

// ============================================================================
// FILE UTILITIES
// ============================================================================

// Note: EmbedFileUtils will be loaded from openrouter-embed-file.js
// and available as window.EmbedFileUtils
// File attachment support added in Stage 2

// ============================================================================
// OPENROUTER EMBED CLASS
// ============================================================================

class OpenRouterEmbed {
  /**
   * Create a new OpenRouter Embed instance
   *
   * @param {Object} config - Configuration object
   * @param {string} config.containerId - Required: DOM container ID
   * @param {string} [config.model] - AI model to use
   * @param {string} [config.systemPrompt] - System prompt (null = none)
   * @param {number} [config.temperature] - Temperature (0-1)
   * @param {number} [config.max_tokens] - Max response tokens
   * @param {number} [config.top_p] - Top-p sampling
   * @param {boolean} [config.showNotifications] - Show toast notifications
   * @param {boolean} [config.enableLogging] - Enable console logging
   * @param {string} [config.logLevel] - Log level (ERROR/WARN/INFO/DEBUG)
   * @param {boolean} [config.announceContainer=true] - Make the output
   *   container an aria-live region. Pass FALSE for streamed long-form output:
   *   a live region re-reads its whole contents on every mutation, so streaming
   *   into one makes a screen reader read the entire growing response on every
   *   token. See _applyContainerLiveRegion().
   */
  constructor(config) {
    logInfo("Initialising OpenRouter Embed API...");

    // Validate configuration
    this.validateConfig(config);

    // Merge with defaults
    this.config = { ...DEFAULT_CONFIG, ...config };

    // Store configuration
    this.containerId = config.containerId;
    this.model = this.config.model;
    this.systemPrompt = this.config.systemPrompt;
    this.temperature = this.config.temperature;
    this.max_tokens = this.config.max_tokens;
    this.top_p = this.config.top_p;
    this.frequency_penalty = this.config.frequency_penalty;
    this.presence_penalty = this.config.presence_penalty;
    this.showNotifications = this.config.showNotifications;
    this.enableLogging = this.config.enableLogging;

    // Reasoning / Extended Thinking configuration
    this._reasoningConfig = {
      ...DEFAULT_CONFIG.reasoning,
      ...(config.reasoning || {}),
    };
    // PB-5b: explicit reasoning-off opt-in (see DEFAULT_CONFIG.sendReasoningOff).
    this.sendReasoningOff = this.config.sendReasoningOff === true;

    // Get container reference
    this.container = document.getElementById(this.containerId);
    if (!this.container) {
      throw new Error(
        `Container with ID "${this.containerId}" not found in DOM`,
      );
    }

    // Make the output container a live region, unless the host opts out.
    this._applyContainerLiveRegion();

    // Component references
    this.client = window.openRouterClient;
    // Stage 1 Task 1.3: Provider resolution is per-request via
    // OpenRouterEmbed.getProvider() — no cached field. The lookup module
    // (providers/_lookup.js) is responsible for prefix → provider dispatch.
    this.markdown = window.MarkdownEditor;
    this.notifications = {
      success: window.notifySuccess,
      error: window.notifyError,
      warning: window.notifyWarning,
      info: window.notifyInfo,
    };
    this.resultsManager = window.uiController?.resultsManager;

    // Validate component availability
    this.validateComponents();

    // State management
    this.processing = false;
    this.lastResponse = null;
    // Scrubbed snapshot of the most recent shaped wire request (no credential).
    // Populated in buildOptions(); surfaced via getLastWireRequest().
    this._lastWireRequest = null;
    this.lastError = null;
    this._executingQueuedRequest = false;

    // Per-stream promise tracking for concurrent queue support
    this._streamPromises = new Map();

    // File handling state (Stage 2)
    this.currentFile = null;
    this.currentFileBase64 = null;
    this.currentFileAnalysis = null;

    // File utilities (load lazily if not available)
    this.fileUtils = null;
    if (window.EmbedFileUtils) {
      // Pass compression configuration to file utilities
      const fileUtilsConfig = {
        compression: {
          ENABLED: config.enableCompression !== false, // Default true
          SIZE_THRESHOLD: config.compressionThreshold || 200 * 1024, // 200KB
          MAX_WIDTH: config.compressionMaxWidth || 1200,
          MAX_HEIGHT: config.compressionMaxHeight || 900,
          QUALITY: config.compressionQuality || 0.7,
        },
      };

      this.fileUtils = new window.EmbedFileUtils(fileUtilsConfig);
      logDebug("File utilities initialised", {
        compressionEnabled: fileUtilsConfig.compression.ENABLED,
      });
    } else {
      logWarn("EmbedFileUtils not available - file attachment disabled");
    }

    // Streaming state (Stage 3)
    this.isStreaming = false;
    this.streamAbortController = null;
    this.streamBuffer = "";
    this._streamErrorFinalised = false;
    this._contentStreamed = false;
    this.currentStreamId = null;
    this.streamCancelled = false; // Track user-initiated cancellations

    // Screen reader announcement throttling (accessibility improvement)
    this.lastScreenReaderAnnouncement = 0;
    this.screenReaderAnnouncementInterval = 5000; // 5 seconds minimum between streaming updates

    // Throttling for chunk processing
    this.lastRenderTime = 0;
    this.chunkCounter = 0;
    this.streamContentElement = null;

    // Streaming callbacks
    this.streamingCallbacks = {
      onChunk: null,
      onComplete: null,
      onError: null,
      onProgress: null,
    };

    // Promise resolution for streaming (Issue #1 fix)
    this.streamCompletionPromise = null;
    this.resolveStreamCompletion = null;
    this.rejectStreamCompletion = null;

    // Progress indicator configuration (Stage 4 Phase 1)
    this.showStreamingProgress = config.showStreamingProgress !== false;
    this.progressStyle = config.progressStyle || "detailed"; // 'minimal' or 'detailed'
    this.progressIndicatorPosition = config.progressIndicatorPosition || "top"; // 'top', 'bottom', 'inline'
    this.progressIndicator = null; // Will be initialised when needed

    // Phase 3: Request Control & Accessibility configuration
    this.respectReducedMotion = config.respectReducedMotion !== false; // Default true
    this.allowCancellation = config.allowCancellation !== false; // Default true
    this._requestAbortController = null; // Generic abort controller for non-streaming requests
    this._reducedMotionFallbackActive = false; // Track when reduced motion fallback is in use

    // Phase 4: Debug data collection
    this._debugMode = false;
    this._lastRequestDebug = null;
    this._currentRequestTiming = null;

    // Stage 6 Phase 1: Retry handler integration
    this._retryHandler = null;
    this._retryConfig = { ...DEFAULT_CONFIG.retry, ...config.retry };

    if (this._retryConfig.enabled && window.EmbedRetryHandlerClass) {
      this._retryHandler = new window.EmbedRetryHandlerClass(this._retryConfig);
      logInfo("Retry handler initialised", {
        maxRetries: this._retryConfig.maxRetries,
        initialDelay: this._retryConfig.initialDelay,
      });
    } else if (this._retryConfig.enabled && !window.EmbedRetryHandlerClass) {
      logWarn(
        "Retry enabled but EmbedRetryHandlerClass not available. Load openrouter-embed-retry.js first.",
      );
    }

    // Stage 2 Task 2.2: Provider configuration map (in-memory only — Set Up
    // tool handles persistence at Stage 3). Initialise empty; route any
    // constructor-supplied entries through configureProvider() so malformed
    // configs fail fast at construction.
    this._providerConfigs = {};
    if (config.providers && typeof config.providers === "object") {
      for (const [providerId, providerCfg] of Object.entries(config.providers)) {
        // configureProvider() validates and throws on malformed config; this
        // surfaces problems at construction time rather than at first request.
        this.configureProvider(providerId, providerCfg);
      }
    }

    // Stage 6 Phase 2: Event emitter integration
    this._eventEmitter = null;
    if (window.EmbedEventEmitterClass) {
      this._eventEmitter = new window.EmbedEventEmitterClass();
      logInfo("Event emitter initialised");
    } else {
      logDebug("EmbedEventEmitterClass not available - events disabled");
    }

    // Stage 6 Phase 3: Post-processor integration
    this._postProcessor = null;
    if (window.EmbedPostProcessorClass) {
      this._postProcessor = new window.EmbedPostProcessorClass();
      logInfo("Post-processor initialised");
    } else {
      logDebug(
        "EmbedPostProcessorClass not available - post-processing disabled",
      );
    }

    // Stage 6 Phase 4: Throttle handler integration
    this._throttleHandler = null;
    this._throttleConfig = { ...DEFAULT_CONFIG.throttle, ...config.throttle };
    this._currentThrottleRequestId = null;

    if (window.EmbedThrottleClass) {
      this._throttleHandler = new window.EmbedThrottleClass(
        this._throttleConfig,
      );

      // Connect event emitter if available
      if (this._eventEmitter) {
        this._throttleHandler._emitEvent = (event, data) => {
          this._emitEvent(event, data);
        };
      }

      logInfo("Throttle handler initialised", {
        debounceDelay: this._throttleConfig.debounceDelay,
        throttleInterval: this._throttleConfig.throttleInterval,
        maxConcurrent: this._throttleConfig.maxConcurrent,
      });
    } else {
      logDebug("EmbedThrottleClass not available - throttling disabled");
    }

    // Stage 6 Phase 5: Cache handler integration
    this._cacheHandler = null;
    this._cacheConfig = { ...DEFAULT_CONFIG.cache, ...config.cache };

    if (this._cacheConfig.enabled && window.EmbedCacheClass) {
      this._cacheHandler = new window.EmbedCacheClass(this._cacheConfig);

      // Connect event emitter if available
      if (this._eventEmitter) {
        this._cacheHandler._emitEvent = (event, data) => {
          this._emitEvent(event, data);
        };
      }

      logInfo("Cache handler initialised", {
        maxEntries: this._cacheConfig.maxEntries,
        ttl: this._cacheConfig.ttl,
      });
    } else if (this._cacheConfig.enabled && !window.EmbedCacheClass) {
      logWarn(
        "Cache enabled but EmbedCacheClass not available. Load openrouter-embed-cache.js first.",
      );
    } else {
      logDebug("EmbedCacheClass not available or cache disabled");
    }

    // Stage 6 Phase 6: Preprocessor integration
    this._preProcessor = null;
    this._preprocessConfig = {
      ...DEFAULT_CONFIG.preprocess,
      ...config.preprocess,
    };

    if (window.EmbedPreProcessorClass) {
      this._preProcessor = new window.EmbedPreProcessorClass();

      // Auto-register configured processors
      if (this._preprocessConfig.processors?.length > 0) {
        for (const proc of this._preprocessConfig.processors) {
          try {
            this._preProcessor.add(proc.name, proc.processor, {
              priority: proc.priority || 100,
              enabled: proc.enabled !== false,
            });
          } catch (e) {
            logWarn(`Failed to register preprocessor '${proc.name}':`, e);
          }
        }
      }

      logInfo("Preprocessor initialised", {
        enabled: this._preprocessConfig.enabled,
        processorCount: this._preProcessor.getProcessorNames().length,
      });
    } else {
      logDebug("EmbedPreProcessorClass not available - preprocessing disabled");
    }

    // Stage 6 Phase 7: Queue handler integration
    this._queueHandler = null;
    this._queueConfig = { ...DEFAULT_CONFIG.queue, ...config.queue };

    if (window.EmbedQueueClass) {
      this._queueHandler = new window.EmbedQueueClass(this._queueConfig);

      // Connect event emitter if available
      if (this._eventEmitter) {
        this._queueHandler._emitEvent = (event, data) => {
          this._emitEvent(event, data);
        };
      }

      // Set executor to use our sendRequest method
      this._queueHandler.setExecutor(async (request) => {
        return await this._executeQueuedRequest(request);
      });

      logInfo("Queue handler initialised", {
        enabled: this._queueConfig.enabled,
        maxSize: this._queueConfig.maxSize,
        concurrency: this._queueConfig.concurrency,
      });
    } else {
      logDebug("EmbedQueueClass not available - queue disabled");
    }

    // Stage 6 Phase 8: Health monitor integration
    this._healthMonitor = null;
    this._healthConfig = { ...DEFAULT_CONFIG.health, ...config.health };

    if (window.EmbedHealthMonitorClass) {
      this._healthMonitor = new window.EmbedHealthMonitorClass(
        this._healthConfig,
      );

      // Connect event emitter if available
      if (this._eventEmitter) {
        this._healthMonitor._emitEvent = (event, data) => {
          this._emitEvent(event, data);
        };
      }

      // Auto-start if enabled
      if (this._healthConfig.enabled) {
        this._healthMonitor.start();
      }

      logInfo("Health monitor initialised", {
        enabled: this._healthConfig.enabled,
        checkInterval: this._healthConfig.checkInterval,
      });
    } else {
      logDebug(
        "EmbedHealthMonitorClass not available - health monitoring disabled",
      );
    }

    logInfo("OpenRouter Embed API initialised successfully", {
      containerId: this.containerId,
      model: this.model,
      hasSystemPrompt: !!this.systemPrompt,
      hasFileUtils: !!this.fileUtils,
      streamingEnabled: true,
      respectReducedMotion: this.respectReducedMotion,
      allowCancellation: this.allowCancellation,
      retryEnabled: this._retryConfig.enabled && !!this._retryHandler,
      eventsEnabled: !!this._eventEmitter,
      postProcessorEnabled: !!this._postProcessor,
      throttleEnabled: !!this._throttleHandler,
      cacheEnabled: this._cacheConfig.enabled && !!this._cacheHandler,
      queueEnabled: this._queueConfig.enabled && !!this._queueHandler,
      healthEnabled: this._healthConfig.enabled && !!this._healthMonitor,
    });
  }

  // ==========================================================================
  // VALIDATION METHODS
  // ==========================================================================

  /**
   * Validate configuration object
   * @param {Object} config - Configuration to validate
   * @throws {Error} If configuration is invalid
   */
  validateConfig(config) {
    if (!config) {
      throw new Error("Configuration object is required");
    }

    if (!config.containerId) {
      throw new Error("containerId is required in configuration");
    }

    if (typeof config.containerId !== "string") {
      throw new Error("containerId must be a string");
    }

    // Validate optional parameters
    if (config.temperature !== undefined) {
      if (
        typeof config.temperature !== "number" ||
        config.temperature < 0 ||
        config.temperature > 2
      ) {
        throw new Error("temperature must be a number between 0 and 2");
      }
    }

    if (config.max_tokens !== undefined) {
      if (typeof config.max_tokens !== "number" || config.max_tokens < 1) {
        throw new Error("max_tokens must be a positive number");
      }
    }

    if (config.top_p !== undefined) {
      if (
        typeof config.top_p !== "number" ||
        config.top_p < 0 ||
        config.top_p > 1
      ) {
        throw new Error("top_p must be a number between 0 and 1");
      }
    }

    if (config.frequency_penalty !== undefined) {
      if (
        typeof config.frequency_penalty !== "number" ||
        config.frequency_penalty < -2 ||
        config.frequency_penalty > 2
      ) {
        throw new Error("frequency_penalty must be a number between -2 and 2");
      }
    }
    if (config.presence_penalty !== undefined) {
      if (
        typeof config.presence_penalty !== "number" ||
        config.presence_penalty < -2 ||
        config.presence_penalty > 2
      ) {
        throw new Error("presence_penalty must be a number between -2 and 2");
      }
    }

    logDebug("Configuration validated successfully");
  }

  /**
   * Validate required components are available
   * @throws {Error} If required components are missing
   */
  validateComponents() {
    if (!this.client) {
      throw new Error(
        "OpenRouter client not available (window.openRouterClient)",
      );
    }

    if (!window.EmbedProviderLookup) {
      throw new Error(
        "Provider lookup not available (window.EmbedProviderLookup). " +
          "Ensure providers/_lookup.js is loaded before " +
          "openrouter-embed-core.js in tools.html.",
      );
    }

    if (
      !window.EmbedProviderRegistry ||
      typeof window.EmbedProviderRegistry.has !== "function" ||
      !window.EmbedProviderRegistry.has("openrouter")
    ) {
      throw new Error(
        "OpenRouter provider not registered with EmbedProviderRegistry. " +
          "Ensure providers/_interface.js and providers/openrouter.js are " +
          "loaded before openrouter-embed-core.js in tools.html.",
      );
    }

    if (!this.markdown) {
      throw new Error(
        "Markdown processor not available (window.MarkdownEditor)",
      );
    }

    if (!this.notifications.success || !this.notifications.error) {
      logWarn(
        "Notification system not fully available, some feedback may be limited",
      );
    }

    logDebug("All required components validated");
  }

  // ==========================================================================
  // PROVIDER RESOLUTION (Stage 1 Task 1.3)
  // ==========================================================================

  /**
   * Resolve a model identifier to a registered provider.
   *
   * Pure function — no instance state. Use this to introspect which
   * provider would handle a given model identifier without constructing
   * an embed instance. Delegates to `window.EmbedProviderLookup.resolve()`.
   *
   * @param {string} modelId - Model identifier (e.g. 'anthropic/claude-3.5-haiku')
   * @returns {Provider|null} The resolved provider, or null if the model's
   *   prefix is a reserved namespace whose provider isn't registered.
   *
   * @example
   *   OpenRouterEmbed.getProvider('anthropic/claude-3.5-haiku')
   *     // → openrouter provider (legacy fallback)
   *   OpenRouterEmbed.getProvider('anthropic-foundry/foo')
   *     // → null (anthropic-foundry not registered; Stage 4 deferred)
   *   OpenRouterEmbed.getProvider('openrouter/anthropic/claude-3.5-haiku')
   *     // → openrouter provider (explicit prefix)
   */
  static getProvider(modelId) {
    if (!window.EmbedProviderLookup) {
      return null;
    }
    return window.EmbedProviderLookup.resolve(modelId);
  }

  /**
   * The provider that would be used for the current model.
   *
   * Returns null if the model's prefix is a reserved namespace whose
   * provider isn't registered. See OpenRouterEmbed.getProvider() for
   * the full lookup rule.
   *
   * @returns {Provider|null}
   */
  get provider() {
    return OpenRouterEmbed.getProvider(this.model);
  }

  // ==========================================================================
  // MESSAGE BUILDING
  // ==========================================================================

  /**
   * Build OpenRouter messages array
   * Handles text-only, image, and PDF content
   * @param {string} userPrompt - User's prompt text
   * @returns {Array} Messages array for OpenRouter API
   */
  buildMessages(userPrompt) {
    logDebug("Building messages array...");

    // Check if file is attached
    if (this.currentFile && this.currentFileBase64) {
      logInfo("Building message with attached file", {
        fileName: this.currentFile.name,
        fileType: this.currentFile.type,
      });

      // allowAudio is opt-in at the validator and defaults to REFUSED, because
      // chat/chat-attach.js calls the same validator and reads anything that is
      // not a PDF as an image. See validateFile's own note.
      const { isImage, isPDF, isAudio } = this.fileUtils.validateFile(
        this.currentFile,
        { allowAudio: true },
      );

      let userMessage;

      if (isImage) {
        // Image message format
        userMessage = this.fileUtils.prepareImageContent(
          this.currentFile,
          this.currentFileBase64,
          userPrompt,
        );
        logDebug("Built image message");
      } else if (isPDF) {
        // PDF message format
        userMessage = this.fileUtils.preparePDFContent(
          this.currentFile,
          this.currentFileBase64,
          userPrompt,
        );
        logDebug("Built PDF message");
      } else if (isAudio) {
        // MODALITY STEP 3 — audio message format.
        //
        // INERT BY DESIGN, AND THAT IS THE DELIVERABLE. This branch is the
        // only route by which an input_audio part reaches the wire through
        // the builder the app actually runs, but nothing can reach it today:
        // every UI path into attachFile is gated upstream by the Image
        // Describer's own acceptedTypes list, which is image-only, and the
        // one audio-accepting input on the page (#transcribe-file-input)
        // belongs to a separate multipart lane that never touches these
        // functions. Measured 11 September 2026, and a proof row is bound to
        // that gate so widening it is a deliberate act rather than an
        // accident.
        userMessage = this.fileUtils.prepareAudioContent(
          this.currentFile,
          this.currentFileBase64,
          userPrompt,
        );
        logDebug("Built audio message");
      }

      const messages = [];

      // Add system prompt if provided
      if (this.systemPrompt) {
        messages.push({
          role: "system",
          content: this.systemPrompt,
        });
        logDebug("Added system prompt to messages");
      }

      // Add user message with file
      messages.push(userMessage);

      logDebug("Built messages array with file", {
        messageCount: messages.length,
      });

      return messages;
    }

    // No file attached - use text-only format (existing Stage 1 logic)
    logDebug("Building text-only message");

    const messages = [];

    // Add system prompt if provided
    if (this.systemPrompt) {
      messages.push({
        role: "system",
        content: this.systemPrompt,
      });
      logDebug("Added system prompt to messages");
    }

    // Add user message (text only)
    messages.push({
      role: "user",
      content: userPrompt,
    });

    logDebug("Built messages array", { messageCount: messages.length });

    return messages;
  }

  /**
   * Build the wire messages array from a caller-supplied multi-turn thread.
   *
   * Honours an explicit `options.messages` array (the full conversation,
   * role/content only) instead of synthesising a single-turn payload from
   * `userPrompt`. The system prompt is prepended in exactly the same way
   * `buildMessages()` does — only when `this.systemPrompt` is set — with a
   * guard so a caller that already begins its array with a system turn does
   * not receive a duplicate. The caller's array is never mutated (a shallow
   * copy is taken first). The current user turn is NOT appended here: the
   * caller's array already includes it, so re-appending would duplicate it.
   *
   * @param {Array<Object>} callerMessages - Caller's multi-turn thread
   * @param {string} userPrompt - Current turn (used only for validation upstream)
   * @returns {Array<Object>} Wire messages array (system turn prepended as needed)
   */
  _buildMessagesFromOptions(callerMessages, userPrompt) {
    const copied = callerMessages.slice();

    if (this.systemPrompt && copied[0]?.role !== "system") {
      copied.unshift({ role: "system", content: this.systemPrompt });
      logDebug("Prepended system prompt to caller-supplied messages");
    }

    logDebug("Built wire messages from caller-supplied thread", {
      messageCount: copied.length,
    });

    return copied;
  }

  /**
   * Internal non-streaming fallback for reduced motion preference
   *
   * This method provides a true non-streaming request path when the user
   * has requested reduced motion. Unlike sendRequest() which internally
   * uses streaming, this directly calls the non-streaming API.
   *
   * @private
   * @param {Object} options - Request options (same as sendStreamingRequest)
   * @returns {Promise<Object>} Response object
   */
  async _sendNonStreamingFallback(options, provider) {
    const { userPrompt, onComplete, onError } = options;

    logDebug("Executing non-streaming fallback for reduced motion");

    // Set up abort controller for cancellation support
    if (this.allowCancellation) {
      this._requestAbortController = new AbortController();
    }

    this.processing = true;
    this.lastError = null;

    const startTime = performance.now();

    // Show initial notification
    if (this.showNotifications && this.notifications.info) {
      this.notifications.info("Processing request...");
    }

    this.announceToScreenReader("Processing request");

    try {
      // Build messages and options.
      // Mirror the streaming path: honour a caller-supplied multi-turn thread
      // when present so a reduced-motion caller keeps its history; otherwise
      // fall back to today's exact single-turn behaviour. Same strict gate.
      const wireMessages =
        Array.isArray(options.messages) && options.messages.length
          ? this._buildMessagesFromOptions(options.messages, userPrompt)
          : this.buildMessages(userPrompt);
      const requestOptions = this.buildOptions(wireMessages, provider, options);

      // Add abort signal if cancellation is enabled
      if (this._requestAbortController) {
        requestOptions.abortSignal = this._requestAbortController.signal;
      }

      // Call the client's non-streaming method directly
      logDebug("Calling provider/client non-streaming sendRequest...");

      // Stage 2 Task 2.1: providers may carry their own non-streaming
      // transport. Foundry's adapter implements request; OpenRouter's does
      // not (its transport remains with window.openRouterClient). The
      // function-type check keeps the OpenRouter path bytewise unchanged.
      //
      // Parcel 49: a Foundry provider gets the same-model retry here that the
      // streaming door gives it, under the streaming door's own condition, so a
      // reduced-motion user on a Foundry model is not left with no recovery on a
      // rate limit. Foundry only: on this path OpenRouter recovers through the
      // fallback walk inside its client (the owner's ruling, 23 September 2026),
      // and wrapping it too would stack two recoveries. No _noRetry latch is
      // needed: a non-streaming request returns the whole reply or fails, so
      // there is never a partial reply on screen to re-send over.
      const sendFoundry = () => provider.request(wireMessages, requestOptions);
      const shouldRetryFoundry = this._retryHandler && this._retryConfig.enabled;
      const apiResponse = typeof provider.request === "function"
        ? await (shouldRetryFoundry
            ? this._executeWithRetry(
                sendFoundry,
                this._requestAbortController?.signal,
              )
            : sendFoundry())
        : await this.client.sendRequest(wireMessages, requestOptions);

      // Check if cancelled during request
      if (this._requestAbortController?.signal?.aborted) {
        return { cancelled: true, text: "", reason: "User cancelled" };
      }

      const processingTime = Math.round(performance.now() - startTime);

      // Process the response
      const response = this.processResponse(apiResponse, processingTime);

      // Inject content into container.
      // TC-3: a round that is only tool calls has no text to show. Injecting
      // "" would blank whatever the container holds, announce "Content
      // updated" and move focus onto it, so skip the injection. A reply with
      // text renders as before, and so does one with neither text nor calls.
      const isToolCallOnlyRound =
        response.text === "" &&
        Array.isArray(response.toolCalls) &&
        response.toolCalls.length > 0;
      if (!isToolCallOnlyRound) {
        this.injectContent(response.html);
      }

      // Store successful response
      this.lastResponse = response;

      // Call completion callback if provided
      if (typeof onComplete === "function") {
        try {
          onComplete(response);
        } catch (callbackError) {
          logWarn("onComplete callback error:", callbackError);
        }
      }

      logInfo("Non-streaming fallback completed successfully", {
        processingTime,
        responseLength: response.text?.length || 0,
      });

      // Show success notification
      if (this.showNotifications && this.notifications.success) {
        this.notifications.success("Request completed successfully");
      }

      return response;
    } catch (error) {
      // Check if this is a cancellation
      if (
        error.name === "AbortError" ||
        this._requestAbortController?.signal?.aborted
      ) {
        logInfo("Request was cancelled (reduced motion fallback)");
        return { cancelled: true, text: "", reason: "User cancelled" };
      }

      this.lastError = error;
      logError("Non-streaming fallback failed:", error);

      // Call error callback if provided
      if (typeof onError === "function") {
        try {
          onError(error);
        } catch (callbackError) {
          logWarn("onError callback error:", callbackError);
        }
      }

      // Show error notification
      if (this.showNotifications && this.notifications.error) {
        this.notifications.error(`Request failed: ${error.message}`);
      }

      this.announceToScreenReader(`Error: ${error.message}`);

      throw error;
    } finally {
      // Cleanup state
      this.processing = false;
      this._requestAbortController = null;
      this._reducedMotionFallbackActive = false;
    }
  }

  /**
   * Build request options for the resolved provider.
   *
   * As of Stage 1 Task 1.3, the provider is no longer cached on the instance —
   * it's resolved per request via `OpenRouterEmbed.getProvider(this.model)`
   * and passed in as the second argument. This method assembles a canonical
   * options object, asks the provider to build the full wire body, then
   * strips `messages` (which the existing OpenRouter client takes separately
   * as its first argument) and returns the remainder.
   *
   * Wire output is byte-for-byte identical to the previous inline
   * implementation for any given inputs — the OpenRouter provider mirrors
   * the same reasoning and PDF-engine rules.
   *
   * @param {Array<Object>} messages - The messages array built by `buildMessages()`.
   *                                   Required; the provider needs it to construct
   *                                   the body before we destructure it back out.
   * @param {Provider} provider - The resolved provider for the current model.
   *                              Must be a Provider object with a buildRequest()
   *                              method (see providers/_interface.js typedef).
   * @param {Object} [callOptions] - The caller's per-request options. Only
   *                                 `tools`, `tool_choice` and
   *                                 `parallel_tool_calls` are read (TC-3),
   *                                 and `reasoning_effort` (TC-7d: a
   *                                 non-empty string replaces the instance's
   *                                 reasoning configuration for this call).
   * @returns {Object} Options object suitable for `this.client.sendRequest()`
   *                   and `this.client.sendStreamingRequest()`.
   * @throws {Error} If `provider` is missing or doesn't expose `buildRequest()`.
   */
  buildOptions(messages, provider, callOptions) {
    logDebug("Building canonical options for provider...");

    if (!provider || typeof provider.buildRequest !== "function") {
      throw new Error(
        "buildOptions: a resolved Provider with buildRequest() is required",
      );
    }

    // Canonical options shape — matches the JSDoc on
    // providers/openrouter.js#buildRequest.
    const canonicalOptions = {
      model: this.model,
      temperature: this.temperature,
      max_tokens: this.max_tokens,
      top_p: this.top_p,
      frequency_penalty: this.frequency_penalty,
      presence_penalty: this.presence_penalty,
    };

    // TC-7d: a per-request `reasoning_effort` (a non-empty string only). It
    // wins for that call, so it is set INSTEAD of `reasoning`, never beside it
    // (the Azure adapter reads `reasoning.effort` first). Some deployments
    // accept tools only with "none", which the instance route
    // (configureReasoning) refuses by design. Absent means no key at all, so a
    // request without the field is byte-identical to what it was before.
    const callEffort =
      callOptions &&
      typeof callOptions.reasoning_effort === "string" &&
      callOptions.reasoning_effort !== ""
        ? callOptions.reasoning_effort
        : null;

    // Reasoning configuration — pass through unchanged when enabled.
    // The provider applies the same three-mode rules (adaptive / effort /
    // budget) that the inline implementation used to apply.
    if (callEffort !== null) {
      canonicalOptions.reasoning_effort = callEffort;
    } else if (this._reasoningConfig && this._reasoningConfig.enabled) {
      canonicalOptions.reasoning = this._reasoningConfig;
    } else if (this.sendReasoningOff === true) {
      // PB-5b: the explicit off switch, only on the opt-in. Keying on
      // `enabled: false` instead would put it on every embed's request.
      canonicalOptions.reasoning = { enabled: false };
    }

    // PDF engine selection — promote to a clean canonical string.
    // The provider builds the OpenRouter-specific `plugins` array shape.
    // We only forward `fileEngine` when there's a PDF with a resolved engine,
    // which matches the prior gating exactly. The provider itself drops
    // `fileEngine: 'auto'` (auto means "let OpenRouter choose"), so passing
    // 'auto' through is harmless.
    if (
      this.currentFile &&
      this.currentFile.type === "application/pdf" &&
      this.currentFileAnalysis?.engine
    ) {
      canonicalOptions.fileEngine = this.currentFileAnalysis.engine;
    }

    // TC-3: tool fields from the caller's options, under the same rule the
    // providers and the validator apply (TC-2): `tools` only as a non-empty
    // array (passed by reference, not copied), `tool_choice` only when given,
    // `parallel_tool_calls` only as a boolean. Absent means no key at all, so
    // a request without tools is byte-identical to what it was before.
    if (callOptions) {
      if (Array.isArray(callOptions.tools) && callOptions.tools.length > 0) {
        canonicalOptions.tools = callOptions.tools;
      }
      if (callOptions.tool_choice !== undefined) {
        canonicalOptions.tool_choice = callOptions.tool_choice;
      }
      if (typeof callOptions.parallel_tool_calls === "boolean") {
        canonicalOptions.parallel_tool_calls = callOptions.parallel_tool_calls;
      }
      // WF-8b: OpenRouter's `provider` routing object, only as a plain object
      // (same predicate as the OpenRouter builder and the validator). The
      // Foundry builder never reads it.
      if (
        callOptions.provider &&
        typeof callOptions.provider === "object" &&
        !Array.isArray(callOptions.provider)
      ) {
        canonicalOptions.provider = callOptions.provider;
      }
    }

    // Delegate wire-format construction to the provider.
    const body = provider.buildRequest(messages, canonicalOptions);

    // Capture a scrubbed snapshot of the shaped wire request for the Chat
    // developer panel. We snapshot `body` here — before the providerConfig
    // injection below — so the credential-bearing providerConfig can never
    // reach the snapshot. `body` at this point carries messages, model and the
    // sampling fields only; _scrubWireRequest deep-copies it and strips any
    // credential-like key as belt-and-braces. We do NOT mutate `body` itself.
    this._lastWireRequest = this._scrubWireRequest(body);

    // The existing client API takes (messages, options) separately. Strip
    // messages from the body so we return an options-only object compatible
    // with the existing call sites. (Task 1.3 may revisit this once registry
    // dispatch arrives; for Stage 1 we preserve the client surface exactly.)
    const { messages: _ignored, ...options } = body;

    logDebug("Provider returned wire body; extracted options", options);

    // Stage 2 Task 2.2: Inject provider config so transport-owning providers
    // (Foundry, etc.) can read their proxy URL and token. OpenRouter doesn't
    // read providerConfig — getProviderConfig() returns null for unconfigured
    // providers, so the conditional skips the assignment and the OpenRouter
    // path stays bytewise unchanged.
    const providerConfig = this.getProviderConfig(provider.id);
    if (providerConfig) {
      options.providerConfig = providerConfig;
    }

    return options;
  }

  /**
   * Produce a scrubbed, display-safe deep copy of a shaped wire request body.
   *
   * The snapshot is intended for the Chat developer panel, so it must never
   * carry a credential. As belt-and-braces (the captured `body` should already
   * lack these) we strip any credential-like key at the top level and truncate
   * long base64 / data-URL payloads and over-long plain text inside messages,
   * mirroring the sanitiser in request-manager-response.js but adapted to this
   * module's [OpenRouterEmbed] log sink and British spelling.
   *
   * @param {Object|null} body - The wire request body from provider.buildRequest().
   * @returns {Object|null} A defensive deep copy with credentials removed and
   *                        large payloads truncated, or null when `body` is falsy.
   */
  _scrubWireRequest(body) {
    if (!body) return null;

    // Keys that must never survive into a display snapshot.
    const FORBIDDEN_KEYS = [
      "providerConfig",
      "headers",
      "authorization",
      "Authorization",
      "userToken",
      "x-user-token",
      "api_key",
      "apiKey",
    ];
    // A data-URL / base64 payload longer than this is replaced with a marker.
    const BASE64_THRESHOLD = 200;
    // A plain text field longer than this is truncated.
    const TEXT_THRESHOLD = 500;

    try {
      const clone = JSON.parse(JSON.stringify(body));

      // Belt-and-braces: drop any credential-like key at the top level.
      for (const key of FORBIDDEN_KEYS) {
        if (Object.prototype.hasOwnProperty.call(clone, key)) {
          delete clone[key];
        }
      }

      // Replace an over-long data URL with a short, descriptive marker.
      const truncateDataUrl = (url) => {
        if (typeof url !== "string") return url;
        if (url.startsWith("data:") && url.length > BASE64_THRESHOLD) {
          const [header] = url.split(",");
          const dataLength = url.length - header.length - 1;
          return `${header},<BASE64_TRUNCATED: ${dataLength.toLocaleString()} chars>`;
        }
        return url;
      };

      if (Array.isArray(clone.messages)) {
        clone.messages = clone.messages.map((msg) => {
          if (!msg || typeof msg !== "object") return msg;

          // Plain string content — truncate if it is unreasonably long.
          if (typeof msg.content === "string") {
            if (msg.content.length > TEXT_THRESHOLD) {
              return {
                ...msg,
                content: `${msg.content.slice(0, TEXT_THRESHOLD)}… <TRUNCATED: ${msg.content.length.toLocaleString()} chars>`,
              };
            }
            return msg;
          }

          // Structured multi-part content — scrub each part in turn.
          if (Array.isArray(msg.content)) {
            return {
              ...msg,
              content: msg.content.map((item) => {
                if (!item || typeof item !== "object") return item;

                // Inline image payloads.
                if (item.type === "image_url" && item.image_url?.url) {
                  return {
                    ...item,
                    image_url: {
                      ...item.image_url,
                      url: truncateDataUrl(item.image_url.url),
                    },
                  };
                }

                // Inline file payloads (e.g. PDF file_data).
                if (item.type === "file" && item.file?.file_data) {
                  return {
                    ...item,
                    file: {
                      ...item.file,
                      file_data: truncateDataUrl(item.file.file_data),
                    },
                  };
                }

                // Over-long text parts.
                if (
                  item.type === "text" &&
                  typeof item.text === "string" &&
                  item.text.length > TEXT_THRESHOLD
                ) {
                  return {
                    ...item,
                    text: `${item.text.slice(0, TEXT_THRESHOLD)}… <TRUNCATED: ${item.text.length.toLocaleString()} chars>`,
                  };
                }

                return item;
              }),
            };
          }

          return msg;
        });
      }

      return clone;
    } catch (error) {
      // Never let a snapshot failure interfere with the request itself.
      logWarn("Failed to scrub wire request for display", error);
      return null;
    }
  }

  // ==========================================================================
  // CORE REQUEST METHOD
  // ==========================================================================

  /**
   * Send request to OpenRouter API (non-streaming interface)
   *
   * Internally uses streaming for better performance with large files,
   * but presents a simple single-response API to the caller.
   *
   * @param {string} userPrompt - User's prompt text
   * @returns {Promise<Object>} Response object with text, html, metadata
   * @throws {Error} If request fails
   */
  async sendRequest(userPrompt) {
    // Validate input before delegating
    if (!userPrompt?.trim()) {
      throw new Error("User prompt is required");
    }

    // Check if already processing (sendStreamingRequest will also check, but better error message here)
    // Allow concurrent requests when executing from queue (supports queue concurrency > 1)
    if (
      (this.processing || this.isStreaming) &&
      !this._executingQueuedRequest
    ) {
      const error = new Error("Request already in progress");
      logWarn("Attempted to send request while already processing");
      throw error;
    }

    this.lastError = null;

    logInfo("Sending request (using streaming internally for performance)...");

    // Show initial notification
    if (this.showNotifications && this.notifications.info) {
      this.notifications.info("Processing request...");
    }

    this.announceToScreenReader("Processing request");

    const startTime = performance.now();

    try {
      // Use streaming internally for much better performance with large files
      // The throttled rendering fix makes this fast even for big images
      const response = await this.sendStreamingRequest({
        userPrompt: userPrompt,
        // No onChunk callback - we just want the final result
        // The streaming method will still update the UI progressively
      });

      const processingTime = Math.round(performance.now() - startTime);

      logInfo("Request completed successfully", {
        processingTime,
        responseLength: response.text?.length || 0,
      });

      // Show success notification
      if (this.showNotifications && this.notifications.success) {
        this.notifications.success("Request completed successfully");
      }

      return response;
    } catch (error) {
      this.lastError = error;
      logError("Request failed:", error);

      // Show error notification
      if (this.showNotifications && this.notifications.error) {
        this.notifications.error(`Request failed: ${error.message}`);
      }

      this.announceToScreenReader(`Error: ${error.message}`);

      throw error;
    }
  }

  // ==========================================================================
  // STREAMING REQUEST METHOD (STAGE 3)
  // ==========================================================================

  /**
   * Send a streaming request to OpenRouter API with real-time updates
   *
   * @param {Object} options - Request options
   * @param {string} options.userPrompt - User's prompt text
   * @param {Function} [options.onChunk] - Called for each chunk: (chunk) => {}
   * @param {Function} [options.onComplete] - Called when complete: (response) => {}
   * @param {Function} [options.onError] - Called on error: (error) => {}
   * @returns {Promise<Object>} Final response object
   *
   * @example
   * await embed.sendStreamingRequest({
   *   userPrompt: 'Write a story...',
   *   onChunk: (chunk) => console.log('Chunk:', chunk.text),
   *   onComplete: (response) => console.log('Done!', response.text)
   * });
   */
  async sendStreamingRequest(options) {
    // Validation
    const {
      userPrompt,
      onChunk,
      onComplete,
      onError,
      onReasoning,
      onImage,
      onAudio,
    } = options;

    if (!userPrompt?.trim()) {
      throw new Error("User prompt is required");
    }

    // Prevent concurrent requests
    // Allow concurrent requests when executing from queue (supports queue concurrency > 1)
    if (
      (this.processing || this.isStreaming) &&
      !this._executingQueuedRequest
    ) {
      const message = "Cannot start streaming: request already in progress";
      logWarn(message);
      throw new Error(message);
    }

    // Phase 7: Local model routing — delegate to local backend if model is local.
    // The local backend pre-empts provider-registry dispatch because it owns
    // the full request lifecycle (its own streaming loop, response shape, and
    // state management), not just wire-format translation.
    if (this.model && this.model.startsWith('local/') && window.EmbedLocalBackend) {
      logInfo('Routing to local backend for model:', this.model);
      return window.EmbedLocalBackend.handleRequest(this, options);
    }

    // Stage 1 Task 1.3: Resolve provider via registry based on model prefix.
    // Fail fast with a helpful message if no provider is available.
    const provider = OpenRouterEmbed.getProvider(this.model);
    if (!provider) {
      const registered = (window.EmbedProviderRegistry &&
        typeof window.EmbedProviderRegistry.list === "function")
        ? window.EmbedProviderRegistry.list()
        : [];
      const reserved = (window.EmbedProviderLookup &&
        typeof window.EmbedProviderLookup.getReservedPrefixes === "function")
        ? window.EmbedProviderLookup.getReservedPrefixes()
        : [];
      const missing = reserved.filter((p) => !registered.includes(p));

      const shortMessage = `No provider registered for model '${this.model}'`;
      const detailMessage =
        `${shortMessage}. ` +
        `Registered providers: ${registered.length ? registered.join(", ") : "(none)"}.` +
        (missing.length > 0 ? ` Reserved but not loaded: ${missing.join(", ")}.` : "");

      logError(detailMessage);

      if (this.showNotifications && this.notifications.error) {
        this.notifications.error(shortMessage);
      }
      this.announceToScreenReader(`Error: ${shortMessage}`);

      throw new Error(detailMessage);
    }

    // Phase 3: Check reduced motion preference and fallback to non-streaming
    // This provides accessibility compliance for users who prefer reduced motion
    if (this.respectReducedMotion && this.prefersReducedMotion()) {
      logInfo(
        "Reduced motion preferred - falling back to non-streaming request",
      );
      this._reducedMotionFallbackActive = true;

      // Call a simplified non-streaming version that doesn't recurse back to streaming
      return this._sendNonStreamingFallback(options, provider);
    }

    // Create promise that resolves when handleStreamComplete is called
    return new Promise(async (resolve, reject) => {
      // Store promise resolution functions (legacy single-stream support)
      this.streamCompletionPromise = { resolve, reject };

      // Set streaming state
      this.isStreaming = true;
      this.processing = true;
      this.streamBuffer = "";
      this._streamErrorFinalised = false;
      this._contentStreamed = false;
      this.currentStreamId = this.generateStreamId();
      this.streamAbortController = new AbortController();
      this.streamCancelled = false; // Reset cancellation flag

      // Store promise by streamId for concurrent queue support
      this._streamPromises.set(this.currentStreamId, { resolve, reject });

      // Phase 4: Initialise timing capture for debug data
      this._currentRequestTiming = {
        totalStart: performance.now(),
        validationStart: performance.now(),
        validationEnd: null,
        preparationStart: null,
        preparationEnd: null,
        apiCallStart: null,
        apiCallEnd: null,
        processingStart: null,
        processingEnd: null,
      };

      // Phase 4: Capture memory before request (if available)
      let memoryBefore = null;
      if (performance.memory) {
        memoryBefore = {
          usedJSHeapSize: performance.memory.usedJSHeapSize,
          totalJSHeapSize: performance.memory.totalJSHeapSize,
        };
      }
      this._currentRequestTiming.memoryBefore = memoryBefore;

      logInfo("Starting streaming request...", {
        streamId: this.currentStreamId,
      });
      this.announceToScreenReader("Streaming response...");

      // Initialise progress indicator if enabled (Stage 4 Phase 1)
      if (this.showStreamingProgress && window.EmbedProgressIndicator) {
        try {
          this.progressIndicator = new window.EmbedProgressIndicator({
            container: this.container,
            position: this.progressIndicatorPosition,
            style: this.progressStyle,
            enabled: this.showStreamingProgress,
          });
          this.progressIndicator.start();
          logDebug("Progress indicator started");
        } catch (error) {
          logWarn("Failed to initialise progress indicator:", error);
          this.progressIndicator = null;
        }
      }

      // Phase 4: Mark validation complete, preparation start
      if (this._currentRequestTiming) {
        this._currentRequestTiming.validationEnd = performance.now();
        this._currentRequestTiming.preparationStart = performance.now();
      }

      // Stage 6 Phase 6: Preprocess request if enabled
      let processedUserPrompt = userPrompt;
      let processedSystemPrompt = this.systemPrompt;

      if (this._preProcessor && this._preprocessConfig.enabled) {
        try {
          const preprocessed = await this._preProcessor.process({
            userPrompt: userPrompt,
            systemPrompt: this.systemPrompt,
            model: this.model,
            temperature: this.temperature,
            max_tokens: this.max_tokens,
            top_p: this.top_p,
          });

          processedUserPrompt = preprocessed.userPrompt || userPrompt;
          processedSystemPrompt =
            preprocessed.systemPrompt || this.systemPrompt;

          logDebug("Request preprocessed", {
            processors: preprocessed.preprocessed?.processors || [],
            duration: preprocessed.preprocessed?.duration || 0,
          });
        } catch (preprocessError) {
          logWarn(
            "Preprocessing failed, using original input:",
            preprocessError,
          );
        }
      }

      // Stage 6 Phase 5: Store userPrompt for cache key generation
      this._lastUserPrompt = processedUserPrompt;

      // TC-3: whether this request carries tools. The cache key (built in the
      // read below and in handleStreamComplete) holds neither `tools` nor
      // `options.messages`, so a tool request could be answered by an old
      // text reply, or its tool-call reply cached under a plain prompt. A tool
      // request therefore neither reads nor writes the cache. Carried per request the way
      // _lastUserPrompt is, so it shares that field's concurrency limit: two
      // overlapping requests can see each other's value.
      this._requestHasTools =
        Array.isArray(options.tools) && options.tools.length > 0;

      // Temporarily update systemPrompt if preprocessing changed it
      const originalSystemPrompt = this.systemPrompt;
      if (processedSystemPrompt !== this.systemPrompt) {
        this.systemPrompt = processedSystemPrompt;
      }

      // Build messages and options (reuse existing methods).
      // Honour a caller-supplied multi-turn thread when present; otherwise
      // fall back to today's exact single-turn behaviour. Gate strictly so an
      // absent or empty options.messages produces a byte-identical request.
      const wireMessages =
        Array.isArray(options.messages) && options.messages.length
          ? this._buildMessagesFromOptions(options.messages, processedUserPrompt)
          : this.buildMessages(processedUserPrompt);
      const requestOptions = this.buildOptions(wireMessages, provider, options);

      // Restore original systemPrompt
      this.systemPrompt = originalSystemPrompt;

      // Phase 4: Mark preparation complete
      if (this._currentRequestTiming) {
        this._currentRequestTiming.preparationEnd = performance.now();
      }

      // Debug logging for file handling (Issue #2 debugging)
      // NOTE: Never JSON.stringify messages here — it contains full base64 file data
      // and will freeze/crash the browser for large PDFs (see Phase 2 investigation)
      if (this.currentFile) {
        logDebug("Streaming with file attachment", {
          fileName: this.currentFile.name,
          fileType: this.currentFile.type,
          hasBase64: !!this.currentFileBase64,
          base64Length: this.currentFileBase64?.length || 0,
          hasAnalysis: !!this.currentFileAnalysis,
          engine: this.currentFileAnalysis?.engine,
          messageCount: wireMessages.length,
          messageRoles: wireMessages.map((m) => m.role),
        });
      }

      // Store callbacks (Stage 4 Phase 1: added onProgress)
      this.streamingCallbacks = {
        onChunk,
        onComplete,
        onError,
        onProgress: options.onProgress || null,
        // Liveness heartbeat during a provider's reasoning phase (distinct from
        // onProgress, which reports text-streaming progress). Currently emitted
        // only by transport-owning providers that surface structural events
        // (e.g. azure-responses); other providers never fire it.
        onReasoning: onReasoning || null,
        // Modality step 2: a non-text payload alongside the answer. Registered
        // on the same terms as onReasoning — optional, null when not supplied,
        // and fired by no provider today.
        onImage: onImage || null,
        // Modality step 4: the audio half of the same arrangement. Optional,
        // null when not supplied, and unreachable today — no shipped call site
        // sets options.modality, so requestAdditions never asks for audio and
        // no reply can carry delta.audio.
        onAudio: onAudio || null,
      };

      // Reset the per-request reasoning-summary accumulator. onReasoning text
      // deltas append here through the stream; buildFinalResponse reads it to
      // expose response.reasoning (Reasoning Disclosure). Reset before dispatch
      // so a prior request's summary never leaks into this one.
      this.streamReasoningBuffer = "";

      // Modality step 2: the same arrangement for non-text output. onImage
      // payloads collect here and buildFinalResponse exposes them as
      // response.images, so the streaming and non-streaming paths hand a
      // consumer the identical key. Reset for the identical reason.
      this.streamImageBuffer = [];

      // Modality step 4. NOT an array, unlike streamImageBuffer: images
      // arrive whole and are collected, whereas audio arrives as fragments
      // that reduceStreamDelta folds into ONE cumulative object. The last
      // onAudio snapshot is therefore the complete payload, so this holds the
      // latest rather than concatenating. Reset for the identical reason.
      this.streamAudioBuffer = null;

      // Phase 4: Store request info for debug data
      this._currentRequestTiming.requestInfo = {
        model: this.model,
        temperature: this.temperature,
        maxTokens: this.max_tokens,
        systemPromptLength: this.systemPrompt?.length || 0,
        userPromptLength: userPrompt?.length || 0,
        hasFile: !!this.currentFile,
        fileInfo: this.currentFile
          ? {
              name: this.currentFile.name,
              type: this.currentFile.type,
              size: this.currentFile.size,
              compressionApplied:
                this.currentFileAnalysis?.compressionApplied || false,
            }
          : null,
        streaming: true,
        timestamp: new Date().toISOString(),
      };

      // Stage 6 Phase 5: Check cache before API call
      if (
        this._cacheHandler &&
        this._cacheConfig.enabled &&
        !this.currentFile &&
        !this._requestHasTools
      ) {
        const cacheRequest = {
          userPrompt,
          systemPrompt: this.systemPrompt,
          model: this.model,
          temperature: this.temperature,
          max_tokens: this.max_tokens,
          frequency_penalty: this.frequency_penalty,
          presence_penalty: this.presence_penalty,
          reasoning: this._reasoningConfig?.enabled
            ? { ...this._reasoningConfig }
            : null,
        };

        const cachedResponse = this._cacheHandler.get(cacheRequest);
        if (cachedResponse) {
          logInfo("Cache hit - returning cached response");

          // Emit events for cached response
          this._emitEvent("beforeRequest", {
            userPrompt,
            systemPrompt: this.systemPrompt,
            model: this.model,
            options: requestOptions,
            hasFile: false,
            cached: true,
          });

          this._emitEvent("afterRequest", {
            response: cachedResponse.text,
            duration: 0,
            model: this.model,
            cached: true,
          });

          // Display cached content
          this.injectContent(cachedResponse.html);
          this.announceToScreenReader("Response loaded from cache");

          // Cleanup and resolve
          this.cleanupStreamingState();

          if (this.streamCompletionPromise) {
            this.streamCompletionPromise.resolve({
              ...cachedResponse,
              cached: true,
            });
          }

          // Call completion callback if provided
          if (this.streamingCallbacks.onComplete) {
            this.streamingCallbacks.onComplete({
              ...cachedResponse,
              cached: true,
            });
          }

          return;
        }
      }

      // Stage 6 Phase 2: Emit beforeRequest event
      this._emitEvent("beforeRequest", {
        userPrompt,
        systemPrompt: this.systemPrompt,
        model: this.model,
        options: requestOptions,
        hasFile: !!this.currentFile,
      });

      // Capture streamId for closure (needed for concurrent queue support)
      const capturedStreamId = this.currentStreamId;

      // Set up streaming callbacks for OpenRouter client
      const streamingOptions = {
        ...requestOptions,
        stream: true,
        abortSignal: this.streamAbortController.signal,

        onStart: () => {
          logInfo("Stream started");
        },

        onChunk: (chunk, data) => {
          this.handleStreamChunk(chunk, data);
        },

        onComplete: (fullText, responseData) => {
          this.handleStreamComplete(fullText, responseData, capturedStreamId);
        },

        onError: (error) => {
          this.handleStreamError(error, capturedStreamId);
        },

        // Liveness heartbeat from a transport-owning provider during a
        // reasoning phase. Emit a `streamReasoning` event AND forward to the
        // public onReasoning callback. Carries no content — purely a "still
        // working" signal so the UI need not look frozen. Providers that never
        // call this (OpenRouter, azure-openai-v1) are unaffected.
        onReasoning: (info) => {
          // Accumulate any reasoning TEXT so buildFinalResponse can expose the
          // whole summary as response.reasoning without the caller re-assembling
          // deltas. Provider-agnostic: core keys on the presence of text, not on
          // a provider-specific type. Heartbeats carry no text and are skipped.
          // Today the only text-carrying payload is azure-responses' summary
          // delta ({ type: "summary", text }). The event and callback fan-out
          // below is unchanged: info still passes through verbatim.
          if (info && typeof info.text === "string" && info.text) {
            this.streamReasoningBuffer =
              (this.streamReasoningBuffer || "") + info.text;
          }
          this._emitEvent("streamReasoning", info);
          if (this.streamingCallbacks && this.streamingCallbacks.onReasoning) {
            try {
              this.streamingCallbacks.onReasoning(info);
            } catch (error) {
              logWarn("onReasoning callback failed:", error);
            }
          }
        },

        // Modality step 2: a typed NON-TEXT payload alongside the answer,
        // carried exactly the way onReasoning above carries a reasoning
        // summary — accumulate, emit an event, fan out to the public callback.
        //
        // NOTHING FIRES THIS TODAY, AND SAYING SO IS THE POINT. Its source
        // would be a provider that surfaces `delta.images`, and the only image
        // capture taken (10 September 2026) is a NON-STREAMING body, so no
        // recorded traffic exercises this arm. That is the same standing as
        // onReasoning itself, which the OpenRouter and azure-openai-v1
        // providers never fire either. The non-streaming half IS proved,
        // against the real capture, in processResponse.
        //
        // js/openrouter-client/openrouter-client-stream.js is deliberately NOT
        // the emitter: it is under a byte-for-byte golden differential
        // (.claude/modality/prove-collapse-differential.mjs, 179 observables),
        // and adding an emission there would move it.
        onImage: (payload) => {
          if (payload) {
            this.streamImageBuffer = (this.streamImageBuffer || []).concat(
              Array.isArray(payload) ? payload : [payload]
            );
          }
          this._emitEvent("streamImage", payload);
          if (this.streamingCallbacks && this.streamingCallbacks.onImage) {
            try {
              this.streamingCallbacks.onImage(payload);
            } catch (error) {
              logWarn("onImage callback failed:", error);
            }
          }
        },

        // Modality step 4: the audio side channel, carried exactly as onImage
        // above carries an image — accumulate, emit an event, fan out to the
        // public callback.
        //
        // THIS ONE DOES HAVE AN EMITTER, WHICH onImage DOES NOT. The client's
        // stream loop fires it from the site that used to drop an audio reply
        // whole (openrouter-client-stream.js, the processLine accumulator).
        // The step-2 comment above says that file is deliberately not an
        // emitter because it sits under a byte-for-byte differential — that
        // reasoning does not reach a NEW callback, which the differential's
        // options object does not define and therefore cannot observe.
        //
        // REPLACES RATHER THAN CONCATENATES. Each payload is a cumulative
        // snapshot of the whole reply so far, so keeping the latest is right
        // and concatenating would hold fifteen copies of a growing object.
        //
        // NEVER LOGGED. One captured reply carries 160,000 base64 chars and
        // there is no sanitiser on the response side at all.
        onAudio: (payload) => {
          if (payload) {
            this.streamAudioBuffer = payload;
          }
          this._emitEvent("streamAudio", payload);
          if (this.streamingCallbacks && this.streamingCallbacks.onAudio) {
            try {
              this.streamingCallbacks.onAudio(payload);
            } catch (error) {
              logWarn("onAudio callback failed:", error);
            }
          }
        },
      };

      // Stage 6 Phase 4: Acquire throttle permission if enabled
      if (this._throttleHandler && this.isThrottleEnabled()) {
        try {
          logDebug("Acquiring throttle permission...");
          this._currentThrottleRequestId = await this._throttleHandler.acquire({
            signal: this.streamAbortController?.signal,
          });
          logDebug("Throttle permission acquired", {
            requestId: this._currentThrottleRequestId,
          });
        } catch (error) {
          if (error.name === "AbortError") {
            // Cancelled while waiting for throttle
            logInfo("Request cancelled while waiting for throttle");
            this.cleanupStreamingState();
            if (this.streamCompletionPromise) {
              this.streamCompletionPromise.resolve({
                cancelled: true,
                text: "",
                reason: "Cancelled while throttled",
              });
            }
            return;
          }
          // Throttle rejected the request
          logWarn("Request throttled:", error.message);
          this.cleanupStreamingState();
          if (this.streamCompletionPromise) {
            this.streamCompletionPromise.reject(error);
          }
          return;
        }
      }

      // Phase 4: Mark API call start
      if (this._currentRequestTiming) {
        this._currentRequestTiming.apiCallStart = performance.now();
      }

      // Send streaming request with proper error handling
      // Stage 6 Phase 1: Wrap with retry logic if enabled
      logDebug("Calling openRouterClient.sendStreamingRequest()...");

      const executeStreamingRequest = () => {
        // Stage 2 Task 2.1: providers may carry their own transport.
        // Foundry's adapter implements streamRequest; OpenRouter's does not
        // (its transport remains with window.openRouterClient). The function-
        // type check keeps the OpenRouter path bytewise unchanged.
        const transport =
          typeof provider.streamRequest === "function"
            ? provider.streamRequest(wireMessages, streamingOptions)
            : this.client.sendStreamingRequest(
                wireMessages,
                streamingOptions,
                true,
              );
        // Layer-1 retry rule: a failure that arrives AFTER content has streamed
        // is mid-stream — re-sending after a partial reply is on screen is out of
        // scope here, so mark it so isRetryable hard-blocks it. Pre-stream errors
        // (streamBuffer still empty) are left retryable. Aborts are handled
        // elsewhere and are never marked.
        return transport.catch((error) => {
          if (
            error &&
            error.name !== "AbortError" &&
            this._contentStreamed
          ) {
            error._noRetry = true;
          }
          throw error;
        });
      };

      // Determine if we should use retry
      const shouldRetry = this._retryHandler && this._retryConfig.enabled;

      const requestPromise = shouldRetry
        ? this._executeWithRetry(
            executeStreamingRequest,
            this.streamAbortController?.signal,
          )
        : executeStreamingRequest();

      requestPromise.catch((error) => {
        // Check if this is an expected cancellation
        const isAbortError =
          error.name === "AbortError" ||
          this.streamCancelled ||
          error.message?.includes("aborted") ||
          error.message?.includes("BodyStreamBuffer was aborted");

        if (isAbortError) {
          // Expected cancellation - just log debug, don't process as error
          logDebug("Stream aborted (expected cancellation in catch)", {
            errorName: error.name,
            streamCancelled: this.streamCancelled,
            message: error.message,
          });
          // Don't call handleStreamError for expected cancellations
          return;
        }

        // Real errors: the retry loop (if any) is now exhausted, so finalise
        // once. _finaliseStreamError is idempotent — if a mid-stream error already
        // finalised via the onError callback, this is a no-op.
        logError("Client streaming error:", error);
        this._finaliseStreamError(error);
      });
    });
  }

  /**
   * Process OpenRouter API response
   * @param {Object} apiResponse - Raw API response
   * @param {number} processingTime - Processing time in milliseconds
   * @returns {Object} Processed response object
   */
  processResponse(apiResponse, processingTime) {
    logDebug("Processing API response...");

    // Log response structure for debugging
    logDebug("Response structure:", {
      hasChoices: !!apiResponse?.choices,
      hasMessage: !!apiResponse?.choices?.[0]?.message,
      hasMessageContent: !!apiResponse?.choices?.[0]?.message?.content,
      hasDirectContent: !!apiResponse?.content,
      responseKeys: Object.keys(apiResponse || {}),
    });

    // MODALITY STEP 2. The chain below reads only `message.content`. An image
    // reply carries `message.content: null` with its payload in
    // `message.images[]`, so every arm missed, rawText stayed "" — the
    // initialiser, NOT undefined — and the guard below threw "No content
    // received from API". The user was billed $0.0387 and shown an error.
    //
    // Resolved at CALL TIME and never cached: a module-scope capture of a
    // window global reads undefined when the plain script has not run.
    const modalityCore =
      typeof window !== "undefined" ? window.ModalityCore : null;
    const structured =
      modalityCore && apiResponse?.choices?.[0]?.message
        ? modalityCore.normaliseMessage(apiResponse.choices[0].message)
        : null;
    // TC-3: tool calls count as a payload. A forced tool call comes back with
    // `content: null` and the calls in `message.tool_calls`; without this the
    // guard below threw "No content received from API" on a good reply.
    const hasToolCalls = !!(
      structured &&
      Array.isArray(structured.toolCalls) &&
      structured.toolCalls.length > 0
    );
    const hasNonTextPayload = !!(
      structured &&
      (structured.images.length > 0 || structured.audio || hasToolCalls)
    );

    // Extract text content from response - handle both possible structures
    let rawText = "";

    // Try standard OpenRouter API structure first
    if (apiResponse?.choices?.[0]?.message?.content) {
      rawText = apiResponse.choices[0].message.content;
      logDebug("Extracted text from choices structure");
    }
    // Fallback to direct content property
    else if (apiResponse?.content) {
      rawText = apiResponse.content;
      logDebug("Extracted text from direct content property");
    }
    // Last resort: check if response IS the content
    else if (typeof apiResponse === "string") {
      rawText = apiResponse;
      logDebug("Response was a direct string");
    }

    // Validate we got content.
    //
    // A reply carrying NO TEXT but a real non-text payload is NOT an error —
    // it is a successful reply this build has no surface for yet, and throwing
    // on it bills the user and shows them a failure. A reply carrying neither
    // still throws, unchanged: the guard was not weakened, it was taught the
    // difference between "nothing arrived" and "something arrived that is not
    // text".
    if ((!rawText || typeof rawText !== "string") && !hasNonTextPayload) {
      logError("No valid content in API response", {
        responseType: typeof apiResponse,
        rawTextType: typeof rawText,
        response: apiResponse,
      });
      throw new Error("No content received from API");
    }

    // "" is the contract past this point — never null, never an object. The
    // markdown renderer and `streamBuffer += chunk` both corrupt silently on a
    // non-string.
    if (typeof rawText !== "string") rawText = "";

    logDebug("Extracted text content", {
      length: rawText.length,
      preview: rawText.substring(0, 100),
    });

    // Process markdown to HTML via the same helper used by streaming.
    // Historic note: this path previously tried this.markdown.render(), but
    // MarkdownEditor.render is a debounced async editor re-render and
    // returns undefined — so non-streaming responses silently fell through
    // to a plain-text <pre> fallback and the user saw raw "##" markdown.
    // processMarkdownWithFallback goes directly to window.markdownit and
    // is the same code path that makes streaming work.
    const html = this.processMarkdownWithFallback(rawText);
    logDebug("Markdown processed to HTML", { htmlLength: html?.length || 0 });

    // Extract token usage with fallbacks
    const tokens = {
      prompt: apiResponse?.usage?.prompt_tokens || 0,
      completion: apiResponse?.usage?.completion_tokens || 0,
      total: apiResponse?.usage?.total_tokens || 0,
    };

    // AW-23: the provider's stop signal, carried through unchanged. Mirrors
    // buildFinalResponse so a consumer reads the same two fields whichever
    // path served the reply.
    const stopSignal = this._readStopSignal(apiResponse);

    // Build response object
    const response = {
      text: rawText,
      html: html,
      markdown: rawText,
      raw: apiResponse,
      finishReason: stopSignal.finishReason,
      nativeFinishReason: stopSignal.nativeFinishReason,
      metadata: {
        model: apiResponse?.model || "unknown",
        tokens: tokens,
        processingTime: processingTime,
      },
    };

    // Surface the reasoning summary at the top level, mirroring the streaming
    // path's response.reasoning. parseResponse attaches it for reasoning models
    // (absent otherwise); without this copy it would survive only under
    // response.raw.reasoning. (Reasoning Disclosure.)
    if (
      apiResponse &&
      typeof apiResponse.reasoning === "string" &&
      apiResponse.reasoning.trim() !== ""
    ) {
      response.reasoning = apiResponse.reasoning;
    }

    // Modality step 2: non-text output, attached ONLY WHEN PRESENT — the same
    // key, on the same condition, as buildFinalResponse's streaming half. The
    // two must stay shape-identical or a consumer has to know which path
    // served the reply.
    if (structured && structured.images.length > 0) {
      response.images = structured.images;
    }

    // Modality step 4. THIS KEY WAS MISSING, and the streaming half was
    // specified as "shape-identical to processResponse" — so the reference
    // implementation did not exist. hasNonTextPayload above has read
    // structured.audio since step 2, meaning an audio-only reply already
    // escaped the "No content received from API" throw and was then dropped
    // silently one screen further down. Same condition, same shape, both paths.
    if (structured && structured.audio) {
      response.audio = structured.audio;
    }

    // TC-3: tool calls, attached ONLY WHEN PRESENT and in one shape on every
    // path (buildFinalResponse builds the identical array from the streamed
    // message). Entries are copies, never the wire objects, and carry no
    // `index`: a streamed entry keeps one and a whole reply's has none, so the
    // shape is fixed here rather than left to the route. `type` falls back to
    // "function" because a streamed entry can arrive with it null. Written out
    // in both methods rather than shared, because prove-modality.mjs lifts each
    // of them alone into a context that holds no other embed code.
    if (hasToolCalls) {
      response.toolCalls = structured.toolCalls.map((call) => ({
        id: call && call.id,
        type: (call && call.type) || "function",
        function: {
          name: call && call.function && call.function.name,
          arguments: call && call.function && call.function.arguments,
        },
      }));
    }

    logInfo("Response processed successfully", {
      textLength: rawText.length,
      htmlLength: html.length,
      tokens: tokens.total,
      model: response.metadata.model,
    });

    return response;
  }

  // ==========================================================================
  // CONTENT INJECTION
  // ==========================================================================

  /**
   * Inject processed content into container
   * @param {string} html - HTML content to inject
   * @throws {Error} If container not available
   */
  injectContent(html) {
    if (!this.container) {
      throw new Error("Container not available");
    }

    logDebug("Injecting content into container...");

    // Preserve progress indicator if it exists (Stage 4 Phase 1)
    const progressElement = this.container.querySelector(
      ".embed-progress-indicator",
    );
    const progressPosition = progressElement
      ? this.container.firstChild === progressElement
        ? "first"
        : "last"
      : null;

    // Inject content
    // AI-supplied HTML is cleaned first (M-2i); SafeHTML escapes if DOMPurify is absent.
    this.container.innerHTML = window.SafeHTML
      ? window.SafeHTML.sanitise(html)
      : String(html).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    // Re-insert progress indicator if it was preserved (Stage 4 Phase 1)
    if (progressElement && this.isStreaming) {
      if (progressPosition === "first") {
        this.container.insertBefore(progressElement, this.container.firstChild);
      } else {
        this.container.appendChild(progressElement);
      }
      logDebug("Progress indicator preserved during content injection");
    }

    // Announce content update to screen readers (throttled during streaming)
    // Frequent announcements during streaming overwhelm screen reader users
    const now = Date.now();
    if (this.isStreaming) {
      // During streaming: announce at most every 5 seconds
      if (
        now - this.lastScreenReaderAnnouncement >
        this.screenReaderAnnouncementInterval
      ) {
        this.announceToScreenReader("Content updating");
        this.lastScreenReaderAnnouncement = now;
      }
    } else {
      // Not streaming: always announce (final content injection)
      this.announceToScreenReader("Content updated");
      this.lastScreenReaderAnnouncement = now;
    }

    // Focus management - set focus to container for keyboard navigation
    // Only if container doesn't already have focusable elements.
    //
    // NEVER while streaming. This runs on EVERY content injection, so during a
    // streamed response it repeatedly yanked focus to the container — and early
    // in a stream that container is empty and unnamed, which a screen reader
    // voices as "blank". Traced on 3 August 2026: focus landed on an empty
    // div#imgdesc-output 3.5s into a generation, and NVDA said "blank" at
    // exactly that point. Moving focus without a user action is also SC 3.2.1
    // in its own right, quite apart from what it announces.
    //
    // The final, non-streaming injection still focuses, which is the case this
    // was written for: content has finished arriving and a keyboard user wants
    // to read it. By then the container has content, so it voices that content
    // rather than nothing.
    if (
      !this.isStreaming &&
      !this.container.querySelector("a, button, input, textarea, select")
    ) {
      this.container.setAttribute("tabindex", "-1");
      this.container.focus();
    }

    logInfo("Content injected successfully");
  }

  /**
   * Clear container content
   */
  clear() {
    if (!this.container) {
      logWarn("Cannot clear content, container not available");
      return;
    }

    logDebug("Clearing container content...");
    this.container.innerHTML = "";
    this.lastResponse = null;

    // Announce to screen reader
    this.announceToScreenReader("Content cleared");

    logInfo("Container cleared");
  }

  // ==========================================================================
  // STREAMING HELPER METHODS (STAGE 3)
  // ==========================================================================

  /**
   * Handle incoming streaming chunk
   * @private
   */
  handleStreamChunk(chunk, data) {
    if (!chunk) return;

    // Always accumulate in buffer
    this.streamBuffer += chunk;

    // Latch: content has streamed this send. Unlike streamBuffer (which
    // cleanupStreamingState empties on a terminal), this is reset ONLY at
    // send-start, so a mid-stream failure that finalises-then-throws (Foundry:
    // onError before throw) is still correctly classed mid-stream when
    // transport.catch reads it. Load-bearing for the no-mid-stream-retry rule.
    this._contentStreamed = true;

    const now = Date.now();
    const timeSinceLastRender = now - (this.lastRenderTime || 0);
    const chunksSinceLastRender = this.chunkCounter || 0;

    this.chunkCounter = chunksSinceLastRender + 1;

    logDebug("Processing chunk", {
      chunkLength: chunk.length,
      bufferLength: this.streamBuffer.length,
      chunksSinceLastRender: chunksSinceLastRender,
      timeSinceLastRender: timeSinceLastRender,
      preview: chunk.substring(0, 30),
    });

    // Throttle rendering - only render every 50ms OR every 10 chunks
    // This reduces O(n²) to O(n × k) where k << n
    const shouldRender =
      timeSinceLastRender > 50 || chunksSinceLastRender >= 10;

    if (shouldRender) {
      logDebug("Rendering throttled update", {
        trigger: timeSinceLastRender > 50 ? "time" : "chunks",
        chunkCount: chunksSinceLastRender,
        timeMs: timeSinceLastRender,
      });

      // Process markdown and update DOM (expensive operation)
      const html = this.processMarkdownWithFallback(this.streamBuffer);
      this.injectContent(html);

      // Auto-scroll to show new content
      this.scrollToBottom();

      // Reset throttling counters
      this.lastRenderTime = now;
      this.chunkCounter = 0;
    }

    // Update progress indicator (always - this is lightweight)
    if (this.progressIndicator) {
      try {
        this.progressIndicator.update({
          text: chunk,
          fullText: this.streamBuffer,
        });
      } catch (error) {
        logWarn("Progress indicator update failed:", error);
      }
    }

    // Call user callback (always - user may want all chunks)
    if (this.streamingCallbacks.onChunk) {
      this.streamingCallbacks.onChunk({
        text: chunk,
        fullText: this.streamBuffer,
        metadata: {
          chunkIndex: data?.chunkIndex || 0,
          timestamp: now,
          streamId: this.currentStreamId,
          wasRendered: shouldRender, // Indicate if this chunk triggered a render
        },
      });
    }

    // Call onProgress callback if provided (Stage 4 Phase 1)
    if (this.streamingCallbacks.onProgress && this.progressIndicator) {
      try {
        const progressData = this.progressIndicator.getProgressData();
        this.streamingCallbacks.onProgress(progressData);
      } catch (error) {
        logWarn("onProgress callback failed:", error);
      }
    }

    // Stage 6 Phase 2: Emit streamChunk event
    this._emitEvent("streamChunk", {
      chunk,
      buffer: this.streamBuffer,
      chunkIndex: data?.chunkIndex || this.chunkCounter,
    });
  }

  /**
   * Handle streaming completion
   * @private
   * @param {string} fullText - Complete response text
   * @param {Object} responseData - Response metadata
   * @param {string} [streamId] - Stream ID (for concurrent queue support)
   */
  async handleStreamComplete(fullText, responseData, streamId = null) {
    // Use passed streamId or fall back to current (for backwards compatibility)
    const resolveStreamId = streamId || this.currentStreamId;

    logInfo("Stream complete", {
      length: fullText.length,
      streamId: resolveStreamId,
    });

    // Phase 4: Mark API call end, processing start
    if (this._currentRequestTiming) {
      this._currentRequestTiming.apiCallEnd = performance.now();
      this._currentRequestTiming.processingStart = performance.now();
    }

    // Final markdown processing.
    // TC-3: a round that is only tool calls has no text to show. Injecting ""
    // would blank whatever the container holds, announce "Content updated" and
    // focus the empty container (which a screen reader voices as "blank"), so
    // the injection is skipped. A reply with text renders as before, and so
    // does one with neither text nor calls.
    const streamedToolCalls = responseData?.choices?.[0]?.message?.tool_calls;
    const isToolCallOnlyRound =
      !fullText &&
      Array.isArray(streamedToolCalls) &&
      streamedToolCalls.length > 0;
    if (!isToolCallOnlyRound) {
      const html = this.processMarkdownWithFallback(fullText);
      this.injectContent(html);
    }

    // Build response object
    let response = this.buildFinalResponse(fullText, responseData);

    // Stage 6 Phase 3: Post-process response if post-processor available
    if (this._postProcessor) {
      try {
        const postProcessContext = {
          model: this.model,
          streamId: this.currentStreamId,
          hasFile: !!this.currentFile,
        };
        response = await this._postProcessor.process(
          response,
          postProcessContext,
        );
        logDebug("Response post-processed", {
          processors: response.processed?.processors || [],
          duration: response.processed?.duration || 0,
        });

        // Emit responseProcessed event
        this._emitEvent("responseProcessed", {
          processors: response.processed?.processors || [],
          duration: response.processed?.duration || 0,
        });
      } catch (error) {
        logWarn("Post-processing failed, using original response:", error);
      }
    }

    // Phase 4: Mark processing end and build debug data
    if (this._currentRequestTiming) {
      this._currentRequestTiming.processingEnd = performance.now();
      this._buildDebugData(fullText, responseData, response);
    }

    // Call user callback FIRST
    if (this.streamingCallbacks.onComplete) {
      this.streamingCallbacks.onComplete(response);
    }

    // Complete progress indicator (Stage 4 Phase 1)
    if (this.progressIndicator) {
      try {
        this.progressIndicator.complete(responseData);
      } catch (error) {
        logWarn("Progress indicator completion failed:", error);
      }
    }

    // Stage 6 Phase 2: Emit streamComplete and afterRequest events
    this._emitEvent("streamComplete", {
      fullResponse: fullText,
      duration: response.metadata?.processingTime || 0,
    });

    this._emitEvent("afterRequest", {
      response: fullText,
      duration: response.metadata?.processingTime || 0,
      model: this.model,
      cached: false,
    });

    // Stage 6 Phase 5: Cache the response (if caching enabled and no file attached)
    if (
      this._cacheHandler &&
      this._cacheConfig.enabled &&
      !this.currentFile &&
      !this._requestHasTools
    ) {
      const cacheRequest = {
        userPrompt: this._lastUserPrompt, // We need to store this
        systemPrompt: this.systemPrompt,
        model: this.model,
        temperature: this.temperature,
        max_tokens: this.max_tokens,
        frequency_penalty: this.frequency_penalty,
        presence_penalty: this.presence_penalty,
        reasoning: this._reasoningConfig?.enabled
          ? { ...this._reasoningConfig }
          : null,
      };

      try {
        this._cacheHandler.set(cacheRequest, response);
        logDebug("Response cached");
      } catch (error) {
        logWarn("Failed to cache response:", error);
      }
    }

    // Announce completion
    this.announceToScreenReader("Response complete");

    // Resolve per-stream promise if available (for concurrent queue support)
    const streamPromise = this._streamPromises.get(resolveStreamId);
    if (streamPromise) {
      streamPromise.resolve(response);
      this._streamPromises.delete(resolveStreamId);
    } else if (this.streamCompletionPromise) {
      // Fallback: Resolve legacy single-stream promise (Issue #1 fix)
      this.streamCompletionPromise.resolve(response);
    }

    // Cleanup state
    this.cleanupStreamingState();
  }

  /**
   * Handle streaming error
   * @private
   */
  // Whether a stream error should be left for the retry loop instead of being
  // finalised now: only a PRE-STREAM (no content yet) retryable error, and only
  // when retry is enabled. On the final exhausted attempt this still returns
  // true and stands aside; the promise-catch path then finalises directly.
  _willRetryStreamStart(error) {
    return (
      !!this._retryHandler &&
      !!this._retryConfig.enabled &&
      !this._contentStreamed &&
      this._retryHandler.isRetryable(error)
    );
  }

  handleStreamError(error, streamId = null) {
    // Expected cancellation (AbortError): swallow, exactly as before.
    const isAbortError =
      error.name === "AbortError" ||
      error.message?.includes("aborted") ||
      error.message?.includes("BodyStreamBuffer was aborted");
    if (isAbortError) {
      logDebug("Stream aborted (expected cancellation in handleStreamError)", {
        errorName: error.name,
        message: error.message,
        alreadyCancelled: this.streamCancelled,
      });
      return;
    }

    // If the retry loop will own this error, stand aside — do NOT post the error,
    // announce, reject, or clean up. The loop retries; the terminal fires once
    // from the promise-catch (via _finaliseStreamError) only if it exhausts.
    if (this._willRetryStreamStart(error)) {
      logDebug("Stream error deferred to retry loop (pre-stream, retryable)", {
        errorName: error.name,
        message: error.message,
      });
      return;
    }

    this._finaliseStreamError(error, streamId);
  }

  // The single, idempotent terminal handler: posts the error, announces, rejects
  // the promise, and cleans up — exactly once per stream. Called by
  // handleStreamError for non-retryable / mid-stream / retry-off errors, and by
  // the promise-catch after the retry loop exhausts.
  _finaliseStreamError(error, streamId = null) {
    if (this._streamErrorFinalised) return;
    this._streamErrorFinalised = true;
    const resolveStreamId = streamId || this.currentStreamId;

    // Abort guard retained for the promise-catch entry point.
    const isAbortError =
      error.name === "AbortError" ||
      error.message?.includes("aborted") ||
      error.message?.includes("BodyStreamBuffer was aborted");
    if (isAbortError) {
      logDebug("Stream aborted (expected cancellation in finalise)", {
        errorName: error.name,
      });
      return;
    }

    // Real errors get full processing
    logError("Stream error:", error);

    // Phase 4: Build debug data for error case
    if (this._currentRequestTiming) {
      const now = performance.now();
      this._currentRequestTiming.apiCallEnd =
        this._currentRequestTiming.apiCallEnd || now;
      this._currentRequestTiming.processingEnd = now;
      this._buildDebugData(this.streamBuffer, null, null, error);
    }

    // Stage 6 Phase 2: Emit error event
    const retryHandler = this._retryHandler;
    this._emitEvent("error", {
      error,
      retryable: retryHandler ? retryHandler.isRetryable(error) : false,
      attempt: 0,
    });

    // Don't call onError for user-initiated cancellation
    if (this.streamingCallbacks.onError && !this.streamCancelled) {
      this.streamingCallbacks.onError(error);
    }

    // Reject per-stream promise if available (for concurrent queue support)
    if (!this.streamCancelled) {
      const streamPromise = this._streamPromises.get(resolveStreamId);
      if (streamPromise) {
        streamPromise.reject(error);
        this._streamPromises.delete(resolveStreamId);
      } else if (this.streamCompletionPromise) {
        // Fallback: Reject legacy single-stream promise
        this.streamCompletionPromise.reject(error);
      }
    }

    // Cleanup state
    this.cleanupStreamingState();
  }

  /**
   * Protect LaTeX math expressions from markdown-it processing.
   * Replaces \[...\], $$...$$, \(...\), and $...$ with placeholders,
   * returns the modified text and a restore function.
   * @private
   */
  _protectMathExpressions(text) {
    const placeholders = [];
    let idx = 0;

    function stash(match) {
      const key = "<!--MATH_PLACEHOLDER_" + idx++ + "-->";
      placeholders.push({ key, value: match });
      return key;
    }

    // Order matters: longer/greedy delimiters first
    // Display math: \[...\] (may span multiple lines)
    // Registers 61/62: stash nothing inside code, and mark unpaired "$" so MathJax
    // leaves prices alone. Falls back to plain replace without MathProtect helpers.
    const mathHelpers = window.MathProtect;
    const hasHelpers =
      !!mathHelpers &&
      typeof mathHelpers.outsideCode === "function" &&
      typeof mathHelpers.markPrices === "function";
    const outside = hasHelpers
      ? mathHelpers.outsideCode
      : (subject, re, fn) => subject.replace(re, fn);
    let result = outside(text, /\\\[[\s\S]*?\\\]/g, stash);
    // Display math: $$...$$ (may span multiple lines)
    result = outside(result, /\$\$[\s\S]*?\$\$/g, stash);
    // Inline math: \(...\)
    result = outside(result, /\\\(.*?\\\)/g, stash);
    // Inline math: $...$ (single line, not empty, not currency like $100)
    result = outside(result, /\$(?!\d)([^\$\n]+?)\$/g, function (m, inner) {
      // Guard: reject if the content looks like prose rather than maths.
      // Three or more consecutive space-separated words (not inside \text{})
      // indicate the model wrapped a whole sentence in a single $ pair.
      var stripped = inner.replace(/\\text\s*\{[^}]*\}/g, "");
      if (/[a-zA-Z]{2,}\s+[a-zA-Z]{2,}\s+[a-zA-Z]{2,}/.test(stripped)) {
        return m; // leave as-is — not real inline math
      }
      return stash(m);
    });
    // Bare brackets containing LaTeX commands: [ \frac{...} ]
    // Some local models omit the backslash on \[ \], outputting just [ ... ]
    result = outside(result, /\[\s*\\[a-zA-Z][^\]]*\]/g, function (m) {
      // Convert to proper \[...\] so MathJax recognises it as display math
      return stash("\\[" + m.slice(1, -1) + "\\]");
    });
    // Bare parentheses containing LaTeX commands: ( \rho )
    result = outside(result, /\(\s*\\[a-zA-Z][^\)]*\)/g, function (m) {
      // Convert to proper \(...\) so MathJax recognises it as inline math
      return stash("\\(" + m.slice(1, -1) + "\\)");
    });
    // Multiline bare display math with malformed closing:
    // [ on its own line, LaTeX content, then lone \ (model forgot the ])
    result = outside(result, /\[\s*\n([\s\S]*?)\n[ \t]*\\[ \t]*(?:\n|$)/g, function (m, inner) {
      if (/\\[a-zA-Z]/.test(inner)) {
        return stash("\\[" + inner.trim() + "\\]");
      }
      return m;
    });

    // options.pricesMarked: the shared core's own restore has already marked
    // prices, and marking twice nests the mathjax-ignore spans (MRC-117).
    function restore(html, options) {
      const marked = options && options.pricesMarked === true;
      let out = hasHelpers && !marked ? mathHelpers.markPrices(html) : html;
      for (let i = 0; i < placeholders.length; i++) {
        // HTML-escape < and > inside LaTeX so the browser does not parse them as tags.
        // MathJax reads decoded text nodes, so it still sees the correct characters.
        var safe = placeholders[i].value
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        out = out.split(placeholders[i].key).join(safe);
      }
      return out;
    }

    return { text: result, restore: restore };
  }

  /**
   * Should the shared MarkdownRenderCore render this embed's markdown?
   * Yes when the core is present and the off switch is not set. Resolved at
   * call time, never cached.
   * @returns {boolean}
   * @private
   */
  _useRenderCore() {
    const core = window.MarkdownRenderCore;
    if (!core || typeof core.render !== "function") return false;

    try {
      return localStorage.getItem(RENDER_CORE_SWITCH_KEY) !== RENDER_CORE_OFF_VALUE;
    } catch (error) {
      // Storage blocked: no switch can be set, so the core route stands.
      return true;
    }
  }

  /**
   * Process markdown with fallback to plain text.
   *
   * Which route runs, and why (MRC-117):
   * 1. Shared core: when markdown-it and window.MarkdownRenderCore are present
   *    and the off switch is not set. The embed stashes maths itself first
   *    (_protectMathExpressions, which also rescues bare "[ \frac{a}{b} ]"
   *    and "( \rho )", something the core does not do), hands the stashed text
   *    to the core with RENDER_CORE_OPTIONS, then restores. A core failure or
   *    an empty result falls through to route 2 below.
   * 2. The embed's own markdown-it, unchanged (core absent or switched off).
   * 3. MarkdownEditor's markdown-it, unchanged.
   * 4. Escaped text in a pre element, unchanged.
   * Sanitising stays in injectContent.
   * @private
   */
  processMarkdownWithFallback(text) {
    try {
      // Priority 0: the shared core, behind the markdown-it guard so that
      // routes 3 and 4 behave exactly as before when markdown-it is absent
      if (window.markdownit && this._useRenderCore()) {
        try {
          const math = this._protectMathExpressions(text);
          const html = window.MarkdownRenderCore.render(
            math.text,
            RENDER_CORE_OPTIONS,
          );
          if (html && typeof html === "string") {
            return math.restore(html, { pricesMarked: true });
          }
        } catch (coreError) {
          logWarn("Shared renderer failed, using the embed's own", coreError);
        }
      }

      // Priority 1: Use markdown-it directly (most reliable for returning HTML)
      if (window.markdownit) {
        // Create or reuse markdown-it instance
        if (!this._markdownItInstance) {
          this._markdownItInstance = window.markdownit({
            html: true,
            breaks: true,
            linkify: true,
            typographer: true,
          });

          // Add task lists plugin if available
          if (window.markdownitTaskLists) {
            this._markdownItInstance.use(window.markdownitTaskLists);
          }

          logDebug("Created markdown-it instance for embed");
        }

        // Protect LaTeX math from markdown-it escape processing
        const math = this._protectMathExpressions(text);
        const html = this._markdownItInstance.render(math.text);
        if (html && typeof html === "string") {
          return math.restore(html);
        }
      }

      // Priority 2: Try MarkdownEditor.md.render() if it has a markdown-it instance
      if (this.markdown?.md && typeof this.markdown.md.render === "function") {
        const math = this._protectMathExpressions(text);
        const html = this.markdown.md.render(math.text);
        if (html && typeof html === "string") {
          return math.restore(html);
        }
      }
    } catch (error) {
      logWarn("Markdown processing failed, using plain text", error);
    }

    // Fallback to plain text (proven pattern from Stage 1)
    return `<pre>${this.escapeHtml(text)}</pre>`;
  }

  /**
   * Scroll container to show newest content
   * @private
   */
  scrollToBottom() {
    if (!this.container) return;

    // Only auto-scroll if user hasn't manually scrolled up
    const isNearBottom =
      this.container.scrollTop + this.container.clientHeight >=
      this.container.scrollHeight - 50;

    if (isNearBottom) {
      this.container.scrollTop = this.container.scrollHeight;
    }
  }

  /**
   * Read the provider's stop signal out of a wire body or a stream's
   * responseData, without interpreting it.
   *
   * AW-23. Two shapes are accepted because the transports differ and neither
   * is wrong: Foundry v1's streaming path latches the reason across the stream
   * and carries it at the top level (its `choices` is whatever the last chunk
   * held, which may be empty), while every non-streaming body and the
   * OpenRouter streaming path carry it canonically on `choices[0]`. Top level
   * wins where both are present, because only the latch can be trusted to have
   * seen the terminal chunk.
   *
   * Returns null — never undefined, and never the string "undefined" — when
   * the wire carried no reason, so a consumer can distinguish "the provider
   * said nothing" from "the provider said it stopped".
   *
   * @param {Object} source - A parsed response body or a stream's responseData
   * @returns {{ finishReason: string|null, nativeFinishReason: string|null }}
   * @private
   */
  _readStopSignal(source) {
    const pick = (topLevel, fromChoice) => {
      if (typeof topLevel === "string" && topLevel) return topLevel;
      if (typeof fromChoice === "string" && fromChoice) return fromChoice;
      return null;
    };

    const choice = source?.choices?.[0];

    return {
      finishReason: pick(source?.finish_reason, choice?.finish_reason),
      nativeFinishReason: pick(
        source?.native_finish_reason,
        choice?.native_finish_reason,
      ),
    };
  }

  /**
   * Build final response object
   * @private
   */
  buildFinalResponse(text, responseData) {
    // AW-23: the provider's stop signal, carried through unchanged so a
    // consumer can refuse a reply the provider cut off. Always present as a
    // field, null when the wire carried no reason.
    const stopSignal = this._readStopSignal(responseData);

    const response = {
      text: text,
      html: this.processMarkdownWithFallback(text),
      markdown: text,
      raw: responseData,
      finishReason: stopSignal.finishReason,
      nativeFinishReason: stopSignal.nativeFinishReason,
      metadata: {
        model: responseData?.model || this.model,
        tokens: responseData?.usage || null,
        streamId: this.currentStreamId,
        processingTime: responseData?.processingTime || 0,
      },
    };

    // Reasoning summary accumulated from onReasoning text deltas during this
    // stream (Reasoning Disclosure). Attached only when present, so a
    // non-reasoning stream, or a cancel before the late summary burst, exposes
    // no empty field.
    if (
      this.streamReasoningBuffer &&
      this.streamReasoningBuffer.trim() !== ""
    ) {
      response.reasoning = this.streamReasoningBuffer;
    }

    // Modality step 2: non-text output accumulated from onImage payloads.
    // ATTACHED ONLY WHEN PRESENT, matching response.reasoning immediately
    // above and matching processResponse below — the two paths must expose the
    // identical key on the identical condition, or every consumer downstream
    // has to know which one served it.
    if (this.streamImageBuffer && this.streamImageBuffer.length > 0) {
      response.images = this.streamImageBuffer.slice();
    }

    // Modality step 4: the audio payload accumulated from onAudio snapshots,
    // on the same terms and the same condition as response.images above and
    // response.audio in processResponse below. Copied rather than aliased so a
    // consumer holding the response cannot be surprised by a later fold.
    if (this.streamAudioBuffer) {
      response.audio = Object.assign({}, this.streamAudioBuffer);
    }

    // TC-3: streamed tool calls, which the stream loops put at
    // responseData.choices[0].message.tool_calls (TC-2b). Read through
    // ModalityCore.normaliseMessage, resolved at call time, exactly as
    // processResponse does, and attached ONLY WHEN PRESENT in the same shape:
    // copies, `type` defaulting to "function", no `index` (a streamed entry
    // keeps the index it was merged by). Written out here and in
    // processResponse rather than shared, because prove-modality.mjs lifts each
    // method alone into a context that holds no other embed code.
    const modalityCore =
      typeof window !== "undefined" ? window.ModalityCore : null;
    const streamedMessage = responseData?.choices?.[0]?.message;
    const structured =
      modalityCore && streamedMessage
        ? modalityCore.normaliseMessage(streamedMessage)
        : null;
    if (
      structured &&
      Array.isArray(structured.toolCalls) &&
      structured.toolCalls.length > 0
    ) {
      response.toolCalls = structured.toolCalls.map((call) => ({
        id: call && call.id,
        type: (call && call.type) || "function",
        function: {
          name: call && call.function && call.function.name,
          arguments: call && call.function && call.function.arguments,
        },
      }));
    }

    return response;
  }

  /**
   * Cancel active streaming request
   *
   * @param {string} [reason='User cancelled'] - Cancellation reason
   *
   * @example
   * embed.cancelStreaming('User clicked stop button');
   */
  cancelStreaming(reason = "User cancelled") {
    if (!this.isStreaming) {
      logWarn("No active stream to cancel");
      return;
    }

    logInfo("Cancelling stream", { reason, streamId: this.currentStreamId });

    // Mark as cancelled BEFORE aborting (Issue #3 fix)
    this.streamCancelled = true;

    try {
      // Abort the request
      if (this.streamAbortController) {
        this.streamAbortController.abort();
      }

      // Stage 6 Phase 2: Emit cancel event
      this._emitEvent("cancel", { reason });

      // Announce cancellation
      this.announceToScreenReader("Streaming cancelled");

      // Resolve promise with partial response (don't call error handlers)
      if (this.streamCompletionPromise) {
        const partialResponse = this.buildFinalResponse(this.streamBuffer, {
          cancelled: true,
          reason,
        });
        this.streamCompletionPromise.resolve(partialResponse);
      }
    } catch (error) {
      logError("Error during cancellation:", error);
      // Even if abort fails, cleanup
    } finally {
      // Always cleanup state
      this.cleanupStreamingState();
    }
  }

  /**
   * Clean up streaming state
   * @private
   */
  cleanupStreamingState() {
    logDebug("Cleaning up streaming state", { streamId: this.currentStreamId });

    // Cleanup progress indicator (Stage 4 Phase 1)
    if (this.progressIndicator) {
      try {
        this.progressIndicator.cleanup();
      } catch (error) {
        logWarn("Progress indicator cleanup failed:", error);
      }
      this.progressIndicator = null;
    }

    // Stage 6 Phase 4: Release throttle slot
    if (this._throttleHandler && this._currentThrottleRequestId) {
      try {
        this._throttleHandler.release(this._currentThrottleRequestId);
        logDebug("Throttle slot released", {
          requestId: this._currentThrottleRequestId,
        });
      } catch (error) {
        logWarn("Failed to release throttle slot:", error);
      }
      this._currentThrottleRequestId = null;
    }

    this.isStreaming = false;
    this.processing = false;
    this.streamAbortController = null;
    this.streamBuffer = "";
    this.currentStreamId = null;

    // Clean up throttling state
    this.lastRenderTime = 0;
    this.chunkCounter = 0;
    this.streamContentElement = null;

    this.streamingCallbacks = {
      onChunk: null,
      onComplete: null,
      onError: null,
      onProgress: null,
    };
  }

  /**
   * Generate unique stream ID
   * @private
   */
  generateStreamId() {
    return `stream_${Date.now()}_${Math.random()
      .toString(36)
      .substring(2, 11)}`;
  }

  /**
   * Build comprehensive debug data from request
   * @private
   * @param {string} fullText - Response text
   * @param {Object} responseData - Raw response data
   * @param {Object} response - Processed response object
   * @param {Error} error - Error if request failed
   */
  _buildDebugData(fullText, responseData, response, error = null) {
    const timing = this._currentRequestTiming;
    if (!timing) return;

    // Capture memory after request (if available)
    let memoryAfter = null;
    if (performance.memory) {
      memoryAfter = {
        usedJSHeapSize: performance.memory.usedJSHeapSize,
        totalJSHeapSize: performance.memory.totalJSHeapSize,
      };
    }

    // Calculate timing durations
    const timingData = {
      validation:
        timing.validationEnd && timing.validationStart
          ? Math.round(timing.validationEnd - timing.validationStart)
          : null,
      preparation:
        timing.preparationEnd && timing.preparationStart
          ? Math.round(timing.preparationEnd - timing.preparationStart)
          : null,
      apiCall:
        timing.apiCallEnd && timing.apiCallStart
          ? Math.round(timing.apiCallEnd - timing.apiCallStart)
          : null,
      processing:
        timing.processingEnd && timing.processingStart
          ? Math.round(timing.processingEnd - timing.processingStart)
          : null,
      total:
        timing.processingEnd && timing.totalStart
          ? Math.round(timing.processingEnd - timing.totalStart)
          : null,
    };

    // Get compression metrics if available
    let compressionData = null;
    if (this.fileUtils && this.currentFileAnalysis?.compressionApplied) {
      compressionData = {
        enabled: true,
        applied: true,
        metrics: this.currentFileAnalysis.compressionMetrics || null,
      };
    } else if (this.fileUtils) {
      compressionData = {
        enabled: this.fileUtils.compressionConfig?.ENABLED || false,
        applied: false,
        metrics: null,
      };
    }

    // Build the debug data object
    this._lastRequestDebug = {
      request: timing.requestInfo || {
        model: this.model,
        temperature: this.temperature,
        maxTokens: this.max_tokens,
        systemPromptLength: this.systemPrompt?.length || 0,
        userPromptLength: 0,
        hasFile: !!this.currentFile,
        fileInfo: null,
        streaming: true,
        timestamp: new Date().toISOString(),
      },
      response: {
        success: !error,
        textLength: fullText?.length || 0,
        tokens: {
          prompt:
            responseData?.usage?.prompt_tokens ||
            response?.metadata?.tokens?.prompt ||
            0,
          completion:
            responseData?.usage?.completion_tokens ||
            response?.metadata?.tokens?.completion ||
            0,
          total:
            responseData?.usage?.total_tokens ||
            response?.metadata?.tokens?.total ||
            0,
        },
        processingTime: timingData.total,
        cached: responseData?.cached || false,
      },
      compression: compressionData,
      timing: timingData,
      memory:
        timing.memoryBefore || memoryAfter
          ? {
              before: timing.memoryBefore,
              after: memoryAfter,
            }
          : null,
      errors: error ? [error.message || String(error)] : null,
    };

    if (this._debugMode) {
      logInfo("Debug data captured:", this._lastRequestDebug);
    } else {
      logDebug("Debug data captured");
    }
  }
  // ==========================================================================
  // FILE HANDLING METHODS (Stage 2)
  // ==========================================================================

  /**
   * Attach a file (image or PDF) for the next request
   *
   * @param {File} file - The file to attach
   * @returns {Promise<Object>} Analysis results
   * @throws {Error} If file utilities not available or file invalid
   */
  async attachFile(file) {
    logInfo("Attaching file...", { name: file.name, size: file.size });

    // Check file utilities available
    if (!this.fileUtils) {
      throw new Error(
        "File utilities not available. Ensure openrouter-embed-file.js is loaded.",
      );
    }

    try {
      // Validate file TYPE first (size checked after compression)
      const { isImage, isAudio } = this.fileUtils.validateFileType(file, {
        allowAudio: true,
      });
      logDebug("File type validation passed", { isImage, isAudio });

      // CHECK IF IMAGE SHOULD BE COMPRESSED
      let processedFile = file;
      let compressionResult = null;
      const originalSize = file.size;

      if (
        isImage &&
        this.fileUtils.shouldCompress &&
        this.fileUtils.shouldCompress(file)
      ) {
        logInfo("Image exceeds threshold, compressing...");

        try {
          compressionResult = await this.fileUtils.compressImage(file);
          processedFile = compressionResult.file;

          logInfo("Compression successful", {
            originalSize: compressionResult.originalSize,
            compressedSize: compressionResult.compressedSize,
            savings: `${compressionResult.savings}%`,
            estimatedTimeSavings: `${compressionResult.estimatedTimeSavings}s`,
          });

          // Show compression notification
          if (this.showNotifications) {
            this.notifications.success(
              `Image optimised: ${(
                compressionResult.originalSize / 1024
              ).toFixed(0)}KB → ` +
                `${(compressionResult.compressedSize / 1024).toFixed(0)}KB. ` +
                `Estimated ${compressionResult.estimatedTimeSavings}s faster!`,
            );
          }
        } catch (compressionError) {
          logWarn("Compression failed, using original file", compressionError);

          if (this.showNotifications) {
            this.notifications.warning(
              "Image compression failed. Using original file (processing may be slower).",
            );
          }

          // Fall back to original file
          processedFile = file;
        }
      }

      // Validate PROCESSED file size (after compression or original file)
      try {
        this.fileUtils.validateFileSize(
          processedFile,
          compressionResult ? originalSize : null,
          { allowAudio: true },
        );
        logDebug("File size validation passed", {
          size: processedFile.size,
          wasCompressed: !!compressionResult,
        });
      } catch (sizeError) {
        logError("File size validation failed", {
          size: processedFile.size,
          maxSize: processedFile.type.startsWith("image/") ? "10MB" : "25MB",
        });
        throw sizeError;
      }

      // Analyse file (cost, pages, etc.) using PROCESSED file
      const analysis = await this.fileUtils.analyzeFile(processedFile);
      logInfo("File analysis complete", analysis);

      // Check cost and warn if high
      const costLevel = this.fileUtils.shouldWarnAboutCost(analysis.cost);

      if (costLevel === "red" && window.safeConfirm) {
        const confirmed = await window.safeConfirm(
          `This operation may cost ${this.fileUtils.formatCost(
            analysis.cost,
          )}. Continue?`,
          "High Cost Warning",
        );

        if (!confirmed) {
          logInfo("File attachment cancelled by user");
          throw new Error("Operation cancelled by user due to high cost");
        }
      } else if (costLevel === "orange" && this.showNotifications) {
        this.notifications.warning(
          `Estimated cost: ${this.fileUtils.formatCost(analysis.cost)}`,
        );
      }

      // Convert PROCESSED file to base64
      const base64Data = await this.fileUtils.fileToBase64(processedFile);
      logDebug("File converted to base64", { length: base64Data.length });

      // Store PROCESSED file data
      this.currentFile = processedFile;
      this.currentFileBase64 = base64Data;
      this.currentFileAnalysis = {
        ...analysis,
        compressionApplied: !!compressionResult,
        compressionMetrics: compressionResult || null,
        originalFile: compressionResult ? file : null,
      };

      logInfo("File attached successfully", {
        name: processedFile.name,
        type: processedFile.type,
        size: processedFile.size,
        originalSize: file.size,
        compressed: !!compressionResult,
        estimatedCost: analysis.cost,
      });

      // Notification (if not already shown by compression)
      if (this.showNotifications && !compressionResult) {
        this.notifications.success(
          `File attached: ${processedFile.name} (${(
            processedFile.size / 1024
          ).toFixed(0)} KB)`,
        );
      }

      // Screen reader announcement
      const announcement = compressionResult
        ? `Image optimised and attached: ${processedFile.name}`
        : `File attached: ${processedFile.name}`;
      this.announceToScreenReader(announcement);

      return {
        ...analysis,
        compressionApplied: !!compressionResult,
        compressionMetrics: compressionResult || null,
      };
    } catch (error) {
      logError("Failed to attach file", error);

      if (this.showNotifications) {
        this.notifications.error(`Failed to attach file: ${error.message}`);
      }

      throw error;
    }
  }

  /**
   * Clear the currently attached file
   */
  clearFile() {
    logInfo("Clearing attached file...");

    const hadFile = this.currentFile !== null;

    this.currentFile = null;
    this.currentFileBase64 = null;
    this.currentFileAnalysis = null;

    if (hadFile) {
      logInfo("File cleared");

      if (this.showNotifications) {
        this.notifications.info("File cleared");
      }

      this.announceToScreenReader("File cleared");
    } else {
      logDebug("No file to clear");
    }
  }

  /**
   * Analyse a file without attaching it
   *
   * @param {File} file - The file to analyse
   * @returns {Promise<Object>} Analysis results
   */
  async analyzeFile(file) {
    logInfo("Analysing file (without attaching)...", {
      name: file.name,
      size: file.size,
    });

    if (!this.fileUtils) {
      throw new Error(
        "File utilities not available. Ensure openrouter-embed-file.js is loaded.",
      );
    }

    // Validate
    this.fileUtils.validateFile(file);

    // Analyse
    const analysis = await this.fileUtils.analyzeFile(file);

    logInfo("File analysis complete", analysis);

    return analysis;
  }

  // ==========================================================================
  // CONFIGURATION UPDATE METHODS
  // ==========================================================================

  /**
   * Update AI model
   * @param {string} model - Model identifier
   */
  setModel(model) {
    if (typeof model !== "string" || !model.trim()) {
      throw new Error("Model must be a non-empty string");
    }

    const oldModel = this.model;
    this.model = model;
    logInfo(`Model updated: ${oldModel} → ${model}`);
  }

  /**
   * Update temperature
   * @param {number} temperature - Temperature value (0-2 per OpenAI surface)
   */
  setTemperature(temperature) {
    if (typeof temperature !== "number" || temperature < 0 || temperature > 2) {
      throw new Error("Temperature must be a number between 0 and 2");
    }

    const oldTemp = this.temperature;
    this.temperature = temperature;
    logInfo(`Temperature updated: ${oldTemp} → ${temperature}`);
  }

  /**
   * Update max tokens
   * @param {number} maxTokens - Maximum tokens for response
   */
  setMaxTokens(maxTokens) {
    if (typeof maxTokens !== "number" || maxTokens < 1) {
      throw new Error("Max tokens must be a positive number");
    }

    const oldTokens = this.max_tokens;
    this.max_tokens = maxTokens;
    logInfo(`Max tokens updated: ${oldTokens} → ${maxTokens}`);
  }

  /**
   * Update system prompt
   * @param {string|null} prompt - System prompt (null to remove)
   */
  setSystemPrompt(prompt) {
    if (prompt !== null && typeof prompt !== "string") {
      throw new Error("System prompt must be a string or null");
    }

    const hadPrompt = !!this.systemPrompt;
    const hasPrompt = !!prompt;
    this.systemPrompt = prompt;

    if (hadPrompt && !hasPrompt) {
      logInfo("System prompt removed");
    } else if (!hadPrompt && hasPrompt) {
      logInfo("System prompt added");
    } else {
      logInfo("System prompt updated");
    }
  }

  /**
   * Change output container
   * @param {string} containerId - New container ID
   */
  setContainer(containerId) {
    if (typeof containerId !== "string" || !containerId.trim()) {
      throw new Error("Container ID must be a non-empty string");
    }

    const newContainer = document.getElementById(containerId);
    if (!newContainer) {
      throw new Error(`Container with ID "${containerId}" not found in DOM`);
    }

    const oldContainerId = this.containerId;
    this.containerId = containerId;
    this.container = newContainer;

    // Same opt-out as the constructor. Without this the setting silently
    // reverted whenever a host swapped containers.
    this._applyContainerLiveRegion();

    logInfo(`Container updated: ${oldContainerId} → ${containerId}`);
  }

  /**
   * Apply (or deliberately withhold) the live-region attributes on the output
   * container, honouring config.announceContainer.
   *
   * WHY THIS IS OPTIONAL, AND WHY IT MATTERS MORE THAN IT LOOKS
   * ----------------------------------------------------------
   * A live region announces its WHOLE contents on every mutation, and
   * aria-atomic="true" guarantees it. Streamed output rewrites this container
   * on every token, so for a long response the screen reader re-reads the
   * entire accumulated text over and over — measured on a real NVDA listen of
   * the Image Describer, 3 August 2026: about 25 re-reads of a growing
   * document, ending around 400 words per pass, with the completion message
   * buried behind all of it.
   *
   * The default stays TRUE so existing hosts (chat) are unchanged; this is a
   * shared component and chat has its own owed screen-reader listen. Hosts that
   * stream long-form content into the container should pass
   * announceContainer: false and announce completion themselves.
   */
  _applyContainerLiveRegion() {
    if (!this.container) return;

    if (this.config && this.config.announceContainer === false) {
      // Explicitly "off" rather than simply absent: the host's markup may
      // already say aria-live="off", and an attribute left over from a previous
      // container assignment must not survive.
      this.container.setAttribute("aria-live", "off");
      this.container.removeAttribute("aria-atomic");
      logDebug("Container live region suppressed (announceContainer: false)");
      return;
    }

    this.container.setAttribute("aria-live", "polite");
    this.container.setAttribute("aria-atomic", "true");
  }

  // ==========================================================================
  // REASONING CONFIGURATION
  // ==========================================================================

  /**
   * Configure reasoning / extended thinking
   *
   * @param {Object} options - Reasoning configuration
   * @param {boolean} options.enabled - Enable/disable reasoning
   * @param {string|null} [options.effort] - Effort level: 'minimal'|'low'|'medium'|'high'|null
   * @param {number|null} [options.max_tokens] - Explicit reasoning token budget (null = adaptive)
   *
   * @example
   * // Adaptive (recommended for Claude 4.6 Opus)
   * embed.configureReasoning({ enabled: true });
   *
   * // Effort-based (older reasoning models like o4-mini)
   * embed.configureReasoning({ enabled: true, effort: 'high' });
   *
   * // Budget-based (explicit token limit)
   * embed.configureReasoning({ enabled: true, max_tokens: 10000 });
   *
   * // Disable
   * embed.configureReasoning({ enabled: false });
   */
  configureReasoning(options) {
    if (!options || typeof options !== "object") {
      logWarn("configureReasoning called with invalid options");
      return;
    }

    const validEffortLevels = ["minimal", "low", "medium", "high", null];

    if (typeof options.enabled === "boolean") {
      this._reasoningConfig.enabled = options.enabled;
    }

    if (options.effort !== undefined) {
      if (!validEffortLevels.includes(options.effort)) {
        logWarn(
          `Invalid reasoning effort level: "${options.effort}". ` +
            `Valid values: ${validEffortLevels.filter(Boolean).join(", ")}, or null for adaptive.`,
        );
      } else {
        this._reasoningConfig.effort = options.effort;
      }
    }

    if (options.max_tokens !== undefined) {
      if (
        options.max_tokens !== null &&
        (typeof options.max_tokens !== "number" || options.max_tokens < 1)
      ) {
        logWarn("Reasoning max_tokens must be a positive number or null");
      } else {
        this._reasoningConfig.max_tokens = options.max_tokens;
      }
    }

    logInfo("Reasoning configuration updated", { ...this._reasoningConfig });
  }

  /**
   * Get current reasoning configuration
   * @returns {Object} Current reasoning config
   */
  getReasoningConfig() {
    return { ...this._reasoningConfig };
  }

  /**
   * Check if reasoning is currently enabled
   * @returns {boolean} True if reasoning is enabled
   */
  isReasoningEnabled() {
    return this._reasoningConfig.enabled === true;
  }

  // ==========================================================================
  // ACCESSIBILITY HELPERS
  // ==========================================================================

  /**
   * Announce message to screen readers
   * @param {string} message - Message to announce
   */
  announceToScreenReader(message) {
    // Container already has aria-live="polite", so updates announce automatically
    // This is a placeholder for additional announcement logic if needed
    logDebug(`Screen reader announcement: ${message}`);
  }

  /**
   * Escape HTML to prevent XSS
   * @param {string} text - Text to escape
   * @returns {string} Escaped text
   */
  escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
  }

  // ==========================================================================
  // REQUEST CONTROL & ACCESSIBILITY (Phase 3)
  // ==========================================================================

  /**
   * Check if user prefers reduced motion
   *
   * Detects the prefers-reduced-motion: reduce media query which indicates
   * the user has requested minimal animation/motion in their system settings.
   *
   * @returns {boolean} True if reduced motion is preferred
   *
   * @example
   * if (embed.prefersReducedMotion()) {
   *   // Use non-streaming or simpler animations
   * }
   */
  prefersReducedMotion() {
    // Check for browser support first
    if (typeof window === "undefined" || !window.matchMedia) {
      logDebug(
        "matchMedia not supported, assuming no reduced motion preference",
      );
      return false;
    }

    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const prefers = mediaQuery.matches;

    logDebug("Reduced motion preference check", {
      prefersReducedMotion: prefers,
    });

    return prefers;
  }

  /**
   * Cancel an in-flight request (streaming or non-streaming)
   *
   * This is a unified cancellation method that works for both streaming
   * and non-streaming requests. For streaming requests, it delegates to
   * cancelStreaming(). For non-streaming requests or reduced motion fallbacks,
   * it aborts the underlying fetch request.
   *
   * @param {string} [reason='User cancelled'] - Reason for cancellation
   * @returns {boolean} True if a request was cancelled, false if no request in progress
   *
   * @example
   * const wasCancelled = embed.cancelRequest('User clicked stop');
   * console.log(wasCancelled ? 'Request cancelled' : 'No request to cancel');
   */
  cancelRequest(reason = "User cancelled") {
    logDebug("cancelRequest called", {
      reason,
      isStreaming: this.isStreaming,
      processing: this.processing,
      hasStreamController: !!this.streamAbortController,
      hasRequestController: !!this._requestAbortController,
    });

    // If streaming, use existing streaming cancellation
    if (this.isStreaming && this.streamAbortController) {
      this.cancelStreaming(reason);
      return true;
    }

    // If non-streaming request in progress (including reduced motion fallback)
    if (this.processing && this._requestAbortController) {
      logInfo("Cancelling non-streaming request", { reason });

      try {
        this._requestAbortController.abort();
        this.announceToScreenReader("Request cancelled");

        if (this.showNotifications && this.notifications.info) {
          this.notifications.info("Request cancelled");
        }
      } catch (error) {
        logError("Error during request cancellation:", error);
      } finally {
        this._requestAbortController = null;
        this.processing = false;
        this._reducedMotionFallbackActive = false;
      }

      return true;
    }

    logDebug("No request in progress to cancel");
    return false;
  }

  /**
   * Check if a request is currently in progress
   *
   * Returns true for both streaming and non-streaming requests.
   * This is the public API for checking request state.
   *
   * @returns {boolean} True if a request is active
   *
   * @example
   * if (embed.isRequestInProgress()) {
   *   showCancelButton();
   * }
   */
  isRequestInProgress() {
    const inProgress = this.processing || this.isStreaming;
    logDebug("Request in progress check", {
      processing: this.processing,
      isStreaming: this.isStreaming,
      result: inProgress,
    });
    return inProgress;
  }

  /**
   * Get the current AbortController (for advanced usage)
   *
   * Returns the active abort controller for either streaming or
   * non-streaming requests. Returns null if no request is in progress.
   *
   * Note: For most use cases, prefer cancelRequest() instead.
   *
   * @returns {AbortController|null} Current abort controller or null
   *
   * @example
   * const controller = embed.getAbortController();
   * if (controller) {
   *   controller.signal.addEventListener('abort', () => {
   *     console.log('Request was aborted');
   *   });
   * }
   */
  getAbortController() {
    // Return streaming controller if streaming, otherwise request controller
    if (this.isStreaming && this.streamAbortController) {
      return this.streamAbortController;
    }
    return this._requestAbortController;
  }

  // ==========================================================================
  // STATE GETTERS
  // ==========================================================================

  /**
   * Check if request is currently processing
   * @returns {boolean}
   */
  isProcessing() {
    return this.processing;
  }

  /**
   * Get last successful response
   * @returns {Object|null}
   */
  getLastResponse() {
    return this.lastResponse;
  }

  /**
   * Get the scrubbed snapshot of the last shaped wire request.
   *
   * Captured in buildOptions() before any providerConfig injection and passed
   * through _scrubWireRequest(), so it carries model, messages and sampling
   * fields but never a credential, providerConfig, headers or token. Intended
   * for the Chat developer panel.
   *
   * @returns {Object|null} The scrubbed wire request, or null if none yet.
   */
  getLastWireRequest() {
    return this._lastWireRequest || null;
  }

  /**
   * Get last error
   * @returns {Error|null}
   */
  getLastError() {
    return this.lastError;
  }

  /**
   * Get current configuration
   * @returns {Object}
   */
  getConfig() {
    return {
      containerId: this.containerId,
      model: this.model,
      systemPrompt: this.systemPrompt,
      temperature: this.temperature,
      max_tokens: this.max_tokens,
      top_p: this.top_p,
      frequency_penalty: this.frequency_penalty,
      presence_penalty: this.presence_penalty,
      showNotifications: this.showNotifications,
      enableLogging: this.enableLogging,
      // Phase 3 additions
      respectReducedMotion: this.respectReducedMotion,
      allowCancellation: this.allowCancellation,
    };
  }

  // ==========================================================================
  // DEBUG DATA COLLECTION (Phase 4)
  // ==========================================================================

  /**
   * Get debug data from the last request
   *
   * Returns comprehensive debug information including request parameters,
   * response metrics, timing data, compression info, and memory usage.
   * Returns null if no request has been made yet.
   *
   * @returns {Object|null} Debug data object or null
   *
   * @example
   * const debug = embed.getLastRequestDebug();
   * if (debug) {
   *   console.log('API call took:', debug.timing.apiCall, 'ms');
   *   console.log('Tokens used:', debug.response.tokens.total);
   * }
   */
  getLastRequestDebug() {
    return this._lastRequestDebug;
  }

  /**
   * Enable or disable debug mode
   *
   * When enabled, provides verbose logging during requests including
   * detailed timing information and debug data capture notifications.
   *
   * @param {boolean} enabled - Whether to enable debug mode
   *
   * @example
   * embed.setDebugMode(true);
   * await embed.sendRequest('Test prompt');
   * console.log(embed.getLastRequestDebug());
   */
  setDebugMode(enabled) {
    this._debugMode = !!enabled;
    logInfo(`Debug mode ${this._debugMode ? "enabled" : "disabled"}`);
  }

  /**
   * Check if debug mode is currently enabled
   *
   * @returns {boolean} True if debug mode is enabled
   *
   * @example
   * if (embed.isDebugMode()) {
   *   console.log('Verbose logging is active');
   * }
   */
  isDebugMode() {
    return this._debugMode;
  }

  // ==========================================================================
  // RETRY CONFIGURATION & EXECUTION (Stage 6 Phase 1)
  // ==========================================================================

  /**
   * Execute a function with retry logic
   *
   * @private
   * @param {Function} fn - Async function to execute
   * @param {AbortSignal} [signal] - Optional abort signal
   * @returns {Promise<any>} Result of successful execution
   */
  async _executeWithRetry(fn, signal = null) {
    if (!this._retryHandler) {
      // No retry handler, execute directly
      return fn();
    }

    // Create retry callback that shows notifications
    const onRetryCallback = (attempt, delay, error) => {
      logInfo(`Retry attempt ${attempt} in ${delay}ms`, {
        error: error.message,
        status: error.status,
      });

      // Show notification if enabled
      if (this.showNotifications && this.notifications.warning) {
        const seconds = Math.round(delay / 1000);
        this.notifications.warning(
          `Request failed, retrying in ${seconds}s (attempt ${attempt}/${this._retryConfig.maxRetries})...`,
        );
      }

      // Announce to screen reader
      this.announceToScreenReader(`Retrying request, attempt ${attempt}`);

      // Call user's onRetry callback if provided
      if (typeof this._retryConfig.onRetry === "function") {
        try {
          this._retryConfig.onRetry(attempt, delay, error);
        } catch (callbackError) {
          logWarn("User onRetry callback error:", callbackError);
        }
      }
    };

    return this._retryHandler.execute(fn, { onRetry: onRetryCallback }, signal);
  }

  /**
   * Configure retry behaviour
   *
   * @param {Object} options - Retry configuration options
   * @param {boolean} [options.enabled] - Enable/disable retry
   * @param {number} [options.maxRetries] - Maximum retry attempts
   * @param {number} [options.initialDelay] - Initial delay in ms
   * @param {number} [options.maxDelay] - Maximum delay cap in ms
   * @param {number} [options.backoffMultiplier] - Delay multiplier
   * @param {boolean} [options.jitter] - Add randomness to delays
   * @param {Function} [options.onRetry] - Callback for retry events
   * @returns {OpenRouterEmbed} For chaining
   *
   * @example
   * embed.configureRetry({
   *   enabled: true,
   *   maxRetries: 5,
   *   onRetry: (attempt, delay, error) => {
   *     console.log(`Retry ${attempt} in ${delay}ms due to: ${error.message}`);
   *   }
   * });
   */
  configureRetry(options) {
    if (!options || typeof options !== "object") {
      logWarn("configureRetry called with invalid options");
      return this;
    }

    // Update local config
    this._retryConfig = { ...this._retryConfig, ...options };

    // Create or update retry handler
    if (this._retryConfig.enabled) {
      if (!window.EmbedRetryHandlerClass) {
        logWarn("Cannot enable retry: EmbedRetryHandlerClass not available");
        return this;
      }

      if (!this._retryHandler) {
        this._retryHandler = new window.EmbedRetryHandlerClass(
          this._retryConfig,
        );
        logInfo("Retry handler created");
      } else {
        this._retryHandler.configure(this._retryConfig);
        logInfo("Retry handler updated");
      }
    }

    logDebug("Retry configuration updated", this._retryConfig);
    return this;
  }

  /**
   * Get current retry configuration
   *
   * @returns {Object} Current retry configuration
   *
   * @example
   * const config = embed.getRetryConfig();
   * console.log('Retry enabled:', config.enabled);
   * console.log('Max retries:', config.maxRetries);
   */
  getRetryConfig() {
    return { ...this._retryConfig };
  }

  /**
   * Get retry statistics
   *
   * @returns {Object|null} Retry statistics or null if retry not enabled
   *
   * @example
   * const stats = embed.getRetryStats();
   * if (stats) {
   *   console.log('Total retries:', stats.totalRetries);
   *   console.log('Successful retries:', stats.successfulRetries);
   * }
   */
  getRetryStats() {
    if (!this._retryHandler) {
      return null;
    }
    return this._retryHandler.getStats();
  }

  /**
   * Reset retry statistics
   *
   * @example
   * embed.resetRetryStats();
   */
  resetRetryStats() {
    if (this._retryHandler) {
      this._retryHandler.resetStats();
      logDebug("Retry statistics reset");
    }
  }

  /**
   * Check if retry is currently enabled and available
   *
   * @returns {boolean} True if retry is enabled and handler is available
   *
   * @example
   * if (embed.isRetryEnabled()) {
   *   console.log('Automatic retry is active');
   * }
   */
  isRetryEnabled() {
    return this._retryConfig.enabled && !!this._retryHandler;
  }

  // ==========================================================================
  // PROVIDER CONFIGURATION API (Stage 2 Task 2.2)
  // ==========================================================================
  // Wires provider-specific transport configuration (proxy URL, user token,
  // etc.) into per-request options. Mirrors the configureRetry/getRetryConfig/
  // isRetryEnabled triplet pattern from Stage 6.
  //
  // OpenRouter's API key is read from localStorage by window.openRouterClient
  // and is intentionally not configured through this method. Providers that
  // own their own transport (Foundry, and future Stage 4/5 adapters) read
  // their configuration from options.providerConfig, which buildOptions()
  // injects from this._providerConfigs[provider.id] on every dispatch.

  /**
   * Set or merge configuration for a transport-owning provider.
   *
   * Validates that the providerId matches a registered provider that owns
   * its transport (has streamRequest or request methods). OpenRouter is
   * rejected explicitly because its transport stays with window.openRouterClient
   * and reads its credentials from localStorage.
   *
   * @param {string} providerId - Provider id (e.g. 'azure-openai')
   * @param {Object} config - Provider config object
   * @param {string} config.proxyUrl - Required; must start with http(s)://
   * @param {string} [config.userToken] - Optional opaque token for the proxy
   * @returns {OpenRouterEmbed} For chaining
   * @throws {Error} If providerId is not a registered transport-owning provider,
   *                 or if config.proxyUrl is missing/malformed
   *
   * @example
   * embed.configureProvider('azure-openai', {
   *   proxyUrl: 'https://my-worker.workers.dev',
   *   userToken: 'optional-shared-secret'
   * });
   */
  configureProvider(providerId, config) {
    // Validate providerId
    if (typeof providerId !== "string" || !providerId.trim()) {
      throw new Error(
        "configureProvider: providerId must be a non-empty string"
      );
    }
    const id = providerId.trim();

    // Validate config object
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error(
        `configureProvider: config must be an object (provider: '${id}')`
      );
    }

    // Validate provider is registered AND owns its transport.
    // Transport-owning providers expose streamRequest or request methods (per
    // architecture decision A3). OpenRouter does not — its transport stays
    // with window.openRouterClient. Rejecting OpenRouter explicitly prevents
    // silent no-ops; rejecting unknown providers prevents typos.
    const registry = window.EmbedProviderRegistry;
    if (!registry || typeof registry.get !== "function") {
      throw new Error(
        "configureProvider: EmbedProviderRegistry not available (script load order issue)"
      );
    }

    const provider = registry.get(id);
    if (!provider) {
      const registered = typeof registry.list === "function"
        ? registry.list().join(", ") || "(none)"
        : "(unknown)";
      throw new Error(
        `configureProvider: no provider registered with id '${id}'. ` +
        `Registered: ${registered}`
      );
    }

    const ownsTransport =
      typeof provider.streamRequest === "function" ||
      typeof provider.request === "function";

    if (!ownsTransport) {
      throw new Error(
        `configureProvider: provider '${id}' does not own its transport ` +
        `and is not configured through this method (e.g. OpenRouter reads its ` +
        `credentials from localStorage via window.openRouterClient)`
      );
    }

    // Validate proxyUrl
    if (typeof config.proxyUrl !== "string" || !config.proxyUrl.trim()) {
      throw new Error(
        `configureProvider: config.proxyUrl must be a non-empty string (provider: '${id}')`
      );
    }

    const trimmedProxyUrl = config.proxyUrl.trim();
    if (!/^https?:\/\//i.test(trimmedProxyUrl)) {
      throw new Error(
        `configureProvider: config.proxyUrl must start with http:// or https:// (provider: '${id}'), got: '${trimmedProxyUrl}'`
      );
    }

    // Validate userToken if present
    if (
      config.userToken !== undefined &&
      config.userToken !== null &&
      (typeof config.userToken !== "string" || !config.userToken.trim())
    ) {
      throw new Error(
        `configureProvider: config.userToken must be a non-empty string if provided (provider: '${id}')`
      );
    }

    // Store normalised config (mirror the trim + trailing-slash strip the
    // Foundry adapter's readProviderConfig does so the round-trip is symmetric)
    this._providerConfigs[id] = {
      proxyUrl: trimmedProxyUrl.replace(/\/$/, ""),
      userToken:
        typeof config.userToken === "string" && config.userToken.trim()
          ? config.userToken.trim()
          : null,
    };

    logInfo(`Provider configured: '${id}'`, {
      proxyUrlSet: true,
      userTokenSet: !!this._providerConfigs[id].userToken,
    });

    return this;
  }

  /**
   * Get the current configuration for a provider.
   *
   * Returns a copy to prevent external mutation. Returns null for providers
   * that have not been configured on this instance — including OpenRouter,
   * which is never configured through this mechanism.
   *
   * @param {string} providerId - Provider id
   * @returns {Object|null} { proxyUrl, userToken } copy or null
   *
   * @example
   * const cfg = embed.getProviderConfig('azure-openai');
   * if (cfg) console.log('Proxy URL:', cfg.proxyUrl);
   */
  getProviderConfig(providerId) {
    if (typeof providerId !== "string" || !providerId.trim()) {
      return null;
    }
    const cfg = this._providerConfigs[providerId.trim()];
    if (!cfg) return null;
    // Return a copy to prevent external mutation
    return { proxyUrl: cfg.proxyUrl, userToken: cfg.userToken };
  }

  /**
   * Check whether a provider has been configured on this embed instance.
   *
   * @param {string} providerId - Provider id
   * @returns {boolean} True if configureProvider has been called successfully
   *
   * @example
   * if (embed.isProviderConfigured('azure-openai')) {
   *   // Safe to send a Foundry request
   * }
   */
  isProviderConfigured(providerId) {
    if (typeof providerId !== "string" || !providerId.trim()) {
      return false;
    }
    return !!this._providerConfigs[providerId.trim()];
  }

  // ==========================================================================
  // EVENT EMITTER API (Stage 6 Phase 2)
  // ==========================================================================

  /**
   * Emit an event (internal helper)
   *
   * @private
   * @param {string} event - Event name
   * @param {any} data - Event data
   */
  _emitEvent(event, data) {
    if (this._eventEmitter) {
      try {
        this._eventEmitter.emit(event, data);
      } catch (error) {
        logWarn(`Error emitting event '${event}':`, error);
      }
    }
  }

  /**
   * Subscribe to an event
   *
   * @param {string} event - Event name
   * @param {Function} handler - Event handler
   * @returns {Function|null} Unsubscribe function, or null if events not available
   *
   * @example
   * const unsubscribe = embed.on('beforeRequest', (data) => {
   *   console.log('Request starting:', data.userPrompt);
   * });
   * // Later: unsubscribe();
   */
  on(event, handler) {
    if (!this._eventEmitter) {
      logWarn("Events not available - EmbedEventEmitterClass not loaded");
      return null;
    }
    return this._eventEmitter.on(event, handler);
  }

  /**
   * Subscribe to an event (one-time only)
   *
   * @param {string} event - Event name
   * @param {Function} handler - Event handler
   * @returns {Function|null} Unsubscribe function, or null if events not available
   *
   * @example
   * embed.once('streamComplete', (data) => {
   *   console.log('Stream finished:', data.fullResponse.length);
   * });
   */
  once(event, handler) {
    if (!this._eventEmitter) {
      logWarn("Events not available - EmbedEventEmitterClass not loaded");
      return null;
    }
    return this._eventEmitter.once(event, handler);
  }

  /**
   * Unsubscribe from an event
   *
   * @param {string} event - Event name
   * @param {Function} handler - Handler to remove
   * @returns {boolean} True if handler was removed
   *
   * @example
   * embed.off('error', myErrorHandler);
   */
  off(event, handler) {
    if (!this._eventEmitter) {
      return false;
    }
    return this._eventEmitter.off(event, handler);
  }

  /**
   * Remove all event listeners
   *
   * @param {string} [event] - Optional event name. If omitted, removes all listeners.
   *
   * @example
   * embed.removeAllListeners('error'); // Remove error handlers only
   * embed.removeAllListeners();        // Remove all handlers
   */
  removeAllListeners(event) {
    if (this._eventEmitter) {
      this._eventEmitter.removeAllListeners(event);
    }
  }

  /**
   * Get listener count for an event
   *
   * @param {string} event - Event name
   * @returns {number} Number of registered handlers
   */
  listenerCount(event) {
    if (!this._eventEmitter) {
      return 0;
    }
    return this._eventEmitter.listenerCount(event);
  }

  /**
   * Get all registered event names
   *
   * @returns {string[]} Array of event names with at least one handler
   */
  eventNames() {
    if (!this._eventEmitter) {
      return [];
    }
    return this._eventEmitter.eventNames();
  }

  /**
   * Check if events are enabled and available
   *
   * @returns {boolean} True if event emitter is available
   */
  isEventsEnabled() {
    return !!this._eventEmitter;
  }

  // ==========================================================================
  // POST-PROCESSOR API (Stage 6 Phase 3)
  // ==========================================================================

  /**
   * Add a post-processor to the pipeline
   *
   * @param {string} name - Unique processor name
   * @param {Function} processor - Processor function: (response, context) => processedResponse
   * @param {Object} [options] - Processor options
   * @param {number} [options.priority=100] - Execution priority (lower = earlier)
   * @param {boolean} [options.enabled=true] - Whether processor is enabled
   * @returns {OpenRouterEmbed} For chaining
   *
   * @example
   * embed.addPostProcessor('extractData', (response, context) => {
   *   return { ...response, customData: parseData(response.text) };
   * }, { priority: 50 });
   */
  addPostProcessor(name, processor, options = {}) {
    if (!this._postProcessor) {
      logWarn(
        "Post-processor not available - EmbedPostProcessorClass not loaded",
      );
      return this;
    }
    this._postProcessor.add(name, processor, options);
    return this;
  }

  /**
   * Remove a post-processor from the pipeline
   *
   * @param {string} name - Processor name to remove
   * @returns {boolean} True if processor was removed
   *
   * @example
   * embed.removePostProcessor('extractData');
   */
  removePostProcessor(name) {
    if (!this._postProcessor) {
      return false;
    }
    return this._postProcessor.remove(name);
  }

  /**
   * Enable or disable a post-processor
   *
   * @param {string} name - Processor name
   * @param {boolean} enabled - Whether to enable
   * @returns {boolean} True if processor was found and updated
   *
   * @example
   * embed.setPostProcessorEnabled('sanitiseHTML', false);
   */
  setPostProcessorEnabled(name, enabled) {
    if (!this._postProcessor) {
      return false;
    }
    return this._postProcessor.setEnabled(name, enabled);
  }

  /**
   * Get list of registered post-processor names
   *
   * @returns {string[]} Processor names in priority order
   *
   * @example
   * const processors = embed.getPostProcessorNames();
   * console.log('Active processors:', processors.join(', '));
   */
  getPostProcessorNames() {
    if (!this._postProcessor) {
      return [];
    }
    return this._postProcessor.getProcessorNames();
  }

  /**
   * Add a built-in post-processor
   *
   * Convenience method to add one of the built-in processors.
   *
   * @param {string} name - Built-in processor name: 'extractJSON', 'extractLaTeX', 'sanitiseHTML', 'trim'
   * @param {Object} [options] - Processor options (priority, enabled)
   * @returns {OpenRouterEmbed} For chaining
   *
   * @example
   * embed.addBuiltInPostProcessor('extractJSON', { priority: 10 });
   * embed.addBuiltInPostProcessor('sanitiseHTML', { priority: 20 });
   */
  addBuiltInPostProcessor(name, options = {}) {
    if (!this._postProcessor) {
      logWarn(
        "Post-processor not available - EmbedPostProcessorClass not loaded",
      );
      return this;
    }

    const builtIn = window.EmbedPostProcessorClass?.builtIn;
    if (!builtIn || typeof builtIn[name] !== "function") {
      logWarn(`Built-in processor '${name}' not found`);
      return this;
    }

    this._postProcessor.add(name, builtIn[name], options);
    logInfo(`Built-in post-processor '${name}' added`);
    return this;
  }

  /**
   * Check if post-processing is enabled and available
   *
   * @returns {boolean} True if post-processor is available
   *
   * @example
   * if (embed.isPostProcessorEnabled()) {
   *   embed.addBuiltInPostProcessor('extractJSON');
   * }
   */
  isPostProcessorEnabled() {
    return !!this._postProcessor;
  }

  // ==========================================================================
  // THROTTLE API (Stage 6 Phase 4)
  // ==========================================================================

  /**
   * Configure throttle behaviour
   *
   * @param {Object} options - Throttle configuration
   * @param {number} [options.debounceDelay] - Debounce delay in ms (0 = disabled)
   * @param {number} [options.throttleInterval] - Min time between requests in ms (0 = disabled)
   * @param {number} [options.maxConcurrent] - Max concurrent requests
   * @param {Function} [options.onThrottled] - Callback when request is throttled
   * @returns {OpenRouterEmbed} For chaining
   *
   * @example
   * embed.configureThrottle({
   *   throttleInterval: 1000,  // 1 request per second
   *   maxConcurrent: 2,        // Allow 2 concurrent requests
   *   onThrottled: (waitTime, reason) => {
   *     console.log(`Throttled for ${waitTime}ms: ${reason}`);
   *     return true; // Allow waiting (return false to reject)
   *   }
   * });
   */
  configureThrottle(options) {
    if (!options || typeof options !== "object") {
      logWarn("configureThrottle called with invalid options");
      return this;
    }

    // Update local config
    this._throttleConfig = { ...this._throttleConfig, ...options };

    // Create or update throttle handler
    if (!window.EmbedThrottleClass) {
      logWarn("Cannot configure throttle: EmbedThrottleClass not available");
      return this;
    }

    if (!this._throttleHandler) {
      this._throttleHandler = new window.EmbedThrottleClass(
        this._throttleConfig,
      );

      // Connect event emitter if available
      if (this._eventEmitter) {
        this._throttleHandler._emitEvent = (event, data) => {
          this._emitEvent(event, data);
        };
      }

      logInfo("Throttle handler created");
    } else {
      this._throttleHandler.configure(this._throttleConfig);
      logInfo("Throttle handler updated");
    }

    logDebug("Throttle configuration updated", this._throttleConfig);
    return this;
  }

  /**
   * Get current throttle configuration
   *
   * @returns {Object} Current throttle configuration
   *
   * @example
   * const config = embed.getThrottleConfig();
   * console.log('Throttle interval:', config.throttleInterval);
   */
  getThrottleConfig() {
    return { ...this._throttleConfig };
  }

  /**
   * Get throttle statistics
   *
   * @returns {Object|null} Throttle statistics or null if throttle not available
   *
   * @example
   * const stats = embed.getThrottleStats();
   * if (stats) {
   *   console.log('Throttled count:', stats.throttledCount);
   *   console.log('Total requests:', stats.totalRequests);
   * }
   */
  getThrottleStats() {
    if (!this._throttleHandler) {
      return null;
    }
    return this._throttleHandler.getStats();
  }

  /**
   * Reset throttle statistics
   *
   * @example
   * embed.resetThrottleStats();
   */
  resetThrottleStats() {
    if (this._throttleHandler) {
      this._throttleHandler.resetStats();
      logDebug("Throttle statistics reset");
    }
  }

  /**
   * Check if throttle is currently enabled and active
   *
   * Throttle is considered enabled if the handler is available AND
   * at least one throttling feature is configured (debounce, throttle interval,
   * or concurrent limit less than Infinity).
   *
   * @returns {boolean} True if throttle is enabled and active
   *
   * @example
   * if (embed.isThrottleEnabled()) {
   *   console.log('Request throttling is active');
   * }
   */
  isThrottleEnabled() {
    return !!(
      this._throttleHandler &&
      (this._throttleConfig.debounceDelay > 0 ||
        this._throttleConfig.throttleInterval > 0 ||
        this._throttleConfig.maxConcurrent < Infinity)
    );
  }

  /**
   * Check if a request can proceed immediately (not throttled)
   *
   * @returns {boolean} True if request can proceed without waiting
   *
   * @example
   * if (embed.canProceedWithRequest()) {
   *   await embed.sendStreamingRequest({ userPrompt: 'Hello' });
   * } else {
   *   console.log('Request would be throttled');
   * }
   */
  canProceedWithRequest() {
    if (!this._throttleHandler) {
      return true; // No throttle = always can proceed
    }
    return this._throttleHandler.canProceed();
  }

  /**
   * Get time until next request is allowed
   *
   * @returns {number} Wait time in ms (0 if can proceed now)
   *
   * @example
   * const waitTime = embed.getThrottleWaitTime();
   * if (waitTime > 0) {
   *   console.log(`Must wait ${waitTime}ms before next request`);
   * }
   */
  getThrottleWaitTime() {
    if (!this._throttleHandler) {
      return 0;
    }
    return this._throttleHandler.getWaitTime();
  }

  // ==========================================================================
  // CACHE API (Stage 6 Phase 5)
  // ==========================================================================

  /**
   * Configure cache behaviour
   *
   * @param {Object} options - Cache configuration
   * @param {boolean} [options.enabled] - Enable caching
   * @param {number} [options.maxEntries] - Maximum cached responses
   * @param {number} [options.ttl] - Time-to-live in ms
   * @param {Function} [options.keyGenerator] - Custom key generator: (request) => string
   * @param {string} [options.storage] - 'memory' or 'sessionStorage'
   * @param {string[]} [options.excludeModels] - Models to never cache
   * @param {Function} [options.onCacheHit] - Callback: (key, response) => void
   * @param {Function} [options.onCacheMiss] - Callback: (key) => void
   * @returns {OpenRouterEmbed} For chaining
   *
   * @example
   * embed.configureCache({
   *   enabled: true,
   *   maxEntries: 50,
   *   ttl: 1800000, // 30 minutes
   *   onCacheHit: (key, response) => {
   *     console.log('Cache hit:', key);
   *   }
   * });
   */
  configureCache(options) {
    if (!options || typeof options !== "object") {
      logWarn("configureCache called with invalid options");
      return this;
    }

    // Update local config
    this._cacheConfig = { ...this._cacheConfig, ...options };

    // Create or update cache handler
    if (this._cacheConfig.enabled) {
      if (!window.EmbedCacheClass) {
        logWarn("Cannot enable cache: EmbedCacheClass not available");
        return this;
      }

      if (!this._cacheHandler) {
        this._cacheHandler = new window.EmbedCacheClass(this._cacheConfig);

        // Connect event emitter if available
        if (this._eventEmitter) {
          this._cacheHandler._emitEvent = (event, data) => {
            this._emitEvent(event, data);
          };
        }

        logInfo("Cache handler created");
      } else {
        this._cacheHandler.configure(this._cacheConfig);
        logInfo("Cache handler updated");
      }
    }

    logDebug("Cache configuration updated", this._cacheConfig);
    return this;
  }

  /**
   * Get current cache configuration
   *
   * @returns {Object} Current cache configuration
   *
   * @example
   * const config = embed.getCacheConfig();
   * console.log('Cache enabled:', config.enabled);
   * console.log('TTL:', config.ttl);
   */
  getCacheConfig() {
    return { ...this._cacheConfig };
  }

  /**
   * Get cache statistics
   *
   * @returns {Object|null} Cache statistics or null if cache not available
   *
   * @example
   * const stats = embed.getCacheStats();
   * if (stats) {
   *   console.log('Cache size:', stats.size);
   *   console.log('Hit rate:', (stats.hitRate * 100).toFixed(1) + '%');
   * }
   */
  getCacheStats() {
    if (!this._cacheHandler) {
      return null;
    }
    return this._cacheHandler.getStats();
  }

  /**
   * Clear all cached responses
   *
   * @example
   * embed.clearCache();
   */
  clearCache() {
    if (this._cacheHandler) {
      this._cacheHandler.clear();
      logDebug("Cache cleared");
    }
  }

  /**
   * Check if cache is currently enabled and available
   *
   * @returns {boolean} True if cache is enabled and handler is available
   *
   * @example
   * if (embed.isCacheEnabled()) {
   *   console.log('Response caching is active');
   * }
   */
  isCacheEnabled() {
    return this._cacheConfig.enabled && !!this._cacheHandler;
  }

  // ==========================================================================
  // PREPROCESSOR API (Stage 6 Phase 6)
  // ==========================================================================

  /**
   * Configure preprocessor behaviour
   *
   * @param {Object} options - Preprocessor configuration
   * @param {boolean} [options.enabled] - Enable preprocessing
   * @returns {OpenRouterEmbed} For chaining
   *
   * @example
   * embed.configurePreprocessor({ enabled: true });
   */
  configurePreprocessor(options) {
    if (!options || typeof options !== "object") {
      logWarn("configurePreprocessor called with invalid options");
      return this;
    }

    this._preprocessConfig = { ...this._preprocessConfig, ...options };
    logDebug("Preprocessor configuration updated", this._preprocessConfig);
    return this;
  }

  /**
   * Add a preprocessor to the pipeline
   *
   * @param {string} name - Unique processor name
   * @param {Function} processor - Processor function: (request, context) => request
   * @param {Object} [options={}] - Processor options
   * @param {number} [options.priority=100] - Priority (lower = earlier)
   * @param {boolean} [options.enabled=true] - Whether processor is enabled
   * @returns {OpenRouterEmbed} For chaining
   *
   * @example
   * embed.addPreprocessor('trim', EmbedPreProcessorClass.builtIn.trim, { priority: 10 });
   */
  addPreprocessor(name, processor, options = {}) {
    if (!this._preProcessor) {
      logWarn("Cannot add preprocessor: EmbedPreProcessorClass not available");
      return this;
    }

    try {
      this._preProcessor.add(name, processor, options);
      logDebug(`Preprocessor '${name}' added`);
    } catch (e) {
      logError(`Failed to add preprocessor '${name}':`, e);
    }

    return this;
  }

  /**
   * Remove a preprocessor from the pipeline
   *
   * @param {string} name - Processor name to remove
   * @returns {boolean} True if processor was removed
   *
   * @example
   * embed.removePreprocessor('trim');
   */
  removePreprocessor(name) {
    if (!this._preProcessor) {
      return false;
    }
    return this._preProcessor.remove(name);
  }

  /**
   * Enable or disable a preprocessor
   *
   * @param {string} name - Processor name
   * @param {boolean} enabled - Whether to enable
   * @returns {boolean} True if processor was found and updated
   *
   * @example
   * embed.setPreprocessorEnabled('sanitise', false);
   */
  setPreprocessorEnabled(name, enabled) {
    if (!this._preProcessor) {
      return false;
    }
    return this._preProcessor.setEnabled(name, enabled);
  }

  /**
   * Get list of registered preprocessor names
   *
   * @returns {string[]} Processor names in priority order
   *
   * @example
   * const processors = embed.getPreprocessorNames();
   * console.log('Active:', processors.join(', '));
   */
  getPreprocessorNames() {
    if (!this._preProcessor) {
      return [];
    }
    return this._preProcessor.getProcessorNames();
  }

  /**
   * Check if preprocessing is currently enabled
   *
   * @returns {boolean} True if preprocessing is enabled and handler is available
   *
   * @example
   * if (embed.isPreprocessorEnabled()) {
   *   console.log('Request preprocessing is active');
   * }
   */
  isPreprocessorEnabled() {
    return this._preprocessConfig.enabled && !!this._preProcessor;
  }

  // ==========================================================================
  // QUEUE API (Stage 6 Phase 7)
  // ==========================================================================

  /**
   * Configure queue behaviour
   *
   * @param {Object} options - Queue configuration
   * @param {boolean} [options.enabled] - Enable/disable queue
   * @param {number} [options.maxSize] - Maximum queue size
   * @param {number} [options.concurrency] - Max concurrent requests
   * @param {string} [options.defaultPriority] - Default priority level
   * @param {Function} [options.onQueueChange] - Queue change callback
   * @returns {OpenRouterEmbed} For chaining
   *
   * @example
   * embed.configureQueue({ enabled: true, concurrency: 2 });
   */
  configureQueue(options) {
    if (!options || typeof options !== "object") {
      logWarn("configureQueue called with invalid options");
      return this;
    }

    // Update local config
    this._queueConfig = { ...this._queueConfig, ...options };

    // Create or update queue handler
    if (this._queueConfig.enabled) {
      if (!window.EmbedQueueClass) {
        logWarn("Cannot enable queue: EmbedQueueClass not available");
        return this;
      }

      if (!this._queueHandler) {
        this._queueHandler = new window.EmbedQueueClass(this._queueConfig);

        // Connect event emitter if available
        if (this._eventEmitter) {
          this._queueHandler._emitEvent = (event, data) => {
            this._emitEvent(event, data);
          };
        }

        // Set executor
        this._queueHandler.setExecutor(async (request) => {
          return await this._executeQueuedRequest(request);
        });

        logInfo("Queue handler created");
      } else {
        this._queueHandler.configure(this._queueConfig);
        logInfo("Queue handler updated");
      }
    }

    logDebug("Queue configuration updated", this._queueConfig);
    return this;
  }

  /**
   * Get current queue configuration
   *
   * @returns {Object} Current queue configuration
   *
   * @example
   * const config = embed.getQueueConfig();
   * console.log('Queue enabled:', config.enabled);
   */
  getQueueConfig() {
    return { ...this._queueConfig };
  }

  /**
   * Add request to queue
   *
   * @param {Object} request - Request data
   * @param {string} [request.userPrompt] - User prompt
   * @param {string} [request.systemPrompt] - System prompt
   * @param {Object} [options={}] - Queue options
   * @param {string} [options.priority='normal'] - Priority level
   * @returns {Promise<Object>} Promise that resolves with response
   *
   * @example
   * const response = await embed.enqueueRequest({
   *   userPrompt: 'Hello'
   * }, { priority: 'high' });
   */
  async enqueueRequest(request, options = {}) {
    if (!this._queueHandler) {
      return Promise.reject(new Error("Queue handler not available"));
    }

    if (!this._queueConfig.enabled) {
      return Promise.reject(new Error("Queue is not enabled"));
    }

    return this._queueHandler.enqueue(request, options);
  }

  /**
   * Get current queue length
   *
   * @returns {number} Number of pending items
   *
   * @example
   * console.log(`${embed.getQueueLength()} items waiting`);
   */
  getQueueLength() {
    if (!this._queueHandler) {
      return 0;
    }
    return this._queueHandler.getLength();
  }

  /**
   * Get queue items for display
   *
   * @returns {Array<Object>} Queue items sorted by priority
   *
   * @example
   * const items = embed.getQueueItems();
   * items.forEach(item => console.log(item.id, item.priority));
   */
  getQueueItems() {
    if (!this._queueHandler) {
      return [];
    }
    return this._queueHandler.getItems();
  }

  /**
   * Clear all queued requests
   *
   * @returns {number} Number of items cleared
   *
   * @example
   * const cleared = embed.clearQueue();
   * console.log(`Cleared ${cleared} items`);
   */
  clearQueue() {
    if (!this._queueHandler) {
      return 0;
    }
    return this._queueHandler.clear();
  }

  /**
   * Pause queue processing
   *
   * @returns {OpenRouterEmbed} For chaining
   *
   * @example
   * embed.pauseQueue();
   */
  pauseQueue() {
    if (this._queueHandler) {
      this._queueHandler.pause();
    }
    return this;
  }

  /**
   * Resume queue processing
   *
   * @returns {OpenRouterEmbed} For chaining
   *
   * @example
   * embed.resumeQueue();
   */
  resumeQueue() {
    if (this._queueHandler) {
      this._queueHandler.resume();
    }
    return this;
  }

  /**
   * Check if queue is paused
   *
   * @returns {boolean} True if paused
   *
   * @example
   * if (embed.isQueuePaused()) {
   *   console.log('Queue is paused');
   * }
   */
  isQueuePaused() {
    if (!this._queueHandler) {
      return false;
    }
    return this._queueHandler.isPaused();
  }

  /**
   * Get queue statistics
   *
   * @returns {Object|null} Queue statistics or null if not available
   *
   * @example
   * const stats = embed.getQueueStats();
   * console.log('Pending:', stats.pending);
   * console.log('Completed:', stats.completed);
   */
  getQueueStats() {
    if (!this._queueHandler) {
      return null;
    }
    return this._queueHandler.getStats();
  }

  /**
   * Check if queue is currently enabled and available
   *
   * @returns {boolean} True if queue is enabled and handler is available
   *
   * @example
   * if (embed.isQueueEnabled()) {
   *   console.log('Request queue is active');
   * }
   */
  isQueueEnabled() {
    return this._queueConfig.enabled && !!this._queueHandler;
  }

  // ==========================================================================
  // HEALTH MONITOR API (Stage 6 Phase 8)
  // ==========================================================================

  /**
   * Configure health monitoring
   *
   * @param {Object} options - Health configuration
   * @param {boolean} [options.enabled] - Enable health monitoring
   * @param {number} [options.checkInterval] - Check interval (ms)
   * @param {number} [options.timeout] - Check timeout (ms)
   * @param {number} [options.unhealthyThreshold] - Failures before unhealthy
   * @param {Function} [options.onStatusChange] - Status change callback
   * @returns {OpenRouterEmbed} For chaining
   *
   * @example
   * embed.configureHealth({
   *   enabled: true,
   *   checkInterval: 60000,
   *   onStatusChange: (status) => console.log('Health:', status.status)
   * });
   */
  configureHealth(options) {
    if (!options || typeof options !== "object") {
      logWarn("configureHealth called with invalid options");
      return this;
    }

    // Update local config
    this._healthConfig = { ...this._healthConfig, ...options };

    // Create or update health monitor
    if (this._healthConfig.enabled) {
      if (!window.EmbedHealthMonitorClass) {
        logWarn(
          "Cannot enable health monitoring: EmbedHealthMonitorClass not available",
        );
        return this;
      }

      if (!this._healthMonitor) {
        this._healthMonitor = new window.EmbedHealthMonitorClass(
          this._healthConfig,
        );

        // Connect event emitter if available
        if (this._eventEmitter) {
          this._healthMonitor._emitEvent = (event, data) => {
            this._emitEvent(event, data);
          };
        }

        this._healthMonitor.start();
        logInfo("Health monitor created and started");
      } else {
        this._healthMonitor.configure(this._healthConfig);
        if (!this._healthMonitor.isMonitoring()) {
          this._healthMonitor.start();
        }
        logInfo("Health monitor updated");
      }
    } else if (this._healthMonitor) {
      this._healthMonitor.stop();
      logInfo("Health monitoring stopped");
    }

    logDebug("Health configuration updated", this._healthConfig);
    return this;
  }

  /**
   * Get current health configuration
   *
   * @returns {Object} Current health configuration
   *
   * @example
   * const config = embed.getHealthConfig();
   * console.log('Health enabled:', config.enabled);
   */
  getHealthConfig() {
    return { ...this._healthConfig };
  }

  /**
   * Start health monitoring
   *
   * @returns {OpenRouterEmbed} For chaining
   *
   * @example
   * embed.startHealthMonitoring();
   */
  startHealthMonitoring() {
    if (!this._healthMonitor) {
      logWarn("Health monitor not available");
      return this;
    }
    this._healthMonitor.configure({ enabled: true });
    this._healthMonitor.start();
    this._healthConfig.enabled = true;
    return this;
  }

  /**
   * Stop health monitoring
   *
   * @returns {OpenRouterEmbed} For chaining
   *
   * @example
   * embed.stopHealthMonitoring();
   */
  stopHealthMonitoring() {
    if (!this._healthMonitor) {
      return this;
    }
    this._healthMonitor.stop();
    this._healthConfig.enabled = false;
    return this;
  }

  /**
   * Perform an immediate health check
   *
   * @returns {Promise<Object>} Health status object
   *
   * @example
   * const status = await embed.checkHealth();
   * console.log('Status:', status.status, 'Latency:', status.latency);
   */
  async checkHealth() {
    if (!this._healthMonitor) {
      return {
        status: "unknown",
        latency: 0,
        lastCheck: null,
        consecutiveFailures: 0,
        lastError: new Error("Health monitor not available"),
      };
    }
    return this._healthMonitor.check();
  }

  /**
   * Get current health status
   *
   * @returns {Object} Health status object
   *
   * @example
   * const status = embed.getHealthStatus();
   * if (status.status === 'unhealthy') {
   *   showConnectivityWarning();
   * }
   */
  getHealthStatus() {
    if (!this._healthMonitor) {
      return {
        status: "unknown",
        latency: 0,
        lastCheck: null,
        consecutiveFailures: 0,
        lastError: null,
      };
    }
    return this._healthMonitor.getStatus();
  }

  /**
   * Quick check if API is healthy
   *
   * @returns {boolean} True if API is healthy
   *
   * @example
   * if (embed.isHealthy()) {
   *   await embed.sendRequest(prompt);
   * }
   */
  isHealthy() {
    if (!this._healthMonitor) {
      return true; // Assume healthy if no monitor
    }
    return this._healthMonitor.isHealthy();
  }

  /**
   * Check if health monitoring is enabled
   *
   * @returns {boolean} True if health monitoring is enabled and active
   *
   * @example
   * console.log('Health monitoring:', embed.isHealthMonitorEnabled());
   */
  isHealthMonitorEnabled() {
    return this._healthConfig.enabled && !!this._healthMonitor;
  }

  /**
   * Execute a queued request (internal)
   *
   * This is called by the queue handler to actually send the request.
   * Sets _executingQueuedRequest flag to bypass the _isProcessing guard,
   * allowing queue concurrency > 1 to work correctly.
   *
   * @private
   * @param {Object} request - Request data
   * @returns {Promise<Object>} Response
   */
  async _executeQueuedRequest(request) {
    this._executingQueuedRequest = true;
    try {
      return await this.sendRequest(
        request.userPrompt,
        request.systemPrompt,
        request,
      );
    } finally {
      this._executingQueuedRequest = false;
    }
  }
}

// ============================================================================
// GLOBAL EXPOSURE
// ============================================================================

window.OpenRouterEmbed = OpenRouterEmbed;

export { OpenRouterEmbed };
