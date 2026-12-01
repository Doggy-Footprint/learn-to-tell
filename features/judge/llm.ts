import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shotFile } from "./judge.ts";
import { slots } from "./observe.ts";
import { array, boolean, nullable, number, object, optional, ParseError, record, string, unknown } from "./parse.ts";
import { asks, checks, cutIds, prompt, schema, sceneIds, type CheckId, type Intent, type LlmRuleId } from "./rubric.ts";

export const model = "claude-opus-5-5";
export const effort = "high";

export type Scene = { name: string; scene: string; cuts: number; dir: string };
export type Problem = { evidence: string; problem: string; where: string; fix: string; shot: number | null };
// One cell is one check on one cut, or on the whole scene when cut is null. No problems means the check passed.
export type Cell = { check: CheckId; cut: number | null; problems: Problem[] };
// shot is the cut whose screenshot shows the problem: the cut itself, or the cut the model pointed at for a scene check.
export type LlmFinding = { rule: LlmRuleId; cut: number | null; shot: number | null; message: string; evidence: string };
export type Judged = { scene: Scene; run: number; cost: number; seconds: number; output: unknown; cells: Cell[]; findings: LlmFinding[] };
export type Job = { scene: Scene; intent: Intent };
export type Outcome = { scene: Scene; runs: Judged[]; errors: string[] };
export type Agreement = { cells: number; same: number; flagged: number; repeated: number };

export type Spawned = { code: number | null; stdout: string; stderr: string };
export type Run = (args: string[], input: string) => Promise<Spawned>;

const childVars = new Set(["CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_REMOTE_SESSION_ID", "CLAUDE_CODE_CHILD_SESSION"]);
const limitMinutes = 20;

// The child runs in an empty folder so no project CLAUDE.md reaches the judge.
export const spawnClaude: Run = (args, input) => new Promise((resolve, reject) => {
  const chosen = process.env["CLAUDE"];
  const bin = chosen === undefined || chosen === "" ? "claude" : chosen;
  const cwd = mkdtempSync(join(tmpdir(), "ltt-llm-"));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !childVars.has(name)));
  const child = spawn(bin, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
  child.stdin.on("error", (error) => { stderr += `\nstdin: ${error.message}`; });
  const timer = setTimeout(() => {
    stderr += `\n${limitMinutes}분 안에 끝나지 않아 껐다`;
    child.kill("SIGKILL");
  }, limitMinutes * 60_000);
  const done = (): void => {
    clearTimeout(timer);
    rmSync(cwd, { recursive: true, force: true });
  };
  child.once("error", (error) => {
    done();
    reject(new Error(`${bin}를 실행하지 못했다: ${error.message}. CLAUDE 환경 변수에 Claude Code 실행 파일 경로를 넣는다`));
  });
  child.once("close", (code) => {
    done();
    resolve({ code, stdout, stderr });
  });
  child.stdin.end(input);
});

type Block = { type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: "image/png"; data: string } };

function content(scene: Scene, intent: Intent): Block[] {
  const cuts = Array.from({ length: scene.cuts }, (_, i) => i + 1);
  return [
    { type: "text", text: prompt(intent, scene.cuts) },
    ...cuts.flatMap((cut): Block[] => [
      { type: "text", text: `컷 ${cut}` },
      { type: "image", source: { type: "base64", media_type: "image/png", data: readFileSync(join(scene.dir, shotFile(cut, "light"))).toString("base64") } },
    ]),
  ];
}

const line = object({ type: string });
const result = object({ is_error: boolean, result: optional(string), structured_output: unknown, total_cost_usd: number });

function lines(stdout: string): unknown[] {
  return stdout.split("\n").filter((l) => l.trim() !== "").map((l) => {
    try {
      return JSON.parse(l) as unknown;
    } catch (error) {
      throw new Error(`claude 출력의 한 줄이 JSON이 아니다: ${l.slice(0, 200)}`, { cause: error });
    }
  });
}

async function ask(run: Run, blocks: Block[]): Promise<{ output: unknown; cost: number }> {
  const args = [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--model", model, "--effort", effort, "--tools", "", "--strict-mcp-config", "--no-session-persistence",
    "--json-schema", JSON.stringify(schema()),
  ];
  const { code, stdout, stderr } = await run(args, `${JSON.stringify({ type: "user", message: { role: "user", content: blocks } })}\n`);
  const last = lines(stdout).filter((l, i) => line(l, `claude 출력 ${i + 1}번째 줄`).type === "result").at(-1);
  const tail = stderr.trim().slice(-500);
  if (last === undefined) throw new Error(`claude가 result 줄 없이 끝났다(종료 코드 ${code ?? "없음"}). ${tail}`);
  const r = result(last, "claude result 줄");
  if (code !== 0 || r.is_error) throw new Error(`claude가 실패했다(종료 코드 ${code ?? "없음"}): ${r.result ?? ""} ${tail}`.trim());
  if (r.structured_output === undefined) throw new Error(`claude가 structured_output 없이 끝났다: ${r.result ?? ""}`);
  return { output: r.structured_output, cost: r.total_cost_usd };
}

const problemShape = object({ evidence: string, problem: string, where: string, fix: string });
const pointedShape = object({ cut: nullable(number) });
const isCut = (n: number, cuts: number): boolean => Number.isInteger(n) && n >= 1 && n <= cuts;

function items(value: unknown, at: string, max: number): unknown[] {
  const found = array(unknown)(value, at);
  if (found.length > max) throw new ParseError(`${at}: 항목이 ${max}개까지여야 하는데 ${found.length}개다`);
  return found;
}

