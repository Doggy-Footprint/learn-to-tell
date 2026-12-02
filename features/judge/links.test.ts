import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { applyEdits, grade, readEvals } from "./evals.ts";
import { blindSchema, ledger, links, linksSchema, verdict, type Break, type LinkId } from "./links.ts";
import { skillFile } from "./llm.ts";
import { ParseError } from "./parse.ts";

const evalsPath = fileURLToPath(new URL("./skill/evals/evals.json", import.meta.url));
const learner = { concept: "c", knows: "k", decision: "d", options: ["가", "나"] };

test("화면 글자 장부는 숫자와 로마자 용어를 처음 나온 곳(제목, 컷)에만 적고 한글 낱말은 적지 않는다", () => {
  const screens = [
    { cut: 1, kind: "plain" as const, say: "서버의 글 목록에 9, 8, 7번 글이 있다.", stage: "9 8 7" },
    { cut: 2, kind: "plain" as const, say: "AUC 0.93, 오탐 34/79", stage: "p95 L2 9" },
    { cut: 3, kind: "plain" as const, say: "다시 AUC", stage: "" },
  ];
  assert.deepEqual(ledger("AUC와 임계값", screens), [
    { where: "제목", terms: ["AUC"] },
    { where: "컷 1", terms: ["9", "8", "7"] },
    { where: "컷 2", terms: ["0.93", "34", "79", "p95", "L2"] },
    { where: "컷 3", terms: [] },
  ]);
});

test("첫 끊김은 가장 이른 컷이고, 같은 컷이면 등장, 걸음, 그림, 사실 순이며, 도착 끊김은 첫 끊김이 되지 않는다", () => {
  const at = (link: LinkId, cut: number | null): Break => ({ link, cut, thing: link, evidence: "" });
  const v = verdict([at("arrival-loss", 1), at("fact", 2), at("step-picture", 2), at("appear", 2), at("arrival-story", null)]);
  assert.deepEqual([v.first?.link, v.first?.cut], ["appear", 2]);
  assert.deepEqual(v.arrival.map((b) => b.link), ["arrival-loss", "arrival-story"]);
  assert.equal(verdict([at("arrival-option", null)]).first, null);
});

function keys(schema: unknown): string[] {
  if (Array.isArray(schema)) return schema.flatMap(keys);
  if (typeof schema !== "object" || schema === null) return [];
  const own = "properties" in schema && typeof schema.properties === "object" && schema.properties !== null ? Object.keys(schema.properties) : [];
  return [...own, ...Object.values(schema).flatMap(keys)];
}

test("판정 모델이 채우는 답의 칸은 모두 SKILL.md가 백틱으로 설명하고, 러너가 부르는 1단계와 2단계 절이 있다", () => {
  const skill = readFileSync(skillFile, "utf8");
  const fields = [...new Set([...keys(blindSchema), ...keys(linksSchema(learner))])];
  assert.deepEqual(fields.filter((f) => !skill.includes(`\`${f}\``)), []);
  assert.match(skill, /^---\nname: scene-link-judge\ndescription: .+\n---\n/);
  assert.match(skill, /^## 1단계\. /m);
  assert.match(skill, /^## 2단계\. /m);
});

test("evals.json의 결함은 fixture에 정확히 한 번씩 들어가고, 고리마다 그 고리를 잡아야 하는 eval이 하나 이상 있다", () => {
  const evals = readEvals(evalsPath);
  for (const c of evals.cases) assert.equal(applyEdits(evals.html, c.edits, c.name) === evals.html, c.edits.length === 0, c.name);
  const covered = new Set(evals.cases.flatMap((c) => c.detect.flatMap((d) => d.links)));
  assert.deepEqual(Object.keys(links).filter((id) => !covered.has(id as LinkId)), []);
  assert.throws(() => applyEdits("a a", [{ from: "a", to: "b" }], "twice"), ParseError);
});

test("채점: 기대한 끊김은 고리 중 하나가 그 컷에 있으면 잡은 것이고, clean 고리의 끊김은 모두 깨짐으로 센다", () => {
  const at = (link: LinkId, cut: number | null): Break => ({ link, cut, thing: link, evidence: "" });
  const c = {
    id: 1, name: "x", expected_output: "", edits: [],
    detect: [{ links: ["appear", "step-one"] as LinkId[], cut: 1 }, { links: ["arrival-loss"] as LinkId[], cut: null }],
    clean: ["fact"] as LinkId[],
  };
  assert.deepEqual(grade(c, verdict([at("step-one", 1), at("arrival-loss", 6), at("fact", 3)])), { detected: [true, true], dirty: [at("fact", 3)] });
  assert.deepEqual(grade(c, verdict([at("appear", 2)])), { detected: [false, false], dirty: [] });
});
