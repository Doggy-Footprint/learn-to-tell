import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pictureFile, shotFile, type Kind, type Screen } from "./judge.ts";
import { blindSchema, ledger, linksSchema, parseBlind, parseLinks, verdict, type Described, type Learner, type Verdict } from "./links.ts";
import { slots } from "./observe.ts";
import { array, boolean, number, object, optional, record, string, unknown } from "./parse.ts";

export const model = "claude-opus-5-5";
export const effort = "high";

export type Scene = { name: string; scene: string; title: string; screens: Screen[]; dir: string };
export type Judged = { scene: Scene; run: number; cost: number; seconds: number; blind: Described[]; output: unknown; verdict: Verdict };
export type Job = { scene: Scene; learner: Learner };
export type Outcome = { scene: Scene; learner: Learner; runs: Judged[]; errors: string[] };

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

export const skillFile = new URL("./skill/SKILL.md", import.meta.url);

// The judge gets the skill body. The frontmatter only says when to load the skill, which the runner already decided.
export function instructions(): string {
  return readFileSync(skillFile, "utf8").replace(/^---\n[\s\S]*?\n---\n/, "").trim();
}

type Block = { type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: "image/png"; data: string } };
const say = (text: string): Block => ({ type: "text", text });
const image = (path: string): Block => ({ type: "image", source: { type: "base64", media_type: "image/png", data: readFileSync(path).toString("base64") } });
const kindName: Record<Kind, string> = { plain: "보통", guess: "맞혀 보기", touch: "만져 보기" };

// The first call sees pictures only, so its descriptions cannot borrow from the sentences.
function blindBlocks(scene: Scene): Block[] {
  return [
    say(`${instructions()}\n\n이번 호출은 1단계다. 그림 ${scene.screens.length}개가 순서대로 온다.`),
    ...scene.screens.flatMap((s) => [say(`그림 ${s.cut}`), image(join(scene.dir, pictureFile(s.cut)))]),
  ];
}

function linkBlocks(scene: Scene, learner: Learner, blind: Described[]): Block[] {
  const situation = [
    "배우는 사람",
    `- 장면이 다루는 개념(배우는 사람은 이 이름을 모른다): ${learner.concept}`,
    `- 이미 아는 것: ${learner.knows}`,
    `- 막힌 결정: ${learner.decision}`,
    `- 결정의 선택지: ${learner.options.map((o) => `"${o}"`).join(", ")}`,
  ];
  const terms = ["화면 글자 장부", ...ledger(scene.title, scene.screens).map((row) => `- ${row.where}: ${row.terms.length === 0 ? "없음" : row.terms.join(", ")}`)];
  const described = ["1단계 묘사", ...blind.map((d) => `- 그림 ${d.cut}. 보이는 것: ${d.picture} 바뀐 곳: ${d.changed}`)];
  return [
    say(`${instructions()}\n\n이번 호출은 2단계다. 컷 ${scene.screens.length}개가 순서대로 온다.`),
    say([...situation, "", ...terms, "", ...described].join("\n")),
    ...scene.screens.flatMap((s) => [say(`컷 ${s.cut} (${kindName[s.kind]})`), image(join(scene.dir, shotFile(s.cut, "light")))]),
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

async function ask(run: Run, blocks: Block[], schema: object): Promise<{ output: unknown; cost: number }> {
  const args = [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--model", model, "--effort", effort, "--tools", "", "--strict-mcp-config", "--no-session-persistence",
    "--json-schema", JSON.stringify(schema),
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

export async function judgeScene(run: Run, scene: Scene, learner: Learner, n: number): Promise<Judged> {
  const started = performance.now();
  const cuts = scene.screens.length;
  const first = await ask(run, blindBlocks(scene), blindSchema);
  const blind = parseBlind(first.output, cuts);
  const second = await ask(run, linkBlocks(scene, learner, blind), linksSchema(learner));
  const breaks = parseLinks(second.output, cuts, learner);
  const seconds = Math.round((performance.now() - started) / 1000);
  return { scene, run: n, cost: first.cost + second.cost, seconds, blind, output: second.output, verdict: verdict(breaks) };
}

export const runFile = (n: number): string => `llm-${n}.json`;

// Each run replaces its own file, so a failed run never leaves an older run's verdict behind.
export async function judgeScenes(run: Run, jobs: Job[], runs: number, parallel = 4): Promise<Outcome[]> {
  const slot = slots(parallel);
  const numbers = Array.from({ length: runs }, (_, i) => i + 1);
  return Promise.all(jobs.map(async ({ scene, learner }): Promise<Outcome> => {
    const settled = await Promise.allSettled(numbers.map((n) => slot(async () => {
      const file = join(scene.dir, runFile(n));
      rmSync(file, { force: true });
      const judged = await judgeScene(run, scene, learner, n);
      const saved = { scene: scene.scene, run: n, model, effort, learner, cost: judged.cost, seconds: judged.seconds, verdict: judged.verdict, blind: judged.blind, output: judged.output };
      writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
      return judged;
    })));
    return {
      scene,
      learner,
      runs: settled.flatMap((s) => s.status === "fulfilled" ? [s.value] : []),
      errors: settled.flatMap((s, i) => s.status === "rejected" ? [`${runFile(i + 1)}: ${s.reason instanceof Error ? s.reason.message : String(s.reason)}`] : []),
    };
  }));
}

const kinds: Kind[] = ["plain", "guess", "touch"];
const screenShape = object({ cut: number, kind: string, say: string, stage: string });
const reportShape = object({ scene: string, title: string, screens: array(unknown) });

export function readScenes(out: string): Scene[] {
  return readdirSync(out, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(out, d.name, "report.json")))
    .map((d) => d.name)
    .sort()
    .flatMap((name) => {
      const dir = join(out, name), path = join(dir, "report.json");
      const report = reportShape(JSON.parse(readFileSync(path, "utf8")), path);
      const screens = report.screens.map((s, i): Screen => {
        const screen = screenShape(s, `${path} screens[${i}]`);
        const kind = kinds.find((k) => k === screen.kind);
        if (kind === undefined) throw new Error(`${path} screens[${i}].kind: ${kinds.join(", ")} 중 하나여야 하는데 ${screen.kind}가 왔다`);
        return { ...screen, kind };
      });
      return screens.length === 0 ? [] : [{ name, scene: report.scene, title: report.title, screens, dir }];
    });
}

const learnerShape = object({ concept: string, knows: string, decision: string, options: array(string) });

export function parseLearner(value: unknown, at: string): Learner {
  const learner = learnerShape(value, at);
  if (learner.options.length < 2 || new Set(learner.options).size !== learner.options.length) {
    throw new Error(`${at}.options: 서로 다른 선택지가 둘 이상이어야 하는데 ${JSON.stringify(learner.options)}가 왔다`);
  }
  return learner;
}

export function readLearners(path: string): Map<string, Learner> {
  const all = record(unknown)(JSON.parse(readFileSync(path, "utf8")), path);
  return new Map(Object.entries(all).map(([name, value]) => [name, parseLearner(value, `${path}.${name}`)]));
}
