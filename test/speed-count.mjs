// Loaded into the hub while it is under test (NODE_OPTIONS=--import, see test/speed.test.mjs): each time the slow check
// (PBKDF2, 150,000 rounds) runs, one mark is added to the file named in SLOW_CHECK_FILE, before the request is answered.
// A test counts the marks, so "how many slow checks did that cost" does not depend on how busy the computer is.
import crypto from "node:crypto";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const real = crypto.pbkdf2Sync;
crypto.pbkdf2Sync = function (...args) {
  if (process.env.SLOW_CHECK_FILE) appendFileSync(process.env.SLOW_CHECK_FILE, "x");
  return real.apply(this, args);
};
syncBuiltinESMExports();
