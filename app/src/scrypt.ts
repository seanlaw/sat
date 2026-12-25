import { scrypt } from "@noble/hashes/scrypt.js";

export function deriveBytes(password: string, salt: Uint8Array) {
  return new Uint8Array(scrypt(new TextEncoder().encode(password), salt, { N: 2 ** 17, r: 8, p: 1, dkLen: 32 }));
}
