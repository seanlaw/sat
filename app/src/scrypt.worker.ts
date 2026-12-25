// Runs outside the page's own thread, because it takes about a second.
import { deriveBytes } from "./scrypt";

self.onmessage = (event: MessageEvent<{ password: string; salt: Uint8Array }>) => {
  self.postMessage(deriveBytes(event.data.password, event.data.salt));
};
