// Run before each commit: sets the build number shown in the game to this commit's place in the history.
// To change the version too: node tools/stamp.mjs 1.1.0
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const file = new URL("../index.html", import.meta.url), html = readFileSync(file, "utf8");
const line = /Version (\d+\.\d+\.\d+), build (\d+)/, old = html.match(line); if (!old) throw new Error("No version line in index.html");
const next = `Version ${process.argv[2] || old[1]}, build ${Number(execSync("git rev-list --count HEAD")) + 1}`;
writeFileSync(file, html.replace(line, next)); console.log(next);
