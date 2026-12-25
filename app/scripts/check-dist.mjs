// Stops the build if the site holds a file that is not expected or not encrypted.
import { readdirSync, readFileSync } from "node:fs";

const EXPECTED = /\.(html|js|css|woff2?|ttf|webmanifest)$|^icon\.png$/;
const problems = [];
let encrypted = 0;
for (const entry of readdirSync("dist", { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  if (entry.name.endsWith(".enc")) {
    encrypted++;
    const start = readFileSync(`${entry.parentPath}/${entry.name}`).subarray(0, 8).toString("latin1");
    if (start !== "SATENC01") problems.push(`${entry.name} is not encrypted`);
  } else if (!EXPECTED.test(entry.name)) problems.push(`${entry.name} is not expected`);
}
if (!encrypted) problems.push("there are no encrypted files");
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`${encrypted} encrypted files, and nothing unexpected in dist`);
