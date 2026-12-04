import argon2 from "argon2";

export const MIN_PASSWORD_LENGTH = 12;

export const hashPassword = (pw: string) => argon2.hash(pw, { type: argon2.argon2id });

// Verified against when the login id is unknown, so response time doesn't reveal which ids exist.
const dummyHash = hashPassword("not-a-real-password");

export async function verifyPassword(hash: string | undefined, password: string) {
  const ok = await argon2.verify(hash ?? (await dummyHash), password).catch(() => false);
  return ok && hash !== undefined;
}
