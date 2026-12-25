import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// The built page may run only its own files and talk only to its own address, apart from the calculator.
const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'", // KaTeX positions symbols with style attributes
  "font-src 'self'",
  "img-src 'self' blob: data:",
  "connect-src 'self'",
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
  base: "./", // GitHub Pages serves the site from a subfolder, /sat/
  plugins: [react(), contentPolicy],
  build: { assetsInlineLimit: 0 },
  // The dev server may read this folder and encrypted/, and nothing else in the repository.
  server: { fs: { allow: [".", "../encrypted"] } },
});
