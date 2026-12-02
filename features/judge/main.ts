import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { judge, outDir, type Options } from "./judge.ts";
import { agreement, judgeScenes, readIntents, readScenes, spawnClaude, type Job } from "./llm.ts";
import { review } from "./review.ts";
import { checks } from "./rubric.ts";
import { rules } from "./rules.ts";

const usage = [
  "usage: node features/judge/main.ts <scene.html>... [--out <dir>]",
  "       node features/judge/main.ts --llm <out-dir> --intents <intents.json> [--runs <n>]",
  "       node features/judge/main.ts --review <out-dir>",
  "       node features/judge/main.ts --rules",
].join("\n");

const cell = (text: string): string => text.replaceAll("|", "\\|");

function rulesTable(): string {
  const code = Object.entries(rules).map(([id, rule]) => `| ${id} | ${cell(rule.blocks)} |`);
  const llm = Object.entries(checks).map(([id, check]) => {
    const scope = check.scope === "scene" ? "장면" : check.change ? "컷 (컷 1 제외)" : "컷";
    return `| llm-${id} | ${scope} | ${cell(check.problem)} |`;
  });
  return [
    "| id | 잡는 것 |", "| --- | --- |", ...code,
    "",
    "| id | 범위 | 문제로 치는 것 |", "| --- | --- | --- |", ...llm,
  ].join("\n");
}

function parseArgs(args: string[]): { scenes: string[]; options: Options } | string {
  const scenes: string[] = [];
  const options: Options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--out") {
      const dir = args[++i];
      if (dir === undefined || dir.startsWith("--")) return "--out 뒤에 폴더를 적는다";
      options.out = dir;
    } else if (arg.startsWith("--")) {
      return `모르는 옵션: ${arg}`;
    } else if (!existsSync(arg)) {
      return `장면 파일이 없다: ${arg}`;
    } else {
      scenes.push(arg);
    }
  }
  if (scenes.length === 0) return "장면 파일을 하나 이상 적는다";
  const out = options.out;
  if (out !== undefined && new Set(scenes.map((s) => outDir(out, s))).size < scenes.length) return "--out 아래 폴더 이름이 겹친다. 파일 이름이 다른 장면만 함께 넘긴다";
  return { scenes, options };
}

// Each flag takes one value. Returns the values by flag, or what is wrong.
function flags(args: string[], known: string[]): Map<string, string> | string {
  const found = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const arg = args[i] ?? "", value = args[i + 1];
    if (!known.includes(arg)) return `모르는 인자: ${arg}`;
    if (value === undefined || value.startsWith("--")) return `${arg} 뒤에 값을 적는다`;
    found.set(arg, value);
  }
  return found;
}

const failed = (error: unknown): string => error instanceof Error ? error.message : String(error);

function plan(out: string, intentsPath: string): Job[] | string {
  const scenes = readScenes(out), intents = readIntents(intentsPath);
  if (scenes.length === 0) return `${out} 아래에 컷 화면이 든 report.json 폴더가 없다. 먼저 --out으로 채점한다`;
  const missing = scenes.filter((s) => !intents.has(s.name)).map((s) => s.name);
  if (missing.length > 0) return `의도 파일에 이 장면들의 의도가 없다: ${missing.join(", ")}`;
  return scenes.flatMap((scene) => {
    const intent = intents.get(scene.name);
    return intent === undefined ? [] : [{ scene, intent }];
  });
}

async function llmMode(args: string[]): Promise<number> {
  const parsed = flags(args, ["--llm", "--intents", "--runs"]);
  if (typeof parsed === "string") return usageError(parsed);
  const out = parsed.get("--llm"), intentsPath = parsed.get("--intents"), runs = Number(parsed.get("--runs") ?? "2");
  if (out === undefined || !existsSync(out)) return usageError(`--llm 뒤에 있는 폴더를 적는다: ${out ?? "없음"}`);
  if (intentsPath === undefined || !existsSync(intentsPath)) return usageError(`--intents 뒤에 있는 의도 파일을 적는다: ${intentsPath ?? "없음"}`);
  if (!Number.isInteger(runs) || runs < 1) return usageError("--runs 뒤에 1 이상의 정수를 적는다");
  let jobs: Job[] | string;
  try {
    jobs = plan(out, intentsPath);
  } catch (error) {
    jobs = failed(error);
  }
  if (typeof jobs === "string") return usageError(jobs);
  const outcomes = await judgeScenes(spawnClaude, jobs, runs);
  for (const { scene, runs: judged } of outcomes) {
    for (const j of judged) for (const f of j.findings) console.log(`${scene.scene} ${f.cut ?? "-"} r${j.run} ${f.rule} ${f.message}`);
  }
  for (const { scene, runs: judged, errors } of outcomes) {
    for (const e of errors) console.error(`${scene.scene} ${e}`);
    if (judged.length < 2) continue;
    const a = agreement(judged.map((j) => j.cells));
    console.log(`${scene.scene} 일치 ${a.same}/${a.cells} (${Math.round((100 * a.same) / a.cells)}%), 지적한 칸 ${a.flagged}개 중 모든 회차가 지적 ${a.repeated}개`);
  }
  const all = outcomes.flatMap((o) => o.runs);
  console.log(`호출 ${all.length}번, 비용 $${all.reduce((sum, j) => sum + j.cost, 0).toFixed(2)}`);
  if (outcomes.some((o) => o.errors.length > 0)) return 3;
  return all.some((j) => j.findings.length > 0) ? 1 : 0;
}

function reviewMode(args: string[]): number {
  const parsed = flags(args, ["--review"]);
  if (typeof parsed === "string") return usageError(parsed);
  const out = parsed.get("--review");
  if (out === undefined || !existsSync(out)) return usageError(`--review 뒤에 있는 폴더를 적는다: ${out ?? "없음"}`);
  try {
    const page = review(out);
    const path = join(out, "review.html");
    writeFileSync(path, page.html);
    console.log(`${path} 장면 ${page.scenes}개, 지적 ${page.findings}개`);
    return 0;
  } catch (error) {
    console.error(failed(error));
    return 3;
  }
}

function usageError(message: string): number {
  console.error(`${message}\n${usage}`);
  return 2;
}

async function sceneMode(args: string[]): Promise<number> {
  const parsed = parseArgs(args);
  if (typeof parsed === "string") return usageError(parsed);
  try {
    const reports = await judge(parsed.scenes, parsed.options);
    for (const r of reports) {
      for (const f of r.findings) console.log(`${r.scene} ${f.cut ?? "-"} ${f.theme ?? "-"} ${f.rule} ${f.message}`);
    }
    return reports.some((r) => r.findings.length > 0) ? 1 : 0;
  } catch (error) {
    console.error(failed(error));
    return 3;
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--rules") console.log(rulesTable());
else if (args.includes("--llm")) process.exitCode = await llmMode(args);
else if (args.includes("--review")) process.exitCode = reviewMode(args);
else process.exitCode = await sceneMode(args);
