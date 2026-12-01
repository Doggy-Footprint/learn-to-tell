import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { lint, rules, type Change, type Finding, type RepoFile, type RuleId } from "./lint.ts";

type Fixture = { files: RepoFile[]; marked: string[] };

// "=== <path>" starts a file. A trailing " !" marks a file the rule under test must report.
function repo(spec: string): Fixture {
  const fixture: Fixture = { files: [], marked: [] };
  for (const part of spec.split(/^=== /m).slice(1)) {
    const header = part.includes("\n") ? part.slice(0, part.indexOf("\n")) : part;
    const path = header.replace(/ !$/, "");
    fixture.files.push({ path, text: part.slice(header.length + 1) });
    if (header.endsWith(" !")) fixture.marked.push(path);
  }
  return fixture;
}

function changeOf(before: RepoFile[], after: RepoFile[], trailers: Record<string, string>, loop = false): Change {
  const old = new Map(before.map((f) => [f.path, f.text]));
  const now = new Set(after.map((f) => f.path));
  return {
    paths: after.filter((f) => old.get(f.path) !== f.text).map((f) => f.path),
    deleted: before.filter((f) => !now.has(f.path)).map((f) => f.path),
    before: before.filter((f) => now.has(f.path)),
    trailers: new Map(Object.entries(trailers).map(([key, value]) => [key, [value]])),
    loop,
  };
}

const reported = (rule: RuleId, found: Finding[]): string[] => [...new Set(found.filter((f) => f.rule === rule).map((f) => f.path))].sort();

function expectReported(rule: RuleId, spec: string): void {
  const { files, marked } = repo(spec);
  assert.deepEqual(reported(rule, lint(files)), marked.sort());
}

function expectReportedOnChange(rule: RuleId, before: string, after: string, trailers: Record<string, string> = {}): void {
  const b = repo(before), a = repo(after);
  assert.deepEqual(reported(rule, lint(a.files, changeOf(b.files, a.files, trailers))), [...b.marked, ...a.marked].sort());
}

test("unit-import: 다른 단위의 내부 파일이나 루트 파일을 가져오면 보고한다", () => expectReported("unit-import", `
=== features/experiments/run.ts !
import { serve } from "../../skills/learn-to-tell/server/server.ts";
=== features/experiments/load.ts !
const page = await import("../site/public/page.ts");
=== tools/x/util.ts !
import { root } from "../../scripts/root.ts";
=== scripts/check.ts !
const server = require("../skills/learn-to-tell/server/server.ts");
`));

test("unit-import: index.ts, 같은 단위, 패키지 import는 통과한다", () => expectReported("unit-import", `
=== features/experiments/run.ts
import { serve } from "../../skills/learn-to-tell/index.ts";
import { local } from "./local.ts";
import { readFileSync } from "node:fs";
import ts from "typescript";
=== scripts/check.ts
export * from "../skills/learn-to-tell/index.ts";
`));

test("unit-cycle: 순환 하나를 간선 하나로, 순환을 이름 붙여 보고한다", () => {
  const found = lint(repo(`
=== features/a/index.ts
import { b } from "../b/index.ts";
=== features/b/index.ts
import { c } from "../c/index.ts";
=== features/c/index.ts
import { a } from "../a/index.ts";
`).files).filter((f) => f.rule === "unit-cycle");
  assert.equal(found.length, 1);
  assert.match(found[0]?.message ?? "", /features\/a -> features\/b -> features\/c -> features\/a/);
});

test("unit-cycle: 한 방향 의존은 통과한다", () => expectReported("unit-cycle", `
=== features/a/index.ts
import { b } from "../b/index.ts";
=== features/b/index.ts
import { c } from "../c/index.ts";
=== features/c/index.ts
export const c = 1;
`));

test("unit-path: 다른 단위의 루트 아래 경로를 적으면 보고한다", () => expectReported("unit-path", `
=== features/release/build.ts !
const kit = join(ROOT, "skills/learn-to-tell/kit");
=== features/release/site.ts !
const page = new URL("../site/public/x", import.meta.url);
=== tools/x/read.ts !
readFileSync("features/site/public/index.html", "utf8");
`));

test("unit-path: 단위 루트, 자기 단위 파일, 고정 위치 파일, import, 객체 키는 통과한다", () => expectReported("unit-path", `
=== features/release/build.ts
import { site } from "../site/index.ts";
const SKILL = join(ROOT, "skills/learn-to-tell");
const KIT = join(ROOT, "features/release/ltt-kit");
const version = readVersion(".claude-plugin/plugin.json");
const pkg = readVersion("features/release/ltt-kit/package.json");
const owners = { "features/site/public/index.html": "site" };
const mime = "text/html";
`));

