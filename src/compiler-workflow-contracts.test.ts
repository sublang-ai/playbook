// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from "node:fs";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { catalog, matches } from "../scripts/test-support/workflow-contracts.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const types = {
  review: "ReviewOutput",
  decide: "DecideOutput",
  code: "CodeOutput",
  branch: "BranchPlaybookOutput",
  pr: "PrPlaybookOutput",
  inspect: "MachineOutput",
};

type Schema = {
  $ref?: string;
  anyOf?: Schema[];
  const?: string | boolean;
  enum?: string[];
  type?: string;
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: Schema | false;
  description?: string;
};
function asType(schema: Schema): string {
  if (schema.$ref) return schema.$ref.slice("#/$defs/".length);
  if (schema.anyOf) return "(" + schema.anyOf.map(asType).join(" | ") + ")";
  if (Object.hasOwn(schema, "const")) return JSON.stringify(schema.const);
  if (schema.enum)
    return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  if (schema.type === "array") return `ReadonlyArray<${asType(schema.items!)}>`;
  if (schema.type === "object") {
    if (!schema.properties)
      return `{ readonly [key: string]: ${asType(schema.additionalProperties as Schema)} }`;
    return (
      "{ " +
      Object.entries(schema.properties)
        .map(
          ([key, value]) =>
            `readonly ${JSON.stringify(key)}${schema.required!.includes(key) ? "" : "?"}: ${asType(value)}`,
        )
        .join("; ") +
      " }"
    );
  }
  if (!["string", "boolean", "null", "number"].includes(schema.type!))
    throw new Error("Unsupported catalog type");
  return schema.type!;
}
function typeDiagnostics(input: typeof catalog) {
  const filename = join(root, "catalog-consumer.mts");
  const declarations = Object.entries(input.$defs).map(
    ([key, value]) => `type ${key} = ${asType(value as Schema)};`,
  );
  const pairs = Object.entries(types).flatMap(([id, name]) => [
    `import type { ${name} as Actual_${id} } from './reference/${id}/playbooks/${id}/${id}.playbook/${id}.fsm.js';`,
    `type Declared_${id} = ${asType(input.workflows[id].output)};`,
    `export const forward_${id}: [Declared_${id}] extends [Actual_${id}] ? true : false = true;`,
    `export const backward_${id}: [Actual_${id}] extends [Declared_${id}] ? true : false = true;`,
  ]);
  const text = [...declarations, ...pairs].join("\n");
  const options: ts.CompilerOptions = {
    noEmit: true,
    strict: true,
    skipLibCheck: true,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    types: ["node"],
    typeRoots: [join(root, "node_modules/@types")],
  };
  const host = ts.createCompilerHost(options);
  const getSource = host.getSourceFile.bind(host);
  host.getSourceFile = (path, language, onError, fresh) =>
    path === filename
      ? ts.createSourceFile(path, text, language, true)
      : getSource(path, language, onError, fresh);
  return ts
    .getPreEmitDiagnostics(ts.createProgram([filename], options, host))
    .map((d) => ({
      code: d.code,
      message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
    }));
}

