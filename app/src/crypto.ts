// Reads the format of src/encrypt_files.py, which is described there and must never change.
const MAGIC = "SATENC01";
const SALT_END = 24;
const HEADER = 36;

export type DeriveKey = (password: string, salt: Uint8Array<ArrayBuffer>) => Promise<Uint8Array<ArrayBuffer>>;

export class WrongPassword extends Error {}

export function saltOf(file: Uint8Array<ArrayBuffer>) {
  if (file.length < HEADER + 16 || new TextDecoder("latin1").decode(file.subarray(0, 8)) !== MAGIC)
    throw new Error("This is not an encrypted file");
  return file.slice(8, SALT_END);
}

/** The key cannot be read back out of the browser, only used. */
export function importKey(bytes: Uint8Array<ArrayBuffer>) {
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function decrypt(key: CryptoKey, file: Uint8Array<ArrayBuffer>) {
  saltOf(file);
  const params = { name: "AES-GCM", iv: file.subarray(SALT_END, HEADER), additionalData: file.subarray(0, HEADER) };
  try {
    return new Uint8Array(await crypto.subtle.decrypt(params, key, file.subarray(HEADER)));
  } catch {
    throw new WrongPassword();
  }
}

/** `salt` must be the one that `key` was derived with. */
export async function encrypt(key: CryptoKey, salt: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>) {
  const header = new Uint8Array(HEADER);
  header.set(new TextEncoder().encode(MAGIC));
  header.set(salt, 8);
  crypto.getRandomValues(header.subarray(SALT_END));
  const params = { name: "AES-GCM", iv: header.subarray(SALT_END), additionalData: header };
  const sealed = new Uint8Array(await crypto.subtle.encrypt(params, key, data));
  const file = new Uint8Array(HEADER + sealed.length);
  file.set(header);
  file.set(sealed, HEADER);
  return file;
}
