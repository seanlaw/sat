import mathUrl from "../../encrypted/math/math.json.enc?url";
import readingUrl from "../../encrypted/reading_writing/reading_writing.json.enc?url";
import { decrypt, importKey, saltOf } from "./crypto";
import { parseQuestions, type Question } from "./questions";

const FIGURE_URLS = {
  ...import.meta.glob<string>("../../encrypted/math/figures/*.enc", { query: "?url", import: "default", eager: true }),
  ...import.meta.glob<string>("../../encrypted/reading_writing/figures/*.enc", {
    query: "?url",
    import: "default",
    eager: true,
  }),
};

export interface Vault {
  key: CryptoKey;
  salt: Uint8Array<ArrayBuffer>;
  questions: Map<string, Question>;
  /** An address the page can show for a figure, such as math/figures/1a2b.png. */
  figure(path: string): Promise<string>;
  close(): void;
}

async function download(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

let downloads: Promise<Uint8Array<ArrayBuffer>[]> | undefined;

/** Starts the download while the password is being typed. A failed one is tried again at login. */
export function preload() {
  downloads ??= Promise.all([download(mathUrl), download(readingUrl)]);
  downloads.catch(() => (downloads = undefined));
  return downloads;
}

function deriveInWorker(password: string, salt: Uint8Array<ArrayBuffer>) {
  const worker = new Worker(new URL("./scrypt.worker.ts", import.meta.url), { type: "module" });
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    worker.onmessage = (event) => resolve(event.data);
    worker.onerror = () => reject(new Error("The key could not be derived"));
    worker.postMessage({ password, salt });
  }).finally(() => worker.terminate());
}

export async function openVault(password: string): Promise<Vault> {
  const [math, reading] = await preload();
  const salt = saltOf(math);
  const key = await importKey(await deriveInWorker(password, salt));
  const read = async (file: Uint8Array<ArrayBuffer>) => JSON.parse(new TextDecoder().decode(await decrypt(key, file)));
  const questions = [
    ...parseQuestions(await read(math), "math"),
    ...parseQuestions(await read(reading), "reading_writing"),
  ];
  const figures = new Map<string, Promise<string>>();
  return {
    key,
    salt,
    questions: new Map(questions.map((q) => [q.id, q])),
    figure(path) {
      let address = figures.get(path);
      if (!address) {
        address = download(FIGURE_URLS[`../../encrypted/${path}.enc`])
          .then((file) => decrypt(key, file))
          .then((data) => URL.createObjectURL(new Blob([data], { type: "image/png" })));
        address.catch(() => figures.delete(path));
        figures.set(path, address);
      }
      return address;
    },
    close() {
      for (const address of figures.values()) address.then(URL.revokeObjectURL, () => {});
      figures.clear();
    },
  };
}