it("publishes exact builtin public interface shapes without an implementation dependency", () => {
  expect(Object.keys(catalog).sort()).toEqual(
    [
      "$defs",
      "artifactSchema",
      "description",
      "literalTargetBindings",
      "package",
      "runtimeAbi",
      "schema",
      "workflows",
    ].sort(),
  );
  expect(catalog).toMatchObject({
    schema: "sublang.playbook.workflow-contracts.v1",
    package: "@sublang/playbook",
    artifactSchema: 3,
    runtimeAbi: 1,
  });
  expect(Object.keys(catalog.workflows).sort()).toEqual(
    Object.keys(types).sort(),
  );
  expect(catalog.literalTargetBindings).toEqual(
    Object.fromEntries(Object.keys(types).map((id) => [id, id])),
  );
  const allowed = new Set([
    "$ref",
    "anyOf",
    "const",
    "enum",
    "type",
    "items",
    "properties",
    "required",
    "additionalProperties",
    "description",
  ]);
  const inspect = (schema: Schema): void => {
    expect(Object.keys(schema).every((key) => allowed.has(key))).toBe(true);
    if (schema.$ref)
      expect(
        Object.hasOwn(catalog.$defs, schema.$ref.slice("#/$defs/".length)),
      ).toBe(true);
    for (const child of schema.anyOf ?? []) inspect(child);
    for (const child of Object.values(schema.properties ?? {})) inspect(child);
    if (schema.items) inspect(schema.items);
    if (schema.additionalProperties) inspect(schema.additionalProperties);
  };
  for (const member of Object.values(catalog.workflows) as Array<{
    callInput: string;
    output: Schema;
  }>) {
    expect(Object.keys(member).sort()).toEqual(["callInput", "output"]);
    expect(member.callInput).toBe("text");
    inspect(member.output);
  }
  for (const value of Object.values(catalog.$defs)) inspect(value as Schema);
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  expect(manifest.files).toContain("slc/workflow-contracts.json");
  expect(manifest.exports["./slc/*"]).toBe("./slc/*");
  expect(
    createRequire(join(root, "package.json")).resolve(
      "@sublang/playbook/slc/workflow-contracts.json",
    ),
  ).toBe(join(root, "slc/workflow-contracts.json"));
});

it("agrees bidirectionally with all exported public output types and catches an invented REVIEW interface", () => {
  expect(typeDiagnostics(catalog)).toEqual([]);
  const wrong = structuredClone(catalog);
  wrong.workflows.review.output = {
    type: "object",
    properties: {
      reviewedCommit: { type: "string" },
      unsettledFindings: { type: "number" },
      revision: { type: "string" },
    },
    required: ["reviewedCommit", "unsettledFindings", "revision"],
    additionalProperties: false,
  };
  expect(typeDiagnostics(wrong).some((d) => d.code === 2322)).toBe(true);
}, 30000);

it("admits exactly the BRANCH creation, continuation and refusal terminal shapes", () => {
  const schema = catalog.workflows.branch.output;
  const evidence = { branch: "feature/retry", baseRevision: "a".repeat(40), issueSummary: "Finish the retry delivery." };
  const outputs = [
    { status: "branched", ...evidence },
    { status: "continued", ...evidence },
    { status: "refused", coderOutput: "The named issue could not be read." },
    { status: "refused", reason: "new-branch-checks-failed" },
    { status: "refused", reason: "continuation-checks-failed" },
    { status: "checkout-unconfirmed", branch: evidence.branch },
  ];
  for (const output of outputs) {
    expect(matches(schema, output), JSON.stringify(output)).toBe(true);
    expect(matches(schema, { ...output, stdout: "script diagnostics" })).toBe(false);
    for (const field of Object.keys(output)) {
      const incomplete = { ...output } as Record<string, unknown>;
      delete incomplete[field];
      expect(matches(schema, incomplete), `missing ${field} in ${JSON.stringify(output)}`).toBe(false);
    }
  }
  for (const output of [
    { status: "refused" },
    { status: "refused", reason: "checks-failed" },
    { status: "refused", coderOutput: "reason", reason: "new-branch-checks-failed" },
    { status: "checkout-unconfirmed", ...evidence },
    { status: "continued", ...evidence, baseRevision: 1 },
  ]) expect(matches(schema, output), JSON.stringify(output)).toBe(false);
});

it("admits each completed assessment and rejects incomplete and extra fields", () => {
  const output = catalog.workflows.review.output;
  const evidence = { evaluatedRevision: "a".repeat(40), reviewerOutput: "Full report." };
  for (const verdict of ["clean", "ready-with-findings", "blocked"]) {
    const assessment = { verdict, ...evidence };
    expect(matches(output, assessment)).toBe(true);
    for (const key of Object.keys(assessment)) {
      expect(matches(output, Object.fromEntries(Object.entries(assessment).filter(([k]) => k !== key)))).toBe(false);
    }
    expect(matches(output, { ...assessment, reviewKind: "design" })).toBe(false);
  }
  expect(matches(output, { ...evidence, verdict: "unknown" })).toBe(false);
});

