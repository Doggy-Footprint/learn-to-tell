import { colorIn, declarations } from "./color.ts";
import { motionGap, paintNoise, type Observation, type Theme, type View } from "./observe.ts";

type Hit = { cut: number | null; theme: Theme | null; message: string };
type Rule = { blocks: string; check: (o: Observation) => Hit[] };

const perView = (o: Observation, check: (v: View, total: number) => string[]): Hit[] =>
  o.views.flatMap((v) => check(v, o.facts.guess.length).map((message) => ({ cut: v.cut, theme: v.theme, message })));

const lightView = (o: Observation, cut: number): View | undefined => o.views.find((v) => v.cut === cut && v.theme === "light");

// A problem seen on every cut belongs to the scene, not to one cut.
function spread(o: Observation, seen: { cut: number; message: string }[]): Hit[] {
  const cuts = new Map<string, Set<number>>();
  for (const { cut, message } of seen) cuts.set(message, (cuts.get(message) ?? new Set<number>()).add(cut));
  return [...cuts].map(([message, at]) => ({ cut: at.size === o.facts.guess.length ? null : Math.min(...at), theme: null, message }));
}

const colorFix = "뼈대 토큰(var(--ink), var(--new) 등)으로 칠한다. 새 색이 필요하면 :root와 @media (prefers-color-scheme: dark) 안의 :root 양쪽에 --이름으로 정의하고 var(--이름)으로 쓴다";
const isRoot = (selector: string): boolean => selector.split(",").every((part) => /^\s*(?::root|html)(?![\w-])/.test(part));
const inDark = (media: string[]): boolean => media.some((m) => /prefers-color-scheme:\s*dark/.test(m));
const skipped = new Set(["font-family", "content"]);

