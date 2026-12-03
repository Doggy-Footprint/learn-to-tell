import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { links, type Break, type Learner, type LinkId, type Verdict } from "./links.ts";
import { parseLearner } from "./llm.ts";
import { array, nullable, number, object, ParseError, string, unknown } from "./parse.ts";

// An eval case is the fixture with faults pasted in, and the breaks the judge should and should not report on it.
export type Edit = { from: string; to: string };
// Found when some break has one of the links, at the given cut unless cut is null.
export type Expected = { links: LinkId[]; cut: number | null };
export type Case = { id: number; name: string; expected_output: string; edits: Edit[]; detect: Expected[]; clean: LinkId[] };
export type Evals = { html: string; learner: Learner; cases: Case[] };
export type Graded = { detected: boolean[]; dirty: Break[] };

// Each edit must land exactly once, or the case would silently test the unchanged fixture.
export function applyEdits(html: string, edits: Edit[], at: string): string {
  return edits.reduce((text, { from, to }, i) => {
    const parts = text.split(from);
    if (parts.length !== 2) throw new ParseError(`${at}.edits[${i}]: 바꿀 글이 fixture에 ${parts.length - 1}번 있다. 정확히 한 번 있어야 한다`);
    return parts.join(to);
  }, html);
}

const linkIds = Object.keys(links) as LinkId[];
function linkId(value: string, at: string): LinkId {
  const id = linkIds.find((l) => l === value);
  if (id === undefined) throw new ParseError(`${at}: ${linkIds.join(", ")} 중 하나여야 하는데 ${value}가 왔다`);
  return id;
}

const fileShape = object({
  fixture: string,
  learner: unknown,
  evals: array(object({
    id: number,
    name: string,
    expected_output: string,
    edits: array(object({ from: string, to: string })),
    detect: array(object({ links: array(string), cut: nullable(number) })),
    clean: array(string),
  })),
});

export function readEvals(path: string): Evals {
  const raw = fileShape(JSON.parse(readFileSync(path, "utf8")), path);
  const html = readFileSync(resolve(dirname(path), raw.fixture), "utf8");
  const cases = raw.evals.map((c, i): Case => {
    const at = `${path}.evals[${i}]`;
    if (!/^[a-z0-9-]+$/.test(c.name)) throw new ParseError(`${at}.name: 파일 이름으로 쓰니 영문 소문자, 숫자, 하이픈만 쓴다. ${c.name}이 왔다`);
    applyEdits(html, c.edits, at);
    return {
      ...c,
      detect: c.detect.map((d, j) => ({ links: d.links.map((l) => linkId(l, `${at}.detect[${j}]`)), cut: d.cut })),
      clean: c.clean.map((l) => linkId(l, `${at}.clean`)),
    };
  });
  if (new Set(cases.map((c) => c.name)).size !== cases.length) throw new ParseError(`${path}: eval 이름이 겹친다`);
  return { html, learner: parseLearner(raw.learner, `${path}.learner`), cases };
}

export function grade(c: Case, v: Verdict): Graded {
  return {
    detected: c.detect.map((e) => v.breaks.some((b) => e.links.includes(b.link) && (e.cut === null || b.cut === e.cut))),
    dirty: v.breaks.filter((b) => c.clean.includes(b.link)),
  };
}