it.each(["code", "decide"] as const)("distinguishes all four %s statuses", (id) => {
  const output = catalog.workflows[id].output;
  const oid = "a".repeat(40);
  const assessment = { verdict: "blocked", evaluatedRevision: oid, reviewerOutput: "Missing check." };
  const successPins = id === "code"
    ? { lastCodeCommit: oid, finalEvaluatedRevision: oid }
    : { decideCommit: oid, evaluatedRevision: oid };
  const failurePins = id === "code" ? { lastCodeCommit: oid } : { lastDecideCommit: oid };
  const clean = { status: "complete", ...successPins, ...(id === "code" && { allReviewsPassed: true }) };
  const ready = { status: "ready-with-findings", ...successPins, reviewerOutput: "Correct the citation." };
  const blocked = { status: "review-blocked", ...failurePins, assessment };
  const error = { name: "ReviewError", message: "Interrupted" };
  const failed = { status: "review-failed", ...failurePins, ...(id === "decide" && { reviewStatus: "error" }), error };
  for (const result of [clean, ready, blocked, failed]) {
    expect(matches(output, result)).toBe(true);
    expect(matches(output, { ...result, sourceReviewId: "unexpected" })).toBe(false);
    expect(matches(output, { ...result, status: "unknown" })).toBe(false);
  }
  expect(matches(output, { ...blocked, assessment: { ...assessment, verdict: "clean" } })).toBe(false);
  expect(matches(output, { ...blocked, assessment: error })).toBe(false);
  expect(matches(output, { ...failed, error: assessment })).toBe(false);
  expect(matches(output, { ...failed, status: "review-blocked" })).toBe(false);
  expect(matches(output, { ...blocked, status: "review-failed" })).toBe(false);
  if (id === "decide") {
    expect(matches(output, { ...failurePins, status: "review-failed", reviewStatus: "aborted" })).toBe(true);
  }
});

it("keeps dependency-interface failures distinct from authored behavioral ambiguity", () => {
  const definition = readFileSync(join(root, "slc/gears2fsm.md"), "utf8");
  expect(definition).toContain("[workflow contracts](workflow-contracts.json)");
  expect(definition).toContain(
    "catalog's `literalTargetBindings` as its default",
  );
  expect(definition).toContain(
    "binding overrides a default and requires the replacement's own public interface",
  );
  expect(definition).toContain(
    "Runtime hosts shall honor the compiled dependency bindings as external ABIs",
  );
  expect(definition).toContain("read its exact\noutput interface");
  expect(definition).toContain(
    "The shared bridge correlates the invocation and its supplied input scope",
  );
  expect(definition).toContain(
    "preserve the Source-authored predicates on\nthe declared assessment `{ verdict, evaluatedRevision, reviewerOutput }`",
  );
  expect(definition).toContain(
    "Use its exact `evaluatedRevision`, which may include REVIEW-owned fixes",
  );
  expect(definition).toContain(
    "report `BLOCKED` with that missing\ncompiler input",
  );
  expect(definition).toContain(
    "still requires the host's source-clarification protocol",
  );
});

