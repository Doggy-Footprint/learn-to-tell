import type { Screen } from "./judge.ts";
import { array, boolean, nullable, number, object, ParseError, string } from "./parse.ts";

// The learner situation is the input the skill and the judge share. The learner does not know the concept's name.
export type Learner = { concept: string; knows: string; decision: string; options: string[] };

// What each link asks lives in skill/SKILL.md. These labels only name the links in CLI output.
export const links = {
  appear: { scope: "cut", label: "처음 나온 것이 배우는 사람이 아는 것이나 앞 그림에 닿는다" },
  "step-one": { scope: "cut", label: "컷 하나에 새로 붙잡을 것이 하나 이하다" },
  "step-picture": { scope: "cut", label: "문장 없이 본 그림 묘사가 문장이 가리킨 변화를 말한다" },
  fact: { scope: "cut", label: "장면이 말한 인과가 맞다" },
  "arrival-option": { scope: "option", label: "결정의 선택지가 나란히 놓인 컷에 있다" },
  "arrival-loss": { scope: "option", label: "그 컷 그림에 선택지가 잃는 것이 그려져 있다" },
  "arrival-extra": { scope: "scene", label: "결정에 없는 선택지를 견주지 않는다" },
  "arrival-story": { scope: "scene", label: "단서 이야기가 장면 속 사건이다" },
} as const;
export type LinkId = keyof typeof links;
const order = Object.keys(links) as LinkId[];
const isArrival = (link: LinkId): boolean => link.startsWith("arrival-");

// A break is one link the model answered false, at the cut and on-screen thing it named.
export type Break = { link: LinkId; cut: number | null; thing: string; evidence: string };
// first is the earliest break along the chain of cuts. Arrival is judged apart because it is mandatory.
export type Verdict = { breaks: Break[]; first: Break | null; arrival: Break[] };
export type Described = { cut: number; picture: string; changed: string };

const text = { type: "string" };
const flag = { type: "boolean" };
const cutNumber = { type: "integer" };
const maybeCut = { type: ["integer", "null"] };
const list = (items: object): object => ({ type: "array", items });
const shape = (properties: Record<string, object>): object => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

export const blindSchema = shape({ cuts: list(shape({ cut: cutNumber, picture: text, changed: text })) });

// Evidence comes before each verdict so the model writes what it saw before it decides.
export const linksSchema = (learner: Learner): object => shape({
  cuts: list(shape({
    cut: cutNumber,
    appear: list(shape({ thing: text, evidence: text, linked: flag })),
    step: shape({ new_things: list(text), one_new: flag, evidence: text, picture_shows: flag }),
  })),
  arrival: shape({
    options: list(shape({ option: { type: "string", enum: learner.options }, evidence: text, cut: maybeCut, shown: flag, loss_drawn: flag })),
    extra: list(text),
    story: shape({ evidence: text, cut: maybeCut, is_event: flag }),
  }),
  facts: list(shape({ claim: text, cut: cutNumber, evidence: text, holds: flag })),
});

function checkCut(value: number | null, cuts: number, at: string): number | null {
  if (value !== null && !(Number.isInteger(value) && value >= 1 && value <= cuts)) throw new ParseError(`${at}: 1부터 ${cuts} 사이 컷 번호여야 하는데 ${value}이 왔다`);
  return value;
}

// Every cut must come exactly once, so a missing cut fails loudly instead of reading as "no break".
function byCut<T extends { cut: number }>(entries: T[], cuts: number, at: string): T[] {
  const seen = new Map<number, T>();
  entries.forEach((entry, i) => {
    checkCut(entry.cut, cuts, `${at}[${i}].cut`);
    if (seen.has(entry.cut)) throw new ParseError(`${at}[${i}].cut: 컷 ${entry.cut}이 겹친다`);
    seen.set(entry.cut, entry);
  });
  if (seen.size !== cuts) throw new ParseError(`${at}: 컷 ${cuts}개가 모두 와야 하는데 ${seen.size}개가 왔다`);
  return [...seen.values()].sort((a, b) => a.cut - b.cut);
}

const describedShape = object({ cuts: array(object({ cut: number, picture: string, changed: string })) });

export function parseBlind(output: unknown, cuts: number): Described[] {
  return byCut(describedShape(output, "1단계 답").cuts, cuts, "1단계 답.cuts");
}

const linkedShape = object({
  cuts: array(object({
    cut: number,
    appear: array(object({ thing: string, evidence: string, linked: boolean })),
    step: object({ new_things: array(string), one_new: boolean, evidence: string, picture_shows: boolean }),
  })),
  arrival: object({
    options: array(object({ option: string, evidence: string, cut: nullable(number), shown: boolean, loss_drawn: boolean })),
    extra: array(string),
    story: object({ evidence: string, cut: nullable(number), is_event: boolean }),
  }),
  facts: array(object({ claim: string, cut: number, evidence: string, holds: boolean })),
});

