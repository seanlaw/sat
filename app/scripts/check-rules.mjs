// Tries firestore.rules in Firebase's emulator, with made-up accounts. See .github/workflows/rules.yml.
const BASE = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${process.env.GCLOUD_PROJECT}/databases/(default)/documents/`;

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
/** The emulator accepts tokens without a signature. */
function person(uid, email, verified = true) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: uid, user_id: uid, email, email_verified: verified, iat: now, exp: now + 3600 };
  claims.aud = process.env.GCLOUD_PROJECT;
  claims.iss = `https://securetoken.google.com/${claims.aud}`;
  claims.firebase = { sign_in_provider: "google.com", identities: {} };
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(claims)}.`;
}

async function call(token, method, path, fields) {
  const body = fields && JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { stringValue: v }])) });
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return (await fetch(BASE + path, { method, headers, body })).status;
}

const ROOT = "owner"; // the emulator's name for the console, which no rule stops
const admin = person("a", "admin@example.com");
const kid = person("k", "Kid@Example.com"); // rules must not depend on capitals
const other = person("o", "other@example.com");
const stranger = person("s", "stranger@example.com");
const fake = person("f", "admin@example.com", false); // an address nobody has confirmed

const mine = { name: "Kid", email: "Kid@Example.com", progress: "x" };
await call(ROOT, "PATCH", "allowed/admin@example.com", { role: "admin" });
await call(ROOT, "PATCH", "allowed/other@example.com", { role: "student" });
await call(ROOT, "PATCH", "students/o", { name: "Other", email: "other@example.com", progress: "x" });
await call(ROOT, "PATCH", "students/o/log/1", { answers: "x" });

let failed = 0;
async function expect(allowed, what, ...request) {
  const status = await call(...request);
  // Reading something that is not there is allowed, too.
  const fine = allowed ? status === 200 || status === 404 : status === 403;
  if (!fine) failed++;
  console.log(fine ? "ok   " : "::error::", allowed ? "may" : "may not", what, status);
}
const yes = (...x) => expect(true, ...x);
const no = (...x) => expect(false, ...x);

await no("a student who is not approved yet, save", kid, "PATCH", "students/k", mine);
await yes("the administrator approve a student", admin, "PATCH", "allowed/kid@example.com", { role: "student" });
await no("the administrator make another one", admin, "PATCH", "allowed/new@example.com", { role: "admin" });
await no("the administrator turn a student into one", admin, "PATCH", "allowed/kid@example.com", { role: "admin" });
await no("the administrator be removed", admin, "DELETE", "allowed/admin@example.com");

await yes("a student see their own entry", kid, "GET", "allowed/kid@example.com");
await no("a student see another entry", kid, "GET", "allowed/admin@example.com");
await no("a student list the entries", kid, "GET", "allowed");
await no("a student approve someone", kid, "PATCH", "allowed/friend@example.com", { role: "student" });
await no("a student become administrator", kid, "PATCH", "allowed/kid@example.com", { role: "admin" });
await no("a student remove someone", kid, "DELETE", "allowed/other@example.com");

await yes("a student save progress", kid, "PATCH", "students/k", mine);
await yes("a student save it again", kid, "PATCH", "students/k", { ...mine, progress: "y" });
await yes("a student read their progress", kid, "GET", "students/k");
await no("a student use another address", kid, "PATCH", "students/k", { ...mine, email: "other@example.com" });
await no("a student add other fields", kid, "PATCH", "students/k", { ...mine, more: "z" });
await no("a student read another's progress", kid, "GET", "students/o");
await no("a student change another's progress", kid, "PATCH", "students/o", mine);
await no("a student list students", kid, "GET", "students");

await yes("a student add to their log", kid, "PATCH", "students/k/log/1", { answers: "x" });
await yes("a student add more", kid, "PATCH", "students/k/log/1", { answers: "xy" });
await no("a student read their own log", kid, "GET", "students/k/log/1");
await no("a student list their own log", kid, "GET", "students/k/log");
await no("a student delete their log", kid, "DELETE", "students/k/log/1");
await no("a student read another's log", kid, "GET", "students/o/log/1");
await no("a student write another's log", kid, "PATCH", "students/o/log/2", { answers: "x" });

await yes("the administrator list students", admin, "GET", "students");
await yes("the administrator list the entries", admin, "GET", "allowed");
await yes("the administrator read a log", admin, "GET", "students/k/log");
await yes("the administrator remove a student", admin, "DELETE", "allowed/kid@example.com");
await no("a removed student save", kid, "PATCH", "students/k/log/3", { answers: "x" });
await no("a removed student read", kid, "GET", "students/k");
await yes("a student who is still approved read", other, "GET", "students/o");

for (const [who, token] of [["a stranger", stranger], ["an unconfirmed address", fake], ["someone not signed in", null]]) {
  await no(`${who} read progress`, token, "GET", "students/o");
  await no(`${who} read a log`, token, "GET", "students/o/log/1");
  await no(`${who} list the entries`, token, "GET", "allowed");
  await no(`${who} let themselves in`, token, "PATCH", "allowed/stranger@example.com", { role: "student" });
  await no(`${who} write elsewhere`, token, "PATCH", "elsewhere/1", { a: "b" });
}
console.log(failed ? `${failed} problems` : "The rules work as intended.");
process.exit(failed ? 1 : 0);
