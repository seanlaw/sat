/**
 * Where progress is kept online. The values come from firebase.config.json and are public by design:
 * what protects the data is firestore.rules. While they are empty, progress stays on the device.
 */
export interface FirebaseConfig {
  apiKey: string;
  projectId: string;
  /** The OAuth client of the web app, for signing in with Google. */
  clientId: string;
}

declare const __FIREBASE__: FirebaseConfig;

export const FIREBASE: FirebaseConfig = __FIREBASE__;
export const ONLINE = !!FIREBASE.apiKey;
