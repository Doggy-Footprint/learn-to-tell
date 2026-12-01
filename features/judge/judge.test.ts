import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { judge, type Report, type RuleId } from "./index.ts";

const good = readFileSync(new URL("./fixtures/good.html", import.meta.url), "utf8");
const main = fileURLToPath(new URL("./main.ts", import.meta.url));

type Variant = { name: string; expect: RuleId[]; at?: (number | null)[]; edit: (html: string) => string };
const variants: Variant[] = [
  { name: "good", expect: [], edit: (html) => html },
];

const dir = mkdtempSync(join(tmpdir(), "ltt-judge-test-"));
const reports = new Map<string, Report>();

before(async () => {
  const paths = variants.map((v) => {
    const path = join(dir, `${v.name}.html`);
    writeFileSync(path, v.edit(good));
    return path;
  });
  const judged = await judge(paths, { tabs: 12 });
  variants.forEach((v, i) => {
    const report = judged[i];
    if (report !== undefined) reports.set(v.name, report);
  });
});

after(() => rmSync(dir, { recursive: true, force: true }));

for (const v of variants) {
  test(`${v.name}: ${v.expect.length === 0 ? "아무 규칙도 걸리지 않는다" : `${v.expect.join(", ")}만 걸린다`}`, () => {
    const report = reports.get(v.name);
    assert.ok(report !== undefined, `${v.name}을 채점하지 못했다`);
    const shown = report.findings.map((f) => `${f.cut ?? "-"} ${f.theme ?? "-"} ${f.rule} ${f.message}`).join("\n");
    assert.deepEqual([...new Set(report.findings.map((f) => f.rule))].sort(), [...v.expect].sort(), shown);
    if (v.at !== undefined) assert.deepEqual([...new Set(report.findings.map((f) => f.cut))], v.at, shown);
  });
}

test("CLI: 인자가 틀리면 2로 끝난다", () => {
  for (const args of [[], ["--out"], [join(dir, "missing.html")], ["--fast", join(dir, "good.html")]]) {
    assert.equal(spawnSync(process.execPath, [main, ...args]).status, 2, args.join(" "));
  }
});

test("CLI: 지적이 없으면 0으로 끝나며, --out에 컷마다 PNG와 report.json을 쓴다", () => {
  const out = join(dir, "out");
  const run = spawnSync(process.execPath, [main, join(dir, "good.html"), "--out", out], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, "");
  const saved = JSON.parse(readFileSync(join(out, "good", "report.json"), "utf8")) as Report;
  assert.deepEqual({ ...saved, shots: [] }, reports.get("good"));
  assert.deepEqual(saved.shots.map((s) => `${s.cut}-${s.theme}`), [1, 2, 3, 4, 5, 6].flatMap((cut) => [`${cut}-light`, `${cut}-dark`]));
  for (const shot of saved.shots) assert.deepEqual([...readFileSync(shot.path).subarray(1, 4)], [...Buffer.from("PNG")], shot.path);
});
