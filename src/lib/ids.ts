import { createHash, randomBytes } from "node:crypto";

const BASE32 = "ABCDEFGHJKMNPQRSTVWXYZ23456789"; // no I, L, O, U, 0, 1: easy to read aloud

function randomCode(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) out += BASE32[bytes[i] % BASE32.length];
  return out;
}

export const newUserId = () => `usr_${randomCode(16)}`;
export const newOrderId = () => `ORD-${randomCode(8)}`;
export const newSessionId = () => `chat_${randomCode(16)}`;
/** 120+ bits of entropy: a confirmation id cannot be guessed, only obtained from preview_order. */
export const newConfirmationId = () => `cnf_${randomBytes(18).toString("base64url")}`;
/** Bearer secrets. Only the SHA-256 hash is stored. */
export const newSecret = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;

export function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}