const scopeBefore = `
=== features/a/x.ts
export const x = 1;
=== features/b/y.ts
export const y = 1;
=== README.md
# a
`;
const scopeAfter = `
=== features/a/x.ts
export const x = 2;
=== features/b/y.ts
export const y = 2;
=== README.md
# b
`;

test("unit-scope: 여러 단위에 걸친 변경을 단위별 파일 수와 함께 한 번 보고한다", () => {
  const before = repo(scopeBefore).files, after = repo(scopeAfter).files;
  const noReason: Record<string, string>[] = [{}, { "Cross-unit": " " }];
  for (const trailers of noReason) {
    const found = lint(after, changeOf(before, after, trailers)).filter((f) => f.rule === "unit-scope");
    assert.equal(found.length, 1);
    assert.match(found[0]?.message ?? "", /features\/a 1개, features\/b 1개, root 1개/);
  }
});

test("unit-scope: Cross-unit trailer에 이유가 있거나 한 단위 안의 변경이면 통과한다", () => {
  expectReportedOnChange("unit-scope", scopeBefore, scopeAfter, { "Cross-unit": "릴리스와 사이트를 features/ 아래로 함께 옮긴다" });
  expectReportedOnChange("unit-scope", scopeBefore, scopeBefore.replace("x = 1", "x = 3"));
});

const guardBefore = `
=== tools/lint/lint.ts !
export const a = 1;
=== package.json !
{}
=== .claude-plugin/plugin.json !
{"version": "0.2.0"}
=== .github/workflows/check.yml !
name: check
=== features/a/x.ts
export const x = 1;
`;
const guardAfter = guardBefore
  .replace("a = 1", "a = 2")
  .replace("{}", '{"scripts": {}}')
  .replace("0.2.0", "0.3.0")
  .replace("x = 1", "x = 2")
  .replace("=== .github/workflows/check.yml !\nname: check\n", "");
const escapes = { "Cross-unit": "lint와 기능을 함께 고친다", "Test-removed": "느린 테스트를 지운다" };
const guardHits = (after: string, trailers: Record<string, string>, loop: boolean): string[] =>
  reported("loop-guard", lint(repo(after).files, changeOf(repo(guardBefore).files, repo(after).files, trailers, loop)));

test("loop-guard: --loop에서 guardrail 파일 변경과 삭제, 규칙을 피하는 trailer를 보고한다", () => {
  assert.deepEqual(guardHits(guardAfter, escapes, true), [".", ...repo(guardBefore).marked].sort());
});

test("loop-guard: --loop가 아니거나 루프가 guardrail 밖만 고치면 통과한다", () => {
  assert.deepEqual(guardHits(guardAfter, escapes, false), []);
  assert.deepEqual(guardHits(guardBefore.replace("x = 1", "x = 2"), {}, true), []);
});

test("no-suppression: 검사 끄기 주석과 html 속 표시를 보고한다", () => expectReported("no-suppression", `
=== features/a/x.ts !
// @ts-ignore
const n: number = "a";
=== features/a/y.ts !
/* eslint-disable */
export const y = 1;
=== features/a/z.ts !
run(); // eslint-disable-line no-console
=== features/site/public/index.html !
<!-- prettier-ignore -->
`));

test("no-suppression: 문자열과 정규식 속 표시, 평범한 ignore는 통과한다", () => expectReported("no-suppression", `
=== features/a/x.ts
const marks = ["@ts-ignore", "eslint-disable"];
const pattern = /noqa/;
// ignore case when comparing names
=== features/site/public/index.html
<p>ignore the noise</p>
`));

test("no-skip: skip 옵션, .skip, .only, xit을 보고한다", () => expectReported("no-skip", `
=== features/a/limits.test.ts !
test("size limit", { skip: process.env.CI }, () => {});
=== features/a/b.test.ts !
test.skip("b", () => {});
=== features/a/c.test.ts !
xit("c", () => {});
=== features/a/d.test.ts !
describe.only("d", () => {});
`));

test("no-skip: 다른 옵션과 테스트가 아닌 파일의 skip은 통과한다", () => expectReported("no-skip", `
=== features/a/limits.test.ts
test("size limit", { timeout: 1000 }, () => {});
=== features/a/list.ts
export const page = items.skip(10).only(5);
`));

