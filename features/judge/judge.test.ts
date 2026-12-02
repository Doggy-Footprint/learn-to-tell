import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { judge, rules, type Report, type RuleId } from "./index.ts";

const good = readFileSync(new URL("./fixtures/good.html", import.meta.url), "utf8");
const main = fileURLToPath(new URL("./main.ts", import.meta.url));

// The fault must land exactly once, or the variant would silently test the unchanged fixture.
const swap = (from: string, to: string) => (html: string): string => {
  const parts = html.split(from);
  if (parts.length !== 2) throw new Error(`fixture에 "${from}"이 ${parts.length - 1}번 있다. 정확히 한 번 있어야 한다`);
  return parts.join(to);
};
const both = (...edits: ((html: string) => string)[]) => (html: string): string => edits.reduce((text, edit) => edit(text), html);

const darkPaper = "--paper: #20262e; color-scheme: dark;";
type Variant = { name: string; expect: RuleId[]; at?: (number | null)[]; edit: (html: string) => string };
const variants: Variant[] = [
  { name: "good", expect: [], edit: (html) => html },
  { name: "external", expect: ["external"], at: [null], edit: swap("</style>", `</style>\n<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR">`) },
  { name: "external-data-url", expect: [], edit: swap("</style>", `</style>\n<link rel="stylesheet" href="data:text/css,p%7Bmargin:0%7D">`) },
  { name: "raw-color-named", expect: ["raw-color"], at: [null], edit: swap(".num { fill: var(--muted);", ".num { fill: gray;") },
  { name: "raw-color-markup", expect: ["raw-color"], at: [4], edit: swap(`<rect class="box open" x="40"`, `<rect class="box open" fill="#000" x="40"`) },
  {
    name: "raw-color-light-only",
    expect: ["raw-color"],
    at: [null],
    edit: both(swap("--panel: #ffffff;", "--panel: #ffffff; --paper: #fafafa;"), swap(".box { fill: var(--panel);", ".box { fill: var(--paper);")),
  },
  {
    name: "raw-color-token",
    expect: [],
    edit: both(
      swap("--panel: #ffffff;", "--panel: #ffffff; --paper: #fafafa;"),
      swap("--alt-bg: rgba(76, 195, 214, .16);\n    color-scheme: dark;", `--alt-bg: rgba(76, 195, 214, .16);\n    ${darkPaper}`),
      swap(".box { fill: var(--panel);", ".box { fill: var(--paper);"),
    ),
  },
  {
    name: "motion-smil",
    expect: ["motion"],
    at: [2, 3],
    edit: swap(`<tspan class="hot">\${count}개</tspan>`, `<tspan class="hot">\${count}개<animate attributeName="opacity" values="1;.2;1" dur="1s" repeatCount="indefinite"/></tspan>`),
  },
  { name: "motion-timer", expect: ["motion"], at: [6], edit: swap("        paint();\n", "        paint();\n        setInterval(() => { boxes += 1; paint(); }, 100);\n") },
  {
    name: "motion-waapi",
    expect: ["motion"],
    at: [3],
    edit: swap("+ table(SORTED, 82, 'all'));", "+ table(SORTED, 82, 'all'));\n        stage.querySelector('svg').animate([{ opacity: 1 }, { opacity: 0.5 }], { duration: 1000, iterations: Infinity });"),
  },
  { name: "overflow", expect: ["overflow"], at: [4, 6], edit: swap(".choices { display: flex;", ".choices { width: 480px; display: flex;") },
  { name: "svg-width", expect: ["svg-width"], at: [1, 2, 3, 4, 5, 6], edit: swap(`viewBox="0 0 360 \${height}"`, `viewBox="0 0 320 \${height}"`) },
  { name: "font-size", expect: ["font-size"], at: [1, 2, 3, 4, 5], edit: swap(".num { fill: var(--muted); font-size: 14px; }", ".num { fill: var(--muted); font-size: 12px; }") },
  { name: "cut-open-error", expect: ["cut-open"], at: [2], edit: swap("      draw(stage) { stage.innerHTML = svg(110,", "      draw(stage) { console.error('상자를 못 찾았다'); stage.innerHTML = svg(110,") },
  { name: "cut-open-empty-say", expect: ["cut-open"], at: [2], edit: swap("say: '앞에서부터 하나씩 열면 6번째 상자에서야 나온다.',", "say: '',") },
  { name: "guess-no-next", expect: ["guess"], at: [4], edit: swap("scene.memo.pick = button.dataset.pick; scene.next();", "scene.memo.pick = button.dataset.pick;") },
  { name: "guess-one-button", expect: ["guess"], at: [4], edit: swap(`<button data-pick="both">표에도 한 줄을 끼운다</button>`, "") },
  { name: "cue-unseen-word", expect: ["cue"], at: [null], edit: swap("word: '인덱스'", "word: '색인'") },
  { name: "cue-word-in-title", expect: ["cue"], at: [null], edit: swap("title: '상자 속 이름, 빨리 찾기'", "title: '상자 속 이름, 인덱스로 찾기'") },
  { name: "skeleton-cue", expect: ["skeleton"], at: [1, 2, 3, 4, 5], edit: swap("$('cue').hidden = !last;", "$('cue').hidden = false;") },
  { name: "skeleton-count", expect: ["skeleton"], at: [1, 2, 3, 4, 5, 6], edit: swap("cur + ' / ' + n", "cur + '/' + n") },
  { name: "cut-open-no-scene", expect: ["cut-open"], at: [null], edit: swap("const SCENE = {", "const SCENE = {{") },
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

test("모든 규칙에 결함을 넣은 장면이 하나 이상 있다", () => {
  const covered = new Set(variants.flatMap((v) => v.expect));
  assert.deepEqual(Object.keys(rules).filter((id) => !covered.has(id as RuleId)), []);
});

test("CLI: 인자가 틀리면 2로 끝난다", () => {
  for (const args of [[], ["--out"], [join(dir, "missing.html")], ["--fast", join(dir, "good.html")]]) {
    assert.equal(spawnSync(process.execPath, [main, ...args]).status, 2, args.join(" "));
  }
});

test("CLI: 지적을 한 줄씩 찍고 1로 끝나며, --out에 컷마다 PNG와 report.json을 쓴다", () => {
  const out = join(dir, "out");
  const run = spawnSync(process.execPath, [main, join(dir, "good.html"), join(dir, "guess-no-next.html"), "--out", out], { encoding: "utf8" });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /^\S+guess-no-next\.html 4 - guess 선택지 /m);
  assert.doesNotMatch(run.stdout, /good\.html/);
  const saved = JSON.parse(readFileSync(join(out, "good", "report.json"), "utf8")) as Report;
  assert.deepEqual({ ...saved, shots: [] }, reports.get("good"));
  assert.deepEqual(saved.shots.map((s) => `${s.cut}-${s.theme}`), [1, 2, 3, 4, 5, 6].flatMap((cut) => [`${cut}-light`, `${cut}-dark`]));
  for (const shot of saved.shots) assert.deepEqual([...readFileSync(shot.path).subarray(1, 4)], [...Buffer.from("PNG")], shot.path);
  assert.equal(saved.title, "상자 속 이름, 빨리 찾기");
  assert.deepEqual(saved.screens.map((s) => `${s.cut} ${s.kind}`), ["1 plain", "2 plain", "3 plain", "4 guess", "5 plain", "6 touch"]);
  assert.match(saved.screens[0]?.say ?? "", /^상자 8개에 번호를 붙이고/);
  assert.match(saved.screens[3]?.stage ?? "", /표에도 한 줄을 끼운다/);
  for (const cut of [1, 2, 3, 4, 5, 6]) {
    // The picture is the stage alone: a PNG shorter than the full cut, which also holds the title and the sentence.
    const picture = readFileSync(join(out, "good", `cut-${cut}-picture.png`)), full = readFileSync(join(out, "good", `cut-${cut}-light.png`));
    assert.ok(picture.readUInt32BE(20) < full.readUInt32BE(20), `컷 ${cut} 그림 높이`);
    assert.equal(picture.readUInt32BE(16), 400, `컷 ${cut} 그림 폭`);
  }
  assert.ok(existsSync(join(out, "guess-no-next", "report.json")));
});