// Parses the model's structured output at the boundary. Cut 1 has no change cells even if the model filled them.
export function cells(output: unknown, cuts: number): Cell[] {
  const root = object({ cuts: array(record(unknown)), scene: record(unknown) })(output, "답");
  const byCut = new Map<number, Record<string, unknown>>();
  root.cuts.forEach((entry, i) => {
    const cut = number(entry["cut"], `답.cuts[${i}].cut`);
    if (!isCut(cut, cuts) || byCut.has(cut)) throw new ParseError(`답.cuts[${i}].cut: 1부터 ${cuts} 사이의 겹치지 않는 컷 번호여야 하는데 ${cut}이 왔다`);
    byCut.set(cut, entry);
  });
  if (byCut.size !== cuts) throw new ParseError(`답.cuts: 컷 ${cuts}개가 모두 와야 하는데 ${byCut.size}개가 왔다`);
  const perCut = [...byCut].sort(([a], [b]) => a - b).flatMap(([cut, entry]) => cutIds.filter((id) => asks(id, cut)).map((id): Cell => {
    const at = `답.cuts[컷 ${cut}].${id}`;
    const problems = items(entry[id], at, checks[id].many ? Infinity : 1).map((p, j) => ({ ...problemShape(p, `${at}[${j}]`), shot: cut }));
    return { check: id, cut, problems };
  }));
  const perScene = sceneIds.map((id): Cell => {
    const at = `답.scene.${id}`;
    const problems = items(root.scene[id], at, 1).map((p, j) => {
      const shot = pointedShape(p, `${at}[${j}]`).cut;
      if (shot !== null && !isCut(shot, cuts)) throw new ParseError(`${at}[${j}].cut: 1부터 ${cuts} 사이 컷 번호나 null이어야 하는데 ${shot}이 왔다`);
      return { ...problemShape(p, `${at}[${j}]`), shot };
    });
    return { check: id, cut: null, problems };
  });
  return [...perScene, ...perCut];
}

const sentence = (text: string): string => {
  const t = text.trim();
  return t === "" || /[.!?]$/.test(t) ? t : `${t}.`;
};

export function findings(all: Cell[]): LlmFinding[] {
  return all.flatMap((c) => c.problems.map((p): LlmFinding => ({
    rule: `llm-${c.check}`,
    cut: c.cut,
    shot: p.shot,
    message: [p.problem, p.where.trim() === "" ? "" : `위치: ${p.where}`, p.fix].map(sentence).filter((s) => s !== "").join(" "),
    evidence: p.evidence.trim(),
  })));
}

// same counts cells where every run gave the same pass or fail. repeated counts cells every run flagged, out of flagged cells any run flagged.
export function agreement(runs: Cell[][]): Agreement {
  const votes = new Map<string, boolean[]>();
  runs.forEach((all, r) => {
    for (const c of all) {
      const key = `${c.check}@${c.cut ?? "scene"}`;
      const vote = votes.get(key) ?? runs.map(() => false);
      vote[r] = c.problems.length > 0;
      votes.set(key, vote);
    }
  });
  const all = [...votes.values()];
  return {
    cells: all.length,
    same: all.filter((v) => v.every((x) => x === v[0])).length,
    flagged: all.filter((v) => v.some((x) => x)).length,
    repeated: all.filter((v) => v.every((x) => x)).length,
  };
}

export async function judgeScene(run: Run, scene: Scene, intent: Intent, n: number): Promise<Judged> {
  const started = performance.now();
  const { output, cost } = await ask(run, content(scene, intent));
  const all = cells(output, scene.cuts);
  return { scene, run: n, cost, seconds: Math.round((performance.now() - started) / 1000), output, cells: all, findings: findings(all) };
}

export const runFile = (n: number): string => `llm-${n}.json`;

// Each run replaces its own file, so a failed run never leaves an older run's findings behind.
export async function judgeScenes(run: Run, jobs: Job[], runs: number, parallel = 4): Promise<Outcome[]> {
  const slot = slots(parallel);
  const numbers = Array.from({ length: runs }, (_, i) => i + 1);
  return Promise.all(jobs.map(async ({ scene, intent }): Promise<Outcome> => {
    const settled = await Promise.allSettled(numbers.map((n) => slot(async () => {
      const file = join(scene.dir, runFile(n));
      rmSync(file, { force: true });
      const judged = await judgeScene(run, scene, intent, n);
      const saved = { scene: scene.scene, run: n, model, effort, cost: judged.cost, seconds: judged.seconds, findings: judged.findings, output: judged.output };
      writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
      return judged;
    })));
    return {
      scene,
      runs: settled.flatMap((s) => s.status === "fulfilled" ? [s.value] : []),
      errors: settled.flatMap((s, i) => s.status === "rejected" ? [`${runFile(i + 1)}: ${s.reason instanceof Error ? s.reason.message : String(s.reason)}`] : []),
    };
  }));
}

const reportShape = object({ scene: string, cuts: number, shots: array(unknown) });

export function readScenes(out: string): Scene[] {
  return readdirSync(out, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(out, d.name, "report.json")))
    .map((d) => d.name)
    .sort()
    .flatMap((name) => {
      const dir = join(out, name);
      const report = reportShape(JSON.parse(readFileSync(join(dir, "report.json"), "utf8")), join(dir, "report.json"));
      return report.shots.length === 0 ? [] : [{ name, scene: report.scene, cuts: report.cuts, dir }];
    });
}

const intentShape = object({ concept: string, knows: string, decision: string });

export function readIntents(path: string): Map<string, Intent> {
  return new Map(Object.entries(record(intentShape)(JSON.parse(readFileSync(path, "utf8")), path)));
}