const testsBefore = `
=== features/a/limit.test.ts
test("under limit", () => {});
test("over limit", () => {});
=== features/a/size.test.ts !
test("size", () => {});
`;
const testsAfter = `
=== features/a/limit.test.ts !
test("under limit", () => {});
`;

test("test-removed: 테스트 파일 삭제와 테스트 수 감소를 보고한다", () => expectReportedOnChange("test-removed", testsBefore, testsAfter));

test("test-removed: Test-removed trailer에 이유가 있거나 테스트가 늘면 통과한다", () => {
  const unmarked = testsBefore.replace(" !", "");
  expectReportedOnChange("test-removed", unmarked, testsAfter.replace(" !", ""), { "Test-removed": "한도 검사를 judge로 옮겼다" });
  expectReportedOnChange("test-removed", unmarked, `${unmarked}test("more", () => {});\n`);
});

test("no-any: any, as unknown as, JSON 왕복 복사를 보고한다", () => expectReported("no-any", `
=== features/a/x.ts !
export function parse(text: string): any { return JSON.parse(text); }
=== features/a/y.ts !
const user = input as unknown as User;
=== features/a/z.ts !
const copy = JSON.parse(JSON.stringify(state));
`));

test("no-any: unknown, 단일 단언, structuredClone, any라는 이름은 통과한다", () => expectReported("no-any", `
=== features/a/x.ts
export function parse(text: string): unknown { return JSON.parse(text); }
const user = input as User;
const copy = structuredClone(state);
const any = [1].some((n) => n > 0);
`));

test("no-swallow: 빈 catch, 기본값을 돌려주는 catch, 빈 .catch를 보고한다", () => expectReported("no-swallow", `
=== features/a/x.ts !
try { run(); } catch {}
=== features/a/y.ts !
function load() { try { return read(); } catch (e) { console.warn(e); return []; } }
=== features/a/z.ts !
fetchAll().catch(() => {});
=== features/a/w.ts !
fetchAll().catch(() => null);
`));

test("no-swallow: 기록 후 종료, 모아서 던지기, 다시 던지는 catch는 통과한다", () => expectReported("no-swallow", `
=== features/a/x.ts
try { run(); } catch (e) { console.error(e); process.exit(1); }
const errors: unknown[] = [];
for (const job of jobs) { try { job(); } catch (e) { errors.push(e); } }
if (errors.length > 0) throw new AggregateError(errors);
function load() { try { return read(); } catch (e) { if (!(e instanceof NotFound)) throw e; return []; } }
fetchAll().catch((e) => { report(e); throw e; });
`));

test("no-unneeded-optional: null이 될 수 없는 값의 ?.와 ??를 보고한다", () => expectReported("no-unneeded-optional", `
=== features/a/x.ts !
const name: string = "a";
export const n = name?.length;
=== features/a/y.ts !
export function size(items: number[]): number { return items.length ?? 0; }
=== features/a/z.ts !
type Api = { run: () => void };
export function go(api: Api) { api.run?.(); }
`));

test("no-unneeded-optional: 선택 속성, 인덱스 접근, Map.get, 제네릭, 해석 못 한 import는 통과한다", () => expectReported("no-unneeded-optional", `
=== features/a/x.ts
import pkg from "pkg";
type Opts = { label?: string; run?: () => void };
export function go(o: Opts, items: string[], counts: Map<string, number>) {
  o.run?.();
  return [o.label ?? "", items[0]?.length, counts.get("a") ?? 0, pkg?.version];
}
export const pick = <T,>(x: T, y: T) => x ?? y;
`));

test("no-stub: 할 일 주석, 생략 주석, not implemented를 보고한다", () => expectReported("no-stub", `
=== features/a/x.ts !
// TODO: handle the empty deck
export const x = 1;
=== features/a/y.ts !
function parts() {
  return [head];
  // ... rest of the parts
}
=== features/a/z.ts !
export function render(): string { throw new Error("Not implemented"); }
=== features/a/w.ts !
if (size > 11500 /* HACK: until the deck splits */) split();
`));

test("no-stub: 소문자 todos, 상수 이름, 다른 오류, 나머지 매개변수는 통과한다", () => expectReported("no-stub", `
=== features/a/x.ts
// todos stay in insertion order
const TODO_LIMIT = 3;
export function render(cmd: string): string { throw new Error("unknown command: " + cmd); }
const [first, ...rest] = list;
`));

