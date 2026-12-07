/** Bounded semantic recipes compiled into Steel's existing ProcedureInput schema. */
import { createHash, randomUUID } from "node:crypto";
export class LearningError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const clean = (v, label, max = 2000) => {
  if (typeof v !== "string" || !v.trim() || v.length > max)
    throw new LearningError(`${label} is required (up to ${max} characters).`);
  return v.trim();
};
export const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function assertionSpec(value) {
  if (!value || typeof value !== "object")
    throw new LearningError("An assertion is required.");
  const kind = value.kind;
  if (!["visible", "text", "checked", "enabled", "url"].includes(kind))
    throw new LearningError("Unknown assertion kind.");
  const spec = { kind, label: clean(value.label, "Check label", 200) };
  if (kind !== "url") spec.selector = clean(value.selector, "Selector", 2000);
  if (kind === "text" || kind === "url")
    spec.expected = clean(value.expected, "Expected text", 2000);
  if (kind === "checked" || kind === "enabled")
    spec.expected = value.expected === false ? false : true;
  return spec;
}
export function assertionStep(value, id = "check") {
  const spec = assertionSpec(value);
  const command =
    spec.kind === "url"
      ? { command: "get", what: "url" }
      : spec.kind === "text"
      ? { command: "get", what: "text", target: { css: spec.selector } }
      : { command: "is", what: spec.kind, target: { css: spec.selector } };
  return {
    id,
    kind: "assert",
    assertion: {
      id,
      label: spec.label,
      // WorkflowService wraps this one observation in its command request.
      command,
      path: "results.0.value",
      operator: spec.kind === "text" ? "contains" : "equals",
      expected: spec.kind === "visible" ? true : spec.expected,
      evidence: "screenshot",
    },
  };
}
export function checkProcedure({ name, url, spec, id, expectedVersion }) {
  const parsed = new URL(clean(url, "Starting URL"));
  if (!["http:", "https:"].includes(parsed.protocol))
    throw new LearningError("Use an HTTP starting URL.");
  return {
    name: clean(name || spec?.label, "Procedure name", 200),
    description:
      "Browser acceptance check created from a selected page region. The assertion records screenshot evidence.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
    steps: [
      {
        id: "open",
        kind: "commands",
        input: { commands: [{ command: "navigate", url: parsed.href }] },
      },
      assertionStep(spec),
    ],
    ...(id ? { id: clean(id, "Procedure ID", 128), expectedVersion } : {}),
    recovery: [],
  };
}
export function semanticAction(message, element) {
  if (message.type === "navigation" && message.event?.url) {
    const url = new URL(message.event.url);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    return { command: "navigate", url: url.href };
  }
  if (message.type === "navigation" && message.event?.action)
    return {
      command:
        message.event.action === "refresh" ? "reload" : message.event.action,
    };
  if (
    message.type === "mouseEvent" &&
    message.event?.type === "mouseReleased" &&
    message.event.button === "left"
  )
    return element?.selector
      ? {
          command: "click",
          target: { css: element.selector },
          ...(element.url ? { _sourceUrl: element.url } : {}),
        }
      : {
          blocked: true,
          reason:
            "A click had no semantic element target. Record it again on a visible HTML control.",
        };
  if (message.type === "insertText" && element?.editable) {
    if (element.sensitive)
      return {
        blocked: true,
        reason:
          "Secret entry is excluded. Add a vault_fill step with a secret reference in a separate reviewed procedure version.",
      };
    return { parameter: true, target: { css: element.selector } };
  }
  if (
    message.type === "keyEvent" &&
    ["keyDown", "char"].includes(message.event?.type) &&
    element?.editable
  ) {
    if (element.sensitive)
      return {
        blocked: true,
        reason:
          "Secret entry is excluded. Add a vault_fill step with a secret reference in a separate reviewed procedure version.",
      };
    if (message.event.key === "Enter")
      return {
        command: "press",
        key: "Enter",
        target: { css: element.selector },
      };
    if (message.event.text || message.event.key?.length === 1)
      return { parameter: true, target: { css: element.selector } };
  }
  return null;
}
export class Demonstrations {
  constructor() {
    this.items = new Map();
    this.queues = new Map();
  }
  async serial(id, fn) {
    const before = this.queues.get(id) || Promise.resolve();
    const run = before.then(fn);
    const tail = run.catch(() => {});
    this.queues.set(id, tail);
    try {
      return await run;
    } finally {
      if (this.queues.get(id) === tail) this.queues.delete(id);
    }
  }
  async settled(id) {
    await this.queues.get(id);
  }
  start(pageId, steel, token, url) {
    for (const [id, d] of this.items)
      if (Date.now() - d.createdAt > 3600000) this.items.delete(id);
    if (this.items.size >= 20)
      throw new LearningError(
        "Finish or discard a recording before starting another.",
      );
    const item = {
      id: randomUUID(),
      pageId,
      steel,
      tokenHash: digest(token),
      url,
      revision: 1,
      createdAt: Date.now(),
      steps: [],
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {},
        required: [],
      },
      omissions: [],
    };
    this.items.set(item.id, item);
    return this.view(item);
  }
  own(id, pageId, token) {
    const d = this.items.get(id);
    if (!d || d.pageId !== pageId || d.tokenHash !== digest(token))
      throw new LearningError(
        "Recording is unavailable or belongs to another control lease.",
        409,
      );
    return d;
  }
  view(d) {
    const { tokenHash, ...out } = d;
    return structuredClone(out);
  }
  append(d, action) {
    if (!action) return;
    if (d.steps.length >= 90)
      throw new LearningError("Recording reached 90 steps. Stop and save it.");
    if (action.blocked) {
      if (!d.omissions.includes(action.reason)) d.omissions.push(action.reason);
      d.revision++;
      return;
    }
    if (action.parameter) {
      const last = d.steps.at(-1);
      if (
        last?.input?.commands?.[0]?.command === "fill" &&
        last.input.commands[0].target.css === action.target.css
      )
        return;
      const field = `input_${Object.keys(d.inputSchema.properties).length + 1}`;
      d.inputSchema.properties[field] = {
        type: "string",
        title: `Text for ${action.target.css}`,
        description:
          "Enter at run time; recorded keystrokes were not retained.",
      };
      d.inputSchema.required.push(field);
      action = {
        command: "fill",
        target: action.target,
        value: { $input: field },
      };
    }
    const destination = action._sourceUrl || d.currentUrl || d.url;
    action = { ...action };
    delete action._sourceUrl;
    if (action.command === "navigate") d.currentUrl = action.url;
    const step = {
      id: `step_${d.steps.length + 1}`,
      kind: "commands",
      input: { commands: [action] },
    };
    if (action.command === "click" || action.command === "press")
      step.review = {
        summary:
          action.command === "press"
            ? "Repeat a recorded key action"
            : "Repeat a recorded click",
        destination,
        fields: { selector: action.target.css },
        attachments: [],
      };
    d.steps.push(step);
    d.revision++;
  }
  procedure(d, { expectedRevision, name, spec }) {
    if (d.revision !== expectedRevision)
      throw new LearningError(
        "The recording changed. Review the latest steps.",
        409,
      );
    if (!d.steps.length)
      throw new LearningError(
        "Record a navigation, click, or text field first.",
      );
    if (d.omissions.length)
      throw new LearningError(
        "This recording includes excluded secret entry. Discard it and record a sequence without entering secrets.",
      );
    const steps = [
      {
        id: "start",
        kind: "commands",
        input: { commands: [{ command: "navigate", url: d.url }] },
      },
      ...d.steps,
    ];
    if (!spec)
      throw new LearningError(
        "Choose an explicit completion check for this demonstration.",
      );
    steps.push(assertionStep(spec, "completion"));
    return {
      name: clean(name, "Procedure name", 200),
      description:
        "Human demonstration: semantic targets, run-time text parameters, and explicit click reviews. Review the proposal before running on another page.",
      inputSchema: d.inputSchema,
      steps,
      recovery: [],
    };
  }
}
/** Evaluated in Chrome. Inputs are serialized JSON, never concatenated script. */
export function evaluateAssertion(spec) {
  const found =
    spec.kind === "url" ? [] : [...document.querySelectorAll(spec.selector)];
  if (found.length > 1)
    return {
      status: "unavailable",
      reason: "Selector matches more than one element.",
      matches: found.length,
      url: location.href,
    };
  const el = found[0];
  let actual;
  if (spec.kind === "url") actual = location.href;
  else if (spec.kind === "visible") {
    const rect = el?.getBoundingClientRect();
    actual =
      !!el &&
      !!rect &&
      rect.width > 0 &&
      rect.height > 0 &&
      getComputedStyle(el).visibility !== "hidden" &&
      getComputedStyle(el).display !== "none";
  } else if (!el)
    return {
      status: "failed",
      reason: "Element was not found.",
      url: location.href,
    };
  else if (spec.kind === "text")
    actual = (el.innerText || el.textContent || "").trim();
  else if (spec.kind === "checked")
    actual = !!el.checked || el.getAttribute("aria-checked") === "true";
  else actual = !el.disabled && el.getAttribute("aria-disabled") !== "true";
  const expected = spec.kind === "visible" ? true : spec.expected;
  const passed =
    spec.kind === "text" ? actual.includes(expected) : actual === expected;
  return {
    status: passed ? "passed" : "failed",
    actual: typeof actual === "string" ? actual.slice(0, 4000) : actual,
    expected,
    url: location.href,
    observedAt: new Date().toISOString(),
  };
}
