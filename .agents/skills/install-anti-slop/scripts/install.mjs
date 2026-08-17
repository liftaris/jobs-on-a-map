#!/usr/bin/env node
import { cpSync, existsSync, lstatSync, mkdirSync, realpathSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const skillRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(skillRoot, "assets/anti-slop");
const arguments_ = process.argv.slice(2);
const targetArgument = arguments_.find((argument) => !argument.startsWith("--"));
const invocationRoot = realpathSync(process.cwd());
const requestedTarget = targetArgument ?? "tools/oxlint/anti-slop";
const target = resolve(invocationRoot, requestedTarget);
const force = arguments_.includes("--force");

const relativeTarget = relative(invocationRoot, target);
if (
  isAbsolute(requestedTarget) ||
  relativeTarget === "" ||
  relativeTarget === ".." ||
  relativeTarget.startsWith(`..${sep}`) ||
  isAbsolute(relativeTarget)
) {
  console.error("The anti-slop destination must be a relative path inside the current repository.");
  process.exit(1);
}

let currentPath = invocationRoot;
for (const segment of relativeTarget.split(sep)) {
  currentPath = resolve(currentPath, segment);
  const stat = lstatSync(currentPath, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) {
    console.error(`Refusing to install through symbolic link ${currentPath}.`);
    process.exit(1);
  }
}

if (existsSync(target) && !force) {
  console.error(`Refusing to overwrite ${target}. Re-run with --force only after reviewing the existing files.`);
  process.exit(1);
}

const targetParent = dirname(target);
const operationId = `${process.pid}-${Date.now()}`;
const staging = resolve(targetParent, `.${basename(target)}.staging-${operationId}`);
const backup = resolve(targetParent, `.${basename(target)}.backup-${operationId}`);

mkdirSync(targetParent, { recursive: true });
try {
  cpSync(source, staging, { recursive: true });
  if (existsSync(target)) renameSync(target, backup);
  renameSync(staging, target);
  rmSync(backup, { recursive: true, force: true });
} catch (error) {
  rmSync(staging, { recursive: true, force: true });
  if (existsSync(backup) && !existsSync(target)) renameSync(backup, target);
  throw error;
}
console.log(`Copied the anti-slop plugin to ${target}`);
console.log(`Configure Oxlint with: ${target}/index.ts`);
