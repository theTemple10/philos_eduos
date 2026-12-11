/**
 * M2 step 7 (#15, docs/m2-plan.md §4): "every API route starts with
 * requirePermission". This reads each route file and holds every handler
 * to it, so a new route can't quietly skip the check.
 *
 * - Each handler calls requirePermission / requireAnyPermission (school
 *   routes) or requirePlatformAdmin (the platform console).
 * - The few that can't are listed below with the reason, and the list
 *   must stay exact: an entry for a handler that no longer exists fails too.
 *
 * Run with `npm test`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const API = fileURLToPath(new URL(".", import.meta.url));

/** Handlers anyone may call: each checks its caller its own way. */
const PUBLIC: Record<string, string> = {
  "auth/callback GET": "completes a Supabase sign-in, then checkSignIn decides who gets in",
  "auth/student POST": "student sign-in: checks the password or PIN with lockout (credentials.ts)",
  "invites/start POST": "checks an invite code before an account exists",
  "payments/webhook POST": "Paystack, authenticated by its signature header",
  "users GET": "the signed-in person's own profile; 401 without a session",
};

/**
 * Handlers that only need an active school membership. They skip both the
 * permission map and the student must-change-first gate, so each is listed
 * with what it returns.
 */
const MEMBERSHIP_ONLY: Record<string, string> = {
  "assessment-scheme GET": "the school's assessment scheme, needed to read any result",
  "sessions GET": "the school's sessions and terms",
  "subjects GET": "the school's subject names",
  "teachers GET": "?byUser=true: the caller's own teacher record",
  "credentials PUT": "a student changing their own password or PIN, the one thing allowed before it is changed",
};

const PERMISSION_GUARDS = /\brequire(Permission|AnyPermission|PlatformAdmin)\(/;
const MEMBERSHIP_GUARD = /\brequireSchoolContext\(/;
const HANDLER = /^export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE)\s*\($/;

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return routeFiles(path);
    return name === "route.ts" ? [path] : [];
  });
}

const FUNCTION = /(?:export\s+)?(?:async\s+)?function\s+(\w+)\s*\(/g;

/**
 * "materials/file GET" → the handler's own source text. A call to a helper
 * in the same file that is itself guarded (e.g. `inviter()` in invites)
 * counts as the guard: its name is replaced by the helper's guard call.
 */
function handlers(): Map<string, string> {
  const found = new Map<string, string>();
  for (const file of routeFiles(API)) {
    const route = relative(API, file).replace(/\\/g, "/").replace(/\/route\.ts$/, "");
    const source = readFileSync(file, "utf8");
    const functions = [...source.matchAll(FUNCTION)];
    const bodyOf = (i: number) => source.slice(functions[i].index, functions[i + 1]?.index ?? source.length);
    const guardedHelpers = functions
      .map((m, i) => ({ name: m[1], body: bodyOf(i) }))
      .filter((f) => !/^(GET|POST|PUT|PATCH|DELETE)$/.test(f.name) && PERMISSION_GUARDS.test(f.body))
      .map((f) => f.name);
    functions.forEach((m, i) => {
      if (!/^(GET|POST|PUT|PATCH|DELETE)$/.test(m[1]) || !HANDLER.test(m[0])) return;
      let body = bodyOf(i);
      for (const helper of guardedHelpers) {
        if (new RegExp(`\\b${helper}\\(`).test(body)) body += "\n/* via helper */ requirePermission(";
      }
      found.set(`${route} ${m[1]}`, body);
    });
  }
  return found;
}

test("every API handler checks its caller", () => {
  const all = handlers();
  assert.ok(all.size > 60, `expected the whole API, found ${all.size} handlers`);
  const unguarded: string[] = [];
  for (const [name, body] of all) {
    if (PERMISSION_GUARDS.test(body) || PUBLIC[name]) continue;
    if (MEMBERSHIP_GUARD.test(body) && MEMBERSHIP_ONLY[name]) continue;
    unguarded.push(name);
  }
  assert.deepEqual(unguarded, [], "add requirePermission, or list the handler here with the reason");
});

test("membership-only handlers really are membership-only", () => {
  const all = handlers();
  for (const name of Object.keys(MEMBERSHIP_ONLY)) {
    const body = all.get(name);
    assert.ok(body, `${name} is listed but doesn't exist`);
    assert.ok(MEMBERSHIP_GUARD.test(body), `${name} doesn't call requireSchoolContext`);
  }
});

test("public handlers are listed exactly", () => {
  const all = handlers();
  for (const name of Object.keys(PUBLIC)) {
    const body = all.get(name);
    assert.ok(body, `${name} is listed as public but doesn't exist`);
    assert.ok(!PERMISSION_GUARDS.test(body), `${name} has a permission check now: take it off the public list`);
  }
});