it("holds a builtin compiled under its own id to the catalog's interface", () => {
  const flat = (file: string) =>
    readFileSync(join(root, file), "utf8").replace(/\s+/g, " ");
  const text2gears = flat("slc/text2gears.md");
  expect(text2gears).toContain("[workflow contracts](workflow-contracts.json)");
  expect(text2gears).toContain(
    "the compiled workflow is held to that builtin's declared output interface",
  );
  expect(text2gears).toContain(
    "shall take the interface's property name",
  );
  expect(text2gears).toContain(
    "whether the value is semantic, presentation, or effect-owned, while the commit a call itself creates keeps the canonical `latestCommit`",
  );
  expect(text2gears).toContain(
    "report it as an incompatible compiler input rather than rename or invent",
  );
  const gears2fsm = flat("slc/gears2fsm.md");
  expect(gears2fsm).toContain(
    "the declared terminal output shall be exactly that builtin's public interface",
  );
  expect(gears2fsm).toContain(
    "reported as an incompatible compiler input under [Nested playbook calls](#nested-playbook-calls) rather than expressed by an invented or renamed outcome",
  );
  const sidecar = JSON.parse(
    readFileSync(join(root, "slc/slc.pin-inputs.json"), "utf8"),
  );
  expect(sidecar.closures.text2gears).toContain("workflow-contracts.json");

  // The maintained GEARS already name the returned semantic and presentation
  // values as the catalog does; a recompile must keep doing so.
  const declared = (workflow: string): Set<string> => {
    const gears = readFileSync(
      join(root, `reference/${workflow}/playbooks/${workflow}/${workflow}.playbook/${workflow}.gears.md`),
      "utf8",
    );
    const names = new Set<string>();
    for (const line of gears.split("\n")) {
      const marker = line.indexOf("Output shall include");
      if (marker === -1) continue;
      for (const match of line.slice(marker).matchAll(/`([A-Za-z_$][A-Za-z0-9_$]*)(?::|`)/g)) {
        names.add(match[1]);
      }
    }
    return names;
  };
  const returned: Record<string, string[]> = {
    branch: ["branch", "issueSummary", "coderOutput"],
    pr: ["pullRequest", "pullRequestUrl", "coderOutput"],
    review: ["evaluatedRevision", "reviewerOutput"],
    inspect: ["report"],
  };
  for (const [workflow, names] of Object.entries(returned)) {
    const gears = declared(workflow);
    for (const name of names) {
      expect(gears.has(name), `${workflow} declares ${name}`).toBe(true);
      expect(
        catalog.workflows[workflow as keyof typeof catalog.workflows].output,
        `${workflow} interface returns ${name}`,
      ).toSatisfy((output: unknown) => JSON.stringify(output).includes(`"${name}"`));
    }
  }
});

const compiler = process.env.PLAYBOOK_EXPERIMENT_COMPILER;
describe.runIf(compiler !== undefined)("real SLC closure discovery", () => {
  it("includes the packaged catalog and changes identity when that external interface changes", async () => {
    const harness = await import(
      pathToFileURL(join(compiler!, "scripts/benchmark-compile.mjs")).href
    );
    const discovery = await harness.pipelineInputDiscovery(compiler);
    const directory = await mkdtemp(
      join(tmpdir(), "workflow-contract-closure-"),
    );
    try {
      const pipeline = join(directory, "playbook");
      await cp(join(root, "slc"), pipeline, { recursive: true });
      const catalogPath = join(pipeline, "workflow-contracts.json");
      const original = await readFile(catalogPath, "utf8");
      const before = await harness.pipelineInputIdentity(pipeline, discovery);
      const description = catalog.$defs.reviewerOutput.description;
      const changed = original.replace(
        JSON.stringify(description),
        JSON.stringify(description + " Published clarification."),
      );
      expect(changed).not.toEqual(original);
      await writeFile(catalogPath, changed);
      const after = await harness.pipelineInputIdentity(pipeline, discovery);
      expect(before.status).toBe("complete");
      expect(after.status).toBe("complete");
      for (const name of ["text2gears", "gears2fsm", "link"]) {
        expect(before.phases).toContainEqual({
          name,
          declaration: "sidecar",
          paths: expect.arrayContaining([catalogPath]),
        });
      }
      const catalogIdentity = (result: typeof before) =>
        result.files.find((file: { path: string }) => file.path === catalogPath).sha256;
      expect(catalogIdentity(before)).not.toEqual(catalogIdentity(after));
      expect(before.sha256).not.toEqual(after.sha256);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
