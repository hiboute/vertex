import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertionSpec,
  assertionStep,
  checkProcedure,
  Demonstrations,
  semanticAction,
  evaluateAssertion,
} from "./learning.js";

test("annotation checks use supported Steel assertions and immutable procedure versions", () => {
  const spec = {
    kind: "text",
    label: "Saved confirmation",
    selector: "#notice",
    expected: "Saved",
  };
  const step = assertionStep(spec);
  assert.deepEqual(step.assertion.command, {
    command: "get",
    what: "text",
    target: { css: "#notice" },
  });
  for (const kind of ["visible", "checked", "enabled", "url"]) {
    const { assertion } = assertionStep({ ...spec, kind });
    assert.ok(["get", "is"].includes(assertion.command.command));
    assert.equal(Object.hasOwn(assertion.command, "commands"), false);
  }
  assert.equal(step.assertion.evidence, "screenshot");
  const procedure = checkProcedure({
    name: "Save flow",
    url: "https://example.test/settings",
    spec,
    id: "procedure",
    expectedVersion: 2,
  });
  assert.equal(procedure.expectedVersion, 2);
  assert.equal(procedure.steps[1].kind, "assert");
  assert.throws(
    () => assertionSpec({ ...spec, kind: "eval" }),
    /Unknown assertion/,
  );
  assert.throws(
    () => checkProcedure({ url: "javascript:alert(1)", spec }),
    /HTTP/,
  );
});
test("demonstrations bind to leases, parameterize text, require revision, and exclude secrets", () => {
  const demos = new Demonstrations(),
    first = demos.start("page", "steel", "token", "https://example.test/");
  const d = demos.own(first.id, "page", "token");
  assert.throws(
    () => demos.own(first.id, "page", "forged"),
    (e) => e.status === 409,
  );
  demos.append(
    d,
    semanticAction(
      { type: "mouseEvent", event: { type: "mouseReleased", button: "left" } },
      { selector: "#name" },
    ),
  );
  for (const key of "private text")
    demos.append(
      d,
      semanticAction(
        { type: "keyEvent", event: { type: "keyDown", key, text: key } },
        { selector: "#name", editable: true, sensitive: false },
      ),
    );
  assert.equal(d.steps.length, 2);
  assert.equal(d.steps[0].review.fields.selector, "#name");
  assert.equal(JSON.stringify(d).includes("private text"), false);
  assert.deepEqual(d.steps[1].input.commands[0].value, { $input: "input_1" });
  assert.throws(
    () => demos.procedure(d, { expectedRevision: 1, name: "stale" }),
    (e) => e.status === 409,
  );
  const recipe = demos.procedure(d, {
    expectedRevision: d.revision,
    name: "Fill name",
    spec: { kind: "visible", label: "Name field", selector: "#name" },
  });
  assert.deepEqual(recipe.inputSchema.required, ["input_1"]);
  demos.append(
    d,
    semanticAction(
      { type: "keyEvent", event: { type: "char", text: "SECRET" } },
      { selector: "#password", editable: true, sensitive: true },
    ),
  );
  assert.equal(JSON.stringify(d).includes("SECRET"), false);
  assert.throws(
    () => demos.procedure(d, { expectedRevision: d.revision, name: "unsafe" }),
    /excluded secret/,
  );
});
test("navigation and Enter are semantic commands and unsupported clicks cannot silently disappear", () => {
  assert.deepEqual(
    semanticAction(
      { type: "navigation", event: { url: "https://example.test/" } },
      null,
    ),
    { command: "navigate", url: "https://example.test/" },
  );
  assert.deepEqual(
    semanticAction({ type: "navigation", event: { action: "refresh" } }, null),
    { command: "reload" },
  );
  assert.deepEqual(
    semanticAction(
      { type: "keyEvent", event: { type: "keyDown", key: "Enter" } },
      { selector: "#name", editable: true },
    ),
    { command: "press", key: "Enter", target: { css: "#name" } },
  );
  assert.equal(
    semanticAction(
      { type: "mouseEvent", event: { type: "mouseReleased", button: "left" } },
      null,
    ).blocked,
    true,
  );
});
