import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { agreement, cells, judgeScene, type Run, type Scene, type Spawned } from "./llm.ts";
import { ParseError } from "./parse.ts";
import { review } from "./review.ts";

const main = fileURLToPath(new URL("./main.ts", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "ltt-llm-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

const intent = { concept: "적은 반복 수의 흔들림", knows: "시간 숫자를 읽었다", decision: "브랜치를 버릴지 더 돌릴지" };

// Shot paths in report.json point elsewhere on purpose: the judge reads images from the scene folder.
function sceneDir(out: string, name: string, cuts: number): Scene {
  const dir = join(out, name);
  mkdirSync(dir, { recursive: true });
  const shots = Array.from({ length: cuts }, (_, i) => i + 1).flatMap((cut) => ["light", "dark"].map((theme) => {
    writeFileSync(join(dir, `cut-${cut}-${theme}.png`), `png ${name} ${cut} ${theme}`);
    return { cut, theme, path: join("/moved", name, `cut-${cut}-${theme}.png`) };
  }));
  writeFileSync(join(dir, "report.json"), JSON.stringify({ scene: `scenes/${name}.html`, cuts, findings: [], shots }));
  return { name, scene: `scenes/${name}.html`, cuts, dir };
}

const problem = (what: string) => ({ evidence: `근거 ${what}`, problem: `문제 ${what}`, where: `위치 ${what}`, fix: `고친다 ${what}` });
const quiet = { "many-new": [], "text-carries": [], "picture-silent": [] };
const answer = {
  cuts: [
    { cut: 1, seen: "축 하나", unintroduced: [problem("p95")], "many-new": [problem("첫 컷")], "text-carries": [], "picture-silent": [] },
    { cut: 2, seen: "점 하나", unintroduced: [problem("초"), problem("기준")], "many-new": [], "text-carries": [], "picture-silent": [problem("점")] },
    { cut: 3, seen: "점 둘", unintroduced: [], ...quiet },
  ],
  scene: { guess: [{ cut: 2, ...problem("맞혀 보기") }], touch: [{ cut: null, ...problem("컨트롤") }], cost: [], cue: [], decision: [] },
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

function fake(spawned: Spawned): { run: Run; calls: { args: string[]; input: string }[] } {
  const calls: { args: string[]; input: string }[] = [];
  const run: Run = (args, input) => {
    calls.push({ args, input });
    return Promise.resolve(spawned);
  };
  return { calls, run };
}

test("모델 답의 문제마다 컷과 규칙을 단 지적이 되고, 근거는 메시지가 아니라 evidence에 남는다", async () => {
  const scene = sceneDir(join(root, "map"), "noise", 3);
  const judged = await judgeScene(fake(ok(answer)).run, scene, intent, 1);
  assert.equal(judged.cost, 0.25);
  assert.deepEqual(judged.findings.map((f) => [f.rule, f.cut, f.shot]), [
    ["llm-guess", null, 2],
    ["llm-touch", null, null],
    ["llm-unintroduced", 1, 1],
    ["llm-unintroduced", 2, 2],
    ["llm-unintroduced", 2, 2],
    ["llm-picture-silent", 2, 2],
  ]);
  assert.equal(judged.findings[2]?.message, "문제 p95. 위치: 위치 p95. 고친다 p95.");
  assert.equal(judged.findings[2]?.evidence, "근거 p95");
  for (const f of judged.findings) assert.doesNotMatch(f.message, /근거/);
});

test("모델에 장면 의도와 밝은 테마 컷 화면을 컷 순서대로 보내고, 도구 없이 스키마로 답하게 한다", async () => {
  const scene = sceneDir(join(root, "send"), "noise", 3);
  const { run, calls } = fake(ok(answer));
  await judgeScene(run, scene, intent, 1);
  const [call] = calls;
  assert.ok(call !== undefined);
  const flag = (name: string): string | undefined => call.args[call.args.indexOf(name) + 1];
  assert.equal(flag("--tools"), "");
  assert.equal(flag("--model"), "claude-opus-5-5");
  assert.ok(call.args.includes("--no-session-persistence") && call.args.includes("--strict-mcp-config"));
  assert.ok(JSON.parse(flag("--json-schema") ?? "null"));
  const sent = JSON.parse(call.input) as { message: { content: { type: string; text?: string; source?: { data: string } }[] } };
  const [intro, ...rest] = sent.message.content;
  for (const said of Object.values(intent)) assert.ok(intro?.text?.includes(said), said);
  const shown = rest.map((b) => b.type === "text" ? b.text : Buffer.from(b.source?.data ?? "", "base64").toString());
  assert.deepEqual(shown, ["컷 1", "png noise 1 light", "컷 2", "png noise 2 light", "컷 3", "png noise 3 light"]);
});

test("CLI가 실패하거나 답이 모자라면 지적 0개가 아니라 오류가 난다", async () => {
  const scene = sceneDir(join(root, "fail"), "noise", 3);
  const killed: Spawned = { code: null, stdout: stdout({}).split("\n")[0] ?? "", stderr: "20분 안에 끝나지 않아 껐다" };
  const noOutput: Spawned = { code: 0, stdout: stdout({ result: "답을 못 했다" }), stderr: "" };
  for (const spawned of [badModel, { ...badModel, code: 0 }, killed, noOutput]) {
    await assert.rejects(judgeScene(fake(spawned).run, scene, intent, 1), Error, spawned.stdout.slice(0, 80));
  }
  const missingCut = { ...answer, cuts: answer.cuts.slice(0, 2) };
  await assert.rejects(judgeScene(fake(ok(missingCut)).run, scene, intent, 1), ParseError);
  const twoGuesses = { ...answer, scene: { ...answer.scene, guess: [{ cut: 2, ...problem("a") }, { cut: 3, ...problem("b") }] } };
  await assert.rejects(judgeScene(fake(ok(twoGuesses)).run, scene, intent, 1), ParseError);
});

test("일치는 (컷, 검사) 칸마다 두 회차의 통과, 실패가 같은 비율이고, 컷 1의 바뀜 검사는 칸이 아니다", () => {
  const again = {
    ...answer,
    cuts: [answer.cuts[0], { ...answer.cuts[1], "picture-silent": [] }, { ...answer.cuts[2], "text-carries": [problem("글")] }],
  };
  // 5 scene cells, 1 on cut 1, 4 each on cuts 2 and 3. The runs differ on cut 2 picture-silent and cut 3 text-carries.
  assert.deepEqual(agreement([cells(answer, 3), cells(again, 3)]), { cells: 14, same: 12, flagged: 6, repeated: 4 });
  assert.deepEqual(agreement([cells(answer, 3), cells(answer, 3)]), { cells: 14, same: 14, flagged: 5, repeated: 5 });
});

test("검토 페이지는 1회차 지적을 모두 싣고, 컷 화면을 상대 경로로 걸며, 외부 URL이 없다", () => {
  const out = join(root, "review");
  const scene = sceneDir(out, "noise", 3);
  sceneDir(out, "unjudged", 2);
  const findings = [
    { rule: "llm-touch", cut: null, shot: null, message: "컨트롤이 없다 <b>&\"굵게\"</b>", evidence: "근거 하나" },
    { rule: "llm-guess", cut: null, shot: 2, message: "맞혀 보기 선택지가 앞 컷에 없는 말을 쓴다", evidence: "근거 둘" },
    { rule: "llm-unintroduced", cut: 2, shot: 2, message: "'초'를 소개하지 않았다", evidence: "근거 셋" },
    { rule: "llm-unintroduced", cut: 2, shot: 2, message: "'기준'을 소개하지 않았다", evidence: "근거 넷" },
  ];
  writeFileSync(join(scene.dir, "llm-1.json"), JSON.stringify({ scene: scene.scene, run: 1, findings, output: {} }));
  const page = review(out);
  assert.deepEqual([page.scenes, page.findings], [1, 4]);
  assert.ok(page.html.includes("컨트롤이 없다 &#60;b&#62;&#38;&#34;굵게&#34;&#60;/b&#62;"));
  for (const f of findings.slice(1)) assert.ok(page.html.includes(f.message) && page.html.includes(f.evidence), f.message);
  for (let i = 0; i < findings.length; i++) assert.equal(page.html.split(`name="a${i}"`).length - 1, 3, `지적 ${i}의 선택지`);
  assert.ok(page.html.includes(`src="noise/cut-2-light.png"`));
  assert.doesNotMatch(page.html, /https?:\/\/|src="\/\/|href="\/\//);
  assert.doesNotMatch(page.html, /unjudged/);
});

test("검토할 1회차 결과가 하나도 없으면 오류가 난다", () => {
  const out = join(root, "empty");
  sceneDir(out, "noise", 2);
  assert.throws(() => review(out), /llm-1\.json/);
});

const fakeClaude = `#!/usr/bin/env node
const fs = require("node:fs");
let input = "";
process.stdin.setEncoding("utf8").on("data", (c) => { input += c; }).on("end", () => {
  fs.writeFileSync(process.env.FAKE_SEEN, JSON.stringify({ files: fs.readdirSync(process.cwd()), session: process.env.CLAUDE_CODE_SESSION_ID ?? null }));
  process.stdout.write(fs.readFileSync(process.env.FAKE_OUT, "utf8"));
  process.exitCode = Number(process.env.FAKE_CODE);
});
`;

test("CLI: --llm은 회차마다 llm-N.json을 쓰고 지적과 일치를 찍으며, 실패하면 3으로 끝나고 그 회차 파일을 지운다", () => {
  const out = join(root, "cli");
  const scene = sceneDir(out, "noise", 3);
  const intents = join(root, "intents.json");
  writeFileSync(intents, JSON.stringify({ noise: intent }));
  const bin = join(root, "claude");
  writeFileSync(bin, fakeClaude);
  chmodSync(bin, 0o755);
  const canned = join(root, "canned.jsonl"), seen = join(root, "seen.json");
  const cli = (code: number, spawned: Spawned, args = ["--llm", out, "--intents", intents]) => {
    writeFileSync(canned, spawned.stdout);
    return spawnSync(process.execPath, [main, ...args], {
      encoding: "utf8",
      env: { ...process.env, CLAUDE: bin, FAKE_OUT: canned, FAKE_SEEN: seen, FAKE_CODE: String(code), CLAUDE_CODE_SESSION_ID: "parent" },
    });
  };

  const good = cli(0, ok(answer));
  assert.equal(good.status, 1, good.stderr);
  assert.match(good.stdout, /^scenes\/noise\.html 2 r2 llm-picture-silent 문제 점\. /m);
  assert.match(good.stdout, /^scenes\/noise\.html 일치 14\/14 \(100%\)/m);
  assert.match(good.stdout, /^호출 2번, 비용 \$0\.50$/m);
  assert.deepEqual(JSON.parse(readFileSync(seen, "utf8")), { files: [], session: null });
  const saved = JSON.parse(readFileSync(join(scene.dir, "llm-2.json"), "utf8")) as { findings: unknown[]; output: unknown };
  assert.equal(saved.findings.length, 6);
  assert.deepEqual(saved.output, answer);

  const reviewed = cli(0, ok(answer), ["--review", out]);
  assert.equal(reviewed.status, 0, reviewed.stderr);
  assert.ok(existsSync(join(out, "review.html")));

  const bad = cli(1, badModel);
  assert.equal(bad.status, 3);
  assert.match(bad.stderr, /selected model/);
  assert.ok(!existsSync(join(scene.dir, "llm-1.json")));
});

test("CLI: --llm 인자나 의도가 틀리면 모델을 부르지 않고 2로 끝난다", () => {
  const out = join(root, "args");
  sceneDir(out, "noise", 2);
  const intents = join(root, "other-intents.json");
  writeFileSync(intents, JSON.stringify({ other: intent }));
  for (const args of [["--llm", out], ["--llm", out, "--intents", intents], ["--llm", out, "--intents", intents, "--runs", "0"], ["--review"]]) {
    const r = spawnSync(process.execPath, [main, ...args], { encoding: "utf8", env: { ...process.env, CLAUDE: join(root, "no-claude") } });
    assert.equal(r.status, 2, `${args.join(" ")}\n${r.stderr}`);
  }
});
