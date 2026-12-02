import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyEdits, grade, readEvals, type Evals } from "./evals.ts";
import { judge, outDir, type Options } from "./judge.ts";
import { agreement, links, type Break } from "./links.ts";
import { judgeScenes, readLearners, readScenes, spawnClaude, type Job, type Outcome } from "./llm.ts";
import { rules } from "./rules.ts";

const usage = [
  "usage: node features/judge/main.ts <scene.html>... [--out <dir>]",
  "       node features/judge/main.ts --llm <out-dir> --learners <learners.json> [--runs <n>]",
  "       node features/judge/main.ts --evals <evals.json> --out <dir> [--runs <n>]",
  "       node features/judge/main.ts --rules",
].join("\n");

const cell = (text: string): string => text.replaceAll("|", "\\|");
const scopeName = { cut: "컷", option: "선택지", scene: "장면" } as const;

function rulesTable(): string {
  const code = Object.entries(rules).map(([id, rule]) => `| ${id} | ${cell(rule.blocks)} |`);
  const llm = Object.entries(links).map(([id, link]) => `| ${id} | ${scopeName[link.scope]} | ${cell(link.label)} |`);
  return [
    "| id | 잡는 것 |", "| --- | --- |", ...code,
    "",
    "LLM 연결 선 고리. 표시로만 쓰고 장면을 떨어뜨리지 않는다. 판정 기준은 features/judge/skill/SKILL.md에 있다.",
    "",
    "| id | 범위 | 예일 때 |", "| --- | --- | --- |", ...llm,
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
const where = (b: Break): string => b.cut === null ? "-" : String(b.cut);

function runsOf(parsed: Map<string, string>): number | string {
  const runs = Number(parsed.get("--runs") ?? "1");
  return Number.isInteger(runs) && runs >= 1 ? runs : "--runs 뒤에 1 이상의 정수를 적는다";
}

function print(outcomes: Outcome[]): void {
  for (const { scene, runs } of outcomes) {
    for (const { run, verdict: { first, arrival, breaks } } of runs) {
      const head = first === null ? "없음" : `컷 ${first.cut ?? "-"} ${first.link} ${first.thing}`;
      console.log(`${scene.scene} r${run} 첫 끊김 ${head}, 도착 ${arrival.length === 0 ? "닿음" : `끊김 ${arrival.length}개`}, 끊김 ${breaks.length}개`);
      for (const b of breaks) console.log(`${scene.scene} ${where(b)} r${run} ${b.link} ${b.thing}: ${b.evidence}`);
    }
  }
  for (const { scene, learner, runs, errors } of outcomes) {
    for (const e of errors) console.error(`${scene.scene} ${e}`);
    if (runs.length < 2) continue;
    const a = agreement(runs.map((j) => j.verdict.breaks), scene.screens.length, learner);
    const firsts = runs.map((j) => j.verdict.first === null ? "없음" : String(j.verdict.first.cut));
    console.log(`${scene.scene} 일치 ${a.same}/${a.cells} (${Math.round((100 * a.same) / a.cells)}%), 끊은 칸 ${a.flagged}개 중 모든 회차가 끊음 ${a.repeated}개, 첫 끊김 컷 ${firsts.join(", ")}`);
  }
  const all = outcomes.flatMap((o) => o.runs);
  console.log(`실행 ${all.length}번(호출 ${all.length * 2}번), 비용 $${all.reduce((sum, j) => sum + j.cost, 0).toFixed(2)}`);
}

function plan(out: string, learnersPath: string): Job[] | string {
  const scenes = readScenes(out), learners = readLearners(learnersPath);
  if (scenes.length === 0) return `${out} 아래에 컷 화면이 든 report.json 폴더가 없다. 먼저 --out으로 채점한다`;
  const missing = scenes.filter((s) => !learners.has(s.name)).map((s) => s.name);
  if (missing.length > 0) return `학습자 파일에 이 장면들의 학습자 상황이 없다: ${missing.join(", ")}`;
  return scenes.flatMap((scene) => {
    const learner = learners.get(scene.name);
    return learner === undefined ? [] : [{ scene, learner }];
  });
}

async function llmMode(args: string[]): Promise<number> {
  const parsed = flags(args, ["--llm", "--learners", "--runs"]);
  if (typeof parsed === "string") return usageError(parsed);
  const out = parsed.get("--llm"), learnersPath = parsed.get("--learners"), runs = runsOf(parsed);
  if (out === undefined || !existsSync(out)) return usageError(`--llm 뒤에 있는 폴더를 적는다: ${out ?? "없음"}`);
  if (learnersPath === undefined || !existsSync(learnersPath)) return usageError(`--learners 뒤에 있는 학습자 파일을 적는다: ${learnersPath ?? "없음"}`);
  if (typeof runs === "string") return usageError(runs);
  let jobs: Job[] | string;
  try {
    jobs = plan(out, learnersPath);
  } catch (error) {
    jobs = failed(error);
  }
  if (typeof jobs === "string") return usageError(jobs);
  const outcomes = await judgeScenes(spawnClaude, jobs, runs);
  print(outcomes);
  return outcomes.some((o) => o.errors.length > 0) ? 3 : 0;
}

// Builds each case's scene from the fixture, takes its screens with the code judge, then asks the model and grades the verdicts.
async function evalsMode(args: string[]): Promise<number> {
  const parsed = flags(args, ["--evals", "--out", "--runs"]);
  if (typeof parsed === "string") return usageError(parsed);
  const path = parsed.get("--evals"), out = parsed.get("--out"), runs = runsOf(parsed);
  if (path === undefined || !existsSync(path)) return usageError(`--evals 뒤에 있는 evals.json을 적는다: ${path ?? "없음"}`);
  if (out === undefined) return usageError("--out 뒤에 폴더를 적는다");
  if (typeof runs === "string") return usageError(runs);
  let evals: Evals;
  try {
    evals = readEvals(path);
  } catch (error) {
    return usageError(failed(error));
  }
  mkdirSync(out, { recursive: true });
  const paths = evals.cases.map((c) => {
    const file = join(out, `${c.name}.html`);
    writeFileSync(file, applyEdits(evals.html, c.edits, c.name));
    return file;
  });
  const reports = await judge(paths, { out });
  for (const r of reports) for (const f of r.findings) console.log(`${r.scene} ${f.cut ?? "-"} ${f.theme ?? "-"} code ${f.rule} ${f.message}`);
  const scenes = new Map(readScenes(out).map((s) => [s.name, s]));
  const broken = evals.cases.filter((c) => !scenes.has(c.name)).map((c) => c.name);
  if (broken.length > 0) {
    console.error(`컷 화면을 얻지 못한 eval: ${broken.join(", ")}`);
    return 3;
  }
  const jobs = evals.cases.flatMap((c) => {
    const scene = scenes.get(c.name);
    return scene === undefined ? [] : [{ scene, learner: evals.learner }];
  });
  const outcomes = await judgeScenes(spawnClaude, jobs, runs);
  print(outcomes);
  const graded = evals.cases.flatMap((c, i) => (outcomes[i]?.runs ?? []).map((j) => ({ name: c.name, run: j.run, expected: c.detect.length, ...grade(c, j.verdict) })));
  for (const g of graded) {
    const hits = g.detected.filter((d) => d).length;
    const clean = g.dirty.length === 0 ? "지킴" : `깨짐 ${g.dirty.map((b) => `${b.link}@${where(b)}`).join(", ")}`;
    console.log(`eval ${g.name} r${g.run} 탐지 ${hits}/${g.expected}, clean ${clean}`);
  }
  const hits = graded.reduce((n, g) => n + g.detected.filter((d) => d).length, 0), expected = graded.reduce((n, g) => n + g.expected, 0);
  const clean = graded.filter((g) => g.dirty.length === 0).length;
  console.log(`탐지 ${hits}/${expected}, clean ${clean}/${graded.length}`);
  writeFileSync(join(out, "grading.json"), `${JSON.stringify(graded, null, 2)}\n`);
  if (outcomes.some((o) => o.errors.length > 0)) return 3;
  return hits === expected && clean === graded.length ? 0 : 1;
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
else if (args.includes("--evals")) process.exitCode = await evalsMode(args);
else process.exitCode = await sceneMode(args);