test("no-narrative-comment: 단계, 변경 이력, 호환 이력, 꾸밈말 주석을 보고한다", () => expectReported("no-narrative-comment", `
=== features/a/x.ts !
// Step 1: read the plugin version
export const x = 1;
=== features/a/y.ts !
// Updated to read the version from plugin.json
export const y = 1;
=== features/a/z.ts !
/** kept for backwards compatibility with the old kit */
export const z = 1;
=== features/a/w.ts !
// a robust parser for every deck
export const w = 1;
`));

test("no-narrative-comment: build.ts의 두 주석과 Fixed-width 같은 말은 통과한다", () => expectReported("no-narrative-comment", `
=== features/release/build.ts
// plugin.json is the single version source; the kit package must match so a standalone lesson's pinned CDN URL
// (built from <skill>/VERSION in the zip) points at the kit that shipped with that skill.
function checkVersion() {}
// claude.ai runs no hooks, so hooks/ is dropped.
function zip() {}
// Fixed-width columns keep the table aligned.
const columns = 3;
`));

test("file-size: 500줄이 넘는 코드 파일을 보고한다", () => expectReported("file-size", `=== features/a/big.ts !\n${"x;\n".repeat(501)}`));

test("file-size: 500줄 코드 파일과 긴 문서는 통과한다", () =>
  expectReported("file-size", `=== features/a/ok.ts\n${"x;\n".repeat(500)}=== docs/long.md\n${"a\n".repeat(600)}`));

test("dead-path: 없는 링크, 백틱 경로, 파일 없는 폴더를 보고한다", () => expectReported("dead-path", `
=== README.md !
See [the guide](docs/guide.md) and run \`tools/revise.py\`.
=== skills/a/SKILL.md !
Open [the scene](scene.html).
=== docs/notes.md !
Files live in \`features/gone/\`.
`));

test("dead-path: 있는 경로, 외부 링크, 경로가 아닌 백틱, 코드 블록은 통과한다", () => expectReported("dead-path", `
=== README.md
See [the notes](docs/notes.md), [the paper](https://arxiv.org/abs/1), [top](#top), and \`skills/a/\`.
Run \`npm run check\` and read \`typescript/unstable/*\`.
Scenes go to \`~/.learn-to-tell/scenes/<slug>.html\`.
\`\`\`
\`tools/revise.py\`
\`\`\`
=== docs/notes.md
Back to [README](../README.md).
=== skills/a/SKILL.md
Open [the scene](scene.html).
=== skills/a/scene.html
<p></p>
`));

test("ts-only: .mjs, .py, .sh 파일을 보고한다", () => expectReported("ts-only", `
=== scripts/build.mjs !
=== tools/revise.py !
=== run.sh !
`));

test("ts-only: .ts, .json, .html, .md 파일은 통과한다", () => expectReported("ts-only", `
=== features/a/x.ts
=== package.json
=== features/site/public/index.html
=== README.md
`));

test("strict-config: 꺼진 strict 옵션, exclude, 바뀐 include, 없는 tsconfig를 보고한다", () => {
  expectReported("strict-config", `
=== tsconfig.json !
{
  "compilerOptions": { "strict": false, "noUncheckedIndexedAccess": true },
  "include": ["features"],
  "exclude": ["features/old"]
}
`);
  assert.deepEqual(reported("strict-config", lint([])), ["tsconfig.json"]);
});

test("strict-config: 주석이 있어도 옵션이 모두 맞으면 통과한다", () => expectReported("strict-config", `
=== tsconfig.json
{
  // erasable syntax lets Node run the files directly
  "compilerOptions": {
    "strict": true, "noUncheckedIndexedAccess": true, "exactOptionalPropertyTypes": true,
    "erasableSyntaxOnly": true, "verbatimModuleSyntax": true
  },
  "include": ["features", "skills", "tools"]
}
`));

const root = fileURLToPath(new URL("../..", import.meta.url));

test("이 저장소는 lint를 통과한다", () => {
  const run = spawnSync(process.execPath, ["tools/lint/main.ts"], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

test("--loop는 --since와 함께만 받는다", () => {
  const run = (...args: string[]): number | null => spawnSync(process.execPath, ["tools/lint/main.ts", ...args], { cwd: root, encoding: "utf8" }).status;
  assert.equal(run("--loop"), 2);
  assert.equal(run("--since", "HEAD", "--loop"), 0);
});

test("--rules는 모든 규칙을 표로 보여 준다", () => {
  const table = execFileSync(process.execPath, ["tools/lint/main.ts", "--rules"], { cwd: root, encoding: "utf8" });
  for (const id of Object.keys(rules)) assert.ok(table.includes(`| ${id} |`), id);
});
