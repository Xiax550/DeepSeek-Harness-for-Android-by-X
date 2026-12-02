import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const roots = [
  "packages/core/test",
  "packages/host/test",
  "packages/android-bridge/test"
];

const files = [];
for (const root of roots) {
  const dir = resolve(root);
  for (const name of readdirSync(dir)) {
    if (name.endsWith(".test.mjs")) files.push(join(dir, name));
  }
}

files.sort();
if (files.length === 0) throw new Error('No tests discovered');
const result = spawnSync(process.execPath, ["--test", ...files], {
  stdio: "inherit"
});
process.exit(result.status ?? 1);
