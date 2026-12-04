// One-time local setup: creates the single administrator. There is no registration route.
// Usage: npm run setup:admin            (refuses if an administrator already exists)
//        npm run setup:admin -- --reset (replaces the administrator's ID and password)
import { createInterface } from "node:readline";
import mongoose from "mongoose";
import { loadConfig } from "../config.js";
import { User } from "../models/user.js";
import { MIN_PASSWORD_LENGTH, hashPassword } from "../passwords.js";

function ask(question: string, hidden = false): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) {
    // Echo the prompt but not the typed characters.
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s) => {
      if (s.includes(question)) process.stdout.write(question);
    };
  }
  return new Promise((resolve) =>
    rl.question(question, (a) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(a);
    }),
  );
}

if (!process.stdin.isTTY) {
  console.error("Run this from an interactive terminal (credentials are never read from env or arguments).");
  process.exit(1);
}

const config = loadConfig();
await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB_NAME });

try {
  const reset = process.argv.includes("--reset");
  if ((await User.countDocuments()) > 0 && !reset) {
    console.error("An administrator already exists. Re-run with --reset to replace it.");
    process.exitCode = 1;
  } else {
    const id = (await ask("Administrator ID: ")).trim();
    const pw = await ask(`Password (min ${MIN_PASSWORD_LENGTH} chars): `, true);
    const again = await ask("Confirm password: ", true);
    if (!id || id.length > 200) throw new Error("Enter an ID (max 200 characters).");
    if (pw.length < MIN_PASSWORD_LENGTH) throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    if (pw !== again) throw new Error("Passwords do not match.");
    await User.deleteMany({});
    await User.create({ loginId: id, passwordHash: await hashPassword(pw) });
    console.log(`Administrator "${id}" created.`);
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
