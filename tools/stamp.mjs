// Run before each commit: sets the build number shown in the game to this commit's place in the history.
// To change the version too: node tools/stamp.mjs 1.1.0
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const file = new URL("../index.html", import.meta.url), html = readFileSync(file, "utf8");
const line = /Version (\d+\.\d+\.\d+), build (\d+)/, old = html.match(line); if (!old) throw new Error("No version line in index.html");
const next = `Version ${process.argv[2] || old[1]}, build ${Number(execSync("git rev-list --count HEAD")) + 1}`;
if (!html.includes(`<h3>${next.split(",")[0]}</h3>`)) throw new Error(`Add "${next.split(",")[0]}" to What's new in Help first. Players read it, so no spoilers.`);
writeFileSync(file, html.replace(line, next)); console.log(next);