function rawColors(o: Observation): Hit[] {
  const sheet = new Map<string, { selector: string; media: string[]; css: string }>();
  for (const v of o.views) for (const r of v.probe.rules) sheet.set(JSON.stringify(r), r);
  const decls = [...sheet.values()].flatMap((r) => declarations(r.css).map((d) => ({ ...r, ...d })));
  const defined = (dark: boolean): Set<string> => new Set(decls
    .filter((d) => d.name.startsWith("--") && isRoot(d.selector) && inDark(d.media) === dark && (dark || !/data-theme\s*=\s*["']?dark/.test(d.selector)))
    .map((d) => d.name));
  const light = defined(false), dark = defined(true);
  const sheetHits = decls.flatMap((d) => {
    const color = skipped.has(d.name) ? undefined : colorIn(d.value);
    if (color === undefined) return [];
    const where = `${d.media.map((m) => `@media ${m} `).join("")}${d.selector} { ${d.name}: ${d.value} }`;
    if (!d.name.startsWith("--")) return [`직접 쓴 색 ${color}: ${where}. ${colorFix}`];
    if (!isRoot(d.selector)) return [`테마 밖에서 정의한 색 ${color}: ${where}. ${colorFix}`];
    const lacks = [light.has(d.name) ? "" : "밝은 테마(:root)", dark.has(d.name) ? "" : "어두운 테마(@media (prefers-color-scheme: dark))"].filter((t) => t !== "");
    return lacks.length === 0 ? [] : [`${d.name}을 ${lacks.join("와 ")}에 정의하지 않았다: ${where}. 두 테마 양쪽에 정의한다`];
  });
  const markHits = o.views.flatMap((v) => v.probe.marks.flatMap((m) => {
    const found = m.attr === "style" ? declarations(m.value).map((d) => colorIn(d.value)).find((c) => c !== undefined) : colorIn(m.value);
    if (found === undefined) return [];
    return [{ cut: v.cut, message: `그림에 직접 쓴 색 ${found}: <${m.tag} ${m.attr}="${m.value}">. ${colorFix}` }];
  }));
  return [...sheetHits.map((message) => ({ cut: null, theme: null, message })), ...spread(o, markHits)];
}

function viewBoxWidth(viewBox: string | null): number | undefined {
  const parts = (viewBox ?? "").trim().split(/[\s,]+/).map(Number);
  return parts.length === 4 && parts.every(Number.isFinite) ? parts[2] : undefined;
}

export const rules = {
  external: {
    blocks: "장면 파일과 data: URL이 아닌 요청. 웹 폰트, CDN, 이미지 파일. 요청을 관찰하고 외부 요청은 막는다",
    check: (o) => spread(o, o.views.flatMap((v) => v.requests.map((url) => ({
      cut: v.cut,
      message: `외부 요청: ${url}. 웹 폰트, CDN, 이미지 파일을 지우고 그림은 HTML, CSS, SVG로 그린다`,
    })))),
  },
  "raw-color": {
    blocks: "색 값(#hex, rgb(), hsl(), white 같은 이름)을 직접 쓴 것. 밝은 테마 :root와 어두운 테마 @media 안의 :root 양쪽에 정의한 --이름의 값만 통과한다. <style>의 CSSOM과 body 요소의 fill, stroke, style 같은 속성을 본다",
    check: rawColors,
  },
  motion: {
    blocks: `컷이 저절로 움직이는 것. SMIL 애니메이션 요소나 재생 중인 CSS, Web Animations 애니메이션이 있거나, ${motionGap}ms 간격으로 찍은 두 스크린샷에서 한 픽셀의 색 채널이 ${paintNoise}단계(255 중)를 넘게 바뀌면 보고한다. 그 이하는 같은 그림을 다시 그릴 때도 생긴다`,
    check: (o) => perView(o, (v) => v.moved || v.probe.animated ? [`컷이 저절로 움직인다. ${motionGap}ms 사이에 화면이 바뀌었다. <animate>, setTimeout, setInterval, requestAnimationFrame을 지우고 정지 그림을 그린다`] : []),
  },
  overflow: {
    blocks: "폭 400px에서 문서가 가로로 스크롤하는 것(scrollWidth > clientWidth)",
    check: (o) => perView(o, ({ probe: p }) => p.scrollWidth > p.clientWidth
      ? [`폭 400px에서 가로로 스크롤한다(scrollWidth ${p.scrollWidth} > clientWidth ${p.clientWidth}). 고정 폭을 지우고 그림은 viewBox 폭 360인 SVG로 그린다`]
      : []),
  },
  "svg-width": {
    blocks: "#stage 맨 바깥 svg의 viewBox 폭이 360이 아니거나 viewBox가 없는 것",
    check: (o) => perView(o, (v) => v.probe.viewBoxes.flatMap((vb) => {
      const w = viewBoxWidth(vb);
      return w === 360 ? [] : [`#stage의 svg viewBox가 ${vb === null ? "없다" : `"${vb}"다`}. viewBox="0 0 360 <높이>"로 폭을 360으로 잡는다`];
    })),
  },
  "font-size": {
    blocks: "보이는 SVG text, tspan의 계산된 글자 크기가 14보다 작은 것",
    check: (o) => perView(o, (v) => v.probe.texts.filter((t) => t.size < 14)
      .map((t) => `SVG 글자 "${t.text}"의 크기가 ${t.size}다. font-size를 14 이상으로 둔다`)),
  },
  "cut-open": {
    blocks: "#cut-N을 열 때 페이지 오류나 console.error가 나거나, #say나 #stage가 빈 것. SCENE을 읽지 못하는 것",
    check: (o) => perView(o, (v) => [
      ...v.errors.map((e) => `#cut-${v.cut}을 열 때 오류가 났다: ${e.split("\n")[0]}. hash로 바로 열어도, scene.memo가 비어도 draw가 돌게 고친다`),
      ...(v.probe.say === "" ? ["#say가 비었다. 컷마다 say에 문장 하나를 쓴다"] : []),
      ...(v.probe.stageEmpty ? ["#stage가 비었다. draw가 stage에 그림을 그리게 한다"] : []),
    ]),
  },
  guess: {
    blocks: "guess: true 컷이 마지막 컷이거나, #stage에 보이는 버튼이 2개 미만이거나, 버튼을 눌러도 다음 컷으로 넘어가지 않는 것",
    check: (o) => o.facts.guess.flatMap((guess, i): Hit[] => {
      const cut = i + 1, n = o.facts.guess.length, view = lightView(o, cut);
      if (!guess || view === undefined) return [];
      const hit = (message: string): Hit => ({ cut, theme: null, message });
      if (cut === n) return [hit("마지막 컷이 맞혀 보기다. 답을 그림으로 보여 줄 컷을 뒤에 더한다")];
      const few = view.probe.buttons.length < 2
        ? [hit(`맞혀 보기 컷에 보이는 선택지 버튼이 ${view.probe.buttons.length}개다. #stage에 선택지 버튼을 2개 이상 둔다`)]
        : [];
      const stuck = view.choices.filter((c) => c.shown !== String(cut + 1))
        .map((c) => hit(`선택지 "${c.label}"을 눌러도 ${cut + 1}번 컷으로 넘어가지 않는다(지금 ${c.shown || "없음"}). 버튼이 scene.next()를 부르게 한다`));
      return [...few, ...stuck];
    }),
  },
  cue: {
    blocks: "제목, 단서 키워드, 단서 이야기가 빈 것. 제목에 키워드가 든 것. 키워드가 마지막 컷 앞의 화면(#say, #stage)에 나오지 않는 것",
    check: (o) => {
      const { title, word, story, guess } = o.facts;
      const hit = (message: string): Hit => ({ cut: null, theme: null, message });
      const earlier = guess.slice(0, -1).map((_, i) => lightView(o, i + 1)).map((v) => v === undefined ? "" : `${v.probe.say} ${v.probe.stage}`);
      const has = (text: string): boolean => text.toLowerCase().includes(word.trim().toLowerCase());
      return [
        ...(title.trim() === "" ? [hit("제목이 비었다. 상황을 배우는 사람의 말로 쓴다")] : []),
        ...(word.trim() === "" ? [hit("단서 키워드가 비었다. 앞 컷에서 소개한 용어 하나를 쓴다")] : []),
        ...(story.trim() === "" ? [hit("단서 이야기가 비었다. 장면 속 사건을 한 줄로 쓴다")] : []),
        ...(word.trim() !== "" && has(title) ? [hit(`제목에 단서 키워드 "${word}"가 들어 있다. 제목은 키워드 없이 상황을 배우는 사람의 말로 쓴다`)] : []),
        ...(word.trim() !== "" && !earlier.some(has)
          ? [hit(`단서 키워드 "${word}"가 마지막 컷 앞의 화면에 나오지 않는다. 앞 컷에서 그림을 먼저 보이고 이 용어를 붙인다`)]
          : []),
      ];
    },
  },
  skeleton: {
    blocks: "뼈대 동작이 깨진 것. 연 컷과 다른 컷이 보임, data-cuts가 컷 수와 다름, #count가 'N / 전체'가 아님, #cue가 마지막 컷에서만 보이지 않음, 첫 컷의 이전 버튼이 켜짐, 다음 버튼이 마지막 컷과 맞혀 보기 컷에서 보이거나 다른 컷에서 숨음",
    check: (o) => perView(o, (v, n) => {
      const p = v.probe, last = v.cut === n, guess = o.facts.guess[v.cut - 1] === true;
      const fix = "뼈대(scene.html)의 script와 CSS를 고치지 말고 SCENE만 채운다";
      return [
        ...(p.shown !== String(v.cut) ? [`#cut-${v.cut}을 열었는데 data-cut이 "${p.shown}"다. ${fix}`] : []),
        ...(p.total !== String(n) ? [`data-cuts가 "${p.total}"인데 컷은 ${n}개다. ${fix}`] : []),
        ...(p.count.trim() !== `${v.cut} / ${n}` ? [`#count가 "${p.count}"다. "${v.cut} / ${n}"이어야 한다. ${fix}`] : []),
        ...(p.cueVisible !== last ? [`단서(#cue)가 ${last ? "마지막 컷에서 숨었다" : "마지막이 아닌 컷에서 보인다"}. ${fix}`] : []),
        ...(v.cut === 1 && !p.prevDisabled ? [`첫 컷에서 이전 버튼이 켜져 있다. ${fix}`] : []),
        ...(p.nextVisible === (last || guess) ? [`다음 버튼이 ${last || guess ? `${last ? "마지막" : "맞혀 보기"} 컷에서 보인다` : "숨었다"}. ${fix}`] : []),
      ];
    }),
  },
} satisfies Record<string, Rule>;

export type RuleId = keyof typeof rules;
export type Finding = { rule: RuleId; cut: number | null; theme: Theme | null; message: string };

const order = Object.keys(rules) as RuleId[];

// The same message in both themes is one finding with no theme.
export function findings(o: Observation): Finding[] {
  const all = order.flatMap((rule) => rules[rule].check(o).map((hit) => ({ rule, ...hit })));
  const byKey = new Map<string, Finding>();
  for (const f of all) {
    const key = JSON.stringify([f.rule, f.cut, f.message]);
    const had = byKey.get(key);
    byKey.set(key, had === undefined ? f : { ...had, theme: had.theme === f.theme ? had.theme : null });
  }
  return [...byKey.values()].sort((a, b) => (a.cut ?? 0) - (b.cut ?? 0) || order.indexOf(a.rule) - order.indexOf(b.rule));
}
