// Optional live failure check. Never sends a user's credential to Discord.
import assert from "node:assert/strict";
import { ImportError, verifyDiscordSession } from "../src/account-import.js";

await assert.rejects(
  verifyDiscordSession({ authorization: "deliberately-invalid-test-token" }),
  (error: unknown) => error instanceof ImportError && error.statusCode === 422,
);
console.log("PASS: live Discord rejects invalid authorization with the expected account error.");
