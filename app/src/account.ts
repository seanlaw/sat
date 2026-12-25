// Signs in with Google by plain redirects and requests. Google's and Firebase's own libraries would run
// scripts of other sites in the page that holds the password and the decrypted questions.
import { FIREBASE } from "./firebase";

const ACCOUNT = "sat-quiz-account";
const PENDING = "sat-quiz-sign-in"; // not in sessionStorage, which an iPhone may drop on the way to Google and back
const MINUTES = 60_000;

export interface Account {
  uid: string;
  email: string;
  name: string;
  refreshToken: string;
  /** Whether this is the administrator, who sees the statistics. As last heard from the database, which enforces it. */
  admin?: boolean;
}

export class SignInError extends Error {}

const random = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
const home = () => new URL("./", location.href).href.replace(/[?#].*/, "");

export function currentAccount(): Account | null {
  try {
    return JSON.parse(localStorage.getItem(ACCOUNT) ?? "null");
  } catch {
    return null;
  }
}

export function rememberAdmin(account: Account, admin: boolean) {
  localStorage.setItem(ACCOUNT, JSON.stringify({ ...account, admin }));
}

export function signOut() {
  token = null;
  localStorage.removeItem(ACCOUNT);
}

/** Leaves for Google, which sends the student back to this page. */
export function signIn() {
  const pending = { state: random(), nonce: random(), at: Date.now() };
  localStorage.setItem(PENDING, JSON.stringify(pending));
  location.assign(
    "https://accounts.google.com/o/oauth2/v2/auth?" +
      new URLSearchParams({
        client_id: FIREBASE.clientId,
        redirect_uri: home(),
        response_type: "id_token",
        scope: "openid email profile",
        state: pending.state,
        nonce: pending.nonce,
        prompt: "select_account",
      }),
  );
}

function claims(jwt: string) {
  const part = jwt.split(".")[1].replaceAll("-", "+").replaceAll("_", "/");
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (c) => c.charCodeAt(0))));
}

/** Finishes signing in, if this page load comes back from Google. */
export async function finishSignIn(): Promise<void> {
  const answer = new URLSearchParams(location.hash.slice(1));
  if (!answer.has("state")) return;
  history.replaceState(null, "", home()); // the token should not stay in the address
  const pending = JSON.parse(localStorage.getItem(PENDING) ?? "null");
  localStorage.removeItem(PENDING);
  if (answer.get("error") === "access_denied") return; // changed their mind
  const idToken = answer.get("id_token");
  // Only an answer to a question asked here counts: otherwise a link could sign someone in to a foreign account.
  if (!idToken || !pending || answer.get("state") !== pending.state || Date.now() - pending.at > 15 * MINUTES)
    throw new SignInError("Signing in didn’t finish. Try again.");
  if (claims(idToken).nonce !== pending.nonce) throw new SignInError("Signing in didn’t finish. Try again.");

  const reply = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${FIREBASE.apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestUri: home(),
      postBody: new URLSearchParams({ id_token: idToken, providerId: "google.com" }).toString(),
      returnSecureToken: true,
    }),
  });
  if (!reply.ok) throw new SignInError("Google sign-in isn’t working right now. Try again later.");
  const user = await reply.json();
  const account: Account = {
    uid: user.localId,
    email: user.email,
    name: user.displayName || user.email,
    refreshToken: user.refreshToken,
  };
  localStorage.setItem(ACCOUNT, JSON.stringify(account));
  token = { uid: account.uid, value: user.idToken, until: Date.now() + user.expiresIn * 1000 - 5 * MINUTES };
}

let token: { uid: string; value: string; until: number } | null = null;

/** A token that proves to the database who is asking. It lasts an hour and is then renewed. */
export async function idToken(account: Account): Promise<string> {
  if (token?.uid === account.uid && Date.now() < token.until) return token.value;
  const reply = await fetch(`https://securetoken.googleapis.com/v1/token?key=${FIREBASE.apiKey}`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: account.refreshToken }),
  });
  if (reply.status === 400) throw new SignInError("Sign in with Google again.");
  if (!reply.ok) throw new Error(`Renewing the token failed: ${reply.status}`);
  const fresh = await reply.json();
  token = { uid: account.uid, value: fresh.id_token, until: Date.now() + fresh.expires_in * 1000 - 5 * MINUTES };
  return token.value;
}
