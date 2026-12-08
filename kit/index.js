/**
 * @local/vertex-kit: what a bundle or a plugin shares with the core of Vertex Harness.
 *
 * A bundle runs in a person's dsh, where it is an npm package like any other:
 * the core's files and the other bundles' are not there, this package is. Every
 * bundle declares it under `dependencies` and imports it by name, never by a
 * relative path (scripts/verify-self-contained.mjs). It holds the helpers
 * that keep nothing between two calls, so a copy in a profile behaves like the
 * core's own. Each is one file, imported by its name:
 *
 *   @local/vertex-kit/redact           redact
 *   @local/vertex-kit/markdown         chatMarkdown, markdownFilename, closeFence, cutWithNote, ...
 *   @local/vertex-kit/store            createStore, bounded, InputError
 *   @local/vertex-kit/search           createChatSearch, searchTerms, findTerms, snippet, ...
 *   @local/vertex-kit/acceptance       validateChecks, verifyChecks, inspectPR, githubRequest, ...
 *   @local/vertex-kit/schedule         checkRule, nextRun, describe, RuleError, ...
 *   @local/vertex-kit/json-store       jsonStore, json, body, bad, text, integer, id
 *   @local/vertex-kit/evaluation       fixture, fixtureFromSession, candidate, runCase, checks, assess
 *   @local/vertex-kit/session-inspect  inspectSession, SessionNotFound
 *   @local/vertex-kit/runners          checkSsh, checkDevice, oneRowPerMac
 *   @local/vertex-kit/services         service, COMPUTE, RUNTIME, MISSIONS
 *   @local/vertex-kit/attest           signAttest, verifyAttest, replayCache, bodyHash, AttestError, ...
 *   @local/vertex-kit/gate             gateClient, GateError
 *   @local/vertex-kit/tools            toolSchemas, toolNames, canListTools
 *   @local/vertex-kit/models           modelCatalog
 *   @local/vertex-kit/reminders        changeReminders, remindersView, dueNotices, nextTime, REMINDER_ACTIONS, ...
 *   @local/vertex-kit/speech           createSpeech, voiceConfig, audioType, waveSeconds, MAX_AUDIO_BYTES, ...
 *   @local/vertex-kit/voice-text       speakable, chunks, languageOf, voiceFor
 *
 * What keeps something (the model queue and its lanes, the runners and the
 * Macs that poll for work, the missions) is not here: a bundle asks the service
 * the bundle that keeps it provides (services.js).
 *
 * The gate imports these same files (lib/ re-exports them under its old names
 * for the gate and for plugin releases that still import them), so there is
 * one source.
 * scripts/pack-kit.mjs makes the npm archive.
 */
export * as redaction from './redact.js';
export * as markdown from './markdown.js';
export * as store from './store.js';
export * as search from './search.js';
export * as acceptance from './acceptance.js';
export * as schedule from './schedule.js';
export * as jsonStore from './json-store.js';
export * as evaluation from './evaluation.js';
export * as sessionInspect from './session-inspect.js';
export * as runners from './runners.js';
export * as services from './services.js';
export * as attest from './attest.js';
export * as gate from './gate.js';
export * as tools from './tools.js';
export * as models from './models.js';
export * as reminders from './reminders.js';
export * as speech from './speech.js';
export * as voiceText from './voice-text.js';
