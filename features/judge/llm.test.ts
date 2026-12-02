import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { agreement, parseLinks } from "./links.ts";
import { instructions, judgeScene, type Run, type Scene, type Spawned } from "./llm.ts";
import { ParseError } from "./parse.ts";

const main = fileURLToPath(new URL("./main.ts", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "ltt-llm-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

const learner = { concept: "나눠 불러오기", knows: "글 목록을 본 적이 있다", decision: "글을 한 번에 다 받을지 나눠 받을지", options: ["한 번에 다 받는다", "나눠 받는다"] };
const title = "글 목록, 3개씩";
const screens = [
  { cut: 1, kind: "plain" as const, say: "서버의 글 목록에 9, 8, 7번 글이 있다.", stage: "9 8 7" },
  { cut: 2, kind: "guess" as const, say: "새 글이 오면 어디에 붙을까?", stage: "10 위 아래" },
  { cut: 3, kind: "touch" as const, say: "API로 3개씩 받는다.", stage: "10 9 8 더 받기" },
];

// Shot paths in report.json point elsewhere on purpose: the judge reads images from the scene folder.
function sceneDir(out: string, name: string): Scene {
  const dir = join(out, name);
  mkdirSync(dir, { recursive: true });
  const shots = screens.flatMap(({ cut }) => ["light", "dark"].map((theme) => {
    writeFileSync(join(dir, `cut-${cut}-${theme}.png`), `png ${name} ${cut} ${theme}`);
    return { cut, theme, path: join("/moved", name, `cut-${cut}-${theme}.png`) };
  }));
  for (const { cut } of screens) writeFileSync(join(dir, `cut-${cut}-picture.png`), `png ${name} ${cut} picture`);
  writeFileSync(join(dir, "report.json"), JSON.stringify({ scene: `scenes/${name}.html`, cuts: screens.length, title, screens, findings: [], shots }));
  return { name, scene: `scenes/${name}.html`, title, screens, dir };
}

const blind = {
  cuts: [
    { cut: 1, picture: "글 3개", changed: "글 3개" },
    { cut: 2, picture: "글 3개와 버튼 2개", changed: "버튼 2개" },
    { cut: 3, picture: "글 3개", changed: "없음" },
  ],
};
const step = (one: boolean, shows: boolean, ...things: string[]) => ({ new_things: things, one_new: one, evidence: `묘사 ${things.join("")}`, picture_shows: shows });
const answer = {
  cuts: [
    { cut: 1, appear: [{ thing: "9, 8, 7", evidence: "번호가 무엇을 세는지 없다", linked: false }, { thing: "글", evidence: "일상", linked: true }], step: step(false, true, "글 목록", "번호", "순서") },
    { cut: 2, appear: [], step: step(true, true, "맞혀 보기") },
    { cut: 3, appear: [], step: step(true, false, "새 글") },
  ],
  arrival: {
    options: [
      { option: "한 번에 다 받는다", evidence: "컷 3에 있으나 잃는 것이 없다", cut: 3, shown: true, loss_drawn: false },
      { option: "나눠 받는다", evidence: "나란히 놓인 컷이 없다", cut: null, shown: false, loss_drawn: false },
    ],
    extra: [],
    story: { evidence: "정의다", cut: null, is_event: false },
  },
  facts: [
    { claim: "나눠 받으면 새 글이 밀린다", cut: 3, evidence: "맞다", holds: true },
    { claim: "다 받으면 늘 빠르다", cut: 2, evidence: "글이 많으면 느리다", holds: false },
  ],
};

const stdout = (result: Record<string, unknown>): string => `${[
  { type: "system", subtype: "init", cwd: "/tmp/judge", session_id: "s" },
  { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", name: "StructuredOutput", input: {} }] } },
  { type: "result", subtype: "success", is_error: false, num_turns: 2, total_cost_usd: 0.25, result: "", ...result },
].map((l) => JSON.stringify(l)).join("\n")}\n`;
const ok = (output: unknown): Spawned => ({ code: 0, stdout: stdout({ structured_output: output }), stderr: "" });
const badModel: Spawned = {
  code: 1,
  stdout: stdout({ is_error: true, total_cost_usd: 0, result: "There's an issue with the selected model (claude-nope-1)." }),
  stderr: "[claude-code:unrecognized_model]",
};
const picturesOnly = "이번 호출은 1단계다";

// The fake answers the picture-only call and the link call apart, as the real runner sends them in that order.
function fake(first: Spawned, second: Spawned): { run: Run; calls: { args: string[]; input: string }[] } {
  const calls: { args: string[]; input: string }[] = [];
  const run: Run = (args, input) => {
    calls.push({ args, input });
    return Promise.resolve(input.includes(picturesOnly) ? first : second);
  };
  return { calls, run };
}

type Sent = { message: { content: { type: string; text?: string; source?: { data: string } }[] } };
const shown = (input: string): string[] => (JSON.parse(input) as Sent).message.content
  .map((b) => b.type === "text" ? b.text ?? "" : Buffer.from(b.source?.data ?? "", "base64").toString());

test("false 판정마다 컷과 대상을 단 끊김이 되고, 첫 끊김은 가장 이른 컷, 도착 끊김은 따로 모인다", async () => {
  const scene = sceneDir(join(root, "map"), "feed");
  const judged = await judgeScene(fake(ok(blind), ok(answer)).run, scene, learner, 1);
  assert.equal(judged.cost, 0.5);
  assert.deepEqual(judged.blind, blind.cuts);
  const { breaks, first, arrival } = judged.verdict;
  assert.deepEqual(breaks.map((b) => [b.link, b.cut, b.thing]), [
    ["appear", 1, "9, 8, 7"],
    ["step-one", 1, "글 목록, 번호, 순서"],
    ["step-picture", 3, "문장이 가리킨 변화"],
    ["fact", 2, "다 받으면 늘 빠르다"],
    ["arrival-loss", 3, "한 번에 다 받는다"],
    ["arrival-option", null, "나눠 받는다"],
    ["arrival-story", null, "단서 이야기"],
  ]);
  assert.deepEqual([first?.link, first?.cut], ["appear", 1]);
  assert.deepEqual(arrival.map((b) => b.link), ["arrival-loss", "arrival-option", "arrival-story"]);
  assert.equal(breaks[0]?.evidence, "번호가 무엇을 세는지 없다");
});

test("1단계에는 지시문과 그림만, 2단계에는 학습자 상황, 화면 글자 장부, 1단계 묘사, 컷 종류와 컷 화면을 보낸다", async () => {
  const scene = sceneDir(join(root, "send"), "feed");
  const { run, calls } = fake(ok(blind), ok(answer));
  await judgeScene(run, scene, learner, 1);
  assert.equal(calls.length, 2);
  const [one, two] = calls;
  assert.ok(one !== undefined && two !== undefined);
  for (const call of calls) {
    const flag = (name: string): string | undefined => call.args[call.args.indexOf(name) + 1];
    assert.equal(flag("--tools"), "");
    assert.equal(flag("--model"), "claude-opus-5-5");
    assert.ok(call.args.includes("--no-session-persistence") && call.args.includes("--strict-mcp-config"));
  }
  const skill = instructions();
  assert.doesNotMatch(skill, /^---/);
  const [oneIntro, ...pictures] = shown(one.input);
  assert.ok(oneIntro?.startsWith(skill));
  assert.deepEqual(pictures, ["그림 1", "png feed 1 picture", "그림 2", "png feed 2 picture", "그림 3", "png feed 3 picture"]);
  for (const s of screens) assert.ok(!one.input.includes(s.say), s.say);
  for (const said of [learner.knows, learner.decision]) assert.ok(!one.input.includes(said), said);

  const [twoIntro, situation, ...cuts] = shown(two.input);
  assert.ok(twoIntro?.startsWith(skill));
  for (const said of [learner.concept, learner.knows, learner.decision, `"한 번에 다 받는다", "나눠 받는다"`]) assert.ok(situation?.includes(said), said);
  for (const row of ["- 제목: 3", "- 컷 1: 9, 8, 7", "- 컷 2: 10", "- 컷 3: API", "- 그림 3. 보이는 것: 글 3개 바뀐 곳: 없음"]) assert.ok(situation?.includes(row), row);
  assert.deepEqual(cuts, ["컷 1 (보통)", "png feed 1 light", "컷 2 (맞혀 보기)", "png feed 2 light", "컷 3 (만져 보기)", "png feed 3 light"]);
  const schema = two.args[two.args.indexOf("--json-schema") + 1] ?? "";
  assert.ok(schema.includes("한 번에 다 받는다"), "2단계 스키마의 선택지는 학습자의 선택지로 묶인다");
});

test("claude가 실패하거나 답이 모자라거나 선택지가 다르면 끊김 0개가 아니라 오류가 난다", async () => {
  const scene = sceneDir(join(root, "fail"), "feed");
  const killed: Spawned = { code: null, stdout: stdout({}).split("\n")[0] ?? "", stderr: "20분 안에 끝나지 않아 껐다" };
  const noOutput: Spawned = { code: 0, stdout: stdout({ result: "답을 못 했다" }), stderr: "" };
  for (const spawned of [badModel, { ...badModel, code: 0 }, killed, noOutput]) {
    await assert.rejects(judgeScene(fake(spawned, ok(answer)).run, scene, learner, 1), Error, "1단계 실패");
    await assert.rejects(judgeScene(fake(ok(blind), spawned).run, scene, learner, 1), Error, "2단계 실패");
  }
  await assert.rejects(judgeScene(fake(ok({ cuts: blind.cuts.slice(0, 2) }), ok(answer)).run, scene, learner, 1), ParseError);
  await assert.rejects(judgeScene(fake(ok(blind), ok({ ...answer, cuts: answer.cuts.slice(1) })).run, scene, learner, 1), ParseError);
  const swapped = { ...answer, arrival: { ...answer.arrival, options: [...answer.arrival.options].reverse() } };
  await assert.rejects(judgeScene(fake(ok(blind), ok(swapped)).run, scene, learner, 1), /선택지/);
  const farFact = { ...answer, facts: [{ claim: "c", cut: 9, evidence: "e", holds: false }] };
  await assert.rejects(judgeScene(fake(ok(blind), ok(farFact)).run, scene, learner, 1), /facts\[0\]\.cut/);
});

test("일치는 칸(고리와 컷, 고리와 선택지, 장면 고리)마다 회차의 판정이 같은 비율이다", () => {
  const breaks = parseLinks(answer, 3, learner);
  const again = parseLinks({ ...answer, cuts: [answer.cuts[0], answer.cuts[1], { ...answer.cuts[2], step: step(true, true, "새 글") }] }, 3, learner);
  // 4 cut links on 3 cuts, 2 option links on 2 options, 2 scene links. The runs differ only on step-picture at cut 3.
  assert.deepEqual(agreement([breaks, again], 3, learner), { cells: 18, same: 17, flagged: 7, repeated: 6 });
  assert.deepEqual(agreement([breaks, breaks], 3, learner), { cells: 18, same: 18, flagged: 7, repeated: 7 });
});

const fakeClaude = `#!/usr/bin/env node
const fs = require("node:fs");
let input = "";
process.stdin.setEncoding("utf8").on("data", (c) => { input += c; }).on("end", () => {
  fs.writeFileSync(process.env.FAKE_SEEN, JSON.stringify({ files: fs.readdirSync(process.cwd()), session: process.env.CLAUDE_CODE_SESSION_ID ?? null }));
  const blind = input.includes(${JSON.stringify(picturesOnly)});
  process.stdout.write(fs.readFileSync(blind ? process.env.FAKE_BLIND : process.env.FAKE_OUT, "utf8"));
  process.exitCode = blind ? 0 : Number(process.env.FAKE_CODE);
});
`;

test("CLI: --llm은 회차마다 llm-N.json을 쓰고 첫 끊김, 끊김, 일치를 찍으며, 실패하면 3으로 끝나고 그 회차 파일을 지운다", () => {
  const out = join(root, "cli");
  const scene = sceneDir(out, "feed");
  const learners = join(root, "learners.json");
  writeFileSync(learners, JSON.stringify({ feed: learner }));
  const bin = join(root, "claude");
  writeFileSync(bin, fakeClaude);
  chmodSync(bin, 0o755);
  const cannedBlind = join(root, "blind.jsonl"), canned = join(root, "canned.jsonl"), seen = join(root, "seen.json");
  writeFileSync(cannedBlind, ok(blind).stdout);
  const cli = (code: number, spawned: Spawned, args = ["--llm", out, "--learners", learners, "--runs", "2"]) => {
    writeFileSync(canned, spawned.stdout);
    return spawnSync(process.execPath, [main, ...args], {
      encoding: "utf8",
      env: { ...process.env, CLAUDE: bin, FAKE_BLIND: cannedBlind, FAKE_OUT: canned, FAKE_SEEN: seen, FAKE_CODE: String(code), CLAUDE_CODE_SESSION_ID: "parent" },
    });
  };

  const good = cli(0, ok(answer));
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /^scenes\/feed\.html r2 첫 끊김 컷 1 appear 9, 8, 7, 도착 끊김 3개, 끊김 7개$/m);
  assert.match(good.stdout, /^scenes\/feed\.html 3 r1 step-picture 문장이 가리킨 변화: 묘사 새 글$/m);
  assert.match(good.stdout, /^scenes\/feed\.html 일치 18\/18 \(100%\), 끊은 칸 7개 중 모든 회차가 끊음 7개, 첫 끊김 컷 1, 1$/m);
  assert.match(good.stdout, /^실행 2번\(호출 4번\), 비용 \$1\.00$/m);
  assert.deepEqual(JSON.parse(readFileSync(seen, "utf8")), { files: [], session: null });
  const saved = JSON.parse(readFileSync(join(scene.dir, "llm-2.json"), "utf8")) as { verdict: { breaks: unknown[] }; blind: unknown; output: unknown; learner: unknown };
  assert.equal(saved.verdict.breaks.length, 7);
  assert.deepEqual([saved.blind, saved.output, saved.learner], [blind.cuts, answer, learner]);

  const bad = cli(1, badModel, ["--llm", out, "--learners", learners]);
  assert.equal(bad.status, 3);
  assert.match(bad.stderr, /selected model/);
  assert.ok(!existsSync(join(scene.dir, "llm-1.json")));
});

test("CLI: --llm 인자나 학습자 상황이 틀리면 모델을 부르지 않고 2로 끝난다", () => {
  const out = join(root, "args");
  sceneDir(out, "feed");
  const other = join(root, "other-learners.json"), oneOption = join(root, "one-option.json");
  writeFileSync(other, JSON.stringify({ other: learner }));
  writeFileSync(oneOption, JSON.stringify({ feed: { ...learner, options: ["나눠 받는다"] } }));
  const runs = [["--llm", out], ["--llm", out, "--learners", other], ["--llm", out, "--learners", oneOption], ["--llm", out, "--learners", other, "--runs", "0"], ["--llm", out, "--intents", other]];
  for (const args of runs) {
    const r = spawnSync(process.execPath, [main, ...args], { encoding: "utf8", env: { ...process.env, CLAUDE: join(root, "no-claude") } });
    assert.equal(r.status, 2, `${args.join(" ")}\n${r.stderr}`);
  }
});
