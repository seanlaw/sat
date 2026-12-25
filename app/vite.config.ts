import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

// Tests use another file, with made-up values.
const firebase = JSON.parse(readFileSync(process.env.FIREBASE_CONFIG ?? "firebase.config.json", "utf8"));
// Signing in and saving progress online. Not allowed as long as they are not set up.
const GOOGLE = firebase.apiKey
  ? ["identitytoolkit", "securetoken", "firestore"].map((name) => ` https://${name}.googleapis.com`).join("")
  : "";

// The built page may run only its own files and talk only to its own address, apart from the calculator and Google.
const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'", // KaTeX positions symbols with style attributes
  "font-src 'self'",
  "img-src 'self' blob: data:",
  `connect-src 'self'${GOOGLE}`,
  "frame-src https://www.desmos.com", // the calculator
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const contentPolicy: Plugin = {
  name: "content-policy",
  apply: "build",
  transformIndexHtml: () => [
    { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: POLICY }, injectTo: "head-prepend" },
  ],
};

export default defineConfig({
  define: { __FIREBASE__: JSON.stringify(firebase) },
  base: "./", // GitHub Pages serves the site from a subfolder, /sat/
  plugins: [react(), contentPolicy],
  build: { assetsInlineLimit: 0 },
  // The dev server may read this folder and encrypted/, and nothing else in the repository.
  server: { fs: { allow: [".", "../encrypted"] } },
});