export function parseLinks(output: unknown, cuts: number, learner: Learner): Break[] {
  const root = linkedShape(output, "2단계 답");
  const named = root.arrival.options.map((o) => o.option);
  if (named.length !== learner.options.length || named.some((o, i) => o !== learner.options[i])) {
    throw new ParseError(`2단계 답.arrival.options: 선택지 ${JSON.stringify(learner.options)}가 순서대로 하나씩 와야 하는데 ${JSON.stringify(named)}가 왔다`);
  }
  const chain = byCut(root.cuts, cuts, "2단계 답.cuts").flatMap(({ cut, appear, step }): Break[] => [
    ...appear.filter((a) => !a.linked).map((a): Break => ({ link: "appear", cut, thing: a.thing, evidence: a.evidence })),
    ...(step.one_new ? [] : [{ link: "step-one" as const, cut, thing: step.new_things.join(", "), evidence: `새로 붙잡을 것 ${step.new_things.length}개` }]),
    ...(step.picture_shows ? [] : [{ link: "step-picture" as const, cut, thing: "문장이 가리킨 변화", evidence: step.evidence }]),
  ]);
  const facts = root.facts.flatMap((f, i): Break[] => {
    const cut = checkCut(f.cut, cuts, `2단계 답.facts[${i}].cut`);
    return f.holds ? [] : [{ link: "fact", cut, thing: f.claim, evidence: f.evidence }];
  });
  const arrival = root.arrival.options.flatMap((o, i): Break[] => {
    const cut = checkCut(o.cut, cuts, `2단계 답.arrival.options[${i}].cut`);
    if (!o.shown) return [{ link: "arrival-option", cut, thing: o.option, evidence: o.evidence }];
    return o.loss_drawn ? [] : [{ link: "arrival-loss", cut, thing: o.option, evidence: o.evidence }];
  });
  const { story, extra } = root.arrival;
  const storyCut = checkCut(story.cut, cuts, "2단계 답.arrival.story.cut");
  return [
    ...chain,
    ...facts,
    ...arrival,
    ...(extra.length === 0 ? [] : [{ link: "arrival-extra" as const, cut: null, thing: extra.join(", "), evidence: "결정의 선택지에 없다" }]),
    ...(story.is_event ? [] : [{ link: "arrival-story" as const, cut: storyCut, thing: "단서 이야기", evidence: story.evidence }]),
  ];
}

export function verdict(breaks: Break[]): Verdict {
  const chain = breaks.filter((b) => !isArrival(b.link) && b.cut !== null)
    .sort((a, b) => (a.cut ?? 0) - (b.cut ?? 0) || order.indexOf(a.link) - order.indexOf(b.link));
  return { breaks, first: chain[0] ?? null, arrival: breaks.filter((b) => isArrival(b.link)) };
}

// A cell is one link at one cut, or for one option, or for the scene. It is broken when any break lands on it.
const cellOf = (b: Break): string => links[b.link].scope === "cut" ? `${b.link}@${b.cut ?? "-"}` : links[b.link].scope === "option" ? `${b.link}@${b.thing}` : b.link;

export function cellKeys(cuts: number, learner: Learner): string[] {
  return order.flatMap((link) => {
    const scope = links[link].scope;
    if (scope === "cut") return Array.from({ length: cuts }, (_, i) => `${link}@${i + 1}`);
    if (scope === "option") return learner.options.map((o) => `${link}@${o}`);
    return [link];
  });
}

export type Agreement = { cells: number; same: number; flagged: number; repeated: number };

// same counts cells where every run gave the same verdict. repeated counts cells every run broke, out of the cells any run broke.
export function agreement(runs: Break[][], cuts: number, learner: Learner): Agreement {
  const broken = runs.map((breaks) => new Set(breaks.map(cellOf)));
  const votes = cellKeys(cuts, learner).map((key) => broken.map((set) => set.has(key)));
  return {
    cells: votes.length,
    same: votes.filter((v) => v.every((x) => x === v[0])).length,
    flagged: votes.filter((v) => v.some((x) => x)).length,
    repeated: votes.filter((v) => v.every((x) => x)).length,
  };
}

const term = /\d+(?:[.,:]\d+)*%?|[A-Za-z][A-Za-z0-9+#]*(?:[.-][A-Za-z0-9]+)*/g;

// Numbers and Latin-script terms with the place they first show: the title, then each cut. Korean words are left to the model.
export function ledger(title: string, screens: Screen[]): { where: string; terms: string[] }[] {
  const seen = new Set<string>();
  const fresh = (text: string): string[] => {
    const found = [...new Set(text.match(term) ?? [])].filter((t) => !seen.has(t));
    for (const t of found) seen.add(t);
    return found;
  };
  return [{ where: "제목", terms: fresh(title) }, ...screens.map((s) => ({ where: `컷 ${s.cut}`, terms: fresh(`${s.say} ${s.stage}`) }))];
}
