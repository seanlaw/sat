import "katex/dist/katex.min.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { finishSignIn, SignInError } from "./account";
import { App } from "./App";
import { ONLINE } from "./firebase";
import "./style.css";

let problem = "";
if (ONLINE)
  await finishSignIn().catch((error) => {
    problem = error instanceof SignInError ? error.message : "Signing in failed. Check your connection and try again.";
  });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App signInProblem={problem} />
  </StrictMode>,
);
