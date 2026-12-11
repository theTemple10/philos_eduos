/**
 * Student passwords and PINs (M2 step 6, #28, D4): secondary students get
 * a password, primary pupils a 6-digit PIN. Only a scrypt hash is stored.
 *
 * No "@/" imports, so `npm test` and `npm run test:db` can run it.
 */
import { randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";

export const SECRET_KINDS = ["password", "pin"] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

export const PIN_LENGTH = 6;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 72;

// scrypt: N=2^15, r=8, p=1 is about 32 MiB and tens of milliseconds a check.
const N = 32768;
const R = 8;
const P = 1;
const KEY_LENGTH = 32;
const MAX_MEMORY = 64 * 1024 * 1024;

function scrypt(secret: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  const options: ScryptOptions = { N: n, r, p, maxmem: MAX_MEMORY };
  return new Promise((resolve, reject) =>
    scryptCb(secret.normalize("NFKC"), salt, KEY_LENGTH, options, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

/** "scrypt$N$r$p$salt$hash", salt and hash in base64. */
export async function hashSecret(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(secret, salt, N, R, P);
  return ["scrypt", N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifySecret(secret: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const key = await scrypt(secret, Buffer.from(salt, "base64"), Number(n), Number(r), Number(p));
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** PINs a classmate would guess first: one digit repeated, or a run up or down. */
function obviousPin(pin: string): boolean {
  const steps = new Set<number>();
  for (let i = 1; i < pin.length; i++) steps.add((Number(pin[i]) - Number(pin[i - 1]) + 10) % 10);
  return steps.size === 1 && [0, 1, 9].includes([...steps][0]);
}

/**
 * Why a new secret isn't acceptable, or null if it is. `admissionNo` is
 * refused as a password because everyone in the class knows it.
 */
export function secretProblem(kind: SecretKind, secret: string, admissionNo?: string): string | null {
  if (kind === "pin") {
    if (!new RegExp(`^\\d{${PIN_LENGTH}}$`).test(secret)) return `A PIN is exactly ${PIN_LENGTH} digits.`;
    if (obviousPin(secret)) return "That PIN is too easy to guess. Avoid repeated digits and runs like 123456.";
    return null;
  }
  if (secret.length < PASSWORD_MIN) return `A password needs at least ${PASSWORD_MIN} characters.`;
  if (secret.length > PASSWORD_MAX) return `A password can't be longer than ${PASSWORD_MAX} characters.`;
  if (/^(.)\1*$/.test(secret)) return "That password is too easy to guess.";
  if (admissionNo && secret.trim().toLowerCase() === admissionNo.trim().toLowerCase()) {
    return "Your password can't be your admission number.";
  }
  return null;
}

// No 0/o, 1/l/i: issued passwords are read off a slip of paper.
const PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** A fresh secret for the registrar to hand over; the student changes it on first sign-in. */
export function generateSecret(kind: SecretKind): string {
  if (kind === "pin") {
    for (;;) {
      const pin = String(randomInt(0, 10 ** PIN_LENGTH)).padStart(PIN_LENGTH, "0");
      if (!secretProblem("pin", pin)) return pin;
    }
  }
  for (;;) {
    const chars = Array.from({ length: 10 }, () => PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)]).join("");
    if (/\d/.test(chars) && /[a-z]/.test(chars)) return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  }
}
