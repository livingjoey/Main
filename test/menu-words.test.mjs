// Sentences on screen name the places where things are in the menu of December 2026: exports and past versions are under
// More on the Schedule, and an admin's own guard view is behind the life ring.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (f) => readFileSync(fileURLToPath(new URL("../" + f, import.meta.url)), "utf8");

test("no sentence sends an admin to a button that is gone", () => {
  const page = read("index.html"), server = read("server.mjs");
  for (const old of ["under Export › Past versions", "(Export › Saved monthly reports)", "The logo will open"]) assert.ok(!page.includes(old), old);
  assert.ok(!server.includes("tap the logo"), "tap the logo");
  assert.ok(page.includes("under More › Past versions") && page.includes("(Schedule › More › Saved monthly reports)"));
});
