/**
 * The audit screen can filter and name every action the data layer writes
 * (M2 step 7). Reads the source, so a new audited action can't be missed.
 * Run with `npm test`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AUDIT_AREAS, AUDIT_LABELS } from "./audit.ts";

const DIR = fileURLToPath(new URL(".", import.meta.url));

/** "area.verb" literals in every data-layer file that writes the audit log. */
function writtenActions(): Set<string> {
  const found = new Set<string>();
  for (const name of readdirSync(DIR)) {
    if (!name.endsWith(".ts") || /test/.test(name)) continue;
    const source = readFileSync(join(DIR, name), "utf8");
    if (!source.includes("auditLog")) continue;
    for (const m of source.matchAll(/"([a-z]{4,}\.[a-z_]+)"/g)) found.add(m[1]);
    // Built names, e.g. `staff.${...}` choosing "reactivated" or "suspended".
    for (const m of source.matchAll(/`([a-z]{4,})\.\$\{[^}]*"([a-z_]+)"[^}]*"([a-z_]+)"[^}]*\}`/g)) {
      found.add(`${m[1]}.${m[2]}`);
      found.add(`${m[1]}.${m[3]}`);
    }
  }
  return found;
}

test("every audited action belongs to an area and has a label", () => {
  const actions = writtenActions();
  assert.ok(actions.size >= 40, `expected the whole log, found ${actions.size} actions`);
  for (const action of actions) {
    assert.ok((AUDIT_AREAS as readonly string[]).includes(action.split(".")[0]), `${action}: add its area to AUDIT_AREAS`);
    assert.ok(AUDIT_LABELS[action], `${action}: add a label to AUDIT_LABELS`);
  }
  assert.ok(actions.has("staff.suspended") && actions.has("staff.reactivated"), "built action names are found too");
});

test("no label or area is left over from an action that no longer exists", () => {
  const actions = writtenActions();
  for (const action of Object.keys(AUDIT_LABELS)) assert.ok(actions.has(action), `${action} is labelled but never written`);
  for (const area of AUDIT_AREAS) assert.ok([...actions].some((a) => a.startsWith(`${area}.`)), `${area} has no actions`);
});
