import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { lint, rules, type Change, type RepoFile } from "./lint.ts";
import { isTest } from "./source.ts";

const git = (...args: string[]): string => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });

function readFiles(): RepoFile[] {
  const listed = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0");
  return [...new Set(listed)]
    .filter((path) => path !== "" && !/(^|\/)(node_modules|dist)\//.test(path) && statSync(path, { throwIfNoEntry: false })?.isFile() === true)
    .flatMap((path) => {
      const bytes = readFileSync(path);
      return bytes.subarray(0, 8000).includes(0) ? [] : [{ path, text: bytes.toString("utf8") }];
    });
}

function readChange(ref: string, loop: boolean): Change {
  const base = git("merge-base", ref, "HEAD").trim();
  const show = (path: string): string => git("show", `${base}:${path}`);
  const change: Change = { paths: [], deleted: [], before: [], trailers: new Map(), loop };
  const fields = git("diff", "--name-status", "-z", `${ref}...HEAD`).split("\0").filter((f) => f !== "");
  while (fields.length > 0) {
    const status = fields.shift() ?? "";
    const path = fields.shift() ?? "";
    if (status.startsWith("R") || status.startsWith("C")) {
      const to = fields.shift() ?? "";
      change.paths.push(to);
      if (status.startsWith("C")) continue;
      if (isTest(path) && !isTest(to)) change.deleted.push(path);
      else change.paths.push(path);
      if (isTest(path) && isTest(to)) change.before.push({ path: to, text: show(path) });
    } else if (status === "D") {
      change.deleted.push(path);
    } else {
      change.paths.push(path);
      if (status !== "A" && isTest(path)) change.before.push({ path, text: show(path) });
    }
  }
  for (const line of git("log", "--format=%(trailers:only,unfold)", `${ref}..HEAD`).split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    change.trailers.set(key, [...(change.trailers.get(key) ?? []), line.slice(colon + 1).trim()]);
  }
  return change;
}

function rulesTable(): string {
  const cell = (text: string): string => text.replaceAll("|", "\\|");
  const rows = Object.entries(rules).map(([id, rule]) => `| ${id} | ${cell(rule.blocks)} | ${cell(rule.source)} |`);
  return ["| id | 막는 것 | 근거 |", "| --- | --- | --- |", ...rows].join("\n");
}

const args = process.argv.slice(2);
const loop = args.at(-1) === "--loop";
const scoped = loop ? args.slice(0, -1) : args;
const since = scoped.length === 2 && scoped[0] === "--since" ? scoped[1] : undefined;
if (args.length === 1 && args[0] === "--rules") {
  console.log(rulesTable());
} else if (args.length > 0 && since === undefined) {
  console.error("usage: node tools/lint/main.ts [--rules | --since <ref> [--loop]]");
  process.exitCode = 2;
} else {
  process.chdir(git("rev-parse", "--show-toplevel").trim());
  const findings = lint(readFiles(), since === undefined ? undefined : readChange(since, loop));
  for (const f of findings) console.log(`${f.path}:${f.line} ${f.rule} ${f.message}`);
  process.exitCode = findings.length > 0 ? 1 : 0;
}
